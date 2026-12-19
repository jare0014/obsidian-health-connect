import type { App, TFile } from "obsidian";

/**
 * Default metric extractor stub for public release.
 * Returns null so HealthDashboardProcessor falls back to standard
 * frontmatter, inline Dataview fields, and formula metrics.
 */
export function localExtractMetric(_file: TFile, _key: string, _content: string, _fm?: Record<string, unknown>, _app?: App): unknown {
    return null;
}

/**
 * Default multi-metric extractor stub for public release.
 * Returns an empty map so formula evaluation uses frontmatter and inline Dataview fields.
 */
export function localExtractAllMetrics(_file: TFile, _content: string, _fm?: Record<string, unknown>, _app?: App): Record<string, unknown> {
    return {};
}

/**
 * Default food registry normalizer stub for public release.
 * Returns configured food presets unchanged.
 */
export function localNormalizeFoodRegistry<T>(items: T[]): T[] {
    return items;
}

/**
 * Default workout reconciliation hook for public release.
 * Returns synced data unchanged without inspecting proprietary vault task logs.
 */
export async function localReconcileWorkouts<T extends Record<string, unknown>>(_file: TFile, data: T, _app?: App): Promise<T> {
    return data;
}
