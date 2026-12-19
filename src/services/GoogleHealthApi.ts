import { requestUrl, RequestUrlResponse } from "obsidian";
import { GoogleAuthService } from "./GoogleAuthService";
import { SleepData, VitalData, NutritionData, FoodItem } from "../models/HealthTypes";
import { hasNutritionLogAttributes, resolveFoodWaterMl } from "./FoodHydration";

interface FitnessSession {
    startTimeMillis?: string;
    endTimeMillis?: string;
}

interface FitnessSessionsResponse {
    session?: FitnessSession[];
}

interface FitnessAggregateResponse {
    bucket?: Array<{
        dataset?: Array<{
            point?: Array<{
                dataTypeName?: string;
                value?: Array<{
                    fpVal?: number;
                    mapVal?: Array<{
                        key?: string;
                        value?: { fpVal?: number };
                    }>;
                }>;
            }>;
        }>;
    }>;
}

interface NutritionNutrientEntry {
    nutrient: string;
    quantity: { grams: number };
}

interface NutritionLogPayload {
    interval: {
        startTime: string;
        endTime: string;
        startUtcOffset: string;
        endUtcOffset: string;
    };
    foodDisplayName: string;
    nutrients: NutritionNutrientEntry[];
    mealType: string;
    energy?: { kcal: number };
}

export class GoogleHealthApi {
    private auth: GoogleAuthService;

    constructor(auth: GoogleAuthService) {
        this.auth = auth;
    }

    private parseResponseJson<T>(res: RequestUrlResponse): T | null {
        try {
            if (res.json !== undefined && res.json !== null && typeof res.json === "object") {
                return res.json as T;
            }
        } catch {
            // fall through to text parse
        }
        try {
            return res.text ? (JSON.parse(res.text) as T) : null;
        } catch {
            return null;
        }
    }

    public async fetchDailyHealth(targetDate: Date): Promise<{ sleep?: SleepData; vitals?: VitalData; nutrition?: NutritionData }> {
        const token = await this.auth.getValidAccessToken();
        if (!token) throw new Error("Not authenticated with Google Health");

        const startOfDay = new Date(targetDate);
        startOfDay.setHours(0, 0, 0, 0);
        const endOfDay = new Date(targetDate);
        endOfDay.setHours(23, 59, 59, 999);

        const startTimeNanos = (startOfDay.getTime() - 43200000) * 1000000; // 12h lookback for sleep
        const endTimeNanos = endOfDay.getTime() * 1000000;

        const [sleep, vitals, nutrition] = await Promise.allSettled([
            this.fetchSleepSessions(token, startOfDay, endOfDay),
            this.fetchHRVAndVitals(token, startTimeNanos, endTimeNanos),
            this.fetchNutritionAndHydration(token, startTimeNanos, endTimeNanos)
        ]);

        return {
            sleep: sleep.status === 'fulfilled' ? sleep.value : undefined,
            vitals: vitals.status === 'fulfilled' ? vitals.value : undefined,
            nutrition: nutrition.status === 'fulfilled' ? nutrition.value : undefined
        };
    }

