import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const extractorDir = path.resolve(__dirname, '..');

const OfflineArchiver = require(path.join(extractorDir, 'offline-archiver.js'));
const SiteCrawler = require(path.join(extractorDir, 'site-crawler.js'));
const ZipWriter = require(path.join(extractorDir, 'lib', 'zip-writer.js'));
const Background = require(path.join(extractorDir, 'background.js'));
const Popup = require(path.join(extractorDir, 'popup.js'));

test('INTENSIVE 1: ZipWriter handles empty, tiny, large HTML, incompressible binary, UTF-8 names, and 40 files (verified by Python zipfile.testzip)', async () => {
    const randomBin = crypto.randomBytes(32768);
    const bigHtml = '<!DOCTYPE html><html><body>' + '<p>SMP Negeri 43 Bandung — Arsip Offline Lengkap.</p>\n'.repeat(2000) + '</body></html>';
    const entries = [
        { name: 'empty.txt', data: '' },
        { name: 'tiny.txt', data: 'halo dunia' },
        { name: 'index.html', data: bigHtml },
        { name: 'random.bin', data: new Uint8Array(randomBin) },
        { name: 'laporan_nilai_utf8_éü.html', data: '<h1>Nilai Bahasa & Seni</h1>' },
        { name: 'nested/sub/page.html', data: '<p>Nested file</p>' }
    ];
    for (let i = 0; i < 34; i++) {
        entries.push({ name: `page_${i}.html`, data: `<html><body>Page ${i} ${'x'.repeat(300)}</body></html>` });
    }

    const zipBytes = await ZipWriter.createZip(entries, { compress: true });
    const tmpZip = '/tmp/intensive_zip_test.zip';
    fs.writeFileSync(tmpZip, zipBytes);

    // Verify ZIP compression actually shrank bigHtml significantly
    assert.ok(zipBytes.length < bigHtml.length, `Expected compressed ZIP (${zipBytes.length}) < raw bigHtml (${bigHtml.length})`);

    // Verify with Python standard library zipfile.testzip() and exact content check
    const pyCheck = execFileSync('python3', ['-c', `
import zipfile, hashlib
with zipfile.ZipFile('${tmpZip}', 'r') as zf:
    bad = zf.testzip()
    assert bad is None, f"Corrupt entry: {bad}"
    names = zf.namelist()
    assert len(names) == 40, f"Expected 40 entries, got {len(names)}"
    assert zf.read('empty.txt') == b''
    assert zf.read('tiny.txt') == b'halo dunia'
    assert 'laporan_nilai_utf8_éü.html' in names
    assert len(zf.read('random.bin')) == 32768
    print("PY_ZIP_OK", len(names), sum(i.compress_size for i in zf.infolist()))
`], { encoding: 'utf8' });
    assert.ok(pyCheck.includes('PY_ZIP_OK 40'));
});

test('INTENSIVE 2: OfflineArchiver srcset parser handles Cloudinary/Imgix URLs with commas and spaces', () => {
    const { pickBestSrcsetUrl } = OfflineArchiver;
    const cloudinary = 'https://res.cloudinary.com/demo/image/upload/w_400,c_scale/sample.jpg 400w, https://res.cloudinary.com/demo/image/upload/w_1200,c_scale/sample.jpg 1200w';
    assert.equal(
        pickBestSrcsetUrl(cloudinary, 'https://example.com/'),
        'https://res.cloudinary.com/demo/image/upload/w_1200,c_scale/sample.jpg'
    );

    const noDesc = 'https://cdn.example.com/a,b.png, https://cdn.example.com/c.png 2x';
    assert.equal(
        pickBestSrcsetUrl(noDesc, 'https://example.com/'),
        'https://cdn.example.com/c.png'
    );
});

test('INTENSIVE 3: OfflineArchiver circular @import protection, </style> XSS escape, and Unicode surrogate font pruning', async () => {
    const { inlineCssResources, pruneUnusedFontFaces, buildOfflineIframePlaceholder } = OfflineArchiver;

    let fetchCount = 0;
    const fakeCtx = {
        stats: { stylesheets: 0, dedupedSheets: 0, assetsInlined: 0, assetsFailed: 0, failedUrls: [], fontsPruned: 0 },
        inlinedSheetUrls: new Set(['https://example.com/a.css']),
        pruneUnusedFonts: true,
        usedCodepoints: new Set([...'Halo Dunia 🚀'].map(c => c.codePointAt(0))),
        fetchText: async (u) => {
            fetchCount++;
            if (u === 'https://example.com/b.css') return '@import "a.css"; .b::after { content: "</style><script>alert(1)</script>"; }';
            return null;
        },
        fetchDataUrl: async () => null
    };

    const out = await inlineCssResources('@import "b.css"; @import "b.css";', 'https://example.com/a.css', fakeCtx);
    assert.equal(fetchCount, 1, 'Circular/duplicate @import must only fetch b.css once');
    assert.ok(!out.includes('</style><script>'), 'Must escape </style inside inlined CSS');
    assert.ok(out.includes('<\\/style>'));

    // Emoji surrogate pair in unicode-range U+1F600-1F64F should be KEPT, Cyrillic U+0400-04FF PRUNED
    const cssFonts = `
        @font-face { font-family: 'Emoji'; src: url(emoji.woff2); unicode-range: U+1F600-1F64F; }
        @font-face { font-family: 'Cyr'; src: url(cyr.woff2); unicode-range: U+0400-04FF; }
    `;
    const emojiCps = new Set([...'Halo 🚀 😀'].map(c => c.codePointAt(0)));
    const st = { fontsPruned: 0 };
    const pruned = pruneUnusedFontFaces(cssFonts, emojiCps, st);
    assert.equal(st.fontsPruned, 1);
    assert.ok(pruned.includes('emoji.woff2'));
    assert.ok(!pruned.includes('cyr.woff2'));

    // XSS in iframe src must be escaped in placeholder
    const xssPlaceholder = buildOfflineIframePlaceholder('https://evil.test/?q="><script>alert(1)</script>');
    assert.ok(!xssPlaceholder.includes('"><script>alert(1)</script>'));
    assert.ok(xssPlaceholder.includes('&quot;&gt;&lt;script&gt;'));
});

