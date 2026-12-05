import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extractorDir = path.resolve(__dirname, '..');
const repoDir = path.resolve(extractorDir, '..');

const jsyaml = require(path.join(repoDir, 'yaml-automator', 'js-yaml.min.js'));
const turndownCode = fs.readFileSync(path.join(extractorDir, 'lib', 'turndown.js'), 'utf8');
const TurndownService = vm.runInNewContext(`${turndownCode}\n;TurndownService;`, { console });
globalThis.TurndownService = TurndownService;

const popupExports = require(path.join(extractorDir, 'popup.js'));
const OfflineArchiver = require(path.join(extractorDir, 'offline-archiver.js'));
const {
    CLEAN_HTML_PURIFY_CONFIG,
    MARKDOWN_PURIFY_CONFIG,
    isAllowedUrl,
    createTurndownService,
    installLocatorHelpers,
    extractFullDOM,
    extractAriaSnapshot
} = popupExports;

function makeText(value) {
    return {
        nodeType: 3,
        nodeValue: value,
        data: value,
        textContent: value,
        parentNode: null,
        previousSibling: null,
        nextSibling: null,
        cloneNode() {
            return makeText(this.data);
        }
    };
}

function makeComment(value) {
    return { nodeType: 8, nodeValue: value, parentNode: null, previousSibling: null, nextSibling: null };
}

function relinkChildren(el) {
    const elemChildren = [];
    for (let i = 0; i < el.childNodes.length; i++) {
        const c = el.childNodes[i];
        c.parentNode = el;
        c.previousSibling = i > 0 ? el.childNodes[i - 1] : null;
        c.nextSibling = i < el.childNodes.length - 1 ? el.childNodes[i + 1] : null;
        if (c.nodeType === 1) elemChildren.push(c);
    }
    el.children = elemChildren;
    for (let i = 0; i < elemChildren.length; i++) {
        elemChildren[i].previousElementSibling = i > 0 ? elemChildren[i - 1] : null;
        elemChildren[i].nextElementSibling = i < elemChildren.length - 1 ? elemChildren[i + 1] : null;
    }
}

function makeEl(tag, attrs = {}, children = [], props = {}) {
    const el = {
        nodeType: 1,
        tagName: tag.toUpperCase(),
        nodeName: tag.toUpperCase(),
        attributes: Object.entries(attrs).map(([name, value]) => ({ name, value: String(value) })),
        childNodes: [...children],
        children: [],
        parentNode: null,
        previousSibling: null,
        nextSibling: null,
        previousElementSibling: null,
        nextElementSibling: null,
        id: attrs.id || '',
        type: attrs.type || props.type || '',
        value: props.value !== undefined ? props.value : (attrs.value ?? ''),
        checked: props.checked !== undefined ? props.checked : ('checked' in attrs),
        selected: props.selected !== undefined ? props.selected : ('selected' in attrs),
        open: props.open !== undefined ? props.open : ('open' in attrs),
        width: props.width || 0,
        height: props.height || 0,
        toDataURL: props.toDataURL || null,
        get options() {
            if (props.options) return props.options;
            if (this.tagName === 'SELECT') {
                return this.childNodes.filter(c => c.nodeType === 1 && c.tagName === 'OPTION').map(o => ({
                    value: o.getAttribute('value') || '',
                    text: o.textContent,
                    selected: o.selected
                }));
            }
            return undefined;
        },
        shadowRoot: props.shadowRoot || null,
        content: props.content || null,
        contentDocument: props.contentDocument !== undefined ? props.contentDocument : null,
        className: attrs.class || '',
        hasAttribute(name) {
            return this.attributes.some(a => a.name.toLowerCase() === name.toLowerCase());
        },
        getAttribute(name) {
            const found = this.attributes.find(a => a.name.toLowerCase() === name.toLowerCase());
            return found ? found.value : null;
        },
        removeChild(child) {
            const idx = this.childNodes.indexOf(child);
            if (idx >= 0) {
                this.childNodes.splice(idx, 1);
                child.parentNode = null;
                relinkChildren(this);
            }
            return child;
        },
        querySelectorAll(selector) {
            const matchers = selector.split(',').map(s => {
                const m = s.trim().match(/^([a-z0-9*]+)?(?:\[([a-z0-9_-]+)\])?$/i);
                return { tag: (m?.[1] || '').toLowerCase(), attr: m?.[2] || null };
            });
            const out = [];
            const walk = (n) => {
                for (const c of n.childNodes || []) {
                    if (c.nodeType === 1) {
                        const hit = matchers.some(({ tag, attr }) =>
                            (!tag || tag === '*' || c.tagName.toLowerCase() === tag) && (!attr || c.hasAttribute(attr))
                        );
                        if (hit) out.push(c);
                        walk(c);
                    }
                }
            };
            walk(this);
            return out;
        },
        getElementsByTagName(tagName) {
            return this.querySelectorAll(tagName);
        },
        cloneNode(deep) {
            const clonedChildren = deep ? this.childNodes.map(c => (c.cloneNode ? c.cloneNode(true) : { ...c })) : [];
            return makeEl(
                this.tagName,
                Object.fromEntries(this.attributes.map(a => [a.name, a.value])),
                clonedChildren,
                { value: this.value, type: this.type, checked: this.checked, selected: this.selected }
            );
        },
        get textContent() {
            if (props.textContent !== undefined) return props.textContent;
            return this.childNodes.map(c => (c.nodeType === 3 ? c.nodeValue : (c.textContent || ''))).join('');
        },
        get firstChild() {
            return this.childNodes[0] || null;
        }
    };

    relinkChildren(el);
    return el;
}

