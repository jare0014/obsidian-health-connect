import { App, Modal, Notice, Platform, RequestUrlResponse, Setting, requestUrl } from "obsidian";
import { HealthPluginSettings, DEFAULT_SETTINGS } from "../models/HealthSettings";

export const LEGACY_SECRET_KEYS = {
    clientSecret: "health-connect-client-secret",
    refreshToken: "health-connect-refresh-token",
    googleCredentials: "health-connect-google-credentials"
} as const;

export function getVaultSlug(app?: Partial<App> | null): string {
    const anyApp = app as (Partial<App> & { appId?: unknown }) | null | undefined;
    const rawId =
        (typeof anyApp?.appId === "string" && anyApp.appId.trim()) ||
        (typeof anyApp?.vault?.getName === "function" && anyApp.vault.getName()?.trim()) ||
        "default";
    const sanitized = rawId
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, "-")
        .replace(/^-+|-+$/g, "");
    return sanitized || "default";
}

export function normalizeSecretBaseKey(baseKey: string): string {
    return baseKey.trim().replace(/^health-connect-/, "");
}

export function getVaultSecretKey(app: Partial<App> | null | undefined, baseKey: string): string {
    const normalizedBase = normalizeSecretBaseKey(baseKey);
    return `health-connect-${getVaultSlug(app)}-${normalizedBase}`;
}

/**
 * Escapes HTML special characters to prevent reflected XSS in local OAuth callback responses.
 */
