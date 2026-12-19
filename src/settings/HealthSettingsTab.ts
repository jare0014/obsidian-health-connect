import { App, PluginSettingTab, Setting, Notice, Platform } from "obsidian";
import type { SettingDefinitionItem } from "obsidian";
import HealthConnectPlugin from "../main";
import { HealthDashboardProcessor } from "../views/HealthDashboardProcessor";
import { FormulaEvaluator } from "../services/FormulaEvaluator";
import { CalculatedMetric, DashboardCard, BIOMETRIC_CATALOG, getCatalogAcceptedScopes, getUnmappedBiometrics } from "../models/HealthSettings";
import {
    claimAutoSyncOwnership,
    getAutoSyncOwnerDisplayLabel,
    getDevicePlatformLabel,
    getOrCreateDeviceId,
    isOwnedByAnotherDevice
} from "../services/AutoSyncOwnership";

type HealthSettingControlKey =
    | "dashboardDateRange"
    | "dashboardExcludeWeekends"
    | "enableAppleHealthIngest"
    | "appleHealthDropFolder"
    | "appleHealthAutoArchive"
    | "appleHealthArchiveFolder"
    | "autoSyncOnStartup"
    | "enableBidirectionalWorkouts"
    | "dailyNotesFolder"
    | "dailyNoteTemplate"
    | "googleHealthSyncStyle"
    | "googleHealthSyncInterval";

const AVAILABLE_OAUTH_SCOPES: ReadonlyArray<{ label: string; scope: string }> = [
    { label: "Sleep (Read)", scope: "https://www.googleapis.com/auth/googlehealth.sleep.readonly" },
    { label: "HRV & Vitals (Read)", scope: "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly" },
    { label: "Activity & Fitness (Read)", scope: "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly" },
    { label: "Activity & Fitness (Write)", scope: "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly" },
    { label: "Body Measurements (Read)", scope: "https://www.googleapis.com/auth/googlehealth.body_measurements.readonly" },
    { label: "Nutrition (Read)", scope: "https://www.googleapis.com/auth/googlehealth.nutrition.readonly" },
    { label: "Nutrition (Write)", scope: "https://www.googleapis.com/auth/googlehealth.nutrition.writeonly" },
    { label: "Mindfulness (Read)", scope: "https://www.googleapis.com/auth/googlehealth.mindfulness.readonly" }
];