test('manifest.json is v3.4.0 with icons, contextMenus, commands, panel.css, and Manual Bundle UI', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(extractorDir, 'manifest.json'), 'utf8'));
    assert.equal(manifest.version, '3.4.0');
    assert.ok(!manifest.permissions.includes('clipboardWrite'));
    assert.deepEqual(manifest.permissions, ['activeTab', 'tabs', 'scripting', 'downloads', 'sidePanel', 'storage', 'contextMenus']);
    assert.deepEqual(manifest.host_permissions, ['<all_urls>']);
    assert.equal(manifest.icons?.['128'], 'icons/icon128.png');
    assert.ok(fs.existsSync(path.join(extractorDir, 'icons', 'icon16.png')));
    assert.ok(fs.existsSync(path.join(extractorDir, 'icons', 'icon48.png')));
    assert.ok(fs.existsSync(path.join(extractorDir, 'icons', 'icon128.png')));
    assert.ok(fs.existsSync(path.join(extractorDir, 'panel.css')));
    assert.ok(manifest.commands?.['open-sidepanel']);
    assert.ok(manifest.commands?.['toggle-picker']);

    const popupHtml = fs.readFileSync(path.join(extractorDir, 'popup.html'), 'utf8');
    assert.ok(popupHtml.includes('href="panel.css"'));
    assert.ok(popupHtml.includes('value="site-crawl"'));
    assert.ok(popupHtml.includes('id="bundlePanel"'));
    assert.ok(popupHtml.includes('id="addBundleViewBtn"'));
    assert.ok(popupHtml.includes('id="exportBundleBtn"'));
    assert.ok(popupHtml.includes('id="auditCard"'));
    assert.ok(popupHtml.includes('id="presetBar"'));
    assert.ok(popupHtml.includes('id="copyYamlFlowBtn"'));
    assert.ok(popupHtml.includes('>v3.4<'));
    assert.ok(popupHtml.includes('id="pageTelemetry"'));
    assert.ok(popupHtml.includes('id="modeGrid"'));
    assert.ok(popupHtml.includes('id="quickPresets"'));
    assert.ok(popupHtml.includes('id="inspectorCard"'));
    assert.ok(popupHtml.includes('id="themeToggleBtn"'));
    assert.ok(popupHtml.includes('id="modeHint"'));
    assert.ok(popupHtml.includes('id="progressTrack"'));

    const sidepanelHtml = fs.readFileSync(path.join(extractorDir, 'sidepanel.html'), 'utf8');
    assert.ok(sidepanelHtml.includes('href="panel.css"'));
    assert.ok(sidepanelHtml.includes('data-ui-context="sidepanel"'));
    assert.ok(sidepanelHtml.includes('id="bundlePanel"'));
    assert.ok(sidepanelHtml.includes('>v3.4<'));
});

test('vendor libs defuddle.js and finder.js expose expected APIs', () => {
    const Defuddle = require(path.join(extractorDir, 'lib', 'defuddle.js'));
    assert.equal(typeof Defuddle, 'function');

    const finderApi = require(path.join(extractorDir, 'lib', 'finder.js'));
    assert.equal(typeof finderApi.finder, 'function');
    assert.equal(typeof finderApi.idName, 'function');
    assert.equal(typeof finderApi.className, 'function');
});

test('isAllowedUrl permits http/https/file and blocks browser/store URLs', () => {
    assert.equal(isAllowedUrl('https://example.com/app'), true);
    assert.equal(isAllowedUrl('http://localhost:3000/test'), true);
    assert.equal(isAllowedUrl('file:///C:/Users/demo.html'), true);
    assert.equal(isAllowedUrl('chrome://extensions'), false);
    assert.equal(isAllowedUrl('edge://settings'), false);
    assert.equal(isAllowedUrl('about:blank'), false);
    assert.equal(isAllowedUrl('chrome-extension://xyz/popup.html'), false);
    assert.equal(isAllowedUrl('devtools://devtools/bundled/inspector.html'), false);
    assert.equal(isAllowedUrl('view-source:https://example.com'), false);
    assert.equal(isAllowedUrl('https://chromewebstore.google.com/detail/abc'), false);
    assert.equal(isAllowedUrl('https://chrome.google.com/webstore/detail/abc'), false);
    assert.equal(isAllowedUrl(''), false);
});

