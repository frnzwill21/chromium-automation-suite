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
        const links = [];
        const seen = new Set();
        const hrefRe = /<a\b[^>]*?\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/gi;
        let m;
        while ((m = hrefRe.exec(html)) !== null) {
            const rawHref = (m[1] ?? m[2] ?? m[3] ?? '').replace(/&amp;/g, '&');
            const norm = normalizeRouteUrl(rawHref, pageUrl, expectedOrigin);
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
            /(<a\b[^>]*?\bhref\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi,
            (full, prefix, dq, sq) => {
                const quote = dq !== undefined ? '"' : "'";
                const rawHref = (dq !== undefined ? dq : sq).replace(/&amp;/g, '&');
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

        while (queue.length > 0 && capturedPages.length < maxPages) {
            if (signal?.aborted) {
                throw new Error('Site crawl cancelled by user.');
            }
            const { url, depth } = queue.shift();
            const pageNum = capturedPages.length + 1;
            const totalKnown = Math.min(maxPages, capturedPages.length + queue.length + 1);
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
                    if (!queuedOrVisited.has(nextUrl) && (capturedPages.length + queue.length + 1) < maxPages) {
                        queuedOrVisited.add(nextUrl);
                        queue.push({ url: nextUrl, depth: depth + 1 });
                    }
                }
            }

            onProgress?.(`Archiving [${pageNum}/${Math.min(maxPages, capturedPages.length + queue.length + 1)}]: ${pathname}...`);
            const t1 = Date.now();
            const archived = await archiveHtml(rawHtml, url, {
                ...options,
                sharedCaches,
                onProgress: (subMsg) => onProgress?.(`[${pageNum}/${Math.min(maxPages, capturedPages.length + queue.length + 1)}] ${pathname}: ${subMsg}`)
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

        // Second pass: rewrite internal links across all crawled pages to point to local .html files
        onProgress?.('Rewriting internal links for offline navigation...');
        const zipEntries = [];
        const reportRoutes = [];
        let totalAssetsInlined = 0;
        let totalFontsPruned = 0;
        let totalIframesNeutralized = 0;
        let totalAssetsFailed = 0;

        for (const page of capturedPages) {
            if (page.error || !page.html) {
                reportRoutes.push({ url: page.url, pathname: page.pathname, error: page.error || 'Empty DOM' });
                continue;
            }
            const rewrittenHtml = rewriteInternalLinks(page.html, routeMap, page.url);
            const bytes = new TextEncoder().encode(rewrittenHtml).length;
            zipEntries.push({ name: page.filename, data: rewrittenHtml });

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

        const report = {
            crawledAt: new Date().toISOString(),
            startUrl: startCanonical,
            origin,
            totalMs: Date.now() - startedAt,
            pagesCrawled: zipEntries.length,
            pagesFailed: capturedPages.length - zipEntries.length,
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

    const api = {
        normalizeRouteUrl,
        urlToLocalFilename,
        parseCustomRoutes,
        extractInternalLinksFromHtml,
        rewriteInternalLinks,
        crawlSite
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    global.SiteCrawler = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