export function escapeHtml(value: string): string {
    return value
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

interface OAuthServerError {
    code?: string;
    message?: string;
}

interface DesktopOAuthServer {
    close: () => void;
    listen: (port: number, cb: () => void) => void;
    on: (event: string, cb: (err: OAuthServerError) => void) => void;
}

interface IncomingOAuthRequest {
    url?: string;
}

interface OutgoingOAuthResponse {
    writeHead: (statusCode: number, headers?: Record<string, string>) => void;
    end: (chunk?: string) => void;
}

interface ElectronModuleLike {
    shell?: {
        openExternal?: (url: string) => void;
    };
}

interface HttpModuleLike {
    createServer?: (handler: (req: IncomingOAuthRequest, res: OutgoingOAuthResponse) => Promise<void>) => DesktopOAuthServer;
}

type NodeRequireFn = (id: string) => unknown;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

class MobileOAuthModal extends Modal {
    private authUrl: string;
    private onComplete: (input: string) => Promise<boolean>;
    private onTestConnection: () => Promise<{ ok: boolean; message: string }>;

    constructor(
        app: App,
        authUrl: string,
        onComplete: (input: string) => Promise<boolean>,
        onTestConnection: () => Promise<{ ok: boolean; message: string }>
    ) {
        super(app);
        this.authUrl = authUrl;
        this.onComplete = onComplete;
        this.onTestConnection = onTestConnection;
    }

    onOpen(): void {
        const { contentEl } = this;
        contentEl.empty();

        contentEl.createEl("h3", { text: "Connect Google Health (Mobile)" });
        contentEl.createEl("p", {
            text: "Mobile devices cannot run a local OAuth callback server. Complete sign-in using either option below:",
            cls: "setting-item-description"
        });

        const steps = contentEl.createEl("ol", {
            attr: { style: "margin: 8px 0 14px 18px; padding: 0; line-height: 1.5; font-size: 0.92em;" }
        });
        steps.createEl("li", { text: "Tap \"Open Google Sign-In\" and approve access in your browser." });
        steps.createEl("li", { text: "When redirected to localhost:8092 (the page will fail to load on mobile), copy the full URL from the address bar or the code= value." });
        steps.createEl("li", { text: "Paste the redirect URL or code below and tap \"Complete Authorization\"." });

        new Setting(contentEl)
            .setName("Step 1: Sign in with Google")
            .setDesc("Opens Google OAuth in your device browser.")
            .addButton(btn => btn
                .setButtonText("Open Google Sign-In")
                .setCta()
                .onClick(() => {
                    window.open(this.authUrl, "_blank");
                    new Notice("Opened browser for Google sign-in. Copy the redirect URL or code when finished.");
                })
            );

        let pastedInput = "";
        new Setting(contentEl)
            .setName("Step 2: Redirect URL or Authorization Code")
            .setDesc("Paste http://localhost:8092/?code=... or just the code.")
            .addText(text => {
                text.setPlaceholder("http://localhost:8092/?code=4/0A...")
                    .onChange(val => {
                        pastedInput = val.trim();
                    });
            });

        const actionSetting = new Setting(contentEl)
            .addButton(btn => btn
                .setButtonText("Complete Authorization")
                .setCta()
                .onClick(async () => {
                    if (!pastedInput) {
                        new Notice("Please paste the redirect URL or authorization code first.");
                        return;
                    }
                    btn.setDisabled(true);
                    btn.setButtonText("Authorizing...");
                    const ok = await this.onComplete(pastedInput);
                    if (ok) {
                        this.close();
                    } else {
                        btn.setDisabled(false);
                        btn.setButtonText("Complete Authorization");
                    }
                })
            );

        contentEl.createEl("p", {
            text: "Already connected on Desktop? If your vault syncs plugin data.json, you can test the synced token directly:",
            cls: "setting-item-description"
        });

        actionSetting.addButton(btn => btn
            .setButtonText("Test Synced Token")
            .onClick(async () => {
                btn.setDisabled(true);
                const res = await this.onTestConnection();
                new Notice(res.ok ? res.message : `Not connected yet: ${res.message}`);
                if (res.ok) {
                    this.close();
                } else {
                    btn.setDisabled(false);
                }
            })
        );
    }

    onClose(): void {
        this.contentEl.empty();
    }
}

export class GoogleOAuthService {
    private app: App;
    private settings: HealthPluginSettings;
    private saveSettings: () => Promise<void>;
    private activeServer: DesktopOAuthServer | null = null;
    private isAuthenticating: boolean = false;
    public lastAuthError: string = "";

    constructor(app: App, settings: HealthPluginSettings, saveSettings: () => Promise<void>) {
        this.app = app;
        this.settings = settings;
        this.saveSettings = saveSettings;
    }

    public getVaultSecretKey(baseKey: string): string {
        return getVaultSecretKey(this.app, baseKey);
    }

    private parseResponseJson(res: unknown): Record<string, unknown> | null {
        if (!isRecord(res)) return null;
        try {
            if (isRecord(res.json)) {
                return res.json;
            }
        } catch {
            // fall through to text parse
        }
        if (typeof res.text === "string" && res.text.trim()) {
            try {
                const parsed: unknown = JSON.parse(res.text);
                return isRecord(parsed) ? parsed : null;
            } catch {
                return null;
            }
        }
        return null;
    }

    private formatOAuthErrorResponse(res: unknown): string {
        const parsed = this.parseResponseJson(res);
        const errCode = typeof parsed?.error === "string" ? parsed.error.trim() : "";
        const errDesc = typeof parsed?.error_description === "string" ? parsed.error_description.trim() : "";
        if (errCode && errDesc) {
            return `${errCode}: ${errDesc}`;
        }
        if (errCode) {
            return errCode;
        }
        if (errDesc) {
            return errDesc;
        }
        if (isRecord(res) && typeof res.status === "number") {
            return `OAuth token refresh failed (HTTP ${res.status})`;
        }
        return "OAuth token refresh failed";
    }

    private sanitizeErrorText(text: string, secrets: string[]): string {
        let out = text;
        for (const secret of secrets) {
            if (secret && secret.length >= 4) {
                out = out.split(secret).join("[REDACTED]");
            }
        }
        return out;
    }

    public async getAccessToken(): Promise<string> {
        this.lastAuthError = "";
        const { tokens } = this.settings;
        if (tokens?.accessToken && tokens?.expiresAt && Date.now() < tokens.expiresAt - 60000) {
            return tokens.accessToken;
        }

        const refreshToken = (tokens?.refreshToken || await this.getSecret(LEGACY_SECRET_KEYS.refreshToken) || "").trim();
        const clientSecret = (this.settings.clientSecret || await this.getSecret(LEGACY_SECRET_KEYS.clientSecret) || "").trim();
        const clientId = (this.settings.clientId || "").trim();

        const missing: string[] = [];
        if (!clientId) missing.push("Client ID");
        if (!clientSecret) missing.push("Client Secret");
        if (!refreshToken) missing.push("Refresh Token");
        if (missing.length > 0) {
            this.lastAuthError = `Missing ${missing.join(", ")}. Please configure credentials and connect Google Account.`;
            return "";
        }

        try {
            const body = new URLSearchParams({
                client_id: clientId,
                client_secret: clientSecret,
                refresh_token: refreshToken,
                grant_type: "refresh_token"
            });

            let res: RequestUrlResponse;
            let timeoutId: number | undefined;
            try {
                const timeoutPromise = new Promise<never>((_, reject) => {
                    timeoutId = window.setTimeout(() => reject(new Error("Token refresh timed out after 12000ms")), 12000);
                });
                res = await Promise.race([
                    requestUrl({
                        url: "https://oauth2.googleapis.com/token",
                        method: "POST",
                        headers: { "Content-Type": "application/x-www-form-urlencoded" },
                        body: body.toString(),
                        throw: false
                    }),
                    timeoutPromise
                ]);
            } catch (err: unknown) {
                console.error("[Health Connect] Token refresh HTTP error:", err);
                const errObj = isRecord(err) ? err : null;
                const errRes = errObj && isRecord(errObj.response) ? errObj.response : errObj;
                const hasHttpInfo = Boolean(errRes && (errRes.json !== undefined || errRes.text !== undefined || errRes.status !== undefined));
                const errMessage = err instanceof Error
                    ? err.message
                    : (typeof errObj?.message === "string" ? errObj.message : "");
                const parsedMsg = hasHttpInfo
                    ? this.formatOAuthErrorResponse(errRes)
                    : (errMessage ? `Token refresh request failed: ${errMessage}` : "Token refresh request failed");
                this.lastAuthError = this.sanitizeErrorText(parsedMsg, [clientSecret, refreshToken]);
                return "";
            } finally {
                if (timeoutId !== undefined) window.clearTimeout(timeoutId);
            }

            if (!res || res.status !== 200) {
                console.error("[Health Connect] Token refresh failed:", res?.text || res?.status);
                this.lastAuthError = this.sanitizeErrorText(this.formatOAuthErrorResponse(res), [clientSecret, refreshToken]);
                return "";
            }

            const data = this.parseResponseJson(res);
            if (!data || typeof data.access_token !== "string" || !data.access_token) {
                this.lastAuthError = "OAuth token refresh response did not include an access_token.";
                return "";
            }
            const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 3600;
            if (!this.settings.tokens) this.settings.tokens = {};
            this.settings.tokens.accessToken = data.access_token;
            this.settings.tokens.expiresAt = Date.now() + (expiresIn * 1000);
            if (typeof data.scope === "string" && data.scope.trim()) {
                this.settings.tokens.grantedScopes = data.scope.trim().split(/\s+/);
            }
            if (typeof data.refresh_token === "string" && data.refresh_token) {
                this.settings.tokens.refreshToken = data.refresh_token;
                await this.setSecret(LEGACY_SECRET_KEYS.refreshToken, data.refresh_token);
            }
            await this.saveSettings();
            this.lastAuthError = "";
            return data.access_token;
        } catch (e: unknown) {
            console.error("Token refresh failed:", e);
            const msg = e instanceof Error ? e.message : "";
            this.lastAuthError = this.sanitizeErrorText(
                msg ? `Token refresh failed: ${msg}` : "Token refresh failed",
                [clientSecret, refreshToken]
            );
            return "";
        }
    }

    public async parseAndApplyCredentialsJson(jsonText: string): Promise<boolean> {
        try {
            const parsed: unknown = JSON.parse(jsonText);
            if (!isRecord(parsed)) {
                throw new Error("Invalid credentials JSON");
            }
            const client = isRecord(parsed.web)
                ? parsed.web
                : (isRecord(parsed.installed) ? parsed.installed : parsed);

            if (typeof client.client_id === "string") this.settings.clientId = client.client_id.trim();
            if (typeof client.client_secret === "string") {
                this.settings.clientSecret = client.client_secret.trim();
                await this.setSecret(LEGACY_SECRET_KEYS.clientSecret, client.client_secret.trim());
            }
            if (Array.isArray(client.redirect_uris) && typeof client.redirect_uris[0] === "string") {
                this.settings.redirectUri = client.redirect_uris[0].trim();
            }
            this.settings.rawCredentialsJson = jsonText;

            await this.setSecret(LEGACY_SECRET_KEYS.googleCredentials, jsonText);
            await this.saveSettings();
            new Notice("Google Credentials parsed and saved! 🔐");
            return true;
        } catch (e) {
            new Notice("Invalid credentials JSON format.");
            return false;
        }
    }

    public buildAuthUrl(clientId: string, redirectUri: string): string {
        const allScopes = new Set([
            ...(this.settings.requestedScopes || []),
            ...DEFAULT_SETTINGS.requestedScopes
        ]);
        allScopes.delete("https://www.googleapis.com/auth/googlehealth.activity.readonly");
        allScopes.delete("https://www.googleapis.com/auth/googlehealth.mindfulness.readonly");
        allScopes.delete("https://www.googleapis.com/auth/googlehealth.mindfulness.writeonly");
        allScopes.add("https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly");
        allScopes.add("https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly");
        const cleanScopes = Array.from(allScopes).filter(s => s && s.trim() !== "");
        this.settings.requestedScopes = cleanScopes;

        return `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&response_type=code&scope=${encodeURIComponent(cleanScopes.join(" "))}&access_type=offline&prompt=consent`;
    }

    public extractAuthCodeFromInput(rawInput: string): { code?: string; error?: string } {
        const trimmed = (rawInput || "").trim();
        if (!trimmed) return {};

        if (/^https?:\/\//i.test(trimmed)) {
            try {
                const parsed = new URL(trimmed);
                const error = parsed.searchParams.get("error");
                if (error) return { error };
                const code = parsed.searchParams.get("code");
                if (code) return { code: code.trim() };
            } catch {
                // fall through
            }
        }

        if (trimmed.startsWith("?") || trimmed.includes("code=") || trimmed.includes("error=")) {
            const qIdx = trimmed.indexOf("?");
            const query = qIdx >= 0 ? trimmed.slice(qIdx + 1) : trimmed;
            const params = new URLSearchParams(query);
            const error = params.get("error");
            if (error) return { error };
            const code = params.get("code");
            if (code) return { code: code.trim() };
        }

        if (trimmed.includes("%")) {
            try {
                return { code: decodeURIComponent(trimmed) };
            } catch {
                // fall through
            }
        }

        return { code: trimmed };
    }

    public async exchangeAuthCode(
        authCode: string,
        clientId?: string,
        clientSecret?: string,
        redirectUri?: string
    ): Promise<{ ok: boolean; error?: string; status?: number }> {
        const resolvedClientId = (clientId ?? this.settings.clientId ?? "").trim();
        const resolvedClientSecret = (clientSecret || this.settings.clientSecret || await this.getSecret(LEGACY_SECRET_KEYS.clientSecret) || "").trim();
        const resolvedRedirectUri = (redirectUri ?? this.settings.redirectUri ?? "http://localhost:8092").trim();

        if (!resolvedClientId || !resolvedClientSecret) {
            return { ok: false, error: "Please enter Client ID & Secret in settings first." };
        }

        const body = new URLSearchParams({
            code: authCode.trim(),
            client_id: resolvedClientId,
            client_secret: resolvedClientSecret,
            redirect_uri: resolvedRedirectUri,
            grant_type: "authorization_code"
        });

        let tokenRes: RequestUrlResponse;
        try {
            tokenRes = await requestUrl({
                url: "https://oauth2.googleapis.com/token",
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: body.toString(),
                throw: false
            });
        } catch (err: unknown) {
            const errObj = isRecord(err) ? err : null;
            const errResp = errObj && isRecord(errObj.response) ? errObj.response : null;
            const errText = (typeof errObj?.text === "string" ? errObj.text : "") ||
                (typeof errResp?.text === "string" ? errResp.text : "");
            const errJson = errObj?.json !== undefined ? JSON.stringify(errObj.json) : "";
            const errMsg = err instanceof Error
                ? err.message
                : (typeof errObj?.message === "string" ? errObj.message : String(err));
            const fullErr = errText || errJson || errMsg;
            const status = typeof errObj?.status === "number" ? errObj.status : 500;
            console.error("[Health Connect] Token exchange HTTP error:", fullErr);
            return { ok: false, error: fullErr, status };
        }

        if (!tokenRes || tokenRes.status !== 200) {
            const errText = tokenRes?.text || String(tokenRes?.status || "Unknown");
            console.error("[Health Connect] Failed to exchange token:", errText);
            return { ok: false, error: errText, status: tokenRes?.status || 500 };
        }

        const data = this.parseResponseJson(tokenRes);
        if (!data || typeof data.access_token !== "string") {
            return { ok: false, error: "Invalid token exchange response.", status: 500 };
        }
        const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 3600;
        const refreshToken = typeof data.refresh_token === "string"
            ? data.refresh_token
            : (this.settings.tokens?.refreshToken || "");
        this.settings.tokens = {
            accessToken: data.access_token,
            refreshToken,
            expiresAt: Date.now() + (expiresIn * 1000),
            grantedScopes: typeof data.scope === "string" && data.scope.trim()
                ? data.scope.trim().split(/\s+/)
                : this.settings.tokens?.grantedScopes
        };

        if (this.settings.tokens.refreshToken) {
            await this.setSecret(LEGACY_SECRET_KEYS.refreshToken, this.settings.tokens.refreshToken);
        }
        if (resolvedClientSecret) {
            await this.setSecret(LEGACY_SECRET_KEYS.clientSecret, resolvedClientSecret);
        }
        this.lastAuthError = "";
        await this.saveSettings();
        return { ok: true };
    }

    public async completeMobileOAuth(rawInput: string): Promise<boolean> {
        const { code, error } = this.extractAuthCodeFromInput(rawInput);
        if (error) {
            new Notice(`Google Health authorization error: ${error}`);
            return false;
        }
        if (!code) {
            new Notice("Could not find an authorization code in the pasted input.");
            return false;
        }

        const result = await this.exchangeAuthCode(code);
        if (!result.ok) {
            new Notice(`Token exchange failed: ${result.error || "Unknown error"}`);
            return false;
        }

        new Notice("Google Health Connected Successfully! 🟢");
        return true;
    }

    private getNodeRequire(): NodeRequireFn | null {
        if (!Platform.isDesktopApp) return null;
        const win = window as Window & { require?: NodeRequireFn };
        if (typeof win.require === "function") return win.require;
        if (typeof require === "function") return require as NodeRequireFn;
        return null;
    }

    private openExternalAuthUrl(authUrl: string): void {
        if (Platform.isDesktopApp) {
            try {
                const nodeRequire = this.getNodeRequire();
                const electron = nodeRequire ? (nodeRequire("electron") as ElectronModuleLike | null) : null;
                if (electron?.shell?.openExternal) {
                    electron.shell.openExternal(authUrl);
                    return;
                }
            } catch {
                // fall back to window.open
            }
        }
        window.open(authUrl, "_blank");
    }

    public async startOAuthFlow(isUserGesture: boolean = true): Promise<void> {
        if (!isUserGesture) {
            console.warn("[Health Connect] OAuth flow blocked: requires explicit user gesture.");
            return;
        }

        const clientId = (this.settings.clientId || "").trim();
        const clientSecret = (this.settings.clientSecret || await this.getSecret(LEGACY_SECRET_KEYS.clientSecret) || "").trim();
        const redirectUri = (this.settings.redirectUri || "http://localhost:8092").trim();

        if (!clientId || !clientSecret) {
            new Notice("Please enter Client ID & Secret in settings first.");
            return;
        }

        const authUrl = this.buildAuthUrl(clientId, redirectUri);

        if (Platform.isMobileApp || !Platform.isDesktopApp) {
            new MobileOAuthModal(
                this.app,
                authUrl,
                (input) => this.completeMobileOAuth(input),
                () => this.testConnection()
            ).open();
            return;
        }

        if (this.isAuthenticating) {
            new Notice("Google Health authorization is already waiting for login in your browser. ⏳");
            return;
        }

        const nodeRequire = this.getNodeRequire();
        const http = Platform.isDesktopApp && nodeRequire ? (nodeRequire("http") as HttpModuleLike | null) : null;
        if (!http || typeof http.createServer !== "function") {
            new MobileOAuthModal(
                this.app,
                authUrl,
                (input) => this.completeMobileOAuth(input),
                () => this.testConnection()
            ).open();
            return;
        }

        if (this.activeServer) {
            try { this.activeServer.close(); } catch (e) {}
            this.activeServer = null;
        }

        this.isAuthenticating = true;

        let listenPort = 8092;
        try {
            const parsedRedirect = new URL(redirectUri);
            if (parsedRedirect.port) {
                listenPort = Number(parsedRedirect.port) || 8092;
            }
        } catch {
            // keep default 8092
        }

        const cleanup = () => {
            if (this.activeServer === server) {
                try { server.close(); } catch (e) {}
                this.activeServer = null;
            }
            this.isAuthenticating = false;
        };

        const server: DesktopOAuthServer = http.createServer(async (req: IncomingOAuthRequest, res: OutgoingOAuthResponse) => {
            const parsedUrl = new URL(req.url || "/", `http://localhost:${listenPort}`);
            if (parsedUrl.pathname === "/favicon.ico") {
                res.writeHead(404);
                res.end();
                return;
            }

            const authCode = parsedUrl.searchParams.get("code");
            const error = parsedUrl.searchParams.get("error");

            if (error) {
                res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
                res.end(`<h1>Authentication Failed</h1><p>${escapeHtml(error)}</p>`);
                cleanup();
                new Notice(`Google Health authorization error: ${error}`);
                return;
            }

            if (authCode) {
                try {
                    const exchange = await this.exchangeAuthCode(authCode, clientId, clientSecret, redirectUri);
                    if (!exchange.ok) {
                        res.writeHead(exchange.status || 500, { "Content-Type": "text/html; charset=utf-8" });
                        res.end(`<h1>Token Exchange Failed</h1><p>${escapeHtml(exchange.error || "Unknown")}</p><p><small>Client: ${escapeHtml(clientId.substring(0, 15))}...</small></p>`);
                        cleanup();
                        new Notice(`Failed to exchange token (${exchange.status || 500}): ${exchange.error || "Unknown"}`);
                        return;
                    }

                    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
                    res.end("<h1>Authentication Successful!</h1><p>You can close this tab and return to Obsidian.</p>");
                    cleanup();
                    new Notice("Google Health Connected Successfully! 🟢");
                } catch (e: unknown) {
                    console.error("[Health Connect] Token exchange exception:", e);
                    cleanup();
                    const msg = e instanceof Error ? e.message : String(e);
                    new Notice("Token exchange error: " + msg);
                }
            } else {
                res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
                res.end("<h1>Authentication Failed</h1><p>No authorization code received.</p>");
                cleanup();
            }
        });

        server.on("error", (err: OAuthServerError) => {
            console.error("OAuth server error:", err);
            cleanup();
            new Notice("OAuth Server Notice: " + (err.code === "EADDRINUSE" ? `Port ${listenPort} busy, retrying...` : (err.message || "Unknown server error")));
        });

        this.activeServer = server;

        server.listen(listenPort, () => {
            this.openExternalAuthUrl(authUrl);
            new Notice("Opening browser for Google Health authorization...");
        });

        window.setTimeout(() => {
            if (this.activeServer === server) {
                cleanup();
            }
        }, 120000);
    }

    public dispose(): void {
        if (this.activeServer) {
            try { this.activeServer.close(); } catch {}
            this.activeServer = null;
        }
        this.isAuthenticating = false;
    }

    public async testConnection(): Promise<{ ok: boolean; message: string }> {
        const token = await this.getAccessToken();
        if (!token) {
            return {
                ok: false,
                message: this.lastAuthError || "No valid token. Please connect Google Account."
            };
        }

        try {
            const res = await requestUrl({
                url: "https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=" + encodeURIComponent(token),
                method: "GET",
                throw: false
            });
            if (res.status === 200) return { ok: true, message: "Google Health API connection active! 🟢" };
            return { ok: false, message: `Status code ${res.status}` };
        } catch (e: unknown) {
            return { ok: false, message: e instanceof Error ? e.message : String(e) };
        }
    }

    public isConnected(): boolean {
        const hasClientId = Boolean(this.settings.clientId?.trim());
        const hasAccessToken = Boolean(this.settings.tokens?.accessToken?.trim());
        const hasRefreshToken = Boolean(this.settings.tokens?.refreshToken?.trim());
        const hasClientSecret = Boolean(this.settings.clientSecret?.trim());

        return hasClientId && (hasClientSecret || hasAccessToken) && (hasAccessToken || hasRefreshToken);
    }

    public async setSecret(key: string, val: string): Promise<void> {
        const scopedKey = this.getVaultSecretKey(key);
        const secretStorage = (this.app as Partial<App>).secretStorage;
        if (secretStorage && typeof secretStorage.setSecret === 'function') {
            try {
                await Promise.resolve(secretStorage.setSecret(scopedKey, val));
                return;
            } catch {}
        }
        // Fallback to in-memory settings
        const normalizedBase = normalizeSecretBaseKey(key);
        if (normalizedBase === "refresh-token") {
            if (!this.settings.tokens) this.settings.tokens = {};
            this.settings.tokens.refreshToken = val;
        } else if (normalizedBase === "client-secret") {
            this.settings.clientSecret = val;
        } else if (normalizedBase === "google-credentials") {
            this.settings.rawCredentialsJson = val;
        }
    }

    public async getSecret(key: string): Promise<string> {
        const scopedKey = this.getVaultSecretKey(key);
        const secretStorage = (this.app as Partial<App>).secretStorage;
        if (secretStorage && typeof secretStorage.getSecret === 'function') {
            try {
                const s = await Promise.resolve(secretStorage.getSecret(scopedKey));
                if (s) return s;
            } catch {}
        }
        // Fallback to in-memory settings
        const normalizedBase = normalizeSecretBaseKey(key);
        if (normalizedBase === "refresh-token") {
            return this.settings.tokens?.refreshToken || "";
        } else if (normalizedBase === "client-secret") {
            return this.settings.clientSecret || "";
        } else if (normalizedBase === "google-credentials") {
            return this.settings.rawCredentialsJson || "";
        }
        return "";
    }
}