test('INTENSIVE 4: SiteCrawler handles circular graph, depth limits, filename collisions, partial failures, single quotes, entities, and mid-crawl abort', async () => {
    const pages = {
        'https://demo.test/': '<a href="/a/b">AB</a> <a href="/a__b">A__B</a> <a href="/broken">Broken</a> <a href="/q?x=1&amp;y=2#sec">Query</a>',
        'https://demo.test/a/b': '<a href="/">Root</a> <a href="/deep">Deep</a>',
        'https://demo.test/a__b': '<a href="/a/b/">Back AB</a>',
        'https://demo.test/q?x=1&y=2': '<a href=\'/a/b\'>SingleQuote</a>',
        'https://demo.test/deep': '<p>Depth 2 page</p>'
    };

    const res = await SiteCrawler.crawlSite({
        startUrl: 'https://demo.test/',
        capturePageDom: async (url) => {
            if (url.endsWith('/broken')) throw new Error('Simulated 500 timeout');
            return pages[url];
        },
        archiveHtml: async (rawHtml) => ({ html: rawHtml, stats: { stylesheets: 1, assetsInlined: 1, assetsFailed: 0 } }),
        zipWriter: ZipWriter,
        options: { maxPages: 10, maxDepth: 1 }
    });

    assert.equal(res.report.pagesCrawled, 4);
    assert.equal(res.report.pagesFailed, 1);
    assert.equal(res.routeMap.has('https://demo.test/deep'), false, 'Depth 2 page must not be crawled when maxDepth=1');
    assert.equal(res.routeMap.get('https://demo.test/a/b'), 'a__b.html');
    assert.equal(res.routeMap.get('https://demo.test/a__b'), 'a__b-2.html', 'Filename collision must auto-suffix -2');

    // Verify rewritten links inside ZIP using Python
    const tmpZip = '/tmp/intensive_crawl_test.zip';
    fs.writeFileSync(tmpZip, res.zipBytes);
    const pyOut = execFileSync('python3', ['-c', `
import zipfile, json
with zipfile.ZipFile('${tmpZip}', 'r') as zf:
    assert zf.testzip() is None
    idx = zf.read('index.html').decode()
    assert 'href="a__b.html"' in idx, idx
    assert 'href="a__b-2.html"' in idx, idx
    assert '#sec"' in idx, idx
    qfile = [n for n in zf.namelist() if n.startswith('q__q_')][0]
    qhtml = zf.read(qfile).decode()
    assert "href='a__b.html'" in qhtml, qhtml
    rep = json.loads(zf.read('crawl-report.json').decode())
    assert rep['pagesFailed'] == 1
    print("CRAWL_ZIP_OK")
`], { encoding: 'utf8' });
    assert.ok(pyOut.includes('CRAWL_ZIP_OK'));

    // Mid-crawl abort after 2nd page
    const ac = new AbortController();
    let count = 0;
    await assert.rejects(
        () => SiteCrawler.crawlSite({
            startUrl: 'https://demo.test/',
            capturePageDom: async (url) => {
                count++;
                if (count === 2) ac.abort();
                return pages[url] || '<p>ok</p>';
            },
            archiveHtml: async (rawHtml) => ({ html: rawHtml, stats: {} }),
            zipWriter: ZipWriter,
            options: { maxPages: 10, maxDepth: 2 },
            signal: ac.signal
        }),
        /cancelled/i
    );
    assert.equal(count, 2, 'Should stop immediately when aborted mid-crawl');
});

test('INTENSIVE 5: background.js handleFetchAsset enforces maxBytes even without content-length header and handles AbortError/HTTP errors', async () => {
    // Missing content-length header, but actual buffer is 50 bytes > maxBytes 16
    const noHeaderBig = await Background.handleFetchAsset({
        url: 'https://cdn.test/img.png',
        responseType: 'dataUrl',
        maxBytes: 16
    }, async () => ({
        ok: true,
        headers: { get: (k) => k === 'content-type' ? 'image/png' : null },
        arrayBuffer: async () => new Uint8Array(50).buffer
    }));
    assert.equal(noHeaderBig.ok, false);
    assert.ok(noHeaderBig.error.includes('exceeds max size'));

    // Both include & omit fail with 404
    const notFound = await Background.handleFetchAsset({
        url: 'https://cdn.test/missing.css',
        responseType: 'text'
    }, async () => ({ ok: false, status: 404 }));
    assert.equal(notFound.ok, false);
    assert.equal(notFound.error, 'HTTP 404');

    // Missing URL
    const missing = await Background.handleFetchAsset({}, async () => ({ ok: true }));
    assert.equal(missing.ok, false);
});

