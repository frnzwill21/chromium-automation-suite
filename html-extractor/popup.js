const CLEAN_HTML_PURIFY_CONFIG = {
    WHOLE_DOCUMENT: true,
    FORBID_TAGS: ['script', 'noscript', 'style', 'iframe', 'object', 'embed', 'svg', 'link', 'meta'],
    FORBID_ATTR: ['style'],
    ADD_TAGS: ['template'],
    ADD_ATTR: ['shadowrootmode'],
    CUSTOM_ELEMENT_HANDLING: {
        tagNameCheck: /^[a-z]+-/
    }
};

const MARKDOWN_PURIFY_CONFIG = {
    FORBID_TAGS: ['script', 'style', 'noscript', 'svg'],
    ADD_TAGS: ['select', 'option', 'input', 'textarea', 'button'],
    ADD_ATTR: ['name', 'type', 'value', 'selected', 'checked', 'disabled', 'placeholder', 'aria-label']
};

function isAllowedUrl(url) {
    if (!url) return false;
    try {
        const parsed = new URL(url);
        if (!['http:', 'https:', 'file:'].includes(parsed.protocol)) return false;
        if (parsed.hostname === 'chromewebstore.google.com') return false;
        if (parsed.hostname === 'chrome.google.com' && parsed.pathname.startsWith('/webstore')) return false;
        return true;
    } catch (e) {
        return false;
    }
}

function createTurndownService() {
    const td = new TurndownService({
        headingStyle: 'atx',
        hr: '---',
        bulletListMarker: '-',
        codeBlockStyle: 'fenced',
        blankReplacement: function (content, node) {
            const name = node.nodeName;
            if (name === 'TD' || name === 'TH') return '\x1f';
            if (name === 'TEXTAREA' || name === 'INPUT') return formatInputMarkdown(content, node);
            if (name === 'SELECT') return formatSelectMarkdown(node);
            return node.isBlock ? '\n\n' : '';
        }
    });

    function formatSelectMarkdown(node) {
        const name = node.getAttribute('name') || node.getAttribute('id') || '';
        const opts = Array.from(node.querySelectorAll('option'));
        const selected = opts.find(o => o.hasAttribute('selected')) || opts[0];
        const selText = selected ? selected.textContent.replace(/\s+/g, ' ').trim() : '';
        const optList = opts.map(o => o.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 12).join('; ');
        return `[Select${name ? ` name="${name}"` : ''}${selText ? ` selected="${selText}"` : ''}${optList ? ` | options: ${optList}` : ''}]`;
    }

    function formatInputMarkdown(content, node) {
        const tag = node.nodeName.toLowerCase();
        const type = node.getAttribute('type') || (tag === 'textarea' ? 'textarea' : 'text');
        if (type.toLowerCase() === 'hidden') return '';
        const name = node.getAttribute('name') || node.getAttribute('id') || '';
        const val = tag === 'textarea' ? content.trim() : (node.getAttribute('value') || '');
        const checked = node.hasAttribute('checked') ? ' checked' : '';
        return `[Input type="${type}"${name ? ` name="${name}"` : ''}${val ? ` value="${val}"` : ''}${checked}]`;
    }

    td.addRule('selectControl', {
        filter: 'select',
        replacement: function (_content, node) {
            return formatSelectMarkdown(node);
        }
    });

    td.addRule('buttonControl', {
        filter: 'button',
        replacement: function (content) {
            const label = content.replace(/\s+/g, ' ').trim();
            return label ? `[Button: ${label}]` : '';
        }
    });

    td.addRule('inputControl', {
        filter: ['input', 'textarea'],
        replacement: formatInputMarkdown
    });

    td.addRule('tableCell', {
        filter: ['th', 'td'],
        replacement: function (content) {
            return '\x1f' + content.replace(/[\r\n]+/g, ' ').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
        }
    });

    td.addRule('tableRow', {
        filter: 'tr',
        replacement: function (content) {
            const parts = content.split('\x1f');
            if (parts.length <= 1) return '';
            const cells = parts.slice(1).map(c => c.trim());
            return `| ${cells.join(' | ')} |\n`;
        }
    });

    td.addRule('tableSection', {
        filter: ['thead', 'tbody', 'tfoot'],
        replacement: function (content) {
            return content;
        }
    });

    td.addRule('gfmTable', {
        filter: 'table',
        replacement: function (content) {
            const lines = content.split('\n').map(l => l.trim()).filter(l => l.startsWith('|'));
            if (lines.length === 0) return '';
            const colCount = Math.max(1, (lines[0].match(/(?<!\\)\|/g) || []).length - 1);
            const sep = `| ${Array(colCount).fill('---').join(' | ')} |`;
            if (lines.length === 1 || !/^\|\s*---/.test(lines[1])) {
                lines.splice(1, 0, sep);
            }
            return `\n\n${lines.join('\n')}\n\n`;
        }
    });

    return td;
}

function blobToDataUrl(blob) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error || new Error('Failed to read blob'));
        reader.readAsDataURL(blob);
    });
}

const OFFLINE_OPTIONS_STORAGE_KEY = 'htmlExtractorOfflineOptions';
const DOMAIN_PRESETS_STORAGE_KEY = 'htmlExtractorDomainPresets';

function buildYamlAutomatorScenario(pageUrl, items = [], scenarioName = 'captured_interactive_flow') {
    const safeName = String(scenarioName || 'captured_interactive_flow').replace(/[^a-zA-Z0-9_]/g, '_');
    const lines = [
        'scenarios:',
        `  ${safeName}:`,
        '    requests:',
        `      - label: ${JSON.stringify(`Captured Flow (${items.length} triggers)`)}`,
        '        actions:',
        `          - go: ${JSON.stringify(pageUrl || 'https://example.com')}`,
        '          - pauseFor: 500ms'
    ];
    for (const item of items) {
        if (!item?.selector) continue;
        lines.push('          - click:');
        lines.push('              locators:');
        lines.push(`                - CSS: ${JSON.stringify(item.selector)}`);
        lines.push('          - pauseFor: 350ms');
        if (item.kind === 'popup') {
            lines.push('          - pressKey: Escape');
            lines.push('          - pauseFor: 150ms');
        }
    }
    return lines.join('\n') + '\n';
}

const DEFAULT_OFFLINE_OPTIONS = {
    neutralizeExternalIframes: true,
    pruneUnusedFonts: true,
    inlineDataAssets: true,
    compressImages: false,
    autoScroll: false,
    probeInteractive: false,
    customTriggerSelector: '',
    probeWaitMs: 250,
    offlineInteractive: false,
    keepScripts: false
};

async function compressDataUrlImage(dataUrl, { maxWidth = 1600, quality = 0.82, minBytes = 150000 } = {}) {
    if (!dataUrl || typeof dataUrl !== 'string' || dataUrl.length < minBytes) return dataUrl;
    if (typeof Image === 'undefined' || typeof document === 'undefined') return dataUrl;
    return new Promise((resolve) => {
        const img = new Image();
        img.onload = () => {
            try {
                let w = img.naturalWidth || img.width;
                let h = img.naturalHeight || img.height;
                if (!w || !h) return resolve(dataUrl);
                if (w > maxWidth) {
                    h = Math.round((h * maxWidth) / w);
                    w = maxWidth;
                }
                const canvas = document.createElement('canvas');
                canvas.width = w;
                canvas.height = h;
                const ctx = canvas.getContext('2d');
                if (!ctx) return resolve(dataUrl);
                ctx.drawImage(img, 0, 0, w, h);
                const compressed = canvas.toDataURL('image/webp', quality);
                if (compressed && compressed.startsWith('data:image/webp') && compressed.length < dataUrl.length) {
                    resolve(compressed);
                } else {
                    resolve(dataUrl);
                }
            } catch (e) {
                resolve(dataUrl);
            }
        };
        img.onerror = () => resolve(dataUrl);
        img.src = dataUrl;
    });
}

async function getActiveTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !tab.id) throw new Error('No active tab found.');
    if (!isAllowedUrl(tab.url)) {
        throw new Error('Cannot extract from restricted browser or store pages.');
    }
    return tab;
}

function createBackgroundAssetFetcher() {
    if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
        return null;
    }
    return (url, responseType, timeoutMs) => new Promise((resolve) => {
        try {
            chrome.runtime.sendMessage(
                { type: 'FETCH_ASSET', url, responseType, timeoutMs },
                (response) => {
                    if (chrome.runtime.lastError || !response) {
                        resolve({ ok: false, error: chrome.runtime.lastError?.message || 'No response' });
                    } else {
                        resolve(response);
                    }
                }
            );
        } catch (e) {
            resolve({ ok: false, error: e?.message || String(e) });
        }
    });
}

function sendBackgroundMessage(payload) {
    if (typeof chrome === 'undefined' || !chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
        return Promise.resolve(null);
    }
    return new Promise((resolve) => {
        try {
            chrome.runtime.sendMessage(payload, (response) => {
                if (chrome.runtime.lastError) {
                    resolve(null);
                } else {
                    resolve(response || null);
                }
            });
        } catch (e) {
            resolve(null);
        }
    });
}


async function waitForTabComplete(tabId, timeoutMs = 20000, signal = null) {
    return new Promise((resolve, reject) => {
        let done = false;
        const finish = (err) => {
            if (done) return;
            done = true;
            clearTimeout(timer);
            try { chrome.tabs.onUpdated.removeListener(onUpdated); } catch (e) {}
            if (signal) signal.removeEventListener('abort', onAbort);
            if (err) reject(err);
            else resolve();
        };
        const onAbort = () => finish(new Error('Site crawl cancelled by user.'));
        const onUpdated = (updatedId, info) => {
            if (updatedId === tabId && info.status === 'complete') {
                finish(null);
            }
        };
        const timer = setTimeout(() => finish(null), timeoutMs);
        chrome.tabs.onUpdated.addListener(onUpdated);
        if (signal) {
            if (signal.aborted) return onAbort();
            signal.addEventListener('abort', onAbort, { once: true });
        }
        chrome.tabs.get(tabId, (t) => {
            if (chrome.runtime.lastError) return finish(new Error(chrome.runtime.lastError.message));
            if (t && t.status === 'complete') finish(null);
        });
    });
}

function sleepWithAbort(ms, signal) {
    if (!ms || ms <= 0) return Promise.resolve();
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(new Error('Site crawl cancelled by user.'));
        const onAbort = () => {
            clearTimeout(timer);
            reject(new Error('Site crawl cancelled by user.'));
        };
        const timer = setTimeout(() => {
            if (signal) signal.removeEventListener('abort', onAbort);
            resolve();
        }, ms);
        if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
}

function createBackgroundTabCapturer(startTab, settleMs = 1200, signal = null, captureOpts = {}) {
    let workerTabId = null;

    async function capturePageDom(url, isStartTab) {
        if (signal?.aborted) throw new Error('Site crawl cancelled by user.');
        const probeInteractive = !!captureOpts?.probeInteractive;
        const autoScroll = !!captureOpts?.autoScroll;
        const probeArgs = {
            maxInteractions: 20,
            settleMs: Math.max(50, Math.min(3000, Number(captureOpts?.probeWaitMs) || 250)),
            customSelector: captureOpts?.customTriggerSelector || ''
        };

        if (isStartTab && startTab?.id) {
            if (autoScroll) {
                await chrome.scripting.executeScript({ target: { tabId: startTab.id }, func: autoScrollHydrate });
            }
            if (probeInteractive) {
                await chrome.scripting.executeScript({ target: { tabId: startTab.id }, func: probeInteractiveStates, args: [probeArgs] });
            }
            try {
                const res = await chrome.scripting.executeScript({ target: { tabId: startTab.id }, func: extractFullDOM, args: [false] });
                const html = res?.[0]?.result;
                if (!html) throw new Error(`Failed to capture DOM for ${url}`);
                return html;
            } finally {
                if (probeInteractive) {
                    await chrome.scripting.executeScript({ target: { tabId: startTab.id }, func: cleanupInteractiveProbes }).catch(() => {});
                }
            }
        }

        if (workerTabId === null) {
            const created = await chrome.tabs.create({ url, active: false });
            workerTabId = created.id;
        } else {
            await chrome.tabs.update(workerTabId, { url });
        }

        await waitForTabComplete(workerTabId, 20000, signal);
        await sleepWithAbort(settleMs, signal);

        if (autoScroll) {
            await chrome.scripting.executeScript({ target: { tabId: workerTabId }, func: autoScrollHydrate });
        }
        if (probeInteractive) {
            await chrome.scripting.executeScript({ target: { tabId: workerTabId }, func: probeInteractiveStates, args: [probeArgs] });
        }
        const res = await chrome.scripting.executeScript({
            target: { tabId: workerTabId },
            func: extractFullDOM,
            args: [false]
        });
        const html = res?.[0]?.result;
        if (!html) throw new Error(`Failed to capture DOM for ${url}`);
        return html;
    }

    async function cleanup() {
        if (workerTabId !== null) {
            const idToRemove = workerTabId;
            workerTabId = null;
            try { await chrome.tabs.remove(idToRemove); } catch (e) {}
        }
    }

    return { capturePageDom, cleanup };
}

