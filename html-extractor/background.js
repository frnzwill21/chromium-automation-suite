'use strict';

const DEFAULT_FETCH_TIMEOUT_MS = 12000;
const DEFAULT_MAX_ASSET_BYTES = 25 * 1024 * 1024;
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
    css: 'text/css',
    js: 'application/javascript',
    mjs: 'application/javascript'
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

async function fetchOnce(fetchImpl, url, credentials, timeoutMs) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
    try {
        return await fetchImpl(url, {
            credentials,
            signal: controller ? controller.signal : undefined
        });
    } finally {
        if (timer) clearTimeout(timer);
    }
}

async function handleFetchAsset(request, fetchImpl = globalThis.fetch) {
    const {
        url,
        responseType = 'text',
        timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
        maxBytes = DEFAULT_MAX_ASSET_BYTES
    } = request || {};

    if (!url || typeof url !== 'string') {
        return { ok: false, error: 'Missing asset URL' };
    }
    if (typeof fetchImpl !== 'function') {
        return { ok: false, error: 'fetch unavailable in service worker' };
    }

    try {
        let res = null;
        let firstErr = null;
        try {
            res = await fetchOnce(fetchImpl, url, 'include', timeoutMs);
        } catch (err) {
            firstErr = err;
        }

        // Fallback to credentials: 'omit' for CDNs that disallow credentialed CORS requests
        if (!res || !res.ok) {
            try {
                const retryRes = await fetchOnce(fetchImpl, url, 'omit', timeoutMs);
                if (retryRes && retryRes.ok) {
                    res = retryRes;
                    firstErr = null;
                } else if (!res && retryRes) {
                    res = retryRes;
                }
            } catch (retryErr) {
                if (!firstErr) firstErr = retryErr;
            }
        }

        if (!res) {
            return { ok: false, error: firstErr?.message || 'Network error' };
        }
        if (!res.ok) {
            return { ok: false, error: `HTTP ${res.status}` };
        }

        const contentLenHeader = res.headers?.get?.('content-length');
        if (contentLenHeader && Number(contentLenHeader) > maxBytes) {
            return { ok: false, error: `Asset exceeds max size (${maxBytes} bytes)` };
        }

        const rawCt = res.headers?.get?.('content-type') || '';
        const cleanCt = rawCt.split(';')[0].trim().toLowerCase();

        if (responseType === 'dataUrl') {
            const mime = (!cleanCt || cleanCt === 'application/octet-stream')
                ? guessMimeFromUrl(url)
                : cleanCt;
            const buf = await res.arrayBuffer();
            if (buf.byteLength > maxBytes) {
                return { ok: false, error: `Asset exceeds max size (${maxBytes} bytes)` };
            }
            const b64 = bytesToBase64(new Uint8Array(buf));
            return { ok: true, data: `data:${mime};base64,${b64}`, contentType: mime, sizeBytes: buf.byteLength };
        }

        const text = await res.text();
        return { ok: true, data: text, contentType: cleanCt || 'text/plain', sizeBytes: text.length };
    } catch (err) {
        return { ok: false, error: err?.message || String(err) };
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

    const setupContextMenus = () => {
        if (!chrome.contextMenus?.create) return;
        chrome.contextMenus.removeAll(() => {
            chrome.contextMenus.create({
                id: 'he-open-sidepanel',
                title: 'Open HTML Extractor Pro Side Panel',
                contexts: ['page', 'selection']
            });
            chrome.contextMenus.create({
                id: 'he-pick-element',
                title: 'Pick Element Selector (CSS + XPath)',
                contexts: ['page', 'selection', 'link', 'image']
            });
        });
    };

    const activatePickerOnTab = async (tab) => {
        if (!tab?.id || !tab.url || !/^https?:|^file:/i.test(tab.url)) return;
        try {
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['lib/finder.js'] });
            await chrome.scripting.executeScript({
                target: { tabId: tab.id },
                func: () => {
                    chrome.runtime.sendMessage({ type: 'REQUEST_PICKER_INJECT' }).catch(() => {});
                }
            });
        } catch (e) {}
    };

    chrome.runtime.onInstalled?.addListener(() => {
        configureSidePanel();
        setupContextMenus();
    });
    chrome.runtime.onStartup?.addListener(configureSidePanel);
    configureSidePanel();

    chrome.contextMenus?.onClicked?.addListener((info, tab) => {
        if (info.menuItemId === 'he-open-sidepanel' && tab?.windowId && chrome.sidePanel?.open) {
            chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
        } else if (info.menuItemId === 'he-pick-element') {
            if (tab?.windowId && chrome.sidePanel?.open) {
                chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
            }
            setTimeout(() => {
                chrome.runtime.sendMessage({ type: 'TRIGGER_PICKER_FROM_BG' }).catch(() => {});
            }, 350);
        }
    });

    chrome.commands?.onCommand?.addListener(async (command) => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab) return;
        if (command === 'open-sidepanel' && chrome.sidePanel?.open) {
            chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
        } else if (command === 'toggle-picker') {
            if (chrome.sidePanel?.open) {
                chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
            }
            setTimeout(() => {
                chrome.runtime.sendMessage({ type: 'TRIGGER_PICKER_FROM_BG' }).catch(() => {});
            }, 350);
        }
    });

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