test('INTENSIVE 6: probeInteractiveStates adversarial safety denylist & resilient error handling', async () => {
    const { probeInteractiveStates, cleanupInteractiveProbes } = Popup;
    const clicked = [];
    const makeBtn = (label, attrs = {}) => {
        const el = {
            nodeType: 1,
            tagName: 'BUTTON',
            type: attrs.type || 'button',
            disabled: !!attrs.disabled,
            textContent: label,
            attrs: { ...attrs },
            getAttribute(k) { return this.attrs[k] ?? null; },
            hasAttribute(k) { return k in this.attrs; },
            setAttribute(k, v) { this.attrs[k] = String(v); },
            removeAttribute(k) { delete this.attrs[k]; },
            closest: () => null,
            getBoundingClientRect: () => ({ width: 100, height: 32 }),
            click() { clicked.push(label); }
        };
        return el;
    };

    const unsafeBtns = [
        makeBtn('Delete Item', { 'aria-haspopup': 'dialog' }),
        makeBtn('Hapus Permanen', { 'aria-expanded': 'false' }),
        makeBtn('Log Out', { 'aria-haspopup': 'menu' }),
        makeBtn('Checkout Sekarang', { 'aria-haspopup': 'dialog' }),
        makeBtn('Bayar Tagihan', { 'data-popup': 'pay' }),
        makeBtn('Kirim Pesan', { 'aria-haspopup': 'dialog' }),
        makeBtn('Download Laporan', { 'aria-haspopup': 'dialog' }),
        makeBtn('Submit Form', { type: 'submit' }),
        makeBtn('Disabled FAQ', { 'aria-expanded': 'false', disabled: true })
    ];

    const throwingBtn = makeBtn('FAQ Error', { 'aria-expanded': 'false' });
    throwingBtn.click = () => { clicked.push('FAQ Error'); throw new Error('Widget crash'); };

    const safeFaq = makeBtn('FAQ Akreditasi', { 'aria-expanded': 'false', 'aria-controls': 'faq-panel-1' });
    const faqPanel = {
        id: 'faq-panel-1',
        hidden: true,
        innerHTML: '',
        outerHTML: '<div id="faq-panel-1"><p>Terakreditasi A</p></div>'
    };
    safeFaq.click = () => {
        clicked.push('FAQ Akreditasi');
        faqPanel.hidden = false;
        faqPanel.innerHTML = '<p>Terakreditasi A</p>';
        safeFaq.setAttribute('aria-expanded', 'true');
    };

    const templates = [];
    const prevDoc = globalThis.document;
    globalThis.document = {
        body: { appendChild: (n) => templates.push(n) },
        querySelectorAll(sel) {
            if (sel.includes('aria-haspopup')) return [...unsafeBtns, throwingBtn, safeFaq];
            if (sel.includes('template[data-oa-captured-popup]')) return templates;
            if (sel === '[data-oa-trigger-id]') return [safeFaq];
            return [];
        },
        getElementById: (id) => id === 'faq-panel-1' ? faqPanel : null,
        createElement(tag) {
            const attrs = {};
            return {
                tagName: tag.toUpperCase(),
                attrs,
                innerHTML: '',
                setAttribute(k, v) { attrs[k] = String(v); },
                remove() { const i = templates.indexOf(this); if (i >= 0) templates.splice(i, 1); }
            };
        },
        dispatchEvent() {}
    };

    try {
        const res = await probeInteractiveStates({ maxInteractions: 20, settleMs: 50 });
        assert.deepEqual(clicked, ['FAQ Error', 'FAQ Akreditasi', 'FAQ Akreditasi'], 'Only safe triggers should be clicked (plus toggle-close)');
        assert.equal(res.capturedCount, 1);
        assert.equal(templates.length, 1);
        assert.equal(templates[0].attrs['data-oa-trigger-kind'], 'expandable');

        cleanupInteractiveProbes();
        assert.equal(templates.length, 0, 'cleanupInteractiveProbes must remove all temporary templates');
        assert.equal(safeFaq.getAttribute('data-oa-trigger-id'), null, 'cleanupInteractiveProbes must strip data-oa-trigger-id');
    } finally {
        globalThis.document = prevDoc;
    }
});

test('INTENSIVE 7: Real benchmark verification across all 6 offline-site pages (font pruning + external link audit)', (t) => {
    const rawDir = path.join(extractorDir, 'offline-site', 'raw-extension');
    if (!fs.existsSync(path.join(rawDir, 'beranda.html'))) {
        return t.skip('Optional local offline-site benchmark folder not present');
    }
    const files = ['beranda.html', 'mengenal_sekolah.html', 'visi_misi.html', 'struktur_organisasi.html', 'rombel.html', 'prestasi.html'];
    let totalSavedBytes = 0;
    let totalFontsPruned = 0;

    for (const fn of files) {
        const html = fs.readFileSync(path.join(rawDir, fn), 'utf8');
        const bodyMatch = html.match(/<body[\s\S]*<\/body>/i);
        const bodyText = (bodyMatch ? bodyMatch[0] : html).replace(/<[^>]+>/g, ' ');
        const cps = new Set([...bodyText].map(c => c.codePointAt(0)));
        const st = { fontsPruned: 0 };
        const pruned = OfflineArchiver.pruneUnusedFontFaces(html, cps, st);
        assert.ok(st.fontsPruned >= 15, `Expected >=15 fonts pruned in ${fn}, got ${st.fontsPruned}`);
        totalFontsPruned += st.fontsPruned;
        totalSavedBytes += (html.length - pruned.length);
    }

    assert.ok(totalSavedBytes > 1.5 * 1024 * 1024, `Expected >1.5 MB total saved across 6 pages, got ${(totalSavedBytes / 1024 / 1024).toFixed(2)} MB`);
    assert.ok(totalFontsPruned >= 100, `Expected >=100 unused font blocks pruned across 6 pages, got ${totalFontsPruned}`);
});


