# Health Connect and Biometrics Dashboard

A sleek, privacy-first Obsidian plugin for **Desktop and Mobile** that syncs and visualizes **Sleep Stages, HRV, Readiness, Vitals, Workouts, Hydration, and Nutrition** into Daily Notes and responsive ````health-dashboard```` charts, KPI cards, and data-confidence badges.

[![Obsidian Community](https://img.shields.io/badge/Obsidian-Community%20Plugin-7c3aed.svg)](https://obsidian.md/plugins?id=health-connect-readiness)
[![Release](https://img.shields.io/github/v/release/jare0014/obsidian-health-connect?include_prereleases&label=release)](https://github.com/jare0014/obsidian-health-connect/releases)
[![Desktop & Mobile](https://img.shields.io/badge/Platform-Desktop%20%26%20Mobile-blueviolet.svg)](https://obsidian.md)
[![BRAT Ready](https://img.shields.io/badge/BRAT-Beta%20Channel-brightgreen.svg)](https://github.com/TfTHacker/obsidian42-brat)
[![Buy Me a Coffee](https://img.shields.io/badge/Donate-Buy%20Me%20A%20Coffee-yellow.svg)](https://buymeacoffee.com/jare0014)

---

![Readiness & Health Dashboard Preview](assets/dashboard-preview.png)

---

## 📦 Installation

### Option 1: Obsidian Community Plugins Store *(Recommended — One-Click Install)*

1. Open **Obsidian Settings → Community plugins** (turn off **Restricted mode** if enabled).
2. Click **Browse** and search for **`Health Connect and Biometrics Dashboard`** (or open the [Obsidian Community Plugin directory](https://obsidian.md/plugins?id=health-connect-readiness)).
3. Click **Install**, then **Enable**.

### Option 2: BRAT *(Optional Beta / Pre-Release Channel)*

If you want to test pre-release builds before they reach the Community Plugins Store:

1. Install **[BRAT (Obsidian42 - BRAT)](https://github.com/TfTHacker/obsidian42-brat)** from Community Plugins.
2. Open **Obsidian Settings → BRAT → Add Beta plugin** and enter:
   ```text
   https://github.com/jare0014/obsidian-health-connect
   ```
3. Click **Add Plugin**, then enable **Health Connect and Biometrics Dashboard** under **Installed Plugins**.

> [!TIP]
> **Migrating from BRAT to the Community Plugins Store:**
> Your settings (`data.json`) and saved Obsidian Keychain credentials stay intact when switching:
> 1. Open **Settings → BRAT** and remove `jare0014/obsidian-health-connect` from your beta plugin list.
> 2. Open **Settings → Community plugins → Check for updates** (or uninstall the plugin—*do not delete vault files*—and reinstall **`Health Connect and Biometrics Dashboard`** from the Community Plugins Store).
> 3. Re-enable the plugin and verify your connection under **Settings → Health Connect and Biometrics Dashboard → Connection Status**.

---

## 🗺️ Architecture & Data Flow

The free Obsidian plugin runs a **dual-sync architecture**—supporting **Google Health v4 Cloud REST API**, **Watched-Folder JSON imports**, and **manual/hub logging** directly inside Obsidian on Desktop and Mobile with zero middleman servers:

```mermaid
flowchart LR
    subgraph Sources["Wearables & Local Export Sources"]
        W1["Pixel Watch / Fitbit / Garmin / Wear OS"]
        W2["Apple Health / iOS Shortcuts / Custom Scripts"]
        W3["Health Activity Hub & Daily Note Logs"]
    end

    subgraph Sync["Dual-Sync Ingestion Paths"]
        GH["Google Health v4 Cloud REST API\n(requestUrl + OAuth 2.0 + Keychain)"]
        WF["Watched-Folder JSON Ingestion\n(Drop Folder -> Auto Archive/)"]
    end

    subgraph Core["Obsidian Plugin Core (Desktop & Mobile-Safe)"]
        SP["Sleep Stage & Lookback Parser\n(Total, Deep, Light, REM, Awake, Interruptions)"]
        VT["Opt-In Vitals & Body Fetchers\n(Scoped via Biometric Mapping)"]
        WD["Workout Deduplicator\n(Bidirectional Reconciliation)"]
        HY["Food & Dual-Credit Hydration\n(nutrition-log + waterMl hydration-log)"]
        OW["Single-Device Auto-Sync Guard\n(Prevents Multi-Device Conflicts)"]
    end

    subgraph Vault["Obsidian Vault & Dashboard"]
        DN["Daily Notes\n(YAML Frontmatter / Dataview:: / Bullets)"]
        FB["Formula Builder & Lookbacks\n(rolling_avg, rolling_min/max, _prev)"]
        DB["health-dashboard Renderer\n(KPI Cards, SVG Charts, Confidence Badges)"]
    end

    W1 --> GH
    W2 --> WF
    W3 --> HY
    W3 --> WD
    GH <--> WD
    GH <--> HY
    GH --> SP
    GH --> VT
    WF --> DN
    SP --> OW
    VT --> OW
    WD --> OW
    HY --> OW
    OW --> DN
    DN --> FB
    FB --> DB
    DN --> DB
```

> **Tier 2 Roadmap Note:** Direct access to Android's on-device **Health Connect SDK** (zero-cloud Storage Access Framework vault sync, native `MindfulnessSessionRecord` / `AlcoholConsumptionRecord` writeback, and Android home-screen widgets) is planned as an optional **Tier 2 Android companion APK**.

---

## ✨ Feature Matrix

| Pillar | Capabilities |
| :--- | :--- |
| **🌐 Dual-Path Sync** | Sync automatically via **Google Health v4 Cloud REST API** (`health.googleapis.com`) or stay 100% offline with **Watched-Folder JSON Ingestion** (`*.json` drop folder with automatic `Archive/` moves). |
| **😴 Full Sleep Staging** | Noon-to-18:00 local sleep lookback extracts `Sleep_hours`, `Sleep_score`, `Deep_sleep`, and `wake_up`, plus opt-in **Light Sleep**, **REM Sleep**, **Awake During Sleep**, and **Sleep Interruptions** from `stagesSummary` / `stages` / `segments` with zero extra API calls or scopes. |
| **🩺 Optional v4 Vitals & Body** | Opt-in fetchers under **Biometrics & Frontmatter Field Mapping** pull **Resting Heart Rate**, **SpO2**, **Respiratory Rate**, **Weight**, **Body Fat**, **Blood Glucose**, **Body Temperature**, and **BMR** only when mapped, enabled, and authorized by your selected OAuth scopes. |
| **💧 Dual-Credit Hydration (`waterMl`)** | Any food or beverage preset with `waterMl` (or `hydrationMl`) automatically posts **both** `nutrition-log` and `hydration-log` in a single log action, crediting daily `hydration` (fl oz) alongside calories, protein, and caffeine. |
| **📊 KPI & Trend Confidence Badges** | Every ````health-dashboard```` KPI card and chart header displays an evidence tier badge (**Supported**, **Suggestive**, or **Insufficient**) scored across sample size, coverage %, max missing-day gap, and early/middle/recent window balance—with detailed caveat tooltips on hover. |
| **📱 Mobile-Safe & Multi-Device** | `isDesktopOnly: false` across Windows, macOS, Linux, iOS, and Android. Desktop Node `http` loopback OAuth is strictly gated behind `Platform.isDesktopApp`, with an in-app **Mobile Sign-In** modal, guarded clipboard/UI APIs, and **Single-Device Auto-Sync Ownership** (`Use This Device Instead`). |
| **🏋️ Bidirectional Workout Sync** | Cross-references Daily Note workouts with Google Health exercises—normalizing activity enums, uploading unrecorded local sessions, and deduplicating watch/phone overlaps without duplicates. |
| **🧮 Custom Formula Builder** | Spreadsheet-style calculated metrics (`(protein * 4) + (carbs * 4) + (fat * 9)`) with sliding lookbacks (`rolling_avg`, `rolling_min`, `rolling_max`, `rolling_sum`), `_prev` / `_yesterday` / `last_sleep` aliases, and optional frontmatter writeback. |
| **🔐 Keychain & Privacy-First** | Direct Obsidian-to-Google or local-JSON communication with zero third-party relays or telemetry. Client secrets and refresh tokens are stored in Obsidian's built-in Keychain (`SecretStorage`) scoped per vault. |

---

## 📱 Mobile-Safe Support & Multi-Device Sync

- **Mobile OAuth & Synced Tokens**: Because iOS and Android cannot bind a local `localhost:8092` HTTP server, desktop-only Node modules (`http`, `electron`) are strictly gated to desktop builds. On mobile, tapping **Connect Google Account** opens the **Connect Google Health (Mobile)** modal—sign in via your device browser and paste the redirect URL or `code=` value, or tap **Test Synced Token** when your credentials sync from Desktop.
- **Graceful Platform Guards**: Clipboard and browser helpers fall back cleanly when unavailable on mobile WebViews, and structured text metrics (such as `HH:MM` sleep durations or `120/80` blood pressure strings) are preserved intact during JSON ingestion.

> [!WARNING]
> **Multi-Device Auto-Sync Guard:** If you sync your vault across Desktop and Mobile (Obsidian Sync, Syncthing, iCloud, Google Drive), enable **Auto-Sync on Startup** and **Background Sync Schedule (Automatic)** on **only one primary device**. When devices share the same Obsidian configuration folder, the plugin detects the active owner device and pauses auto-sync on secondary devices (with a **Use This Device Instead** takeover button in Settings). If your devices use separate configuration folders, keep secondary devices set to **Manual**.

---

## 🔄 How Dual Sync Works

### 1. 🌐 Google Health Cloud REST Sync *(Fitbit, Pixel Watch, Wearables & Apple Health via Cloud)*

Connects directly to `health.googleapis.com/v4` using your personal Google Cloud OAuth 2.0 client:

- **Android, Wear OS & Garmin**: Works with Pixel Watch, Samsung Galaxy Watch, Fitbit, Garmin (via *Garmin Connect → Connected Apps → Health Connect*), Withings, Oura, and Whoop.
- **iPhone & Apple Watch**: Sync Apple Health to Google Health via the free Google Fit / Health Connect mobile apps, or use the offline **Watched-Folder JSON** path below.
- **Bidirectional Workouts & Nutrition**: Log meals, beverages, and workouts from the **Health Activity & Registry Hub** (`💓` ribbon icon) and keep Daily Note frontmatter synchronized automatically.
- **Local-First Mindfulness**: Mindfulness sessions (`mindfulness_minutes`) can be logged locally to Daily Note frontmatter via the Activity Hub, while `googlehealth.mindfulness.readonly` supports reading sessions when available.

### 2. 📂 Watched-Folder JSON Ingestion *(Offline / Apple Shortcuts / Custom Exports)*

Prefer a 100% local, no-Google-account workflow? Drop structured `*.json` files into a configured vault folder (default `00_Imports/Health`):

1. Enable **Enable Watched Folder JSON Ingestion** under Settings.
2. Configure **Watched Drop Folder** (and optionally **Auto-Archive Processed Files** → `Archive/`).
3. Drop a single-day JSON object, array of samples, or date-keyed history map (see [`examples/`](examples/)):
   ```json
   {
     "date": "2026-08-23",
     "Sleep_hours": "7:48",
     "Light_sleep": "4:12",
     "REM_sleep": "1:45",
     "Deep_sleep": "1:20",
     "HRV": 65,
     "resting_heart_rate": 54,
     "spo2": 98,
     "steps": 10500,
     "protein": 140,
     "calories": 2200,
     "hydration": 80
   }
   ```
4. The plugin writes the normalized metrics into each matching Daily Note and archives the processed file automatically.

---

## 😴 Sleep Staging & Optional v4 Vitals

### Full Sleep Stages *(Zero Extra Scopes)*

Overnight sleep is queried across a local lookback window ending on the waking morning date (`yesterday 12:00` → `today 18:00` local time, with `:reconcile` fallback). From a single `sleep` fetch (`Sleep (Read)`), the plugin parses `stagesSummary`, `stages`, `segments`, and summary counters into both core and opt-in stage keys:

| Settings Label | Default Frontmatter Key | Source |
| :--- | :--- | :--- |
| **Sleep Hours (Duration)** *(default on)* | `Sleep_hours` | Cloud `sleep` (`Sleep (Read)`) |
| **Deep Sleep (Duration)** *(default on)* | `Deep_sleep` | Cloud `sleep` stages (`Sleep (Read)`) |
| **Light Sleep (Duration)** *(opt-in)* | `Light_sleep` | Cloud `sleep` stages (`Sleep (Read)`) |
| **REM Sleep (Duration)** *(opt-in)* | `REM_sleep` | Cloud `sleep` stages (`Sleep (Read)`) |
| **Awake During Sleep (Duration)** *(opt-in)* | `Awake_sleep` | Cloud `sleep` stages (`Sleep (Read)`) |
| **Sleep Interruptions (Awake Segments)** *(opt-in)* | `sleep_interruptions` | Cloud `sleep` awake count (`Sleep (Read)`) |

### Optional Google Health v4 Vitals & Body Metrics

Under **Settings → 🩺 Biometrics & Frontmatter Field Mapping**, unmapped metrics show whether they are **`[Cloud Sync]`** or **`[Frontmatter Only]`** along with their required scope under **🔐 Google Health OAuth Scopes**. Opt-in cloud fetchers only run when the metric is mapped, enabled, and its OAuth scope is active—so unavailable metrics (`403`/`404`) never break your default sync:

| Settings Label | Default Key | Google Health v4 Endpoint (`[Cloud Sync]` / Source) | Required Settings Scope Label |
| :--- | :--- | :--- | :--- |
| **Resting Heart Rate (bpm)** | `resting_heart_rate` | `daily-resting-heart-rate` `[Cloud Sync]` | `HRV & Vitals (Read)` |
| **Blood Oxygen / SpO2 (%)** | `spo2` | `daily-oxygen-saturation` / `oxygen-saturation` `[Cloud Sync]` | `HRV & Vitals (Read)` |
| **Respiratory Rate (breaths/min)** | `respiratory_rate` | `daily-respiratory-rate` / `respiratory-rate-sleep-summary` `[Cloud Sync]` | `HRV & Vitals (Read)` |
| **Weight (lbs)** | `weight` | `weight` `[Cloud Sync]` | `HRV & Vitals (Read)` or `Body Measurements (Read)` |
| **Body Fat (%)** | `body_fat` | `body-fat` `[Cloud Sync]` | `HRV & Vitals (Read)` or `Body Measurements (Read)` |
| **Blood Glucose (mg/dL)** | `blood_glucose` | `blood-glucose` `[Cloud Sync]` | `HRV & Vitals (Read)` |
| **Body Temperature (°C)** | `body_temperature` | `core-body-temperature` / `daily-sleep-temperature-derivations` `[Cloud Sync]` | `HRV & Vitals (Read)` |
| **Basal Metabolic Rate (BMR kcal)** | `bmr` | `basal-energy-burned` `[Cloud Sync]` | `Activity & Fitness (Read)` |
| **Blood Pressure (mmHg)** | `blood_pressure` | `[Frontmatter Only]` *(not exposed in Google Health v4 API)* | Local frontmatter / Watched-Folder JSON |

---

## 🥗 Food, Beverages & Generic `waterMl` Dual-Credit Hydration

The **Food & Nutrition Registry** in the Health Activity Hub lets you define custom presets for meals, caffeinated drinks, hydration, and beverages:

- **Generic `waterMl` (or `hydrationMl`) Hydration Credit**: Any preset can specify a `waterMl` volume in milliliters (pure `hydration` presets default to `250 mL` when omitted; non-hydration foods default to `0 mL` unless a `waterMl` value is set).
- **Dual-Credit Cloud Posting**: When you log an item that combines nutrition/caffeine/alcohol attributes *and* `waterMl > 0` (for example, a cup of coffee, tea, or a protein shake), the plugin posts **both** a `nutrition-log` entry (calories, protein, caffeine) and a `hydration-log` entry (`amountConsumed.milliliters`), updating both your nutrition totals and `hydration` (fl oz) in your Daily Note.
- **Backdated Entries & Registry Management**: Pick any entry date/time in **Add to Log 📝**, inspect cloud/local records in **View History 🕒**, and customize or add presets in **Manage Registry ⚙️**.

---

## 📊 Dashboard Usage & Confidence Badges

Embed a ````health-dashboard```` codeblock anywhere in your Daily Notes, Weekly Reviews, or Health Hub note:

````markdown
```health-dashboard
```
````

Override rolling windows or filter date ranges directly in the codeblock:

````markdown
```health-dashboard
days: 30
excludeWeekends: true
```
````

````markdown
```health-dashboard
from: 2026-08-01
to: 2026-08-19
```
````

- **Supported Property Formats**: Reads **YAML frontmatter (`Key: Value`)**, **inline Dataview fields (`Key:: Value`, `- [ ] Key:: Value`)**, and **bullet lists (`- Key: Value`)**.
- **KPI & Trend Confidence Badges**: Every KPI tile and chart header renders an evidence badge (**Supported**, **Suggestive**, or **Insufficient**) alongside observed coverage (e.g., `Supported · 14/14d`). The evaluator checks sample size (`>= 7d` suggestive, `>= 14d` supported), window coverage % (`>= 50%` suggestive, `>= 75%` supported), maximum missing-day gap (`<= 3d` supported, `<= 7d` suggestive), and spread across the early, middle, and recent thirds of the selected window—combining multi-series charts via conservative weakest-link rules. Hover any badge to inspect the full caveat summary.

---

## 🚀 Quick Google Cloud Setup (Optional Cloud Sync)

If you use **Google Health Cloud REST Sync** (skip this if you only use Watched-Folder JSON or manual logging):

### Part 1: Create a Free Personal GCP Project & Enable Health API
1. Open the [Google Cloud Console](https://console.cloud.google.com/).
2. Click the project selector → **New Project** → name it `Obsidian-Health` → **Create**.
3. Open **APIs & Services → Library**, search for **Google Health API** (v4 REST API), and click **Enable**.

### Part 2: Configure OAuth Consent Screen & Scopes
1. Go to **APIs & Services → OAuth consent screen** → User Type: **External**.
2. Add an App Name (e.g., `Obsidian Health Connect`) and your email.
3. Under **Scopes**, enable the scopes you plan to use (matching **Settings → 🔐 Google Health OAuth Scopes**):
   - `https://www.googleapis.com/auth/googlehealth.sleep.readonly` *(Sleep & Sleep Stages)*
   - `https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly` *(HRV, RHR, SpO2, Respiratory Rate, Weight, Body Fat, Glucose, Temperature)*
   - `https://www.googleapis.com/auth/googlehealth.body_measurements.readonly` *(Optional standalone Weight / Body Fat scope)*
   - `https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly` *(Steps, Active Zone Minutes, Exercises, BMR)*
   - `https://www.googleapis.com/auth/googlehealth.activity_and_fitness.writeonly` *(Bidirectional Workout Upload)*
   - `https://www.googleapis.com/auth/googlehealth.nutrition.readonly` *(Calories, Protein, Caffeine, Hydration)*
   - `https://www.googleapis.com/auth/googlehealth.nutrition.writeonly` *(Nutrition & Dual-Credit Hydration Logging)*
   - `https://www.googleapis.com/auth/googlehealth.mindfulness.readonly` *(Optional Mindfulness Read)*
4. Add your Gmail address under **Test users** *(Tip: click **Publish App** on the OAuth overview so your refresh token does not expire every 7 days)*.

### Part 3: Create OAuth Client ID & Authorize
1. Go to **APIs & Services → Credentials → + Create Credentials → OAuth client ID** → **Web application**.
2. Add Authorized redirect URI: `http://localhost:8092`.
3. Download the JSON (or copy Client ID + Client Secret), paste it into **Settings → Health Connect and Biometrics Dashboard**, and click **Connect Google Account**:
   - **Desktop**: Browser approval redirects automatically to `localhost:8092` and switches status to `🟢 Connected`.
   - **Mobile**: Opens the in-app **Connect Google Health (Mobile)** modal—approve in your browser, paste the `http://localhost:8092/?code=...` redirect URL (or `code=` value), or tap **Test Synced Token** if already authorized on Desktop.

---

## 🧮 Custom Calculated Metrics & Lookbacks

Define spreadsheet-style formulas in **Settings → 🧮 Custom Calculated Metrics (Formula Builder)**:

- **Arithmetic & Math**: `(protein * 4) + (carbs * 4) + (fat * 9)`, `(HRV / 60) * (Sleep_hours / 8) * 100`, `max(a, b)`, `min(a, b)`, `round(x, 1)`, `abs(x)`, `floor(x)`, `ceil(x)`, `sqrt(x)`.
- **Sliding Lookback Windows**: `rolling_avg(variable, days)`, `rolling_min(variable, days)`, `rolling_max(variable, days)`, and `rolling_sum(variable, days)`.
- **Previous-Day Aliases**: `*_prev`, `*_yesterday`, and `last_<metric>` (including `last_sleep` / `last_sleep_hours`), with automatic `"HH:MM"` → decimal-hour conversion and optional **Write to Note** frontmatter persistence.

---

## 🛠️ Workout Deduplication & Google Health Diagnostics

- **OAuth Write Scopes**: Workout and nutrition uploads require `activity_and_fitness.writeonly` and `nutrition.writeonly` on both your GCP Consent Screen and plugin OAuth Scopes settings.
- **Exercise Enum Normalization**: Freeform workout names normalize automatically to Google Health v4 Protobuf types (`WALKING`, `RUNNING`, `STRENGTH_TRAINING`, `BIKING`, `YOGA`, `STRETCHING`, `CALISTHENICS`, `SWIMMING`, `PILATES`, `AEROBIC_WORKOUT`, `OTHER`) while keeping your custom labels in Obsidian.
- **Smart Deduplication**: Cross-references local sessions against cloud workouts using mapped categories, duration tolerances, and overlapping intervals—preferring specific named sessions (e.g., `"Morning Strength (30m)"`) over generic cloud categories so sequential or dual-tracked sessions are never duplicated.

---

## ⌨️ Command Palette Actions & Deep Links

Open the Command Palette (`Ctrl/Cmd + P`) or trigger via `obsidian://health-connect?tab=log&category=nutrition`:

| Command | Description |
| :--- | :--- |
| **`Health Connect: Open Health Activity Hub (Nutrition, Workouts, Mindfulness, Sleep)`** | Opens the 3-tab modal (**Add to Log**, **View History**, **Manage Registry**). |
| **`Health Connect: Quick Log Food / Beverage (Nutrition & Caffeine)`** | Jumps directly to Nutrition, Caffeine, and Dual-Credit Hydration logging. |
| **`Health Connect: Quick Log Workout / Exercise (Google Health)`** | Logs a workout to Google Health v4 and your Daily Note frontmatter. |
| **`Health Connect: Quick Log Mindfulness / Meditation (Daily Note)`** | Logs mindfulness minutes locally to Daily Note frontmatter. |
| **`Health Connect: Quick Log Sleep Stats (Daily Note Frontmatter)`** | Logs sleep duration, deep sleep, sleep score, and readiness to frontmatter. |
| **`Health Connect: Sync Active Note / Today's Google Health Biometrics`** | Syncs today's (or the active note's) biometrics and enabled opt-in metrics. |
| **`Health Connect: Reconcile Workouts with Google Health (Bidirectional)`** | Uploads unrecorded local workouts and merges cloud sessions without duplicates. |
| **`Health Connect: Connect / Authorize Google Account (OAuth)`** | Starts Desktop loopback OAuth or opens the Mobile Sign-In modal. |
| **`Health Connect: Backfill & Sync Last 14 Days Biometrics (Google Health)`** | Backfills historical biometrics day-by-day into past Daily Notes. |
| **`Health Connect: Scan & Ingest Apple Health Drop Folder (JSON)`** | Manually scans your Watched Drop Folder for pending JSON exports. |

---

## ☕ Support the Project

If this plugin helps you track your health and recovery inside Obsidian, consider supporting continued development:

[![Buy Me a Coffee](https://img.shields.io/badge/Donate-Buy%20Me%20A%20Coffee-yellow.svg?style=for-the-badge)](https://buymeacoffee.com/jare0014)

---

## 📄 License

MIT License © 2026 Alex Jarecki
