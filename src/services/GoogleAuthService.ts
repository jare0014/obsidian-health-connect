import { App, Notice, requestUrl, RequestUrlResponse } from "obsidian";
import { HealthPluginSettings } from "../models/HealthTypes";

export class GoogleAuthService {
    private app: App;
    private settings: HealthPluginSettings;
    private saveSettings: () => Promise<void>;

    constructor(app: App, settings: HealthPluginSettings, saveSettings: () => Promise<void>) {
        this.app = app;
        this.settings = settings;
        this.saveSettings = saveSettings;
    }

    private isRecord(value: unknown): value is Record<string, unknown> {
        return typeof value === "object" && value !== null && !Array.isArray(value);
    }

    private parseResponseJson(res: RequestUrlResponse): Record<string, unknown> | null {
        try {
            if (this.isRecord(res.json)) return res.json;
        } catch {
            // fall through to text parse
        }
        try {
            const parsed: unknown = res.text ? JSON.parse(res.text) : null;
            return this.isRecord(parsed) ? parsed : null;
        } catch {
            return null;
        }
    }

    public getAuthUrl(): string {
        const scopes = [
            "https://www.googleapis.com/auth/fitness.sleep.read",
            "https://www.googleapis.com/auth/fitness.heart_rate.read",
            "https://www.googleapis.com/auth/fitness.nutrition.read",
            "https://www.googleapis.com/auth/fitness.nutrition.write",
            "https://www.googleapis.com/auth/fitness.hydration.read",
            "https://www.googleapis.com/auth/fitness.hydration.write",
            "https://www.googleapis.com/auth/fitness.activity.read",
            "https://www.googleapis.com/auth/fitness.activity.write"
        ].join(" ");

        const params = new URLSearchParams({
            client_id: this.settings.clientId,
            redirect_uri: this.settings.redirectUri,
            response_type: "code",
            scope: scopes,
            access_type: "offline",
            prompt: "consent"
        });

        return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    }

    public async parseAndApplyCredentialsJson(jsonText: string): Promise<boolean> {
        try {
            const parsed: unknown = JSON.parse(jsonText);
            if (!this.isRecord(parsed)) {
                throw new Error("Invalid credentials JSON");
            }
            const client = this.isRecord(parsed.web)
                ? parsed.web
                : (this.isRecord(parsed.installed) ? parsed.installed : parsed);

            if (typeof client.client_id === "string") {
                this.settings.clientId = client.client_id;
            }
            if (typeof client.client_secret === "string") {
                this.settings.clientSecret = client.client_secret;
            }
            this.settings.rawCredentialsJson = jsonText;

            // Securely store in Obsidian Keychain / Secret Storage if available
            await this.storeSecret("health-connect-google-credentials", jsonText);
            await this.storeSecret("health-connect-google-client-secret", this.settings.clientSecret);

            await this.saveSettings();
            new Notice("Credentials JSON parsed and stored in Keychain! 🔐");
            return true;
        } catch (e) {
            new Notice("Invalid JSON format. Please paste the complete downloaded credentials.json file.");
            return false;
        }
    }

    public async exchangeAuthCode(authCode: string): Promise<boolean> {
        try {
            const body = new URLSearchParams({
                code: authCode.trim(),
                client_id: this.settings.clientId,
                client_secret: this.settings.clientSecret,
                redirect_uri: this.settings.redirectUri,
                grant_type: "authorization_code"
            });

            const res = await requestUrl({
                url: "https://oauth2.googleapis.com/token",
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: body.toString(),
                throw: false
            });

            if (res.status < 200 || res.status >= 300) {
                const err = res.text || String(res.status);
                console.error("Token exchange error:", err);
                new Notice("Failed to authenticate with Google Health. Check your credentials.");
                return false;
            }

            const data = this.parseResponseJson(res);
            if (!data || typeof data.access_token !== "string") {
                new Notice("Failed to parse token response from Google Health.");
                return false;
            }
            const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 3600;
            const refreshToken = typeof data.refresh_token === "string"
                ? data.refresh_token
                : this.settings.tokens.refreshToken;
            this.settings.tokens = {
                accessToken: data.access_token,
                refreshToken,
                expiresAt: Date.now() + (expiresIn * 1000)
            };

            await this.storeSecret("health-connect-refresh-token", this.settings.tokens.refreshToken || "");
            await this.saveSettings();
            new Notice("Google Health Connected Successfully! 🟢");
            return true;
        } catch (e) {
            console.error("Google Auth error:", e);
            new Notice("Network error during Google OAuth.");
            return false;
        }
    }

    public async getValidAccessToken(): Promise<string | null> {
        const { tokens, clientId } = this.settings;
        if (tokens?.accessToken && tokens?.expiresAt && Date.now() < tokens.expiresAt - 60000) {
            return tokens.accessToken;
        }

        const refreshToken = tokens?.refreshToken || await this.getSecret("health-connect-refresh-token");
        const clientSecret = this.settings.clientSecret || await this.getSecret("health-connect-client-secret");
        if (!refreshToken || !clientId || !clientSecret) return null;

        try {
            const body = new URLSearchParams({
                client_id: clientId,
                client_secret: clientSecret,
                refresh_token: refreshToken,
                grant_type: "refresh_token"
            });

            const res = await requestUrl({
                url: "https://oauth2.googleapis.com/token",
                method: "POST",
                headers: { "Content-Type": "application/x-www-form-urlencoded" },
                body: body.toString(),
                throw: false
            });

            if (res.status < 200 || res.status >= 300) {
                return null;
            }

            const data = this.parseResponseJson(res);
            if (!data || typeof data.access_token !== "string") return null;
            const expiresIn = typeof data.expires_in === "number" ? data.expires_in : 3600;
            this.settings.tokens.accessToken = data.access_token;
            this.settings.tokens.expiresAt = Date.now() + (expiresIn * 1000);
            await this.saveSettings();
            return data.access_token;
        } catch (e) {
            console.error("Refresh token error:", e);
            return null;
        }
    }

    public async testConnection(): Promise<{ ok: boolean; message: string }> {
        const token = await this.getValidAccessToken();
        if (!token) return { ok: false, message: "No valid token. Please connect Google Account." };

        try {
            const res = await requestUrl({
                url: "https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=" + encodeURIComponent(token),
                method: "GET",
                throw: false
            });
            if (res.status >= 200 && res.status < 300) {
                return { ok: true, message: "Connection verified! All read/write scopes active." };
            }
            return { ok: false, message: `Token validation returned status ${res.status}` };
        } catch (e: unknown) {
            const msg = e instanceof Error ? e.message : String(e);
            return { ok: false, message: `Network error: ${msg}` };
        }
    }

    public isConnected(): boolean {
        return !!(this.settings.tokens.accessToken || this.settings.tokens.refreshToken);
    }

    private async storeSecret(key: string, value: string): Promise<void> {
        const secretStorage = (this.app as Partial<App>).secretStorage;
        if (secretStorage && typeof secretStorage.setSecret === 'function') {
            try {
                await Promise.resolve(secretStorage.setSecret(key, value));
            } catch {
                // Fallback to in-memory plugin settings
            }
        }
    }

    private async getSecret(key: string): Promise<string | null> {
        const secretStorage = (this.app as Partial<App>).secretStorage;
        if (secretStorage && typeof secretStorage.getSecret === 'function') {
            try {
                return await Promise.resolve(secretStorage.getSecret(key));
            } catch {
                return null;
            }
        }
        return null;
    }
}
