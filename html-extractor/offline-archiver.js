(function (global) {
    'use strict';

    const EXT_MIME_MAP = {
        woff2: 'font/woff2',
        woff: 'font/woff',
        ttf: 'font/ttf',
        otf: 'font/otf',
        eot: 'application/vnd.ms-fontobject',
        svg: 'image/svg+xml',
        png: 'image/png',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        webp: 'image/webp',
        gif: 'image/gif',
        ico: 'image/x-icon',
        avif: 'image/avif',
        css: 'text/css'
    };

    function resolveUrl(rawUrl, baseUrl) {
        if (!rawUrl || typeof rawUrl !== 'string') return null;
        const trimmed = rawUrl.trim();
        if (!trimmed || trimmed.startsWith('#')) return null;
        if (/^(data|blob|javascript|mailto|tel|about):/i.test(trimmed)) return null;
        try {
            return new URL(trimmed, baseUrl).href;
        } catch (e) {
            return null;
        }
    }

    function guessMimeFromUrl(url, fallback = 'application/octet-stream') {
        const clean = String(url || '').split('#')[0].split('?')[0];
        const dot = clean.lastIndexOf('.');
        if (dot >= 0) {
            const ext = clean.slice(dot + 1).toLowerCase();
            if (EXT_MIME_MAP[ext]) return EXT_MIME_MAP[ext];
        }
        return fallback;
    }

    function bytesToBase64(bytes) {
        if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
            return Buffer.from(bytes).toString('base64');
        }
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
        }
        return btoa(binary);
    }

    async function runPool(items, concurrency, worker) {
        const queue = Array.from(items);
        const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
            while (queue.length > 0) {
                const item = queue.shift();
                await worker(item);
            }
        });
        await Promise.all(workers);
    }

    function createFetchContext(options = {}) {
        const fetchFn = options.fetchFn || globalThis.fetch;
        const backgroundFetch = typeof options.backgroundFetch === 'function' ? options.backgroundFetch : null;
        const timeoutMs = options.timeoutMs || 8000;
        const textCache = new Map();
        const dataUrlCache = new Map();
        const stats = { stylesheets: 0, assetsInlined: 0, assetsFailed: 0 };

        async function fetchWithTimeout(url) {
            if (typeof fetchFn !== 'function') throw new Error('fetch unavailable');
            const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
            try {
                const res = await fetchFn(url, controller ? { signal: controller.signal } : undefined);
                if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'err'}`);
                return res;
            } finally {
                if (timer) clearTimeout(timer);
            }
        }

        function fetchText(url) {
            if (textCache.has(url)) return textCache.get(url);
            const p = (async () => {
                if (backgroundFetch) {
                    try {
                        const bgRes = await backgroundFetch(url, 'text', timeoutMs);
                        if (bgRes && bgRes.ok && typeof bgRes.data === 'string') {
                            return bgRes.data;
                        }
                    } catch (e) {}
                }
                try {
                    const res = await fetchWithTimeout(url);
                    return await res.text();
                } catch (e) {
                    stats.assetsFailed++;
                    return null;
                }
            })();
            textCache.set(url, p);
            return p;
        }

        function fetchDataUrl(url) {
            if (dataUrlCache.has(url)) return dataUrlCache.get(url);
            const p = (async () => {
                if (backgroundFetch) {
                    try {
                        const bgRes = await backgroundFetch(url, 'dataUrl', timeoutMs);
                        if (bgRes && bgRes.ok && typeof bgRes.data === 'string') {
                            stats.assetsInlined++;
                            return bgRes.data;
                        }
                    } catch (e) {}
                }
                try {
                    const res = await fetchWithTimeout(url);
                    const rawCt = res.headers?.get?.('content-type') || '';
                    const cleanCt = rawCt.split(';')[0].trim().toLowerCase();
                    const mime = (!cleanCt || cleanCt === 'application/octet-stream')
                        ? guessMimeFromUrl(url)
                        : cleanCt;
                    const buf = await res.arrayBuffer();
                    const b64 = bytesToBase64(new Uint8Array(buf));
                    stats.assetsInlined++;
                    return `data:${mime};base64,${b64}`;
                } catch (e) {
                    stats.assetsFailed++;
                    return null;
                }
            })();
            dataUrlCache.set(url, p);
            return p;
        }

        return { fetchText, fetchDataUrl, stats, onProgress: options.onProgress };
    }

    async function inlineCssResources(cssText, cssBaseUrl, ctx, depth = 0) {
        if (!cssText) return '';
        let out = cssText;

        if (depth < 3) {
            const importRe = /@import\s+(?:url\(\s*(?:'([^']*)'|"([^"]*)"|([^)\s]+))\s*\)|'([^']*)'|"([^"]*)")([^;]*);/gi;
            const imports = [];
            let m;
            while ((m = importRe.exec(out)) !== null) {
                const rawRef = m[1] ?? m[2] ?? m[3] ?? m[4] ?? m[5] ?? '';
                const resolved = resolveUrl(rawRef, cssBaseUrl);
                if (resolved) imports.push({ full: m[0], resolved, media: (m[6] || '').trim() });
            }
            if (imports.length > 0) {
                const replacements = new Map();
                await runPool(imports, 8, async (imp) => {
                    const importedCss = await ctx.fetchText(imp.resolved);
                    if (importedCss !== null) {
                        ctx.stats.stylesheets++;
                        const inlined = await inlineCssResources(importedCss, imp.resolved, ctx, depth + 1);
                        replacements.set(imp.full, imp.media ? `@media ${imp.media} {\n${inlined}\n}` : inlined);
                    }
                });
                for (const [needle, rep] of replacements.entries()) {
                    out = out.split(needle).join(rep);
                }
            }
        }

        const urlRe = /url\(\s*(?:'([^']*)'|"([^"]*)"|([^)"'\s]+))\s*\)/gi;
        const urlTargets = new Set();
        let um;
        while ((um = urlRe.exec(out)) !== null) {
            const rawRef = um[1] ?? um[2] ?? um[3] ?? '';
            const resolved = resolveUrl(rawRef, cssBaseUrl);
            if (resolved) urlTargets.add(resolved);
        }

        if (urlTargets.size > 0) {
            const dataMap = new Map();
            await runPool(urlTargets, 8, async (absUrl) => {
                const dataUrl = await ctx.fetchDataUrl(absUrl);
                if (dataUrl) dataMap.set(absUrl, dataUrl);
            });
            out = out.replace(urlRe, (full, q1, q2, q3) => {
                const rawRef = q1 ?? q2 ?? q3 ?? '';
                const resolved = resolveUrl(rawRef, cssBaseUrl);
                if (resolved && dataMap.has(resolved)) {
                    return `url("${dataMap.get(resolved)}")`;
                }
                return full;
            });
        }

        return out.replace(/<\/style/gi, '<\\/style');
    }

    async function archiveRoot(rootNode, doc, pageUrl, ctx, options) {
        if (!rootNode) return;

        // Remove scripts, script preloads, and extension UI markers
        rootNode.querySelectorAll('link[rel="preload"][as="script"], link[rel="modulepreload"], [data-html-extractor-ui]')
            .forEach(el => el.remove());
        if (!options.keepScripts) {
            rootNode.querySelectorAll('script').forEach(el => el.remove());
        }

        // Convert <canvas data-canvas-snapshot="data:..."> into offline <img>
        rootNode.querySelectorAll('canvas[data-canvas-snapshot]').forEach(canvas => {
            const snap = canvas.getAttribute('data-canvas-snapshot');
            if (!snap) return;
            const img = doc.createElement('img');
            img.setAttribute('src', snap);
            img.setAttribute('data-from-canvas', 'true');
            for (const attrName of ['id', 'class', 'style', 'width', 'height', 'alt']) {
                const val = canvas.getAttribute(attrName);
                if (val !== null) img.setAttribute(attrName, val);
            }
            canvas.parentNode?.replaceChild(img, canvas);
        });

        // Inline external stylesheets
        const linkSheets = Array.from(rootNode.querySelectorAll('link[rel="stylesheet"][href]'));
        if (linkSheets.length > 0) {
            ctx.onProgress?.(`Inlining ${linkSheets.length} stylesheet(s)...`);
            await runPool(linkSheets, 8, async (linkEl) => {
                const absHref = resolveUrl(linkEl.getAttribute('href'), pageUrl);
                if (!absHref) return;
                const cssText = await ctx.fetchText(absHref);
                if (cssText === null) return;
                ctx.stats.stylesheets++;
                const inlinedCss = await inlineCssResources(cssText, absHref, ctx, 0);
                const styleEl = doc.createElement('style');
                styleEl.setAttribute('data-inlined-from', absHref);
                const media = linkEl.getAttribute('media');
                if (media) styleEl.setAttribute('media', media);
                styleEl.textContent = inlinedCss;
                linkEl.parentNode?.replaceChild(styleEl, linkEl);
            });
        }

        // Inline resources inside existing <style> blocks
        const styleBlocks = Array.from(rootNode.querySelectorAll('style'));
        for (const styleEl of styleBlocks) {
            const text = styleEl.textContent || '';
            if (text.includes('@import') || /url\(/i.test(text)) {
                styleEl.textContent = await inlineCssResources(text, pageUrl, ctx, 0);
            }
        }

        // Rewrite inline style="..." attributes containing url(...)
        const styledEls = Array.from(rootNode.querySelectorAll('[style]'));
        for (const el of styledEls) {
            const st = el.getAttribute('style') || '';
            if (/url\(/i.test(st)) {
                el.setAttribute('style', await inlineCssResources(st, pageUrl, ctx, 0));
            }
        }

        // Inline images, favicons, video posters, and picture sources
        const imgs = Array.from(rootNode.querySelectorAll('img'));
        if (imgs.length > 0) {
            ctx.onProgress?.(`Inlining ${imgs.length} image(s)...`);
            await runPool(imgs, 8, async (imgEl) => {
                let absSrc = resolveUrl(imgEl.getAttribute('src'), pageUrl);
                if (!absSrc && imgEl.hasAttribute('srcset')) {
                    const firstEntry = (imgEl.getAttribute('srcset') || '').split(',')[0]?.trim().split(/\s+/)[0];
                    absSrc = resolveUrl(firstEntry, pageUrl);
                }
                if (!absSrc) return;
                const dataUrl = await ctx.fetchDataUrl(absSrc);
                if (dataUrl) {
                    imgEl.setAttribute('src', dataUrl);
                    imgEl.removeAttribute('srcset');
                }
            });
        }

        const sources = Array.from(rootNode.querySelectorAll('picture source[srcset]'));
        await runPool(sources, 8, async (srcEl) => {
            const firstEntry = (srcEl.getAttribute('srcset') || '').split(',')[0]?.trim().split(/\s+/)[0];
            const absSrc = resolveUrl(firstEntry, pageUrl);
            if (!absSrc) return;
            const dataUrl = await ctx.fetchDataUrl(absSrc);
            if (dataUrl) srcEl.setAttribute('srcset', dataUrl);
        });

        const iconLinks = Array.from(rootNode.querySelectorAll('link[rel~="icon"][href], link[rel="apple-touch-icon"][href]'));
        await runPool(iconLinks, 8, async (iconEl) => {
            const absHref = resolveUrl(iconEl.getAttribute('href'), pageUrl);
            if (!absHref) return;
            const dataUrl = await ctx.fetchDataUrl(absHref);
            if (dataUrl) iconEl.setAttribute('href', dataUrl);
        });

        const videos = Array.from(rootNode.querySelectorAll('video[poster]'));
        await runPool(videos, 8, async (vidEl) => {
            const absPoster = resolveUrl(vidEl.getAttribute('poster'), pageUrl);
            if (!absPoster) return;
            const dataUrl = await ctx.fetchDataUrl(absPoster);
            if (dataUrl) vidEl.setAttribute('poster', dataUrl);
        });

        // Resolve relative links and form actions
        rootNode.querySelectorAll('a[href]').forEach(a => {
            const abs = resolveUrl(a.getAttribute('href'), pageUrl);
            if (abs) a.setAttribute('href', abs);
        });
        rootNode.querySelectorAll('form[action]').forEach(f => {
            const abs = resolveUrl(f.getAttribute('action'), pageUrl);
            if (abs) f.setAttribute('action', abs);
        });

        // Recurse into Declarative Shadow DOM templates
        const shadowTpls = Array.from(rootNode.querySelectorAll('template[shadowrootmode]'));
        for (const tpl of shadowTpls) {
            if (tpl.content) {
                await archiveRoot(tpl.content, doc, pageUrl, ctx, options);
            }
        }
    }

    async function archiveDocumentHtml(rawHtml, pageUrl, options = {}) {
        const doc = options.doc || new DOMParser().parseFromString(rawHtml, 'text/html');
        const ctx = createFetchContext(options);

        // Ensure <head> exists and prepend archival metadata
        let head = doc.head || doc.querySelector('head');
        if (!head && doc.documentElement) {
            head = doc.createElement('head');
            doc.documentElement.insertBefore(head, doc.documentElement.firstChild);
        }

        await archiveRoot(doc, doc, pageUrl, ctx, options);

        if (head) {
            const sourceMeta = doc.createElement('meta');
            sourceMeta.setAttribute('name', 'source_url');
            sourceMeta.setAttribute('content', pageUrl || '');
            head.insertBefore(sourceMeta, head.firstChild);

            const dateMeta = doc.createElement('meta');
            dateMeta.setAttribute('name', 'download_date');
            dateMeta.setAttribute('content', new Date().toISOString());
            head.insertBefore(dateMeta, head.firstChild);

            if (!head.querySelector('meta[charset]')) {
                const charsetMeta = doc.createElement('meta');
                charsetMeta.setAttribute('charset', 'utf-8');
                head.insertBefore(charsetMeta, head.firstChild);
            }
        }

        return {
            html: '<!DOCTYPE html>\n' + doc.documentElement.outerHTML,
            stats: ctx.stats
        };
    }

    const api = {
        resolveUrl,
        guessMimeFromUrl,
        inlineCssResources,
        archiveDocumentHtml
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    global.OfflineArchiver = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
