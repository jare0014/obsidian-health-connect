import { App, TFile, Notice, normalizePath, moment } from "obsidian";
import { HealthPluginSettings } from "../models/HealthSettings";
import { FormulaEvaluator } from "./FormulaEvaluator";
import { localExtractMetric, localReconcileWorkouts } from "../extractors/activeExtractors";
import { deduplicateWorkouts, splitWorkoutEntries, parseSingleWorkoutEntry, serializeWorkouts, mergeWorkoutLists, isExerciseOrWorkoutTitle } from "./WorkoutDeduplicator";

export class DailyNoteWriter {
    private app: App;
    private settings: HealthPluginSettings;

    constructor(app: App, settings: HealthPluginSettings) {
        this.app = app;
        this.settings = settings;
    }

    public async writeData(dateStr: string, data: Record<string, any>, showNotice: boolean = true, options?: { deferWorkouts?: boolean }): Promise<boolean> {
        try {
            const file = await this.getOrCreateDailyNote(dateStr);
            if (!file) {
                if (showNotice) new Notice(`Failed to locate or create daily note for ${dateStr}.`);
                return false;
            }

            // Evaluate custom calculated metrics configured with writeToNote
            const writebackCalcs = (this.settings.calculatedMetrics || []).filter(m => m.writeToNote && m.formula);
            if (writebackCalcs.length > 0) {
                const cache = this.app.metadataCache.getFileCache(file);
                const evalContext = Object.assign({}, cache?.frontmatter || {}, data);

                // Load previous day's daily note to populate _prev and _yesterday variables
                try {
                    const curDate = new Date(`${dateStr}T12:00:00`);
                    const prevDate = new Date(curDate.getTime() - 86400000);
                    const prevDateStr = `${prevDate.getFullYear()}-${String(prevDate.getMonth() + 1).padStart(2, '0')}-${String(prevDate.getDate()).padStart(2, '0')}`;
                    const prevFile = this.findDailyNoteFile(prevDateStr);
                    if (prevFile) {
                        const prevCache = this.app.metadataCache.getFileCache(prevFile);
                        if (prevCache?.frontmatter) {
                            for (const [pk, pv] of Object.entries(prevCache.frontmatter)) {
                                evalContext[`${pk}_prev`] = pv;
                                evalContext[`${pk}_yesterday`] = pv;
                                evalContext[`last_${pk.toLowerCase()}`] = pv;
                                evalContext[`last_${pk}`] = pv;
                                if (pk.toLowerCase() === "sleep_hours" || pk.toLowerCase() === "sleep") {
                                    evalContext["last_sleep"] = pv;
                                    evalContext["last_sleep_hours"] = pv;
                                }
                            }
                        }
                    }
                } catch (err) {
                    console.warn("[Health Connect] Could not load previous day note for formula writeback:", err);
                }

                // Create rolling window lookback provider for multi-day formulas e.g. rolling_max(jar, 45)
                const lookbackProvider = (key: string, days: number): number[] => {
                    const lowerKey = key.toLowerCase();
                    const dailyFolder = this.resolveDailyNotesFolder();
                    const allFiles = this.app.vault.getMarkdownFiles()
                        .filter(f => (dailyFolder ? (f.path.startsWith(dailyFolder) || f.path.includes(dailyFolder)) : true) && /^\d{4}-\d{2}-\d{2}$/.test(f.basename))
                        .filter(f => f.basename <= dateStr)
                        .sort((a, b) => b.basename.localeCompare(a.basename))
                        .slice(0, days);

                    const values: number[] = [];
                    for (const f of allFiles) {
                        if (f.basename === dateStr && evalContext[key] !== undefined && evalContext[key] !== null && evalContext[key] !== "") {
                            const parsed = typeof evalContext[key] === "number" ? evalContext[key] : parseFloat(String(evalContext[key]).replace(/[^0-9.-]/g, ""));
                            if (!isNaN(parsed)) {
                                values.push(parsed);
                                continue;
                            }
                        }
                        const c = this.app.metadataCache.getFileCache(f);
                        const fm = c?.frontmatter;
                        if (fm) {
                            let val = fm[key];
                            if (val === undefined || val === null || val === "") {
                                for (const k in fm) {
                                    if (k.toLowerCase() === lowerKey) {
                                        val = fm[k];
                                        break;
                                    }
                                }
                            }
                            if (val !== undefined && val !== null && val !== "") {
                                const clean = String(val).replace(/[^0-9.-]/g, "");
                                const num = parseFloat(clean);
                                if (!isNaN(num)) values.push(num);
                            }
                        }
                    }
                    return values;
                };

                for (const calc of writebackCalcs) {
                    const val = FormulaEvaluator.evaluate(calc.formula, evalContext, lookbackProvider);
                    if (val !== null) {
                        data[calc.key] = val;
                    }
                }
            }

            // Resolve mindfulness minutes from data, frontmatter, manual logs, or Focus Log
            const resolvedMindfulness = await this.resolveMindfulnessMinutes(file, data);
            if (resolvedMindfulness && resolvedMindfulness > 0) {
                const mindKey = this.settings.healthSyncConfig?.mindfulness?.key || "mindfulness_minutes";
                data[mindKey] = resolvedMindfulness;
                if (mindKey !== "meditation" && data.meditation !== undefined) {
                    delete data.meditation;
                }
            }

            // Hook: Reconcile workout sessions with local focus timer logs if available
            try {
                if (!options?.deferWorkouts) data = await localReconcileWorkouts(file, data, this.app);
            } catch (reconErr) {
                console.warn("[Health Connect] Workout reconciliation error:", reconErr);
            }

            const currentFm = this.app.metadataCache.getFileCache(file)?.frontmatter;
            const pendingChanges = this.computeFrontmatterUpdates(currentFm, data, options);

            if (pendingChanges.hasChanges) {
                console.debug(`[Obsidian Health Connect] 📝 Updating Daily Note Frontmatter (${dateStr}):`, pendingChanges.updates);
                await this.app.fileManager.processFrontMatter(file, (fm) => {
                    const fmChanges = this.computeFrontmatterUpdates(fm, data, options);
                    for (const [k, nextVal] of Object.entries(fmChanges.updates)) {
                        fm[k] = nextVal;
                    }
                    if (fmChanges.deleteMeditation) {
                        delete fm.meditation;
                    }
                });
            }

            if (showNotice) new Notice(`[Health Connect] Successfully synced health data to ${file.name} 🟢`);
            return true;
        } catch (e) {
            console.error("[Obsidian Health Connect] Failed to write to daily note frontmatter:", e);
            if (showNotice) new Notice(`[Health Connect] Error writing to daily note: ${e}`);
            return false;
        }
    }

