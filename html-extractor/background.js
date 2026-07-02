'use strict';

const DEFAULT_FETCH_TIMEOUT_MS = 12000;
const JOB_STORAGE_KEY = 'htmlExtractorJobState';

let memoryJobState = {
    status: 'idle',
    mode: null,
    message: '',
    label: '',
    sizeBytes: 0,
    filename: '',
    updatedAt: null
};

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

function guessMimeFromUrl(url, fallback = 'application/octet-stream') {
    const clean = String(url || '').split('#')[0].split('?')[0];
    const dot = clean.lastIndexOf('.');
    if (dot >= 0) {
        const ext = clean.slice(dot + 1).toLowerCase();
        if (EXT_MIME_MAP[ext]) return EXT_MIME_MAP[ext];
    }
    return fallback;
}

async function handleFetchAsset(request, fetchImpl = globalThis.fetch) {
    const { url, responseType = 'text', timeoutMs = DEFAULT_FETCH_TIMEOUT_MS } = request || {};
    if (!url || typeof url !== 'string') {
        return { ok: false, error: 'Missing asset URL' };
    }
    if (typeof fetchImpl !== 'function') {
        return { ok: false, error: 'fetch unavailable in service worker' };
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
        const res = await fetchImpl(url, {
            credentials: 'include',
            signal: controller ? controller.signal : undefined
        });
        if (!res || !res.ok) {
            return { ok: false, error: `HTTP ${res ? res.status : 'error'}` };
        }

        const rawCt = res.headers?.get?.('content-type') || '';
        const cleanCt = rawCt.split(';')[0].trim().toLowerCase();

        if (responseType === 'dataUrl') {
            const mime = (!cleanCt || cleanCt === 'application/octet-stream')
                ? guessMimeFromUrl(url)
                : cleanCt;
            const buf = await res.arrayBuffer();
            const b64 = bytesToBase64(new Uint8Array(buf));
            return { ok: true, data: `data:${mime};base64,${b64}`, contentType: mime };
        }

        const text = await res.text();
        return { ok: true, data: text, contentType: cleanCt || 'text/plain' };
    } catch (err) {
        return { ok: false, error: err?.message || String(err) };
    } finally {
        if (timer) clearTimeout(timer);
    }
}

async function saveJobState(patch) {
    memoryJobState = {
        ...memoryJobState,
        ...patch,
        updatedAt: new Date().toISOString()
    };
    try {
        if (typeof chrome !== 'undefined' && chrome.storage?.session) {
            await chrome.storage.session.set({ [JOB_STORAGE_KEY]: memoryJobState });
        }
    } catch (e) {}
    try {
        if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
            chrome.runtime.sendMessage({ type: 'JOB_STATE_UPDATED', state: memoryJobState }).catch(() => {});
        }
    } catch (e) {}
    return memoryJobState;
}

async function getJobState() {
    try {
        if (typeof chrome !== 'undefined' && chrome.storage?.session) {
            const stored = await chrome.storage.session.get(JOB_STORAGE_KEY);
            if (stored && stored[JOB_STORAGE_KEY]) {
                memoryJobState = stored[JOB_STORAGE_KEY];
            }
        }
    } catch (e) {}
    return memoryJobState;
}

if (typeof chrome !== 'undefined' && chrome.runtime) {
    const configureSidePanel = () => {
        if (chrome.sidePanel?.setPanelBehavior) {
            chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
        }
    };

    chrome.runtime.onInstalled?.addListener(configureSidePanel);
    chrome.runtime.onStartup?.addListener(configureSidePanel);
    configureSidePanel();

    chrome.runtime.onMessage?.addListener((message, _sender, sendResponse) => {
        if (!message || typeof message.type !== 'string') return false;

        if (message.type === 'FETCH_ASSET') {
            handleFetchAsset(message)
                .then(sendResponse)
                .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
            return true;
        }

        if (message.type === 'GET_JOB_STATE') {
            getJobState()
                .then(state => sendResponse({ ok: true, state }))
                .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
            return true;
        }

        if (message.type === 'UPDATE_JOB_STATE') {
            saveJobState(message.patch || {})
                .then(state => sendResponse({ ok: true, state }))
                .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
            return true;
        }

        if (message.type === 'START_DOWNLOAD') {
            const { url, filename, saveAs = true } = message;
            chrome.downloads.download({ url, filename, saveAs }, (downloadId) => {
                if (chrome.runtime.lastError) {
                    sendResponse({ ok: false, error: chrome.runtime.lastError.message });
                } else {
                    sendResponse({ ok: true, downloadId });
                }
            });
            return true;
        }

        return false;
    });
}

if (typeof module !== 'undefined' && module.exports) {
    module.exports = {
        bytesToBase64,
        guessMimeFromUrl,
        handleFetchAsset,
        saveJobState,
        getJobState
    };
}