test('extractFullDOM preserves raw-text tags, form states, shadow DOM, templates, iframes, and skips UI', () => {
    const styleNode = makeEl('style', {}, [makeText('.box > * { bg: url("data:image/svg+xml;utf8,<svg></svg>"); }')]);
    const scriptNode = makeEl('script', {}, [makeText('if (a && b < c) { const s = "</script>"; }')]);
    const noscriptNode = makeEl('noscript', {}, [makeText('<iframe src="https://x.test?a=1&b=2"></iframe>')]);

    const opt0 = makeEl('option', { value: '0', selected: '' }, [makeText('Pilih')], { selected: false });
    const opt1 = makeEl('option', { value: '1' }, [makeText('Konsisten')], { selected: true });
    const selectEl = makeEl('select', { name: 'EO19oA6vGx.implementation', value: 'stale' }, [opt0, opt1], { value: '1' });

    const cbChecked = makeEl('input', { type: 'checkbox', name: 'agree', value: 'yes', checked: '' }, [], { checked: true });
    const cbUnchecked = makeEl('input', { type: 'checkbox', name: 'opt', value: 'no', checked: '' }, [], { checked: false });
    const textInput = makeEl('input', { type: 'text', name: 'user', value: 'old' }, [], { value: 'Budi & "Ani"' });
    const textareaEl = makeEl('textarea', { name: 'notes', value: 'stale' }, [makeText('old')], { value: 'A < B & C' });

    const tplEl = makeEl('template', {}, [], {
        content: { childNodes: [makeEl('span', { class: 'tpl-inner' }, [makeText('inside template')])] }
    });

    const shadowHost = makeEl('my-widget', {}, [], {
        shadowRoot: { childNodes: [makeEl('p', {}, [makeText('shadow text')])] }
    });

    const pickerUi = makeEl('div', { 'data-html-extractor-ui': 'true' }, [makeText('Picker Toast')]);
    const xOriginIframe = makeEl('iframe', { src: 'https://cross.example.com' }, [], { contentDocument: null });
    const sameOriginIframe = makeEl('iframe', { src: '/inner.html' }, [], {
        contentDocument: { documentElement: makeEl('html', {}, [makeEl('body', {}, [makeText('frame body')])]) }
    });

    const htmlRoot = makeEl('html', {}, [
        makeEl('head', {}, [styleNode, scriptNode, noscriptNode]),
        makeEl('body', {}, [selectEl, cbChecked, cbUnchecked, textInput, textareaEl, tplEl, shadowHost, pickerUi, xOriginIframe, sameOriginIframe])
    ]);
    const docNode = {
        nodeType: 9,
        childNodes: [{ nodeType: 10 }, htmlRoot]
    };

    const prevDoc = globalThis.document;
    globalThis.document = docNode;
    try {
        const full = extractFullDOM(false);
        assert.ok(full.includes('.box > * { bg: url("data:image/svg+xml;utf8,<svg></svg>"); }'));
        assert.ok(!full.includes('&gt;'));
        assert.ok(full.includes('if (a && b < c) { const s = "<\\/script>"; }'));
        assert.ok(full.includes('<noscript><iframe src="https://x.test?a=1&b=2"></iframe></noscript>'));

        assert.ok(!full.includes('<select name="EO19oA6vGx.implementation" value='));
        assert.ok(full.includes('<option value="0">Pilih</option>'));
        assert.ok(full.includes('<option value="1" selected="selected">Konsisten</option>'));

        assert.ok(full.includes('<input type="checkbox" name="agree" value="yes" checked="checked">'));
        assert.equal(full.includes('checked=""'), false);
        assert.ok(full.includes('<input type="checkbox" name="opt" value="no">'));
        assert.ok(full.includes('<input type="text" name="user" value="Budi &amp; &quot;Ani&quot;">'));
        assert.ok(full.includes('<textarea name="notes">A &lt; B &amp; C</textarea>'));

        assert.ok(full.includes('<template><span class="tpl-inner">inside template</span></template>'));
        assert.ok(full.includes('<my-widget><template shadowrootmode="open"><p>shadow text</p></template></my-widget>'));
        assert.ok(!full.includes('Picker Toast'));
        assert.ok(full.includes('<!-- IFRAME CROSS-ORIGIN OR INACCESSIBLE -->'));
        assert.ok(full.includes('<!-- IFRAME CONTENT START -->'));

        const clean = extractFullDOM(true);
        assert.ok(clean.includes('<div data-extracted-iframe="/inner.html"><html><body>frame body</body></html></div>'));
    } finally {
        globalThis.document = prevDoc;
    }
});

test('Element Picker generates valid YAML locators and :nth-of-type(1) for sibling tags', () => {
    const span1 = makeEl('span', {}, [makeText('First')]);
    const span2 = makeEl('span', {}, [makeText('Second')]);
    const div1 = makeEl('div', {}, [span1]);
    const div2 = makeEl('div', {}, [span2]);
    const tr1 = makeEl('tr', {}, [makeEl('td', {}, [div1, div2])]);
    const tr2 = makeEl('tr', {}, [makeEl('td', {}, [])]);
    const tbody = makeEl('tbody', {}, [tr1, tr2]);
    const table = makeEl('table', {}, [tbody]);

    const headlessBtn = makeEl('button', { id: 'headlessui-popover-button-1' }, [makeText('Menu')]);
    const selectEl = makeEl('select', { name: 'EO19oA6vGx.implementation' }, [
        makeEl('option', { value: '0' }, [makeText('Pilih')]),
        makeEl('option', { value: '5' }, [makeText('Menunjukkan perilaku nyata dan konsisten')])
    ]);
    const body = makeEl('body', {}, [headlessBtn, selectEl, table]);

    const prevDoc = globalThis.document;
    globalThis.document = {
        querySelectorAll(sel) {
            // Simulate selector matching behavior for attribute selectors
            if (sel === 'button[id="headlessui-popover-button-1"]' || sel === '#headlessui-popover-button-1') return [headlessBtn];
            if (sel === 'select[name="EO19oA6vGx.implementation"]') return [selectEl];
            return [];
        },
        evaluate(expr) {
            if (expr.includes('EO19oA6vGx.implementation') || expr.includes('headlessui-popover-button-1')) {
                return { numberValue: 1 };
            }
            return { numberValue: 0 };
        }
    };

    try {
        installLocatorHelpers();
        const { buildLocators, formatYamlLocatorSnippet, getCssSelector } = globalThis.__htmlExtractorUtils;

        const btnLocs = buildLocators(headlessBtn);
        assert.equal(btnLocs.css, '#headlessui-popover-button-1');
        assert.equal(btnLocs.xpath, "//*[@id='headlessui-popover-button-1']");
        const btnYaml = formatYamlLocatorSnippet(headlessBtn, btnLocs);
        const parsedBtn = jsyaml.load(btnYaml);
        assert.equal(parsedBtn.locators[0].CSS, '#headlessui-popover-button-1');
        assert.equal(parsedBtn.locators[1].XPath, "//*[@id='headlessui-popover-button-1']");

        const selLocs = buildLocators(selectEl);
        const selYaml = formatYamlLocatorSnippet(selectEl, selLocs);
        const parsedSel = jsyaml.load(selYaml);
        assert.equal(parsedSel.locators[0].Name, 'EO19oA6vGx.implementation');
        assert.equal(parsedSel.locators[1].CSS, 'select[name="EO19oA6vGx.implementation"]');
        assert.equal(parsedSel.locators[2].XPath, "//select[@name='EO19oA6vGx.implementation']");
        assert.ok(selYaml.includes('# Options: Pilih | Menunjukkan perilaku nyata dan konsisten'));

        const cssForSpan1 = getCssSelector(span1);
        assert.ok(cssForSpan1.includes('tr:nth-of-type(1)'));
        assert.ok(cssForSpan1.includes('div:nth-of-type(1)'));
    } finally {
        globalThis.document = prevDoc;
    }
});

