import { App, MarkdownPostProcessorContext, TFile } from "obsidian";
import { HealthPluginSettings, DashboardCard } from "../models/HealthSettings";
import { FormulaEvaluator } from "../services/FormulaEvaluator";
import { SvgCharts, ChartSeries } from "./SvgCharts";
import { localExtractMetric, localExtractAllMetrics } from "../extractors/activeExtractors";
import { combineEvidenceTiers, evaluateEvidence, EvidenceResult } from "../services/evidence";

export interface ParsedDashboardOptions {
    days?: number;
    startDate?: string;
    endDate?: string;
    excludeWeekends?: boolean;
}

interface ProcessedCardMetric {
    card: DashboardCard;
    history: { date: string; value: number; rawText?: string }[];
    current: string | number;
    sum: number;
    avg: number;
    evidence: EvidenceResult;
}

export class HealthDashboardProcessor {
    private app: App;
    private settings: HealthPluginSettings;
    private onSyncClick: () => void;

    constructor(app: App, settings: HealthPluginSettings, onSyncClick: () => void) {
        this.app = app;
        this.settings = settings;
        this.onSyncClick = onSyncClick;
    }

    public parseOptions(source: string): ParsedDashboardOptions {
        const opts: ParsedDashboardOptions = {};
        if (!source || !source.trim()) return opts;

        const lines = source.split(/\r?\n/);
        for (const line of lines) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;

            const colonIdx = trimmed.indexOf(':');
            if (colonIdx === -1) continue;

            const key = trimmed.substring(0, colonIdx).trim().toLowerCase();
            const val = trimmed.substring(colonIdx + 1).trim();

            if (["from", "startdate", "start_date", "start"].includes(key)) {
                opts.startDate = val;
            } else if (["to", "enddate", "end_date", "end"].includes(key)) {
                opts.endDate = val;
            } else if (["days", "range", "window"].includes(key)) {
                const parsedDays = parseInt(val, 10);
                if (!isNaN(parsedDays) && parsedDays > 0) opts.days = parsedDays;
            } else if (["excludeweekends", "exclude_weekends"].includes(key)) {
                opts.excludeWeekends = val.toLowerCase() === "true";
            }
        }
        return opts;
    }

    private async extractMetricValue(file: TFile, key: string, prevFile?: TFile): Promise<any> {
        const cache = this.app.metadataCache.getFileCache(file);
        const fm = cache?.frontmatter;
        const lowerKey = key.toLowerCase();
        if (fm) {
            if (fm[key] !== undefined && fm[key] !== null && fm[key] !== "") return fm[key];
            for (const k in fm) {
                if (k.toLowerCase() === lowerKey && fm[k] !== undefined && fm[k] !== null && fm[k] !== "") {
                    return fm[k];
                }
            }
        }

        try {
            const content = await this.app.vault.read(file);

            // Check local custom extractors (if configured)
            const localVal = localExtractMetric(file, key, content, fm, this.app);
            if (localVal !== null && localVal !== undefined) return localVal;

            const escapedKey = key.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
            const dvRegex = new RegExp(`(?:^|\\n)\\s*(?:[-*+]\\s+(?:\\[[ xX]\\]\\s+)?)?${escapedKey}::\\s*([^\\n]+)`, 'i');
            const dvMatch = content.match(dvRegex);
            if (dvMatch) return dvMatch[1].trim();

            const bulletRegex = new RegExp(`(?:^|\\n)\\s*[-*+]\\s+${escapedKey}:\\s+([^\\n]+)`, 'i');
            const bulletMatch = content.match(bulletRegex);
            if (bulletMatch) return bulletMatch[1].trim();

            // Generic meditation / mindfulness duration fallback in note content e.g. "Meditation (20m)"
            if (["mindfulness", "mindfulness_minutes", "meditation", "meditation_minutes"].includes(lowerKey)) {
                const medMatch = content.match(/(?:Meditation|Mindfulness)\s*\(\s*(\d+)\s*m/i);
                if (medMatch) return parseInt(medMatch[1], 10);
            }
        } catch (e) {}

        // Fallback: Check if this key is a custom formula calculated metric
        const calc = (this.settings.calculatedMetrics || []).find(m => m.key.toLowerCase() === key.toLowerCase());
        if (calc && calc.formula) {
            const fileContext = await this.extractAllFileMetrics(file);
            if (prevFile) {
                const prevContext = await this.extractAllFileMetrics(prevFile);
                for (const [pk, pv] of Object.entries(prevContext)) {
                    fileContext[`${pk}_prev`] = pv;
                    fileContext[`${pk}_yesterday`] = pv;
                    fileContext[`last_${pk.toLowerCase()}`] = pv;
                    fileContext[`last_${pk}`] = pv;
                    if (pk.toLowerCase() === "sleep_hours" || pk.toLowerCase() === "sleep") {
                        fileContext["last_sleep"] = pv;
                        fileContext["last_sleep_hours"] = pv;
                    }
                }
            }
            const lookbackProvider = (k: string, days: number): number[] => {
                const targetDateStr = file.basename;
                const lowerKey = k.toLowerCase();
                const dailyFolder = this.settings.dailyNotesFolder;
                const files = this.app.vault.getMarkdownFiles()
                    .filter(f => (dailyFolder ? (f.path.startsWith(dailyFolder) || f.path.includes(dailyFolder)) : true) && /^\d{4}-\d{2}-\d{2}$/.test(f.basename))
                    .filter(f => f.basename <= targetDateStr)
                    .sort((a, b) => b.basename.localeCompare(a.basename))
                    .slice(0, days);

                const vals: number[] = [];
                for (const f of files) {
                    if (f.basename === targetDateStr && fileContext[k] !== undefined && fileContext[k] !== null && fileContext[k] !== "") {
                        const parsed = typeof fileContext[k] === "number" ? fileContext[k] : parseFloat(String(fileContext[k]).replace(/[^0-9.-]/g, ""));
                        if (!isNaN(parsed)) {
                            vals.push(parsed);
                            continue;
                        }
                    }
                    const c = this.app.metadataCache.getFileCache(f);
                    const fm = c?.frontmatter;
                    if (fm) {
                        let val = fm[k];
                        if (val === undefined || val === null || val === "") {
                            for (const fmk in fm) {
                                if (fmk.toLowerCase() === lowerKey) {
                                    val = fm[fmk];
                                    break;
                                }
                            }
                        }
                        if (val !== undefined && val !== null && val !== "") {
                            const clean = String(val).replace(/[^0-9.-]/g, "");
                            const num = parseFloat(clean);
                            if (!isNaN(num)) vals.push(num);
                        }
                    }
                }
                return vals;
            };

            const computed = FormulaEvaluator.evaluate(calc.formula, fileContext, lookbackProvider);
            if (computed !== null) return computed;
        }

        return undefined;
    }

    private async extractAllFileMetrics(file: TFile): Promise<Record<string, any>> {
        const context: Record<string, any> = {};
        const cache = this.app.metadataCache.getFileCache(file);
        if (cache?.frontmatter) {
            Object.assign(context, cache.frontmatter);
        }
        try {
            const content = await this.app.vault.read(file);
            const dvRegex = /(?:^|\n)\s*(?:[-*+]\s+(?:\[[ xX]\]\s+)?)?([a-zA-Z0-9_-]+)::\s*([^\n]+)/g;
            let match;
            while ((match = dvRegex.exec(content)) !== null) {
                const k = match[1].trim();
                if (context[k] === undefined) context[k] = match[2].trim();
            }
            const localMetrics = localExtractAllMetrics?.(file, content, cache?.frontmatter, this.app);
            if (localMetrics && typeof localMetrics === "object") {
                for (const [k, v] of Object.entries(localMetrics)) {
                    if (context[k] === undefined && v !== null && v !== undefined) {
                        context[k] = v;
                    }
                }
            }
        } catch (e) {}
        return context;
    }

    public async render(source: string, el: HTMLElement, _ctx?: MarkdownPostProcessorContext): Promise<void> {
        el.empty();
        const opts = this.parseOptions(source);
        const daysRange = opts.days || this.settings.dashboardDateRange || 14;
        const globalExcludeWeekends = opts.excludeWeekends !== undefined ? opts.excludeWeekends : (this.settings.dashboardExcludeWeekends || false);

        const wrapper = el.createDiv({ cls: 'health-db-wrapper' });

        const header = wrapper.createDiv({ cls: 'health-db-header' });
        const titleGroup = header.createDiv({ cls: 'health-db-title-group' });
        titleGroup.createEl('h2', { cls: 'health-db-title', text: '📊 Health & Biometrics Dashboard' });
        
        let subtitleText = `Rolling ${daysRange}-day biometric analysis from Daily Notes`;
        if (opts.startDate || opts.endDate) {
            subtitleText = `Custom range: ${opts.startDate || 'Earliest'} → ${opts.endDate || 'Latest'}`;
        }
        titleGroup.createEl('div', { cls: 'health-db-subtitle', text: subtitleText });

        const syncBtn = header.createEl('button', { cls: 'health-db-sync-btn', text: '⚡ Sync Today' });
        syncBtn.onclick = () => this.onSyncClick();

        const dailyFolder = this.settings.dailyNotesFolder;
        let allFiles = this.app.vault.getMarkdownFiles()
            .filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f.basename.trim()))
            .sort((a, b) => b.basename.localeCompare(a.basename));

        if (dailyFolder && dailyFolder.trim()) {
            const folderFiles = allFiles.filter(f => f.path.startsWith(dailyFolder) || f.path.includes(dailyFolder));
            if (folderFiles.length > 0) {
                allFiles = folderFiles;
            }
        }

        if (opts.startDate) {
            allFiles = allFiles.filter(f => f.basename >= opts.startDate!);
        }
        if (opts.endDate) {
            allFiles = allFiles.filter(f => f.basename <= opts.endDate!);
        }

        if (!opts.startDate && !opts.endDate) {
            allFiles = allFiles.slice(0, daysRange);
        }

        const files = allFiles.reverse(); // Chronological order

        const cards = this.settings.dashboardCards || [];
        const kpiGrid = wrapper.createDiv({ cls: 'health-kpi-grid' });
        const chartsGrid = wrapper.createDiv({ cls: 'health-charts-grid' });

        const processedMetrics: ProcessedCardMetric[] = [];
        const referenceEndDate = opts.endDate || (files.length > 0 ? files[files.length - 1].basename : undefined);

        // 1. Process each card's metric data
        for (const c of cards) {
            const history: { date: string; value: number; rawText?: string }[] = [];
            const isWeekendExcluded = c.excludeWeekends || globalExcludeWeekends;

            for (let fIdx = 0; fIdx < files.length; fIdx++) {
                const file = files[fIdx];
                const prevFile = fIdx > 0 ? files[fIdx - 1] : undefined;

                if (isWeekendExcluded) {
                    const dayOfWeek = new Date(file.basename + 'T00:00:00').getDay();
                    if (dayOfWeek === 0 || dayOfWeek === 6) continue;
                }

                const raw = await this.extractMetricValue(file, c.key, prevFile);
                if (raw === undefined || raw === null || raw === "" || raw === "0:00") continue;

                let num = 0;
                let rawText: string | undefined = undefined;

                if (Array.isArray(raw)) {
                    const vals = raw.map(item => {
                        if (typeof item === 'number') return item;
                        if (typeof item === 'object' && item !== null) {
                            const score = item.score ?? item.value ?? item.val ?? item.points ?? item.amount;
                            return typeof score === 'number' ? score : (score ? parseFloat(String(score)) : null);
                        }
                        if (typeof item === 'string') {
                            const p = parseFloat(item);
                            return isNaN(p) ? null : p;
                        }
                        return null;
                    }).filter((v): v is number => typeof v === 'number' && !isNaN(v));

                    if (vals.length > 0) {
                        if (c.agg === 'sum') {
                            num = vals.reduce((a, b) => a + b, 0);
                        } else if (c.agg === 'last') {
                            num = vals[vals.length - 1];
                        } else {
                            // average
                            num = Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
                        }
                        rawText = String(Math.round(num));
                    }
                } else if (typeof raw === 'number') {
                    num = raw;
                    rawText = String(raw);
                } else if (typeof raw === 'string') {
                    const trimmed = raw.trim();
                    if (trimmed.includes(':') && /^\d{1,2}:\d{2}/.test(trimmed)) {
                        if (trimmed === "0:00") continue;
                        // Time formatted string like "6:13"
                        const parts = trimmed.split(':');
                        num = parseFloat(parts[0]) + (parseFloat(parts[1]) / 60);
                        rawText = trimmed;
                    } else {
                        const directNum = parseFloat(trimmed);
                        if (!isNaN(directNum) && /^-?\d+(\.\d+)?$/.test(trimmed)) {
                            num = directNum;
                            rawText = trimmed;
                        } else {
                            // Check for duration matches e.g. "Strength Training (8m), Strength Training (14m)" or "(30 min)"
                            const durationMatches = [...trimmed.matchAll(/(\d+(?:\.\d+)?)\s*(?:m|min|mins|minute|minutes)\b/gi)];
                            if (durationMatches.length > 0) {
                                const totalMinutes = durationMatches.reduce((acc, m) => acc + parseFloat(m[1]), 0);
                                num = totalMinutes;
                                rawText = trimmed;
                            } else {
                                const items = trimmed.split(',').map(s => s.trim()).filter(Boolean);
                                if (items.length > 0) {
                                    num = items.length;
                                    rawText = trimmed;
                                } else if (!isNaN(directNum)) {
                                    num = directNum;
                                    rawText = trimmed;
                                }
                            }
                        }
                    }
                }

                if (!isNaN(num) && num >= 0) {
                    history.push({ date: file.basename, value: Math.round(num * 10) / 10, rawText });
                }
            }

            const latestFile = files[files.length - 1];
            const latestDate = latestFile ? latestFile.basename : "";
            const todayEntry = history.find(h => h.date === latestDate);
            const lastEntry = history.length > 0 ? history[history.length - 1] : null;

            let displayVal: string | number = "--";
            if (c.agg === 'last') {
                if (lastEntry) {
                    displayVal = lastEntry.rawText ? (lastEntry.rawText.length > 10 ? lastEntry.value : lastEntry.rawText) : lastEntry.value;
                }
            } else if (todayEntry) {
                if (todayEntry.rawText) {
                    if (todayEntry.rawText.includes(':') && /^\d{1,2}:\d{2}/.test(todayEntry.rawText)) {
                        displayVal = todayEntry.rawText;
                    } else if (todayEntry.rawText.length > 10) {
                        displayVal = todayEntry.value;
                    } else {
                        displayVal = todayEntry.rawText;
                    }
                } else {
                    displayVal = todayEntry.value;
                }
            }
            const current = displayVal;
            
            const sum = history.reduce((a, b) => a + b.value, 0);
            const avg = history.length > 0 ? Math.round((sum / history.length) * 10) / 10 : 0;
            const evidence = evaluateEvidence({
                observedDates: history.map(h => h.date),
                windowDays: (!opts.startDate && !opts.endDate) ? daysRange : undefined,
                startDate: opts.startDate,
                endDate: opts.endDate,
                excludeWeekends: isWeekendExcluded,
                referenceEndDate
            });

            processedMetrics.push({ card: c, history, current, sum, avg, evidence });

            // KPI Card Tile (if showTile is enabled)
            if (c.showTile !== false) {
                const cardEl = kpiGrid.createDiv({ cls: 'health-kpi-card' });
                const tooltipText = c.agg === 'last' && lastEntry 
                    ? `Last recorded: ${lastEntry.date} (${lastEntry.rawText || lastEntry.value})` 
                    : (todayEntry?.rawText && todayEntry.rawText !== String(current) ? todayEntry.rawText : undefined);
                if (tooltipText) {
                    cardEl.setAttribute('title', tooltipText);
                }

                const bar = cardEl.createDiv({ cls: 'health-kpi-accent-bar' });
                bar.style.backgroundColor = c.color;

                cardEl.createDiv({ cls: 'health-kpi-label', text: c.label });
                const valRow = cardEl.createDiv({ cls: 'health-kpi-value-row' });
                valRow.createSpan({ cls: 'health-kpi-value', text: String(current) });
                if (c.unit && current !== "--" && !String(current).includes(':')) {
                    valRow.createSpan({ cls: 'health-kpi-unit', text: c.unit });
                }

                let trendLabel = `Avg: ${avg}${c.unit ? ' ' + c.unit : ''}`;
                if (c.agg === 'sum') {
                    trendLabel = `Total: ${Math.round(sum)}${c.unit ? ' ' + c.unit : ''}`;
                } else if (c.agg === 'last') {
                    if (lastEntry) {
                        const isToday = lastEntry.date === latestDate;
                        trendLabel = isToday ? `Today (${lastEntry.date})` : `Last: ${lastEntry.date}`;
                    } else {
                        trendLabel = `No entries`;
                    }
                } else if (c.agg === 'diff') {
                    if (history.length >= 2) {
                        const diff = Math.round((history[history.length - 1].value - history[history.length - 2].value) * 10) / 10;
                        const sign = diff > 0 ? '+' : '';
                        trendLabel = `Δ ${sign}${diff}${c.unit ? ' ' + c.unit : ''} vs prev`;
                    }
                }

                cardEl.createDiv({ cls: 'health-kpi-trend trend-neutral', text: trendLabel });

                const confRow = cardEl.createDiv({ cls: 'health-kpi-confidence' });
                const confBadge = confRow.createSpan({
                    cls: `health-evidence-badge health-evidence-tier-${evidence.tier}`,
                    text: `${evidence.badgeLabel} · ${evidence.observedDays}/${evidence.expectedDays}d`
                });
                confBadge.setAttribute('title', evidence.tooltip);
                confBadge.setAttribute('data-evidence-tier', evidence.tier);
            }
        }

        // 2. Group cards by chartGroup for combined/multi-series charts
        const groupMap = new Map<string, ProcessedCardMetric[]>();
        let ungroupedCounter = 0;

        for (const item of processedMetrics) {
            if (item.card.chartType === 'none') continue;
            const groupName = item.card.chartGroup && item.card.chartGroup.trim() !== "" 
                ? item.card.chartGroup.trim() 
                : `__ungrouped_${++ungroupedCounter}__`;

            if (!groupMap.has(groupName)) {
                groupMap.set(groupName, []);
            }
            groupMap.get(groupName)!.push(item);
        }

        // 3. Render each chart group
        for (const [groupName, groupItems] of groupMap.entries()) {
            const hasData = groupItems.some(i => i.history.length >= 2);
            if (!hasData) continue;

            const isGroup = !groupName.startsWith('__ungrouped_') && groupItems.length > 1;
            const isWide = isGroup && (groupItems.length >= 3 || groupName.toLowerCase().includes('cognitive'));

            const chartBox = chartsGrid.createDiv({ 
                cls: isWide ? 'health-chart-box health-chart-box-wide' : 'health-chart-box' 
            });
            const chartHeader = chartBox.createDiv({ cls: 'health-chart-header' });

            const titleText = isGroup ? groupName : groupItems[0].card.label;
            const primaryColor = groupItems[0].card.color || "#6366f1";

            const title = chartHeader.createEl('h4', { cls: 'health-chart-title', text: titleText });
            title.style.borderLeftColor = primaryColor;

            if (isGroup) {
                // Multi-series Legend in Header
                const legend = chartHeader.createDiv({ cls: 'health-chart-legend' });
                for (const item of groupItems) {
                    const legItem = legend.createSpan({ cls: 'health-legend-item' });
                    legItem.setAttribute('title', item.evidence.tooltip);
                    const dot = legItem.createSpan({ cls: 'health-legend-dot' });
                    dot.style.backgroundColor = item.card.color;
                    
                    let stat = `Avg: ${item.avg}`;
                    if (item.card.agg === 'sum') {
                        stat = `Tot: ${Math.round(item.sum)}`;
                    } else if (item.card.agg === 'last') {
                        const lastVal = item.history.length > 0 ? (item.history[item.history.length - 1].rawText || item.history[item.history.length - 1].value) : '--';
                        stat = `Last: ${lastVal}`;
                    } else if (item.card.agg === 'diff') {
                        if (item.history.length >= 2) {
                            const diff = Math.round((item.history[item.history.length - 1].value - item.history[item.history.length - 2].value) * 10) / 10;
                            const sign = diff > 0 ? '+' : '';
                            stat = `Δ ${sign}${diff}`;
                        }
                    }

                    legItem.createSpan({ text: `${item.card.label} (${stat}${item.card.unit ? ' ' + item.card.unit : ''})` });
                }

                const groupTier = combineEvidenceTiers(groupItems.map(i => i.evidence.tier));
                const groupLabel = groupTier === "supported" ? "Supported" : (groupTier === "suggestive" ? "Suggestive" : "Insufficient");
                const groupTooltip = groupItems
                    .map(i => `${i.card.label}: ${i.evidence.badgeLabel} (${i.evidence.observedDays}/${i.evidence.expectedDays}d, ${i.evidence.coveragePct}%, max gap ${i.evidence.maxGapDays}d)`)
                    .join("\n");
                const groupBadge = chartHeader.createSpan({
                    cls: `health-evidence-badge health-evidence-tier-${groupTier}`,
                    text: groupLabel
                });
                groupBadge.setAttribute('title', groupTooltip);
                groupBadge.setAttribute('data-evidence-tier', groupTier);
            } else {
                const single = groupItems[0];
                let headerStat = `Avg: ${single.avg}${single.card.unit ? ' ' + single.card.unit : ''}`;
                if (single.card.agg === 'sum') {
                    headerStat = `Total: ${Math.round(single.sum)}${single.card.unit ? ' ' + single.card.unit : ''}`;
                } else if (single.card.agg === 'last') {
                    const lastVal = single.history.length > 0 ? (single.history[single.history.length - 1].rawText || single.history[single.history.length - 1].value) : '--';
                    const lastDate = single.history.length > 0 ? single.history[single.history.length - 1].date : '';
                    headerStat = `Last: ${lastVal}${single.card.unit ? ' ' + single.card.unit : ''}${lastDate ? ' (' + lastDate + ')' : ''}`;
                } else if (single.card.agg === 'diff') {
                    if (single.history.length >= 2) {
                        const diff = Math.round((single.history[single.history.length - 1].value - single.history[single.history.length - 2].value) * 10) / 10;
                        const sign = diff > 0 ? '+' : '';
                        headerStat = `Δ ${sign}${diff}${single.card.unit ? ' ' + single.card.unit : ''}`;
                    }
                }
                const chartMeta = chartHeader.createDiv({ cls: 'health-chart-meta' });
                chartMeta.createSpan({ cls: 'health-chart-avg', text: headerStat });
                const chartBadge = chartMeta.createSpan({
                    cls: `health-evidence-badge health-evidence-tier-${single.evidence.tier}`,
                    text: `${single.evidence.badgeLabel} · ${Math.round(single.evidence.coveragePct)}%`
                });
                chartBadge.setAttribute('title', single.evidence.tooltip);
                chartBadge.setAttribute('data-evidence-tier', single.evidence.tier);
            }

            const seriesList: ChartSeries[] = groupItems.map(item => ({
                key: item.card.key,
                label: item.card.label,
                color: item.card.color,
                unit: item.card.unit,
                data: item.history
            }));

            const hasBar = groupItems.some(item => item.card.chartType === 'bar');
            const svgContainer = chartBox.createDiv();

            let chartMarkup = '';
            if (isGroup) {
                chartMarkup = hasBar
                    ? SvgCharts.renderGroupedBarChart(seriesList, 340, 150)
                    : SvgCharts.renderMultiLineChart(seriesList, 340, 150);
            } else {
                chartMarkup = groupItems[0].card.chartType === 'bar'
                    ? SvgCharts.renderGroupedBarChart(seriesList, 320, 150)
                    : SvgCharts.renderSparklineOrArea(groupItems[0].history, primaryColor, 320, 150);
            }
            this.appendRenderedChartMarkup(svgContainer, chartMarkup);
        }

        if (files.length === 0) {
            wrapper.createDiv({ 
                text: "No daily note data found for the specified date range.", 
                style: "color:var(--text-muted); text-align:center; padding:20px;" 
            });
        }
    }

    private appendRenderedChartMarkup(container: HTMLElement, markup: string): void {
        const trimmed = (markup || "").trim();
        if (!trimmed) return;

        if (typeof DOMParser !== "undefined" && typeof container.appendChild === "function") {
            const isSvg = trimmed.startsWith("<svg");
            const doc = new DOMParser().parseFromString(trimmed, isSvg ? "image/svg+xml" : "text/html");
            const root = isSvg ? doc.documentElement : doc.body.firstElementChild;
            if (root && root.nodeName.toLowerCase() !== "parsererror" && !root.querySelector("parsererror")) {
                const docRef = container.ownerDocument || document;
                container.appendChild(docRef.importNode(root, true));
                return;
            }
        }

        container.createDiv({ cls: "health-chart-svg-markup", text: trimmed });
    }
}