const METRIC_CARD_DEFAULTS: Record<string, { unit: string; agg: DashboardCard["agg"]; chart: DashboardCard["chartType"]; color: string }> = {
    Sleep_hours: { unit: "hrs", agg: "average", chart: "line", color: "#10b981" },
    Deep_sleep: { unit: "hrs", agg: "average", chart: "line", color: "#38bdf8" },
    HRV: { unit: "ms", agg: "average", chart: "line", color: "#f59e0b" },
    caffeine: { unit: "mg", agg: "average", chart: "bar", color: "#eab308" },
    active_minutes: { unit: "m", agg: "average", chart: "bar", color: "#10b981" },
    workout: { unit: "m", agg: "sum", chart: "bar", color: "#f97316" },
    calories: { unit: "kcal", agg: "average", chart: "bar", color: "#ef4444" },
    calories_burned: { unit: "kcal", agg: "average", chart: "bar", color: "#ef4444" },
    hydration: { unit: "oz", agg: "sum", chart: "bar", color: "#06b6d4" },
    protein: { unit: "g", agg: "average", chart: "bar", color: "#8b5cf6" },
    steps: { unit: "steps", agg: "sum", chart: "bar", color: "#3b82f6" },
    weight: { unit: "lbs", agg: "last", chart: "line", color: "#ec4899" },
    blood_pressure: { unit: "mmHg", agg: "last", chart: "line", color: "#e11d48" },
    spo2: { unit: "%", agg: "average", chart: "line", color: "#0284c7" },
    blood_oxygen: { unit: "%", agg: "average", chart: "line", color: "#0284c7" },
    respiratory_rate: { unit: "br/m", agg: "average", chart: "line", color: "#14b8a6" },
    body_temperature: { unit: "°F", agg: "average", chart: "line", color: "#f97316" },
    blood_glucose: { unit: "mg/dL", agg: "average", chart: "line", color: "#a855f7" },
    bmr: { unit: "kcal", agg: "last", chart: "bar", color: "#64748b" },
    basal_metabolic_rate: { unit: "kcal", agg: "last", chart: "bar", color: "#64748b" }
};

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class HealthSettingsTab extends PluginSettingTab {
    plugin: HealthConnectPlugin;
    private isAddingMetric: boolean = false;
    private isCreatingFormula: boolean = false;

    constructor(app: App, plugin: HealthConnectPlugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    /**
     * Declarative settings definitions for Obsidian 1.13+ Settings Search and UI rendering.
     */
    getSettingDefinitions(): SettingDefinitionItem[] {
        const s = this.plugin.settings;
        const isWatchedFolderEnabled = (): boolean => Boolean(this.plugin.settings.enableAppleHealthIngest);
        const isAutomaticSync = (): boolean => this.plugin.settings.googleHealthSyncStyle === "automatic";

        return [
            {
                type: "group",
                heading: "Health Connect Overview",
                items: [
                    {
                        name: "Support the Developer",
                        searchable: false,
                        render: (setting) => this.renderBlockInSetting(setting, (el) => this.renderSponsorCard(el))
                    }
                ]
            },
            {
                type: "group",
                heading: "📊 Dashboard Display & Layout",
                items: [
                    {
                        name: "Embed Dashboard Codeblock & Live Preview",
                        desc: "Copy the health-dashboard codeblock or generate a live preview.",
                        aliases: ["health-dashboard", "codeblock", "live preview", "embed"],
                        render: (setting) => this.renderBlockInSetting(setting, (el) => this.renderCodeblockCard(el))
                    },
                    {
                        name: "Date Range (Days)",
                        desc: "Number of past days to query and display on the dashboard (default rolling window).",
                        aliases: ["days", "rolling window", "lookback"],
                        control: {
                            type: "slider",
                            key: "dashboardDateRange" satisfies HealthSettingControlKey,
                            min: 7,
                            max: 30,
                            step: 1,
                            defaultValue: 14
                        }
                    },
                    {
                        name: "Exclude Weekends",
                        desc: "Toggle whether Saturday and Sunday are excluded from calculated baseline averages.",
                        aliases: ["weekends", "saturday", "sunday", "baseline"],
                        control: {
                            type: "toggle",
                            key: "dashboardExcludeWeekends" satisfies HealthSettingControlKey,
                            defaultValue: false
                        }
                    }
                ]
            },
            {
                type: "group",
                heading: "Metrics & Cards Display Config",
                items: [
                    {
                        name: "Dashboard Metric Cards",
                        desc: "Configure KPI cards, chart types, aggregation methods, colors, and card order.",
                        aliases: ["cards", "metrics", "kpi", "charts", "add metric card"],
                        render: (setting) => this.renderBlockInSetting(setting, (el) => this.renderCardsTableSection(el))
                    }
                ]
            },
            {
                type: "group",
                heading: "🧮 Custom Calculated Metrics (Formula Builder)",
                items: [
                    {
                        name: "Custom Calculated Metrics (Formula Builder)",
                        desc: "Create calculated metrics using formulas, rolling window lookbacks, and frontmatter writeback.",
                        aliases: ["formula", "calculated metrics", "rolling_max", "rolling_min", "rolling_avg", "rolling_sum"],
                        render: (setting) => this.renderBlockInSetting(setting, (el) => this.renderFormulasSection(el))
                    }
                ]
            },
            {
                type: "group",
                heading: "📁 Watched Folder JSON Ingestion (Offline / Apple Health / Custom)",
                items: [
                    {
                        name: "Mobile Wearable Cloud Linking Guide",
                        desc: "Connect Garmin, Apple Health, Withings, Oura, or Whoop via Health Connect.",
                        aliases: ["garmin", "apple health", "withings", "oura", "whoop", "cloud linking"],
                        render: (setting) => this.renderBlockInSetting(setting, (el) => this.renderCloudLinkingGuide(el))
                    },
                    {
                        name: "Enable Watched Folder JSON Ingestion",
                        desc: "Monitor a vault folder for incoming JSON files exported by automated shortcuts or sync folders (iCloud, Google Drive, OneDrive, Obsidian Sync).",
                        aliases: ["apple health", "watched folder", "json ingestion", "drop folder"],
                        control: {
                            type: "toggle",
                            key: "enableAppleHealthIngest" satisfies HealthSettingControlKey,
                            defaultValue: false
                        }
                    },
                    {
                        name: "Watched Drop Folder",
                        desc: "The vault folder where health JSON export files are placed.",
                        aliases: ["drop folder", "apple health folder", "json folder"],
                        visible: isWatchedFolderEnabled,
                        control: {
                            type: "text",
                            key: "appleHealthDropFolder" satisfies HealthSettingControlKey,
                            placeholder: "00_Imports/Health",
                            defaultValue: "00_Imports/Health"
                        }
                    },
                    {
                        name: "Auto-Archive Processed Files",
                        desc: "Automatically move processed JSON files into an archive subfolder to prevent re-importing duplicate entries.",
                        aliases: ["archive", "processed files"],
                        visible: isWatchedFolderEnabled,
                        control: {
                            type: "toggle",
                            key: "appleHealthAutoArchive" satisfies HealthSettingControlKey,
                            defaultValue: true
                        }
                    },
                    {
                        name: "Archive Folder",
                        desc: "Subfolder where processed files are moved.",
                        aliases: ["archive folder"],
                        visible: isWatchedFolderEnabled,
                        control: {
                            type: "text",
                            key: "appleHealthArchiveFolder" satisfies HealthSettingControlKey,
                            placeholder: "00_Imports/Health/Archive",
                            defaultValue: "00_Imports/Health/Archive"
                        }
                    },
                    {
                        name: "Scan Drop Folder Now",
                        desc: "Manually trigger an immediate scan of the watched folder to parse and apply any pending JSON files.",
                        aliases: ["scan drop folder", "ingest json"],
                        visible: isWatchedFolderEnabled,
                        render: (setting) => this.attachScanDropFolderControl(setting)
                    },
                    {
                        name: "Offline Watched Folder Automation Guide",
                        desc: "Set up Apple Shortcuts or custom JSON exports for offline health ingestion.",
                        aliases: ["apple shortcuts", "ios shortcut", "json keys"],
                        visible: isWatchedFolderEnabled,
                        render: (setting) => this.renderBlockInSetting(setting, (el) => this.renderShortcutsGuide(el))
                    }
                ]
            },
            {
                type: "group",
                heading: "🌐 Google Health API & OAuth 2.0",
                items: [
                    {
                        name: "Connection Status",
                        desc: this.getConnectionStatusDesc(),
                        aliases: ["oauth", "connect google", "re-authorize", "test connection"],
                        render: (setting) => this.attachConnectionStatusControls(setting)
                    },
                    {
                        name: "Google Health OAuth Scopes",
                        desc: "Configure requested read and write scopes for Google Health API.",
                        aliases: ["scopes", "permissions", "sleep", "hrv", "nutrition", "mindfulness"],
                        render: (setting) => this.renderBlockInSetting(setting, (el) => this.renderScopesBlock(el))
                    },
                    {
                        name: "Client ID",
                        desc: "Google OAuth Client ID (masked for privacy on screen)",
                        aliases: ["google client id", "oauth client"],
                        render: (setting) => this.attachClientIdControl(setting)
                    },
                    {
                        name: "Client Secret",
                        desc: "Google OAuth Client Secret (stored securely in Obsidian Keychain 🔐)",
                        aliases: ["google client secret", "keychain"],
                        render: (setting) => this.attachClientSecretControl(setting)
                    },
                    {
                        name: "Or Paste Full Client JSON",
                        desc: this.getClientJsonDesc(),
                        aliases: ["credentials.json", "client json", "oauth json"],
                        render: (setting) => this.attachClientJsonControl(setting)
                    },
                    {
                        name: "Step-by-Step Google Cloud Setup Guide",
                        desc: "Instructions for creating a Google Cloud Project, enabling Google Health API, and configuring OAuth credentials.",
                        aliases: ["gcp", "google cloud console", "setup guide", "redirect uri"],
                        render: (setting) => this.renderBlockInSetting(setting, (el) => this.renderGcpInstructionsGuide(el))
                    }
                ]
            },
            {
                type: "group",
                heading: "🔄 Synchronization & Historical Backfill",
                items: [
                    {
                        name: "Auto-Sync Paused Notice",
                        searchable: false,
                        visible: () => isOwnedByAnotherDevice(this.plugin.settings, this.resolveCurrentDeviceId()),
                        render: (setting) => this.renderBlockInSetting(setting, (el) => this.renderOwnershipBanner(el))
                    },
                    {
                        name: "Auto-Sync on Startup",
                        desc: this.getAutoSyncStartupDesc(),
                        aliases: ["startup sync", "auto-sync", "multi-device"],
                        control: {
                            type: "toggle",
                            key: "autoSyncOnStartup" satisfies HealthSettingControlKey,
                            defaultValue: false
                        }
                    },
                    {
                        name: "Bidirectional Workout Sync",
                        desc: "Automatically reconcile frontmatter workouts with Google Health API, uploading unrecorded local workouts and merging cloud workouts.",
                        aliases: ["workouts", "reconcile", "exercise"],
                        control: {
                            type: "toggle",
                            key: "enableBidirectionalWorkouts" satisfies HealthSettingControlKey,
                            defaultValue: s.enableBidirectionalWorkouts ?? true
                        }
                    },
                    {
                        name: "Daily Notes Folder",
                        desc: "Folder where daily notes are stored (e.g. 02_Journal/01_Daily). Leave blank to auto-detect from Daily Notes or Periodic Notes plugin.",
                        aliases: ["daily notes", "folder"],
                        control: {
                            type: "text",
                            key: "dailyNotesFolder" satisfies HealthSettingControlKey,
                            placeholder: "02_Journal/01_Daily",
                            defaultValue: ""
                        }
                    },
                    {
                        name: "Daily Note Template",
                        desc: "Optional template file used to initialize daily notes when auto-created. Leave blank to auto-detect from Templater, Journals, or Daily Notes plugin.",
                        aliases: ["template", "templater"],
                        control: {
                            type: "text",
                            key: "dailyNoteTemplate" satisfies HealthSettingControlKey,
                            placeholder: "Templates/Daily Note Template.md",
                            defaultValue: ""
                        }
                    },
                    {
                        name: "Background Sync Schedule",
                        desc: this.getBackgroundSyncScheduleDesc(),
                        aliases: ["schedule", "periodic", "manual", "automatic", "background sync"],
                        control: {
                            type: "dropdown",
                            key: "googleHealthSyncStyle" satisfies HealthSettingControlKey,
                            options: {
                                manual: "Manual (Ribbon & Commands Only)",
                                automatic: "Automatic (Periodic Background Interval)"
                            },
                            defaultValue: "manual"
                        }
                    },
                    {
                        name: "Sync Interval (Minutes)",
                        desc: "How often to fetch and update biometrics in the background (minimum 15 minutes).",
                        aliases: ["interval", "minutes", "frequency"],
                        visible: isAutomaticSync,
                        control: {
                            type: "slider",
                            key: "googleHealthSyncInterval" satisfies HealthSettingControlKey,
                            min: 15,
                            max: 240,
                            step: 5,
                            defaultValue: 60
                        }
                    },
                    {
                        name: "Historical Data Backfill",
                        desc: "Query Google Health v4 REST API day-by-day and write historical biometrics into past daily note frontmatter.",
                        aliases: ["backfill", "past days", "history"],
                        render: (setting) => this.renderBlockInSetting(setting, (el) => this.renderBackfillCard(el))
                    }
                ]
            },
            {
                type: "group",
                heading: "🩺 Biometrics & Frontmatter Field Mapping",
                items: [
                    {
                        name: "Biometrics & Frontmatter Field Mapping",
                        desc: "Map Google Health and health device biometrics to preferred frontmatter keys in daily notes.",
                        aliases: ["mapping", "frontmatter", "spo2", "weight", "resting_heart_rate", "respiratory_rate", "blood_pressure"],
                        render: (setting) => this.renderBlockInSetting(setting, (el) => this.renderBiometricMappingCard(el))
                    }
                ]
            },
            {
                type: "group",
                heading: "🏥 Health Activity Registries & Presets",
                items: [
                    {
                        name: "Health Activity Hub",
                        desc: "Open the central hub to log activities (Nutrition, Workouts, Mindfulness, Sleep), inspect history, or manage registries.",
                        aliases: ["activity hub", "quick log"],
                        render: (setting) => this.attachActivityHubButton(setting)
                    },
                    {
                        name: "Food & Nutrition Registry",
                        desc: "Manage your pre-configured food library, portion sizes, calories, and macronutrient breakdowns.",
                        aliases: ["food registry", "nutrition"],
                        render: (setting) => this.attachFoodRegistryButton(setting)
                    },
                    {
                        name: "Workout & Exercise Registry",
                        desc: "Manage standardized exercises, default durations, estimated calories burned, and Google Health Activity mappings.",
                        aliases: ["workout registry", "exercise presets"],
                        render: (setting) => this.attachWorkoutRegistryButton(setting)
                    },
                    {
                        name: "Mindfulness Registry",
                        desc: "Manage meditation types, breathwork exercises, and default session lengths.",
                        aliases: ["mindfulness registry", "meditation presets"],
                        render: (setting) => this.attachMindfulnessRegistryButton(setting)
                    }
                ]
            }
        ];
    }

    getControlValue(key: string): unknown {
        const s = this.plugin.settings;
        switch (key as HealthSettingControlKey) {
            case "dashboardDateRange":
                return s.dashboardDateRange;
            case "dashboardExcludeWeekends":
                return s.dashboardExcludeWeekends;
            case "enableAppleHealthIngest":
                return s.enableAppleHealthIngest;
            case "appleHealthDropFolder":
                return s.appleHealthDropFolder || "00_Imports/Health";
            case "appleHealthAutoArchive":
                return s.appleHealthAutoArchive;
            case "appleHealthArchiveFolder":
                return s.appleHealthArchiveFolder || "00_Imports/Health/Archive";
            case "autoSyncOnStartup":
                return s.autoSyncOnStartup || false;
            case "enableBidirectionalWorkouts":
                return s.enableBidirectionalWorkouts ?? true;
            case "dailyNotesFolder":
                return s.dailyNotesFolder || "";
            case "dailyNoteTemplate":
                return s.dailyNoteTemplate || "";
            case "googleHealthSyncStyle":
                return s.googleHealthSyncStyle || "manual";
            case "googleHealthSyncInterval":
                return Math.max(15, s.googleHealthSyncInterval || 60);
            default:
                return undefined;
        }
    }

    async setControlValue(key: string, value: unknown): Promise<void> {
        const s = this.plugin.settings;
        switch (key as HealthSettingControlKey) {
            case "dashboardDateRange":
                s.dashboardDateRange = Number(value) || 14;
                await this.plugin.saveSettings();
                return;
            case "dashboardExcludeWeekends":
                s.dashboardExcludeWeekends = Boolean(value);
                await this.plugin.saveSettings();
                return;
            case "enableAppleHealthIngest":
                s.enableAppleHealthIngest = Boolean(value);
                await this.plugin.saveSettings();
                this.refreshTab();
                return;
            case "appleHealthDropFolder":
                s.appleHealthDropFolder = String(value ?? "").trim();
                await this.plugin.saveSettings();
                return;
            case "appleHealthAutoArchive":
                s.appleHealthAutoArchive = Boolean(value);
                await this.plugin.saveSettings();
                return;
            case "appleHealthArchiveFolder":
                s.appleHealthArchiveFolder = String(value ?? "").trim();
                await this.plugin.saveSettings();
                return;
            case "autoSyncOnStartup": {
                const enabled = Boolean(value);
                s.autoSyncOnStartup = enabled;
                if (enabled) {
                    this.claimOwnershipForCurrentDevice();
                }
                await this.plugin.saveSettings();
                this.plugin.setupAutoSync();
                this.refreshTab();
                return;
            }
            case "enableBidirectionalWorkouts":
                s.enableBidirectionalWorkouts = Boolean(value);
                await this.plugin.saveSettings();
                return;
            case "dailyNotesFolder":
                s.dailyNotesFolder = String(value ?? "").trim();
                await this.plugin.saveSettings();
                return;
            case "dailyNoteTemplate":
                s.dailyNoteTemplate = String(value ?? "").trim();
                await this.plugin.saveSettings();
                return;
            case "googleHealthSyncStyle": {
                const style = value === "automatic" ? "automatic" : "manual";
                s.googleHealthSyncStyle = style;
                if (style === "automatic") {
                    this.claimOwnershipForCurrentDevice();
                }
                await this.plugin.saveSettings();
                this.plugin.setupAutoSync();
                this.refreshTab();
                return;
            }
            case "googleHealthSyncInterval":
                s.googleHealthSyncInterval = Math.max(15, Number(value) || 60);
                await this.plugin.saveSettings();
                this.plugin.setupAutoSync();
                return;
        }
    }

    /**
     * Imperative fallback renderer for Obsidian versions older than 1.13.0 and test harnesses.
     */
    display(): void {
        const { containerEl } = this;
        containerEl.empty();

        new Setting(containerEl).setName("Health Connect Overview").setHeading();
        this.renderSponsorCard(containerEl);

        // SECTION: 📊 Dashboard Display & Layout
        new Setting(containerEl).setName("📊 Dashboard Display & Layout").setHeading();
        this.renderCodeblockCard(containerEl);

        new Setting(containerEl)
            .setName("Date Range (Days)")
            .setDesc("Number of past days to query and display on the dashboard (default rolling window).")
            .addSlider(slider => slider
                .setLimits(7, 30, 1)
                .setValue(this.plugin.settings.dashboardDateRange)
                .setDynamicTooltip()
                .onChange(v => this.setControlValue("dashboardDateRange", v))
            );

        new Setting(containerEl)
            .setName("Exclude Weekends")
            .setDesc("Toggle whether Saturday and Sunday are excluded from calculated baseline averages.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.dashboardExcludeWeekends)
                .onChange(v => this.setControlValue("dashboardExcludeWeekends", v))
            );

        // Dashboard Metrics & Cards Display Config Table
        new Setting(containerEl).setName("Metrics & Cards Display Config").setHeading();
        this.renderCardsTableSection(containerEl);

        // SECTION: 🧮 Custom Calculated Metrics (Formula Builder)
        new Setting(containerEl).setName("🧮 Custom Calculated Metrics (Formula Builder)").setHeading();
        this.renderFormulasSection(containerEl);

        // SECTION: 📁 Watched Folder JSON Ingestion (Offline / Apple Health / Custom)
        const appleDetails = containerEl.createEl("details");
        appleDetails.setCssStyles({
            margin: "15px 0 25px 0",
            padding: "12px 16px",
            border: "1px solid var(--background-modifier-border)",
            borderRadius: "8px",
            backgroundColor: "var(--background-secondary)"
        });
        if (this.plugin.settings.enableAppleHealthIngest) appleDetails.open = true;

        const appleSummary = appleDetails.createEl("summary", { text: "▶ 📁 Watched Folder JSON Ingestion (Offline / Apple Health / Custom Exports)" });
        appleSummary.setCssStyles({
            cursor: "pointer",
            fontWeight: "bold",
            color: "var(--text-accent)"
        });

        const appleContainer = appleDetails.createDiv();
        appleContainer.setCssStyles({ marginTop: "10px" });

        appleContainer.createEl("p", {
            text: "Monitor a vault drop folder for incoming health JSON export files (from Apple Shortcuts, automated scripts, or offline trackers) and automatically ingest them into Daily Notes. (Note: Most users prefer effortless hands-free cloud sync—see the mobile app linking guide below.)",
            cls: "setting-item-description"
        });

        this.renderCloudLinkingGuide(appleContainer);

        new Setting(appleContainer)
            .setName("Enable Watched Folder JSON Ingestion")
            .setDesc("Monitor a vault folder for incoming JSON files exported by automated shortcuts or sync folders (iCloud, Google Drive, OneDrive, Obsidian Sync).")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.enableAppleHealthIngest)
                .onChange(val => this.setControlValue("enableAppleHealthIngest", val))
            );

        if (this.plugin.settings.enableAppleHealthIngest) {
            new Setting(appleContainer)
                .setName("Watched Drop Folder")
                .setDesc("The vault folder where health JSON export files are placed.")
                .addText(text => text
                    .setPlaceholder("00_Imports/Health")
                    .setValue(this.plugin.settings.appleHealthDropFolder || "00_Imports/Health")
                    .onChange(val => this.setControlValue("appleHealthDropFolder", val))
                );

            new Setting(appleContainer)
                .setName("Auto-Archive Processed Files")
                .setDesc("Automatically move processed JSON files into an archive subfolder to prevent re-importing duplicate entries.")
                .addToggle(toggle => toggle
                    .setValue(this.plugin.settings.appleHealthAutoArchive)
                    .onChange(val => this.setControlValue("appleHealthAutoArchive", val))
                );

            new Setting(appleContainer)
                .setName("Archive Folder")
                .setDesc("Subfolder where processed files are moved.")
                .addText(text => text
                    .setPlaceholder("00_Imports/Health/Archive")
                    .setValue(this.plugin.settings.appleHealthArchiveFolder || "00_Imports/Health/Archive")
                    .onChange(val => this.setControlValue("appleHealthArchiveFolder", val))
                );

            const scanSetting = new Setting(appleContainer)
                .setName("Scan Drop Folder Now")
                .setDesc("Manually trigger an immediate scan of the watched folder to parse and apply any pending JSON files.");
            this.attachScanDropFolderControl(scanSetting);

            this.renderShortcutsGuide(appleContainer);
        }

        // SECTION: 🌐 Google Health API & OAuth 2.0
        new Setting(containerEl).setName("🌐 Google Health API & OAuth 2.0").setHeading();

        const statusSetting = new Setting(containerEl)
            .setName("Connection Status")
            .setDesc(this.getConnectionStatusDesc());
        this.attachConnectionStatusControls(statusSetting);

        this.renderScopesBlock(containerEl);

        const credsDetails = containerEl.createEl("details");
        credsDetails.setCssStyles({
            margin: "10px 0 15px 0",
            padding: "10px 14px",
            border: "1px solid var(--background-modifier-border)",
            borderRadius: "6px"
        });
        credsDetails.open = true;

        const credsSummary = credsDetails.createEl("summary", { text: "▶ 🔒 Google OAuth Client Credentials (ID, Secret, JSON)" });
        credsSummary.setCssStyles({
            cursor: "pointer",
            fontWeight: "bold",
            color: "var(--text-accent)"
        });

        const credsContainer = credsDetails.createDiv({ cls: "health-creds-container" });
        credsContainer.setCssStyles({ marginTop: "12px" });

        this.attachClientIdControl(
            new Setting(credsContainer)
                .setName("Client ID")
                .setDesc("Google OAuth Client ID (masked for privacy on screen)")
        );

        this.attachClientSecretControl(
            new Setting(credsContainer)
                .setName("Client Secret")
                .setDesc("Google OAuth Client Secret (stored securely in Obsidian Keychain 🔐)")
        );

        this.attachClientJsonControl(
            new Setting(credsContainer)
                .setName("Or Paste Full Client JSON")
                .setDesc(this.getClientJsonDesc())
        );

        this.renderGcpInstructionsGuide(containerEl);

        // SECTION: 🔄 Synchronization & Historical Backfill
        new Setting(containerEl).setName("🔄 Synchronization & Historical Backfill").setHeading();

        if (isOwnedByAnotherDevice(this.plugin.settings, this.resolveCurrentDeviceId())) {
            this.renderOwnershipBanner(containerEl);
        }

        new Setting(containerEl)
            .setName("Auto-Sync on Startup")
            .setDesc(this.getAutoSyncStartupDesc())
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.autoSyncOnStartup || false)
                .onChange(val => this.setControlValue("autoSyncOnStartup", val))
            );

        new Setting(containerEl)
            .setName("Bidirectional Workout Sync")
            .setDesc("Automatically reconcile frontmatter workouts with Google Health API, uploading unrecorded local workouts and merging cloud workouts.")
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.enableBidirectionalWorkouts ?? true)
                .onChange(val => this.setControlValue("enableBidirectionalWorkouts", val))
            );

        new Setting(containerEl)
            .setName("Daily Notes Folder")
            .setDesc("Folder where daily notes are stored (e.g. 02_Journal/01_Daily). Leave blank to auto-detect from Daily Notes or Periodic Notes plugin.")
            .addText(text => text
                .setPlaceholder("02_Journal/01_Daily")
                .setValue(this.plugin.settings.dailyNotesFolder || "")
                .onChange(val => this.setControlValue("dailyNotesFolder", val))
            );

        new Setting(containerEl)
            .setName("Daily Note Template")
            .setDesc("Optional template file used to initialize daily notes when auto-created. Leave blank to auto-detect from Templater, Journals, or Daily Notes plugin.")
            .addText(text => text
                .setPlaceholder("Templates/Daily Note Template.md")
                .setValue(this.plugin.settings.dailyNoteTemplate || "")
                .onChange(val => this.setControlValue("dailyNoteTemplate", val))
            );

        new Setting(containerEl)
            .setName("Background Sync Schedule")
            .setDesc(this.getBackgroundSyncScheduleDesc())
            .addDropdown(dropdown => dropdown
                .addOption("manual", "Manual (Ribbon & Commands Only)")
                .addOption("automatic", "Automatic (Periodic Background Interval)")
                .setValue(this.plugin.settings.googleHealthSyncStyle || "manual")
                .onChange(val => this.setControlValue("googleHealthSyncStyle", val))
            );

        if (this.plugin.settings.googleHealthSyncStyle === "automatic") {
            new Setting(containerEl)
                .setName("Sync Interval (Minutes)")
                .setDesc("How often to fetch and update biometrics in the background (minimum 15 minutes).")
                .addSlider(slider => slider
                    .setLimits(15, 240, 5)
                    .setValue(Math.max(15, this.plugin.settings.googleHealthSyncInterval || 60))
                    .setDynamicTooltip()
                    .onChange(val => this.setControlValue("googleHealthSyncInterval", val))
                );
        }

        this.renderBackfillCard(containerEl);

        // SECTION: 🩺 Biometrics & Frontmatter Field Mapping
        new Setting(containerEl).setName("🩺 Biometrics & Frontmatter Field Mapping").setHeading();
        this.renderBiometricMappingCard(containerEl);

        // SECTION: 🏥 Health Activity Registries & Presets
        new Setting(containerEl).setName("🏥 Health Activity Registries & Presets").setHeading();
        containerEl.createEl("p", {
            text: "Standardize your logged food items, exercises, and mindfulness presets. Use the interactive GUI to add new items, modify calories/macros, or open the unified Health Activity Hub.",
            style: "color: var(--text-muted); font-size: 0.9em; margin-bottom: 12px;"
        });

        this.attachActivityHubButton(
            new Setting(containerEl)
                .setName("Health Activity Hub")
                .setDesc("Open the central hub to log activities (Nutrition, Workouts, Mindfulness, Sleep), inspect history, or manage registries.")
        );

        this.attachFoodRegistryButton(
            new Setting(containerEl)
                .setName("Food & Nutrition Registry")
                .setDesc("Manage your pre-configured food library, portion sizes, calories, and macronutrient breakdowns.")
        );

        this.attachWorkoutRegistryButton(
            new Setting(containerEl)
                .setName("Workout & Exercise Registry")
                .setDesc("Manage standardized exercises, default durations, estimated calories burned, and Google Health Activity mappings.")
        );

        this.attachMindfulnessRegistryButton(
            new Setting(containerEl)
                .setName("Mindfulness Registry")
                .setDesc("Manage meditation types, breathwork exercises, and default session lengths.")
        );
    }

    private refreshTab(): void {
        const updateFn: unknown = Reflect.get(this, "update");
        if (typeof updateFn === "function" && this.getSettingDefinitions().length > 0) {
            (updateFn as () => void).call(this);
        } else {
            this.display();
        }
    }

    private renderBlockInSetting(setting: Setting, renderFn: (hostEl: HTMLElement) => void): void {
        setting.settingEl.empty();
        setting.settingEl.setCssStyles({ display: "block", padding: "0", borderTop: "none" });
        renderFn(setting.settingEl);
    }

    private reportRenderError(error: unknown): void {
        console.error("[Health Connect] Could not render the dashboard configuration:", error);
        new Notice("[Health Connect] Could not render the dashboard configuration.");
    }

    private resolveCurrentDeviceId(): string {
        const pluginWithOwnership = this.plugin as HealthConnectPlugin & {
            getDeviceId?: () => string;
            claimAutoSyncOwnership?: () => boolean;
        };
        return typeof pluginWithOwnership.getDeviceId === "function"
            ? pluginWithOwnership.getDeviceId()
            : getOrCreateDeviceId(this.app);
    }

    private claimOwnershipForCurrentDevice(): void {
        const pluginWithOwnership = this.plugin as HealthConnectPlugin & {
            getDeviceId?: () => string;
            claimAutoSyncOwnership?: () => boolean;
        };
        if (typeof pluginWithOwnership.claimAutoSyncOwnership === "function") {
            pluginWithOwnership.claimAutoSyncOwnership();
        } else {
            claimAutoSyncOwnership(
                this.plugin.settings,
                this.resolveCurrentDeviceId(),
                getDevicePlatformLabel(Platform)
            );
        }
    }

    private getConnectionStatusDesc(): string {
        const isConnected = this.plugin.oauthService.isConnected();
        if (isConnected) {
            return "Authorized and ready to sync with Google Health v4 REST API";
        }
        return Platform.isMobileApp
            ? "Disconnected. Tap Connect to sign in via browser & paste redirect URL/code, or sync tokens from Desktop."
            : "Disconnected. Configure credentials below.";
    }

    private getClientJsonDesc(): string {
        const hasSavedJson = Boolean(
            this.plugin.settings.rawCredentialsJson ||
            (this.plugin.settings.clientId && this.plugin.settings.clientSecret)
        );
        return hasSavedJson
            ? "Credentials JSON is loaded & secured in Obsidian Keychain 🔐. Paste new JSON below only to overwrite."
            : "Alternatively, paste the full downloaded client credentials JSON here.";
    }

    private createMultiDeviceWarningDesc(baseText: string, warningText: string): DocumentFragment {
        return createFragment((frag) => {
            frag.createEl("div", { text: baseText });
            const warnEl = frag.createEl("div");
            warnEl.setCssStyles({
                marginTop: "4px",
                color: "var(--text-warning)",
                fontWeight: "500"
            });
            warnEl.createEl("strong", { text: "⚠️ Multi-device warning: " });
            warnEl.appendText(warningText);
        });
    }

    private getAutoSyncStartupDesc(): DocumentFragment {
        return this.createMultiDeviceWarningDesc(
            "Automatically query and sync today's biometrics (Sleep, HRV, Steps, Workouts) from Google Health when Obsidian launches.",
            "Enable on only one primary device if you sync your vault across Desktop and Mobile (Syncthing, iCloud, Drive). Devices sharing the same configuration folder automatically pause secondary devices; keep secondary devices Off/Manual when using separate per-device configuration folders."
        );
    }

    private getBackgroundSyncScheduleDesc(): DocumentFragment {
        return this.createMultiDeviceWarningDesc(
            "Choose whether to sync manually via ribbon icon/commands or automatically on a periodic background timer.",
            "Enable Automatic on only one primary device if you sync your vault across Desktop and Mobile (Syncthing, iCloud, Drive). Devices sharing the same configuration folder automatically pause secondary devices; keep secondary devices on Manual when using separate per-device configuration folders."
        );
    }

    private renderSponsorCard(containerEl: HTMLElement): void {
        const sponsorCard = containerEl.createDiv({ cls: "health-sponsor-card" });
        const sponsorText = sponsorCard.createDiv({ cls: "health-sponsor-text" });
        const sponsorHeading = sponsorText.createDiv({ text: "❤️ Support the Developer" });
        sponsorHeading.setCssStyles({ fontWeight: "bold", fontSize: "1.05em", marginBottom: "4px" });
        sponsorText.createEl("p", {
            text: "If this plugin saves you time and keeps your health habits on track, consider buying a coffee to support active updates!"
        });

        const sponsorBtn = sponsorCard.createEl("a", {
            cls: "health-sponsor-btn",
            text: "☕ Buy Me a Coffee",
            href: "https://buymeacoffee.com/jare0014"
        });
        sponsorBtn.setAttribute("target", "_blank");
    }

    private renderCodeblockCard(containerEl: HTMLElement): void {
        const codeblockCard = containerEl.createDiv({ cls: "health-codeblock-card" });
        codeblockCard.setCssStyles({
            padding: "14px 18px",
            marginBottom: "20px",
            backgroundColor: "var(--background-secondary)",
            borderRadius: "8px",
            border: "1px solid var(--interactive-accent)"
        });

        const cbHeader = codeblockCard.createDiv({ style: "display:flex; justify-content:space-between; align-items:center;" });
        cbHeader.createSpan({ text: "📋 Embed Dashboard Codeblock:", style: "font-weight:bold; color:var(--text-accent);" });

        const cbActions = cbHeader.createDiv({ style: "display:flex; gap:8px;" });

        const copyCbBtn = cbActions.createEl("button", { text: "Copy Codeblock", cls: "mod-cta" });
        copyCbBtn.onclick = () => {
            const clipboard = typeof navigator !== "undefined" ? navigator.clipboard : undefined;
            if (!clipboard || typeof clipboard.writeText !== "function") {
                new Notice("Clipboard copy is unavailable on this device. Please copy the codeblock below manually.");
                return;
            }
            clipboard.writeText("```health-dashboard\n```").then(() => {
                new Notice("Copied ```health-dashboard``` codeblock to clipboard!");
            }).catch(() => new Notice("Could not copy the health dashboard codeblock."));
        };

        const previewBtn = cbActions.createEl("button", { text: "👁️ Generate Live Preview" });
        let isPreviewOpen = false;
        const previewContainer = codeblockCard.createDiv({
            style: "display:none; margin-top:15px; padding-top:15px; border-top:1px dashed var(--background-modifier-border);"
        });

        previewBtn.onclick = () => {
            isPreviewOpen = !isPreviewOpen;
            if (isPreviewOpen) {
                previewContainer.setCssStyles({ display: "block" });
                previewBtn.setText("Hide Preview");
                const processor = new HealthDashboardProcessor(this.app, this.plugin.settings, () => {
                    this.plugin.syncTodayHealth().catch(error => console.error("[Health Connect] Dashboard sync failed:", error));
                });
                processor.render("", previewContainer).catch(err => this.reportRenderError(err));
            } else {
                previewContainer.setCssStyles({ display: "none" });
                previewBtn.setText("👁️ Generate Live Preview");
            }
        };

        codeblockCard.createEl("p", {
            text: "Add this codeblock anywhere in your Daily Notes, Weekly Reviews, or Dashboard notes. You can also override the rolling window with static dates or custom day ranges:",
            style: "margin: 8px 0 6px; font-size: 0.9em; color: var(--text-muted);"
        });

        const codePreview = codeblockCard.createEl("pre", {
            style: "margin:0; padding:10px; background:var(--background-primary); border-radius:4px; font-size:0.9em; line-height:1.4;"
        });
        codePreview.createEl("code", { text: "```health-dashboard\nfrom: 2026-08-01\nto: 2026-08-23\n# Or specify: days: 30, excludeWeekends: true\n```" });
    }

    private renderCardsTableSection(containerEl: HTMLElement): void {
        const cardsContainer = containerEl.createDiv();
        cardsContainer.setCssStyles({
            border: "1px solid var(--background-modifier-border)",
            borderRadius: "8px",
            padding: "15px",
            marginBottom: "25px",
            backgroundColor: "var(--background-secondary)"
        });
        this.renderCardsTable(cardsContainer).catch(err => this.reportRenderError(err));
    }

    private async renderCardsTable(cardsContainer: HTMLElement): Promise<void> {
        cardsContainer.empty();
        const cards = this.plugin.settings.dashboardCards || [];

        if (cards.length === 0) {
            cardsContainer.createDiv({
                text: "No dashboard cards configured. Click '+ Add Metric' below to create one.",
                style: "color:var(--text-muted); margin-bottom:12px;"
            });
        } else {
            cards.forEach((card, index) => {
                const row = cardsContainer.createDiv();
                row.setCssStyles({
                    display: "flex",
                    gap: "6px",
                    alignItems: "center",
                    marginBottom: "8px",
                    paddingBottom: "8px",
                    borderBottom: "1px solid var(--background-modifier-border)"
                });

                const labelInput = row.createEl("input", { type: "text", value: card.label });
                labelInput.setCssStyles({ flex: "1.8", minWidth: "90px" });
                labelInput.setAttribute("placeholder", "Label");
                labelInput.onchange = async () => { card.label = labelInput.value.trim(); await this.plugin.saveSettings(); };

                const keyInput = row.createEl("input", { type: "text", value: card.key });
                keyInput.setCssStyles({ flex: "1.8", minWidth: "90px" });
                keyInput.setAttribute("placeholder", "Key / Property");
                keyInput.onchange = async () => { card.key = keyInput.value.trim(); await this.plugin.saveSettings(); };

                const unitInput = row.createEl("input", { type: "text", value: card.unit || "" });
                unitInput.setCssStyles({ flex: "0.9", width: "50px" });
                unitInput.setAttribute("placeholder", "Unit");
                unitInput.onchange = async () => { card.unit = unitInput.value.trim(); await this.plugin.saveSettings(); };

                const aggSelect = row.createEl("select", { style: "flex:1.2; min-width:80px;" });
                [["average", "Average"], ["sum", "Sum"], ["diff", "Diff"], ["last", "Last"]].forEach(([v, l]) => {
                    const opt = aggSelect.createEl("option", { value: v, text: l });
                    if (card.agg === v) opt.selected = true;
                });
                aggSelect.onchange = async () => { card.agg = aggSelect.value as DashboardCard["agg"]; await this.plugin.saveSettings(); };

                const chartSelect = row.createEl("select", { style: "flex:1.2; min-width:85px;" });
                [["line", "Line Chart"], ["bar", "Bar Chart"], ["none", "No Chart"]].forEach(([v, l]) => {
                    const opt = chartSelect.createEl("option", { value: v, text: l });
                    if (card.chartType === v) opt.selected = true;
                });
                chartSelect.onchange = async () => { card.chartType = chartSelect.value as DashboardCard["chartType"]; await this.plugin.saveSettings(); };

                const groupInput = row.createEl("input", { type: "text", value: card.chartGroup || "Health" });
                groupInput.setCssStyles({ flex: "1.2", minWidth: "75px" });
                groupInput.setAttribute("placeholder", "Group");
                groupInput.onchange = async () => { card.chartGroup = groupInput.value.trim(); await this.plugin.saveSettings(); };

                const tileLabel = row.createEl("label", { style: "display:flex; align-items:center; gap:3px; font-size:0.85em; white-space:nowrap;" });
                const tileCheck = tileLabel.createEl("input", { type: "checkbox" });
                tileCheck.checked = card.showTile !== false;
                tileLabel.appendText("Tile");
                tileCheck.onchange = async () => { card.showTile = tileCheck.checked; await this.plugin.saveSettings(); };

                const colorInput = row.createEl("input", { type: "color", value: card.color || "#6366f1" });
                colorInput.setCssStyles({
                    width: "32px",
                    height: "28px",
                    padding: "0",
                    cursor: "pointer"
                });
                colorInput.onchange = async () => { card.color = colorInput.value; await this.plugin.saveSettings(); };

                const btnContainer = row.createDiv({ style: "display:flex; gap:3px;" });
                const upBtn = btnContainer.createEl("button", { text: "↑" });
                upBtn.disabled = index === 0;
                upBtn.onclick = async () => {
                    const temp = cards[index - 1];
                    cards[index - 1] = card;
                    cards[index] = temp;
                    await this.plugin.saveSettings();
                    this.renderCardsTable(cardsContainer).catch(err => this.reportRenderError(err));
                };

                const downBtn = btnContainer.createEl("button", { text: "↓" });
                downBtn.disabled = index === cards.length - 1;
                downBtn.onclick = async () => {
                    const temp = cards[index + 1];
                    cards[index + 1] = card;
                    cards[index] = temp;
                    await this.plugin.saveSettings();
                    this.renderCardsTable(cardsContainer).catch(err => this.reportRenderError(err));
                };

                const delBtn = btnContainer.createEl("button", { text: "🗑" });
                delBtn.setCssStyles({ color: "var(--text-error)" });
                delBtn.onclick = async () => {
                    cards.splice(index, 1);
                    await this.plugin.saveSettings();
                    this.renderCardsTable(cardsContainer).catch(err => this.reportRenderError(err));
                };
            });
        }

        const addMetricContainer = cardsContainer.createDiv({
            style: "margin-top:14px; padding-top:12px; border-top:1px dashed var(--background-modifier-border);"
        });

        if (!this.isAddingMetric) {
            const addBtn = addMetricContainer.createEl("button", { text: "+ Add Metric Card", cls: "mod-cta" });
            addBtn.onclick = () => {
                this.isAddingMetric = true;
                this.renderCardsTable(cardsContainer).catch(err => this.reportRenderError(err));
            };
        } else {
            const addRow = addMetricContainer.createDiv({ style: "display:flex; gap:8px; align-items:center;" });
            addRow.createSpan({ text: "Select Key:", style: "font-weight:600; font-size:0.9em;" });

            const keySelect = addRow.createEl("select", { style: "flex:1; max-width:250px;" });
            const discoveredKeys = await this.getDiscoveredVaultKeys();
            discoveredKeys.forEach(k => {
                keySelect.createEl("option", { value: k, text: k });
            });

            const confirmBtn = addRow.createEl("button", { text: "Add", cls: "mod-cta" });
            confirmBtn.onclick = async () => {
                const selectedKey = keySelect.value;
                const defaultLabel = selectedKey.replace(/_/g, " ").replace(/\b\w/g, c => c.toUpperCase());
                const defaults = METRIC_CARD_DEFAULTS[selectedKey] || {
                    unit: "",
                    agg: "average" as const,
                    chart: "line" as const,
                    color: "#6366f1"
                };

                cards.push({
                    key: selectedKey,
                    label: defaultLabel,
                    unit: defaults.unit,
                    agg: defaults.agg,
                    chartType: defaults.chart,
                    color: defaults.color,
                    chartGroup: "Health",
                    showTile: true,
                    excludeWeekends: false
                });

                await this.plugin.saveSettings();
                this.isAddingMetric = false;
                await this.renderCardsTable(cardsContainer);
            };

            const cancelBtn = addRow.createEl("button", { text: "Cancel" });
            cancelBtn.onclick = async () => {
                this.isAddingMetric = false;
                await this.renderCardsTable(cardsContainer);
            };
        }
    }

    private renderFormulasSection(containerEl: HTMLElement): void {
        containerEl.createEl("p", {
            text: "Create new metrics using spreadsheet-style mathematical formulas combining existing variables (e.g. (protein * 4) + (carbs * 4) + (fat * 9) or 28 - (rolling_max(jar, 45) - jar)). Supports rolling lookbacks (rolling_max, rolling_min, rolling_avg, rolling_sum), math functions (max, min, round, abs, sqrt), and previous-day lookbacks (e.g. alcohol_prev, last_sleep).",
            cls: "setting-item-description"
        });

        const formulasContainer = containerEl.createDiv();
        formulasContainer.setCssStyles({
            border: "1px solid var(--background-modifier-border)",
            borderRadius: "8px",
            padding: "15px",
            marginBottom: "25px",
            backgroundColor: "var(--background-secondary)"
        });

        this.renderFormulasTable(formulasContainer).catch(err => this.reportRenderError(err));
    }

    private async renderFormulasTable(formulasContainer: HTMLElement): Promise<void> {
        formulasContainer.empty();
        const calcs = this.plugin.settings.calculatedMetrics || [];

        if (calcs.length === 0) {
            formulasContainer.createDiv({
                text: "No custom calculated metrics configured yet. Click '+ Create Calculated Metric' below to define one.",
                style: "color:var(--text-muted); margin-bottom:12px;"
            });
        } else {
            calcs.forEach((calc, idx) => {
                const row = formulasContainer.createDiv();
                row.setCssStyles({
                    display: "flex",
                    gap: "8px",
                    alignItems: "center",
                    marginBottom: "10px",
                    paddingBottom: "10px",
                    borderBottom: "1px solid var(--background-modifier-border)"
                });

                const infoDiv = row.createDiv({ style: "flex:2;" });
                infoDiv.createEl("div", { text: `${calc.label} (${calc.key})`, style: "font-weight:bold; font-size:0.95em;" });
                infoDiv.createEl("div", { text: `Formula: ${calc.formula}`, style: "font-family:var(--font-monospace); font-size:0.85em; color:var(--text-accent);" });

                const unitDiv = row.createDiv({ style: "flex:0.8; font-size:0.9em; color:var(--text-muted);" });
                unitDiv.setText(`Unit: ${calc.unit || "None"} | ${calc.agg}`);

                const writeLabel = row.createEl("label", { style: "display:flex; align-items:center; gap:4px; font-size:0.85em;" });
                const writeCheck = writeLabel.createEl("input", { type: "checkbox" });
                writeCheck.checked = calc.writeToNote === true;
                writeLabel.appendText("Write to Note");
                writeCheck.onchange = async () => {
                    calc.writeToNote = writeCheck.checked;
                    await this.plugin.saveSettings();
                };

                const delBtn = row.createEl("button", { text: "🗑" });
                delBtn.setCssStyles({ color: "var(--text-error)" });
                delBtn.onclick = async () => {
                    calcs.splice(idx, 1);
                    await this.plugin.saveSettings();
                    this.renderFormulasTable(formulasContainer).catch(err => this.reportRenderError(err));
                    this.refreshTab();
                };
            });
        }

        const addFormulaSection = formulasContainer.createDiv({
            style: "margin-top:14px; padding-top:12px; border-top:1px dashed var(--background-modifier-border);"
        });

        if (!this.isCreatingFormula) {
            const createBtn = addFormulaSection.createEl("button", { text: "+ Create Calculated Metric", cls: "mod-cta" });
            createBtn.onclick = () => {
                this.isCreatingFormula = true;
                this.renderFormulasTable(formulasContainer).catch(err => this.reportRenderError(err));
            };
            return;
        }

        const formBox = addFormulaSection.createDiv({ style: "display:flex; flex-direction:column; gap:10px;" });

        const topRow = formBox.createDiv({ style: "display:flex; gap:8px;" });
        const labelIn = topRow.createEl("input", { type: "text", placeholder: "Metric Label (e.g. Macro Calories)" });
        labelIn.setCssStyles({ flex: "1" });

        const keyIn = topRow.createEl("input", { type: "text", placeholder: "Key Name (e.g. macro_calories)" });
        keyIn.setCssStyles({ flex: "1" });

        labelIn.oninput = () => {
            if (!keyIn.value || keyIn.value === labelIn.value.slice(0, -1).toLowerCase().replace(/[^a-z0-9_]/g, "_")) {
                keyIn.value = labelIn.value.toLowerCase().replace(/[^a-z0-9_]/g, "_");
            }
        };

        const formulaRow = formBox.createDiv();
        const formulaIn = formulaRow.createEl("input", {
            type: "text",
            placeholder: "Formula (e.g. (protein * 4) + (carbs * 4) + (fat * 9))",
            style: "width:100%; font-family:var(--font-monospace); padding:8px;"
        });

        const insertTokenAtCursor = (token: string, cursorInsideParens: boolean): void => {
            const start = formulaIn.selectionStart ?? formulaIn.value.length;
            const end = formulaIn.selectionEnd ?? formulaIn.value.length;
            const before = formulaIn.value.substring(0, start);
            const after = formulaIn.value.substring(end);
            const needsLeadingSpace = before.length > 0 && /[a-zA-Z0-9_]/.test(before.slice(-1));
            const insertText = (needsLeadingSpace ? " " : "") + token;
            formulaIn.value = before + insertText + after;
            const parenPos = cursorInsideParens ? insertText.indexOf("(") : -1;
            const newPos = start + (parenPos !== -1 ? parenPos + 1 : insertText.length);
            formulaIn.setSelectionRange(newPos, newPos);
            formulaIn.focus();
        };

        const chipsContainer = formBox.createDiv({ style: "display:flex; flex-wrap:wrap; gap:6px; align-items:center;" });
        chipsContainer.createSpan({ text: "Insert Variable:", style: "font-size:0.8em; color:var(--text-muted);" });

        const discoveredVars = await this.getDiscoveredVaultKeys();
        discoveredVars.forEach(v => {
            const chip = chipsContainer.createEl("button", { text: v, style: "font-size:0.8em; padding:2px 7px; border-radius:12px; cursor:pointer;" });
            chip.onclick = (e) => {
                e.preventDefault();
                insertTokenAtCursor(v, false);
            };
        });

        const funcChipsContainer = formBox.createDiv({ style: "display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin-top:2px;" });
        funcChipsContainer.createSpan({ text: "Insert Function:", style: "font-size:0.8em; color:var(--text-muted);" });
        const quickFuncs = [
            { label: "rolling_max(..., 45)", insert: "rolling_max(, 45)" },
            { label: "rolling_min(..., 30)", insert: "rolling_min(, 30)" },
            { label: "rolling_avg(..., 7)", insert: "rolling_avg(, 7)" },
            { label: "max(0, ...)", insert: "max(0, )" },
            { label: "round(..., 1)", insert: "round(, 1)" }
        ];
        quickFuncs.forEach(qf => {
            const chip = funcChipsContainer.createEl("button", { text: qf.label, style: "font-size:0.8em; padding:2px 7px; border-radius:12px; cursor:pointer;" });
            chip.onclick = (e) => {
                e.preventDefault();
                insertTokenAtCursor(qf.insert, true);
            };
        });

        const optRow = formBox.createDiv({ style: "display:flex; gap:10px; align-items:center;" });
        const unitIn = optRow.createEl("input", { type: "text", placeholder: "Unit (e.g. kcal, %, pts)", style: "width:120px;" });

        const aggIn = optRow.createEl("select", { style: "width:120px;" });
        [["average", "Average"], ["sum", "Sum"], ["diff", "Diff"], ["last", "Last"]].forEach(([v, l]) => {
            aggIn.createEl("option", { value: v, text: l });
        });

        const writeBackToggle = optRow.createEl("label", { style: "display:flex; align-items:center; gap:4px; font-size:0.9em;" });
        const writeBackCheck = writeBackToggle.createEl("input", { type: "checkbox" });
        writeBackToggle.appendText("Write result to Daily Note frontmatter");

        const actionRow = formBox.createDiv({ style: "display:flex; gap:8px; margin-top:5px;" });
        const saveBtn = actionRow.createEl("button", { text: "Save Calculated Metric", cls: "mod-cta" });
        saveBtn.onclick = async () => {
            const label = labelIn.value.trim();
            const key = keyIn.value.trim();
            const formula = formulaIn.value.trim();
            const unit = unitIn.value.trim();
            const agg = aggIn.value as DashboardCard["agg"];
            const writeToNote = writeBackCheck.checked;

            if (!label || !key || !formula) {
                new Notice("Please provide a Label, Key, and Formula!");
                return;
            }

            const valRes = FormulaEvaluator.validateFormula(formula);
            if (!valRes.valid) {
                new Notice(`Formula Error: ${valRes.error}`);
                return;
            }

            const newCalc: CalculatedMetric = {
                id: `calc_${Date.now()}`,
                key,
                label,
                formula,
                unit,
                agg,
                chartType: "line",
                color: "#6366f1",
                chartGroup: "Health",
                showTile: true,
                writeToNote
            };

            if (!this.plugin.settings.calculatedMetrics) this.plugin.settings.calculatedMetrics = [];
            this.plugin.settings.calculatedMetrics.push(newCalc);

            if (!this.plugin.settings.dashboardCards.some(c => c.key === key)) {
                this.plugin.settings.dashboardCards.push({
                    key,
                    label,
                    unit,
                    agg,
                    chartType: "line",
                    color: "#6366f1",
                    chartGroup: "Health",
                    showTile: true,
                    excludeWeekends: false
                });
            }

            await this.plugin.saveSettings();
            this.isCreatingFormula = false;
            new Notice(`Created calculated metric '${label}' 🧮`);
            this.refreshTab();
        };

        const cancelBtn = actionRow.createEl("button", { text: "Cancel" });
        cancelBtn.onclick = () => {
            this.isCreatingFormula = false;
            this.renderFormulasTable(formulasContainer).catch(err => this.reportRenderError(err));
        };
    }

    private renderCloudLinkingGuide(containerEl: HTMLElement): void {
        const cloudDetails = containerEl.createEl("details");
        cloudDetails.setCssStyles({
            margin: "10px 0 15px 0",
            padding: "10px 14px",
            backgroundColor: "var(--background-primary)",
            borderRadius: "6px",
            border: "1px solid var(--background-modifier-border)"
        });

        const cloudSummary = cloudDetails.createEl("summary", { text: "▶ 📲 Mobile Wearable Cloud Linking (Recommended: Garmin, Apple Health, Withings)" });
        cloudSummary.setCssStyles({
            cursor: "pointer",
            fontWeight: "bold",
            color: "var(--text-accent)"
        });

        const cloudContent = cloudDetails.createDiv();
        cloudContent.setCssStyles({ paddingTop: "8px", lineHeight: "1.6" });
        const cloudIntro = cloudContent.createEl("p");
        cloudIntro.appendText("Rather than exporting local JSON files, you can connect your mobile health apps directly to ");
        cloudIntro.createEl("b", { text: "Google Health / Health Connect" });
        cloudIntro.appendText(" on your phone for automatic 24/7 cloud sync:");

        const cloudList = cloudContent.createEl("ul");
        cloudList.setCssStyles({ margin: "4px 0 8px 15px" });

        const garminLi = cloudList.createEl("li");
        garminLi.createEl("b", { text: "Garmin: " });
        garminLi.appendText("In the ");
        garminLi.createEl("i", { text: "Garmin Connect" });
        garminLi.appendText(" mobile app, go to ");
        garminLi.createEl("i", { text: "Settings > Connected Apps > Health Connect" });
        garminLi.appendText(" and toggle data sync on.");

        const appleLi = cloudList.createEl("li");
        appleLi.createEl("b", { text: "Apple Health (iPhone): " });
        appleLi.appendText("Download the free ");
        appleLi.createEl("i", { text: "Google Fit" });
        appleLi.appendText(" or ");
        appleLi.createEl("i", { text: "Health Connect" });
        appleLi.appendText(" app on your iPhone and enable Apple Health read access.");

        const otherLi = cloudList.createEl("li");
        otherLi.createEl("b", { text: "Withings / Oura / Whoop: " });
        otherLi.appendText("In your device companion app, open ");
        otherLi.createEl("i", { text: "Connected Apps" });
        otherLi.appendText(" and link ");
        otherLi.createEl("i", { text: "Google Fit" });
        otherLi.appendText(" or ");
        otherLi.createEl("i", { text: "Health Connect" });
        otherLi.appendText(".");

        const cloudOutro = cloudContent.createEl("p");
        cloudOutro.setCssStyles({ fontSize: "0.9em", color: "var(--text-muted)" });
        cloudOutro.setText("Once connected on your mobile device, Obsidian Health Connect will pull all steps, sleep, workouts, and biometrics automatically over the cloud without needing any local JSON export files!");
    }

    private attachScanDropFolderControl(setting: Setting): void {
        setting.addButton(btn => btn
            .setButtonText("Scan & Ingest Drop Folder 📁")
            .setCta()
            .onClick(async () => {
                btn.setButtonText("Scanning... ⏳");
                const count = await this.plugin.appleHealthService.scanAndIngestDropFolder();
                btn.setButtonText(count > 0 ? `Ingested ${count} File(s) 🟢` : "No New Files Found");
                window.setTimeout(() => { btn.setButtonText("Scan & Ingest Drop Folder 📁"); }, 3000);
            })
        );
    }

    private renderShortcutsGuide(containerEl: HTMLElement): void {
        const shortcutDetails = containerEl.createEl("details");
        shortcutDetails.setCssStyles({
            margin: "15px 0",
            padding: "12px 16px",
            backgroundColor: "var(--background-primary)",
            borderRadius: "8px",
            border: "1px solid var(--background-modifier-border)"
        });

        const scSummary = shortcutDetails.createEl("summary", { text: "▶ 🤖 Offline Watched Folder Automation Guide (Apple Shortcuts / Custom JSON)" });
        scSummary.setCssStyles({
            cursor: "pointer",
            fontWeight: "bold",
            color: "var(--text-accent)"
        });

        const scContent = shortcutDetails.createDiv();
        scContent.setCssStyles({ paddingTop: "10px", lineHeight: "1.6" });
        scContent.createEl("p", { text: "You can automate offline health exports using iOS Shortcuts or a custom script:" });
        const scList = scContent.createEl("ol");
        scList.setCssStyles({ marginLeft: "20px", paddingLeft: "0" });

        const sc1 = scList.createEl("li");
        sc1.createEl("b", { text: "Apple Shortcuts: " });
        sc1.appendText("Create a shortcut querying daily Health samples (e.g. ");
        sc1.createEl("i", { text: "Dietary Protein, Steps, Sleep Analysis, HRV" });
        sc1.appendText(").");

        const sc2 = scList.createEl("li");
        sc2.createEl("b", { text: "Construct JSON: " });
        sc2.appendText("Build a JSON dictionary with supported metric keys.");

        const sc3 = scList.createEl("li");
        sc3.createEl("b", { text: "Save File: " });
        sc3.appendText("Save the file as ");
        sc3.createEl("code", { text: "Health_<CurrentDate>.json" });
        sc3.appendText(" into your watched drop folder (e.g. ");
        sc3.createEl("code", { text: "iCloud Drive/Obsidian/Vault/00_Imports/Health/" });
        sc3.appendText(").");

        const sc4 = scList.createEl("li");
        sc4.createEl("b", { text: "Automation: " });
        sc4.appendText("Configure a daily trigger at 11:59 PM to run hands-free.");

        const scKeys = scContent.createEl("p");
        scKeys.setCssStyles({
            marginTop: "10px",
            fontSize: "0.9em",
            color: "var(--text-muted)"
        });
        scKeys.createEl("b", { text: "Supported JSON Keys: " });
        const supportedJsonKeys = ["protein", "calories", "carbs", "fat", "hydration", "caffeine", "alcohol", "steps", "active_minutes", "Sleep_hours", "Sleep_score", "HRV", "resting_heart_rate", "weight"];
        supportedJsonKeys.forEach((k, idx) => {
            if (idx > 0) scKeys.appendText(", ");
            scKeys.createEl("code", { text: k });
        });
        scKeys.appendText(".");
    }

    private attachConnectionStatusControls(setting: Setting): void {
        const isConnected = this.plugin.oauthService.isConnected();

        setting.controlEl.createDiv({
            cls: `health-status-badge ${isConnected ? "status-connected" : "status-disconnected"}`,
            text: isConnected ? "🟢 Connected" : "🔴 Disconnected"
        });

        setting.addButton(btn => btn
            .setButtonText(isConnected ? "Re-authorize Google" : "Connect Google Account")
            .setCta()
            .onClick(() => {
                this.plugin.authorizeGoogleHealth();
            })
        );

        setting.addButton(btn => btn
            .setButtonText("Test Connection")
            .onClick(async () => {
                btn.setButtonText("Testing... ⏳");
                const res = await this.plugin.oauthService.testConnection();
                if (res.ok) {
                    new Notice(res.message);
                    btn.setButtonText("Success! 🟢");
                } else {
                    new Notice(`Connection failed: ${res.message}`);
                    btn.setButtonText("Failed 🔴");
                }
                window.setTimeout(() => { btn.setButtonText("Test Connection"); }, 3000);
            })
        );
    }

    private renderScopesBlock(containerEl: HTMLElement): void {
        const scopesDetails = containerEl.createEl("details");
        scopesDetails.setCssStyles({
            margin: "10px 0 15px 0",
            padding: "10px 14px",
            border: "1px solid var(--background-modifier-border)",
            borderRadius: "6px"
        });

        const scopesSummary = scopesDetails.createEl("summary", { text: "▶ 🔐 Google Health OAuth Scopes" });
        scopesSummary.setCssStyles({
            cursor: "pointer",
            fontWeight: "bold",
            color: "var(--text-accent)"
        });

        const scopesContainer = scopesDetails.createDiv();
        scopesContainer.setCssStyles({
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))",
            gap: "8px",
            marginTop: "10px"
        });

        AVAILABLE_OAUTH_SCOPES.forEach(item => {
            const lbl = scopesContainer.createEl("label", {
                style: "display:flex; align-items:center; gap:6px; cursor:pointer; font-size:0.9em;"
            });
            const chk = lbl.createEl("input", { type: "checkbox" });
            chk.checked = (this.plugin.settings.requestedScopes || []).includes(item.scope);
            chk.onchange = async () => {
                let scopes = this.plugin.settings.requestedScopes || [];
                if (chk.checked) {
                    if (!scopes.includes(item.scope)) scopes.push(item.scope);
                } else {
                    scopes = scopes.filter(s => s !== item.scope);
                }
                this.plugin.settings.requestedScopes = scopes;
                await this.plugin.saveSettings();
            };
            lbl.appendText(item.label);
        });
    }

    private attachClientIdControl(setting: Setting): void {
        let clientIdTextEl: HTMLInputElement | undefined;
        setting
            .addText(text => {
                clientIdTextEl = text.inputEl;
                text.setPlaceholder("123456789012-xxxx.apps.googleusercontent.com")
                    .setValue(this.plugin.settings.clientId || "")
                    .onChange(async val => {
                        this.plugin.settings.clientId = val.trim();
                        await this.plugin.saveSettings();
                    });
                text.inputEl.type = "password";
                text.inputEl.setCssStyles({ marginRight: "6px" });
            })
            .addExtraButton(btn => {
                btn.setIcon("eye-off")
                    .setTooltip("Show/Hide Client ID")
                    .onClick(() => {
                        if (!clientIdTextEl) return;
                        const isPassword = clientIdTextEl.type === "password";
                        clientIdTextEl.type = isPassword ? "text" : "password";
                        btn.setIcon(isPassword ? "eye" : "eye-off");
                    });
            });
    }

    private attachClientSecretControl(setting: Setting): void {
        let secretTextEl: HTMLInputElement | undefined;
        const hasSecret = Boolean(this.plugin.settings.clientSecret);
        setting
            .addText(text => {
                secretTextEl = text.inputEl;
                text.setPlaceholder(hasSecret ? "•••••••••••• (Saved in Keychain 🔐)" : "GOCSPX-xxxxxx")
                    .setValue(this.plugin.settings.clientSecret || "")
                    .onChange(async val => {
                        this.plugin.settings.clientSecret = val.trim();
                        await this.plugin.saveSettings();
                    });
                text.inputEl.type = "password";
                text.inputEl.setCssStyles({ marginRight: "6px" });
            })
            .addExtraButton(btn => {
                btn.setIcon("eye-off")
                    .setTooltip("Show/Hide Secret")
                    .onClick(() => {
                        if (!secretTextEl) return;
                        const isPassword = secretTextEl.type === "password";
                        secretTextEl.type = isPassword ? "text" : "password";
                        btn.setIcon(isPassword ? "eye" : "eye-off");
                    });
            });
    }

    private attachClientJsonControl(setting: Setting): void {
        const hasSavedJson = Boolean(
            this.plugin.settings.rawCredentialsJson ||
            (this.plugin.settings.clientId && this.plugin.settings.clientSecret)
        );
        setting.setClass("health-json-setting-fullwidth");
        setting.addTextArea(text => {
            text.setPlaceholder(hasSavedJson ? "Credentials JSON secured in Keychain 🔐 (Paste new JSON here to replace)" : '{\n  "installed": {\n    "client_id": "...",\n    "client_secret": "..."\n  }\n}')
                .setValue(hasSavedJson ? "" : (this.plugin.settings.rawCredentialsJson || ""))
                .onChange(async val => {
                    this.plugin.settings.rawCredentialsJson = val;
                    try {
                        const parsed: unknown = JSON.parse(val);
                        if (!isRecord(parsed)) {
                            await this.plugin.saveSettings();
                            return;
                        }
                        const info = isRecord(parsed.installed)
                            ? parsed.installed
                            : (isRecord(parsed.web) ? parsed.web : parsed);
                        if (typeof info.client_id === "string") {
                            this.plugin.settings.clientId = info.client_id.trim();
                        }
                        if (typeof info.client_secret === "string") {
                            this.plugin.settings.clientSecret = info.client_secret.trim();
                        }
                        if (Array.isArray(info.redirect_uris) && typeof info.redirect_uris[0] === "string") {
                            this.plugin.settings.redirectUri = info.redirect_uris[0].trim();
                        }
                        await this.plugin.saveSettings();
                        new Notice("Parsed Google OAuth credentials successfully! 🔒");
                        this.refreshTab();
                    } catch {
                        await this.plugin.saveSettings();
                    }
                });
            text.inputEl.rows = 3;
            text.inputEl.setCssStyles({
                width: "100%",
                minWidth: "280px",
                fontFamily: "var(--font-monospace)"
            });
        });
    }

    private renderGcpInstructionsGuide(containerEl: HTMLElement): void {
        const instructionsDetails = containerEl.createEl("details");
        instructionsDetails.setCssStyles({
            margin: "10px 0 15px 0",
            padding: "12px 16px",
            backgroundColor: "var(--background-secondary)",
            borderRadius: "8px",
            border: "1px solid var(--background-modifier-border)"
        });

        const summary = instructionsDetails.createEl("summary", { text: "▶ Step-by-Step Google Cloud Setup Guide" });
        summary.setCssStyles({
            cursor: "pointer",
            fontWeight: "bold",
            color: "var(--text-accent)"
        });

        const instructionText = instructionsDetails.createDiv();
        instructionText.setCssStyles({ paddingTop: "10px", lineHeight: "1.6" });

        const makePart = (heading: string): HTMLOListElement => {
            const sec = instructionText.createDiv();
            sec.setCssStyles({ marginBottom: "14px" });
            const h4 = sec.createDiv({ text: heading });
            h4.setCssStyles({ margin: "0 0 6px 0", color: "var(--interactive-accent)", fontWeight: "bold", fontSize: "1.05em" });
            const ol = sec.createEl("ol");
            ol.setCssStyles({ marginLeft: "20px", paddingLeft: "0" });
            return ol;
        };

        const p1 = makePart("📁 Part 1: Create GCP Project & App Details");
        const p1s1 = p1.createEl("li");
        p1s1.appendText("Go to the ");
        const gcpLink = p1s1.createEl("a", { text: "Google Cloud Console", href: "https://console.cloud.google.com/" });
        gcpLink.setAttr("target", "_blank");
        gcpLink.setAttr("rel", "noopener noreferrer");
        gcpLink.setCssStyles({ color: "var(--interactive-accent)", fontWeight: "600" });
        p1s1.appendText(".");

        const p1s2 = p1.createEl("li");
        p1s2.appendText("Click the project dropdown at top-left -> ");
        p1s2.createEl("b", { text: "New Project" });
        p1s2.appendText(" -> Name it ");
        p1s2.createEl("code", { text: "Obsidian-Health" });
        p1s2.appendText(" -> Click ");
        p1s2.createEl("b", { text: "Create" });
        p1s2.appendText(".");

        const p2 = makePart("🛡️ Part 2: Enable Health API & Add Scopes");
        const p2s1 = p2.createEl("li");
        p2s1.appendText("Go to ");
        p2s1.createEl("b", { text: "APIs & Services > Library" });
        p2s1.appendText(", search for ");
        p2s1.createEl("b", { text: "Google Health API" });
        p2s1.appendText(", and click ");
        p2s1.createEl("b", { text: "Enable" });
        p2s1.appendText(".");

        const p2s2 = p2.createEl("li");
        p2s2.appendText("In ");
        p2s2.createEl("b", { text: "APIs & Services > OAuth consent screen" });
        p2s2.appendText(", set User Type: ");
        p2s2.createEl("b", { text: "External" });
        p2s2.appendText(", and add scopes for Sleep, HRV, Activity, and Nutrition.");

        const p2s3 = p2.createEl("li");
        p2s3.appendText("Under ");
        p2s3.createEl("b", { text: "Test users" });
        p2s3.appendText(", add your personal Gmail address.");

        const p3 = makePart("🔑 Part 3: Create OAuth Client ID & Connect");
        const p3s1 = p3.createEl("li");
        p3s1.appendText("Go to ");
        p3s1.createEl("b", { text: "APIs & Services > Credentials" });
        p3s1.appendText(" -> ");
        p3s1.createEl("b", { text: "+ Create Credentials > OAuth client ID" });
        p3s1.appendText(" (Web application).");

        const p3s2 = p3.createEl("li");
        p3s2.appendText("Authorized redirect URIs: ");
        p3s2.createEl("code", { text: "http://localhost:8092" });
        p3s2.appendText(".");

        const p3s3 = p3.createEl("li");
        p3s3.appendText("Click ");
        p3s3.createEl("b", { text: "Create" });
        p3s3.appendText(" -> Download JSON -> Paste into box above and click ");
        p3s3.createEl("b", { text: "Connect Google Account" });
        p3s3.appendText(".");
    }

    private renderOwnershipBanner(containerEl: HTMLElement): void {
        const ownerBanner = containerEl.createDiv({ cls: "health-autosync-owner-warning" });
        ownerBanner.setCssStyles({
            padding: "12px 16px",
            marginBottom: "14px",
            borderRadius: "8px",
            backgroundColor: "var(--background-secondary)",
            border: "1px solid var(--text-warning)"
        });

        const bannerTitle = ownerBanner.createEl("div", {
            text: "⚠️ Auto-Sync Paused on This Device"
        });
        bannerTitle.setCssStyles({
            color: "var(--text-warning)",
            fontWeight: "600",
            marginBottom: "4px"
        });

        const ownerLabel = getAutoSyncOwnerDisplayLabel(this.plugin.settings);
        const bannerMsg = ownerBanner.createEl("div");
        bannerMsg.setCssStyles({
            fontSize: "0.9em",
            lineHeight: "1.45",
            marginBottom: "10px"
        });
        bannerMsg.appendText("Auto-sync is currently assigned to ");
        bannerMsg.createEl("strong", { text: ownerLabel });
        bannerMsg.appendText(" and paused on this device to prevent sync conflicts.");

        const takeOverBtn = ownerBanner.createEl("button", {
            text: "Use This Device Instead",
            cls: "mod-cta"
        });
        takeOverBtn.onclick = async () => {
            this.claimOwnershipForCurrentDevice();
            await this.plugin.saveSettings();
            this.plugin.setupAutoSync();
            this.refreshTab();
        };
    }

    private renderBackfillCard(containerEl: HTMLElement): void {
        const backfillCard = containerEl.createDiv({ cls: "health-backfill-card" });
        backfillCard.setCssStyles({
            padding: "14px 18px",
            marginTop: "15px",
            marginBottom: "25px",
            backgroundColor: "var(--background-secondary)",
            borderRadius: "8px",
            border: "1px solid var(--background-modifier-border)"
        });

        const bfHeader = backfillCard.createDiv({ style: "display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;" });
        const bfTitle = bfHeader.createDiv({ text: "⏳ Historical Data Backfill" });
        bfTitle.setCssStyles({ margin: "0", color: "var(--text-accent)", fontWeight: "bold", fontSize: "1.05em" });

        backfillCard.createEl("p", {
            text: "Backfilling queries Google Health's v4 REST API day-by-day and writes historical sleep duration, sleep score, wake-up times, resting heart rate, HRV, active minutes, and workouts directly into past daily note frontmatter.",
            style: "margin: 4px 0 8px; font-size: 0.9em; line-height: 1.5; color: var(--text-normal);"
        });

        const bfBullets = backfillCard.createEl("ul", {
            style: "margin: 0 0 14px 18px; padding: 0; font-size: 0.88em; color: var(--text-muted); line-height: 1.5;"
        });
        bfBullets.createEl("li", { text: "Safe & Non-Destructive: Only inserts or updates recognized biometric keys; existing journal notes and manual markdown content remain 100% untouched." });
        bfBullets.createEl("li", { text: "Daily Notes Auto-Creation: If a past date has recorded health data but no daily note file yet, a daily note will be created automatically in your Daily Notes folder." });

        let backfillDays = 14;
        const bfActionRow = backfillCard.createDiv({
            style: "display:flex; flex-wrap:wrap; align-items:center; gap:10px; padding-top:10px; border-top:1px dashed var(--background-modifier-border);"
        });

        bfActionRow.createSpan({ text: "Days to backfill:", style: "font-weight:600; font-size:0.9em;" });

        const daysSelect = bfActionRow.createEl("select", { cls: "dropdown" });
        [
            { label: "Past 7 Days", value: "7" },
            { label: "Past 14 Days", value: "14" },
            { label: "Past 30 Days", value: "30" },
            { label: "Past 60 Days", value: "60" },
            { label: "Past 90 Days", value: "90" }
        ].forEach(opt => {
            const el = daysSelect.createEl("option", { text: opt.label, value: opt.value });
            if (opt.value === "14") el.selected = true;
        });

        daysSelect.onchange = () => {
            backfillDays = parseInt(daysSelect.value, 10) || 14;
        };

        const runBfBtn = bfActionRow.createEl("button", {
            text: "Run Backfill (Past 14 Days) ⏳",
            cls: "mod-cta"
        });

        daysSelect.addEventListener("change", () => {
            runBfBtn.setText(`Run Backfill (Past ${daysSelect.value} Days) ⏳`);
        });

        runBfBtn.onclick = async () => {
            if (!this.plugin.oauthService.isConnected()) {
                new Notice("Please connect Google Health account first!");
                return;
            }
            runBfBtn.disabled = true;
            runBfBtn.setText("Backfilling... ⏳");
            try {
                await this.plugin.syncHealthHistory(backfillDays);
                runBfBtn.setText("Backfill Completed! 🟢");
                window.setTimeout(() => {
                    runBfBtn.disabled = false;
                    runBfBtn.setText(`Run Backfill (Past ${backfillDays} Days) ⏳`);
                }, 4000);
            } catch (e: unknown) {
                runBfBtn.disabled = false;
                runBfBtn.setText("Backfill Failed 🔴");
                new Notice("Backfill error: " + (e instanceof Error ? e.message : String(e)));
            }
        };
    }

    private renderBiometricMappingCard(containerEl: HTMLElement): void {
        const mappingCard = containerEl.createDiv({ cls: "health-mapping-card" });
        mappingCard.setCssStyles({
            padding: "14px 18px",
            marginBottom: "20px",
            backgroundColor: "var(--background-secondary)",
            borderRadius: "8px",
            border: "1px solid var(--background-modifier-border)"
        });

        mappingCard.createEl("p", {
            text: "Map Google Health and health device biometrics to your preferred frontmatter keys in daily notes. Select any unmapped biometric below to configure its frontmatter property.",
            style: "margin: 0 0 14px 0; font-size: 0.9em; line-height: 1.5; color: var(--text-muted);"
        });

        const unmappedMetrics = getUnmappedBiometrics(this.plugin.settings.healthSyncConfig);

        const addMappingRow = mappingCard.createDiv({ style: "display:flex; flex-wrap:wrap; gap:10px; align-items:center; margin-bottom:6px;" });
        const metricSelect = addMappingRow.createEl("select", { cls: "dropdown" });
        if (unmappedMetrics.length === 0) {
            const emptyOpt = metricSelect.createEl("option", { text: "All available metrics are mapped", value: "" });
            emptyOpt.disabled = true;
            emptyOpt.selected = true;
            metricSelect.disabled = true;
        } else {
            metricSelect.createEl("option", { text: "-- Select Unmapped Metric to Configure --", value: "" });
            unmappedMetrics.forEach(m => {
                const sourceTag = m.source === "frontmatter_only" ? " [Frontmatter Only]" : " [Cloud Sync]";
                metricSelect.createEl("option", { text: `${m.label}${sourceTag}`, value: m.key });
            });
        }

        const addMetricBtn = addMappingRow.createEl("button", { text: "+ Map Metric", cls: "mod-cta" });
        addMetricBtn.disabled = unmappedMetrics.length === 0;

        const unmappedSourceHint = mappingCard.createDiv({
            cls: "health-unmapped-source-hint",
            style: "font-size:0.8em; color:var(--text-muted); margin-bottom:14px;"
        });
        const updateUnmappedHint = () => {
            if (unmappedMetrics.length === 0) {
                unmappedSourceHint.setText("");
                return;
            }
            const selected = BIOMETRIC_CATALOG.find(m => m.key === metricSelect.value);
            if (!selected) {
                const cloudCount = unmappedMetrics.filter(m => m.source === "google_health").length;
                const fmCount = unmappedMetrics.filter(m => m.source === "frontmatter_only").length;
                unmappedSourceHint.setText(`Unmapped breakdown: ${cloudCount} Cloud Sync (Google Health v4) • ${fmCount} Frontmatter-only.`);
                return;
            }
            if (selected.source === "frontmatter_only") {
                unmappedSourceHint.setText(`Frontmatter-only: ${selected.scopeHint}`);
                return;
            }
            const acceptedScopes = getCatalogAcceptedScopes(selected);
            const requested = this.plugin.settings.requestedScopes || [];
            const hasScopeEnabled = acceptedScopes.length === 0 || acceptedScopes.some(sc => requested.includes(sc));
            const scopeWarning = hasScopeEnabled ? "" : " (Enable optional scope under Google Health OAuth Scopes above)";
            unmappedSourceHint.setText(`Cloud-fetched (${selected.cloudDataType}) • Scope: ${selected.scopeHint}${scopeWarning}`);
        };
        metricSelect.onchange = updateUnmappedHint;
        updateUnmappedHint();

        addMetricBtn.onclick = async () => {
            const selectedKey = metricSelect.value;
            if (!selectedKey) {
                new Notice("Please select a metric from the dropdown first.");
                return;
            }
            const found = BIOMETRIC_CATALOG.find(m => m.key === selectedKey);
            if (!found) return;

            if (!this.plugin.settings.healthSyncConfig) {
                this.plugin.settings.healthSyncConfig = {};
            }
            this.plugin.settings.healthSyncConfig[found.key] = {
                enabled: true,
                destination: "frontmatter",
                key: found.defaultKey,
                syncStyle: "manual",
                syncInterval: 60
            };
            await this.plugin.saveSettings();
            new Notice(`Mapped ${found.label} to frontmatter key '${found.defaultKey}'! 🩺`);
            this.refreshTab();
        };

        const tableContainer = mappingCard.createDiv();
        const configEntries = Object.entries(this.plugin.settings.healthSyncConfig || {});
        if (configEntries.length > 0) {
            const table = tableContainer.createEl("table", { style: "width:100%; border-collapse:collapse; font-size:0.9em;" });
            const headerRow = table.createEl("tr", { style: "border-bottom:1px solid var(--background-modifier-border); text-align:left;" });
            headerRow.createEl("th", { text: "Biometric Metric", style: "padding:6px 8px;" });
            headerRow.createEl("th", { text: "Frontmatter Property Key", style: "padding:6px 8px;" });
            headerRow.createEl("th", { text: "Sync Enabled", style: "padding:6px 8px; text-align:center;" });
            headerRow.createEl("th", { text: "Actions", style: "padding:6px 8px; text-align:center;" });

            configEntries.forEach(([metricId, def]) => {
                const row = table.createEl("tr", { style: "border-bottom:1px solid var(--background-modifier-border);" });

                const catalogMatch = BIOMETRIC_CATALOG.find(c => c.key === metricId);
                const displayLabel = catalogMatch ? catalogMatch.label : metricId.replace(/_/g, " ").replace(/\b\w/g, l => l.toUpperCase());

                const nameTd = row.createEl("td", { style: "padding:6px 8px;" });
                nameTd.createDiv({ text: displayLabel, style: "font-weight:600;" });
                if (catalogMatch) {
                    const sourceNote = catalogMatch.source === "frontmatter_only"
                        ? `Frontmatter-only • ${catalogMatch.scopeHint}`
                        : `Cloud-fetched (${catalogMatch.cloudDataType}) • Scope: ${catalogMatch.scopeHint}`;
                    nameTd.createDiv({ text: sourceNote, style: "font-size:0.78em; color:var(--text-muted);" });
                }

                const keyTd = row.createEl("td", { style: "padding:6px 8px;" });
                const keyInput = keyTd.createEl("input", { type: "text", cls: "text" });
                keyInput.value = def.key || metricId;
                keyInput.setCssStyles({ width: "160px" });
                keyInput.onchange = async () => {
                    def.key = keyInput.value.trim() || metricId;
                    await this.plugin.saveSettings();
                    new Notice(`Updated frontmatter key for ${displayLabel} to '${def.key}'`);
                };

                const toggleTd = row.createEl("td", { style: "padding:6px 8px; text-align:center;" });
                const toggle = toggleTd.createEl("input", { type: "checkbox" });
                toggle.checked = def.enabled !== false;
                toggle.onchange = async () => {
                    def.enabled = toggle.checked;
                    await this.plugin.saveSettings();
                };

                const actionTd = row.createEl("td", { style: "padding:6px 8px; text-align:center;" });
                const removeBtn = actionTd.createEl("button", { text: "✕", cls: "mod-warning" });
                removeBtn.title = "Remove Metric Mapping";
                removeBtn.onclick = async () => {
                    delete this.plugin.settings.healthSyncConfig[metricId];
                    await this.plugin.saveSettings();
                    this.refreshTab();
                };
            });
        }
    }

    private attachActivityHubButton(setting: Setting): void {
        setting.addButton(btn => btn
            .setButtonText("Open Activity Hub 💓")
            .setCta()
            .onClick(() => {
                this.plugin.openActivityHub("log", "nutrition");
            })
        );
    }

    private attachFoodRegistryButton(setting: Setting): void {
        setting.addButton(btn => btn
            .setButtonText("Manage Food Registry 🥗")
            .onClick(() => {
                this.plugin.openActivityHub("registry", "nutrition");
            })
        );
    }

    private attachWorkoutRegistryButton(setting: Setting): void {
        setting.addButton(btn => btn
            .setButtonText("Manage Workout Registry 🏋️")
            .onClick(() => {
                this.plugin.openActivityHub("registry", "workout");
            })
        );
    }

    private attachMindfulnessRegistryButton(setting: Setting): void {
        setting.addButton(btn => btn
            .setButtonText("Manage Mindfulness Registry 🧘")
            .onClick(() => {
                this.plugin.openActivityHub("registry", "mindfulness");
            })
        );
    }

    private async getDiscoveredVaultKeys(): Promise<string[]> {
        const standardKeys = [
            "Sleep_hours", "Deep_sleep", "Sleep_score", "Readiness", "HRV", "wake_up",
            "caffeine", "alcohol", "hydration", "protein", "calories", "carbs", "fat",
            "steps", "active_minutes", "calories_burned", "workout", "weight", "resting_heart_rate", "body_fat"
        ];

        const dailyFolder = this.plugin.settings.dailyNotesFolder?.trim() || "02_Journal/01_Daily";
        const files = this.app.vault.getMarkdownFiles()
            .filter(f => (f.path.startsWith(dailyFolder) || !f.path.includes("/")) && /^\d{4}-\d{2}-\d{2}$/.test(f.basename))
            .sort((a, b) => b.basename.localeCompare(a.basename))
            .slice(0, 30);
        const detectedKeys = new Set<string>(standardKeys);
        const ignored = new Set([
            "position", "tags", "aliases", "journal", "journal-date", "file", "cssclasses", "cssclass",
            "title", "updated", "created", "drg", "status", "validation", "excalidraw-plugin", "id", "type", "date", "scores"
        ]);

        for (const f of files) {
            const cache = this.app.metadataCache.getFileCache(f);
            if (cache?.frontmatter) {
                Object.keys(cache.frontmatter).forEach(k => {
                    const cleanKey = k.trim();
                    if (/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(cleanKey) && !ignored.has(cleanKey.toLowerCase()) && !/^[0-9a-fA-F]{7,40}$/.test(cleanKey)) {
                        detectedKeys.add(cleanKey);
                    }
                });
            }

            try {
                const content = await this.app.vault.read(f);
                const dvRegex = /(?:^|\n)\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?)?([a-zA-Z_][a-zA-Z0-9_-]*)::\s*([^\n]+)/g;
                let match;
                while ((match = dvRegex.exec(content)) !== null) {
                    const k = match[1].trim();
                    if (!ignored.has(k.toLowerCase()) && !/^[0-9a-fA-F]{7,40}$/.test(k)) {
                        detectedKeys.add(k);
                    }
                }
            } catch {}
        }

        (this.plugin.settings.calculatedMetrics || []).forEach(m => {
            if (m.key && /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(m.key)) detectedKeys.add(m.key);
        });

        Object.values(this.plugin.settings.healthSyncConfig || {}).forEach(c => {
            if (c?.key && /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(c.key)) detectedKeys.add(c.key);
        });

        BIOMETRIC_CATALOG.forEach(entry => {
            if (entry.defaultKey && /^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(entry.defaultKey)) {
                detectedKeys.add(entry.defaultKey);
            }
        });

        return Array.from(detectedKeys).sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    }
}
