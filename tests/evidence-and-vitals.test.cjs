const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const ts = require('typescript');

if (!globalThis.window) globalThis.window = globalThis;

function loadTsModule(filePath, mockRequire) {
    const src = fs.readFileSync(filePath, 'utf8');
    const compiled = ts.transpileModule(src, {
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS }
    }).outputText;
    const wrapper = `(function(exports, require, module, __filename, __dirname) {\n${compiled}\n})`;
    const fn = vm.runInThisContext(wrapper);
    const mod = { exports: {} };
    const wrappedRequire = (id) => {
        if (id.startsWith('.')) {
            const resolvedPath = path.resolve(path.dirname(filePath), id.endsWith('.ts') ? id : id + '.ts');
            if (fs.existsSync(resolvedPath)) {
                return loadTsModule(resolvedPath, mockRequire);
            }
        }
        if (mockRequire) {
            const res = mockRequire(id);
            if (res && (Object.keys(res).length > 0 || typeof res === 'function')) return res;
        }
        return {};
    };
    fn(mod.exports, wrappedRequire, mod, filePath, path.dirname(filePath));
    return mod.exports;
}

function createMockElement(tagName = 'div', cls = '') {
    const classes = new Set(cls ? cls.split(/\s+/).filter(Boolean) : []);
    const children = [];
    const attrs = {};
    const style = {};
    const el = {
        tagName,
        classes,
        children,
        attrs,
        style,
        textContent: '',
        innerHTML: '',
        disabled: false,
        selected: false,
        value: '',
        empty: () => { children.length = 0; el.innerHTML = ''; el.textContent = ''; },
        addClass: (c) => classes.add(c),
        removeClass: (c) => classes.delete(c),
        hasClass: (c) => classes.has(c),
        setAttribute: (k, v) => { attrs[k] = v; },
        setAttr: (k, v) => { attrs[k] = v; },
        setText: (t) => { el.textContent = t; },
        appendText: (t) => { el.textContent += t; },
        setCssStyles: (s) => { Object.assign(style, s); },
        addEventListener: () => {},
        removeEventListener: () => {},
        createDiv: (opts = {}) => {
            const child = createMockElement('div', opts.cls || '');
            if (opts.text) child.textContent = opts.text;
            if (opts.style) Object.assign(child.style, opts.style);
            children.push(child);
            return child;
        },
        createEl: (tag, opts = {}) => {
            const child = createMockElement(tag, opts.cls || '');
            if (opts.text) child.textContent = opts.text;
            if (opts.value !== undefined) child.value = opts.value;
            children.push(child);
            return child;
        },
        createSpan: (opts = {}) => {
            const child = createMockElement('span', opts.cls || '');
            if (opts.text) child.textContent = opts.text;
            children.push(child);
            return child;
        },
        querySelector: (selector) => {
            const find = (node) => {
                if (selector.startsWith('.') && node.classes.has(selector.slice(1))) return node;
                for (const c of node.children) {
                    const res = find(c);
                    if (res) return res;
                }
                return null;
            };
            return find(el);
        },
        querySelectorAll: (selector) => {
            const results = [];
            const collect = (node) => {
                if (selector.startsWith('.') && node.classes.has(selector.slice(1))) results.push(node);
                for (const c of node.children) collect(c);
            };
            for (const c of children) collect(c);
            return results;
        }
    };
    return el;
}

