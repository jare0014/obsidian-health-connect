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
        empty: () => { children.length = 0; el.innerHTML = ''; el.textContent = ''; },
        addClass: (c) => classes.add(c),
        removeClass: (c) => classes.delete(c),
        hasClass: (c) => classes.has(c),
        setAttribute: (k, v) => { attrs[k] = v; },
        setCssStyles: (s) => { Object.assign(style, s); },
        createDiv: (opts = {}) => {
            const child = createMockElement('div', opts.cls || '');
            if (opts.text) child.textContent = opts.text;
            children.push(child);
            return child;
        },
        createEl: (tag, opts = {}) => {
            const child = createMockElement(tag, opts.cls || '');
            if (opts.text) child.textContent = opts.text;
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

test('FoodHydration resolves generic waterMl/hydrationMl presets and category defaults cleanly', () => {
    const {
        HYDRATION_CATEGORY_DEFAULT_ML,
        resolveFoodWaterMl,
        hasNutritionLogAttributes
    } = loadTsModule(path.join(__dirname, '../src/services/FoodHydration.ts'));

    assert.equal(HYDRATION_CATEGORY_DEFAULT_ML, 250);

    // Explicit waterMl and hydrationMl on non-hydration items
    assert.equal(resolveFoodWaterMl({ id: 'iced_coffee', name: 'Iced Coffee', category: 'caffeine', caffeineMg: 120, waterMl: 250 }), 250);
    assert.equal(resolveFoodWaterMl({ id: 'herbal_tea', name: 'Herbal Tea', category: 'caffeine', hydrationMl: 300 }), 300);

    // Preserves zero/undefined for non-hydration presets without water volume
    assert.equal(resolveFoodWaterMl({ id: 'espresso', name: 'Espresso', category: 'caffeine', caffeineMg: 75 }), 0);
    assert.equal(resolveFoodWaterMl({ id: 'iced_coffee', name: 'Iced Coffee', category: 'caffeine', waterMl: 0 }), 0);

    // Pure hydration category falls back to 250 mL when volume is missing or 0
    assert.equal(resolveFoodWaterMl({ id: 'water', name: 'Water', category: 'hydration' }), 250);
    assert.equal(resolveFoodWaterMl({ id: 'water', name: 'Water', category: 'hydration', waterMl: 0 }), 250);
    assert.equal(resolveFoodWaterMl({ id: 'water_cup', name: 'Water (Cup)', category: 'hydration', waterMl: 355 }), 355);

    assert.equal(hasNutritionLogAttributes({ category: 'hydration', waterMl: 355 }), false);
    assert.equal(hasNutritionLogAttributes({ category: 'hydration', waterMl: 355, calories: 25 }), true);
    assert.equal(hasNutritionLogAttributes({ category: 'caffeine', caffeineMg: 75 }), true);
});

test('GoogleHealthService.postFoodOrDrink dual-posts nutrition and optional waterMl hydration generically', async () => {
    const calls = [];
    let failHydration = false;
    const { GoogleHealthService } = loadTsModule(
        path.join(__dirname, '../src/services/GoogleHealthService.ts'),
        id => id === 'obsidian' ? {
            Notice: class {},
            requestUrl: async (req) => {
                const payload = JSON.parse(req.body);
                calls.push({ url: req.url, payload });
                if (failHydration && req.url.includes('hydration-log')) {
                    return { status: 500, statusText: 'Server Error', text: '{"error":{"message":"Hydration failed"}}', json: { error: { message: 'Hydration failed' } } };
                }
                return { status: 201, text: '{}', json: {} };
            }
        } : {}
    );

    const service = new GoogleHealthService({}, { getAccessToken: async () => 'test-token' });
    const when = new Date(2026, 10, 2, 8, 30);

    // 1. Caffeine/nutrition preset with optional waterMl logs both nutrition-log and hydration-log
    const icedCoffee = { id: 'iced_coffee', name: 'Iced Coffee', category: 'caffeine', unit: 'cup', defaultAmount: 1, caffeineMg: 120, calories: 10, waterMl: 236 };
    assert.equal(await service.postFoodOrDrink(icedCoffee, 1, when), true);
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /nutrition-log\/dataPoints$/);
    assert.equal(calls[0].payload.nutritionLog.foodDisplayName, 'Iced Coffee');
    assert.equal(calls[0].payload.nutritionLog.energy.kcal, 10);
    assert.equal(calls[0].payload.nutritionLog.nutrients[0].nutrient, 'CAFFEINE');
    assert.equal(calls[0].payload.nutritionLog.nutrients[0].quantity.grams, 0.12);
    assert.match(calls[1].url, /hydration-log\/dataPoints$/);
    assert.equal(calls[1].payload.hydrationLog.amountConsumed.milliliters, 236);
    assert.equal(calls[1].payload.hydrationLog.interval.endTime, when.toISOString());

    // Round-trip hydration calculation produces 8 fl oz
    const hydParsed = service.parseHydrationPayload({ dataPoints: [calls[1].payload] }, '2026-11-02');
    assert.equal(hydParsed.hydration, 8);

    // 2. Scaling quantity (1.5x -> 354 ml water, 180 mg caffeine)
    calls.length = 0;
    assert.equal(await service.postFoodOrDrink(icedCoffee, 1.5, when), true);
    assert.equal(calls.length, 2);
    assert.ok(Math.abs(calls[0].payload.nutritionLog.nutrients[0].quantity.grams - 0.18) < 1e-9);
    assert.equal(calls[1].payload.hydrationLog.amountConsumed.milliliters, 354);

    // 3. Explicit waterMl: 0 opt-out posts only nutrition-log
    calls.length = 0;
    assert.equal(await service.postFoodOrDrink({ id: 'espresso', name: 'Espresso', category: 'caffeine', caffeineMg: 75, waterMl: 0 }, 1, when), true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /nutrition-log\/dataPoints$/);

    // 4. Pure hydration posts only hydration-log
    calls.length = 0;
    assert.equal(await service.postFoodOrDrink({ id: 'water_cup', name: 'Water (Cup)', category: 'hydration', waterMl: 355 }, 1, when), true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /hydration-log\/dataPoints$/);
    assert.equal(calls[0].payload.hydrationLog.amountConsumed.milliliters, 355);

    // 5. Hydration failure surfaces error and returns false
    calls.length = 0;
    failHydration = true;
    assert.equal(await service.postFoodOrDrink(icedCoffee, 1, when), false);
    assert.equal(service.lastApiError, 'HTTP 500: Hydration failed');
});

