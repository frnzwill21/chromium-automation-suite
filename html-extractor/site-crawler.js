(function (global) {
    'use strict';

    const NON_HTML_EXT_RE = /\.(png|jpe?g|webp|gif|svg|ico|avif|bmp|pdf|zip|rar|7z|tar|gz|mp4|webm|mov|mp3|wav|ogg|css|js|mjs|json|xml|rss|atom|woff2?|ttf|otf|eot|docx?|xlsx?|pptx?|csv|txt)(?:[?#].*)?$/i;

    function normalizeRouteUrl(rawUrl, baseUrl, expectedOrigin = null) {
        if (!rawUrl || typeof rawUrl !== 'string') return null;
        const trimmed = rawUrl.trim();
        if (!trimmed || trimmed.startsWith('#')) return null;
        if (/^(javascript|mailto|tel|data|blob|about):/i.test(trimmed)) return null;
        try {
            const u = new URL(trimmed, baseUrl);
            if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
            if (expectedOrigin && u.origin !== expectedOrigin) return null;
            if (NON_HTML_EXT_RE.test(u.pathname)) return null;
            u.hash = '';
            // Normalize trailing slash on non-root paths
            if (u.pathname.length > 1 && u.pathname.endsWith('/')) {
                u.pathname = u.pathname.replace(/\/+$/, '');
            }
            return u.href;
        } catch (e) {
            return null;
        }
    }

    function urlToLocalFilename(canonicalUrl, startUrl, usedNames = new Set()) {
        let u;
        let start;
        try {
            u = new URL(canonicalUrl);
            start = startUrl ? new URL(startUrl) : null;
        } catch (e) {
            return 'page.html';
        }

        const isRoot = u.pathname === '/' || u.pathname === '/index.html' || u.pathname === '/index.htm';
        const isStart = start && u.origin === start.origin && u.pathname === start.pathname && u.search === start.search;

        let baseName;
        if (isRoot && !u.search) {
            baseName = 'index';
        } else if (isStart && !usedNames.has('index.html') && (u.pathname === '/' || u.pathname === '')) {
            baseName = 'index';
        } else {
            let cleanPath = u.pathname.replace(/^\/+|\/+$/g, '').replace(/\.(html?|php|aspx?)$/i, '');
            if (!cleanPath) cleanPath = 'index';
            baseName = cleanPath
                .split('/')
                .map(seg => seg.replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, ''))
                .filter(Boolean)
                .join('__') || 'page';
            if (u.search) {
                const qSlug = u.search.slice(1).replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 40);
                if (qSlug) baseName += `__q_${qSlug}`;
            }
        }

        if (baseName.length > 72) {
            let h = 2166136261;
            for (let i = 0; i < canonicalUrl.length; i++) {
                h ^= canonicalUrl.charCodeAt(i);
                h = Math.imul(h, 16777619) >>> 0;
            }
            baseName = `${baseName.slice(0, 62)}_${h.toString(16).padStart(8, '0')}`;
        }
        if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(baseName)) {
            baseName = `page_${baseName}`;
        }
        let candidate = `${baseName}.html`;
        let counter = 2;
        while (usedNames.has(candidate.toLowerCase())) {
            candidate = `${baseName}-${counter}.html`;
            counter++;
        }
        usedNames.add(candidate.toLowerCase());
        return candidate;
    }

    function parseCustomRoutes(rawText, startUrl) {
        if (!rawText || typeof rawText !== 'string') return [];
        let origin = null;
        try { origin = new URL(startUrl).origin; } catch (e) {}
        const seen = new Set();
        const out = [];
        for (const line of rawText.split(/\r?\n/)) {
            const trimmed = line.trim();
            if (!trimmed || trimmed.startsWith('#')) continue;
            const norm = normalizeRouteUrl(trimmed, startUrl, origin);
            if (norm && !seen.has(norm)) {
                seen.add(norm);
                out.push(norm);
            }
        }
        return out;
    }

    function extractInternalLinksFromHtml(html, pageUrl, expectedOrigin) {
        if (!html || typeof html !== 'string') return [];
        let effectiveBase = pageUrl;
        const baseMatch = html.match(/<base\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i);
        if (baseMatch) {
            const rawBase = (baseMatch[1] ?? baseMatch[2] ?? baseMatch[3] ?? '').replace(/&amp;/g, '&');
            try { effectiveBase = new URL(rawBase, pageUrl).href; } catch (e) {}
        }
        const links = [];
        const seen = new Set();
        const hrefRe = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
        let m;
        while ((m = hrefRe.exec(html)) !== null) {
            const rawHref = (m[1] ?? m[2] ?? m[3] ?? '').replace(/&amp;/g, '&');
            const norm = normalizeRouteUrl(rawHref, effectiveBase, expectedOrigin);
            if (norm && !seen.has(norm)) {
                seen.add(norm);
                links.push(norm);
            }
        }
        return links;
    }

    function rewriteInternalLinks(html, routeMap, currentPageUrl) {
        if (!html || typeof html !== 'string' || !routeMap || routeMap.size === 0) return html;
        let expectedOrigin = null;
        try { expectedOrigin = new URL(currentPageUrl).origin; } catch (e) {}

        return html.replace(
            /(<a\b[^>]*?\bhref\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi,
            (full, prefix, dq, sq, uq) => {
                const quote = sq !== undefined ? "'" : '"';
                const rawHref = (dq ?? sq ?? uq ?? '').replace(/&amp;/g, '&');
                if (!rawHref || rawHref.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(rawHref)) {
                    return full;
                }
                try {
                    const parsed = new URL(rawHref, currentPageUrl);
                    const hash = parsed.hash || '';
                    const canonical = normalizeRouteUrl(parsed.href, currentPageUrl, expectedOrigin);
                    if (canonical && routeMap.has(canonical)) {
                        const localTarget = routeMap.get(canonical) + hash;
                        return `${prefix}${quote}${localTarget}${quote}`;
                    }
                } catch (e) {}
                return full;
            }
        );
    }

    const MIME_EXT_MAP = {
        'image/png': 'png',
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/webp': 'webp',
        'image/gif': 'gif',
        'image/svg+xml': 'svg',
        'image/x-icon': 'ico',
        'image/vnd.microsoft.icon': 'ico',
        'image/avif': 'avif',
        'font/woff2': 'woff2',
        'font/woff': 'woff',
        'font/ttf': 'ttf',
        'font/otf': 'otf',
        'application/font-woff2': 'woff2',
        'application/font-woff': 'woff',
        'application/vnd.ms-fontobject': 'eot'
    };

    function base64ToBytes(b64) {
        if (typeof Buffer !== 'undefined' && typeof Buffer.from === 'function') {
            const buf = Buffer.from(b64, 'base64');
            return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
        }
        const binary = atob(b64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
            bytes[i] = binary.charCodeAt(i);
        }
        return bytes;
    }

    function hashBytesHex(bytes, zipWriter) {
        if (zipWriter && typeof zipWriter.crc32 === 'function') {
            return zipWriter.crc32(bytes).toString(16).padStart(8, '0');
        }
        let h = 2166136261;
        for (let i = 0; i < bytes.length; i++) {
            h ^= bytes[i];
            h = Math.imul(h, 16777619) >>> 0;
        }
        return h.toString(16).padStart(8, '0');
    }

    function externalizeBase64Assets(html, assetRegistry, { minBase64Chars = 1024, zipWriter = global.ZipWriter } = {}) {
        if (!html || typeof html !== 'string' || !assetRegistry) return { html, savedChars: 0, replacements: 0 };
        let savedChars = 0;
        let replacements = 0;
        // Temporarily shield iframe srcdoc="..." attributes so their internal data: URIs stay self-contained on file://
        const shieldedSrcdocs = [];
        const shieldedHtml = html.replace(/\bsrcdoc\s*=\s*(?:"[^"]*"|'[^']*')/gi, (m) => {
            const idx = shieldedSrcdocs.length;
            shieldedSrcdocs.push(m);
            return `__OA_SRCDOC_SHIELD_${idx}__`;
        });
        const dataUriRe = /data:([a-zA-Z0-9.+/-]+);base64,([A-Za-z0-9+/=]+)/g;
        let out = shieldedHtml.replace(dataUriRe, (full, rawMime, b64) => {
            if (b64.length < minBase64Chars) return full;
            const mime = rawMime.toLowerCase();
            const ext = MIME_EXT_MAP[mime];
            if (!ext) return full;
            try {
                const bytes = base64ToBytes(b64);
                const hash = hashBytesHex(bytes, zipWriter);
                const relPath = `assets/asset_${hash}_${bytes.length}.${ext}`;
                if (!assetRegistry.has(relPath)) {
                    assetRegistry.set(relPath, bytes);
                }
                savedChars += Math.max(0, full.length - relPath.length);
                replacements++;
                return relPath;
            } catch (e) {
                return full;
            }
        });
        if (shieldedSrcdocs.length > 0) {
            out = out.replace(/__OA_SRCDOC_SHIELD_(\d+)__/g, (_m, i) => shieldedSrcdocs[Number(i)]);
        }
        return { html: out, savedChars, replacements };
    }

    async function crawlSite({
        startUrl,
        capturePageDom,
        archiveHtml,
        zipWriter = global.ZipWriter,
        options = {},
        onProgress,
        signal
    }) {
        if (!startUrl) throw new Error('Missing startUrl for site crawl.');
        if (typeof capturePageDom !== 'function') throw new Error('capturePageDom callback required.');
        if (typeof archiveHtml !== 'function') throw new Error('archiveHtml callback required.');

        const parsedStart = new URL(startUrl);
        const origin = parsedStart.origin;
        const maxPages = Math.max(1, Math.min(50, Number(options.maxPages) || 10));
        const maxDepth = Math.max(0, Math.min(3, options.maxDepth !== undefined ? Number(options.maxDepth) : 1));
        const customRoutes = parseCustomRoutes(options.customRoutesText || '', startUrl);

        const startCanonical = normalizeRouteUrl(startUrl, startUrl, origin);
        if (!startCanonical) throw new Error('Start URL must be an http/https webpage.');

        const queue = [];
        const queuedOrVisited = new Set();
        if (customRoutes.length > 0) {
            for (const r of customRoutes.slice(0, maxPages)) {
                queue.push({ url: r, depth: 0 });
                queuedOrVisited.add(r);
            }
        } else {
            queue.push({ url: startCanonical, depth: 0 });
            queuedOrVisited.add(startCanonical);
        }

        const sharedCaches = { textCache: new Map(), dataUrlCache: new Map() };
        const usedNames = new Set();
        const routeMap = new Map();
        const capturedPages = [];
        const startedAt = Date.now();

        let qCursor = 0;
        while (qCursor < queue.length && capturedPages.length < maxPages) {
            if (signal?.aborted) {
                throw new Error('Site crawl cancelled by user.');
            }
            const { url, depth } = queue[qCursor++];
            const remaining = queue.length - qCursor;
            const pageNum = capturedPages.length + 1;
            const totalKnown = Math.min(maxPages, capturedPages.length + remaining + 1);
            let pathname = '/';
            try { pathname = new URL(url).pathname || '/'; } catch (e) {}
            onProgress?.(`Crawling [${pageNum}/${totalKnown}]: ${pathname}...`);

            const t0 = Date.now();
            let rawHtml;
            try {
                rawHtml = await capturePageDom(url, pageNum === 1 && url === startCanonical);
            } catch (err) {
                capturedPages.push({
                    url,
                    pathname,
                    filename: null,
                    error: err?.message || String(err)
                });
                continue;
            }
            const domCaptureMs = Date.now() - t0;

            if (signal?.aborted) {
                throw new Error('Site crawl cancelled by user.');
            }

            // Discover internal links before archiving if auto-discovering
            if (customRoutes.length === 0 && depth < maxDepth) {
                const discovered = extractInternalLinksFromHtml(rawHtml, url, origin);
                for (const nextUrl of discovered) {
                    if (!queuedOrVisited.has(nextUrl) && (capturedPages.length + (queue.length - qCursor) + 1) < maxPages) {
                        queuedOrVisited.add(nextUrl);
                        queue.push({ url: nextUrl, depth: depth + 1 });
                    }
                }
            }

            onProgress?.(`Archiving [${pageNum}/${Math.min(maxPages, capturedPages.length + (queue.length - qCursor) + 1)}]: ${pathname}...`);
            const t1 = Date.now();
            const archived = await archiveHtml(rawHtml, url, {
                ...options,
                sharedCaches,
                onProgress: (subMsg) => onProgress?.(`[${pageNum}/${Math.min(maxPages, capturedPages.length + (queue.length - qCursor) + 1)}] ${pathname}: ${subMsg}`)
            });
            const archiveMs = Date.now() - t1;

            const filename = urlToLocalFilename(url, startCanonical, usedNames);
            routeMap.set(url, filename);
            capturedPages.push({
                url,
                pathname,
                filename,
                html: archived.html,
                domCaptureMs,
                archiveMs,
                stats: archived.stats
            });
        }

        // Second pass: rewrite internal links & optionally externalize repeated Base64 assets into shared assets/ folder
        onProgress?.('Rewriting internal links for offline navigation...');
        const useSharedAssets = options.sharedAssetsFolder !== false;
        const assetRegistry = useSharedAssets ? new Map() : null;
        const zipEntries = [];
        const reportRoutes = [];
        let totalAssetsInlined = 0;
        let totalFontsPruned = 0;
        let totalIframesNeutralized = 0;
        let totalAssetsFailed = 0;
        let totalExternalizedSavedChars = 0;

        for (const page of capturedPages) {
            if (page.error || !page.html) {
                reportRoutes.push({ url: page.url, pathname: page.pathname, error: page.error || 'Empty DOM' });
                continue;
            }
            let finalHtml = rewriteInternalLinks(page.html, routeMap, page.url);
            if (useSharedAssets) {
                const extRes = externalizeBase64Assets(finalHtml, assetRegistry, { zipWriter });
                finalHtml = extRes.html;
                totalExternalizedSavedChars += extRes.savedChars;
            }
            const bytes = new TextEncoder().encode(finalHtml).length;
            zipEntries.push({ name: page.filename, data: finalHtml });

            totalAssetsInlined += page.stats?.assetsInlined || 0;
            totalFontsPruned += page.stats?.fontsPruned || 0;
            totalIframesNeutralized += page.stats?.iframesNeutralized || 0;
            totalAssetsFailed += page.stats?.assetsFailed || 0;

            reportRoutes.push({
                url: page.url,
                pathname: page.pathname,
                filename: page.filename,
                domCaptureMs: page.domCaptureMs,
                archiveMs: page.archiveMs,
                sizeKB: Number((bytes / 1024).toFixed(1)),
                stats: page.stats
            });
        }

        if (assetRegistry && assetRegistry.size > 0) {
            for (const [assetPath, assetBytes] of assetRegistry.entries()) {
                zipEntries.push({ name: assetPath, data: assetBytes });
            }
        }

        const htmlPagesCount = reportRoutes.filter(r => !r.error).length;
        const report = {
            crawledAt: new Date().toISOString(),
            startUrl: startCanonical,
            origin,
            totalMs: Date.now() - startedAt,
            pagesCrawled: htmlPagesCount,
            pagesFailed: capturedPages.length - htmlPagesCount,
            sharedAssetsFolder: useSharedAssets,
            sharedAssetsCount: assetRegistry ? assetRegistry.size : 0,
            sharedAssetsSavedKB: Number((totalExternalizedSavedChars / 1024).toFixed(1)),
            totalAssetsInlined,
            totalFontsPruned,
            totalIframesNeutralized,
            totalAssetsFailed,
            routeMap: Object.fromEntries(routeMap.entries()),
            routes: reportRoutes
        };

        zipEntries.push({
            name: 'crawl-report.json',
            data: JSON.stringify(report, null, 2)
        });

        onProgress?.(`Compressing ${zipEntries.length} files into offline ZIP...`);
        const zipBytes = await zipWriter.createZip(zipEntries, { compress: true });

        return {
            zipBytes,
            report,
            routeMap
        };
    }


    async function buildManualBundleZip(views = [], { sharedAssetsFolder = true, zipWriter = global.ZipWriter } = {}) {
        if (!Array.isArray(views) || views.length === 0) {
            throw new Error('No views added to bundle.');
        }
        const usedNames = new Set();
        const routeMap = new Map();
        const startUrl = views[0]?.url || 'https://offline.local/';
        const mapped = views.map((v, idx) => {
            const norm = normalizeRouteUrl(v.url, startUrl) || v.url;
            const filename = urlToLocalFilename(norm || `https://offline.local/view-${idx + 1}`, startUrl, usedNames);
            if (norm && !routeMap.has(norm)) {
                routeMap.set(norm, filename);
            }
            return { ...v, norm, filename };
        });

        const assetRegistry = sharedAssetsFolder ? new Map() : null;
        const zipEntries = [];
        let savedChars = 0;

        for (const item of mapped) {
            let finalHtml = rewriteInternalLinks(item.html || '', routeMap, item.url || startUrl);
            if (sharedAssetsFolder) {
                const extRes = externalizeBase64Assets(finalHtml, assetRegistry, { zipWriter });
                finalHtml = extRes.html;
                savedChars += extRes.savedChars;
            }
            zipEntries.push({ name: item.filename, data: finalHtml });
        }

        if (assetRegistry && assetRegistry.size > 0) {
            for (const [assetPath, bytes] of assetRegistry.entries()) {
                zipEntries.push({ name: assetPath, data: bytes });
            }
        }

        const report = {
            bundledAt: new Date().toISOString(),
            mode: 'manual-multi-state-bundle',
            viewsCount: mapped.length,
            sharedAssetsFolder,
            sharedAssetsCount: assetRegistry ? assetRegistry.size : 0,
            sharedAssetsSavedKB: Number((savedChars / 1024).toFixed(1)),
            views: mapped.map(m => ({
                url: m.url,
                title: m.title || '',
                filename: m.filename,
                addedAt: m.addedAt || null,
                stats: m.stats || null
            }))
        };
        zipEntries.push({ name: 'bundle-report.json', data: JSON.stringify(report, null, 2) });

        const zipBytes = await zipWriter.createZip(zipEntries, { compress: true });
        return { zipBytes, report, routeMap };
    }

    const api = {
        normalizeRouteUrl,
        urlToLocalFilename,
        parseCustomRoutes,
        extractInternalLinksFromHtml,
        rewriteInternalLinks,
        externalizeBase64Assets,
        crawlSite,
        buildManualBundleZip
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    global.SiteCrawler = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