test('Turndown custom rules render GFM tables and form controls accurately', () => {
    const td = createTurndownService();
    const tableNode = makeEl('table', {}, [
        makeEl('thead', {}, [
            makeEl('tr', {}, [
                makeEl('th', {}, [makeText('No')]),
                makeEl('th', {}, [makeText('Aspek')]),
                makeEl('th', {}, [makeText('Penilaian')])
            ])
        ]),
        makeEl('tbody', {}, [
            makeEl('tr', {}, [
                makeEl('td', {}, [makeText('1')]),
                makeEl('td', {}, [makeText('Berorientasi Pelayanan')]),
                makeEl('td', {}, [
                    makeEl('select', { name: 'EO19oA6vGx.implementation' }, [
                        makeEl('option', { value: '0', selected: '' }, [makeText('Pilih')]),
                        makeEl('option', { value: '5' }, [makeText('Konsisten')])
                    ])
                ])
            ]),
            makeEl('tr', {}, [
                makeEl('td', {}, [makeText('2')]),
                makeEl('td', {}, []),
                makeEl('td', {}, [makeEl('button', {}, [makeText('Kirim')])])
            ])
        ])
    ]);

    const wrapper = makeEl('div', {}, [
        tableNode,
        makeEl('select', { name: 'standalone' }, [
            makeEl('option', { value: 'a', selected: '' }, [makeText('Alpha')]),
            makeEl('option', { value: 'b' }, [makeText('Beta')])
        ])
    ]);
    const md = td.turndown(wrapper);
    assert.ok(md.includes('| No | Aspek | Penilaian |'), `Actual md:\n${md}`);
    assert.ok(md.includes('| --- | --- | --- |'), `Actual md:\n${md}`);
    assert.ok(md.includes('[Select name="EO19oA6vGx.implementation" selected="Pilih" \\| options: Pilih; Konsisten]'), `Actual md:\n${md}`);
    assert.ok(md.includes('| 2 |  | [Button: Kirim] |'), `Actual md:\n${md}`);
    assert.ok(md.includes('[Select name="standalone" selected="Alpha" | options: Alpha; Beta]'), `Actual md:\n${md}`);
});

test('getAccessibleName and getVisibleImgAlt skip Next.js aria-hidden img spacers', () => {
    const spacerImg = makeEl('img', { alt: '', 'aria-hidden': 'true', src: 'data:image/svg+xml,' });
    const realImg1 = makeEl('img', { alt: 'Logo Tut Wuri Handayani', src: 'https://example.com/1.png' });
    const realImg2 = makeEl('img', { alt: 'Logo Pengelolaan-Kinerja', src: 'https://example.com/2.png' });
    const linkEl = makeEl('a', { href: '/pengelolaan-kinerja' }, [spacerImg, realImg1, realImg2]);

    const prevDoc = globalThis.document;
    globalThis.document = { querySelectorAll: () => [], evaluate: () => ({ numberValue: 0 }) };
    try {
        installLocatorHelpers();
        const { getAccessibleName, getVisibleImgAlt } = globalThis.__htmlExtractorUtils;
        assert.equal(getVisibleImgAlt(linkEl), 'Logo Tut Wuri Handayani Logo Pengelolaan-Kinerja');
        assert.equal(getAccessibleName(linkEl), 'Logo Tut Wuri Handayani Logo Pengelolaan-Kinerja');
    } finally {
        globalThis.document = prevDoc;
    }
});