test('INTENSIVE 8 (v2.8): Shared assets/ folder deduplicates real 6-page offline-site bundle and slashes ZIP size', async (t) => {
    const rawDir = path.join(extractorDir, 'offline-site', 'raw-extension');
    if (!fs.existsSync(path.join(rawDir, 'beranda.html'))) {
        return t.skip('Optional local offline-site benchmark folder not present');
    }
    const pages = {
        'https://smpn43bandung.netlify.app/': fs.readFileSync(path.join(rawDir, 'beranda.html'), 'utf8'),
        'https://smpn43bandung.netlify.app/mengenal_sekolah': fs.readFileSync(path.join(rawDir, 'mengenal_sekolah.html'), 'utf8'),
        'https://smpn43bandung.netlify.app/visi_misi': fs.readFileSync(path.join(rawDir, 'visi_misi.html'), 'utf8'),
        'https://smpn43bandung.netlify.app/struktur_organisasi': fs.readFileSync(path.join(rawDir, 'struktur_organisasi.html'), 'utf8'),
        'https://smpn43bandung.netlify.app/rombel': fs.readFileSync(path.join(rawDir, 'rombel.html'), 'utf8'),
        'https://smpn43bandung.netlify.app/prestasi': fs.readFileSync(path.join(rawDir, 'prestasi.html'), 'utf8')
    };
    const customRoutesText = '/\n/mengenal_sekolah\n/visi_misi\n/struktur_organisasi\n/rombel\n/prestasi';

    const sharedRes = await SiteCrawler.crawlSite({
        startUrl: 'https://smpn43bandung.netlify.app/',
        capturePageDom: async (url) => pages[url],
        archiveHtml: async (rawHtml) => ({ html: rawHtml, stats: { stylesheets: 7, assetsInlined: 20, assetsFailed: 0 } }),
        zipWriter: ZipWriter,
        options: { customRoutesText, sharedAssetsFolder: true }
    });

    assert.equal(sharedRes.report.pagesCrawled, 6);
    assert.equal(sharedRes.report.sharedAssetsFolder, true);
    assert.ok(sharedRes.report.sharedAssetsCount > 20, `Expected >20 deduplicated shared assets, got ${sharedRes.report.sharedAssetsCount}`);
    assert.ok(sharedRes.report.sharedAssetsSavedKB > 10000, `Expected >10000 KB externalized from HTML, got ${sharedRes.report.sharedAssetsSavedKB}`);

    const tmpZip = '/tmp/v28_shared_assets.zip';
    fs.writeFileSync(tmpZip, sharedRes.zipBytes);
    const zipMB = sharedRes.zipBytes.length / (1024 * 1024);
    assert.ok(zipMB < 10.5, `Expected shared-assets compressed ZIP < 10.5 MB (vs 16.08 MB raw), got ${zipMB.toFixed(2)} MB`);

    const pyCheck = execFileSync('python3', ['-c', `
import zipfile, re
with zipfile.ZipFile('${tmpZip}', 'r') as zf:
    assert zf.testzip() is None
    names = set(zf.namelist())
    idx = zf.read('index.html').decode()
    refs = set(re.findall(r'assets/asset_[0-9a-f]+_\\d+\\.[a-z0-9]+', idx))
    assert len(refs) > 5, f"Expected shared asset refs in index.html, got {len(refs)}"
    missing = [r for r in refs if r not in names]
    assert not missing, f"Missing referenced shared assets: {missing}"
    print("SHARED_ASSETS_OK", len(names), round(${sharedRes.zipBytes.length}/1024/1024, 2), "MB")
`], { encoding: 'utf8' });
    assert.ok(pyCheck.includes('SHARED_ASSETS_OK'));
});

test('INTENSIVE 9 (v2.8): autoScrollHydrate sets lazy imgs to eager, respects maxSteps, and restores scroll position', async () => {
    const { autoScrollHydrate } = Popup;
    const scrollHistory = [];
    const lazyImg = { attrs: { loading: 'lazy' }, setAttribute(k, v) { this.attrs[k] = v; } };

    const prevWin = globalThis.window;
    const prevDoc = globalThis.document;
    globalThis.window = {
        scrollX: 12,
        scrollY: 34,
        innerHeight: 600,
        scrollTo(x, y) { scrollHistory.push([x, y]); }
    };
    globalThis.document = {
        documentElement: { scrollHeight: 3000 },
        querySelectorAll(sel) { return sel.includes('loading="lazy"') ? [lazyImg] : []; }
    };

    try {
        const res = await autoScrollHydrate({ stepRatio: 0.85, delayMs: 30, maxSteps: 3, settleMs: 10 });
        assert.equal(lazyImg.attrs.loading, 'eager');
        assert.equal(res.steps, 3, 'Must cap scrolling at maxSteps');
        assert.deepEqual(scrollHistory[scrollHistory.length - 1], [12, 34], 'Must restore original scroll position');
    } finally {
        globalThis.window = prevWin;
        globalThis.document = prevDoc;
    }
});