test('GoogleHealthApi.postFoodOrDrink dual-posts nutrition and optional waterMl hydration', async () => {
    const calls = [];
    const { GoogleHealthApi } = loadTsModule(
        path.join(__dirname, '../src/services/GoogleHealthApi.ts'),
        id => id === 'obsidian' ? {
            requestUrl: async (req) => {
                calls.push({ url: req.url, payload: JSON.parse(req.body) });
                return { status: 201, text: '{}', json: {} };
            }
        } : {}
    );

    const api = new GoogleHealthApi({ getValidAccessToken: async () => 'test-token' });
    const proteinDrink = { id: 'protein_shake', name: 'Protein Shake', category: 'nutrition', unit: 'bottle', defaultAmount: 1, proteinG: 30, calories: 160, waterMl: 330 };
    assert.equal(await api.postFoodOrDrink(proteinDrink, 1), true);
    assert.equal(calls.length, 2);
    assert.match(calls[0].url, /nutrition-log\/dataPoints$/);
    assert.equal(calls[0].payload.nutritionLog.energy.kcal, 160);
    assert.match(calls[1].url, /hydration-log\/dataPoints$/);
    assert.equal(calls[1].payload.hydrationLog.amountConsumed.milliliters, 330);
});

test('HealthHubModal displays hydration pill for food presets with waterMl', async () => {
    const controls = [];
    const makeControl = () => {
        const control = { inputEl: {}, onChange(fn) { this.change = fn; return this; }, onClick(fn) { this.click = fn; return this; } };
        for (const method of ['setValue', 'addOptions', 'setLimits', 'setDynamicTooltip', 'setButtonText', 'setCta', 'setDisabled']) {
            control[method] = () => control;
        }
        controls.push(control);
        return control;
    };
    class Setting {
        setName() { return this; }
        setDesc() { return this; }
        addText(fn) { fn(makeControl()); return this; }
        addDropdown(fn) { fn(makeControl()); return this; }
        addSlider(fn) { fn(makeControl()); return this; }
        addButton(fn) { fn(makeControl()); return this; }
    }
    const { HealthHubModal } = loadTsModule(path.join(__dirname, '../src/views/HealthHubModal.ts'), id => {
        if (id === 'obsidian') {
            return { Setting, Modal: class { close() {} }, Notice: class {} };
        }
        if (id === '../extractors/activeExtractors') {
            return loadTsModule(path.join(__dirname, '../src/extractors/defaultExtractors.ts'), () => ({}));
        }
        return {};
    });

    const modal = new HealthHubModal({}, {
        settings: {
            foodRegistry: [
                { id: 'iced_coffee', name: 'Iced Coffee', category: 'caffeine', unit: 'cup (12 oz)', defaultAmount: 1, caffeineMg: 120, calories: 10, waterMl: 236 }
            ]
        },
        healthService: { postFoodOrDrink: async () => true },
        syncDateHealth: async () => {}
    });

    const el = createMockElement();
    await modal.renderLogNutrition(el);
    const summaryBox = el.querySelector('.health-food-summary-box');
    assert.ok(summaryBox);
    const pillTexts = summaryBox.children.map(c => c.textContent);
    assert.ok(pillTexts.some(t => t.includes('Hydration: 8 oz (236 ml)')), `Expected hydration pill, got: ${JSON.stringify(pillTexts)}`);
    assert.ok(pillTexts.some(t => t.includes('Caffeine: 120 mg')));
});