test('extractFullDOM captures adoptedStyleSheets, canvas snapshots, and live dialog open state', () => {
    const shadowHost = makeEl('my-card', {}, [], {
        shadowRoot: {
            adoptedStyleSheets: [{ cssRules: [{ cssText: '.card { color: red; }' }] }],
            childNodes: [makeEl('div', { class: 'card' }, [makeText('Shadow Card')])]
        }
    });
    const canvasEl = makeEl('canvas', {}, [], {
        width: 100,
        height: 50,
        toDataURL: () => 'data:image/png;base64,FAKEPNG'
    });
    const openDialog = makeEl('dialog', { id: 'modal-1' }, [makeText('Visible Modal')], { open: true });
    const closedDialog = makeEl('dialog', { id: 'modal-2', open: '' }, [makeText('Closed Modal')], { open: false });

    const htmlRoot = makeEl('html', {}, [
        makeEl('head', {}, []),
        makeEl('body', {}, [shadowHost, canvasEl, openDialog, closedDialog])
    ]);
    const docNode = {
        nodeType: 9,
        adoptedStyleSheets: [{ cssRules: [{ cssText: 'body { margin: 0px; }' }] }],
        childNodes: [{ nodeType: 10 }, htmlRoot]
    };

    const prevDoc = globalThis.document;
    globalThis.document = docNode;
    try {
        const full = extractFullDOM(false);
        assert.ok(full.includes('<style data-adopted-stylesheet="true">.card { color: red; }</style>'));
        assert.ok(full.includes('<style data-adopted-stylesheet="true">body { margin: 0px; }</style>'));
        assert.ok(full.includes('<canvas data-canvas-snapshot="data:image/png;base64,FAKEPNG"></canvas>'));
        assert.ok(full.includes('<dialog id="modal-1" open="open">Visible Modal</dialog>'));
        assert.ok(full.includes('<dialog id="modal-2">Closed Modal</dialog>'));

        const clean = extractFullDOM(true);
        assert.ok(!clean.includes('data-adopted-stylesheet'));
        assert.ok(!clean.includes('data-canvas-snapshot'));
    } finally {
        globalThis.document = prevDoc;
    }
});

test('extractAriaSnapshot generates valid YAML accessibility tree with refs and locators', () => {
    const h1 = makeEl('h1', {}, [makeText('Perilaku Kerja')]);
    const cb = makeEl('input', { type: 'checkbox', name: 'cheese', 'aria-label': 'Extra Cheese' }, [], { checked: true });
    const sel = makeEl('select', { name: 'EO19oA6vGx.implementation', 'aria-label': 'Perwujudan' }, [
        makeEl('option', { value: '0' }, [makeText('Pilih')], { selected: false }),
        makeEl('option', { value: '5' }, [makeText('Konsisten')], { selected: true })
    ]);
    const btn = makeEl('button', {}, [makeText('Kirim')]);
    const main = makeEl('main', {}, [h1, makeEl('form', {}, [cb, sel, btn])]);
    const body = makeEl('body', {}, [main]);

    const prevDoc = globalThis.document;
    const prevLoc = globalThis.location;
    globalThis.location = { href: 'https://example.test/form' };
    globalThis.document = {
        title: 'Demo Form',
        body,
        documentElement: body,
        querySelectorAll(selStr) {
            if (selStr === 'input[name="cheese"]') return [cb];
            if (selStr === 'select[name="EO19oA6vGx.implementation"]') return [sel];
            return [];
        },
        evaluate(xp) {
            if (xp.includes('cheese') || xp.includes('EO19oA6vGx.implementation')) return { numberValue: 1 };
            return { numberValue: 0 };
        }
    };

    try {
        installLocatorHelpers();
        const snap = extractAriaSnapshot();
        assert.equal(snap.refCount, 3);
        assert.ok(snap.yaml.includes('- heading "Perilaku Kerja" [level=1]'));
        assert.ok(snap.yaml.includes('- checkbox "Extra Cheese" [ref=e1] [name="cheese"] [checked]'));
        assert.ok(snap.yaml.includes('- combobox "Perwujudan" [ref=e2] [name="EO19oA6vGx.implementation"] [value="Konsisten"] [options="Pilih; Konsisten"]'));
        assert.ok(snap.yaml.includes('- button "Kirim" [ref=e3]'));

        const parsed = jsyaml.load(snap.yaml);
        assert.ok(Array.isArray(parsed.snapshot));
        assert.equal(parsed.refs.e1.name, 'cheese');
        assert.equal(parsed.refs.e2.css, 'select[name="EO19oA6vGx.implementation"]');
        assert.ok(parsed.refs.e3.css);
        assert.ok(parsed.refs.e3.xpath);
    } finally {
        globalThis.document = prevDoc;
        globalThis.location = prevLoc;
    }
});

test('OfflineArchiver resolveUrl, guessMimeFromUrl, and inlineCssResources handle relative imports & dedup', async () => {
    const { resolveUrl, guessMimeFromUrl, inlineCssResources } = OfflineArchiver;
    assert.equal(resolveUrl('../fonts/a.woff2', 'https://cdn.example.com/css/app.css'), 'https://cdn.example.com/fonts/a.woff2');
    assert.equal(resolveUrl('data:image/png;base64,abc', 'https://example.com'), null);
    assert.equal(resolveUrl('#anchor', 'https://example.com'), null);
    assert.equal(resolveUrl('javascript:void(0)', 'https://example.com'), null);

    assert.equal(guessMimeFromUrl('https://cdn.example.com/a.woff2?v=1'), 'font/woff2');
    assert.equal(guessMimeFromUrl('https://cdn.example.com/logo.svg#icon'), 'image/svg+xml');
    assert.equal(guessMimeFromUrl('https://cdn.example.com/pic.png'), 'image/png');

    const seen = new Map();
    const fetchFn = async (url) => {
        seen.set(url, (seen.get(url) || 0) + 1);
        if (url === 'https://cdn.example.com/css/imported.css') {
            return {
                ok: true,
                text: async () => "@font-face { src: url('../fonts/a.woff2'); }"
            };
        }
        if (url === 'https://cdn.example.com/fonts/a.woff2') {
            return {
                ok: true,
                headers: { get: () => 'application/octet-stream' },
                arrayBuffer: async () => new Uint8Array([1, 2, 3, 4]).buffer
            };
        }
        if (url === 'https://cdn.example.com/img/bg.png') {
            return {
                ok: true,
                headers: { get: () => 'image/png' },
                arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer
            };
        }
        return { ok: false, status: 404 };
    };

    const css = `@import "imported.css"; .a { background: url(../img/bg.png); } .b { background: url('../img/bg.png'); }`;
    const fakeCtx = {
        stats: { stylesheets: 0, assetsInlined: 0, assetsFailed: 0 },
        fetchText: async (u) => (await fetchFn(u)).text(),
        fetchDataUrl: async (u) => {
            const r = await fetchFn(u);
            if (!r.ok) return null;
            const b64 = Buffer.from(await r.arrayBuffer()).toString('base64');
            return `data:${guessMimeFromUrl(u)};base64,${b64}`;
        }
    };
    const inlined = await inlineCssResources(css, 'https://cdn.example.com/css/main.css', fakeCtx);
    assert.ok(inlined.includes('url("data:font/woff2;base64,'));
    assert.ok(inlined.includes('url("data:image/png;base64,'));
    assert.ok(!inlined.includes('@import'));
    assert.equal(seen.get('https://cdn.example.com/img/bg.png'), 1);
});