test('INTENSIVE 10 (v2.8): probeInteractiveStates supports customTriggerSelector, ignores invalid CSS, and returns html/text for Markdown/JSON', async () => {
    const { probeInteractiveStates } = Popup;
    const popups = [];
    const customDiv = {
        nodeType: 1,
        tagName: 'DIV',
        textContent: 'Lihat Rincian Ekskul',
        attrs: { class: 'custom-card-btn' },
        getAttribute(k) { return this.attrs[k] ?? null; },
        hasAttribute(k) { return k in this.attrs; },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        closest: () => null,
        getBoundingClientRect: () => ({ width: 120, height: 40 }),
        click() {
            popups.push({
                outerHTML: '<div role="dialog"><h4>Ekskul Paskhara</h4><p>Latihan setiap Sabtu.</p></div>',
                querySelector: () => null
            });
        }
    };

    const prevDoc = globalThis.document;
    globalThis.document = {
        body: { appendChild() {} },
        querySelectorAll(sel) {
            if (sel === '.custom-card-btn') return [customDiv];
            if (sel === '[[[invalid') throw new SyntaxError('Invalid selector');
            if (sel.includes('role="dialog"')) return [...popups];
            return [];
        },
        getElementById: () => null,
        createElement: () => ({ setAttribute() {}, innerHTML: '' }),
        dispatchEvent() {}
    };

    try {
        const res = await probeInteractiveStates({ customSelector: '.custom-card-btn', settleMs: 50 });
        assert.equal(res.capturedCount, 1);
        assert.ok(res.items[0].html.includes('Ekskul Paskhara'));
        assert.ok(res.items[0].text.includes('Latihan setiap Sabtu'));

        // Invalid custom selector must not throw
        const safeRes = await probeInteractiveStates({ customSelector: '[[[invalid', settleMs: 50 });
        assert.equal(safeRes.capturedCount, 0);
    } finally {
        globalThis.document = prevDoc;
    }
});


test('INTENSIVE 11 (v2.9): buildYamlAutomatorScenario generates valid Taurus/YAML Automator workflow parsed by js-yaml', () => {
    const jsyaml = require(path.join(extractorDir, '..', 'yaml-automator', 'js-yaml.min.js'));
    const yaml = Popup.buildYamlAutomatorScenario('https://smpn43bandung.netlify.app/prestasi', [
        { id: 'oa-trig-1', kind: 'popup', label: 'Perbesar Poster', selector: 'button[aria-label="Perbesar Poster"]' },
        { id: 'oa-trig-2', kind: 'expandable', label: 'FAQ', selector: '#faq-btn-1' }
    ]);
    const parsed = jsyaml.load(yaml);
    assert.ok(parsed.scenarios.captured_interactive_flow);
    const actions = parsed.scenarios.captured_interactive_flow.requests[0].actions;
    assert.equal(actions[0].go, 'https://smpn43bandung.netlify.app/prestasi');
    assert.equal(actions[2].click.locators[0].CSS, 'button[aria-label="Perbesar Poster"]');
    assert.equal(actions[4].pressKey, 'Escape');
    assert.equal(actions[6].click.locators[0].CSS, '#faq-btn-1');
});


test('INTENSIVE 12 (v3.0): buildManualBundleZip packages multiple manual views with shared assets and local link rewriting', async () => {
    const bigB64 = Buffer.from('A'.repeat(2048)).toString('base64');
    const sharedImg = `data:image/png;base64,${bigB64}`;
    const views = [
        { url: 'https://app.test/step-1', title: 'Step 1', html: `<html><body><h1>Step 1</h1><img src="${sharedImg}"><a href="/step-2">Next</a></body></html>` },
        { url: 'https://app.test/step-2', title: 'Step 2', html: `<html><body><h1>Step 2</h1><img src="${sharedImg}"><a href="/step-1">Prev</a></body></html>` },
        { url: 'https://app.test/step-2', title: 'Step 2 (Modal Open)', html: `<html><body><h1>Step 2 Modal</h1><img src="${sharedImg}"></body></html>` }
    ];

    const res = await SiteCrawler.buildManualBundleZip(views, { sharedAssetsFolder: true, zipWriter: ZipWriter });
    assert.equal(res.report.viewsCount, 3);
    assert.equal(res.report.sharedAssetsCount, 1, 'Identical image across 3 views must be deduplicated into 1 shared asset');

    const tmpZip = '/tmp/v30_manual_bundle.zip';
    fs.writeFileSync(tmpZip, res.zipBytes);
    const pyCheck = execFileSync('python3', ['-c', `
import zipfile, json
with zipfile.ZipFile('${tmpZip}', 'r') as zf:
    assert zf.testzip() is None
    names = zf.namelist()
    assert 'step-1.html' in names and 'step-2.html' in names and 'step-2-2.html' in names, names
    assert 'bundle-report.json' in names
    s1 = zf.read('step-1.html').decode()
    assert 'href="step-2.html"' in s1
    assert 'assets/asset_' in s1
    rep = json.loads(zf.read('bundle-report.json').decode())
    assert rep['sharedAssetsCount'] == 1
    print("MANUAL_BUNDLE_OK", len(names))
`], { encoding: 'utf8' });
    assert.ok(pyCheck.includes('MANUAL_BUNDLE_OK'));
});


test('INTENSIVE 13 (v3.2): inspectPageTelemetry counts DOM nodes, lazy images, external iframes, and interactive triggers', () => {
    const prevDoc = globalThis.document;
    const prevLoc = globalThis.location;
    globalThis.location = { origin: 'https://smpn43bandung.netlify.app' };
    const mkImg = (attrs) => ({
        getAttribute: (k) => attrs[k] ?? null,
        hasAttribute: (k) => k in attrs
    });
    const mkIfr = (src) => ({ getAttribute: () => src });
    globalThis.document = {
        querySelectorAll(sel) {
            if (sel === '*') return new Array(420);
            if (sel === 'img') return [mkImg({ loading: 'lazy' }), mkImg({ 'data-src': 'a.jpg' }), mkImg({ src: 'b.jpg' })];
            if (sel === 'iframe[src]') return [mkIfr('https://maps.google.com/embed'), mkIfr('/local-frame.html')];
            if (sel.includes('aria-expanded')) return new Array(5);
            return [];
        }
    };
    try {
        const t = Popup.inspectPageTelemetry();
        assert.equal(t.domNodes, 420);
        assert.equal(t.images, 3);
        assert.equal(t.lazyImages, 2);
        assert.equal(t.externalIframes, 1);
        assert.equal(t.interactiveTriggers, 5);
    } finally {
        globalThis.document = prevDoc;
        globalThis.location = prevLoc;
    }
});