test('defaultExtractors stubs remain generic and HealthDashboardProcessor evaluates standard fields and formulas', async () => {
    const defaultExtractors = loadTsModule(path.join(__dirname, '../src/extractors/defaultExtractors.ts'), () => ({}));
    const sampleItems = [{ id: 'espresso', name: 'Espresso' }];
    assert.equal(defaultExtractors.localExtractMetric({ basename: '2026-10-16' }, 'steps', ''), null);
    assert.deepEqual({ ...defaultExtractors.localExtractAllMetrics({ basename: '2026-10-16' }, '') }, {});
    assert.equal(defaultExtractors.localNormalizeFoodRegistry(sampleItems), sampleItems);

    const { FormulaEvaluator } = loadTsModule(path.join(__dirname, '../src/services/FormulaEvaluator.ts'), () => ({}));
    const { SvgCharts } = loadTsModule(path.join(__dirname, '../src/views/SvgCharts.ts'), () => ({}));
    const { HealthDashboardProcessor } = loadTsModule(
        path.join(__dirname, '../src/views/HealthDashboardProcessor.ts'),
        (id) => {
            if (id === 'obsidian') {
                return { App: class {}, TFile: class {}, MarkdownPostProcessorContext: class {} };
            }
            if (id === '../services/FormulaEvaluator') return { FormulaEvaluator };
            if (id === './SvgCharts') return { SvgCharts };
            if (id === '../extractors/activeExtractors') {
                return defaultExtractors;
            }
            return {};
        }
    );

    const files = [
        {
            basename: '2026-10-16',
            path: '02_Journal/01_Daily/2026-10-16.md',
            content: 'steps:: 8000\nactive_minutes:: 35\n'
        },
        {
            basename: '2026-10-17',
            path: '02_Journal/01_Daily/2026-10-17.md',
            content: 'steps:: 10000\nactive_minutes:: 45\n'
        }
    ];

    const settings = {
        dashboardDateRange: 7,
        dashboardCards: [
            { key: 'steps', label: 'Steps', color: '#3b82f6', unit: '', chartType: 'bar', showTile: true, agg: 'sum' },
            { key: 'active_minutes', label: 'Active', color: '#10b981', unit: 'm', chartType: 'bar', showTile: true, agg: 'sum' },
            { key: 'activity_index', label: 'Activity Index', color: '#ec4899', unit: '', chartType: 'line', showTile: true, agg: 'sum' }
        ],
        calculatedMetrics: [
            { key: 'activity_index', label: 'Activity Index', formula: 'steps / 100 + active_minutes' }
        ]
    };

    const processor = new HealthDashboardProcessor({
        vault: {
            getMarkdownFiles: () => files.map(f => ({ basename: f.basename, path: f.path })),
            read: async (file) => files.find(f => f.basename === file.basename)?.content || ''
        },
        metadataCache: {
            getFileCache: () => ({ frontmatter: {} })
        }
    }, settings, () => {});

    const el = createMockElement('div');
    await processor.render('days: 7', el);

    const kpiCards = el.querySelectorAll('.health-kpi-card');
    assert.equal(kpiCards.length, 3);
    assert.equal(kpiCards[0].querySelector('.health-kpi-value').textContent, '10000');
    assert.equal(kpiCards[1].querySelector('.health-kpi-value').textContent, '45');
    assert.equal(kpiCards[2].querySelector('.health-kpi-value').textContent, '145');
});