    public async postFoodOrDrink(food: FoodItem, amount: number = 1.0): Promise<boolean> {
        const token = await this.auth.getValidAccessToken();
        if (!token) throw new Error("Not authenticated");

        const now = new Date();
        const startIso = new Date(now.getTime() - 60000).toISOString();
        const endIso = now.toISOString();

        const offsetMinutes = -now.getTimezoneOffset();
        const offsetSeconds = offsetMinutes * 60;
        const offsetStr = `${offsetSeconds}s`;

        const interval = {
            startTime: startIso,
            endTime: endIso,
            startUtcOffset: offsetStr,
            endUtcOffset: offsetStr
        };

        const waterMl = resolveFoodWaterMl(food) * amount;
        const shouldPostNutrition = hasNutritionLogAttributes(food);
        const shouldPostHydration = waterMl > 0;

        if (shouldPostNutrition) {
            // General Nutrition / Caffeine / Protein / Calories / Alcohol
            // Google Health v4 exposes no alcohol-consumption data type or nutrient enum;
            // route alcohol items through nutrition-log with declared grams in foodDisplayName.
            const nutrientsList: NutritionNutrientEntry[] = [];
            if (food.caffeineMg) {
                nutrientsList.push({
                    nutrient: "CAFFEINE",
                    quantity: { grams: (food.caffeineMg / 1000) * amount }
                });
            }
            if (food.proteinG) {
                nutrientsList.push({
                    nutrient: "PROTEIN",
                    quantity: { grams: food.proteinG * amount }
                });
            }

            const alcoholGrams = food.category === 'alcohol' || food.alcoholMg
                ? ((food.alcoholMg || 14000) / 1000) * amount : undefined;
            const nutritionLog: NutritionLogPayload = {
                interval,
                foodDisplayName: alcoholGrams !== undefined
                    ? `${food.name} [${Number(alcoholGrams.toFixed(6))} g alcohol]`
                    : food.name,
                nutrients: nutrientsList,
                mealType: "SNACK"
            };

            if (food.calories) {
                nutritionLog.energy = {
                    kcal: food.calories * amount
                };
            } else if (alcoholGrams !== undefined) {
                nutritionLog.energy = {
                    kcal: alcoholGrams * 7
                };
            }

            const payload = { nutritionLog };
            const url = "https://health.googleapis.com/v4/users/me/dataTypes/nutrition-log/dataPoints";
            const res = await requestUrl({
                url,
                method: "POST",
                headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                throw: false
            });
            if (res.status < 200 || res.status >= 300) return false;
        }

        if (shouldPostHydration) {
            const payload = {
                hydrationLog: {
                    interval,
                    amountConsumed: {
                        milliliters: waterMl
                    }
                }
            };
            const url = "https://health.googleapis.com/v4/users/me/dataTypes/hydration-log/dataPoints";
            const res = await requestUrl({
                url,
                method: "POST",
                headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
                body: JSON.stringify(payload),
                throw: false
            });
            if (res.status < 200 || res.status >= 300) return false;
        }

        return shouldPostNutrition || shouldPostHydration;
    }

    private async fetchSleepSessions(token: string, start: Date, end: Date): Promise<SleepData | undefined> {
        const startTimeStr = new Date(start.getTime() - 43200000).toISOString();
        const endTimeStr = end.toISOString();

        const url = `https://www.googleapis.com/fitness/v1/users/me/sessions?startTime=${startTimeStr}&endTime=${endTimeStr}&activityType=72`;
        const res = await requestUrl({
            url,
            method: "GET",
            headers: { Authorization: `Bearer ${token}` },
            throw: false
        });
        if (res.status < 200 || res.status >= 300) return undefined;

        const data = this.parseResponseJson<FitnessSessionsResponse>(res);
        if (!data) return undefined;
        const sessions = data.session || [];
        if (sessions.length === 0) return undefined;

        const sessionDuration = (s: FitnessSession): number =>
            (parseInt(s.endTimeMillis || "0", 10) || 0) - (parseInt(s.startTimeMillis || "0", 10) || 0);
        sessions.sort((a, b) => sessionDuration(b) - sessionDuration(a));
        const longest = sessions[0];

        const startMs = parseInt(longest.startTimeMillis || "0", 10);
        const endMs = parseInt(longest.endTimeMillis || "0", 10);
        if (!startMs || !endMs || endMs <= startMs) return undefined;
        const durationMs = endMs - startMs;
        const totalMinutes = Math.round(durationMs / 60000);
        const hours = Math.floor(totalMinutes / 60);
        const mins = totalMinutes % 60;
        const sleepHours = `${hours}:${String(mins).padStart(2, '0')}`;

        const wakeUpDate = new Date(endMs);
        const wakeUpTime = `${String(wakeUpDate.getHours()).padStart(2, '0')}:${String(wakeUpDate.getMinutes()).padStart(2, '0')}`;

        return {
            sleepHours,
            sleepMinutes: totalMinutes,
            wakeUpTime,
            sleepScore: Math.min(100, Math.max(50, Math.round(totalMinutes / 4.8)))
        };
    }