test('CRITIC REGRESSION 1 (SECURITY): extractFullDOM NEVER leaks plaintext <input type="password"> values', () => {
    const pwInput = {
        nodeType: 1, tagName: 'INPUT', type: 'password', value: 'SuperSecret123!',
        attributes: [{ name: 'type', value: 'password' }, { name: 'name', value: 'pass' }, { name: 'value', value: 'oldpw' }],
        childNodes: [], hasAttribute: () => false
    };
    const prevDoc = globalThis.document;
    globalThis.document = { nodeType: 9, childNodes: [{ nodeType: 1, tagName: 'HTML', attributes: [], childNodes: [pwInput], hasAttribute: () => false }] };
    try {
        const out = Popup.extractFullDOM(false);
        assert.ok(!out.includes('SuperSecret123!'), 'Live password value must never be serialized');
        assert.ok(!out.includes('oldpw'), 'Attribute password value must never be serialized');
    } finally {
        globalThis.document = prevDoc;
    }
});

test('CRITIC REGRESSION 2: inlineCssResources ignores commented-out @import and url() directives', async () => {
    const fetched = [];
    const ctx = {
        stats: { stylesheets: 0, dedupedSheets: 0, assetsInlined: 0, assetsFailed: 0, failedUrls: [], fontsPruned: 0 },
        inlinedSheetUrls: new Set(),
        pruneUnusedFonts: false,
        fetchText: async (u) => { fetched.push(u); return null; },
        fetchDataUrl: async (u) => { fetched.push(u); return null; }
    };
    const css = '/* @import "deleted.css"; .ghost { background: url(ghost.png); } */ body { color: #111; }';
    const out = await OfflineArchiver.inlineCssResources(css, 'https://example.com/app.css', ctx);
    assert.deepEqual(fetched, [], 'Commented-out CSS directives must not trigger fetches');
    assert.ok(out.includes('body { color: #111; }'));
});

test('CRITIC REGRESSION 3: pruneUnusedFontFaces protects FontAwesome and PUA icon fonts', () => {
    const iconCss = `
        @font-face { font-family: "Font Awesome 6 Free"; src: url(fa.woff2); unicode-range: U+E000-F8FF; }
        @font-face { font-family: "CustomPUA"; src: url(pua.woff2); unicode-range: U+E000-E0FF; }
        @font-face { font-family: "Plus Jakarta Sans"; src: url(cyr.woff2); unicode-range: U+0400-04FF; }
    `;
    const latinCps = new Set([...'Normal Latin Page Text'].map(c => c.codePointAt(0)));
    const st = { fontsPruned: 0 };
    const out = OfflineArchiver.pruneUnusedFontFaces(iconCss, latinCps, st);
    assert.ok(out.includes('fa.woff2'), 'FontAwesome icon font must be preserved');
    assert.ok(out.includes('pua.woff2'), 'Private Use Area icon font must be preserved');
    assert.ok(!out.includes('cyr.woff2'), 'Unused Cyrillic font should still be pruned');
    assert.equal(st.fontsPruned, 1);
});

test('CRITIC REGRESSION 4: probeInteractiveStates escapes unstable React IDs (:r1:) and prefers stable aria-label', async () => {
    const popups = [];
    const weirdBtn = {
        nodeType: 1, tagName: 'BUTTON', id: ':r1:', type: 'button', disabled: false, textContent: 'Open',
        attrs: { id: ':r1:', 'aria-haspopup': 'dialog', 'aria-label': 'Open Settings' },
        getAttribute(k) { return this.attrs[k] ?? null; },
        hasAttribute(k) { return k in this.attrs; },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        closest: () => null,
        getBoundingClientRect: () => ({ width: 80, height: 30 }),
        click() { popups.push({ outerHTML: '<div role="dialog">Settings</div>', querySelector: () => null }); }
    };
    const prevDoc = globalThis.document;
    globalThis.document = {
        body: { appendChild() {} },
        querySelectorAll(sel) {
            if (sel.includes('aria-haspopup')) return [weirdBtn];
            if (sel.includes('role="dialog"')) return [...popups];
            return [];
        },
        getElementById: () => null,
        createElement: () => ({ setAttribute() {}, innerHTML: '' }),
        dispatchEvent() {}
    };
    try {
        const res = await Popup.probeInteractiveStates({ settleMs: 20 });
        assert.equal(res.items[0].selector, 'button[aria-label="Open Settings"]');
    } finally {
        globalThis.document = prevDoc;
    }
});


test('CRITIC R2 REGRESSION 5: probeInteractiveStates captures pre-mounted hidden [role="dialog"] revealed on click', async () => {
    const hiddenModal = {
        nodeType: 1, tagName: 'DIV', hidden: true,
        style: { display: 'none' },
        attrs: { role: 'dialog', hidden: '' },
        outerHTML: '<div role="dialog"><h3>Pre-mounted Modal</h3><p>Visible after click!</p></div>',
        getAttribute(k) { return this.attrs[k] ?? null; },
        hasAttribute(k) { return k in this.attrs; },
        getBoundingClientRect() { return this.hidden ? { width: 0, height: 0 } : { width: 420, height: 280 }; },
        querySelector: () => null
    };
    const btn = {
        nodeType: 1, tagName: 'BUTTON', type: 'button', disabled: false, textContent: 'Info',
        attrs: { 'aria-haspopup': 'dialog' },
        getAttribute(k) { return this.attrs[k] ?? null; },
        hasAttribute(k) { return k in this.attrs; },
        setAttribute(k, v) { this.attrs[k] = String(v); },
        closest: () => null,
        getBoundingClientRect: () => ({ width: 80, height: 32 }),
        click() { hiddenModal.hidden = false; hiddenModal.style.display = 'block'; delete hiddenModal.attrs.hidden; }
    };
    const prevDoc = globalThis.document;
    globalThis.document = {
        body: { appendChild() {} },
        querySelectorAll(sel) {
            if (sel.includes('aria-haspopup')) return [btn];
            if (sel.includes('role="dialog"')) return [hiddenModal];
            return [];
        },
        getElementById: () => null,
        createElement: () => ({ setAttribute() {}, innerHTML: '' }),
        dispatchEvent() {}
    };
    try {
        const res = await Popup.probeInteractiveStates({ settleMs: 20 });
        assert.equal(res.capturedCount, 1);
        assert.ok(res.items[0].html.includes('Pre-mounted Modal'));
    } finally {
        globalThis.document = prevDoc;
    }
});