    private isFrontmatterValueEqual(existing: any, nextValue: string): boolean {
        if (existing === undefined || existing === null) return false;
        if (typeof existing === "string") return existing === nextValue;
        if (typeof existing === "number" || typeof existing === "boolean") {
            return String(existing) === nextValue;
        }
        return false;
    }

    private computeFrontmatterUpdates(
        existingFm: Record<string, any> | undefined,
        data: Record<string, any>,
        options?: { deferWorkouts?: boolean }
    ): { updates: Record<string, string>; deleteMeditation: boolean; hasChanges: boolean } {
        const updates: Record<string, string> = {};
        const workoutKey = this.settings.healthSyncConfig?.exercise?.key || "workout";

        for (const [k, v] of Object.entries(data)) {
            if (options?.deferWorkouts && k === workoutKey) continue;
            if (v === undefined || v === null || v === "") continue;

            let nextValue = String(v);
            if (k === workoutKey) {
                const existing = existingFm?.[k];
                if (existing && typeof existing === "string" && existing.trim()) {
                    if (existing.trim() === nextValue.trim()) {
                        nextValue = String(v);
                    } else {
                        const localList = splitWorkoutEntries(existing).map(parseSingleWorkoutEntry).filter(w => isExerciseOrWorkoutTitle(w.title));
                        const incomingList = splitWorkoutEntries(nextValue).map(parseSingleWorkoutEntry).filter(w => isExerciseOrWorkoutTitle(w.title));

                        const existingSerialized = serializeWorkouts(localList);
                        const incomingSerialized = serializeWorkouts(incomingList);
                        if (incomingSerialized.includes(existingSerialized)) {
                            nextValue = incomingSerialized;
                        } else if (existingSerialized.includes(incomingSerialized)) {
                            nextValue = existingSerialized;
                        } else {
                            const combined = mergeWorkoutLists(localList, incomingList);
                            nextValue = serializeWorkouts(combined);
                        }
                    }
                }
            }

            if (!this.isFrontmatterValueEqual(existingFm?.[k], nextValue)) {
                updates[k] = nextValue;
            }
        }

        const mindKey = this.settings.healthSyncConfig?.mindfulness?.key || "mindfulness_minutes";
        const deleteMeditation = mindKey === "mindfulness_minutes" && existingFm?.meditation !== undefined;
        const hasChanges = Object.keys(updates).length > 0 || deleteMeditation;

        return { updates, deleteMeditation, hasChanges };
    }