async function runExtraction(tab, mode, onProgress, offlineOptions = DEFAULT_OFFLINE_OPTIONS, crawlOptions = {}, signal = null) {
    if (mode === 'site-crawl') {
        const backgroundFetch = createBackgroundAssetFetcher();
        const mergedOpts = { ...DEFAULT_OFFLINE_OPTIONS, ...(offlineOptions || {}), ...(crawlOptions || {}) };
        const settleMs = Math.max(0, Number(crawlOptions?.settleMs ?? 1200));
        if (mergedOpts.probeInteractive && !mergedOpts.keepScripts) {
            mergedOpts.offlineInteractive = true;
        }
        const capturer = createBackgroundTabCapturer(tab, settleMs, signal, mergedOpts);
        try {
            const result = await SiteCrawler.crawlSite({
                startUrl: tab.url,
                capturePageDom: capturer.capturePageDom,
                archiveHtml: (rawHtml, pageUrl, archOpts) => OfflineArchiver.archiveDocumentHtml(rawHtml, pageUrl, {
                    ...archOpts,
                    backgroundFetch,
                    compressImage: mergedOpts.compressImages ? compressDataUrlImage : null
                }),
                options: mergedOpts,
                onProgress,
                signal
            });
            const r = result.report;
            const parts = [`${r.pagesCrawled} pages`, `${r.totalAssetsInlined} assets`];
            if (r.sharedAssetsCount > 0) parts.push(`${r.sharedAssetsCount} shared`);
            if (r.totalFontsPruned > 0) parts.push(`${r.totalFontsPruned} fonts pruned`);
            if (r.totalIframesNeutralized > 0) parts.push(`${r.totalIframesNeutralized} iframes`);
            if (r.pagesFailed > 0) parts.push(`${r.pagesFailed} failed`);
            const allFailedUrls = (r.routes || []).flatMap(rt => rt.stats?.failedUrls || []);
            return {
                content: result.zipBytes,
                previewText: JSON.stringify(r, null, 2),
                isBinary: true,
                ext: 'zip',
                mime: 'application/zip',
                label: `Site ZIP (${parts.join(' • ')})`,
                report: r,
                audit: {
                    pageUrl: tab.url,
                    iframesNeutralized: r.totalIframesNeutralized || 0,
                    fontsPruned: r.totalFontsPruned || 0,
                    sharedAssetsCount: r.sharedAssetsCount || 0,
                    assetsFailed: r.totalAssetsFailed || 0,
                    failedUrls: allFailedUrls,
                    capturedItems: []
                }
            };
        } finally {
            await capturer.cleanup();
        }
    }

    if (mode === 'offline-html') {
        const mergedOpts = { ...DEFAULT_OFFLINE_OPTIONS, ...(offlineOptions || {}) };
        if (mergedOpts.probeInteractive && !mergedOpts.keepScripts) {
            mergedOpts.offlineInteractive = true;
        }
        if (mergedOpts.autoScroll) {
            onProgress?.('Auto-scrolling page to hydrate lazy content...');
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: autoScrollHydrate });
        }
        let probeSummary = null;
        if (mergedOpts.probeInteractive) {
            onProgress?.('Probing expandables & popups...');
            const probeRes = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: probeInteractiveStates,
                args: [{
                    maxInteractions: 20,
                    settleMs: Math.max(50, Math.min(3000, Number(mergedOpts.probeWaitMs) || 250)),
                    customSelector: mergedOpts.customTriggerSelector || ''
                }]
            });
            probeSummary = probeRes?.[0]?.result || null;
        }
        let rawHtml = null;
        try {
            onProgress?.('Capturing full DOM...');
            const results = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: extractFullDOM,
                args: [false]
            });
            rawHtml = results?.[0]?.result;
        } finally {
            if (mergedOpts.probeInteractive) {
                await chrome.scripting.executeScript({
                    target: { tabId: tab.id },
                    func: cleanupInteractiveProbes
                }).catch(() => {});
            }
        }
        if (!rawHtml) throw new Error('Failed to capture DOM.');
        const backgroundFetch = createBackgroundAssetFetcher();
        const archived = await OfflineArchiver.archiveDocumentHtml(rawHtml, tab.url, {
            ...mergedOpts,
            onProgress,
            backgroundFetch,
            compressImage: mergedOpts.compressImages ? compressDataUrlImage : null
        });
        const st = archived.stats;
        const parts = [`${st.stylesheets} CSS`, `${st.assetsInlined} assets`];
        if (st.popupsArchived > 0) parts.push(`${st.popupsArchived} popups/states`);
        else if (probeSummary?.capturedCount > 0) parts.push(`${probeSummary.capturedCount} popups/states`);
        if (st.fontsPruned > 0) parts.push(`${st.fontsPruned} fonts pruned`);
        if (st.iframesNeutralized > 0) parts.push(`${st.iframesNeutralized} iframe`);
        if (st.assetsFailed > 0) parts.push(`${st.assetsFailed} failed`);
        return {
            content: archived.html,
            ext: 'html',
            mime: 'text/html',
            label: `Offline (${parts.join(' • ')})`,
            stats: st,
            audit: {
                pageUrl: tab.url,
                iframesNeutralized: st.iframesNeutralized || 0,
                fontsPruned: st.fontsPruned || 0,
                popupsArchived: st.popupsArchived || probeSummary?.capturedCount || 0,
                assetsFailed: st.assetsFailed || 0,
                failedUrls: st.failedUrls || [],
                capturedItems: probeSummary?.items || []
            }
        };
    }

    if (mode === 'full-dom' || mode === 'clean-html') {
        const isClean = mode === 'clean-html';
        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: extractFullDOM,
            args: [isClean]
        });
        let html = results?.[0]?.result;
        if (!html) throw new Error('Failed to extract DOM.');

        if (isClean) {
            html = DOMPurify.sanitize(html, CLEAN_HTML_PURIFY_CONFIG);
            if (!/^<!doctype\s+html>/i.test(html.trimStart())) {
                html = '<!DOCTYPE html>\n' + html;
            }
            return { content: html, ext: 'html', mime: 'text/html', label: 'Sanitized HTML' };
        }
        return { content: html, ext: 'html', mime: 'text/html', label: 'Full DOM HTML' };
    }

    if (mode === 'markdown') {
        const mergedOpts = { ...DEFAULT_OFFLINE_OPTIONS, ...(offlineOptions || {}) };
        if (mergedOpts.autoScroll) {
            onProgress?.('Auto-scrolling page...');
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: autoScrollHydrate });
        }
        let capturedPopups = [];
        if (mergedOpts.probeInteractive) {
            onProgress?.('Probing expandables & popups...');
            const probeRes = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: probeInteractiveStates,
                args: [{
                    maxInteractions: 20,
                    settleMs: Math.max(50, Math.min(3000, Number(mergedOpts.probeWaitMs) || 250)),
                    customSelector: mergedOpts.customTriggerSelector || ''
                }]
            });
            capturedPopups = probeRes?.[0]?.result?.items || [];
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: cleanupInteractiveProbes }).catch(() => {});
        }

        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['lib/defuddle.js', 'lib/Readability.js']
        });

        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: extractReadableArticle
        });
        const article = results?.[0]?.result;
        if (!article) throw new Error('Failed to extract readable content.');

        const cleanHtml = DOMPurify.sanitize(article.content, MARKDOWN_PURIFY_CONFIG);
        const turndownService = createTurndownService();
        let mdBody = turndownService.turndown(cleanHtml);

        if (capturedPopups.length > 0) {
            const popupSections = capturedPopups
                .map((item, idx) => {
                    const sanitizedPopup = DOMPurify.sanitize(item.html || '', MARKDOWN_PURIFY_CONFIG);
                    const popupMd = turndownService.turndown(sanitizedPopup).trim();
                    if (!popupMd) return null;
                    return `### ${idx + 1}. ${item.label || item.kind} (${item.kind})\n\n${popupMd}`;
                })
                .filter(Boolean);
            if (popupSections.length > 0) {
                mdBody += `\n\n## Interactive / Popup Content\n\n${popupSections.join('\n\n')}`;
            }
        }

        const headerLines = [
            `# ${article.title || tab.title || 'Untitled Page'}`,
            '',
            `> **Source:** ${tab.url}`,
            article.byline ? `> **Author:** ${article.byline}` : null,
            article.siteName ? `> **Site:** ${article.siteName}` : null,
            article.published ? `> **Published:** ${article.published}` : null,
            `> **Extracted:** ${new Date().toISOString()}`,
            '',
            '---',
            ''
        ].filter(line => line !== null);

        const markdown = headerLines.join('\n') + mdBody;
        const words = markdown.trim().split(/\s+/).length;
        const extra = capturedPopups.length > 0 ? ` • ${capturedPopups.length} popups` : '';
        return {
            content: markdown,
            ext: 'md',
            mime: 'text/markdown',
            label: `${words} words (${article.mode || 'md'}${extra})`,
            audit: capturedPopups.length > 0 ? { pageUrl: tab.url, popupsArchived: capturedPopups.length, assetsFailed: 0, failedUrls: [], capturedItems: capturedPopups } : null
        };
    }

    if (mode === 'aria-snapshot') {
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['lib/finder.js']
        });
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: installLocatorHelpers
        });
        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: extractAriaSnapshot
        });
        const snapshot = results?.[0]?.result;
        if (!snapshot || !snapshot.yaml) throw new Error('Failed to extract ARIA snapshot.');
        return {
            content: snapshot.yaml,
            ext: 'yaml',
            mime: 'text/yaml',
            label: `${snapshot.refCount} refs • ${snapshot.lineCount} lines`
        };
    }

    if (mode === 'json-meta') {
        const mergedOpts = { ...DEFAULT_OFFLINE_OPTIONS, ...(offlineOptions || {}) };
        if (mergedOpts.autoScroll) {
            onProgress?.('Auto-scrolling page...');
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: autoScrollHydrate });
        }
        let capturedPopups = [];
        if (mergedOpts.probeInteractive) {
            onProgress?.('Probing expandables & popups...');
            const probeRes = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: probeInteractiveStates,
                args: [{
                    maxInteractions: 20,
                    settleMs: Math.max(50, Math.min(3000, Number(mergedOpts.probeWaitMs) || 250)),
                    customSelector: mergedOpts.customTriggerSelector || ''
                }]
            });
            capturedPopups = (probeRes?.[0]?.result?.items || []).map(({ id, kind, label, text, bytes }) => ({ id, kind, label, text, bytes }));
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: cleanupInteractiveProbes }).catch(() => {});
        }
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            files: ['lib/finder.js']
        });
        await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: installLocatorHelpers
        });
        const results = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            func: extractPageMetadata
        });
        const meta = results?.[0]?.result;
        if (!meta) throw new Error('Failed to extract metadata.');
        if (capturedPopups.length > 0) {
            meta.counts.capturedPopups = capturedPopups.length;
            meta.capturedPopups = capturedPopups;
        }
        const json = JSON.stringify(meta, null, 2);
        const extra = capturedPopups.length > 0 ? ` • ${capturedPopups.length} popups` : '';
        return {
            content: json,
            ext: 'json',
            mime: 'application/json',
            label: `${meta.counts.controls} controls • ${meta.counts.links} links${extra}`,
            audit: capturedPopups.length > 0 ? { pageUrl: tab.url, popupsArchived: capturedPopups.length, assetsFailed: 0, failedUrls: [], capturedItems: capturedPopups } : null
        };
    }

    throw new Error('Unknown extraction mode.');
}