test('background.js handleFetchAsset and persistent job state work cleanly', async () => {
    const bg = require(path.join(extractorDir, 'background.js'));
    const mockFetch = async (url) => {
        if (url === 'https://example.com/style.css') {
            return {
                ok: true,
                headers: { get: () => 'text/css; charset=utf-8' },
                text: async () => 'body { color: red; }'
            };
        }
        if (url === 'https://example.com/logo.png') {
            return {
                ok: true,
                headers: { get: () => 'image/png' },
                arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer
            };
        }
        return { ok: false, status: 404 };
    };

    const cssRes = await bg.handleFetchAsset({ url: 'https://example.com/style.css', responseType: 'text' }, mockFetch);
    assert.equal(cssRes.ok, true);
    assert.equal(cssRes.data, 'body { color: red; }');

    const imgRes = await bg.handleFetchAsset({ url: 'https://example.com/logo.png', responseType: 'dataUrl' }, mockFetch);
    assert.equal(imgRes.ok, true);
    assert.ok(imgRes.data.startsWith('data:image/png;base64,'));

    const saved = await bg.saveJobState({ status: 'success', mode: 'offline-html', message: 'Saved test.html' });
    assert.equal(saved.status, 'success');
    const loaded = await bg.getJobState();
    assert.equal(loaded.message, 'Saved test.html');
});


test('OfflineArchiver v2.5: pickBestSrcsetUrl, unicode-range font pruning, and iframe placeholder', () => {
    const { pickBestSrcsetUrl, parseUnicodeRanges, pruneUnusedFontFaces, buildOfflineIframePlaceholder, buildOfflineInteractiveShim } = OfflineArchiver;

    assert.equal(
        pickBestSrcsetUrl('thumb-320.jpg 320w, hero-1280.jpg 1280w, med-640.jpg 640w', 'https://example.com/page/'),
        'https://example.com/page/hero-1280.jpg'
    );
    assert.equal(
        pickBestSrcsetUrl('icon-1x.png 1x, icon-2x.png 2x', 'https://example.com/'),
        'https://example.com/icon-2x.png'
    );

    const ranges = parseUnicodeRanges('U+0000-00FF, U+0131, U+04??');
    assert.deepEqual(ranges, [[0x0000, 0x00FF], [0x0131, 0x0131], [0x0400, 0x04FF]]);

    const sampleCss = `
        @font-face { font-family: 'Test'; src: url(cyrillic.woff2); unicode-range: U+0400-04FF; }
        @font-face { font-family: 'Test'; src: url(latin.woff2); unicode-range: U+0000-00FF; }
    `;
    const latinCodepoints = new Set([...'Hello SMPN 43 Bandung!'].map(c => c.codePointAt(0)));
    const stats = { fontsPruned: 0 };
    const pruned = pruneUnusedFontFaces(sampleCss, latinCodepoints, stats);
    assert.equal(stats.fontsPruned, 1);
    assert.ok(!pruned.includes('cyrillic.woff2'));
    assert.ok(pruned.includes('latin.woff2'));

    const placeholder = buildOfflineIframePlaceholder('https://maps.google.com/maps?q=Bandung&output=embed');
    assert.ok(placeholder.includes('maps.google.com'));
    assert.ok(placeholder.includes('Offline Archive Placeholder'));

    const shim = buildOfflineInteractiveShim();
    assert.ok(shim.includes('data-tab'));
    assert.ok(shim.includes('data-filter'));
    assert.ok(shim.includes('data-poster'));
});

test('background.js handleFetchAsset retries with credentials: omit on CORS failure and enforces maxBytes', async () => {
    const bg = require(path.join(extractorDir, 'background.js'));
    const calls = [];
    const mockFetch = async (url, opts) => {
        calls.push(opts?.credentials);
        if (opts?.credentials === 'include') {
            throw new Error('CORS blocked credentialed request');
        }
        return {
            ok: true,
            headers: { get: (k) => k === 'content-type' ? 'text/css' : '20' },
            text: async () => 'body { color: blue; }'
        };
    };

    const res = await bg.handleFetchAsset({ url: 'https://cdn.example.com/a.css', responseType: 'text' }, mockFetch);
    assert.equal(res.ok, true);
    assert.equal(res.data, 'body { color: blue; }');
    assert.deepEqual(calls, ['include', 'omit']);

    const tooBig = await bg.handleFetchAsset({
        url: 'https://cdn.example.com/huge.png',
        responseType: 'dataUrl',
        maxBytes: 10
    }, async () => ({
        ok: true,
        headers: { get: (k) => k === 'content-length' ? '999999' : 'image/png' },
        arrayBuffer: async () => new Uint8Array(100).buffer
    }));
    assert.equal(tooBig.ok, false);
    assert.ok(tooBig.error.includes('exceeds max size'));
});