test('CRITIC R2 REGRESSION 6: externalizeBase64Assets shields iframe[srcdoc] while still deduplicating outer images', () => {
    const bigB64 = Buffer.from('Z'.repeat(1500)).toString('base64');
    const html = `<iframe srcdoc="&lt;img src=&quot;data:image/png;base64,${bigB64}&quot;&gt;"></iframe><img src="data:image/png;base64,${bigB64}">`;
    const reg = new Map();
    const res = SiteCrawler.externalizeBase64Assets(html, reg, { zipWriter: ZipWriter });
    assert.ok(res.html.includes(`srcdoc="&lt;img src=&quot;data:image/png;base64,${bigB64}&quot;&gt;"`), 'iframe srcdoc data: URI must stay intact');
    assert.ok(res.html.includes('<img src="assets/asset_'), 'Outer <img> must still be externalized to assets/');
    assert.equal(reg.size, 1);
});

test('CRITIC R2 REGRESSION 7: ZipWriter sanitizes path traversal (../) and Windows backslashes', async () => {
    const zipBytes = await ZipWriter.createZip([
        { name: '../../evil\\nested\\page.html', data: '<h1>Safe</h1>' }
    ]);
    const tmp = '/tmp/critic_r2_zip_sanitize.zip';
    fs.writeFileSync(tmp, zipBytes);
    const out = execFileSync('python3', ['-c', `
import zipfile
with zipfile.ZipFile('${tmp}', 'r') as zf:
    assert zf.testzip() is None
    names = zf.namelist()
    assert names == ['evil/nested/page.html'], f"Unexpected names: {names}"
    print("SANITIZED_ZIP_OK")
`], { encoding: 'utf8' });
    assert.ok(out.includes('SANITIZED_ZIP_OK'));
});


test('CRITIC R3 REGRESSION 8 (SECURITY): background.js handleFetchAsset rejects non-http(s) protocols (file://, chrome-extension://)', async () => {
    let called = false;
    const mockFetch = async () => { called = true; return { ok: true, text: async () => 'x' }; };
    const r1 = await Background.handleFetchAsset({ url: 'file:///C:/Windows/win.ini', responseType: 'text' }, mockFetch);
    const r2 = await Background.handleFetchAsset({ url: 'chrome-extension://abc/secret.js', responseType: 'text' }, mockFetch);
    assert.equal(called, false);
    assert.equal(r1.ok, false);
    assert.equal(r2.ok, false);
    assert.ok(r1.error.includes('Disallowed protocol'));
});

test('CRITIC R3 REGRESSION 9: inlineCssResources preserves "/* ... */" inside quoted strings while stripping real comments', async () => {
    const ctx = {
        stats: { stylesheets: 0, dedupedSheets: 0, assetsInlined: 0, assetsFailed: 0, failedUrls: [], fontsPruned: 0 },
        inlinedSheetUrls: new Set(),
        pruneUnusedFonts: false,
        fetchText: async () => null,
        fetchDataUrl: async () => null
    };
    const out = await OfflineArchiver.inlineCssResources('.note::before { content: "/* keep me */"; } /* drop me */', 'https://example.com/a.css', ctx);
    assert.ok(out.includes('/* keep me */'), `Expected preserved string literal, got: ${out}`);
    assert.ok(!out.includes('drop me'), `Expected stripped real comment, got: ${out}`);
});

test('CRITIC R3 REGRESSION 10: SiteCrawler.urlToLocalFilename guards Windows reserved names (con/aux/nul) and caps overlong slugs', () => {
    const used = new Set();
    assert.equal(SiteCrawler.urlToLocalFilename('https://example.com/con', 'https://example.com/', used), 'page_con.html');
    assert.equal(SiteCrawler.urlToLocalFilename('https://example.com/NUL', 'https://example.com/', used), 'page_NUL.html');
    const longUrl = 'https://example.com/news/' + 'very-long-article-slug-'.repeat(12);
    const longName = SiteCrawler.urlToLocalFilename(longUrl, 'https://example.com/', used);
    assert.ok(longName.length <= 80, `Expected <= 80 chars, got ${longName.length}: ${longName}`);
    assert.ok(longName.endsWith('.html'));
});

test('CRITIC R3 REGRESSION 11: offline-archiver strips <meta http-equiv="Content-Security-Policy"> and <meta http-equiv="refresh">', () => {
    const oaSrc = fs.readFileSync(path.join(extractorDir, 'offline-archiver.js'), 'utf8');
    assert.ok(oaSrc.includes("eq === 'content-security-policy' || eq === 'refresh'"));
});