if (typeof document !== 'undefined' && typeof document.getElementById === 'function' && document.getElementById('modeSelect')) {
    const modeSelect = document.getElementById('modeSelect');
    const downloadBtn = document.getElementById('downloadBtn');
    const copyBtn = document.getElementById('copyBtn');
    const pickerBtn = document.getElementById('pickerBtn');
    const statusDiv = document.getElementById('status');
    const statsDiv = document.getElementById('stats');
    const statSize = document.getElementById('statSize');
    const statInfo = document.getElementById('statInfo');
    const previewArea = document.getElementById('preview');

    const isSidePanel = document.body?.dataset?.uiContext === 'sidepanel';
    const offlineOptionsPanel = document.getElementById('offlineOptionsPanel');
    const crawlOptionsPanel = document.getElementById('crawlOptionsPanel');
    const cancelBtn = document.getElementById('cancelBtn');
    const crawlMaxPagesEl = document.getElementById('crawlMaxPages');
    const crawlMaxDepthEl = document.getElementById('crawlMaxDepth');
    const crawlSettleMsEl = document.getElementById('crawlSettleMs');
    const crawlCustomRoutesEl = document.getElementById('crawlCustomRoutes');
    const crawlSharedAssetsEl = document.getElementById('crawlSharedAssets');
    const probeSubConfigEl = document.getElementById('probeSubConfig');
    const customTriggerSelectorEl = document.getElementById('optCustomTriggerSelector');
    const probeWaitMsEl = document.getElementById('optProbeWaitMs');
    const presetBar = document.getElementById('presetBar');
    const presetHostLabel = document.getElementById('presetHostLabel');
    const resetPresetBtn = document.getElementById('resetPresetBtn');
    const auditCard = document.getElementById('auditCard');
    const auditPills = document.getElementById('auditPills');
    const failedUrlsBox = document.getElementById('failedUrlsBox');
    const copyYamlFlowBtn = document.getElementById('copyYamlFlowBtn');
    const sendToRePlayBtn = document.getElementById('sendToRePlayBtn');
    let activeAbortController = null;
    let activeHostname = null;
    let lastCapturedYaml = '';
    const optMap = {
        neutralizeExternalIframes: document.getElementById('optNeutralizeIframes'),
        pruneUnusedFonts: document.getElementById('optPruneFonts'),
        inlineDataAssets: document.getElementById('optInlineDataAssets'),
        compressImages: document.getElementById('optCompressImages'),
        autoScroll: document.getElementById('optAutoScroll'),
        probeInteractive: document.getElementById('optProbeInteractive'),
        offlineInteractive: document.getElementById('optOfflineInteractive'),
        keepScripts: document.getElementById('optKeepScripts')
    };

    function readOfflineOptions() {
        const out = { ...DEFAULT_OFFLINE_OPTIONS };
        for (const [key, el] of Object.entries(optMap)) {
            if (el) out[key] = !!el.checked;
        }
        out.customTriggerSelector = (customTriggerSelectorEl?.value || '').trim();
        out.probeWaitMs = Math.max(50, Math.min(3000, Number(probeWaitMsEl?.value) || 250));
        return out;
    }

    function readCrawlOptions() {
        return {
            maxPages: Math.max(1, Math.min(50, Number(crawlMaxPagesEl?.value) || 10)),
            maxDepth: Math.max(0, Math.min(2, Number(crawlMaxDepthEl?.value ?? 1))),
            settleMs: Math.max(0, Math.min(10000, Number(crawlSettleMsEl?.value ?? 1200))),
            sharedAssetsFolder: crawlSharedAssetsEl ? !!crawlSharedAssetsEl.checked : true,
            customRoutesText: crawlCustomRoutesEl?.value || ''
        };
    }

    const modeButtons = Array.from(document.querySelectorAll('[data-mode]'));
    const presetChips = Array.from(document.querySelectorAll('[data-preset]'));
    const telemetryHostEl = document.getElementById('telemetryHost');
    const telemetryChipsEl = document.getElementById('telemetryChips');
    const refreshTelemetryBtn = document.getElementById('refreshTelemetryBtn');
    const inspectorCard = document.getElementById('inspectorCard');
    const inspectorMeta = document.getElementById('inspectorMeta');
    const copyPreviewBtn = document.getElementById('copyPreviewBtn');
    const expandPreviewBtn = document.getElementById('expandPreviewBtn');
    let lastPreviewRaw = '';

    function flashButtonDone(btn, doneLabel) {
        if (!btn) return;
        const span = btn.querySelector('span');
        if (!btn.dataset.origLabel) {
            btn.dataset.origLabel = span ? span.textContent : btn.textContent;
        }
        if (btn._flashTimer) clearTimeout(btn._flashTimer);
        btn.classList.add('is-done');
        if (span) span.textContent = doneLabel;
        else btn.textContent = doneLabel;
        btn._flashTimer = setTimeout(() => {
            btn.classList.remove('is-done');
            const restore = btn.dataset.origLabel || '';
            if (span) span.textContent = restore;
            else btn.textContent = restore;
            delete btn.dataset.origLabel;
            btn._flashTimer = null;
        }, 1600);
    }

    function selectMode(modeVal) {
        if (!modeSelect.querySelector(`option[value="${modeVal}"]`)) return;
        modeSelect.value = modeVal;
        syncOptionsVisibility();
    }

    modeButtons.forEach(btn => {
        btn.addEventListener('click', () => selectMode(btn.dataset.mode));
    });

    const QUICK_PRESET_MAP = {
        fast: {
            mode: 'offline-html',
            opts: { neutralizeExternalIframes: true, pruneUnusedFonts: true, inlineDataAssets: false, compressImages: false, autoScroll: false, probeInteractive: false, offlineInteractive: false, keepScripts: false }
        },
        'zero-leak': {
            mode: 'offline-html',
            opts: { neutralizeExternalIframes: true, pruneUnusedFonts: true, inlineDataAssets: true, compressImages: true, autoScroll: false, probeInteractive: false, offlineInteractive: false, keepScripts: false }
        },
        deep: {
            mode: 'offline-html',
            opts: { neutralizeExternalIframes: true, pruneUnusedFonts: true, inlineDataAssets: true, compressImages: false, autoScroll: true, probeInteractive: true, offlineInteractive: true, keepScripts: false }
        },
        ai: {
            mode: 'markdown',
            opts: { autoScroll: true, probeInteractive: true }
        }
    };

    presetChips.forEach(chip => {
        chip.addEventListener('click', () => {
            const key = chip.dataset.preset;
            const cfg = QUICK_PRESET_MAP[key];
            if (!cfg) return;
            presetChips.forEach(c => c.classList.toggle('active', c === chip));
            applySavedOptions(cfg.opts);
            if (key === 'ai') selectMode('markdown');
            else if (modeSelect.value !== 'site-crawl') selectMode('offline-html');
            persistOfflineOptions();
            setStatus(`Applied "${chip.textContent}" preset`, 'info');
        });
    });

    async function loadPageTelemetry() {
        if (!telemetryHostEl || !telemetryChipsEl) return;
        try {
            const tab = await getActiveTab();
            const host = new URL(tab.url).hostname;
            telemetryHostEl.textContent = host;
            const res = await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: inspectPageTelemetry
            });
            const t = res?.[0]?.result;
            if (!t) return;
            telemetryChipsEl.innerHTML = '';
            const addChip = (label, hi = false) => {
                const s = document.createElement('span');
                s.className = hi ? 't-chip highlight' : 't-chip';
                s.textContent = label;
                telemetryChipsEl.appendChild(s);
            };
            addChip(`${t.domNodes.toLocaleString()} nodes`);
            addChip(`${t.images} imgs${t.lazyImages > 0 ? ` (${t.lazyImages} lazy)` : ''}`, t.lazyImages > 0);
            if (t.externalIframes > 0) addChip(`${t.externalIframes} ext iframe`, true);
            if (t.interactiveTriggers > 0) addChip(`${t.interactiveTriggers} triggers`, true);
            if (t.externalIframes === 0 && t.interactiveTriggers === 0) addChip('Static page');
        } catch (e) {
            telemetryHostEl.textContent = 'Restricted or inactive page';
            telemetryChipsEl.innerHTML = '<span class="t-chip">Open an http/https tab</span>';
        }
    }

    refreshTelemetryBtn?.addEventListener('click', loadPageTelemetry);

    copyPreviewBtn?.addEventListener('click', async () => {
        if (!lastPreviewRaw) return;
        try {
            await navigator.clipboard.writeText(lastPreviewRaw);
            flashButtonDone(copyPreviewBtn, '✓ Copied');
        } catch (e) {}
    });

    expandPreviewBtn?.addEventListener('click', () => {
        if (!inspectorCard) return;
        const expanded = inspectorCard.classList.toggle('expanded');
        expandPreviewBtn.textContent = expanded ? 'Collapse' : 'Expand';
    });

    function syncOptionsVisibility() {
        const curMode = modeSelect.value;
        modeButtons.forEach(btn => {
            const on = btn.dataset.mode === curMode;
            btn.classList.toggle('active', on);
            btn.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        const showOpts = ['offline-html', 'site-crawl', 'markdown', 'json-meta'].includes(curMode);
        const isCrawl = curMode === 'site-crawl';
        if (offlineOptionsPanel) {
            offlineOptionsPanel.style.display = showOpts ? 'block' : 'none';
        }
        if (crawlOptionsPanel) {
            crawlOptionsPanel.style.display = isCrawl ? 'block' : 'none';
        }
        if (probeSubConfigEl) {
            probeSubConfigEl.style.display = optMap.probeInteractive?.checked ? 'grid' : 'none';
        }
        const copySpan = copyBtn.querySelector('span');
        if (copySpan) copySpan.textContent = isCrawl ? 'Copy Report' : 'Copy';
        else copyBtn.textContent = isCrawl ? 'Copy Report' : 'Copy';
        if (modeHintEl) modeHintEl.textContent = MODE_HINTS[curMode] || '';
    }

    function applySavedOptions(saved) {
        if (!saved) return;
        for (const [key, el] of Object.entries(optMap)) {
            if (el && typeof saved[key] === 'boolean') el.checked = saved[key];
        }
        if (customTriggerSelectorEl && typeof saved.customTriggerSelector === 'string') {
            customTriggerSelectorEl.value = saved.customTriggerSelector;
        }
        if (probeWaitMsEl && Number(saved.probeWaitMs) >= 50) {
            probeWaitMsEl.value = String(saved.probeWaitMs);
        }
        if (crawlCustomRoutesEl && typeof saved.customRoutesText === 'string') {
            crawlCustomRoutesEl.value = saved.customRoutesText;
        }
        if (crawlSharedAssetsEl && typeof saved.sharedAssetsFolder === 'boolean') {
            crawlSharedAssetsEl.checked = saved.sharedAssetsFolder;
        }
        syncOptionsVisibility();
    }

    function persistOfflineOptions() {
        const opts = { ...readOfflineOptions(), customRoutesText: crawlCustomRoutesEl?.value || '', sharedAssetsFolder: crawlSharedAssetsEl ? !!crawlSharedAssetsEl.checked : true };
        try {
            chrome.storage?.local?.set({ [OFFLINE_OPTIONS_STORAGE_KEY]: opts });
            if (activeHostname) {
                chrome.storage?.local?.get(DOMAIN_PRESETS_STORAGE_KEY, (res) => {
                    const presets = res?.[DOMAIN_PRESETS_STORAGE_KEY] || {};
                    presets[activeHostname] = opts;
                    chrome.storage?.local?.set({ [DOMAIN_PRESETS_STORAGE_KEY]: presets });
                });
            }
        } catch (e) {}
    }

    function renderAuditCard(audit) {
        if (!auditCard || !auditPills) return;
        if (!audit) {
            auditCard.style.display = 'none';
            return;
        }
        auditPills.innerHTML = '';
        const addPill = (text, cls = '') => {
            const sp = document.createElement('span');
            sp.className = `pill ${cls}`.trim();
            sp.textContent = text;
            auditPills.appendChild(sp);
            return sp;
        };
        addPill(audit.iframesNeutralized > 0 ? `0 leaks (${audit.iframesNeutralized} iframe)` : '0 leaks', 'ok');
        if (audit.fontsPruned > 0) addPill(`${audit.fontsPruned} fonts pruned`, 'ok');
        if (audit.popupsArchived > 0) addPill(`${audit.popupsArchived} popups/states`, 'ok');
        if (audit.sharedAssetsCount > 0) addPill(`${audit.sharedAssetsCount} shared assets`, 'ok');

        if (audit.assetsFailed > 0) {
            const failPill = addPill(`${audit.assetsFailed} failed (click)`, 'warn');
            failPill.addEventListener('click', () => {
                if (failedUrlsBox) {
                    failedUrlsBox.style.display = failedUrlsBox.style.display === 'block' ? 'none' : 'block';
                }
            });
            if (failedUrlsBox) {
                failedUrlsBox.textContent = (audit.failedUrls || [])
                    .map(f => `[${f.reason}] ${f.url}`)
                    .join('\n') || `${audit.assetsFailed} asset(s) failed to fetch.`;
                failedUrlsBox.style.display = 'none';
            }
        } else {
            addPill('0 failed', 'ok');
            if (failedUrlsBox) failedUrlsBox.style.display = 'none';
        }

        const withSelectors = (audit.capturedItems || []).filter(i => i.selector);
        if (copyYamlFlowBtn && withSelectors.length > 0) {
            lastCapturedYaml = buildYamlAutomatorScenario(audit.pageUrl, withSelectors);
            copyYamlFlowBtn.style.display = 'block';
            if (sendToRePlayBtn) sendToRePlayBtn.style.display = 'block';
        } else if (copyYamlFlowBtn) {
            lastCapturedYaml = '';
            copyYamlFlowBtn.style.display = 'none';
            if (sendToRePlayBtn) sendToRePlayBtn.style.display = 'none';
        }
        auditCard.style.display = 'block';
    }

    copyYamlFlowBtn?.addEventListener('click', async () => {
        if (!lastCapturedYaml) return;
        try {
            await navigator.clipboard.writeText(lastCapturedYaml);
            setStatus('Copied YAML Automator workflow to clipboard!', 'success');
        } catch (e) {
            setStatus('Failed to copy YAML workflow.', 'error');
        }
    });

    const REPLAY_EXT_ID_KEY = 'recollector_replay_ext_id';
    const replayPairBar = document.getElementById('replayPairBar');
    const replayIdInput = document.getElementById('replayIdInput');
    const confirmPairBtn = document.getElementById('confirmPairBtn');
    const cancelPairBtn = document.getElementById('cancelPairBtn');

    function dispatchToRePlay(replayId) {
        if (!lastCapturedYaml || !replayId) return;
        try {
            chrome.runtime.sendMessage(
                replayId,
                { type: 'RECOLLECTOR_HANDOFF', payloadType: 'scenario', data: lastCapturedYaml },
                (resp) => {
                    if (chrome.runtime.lastError || !resp?.ok) {
                        setStatus('Could not reach Re:Play ID (check ID or use Copy YAML).', 'error');
                        chrome.storage?.local?.remove?.(REPLAY_EXT_ID_KEY);
                        replayPairBar?.classList.remove('hidden');
                        replayIdInput?.focus();
                    } else {
                        replayPairBar?.classList.add('hidden');
                        setStatus(`Sent captured flow directly to Re:Play v${resp.version || ''}!`, 'success');
                    }
                }
            );
        } catch (err) {
            setStatus(`Re:Play handoff error: ${err.message}`, 'error');
        }
    }

    function commitPairAndSend() {
        const cleanId = String(replayIdInput?.value || '').trim();
        if (!cleanId) { setStatus('Please paste your Re:Play Extension ID.', 'error'); return; }
        chrome.storage?.local?.set?.({ [REPLAY_EXT_ID_KEY]: cleanId });
        dispatchToRePlay(cleanId);
    }

    confirmPairBtn?.addEventListener('click', commitPairAndSend);
    cancelPairBtn?.addEventListener('click', () => replayPairBar?.classList.add('hidden'));
    replayIdInput?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); commitPairAndSend(); }
        else if (e.key === 'Escape') { e.preventDefault(); replayPairBar?.classList.add('hidden'); }
    });

    sendToRePlayBtn?.addEventListener('click', async () => {
        if (!lastCapturedYaml) return;
        const stored = await new Promise((resolve) => {
            if (!chrome.storage?.local) return resolve({});
            chrome.storage.local.get([REPLAY_EXT_ID_KEY], (r) => resolve(r || {}));
        });
        const replayId = (stored[REPLAY_EXT_ID_KEY] || '').trim();
        if (!replayId) {
            replayPairBar?.classList.remove('hidden');
            replayIdInput?.focus();
            setStatus('Paste your Re:Play Extension ID below and click Pair & Send.', 'info');
            return;
        }
        dispatchToRePlay(replayId);
    });

    // --- v3.4.0: Accessibility Drawer Parity (with Re:Play v5.5+) ---
    const A11Y_STORAGE_KEY = 'recollector_a11y_cfg';
    const DEFAULT_A11Y = { fontScale: 'normal', highContrast: false, reducedMotion: false };
    const a11yToggleBtn = document.getElementById('a11yToggleBtn');
    const a11yDrawer = document.getElementById('a11yDrawer');
    const resetA11yBtn = document.getElementById('resetA11yBtn');
    const scaleCompactBtn = document.getElementById('scaleCompactBtn');
    const scaleNormalBtn = document.getElementById('scaleNormalBtn');
    const scaleLargeBtn = document.getElementById('scaleLargeBtn');
    const highContrastChk = document.getElementById('highContrastChk');
    const reducedMotionChk = document.getElementById('reducedMotionChk');
    const chromeKeysBtn = document.getElementById('chromeKeysBtn');
    let a11yCfg = { ...DEFAULT_A11Y };

    function applyA11y(cfg, persist = true) {
        a11yCfg = { ...DEFAULT_A11Y, ...(cfg || {}) };
        document.body.dataset.scale = a11yCfg.fontScale || 'normal';
        document.body.dataset.contrast = a11yCfg.highContrast ? 'high' : 'normal';
        document.body.dataset.motion = a11yCfg.reducedMotion ? 'reduced' : 'normal';
        scaleCompactBtn?.classList.toggle('active', a11yCfg.fontScale === 'compact');
        scaleNormalBtn?.classList.toggle('active', a11yCfg.fontScale === 'normal');
        scaleLargeBtn?.classList.toggle('active', a11yCfg.fontScale === 'large');
        if (highContrastChk) highContrastChk.checked = Boolean(a11yCfg.highContrast);
        if (reducedMotionChk) reducedMotionChk.checked = Boolean(a11yCfg.reducedMotion);
        if (persist) chrome.storage?.local?.set?.({ [A11Y_STORAGE_KEY]: a11yCfg });
    }

    chrome.storage?.local?.get?.([A11Y_STORAGE_KEY], (r) => applyA11y(r?.[A11Y_STORAGE_KEY], false));
    a11yToggleBtn?.addEventListener('click', () => {
        const open = a11yDrawer?.classList.toggle('hidden') === false;
        a11yToggleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    scaleCompactBtn?.addEventListener('click', () => applyA11y({ ...a11yCfg, fontScale: 'compact' }));
    scaleNormalBtn?.addEventListener('click', () => applyA11y({ ...a11yCfg, fontScale: 'normal' }));
    scaleLargeBtn?.addEventListener('click', () => applyA11y({ ...a11yCfg, fontScale: 'large' }));
    highContrastChk?.addEventListener('change', () => applyA11y({ ...a11yCfg, highContrast: highContrastChk.checked }));
    reducedMotionChk?.addEventListener('change', () => applyA11y({ ...a11yCfg, reducedMotion: reducedMotionChk.checked }));
    chromeKeysBtn?.addEventListener('click', () => chrome.tabs?.create?.({ url: 'chrome://extensions/shortcuts' }));
    resetA11yBtn?.addEventListener('click', () => applyA11y(DEFAULT_A11Y, true));
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && a11yDrawer && !a11yDrawer.classList.contains('hidden')) {
            a11yDrawer.classList.add('hidden');
            a11yToggleBtn?.setAttribute('aria-expanded', 'false');
        }
    });


    resetPresetBtn?.addEventListener('click', () => {
        applySavedOptions({ ...DEFAULT_OFFLINE_OPTIONS, customRoutesText: '', sharedAssetsFolder: true });
        if (activeHostname) {
            try {
                chrome.storage?.local?.get(DOMAIN_PRESETS_STORAGE_KEY, (res) => {
                    const presets = res?.[DOMAIN_PRESETS_STORAGE_KEY] || {};
                    delete presets[activeHostname];
                    chrome.storage?.local?.set({ [DOMAIN_PRESETS_STORAGE_KEY]: presets });
                });
            } catch (e) {}
        }
        setStatus('Reset options to defaults.', 'info');
    });

    for (const el of Object.values(optMap)) {
        el?.addEventListener('change', () => {
            presetChips.forEach(c => c.classList.remove('active'));
            syncOptionsVisibility();
            persistOfflineOptions();
        });
    }
    customTriggerSelectorEl?.addEventListener('input', persistOfflineOptions);
    probeWaitMsEl?.addEventListener('change', persistOfflineOptions);
    modeSelect.addEventListener('change', syncOptionsVisibility);
    syncOptionsVisibility();

    crawlCustomRoutesEl?.addEventListener('input', persistOfflineOptions);
    crawlSharedAssetsEl?.addEventListener('change', persistOfflineOptions);

    async function syncActiveTabContext() {
        try {
            const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
            if (tab?.url && isAllowedUrl(tab.url)) {
                const nextHost = new URL(tab.url).hostname;
                const hostChanged = nextHost !== activeHostname;
                activeHostname = nextHost;
                if (presetBar && presetHostLabel) {
                    presetHostLabel.textContent = `Preset: ${activeHostname}`;
                    presetBar.style.display = 'flex';
                }
                if (hostChanged) {
                    chrome.storage?.local?.get([OFFLINE_OPTIONS_STORAGE_KEY, DOMAIN_PRESETS_STORAGE_KEY], (res) => {
                        const domainSaved = res?.[DOMAIN_PRESETS_STORAGE_KEY]?.[activeHostname] || null;
                        applySavedOptions(domainSaved || res?.[OFFLINE_OPTIONS_STORAGE_KEY]);
                    });
                }
            } else {
                activeHostname = null;
                if (presetBar) presetBar.style.display = 'none';
            }
        } catch (e) {}
        loadPageTelemetry();
    }

    syncActiveTabContext();

    if (isSidePanel && typeof chrome !== 'undefined' && chrome.tabs) {
        chrome.tabs.onActivated?.addListener(() => {
            syncActiveTabContext();
        });
        chrome.tabs.onUpdated?.addListener((_tabId, changeInfo, tab) => {
            if (tab?.active && changeInfo?.status === 'complete') {
                syncActiveTabContext();
            }
        });
    }

    const statusBar = document.getElementById('statusBar');
    const progressTrack = document.getElementById('progressTrack');
    const modeHintEl = document.getElementById('modeHint');
    const themeToggleBtn = document.getElementById('themeToggleBtn');

    const MODE_HINTS = {
        'offline-html': 'Self-contained HTML with inlined CSS, images, pruned fonts & zero network leaks.',
        'site-crawl': 'Crawls internal routes via background tab and bundles into a deduplicated offline ZIP.',
        'full-dom': 'Live DOM serialization including Shadow DOM, adopted styles, canvas & input states.',
        'clean-html': 'XSS-safe stripped HTML via DOMPurify while preserving automation locators.',
        'markdown': 'Clean AI-ready Markdown via Defuddle + Readability + Turndown (+ optional popups).',
        'aria-snapshot': 'Playwright-style hierarchical accessibility tree with deterministic element refs.',
        'json-meta': 'Structured metadata, headings, tables, links, controls & captured popups in JSON.'
    };

    const THEME_STORAGE_KEY = 'htmlExtractorTheme';
    const SUN_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
    const MOON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';

    function applyTheme(theme) {
        const next = theme === 'light' ? 'light' : 'dark';
        document.body.dataset.theme = next;
        if (themeToggleBtn) {
            themeToggleBtn.innerHTML = next === 'light' ? MOON_SVG : SUN_SVG;
            themeToggleBtn.title = next === 'light' ? 'Switch to Dark mode' : 'Switch to Light mode';
        }
    }

    themeToggleBtn?.addEventListener('click', () => {
        const next = document.body.dataset.theme === 'light' ? 'dark' : 'light';
        applyTheme(next);
        try { chrome.storage?.local?.set({ [THEME_STORAGE_KEY]: next }); } catch (e) {}
    });

    try {
        chrome.storage?.local?.get(THEME_STORAGE_KEY, (res) => {
            if (res?.[THEME_STORAGE_KEY]) applyTheme(res[THEME_STORAGE_KEY]);
        });
    } catch (e) {}

    function setProgressActive(active) {
        if (progressTrack) progressTrack.classList.toggle('active', !!active);
    }

    function setStatus(msg, type = 'info') {
        statusDiv.textContent = msg;
        statusDiv.className = `status ${type}`;
        if (statusBar) {
            statusBar.className = `status-bar${msg ? ' has-msg' : ''} is-${type}`;
        }
    }

    function updateStats(content, label, customPreviewText = null) {
        const bytes = (content instanceof Uint8Array) ? content.byteLength : new Blob([content]).size;
        const kb = (bytes / 1024).toFixed(1);
        statSize.textContent = `${kb} KB`;
        statInfo.textContent = label;
        statsDiv.style.display = 'flex';
        const rawPreview = customPreviewText !== null ? customPreviewText : String(content);
        lastPreviewRaw = rawPreview;
        const headSlice = rawPreview.slice(0, 4096).replace(/^\s*\n+/g, '');
        previewArea.value = headSlice.slice(0, 2000) + (rawPreview.length > 2000 ? '\n... (truncated preview)' : '');
        if (inspectorCard) {
            inspectorCard.style.display = 'block';
            let lineCount = rawPreview ? 1 : 0;
            for (let i = 0; i < rawPreview.length; i++) {
                if (rawPreview.charCodeAt(i) === 10) lineCount++;
            }
            const estTokens = Math.max(1, Math.round(rawPreview.length / 4));
            if (inspectorMeta) {
                inspectorMeta.textContent = `Preview • ${lineCount.toLocaleString()} lines • ~${estTokens.toLocaleString()} tokens`;
            }
        } else {
            previewArea.style.display = 'block';
        }
    }

    // Restore last persisted job status from background worker
    sendBackgroundMessage({ type: 'GET_JOB_STATE' }).then((res) => {
        const st = res?.state;
        if (!st || !st.message) return;
        if (st.mode && modeSelect.querySelector(`option[value="${st.mode}"]`)) {
            modeSelect.value = st.mode;
            syncOptionsVisibility();
        }
        if (st.sizeBytes > 0 && st.label) {
            statSize.textContent = `${(st.sizeBytes / 1024).toFixed(1)} KB`;
            statInfo.textContent = st.label;
            statsDiv.style.display = 'flex';
        }
        setStatus(st.message, st.status === 'error' ? 'error' : st.status === 'success' ? 'success' : 'info');
    });

    cancelBtn?.addEventListener('click', () => {
        if (activeAbortController) {
            activeAbortController.abort();
            setStatus('Cancelling crawl...', 'info');
        }
    });

    async function handleAction(actionType) {
        if (activeAbortController) return;
        const mode = modeSelect.value;
        downloadBtn.disabled = true;
        copyBtn.disabled = true;
        activeAbortController = new AbortController();
        if (cancelBtn && mode === 'site-crawl') {
            cancelBtn.style.display = 'block';
        }
        setProgressActive(true);
        setStatus(mode === 'site-crawl' ? 'Starting multi-page crawl...' : 'Extracting...', 'info');
        sendBackgroundMessage({ type: 'UPDATE_JOB_STATE', patch: { status: 'running', mode, message: 'Extracting...' } });

        try {
            const tab = await getActiveTab();
            const offlineOpts = readOfflineOptions();
            const crawlOpts = readCrawlOptions();
            const { content, previewText, isBinary, ext, mime, label, audit } = await runExtraction(tab, mode, msg => {
                setStatus(msg, 'info');
                sendBackgroundMessage({ type: 'UPDATE_JOB_STATE', patch: { status: 'running', mode, message: msg } });
            }, offlineOpts, crawlOpts, activeAbortController.signal);
            updateStats(content, label, previewText ?? null);
            renderAuditCard(audit || null);
            const sizeBytes = (content instanceof Uint8Array) ? content.byteLength : new Blob([content]).size;

            if (actionType === 'copy') {
                const textToCopy = isBinary ? (previewText || '') : content;
                await navigator.clipboard.writeText(textToCopy);
                const msg = isBinary ? `Copied crawl report JSON (${label})!` : `Copied ${label} to clipboard!`;
                setStatus(msg, 'success');
                flashButtonDone(copyBtn, '✓ Copied!');
                sendBackgroundMessage({ type: 'UPDATE_JOB_STATE', patch: { status: 'success', mode, message: msg, label, sizeBytes } });
            } else {
                const blob = new Blob([content], { type: isBinary ? mime : `${mime};charset=utf-8` });

                let hostname = 'extracted';
                try {
                    hostname = (new URL(tab.url).hostname || 'local-file').replace(/[^a-zA-Z0-9.-]/g, '_');
                } catch (e) {}

                const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
                const filename = `${hostname}-${mode}-${timestamp}.${ext}`;

                if (isBinary || blob.size >= 2 * 1024 * 1024) {
                    const objUrl = URL.createObjectURL(blob);
                    const dlRes = await sendBackgroundMessage({ type: 'START_DOWNLOAD', url: objUrl, filename, saveAs: isSidePanel });
                    if (!dlRes || !dlRes.ok) {
                        setStatus('Error: ' + (dlRes?.error || 'Download failed (service worker unavailable)'), 'error');
                        sendBackgroundMessage({ type: 'UPDATE_JOB_STATE', patch: { status: 'error', mode, message: 'Error: ' + (dlRes?.error || 'Download failed') } });
                    } else {
                        const msg = `Saved ${filename}`;
                        setStatus(msg, 'success');
                        flashButtonDone(downloadBtn, '✓ Saved!');
                        sendBackgroundMessage({ type: 'UPDATE_JOB_STATE', patch: { status: 'success', mode, message: msg, label, sizeBytes, filename } });
                    }
                    setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
                } else {
                    const dataUrl = await blobToDataUrl(blob);
                    const dlRes = await sendBackgroundMessage({ type: 'START_DOWNLOAD', url: dataUrl, filename, saveAs: true });
                    if (!dlRes || !dlRes.ok) {
                        setStatus('Error: ' + (dlRes?.error || 'Download failed (service worker unavailable)'), 'error');
                        sendBackgroundMessage({ type: 'UPDATE_JOB_STATE', patch: { status: 'error', mode, message: 'Error: ' + (dlRes?.error || 'Download failed') } });
                    } else {
                        const msg = `Saved ${filename}`;
                        setStatus(msg, 'success');
                        flashButtonDone(downloadBtn, '✓ Saved!');
                        sendBackgroundMessage({ type: 'UPDATE_JOB_STATE', patch: { status: 'success', mode, message: msg, label, sizeBytes, filename } });
                    }
                }
            }
        } catch (error) {
            setStatus('Error: ' + error.message, 'error');
            sendBackgroundMessage({ type: 'UPDATE_JOB_STATE', patch: { status: 'error', mode, message: 'Error: ' + error.message } });
        } finally {
            setProgressActive(false);
            activeAbortController = null;
            if (cancelBtn) cancelBtn.style.display = 'none';
            downloadBtn.disabled = false;
            copyBtn.disabled = false;
        }
    }

    downloadBtn.addEventListener('click', () => handleAction('download'));
    copyBtn.addEventListener('click', () => handleAction('copy'));


    const bundleSummaryEl = document.getElementById('bundleSummary');
    const bundleListEl = document.getElementById('bundleList');
    const addBundleViewBtn = document.getElementById('addBundleViewBtn');
    const exportBundleBtn = document.getElementById('exportBundleBtn');
    const clearBundleBtn = document.getElementById('clearBundleBtn');
    const manualBundleViews = [];

    function renderBundleList() {
        if (bundleSummaryEl) {
            bundleSummaryEl.textContent = `Manual Multi-State Bundle (${manualBundleViews.length} view${manualBundleViews.length === 1 ? '' : 's'})`;
        }
        if (bundleListEl) {
            bundleListEl.innerHTML = '';
            manualBundleViews.forEach((v, idx) => {
                const li = document.createElement('li');
                let shortPath = v.url;
                try { shortPath = new URL(v.url).pathname || '/'; } catch (e) {}
                li.textContent = `${idx + 1}. ${v.title || shortPath} (${shortPath})`;
                li.title = v.url;
                bundleListEl.appendChild(li);
            });
        }
        if (exportBundleBtn) exportBundleBtn.disabled = manualBundleViews.length === 0;
        if (clearBundleBtn) clearBundleBtn.disabled = manualBundleViews.length === 0;
    }

    addBundleViewBtn?.addEventListener('click', async () => {
        addBundleViewBtn.disabled = true;
        setStatus('Capturing current view into bundle...', 'info');
        try {
            const tab = await getActiveTab();
            const offlineOpts = readOfflineOptions();
            const res = await runExtraction(tab, 'offline-html', msg => setStatus(msg, 'info'), offlineOpts);
            manualBundleViews.push({
                url: tab.url,
                title: tab.title || '',
                html: res.content,
                stats: res.stats,
                addedAt: new Date().toISOString()
            });
            renderBundleList();
            renderAuditCard(res.audit || null);
            setStatus(`Added view #${manualBundleViews.length} to bundle!`, 'success');
        } catch (err) {
            setStatus('Error: ' + err.message, 'error');
        } finally {
            addBundleViewBtn.disabled = false;
        }
    });

    exportBundleBtn?.addEventListener('click', async () => {
        if (manualBundleViews.length === 0) return;
        exportBundleBtn.disabled = true;
        setStatus('Packaging manual bundle ZIP...', 'info');
        try {
            const sharedAssetsFolder = crawlSharedAssetsEl ? !!crawlSharedAssetsEl.checked : true;
            const res = await SiteCrawler.buildManualBundleZip(manualBundleViews, { sharedAssetsFolder });
            const blob = new Blob([res.zipBytes], { type: 'application/zip' });
            let host = 'bundle';
            try { host = new URL(manualBundleViews[0].url).hostname.replace(/[^a-zA-Z0-9.-]/g, '_'); } catch (e) {}
            const ts = new Date().toISOString().replace(/[:.]/g, '-');
            const filename = `${host}-manual-bundle-${ts}.zip`;
            const objUrl = URL.createObjectURL(blob);
            const dlRes = await sendBackgroundMessage({ type: 'START_DOWNLOAD', url: objUrl, filename, saveAs: isSidePanel });
            setTimeout(() => URL.revokeObjectURL(objUrl), 60000);
            if (!dlRes || !dlRes.ok) {
                setStatus('Error: ' + (dlRes?.error || 'Download failed (service worker unavailable)'), 'error');
            } else {
                const label = `Bundle ZIP (${res.report.viewsCount} views • ${res.report.sharedAssetsCount} shared)`;
                updateStats(res.zipBytes, label, JSON.stringify(res.report, null, 2));
                setStatus(`Saved ${filename}`, 'success');
            }
        } catch (err) {
            setStatus('Error: ' + err.message, 'error');
        } finally {
            exportBundleBtn.disabled = manualBundleViews.length === 0;
        }
    });

    clearBundleBtn?.addEventListener('click', () => {
        manualBundleViews.length = 0;
        renderBundleList();
        setStatus('Cleared manual bundle.', 'info');
    });

    const consumePendingPicker = () => {
        try {
            chrome.storage?.session?.get('htmlExtractorPendingCmd', (res) => {
                const pending = res?.htmlExtractorPendingCmd;
                if (pending?.cmd === 'picker' && (Date.now() - pending.ts) < 5000) {
                    chrome.storage.session.remove('htmlExtractorPendingCmd');
                    pickerBtn?.click();
                }
            });
        } catch (e) {}
    };
    consumePendingPicker();

    chrome.runtime?.onMessage?.addListener((msg) => {
        if (msg?.type === 'TRIGGER_PICKER_FROM_BG') {
            try { chrome.storage?.session?.remove('htmlExtractorPendingCmd'); } catch (e) {}
            pickerBtn?.click();
        }
    });

    pickerBtn.addEventListener('click', async () => {
        setStatus('Click any element on the page (ESC to cancel)...', 'info');
        try {
            const tab = await getActiveTab();
            await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                files: ['lib/finder.js']
            });
            await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: installLocatorHelpers
            });
            await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: injectElementPicker
            });
            if (!isSidePanel) window.close();
        } catch (error) {
            setStatus('Error: ' + error.message, 'error');
        }
    });
}

