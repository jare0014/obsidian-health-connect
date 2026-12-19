export const HYDRATION_CATEGORY_DEFAULT_ML = 250;

export interface FoodHydrationLike {
    id?: string;
    name?: string;
    category?: string;
    waterMl?: number;
    hydrationMl?: number;
    calories?: number;
    proteinG?: number;
    caffeineMg?: number;
    alcoholMg?: number;
}

/**
 * Resolves the per-serving water credit (mL) for a food/drink preset.
 * Preserves explicit waterMl/hydrationMl values (including explicit 0 opt-out for non-hydration items),
 * and falls back to 250 mL for pure hydration presets when no volume is specified.
 */
export function resolveFoodWaterMl(food: FoodHydrationLike): number {
    const explicit =
        typeof food.waterMl === "number" && Number.isFinite(food.waterMl)
            ? food.waterMl
            : typeof food.hydrationMl === "number" && Number.isFinite(food.hydrationMl)
                ? food.hydrationMl
                : undefined;

    if (explicit !== undefined) {
        if (explicit > 0) return explicit;
        return food.category === "hydration" ? HYDRATION_CATEGORY_DEFAULT_ML : 0;
    }

    if (food.category === "hydration") {
        return HYDRATION_CATEGORY_DEFAULT_ML;
    }
    return 0;
}

/**
 * Returns true when a food/drink item carries nutrition, caffeine, or alcohol data
 * that should be posted to Google Health nutrition-log.
 */
export function hasNutritionLogAttributes(food: FoodHydrationLike): boolean {
    return (
        food.category !== "hydration" ||
        Boolean(food.calories || food.proteinG || food.caffeineMg || food.alcoholMg)
    );
}