test('HC-EVIDENCE-ANALYTICS-20261128 G3: evaluateEvidence computes coverage %, maxGapDays, thirds, and weakest-link tier', () => {
    const { evaluateEvidence, combineEvidenceTiers } = loadTsModule(
        path.join(__dirname, '../src/services/evidence.ts'),
        () => ({})
    );

    // 1. Empty input -> insufficient
    const emptyRes = evaluateEvidence({ observedDates: [] });
    assert.equal(emptyRes.tier, 'insufficient');
    assert.equal(emptyRes.badgeLabel, 'Insufficient');
    assert.equal(emptyRes.coveragePct, 0);
    assert.equal(emptyRes.maxGapDays, 0);
    assert.match(emptyRes.tooltip, /Insufficient confidence/);

    // 2. Full 14-day consecutive coverage -> supported
    const fourteenDays = [];
    for (let d = 1; d <= 14; d++) {
        fourteenDays.push(`2026-11-${String(d).padStart(2, '0')}`);
    }
    const supportedRes = evaluateEvidence({
        observedDates: fourteenDays,
        windowDays: 14,
        referenceEndDate: '2026-11-14'
    });
    assert.equal(supportedRes.tier, 'supported');
    assert.equal(supportedRes.badgeLabel, 'Supported');
    assert.equal(supportedRes.observedDays, 14);
    assert.equal(supportedRes.expectedDays, 14);
    assert.equal(supportedRes.coveragePct, 100);
    assert.equal(supportedRes.maxGapDays, 0);
    assert.deepEqual(supportedRes.thirdCoveragePct, [100, 100, 100]);
    assert.match(supportedRes.tooltip, /14\/14 days \(100%\)/);

    // 3. 7-day perfect window -> suggestive (< 14 observations)
    const sevenDays = ['2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14'];
    const sevenRes = evaluateEvidence({
        observedDates: sevenDays,
        windowDays: 7,
        referenceEndDate: '2026-11-14'
    });
    assert.equal(sevenRes.tier, 'suggestive');
    assert.equal(sevenRes.coveragePct, 100);
    assert.equal(sevenRes.maxGapDays, 0);
    assert.match(sevenRes.tooltip, /Limited sample/);

    // 4. Empty Early third (days 8..21 present, days 1..7 missing in a 21-day window) -> downgraded from supported to suggestive
    const trailingFourteen = [];
    for (let d = 8; d <= 21; d++) {
        trailingFourteen.push(`2026-11-${String(d).padStart(2, '0')}`);
    }
    const unevenRes = evaluateEvidence({
        observedDates: trailingFourteen,
        startDate: '2026-11-01',
        endDate: '2026-11-21'
    });
    assert.equal(unevenRes.observedDays, 14);
    assert.equal(unevenRes.expectedDays, 21);
    assert.equal(unevenRes.coveragePct, 66.7);
    assert.equal(unevenRes.maxGapDays, 7);
    assert.deepEqual(unevenRes.thirdCoveragePct, [0, 100, 100]);
    assert.equal(unevenRes.tier, 'suggestive');
    assert.match(unevenRes.tooltip, /Thirds: 0% \/ 100% \/ 100%/);

    // 5. Large gap (> 7 consecutive missing days) -> insufficient even with 17 observations
    const gappyDates = [];
    for (let d = 1; d <= 25; d++) {
        if (d >= 6 && d <= 13) continue; // 8 missing consecutive days
        gappyDates.push(`2026-11-${String(d).padStart(2, '0')}`);
    }
    const gappyRes = evaluateEvidence({
        observedDates: gappyDates,
        startDate: '2026-11-01',
        endDate: '2026-11-25'
    });
    assert.equal(gappyRes.maxGapDays, 8);
    assert.equal(gappyRes.tier, 'insufficient');
    assert.match(gappyRes.tooltip, /Large missing gap \(8d\)/);

    // 6. excludeWeekends skips Saturday/Sunday so Friday->Monday consecutive weekdays have maxGapDays === 0
    const weekdaysOnly = [
        '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06',
        '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13',
        '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'
    ];
    const weekdayRes = evaluateEvidence({
        observedDates: weekdaysOnly,
        startDate: '2026-11-02',
        endDate: '2026-11-19',
        excludeWeekends: true
    });
    assert.equal(weekdayRes.observedDays, 14);
    assert.equal(weekdayRes.expectedDays, 14);
    assert.equal(weekdayRes.coveragePct, 100);
    assert.equal(weekdayRes.maxGapDays, 0);
    assert.equal(weekdayRes.tier, 'supported');

    assert.equal(combineEvidenceTiers(['supported', 'suggestive']), 'suggestive');
    assert.equal(combineEvidenceTiers(['supported', 'insufficient', 'suggestive']), 'insufficient');
});