// --- INJECTED PAGE FUNCTIONS ---

function installLocatorHelpers() {
    function escapeCssIdent(val) {
        if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') {
            return CSS.escape(val);
        }
        return String(val).replace(/([^\w-])/g, '\\$1');
    }

    function escapeCssAttr(val) {
        return String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    }

    function escapeXPathLiteral(str) {
        const s = String(str);
        if (!s.includes("'")) return `'${s}'`;
        if (!s.includes('"')) return `"${s}"`;
        return `concat('${s.split("'").join("', \"'\", '")}')`;
    }

    function isUnstableId(id) {
        return /^(headlessui-|radix-|:r\d)/i.test(id);
    }

    function isUniqueCss(sel) {
        if (typeof document.querySelectorAll !== 'function') return true;
        try {
            return document.querySelectorAll(sel).length === 1;
        } catch (e) {
            return false;
        }
    }

    function isUniqueXPath(xp) {
        if (typeof document.evaluate !== 'function' || typeof XPathResult === 'undefined') return true;
        try {
            return document.evaluate(`count(${xp})`, document, null, XPathResult.NUMBER_TYPE, null).numberValue === 1;
        } catch (e) {
            return false;
        }
    }

    function isHiddenIconNode(node) {
        if (!node || node.nodeType !== 1) return false;
        if (node.getAttribute('aria-hidden') === 'true') return true;
        if (node.hasAttribute('data-html-extractor-ui')) return true;
        const tag = node.tagName.toUpperCase();
        if (tag === 'SVG' || tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return true;
        const cls = typeof node.className === 'string' ? node.className : '';
        return /\b(material-icons|material-symbols-outlined|material-symbols-rounded)\b/.test(cls);
    }

    function getCleanText(el, skipFormControls = false) {
        if (!el) return '';
        const parts = [];
        function walk(node) {
            if (!node) return;
            if (node.nodeType === 3) {
                parts.push(node.nodeValue);
                return;
            }
            if (node.nodeType !== 1) return;
            if (isHiddenIconNode(node)) return;
            if (skipFormControls && node !== el && /^(SELECT|INPUT|TEXTAREA|BUTTON)$/i.test(node.tagName)) return;
            for (const child of node.childNodes) {
                walk(child);
            }
        }
        walk(el);
        return parts.join(' ').replace(/\s+/g, ' ').trim();
    }

    function getAccessibleName(el) {
        if (!el) return '';
        const ariaLabel = el.getAttribute('aria-label');
        if (ariaLabel && ariaLabel.trim()) return ariaLabel.trim();

        const labelledBy = el.getAttribute('aria-labelledby');
        if (labelledBy && typeof document.getElementById === 'function') {
            const text = labelledBy.split(/\s+/).map(id => getCleanText(document.getElementById(id))).filter(Boolean).join(' ');
            if (text) return text;
        }

        if (el.id && typeof document.querySelector === 'function') {
            try {
                const forLabel = document.querySelector(`label[for="${escapeCssAttr(el.id)}"]`);
                const labelTxt = getCleanText(forLabel, true);
                if (labelTxt) return labelTxt;
            } catch (e) {}
        }

        const wrapLabel = typeof el.closest === 'function' ? el.closest('label') : null;
        if (wrapLabel) {
            const labelTxt = getCleanText(wrapLabel, true);
            if (labelTxt) return labelTxt;
            const prev = wrapLabel.previousElementSibling;
            if (prev && /^(P|SPAN|LABEL|DIV|STRONG)$/i.test(prev.tagName)) {
                const prevTxt = getCleanText(prev, true);
                if (prevTxt) return prevTxt;
            }
        }

        const prevEl = el.previousElementSibling;
        if (prevEl && /^(P|LABEL)$/i.test(prevEl.tagName)) {
            const prevTxt = getCleanText(prevEl, true);
            if (prevTxt) return prevTxt;
        }

        const ownText = getCleanText(el);
        if (ownText) return ownText;

        const placeholder = el.getAttribute('placeholder');
        if (placeholder && placeholder.trim()) return placeholder.trim();

        const imgAlt = getVisibleImgAlt(el);
        if (imgAlt) return imgAlt;

        const title = el.getAttribute('title');
        return title ? title.trim() : '';
    }

    function getVisibleImgAlt(el) {
        if (!el || typeof el.querySelectorAll !== 'function') return '';
        return Array.from(el.querySelectorAll('img[alt]'))
            .filter(img => img.getAttribute('aria-hidden') !== 'true')
            .map(img => (img.getAttribute('alt') || '').trim())
            .filter(Boolean)
            .join(' ');
    }

    function getCssSelector(el) {
        if (!el || el.nodeType !== 1) return '';
        const tag = el.nodeName.toLowerCase();
        const tid = el.getAttribute('data-testid');
        const name = el.getAttribute('name');
        const id = el.id;
        const ariaLabel = el.getAttribute('aria-label');

        const candidates = [];
        if (tid) candidates.push(`[data-testid="${escapeCssAttr(tid)}"]`);
        if (name) candidates.push(`${tag}[name="${escapeCssAttr(name)}"]`);
        if (id && !isUnstableId(id)) candidates.push(`#${escapeCssIdent(id)}`);
        if (ariaLabel) candidates.push(`${tag}[aria-label="${escapeCssAttr(ariaLabel)}"]`);

        for (const sel of candidates) {
            if (isUniqueCss(sel)) return sel;
        }

        if (typeof globalThis.MedvFinder?.finder === 'function' && (typeof el.getRootNode !== 'function' || el.getRootNode() === document)) {
            try {
                const mf = globalThis.MedvFinder;
                const found = mf.finder(el, {
                    root: document.documentElement || document.body,
                    idName: val => !isUnstableId(val) && mf.idName(val),
                    className: cls => !/^(css-|sc-|go\d+|_|!)|(__[A-Za-z0-9]{4,}|\[|:)/.test(cls) && mf.className(cls),
                    attr: (k, v) => k === 'data-testid' || k === 'name' || k === 'aria-label' || k === 'role' || (k === 'type' && v !== 'text'),
                    timeoutMs: 250
                });
                if (found && isUniqueCss(found)) return found;
            } catch (e) {}
        }

        if (id && isUnstableId(id) && isUniqueCss(`#${escapeCssIdent(id)}`)) {
            return `#${escapeCssIdent(id)}`;
        }

        const path = [];
        let cur = el;
        while (cur && cur.nodeType === 1) {
            const curTag = cur.nodeName.toLowerCase();
            if (curTag === 'html' || curTag === 'body') {
                path.unshift(curTag);
                if (curTag === 'body') break;
                cur = cur.parentNode;
                continue;
            }
            const curTid = cur.getAttribute('data-testid');
            if (curTid) {
                const anchor = `[data-testid="${escapeCssAttr(curTid)}"]`;
                if (isUniqueCss(anchor)) {
                    path.unshift(anchor);
                    break;
                }
            }
            if (cur.id && !isUnstableId(cur.id)) {
                const anchor = `#${escapeCssIdent(cur.id)}`;
                if (isUniqueCss(anchor)) {
                    path.unshift(anchor);
                    break;
                }
            }

            let nth = 1;
            let hasSameTagSibling = false;
            let sib = cur.previousElementSibling;
            while (sib) {
                if (sib.nodeName.toLowerCase() === curTag) {
                    nth++;
                    hasSameTagSibling = true;
                }
                sib = sib.previousElementSibling;
            }
            sib = cur.nextElementSibling;
            while (sib) {
                if (sib.nodeName.toLowerCase() === curTag) {
                    hasSameTagSibling = true;
                    break;
                }
                sib = sib.nextElementSibling;
            }

            let step = curTag;
            if (hasSameTagSibling) step += `:nth-of-type(${nth})`;
            path.unshift(step);
            cur = cur.parentNode;
        }
        return path.join(' > ');
    }

    function getXPath(el) {
        if (!el || el.nodeType !== 1) return '';
        const tag = el.nodeName.toLowerCase();
        const tid = el.getAttribute('data-testid');
        const name = el.getAttribute('name');
        const id = el.id;
        const ariaLabel = el.getAttribute('aria-label');

        const candidates = [];
        if (tid) candidates.push(`//*[@data-testid=${escapeXPathLiteral(tid)}]`);
        if (name) candidates.push(`//${tag}[@name=${escapeXPathLiteral(name)}]`);
        if (id && !isUnstableId(id)) candidates.push(`//*[@id=${escapeXPathLiteral(id)}]`);
        if (ariaLabel) candidates.push(`//${tag}[@aria-label=${escapeXPathLiteral(ariaLabel)}]`);
        if (id && isUnstableId(id)) candidates.push(`//*[@id=${escapeXPathLiteral(id)}]`);

        for (const xp of candidates) {
            if (isUniqueXPath(xp)) return xp;
        }

        const parts = [];
        let cur = el;
        while (cur && cur.nodeType === 1) {
            const curTag = cur.nodeName.toLowerCase();
            const curTid = cur.getAttribute('data-testid');
            if (curTid) {
                const anchor = `//*[@data-testid=${escapeXPathLiteral(curTid)}]`;
                if (isUniqueXPath(anchor)) {
                    parts.unshift(anchor);
                    return parts.join('/');
                }
            }
            if (cur.id && !isUnstableId(cur.id)) {
                const anchor = `//*[@id=${escapeXPathLiteral(cur.id)}]`;
                if (isUniqueXPath(anchor)) {
                    parts.unshift(anchor);
                    return parts.join('/');
                }
            }

            let idx = 1;
            let hasSameTagSibling = false;
            let sib = cur.previousElementSibling;
            while (sib) {
                if (sib.nodeName.toLowerCase() === curTag) {
                    idx++;
                    hasSameTagSibling = true;
                }
                sib = sib.previousElementSibling;
            }
            sib = cur.nextElementSibling;
            while (sib) {
                if (sib.nodeName.toLowerCase() === curTag) {
                    hasSameTagSibling = true;
                    break;
                }
                sib = sib.nextElementSibling;
            }
            parts.unshift(hasSameTagSibling ? `${curTag}[${idx}]` : curTag);
            cur = cur.parentNode;
        }
        return '/' + parts.join('/');
    }

    function buildLocators(el) {
        const name = el.getAttribute('name') || null;
        return {
            name,
            css: getCssSelector(el),
            xpath: getXPath(el)
        };
    }

    function formatYamlLocatorSnippet(el, locators) {
        const lines = ['locators:'];
        if (locators.name) lines.push(`  - Name: ${JSON.stringify(locators.name)}`);
        lines.push(`  - CSS: ${JSON.stringify(locators.css)}`);
        lines.push(`  - XPath: ${JSON.stringify(locators.xpath)}`);
        if (el && el.tagName && el.tagName.toUpperCase() === 'SELECT') {
            const opts = Array.from(el.querySelectorAll('option'))
                .map(o => o.textContent.replace(/\s+/g, ' ').trim())
                .filter(Boolean);
            if (opts.length > 0) {
                lines.push(`# Options: ${opts.join(' | ')}`);
            }
        }
        return lines.join('\n');
    }

    globalThis.__htmlExtractorUtils = {
        getCleanText,
        getVisibleImgAlt,
        getAccessibleName,
        getCssSelector,
        getXPath,
        buildLocators,
        formatYamlLocatorSnippet
    };
}

function extractFullDOM(cleanMode = false) {
    function escapeText(val) {
        return String(val).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function escapeAttr(val) {
        return String(val).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
    }

    function getShadowRoot(node) {
        try {
            if (typeof chrome !== 'undefined' && chrome.dom && typeof chrome.dom.openOrClosedShadowRoot === 'function') {
                return chrome.dom.openOrClosedShadowRoot(node);
            }
        } catch (e) {}
        return node.shadowRoot || null;
    }

    function serializeAdoptedStyleSheets(root) {
        if (cleanMode || !root || !root.adoptedStyleSheets || root.adoptedStyleSheets.length === 0) return '';
        let css = '';
        for (const sheet of root.adoptedStyleSheets) {
            try {
                const rules = Array.from(sheet.cssRules || []).map(r => r.cssText).join('\n');
                if (rules) css += `<style data-adopted-stylesheet="true">${rules.replace(/<\/style/gi, '<\\/style')}</style>\n`;
            } catch (e) {}
        }
        return css;
    }

    const voidElements = ['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'];

    function serializeDOM(node) {
        if (!node) return '';
        if (node.nodeType === 3) {
            return escapeText(node.nodeValue || '');
        }
        if (node.nodeType === 8) {
            return `<!--${node.nodeValue || ''}-->`;
        }
        if (node.nodeType === 9) {
            let docStr = '<!DOCTYPE html>\n';
            for (const child of node.childNodes) {
                if (child.nodeType !== 10) {
                    docStr += serializeDOM(child);
                }
            }
            return docStr;
        }
        if (node.nodeType !== 1) return '';
        if (node.hasAttribute && node.hasAttribute('data-html-extractor-ui')) return '';

        const tag = node.tagName.toLowerCase();
        const tagUpper = node.tagName.toUpperCase();
        const inputType = (node.type || '').toLowerCase();
        const isCheckable = tagUpper === 'INPUT' && (inputType === 'checkbox' || inputType === 'radio');

        let str = `<${tag}`;
        for (const attr of node.attributes) {
            const attrName = attr.name.toLowerCase();
            if (attrName === 'value' && ((tagUpper === 'INPUT' && !isCheckable) || tagUpper === 'TEXTAREA' || tagUpper === 'SELECT')) {
                continue;
            }
            if (attrName === 'checked' && isCheckable) {
                continue;
            }
            if (attrName === 'selected' && tagUpper === 'OPTION') {
                continue;
            }
            if (attrName === 'open' && tagUpper === 'DIALOG') {
                continue;
            }
            str += ` ${attr.name}="${escapeAttr(attr.value)}"`;
        }

        if (tagUpper === 'INPUT') {
            if (isCheckable) {
                if (node.checked) str += ' checked="checked"';
            } else if (inputType !== 'file' && inputType !== 'password') {
                str += ` value="${escapeAttr(node.value || '')}"`;
            }
        } else if (tagUpper === 'OPTION') {
            if (node.selected) str += ' selected="selected"';
        } else if (tagUpper === 'DIALOG') {
            if (node.open === true) str += ' open="open"';
        }

        if (!cleanMode && tag === 'img' && node.complete && node.naturalWidth > 0 && node.currentSrc && /^https?:/i.test(node.currentSrc)) {
            const origSrcAttr = node.getAttribute ? node.getAttribute('src') : null;
            if (node.currentSrc !== origSrcAttr) {
                str += ` data-oa-current-src="${escapeAttr(node.currentSrc)}"`;
            }
        }

        let sameOriginIframeDocEl = null;
        if (tag === 'iframe') {
            try {
                sameOriginIframeDocEl = node.contentDocument && node.contentDocument.documentElement;
            } catch (e) {
                sameOriginIframeDocEl = null;
            }
            if (!cleanMode && sameOriginIframeDocEl) {
                const frameHtml = '<!DOCTYPE html>\n' + serializeDOM(sameOriginIframeDocEl);
                str += ` data-oa-srcdoc="${escapeAttr(frameHtml)}"`;
            }
        }

        let taintedCanvas = false;
        if (!cleanMode && tag === 'canvas' && node.width > 0 && node.height > 0 && typeof node.toDataURL === 'function') {
            try {
                const dataUrl = node.toDataURL();
                if (dataUrl) str += ` data-canvas-snapshot="${escapeAttr(dataUrl)}"`;
            } catch (e) {
                taintedCanvas = true;
            }
        }
        str += '>';

        if (voidElements.includes(tag)) {
            return str;
        }

        if (taintedCanvas) {
            str += '<!-- CANVAS TAINTED -->';
        }

        if (tag === 'script' || tag === 'style' || tag === 'noscript') {
            const raw = node.textContent || '';
            const safeRaw = raw.replace(new RegExp(`</${tag}`, 'gi'), `<\\/${tag}`);
            return `${str}${safeRaw}</${tag}>`;
        }

        if (tagUpper === 'TEXTAREA') {
            return `${str}${escapeText(node.value || '')}</textarea>`;
        }

        const shadow = getShadowRoot(node);
        if (shadow) {
            str += '<template shadowrootmode="open">';
            str += serializeAdoptedStyleSheets(shadow);
            for (const child of shadow.childNodes) {
                str += serializeDOM(child);
            }
            str += '</template>';
        }

        if (tag === 'template') {
            if (node.content && node.content.childNodes) {
                for (const child of node.content.childNodes) {
                    str += serializeDOM(child);
                }
            }
            return `${str}</${tag}>`;
        }

        if (tag === 'iframe') {
            const docEl = sameOriginIframeDocEl;
            if (docEl) {
                if (cleanMode) {
                    const src = escapeAttr(node.getAttribute('src') || '');
                    return `<div data-extracted-iframe="${src}">${serializeDOM(docEl)}</div>`;
                }
                str += '\n<!-- IFRAME CONTENT START -->\n';
                str += serializeDOM(docEl);
                str += '\n<!-- IFRAME CONTENT END -->\n';
            } else {
                str += '\n<!-- IFRAME CROSS-ORIGIN OR INACCESSIBLE -->\n';
            }
            return `${str}</${tag}>`;
        }

        for (const child of node.childNodes) {
            str += serializeDOM(child);
        }
        if (tagUpper === 'HEAD') {
            str += serializeAdoptedStyleSheets(document);
        }
        return `${str}</${tag}>`;
    }

    return serializeDOM(document);
}

function extractReadableArticle() {
    const srcRoot = document.querySelector('main') || document.body;
    const appControls = srcRoot
        ? Array.from(srcRoot.querySelectorAll('form select, form textarea, form input:not([type="hidden"]):not([type="search"]):not([type="submit"]):not([type="button"])'))
            .filter(el => !el.closest('header, nav, footer, aside, [role="search"], [aria-hidden="true"], [data-html-extractor-ui]') && !/search/i.test(el.name || ''))
        : [];
    const isAppPage = Boolean(
        srcRoot && (
            srcRoot.querySelector('[role="grid"], table input:not([type="hidden"]), table select') ||
            appControls.length >= 2
        )
    );

    function buildCleanContentClone() {
        if (!srcRoot) return '';
        const clone = srcRoot.cloneNode(true);
        const srcControls = srcRoot.querySelectorAll('input, textarea, select');
        const dstControls = clone.querySelectorAll('input, textarea, select');
        srcControls.forEach((src, idx) => {
            const dst = dstControls[idx];
            if (!dst) return;
            if (src.tagName === 'SELECT') {
                Array.from(src.options).forEach((opt, oIdx) => {
                    if (dst.options[oIdx]) {
                        if (opt.selected) dst.options[oIdx].setAttribute('selected', 'selected');
                        else dst.options[oIdx].removeAttribute('selected');
                    }
                });
            } else if (src.tagName === 'TEXTAREA') {
                dst.textContent = src.value || '';
            } else if (src.tagName === 'INPUT') {
                const t = (src.type || '').toLowerCase();
                if (t === 'checkbox' || t === 'radio') {
                    if (src.checked) dst.setAttribute('checked', 'checked');
                    else dst.removeAttribute('checked');
                } else if (t !== 'file') {
                    dst.setAttribute('value', src.value || '');
                }
            }
        });
        clone.querySelectorAll('script, style, noscript, svg, [aria-hidden="true"], [data-html-extractor-ui]').forEach(el => el.remove());
        return clone.innerHTML;
    }

    const h1Text = document.querySelector('h1')?.innerText?.replace(/\s+/g, ' ').trim();
    if (isAppPage) {
        return {
            mode: 'app',
            title: h1Text || document.title,
            byline: null,
            siteName: location.hostname,
            excerpt: null,
            content: buildCleanContentClone()
        };
    }

    if (typeof Defuddle === 'function') {
        try {
            const docClone = document.cloneNode(true);
            const parsed = new Defuddle(docClone, {
                url: location.href,
                removeExactSelectors: true,
                removePartialSelectors: true,
                standardize: true
            }).parse();
            if (parsed && parsed.content && parsed.content.trim().length > 80) {
                return {
                    mode: 'defuddle',
                    title: parsed.title || h1Text || document.title,
                    byline: parsed.author || null,
                    siteName: parsed.site || location.hostname,
                    published: parsed.published || null,
                    excerpt: parsed.description || null,
                    content: parsed.content
                };
            }
        } catch (e) {}
    }

    if (typeof Readability === 'function') {
        try {
            const documentClone = document.cloneNode(true);
            const article = new Readability(documentClone).parse();
            if (article && article.content) {
                return {
                    mode: 'readability',
                    title: article.title,
                    byline: article.byline,
                    siteName: article.siteName,
                    published: article.publishedTime || null,
                    excerpt: article.excerpt,
                    content: article.content
                };
            }
        } catch (e) {}
    }

    return {
        mode: 'fallback',
        title: h1Text || document.title,
        byline: null,
        siteName: location.hostname,
        excerpt: null,
        content: buildCleanContentClone()
    };
}

function extractPageMetadata() {
    const utils = globalThis.__htmlExtractorUtils;
    if (!utils) throw new Error('Locator helpers not initialized');
    const { getCleanText, getVisibleImgAlt, getAccessibleName, buildLocators } = utils;

    function getShadowRoot(node) {
        try {
            if (typeof chrome !== 'undefined' && chrome.dom && typeof chrome.dom.openOrClosedShadowRoot === 'function') {
                return chrome.dom.openOrClosedShadowRoot(node);
            }
        } catch (e) {}
        return node.shadowRoot || null;
    }

    function collectDeep(root, selector) {
        const out = [];
        const visited = new Set();
        function walk(r) {
            if (!r || typeof r.querySelectorAll !== 'function') return;
            for (const el of r.querySelectorAll(selector)) {
                if (!visited.has(el) && !el.closest?.('[data-html-extractor-ui]')) {
                    visited.add(el);
                    out.push(el);
                }
            }
            for (const host of r.querySelectorAll('*')) {
                const shadow = getShadowRoot(host);
                if (shadow) walk(shadow);
            }
        }
        walk(root);
        return out;
    }

    function isVisible(el) {
        if (typeof el.getBoundingClientRect !== 'function') return true;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) return false;
        if (typeof getComputedStyle === 'function') {
            const st = getComputedStyle(el);
            if (st.display === 'none' || st.visibility === 'hidden') return false;
        }
        return true;
    }

    function getControlContext(el) {
        if (typeof el.closest !== 'function') return null;
        const row = el.closest('tr');
        if (row) {
            const cells = Array.from(row.querySelectorAll('th, td'))
                .map(c => getCleanText(c, true))
                .filter(Boolean)
                .slice(0, 3);
            if (cells.length > 0) return cells.join(' | ').slice(0, 160);
        }
        const formOrSection = el.closest('form, section, [role="dialog"]');
        if (formOrSection) {
            const h = formOrSection.querySelector('h1, h2, h3, h4, legend');
            if (h) return getCleanText(h).slice(0, 120);
        }
        return null;
    }

    const metaTags = {};
    document.querySelectorAll('meta[name], meta[property]').forEach(m => {
        const key = m.getAttribute('name') || m.getAttribute('property');
        if (key && m.content) metaTags[key] = m.content;
    });

    const allHeadings = collectDeep(document, 'h1, h2, h3, h4, h5, h6');
    const headings = allHeadings.slice(0, 100).map(h => ({
        tag: h.tagName.toLowerCase(),
        text: getCleanText(h).slice(0, 200)
    }));

    const controlSelector = [
        'input', 'textarea', 'select', 'button',
        '[role="button"]', '[role="menuitem"]', '[role="option"]', '[role="tab"]',
        '[role="combobox"]', '[role="listbox"]', '[role="checkbox"]', '[role="radio"]',
        '[role="switch"]', '[role="dialog"]', '[contenteditable="true"]'
    ].join(', ');
    const allControls = collectDeep(document, controlSelector);
    const controls = allControls.slice(0, 300).map(el => {
        const tag = el.tagName.toLowerCase();
        const type = el.type || null;
        const isCheckable = tag === 'input' && (type === 'checkbox' || type === 'radio');
        const options = tag === 'select'
            ? Array.from(el.options || []).map(o => ({
                value: o.value,
                text: o.text.replace(/\s+/g, ' ').trim(),
                selected: !!o.selected
            }))
            : null;
        let value = null;
        if (tag === 'select') {
            value = el.value;
        } else if ((tag === 'input' && !isCheckable && type !== 'password') || tag === 'textarea') {
            value = el.value ?? '';
        }

        return {
            tag,
            role: el.getAttribute('role') || null,
            type,
            name: el.getAttribute('name') || null,
            id: el.id || null,
            testId: el.getAttribute('data-testid') || null,
            label: getAccessibleName(el) || null,
            value,
            checked: isCheckable ? !!el.checked : null,
            options,
            disabled: !!el.disabled,
            ariaDisabled: el.getAttribute('aria-disabled') === 'true',
            visible: isVisible(el),
            context: getControlContext(el),
            locators: buildLocators(el)
        };
    });

    const allLinks = collectDeep(document, 'a[href]');
    const links = allLinks.slice(0, 200).map(a => ({
        text: (getCleanText(a) || getVisibleImgAlt(a) || a.getAttribute('aria-label') || '').trim().slice(0, 120),
        href: a.href
    }));

    const allTables = collectDeep(document, 'table');
    const tables = allTables.slice(0, 20).map(tbl => {
        const headers = Array.from(tbl.querySelectorAll('thead th, tr:first-child th'))
            .map(th => getCleanText(th, true))
            .filter(Boolean);
        const bodyRows = Array.from(tbl.querySelectorAll('tbody tr, tr')).filter(tr => !tr.closest('thead'));
        const sampleRows = bodyRows.slice(0, 20).map(tr =>
            Array.from(tr.querySelectorAll('th, td')).map(cell => getCleanText(cell, true).slice(0, 140))
        );
        return {
            headers,
            rowCount: bodyRows.length,
            sampleRows
        };
    });

    return {
        url: location.href,
        title: document.title,
        extractedAt: new Date().toISOString(),
        meta: metaTags,
        counts: {
            headings: allHeadings.length,
            controls: allControls.length,
            links: allLinks.length,
            tables: allTables.length
        },
        truncated: {
            headings: allHeadings.length > 100,
            controls: allControls.length > 300,
            links: allLinks.length > 200,
            tables: allTables.length > 20
        },
        headings,
        controls,
        links,
        tables
    };
}

function injectElementPicker() {
    if (window.__htmlExtractorPickerActive) return;
    window.__htmlExtractorPickerActive = true;

    const utils = globalThis.__htmlExtractorUtils;
    if (!utils) {
        window.__htmlExtractorPickerActive = false;
        throw new Error('Locator helpers not initialized');
    }
    const { buildLocators, formatYamlLocatorSnippet } = utils;

    const overlay = document.createElement('div');
    overlay.setAttribute('data-html-extractor-ui', 'true');
    overlay.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #10b981;background:rgba(16,185,129,0.15);transition:all 0.05s ease;';
    document.body.appendChild(overlay);

    const toast = document.createElement('div');
    toast.setAttribute('data-html-extractor-ui', 'true');
    toast.style.cssText = 'position:fixed;bottom:16px;right:16px;z-index:2147483647;background:#0f172a;color:#f8fafc;padding:10px 14px;border-radius:8px;font:12px/1.4 sans-serif;border:1px solid #10b981;box-shadow:0 4px 20px rgba(0,0,0,0.4);max-width:420px;word-break:break-word;';
    toast.textContent = 'Re:Collector Picker: Click any element to copy YAML locators (ESC to cancel)';
    document.body.appendChild(toast);

    const interactiveSelector = 'button,a,select,input,textarea,[role="button"],[role="combobox"],[role="option"],[role="menuitem"]';

    function resolveTarget(e) {
        const raw = e.composedPath ? e.composedPath()[0] : e.target;
        if (!raw || raw.nodeType !== 1) return null;
        if (raw.closest && raw.closest('[data-html-extractor-ui]')) return null;
        return (raw.closest && raw.closest(interactiveSelector)) || raw;
    }

    async function copyText(str) {
        if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            try {
                await navigator.clipboard.writeText(str);
                return true;
            } catch (e) {}
        }
        try {
            const ta = document.createElement('textarea');
            ta.value = str;
            ta.setAttribute('data-html-extractor-ui', 'true');
            ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;';
            document.body.appendChild(ta);
            ta.select();
            const ok = document.execCommand('copy');
            ta.remove();
            return ok;
        } catch (e) {
            return false;
        }
    }

    function cleanup() {
        window.__htmlExtractorPickerActive = false;
        overlay.remove();
        document.removeEventListener('mousemove', onMove, true);
        document.removeEventListener('click', onClick, true);
        document.removeEventListener('keydown', onKey, true);
    }

    let lastHoveredEl = null;
    function onMove(e) {
        const el = resolveTarget(e);
        if (!el || typeof el.getBoundingClientRect !== 'function') return;
        const rect = el.getBoundingClientRect();
        overlay.style.top = rect.top + 'px';
        overlay.style.left = rect.left + 'px';
        overlay.style.width = rect.width + 'px';
        overlay.style.height = rect.height + 'px';
        if (el !== lastHoveredEl) {
            lastHoveredEl = el;
            const tag = el.tagName ? el.tagName.toLowerCase() : 'el';
            const cssPreview = utils.getCssSelector ? utils.getCssSelector(el) : tag;
            toast.textContent = `<${tag}> ${cssPreview} — Click to copy YAML (ESC to cancel)`;
        }
    }

    async function onClick(e) {
        const el = resolveTarget(e);
        if (!el) return;
        e.preventDefault();
        e.stopPropagation();

        const locators = buildLocators(el);
        const snippet = formatYamlLocatorSnippet(el, locators);
        cleanup();

        const ok = await copyText(snippet);
        if (ok) {
            toast.textContent = `Copied! ${locators.name ? `Name: ${locators.name}` : `CSS: ${locators.css}`}`;
        } else {
            console.log('[HTML Extractor Picker]\n' + snippet);
            toast.textContent = 'Copy failed (see console)';
        }
        setTimeout(() => toast.remove(), 3500);
    }

    function onKey(e) {
        if (e.key === 'Escape') {
            cleanup();
            toast.remove();
        }
    }

    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
}