test('extractFullDOM captures responsive img currentSrc and same-origin iframe data-oa-srcdoc', () => {
    const respImg = makeEl('img', { src: '/small.jpg', srcset: '/small.jpg 320w, /large.jpg 1280w' }, [], {});
    respImg.complete = true;
    respImg.naturalWidth = 1280;
    respImg.currentSrc = 'https://example.com/large.jpg';

    const sameOriginIframe = makeEl('iframe', { src: '/frame.html' }, [], {
        contentDocument: { documentElement: makeEl('html', {}, [makeEl('body', {}, [makeText('inner frame')])]) }
    });

    const htmlRoot = makeEl('html', {}, [makeEl('body', {}, [respImg, sameOriginIframe])]);
    const docNode = { nodeType: 9, childNodes: [{ nodeType: 10 }, htmlRoot] };

    const prevDoc = globalThis.document;
    globalThis.document = docNode;
    try {
        const full = extractFullDOM(false);
        assert.ok(full.includes('data-oa-current-src="https://example.com/large.jpg"'));
        assert.ok(full.includes('data-oa-srcdoc="'));
        assert.ok(full.includes('inner frame'));
    } finally {
        globalThis.document = prevDoc;
    }
});


test('SiteCrawler URL normalization, local filename mapping, link discovery, and link rewriting', () => {
    const SiteCrawler = require(path.join(extractorDir, 'site-crawler.js'));
    const startUrl = 'https://smpn43bandung.netlify.app/';
    const origin = 'https://smpn43bandung.netlify.app';

    assert.equal(SiteCrawler.normalizeRouteUrl('/visi_misi/', startUrl, origin), 'https://smpn43bandung.netlify.app/visi_misi');
    assert.equal(SiteCrawler.normalizeRouteUrl('/prestasi#highlight', startUrl, origin), 'https://smpn43bandung.netlify.app/prestasi');
    assert.equal(SiteCrawler.normalizeRouteUrl('https://google.com/', startUrl, origin), null);
    assert.equal(SiteCrawler.normalizeRouteUrl('/assets/logo.png', startUrl, origin), null);

    const used = new Set();
    assert.equal(SiteCrawler.urlToLocalFilename('https://smpn43bandung.netlify.app/', startUrl, used), 'index.html');
    assert.equal(SiteCrawler.urlToLocalFilename('https://smpn43bandung.netlify.app/visi_misi', startUrl, used), 'visi_misi.html');
    assert.equal(SiteCrawler.urlToLocalFilename('https://smpn43bandung.netlify.app/blog/berita-1', startUrl, used), 'blog__berita-1.html');

    const custom = SiteCrawler.parseCustomRoutes('/\n/visi_misi\nhttps://other.test/skip\n/prestasi', startUrl);
    assert.deepEqual(custom, [
        'https://smpn43bandung.netlify.app/',
        'https://smpn43bandung.netlify.app/visi_misi',
        'https://smpn43bandung.netlify.app/prestasi'
    ]);

    const html = '<nav><a href="/">Home</a><a href="/visi_misi">Visi</a><a href="/prestasi#top">Prestasi</a><a href="https://maps.google.com">Maps</a><a href="/doc.pdf">PDF</a></nav>';
    const links = SiteCrawler.extractInternalLinksFromHtml(html, startUrl, origin);
    assert.deepEqual(links, [
        'https://smpn43bandung.netlify.app/',
        'https://smpn43bandung.netlify.app/visi_misi',
        'https://smpn43bandung.netlify.app/prestasi'
    ]);

    const routeMap = new Map([
        ['https://smpn43bandung.netlify.app/', 'index.html'],
        ['https://smpn43bandung.netlify.app/visi_misi', 'visi_misi.html'],
        ['https://smpn43bandung.netlify.app/prestasi', 'prestasi.html']
    ]);
    const rewritten = SiteCrawler.rewriteInternalLinks(html, routeMap, startUrl);
    assert.ok(rewritten.includes('href="index.html"'));
    assert.ok(rewritten.includes('href="visi_misi.html"'));
    assert.ok(rewritten.includes('href="prestasi.html#top"'));
    assert.ok(rewritten.includes('href="https://maps.google.com"'));
});