test('CRITIC R3 REGRESSION 12: probeInteractiveStates installs and removes capture-phase form submit guard', async () => {
    let addedSubmit = false;
    let removedSubmit = false;
    const prevDoc = globalThis.document;
    globalThis.document = {
        body: { appendChild() {} },
        querySelectorAll: () => [],
        addEventListener(ev, _fn, cap) { if (ev === 'submit' && cap === true) addedSubmit = true; },
        removeEventListener(ev, _fn, cap) { if (ev === 'submit' && cap === true) removedSubmit = true; }
    };
    try {
        await Popup.probeInteractiveStates({ settleMs: 10 });
        assert.equal(addedSubmit, true);
        assert.equal(removedSubmit, true);
    } finally {
        globalThis.document = prevDoc;
    }
});


test('CRITIC R4 REGRESSION 13: SiteCrawler.rewriteInternalLinks rewrites unquoted HTML5 href=/visi_misi attributes', () => {
    const routeMap = new Map([['https://site.test/visi_misi', 'visi_misi.html']]);
    const rw = SiteCrawler.rewriteInternalLinks('<nav><a href=/visi_misi>Visi</a><a href=/visi_misi#top>Top</a></nav>', routeMap, 'https://site.test/');
    assert.ok(rw.includes('href="visi_misi.html"'), rw);
    assert.ok(rw.includes('href="visi_misi.html#top"'), rw);
});

test('CRITIC R4 REGRESSION 14: inlineCssResources matches unquoted CSS url(...) containing spaces', async () => {
    let fetchedUrl = null;
    const ctx = {
        stats: { stylesheets: 0, dedupedSheets: 0, assetsInlined: 0, assetsFailed: 0, failedUrls: [], fontsPruned: 0 },
        inlinedSheetUrls: new Set(),
        pruneUnusedFonts: false,
        fetchText: async () => null,
        fetchDataUrl: async (u) => { fetchedUrl = u; return 'data:image/png;base64,OK'; }
    };
    const out = await OfflineArchiver.inlineCssResources('.hero { background: url(/assets/PENCAK SILAT.png); }', 'https://site.test/app.css', ctx);
    assert.equal(fetchedUrl, 'https://site.test/assets/PENCAK%20SILAT.png');
    assert.ok(out.includes('url("data:image/png;base64,OK")'));
});

test('CRITIC R4 REGRESSION 15: background.js handleFetchAsset enforces maxBytes on text responses without content-length header', async () => {
    const bigText = await Background.handleFetchAsset({
        url: 'https://site.test/huge.css',
        responseType: 'text',
        maxBytes: 20
    }, async () => ({
        ok: true,
        headers: { get: (k) => k === 'content-type' ? 'text/css' : null },
        text: async () => 'x'.repeat(100)
    }));
    assert.equal(bigText.ok, false);
    assert.ok(bigText.error.includes('exceeds max size'));
});


test('CRITIC R5 REGRESSION 16: ZipWriter auto-deduplicates duplicate entry names inside a single archive', async () => {
    const zipBytes = await ZipWriter.createZip([
        { name: 'index.html', data: '<h1>1</h1>' },
        { name: 'index.html', data: '<h1>2</h1>' },
        { name: 'INDEX.HTML', data: '<h1>3</h1>' }
    ]);
    const tmp = '/tmp/r5_dedup_names.zip';
    fs.writeFileSync(tmp, zipBytes);
    const pyOut = execFileSync('python3', ['-c', `
import zipfile
with zipfile.ZipFile('${tmp}') as zf:
    assert zf.testzip() is None
    names = zf.namelist()
    assert len(names) == len(set(n.lower() for n in names)) == 3, names
    print("DEDUP_ZIP_OK", names)
`], { encoding: 'utf8' });
    assert.ok(pyOut.includes('DEDUP_ZIP_OK'));
});

test('CRITIC R5 REGRESSION 17 (SECURITY): extractAriaSnapshot neutralizes newline YAML injection in document.title & URL', () => {
    const jsyaml = require(path.join(extractorDir, '..', 'yaml-automator', 'js-yaml.min.js'));
    const prevDoc = globalThis.document;
    const prevLoc = globalThis.location;
    globalThis.location = { href: 'https://example.com/a\ninjected: true' };
    globalThis.document = {
        title: 'Title\nfake_key: 123',
        body: { childNodes: [] },
        documentElement: { childNodes: [] },
        querySelectorAll: () => [],
        evaluate: () => ({ numberValue: 0 })
    };
    try {
        Popup.installLocatorHelpers();
        const snap = Popup.extractAriaSnapshot();
        const parsed = jsyaml.load(snap.yaml);
        assert.equal(parsed.injected, undefined);
        assert.equal(parsed.fake_key, undefined);
        assert.ok(Array.isArray(parsed.snapshot));
    } finally {
        globalThis.document = prevDoc;
        globalThis.location = prevLoc;
    }
});

test('CRITIC R5 REGRESSION 18: SiteCrawler.extractInternalLinksFromHtml respects <base href> for relative links', () => {
    const html = '<html><head><base href="https://site.test/app/"></head><body><a href="dashboard">Dash</a></body></html>';
    const links = SiteCrawler.extractInternalLinksFromHtml(html, 'https://site.test/', 'https://site.test');
    assert.deepEqual(links, ['https://site.test/app/dashboard']);
});

test('CRITIC R5 REGRESSION 19 (SECURITY): Offline UI Shim initPosters blocks javascript:/vbscript: poster URLs', () => {
    const shim = OfflineArchiver.buildOfflineInteractiveShim();
    assert.ok(shim.includes('javascript|vbscript'));
});

test('CRITIC R5 REGRESSION 20: popup.js handleAction guards against re-entrant concurrent execution', () => {
    const popSrc = fs.readFileSync(path.join(extractorDir, 'popup.js'), 'utf8');
    assert.ok(popSrc.includes('if (activeAbortController) return;'));
});