function extractAriaSnapshot() {
    const utils = globalThis.__htmlExtractorUtils;
    if (!utils) throw new Error('Locator helpers not initialized');
    const { getCleanText, getAccessibleName, buildLocators } = utils;

    function getShadowRoot(node) {
        try {
            if (typeof chrome !== 'undefined' && chrome.dom && typeof chrome.dom.openOrClosedShadowRoot === 'function') {
                return chrome.dom.openOrClosedShadowRoot(node);
            }
        } catch (e) {}
        return node.shadowRoot || null;
    }

    function isHiddenNode(el) {
        if (!el || el.nodeType !== 1) return true;
        if (el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('hidden') || el.hasAttribute('data-html-extractor-ui')) {
            return true;
        }
        const tag = el.tagName.toUpperCase();
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'SVG' || tag === 'TEMPLATE' || tag === 'LINK' || tag === 'META') {
            return true;
        }
        if (typeof getComputedStyle === 'function') {
            try {
                const st = getComputedStyle(el);
                if (st.display === 'none' || st.visibility === 'hidden') return true;
            } catch (e) {}
        }
        return false;
    }

    function getAriaRole(el) {
        const explicit = (el.getAttribute('role') || '').trim().toLowerCase();
        if (explicit && explicit !== 'presentation' && explicit !== 'none') return explicit;
        const tag = el.tagName.toUpperCase();
        if (/^H[1-6]$/.test(tag)) return 'heading';
        if (tag === 'NAV') return 'navigation';
        if (tag === 'MAIN') return 'main';
        if (tag === 'HEADER') return 'banner';
        if (tag === 'FOOTER') return 'contentinfo';
        if (tag === 'ASIDE') return 'complementary';
        if (tag === 'FORM') return 'form';
        if (tag === 'TABLE') return 'table';
        if (tag === 'TR') return 'row';
        if (tag === 'TH') return 'columnheader';
        if (tag === 'TD') return 'cell';
        if (tag === 'UL' || tag === 'OL') return 'list';
        if (tag === 'LI') return 'listitem';
        if (tag === 'DIALOG') return 'dialog';
        if (tag === 'A' && el.hasAttribute('href')) return 'link';
        if (tag === 'BUTTON') return 'button';
        if (tag === 'SELECT') return 'combobox';
        if (tag === 'TEXTAREA') return 'textbox';
        if (tag === 'INPUT') {
            const type = (el.type || 'text').toLowerCase();
            if (type === 'hidden') return null;
            if (type === 'checkbox') return 'checkbox';
            if (type === 'radio') return 'radio';
            if (type === 'submit' || type === 'button' || type === 'reset') return 'button';
            return 'textbox';
        }
        return null;
    }

    const interactiveRoles = new Set(['button', 'link', 'textbox', 'combobox', 'checkbox', 'radio', 'menuitem', 'tab', 'option', 'switch']);
    const containerOnlyRoles = new Set(['navigation', 'main', 'banner', 'contentinfo', 'complementary', 'form', 'table', 'row', 'list', 'dialog']);
    const maxRefs = 400;
    const maxDepth = 16;
    const refs = [];

    function visit(node, depth) {
        if (!node || node.nodeType !== 1 || depth > maxDepth || isHiddenNode(node)) return [];
        const tag = node.tagName.toUpperCase();
        if (tag === 'INPUT' && (node.type || '').toLowerCase() === 'hidden') return [];

        const role = getAriaRole(node);
        const nextDepth = role ? depth + 1 : depth;
        const childLines = [];

        const shadow = getShadowRoot(node);
        if (shadow) {
            for (const c of shadow.childNodes) {
                childLines.push(...visit(c, nextDepth));
            }
        }
        for (const c of node.childNodes) {
            childLines.push(...visit(c, nextDepth));
        }

        if (!role) return childLines;
        if (containerOnlyRoles.has(role) && childLines.length === 0 && role !== 'dialog') return [];

        let name = '';
        if (role === 'cell' || role === 'columnheader' || role === 'listitem') {
            name = getCleanText(node, true).slice(0, 120);
        } else if (!containerOnlyRoles.has(role)) {
            name = getAccessibleName(node).slice(0, 120);
        } else {
            const aria = node.getAttribute('aria-label');
            if (aria) name = aria.trim().slice(0, 120);
        }

        const attrs = [];
        if (role === 'heading') attrs.push(`[level=${tag[1] || 1}]`);
        if (interactiveRoles.has(role) && refs.length < maxRefs) {
            const refId = `e${refs.length + 1}`;
            attrs.push(`[ref=${refId}]`);
            refs.push({ ref: refId, ...buildLocators(node) });
        }

        const attrName = node.getAttribute('name');
        if (attrName) attrs.push(`[name=${JSON.stringify(attrName)}]`);
        if (node.disabled || node.getAttribute('aria-disabled') === 'true') attrs.push('[disabled]');
        if ((role === 'checkbox' || role === 'radio' || role === 'switch') && (node.checked || node.getAttribute('aria-checked') === 'true')) {
            attrs.push('[checked]');
        }
        if (role === 'dialog' && node.open) attrs.push('[open]');

        if (role === 'textbox' && (node.type || '').toLowerCase() !== 'password') {
            const v = (node.value ?? '').toString().trim();
            if (v) attrs.push(`[value=${JSON.stringify(v.slice(0, 100))}]`);
        } else if (role === 'combobox' && tag === 'SELECT') {
            const opts = Array.from(node.options || []);
            const selOpt = opts.find(o => o.selected) || opts[0];
            const selText = selOpt ? selOpt.text.replace(/\s+/g, ' ').trim() : (node.value || '');
            if (selText) attrs.push(`[value=${JSON.stringify(selText.slice(0, 80))}]`);
            const optSummary = opts.map(o => o.text.replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 8).join('; ');
            if (optSummary) attrs.push(`[options=${JSON.stringify(optSummary.slice(0, 180))}]`);
        }

        const indent = '  '.repeat(depth + 1);
        const header = `${indent}- ${role}${name ? ' ' + JSON.stringify(name) : ''}${attrs.length ? ' ' + attrs.join(' ') : ''}${childLines.length ? ':' : ''}`;
        return [header, ...childLines];
    }

    const root = document.body || document.documentElement;
    const treeLines = [];
    if (root) {
        for (const c of root.childNodes) {
            treeLines.push(...visit(c, 0));
        }
    }

    const oneLine = (s) => String(s || '').replace(/[\r\n]+/g, ' ').trim();
    const out = [
        `# URL: ${oneLine(location.href)}`,
        `# Title: ${oneLine(document.title)}`,
        `# Extracted: ${new Date().toISOString()}`,
        'snapshot:',
        ...(treeLines.length > 0 ? treeLines : ['  - document ""']),
        'refs:'
    ];
    if (refs.length === 0) {
        out.push('  {}');
    } else {
        for (const r of refs) {
            out.push(`  ${r.ref}:`);
            if (r.name) out.push(`    name: ${JSON.stringify(r.name)}`);
            out.push(`    css: ${JSON.stringify(r.css)}`);
            out.push(`    xpath: ${JSON.stringify(r.xpath)}`);
        }
    }

    const yaml = out.join('\n') + '\n';
    return {
        yaml,
        refCount: refs.length,
        lineCount: out.length
    };
}




