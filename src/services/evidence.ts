/**
 * evidence.ts - Zero-dependency epistemic confidence & coverage evaluator for dashboard metrics.
 * Evaluates sample size, window coverage %, max gap days, and third-of-window balance
 * to assign a conservative weakest-link tier ("insufficient" | "suggestive" | "supported").
 */

export type EvidenceTier = "insufficient" | "suggestive" | "supported";

export interface WindowThirdCoverage {
    label: "Early" | "Middle" | "Recent";
    observedDays: number;
    expectedDays: number;
    coveragePct: number;
}

export interface EvidenceInput {
    observedDates: string[];
    windowDays?: number;
    startDate?: string;
    endDate?: string;
    excludeWeekends?: boolean;
    referenceEndDate?: string;
}

export interface EvidenceResult {
    tier: EvidenceTier;
    badgeLabel: string;
    observedDays: number;
    expectedDays: number;
    coveragePct: number;
    maxGapDays: number;
    thirds: [WindowThirdCoverage, WindowThirdCoverage, WindowThirdCoverage];
    thirdCoveragePct: [number, number, number];
    coveredThirds: number;
    minThirdCoveragePct: number;
    caveats: string[];
    tooltip: string;
}

const MS_PER_DAY = 86400000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIER_RANK: Record<EvidenceTier, number> = {
    insufficient: 0,
    suggestive: 1,
    supported: 2
};
const TIER_LABELS: Record<EvidenceTier, string> = {
    insufficient: "Insufficient",
    suggestive: "Suggestive",
    supported: "Supported"
};

/**
 * Parse a strict YYYY-MM-DD calendar date into an integer UTC day index.
 * Returns null for invalid dates (e.g. 2026-02-30).
 */
export function parseUtcDayIndex(dateStr?: string): number | null {
    if (!dateStr || typeof dateStr !== "string") return null;
    const match = dateStr.trim().match(ISO_DATE_RE);
    if (!match) return null;

    const year = Number(match[1]);
    const month = Number(match[2]);
    const day = Number(match[3]);
    const utcMs = Date.UTC(year, month - 1, day);
    const dt = new Date(utcMs);

    if (
        dt.getUTCFullYear() !== year ||
        dt.getUTCMonth() !== month - 1 ||
        dt.getUTCDate() !== day
    ) {
        return null;
    }
    return Math.floor(utcMs / MS_PER_DAY);
}

/** Combine multiple evidence tiers using conservative weakest-link semantics. */
export function combineEvidenceTiers(tiers: EvidenceTier[]): EvidenceTier {
    if (tiers.length === 0) return "insufficient";
    let weakest: EvidenceTier = "supported";
    for (const tier of tiers) {
        if (TIER_RANK[tier] < TIER_RANK[weakest]) {
            weakest = tier;
        }
    }
    return weakest;
}

function getTierLabel(tier: EvidenceTier): string {
    return TIER_LABELS[tier];
}

function isWeekendDayIndex(dayIndex: number): boolean {
    const dow = new Date(dayIndex * MS_PER_DAY).getUTCDay();
    return dow === 0 || dow === 6;
}

function computeThirds(
    expectedDayIndices: number[],
    observedSet: Set<number>
): [WindowThirdCoverage, WindowThirdCoverage, WindowThirdCoverage] {
    const labels: ["Early", "Middle", "Recent"] = ["Early", "Middle", "Recent"];
    const total = expectedDayIndices.length;
    const thirds = labels.map((label, idx): WindowThirdCoverage => {
        const start = Math.floor((idx * total) / 3);
        const end = Math.floor(((idx + 1) * total) / 3);
        const slice = expectedDayIndices.slice(start, end);
        const expectedDays = slice.length;
        const observedDays = slice.reduce((acc, dayIdx) => acc + (observedSet.has(dayIdx) ? 1 : 0), 0);
        const coveragePct = expectedDays > 0 ? Math.round((observedDays / expectedDays) * 1000) / 10 : 0;
        return { label, observedDays, expectedDays, coveragePct };
    });
    return thirds as [WindowThirdCoverage, WindowThirdCoverage, WindowThirdCoverage];
}

