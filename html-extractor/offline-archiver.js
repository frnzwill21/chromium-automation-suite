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
        css: 'text/css',
        js: 'application/javascript',
        mjs: 'application/javascript'
    };

    const DATA_ASSET_ATTRS = [
        'data-poster',
        'data-bg',
        'data-background',
        'data-background-image',
        'data-src',
        'data-lazy-src',
        'data-original',
        'data-large-src',
        'data-full-src'
    ];

    const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|avif|ico)(?:[?#].*)?$/i;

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

    function escapeHtmlAttr(val) {
        return String(val || '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function pickBestSrcsetUrl(srcset, baseUrl) {
        if (!srcset || typeof srcset !== 'string') return null;
        const candidates = [];
        const entryRe = /([^\s,][^\s]*?)(?:\s+(\d+(?:\.\d+)?[wx]))?(?=\s*,\s*|\s*$)/gi;
        const tokens = srcset.trim().split(/\s+/);
        let i = 0;
        while (i < tokens.length) {
            let rawUrl = tokens[i];
            let desc = '';
            if (rawUrl.endsWith(',')) {
                rawUrl = rawUrl.replace(/,+$/, '');
                i++;
            } else if (i + 1 < tokens.length && /^\d+(?:\.\d+)?[wx],?$/i.test(tokens[i + 1])) {
                desc = tokens[i + 1].replace(/,+$/, '');
                i += 2;
            } else {
                rawUrl = rawUrl.replace(/,+$/, '');
                i++;
            }
            const resolved = resolveUrl(rawUrl, baseUrl);
            if (!resolved) continue;
            let score = 1;
            const wMatch = desc.match(/^(\d+(?:\.\d+)?)w$/i);
            const xMatch = desc.match(/^(\d+(?:\.\d+)?)x$/i);
            if (wMatch) score = parseFloat(wMatch[1]);
            else if (xMatch) score = parseFloat(xMatch[1]) * 1000;
            candidates.push({ url: resolved, score });
        }
        if (candidates.length === 0) return null;
        candidates.sort((a, b) => b.score - a.score);
        return candidates[0].url;
    }

    function parseUnicodeRanges(rangeStr) {
        if (!rangeStr || typeof rangeStr !== 'string') return [];
        const ranges = [];
        for (const rawToken of rangeStr.split(',')) {
            const token = rawToken.trim();
            const m = token.match(/^U\+([0-9A-Fa-f?]+)(?:-([0-9A-Fa-f]+))?$/i);
            if (!m) continue;
            if (m[2]) {
                const start = parseInt(m[1], 16);
                const end = parseInt(m[2], 16);
                if (!Number.isNaN(start) && !Number.isNaN(end)) ranges.push([start, end]);
            } else if (m[1].includes('?')) {
                const start = parseInt(m[1].replace(/\?/g, '0'), 16);
                const end = parseInt(m[1].replace(/\?/g, 'F'), 16);
                if (!Number.isNaN(start) && !Number.isNaN(end)) ranges.push([start, end]);
            } else {
                const cp = parseInt(m[1], 16);
                if (!Number.isNaN(cp)) ranges.push([cp, cp]);
            }
        }
        return ranges;
    }

    function collectDocumentCodepoints(doc) {
        const text = doc?.body?.textContent || doc?.documentElement?.textContent || '';
        const cps = new Set();
        for (const ch of text) {
            const cp = ch.codePointAt(0);
            if (cp !== undefined) cps.add(cp);
        }
        return cps;
    }

    function hasCodepointInRanges(codepoints, ranges) {
        if (!codepoints || codepoints.size === 0 || !ranges || ranges.length === 0) return true;
        for (const cp of codepoints) {
            for (let i = 0; i < ranges.length; i++) {
                if (cp >= ranges[i][0] && cp <= ranges[i][1]) return true;
            }
        }
        return false;
    }

    const ICON_FONT_FAMILY_RE = /icon|awesome|symbol|glyph|dashicon|icomoon|feather|remix|material/i;

    function overlapsPrivateUseArea(ranges) {
        for (let i = 0; i < ranges.length; i++) {
            const [s, e] = ranges[i];
            if ((s <= 0xF8FF && e >= 0xE000) || (s <= 0xFFFFD && e >= 0xF0000)) return true;
        }
        return false;
    }

    function pruneUnusedFontFaces(cssText, usedCodepoints, stats) {
        if (!cssText || !usedCodepoints || usedCodepoints.size === 0) return cssText;
        return cssText.replace(/@font-face\s*\{[^}]*\}/gi, (block) => {
            const ffMatch = block.match(/font-family\s*:\s*([^;]+);?/i);
            if (ffMatch && ICON_FONT_FAMILY_RE.test(ffMatch[1])) return block;
            const urMatch = block.match(/unicode-range\s*:\s*([^;]+);?/i);
            if (!urMatch) return block;
            const ranges = parseUnicodeRanges(urMatch[1]);
            if (ranges.length === 0 || overlapsPrivateUseArea(ranges)) return block;
            if (hasCodepointInRanges(usedCodepoints, ranges)) {
                return block;
            }
            if (stats) stats.fontsPruned = (stats.fontsPruned || 0) + 1;
            return '';
        });
    }

    function buildOfflineIframePlaceholder(origUrl) {
        let host = origUrl;
        try {
            host = new URL(origUrl).hostname;
        } catch (e) {}
        const safeUrl = escapeHtmlAttr(origUrl);
        const safeHost = escapeHtmlAttr(host);
        return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#334155;display:flex;align-items:center;justify-content:center;text-align:center;padding:12px;box-sizing:border-box}.box{max-width:360px;padding:14px 16px;border:1px dashed #cbd5e1;border-radius:10px;background:#fff}h4{margin:0 0 6px;font-size:13px;color:#0f172a}p{margin:0 0 8px;font-size:11px;color:#64748b;word-break:break-all}a{font-size:11px;color:#2563eb;text-decoration:none}a:hover{text-decoration:underline}</style></head><body><div class="box"><h4>Offline Archive Placeholder</h4><p>External embed (${safeHost}) neutralized to prevent offline network leaks.</p><a href="${safeUrl}" target="_blank" rel="noopener noreferrer">Open original embed</a></div></body></html>`;
    }

    function buildOfflineInteractiveShim() {
        return `(function(){
if(window.__oaShimReady)return;window.__oaShimReady=true;
function initTabs(){
  document.querySelectorAll('[data-tab]').forEach(function(btn){
    btn.addEventListener('click',function(e){
      var id=btn.getAttribute('data-tab');if(!id)return;
      var target=document.getElementById(id);if(!target)return;
      e.preventDefault();
      var scope=btn.closest('section,main,.container')||document;
      scope.querySelectorAll('[data-tab]').forEach(function(b){b.classList.toggle('active',b===btn);b.classList.toggle('is-active',b===btn);});
      scope.querySelectorAll('.tab-content,[data-tab-panel]').forEach(function(p){p.classList.toggle('active',p===target);p.hidden=p!==target;});
    });
  });
  document.querySelectorAll('[role="tab"][aria-controls]').forEach(function(tab){
    tab.addEventListener('click',function(e){
      var id=tab.getAttribute('aria-controls');var panel=id&&document.getElementById(id);if(!panel)return;
      e.preventDefault();
      var list=tab.closest('[role="tablist"]')||document;
      list.querySelectorAll('[role="tab"]').forEach(function(t){
        var on=t===tab;t.setAttribute('aria-selected',on?'true':'false');
        var pid=t.getAttribute('aria-controls');var p=pid&&document.getElementById(pid);
        if(p)p.hidden=!on;
      });
    });
  });
}
function initFilters(){
  var btns=Array.from(document.querySelectorAll('[data-filter]'));
  if(!btns.length)return;
  btns.forEach(function(btn){
    btn.addEventListener('click',function(e){
      e.preventDefault();
      var filter=(btn.getAttribute('data-filter')||'all').toLowerCase();
      var scope=btn.closest('section,main')||document;
      scope.querySelectorAll('[data-filter]').forEach(function(b){b.classList.toggle('is-active',b===btn);b.classList.toggle('active',b===btn);});
      var items=Array.from(scope.querySelectorAll('[data-cat],[data-category]'));
      var visible=0;
      items.forEach(function(item){
        var cat=(item.getAttribute('data-cat')||item.getAttribute('data-category')||'').toLowerCase();
        var show=filter==='all'||filter==='semua'||cat===filter;
        item.hidden=!show;
        if(show)visible++;
      });
      var countEl=scope.querySelector('#prEntryCount,[data-filter-count]');
      if(countEl){countEl.textContent=visible+' item ditampilkan';}
    });
  });
}
function initPosters(){
  var triggers=Array.from(document.querySelectorAll('[data-poster]'));
  if(!triggers.length)return;
  var overlay=null;
  function openModal(src,caption){
    if(!overlay){
      overlay=document.createElement('div');
      overlay.style.cssText='position:fixed;inset:0;z-index:2147483646;background:rgba(15,23,42,.85);display:flex;align-items:center;justify-content:center;padding:24px;cursor:zoom-out;';
      overlay.innerHTML='<figure style="margin:0;max-width:92vw;max-height:92vh;text-align:center"><img style="max-width:92vw;max-height:82vh;border-radius:10px;box-shadow:0 12px 40px rgba(0,0,0,.5)"><figcaption style="color:#f8fafc;margin-top:10px;font:14px/1.4 system-ui,sans-serif"></figcaption></figure>';
      overlay.addEventListener('click',function(){overlay.style.display='none';});
      document.addEventListener('keydown',function(ev){if(ev.key==='Escape'&&overlay)overlay.style.display='none';});
      document.body.appendChild(overlay);
    }
    overlay.querySelector('img').src=src;
    overlay.querySelector('figcaption').textContent=caption||'';
    overlay.style.display='flex';
  }
  triggers.forEach(function(btn){
    btn.addEventListener('click',function(e){
      var src=btn.getAttribute('data-poster');if(!src)return;
      e.preventDefault();
      openModal(src,btn.getAttribute('data-caption')||'');
    });
  });
}
function initCapturedPopups(){
  var triggers=Array.from(document.querySelectorAll('[data-oa-trigger-id]'));
  if(!triggers.length)return;
  var modal=null;
  function showPopup(tpl,label){
    if(!modal){
      modal=document.createElement('div');
      modal.setAttribute('data-oa-runtime-modal','true');
      modal.style.cssText='position:fixed;inset:0;z-index:2147483646;background:rgba(15,23,42,.78);display:flex;align-items:center;justify-content:center;padding:20px;';
      modal.innerHTML='<div style="position:relative;max-width:92vw;max-height:88vh;overflow:auto;background:#fff;color:#0f172a;border-radius:12px;padding:18px;box-shadow:0 20px 60px rgba(0,0,0,.45)"><button type="button" data-oa-close="1" style="position:sticky;top:0;float:right;border:none;background:#e2e8f0;color:#0f172a;border-radius:6px;padding:4px 10px;cursor:pointer;font-weight:700">✕</button><div data-oa-modal-body="1"></div></div>';
      modal.addEventListener('click',function(ev){if(ev.target===modal||ev.target.getAttribute('data-oa-close')==='1')modal.style.display='none';});
      document.addEventListener('keydown',function(ev){if(ev.key==='Escape'&&modal)modal.style.display='none';});
      document.body.appendChild(modal);
    }
    var body=modal.querySelector('[data-oa-modal-body="1"]');
    body.innerHTML='';
    body.appendChild(tpl.content.cloneNode(true));
    modal.style.display='flex';
  }
  triggers.forEach(function(btn){
    var id=btn.getAttribute('data-oa-trigger-id');
    var kind=btn.getAttribute('data-oa-trigger-kind')||'popup';
    var tpl=document.querySelector('template[data-oa-captured-popup="'+id+'"]');
    if(!tpl)return;
    btn.addEventListener('click',function(e){
      e.preventDefault();
      if(kind==='expandable'){
        var existing=document.querySelector('[data-oa-inline-panel="'+id+'"]');
        if(existing){
          var open=existing.style.display==='none';
          existing.style.display=open?'block':'none';
          btn.setAttribute('aria-expanded',open?'true':'false');
          return;
        }
        var box=document.createElement('div');
        box.setAttribute('data-oa-inline-panel',id);
        box.style.cssText='margin:8px 0;padding:10px;border:1px solid #cbd5e1;border-radius:8px;background:rgba(248,250,252,.96);';
        box.appendChild(tpl.content.cloneNode(true));
        btn.insertAdjacentElement('afterend',box);
        btn.setAttribute('aria-expanded','true');
      } else {
        showPopup(tpl,tpl.getAttribute('data-oa-trigger-label')||'');
      }
    });
  });
}
if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',function(){initTabs();initFilters();initPosters();initCapturedPopups();});}
else{initTabs();initFilters();initPosters();initCapturedPopups();}
})();`;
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
        const compressImage = typeof options.compressImage === 'function' ? options.compressImage : null;
        const timeoutMs = options.timeoutMs || 8000;
        const textCache = options.sharedCaches?.textCache instanceof Map ? options.sharedCaches.textCache : new Map();
        const dataUrlCache = options.sharedCaches?.dataUrlCache instanceof Map ? options.sharedCaches.dataUrlCache : new Map();
        const inlinedSheetUrls = new Set();
        const stats = {
            stylesheets: 0,
            dedupedSheets: 0,
            assetsInlined: 0,
            assetsFailed: 0,
            failedUrls: [],
            fontsPruned: 0,
            iframesNeutralized: 0,
            dataAttrsInlined: 0,
            popupsArchived: 0
        };

        function recordFailure(url, reason) {
            stats.assetsFailed++;
            if (stats.failedUrls.length < 100) {
                stats.failedUrls.push({ url, reason: String(reason || 'failed') });
            }
        }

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
                    recordFailure(url, e?.message || 'text fetch failed');
                    return null;
                }
            })();
            textCache.set(url, p);
            return p;
        }

        function fetchDataUrl(url, { allowCompress = false } = {}) {
            const cacheKey = `${allowCompress ? 'c:' : 'r:'}${url}`;
            if (dataUrlCache.has(cacheKey)) return dataUrlCache.get(cacheKey);
            const p = (async () => {
                let dataUrl = null;
                if (backgroundFetch) {
                    try {
                        const bgRes = await backgroundFetch(url, 'dataUrl', timeoutMs);
                        if (bgRes && bgRes.ok && typeof bgRes.data === 'string') {
                            dataUrl = bgRes.data;
                        }
                    } catch (e) {}
                }
                if (!dataUrl) {
                    try {
                        const res = await fetchWithTimeout(url);
                        const rawCt = res.headers?.get?.('content-type') || '';
                        const cleanCt = rawCt.split(';')[0].trim().toLowerCase();
                        const mime = (!cleanCt || cleanCt === 'application/octet-stream')
                            ? guessMimeFromUrl(url)
                            : cleanCt;
                        const buf = await res.arrayBuffer();
                        const b64 = bytesToBase64(new Uint8Array(buf));
                        dataUrl = `data:${mime};base64,${b64}`;
                    } catch (e) {
                        recordFailure(url, e?.message || 'binary fetch failed');
                        return null;
                    }
                }
                if (allowCompress && compressImage && /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(dataUrl)) {
                    try {
                        const compressed = await compressImage(dataUrl);
                        if (compressed && compressed.length < dataUrl.length) {
                            dataUrl = compressed;
                        }
                    } catch (e) {}
                }
                stats.assetsInlined++;
                return dataUrl;
            })();
            dataUrlCache.set(cacheKey, p);
            return p;
        }

        return {
            fetchText,
            fetchDataUrl,
            stats,
            inlinedSheetUrls,
            usedCodepoints: options.usedCodepoints || null,
            pruneUnusedFonts: options.pruneUnusedFonts !== false,
            onProgress: options.onProgress
        };
    }

    async function inlineCssResources(cssText, cssBaseUrl, ctx, depth = 0) {
        if (!cssText) return '';
        // Strip CSS comments so commented-out @import or url() never trigger ghost fetches
        let out = cssText.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*[\s\S]*?\*\//g, (m, str) => str || '');

        if (ctx.pruneUnusedFonts && ctx.usedCodepoints) {
            out = pruneUnusedFontFaces(out, ctx.usedCodepoints, ctx.stats);
        }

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
                    if (ctx.inlinedSheetUrls && ctx.inlinedSheetUrls.has(imp.resolved)) {
                        ctx.stats.dedupedSheets = (ctx.stats.dedupedSheets || 0) + 1;
                        if (!replacements.has(imp.full)) replacements.set(imp.full, '');
                        return;
                    }
                    ctx.inlinedSheetUrls?.add(imp.resolved);
                    const importedCss = await ctx.fetchText(imp.resolved);
                    if (importedCss !== null) {
                        ctx.stats.stylesheets++;
                        const inlined = await inlineCssResources(importedCss, imp.resolved, ctx, depth + 1);
                        replacements.set(imp.full, imp.media ? `@media ${imp.media} {\n${inlined}\n}` : inlined);
                    } else {
                        ctx.inlinedSheetUrls?.delete(imp.resolved);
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

        // Remove external resource hints (zero network leaks) & extension UI markers
        rootNode.querySelectorAll(
            'link[rel="preload"], link[rel="modulepreload"], link[rel="preconnect"], link[rel="dns-prefetch"], link[rel="prefetch"], [data-html-extractor-ui]'
        ).forEach(el => el.remove());

        // Strip CSP and meta-refresh tags that block inline data: URIs / offline shim or redirect away offline
        rootNode.querySelectorAll('meta[http-equiv]').forEach(meta => {
            const eq = (meta.getAttribute('http-equiv') || '').trim().toLowerCase();
            if (eq === 'content-security-policy' || eq === 'refresh') {
                meta.remove();
            }
        });

        // Handle scripts
        if (!options.keepScripts) {
            rootNode.querySelectorAll('script').forEach(el => el.remove());
        } else {
            let pageOrigin = null;
            try { pageOrigin = new URL(pageUrl).origin; } catch (e) {}
            const scripts = Array.from(rootNode.querySelectorAll('script[src]'));
            await runPool(scripts, 6, async (scriptEl) => {
                const absSrc = resolveUrl(scriptEl.getAttribute('src'), pageUrl);
                if (!absSrc) {
                    scriptEl.remove();
                    return;
                }
                let scriptOrigin = null;
                try { scriptOrigin = new URL(absSrc).origin; } catch (e) {}
                if (pageOrigin && scriptOrigin !== pageOrigin && !options.keepExternalScripts) {
                    scriptEl.remove();
                    return;
                }
                const jsText = await ctx.fetchText(absSrc);
                if (jsText !== null) {
                    scriptEl.removeAttribute('src');
                    scriptEl.removeAttribute('integrity');
                    scriptEl.removeAttribute('nonce');
                    scriptEl.setAttribute('data-inlined-from', absSrc);
                    scriptEl.textContent = jsText.replace(/<\/script/gi, '<\\/script');
                }
            });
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

        // Handle iframes: same-origin -> srcdoc, cross-origin -> neutralized placeholder (0 network leaks)
        const iframes = Array.from(rootNode.querySelectorAll('iframe'));
        for (const iframe of iframes) {
            const capturedSrcdoc = iframe.getAttribute('data-oa-srcdoc');
            if (capturedSrcdoc) {
                iframe.removeAttribute('data-oa-srcdoc');
                const origSrc = resolveUrl(iframe.getAttribute('src'), pageUrl) || pageUrl;
                try {
                    const innerDoc = new DOMParser().parseFromString(capturedSrcdoc, 'text/html');
                    await archiveRoot(innerDoc, innerDoc, origSrc, ctx, options);
                    iframe.setAttribute('srcdoc', '<!DOCTYPE html>\n' + innerDoc.documentElement.outerHTML);
                    iframe.removeAttribute('src');
                } catch (e) {}
                continue;
            }
            if (options.neutralizeExternalIframes !== false) {
                const absSrc = resolveUrl(iframe.getAttribute('src'), pageUrl);
                if (absSrc) {
                    iframe.setAttribute('data-original-src', absSrc);
                    iframe.removeAttribute('src');
                    iframe.setAttribute('srcdoc', buildOfflineIframePlaceholder(absSrc));
                    ctx.stats.iframesNeutralized++;
                }
            }
        }

        // Inline external stylesheets (with URL deduplication)
        const linkSheets = Array.from(rootNode.querySelectorAll('link[rel="stylesheet"][href]'));
        if (linkSheets.length > 0) {
            ctx.onProgress?.(`Inlining ${linkSheets.length} stylesheet(s)...`);
            await runPool(linkSheets, 8, async (linkEl) => {
                const absHref = resolveUrl(linkEl.getAttribute('href'), pageUrl);
                if (!absHref) return;
                if (ctx.inlinedSheetUrls.has(absHref)) {
                    ctx.stats.dedupedSheets++;
                    linkEl.remove();
                    return;
                }
                ctx.inlinedSheetUrls.add(absHref);
                const cssText = await ctx.fetchText(absHref);
                if (cssText === null) {
                    ctx.inlinedSheetUrls.delete(absHref);
                    if (options.neutralizeExternalIframes !== false) {
                        linkEl.setAttribute('data-failed-href', absHref);
                        linkEl.removeAttribute('href');
                    }
                    return;
                }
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
            if (styleEl.hasAttribute('data-inlined-from')) continue;
            const text = styleEl.textContent || '';
            if (text.includes('@import') || /url\(/i.test(text) || text.includes('@font-face')) {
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

        // Inline images (prefer live currentSrc > src > lazy data-* > best srcset)
        const imgs = Array.from(rootNode.querySelectorAll('img'));
        if (imgs.length > 0) {
            ctx.onProgress?.(`Inlining ${imgs.length} image(s)...`);
            await runPool(imgs, 8, async (imgEl) => {
                const currentSrc = imgEl.getAttribute('data-oa-current-src');
                imgEl.removeAttribute('data-oa-current-src');
                if (imgEl.getAttribute('loading') === 'lazy') {
                    imgEl.removeAttribute('loading');
                }

                const rawSrc = imgEl.getAttribute('src');
                let absSrc = resolveUrl(currentSrc, pageUrl)
                    || resolveUrl(rawSrc, pageUrl)
                    || resolveUrl(imgEl.getAttribute('data-src'), pageUrl)
                    || resolveUrl(imgEl.getAttribute('data-lazy-src'), pageUrl)
                    || resolveUrl(imgEl.getAttribute('data-original'), pageUrl);

                if (!absSrc && imgEl.hasAttribute('srcset')) {
                    absSrc = pickBestSrcsetUrl(imgEl.getAttribute('srcset'), pageUrl);
                }
                if (!absSrc && imgEl.hasAttribute('data-srcset')) {
                    absSrc = pickBestSrcsetUrl(imgEl.getAttribute('data-srcset'), pageUrl);
                }

                if (!absSrc) {
                    // Prevent empty src="" from triggering broken image errors offline
                    if (rawSrc !== null && rawSrc.trim() === '') {
                        imgEl.removeAttribute('src');
                        imgEl.setAttribute('data-oa-empty-src', 'true');
                    }
                    return;
                }

                const dataUrl = await ctx.fetchDataUrl(absSrc, { allowCompress: !!options.compressImages });
                if (dataUrl) {
                    imgEl.setAttribute('src', dataUrl);
                    imgEl.removeAttribute('srcset');
                }
            });
        }

        // Inline SVG <image href / xlink:href>
        const svgImages = Array.from(rootNode.querySelectorAll('image[href], image[xlink\\:href]'));
        await runPool(svgImages, 8, async (svgImg) => {
            const rawHref = svgImg.getAttribute('href') || svgImg.getAttribute('xlink:href');
            const absHref = resolveUrl(rawHref, pageUrl);
            if (!absHref) return;
            const dataUrl = await ctx.fetchDataUrl(absHref, { allowCompress: !!options.compressImages });
            if (dataUrl) {
                if (svgImg.hasAttribute('href')) svgImg.setAttribute('href', dataUrl);
                if (svgImg.hasAttribute('xlink:href')) svgImg.setAttribute('xlink:href', dataUrl);
            }
        });

        // Inline data-* image attributes (e.g. data-poster for lightboxes, data-bg)
        if (options.inlineDataAssets !== false) {
            const selector = DATA_ASSET_ATTRS.map(a => `[${a}]`).join(', ');
            const dataEls = Array.from(rootNode.querySelectorAll(selector));
            await runPool(dataEls, 8, async (el) => {
                for (const attr of DATA_ASSET_ATTRS) {
                    const val = el.getAttribute(attr);
                    if (!val || !IMAGE_EXT_RE.test(val.trim())) continue;
                    const absUrl = resolveUrl(val, pageUrl);
                    if (!absUrl) continue;
                    const dataUrl = await ctx.fetchDataUrl(absUrl, { allowCompress: !!options.compressImages });
                    if (dataUrl) {
                        el.setAttribute(attr, dataUrl);
                        ctx.stats.dataAttrsInlined++;
                    }
                }
            });
        }

        const sources = Array.from(rootNode.querySelectorAll('picture source[srcset]'));
        await runPool(sources, 8, async (srcEl) => {
            const absSrc = pickBestSrcsetUrl(srcEl.getAttribute('srcset'), pageUrl);
            if (!absSrc) return;
            const dataUrl = await ctx.fetchDataUrl(absSrc, { allowCompress: !!options.compressImages });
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
            const dataUrl = await ctx.fetchDataUrl(absPoster, { allowCompress: !!options.compressImages });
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

        // Recurse into Declarative Shadow DOM templates & captured interactive popup/expandable templates
        const shadowTpls = Array.from(rootNode.querySelectorAll('template[shadowrootmode]'));
        for (const tpl of shadowTpls) {
            if (tpl.content) {
                await archiveRoot(tpl.content, doc, pageUrl, ctx, options);
            }
        }
        const popupTpls = Array.from(rootNode.querySelectorAll('template[data-oa-captured-popup]'));
        for (const tpl of popupTpls) {
            ctx.stats.popupsArchived = (ctx.stats.popupsArchived || 0) + 1;
            if (tpl.content) {
                await archiveRoot(tpl.content, doc, pageUrl, ctx, options);
            }
        }
    }

    async function archiveDocumentHtml(rawHtml, pageUrl, options = {}) {
        const doc = options.doc || new DOMParser().parseFromString(rawHtml, 'text/html');

        // Resolve effective base URL from <base href> if present, then remove <base>
        let effectiveBaseUrl = pageUrl;
        const baseEl = doc.querySelector('base[href]');
        if (baseEl) {
            const resolvedBase = resolveUrl(baseEl.getAttribute('href'), pageUrl);
            if (resolvedBase) effectiveBaseUrl = resolvedBase;
            baseEl.remove();
        }

        const usedCodepoints = options.pruneUnusedFonts !== false ? collectDocumentCodepoints(doc) : null;
        const ctx = createFetchContext({ ...options, usedCodepoints });

        // Ensure <head> exists and prepend archival metadata
        let head = doc.head || doc.querySelector('head');
        if (!head && doc.documentElement) {
            head = doc.createElement('head');
            doc.documentElement.insertBefore(head, doc.documentElement.firstChild);
        }

        await archiveRoot(doc, doc, effectiveBaseUrl, ctx, options);

        // Optional lightweight offline interactive runtime (tabs, filters, poster lightboxes)
        if (options.offlineInteractive && !options.keepScripts && doc.body) {
            const shimScript = doc.createElement('script');
            shimScript.setAttribute('data-offline-archiver-runtime', 'true');
            shimScript.textContent = buildOfflineInteractiveShim();
            doc.body.appendChild(shimScript);
        }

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
        pickBestSrcsetUrl,
        parseUnicodeRanges,
        pruneUnusedFontFaces,
        buildOfflineIframePlaceholder,
        buildOfflineInteractiveShim,
        inlineCssResources,
        archiveDocumentHtml
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = api;
    }
    global.OfflineArchiver = api;
})(typeof globalThis !== 'undefined' ? globalThis : self);