function inspectPageTelemetry() {
    const domNodes = document.getElementsByTagName ? document.getElementsByTagName('*').length : document.querySelectorAll('*').length;
    const imgs = Array.from(document.querySelectorAll('img'));
    const lazyImages = imgs.filter(img => img.getAttribute('loading') === 'lazy' || img.hasAttribute('data-src') || img.hasAttribute('data-lazy-src')).length;
    const origin = typeof location !== 'undefined' ? location.origin : '';
    const externalIframes = Array.from(document.querySelectorAll('iframe[src]')).filter(ifr => {
        const s = (ifr.getAttribute('src') || '').trim();
        if (!/^https?:/i.test(s)) return false;
        try { return new URL(s).origin !== origin; } catch (e) { return true; }
    }).length;
    const interactiveTriggers = document.querySelectorAll(
        'details:not([open]) > summary, [aria-expanded="false"], [aria-haspopup="dialog"], [aria-haspopup="menu"], [role="tab"][aria-selected="false"], [data-bs-toggle="modal"], [data-bs-toggle="collapse"], [data-modal-target], [data-popup]'
    ).length;
    return {
        domNodes,
        images: imgs.length,
        lazyImages,
        externalIframes,
        interactiveTriggers
    };
}

async function autoScrollHydrate(options = {}) {
    const stepRatio = Number(options.stepRatio) || 0.85;
    const delayMs = Math.max(30, Math.min(1000, Number(options.delayMs) || 180));
    const maxSteps = Math.max(1, Math.min(40, Number(options.maxSteps) || 25));
    const settleMs = Math.max(0, Math.min(2000, Number(options.settleMs) || 300));
    const sleep = (ms) => new Promise(r => setTimeout(r, ms));

    const origX = typeof window.scrollX === 'number' ? window.scrollX : 0;
    const origY = typeof window.scrollY === 'number' ? window.scrollY : 0;

    // Force lazy images to eager
    document.querySelectorAll?.('img[loading="lazy"]').forEach(img => {
        try { img.setAttribute('loading', 'eager'); } catch (e) {}
    });

    const vh = Math.max(200, window.innerHeight || 800);
    const stepPx = Math.round(vh * stepRatio);
    let y = 0;
    let steps = 0;
    let maxHeight = document.documentElement?.scrollHeight || document.body?.scrollHeight || 0;

    while (steps < maxSteps && y + vh < maxHeight) {
        y += stepPx;
        steps++;
        if (typeof window.scrollTo === 'function') {
            window.scrollTo(0, y);
        }
        await sleep(delayMs);
        maxHeight = Math.max(maxHeight, document.documentElement?.scrollHeight || document.body?.scrollHeight || 0);
    }

    if (settleMs > 0) await sleep(settleMs);
    if (typeof window.scrollTo === 'function') {
        window.scrollTo(origX, origY);
    }
    return { steps, maxHeight };
}