function computeMaxGapDays(expectedDayIndices: number[], observedSet: Set<number>): number {
    let maxGap = 0;
    let currentGap = 0;
    for (const dayIdx of expectedDayIndices) {
        if (observedSet.has(dayIdx)) {
            currentGap = 0;
        } else {
            currentGap++;
            if (currentGap > maxGap) {
                maxGap = currentGap;
            }
        }
    }
    return maxGap;
}

function resolveWindowBounds(
    sortedObservedIndices: number[],
    input: EvidenceInput
): { startIdx: number; endIdx: number } | null {
    const explicitStart = parseUtcDayIndex(input.startDate);
    const explicitEnd = parseUtcDayIndex(input.endDate);
    const refEnd = parseUtcDayIndex(input.referenceEndDate);
    const firstObs = sortedObservedIndices.length > 0 ? sortedObservedIndices[0] : null;
    const lastObs = sortedObservedIndices.length > 0 ? sortedObservedIndices[sortedObservedIndices.length - 1] : null;
    const windowDays = typeof input.windowDays === "number" && input.windowDays > 0
        ? Math.floor(input.windowDays)
        : 0;

    if (explicitStart !== null && explicitEnd !== null) {
        return explicitStart <= explicitEnd
            ? { startIdx: explicitStart, endIdx: explicitEnd }
            : { startIdx: explicitEnd, endIdx: explicitStart };
    }

    if (explicitStart !== null) {
        const endIdx = refEnd ?? lastObs ?? (windowDays > 0 ? explicitStart + windowDays - 1 : explicitStart);
        return explicitStart <= endIdx
            ? { startIdx: explicitStart, endIdx }
            : { startIdx: explicitStart, endIdx: explicitStart };
    }

    if (explicitEnd !== null) {
        const startIdx = windowDays > 0
            ? explicitEnd - (windowDays - 1)
            : (firstObs !== null && firstObs <= explicitEnd ? firstObs : explicitEnd);
        return { startIdx, endIdx: explicitEnd };
    }

    const endIdx = refEnd ?? lastObs;
    if (endIdx === null) return null;

    if (windowDays > 0) {
        const nominalStart = endIdx - (windowDays - 1);
        const startIdx = firstObs !== null && firstObs < nominalStart ? firstObs : nominalStart;
        return { startIdx, endIdx };
    }

    const startIdx = firstObs !== null && firstObs <= endIdx ? firstObs : endIdx;
    return { startIdx, endIdx };
}

/**
 * Evaluate coverage %, gap length, third-of-window balance, and confidence tier
 * for a metric series over an expected calendar window.
 */