test('HC-EVIDENCE-ANALYTICS-20261128 G3: HealthDashboardProcessor renders subtle KPI and chart confidence badges with tooltips', async () => {
    const { FormulaEvaluator } = loadTsModule(path.join(__dirname, '../src/services/FormulaEvaluator.ts'), () => ({}));
    const { SvgCharts } = loadTsModule(path.join(__dirname, '../src/views/SvgCharts.ts'), () => ({}));
    const { HealthDashboardProcessor } = loadTsModule(
        path.join(__dirname, '../src/views/HealthDashboardProcessor.ts'),
        (id) => {
            if (id === 'obsidian') return { App: class {}, TFile: class {}, MarkdownPostProcessorContext: class {} };
            if (id === '../services/FormulaEvaluator') return { FormulaEvaluator };
            if (id === './SvgCharts') return { SvgCharts };
            if (id === '../extractors/activeExtractors') {
                return loadTsModule(path.join(__dirname, '../src/extractors/defaultExtractors.ts'), () => ({}));
            }
            return {};
        }
    );

    const files = [];
    const frontmatters = {};
    for (let d = 1; d <= 14; d++) {
        const ds = `2026-11-${String(d).padStart(2, '0')}`;
        files.push({ basename: ds, path: `02_Journal/01_Daily/${ds}.md` });
        frontmatters[ds] = {
            HRV: 50 + d,
            Sleep_hours: '7:30',
            ...(d >= 11 ? { spo2: 98 } : {}) // only 4 days of spo2 -> insufficient
        };
    }

    const processor = new HealthDashboardProcessor({
        vault: {
            getMarkdownFiles: () => files,
            read: async () => ''
        },
        metadataCache: {
            getFileCache: (f) => ({ frontmatter: frontmatters[f.basename] || {} })
        }
    }, {
        dashboardDateRange: 14,
        dashboardCards: [
            { key: 'HRV', label: 'HRV', color: '#f59e0b', unit: 'ms', chartType: 'line', showTile: true, agg: 'average', chartGroup: 'Recovery' },
            { key: 'Sleep_hours', label: 'Sleep', color: '#10b981', unit: 'hrs', chartType: 'line', showTile: true, agg: 'average', chartGroup: 'Recovery' },
            { key: 'spo2', label: 'SpO2', color: '#0284c7', unit: '%', chartType: 'line', showTile: true, agg: 'average' }
        ]
    }, () => {});

    const el = createMockElement('div');
    await processor.render('days: 14', el);

    const kpiCards = el.querySelectorAll('.health-kpi-card');
    assert.equal(kpiCards.length, 3);

    const hrvBadge = kpiCards[0].querySelector('.health-evidence-badge');
    assert.ok(hrvBadge);
    assert.equal(hrvBadge.attrs['data-evidence-tier'], 'supported');
    assert.equal(hrvBadge.textContent, 'Supported · 14/14d');
    assert.match(hrvBadge.attrs.title, /Max gap: 0d/);

    const spo2Badge = kpiCards[2].querySelector('.health-evidence-badge');
    assert.ok(spo2Badge);
    assert.equal(spo2Badge.attrs['data-evidence-tier'], 'insufficient');
    assert.equal(spo2Badge.textContent, 'Insufficient · 4/14d');
    assert.match(spo2Badge.attrs.title, /Small sample \(4d/);

    const chartBoxes = el.querySelectorAll('.health-chart-box');
    assert.equal(chartBoxes.length, 2);
    const chartBadges = chartBoxes.map(b => b.querySelector('.health-evidence-badge'));
    assert.ok(chartBadges[0] && chartBadges[1]);
    assert.equal(chartBadges[0].attrs['data-evidence-tier'], 'supported'); // Recovery group (HRV + Sleep)
    assert.equal(chartBadges[1].attrs['data-evidence-tier'], 'insufficient'); // SpO2 standalone chart
});

test('HC-EXTRA-METRICS-20261124 G2: optional vitals parsers, scope gating, and Apple Health blood_pressure preservation', async () => {
    const requestedUrls = [];
    const { GoogleHealthService } = loadTsModule(
        path.join(__dirname, '../src/services/GoogleHealthService.ts'),
        id => id === 'obsidian' ? {
            Notice: class {},
            requestUrl: async (req) => {
                requestedUrls.push(String(req.url));
                if (String(req.url).includes('dataTypes/sleep/dataPoints')) {
                    return { status: 200, json: { dataPoints: [{ sleep: { interval: { endTime: '2026-11-24T07:00:00Z' }, summary: { minutesAsleep: 435 } } }] } };
                }
                if (String(req.url).includes('dataTypes/weight/dataPoints')) {
                    return { status: 200, json: { dataPoints: [{ weight: { sampleTime: { civilTime: { date: { year: 2026, month: 11, day: 24 } } }, weightKg: 80 } }] } };
                }
                return { status: 200, json: { dataPoints: [] } };
            }
        } : {}
    );

    // 1. Direct parser unit checks for all 5 vitals
    const parserSvc = new GoogleHealthService({ healthSyncConfig: {} }, {});
    assert.deepEqual(
        parserSvc.parseRestingHeartRatePayload({
            dataPoints: [{ dailyRestingHeartRate: { date: { year: 2026, month: 11, day: 24 }, beatsPerMinute: 55.4 } }]
        }, '2026-11-24'),
        { resting_heart_rate: 55 }
    );
    assert.deepEqual(
        parserSvc.parseOxygenSaturationPayload({
            dataPoints: [
                { oxygenSaturation: { sampleTime: { civilTime: { date: { year: 2026, month: 11, day: 24 } } }, percentage: 97.2 } },
                { oxygenSaturation: { sampleTime: { civilTime: { date: { year: 2026, month: 11, day: 24 } } }, percentage: 98.4 } }
            ]
        }, '2026-11-24'),
        { spo2: 97.8 }
    );
    assert.deepEqual(
        parserSvc.parseRespiratoryRatePayload({
            dataPoints: [{ respiratoryRateSleepSummary: { sampleTime: { civilTime: { date: { year: 2026, month: 11, day: 24 } } }, fullSleepStats: { breathsPerMinute: 15.2 } } }]
        }, '2026-11-24'),
        { respiratory_rate: 15.2 }
    );
    assert.deepEqual(
        parserSvc.parseWeightPayload({
            dataPoints: [{ weight: { sampleTime: { civilTime: { date: { year: 2026, month: 11, day: 24 } } }, weightKg: 80 } }]
        }, '2026-11-24'),
        { weight: 176.4 }
    );
    assert.deepEqual(
        parserSvc.parseBloodPressurePayload({
            dataPoints: [{ bloodPressure: { sampleTime: { civilTime: { date: { year: 2026, month: 11, day: 24 } } }, systolicMmHg: 118, diastolicMmHg: 76 } }]
        }, '2026-11-24'),
        { blood_pressure: '118/76' }
    );

    // 2. Missing optional scopes -> skips optional vitals calls cleanly and preserves default sleep sync
    requestedUrls.length = 0;
    const noOptScopesSvc = new GoogleHealthService({
        requestedScopes: [
            'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
            'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly'
        ],
        healthSyncConfig: {
            sleep: { enabled: true, destination: 'frontmatter', key: 'Sleep_hours' },
            resting_heart_rate: { enabled: true, destination: 'frontmatter', key: 'resting_heart_rate' },
            blood_oxygen: { enabled: true, destination: 'frontmatter', key: 'spo2' },
            respiratory_rate: { enabled: true, destination: 'frontmatter', key: 'respiratory_rate' },
            weight: { enabled: true, destination: 'frontmatter', key: 'weight' }
        }
    }, { getAccessToken: async () => 'tok' });

    const noOptRes = await noOptScopesSvc.fetchDailyHealth(new Date(2026, 10, 24, 12, 0, 0));
    assert.equal(noOptRes.Sleep_hours, '7:15');
    assert.deepEqual(noOptScopesSvc.lastSyncIssues, []);
    for (const dt of ['daily-resting-heart-rate', 'daily-oxygen-saturation', 'daily-respiratory-rate', 'weight']) {
        assert.equal(requestedUrls.some(u => u.includes(dt)), false, `Should skip ${dt} when optional scope is absent`);
    }

    // 3. body_measurements.readonly granted -> fetches weight while still skipping health_metrics_and_measurements.readonly vitals
    requestedUrls.length = 0;
    const bodyOnlySvc = new GoogleHealthService({
        requestedScopes: [
            'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
            'https://www.googleapis.com/auth/googlehealth.body_measurements.readonly'
        ],
        tokens: {
            grantedScopes: [
                'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
                'https://www.googleapis.com/auth/googlehealth.body_measurements.readonly'
            ]
        },
        healthSyncConfig: {
            sleep: { enabled: true, destination: 'frontmatter', key: 'Sleep_hours' },
            resting_heart_rate: { enabled: true, destination: 'frontmatter', key: 'resting_heart_rate' },
            weight: { enabled: true, destination: 'frontmatter', key: 'weight' }
        }
    }, { getAccessToken: async () => 'tok' });

    const bodyRes = await bodyOnlySvc.fetchDailyHealth(new Date(2026, 10, 24, 12, 0, 0));
    assert.equal(bodyRes.Sleep_hours, '7:15');
    assert.equal(bodyRes.weight, 176.4);
    assert.equal(bodyRes.resting_heart_rate, undefined);
    assert.equal(requestedUrls.some(u => u.includes('daily-resting-heart-rate')), false);

    // 4. AppleHealthIngestService preserves "120/80" blood pressure string without truncating to 120
    const { AppleHealthIngestService } = loadTsModule(
        path.join(__dirname, '../src/services/AppleHealthIngestService.ts'),
        id => id === 'obsidian' ? { App: class {}, TFile: class {}, TFolder: class {}, Notice: class {}, normalizePath: p => p } : {}
    );
    const ingest = new AppleHealthIngestService({}, { healthSyncConfig: {} }, {});
    const parsedApple = ingest.parseHealthJson({
        date: '2026-11-24',
        blood_pressure: '118/76',
        oxygen_saturation: 98.2,
        respiratory_rate: 15.4,
        resting_heart_rate: 54
    });
    assert.equal(parsedApple['2026-11-24'].blood_pressure, '118/76');
    assert.equal(parsedApple['2026-11-24'].spo2, 98.2);
    assert.equal(parsedApple['2026-11-24'].respiratory_rate, 15.4);
    assert.equal(parsedApple['2026-11-24'].resting_heart_rate, 54);
});

test('HC-EXTRA-METRICS-20261124 G2: HealthSettingsTab labels cloud-fetched vs frontmatter-only unmapped metrics and updates hint', () => {
    class MockSetting {
        constructor() { this.settingEl = createMockElement('div'); }
        setName() { return this; }
        setDesc() { return this; }
        setClass() { return this; }
        setHeading() { return this; }
        addText() { return this; }
        addTextArea() { return this; }
        addDropdown() { return this; }
        addSlider() { return this; }
        addToggle() { return this; }
        addButton() { return this; }
        addExtraButton() { return this; }
    }

    const { HealthSettingsTab } = loadTsModule(
        path.join(__dirname, '../src/settings/HealthSettingsTab.ts'),
        id => id === 'obsidian' ? {
            App: class {},
            PluginSettingTab: class { constructor(app, plugin) { this.app = app; this.plugin = plugin; } },
            Setting: MockSetting,
            Notice: class {},
            Platform: { isMobileApp: false, isDesktopApp: true }
        } : {}
    );

    const mockPlugin = {
        oauthService: { isConnected: () => false },
        settings: {
            healthSyncConfig: {
                sleep: { enabled: true, destination: 'frontmatter', key: 'Sleep_hours' }
            },
            dashboardCards: [],
            calculatedMetrics: [],
            requestedScopes: ['https://www.googleapis.com/auth/googlehealth.sleep.readonly']
        },
        saveSettings: async () => {},
        setupAutoSync: () => {}
    };

    const tab = new HealthSettingsTab({ vault: { getMarkdownFiles: () => [] } }, mockPlugin);
    const container = createMockElement('div');
    tab.renderBiometricMappingCard(container);

    const selectEl = container.querySelector('.dropdown');
    assert.ok(selectEl);
    const weightOpt = selectEl.children.find(o => o.value === 'weight');
    const bpOpt = selectEl.children.find(o => o.value === 'blood_pressure');
    const spo2Opt = selectEl.children.find(o => o.value === 'blood_oxygen');
    assert.ok(weightOpt && weightOpt.textContent.includes('[Cloud Sync]'));
    assert.ok(spo2Opt && spo2Opt.textContent.includes('[Cloud Sync]'));
    assert.ok(bpOpt && bpOpt.textContent.includes('[Frontmatter Only]'));

    const hintEl = container.querySelector('.health-unmapped-source-hint');
    assert.ok(hintEl);
    assert.match(hintEl.textContent, /Cloud Sync \(Google Health v4\) • \d+ Frontmatter-only/);

    selectEl.value = 'weight';
    selectEl.onchange();
    assert.match(hintEl.textContent, /Cloud-fetched \(weight\)/);
    assert.match(hintEl.textContent, /Enable optional scope/);

    selectEl.value = 'blood_pressure';
    selectEl.onchange();
    assert.match(hintEl.textContent, /Frontmatter-only:/);
});