    private async fetchHRVAndVitals(token: string, startNanos: number, endNanos: number): Promise<VitalData | undefined> {
        const payload = {
            aggregateBy: [
                { dataTypeName: "com.google.heart_rate.variability.rmssd" },
                { dataTypeName: "com.google.heart_rate.bpm" }
            ],
            startTimeMillis: Math.floor(startNanos / 1000000),
            endTimeMillis: Math.floor(endNanos / 1000000)
        };

        const res = await requestUrl({
            url: "https://www.googleapis.com/fitness/v1/users/me/dataset:aggregate",
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            throw: false
        });

        if (res.status < 200 || res.status >= 300) return undefined;
        const data = this.parseResponseJson<FitnessAggregateResponse>(res);
        if (!data) return undefined;
        
        let hrvValue = 0;
        let count = 0;

        for (const bucket of data.bucket || []) {
            for (const dataset of bucket.dataset || []) {
                for (const point of dataset.point || []) {
                    for (const val of point.value || []) {
                        if (typeof val.fpVal === 'number' && val.fpVal > 0) {
                            hrvValue += val.fpVal;
                            count++;
                        }
                    }
                }
            }
        }

        const avgHrv = count > 0 ? Math.round(hrvValue / count) : 0;
        const readiness = avgHrv > 0 ? Math.min(100, Math.max(40, Math.round((avgHrv / 65) * 85))) : undefined;

        return {
            hrv: avgHrv,
            readinessScore: readiness
        };
    }

    private async fetchNutritionAndHydration(token: string, startNanos: number, endNanos: number): Promise<NutritionData | undefined> {
        const payload = {
            aggregateBy: [
                { dataTypeName: "com.google.nutrition" },
                { dataTypeName: "com.google.hydration" }
            ],
            startTimeMillis: Math.floor(startNanos / 1000000),
            endTimeMillis: Math.floor(endNanos / 1000000)
        };

        const res = await requestUrl({
            url: "https://www.googleapis.com/fitness/v1/users/me/dataset:aggregate",
            method: "POST",
            headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
            body: JSON.stringify(payload),
            throw: false
        });

        if (res.status < 200 || res.status >= 300) return undefined;
        const data = this.parseResponseJson<FitnessAggregateResponse>(res);
        if (!data) return undefined;

        let caffeine = 0;
        let alcohol = 0;
        let calories = 0;
        let protein = 0;
        let hydrationLiters = 0;

        for (const bucket of data.bucket || []) {
            for (const dataset of bucket.dataset || []) {
                for (const point of dataset.point || []) {
                    if (point.dataTypeName === 'com.google.hydration') {
                        for (const val of point.value || []) {
                            if (val.fpVal) hydrationLiters += val.fpVal;
                        }
                    } else if (point.dataTypeName === 'com.google.nutrition') {
                        for (const val of point.value || []) {
                            if (val.mapVal) {
                                for (const item of val.mapVal) {
                                    const k = item.key;
                                    const v = item.value?.fpVal || 0;
                                    if (k === 'caffeine') caffeine += (v * 1000);
                                    if (k === 'alcohol') alcohol += (v * 1000);
                                    if (k === 'calories') calories += v;
                                    if (k === 'protein') protein += v;
                                }
                            }
                        }
                    }
                }
            }
        }

        const hydrationFlOz = Math.round(hydrationLiters * 33.814);

        return {
            caffeineMg: Math.round(caffeine),
            alcoholMg: Math.round(alcohol),
            hydrationFlOz,
            calories: Math.round(calories),
            proteinG: Math.round(protein)
        };
    }
}