    public async getOrCreateDailyNote(dateStr: string): Promise<TFile | null> {
        let file = this.findDailyNoteFile(dateStr);
        if (file) return file;

        // Auto-create missing daily note in the resolved daily notes folder
        const targetFolder = this.resolveDailyNotesFolder();
        const targetPath = normalizePath(targetFolder ? `${targetFolder}/${dateStr}.md` : `${dateStr}.md`);

        // If file already exists at targetPath, return it directly
        const existing = this.app.vault.getAbstractFileByPath(targetPath);
        if (existing instanceof TFile) return existing;

        // Ensure parent folder exists
        if (targetFolder) {
            const folderExists = this.app.vault.getAbstractFileByPath(normalizePath(targetFolder));
            if (!folderExists) {
                try {
                    await this.app.vault.createFolder(normalizePath(targetFolder));
                } catch (e) {
                    console.warn(`[Health Connect] Could not create folder ${targetFolder}:`, e);
                }
            }
        }

        const initialContent = await this.resolveTemplateContent(dateStr);
        try {
            file = await this.app.vault.create(targetPath, initialContent);
            console.debug(`[Health Connect] ✨ Created new daily note at ${targetPath}`);
            return file;
        } catch (e) {
            console.error(`[Health Connect] Failed to create daily note at ${targetPath}:`, e);
            const retry = this.app.vault.getAbstractFileByPath(targetPath);
            if (retry instanceof TFile) return retry;
            return null;
        }
    }

