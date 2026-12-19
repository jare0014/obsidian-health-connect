import { requestUrl, RequestUrlResponse } from "obsidian";
import { HealthPluginSettings, FoodItem } from "../models/HealthSettings";
import { GoogleOAuthService } from "./GoogleOAuthService";
import { deduplicateWorkouts, ParsedWorkout } from "./WorkoutDeduplicator";
import { nutritionLogInterval } from "./NutritionLogTime";
import { hasNutritionLogAttributes, resolveFoodWaterMl } from "./FoodHydration";

export interface HttpResponseLike {
    ok: boolean;
    status: number;
    statusText?: string;
    json: () => Promise<HealthListPayload | null>;
    text: () => Promise<string>;
}

export interface SyncIssue {
    metric: string;
    status: number;
    reason: string;
}

export type HealthMetricMap = Record<string, string | number>;

interface CivilDate {
    year?: number;
    month?: number;
    day?: number;
}

interface CivilTime {
    hour?: number;
    minute?: number;
    second?: number;
}

interface CivilDateTime {
    date?: CivilDate;
    time?: CivilTime;
}

interface HealthInterval {
    startTime?: string;
    endTime?: string;
    civilStartTime?: CivilDateTime;
    civilEndTime?: CivilDateTime;
    startUtcOffset?: string;
    endUtcOffset?: string;
}

interface SampleTime {
    physicalTime?: string;
    civilTime?: CivilDateTime;
}

interface SleepStageSegment {
    type?: string;
    stage?: string;
    level?: string;
    sleepStage?: string;
    minutes?: number | string;
    durationMinutes?: number;
    durationSeconds?: number | string;
    seconds?: number | string;
    duration?: string | { seconds?: number | string; nanos?: number };
    count?: number | string;
    segmentCount?: number;
    interval?: HealthInterval;
    startTime?: string;
    endTime?: string;
}

interface SleepStageSummaryStats {
    minutes?: number;
    count?: number;
}

interface SleepRecord {
    interval?: HealthInterval;
    endTime?: string;
    sleepScore?: number;
    minutesAsleep?: number | string;
    deepSleepMinutes?: number | string;
    lightSleepMinutes?: number | string;
    remSleepMinutes?: number | string;
    awakeMinutes?: number | string;
    stagesSummary?: SleepStageSegment[];
    stages?: SleepStageSegment[] | Record<string, SleepStageSummaryStats | number | string | undefined>;
    segments?: SleepStageSegment[];
    stagesList?: SleepStageSegment[];
    shortAwakenings?: unknown[];
    levels?: {
        data?: SleepStageSegment[];
        summary?: Record<string, SleepStageSummaryStats | undefined>;
    };
    summary?: {
        stagesSummary?: SleepStageSegment[];
        deepSleepMinutes?: number | string;
        minutesInDeepSleep?: number | string;
        lightSleepMinutes?: number | string;
        minutesInLightSleep?: number | string;
        remSleepMinutes?: number | string;
        minutesInRemSleep?: number | string;
        minutesAwake?: number | string;
        awakeMinutes?: number | string;
        awakeCount?: number | string;
        interruptions?: number | string;
        minutesAsleep?: number | string;
        stages?: Record<string, SleepStageSummaryStats | number | string | undefined> | SleepStageSegment[];
    };
}

interface NutrientEntry {
    nutrient?: string;
    quantity?: { grams?: number };
}

interface NutritionLogRecord {
    interval?: HealthInterval;
    foodDisplayName?: string;
    foodName?: string;
    name?: string;
    energy?: { kcal?: number };
    nutrients?: NutrientEntry[];
    serving?: { foodMeasurementUnitDisplayName?: string };
}

interface HydrationLogRecord {
    interval?: HealthInterval;
    amountConsumed?: { milliliters?: number };
    volume?: { milliliters?: number };
}

interface ExerciseRecord {
    interval?: HealthInterval;
    exerciseType?: string;
    type?: string;
    displayName?: string;
}

interface ActiveZoneMinutesRecord {
    interval?: HealthInterval;
    activeZoneMinutes?: number | string;
    totalMinutes?: number | string;
    minutes?: number | string;
    count?: number | string;
}

interface StepsRecord {
    interval?: HealthInterval;
    count?: number | string;
    stepCount?: number | string;
    countSum?: number | string;
}

interface HrvRecord {
    date?: CivilDate;
    interval?: HealthInterval;
    averageHeartRateVariabilityMilliseconds?: number | string;
    deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds?: number | string;
    hrvDailyRmssdMs?: number | string;
    dailyRmssd?: number | string;
    rmssd?: number | string;
}

interface DailyRestingHeartRateRecord {
    date?: CivilDate;
    beatsPerMinute?: number | string;
}

interface DailyOxygenSaturationRecord {
    date?: CivilDate;
    averagePercentage?: number | string;
}

interface OxygenSaturationSample {
    sampleTime?: SampleTime;
    percentage?: number | string;
}

interface DailyRespiratoryRateRecord {
    date?: CivilDate;
    breathsPerMinute?: number | string;
}

interface RespiratoryRateSleepSummaryRecord {
    sampleTime?: SampleTime;
    fullSleepStats?: { breathsPerMinute?: number | string };
    deepSleepStats?: { breathsPerMinute?: number | string };
    remSleepStats?: { breathsPerMinute?: number | string };
    lightSleepStats?: { breathsPerMinute?: number | string };
}

interface WeightSample {
    sampleTime?: SampleTime;
    weightGrams?: number | string;
    weightKg?: number | string;
    kilograms?: number | string;
}

interface BloodPressureReading {
    sampleTime?: SampleTime;
    interval?: HealthInterval;
    systolicMmHg?: number | string;
    diastolicMmHg?: number | string;
    systolic?: number | string;
    diastolic?: number | string;
}

interface BodyFatSample {
    sampleTime?: SampleTime;
    percentage?: number | string;
}

interface BloodGlucoseSample {
    sampleTime?: SampleTime;
    bloodGlucoseMilligramsPerDeciliter?: number | string;
}

interface CoreBodyTemperatureSample {
    sampleTime?: SampleTime;
    temperatureCelsius?: number | string;
}

interface DailySleepTempRecord {
    date?: CivilDate;
    nightlyTemperatureCelsius?: number | string;
}

interface BasalEnergyBurnedRecord {
    interval?: HealthInterval;
    kcal?: number | string;
}

interface HealthDataPoint extends SleepRecord, StepsRecord, Omit<ActiveZoneMinutesRecord, "activeZoneMinutes">, ExerciseRecord, NutritionLogRecord, HydrationLogRecord, HrvRecord, DailyRestingHeartRateRecord, DailyOxygenSaturationRecord, OxygenSaturationSample, DailyRespiratoryRateRecord, RespiratoryRateSleepSummaryRecord, WeightSample, BodyFatSample, BloodPressureReading, BloodGlucoseSample, CoreBodyTemperatureSample, DailySleepTempRecord, BasalEnergyBurnedRecord {
    name?: string;
    id?: string;
    dataPointId?: string;
    startTime?: string;
    sampleTime?: SampleTime;
    value?: number | string;
    sleep?: SleepRecord;
    dailyHeartRateVariability?: HrvRecord;
    steps?: StepsRecord;
    activeZoneMinutes?: ActiveZoneMinutesRecord | number | string;
    activeMinutes?: ActiveZoneMinutesRecord;
    exercise?: ExerciseRecord;
    nutritionLog?: NutritionLogRecord;
    hydrationLog?: HydrationLogRecord;
    dailyRestingHeartRate?: DailyRestingHeartRateRecord;
    dailyOxygenSaturation?: DailyOxygenSaturationRecord;
    oxygenSaturation?: OxygenSaturationSample;
    dailyRespiratoryRate?: DailyRespiratoryRateRecord;
    respiratoryRateSleepSummary?: RespiratoryRateSleepSummaryRecord;
    weight?: WeightSample;
    bodyFat?: BodyFatSample;
    bloodPressure?: BloodPressureReading;
    bloodGlucose?: BloodGlucoseSample;
    coreBodyTemperature?: CoreBodyTemperatureSample;
    dailySleepTemperatureDerivations?: DailySleepTempRecord;
    basalEnergyBurned?: BasalEnergyBurnedRecord;
}

interface HealthListPayload {
    dataPoint?: HealthDataPoint[];
    dataPoints?: HealthDataPoint[];
    points?: HealthDataPoint[];
    rollupDataPoints?: HealthDataPoint[];
    nextPageToken?: string;
    error?: {
        message?: string;
        status?: string;
    };
}

interface HttpStatusError extends Error {
    status?: number;
}

export const ALCOHOL_BEVERAGE_REGEX = /(?:bourbon|whiskey|whisky|beer|wine|vodka|rum|tequila|gin|cocktail|ipa|dipa|neipa|tipa|lager|ale|stout|porter|pilsner|pilsener|pilsnar|pils|bock|sour|hefeweizen|witbier|weissbier|kolsch|kölsch|tripel|dubbel|quadrupel|radler|shandy|cider|scotch|brandy|cognac|armagnac|sake|soju|mezcal|hard seltzer|seltzer|hard tea|hard lemonade|hard kombucha|malt liquor|malt beverage|prosecco|champagne|cava|sangria|cabernet|merlot|pinot|chardonnay|sauvignon|riesling|zinfandel|syrah|shiraz|mead|highball|margarita|martini|old fashioned|manhattan|paloma|mojito|daiquiri|negroni|cosmopolitan|moscow mule|liquor|spirits|booze|liqueur)/i;

const SCOPE_HEALTH_METRICS_READ = "https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly";
const SCOPE_BODY_MEASUREMENTS_READ = "https://www.googleapis.com/auth/googlehealth.body_measurements.readonly";
const SCOPE_ACTIVITY_READ = "https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly";

export class GoogleHealthService {
    private settings: HealthPluginSettings;
    private oauth: GoogleOAuthService;
    public lastApiError: string | null = null;
    public lastSyncIssues: SyncIssue[] = [];

    constructor(settings: HealthPluginSettings, oauth: GoogleOAuthService) {
        this.settings = settings;
        this.oauth = oauth;
    }

    private safeParseJson(res: RequestUrlResponse): HealthListPayload | null {
        try {
            if (res.json !== undefined && res.json !== null && typeof res.json === "object") {
                return res.json as HealthListPayload;
            }
        } catch {
            // fall through to text parse
        }
        try {
            return res.text ? (JSON.parse(res.text) as HealthListPayload) : null;
        } catch {
            return null;
        }
    }

    private toHttpResponse(res: RequestUrlResponse): HttpResponseLike {
        return {
            ok: res.status >= 200 && res.status < 300,
            status: res.status,
            statusText: "",
            json: async () => this.safeParseJson(res),
            text: async () => typeof res.text === "string" ? res.text : ""
        };
    }

    private async sendRequest(
        url: string,
        options: { method?: string; headers?: Record<string, string>; body?: string } = {}
    ): Promise<HttpResponseLike> {
        const res = await requestUrl({
            url,
            method: options.method || "GET",
            headers: options.headers,
            body: options.body,
            throw: false
        });
        return this.toHttpResponse(res);
    }

    private async fetchWithTimeout(
        url: string,
        options: { method?: string; headers?: Record<string, string>; body?: string } = {},
        timeoutMs: number = 12000
    ): Promise<HttpResponseLike | null> {
        let timeoutId: number | undefined;
        try {
            const timeoutPromise = new Promise<never>((_, reject) => {
                timeoutId = window.setTimeout(() => reject(new Error(`Request timed out after ${timeoutMs}ms`)), timeoutMs);
            });
            return await Promise.race([this.sendRequest(url, options), timeoutPromise]);
        } catch (e) {
            console.warn(`[HealthService] Request to ${url} timed out or failed:`, e);
            return null;
        } finally {
            if (timeoutId !== undefined) window.clearTimeout(timeoutId);
        }
    }

    private recordSyncIssue(metric: string, status: number, detail?: string): void {
        let reason = detail || "";
        if (status === 0) {
            reason = "Request timed out or network failed";
        } else if (status === 401) {
            reason = "Unauthorized or expired Google Health token";
        } else if (status === 403) {
            reason = "Missing Google Health OAuth scope permission";
        } else if (!reason) {
            reason = `HTTP ${status}`;
        }
        this.lastSyncIssues.push({ metric, status, reason });
        this.lastApiError = `${metric}: ${reason}`;
    }