async function probeInteractiveStates(options = {}) {
    const maxInteractions = Math.max(1, Math.min(40, Number(options.maxInteractions) || 20));
    const settleMs = Math.max(50, Math.min(2000, Number(options.settleMs) || 250));
    const UNSAFE_TRIGGER_RE = /\b(delete|hapus|remove|logout|log out|sign out|keluar|submit|kirim|bayar|pay|checkout|order|pesan|buy|beli|purchase|save|simpan|reset|confirm|konfirmasi|download|unduh|unsubscribe|deactivate)\b/i;
    const TRIGGER_SELECTOR = [
        'details:not([open]) > summary',
        '[aria-expanded="false"]',
        '[aria-haspopup="dialog"]',
        '[aria-haspopup="menu"]',
        '[aria-haspopup="listbox"]',
        '[aria-haspopup="true"]',
        '[role="tab"][aria-selected="false"]',
        '[data-bs-toggle="modal"]',
        '[data-bs-toggle="collapse"]',
        '[data-bs-toggle="dropdown"]',
        '[data-toggle="modal"]',
        '[data-toggle="collapse"]',
        '[data-modal-target]',
        '[data-dialog-trigger]',
        '[data-popup]'
    ].join(', ');
    const POPUP_SELECTOR = [
        '[role="dialog"]',
        '[role="alertdialog"]',
        '[role="menu"]',
        '[role="listbox"]',
        'dialog[open]',
        '[aria-modal="true"]',
        '[data-radix-popper-content-wrapper]',
        '[data-headlessui-state*="open"]',
        '.modal.show',
        '.popover.show',
        '.dropdown-menu.show'
    ].join(', ');

    function isSafeTrigger(el) {
        if (!el || el.nodeType !== 1) return false;
        if (el.disabled || el.getAttribute('aria-disabled') === 'true') return false;
        if (el.closest?.('[data-html-extractor-ui]')) return false;
        const tag = el.tagName.toUpperCase();
        if (tag === 'A') {
            const href = (el.getAttribute('href') || '').trim();
            if (href && !href.startsWith('#') && !/^javascript:/i.test(href)) return false;
        }
        if (tag === 'INPUT' && (el.type || '').toLowerCase() === 'submit') return false;
        if (tag === 'BUTTON' && (el.type || '').toLowerCase() === 'submit' && !el.hasAttribute('aria-expanded') && !el.hasAttribute('aria-haspopup')) {
            return false;
        }
        const label = ((el.getAttribute('aria-label') || '') + ' ' + (el.textContent || '')).replace(/\s+/g, ' ').trim();
        if (label && UNSAFE_TRIGGER_RE.test(label)) return false;
        if (typeof el.getBoundingClientRect === 'function') {
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) return false;
        }
        return true;
    }

    function detectTriggerKind(el) {
        if (el.tagName.toUpperCase() === 'SUMMARY') return 'expandable';
        if (el.getAttribute('role') === 'tab' || el.hasAttribute('data-tab')) return 'tab';
        if (el.hasAttribute('aria-haspopup') || el.hasAttribute('data-modal-target') || el.hasAttribute('data-dialog-trigger') || el.hasAttribute('data-popup') || el.getAttribute('data-bs-toggle') === 'modal' || el.getAttribute('data-toggle') === 'modal') {
            return 'popup';
        }
        return 'expandable';
    }

    function sleep(ms) {
        return new Promise(r => setTimeout(r, ms));
    }

    const combinedSet = new Set(Array.from(document.querySelectorAll(TRIGGER_SELECTOR)));
    const customSelector = typeof options.customSelector === 'string' ? options.customSelector.trim() : '';
    if (customSelector) {
        try {
            for (const el of document.querySelectorAll(customSelector)) {
                combinedSet.add(el);
            }
        } catch (e) {}
    }
    const candidates = Array.from(combinedSet).filter(isSafeTrigger).slice(0, maxInteractions);
    const items = [];
    let counter = 0;

    // Prevent any <button> inside a <form> from accidentally submitting/reloading the page during probing
    const blockSubmit = (ev) => { ev.preventDefault(); ev.stopPropagation(); };
    if (typeof document.addEventListener === 'function') {
        document.addEventListener('submit', blockSubmit, true);
    }

    try {
    for (const trigger of candidates) {
        const kind = detectTriggerKind(trigger);
        const label = ((trigger.getAttribute('aria-label') || trigger.textContent || '').replace(/\s+/g, ' ').trim()).slice(0, 100);

        // Native <details><summary>: open directly and keep open
        if (trigger.tagName.toUpperCase() === 'SUMMARY' && trigger.parentElement?.tagName.toUpperCase() === 'DETAILS') {
            trigger.parentElement.setAttribute('open', 'open');
            items.push({ id: `oa-details-${++counter}`, kind: 'expandable', label, bytes: trigger.parentElement.innerHTML.length });
            continue;
        }

        const isElVisible = (el) => {
            if (!el || el.hidden || el.getAttribute?.('aria-hidden') === 'true') return false;
            if (el.style?.display === 'none' || el.style?.visibility === 'hidden') return false;
            if (typeof getComputedStyle === 'function') {
                try {
                    const st = getComputedStyle(el);
                    if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
                } catch (e) {}
            }
            if (typeof el.getBoundingClientRect === 'function') {
                const r = el.getBoundingClientRect();
                if (r.width === 0 || r.height === 0) return false;
            }
            return true;
        };
        const beforePopups = new Set(Array.from(document.querySelectorAll(POPUP_SELECTOR)).filter(isElVisible));
        const controlsId = trigger.getAttribute('aria-controls') || (trigger.getAttribute('data-bs-target') || trigger.getAttribute('data-target') || '').replace(/^#/, '');
        const controlsEl = controlsId ? document.getElementById(controlsId) : null;
        const beforeControlsHtml = controlsEl ? controlsEl.innerHTML : null;
        const addedRoots = new Set();

        const observer = typeof MutationObserver === 'function'
            ? new MutationObserver((mutations) => {
                for (const m of mutations) {
                    if (m.type === 'childList') {
                        for (const node of m.addedNodes) {
                            if (node && node.nodeType === 1 && !node.hasAttribute('data-oa-captured-popup') && !node.hasAttribute('data-html-extractor-ui')) {
                                addedRoots.add(node);
                            }
                        }
                    }
                }
            })
            : null;

        if (observer && document.body) {
            observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'open', 'class', 'style', 'aria-hidden', 'aria-expanded', 'data-state'] });
        }

        try {
            trigger.click();
        } catch (e) {
            observer?.disconnect();
            continue;
        }

        await sleep(settleMs);
        observer?.disconnect();

        // Collect revealed popup or expandable content
        let capturedHtml = '';
        let capturedKind = kind;

        const afterPopups = Array.from(document.querySelectorAll(POPUP_SELECTOR)).filter(el => isElVisible(el) && !beforePopups.has(el));
        if (afterPopups.length > 0) {
            capturedKind = 'popup';
            capturedHtml = afterPopups.map(el => el.outerHTML).join('\n');
        } else if (controlsEl && (controlsEl.innerHTML !== beforeControlsHtml || !controlsEl.hidden)) {
            capturedHtml = controlsEl.outerHTML;
        } else if (addedRoots.size > 0) {
            const meaningful = Array.from(addedRoots).filter(el => el.isConnected && ((el.textContent || '').trim().length > 0 || el.querySelector?.('img, svg, form, ul, table')));
            if (meaningful.length > 0) {
                capturedHtml = meaningful.map(el => el.outerHTML).join('\n');
            }
        }

        if (capturedHtml && capturedHtml.trim().length > 0 && document.body) {
            const trigId = `oa-trig-${++counter}`;
            trigger.setAttribute('data-oa-trigger-id', trigId);
            trigger.setAttribute('data-oa-trigger-kind', capturedKind);

            const tpl = document.createElement('template');
            tpl.setAttribute('data-oa-captured-popup', trigId);
            tpl.setAttribute('data-oa-trigger-kind', capturedKind);
            tpl.setAttribute('data-oa-trigger-label', label);
            tpl.innerHTML = capturedHtml;
            document.body.appendChild(tpl);

            const plainText = capturedHtml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1000);
            const escId = (val) => (typeof CSS !== 'undefined' && typeof CSS.escape === 'function')
                ? CSS.escape(val)
                : String(val).replace(/([^\w-])/g, '\\$1');
            const unstableId = trigger.id && /^(headlessui-|radix-|:r\d)/i.test(trigger.id);
            let selector = '';
            if (trigger.getAttribute('data-testid')) selector = `[data-testid="${trigger.getAttribute('data-testid').replace(/"/g, '\\"')}"]`;
            else if (trigger.id && !unstableId) selector = `#${escId(trigger.id)}`;
            else if (trigger.getAttribute('aria-label')) selector = `${trigger.tagName.toLowerCase()}[aria-label="${trigger.getAttribute('aria-label').replace(/"/g, '\\"')}"]`;
            else if (trigger.getAttribute('aria-controls')) selector = `${trigger.tagName.toLowerCase()}[aria-controls="${trigger.getAttribute('aria-controls').replace(/"/g, '\\"')}"]`;
            else if (trigger.getAttribute('data-tab')) selector = `${trigger.tagName.toLowerCase()}[data-tab="${trigger.getAttribute('data-tab').replace(/"/g, '\\"')}"]`;
            else if (trigger.id) selector = `#${escId(trigger.id)}`;
            else selector = trigger.tagName.toLowerCase();
            items.push({ id: trigId, kind: capturedKind, label, selector, html: capturedHtml, text: plainText, bytes: capturedHtml.length });
        }

        // Safely close/restore the opened popup or toggle before moving to the next trigger
        try {
            if (typeof KeyboardEvent === 'function') {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', bubbles: true }));
            }
            if (afterPopups.length > 0) {
                const closeBtn = afterPopups[0].querySelector('[aria-label*="close" i], [aria-label*="tutup" i], .btn-close, [data-dismiss="modal"], [data-bs-dismiss="modal"]');
                if (closeBtn && typeof closeBtn.click === 'function') closeBtn.click();
            } else if (trigger.getAttribute('aria-expanded') === 'true') {
                trigger.click();
            }
        } catch (e) {}
        await sleep(60);
    }

    } finally {
        if (typeof document.removeEventListener === 'function') {
            document.removeEventListener('submit', blockSubmit, true);
        }
    }

    return {
        triggersProbed: candidates.length,
        capturedCount: items.length,
        items
    };
}

function cleanupInteractiveProbes() {
    document.querySelectorAll('template[data-oa-captured-popup]').forEach(el => el.remove());
    document.querySelectorAll('[data-oa-trigger-id]').forEach(el => {
        el.removeAttribute('data-oa-trigger-id');
        el.removeAttribute('data-oa-trigger-kind');
    });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        CLEAN_HTML_PURIFY_CONFIG,
        MARKDOWN_PURIFY_CONFIG,
        isAllowedUrl,
        createTurndownService,
        installLocatorHelpers,
        extractFullDOM,
        extractReadableArticle,
        extractAriaSnapshot,
        extractPageMetadata,
        injectElementPicker,
        buildYamlAutomatorScenario,
        inspectPageTelemetry,
        autoScrollHydrate,
        probeInteractiveStates,
        cleanupInteractiveProbes
    };
}