export function evaluateEvidence(input: EvidenceInput): EvidenceResult {
    const uniqueDayIndices = new Set<number>();
    for (const rawDate of input.observedDates || []) {
        const idx = parseUtcDayIndex(rawDate);
        if (idx !== null) uniqueDayIndices.add(idx);
    }
    const sortedObserved = Array.from(uniqueDayIndices).sort((a, b) => a - b);
    const bounds = resolveWindowBounds(sortedObserved, input);

    if (!bounds) {
        const emptyThirds: [WindowThirdCoverage, WindowThirdCoverage, WindowThirdCoverage] = [
            { label: "Early", observedDays: 0, expectedDays: 0, coveragePct: 0 },
            { label: "Middle", observedDays: 0, expectedDays: 0, coveragePct: 0 },
            { label: "Recent", observedDays: 0, expectedDays: 0, coveragePct: 0 }
        ];
        const caveats = ["No observations available in the selected window."];
        return {
            tier: "insufficient",
            badgeLabel: getTierLabel("insufficient"),
            observedDays: 0,
            expectedDays: 0,
            coveragePct: 0,
            maxGapDays: 0,
            thirds: emptyThirds,
            thirdCoveragePct: [0, 0, 0],
            coveredThirds: 0,
            minThirdCoveragePct: 0,
            caveats,
            tooltip: `Insufficient confidence • 0/0 days (0%) • ${caveats[0]}`
        };
    }

    const excludeWeekends = Boolean(input.excludeWeekends);
    const expectedDayIndices: number[] = [];
    for (let dayIdx = bounds.startIdx; dayIdx <= bounds.endIdx; dayIdx++) {
        if (excludeWeekends && isWeekendDayIndex(dayIdx)) continue;
        expectedDayIndices.push(dayIdx);
    }

    const expectedDays = expectedDayIndices.length;
    const observedDays = expectedDayIndices.reduce(
        (acc, dayIdx) => acc + (uniqueDayIndices.has(dayIdx) ? 1 : 0),
        0
    );
    const coveragePct = expectedDays > 0 ? Math.round((observedDays / expectedDays) * 1000) / 10 : 0;
    const maxGapDays = computeMaxGapDays(expectedDayIndices, uniqueDayIndices);
    const thirds = computeThirds(expectedDayIndices, uniqueDayIndices);
    const thirdCoveragePct: [number, number, number] = [
        thirds[0].coveragePct,
        thirds[1].coveragePct,
        thirds[2].coveragePct
    ];
    const nonEmptyThirds = thirds.filter(t => t.expectedDays > 0);
    const coveredThirds = thirds.filter(t => t.observedDays > 0).length;
    const minThirdCoveragePct = nonEmptyThirds.length > 0
        ? Math.min(...nonEmptyThirds.map(t => t.coveragePct))
        : 0;

    const tiers: EvidenceTier[] = [];
    const caveats: string[] = [];

    if (observedDays === 0) {
        tiers.push("insufficient");
        caveats.push("No observations in the selected window");
    } else {
        if (observedDays < 7) {
            tiers.push("insufficient");
            caveats.push(`Small sample (${observedDays}d; >=7d suggestive, >=14d supported)`);
        } else if (observedDays < 14) {
            tiers.push("suggestive");
            caveats.push(`Limited sample (${observedDays}d; >=14d for full support)`);
        } else {
            tiers.push("supported");
        }

        if (coveragePct < 50) {
            tiers.push("insufficient");
            caveats.push(`Low coverage (${coveragePct}% of ${expectedDays}d)`);
        } else if (coveragePct < 75) {
            tiers.push("suggestive");
            caveats.push(`Partial coverage (${coveragePct}% of ${expectedDays}d)`);
        } else {
            tiers.push("supported");
        }

        if (maxGapDays > 7) {
            tiers.push("insufficient");
            caveats.push(`Large missing gap (${maxGapDays}d)`);
        } else if (maxGapDays > 3) {
            tiers.push("suggestive");
            caveats.push(`Multi-day gap (${maxGapDays}d)`);
        } else {
            tiers.push("supported");
        }

        if (expectedDays >= 3) {
            if (coveredThirds < 2) {
                tiers.push("insufficient");
                caveats.push(`Uneven window spread (${coveredThirds}/3 thirds covered)`);
            } else if (minThirdCoveragePct === 0) {
                tiers.push("suggestive");
                caveats.push("An entire third of the window has no observations");
            } else if (minThirdCoveragePct < 50) {
                tiers.push("suggestive");
                caveats.push(`Sparse third-of-window coverage (min ${minThirdCoveragePct}%)`);
            } else {
                tiers.push("supported");
            }
        }
    }

    const tier = combineEvidenceTiers(tiers);
    const badgeLabel = getTierLabel(tier);
    const summaryLine = `${badgeLabel} confidence • ${observedDays}/${expectedDays} days (${coveragePct}%) • Max gap: ${maxGapDays}d • Thirds: ${thirdCoveragePct[0]}% / ${thirdCoveragePct[1]}% / ${thirdCoveragePct[2]}%`;
    const tooltip = caveats.length > 0
        ? `${summaryLine}\nCaveats: ${caveats.join("; ")}`
        : `${summaryLine}\nEvenly sampled across the full window.`;

    return {
        tier,
        badgeLabel,
        observedDays,
        expectedDays,
        coveragePct,
        maxGapDays,
        thirds,
        thirdCoveragePct,
        coveredThirds,
        minThirdCoveragePct,
        caveats,
        tooltip
    };
}