    private async fetchPaginatedDataPoints(
        baseUrl: string,
        headers: Record<string, string>,
        maxPages: number = 5,
        shouldStop?: (pagePoints: HealthDataPoint[]) => boolean
    ): Promise<{ ok: boolean; status: number; dataPoints: HealthDataPoint[]; errorDetail?: string }> {
        const dataPoints: HealthDataPoint[] = [];
        const seenTokens = new Set<string>();
        let pageToken = "";
        let pageCount = 0;

        do {
            const sep = baseUrl.includes("?") ? "&" : "?";
            const url = pageToken
                ? `${baseUrl}${sep}pageToken=${encodeURIComponent(pageToken)}`
                : baseUrl;
            const res = await this.fetchWithTimeout(url, { headers });
            if (!res) {
                return { ok: false, status: 0, dataPoints, errorDetail: "Request timed out or network failed" };
            }
            if (!res.ok) {
                const errJson = await res.json().catch(() => null);
                const errText = errJson?.error?.message || (await res.text().catch(() => "")) || res.statusText || "";
                return { ok: false, status: res.status, dataPoints, errorDetail: errText.slice(0, 140) };
            }
            const page = await res.json().catch(() => null);
            const pagePoints = page?.dataPoint || page?.dataPoints || page?.points || [];
            if (Array.isArray(pagePoints) && pagePoints.length > 0) {
                dataPoints.push(...pagePoints);
            }
            if (shouldStop && shouldStop(Array.isArray(pagePoints) ? pagePoints : [])) {
                break;
            }
            pageToken = typeof page?.nextPageToken === "string" ? page.nextPageToken : "";
            if (pageToken && seenTokens.has(pageToken)) {
                break;
            }
            if (pageToken) seenTokens.add(pageToken);
            pageCount++;
        } while (pageToken && pageCount < maxPages);

        return { ok: true, status: 200, dataPoints };
    }

    public async fetchDailyHealth(targetDate: Date = new Date()): Promise<HealthMetricMap> {
        this.lastSyncIssues = [];
        this.lastApiError = null;

        const token = await this.oauth.getAccessToken();
        if (!token) {
            throw new Error(this.oauth.lastAuthError || "No active Google Health access token. Please connect or re-authorize in settings.");
        }

        const year = targetDate.getFullYear();
        const month = String(targetDate.getMonth() + 1).padStart(2, '0');
        const day = String(targetDate.getDate()).padStart(2, '0');
        const dateStr = `${year}-${month}-${day}`;

        // Next day for date-based filters
        const nextDt = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate() + 1, 12, 0, 0);
        const nextDateStr = `${nextDt.getFullYear()}-${String(nextDt.getMonth() + 1).padStart(2, '0')}-${String(nextDt.getDate()).padStart(2, '0')}`;