    public async resolveTemplateContent(dateStr: string): Promise<string> {
        let templatePath = "";

        // 1. Check user explicit setting in plugin
        if (this.settings.dailyNoteTemplate && this.settings.dailyNoteTemplate.trim()) {
            templatePath = this.settings.dailyNoteTemplate.trim();
        }

        // 2. Check Templater folder templates
        try {
            const templater = (this.app as any).plugins?.plugins?.['templater-obsidian'];
            const folderTemplates = templater?.settings?.folder_templates;
            if (Array.isArray(folderTemplates)) {
                const targetFolder = this.resolveDailyNotesFolder();
                const match = folderTemplates.find((ft: any) => ft.folder && targetFolder.startsWith(ft.folder) && ft.template);
                if (match) templatePath = match.template;
            }
        } catch (e) {}

        // 2. Check Journals plugin daily template
        if (!templatePath) {
            try {
                const journals = (this.app as any).plugins?.plugins?.['journals'];
                const dailyTemplates = journals?.settings?.journals?.['Daily Notes']?.templates;
                if (Array.isArray(dailyTemplates) && dailyTemplates.length > 0 && dailyTemplates[0]) {
                    templatePath = dailyTemplates[0];
                }
            } catch (e) {}
        }

        // 3. Check Obsidian built-in Daily Notes template
        if (!templatePath) {
            try {
                const dailyPlugin = (this.app as any).internalPlugins?.plugins?.['daily-notes'];
                if (dailyPlugin?.enabled && dailyPlugin.instance?.options?.template) {
                    templatePath = dailyPlugin.instance.options.template;
                }
            } catch (e) {}
        }

        if (!templatePath) {
            return `---\ndate: ${dateStr}\n---\n\n`;
        }

        // Add .md extension if missing
        if (!templatePath.endsWith(".md")) {
            templatePath += ".md";
        }

        const templateFile = this.app.vault.getAbstractFileByPath(normalizePath(templatePath));
        if (templateFile instanceof TFile) {
            try {
                let content = await this.app.vault.read(templateFile);
                const momentFn = (typeof moment === "function" ? moment : null) || 
                    (typeof window !== "undefined" ? (window as any).moment : null) || 
                    ((globalThis as any).moment || null);
                if (momentFn) {
                    const m = momentFn(dateStr, "YYYY-MM-DD");
                    if (m && m.isValid()) {
                        content = content.replace(/<%\s*tp\.date\.now\(\s*["']([^"']+)["'].*?\s*%>/g, (_match: string, fmt: string) => {
                            try { return m.format(fmt); } catch { return _match; }
                        });
                        content = content.replace(/<%\s*tp\.file\.title.*?\s*%>/g, dateStr);
                    }
                }
                return content;
            } catch (e) {
                console.warn(`[Health Connect] Could not read template file at ${templatePath}:`, e);
            }
        }

        return `---\ndate: ${dateStr}\n---\n\n`;
    }

    public findDailyNoteFile(dateStr: string): TFile | null {
        // 1. Check standard configured path first
        const targetFolder = this.resolveDailyNotesFolder();
        if (targetFolder) {
            const standardPath = normalizePath(`${targetFolder}/${dateStr}.md`);
            const direct = this.app.vault.getAbstractFileByPath(standardPath);
            if (direct instanceof TFile) return direct;
        }

        const files = this.app.vault.getMarkdownFiles();
        // 2. Exact match on basename, preferring folder-nested notes over root
        const matching = files.filter(f => f.basename.trim() === dateStr || f.name.trim() === `${dateStr}.md`);
        if (matching.length > 0) {
            const preferred = matching.find(f => f.path.includes('01_Daily') || f.path.includes('Daily') || f.path.includes('Journal') || f.path.includes('/'));
            return preferred || matching[0];
        }

        // 3. Filename contains dateStr
        const byPath = files.filter(f => f.name.includes(dateStr) || f.path.includes(dateStr));
        if (byPath.length > 0) {
            const preferred = byPath.find(f => f.path.includes('01_Daily') || f.path.includes('Daily') || f.path.includes('Journal'));
            return preferred || byPath[0];
        }

        return null;
    }

    public resolveDailyNotesFolder(): string {
        // 1. User explicit setting in plugin
        if (this.settings.dailyNotesFolder && this.settings.dailyNotesFolder.trim()) {
            return this.settings.dailyNotesFolder.trim();
        }

        // 2. Obsidian built-in Daily Notes core plugin setting
        try {
            const dailyPlugin = (this.app as any).internalPlugins?.plugins?.['daily-notes'];
            if (dailyPlugin?.enabled && dailyPlugin.instance?.options?.folder) {
                return dailyPlugin.instance.options.folder;
            }
        } catch (e) {}

        // 3. Periodic Notes community plugin setting
        try {
            const periodicPlugin = (this.app as any).plugins?.plugins?.['periodic-notes'];
            if (periodicPlugin?.settings?.daily?.folder) {
                return periodicPlugin.settings.daily.folder;
            }
        } catch (e) {}

        // 4. Scan vault for existing YYYY-MM-DD notes and adopt their folder
        const dateFiles = this.app.vault.getMarkdownFiles().filter(f => /^\d{4}-\d{2}-\d{2}$/.test(f.basename.trim()));
        if (dateFiles.length > 0) {
            const parent = dateFiles[0].parent?.path;
            if (parent && parent !== "/") return parent;
        }

        return "";
    }

    public async resolveMindfulnessMinutes(file: TFile, data: Record<string, any>): Promise<number | null> {
        // 1. Check data payload directly (e.g. from Google Health exercise MEDITATE or API)
        if (data.mindfulness_minutes && Number(data.mindfulness_minutes) > 0) {
            return Number(data.mindfulness_minutes);
        }
        if (data.meditation && Number(data.meditation) > 0) {
            return Number(data.meditation);
        }

        // 2. Check frontmatter of existing file (preserve previously synced or user-entered value)
        const cache = this.app.metadataCache.getFileCache(file);
        const fm = cache?.frontmatter;
        if (fm) {
            const fmVal = fm.mindfulness_minutes || fm.mindfulness || fm.meditation || fm.meditation_minutes;
            if (fmVal !== undefined && fmVal !== null && !isNaN(Number(fmVal)) && Number(fmVal) > 0) {
                return Number(fmVal);
            }
        }

        // 3. Check note content for local custom extractors or generic pattern: e.g. "Meditation (20m)"
        try {
            const content = await this.app.vault.read(file);
            const localVal = localExtractMetric(file, "mindfulness_minutes", content, fm);
            if (localVal !== null && localVal !== undefined && Number(localVal) > 0) {
                return Number(localVal);
            }

            const explicitMatch = content.match(/(?:Meditation|Mindfulness)\s*\(\s*(\d+)\s*m/i);
            if (explicitMatch && explicitMatch[1]) {
                return parseInt(explicitMatch[1], 10);
            }
        } catch (e) {
            console.warn("[Health Connect] Could not inspect file content for mindfulness fallback:", e);
        }

        return null;
    }
}