test('SiteCrawler.crawlSite crawls discovered routes, rewrites local links, builds valid ZIP, and respects abort', async () => {
    const SiteCrawler = require(path.join(extractorDir, 'site-crawler.js'));
    const ZipWriter = require(path.join(extractorDir, 'lib', 'zip-writer.js'));

    const mockPages = {
        'https://site.test/': '<!DOCTYPE html><html><body><h1>Home</h1><a href="/about">About</a><a href="/contact#form">Contact</a></body></html>',
        'https://site.test/about': '<!DOCTYPE html><html><body><h1>About</h1><a href="/">Back Home</a></body></html>',
        'https://site.test/contact': '<!DOCTYPE html><html><body><h1>Contact</h1><a href="/about">About</a></body></html>'
    };

    const seenCaches = new Set();
    const res = await SiteCrawler.crawlSite({
        startUrl: 'https://site.test/',
        capturePageDom: async (url) => mockPages[url],
        archiveHtml: async (rawHtml, _url, opts) => {
            seenCaches.add(opts.sharedCaches);
            return { html: rawHtml, stats: { stylesheets: 1, assetsInlined: 2, assetsFailed: 0, fontsPruned: 3, iframesNeutralized: 1 } };
        },
        zipWriter: ZipWriter,
        options: { maxPages: 5, maxDepth: 1 }
    });

    assert.equal(seenCaches.size, 1, 'All crawled pages should share a single asset cache instance');
    assert.equal(res.report.pagesCrawled, 3);
    assert.equal(res.report.pagesFailed, 0);
    assert.equal(res.report.totalFontsPruned, 9);
    assert.equal(res.routeMap.get('https://site.test/'), 'index.html');
    assert.equal(res.routeMap.get('https://site.test/about'), 'about.html');
    assert.equal(res.routeMap.get('https://site.test/contact'), 'contact.html');
    assert.ok(res.zipBytes instanceof Uint8Array);
    assert.equal(res.zipBytes[0], 0x50); // 'P'
    assert.equal(res.zipBytes[1], 0x4B); // 'K'

    // Verify abort signal cancels cleanly
    const ac = new AbortController();
    ac.abort();
    await assert.rejects(
        () => SiteCrawler.crawlSite({
            startUrl: 'https://site.test/',
            capturePageDom: async (url) => mockPages[url],
            archiveHtml: async (rawHtml) => ({ html: rawHtml, stats: {} }),
            zipWriter: ZipWriter,
            signal: ac.signal
        }),
        /cancelled/i
    );
});


test('v2.7.0 Interactive State & Popup Harvester: safe trigger filtering, popup capture, and offline shim replay', async () => {
    const { probeInteractiveStates } = popupExports;
    const shim = OfflineArchiver.buildOfflineInteractiveShim();
    assert.ok(shim.includes('initCapturedPopups'));
    assert.ok(shim.includes('data-oa-trigger-id'));
    assert.ok(shim.includes('data-oa-captured-popup'));

    // Build a minimal DOM mock with 1 safe popup trigger, 1 destructive button ("Hapus"), and 1 external link
    const appendedTemplates = [];
    const popups = [];
    const safeBtn = makeEl('button', { 'aria-haspopup': 'dialog', 'aria-label': 'Lihat Detail' }, [makeText('Detail')]);
    safeBtn.setAttribute = (k, v) => { safeBtn.attributes.push({ name: k, value: String(v) }); };
    safeBtn.click = () => {
        popups.push({
            outerHTML: '<div role="dialog"><h3>Popup Detail</h3><img src="assets/poster.jpg"></div>',
            querySelector: () => null
        });
    };

    const dangerBtn = makeEl('button', { 'aria-haspopup': 'dialog' }, [makeText('Hapus Akun')]);
    let dangerClicked = false;
    dangerBtn.click = () => { dangerClicked = true; };

    const extLink = makeEl('a', { href: 'https://external.test', 'aria-expanded': 'false' }, [makeText('External')]);
    let extClicked = false;
    extLink.click = () => { extClicked = true; };

    const prevDoc = globalThis.document;
    globalThis.document = {
        body: {
            appendChild(node) { appendedTemplates.push(node); }
        },
        querySelectorAll(sel) {
            if (sel.includes('aria-haspopup')) return [safeBtn, dangerBtn, extLink];
            if (sel.includes('role="dialog"')) return [...popups];
            return [];
        },
        getElementById: () => null,
        createElement(tag) {
            const attrs = {};
            return {
                tagName: tag.toUpperCase(),
                attrs,
                innerHTML: '',
                setAttribute(k, v) { attrs[k] = String(v); }
            };
        },
        dispatchEvent() {}
    };

    try {
        const res = await probeInteractiveStates({ maxInteractions: 10, settleMs: 50 });
        assert.equal(dangerClicked, false, 'Destructive button must NEVER be clicked');
        assert.equal(extClicked, false, 'External navigation link must NEVER be clicked');
        assert.equal(res.triggersProbed, 1);
        assert.equal(res.capturedCount, 1);
        assert.equal(appendedTemplates.length, 1);
        assert.equal(appendedTemplates[0].attrs['data-oa-trigger-kind'], 'popup');
        assert.ok(appendedTemplates[0].innerHTML.includes('Popup Detail'));
    } finally {
        globalThis.document = prevDoc;
    }
});

test('v3.4.0 Re:Play parity: inline Re:Play Pairing bar (no window.prompt), Accessibility drawer & zero emojis', () => {
    const popupHtml = fs.readFileSync(path.join(extractorDir, 'popup.html'), 'utf8');
    const popupJs = fs.readFileSync(path.join(extractorDir, 'popup.js'), 'utf8');
    const panelCss = fs.readFileSync(path.join(extractorDir, 'panel.css'), 'utf8');
    assert.equal(popupJs.includes('window.prompt'), false, 'popup.js must NOT use window.prompt in Side Panel');
    assert.ok(popupHtml.includes('id="replayPairBar"') && popupHtml.includes('id="a11yDrawer"'), 'Inline pairing bar and A11y drawer must exist');
    assert.ok(panelCss.includes('body[data-contrast="high"]') && panelCss.includes('body[data-motion="reduced"]'), 'CSS must support high contrast & reduced motion');
    const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u;
    assert.equal(emojiRe.test(popupHtml) || emojiRe.test(popupJs), false, 'Zero emojis allowed in Re:Collector UI');
});