        // Local sleep window: Yesterday noon to Today 18:00 local time (captures late wakeups while prioritizing main sleep on dateStr)
        const startLocalSleep = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate() - 1, 12, 0, 0);
        const endLocalSleep = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate(), 18, 0, 0);
        const startIso = startLocalSleep.toISOString();
        const endIso = endLocalSleep.toISOString();
        const sleepWindow = {
            dateStr,
            startMs: startLocalSleep.getTime(),
            endMs: endLocalSleep.getTime()
        };

        const headers = { Authorization: `Bearer ${token}` };
        const results: HealthMetricMap = {};

        if (this.settings.healthSyncConfig?.sleep?.enabled !== false) {
            try {
                // 1. Google Health v4 Sleep Sessions (filtered + paginated, with unfiltered & :reconcile fallbacks)
                const sleepFilter = `sleep.interval.end_time >= "${startIso}" AND sleep.interval.end_time < "${endIso}"`;
                const sleepUrl = `https://health.googleapis.com/v4/users/me/dataTypes/sleep/dataPoints?filter=${encodeURIComponent(sleepFilter)}&pageSize=25`;
                let sleepFetch = await this.fetchPaginatedDataPoints(sleepUrl, headers, 5);
                let sleepMetrics = sleepFetch.ok
                    ? this.parseSleepPayload({ dataPoints: sleepFetch.dataPoints }, sleepWindow)
                    : {};

                if (!sleepFetch.ok && sleepFetch.status !== 401 && sleepFetch.status !== 403) {
                    const fallbackSleepUrl = `https://health.googleapis.com/v4/users/me/dataTypes/sleep/dataPoints?pageSize=25`;
                    const fallbackFetch = await this.fetchPaginatedDataPoints(
                        fallbackSleepUrl,
                        headers,
                        10,
                        (pagePoints) => Object.keys(this.parseSleepPayload({ dataPoints: pagePoints }, sleepWindow)).length > 0
                    );
                    if (fallbackFetch.ok) {
                        sleepFetch = fallbackFetch;
                        sleepMetrics = this.parseSleepPayload({ dataPoints: fallbackFetch.dataPoints }, sleepWindow);
                    }
                }

                if (Object.keys(sleepMetrics).length === 0 && sleepFetch.status !== 401 && sleepFetch.status !== 403) {
                    const civilSleepFilter = `sleep.interval.civil_end_time >= "${dateStr}" AND sleep.interval.civil_end_time < "${nextDateStr}"`;
                    const reconcileUrl = `https://health.googleapis.com/v4/users/me/dataTypes/sleep/dataPoints:reconcile?filter=${encodeURIComponent(civilSleepFilter)}&pageSize=25`;
                    const reconcileFetch = await this.fetchPaginatedDataPoints(reconcileUrl, headers, 5);
                    if (reconcileFetch.ok && reconcileFetch.dataPoints.length > 0) {
                        sleepMetrics = this.parseSleepPayload({ dataPoints: reconcileFetch.dataPoints }, sleepWindow);
                    }
                }

                if (Object.keys(sleepMetrics).length > 0) {
                    Object.assign(results, sleepMetrics);
                } else if (!sleepFetch.ok) {
                    this.recordSyncIssue("sleep", sleepFetch.status, sleepFetch.errorDetail);
                }
            } catch (e: unknown) {
                console.error("Sleep fetch error:", e);
                this.recordSyncIssue("sleep", 0, e instanceof Error ? e.message : undefined);
            }
        }

        if (this.settings.healthSyncConfig?.hrv?.enabled !== false) {
            try {
                // 2. Google Health v4 Daily HRV (filtered by date + paginated, with unfiltered paginated fallback)
                const hrvFilter = `daily_heart_rate_variability.date >= "${dateStr}" AND daily_heart_rate_variability.date < "${nextDateStr}"`;
                const hrvUrl = `https://health.googleapis.com/v4/users/me/dataTypes/daily-heart-rate-variability/dataPoints?filter=${encodeURIComponent(hrvFilter)}&pageSize=100`;
                let hrvFetch = await this.fetchPaginatedDataPoints(hrvUrl, headers, 5);
                let vitalsMetrics = hrvFetch.ok
                    ? this.parseVitalsPayload({ dataPoints: hrvFetch.dataPoints }, dateStr)
                    : {};

                if ((!hrvFetch.ok || Object.keys(vitalsMetrics).length === 0) && hrvFetch.status !== 401 && hrvFetch.status !== 403) {
                    const fallbackHrvUrl = `https://health.googleapis.com/v4/users/me/dataTypes/daily-heart-rate-variability/dataPoints?pageSize=1000`;
                    const fallbackFetch = await this.fetchPaginatedDataPoints(
                        fallbackHrvUrl,
                        headers,
                        10,
                        (pagePoints) => Object.keys(this.parseVitalsPayload({ dataPoints: pagePoints }, dateStr)).length > 0
                    );
                    if (fallbackFetch.ok) {
                        hrvFetch = fallbackFetch;
                        vitalsMetrics = this.parseVitalsPayload({ dataPoints: fallbackFetch.dataPoints }, dateStr);
                    }
                }

                if (Object.keys(vitalsMetrics).length > 0) {
                    Object.assign(results, vitalsMetrics);
                } else if (!hrvFetch.ok) {
                    this.recordSyncIssue("hrv", hrvFetch.status, hrvFetch.errorDetail);
                }
            } catch (e: unknown) {
                console.error("Vitals fetch error:", e);
                this.recordSyncIssue("hrv", 0, e instanceof Error ? e.message : undefined);
            }
        }

        try {
            // 3. Google Health v4 Activity & Steps
            // Priority 1: dailyRollUp endpoint provides authoritative reconciled daily total steps
            let stepsFound = false;
            try {
                const rollupUrl = `https://health.googleapis.com/v4/users/me/dataTypes/steps/dataPoints:dailyRollUp`;
                const rollupBody = {
                    range: {
                        start: {
                            date: {
                                year: targetDate.getFullYear(),
                                month: targetDate.getMonth() + 1,
                                day: targetDate.getDate()
                            }
                        },
                        end: {
                            date: {
                                year: nextDt.getFullYear(),
                                month: nextDt.getMonth() + 1,
                                day: nextDt.getDate()
                            }
                        }
                    }
                };
                const rollupRes = await this.fetchWithTimeout(rollupUrl, {
                    method: "POST",
                    headers: { ...headers, "Content-Type": "application/json" },
                    body: JSON.stringify(rollupBody)
                });
                if (rollupRes && rollupRes.ok) {
                    const rollupData = await rollupRes.json();
                    const rollupPoints = rollupData?.rollupDataPoints || rollupData?.dataPoints || [];
                    for (const rp of rollupPoints) {
                        const rawCount = rp.steps?.countSum ?? rp.steps?.count ?? rp.countSum;
                        if (rawCount !== undefined && rawCount !== null) {
                            const count = parseInt(String(rawCount), 10);
                            if (!isNaN(count) && count > 0) {
                                const key = this.settings.healthSyncConfig?.steps?.key || "steps";
                                results[key] = count;
                                stepsFound = true;
                                break;
                            }
                        }
                    }
                }
            } catch (rollupErr) {
                console.warn("[HealthService] dailyRollUp steps failed, trying list endpoint:", rollupErr);
            }

            // Priority 2: Fallback to list endpoint with civil time filter & max page size to accumulate intraday epochs
            if (!stepsFound) {
                const stepsFilter = `steps.interval.civil_start_time >= "${dateStr}" AND steps.interval.civil_start_time < "${nextDateStr}"`;
                const stepsUrl = `https://health.googleapis.com/v4/users/me/dataTypes/steps/dataPoints?filter=${encodeURIComponent(stepsFilter)}&pageSize=10000`;
                let stepsRes = await this.fetchWithTimeout(stepsUrl, { headers });
                if (!stepsRes || !stepsRes.ok) {
                    const fallbackUrl = `https://health.googleapis.com/v4/users/me/dataTypes/steps/dataPoints?pageSize=10000`;
                    stepsRes = await this.fetchWithTimeout(fallbackUrl, { headers });
                }
                if (stepsRes && stepsRes.ok) {
                    const data = await stepsRes.json();
                    const actMetrics = this.parseActivityPayload(data, dateStr);
                    Object.assign(results, actMetrics);
                } else if (!stepsRes || stepsRes.status === 401 || stepsRes.status === 0 || stepsRes.status >= 500 || (stepsRes.status === 403 && this.settings.healthSyncConfig?.steps?.enabled !== false)) {
                    this.recordSyncIssue("steps", stepsRes ? stepsRes.status : 0);
                }
            }
        } catch (e: unknown) {
            console.error("Activity/Steps fetch error:", e);
            this.recordSyncIssue("steps", 0, e instanceof Error ? e.message : undefined);
        }

        try {
            // 3b. Google Health v4 Active Zone Minutes
            const azmFilter = `active_zone_minutes.interval.civil_start_time >= "${dateStr}" AND active_zone_minutes.interval.civil_start_time < "${nextDateStr}"`;
            const azmUrl = `https://health.googleapis.com/v4/users/me/dataTypes/active-zone-minutes/dataPoints?filter=${encodeURIComponent(azmFilter)}&pageSize=10000`;
            let azmRes = await this.fetchWithTimeout(azmUrl, { headers });
            if (!azmRes || !azmRes.ok) {
                azmRes = await this.fetchWithTimeout(`https://health.googleapis.com/v4/users/me/dataTypes/active-zone-minutes/dataPoints?pageSize=10000`, { headers });
            }
            if (azmRes && azmRes.ok) {
                const data = await azmRes.json();
                const azmMetrics = this.parseActiveZoneMinutesPayload(data, dateStr);
                Object.assign(results, azmMetrics);
            } else if (!azmRes || azmRes.status === 401 || azmRes.status === 0 || azmRes.status >= 500) {
                this.recordSyncIssue("active_minutes", azmRes ? azmRes.status : 0);
            }
        } catch (e: unknown) {
            console.error("Active Zone Minutes fetch error:", e);
            this.recordSyncIssue("active_minutes", 0, e instanceof Error ? e.message : undefined);
        }

        try {
            // 4. Google Health v4 Exercise
            const exerciseFilter = `exercise.interval.civil_start_time >= "${dateStr}" AND exercise.interval.civil_start_time < "${nextDateStr}"`;
            const exerciseUrl = `https://health.googleapis.com/v4/users/me/dataTypes/exercise/dataPoints?filter=${encodeURIComponent(exerciseFilter)}&pageSize=25`;
            let exerciseRes = await this.fetchWithTimeout(exerciseUrl, { headers });
            if (!exerciseRes || !exerciseRes.ok) {
                exerciseRes = await this.fetchWithTimeout(`https://health.googleapis.com/v4/users/me/dataTypes/exercise/dataPoints?pageSize=25`, { headers });
            }
            if (exerciseRes && exerciseRes.ok) {
                const data = await exerciseRes.json();
                const exMetrics = this.parseExercisePayload(data, dateStr);
                Object.assign(results, exMetrics);
            } else if (!exerciseRes || exerciseRes.status === 401 || exerciseRes.status === 0 || exerciseRes.status >= 500) {
                this.recordSyncIssue("exercise", exerciseRes ? exerciseRes.status : 0);
            }
        } catch (e: unknown) {
            console.error("Exercise session fetch error:", e);
            this.recordSyncIssue("exercise", 0, e instanceof Error ? e.message : undefined);
        }

        try {
            // 5. Google Health v4 Nutrition (Calories, Protein, Caffeine)
            const data = await this.fetchNutritionDataPoints(headers);
            const nutMetrics = this.parseNutritionPayload(data, dateStr);
            Object.assign(results, nutMetrics);
        } catch (e: unknown) {
            console.error("Nutrition fetch error:", e);
            const httpErr = e as HttpStatusError | null;
            const status = typeof httpErr?.status === "number" ? httpErr.status : 0;
            if (status === 401 || status === 0 || status >= 500) {
                this.recordSyncIssue("nutrition", status, e instanceof Error ? e.message : undefined);
            }
        }

        // 6. Alcohol: Google Health v4 exposes no `alcohol-consumption` data type;
        // alcohol intake is logged via `nutrition-log` and parsed in step 5 above.

        try {
            // 7. Google Health v4 Hydration
            const hydUrl = `https://health.googleapis.com/v4/users/me/dataTypes/hydration-log/dataPoints`;
            const hydRes = await this.fetchWithTimeout(hydUrl, { headers });
            if (hydRes && hydRes.ok) {
                const data = await hydRes.json();
                const hydMetrics = this.parseHydrationPayload(data, dateStr);
                Object.assign(results, hydMetrics);
            } else if (!hydRes || hydRes.status === 401 || hydRes.status === 0 || hydRes.status >= 500) {
                this.recordSyncIssue("hydration", hydRes ? hydRes.status : 0);
            }
        } catch (e: unknown) {
            console.error("Hydration fetch error:", e);
            this.recordSyncIssue("hydration", 0, e instanceof Error ? e.message : undefined);
        }

        try {
            // 8. Google Health v4 Mindfulness Sessions
            const mindSessions = await this.fetchMindfulnessSessionsForDate(dateStr);
            const totalMindMins = mindSessions.reduce((sum, s) => sum + s.durationMins, 0);
            if (totalMindMins > 0) {
                const key = this.settings.healthSyncConfig?.mindfulness?.key || "mindfulness_minutes";
                results[key] = totalMindMins;
            }
        } catch (e) {
            console.error("Mindfulness session fetch error:", e);
        }

        try {
            // 9. Opt-in Vitals & Body Measurements (fetched ONLY when mapped & enabled)
            const extraVitals = await this.fetchOptInVitalsAndBody(dateStr, nextDateStr, headers);
            Object.assign(results, extraVitals);
        } catch (e) {
            console.error("Opt-in vitals fetch error:", e);
        }

        return results;
    }

    private async fetchNutritionDataPoints(headers: Record<string, string>): Promise<{ dataPoints: HealthDataPoint[] }> {
        const dataPoints: HealthDataPoint[] = [];
        const seenTokens = new Set<string>();
        let pageToken = '';
        do {
            const url = 'https://health.googleapis.com/v4/users/me/dataTypes/nutrition-log/dataPoints?pageSize=1000' +
                (pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : '');
            const response = await this.fetchWithTimeout(url, { headers });
            if (!response) {
                const err: HttpStatusError = new Error('Could not fetch complete nutrition history.');
                err.status = 0;
                throw err;
            }
            if (!response.ok) {
                const err: HttpStatusError = new Error('Could not fetch complete nutrition history.');
                err.status = response.status;
                throw err;
            }
            const page = await response.json();
            dataPoints.push(...(page?.dataPoints || page?.dataPoint || page?.points || []));
            pageToken = page?.nextPageToken || '';
            if (pageToken && seenTokens.has(pageToken)) throw new Error('Repeated nutrition history page token.');
            if (pageToken) seenTokens.add(pageToken);
        } while (pageToken);
        return { dataPoints };
    }

    public async postFoodOrDrink(food: FoodItem, amount: number = 1.0, loggedAt: Date = new Date()): Promise<boolean> {
        this.lastApiError = null;
        const interval = nutritionLogInterval(loggedAt);
        const token = await this.oauth.getAccessToken();
        if (!token) {
            this.lastApiError = 'Not authenticated with Google Health.';
            return false;
        }

        try {
            const waterMl = resolveFoodWaterMl(food) * amount;
            const shouldPostNutrition = hasNutritionLogAttributes(food);
            const shouldPostHydration = waterMl > 0;

            if (shouldPostNutrition) {
                const nutrientsList: Array<{ nutrient: string; quantity: { grams: number } }> = [];
                if (food.caffeineMg) {
                    nutrientsList.push({ nutrient: "CAFFEINE", quantity: { grams: (food.caffeineMg / 1000) * amount } });
                }
                if (food.proteinG) {
                    nutrientsList.push({ nutrient: "PROTEIN", quantity: { grams: food.proteinG * amount } });
                }

                const alcoholGrams = food.category === 'alcohol' || food.alcoholMg
                    ? ((food.alcoholMg || 14000) / 1000) * amount : undefined;
                const nutritionLog: {
                    interval: ReturnType<typeof nutritionLogInterval>;
                    foodDisplayName: string;
                    nutrients: typeof nutrientsList;
                    mealType: string;
                    energy?: { kcal: number };
                } = {
                    interval,
                    // Google Health exposes no alcohol data type or nutrient enum.
                    // Preserve declared grams in the supported display-name field for round-trip sync.
                    foodDisplayName: alcoholGrams !== undefined
                        ? `${food.name} [${Number(alcoholGrams.toFixed(6))} g alcohol]` : food.name,
                    nutrients: nutrientsList,
                    mealType: "SNACK"
                };

                if (food.calories) {
                    nutritionLog.energy = { kcal: food.calories * amount };
                } else if (alcoholGrams !== undefined) {
                    nutritionLog.energy = { kcal: alcoholGrams * 7 };
                }

                const res = await this.sendRequest("https://health.googleapis.com/v4/users/me/dataTypes/nutrition-log/dataPoints", {
                    method: "POST",
                    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                    body: JSON.stringify({ nutritionLog })
                });
                const nutritionOk = await this.foodPostSucceeded(res);
                if (!nutritionOk) return false;
            }

            if (shouldPostHydration) {
                const payload = {
                    hydrationLog: {
                        interval,
                        amountConsumed: { milliliters: waterMl }
                    }
                };
                const res = await this.sendRequest("https://health.googleapis.com/v4/users/me/dataTypes/hydration-log/dataPoints", {
                    method: "POST",
                    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                    body: JSON.stringify(payload)
                });
                const hydrationOk = await this.foodPostSucceeded(res);
                if (!hydrationOk) return false;
            }

            return shouldPostNutrition || shouldPostHydration;
        } catch (e) {
            this.lastApiError = e instanceof Error ? e.message : 'Food upload failed.';
            console.error("Food post error:", e);
            return false;
        }
    }

    private async foodPostSucceeded(response: HttpResponseLike): Promise<boolean> {
        if (response.ok) return true;
        const error = await response.json().catch(() => null);
        this.lastApiError = `HTTP ${response.status}: ${error?.error?.message || response.statusText || 'Upload failed'}`;
        return false;
    }

    private declaredAlcoholGrams(name: string): number | undefined {
        const match = name.match(/\[(\d+(?:\.\d+)?) g alcohol\]$/);
        return match ? Number(match[1]) : undefined;
    }

    public mapExerciseType(exerciseName: string, targetExerciseType?: string): string {
        const lower = (exerciseName || "").toLowerCase();
        let exerciseType = "OTHER";

        if (targetExerciseType && targetExerciseType.trim() !== "") {
            exerciseType = targetExerciseType.trim().toUpperCase();
        } else {
            const registry = this.settings.workoutRegistry || [];
            const matched = registry.find(w => w.name.toLowerCase() === lower || w.id.toLowerCase() === lower);
            if (matched && matched.googleHealthType) {
                exerciseType = matched.googleHealthType.trim().toUpperCase();
            } else if (lower.includes("walk")) exerciseType = "WALKING";
            else if (lower.includes("run")) exerciseType = "RUNNING";
            else if (lower.includes("bik") || lower.includes("cycl")) exerciseType = "BIKING";
            else if (lower.includes("yoga")) exerciseType = "YOGA";
            else if (lower.includes("stretch")) exerciseType = "STRETCHING";
            else if (lower.includes("meditat") || lower.includes("mindful")) exerciseType = "MEDITATE";
            else if (lower.includes("weight") || lower.includes("strength") || lower.includes("gym") || lower.includes("phase 2") || lower.includes("phase 3")) exerciseType = "STRENGTH_TRAINING";
            else if (lower.includes("phase 1") || lower.includes("calisthenic") || lower.includes("exercise") || lower.includes("mobility") || lower.includes("postur")) exerciseType = "CALISTHENICS";
            else if (lower.includes("swim")) exerciseType = "SWIMMING";
            else if (lower.includes("pilates")) exerciseType = "PILATES";
            else if (lower.includes("aerobic") || lower.includes("cardio")) exerciseType = "AEROBIC_WORKOUT";
        }

        // Clean up legacy or invalid enum mappings to valid Google Health v4 ExerciseType
        if (exerciseType === "OTHER_WORKOUT" || exerciseType === "WORKOUT") {
            exerciseType = "OTHER";
        } else if (exerciseType === "AEROBICS") {
            exerciseType = "AEROBIC_WORKOUT";
        }

        return exerciseType;
    }

    public async postExerciseSession(
        exerciseName: string,
        startTime: string | Date,
        endTime: string | Date,
        targetExerciseType?: string
    ): Promise<boolean> {
        const token = await this.oauth.getAccessToken();
        if (!token) return false;

        const startDate = typeof startTime === "string" ? new Date(startTime) : startTime;
        const endDate = typeof endTime === "string" ? new Date(endTime) : endTime;
        if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
            console.error("[HealthService] Invalid timestamps for exercise:", { startTime, endTime });
            return false;
        }

        const offsetSeconds = -startDate.getTimezoneOffset() * 60;
        const interval = {
            startTime: startDate.toISOString(),
            endTime: endDate.toISOString(),
            startUtcOffset: `${offsetSeconds}s`,
            endUtcOffset: `${offsetSeconds}s`
        };

        const exerciseType = this.mapExerciseType(exerciseName, targetExerciseType);

        const payload = {
            exercise: {
                exerciseType,
                interval
            }
        };

        try {
            const res = await this.sendRequest("https://health.googleapis.com/v4/users/me/dataTypes/exercise/dataPoints", {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(payload)
            });
            if (res.ok || res.status === 201) {
                this.lastApiError = null;
                return true;
            }

            const errText = await res.text().catch(() => "");
            console.error(`[HealthService] Exercise post error (${res.status}):`, errText);
            if (res.status === 403 || errText.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT") || errText.includes("insufficient")) {
                this.lastApiError = "Missing Google Health write permission. Re-authorize Google Health in Settings.";
            } else {
                this.lastApiError = `Google Health API error (${res.status}): ${errText.slice(0, 100)}`;
            }
            return false;
        } catch (e: unknown) {
            console.error("[HealthService] Exercise post error:", e);
            this.lastApiError = e instanceof Error ? e.message : "Network request failed";
            return false;
        }
    }

    public async fetchExerciseSessionsForDate(dateStr: string): Promise<Array<{ id?: string; type: string; start: number; end: number; durationMins: number }>> {
        const token = await this.oauth.getAccessToken();
        if (!token) return [];

        const headers = { Authorization: `Bearer ${token}` };
        const nextDate = new Date(`${dateStr}T00:00:00`);
        nextDate.setDate(nextDate.getDate() + 1);
        const nextDateStr = nextDate.toISOString().split("T")[0];

        try {
            const exerciseFilter = `exercise.interval.civil_start_time >= "${dateStr}" AND exercise.interval.civil_start_time < "${nextDateStr}"`;
            const exerciseUrl = `https://health.googleapis.com/v4/users/me/dataTypes/exercise/dataPoints?filter=${encodeURIComponent(exerciseFilter)}&pageSize=100`;
            let exerciseRes = await this.fetchWithTimeout(exerciseUrl, { headers });
            if (!exerciseRes || !exerciseRes.ok) {
                exerciseRes = await this.fetchWithTimeout(`https://health.googleapis.com/v4/users/me/dataTypes/exercise/dataPoints?pageSize=100`, { headers });
            }
            if (!exerciseRes || !exerciseRes.ok) return [];

            const data = await exerciseRes.json();
            const points = data?.dataPoint || data?.dataPoints || data?.points || [];
            const sessions: Array<{ id?: string; type: string; start: number; end: number; durationMins: number }> = [];

            for (const p of points) {
                const ex = p.exercise || p;
                const interval = ex.interval || p.interval;
                if (interval && (this.isCivilDateMatch(interval, dateStr) || this.isSameLocalDate(interval.startTime || "", dateStr))) {
                    const rawType = String(ex.exerciseType || ex.type || "").toUpperCase();
                    if (rawType === "MEDITATE" || rawType === "MINDFULNESS") continue;

                    const type = ex.exerciseType || ex.type || "Workout";
                    const start = new Date(interval.startTime || "").getTime();
                    const end = new Date(interval.endTime || "").getTime();
                    const durationMins = Math.round((end - start) / (1000 * 60));
                    const formattedType = String(type)
                        .replace(/_/g, ' ')
                        .toLowerCase()
                        .replace(/\b\w/g, l => l.toUpperCase());
                    const dpId = p.name || p.dataPointId || p.id || undefined;

                    if (durationMins > 0 && !isNaN(start) && !isNaN(end)) {
                        sessions.push({ id: dpId, type: formattedType, start, end, durationMins });
                    }
                }
            }
            return sessions;
        } catch (e) {
            console.error("[HealthService] Error fetching exercise sessions for date:", e);
            return [];
        }
    }

    public async postMindfulnessSession(
        startTime: string | Date,
        endTime: string | Date,
        title: string = "Meditation"
    ): Promise<boolean> {
        this.lastApiError = null;
        const token = await this.oauth.getAccessToken();
        if (!token) {
            this.lastApiError = "No Google Health access token. Please connect in settings.";
            return false;
        }

        const startDate = typeof startTime === "string" ? new Date(startTime) : startTime;
        const endDate = typeof endTime === "string" ? new Date(endTime) : endTime;
        if (isNaN(startDate.getTime()) || isNaN(endDate.getTime())) {
            this.lastApiError = "Invalid timestamps for mindfulness session.";
            console.error("[HealthService] Invalid timestamps for mindfulness session:", { startTime, endTime });
            return false;
        }

        const offsetSeconds = -startDate.getTimezoneOffset() * 60;
        const interval = {
            startTime: startDate.toISOString(),
            endTime: endDate.toISOString(),
            startUtcOffset: `${offsetSeconds}s`,
            endUtcOffset: `${offsetSeconds}s`
        };

        // Google Health REST API v4 accepts meditation sessions as exercise with exerciseType: "MEDITATE"
        const payload = {
            exercise: {
                displayName: title || "Meditation",
                exerciseType: "MEDITATE",
                interval
            }
        };

        try {
            const res = await this.sendRequest("https://health.googleapis.com/v4/users/me/dataTypes/exercise/dataPoints", {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify(payload)
            });

            if (res.ok || res.status === 201) {
                this.lastApiError = null;
                return true;
            }

            const errText = await res.text().catch(() => "");
            console.error(`[HealthService] Mindfulness session post error (${res.status}):`, errText);
            if (res.status === 403 || errText.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT") || errText.includes("insufficient")) {
                this.lastApiError = "Missing Google Health write permission. Re-authorize Google Health in Settings.";
            } else {
                this.lastApiError = `Google Health API error (${res.status}): ${errText.slice(0, 140)}`;
            }
            return false;
        } catch (e: unknown) {
            console.error("[HealthService] Mindfulness post error:", e);
            this.lastApiError = e instanceof Error ? e.message : "Network request failed";
            return false;
        }
    }

    public async fetchMindfulnessSessionsForDate(dateStr: string): Promise<Array<{ id?: string; start: number; end: number; durationMins: number }>> {
        const token = await this.oauth.getAccessToken();
        if (!token) return [];

        const headers = { Authorization: `Bearer ${token}` };
        const sessions: Array<{ id?: string; start: number; end: number; durationMins: number }> = [];

        try {
            const nextDate = new Date(`${dateStr}T00:00:00`);
            nextDate.setDate(nextDate.getDate() + 1);
            const nextDateStr = `${nextDate.getFullYear()}-${String(nextDate.getMonth() + 1).padStart(2, '0')}-${String(nextDate.getDate()).padStart(2, '0')}`;

            // In Google Health v4 REST API, meditation is tracked under exercise dataPoints with exerciseType: "MEDITATE"
            const exerciseFilter = `exercise.interval.civil_start_time >= "${dateStr}" AND exercise.interval.civil_start_time < "${nextDateStr}"`;
            let exerciseRes = await this.fetchWithTimeout(`https://health.googleapis.com/v4/users/me/dataTypes/exercise/dataPoints?filter=${encodeURIComponent(exerciseFilter)}&pageSize=100`, { headers });
            
            if (!exerciseRes || !exerciseRes.ok) {
                // Fallback query without civil_start_time filter
                exerciseRes = await this.fetchWithTimeout(`https://health.googleapis.com/v4/users/me/dataTypes/exercise/dataPoints?pageSize=100`, { headers });
            }

            if (exerciseRes && exerciseRes.ok) {
                const data = await exerciseRes.json();
                const points = data?.dataPoint || data?.dataPoints || data?.points || [];
                for (const p of points) {
                    const ex = p.exercise || p;
                    const interval = ex.interval || p.interval;
                    if (interval && (this.isCivilDateMatch(interval, dateStr) || this.isSameLocalDate(interval.startTime || "", dateStr))) {
                        const rawType = String(ex.exerciseType || ex.type || "").toUpperCase();
                        if (rawType === "MEDITATE" || rawType === "MINDFULNESS" || rawType.includes("MEDITAT")) {
                            const start = new Date(interval.startTime || "").getTime();
                            const end = new Date(interval.endTime || "").getTime();
                            const durationMins = Math.round((end - start) / 60000);
                            const dpId = p.name || p.dataPointId || p.id || undefined;
                            if (durationMins > 0 && !isNaN(start) && !isNaN(end)) {
                                sessions.push({ id: dpId, start, end, durationMins });
                            }
                        }
                    }
                }
            }

            return sessions;
        } catch (e) {
            console.error("[HealthService] Error fetching mindfulness sessions for date:", e);
            return [];
        }
    }

    public async deleteHealthDataPoint(dataType: string, dataPointIdOrName: string): Promise<boolean> {
        const token = await this.oauth.getAccessToken();
        if (!token) return false;

        const fullName = dataPointIdOrName.startsWith("users/")
            ? dataPointIdOrName
            : `users/me/dataTypes/${dataType}/dataPoints/${dataPointIdOrName}`;

        const url = `https://health.googleapis.com/v4/users/me/dataTypes/${encodeURIComponent(dataType)}/dataPoints:batchDelete`;

        try {
            const res = await this.sendRequest(url, {
                method: "POST",
                headers: {
                    Authorization: `Bearer ${token}`,
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({ names: [fullName] })
            });

            if (res.ok || res.status === 200 || res.status === 204) {
                return true;
            }

            const errJson = await res.json().catch(() => null);
            console.warn(`[HealthService] Primary batchDelete failed (${res.status}):`, errJson);

            // Cross-client provenance check: If entry was logged by a different OAuth client,
            // Google Health returns 403 PERMISSION_DENIED / DATA_POINT_NOT_OWNED_BY_CLIENT.
            if (res.status === 403 && (
                errJson?.error?.status === "PERMISSION_DENIED" ||
                JSON.stringify(errJson || "").includes("DATA_POINT_NOT_OWNED_BY_CLIENT") ||
                JSON.stringify(errJson || "").includes("unowned")
            )) {
                console.warn(`[HealthService] Data point ${dataPointIdOrName} was logged by a different OAuth client and cannot be deleted by this client.`);
                return false;
            }

            return false;
        } catch (e) {
            console.error(`Failed to delete data point ${dataPointIdOrName} from ${dataType}:`, e);
            return false;
        }
    }

    public async fetchLoggedFoodHistory(daysLookbackOrDate: number | Date = 7): Promise<Array<{
        id: string;
        dataType: string;
        name: string;
        category: 'nutrition' | 'caffeine' | 'hydration' | 'alcohol';
        time: string;
        displayTime: string;
        dateStr: string;
        timestamp: number;
        details: string;
        calories?: number;
        proteinG?: number;
        caffeineMg?: number;
        alcoholMg?: number;
        waterMl?: number;
        unit?: string;
    }>> {
        const token = await this.oauth.getAccessToken();
        if (!token) return [];

        let singleDateStr: string | null = null;
        let cutoffTimestamp = 0;

        if (daysLookbackOrDate instanceof Date) {
            const y = daysLookbackOrDate.getFullYear();
            const m = String(daysLookbackOrDate.getMonth() + 1).padStart(2, '0');
            const d = String(daysLookbackOrDate.getDate()).padStart(2, '0');
            singleDateStr = `${y}-${m}-${d}`;
        } else {
            const days = typeof daysLookbackOrDate === 'number' && daysLookbackOrDate > 0 ? daysLookbackOrDate : 7;
            const now = new Date();
            const cutoffDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1), 0, 0, 0, 0);
            cutoffTimestamp = cutoffDate.getTime();
        }

        const headers = { Authorization: `Bearer ${token}` };
        const history: Array<{
            id: string;
            dataType: string;
            name: string;
            category: 'nutrition' | 'caffeine' | 'hydration' | 'alcohol';
            time: string;
            displayTime: string;
            dateStr: string;
            timestamp: number;
            details: string;
            calories?: number;
            proteinG?: number;
            caffeineMg?: number;
            alcoholMg?: number;
            waterMl?: number;
            unit?: string;
        }> = [];

        const isPointInRange = (info: { dateStr: string; timestamp: number } | null): boolean => {
            if (!info) return false;
            if (singleDateStr) {
                return info.dateStr === singleDateStr;
            }
            return info.timestamp >= cutoffTimestamp;
        };

        // 1. Nutrition logs
        try {
            const res = await this.sendRequest("https://health.googleapis.com/v4/users/me/dataTypes/nutrition-log/dataPoints?pageSize=1000", { headers });
            if (res.ok) {
                const data = await res.json();
                const points = data?.dataPoint || data?.dataPoints || data?.points || [];
                for (const p of points) {
                    const log = p.nutritionLog || p;
                    const interval = log.interval || p.interval;
                    const startTime = interval?.startTime || p.startTime || "";
                    const dateInfo = this.extractPointDateInfo(interval, startTime);

                    if (isPointInRange(dateInfo) && dateInfo) {
                        const name = log.foodDisplayName || log.foodName || log.name || "Food Item";
                        
                        const detailParts: string[] = [];
                        let calories: number | undefined = undefined;
                        if (log.energy?.kcal) {
                            calories = Math.round(log.energy.kcal);
                            detailParts.push(`${calories} kcal`);
                        }
                        
                        let prot = 0;
                        let caff = 0;
                        const declaredAlcohol = this.declaredAlcoholGrams(name);
                        let alc = declaredAlcohol ?? 0;
                        let isAlc = declaredAlcohol !== undefined;
                        if (Array.isArray(log.nutrients)) {
                            for (const n of log.nutrients) {
                                if (n.nutrient === 'PROTEIN' && n.quantity?.grams) {
                                    prot = Math.round(n.quantity.grams * 10) / 10;
                                    detailParts.push(`${prot}g protein`);
                                }
                                if (n.nutrient === 'CAFFEINE' && n.quantity?.grams) {
                                    caff = Math.round(n.quantity.grams * 1000);
                                    detailParts.push(`${caff}mg caff`);
                                }
                                if (declaredAlcohol === undefined && (n.nutrient === 'ALCOHOL' || n.nutrient === 'ALCOHOL_GRAMS' || n.nutrient === 'ETHANOL') && n.quantity?.grams) {
                                    alc = Math.round(n.quantity.grams * 10) / 10;
                                    detailParts.push(`${alc}g alcohol`);
                                    isAlc = true;
                                }
                            }
                        }
                        if (!isAlc && ALCOHOL_BEVERAGE_REGEX.test(name)) {
                            isAlc = true;
                            if (calories) {
                                alc = Math.round((calories / 7.0) * 10) / 10;
                                detailParts.push(`~${alc}g alcohol`);
                            }
                        }

                        let finalCat: 'nutrition' | 'caffeine' | 'hydration' | 'alcohol' = "nutrition";
                        if (isAlc) finalCat = "alcohol";
                        else if (caff > 0 && (!calories || calories < 30)) finalCat = "caffeine";

                        const unit = log.serving?.foodMeasurementUnitDisplayName || "serving";
                        const dataPointId = p.name || p.dataPointId || p.id || startTime;

                        history.push({
                            id: dataPointId,
                            dataType: "nutrition-log",
                            name,
                            category: finalCat,
                            time: dateInfo.timeStr,
                            displayTime: dateInfo.displayTime,
                            dateStr: dateInfo.dateStr,
                            timestamp: dateInfo.timestamp,
                            details: detailParts.join(", ") || "Logged",
                            calories: calories,
                            proteinG: prot > 0 ? prot : undefined,
                            caffeineMg: caff > 0 ? caff : undefined,
                            alcoholMg: alc > 0 ? Math.round(alc * 1000) : undefined,
                            unit
                        });
                    }
                }
            }
        } catch (e) {}

        // 2. Hydration logs
        try {
            const res = await this.sendRequest("https://health.googleapis.com/v4/users/me/dataTypes/hydration-log/dataPoints?pageSize=1000", { headers });
            if (res.ok) {
                const data = await res.json();
                const points = data?.dataPoint || data?.dataPoints || data?.points || [];
                for (const p of points) {
                    const log = p.hydrationLog || p;
                    const interval = log.interval || p.interval;
                    const startTime = interval?.startTime || p.startTime || "";
                    const dateInfo = this.extractPointDateInfo(interval, startTime);

                    if (isPointInRange(dateInfo) && dateInfo) {
                        const ml = log.amountConsumed?.milliliters || log.volume?.milliliters || 0;
                        const flOz = Math.round(ml / 29.5735);
                        const dataPointId = p.name || p.dataPointId || p.id || startTime;

                        history.push({
                            id: dataPointId,
                            dataType: "hydration-log",
                            name: "Water / Hydration",
                            category: "hydration",
                            time: dateInfo.timeStr,
                            displayTime: dateInfo.displayTime,
                            dateStr: dateInfo.dateStr,
                            timestamp: dateInfo.timestamp,
                            details: `${flOz} fl oz (${Math.round(ml)} mL)`,
                            waterMl: Math.round(ml),
                            unit: "cup (8 oz)"
                        });
                    }
                }
            }
        } catch (e) {}

        // 3. Alcohol logs are stored in `nutrition-log` (Google Health v4 has no `alcohol-consumption` data type)
        // and are already extracted in step 1 above.

        // Sort descending by timestamp (newest first)
        history.sort((a, b) => b.timestamp - a.timestamp);
        return history;
    }

    public async fetchExerciseHistory(days: number = 7): Promise<Array<{
        id?: string;
        dateStr: string;
        type: string;
        start: number;
        end: number;
        durationMins: number;
        displayTime: string;
    }>> {
        const results: Array<{
            id?: string;
            dateStr: string;
            type: string;
            start: number;
            end: number;
            durationMins: number;
            displayTime: string;
        }> = [];

        const now = new Date();
        for (let i = 0; i < days; i++) {
            const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
            const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            const sessions = await this.fetchExerciseSessionsForDate(dateStr);
            for (const s of sessions) {
                const sDate = new Date(s.start);
                const displayTime = sDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                results.push({
                    id: s.id,
                    dateStr,
                    type: s.type,
                    start: s.start,
                    end: s.end,
                    durationMins: s.durationMins,
                    displayTime
                });
            }
        }
        results.sort((a, b) => b.start - a.start);
        return results;
    }

    public async fetchMindfulnessHistory(days: number = 7): Promise<Array<{
        id?: string;
        dateStr: string;
        start: number;
        end: number;
        durationMins: number;
        displayTime: string;
    }>> {
        const results: Array<{
            id?: string;
            dateStr: string;
            start: number;
            end: number;
            durationMins: number;
            displayTime: string;
        }> = [];

        const now = new Date();
        for (let i = 0; i < days; i++) {
            const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
            const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            const sessions = await this.fetchMindfulnessSessionsForDate(dateStr);
            for (const s of sessions) {
                const sDate = new Date(s.start);
                const displayTime = sDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                results.push({
                    id: s.id,
                    dateStr,
                    start: s.start,
                    end: s.end,
                    durationMins: s.durationMins,
                    displayTime
                });
            }
        }
        results.sort((a, b) => b.start - a.start);
        return results;
    }

    private extractPointDateInfo(interval: HealthInterval | undefined, startTimeFallback: string): { dateStr: string; timestamp: number; displayTime: string; timeStr: string } | null {
        let timestamp = 0;
        let dateStr = "";
        let timeStr = "";
        let hasExplicitTime = false;

        // 1. Try ISO timestamp fallback first (which often contains full UTC time)
        const isoCandidate = interval?.startTime || startTimeFallback || "";
        if (isoCandidate) {
            try {
                const d = new Date(isoCandidate);
                if (!isNaN(d.getTime())) {
                    timestamp = d.getTime();
                    const y = d.getFullYear();
                    const m = String(d.getMonth() + 1).padStart(2, '0');
                    const day = String(d.getDate()).padStart(2, '0');
                    dateStr = `${y}-${m}-${day}`;
                    
                    // Check if ISO string actually contains non-midnight time
                    const hasNonZeroTime = d.getHours() !== 0 || d.getMinutes() !== 0 || d.getSeconds() !== 0;
                    if (hasNonZeroTime || (isoCandidate.includes("T") && !isoCandidate.endsWith("T00:00:00Z") && !isoCandidate.endsWith("T00:00:00.000Z"))) {
                        hasExplicitTime = true;
                        const hours = d.getHours();
                        const minutes = String(d.getMinutes()).padStart(2, '0');
                        timeStr = `${hours}:${minutes}`;
                    }
                }
            } catch (e) {}
        }

        // 2. Try civilStartTime if timestamp wasn't set or civilStartTime has explicit time
        if (interval?.civilStartTime?.date) {
            const cDate = interval.civilStartTime.date;
            if (cDate.year && cDate.month && cDate.day) {
                const civilDateStr = `${cDate.year}-${String(cDate.month).padStart(2, '0')}-${String(cDate.day).padStart(2, '0')}`;
                if (!dateStr) dateStr = civilDateStr;
                
                const cTime = interval.civilStartTime.time;
                if (cTime && typeof cTime.hour === 'number') {
                    const hours = cTime.hour;
                    const minutes = typeof cTime.minute === 'number' ? cTime.minute : 0;
                    timeStr = `${hours}:${String(minutes).padStart(2, '0')}`;
                    hasExplicitTime = true;
                    const d = new Date(cDate.year, cDate.month - 1, cDate.day, hours, minutes);
                    timestamp = d.getTime();
                } else if (!timestamp) {
                    const d = new Date(cDate.year, cDate.month - 1, cDate.day);
                    timestamp = d.getTime();
                }
            }
        }

        if (!timestamp || !dateStr) return null;

        const now = new Date();
        const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
        const yesterdayStr = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;

        const monthNames = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
        const d = new Date(timestamp);
        const dateLabel = dateStr === todayStr ? "Today" : dateStr === yesterdayStr ? "Yesterday" : `${monthNames[d.getMonth()]} ${d.getDate()}`;

        // Exclude time if not available or defaulted to 0:00
        let displayTime = dateLabel;
        if (hasExplicitTime && timeStr && timeStr !== "0:00") {
            displayTime = `${dateLabel} at ${timeStr}`;
        }

        return { dateStr, timestamp, displayTime, timeStr: hasExplicitTime ? timeStr : "" };
    }

    private isSameLocalDate(isoStr: string, targetDateStr: string): boolean {
        if (!isoStr) return false;
        try {
            const d = new Date(isoStr);
            const y = d.getFullYear();
            const m = String(d.getMonth() + 1).padStart(2, '0');
            const day = String(d.getDate()).padStart(2, '0');
            return `${y}-${m}-${day}` === targetDateStr;
        } catch (e) {
            return false;
        }
    }

    /**
     * Match date using civilStartTime from Google Health v4 API.
     * civilStartTime contains the local date/time already offset-adjusted,
     * which is more reliable than converting UTC startTime.
     */
    private isCivilDateMatch(interval: HealthInterval | undefined, targetDateStr: string): boolean {
        if (!interval?.civilStartTime?.date) return false;
        const cDate = interval.civilStartTime.date;
        if (!cDate.year || !cDate.month || !cDate.day) return false;
        const civilStr = `${cDate.year}-${String(cDate.month).padStart(2, '0')}-${String(cDate.day).padStart(2, '0')}`;
        return civilStr === targetDateStr;
    }

    private isOptInMetricEnabled(metricId: string): boolean {
        return Boolean(this.settings.healthSyncConfig?.[metricId]?.enabled);
    }

    private hasOptionalReadScope(acceptedScopes: string[]): boolean {
        const granted = this.settings.tokens?.grantedScopes;
        if (Array.isArray(granted) && granted.length > 0) {
            return acceptedScopes.some(s => granted.includes(s));
        }
        const requested = this.settings.requestedScopes;
        if (Array.isArray(requested)) {
            return acceptedScopes.some(s => requested.includes(s));
        }
        return true;
    }

    private formatMinutesAsHm(totalMins: number): string {
        const hrs = Math.floor(totalMins / 60);
        const remMins = totalMins % 60;
        return `${hrs}:${String(remMins).padStart(2, '0')}`;
    }

    private isDateObjMatch(dateObj: CivilDate | undefined, targetDateStr: string): boolean {
        if (!dateObj?.year || !dateObj?.month || !dateObj?.day) return false;
        const str = `${dateObj.year}-${String(dateObj.month).padStart(2, '0')}-${String(dateObj.day).padStart(2, '0')}`;
        return str === targetDateStr;
    }

    private isSampleDateMatch(sampleTime: SampleTime | undefined, targetDateStr: string): boolean {
        if (!sampleTime) return false;
        if (sampleTime.civilTime?.date) {
            const cDate = sampleTime.civilTime.date;
            if (cDate.year && cDate.month && cDate.day) {
                return this.isDateObjMatch(cDate, targetDateStr);
            }
        }
        if (sampleTime.physicalTime) {
            return this.isSameLocalDate(sampleTime.physicalTime, targetDateStr);
        }
        return false;
    }

    private getSampleTimestamp(sampleTime: SampleTime | undefined): number {
        if (sampleTime?.physicalTime) {
            const ts = Date.parse(sampleTime.physicalTime);
            if (!isNaN(ts)) return ts;
        }
        if (sampleTime?.civilTime?.date) {
            const d = sampleTime.civilTime.date;
            const t = sampleTime.civilTime.time;
            if (d.year && d.month && d.day) {
                return new Date(d.year, d.month - 1, d.day, t?.hour || 0, t?.minute || 0, t?.second || 0).getTime();
            }
        }
        return 0;
    }

    private async fetchDataPointsSafe(
        dataType: string,
        headers: Record<string, string>,
        query?: string
    ): Promise<{ status: number; dataPoints: HealthDataPoint[] }> {
        const url = `https://health.googleapis.com/v4/users/me/dataTypes/${dataType}/dataPoints${query ? `?${query}` : ''}`;
        const res = await this.fetchWithTimeout(url, { headers });
        if (!res) {
            return { status: 0, dataPoints: [] };
        }
        if (res.status === 403 || res.status === 404 || !res.ok) {
            console.warn(`[HealthService] Skipping ${dataType} (HTTP ${res.status})`);
            return { status: res.status, dataPoints: [] };
        }
        const data = await res.json().catch(() => null);
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        return { status: res.status, dataPoints: Array.isArray(points) ? points : [] };
    }

    private pickLatestSampleValue(
        points: HealthDataPoint[],
        targetDateStr: string,
        extract: (p: HealthDataPoint) => { sampleTime?: SampleTime; value: unknown } | null
    ): number | null {
        let bestTs = -1;
        let bestVal: number | null = null;
        for (const p of points) {
            const item = extract(p);
            if (!item || !this.isSampleDateMatch(item.sampleTime, targetDateStr)) continue;
            const num = typeof item.value === "number" ? item.value : parseFloat(String(item.value ?? ""));
            if (isNaN(num)) continue;
            const ts = this.getSampleTimestamp(item.sampleTime);
            if (bestVal === null || ts >= bestTs) {
                bestTs = ts;
                bestVal = num;
            }
        }
        return bestVal;
    }

    private averageSampleValues(
        points: HealthDataPoint[],
        targetDateStr: string,
        extract: (p: HealthDataPoint) => { sampleTime?: SampleTime; value: unknown } | null
    ): number | null {
        let sum = 0;
        let count = 0;
        for (const p of points) {
            const item = extract(p);
            if (!item || !this.isSampleDateMatch(item.sampleTime, targetDateStr)) continue;
            const num = typeof item.value === "number" ? item.value : parseFloat(String(item.value ?? ""));
            if (!isNaN(num) && num > 0) {
                sum += num;
                count++;
            }
        }
        return count > 0 ? sum / count : null;
    }

    public parseRestingHeartRatePayload(
        data: HealthListPayload | null | undefined,
        dateStr: string,
        targetKey?: string
    ): HealthMetricMap {
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        for (const p of points) {
            const obj = p.dailyRestingHeartRate || p;
            if (this.isDateObjMatch(obj.date, dateStr)) {
                const bpm = parseFloat(String(obj.beatsPerMinute ?? ""));
                if (!isNaN(bpm) && bpm > 0) {
                    const key = targetKey || this.settings.healthSyncConfig?.resting_heart_rate?.key || "resting_heart_rate";
                    return { [key]: Math.round(bpm) };
                }
            }
        }
        return {};
    }

    public parseOxygenSaturationPayload(
        data: HealthListPayload | null | undefined,
        dateStr: string,
        targetKey?: string
    ): HealthMetricMap {
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        const key = targetKey || this.settings.healthSyncConfig?.blood_oxygen?.key || "spo2";
        let spo2Val: number | null = null;

        for (const p of points) {
            const obj = p.dailyOxygenSaturation || p;
            if (this.isDateObjMatch(obj.date, dateStr)) {
                const pct = parseFloat(String(obj.averagePercentage ?? ""));
                if (!isNaN(pct) && pct > 0) {
                    spo2Val = pct;
                    break;
                }
            }
        }

        if (spo2Val === null) {
            spo2Val = this.averageSampleValues(points, dateStr, p => {
                const obj = p.oxygenSaturation || p;
                return obj ? { sampleTime: obj.sampleTime || p.sampleTime, value: obj.percentage } : null;
            });
        }

        return spo2Val !== null && spo2Val > 0 ? { [key]: Math.round(spo2Val * 10) / 10 } : {};
    }

    public parseRespiratoryRatePayload(
        data: HealthListPayload | null | undefined,
        dateStr: string,
        targetKey?: string
    ): HealthMetricMap {
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        const key = targetKey || this.settings.healthSyncConfig?.respiratory_rate?.key || "respiratory_rate";
        let rrVal: number | null = null;

        for (const p of points) {
            const obj = p.dailyRespiratoryRate || p;
            if (this.isDateObjMatch(obj.date, dateStr)) {
                const br = parseFloat(String(obj.breathsPerMinute ?? ""));
                if (!isNaN(br) && br > 0) {
                    rrVal = br;
                    break;
                }
            }
        }

        if (rrVal === null) {
            rrVal = this.pickLatestSampleValue(points, dateStr, p => {
                const obj = p.respiratoryRateSleepSummary || p;
                const br = obj?.fullSleepStats?.breathsPerMinute
                    ?? obj?.deepSleepStats?.breathsPerMinute
                    ?? obj?.remSleepStats?.breathsPerMinute
                    ?? obj?.lightSleepStats?.breathsPerMinute;
                return obj ? { sampleTime: obj.sampleTime || p.sampleTime, value: br } : null;
            });
        }

        return rrVal !== null && rrVal > 0 ? { [key]: Math.round(rrVal * 10) / 10 } : {};
    }

    public parseWeightPayload(
        data: HealthListPayload | null | undefined,
        dateStr: string,
        targetKey?: string
    ): HealthMetricMap {
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        const key = targetKey || this.settings.healthSyncConfig?.weight?.key || "weight";
        const grams = this.pickLatestSampleValue(points, dateStr, p => {
            const obj = p.weight || p;
            if (!obj) return null;
            let rawGrams = obj.weightGrams;
            if (rawGrams === undefined || rawGrams === null || rawGrams === "") {
                const kgRaw = obj.weightKg ?? obj.kilograms;
                const kgNum = typeof kgRaw === "number" ? kgRaw : parseFloat(String(kgRaw ?? ""));
                if (!isNaN(kgNum) && kgNum > 0) {
                    rawGrams = kgNum * 1000;
                }
            }
            return { sampleTime: obj.sampleTime || p.sampleTime, value: rawGrams };
        });

        if (grams !== null && grams > 0) {
            return { [key]: Math.round((grams / 453.59237) * 10) / 10 };
        }
        return {};
    }

    public parseBloodPressurePayload(
        data: HealthListPayload | null | undefined,
        dateStr: string,
        targetKey?: string
    ): HealthMetricMap {
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        const key = targetKey || this.settings.healthSyncConfig?.blood_pressure?.key || "blood_pressure";
        let bestTs = -1;
        let bestReading: string | null = null;

        for (const p of points) {
            const obj = p.bloodPressure || p;
            const sampleTime = obj.sampleTime || p.sampleTime;
            const interval = obj.interval || p.interval;
            const matchesDate = sampleTime
                ? this.isSampleDateMatch(sampleTime, dateStr)
                : (interval ? (this.isCivilDateMatch(interval, dateStr) || this.isSameLocalDate(interval.startTime || "", dateStr)) : false);
            if (!matchesDate) continue;

            const sys = parseFloat(String(obj.systolicMmHg ?? obj.systolic ?? ""));
            const dia = parseFloat(String(obj.diastolicMmHg ?? obj.diastolic ?? ""));
            if (isNaN(sys) || isNaN(dia) || sys <= 0 || dia <= 0) continue;

            const ts = sampleTime
                ? this.getSampleTimestamp(sampleTime)
                : (interval?.startTime ? Date.parse(interval.startTime) || 0 : 0);
            if (bestReading === null || ts >= bestTs) {
                bestTs = ts;
                bestReading = `${Math.round(sys)}/${Math.round(dia)}`;
            }
        }

        return bestReading ? { [key]: bestReading } : {};
    }

    private async fetchOptInVitalsAndBody(
        dateStr: string,
        nextDateStr: string,
        headers: Record<string, string>
    ): Promise<HealthMetricMap> {
        const out: HealthMetricMap = {};

        // 1. Resting Heart Rate -> daily-resting-heart-rate
        if (this.isOptInMetricEnabled("resting_heart_rate") && this.hasOptionalReadScope([SCOPE_HEALTH_METRICS_READ])) {
            const res = await this.fetchDataPointsSafe("daily-resting-heart-rate", headers);
            Object.assign(out, this.parseRestingHeartRatePayload({ dataPoints: res.dataPoints }, dateStr));
        }

        // 2. Blood Oxygen / SpO2 -> daily-oxygen-saturation (fallback: oxygen-saturation)
        if (this.isOptInMetricEnabled("blood_oxygen") && this.hasOptionalReadScope([SCOPE_HEALTH_METRICS_READ])) {
            const dailyRes = await this.fetchDataPointsSafe("daily-oxygen-saturation", headers);
            let parsed = this.parseOxygenSaturationPayload({ dataPoints: dailyRes.dataPoints }, dateStr);
            if (Object.keys(parsed).length === 0 && dailyRes.status !== 403) {
                const sampleRes = await this.fetchDataPointsSafe("oxygen-saturation", headers, "pageSize=1000");
                parsed = this.parseOxygenSaturationPayload({ dataPoints: sampleRes.dataPoints }, dateStr);
            }
            Object.assign(out, parsed);
        }

        // 3. Respiratory Rate -> daily-respiratory-rate (fallback: respiratory-rate-sleep-summary)
        if (this.isOptInMetricEnabled("respiratory_rate") && this.hasOptionalReadScope([SCOPE_HEALTH_METRICS_READ])) {
            const dailyRes = await this.fetchDataPointsSafe("daily-respiratory-rate", headers);
            let parsed = this.parseRespiratoryRatePayload({ dataPoints: dailyRes.dataPoints }, dateStr);
            if (Object.keys(parsed).length === 0 && dailyRes.status !== 403) {
                const summaryRes = await this.fetchDataPointsSafe("respiratory-rate-sleep-summary", headers);
                parsed = this.parseRespiratoryRatePayload({ dataPoints: summaryRes.dataPoints }, dateStr);
            }
            Object.assign(out, parsed);
        }

        // 4. Weight -> weight (weightGrams -> lbs)
        if (this.isOptInMetricEnabled("weight") && this.hasOptionalReadScope([SCOPE_HEALTH_METRICS_READ, SCOPE_BODY_MEASUREMENTS_READ])) {
            const res = await this.fetchDataPointsSafe("weight", headers, "pageSize=100");
            Object.assign(out, this.parseWeightPayload({ dataPoints: res.dataPoints }, dateStr));
        }

        // 5. Body Fat -> body-fat (percentage)
        if (this.isOptInMetricEnabled("body_fat") && this.hasOptionalReadScope([SCOPE_HEALTH_METRICS_READ, SCOPE_BODY_MEASUREMENTS_READ])) {
            const res = await this.fetchDataPointsSafe("body-fat", headers, "pageSize=100");
            const pct = this.pickLatestSampleValue(res.dataPoints, dateStr, p => {
                const obj = p.bodyFat || p;
                return obj ? { sampleTime: obj.sampleTime || p.sampleTime, value: obj.percentage } : null;
            });
            if (pct !== null && pct > 0) {
                const key = this.settings.healthSyncConfig?.body_fat?.key || "body_fat";
                out[key] = Math.round(pct * 10) / 10;
            }
        }

        // 6. Blood Glucose -> blood-glucose (mg/dL)
        if (this.isOptInMetricEnabled("blood_glucose") && this.hasOptionalReadScope([SCOPE_HEALTH_METRICS_READ])) {
            const res = await this.fetchDataPointsSafe("blood-glucose", headers, "pageSize=500");
            const avgMgDl = this.averageSampleValues(res.dataPoints, dateStr, p => {
                const obj = p.bloodGlucose || p;
                return obj ? { sampleTime: obj.sampleTime || p.sampleTime, value: obj.bloodGlucoseMilligramsPerDeciliter } : null;
            });
            if (avgMgDl !== null && avgMgDl > 0) {
                const key = this.settings.healthSyncConfig?.blood_glucose?.key || "blood_glucose";
                out[key] = Math.round(avgMgDl * 10) / 10;
            }
        }

        // 7. Body Temperature -> core-body-temperature (fallback: daily-sleep-temperature-derivations)
        if (this.isOptInMetricEnabled("body_temperature") && this.hasOptionalReadScope([SCOPE_HEALTH_METRICS_READ])) {
            const key = this.settings.healthSyncConfig?.body_temperature?.key || "body_temperature";
            const coreRes = await this.fetchDataPointsSafe("core-body-temperature", headers, "pageSize=100");
            let tempC = this.pickLatestSampleValue(coreRes.dataPoints, dateStr, p => {
                const obj = p.coreBodyTemperature || p;
                return obj ? { sampleTime: obj.sampleTime || p.sampleTime, value: obj.temperatureCelsius } : null;
            });
            if (tempC === null && coreRes.status !== 403) {
                const sleepTempRes = await this.fetchDataPointsSafe("daily-sleep-temperature-derivations", headers);
                for (const p of sleepTempRes.dataPoints) {
                    const obj = p.dailySleepTemperatureDerivations || p;
                    if (this.isDateObjMatch(obj.date, dateStr)) {
                        const c = parseFloat(String(obj.nightlyTemperatureCelsius ?? ""));
                        if (!isNaN(c) && c > 0) {
                            tempC = c;
                            break;
                        }
                    }
                }
            }
            if (tempC !== null && tempC > 0) {
                out[key] = Math.round(tempC * 10) / 10;
            }
        }

        // 8. Basal Metabolic Rate -> basal-energy-burned (sum kcal)
        if (this.isOptInMetricEnabled("basal_metabolic_rate") && this.hasOptionalReadScope([SCOPE_ACTIVITY_READ])) {
            const bmrFilter = `basal_energy_burned.interval.civil_start_time >= "${dateStr}" AND basal_energy_burned.interval.civil_start_time < "${nextDateStr}"`;
            let res = await this.fetchDataPointsSafe(
                "basal-energy-burned",
                headers,
                `filter=${encodeURIComponent(bmrFilter)}&pageSize=1000`
            );
            if (res.status !== 200 && res.status !== 403 && res.status !== 404) {
                res = await this.fetchDataPointsSafe("basal-energy-burned", headers, "pageSize=1000");
            }
            let totalKcal = 0;
            for (const p of res.dataPoints) {
                const obj = p.basalEnergyBurned || p;
                const interval = obj.interval || p.interval;
                if (!interval || this.isCivilDateMatch(interval, dateStr) || this.isSameLocalDate(interval.startTime || "", dateStr)) {
                    const kcal = parseFloat(String(obj.kcal ?? ""));
                    if (!isNaN(kcal) && kcal > 0) totalKcal += kcal;
                }
            }
            if (totalKcal > 0) {
                const key = this.settings.healthSyncConfig?.basal_metabolic_rate?.key || "bmr";
                out[key] = Math.round(totalKcal);
            }
        }

        return out;
    }

    private normalizeSleepStageType(seg: SleepStageSegment): "DEEP" | "LIGHT" | "REM" | "AWAKE" | null {
        const raw = String(seg.type || seg.stage || seg.level || seg.sleepStage || "").trim().toUpperCase();
        if (raw === "DEEP" || raw === "STAGE_DEEP" || raw === "SLEEP_STAGE_DEEP") return "DEEP";
        if (raw === "LIGHT" || raw === "STAGE_LIGHT" || raw === "SLEEP_STAGE_LIGHT") return "LIGHT";
        if (raw === "REM" || raw === "STAGE_REM" || raw === "SLEEP_STAGE_REM") return "REM";
        if (raw === "AWAKE" || raw === "STAGE_AWAKE" || raw === "SLEEP_STAGE_AWAKE" || raw === "WAKE") return "AWAKE";
        return null;
    }

    private parseDurationValueMinutes(val: unknown): number {
        if (val === null || val === undefined || val === "") return 0;
        if (typeof val === "number") return isFinite(val) && val > 0 ? val : 0;
        if (typeof val === "object") {
            const durObj = val as { seconds?: number | string; nanos?: number };
            const sec = parseFloat(String(durObj.seconds ?? 0));
            const nanos = typeof durObj.nanos === "number" ? durObj.nanos : 0;
            const totalSec = (isNaN(sec) ? 0 : sec) + nanos / 1e9;
            return totalSec > 0 ? totalSec / 60 : 0;
        }
        if (typeof val === "string") {
            const trimmed = val.trim();
            if (!trimmed) return 0;
            if (trimmed.includes(":")) {
                const parts = trimmed.split(":");
                const h = parseInt(parts[0], 10);
                const m = parseInt(parts[1], 10);
                return (!isNaN(h) && !isNaN(m) && (h > 0 || m > 0)) ? (h * 60 + m) : 0;
            }
            const protoMatch = trimmed.match(/^(\d+(?:\.\d+)?)s$/i);
            if (protoMatch) {
                const secs = parseFloat(protoMatch[1]);
                return !isNaN(secs) && secs > 0 ? secs / 60 : 0;
            }
            const isoMatch = trimmed.match(/^PT(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?$/i);
            if (isoMatch && (isoMatch[1] || isoMatch[2] || isoMatch[3])) {
                const h = isoMatch[1] ? parseFloat(isoMatch[1]) : 0;
                const m = isoMatch[2] ? parseFloat(isoMatch[2]) : 0;
                const s = isoMatch[3] ? parseFloat(isoMatch[3]) : 0;
                const total = h * 60 + m + s / 60;
                return total > 0 ? total : 0;
            }
            const parsed = parseFloat(trimmed);
            return (!isNaN(parsed) && parsed > 0) ? parsed : 0;
        }
        return 0;
    }

    private parseStageDurationValue(val: unknown): number {
        return Math.round(this.parseDurationValueMinutes(val));
    }

    private civilDateTimeToMs(cdt?: CivilDateTime): number {
        const d = cdt?.date;
        if (!d?.year || !d?.month || !d?.day) return NaN;
        const t = cdt?.time;
        return Date.UTC(d.year, d.month - 1, d.day, t?.hour || 0, t?.minute || 0, t?.second || 0);
    }

    private extractSegmentDurationMinutes(seg: SleepStageSegment): number {
        if (seg.durationMinutes !== undefined && seg.durationMinutes !== null) {
            return this.parseDurationValueMinutes(seg.durationMinutes);
        }
        if (seg.minutes !== undefined && seg.minutes !== null && seg.minutes !== "") {
            return this.parseDurationValueMinutes(seg.minutes);
        }
        const rawSec = seg.durationSeconds ?? seg.seconds;
        if (rawSec !== undefined && rawSec !== null && rawSec !== "") {
            const secs = parseFloat(String(rawSec));
            return (!isNaN(secs) && secs > 0) ? secs / 60 : 0;
        }
        if (seg.duration !== undefined && seg.duration !== null) {
            return this.parseDurationValueMinutes(seg.duration);
        }
        const startIso = seg.interval?.startTime || seg.startTime;
        const endIso = seg.interval?.endTime || seg.endTime;
        if (startIso && endIso) {
            const diffMs = Date.parse(endIso) - Date.parse(startIso);
            if (!isNaN(diffMs) && diffMs > 0) return diffMs / 60000;
        }
        const cStartMs = this.civilDateTimeToMs(seg.interval?.civilStartTime);
        const cEndMs = this.civilDateTimeToMs(seg.interval?.civilEndTime);
        if (!isNaN(cStartMs) && !isNaN(cEndMs) && cEndMs > cStartMs) {
            return (cEndMs - cStartMs) / 60000;
        }
        return 0;
    }

    private extractSleepStageMetrics(sleepObj: SleepRecord): {
        deepMins: number;
        lightMins: number;
        remMins: number;
        awakeMins: number;
        awakeCount: number;
        hasStageData: boolean;
    } {
        let deepMins = 0;
        let lightMins = 0;
        let remMins = 0;
        let awakeMins = 0;
        let awakeCount = 0;
        let hasStageData = false;

        // 1. Check Google Health v4 stagesSummary (e.g. Pixel Watch / Fitbit on Google Health v4)
        const summaryList = [
            sleepObj.summary?.stagesSummary,
            sleepObj.stagesSummary,
            Array.isArray(sleepObj.summary?.stages) ? sleepObj.summary?.stages : undefined
        ].find((arr): arr is SleepStageSegment[] => Array.isArray(arr) && arr.length > 0);

        if (summaryList) {
            hasStageData = true;
            let sumDeep = 0;
            let sumLight = 0;
            let sumRem = 0;
            let sumAwake = 0;
            for (const st of summaryList) {
                const stageType = this.normalizeSleepStageType(st);
                const validM = this.extractSegmentDurationMinutes(st);
                if (stageType === "DEEP") sumDeep += validM;
                else if (stageType === "LIGHT") sumLight += validM;
                else if (stageType === "REM") sumRem += validM;
                else if (stageType === "AWAKE") {
                    sumAwake += validM;
                    const cnt = parseInt(String(st.count ?? st.segmentCount ?? 0), 10);
                    if (!isNaN(cnt) && cnt > 0) awakeCount += cnt;
                }
            }
            deepMins = Math.round(sumDeep);
            lightMins = Math.round(sumLight);
            remMins = Math.round(sumRem);
            awakeMins = Math.round(sumAwake);
        }

        // 2. Check direct summary properties for any missing stages
        const summaryStagesMap = sleepObj.summary?.stages && !Array.isArray(sleepObj.summary.stages)
            ? sleepObj.summary.stages
            : undefined;
        const directStagesMap = sleepObj.stages && !Array.isArray(sleepObj.stages)
            ? sleepObj.stages
            : undefined;
        const summaryDeep = summaryStagesMap?.deep;
        const summaryLight = summaryStagesMap?.light;
        const summaryRem = summaryStagesMap?.rem;
        const summaryAwake = summaryStagesMap?.awake;
        const directDeep = directStagesMap?.deep;
        const directLight = directStagesMap?.light;
        const directRem = directStagesMap?.rem;
        const directAwake = directStagesMap?.awake;
        const readMinutes = (v: unknown): unknown => (typeof v === "object" && v !== null && "minutes" in v ? (v as SleepStageSummaryStats).minutes : v);
        const readCount = (v: unknown): unknown => (typeof v === "object" && v !== null && "count" in v ? (v as SleepStageSummaryStats).count : undefined);

        if (!deepMins) {
            deepMins = this.parseStageDurationValue(
                sleepObj.summary?.deepSleepMinutes ??
                sleepObj.summary?.minutesInDeepSleep ??
                readMinutes(summaryDeep) ??
                sleepObj.levels?.summary?.deep?.minutes ??
                readMinutes(directDeep) ??
                sleepObj.deepSleepMinutes ??
                null
            );
        }
        if (!lightMins) {
            lightMins = this.parseStageDurationValue(
                sleepObj.summary?.lightSleepMinutes ??
                sleepObj.summary?.minutesInLightSleep ??
                readMinutes(summaryLight) ??
                sleepObj.levels?.summary?.light?.minutes ??
                readMinutes(directLight) ??
                sleepObj.lightSleepMinutes ??
                null
            );
        }
        if (!remMins) {
            remMins = this.parseStageDurationValue(
                sleepObj.summary?.remSleepMinutes ??
                sleepObj.summary?.minutesInRemSleep ??
                readMinutes(summaryRem) ??
                sleepObj.levels?.summary?.rem?.minutes ??
                readMinutes(directRem) ??
                sleepObj.remSleepMinutes ??
                null
            );
        }
        if (!awakeMins) {
            awakeMins = this.parseStageDurationValue(
                sleepObj.summary?.minutesAwake ??
                sleepObj.summary?.awakeMinutes ??
                readMinutes(summaryAwake) ??
                sleepObj.levels?.summary?.awake?.minutes ??
                readMinutes(directAwake) ??
                sleepObj.awakeMinutes ??
                null
            );
        }
        if (!awakeCount) {
            const rawDirectCount =
                sleepObj.summary?.awakeCount ??
                sleepObj.summary?.interruptions ??
                sleepObj.levels?.summary?.awake?.count ??
                readCount(summaryAwake) ??
                readCount(directAwake);
            if (rawDirectCount !== undefined && rawDirectCount !== null && rawDirectCount !== "") {
                const directCount = parseInt(String(rawDirectCount), 10);
                if (!isNaN(directCount) && directCount >= 0) {
                    awakeCount = directCount;
                    hasStageData = true;
                }
            }
        }

        // 3. Fallback: Aggregate from stages / segments array for any unpopulated stage metrics
        const stages = [sleepObj.stages, sleepObj.segments, sleepObj.levels?.data, sleepObj.stagesList]
            .find((arr): arr is SleepStageSegment[] => Array.isArray(arr) && arr.length > 0);
        if (stages) {
            hasStageData = true;
            let segDeep = 0;
            let segLight = 0;
            let segRem = 0;
            let segAwake = 0;
            let segAwakeCount = 0;

            for (const s of stages) {
                const stageType = this.normalizeSleepStageType(s);
                const dur = this.extractSegmentDurationMinutes(s);
                if (stageType === "DEEP") segDeep += dur;
                else if (stageType === "LIGHT") segLight += dur;
                else if (stageType === "REM") segRem += dur;
                else if (stageType === "AWAKE") {
                    segAwake += dur;
                    segAwakeCount++;
                }
            }

            if (!deepMins) deepMins = Math.round(segDeep);
            if (!lightMins) lightMins = Math.round(segLight);
            if (!remMins) remMins = Math.round(segRem);
            if (!awakeMins) awakeMins = Math.round(segAwake);
            if (!awakeCount) awakeCount = segAwakeCount;
        }

        if (!awakeCount && Array.isArray(sleepObj.shortAwakenings) && sleepObj.shortAwakenings.length > 0) {
            hasStageData = true;
            awakeCount = sleepObj.shortAwakenings.length;
        }

        return { deepMins, lightMins, remMins, awakeMins, awakeCount, hasStageData };
    }

    private getSleepEndInfo(point: HealthDataPoint): { endMs: number; civilDate: string; endIso: string; civilTime?: CivilTime } {
        const sleepObj: SleepRecord = point?.sleep || point || {};
        const interval = sleepObj.interval || point?.interval || {};
        const endIso = String(interval.endTime || point?.endTime || "");
        let endMs = endIso ? Date.parse(endIso) : NaN;
        const cEnd = interval.civilEndTime;
        let civilDate = "";
        if (cEnd?.date?.year && cEnd?.date?.month && cEnd?.date?.day) {
            civilDate = `${cEnd.date.year}-${String(cEnd.date.month).padStart(2, '0')}-${String(cEnd.date.day).padStart(2, '0')}`;
            if (isNaN(endMs)) {
                endMs = new Date(cEnd.date.year, cEnd.date.month - 1, cEnd.date.day, cEnd.time?.hour || 0, cEnd.time?.minute || 0).getTime();
            }
        }
        if (!civilDate && !isNaN(endMs)) {
            const d = new Date(endMs);
            civilDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        }
        return { endMs, civilDate, endIso, civilTime: cEnd?.time };
    }

    private computeMinutesAsleep(sleepObj: SleepRecord, stages: { deepMins: number; lightMins: number; remMins: number; awakeMins: number }): number {
        const directMins = parseInt(String(sleepObj.summary?.minutesAsleep ?? sleepObj.minutesAsleep ?? 0), 10);
        if (!isNaN(directMins) && directMins > 0) return directMins;

        const stageTotal = stages.deepMins + stages.lightMins + stages.remMins;
        if (stageTotal > 0) return stageTotal;

        const startIso = sleepObj.interval?.startTime;
        const endIso = sleepObj.interval?.endTime;
        if (startIso && endIso) {
            const diffMs = Date.parse(endIso) - Date.parse(startIso);
            if (!isNaN(diffMs) && diffMs > 0) {
                const netMins = Math.round(diffMs / 60000) - stages.awakeMins;
                if (netMins > 0) return netMins;
            }
        }
        return 0;
    }

    private parseSleepPayload(
        data: HealthListPayload | null | undefined,
        window?: { dateStr?: string; startMs?: number; endMs?: number }
    ): HealthMetricMap {
        const rawPoints = data?.dataPoint || data?.dataPoints || data?.points || [];
        if (!rawPoints || rawPoints.length === 0) return {};

        let points = [...rawPoints];
        if (window) {
            points = points.filter((p) => {
                const info = this.getSleepEndInfo(p);
                if (window.dateStr && info.civilDate === window.dateStr) return true;
                if (!isNaN(info.endMs) && window.startMs !== undefined && window.endMs !== undefined) {
                    return info.endMs >= window.startMs && info.endMs < window.endMs;
                }
                return false;
            });
            if (points.length === 0) return {};
        }

        if (window?.dateStr) {
            points.sort((a, b) => {
                const infoA = this.getSleepEndInfo(a);
                const infoB = this.getSleepEndInfo(b);
                const sameDateA = infoA.civilDate === window.dateStr ? 1 : 0;
                const sameDateB = infoB.civilDate === window.dateStr ? 1 : 0;
                if (sameDateB !== sameDateA) return sameDateB - sameDateA;

                const sleepA = a.sleep || a;
                const sleepB = b.sleep || b;
                const minsA = this.computeMinutesAsleep(sleepA, this.extractSleepStageMetrics(sleepA));
                const minsB = this.computeMinutesAsleep(sleepB, this.extractSleepStageMetrics(sleepB));
                if (minsB !== minsA) return minsB - minsA;

                return infoB.endIso.localeCompare(infoA.endIso);
            });
        } else {
            // Sort descending by end time
            points.sort((a, b) => {
                const timeA = a.sleep?.interval?.endTime || a.interval?.endTime || a.endTime || "";
                const timeB = b.sleep?.interval?.endTime || b.interval?.endTime || b.endTime || "";
                return timeB.localeCompare(timeA);
            });
        }

        const main = points[0];
        const sleepObj = main.sleep || main;
        const stages = this.extractSleepStageMetrics(sleepObj);
        const mins = this.computeMinutesAsleep(sleepObj, stages);

        if (mins > 0) {
            const sleepStr = this.formatMinutesAsHm(mins);

            const endInfo = this.getSleepEndInfo(main);
            let wakeStr = "";
            if (endInfo.endIso) {
                const wakeDate = new Date(endInfo.endIso);
                if (!isNaN(wakeDate.getTime())) {
                    wakeStr = `${wakeDate.getHours()}:${String(wakeDate.getMinutes()).padStart(2, '0')}`;
                }
            }
            if (!wakeStr && endInfo.civilTime && typeof endInfo.civilTime.hour === "number") {
                const minute = typeof endInfo.civilTime.minute === "number" ? endInfo.civilTime.minute : 0;
                wakeStr = `${endInfo.civilTime.hour}:${String(minute).padStart(2, '0')}`;
            }

            const targetKey = this.settings.healthSyncConfig?.sleep?.key || "Sleep_hours";
            const results: HealthMetricMap = {
                [targetKey]: sleepStr
            };
            if (wakeStr) results["wake_up"] = wakeStr;
            const sleepScore = sleepObj.sleepScore ?? main.sleepScore;
            if (sleepScore !== undefined) {
                results["Sleep_score"] = sleepScore;
            }

            if (stages.deepMins > 0 && this.settings.healthSyncConfig?.deep_sleep?.enabled !== false) {
                const deepKey = this.settings.healthSyncConfig?.deep_sleep?.key || "Deep_sleep";
                results[deepKey] = this.formatMinutesAsHm(stages.deepMins);
            }

            if (this.isOptInMetricEnabled("light_sleep") && stages.lightMins > 0) {
                const lightKey = this.settings.healthSyncConfig?.light_sleep?.key || "Light_sleep";
                results[lightKey] = this.formatMinutesAsHm(stages.lightMins);
            }

            if (this.isOptInMetricEnabled("rem_sleep") && stages.remMins > 0) {
                const remKey = this.settings.healthSyncConfig?.rem_sleep?.key || "REM_sleep";
                results[remKey] = this.formatMinutesAsHm(stages.remMins);
            }

            if (this.isOptInMetricEnabled("awake_sleep") && stages.awakeMins > 0) {
                const awakeKey = this.settings.healthSyncConfig?.awake_sleep?.key || "Awake_sleep";
                results[awakeKey] = this.formatMinutesAsHm(stages.awakeMins);
            }

            if (this.isOptInMetricEnabled("sleep_interruptions") && (stages.awakeCount > 0 || stages.hasStageData)) {
                const intKey = this.settings.healthSyncConfig?.sleep_interruptions?.key || "sleep_interruptions";
                results[intKey] = stages.awakeCount;
            }

            return results;
        }

        return {};
    }

    private parseVitalsPayload(data: HealthListPayload | null | undefined, targetDateStr: string): HealthMetricMap {
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        if (!points || points.length === 0) return {};

        for (const p of points) {
            const hrvObj = p.dailyHeartRateVariability || p;
            let pDateStr = "";
            if (hrvObj.date?.year && hrvObj.date?.month && hrvObj.date?.day) {
                pDateStr = `${hrvObj.date.year}-${String(hrvObj.date.month).padStart(2, '0')}-${String(hrvObj.date.day).padStart(2, '0')}`;
            } else {
                const interval = hrvObj.interval || p.interval;
                if (interval && (this.isCivilDateMatch(interval, targetDateStr) || this.isSameLocalDate(interval.startTime || "", targetDateStr))) {
                    pDateStr = targetDateStr;
                }
            }

            if (pDateStr === targetDateStr) {
                const rawVal = hrvObj.averageHeartRateVariabilityMilliseconds ??
                               hrvObj.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds ??
                               hrvObj.hrvDailyRmssdMs ??
                               hrvObj.dailyRmssd ??
                               hrvObj.rmssd;
                const hrvNum = parseFloat(String(rawVal || 0));
                if (!isNaN(hrvNum) && hrvNum > 0) {
                    const targetKey = this.settings.healthSyncConfig?.hrv?.key || "HRV";
                    return { [targetKey]: Math.round(hrvNum) };
                }
            }
        }
        return {};
    }

    private parseActivityPayload(data: HealthListPayload | null | undefined, dateStr: string): HealthMetricMap {
        let totalSteps = 0;
        let totalActiveMinutes = 0;

        // 1. Process dailyRollUp data points if present
        const rollupPoints = data?.rollupDataPoints || [];
        for (const rp of rollupPoints) {
            const rawCount = rp.steps?.countSum ?? rp.steps?.count ?? rp.countSum;
            if (rawCount !== undefined && rawCount !== null) {
                const count = parseInt(String(rawCount), 10);
                if (!isNaN(count) && count > 0) {
                    totalSteps = Math.max(totalSteps, count);
                }
            }
        }

        // 2. Process granular intraday data points
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        for (const p of points) {
            const stepObj = p.steps || p;
            const interval = stepObj.interval || p.interval;
            const matchesDate = !interval || this.isCivilDateMatch(interval, dateStr) || this.isSameLocalDate(interval?.startTime || "", dateStr);
            if (matchesDate) {
                const rawSteps = stepObj.count ?? stepObj.stepCount ?? stepObj.countSum ?? p.count ?? p.stepCount;
                if (rawSteps !== undefined && rawSteps !== null) {
                    const steps = parseInt(String(rawSteps), 10);
                    if (!isNaN(steps) && steps > 0) totalSteps += steps;
                }
            }
            if (p.activeZoneMinutes !== undefined) {
                const azm = typeof p.activeZoneMinutes === "object" && p.activeZoneMinutes !== null
                    ? p.activeZoneMinutes
                    : null;
                const azmInterval = azm?.interval || p.interval;
                if (!azmInterval || this.isCivilDateMatch(azmInterval, dateStr) || this.isSameLocalDate(azmInterval?.startTime || "", dateStr)) {
                    const rawMins = azm
                        ? (azm.activeZoneMinutes ?? azm.totalMinutes ?? azm.minutes ?? azm.count ?? 0)
                        : p.activeZoneMinutes;
                    const mins = parseInt(String(rawMins || 0), 10);
                    if (!isNaN(mins) && mins > 0) totalActiveMinutes += mins;
                }
            }
        }

        const out: HealthMetricMap = {};
        if (totalSteps > 0) {
            const key = this.settings.healthSyncConfig?.steps?.key || "steps";
            out[key] = totalSteps;
        }
        if (totalActiveMinutes > 0) {
            const key = this.settings.healthSyncConfig?.active_minutes?.key || "active_minutes";
            out[key] = totalActiveMinutes;
        }
        return out;
    }

    private parseActiveZoneMinutesPayload(data: HealthListPayload | null | undefined, dateStr: string): HealthMetricMap {
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        let totalActiveMinutes = 0;

        for (const p of points) {
            const azm = (typeof p.activeZoneMinutes === "object" && p.activeZoneMinutes !== null ? p.activeZoneMinutes : undefined) || p.activeMinutes || p;
            const interval = azm.interval || p.interval;
            if (!interval || this.isCivilDateMatch(interval, dateStr) || this.isSameLocalDate(interval.startTime || "", dateStr)) {
                const rawVal = azm.activeZoneMinutes ?? azm.totalMinutes ?? azm.minutes ?? azm.count ?? p.value;
                const mins = parseInt(String(rawVal || 0), 10);
                if (!isNaN(mins) && mins > 0) {
                    totalActiveMinutes += mins;
                }
            }
        }

        if (totalActiveMinutes > 0) {
            const key = this.settings.healthSyncConfig?.active_minutes?.key || "active_minutes";
            return { [key]: totalActiveMinutes };
        }
        return {};
    }

    private parseExercisePayload(data: HealthListPayload | null | undefined, dateStr: string): HealthMetricMap {
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        
        interface RawExercise {
            type: string;
            start: number;
            end: number;
        }

        const validSessions: RawExercise[] = [];
        for (const p of points) {
            const ex = p.exercise || p;
            const interval = ex.interval || p.interval;
            if (interval && (this.isCivilDateMatch(interval, dateStr) || this.isSameLocalDate(interval.startTime || "", dateStr))) {
                const rawType = String(ex.exerciseType || ex.type || "").toUpperCase();
                if (rawType === "MEDITATE" || rawType === "MINDFULNESS") continue;

                const type = ex.exerciseType || ex.type || "Workout";
                const start = new Date(interval.startTime || "").getTime();
                const end = new Date(interval.endTime || "").getTime();
                const durationMins = Math.round((end - start) / (1000 * 60));
                
                const formattedType = String(type)
                    .replace(/_/g, ' ')
                    .toLowerCase()
                    .replace(/\b\w/g, l => l.toUpperCase());

                if (durationMins > 0 && !isNaN(start) && !isNaN(end)) {
                    validSessions.push({ type: formattedType, start, end });
                }
            }
        }

        if (validSessions.length === 0) return {};

        // Convert to ParsedWorkout list and deduplicate using robust timestamp and fuzzy rules
        const parsedList: ParsedWorkout[] = validSessions.map(s => {
            const dur = Math.round((s.end - s.start) / (1000 * 60));
            return {
                title: s.type,
                durationMins: dur,
                startTime: new Date(s.start).toISOString(),
                endTime: new Date(s.end).toISOString()
            };
        });

        const dedupedWorkoutsList = deduplicateWorkouts(parsedList);

        const out: HealthMetricMap = {};
        let meditationMinutes = 0;
        for (const s of dedupedWorkoutsList) {
            const lower = s.title.toLowerCase();
            if (lower === "meditate" || lower.includes("meditat") || lower.includes("mindful")) {
                meditationMinutes += s.durationMins;
            }
        }

        const summaries = dedupedWorkoutsList
            .filter(w => w.title && !/^(?:meditate|mindful)/i.test(w.title))
            .map(w => w.durationMins > 0 ? `${w.title} (${w.durationMins}m)` : w.title);

        if (summaries.length > 0) {
            const key = this.settings.healthSyncConfig?.exercise?.key || "workout";
            out[key] = summaries.join(", ");
        }

        if (meditationMinutes > 0) {
            const mindKey = this.settings.healthSyncConfig?.mindfulness?.key || "mindfulness_minutes";
            out[mindKey] = meditationMinutes;
        }

        return out;
    }

    private parseNutritionPayload(data: HealthListPayload | null | undefined, dateStr: string): HealthMetricMap {
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        let totalCalories = 0;
        let totalProtein = 0;
        let totalCaffeineMg = 0;
        let totalAlcoholGrams = 0;

        for (const p of points) {
            const log = p.nutritionLog || p;
            const interval = log.interval || p.interval;
            const timeStr = interval?.startTime || p.startTime || "";
            if (!this.isCivilDateMatch(interval, dateStr) && (timeStr && !this.isSameLocalDate(timeStr, dateStr))) {
                continue;
            }

            if (log.energy?.kcal) totalCalories += log.energy.kcal;
            
            const declaredAlcohol = this.declaredAlcoholGrams(log.foodDisplayName || log.foodName || log.name || '');
            let itemHasAlcohol = declaredAlcohol !== undefined;
            if (declaredAlcohol !== undefined) totalAlcoholGrams += declaredAlcohol;
            if (Array.isArray(log.nutrients)) {
                for (const n of log.nutrients) {
                    if (n.nutrient === 'PROTEIN' && n.quantity?.grams) {
                        totalProtein += n.quantity.grams;
                    }
                    if (n.nutrient === 'CAFFEINE' && n.quantity?.grams) {
                        totalCaffeineMg += (n.quantity.grams * 1000);
                    }
                    if (declaredAlcohol === undefined && (n.nutrient === 'ALCOHOL' || n.nutrient === 'ALCOHOL_GRAMS' || n.nutrient === 'ETHANOL') && n.quantity?.grams) {
                        totalAlcoholGrams += n.quantity.grams;
                        itemHasAlcohol = true;
                    }
                }
            }

            const foodName = (log.foodDisplayName || log.foodName || log.name || "").toLowerCase();
            if (!itemHasAlcohol && ALCOHOL_BEVERAGE_REGEX.test(foodName)) {
                if (log.energy?.kcal && log.energy.kcal > 0) {
                    // ~7 kcal per gram of pure alcohol (1 standard drink = ~14g alcohol = ~98 kcal)
                    totalAlcoholGrams += (log.energy.kcal / 7.0);
                } else {
                    totalAlcoholGrams += 14;
                }
            }
        }

        const out: HealthMetricMap = {};
        if (totalCalories > 0) {
            const key = this.settings.healthSyncConfig?.calories?.key || "calories";
            out[key] = Math.round(totalCalories);
        }
        if (totalProtein > 0) {
            const key = this.settings.healthSyncConfig?.protein?.key || "protein";
            out[key] = Math.round(totalProtein);
        }
        if (totalCaffeineMg > 0) {
            const key = this.settings.healthSyncConfig?.caffeine?.key || "caffeine";
            out[key] = Math.round(totalCaffeineMg);
        }
        if (totalAlcoholGrams > 0) {
            const key = this.settings.healthSyncConfig?.alcohol?.key || "alcohol";
            out[key] = Math.round(totalAlcoholGrams);
        }
        return out;
    }

    private parseHydrationPayload(data: HealthListPayload | null | undefined, dateStr: string): HealthMetricMap {
        const points = data?.dataPoint || data?.dataPoints || data?.points || [];
        let totalMl = 0;

        for (const p of points) {
            const log = p.hydrationLog || p;
            const interval = log.interval || p.interval;
            // Use civilStartTime for reliable date matching
            if (this.isCivilDateMatch(interval, dateStr) || this.isSameLocalDate(interval?.startTime || "", dateStr)) {
                const ml = log.amountConsumed?.milliliters || log.volume?.milliliters;
                if (typeof ml === 'number') totalMl += ml;
            }
        }

        const out: HealthMetricMap = {};
        if (totalMl > 0) {
            // Convert mL to Fluid Ounces (fl oz): 1 fl oz = 29.5735 mL
            const totalFlOz = Math.round(totalMl / 29.5735);
            const key = this.settings.healthSyncConfig?.hydration?.key || "hydration";
            out[key] = totalFlOz;
        }
        return out;
    }
}
