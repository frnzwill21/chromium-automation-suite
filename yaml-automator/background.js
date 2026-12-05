/**
 * Re:Play v5.5.1 — MV3 Service Worker & Hardened Automation Engine
 * Features: Control Flow (ifVisible/ifExists, continueOnError, storeVar), waitForNetworkIdle,
 * Cross-Frame iframe execution, Unified Shadow DOM + Name/ID/CSS/XPath/Text,
 * Data-Driven Batch Runs (with continueOnRowError), Auto-Retry + Failure Screenshots,
 * and Direct External Re:Collector Handoff.
 */
importScripts('js-yaml.min.js', 'replay-core.js');

const { parseDurationMs, isSafeNavigableUrl, resolveVariables } = self.RePlayCore;

let isRunning = false;
let isAborted = false;
let isPausedForUser = false;
let pauseRequested = false;
let activeRunControls = {
  stepDelayMs: 0,
  jitterPct: 0,
  interactionMode: 'auto',
  typingDelayMs: 0,
  scrollBehavior: 'instant',
  onError: 'stop'
};
function normalizeRunControls(raw) {
  const r = (raw && typeof raw === 'object') ? raw : {};
  return {
    stepDelayMs: Math.max(0, Math.min(30000, Math.floor(Number(r.stepDelayMs) || 0))),
    jitterPct: Math.max(0, Math.min(50, Math.floor(Number(r.jitterPct) || 0))),
    interactionMode: ['auto', 'native', 'radix', 'js', 'dblclick'].includes(String(r.interactionMode || '').toLowerCase())
      ? String(r.interactionMode).toLowerCase()
      : 'auto',
    typingDelayMs: Math.max(0, Math.min(500, Math.floor(Number(r.typingDelayMs) || 0))),
    scrollBehavior: ['instant', 'smooth', 'none'].includes(String(r.scrollBehavior || '').toLowerCase())
      ? String(r.scrollBehavior).toLowerCase()
      : 'instant',
    onError: ['stop', 'continue', 'pause'].includes(String(r.onError || '').toLowerCase())
      ? String(r.onError).toLowerCase()
      : 'stop'
  };
}
let resumeResolver = null;
let isRecording = false;
let lastRecordedSig = '';
let lastRecordedTs = 0;
let recordingTabId = null;
let stepSessionVars = {};

// --- Side Panel & Context Menu Setup ---
chrome.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true }).catch(() => {});

chrome.runtime.onInstalled.addListener(() => {
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: 'replay-open-panel',
        title: 'Open Re:Play Studio',
        contexts: ['page', 'selection', 'editable']
      });
    });
  } catch {
    // Ignore in restricted contexts
  }
});

chrome.contextMenus?.onClicked.addListener((info, tab) => {
  if (info.menuItemId === 'replay-open-panel' && tab?.windowId) {
    chrome.sidePanel?.open?.({ windowId: tab.windowId }).catch(() => {});
  }
});

chrome.commands?.onCommand.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (command === 'open-sidepanel' && tab?.windowId) {
    chrome.sidePanel?.open?.({ windowId: tab.windowId }).catch(() => {});
  } else if (command === 'toggle-record' && tab?.id) {
    if (isRecording) {
      await stopRecording();
      broadcast({ type: 'RECORDING_STATE', isRecording: false });
    } else {
      await startRecording(tab.id);
      broadcast({ type: 'RECORDING_STATE', isRecording: true, startUrl: tab.url || '' });
    }
  }
});

// Auto-reattach Smart Recorder across page navigations while recording
chrome.tabs?.onUpdated?.addListener((tabId, info, tab) => {
  if (!isRecording || tabId !== recordingTabId) return;
  if (info.status === 'complete' && tab?.url && /^https?:/i.test(tab.url)) {
    chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: injectSmartRecorder
    }).then(() => {
      sendLog(`Recorder re-attached after navigation → ${tab.url}`, 'info');
    }).catch(() => {});
  }
});

// Auto-stop & flush recording if the recorded tab is closed
chrome.tabs?.onRemoved?.addListener((tabId) => {
  if (isRecording && tabId === recordingTabId) {
    isRecording = false;
    recordingTabId = null;
    sendLog('Recorded tab closed — finalizing captured actions.', 'warn');
    broadcast({ type: 'RECORDING_STATE', isRecording: false });
  }
});

// --- Direct 1-Click Handoff Listener from Re:Collector ---
chrome.runtime.onMessageExternal?.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.type !== 'RECOLLECTOR_HANDOFF') return false;
  const payload = {
    payloadType: msg.payloadType || 'scenario',
    data: msg.data,
    fromExtensionId: sender?.id || '',
    receivedAt: Date.now()
  };
  chrome.storage?.local?.set?.({ replay_pending_handoff: payload }, () => {
    broadcast({ type: 'EXTERNAL_HANDOFF', payload });
    sendResponse({ ok: true, receiver: 'Re:Play', version: '5.5.1' });
  });
  return true;
});


// --- v5.5.1: Scheduled Runs (chrome.alarms), Run History & Webhook Export ---
const SCHEDULE_KEY = 'replay_schedule_cfg';
const HISTORY_KEY = 'replay_run_history';

async function saveRunHistory(record) {
  try {
    const res = await chrome.storage.local.get([HISTORY_KEY]);
    const list = Array.isArray(res?.[HISTORY_KEY]) ? res[HISTORY_KEY] : [];
    list.unshift(record);
    if (list.length > 20) list.length = 20;
    await chrome.storage.local.set({ [HISTORY_KEY]: list });
  } catch {
    // Ignore storage errors
  }
}

async function sendWebhookIfConfigured(webhookUrl, payload) {
  if (!webhookUrl || typeof webhookUrl !== 'string') return;
  const trimmed = webhookUrl.trim();
  if (!/^https:\/\//i.test(trimmed) && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/)/i.test(trimmed)) {
    sendLog(`Webhook skipped: URL must be https:// (got ${trimmed})`, 'warn');
    return;
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10000);
  try {
    const resp = await fetch(trimmed, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: ctrl.signal
    });
    sendLog(`Webhook delivered (${resp.status}) → ${trimmed}`, resp.ok ? 'success' : 'warn');
  } catch (err) {
    sendLog(`Webhook failed: ${err.name === 'AbortError' ? 'timed out (10s)' : err.message}`, 'error');
  } finally {
    clearTimeout(timer);
  }
}

chrome.alarms?.onAlarm?.addListener(async (alarm) => {
  if (alarm?.name !== 'replay-scheduled-run') return;
  if (isRunning) return;
  try {
    const res = await chrome.storage.local.get([SCHEDULE_KEY, 'replay_yaml_draft', 'replay_runtime_vars', 'replay_external_refs']);
    const cfg = res?.[SCHEDULE_KEY];
    if (!cfg || !cfg.enabled) return;
    const yamlText = cfg.yaml || res?.replay_yaml_draft || '';
    const parsed = self.RePlayCore.parseYamlDocument(yamlText, self.jsyaml);
    if (!parsed.ok) return;
    const norm = self.RePlayCore.normalizeActions(parsed, {
      scenarioName: cfg.scenarioName || '__ALL__',
      runtimeVars: res?.replay_runtime_vars || {},
      externalRefs: res?.replay_external_refs || {}
    });
    if (!norm.ok) return;
    const tempTab = await chrome.tabs.create({ url: 'about:blank', active: false });
    try {
      await runBatchAutomation([{ rowIndex: 0, steps: norm.steps }], tempTab.id, {
        webhookUrl: cfg.webhookUrl || '',
        scheduled: true
      });
    } finally {
      if (tempTab?.id) chrome.tabs.remove(tempTab.id).catch(() => {});
    }
  } catch {
    // Ignore alarm errors
  }
});

// --- Messaging ---
function broadcast(payload) {
  chrome.runtime.sendMessage(payload).catch(() => {});
}

function sendLog(text, level = 'info') {
  broadcast({ type: 'LOG', text, level, ts: Date.now() });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === 'START_AUTOMATION') {
    if (isRunning) {
      sendResponse({ status: 'already_running' });
      return true;
    }
    const runs = Array.isArray(msg.runs) && msg.runs.length > 0
      ? msg.runs
      : [{ rowIndex: 0, steps: msg.actions || [] }];
    runBatchAutomation(runs, msg.tabId, { continueOnRowError: Boolean(msg.continueOnRowError), infiniteLoop: Boolean(msg.infiniteLoop), controls: msg.controls, startFromIndex: msg.startFromIndex });
    sendResponse({ status: 'started' });
    return true;
  }

  if (msg.type === 'RUN_SINGLE_STEP') {
    if (isRunning) {
      sendResponse({ status: 'busy' });
      return true;
    }
    runSingleStep(msg.action, msg.tabId, Boolean(msg.resetSession), msg.controls)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'PAUSE_AUTOMATION') {
    pauseRequested = true;
    sendLog('Pause requested — will pause before next step...', 'warn');
    sendResponse({ status: 'pausing' });
    return true;
  }

  if (msg.type === 'START_ELEMENT_PICKER') {
    resolveTargetTab(msg.tabId).then(async (tab) => {
      assertScriptableUrl(tab.url);
      await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: injectElementPicker });
      sendResponse({ ok: true });
    }).catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'CANCEL_ELEMENT_PICKER') {
    resolveTargetTab(msg.tabId).then(async (tab) => {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id, allFrames: true },
        func: () => { if (typeof window.__REPLAY_PICKER_CLEANUP__ === 'function') window.__REPLAY_PICKER_CLEANUP__(); }
      });
      sendResponse({ ok: true });
    }).catch(() => sendResponse({ ok: true }));
    return true;
  }

  if (msg.type === 'PICKED_ELEMENT') {
    if (sender?.tab?.id) {
      chrome.scripting.executeScript({
        target: { tabId: sender.tab.id, allFrames: true },
        func: () => { if (typeof window.__REPLAY_PICKER_CLEANUP__ === 'function') window.__REPLAY_PICKER_CLEANUP__(); }
      }).catch(() => {});
    }
    broadcast({ type: 'PICKED_ELEMENT', locators: msg.locators || [], tag: msg.tag || '', preview: msg.preview || '' });
    sendResponse({ ok: true });
    return true;
  }

  if (msg.type === 'RESUME_AUTOMATION') {
    pauseRequested = false;
    isPausedForUser = false;
    pauseRequested = false;
    if (typeof resumeResolver === 'function') {
      const fn = resumeResolver;
      resumeResolver = null;
      fn(true);
    }
    sendResponse({ status: 'resumed' });
    return true;
  }

  if (msg.type === 'STOP_AUTOMATION') {
    isAborted = true;
    isPausedForUser = false;
    if (typeof resumeResolver === 'function') {
      const fn = resumeResolver;
      resumeResolver = null;
      fn(false);
    }
    sendLog('Stop requested — aborting active step...', 'warn');
    sendResponse({ status: 'stopping' });
    return true;
  }

  if (msg.type === 'COUNT_ELEMENTS') {
    resolveTargetTab(msg.tabId).then(async (tab) => {
      assertScriptableUrl(tab.url);
      const res = await execPageAction(tab.id, 'countElements', { locators: msg.locators || [], frame: msg.frame || null });
      sendResponse({ ok: true, count: Number(res?.count) || 0 });
    }).catch((err) => sendResponse({ ok: false, count: 0, error: err.message }));
    return true;
  }

  if (msg.type === 'HIGHLIGHT_LOCATORS') {
    highlightOnTab(msg.locators || [], msg.tabId, msg.frame || null, msg.nth ?? null)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ ok: false, error: err.message }));
    return true;
  }

  if (msg.type === 'START_RECORDING') {
    startRecording(msg.tabId)
      .then((res) => sendResponse(res))
      .catch((err) => sendResponse({ status: 'error', error: err.message }));
    return true;
  }

  if (msg.type === 'STOP_RECORDING') {
    stopRecording()
      .then(() => sendResponse({ status: 'stopped' }))
      .catch(() => sendResponse({ status: 'stopped' }));
    return true;
  }

  if (msg.type === 'SAVE_SCHEDULE') {
    const cfg = msg.config || {};
    chrome.storage.local.set({ [SCHEDULE_KEY]: cfg }, () => {
      chrome.alarms?.clear('replay-scheduled-run', () => {
        if (cfg.enabled && Number(cfg.intervalMinutes) >= 1) {
          chrome.alarms?.create('replay-scheduled-run', { periodInMinutes: Math.max(1, Number(cfg.intervalMinutes)) });
        }
        sendResponse({ ok: true });
      });
    });
    return true;
  }

  if (msg.type === 'GET_SCHEDULE') {
    chrome.storage.local.get([SCHEDULE_KEY, HISTORY_KEY], (res) => {
      sendResponse({ schedule: res?.[SCHEDULE_KEY] || null, history: res?.[HISTORY_KEY] || [] });
    });
    return true;
  }

  if (msg.type === 'GET_STATE') {
    sendResponse({ isRunning, isRecording, isPausedForUser });
    return true;
  }

  if (msg.type === 'RECORDED_EVENT' && isRecording && (!recordingTabId || !sender?.tab?.id || sender.tab.id === recordingTabId)) {
    const ev = msg.event || {};
    const nowTs = Date.now();
    const evSig = `${ev.kind}|${JSON.stringify(ev.locators?.[0] || '')}|${ev.value ?? ''}`;
    if (ev.kind === 'select' && evSig === lastRecordedSig && (nowTs - lastRecordedTs) < 800) {
      sendResponse({ ok: true, deduped: true });
      return true;
    }
    lastRecordedSig = evSig;
    lastRecordedTs = nowTs;
    broadcast({ type: 'RECORDED_EVENT', event: ev });
    sendResponse({ ok: true });
    return true;
  }

  return false;
});

// --- Interruptible Sleep & Tab Load ---
async function interruptibleSleep(ms) {
  const step = 50;
  let elapsed = 0;
  while (elapsed < ms) {
    if (isAborted) return false;
    const chunk = Math.min(step, ms - elapsed);
    await new Promise((r) => setTimeout(r, chunk));
    elapsed += chunk;
  }
  return !isAborted;
}

/**
 * Race-free navigation waiter: attaches tabs.onUpdated BEFORE triggering navigation,
 * waits for a loading->complete transition (with a safe fallback if navigation is a same-page no-op).
 */
async function runNavigationAndWait(tabId, navFn, timeoutMs = 20000) {
  let sawLoading = false;
  let settled = false;
  let finishRef = null;

  const waitPromise = new Promise((resolve) => {
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      clearInterval(abortCheck);
      clearTimeout(noOpTimer);
      clearTimeout(timer);
      resolve(ok);
    };
    finishRef = finish;

    const onUpdated = (updatedId, info) => {
      if (updatedId !== tabId) return;
      if (info.status === 'loading') {
        sawLoading = true;
      } else if (info.status === 'complete' && sawLoading) {
        finish(true);
      }
    };

    const abortCheck = setInterval(() => {
      if (isAborted) finish(false);
    }, 80);

    // If the URL was a hash change / already loaded and never emitted 'loading', resolve cleanly after 1.2s
    const noOpTimer = setTimeout(async () => {
      if (settled || sawLoading) return;
      try {
        const t = await chrome.tabs.get(tabId);
        if (t && t.status === 'complete') finish(true);
      } catch {
        // Ignore
      }
    }, 1200);

    const timer = setTimeout(() => finish(false), timeoutMs);
    chrome.tabs.onUpdated.addListener(onUpdated);
  });

  try {
    await navFn();
  } catch (err) {
    if (finishRef) finishRef(false);
    throw err;
  }
  return waitPromise;
}

async function resolveTargetTab(tabId) {
  if (tabId) {
    try {
      const t = await chrome.tabs.get(tabId);
      if (t) return t;
    } catch {
      // Fallback to active tab
    }
  }
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!active || !active.id) throw new Error('No active browser tab found.');
  return active;
}

function assertScriptableUrl(url) {
  if (!url) return;
  if (/^(chrome|edge|brave|about|chrome-extension):/i.test(url)) {
    throw new Error(`Cannot automate restricted browser page (${url}). Navigate to an http(s) page first.`);
  }
}

async function captureFailureScreenshot(tabId, stepIndex, actionType, errorMsg) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || tab.windowId === undefined) return;
    const dataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
    if (dataUrl) {
      broadcast({
        type: 'FAILURE_SCREENSHOT',
        dataUrl,
        stepIndex,
        actionType,
        error: errorMsg,
        ts: Date.now()
      });
    }
  } catch {
    // Capture can fail if tab is not active/focused
  }
}

// --- Batch & Single-Run Automation Runner (Control Flow + Dynamic Vars + Resilient Batch) ---
async function runBatchAutomation(runs, tabId, opts = {}) {
  isRunning = true;
  isAborted = false;
  pauseRequested = false;
  const startFromIndex = Math.max(0, Math.floor(Number(opts.startFromIndex) || 0));
  const totalRuns = runs.length;
  const continueOnRowError = Boolean(opts.continueOnRowError);
  const infiniteLoop = Boolean(opts.infiniteLoop);
  activeRunControls = normalizeRunControls(opts.controls);
  const grandTotal = runs.reduce((acc, r) => acc + (r.steps?.length || 0), 0);
  const runStartedAt = new Date().toISOString();
  const runStartMs = Date.now();
  const traceSteps = [];
  const runExtracted = [];
  let completedGlobal = 0;
  let passedRows = 0;
  let failedRows = 0;

  sendLog(
    totalRuns > 1
      ? `Starting Re:Play batch run (${totalRuns} rows, ${grandTotal} steps${continueOnRowError ? ', continue-on-row-error ON' : ''})...`
      : `Starting Re:Play run (${grandTotal} step${grandTotal === 1 ? '' : 's'})...`,
    'info'
  );

  try {
    const tab = await resolveTargetTab(tabId);
    const targetTabId = tab.id;

    let cycleNum = 0;
    do {
      cycleNum++;
      if (infiniteLoop) {
        completedGlobal = 0;
        sendLog(`∞ Infinite Cycle #${cycleNum} (click Stop to end)...`, 'info');
      }
    for (let rIdx = 0; rIdx < totalRuns; rIdx++) {
      const run = runs[rIdx];
      const steps = run.steps || [];
      const rowNum = (run.rowIndex ?? rIdx) + 1;
      const sessionVars = { ...(run.rowVars || {}) };
      let rowFailed = false;

      if (totalRuns > 1) {
        sendLog(`--- Dataset Row ${rowNum}/${totalRuns} ---`, 'info');
      }

      const firstIdx = (rIdx === 0 && cycleNum === 1) ? Math.min(startFromIndex, steps.length) : 0;
      for (let s = 0; s < firstIdx; s++) {
        completedGlobal++;
        broadcast({ type: 'STEP_PROGRESS', rowIndex: rIdx, totalRows: totalRuns, stepIndex: s, total: steps.length, globalIndex: completedGlobal, grandTotal, actionType: steps[s].type, status: 'skipped', durationMs: 0 });
      }
      for (let i = firstIdx; i < steps.length; i++) {
        if (isAborted) {
          sendLog('Automation aborted by user.', 'warn');
          broadcast({ type: 'AUTOMATION_DONE', status: 'aborted', completed: completedGlobal, total: grandTotal });
          return;
        }

        const step = steps[i];
        broadcast({
          type: 'STEP_PROGRESS',
          rowIndex: rIdx,
          totalRows: totalRuns,
          stepIndex: i,
          total: steps.length,
          globalIndex: completedGlobal,
          grandTotal,
          actionType: step.type,
          status: 'running'
        });

        const stepStartMs = Date.now();
        const outcome = await runStepWithRetry(step, targetTabId, i, steps.length, rowNum, sessionVars, runExtracted);
        const stepDurationMs = Date.now() - stepStartMs;
        const stepStatus = outcome.skipped ? 'skipped' : (outcome.ok ? 'passed' : 'failed');
        traceSteps.push({
          type: step.type,
          status: stepStatus,
          durationMs: stepDurationMs,
          detail: outcome.detail || '',
          healed: Boolean(outcome.healed),
          error: outcome.error || ''
        });
        broadcast({
          type: 'STEP_PROGRESS',
          rowIndex: rIdx,
          totalRows: totalRuns,
          stepIndex: i,
          total: steps.length,
          globalIndex: completedGlobal,
          grandTotal,
          actionType: step.type,
          status: stepStatus,
          durationMs: stepDurationMs,
          healed: Boolean(outcome.healed),
          detail: outcome.detail || '',
          error: outcome.error || ''
        });

        if (isAborted) {
          sendLog('Automation aborted by user.', 'warn');
          broadcast({ type: 'AUTOMATION_DONE', status: 'aborted', completed: completedGlobal, total: grandTotal });
          return;
        }

        if (!outcome.ok) {
          if (step.continueOnError || activeRunControls.onError === 'continue') {
            sendLog(`Step ${i + 1} [${step.type}] failed (continuing): ${outcome.error}`, 'warn');
          } else if (activeRunControls.onError === 'pause') {
            sendLog(`Step ${i + 1} [${step.type}] failed — paused for manual intervention: ${outcome.error}`, 'warn');
            await captureFailureScreenshot(targetTabId, i, step.type, outcome.error);
            isPausedForUser = true;
            broadcast({ type: 'PAUSED_FOR_USER', message: `Step ${i + 1} (${step.type}) failed: ${outcome.error}. Fix manually then click Resume.` });
            const resumed = await new Promise((resolve) => { resumeResolver = resolve; });
            isPausedForUser = false;
            if (!resumed || isAborted) {
              sendLog('Automation aborted by user during error pause.', 'warn');
              broadcast({ type: 'AUTOMATION_DONE', status: 'aborted', completed: completedGlobal, total: grandTotal });
              return;
            }
          } else {
            sendLog(`Step ${i + 1}/${steps.length} [${step.type}] failed: ${outcome.error}`, 'error');
            await captureFailureScreenshot(targetTabId, i, step.type, outcome.error);
            rowFailed = true;
            if (totalRuns > 1 && continueOnRowError) {
              const remainingInRow = steps.length - i;
              completedGlobal += remainingInRow;
              sendLog(`Row ${rowNum} failed — skipped ${remainingInRow} remaining step(s), continuing to next dataset row...`, 'warn');
              break;
            }
            broadcast({
              type: 'STEP_PROGRESS',
              rowIndex: rIdx,
              totalRows: totalRuns,
              stepIndex: i,
              total: steps.length,
              globalIndex: completedGlobal,
              grandTotal,
              actionType: step.type,
              status: 'failed',
              error: outcome.error
            });
            const failTrace = {
              id: `run_${runStartMs}`,
              startedAt: runStartedAt,
              durationMs: Date.now() - runStartMs,
              status: 'failed',
              passedSteps: completedGlobal,
              totalSteps: grandTotal,
              extracted: runExtracted,
              traceSteps
            };
            await saveRunHistory(failTrace);
            broadcast({ type: 'RUN_TRACE', trace: failTrace });
            broadcast({ type: 'AUTOMATION_DONE', status: 'failed', completed: completedGlobal, total: grandTotal, error: outcome.error });
            return;
          }
        }

        completedGlobal++;
        broadcast({
          type: 'STEP_PROGRESS',
          rowIndex: rIdx,
          totalRows: totalRuns,
          stepIndex: i,
          total: steps.length,
          globalIndex: completedGlobal,
          grandTotal,
          actionType: step.type,
          status: 'passed'
        });
      }

      if (rowFailed) failedRows++;
      else passedRows++;
    }
    if (infiniteLoop && !isAborted) {
      if (traceSteps.length > 2000) traceSteps.splice(0, traceSteps.length - 1000);
      const ok = await interruptibleSleep(150);
      if (!ok) {
        sendLog(`Infinite loop stopped by user after ${cycleNum} cycle(s).`, 'warn');
        broadcast({ type: 'AUTOMATION_DONE', status: 'aborted', completed: completedGlobal, total: grandTotal });
        return;
      }
    }
    } while (infiniteLoop && !isAborted);

    const summary = totalRuns > 1
      ? `Batch finished: ${passedRows} passed, ${failedRows} failed (${completedGlobal} steps).`
      : `All ${completedGlobal} step(s) completed successfully.`;
    sendLog(summary, failedRows > 0 ? 'warn' : 'success');
    const finalStatus = failedRows > 0 ? 'completed_with_errors' : 'completed';
    const traceRecord = {
      id: `run_${runStartMs}`,
      startedAt: runStartedAt,
      durationMs: Date.now() - runStartMs,
      status: finalStatus,
      passedSteps: completedGlobal,
      totalSteps: grandTotal,
      extracted: runExtracted,
      traceSteps
    };
    await saveRunHistory(traceRecord);
    broadcast({ type: 'RUN_TRACE', trace: traceRecord });
    if (opts.webhookUrl) {
      await sendWebhookIfConfigured(opts.webhookUrl, { source: 'Re:Play v4.0', ...traceRecord });
    }
    broadcast({
      type: 'AUTOMATION_DONE',
      status: finalStatus,
      completed: completedGlobal,
      total: grandTotal,
      passedRows,
      failedRows
    });
  } catch (err) {
    sendLog(`Runner error: ${err.message}`, 'error');
    broadcast({ type: 'AUTOMATION_DONE', status: 'failed', error: err.message });
  } finally {
    isRunning = false;
    isAborted = false;
  }
}

async function runStepWithRetry(step, tabId, index, total, rowNum, sessionVars, runExtracted = null) {
  if (step?.disabled) {
    sendLog(`[${index + 1}/${total}] ${step.type} ⊘ skipped (disabled)`, 'info');
    return { ok: true, skipped: true, detail: 'disabled' };
  }
  if (pauseRequested || step?.breakpoint) {
    const reason = step?.breakpoint ? `Breakpoint hit before Step ${index + 1} (${step.type})` : `Paused before Step ${index + 1} (${step.type})`;
    pauseRequested = false;
    isPausedForUser = true;
    sendLog(`[PAUSED] ${reason} — click Resume to continue.`, 'warn');
    broadcast({ type: 'PAUSED_FOR_USER', message: reason, stepIndex: index });
    const resumed = await new Promise((resolve) => { resumeResolver = resolve; });
    isPausedForUser = false;
    if (!resumed || isAborted) return { ok: false, error: 'Aborted' };
  }
  const maxRetries = Number(step.retry) || 0;
  const retryDelay = Number(step.retryDelay) || 500;
  const preDelay = Number(step.delayBefore) || 0;
  const baseGlobalDelay = Number(activeRunControls.stepDelayMs) || 0;
  const jitterPct = Number(activeRunControls.jitterPct) || 0;
  const globalDelay = baseGlobalDelay > 0 && jitterPct > 0
    ? Math.max(0, Math.round(baseGlobalDelay * (1 + ((Math.random() * 2 - 1) * (jitterPct / 100)))))
    : baseGlobalDelay;
  const totalPreDelay = preDelay + globalDelay;
  if (totalPreDelay > 0) {
    const ok = await interruptibleSleep(totalPreDelay);
    if (!ok) return { ok: false, error: 'Aborted' };
  }

  let lastErr = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (isAborted) return { ok: false, error: 'Aborted' };
    try {
      if (attempt > 0) {
        sendLog(`Retry ${attempt}/${maxRetries} for step ${index + 1} [${step.type}]...`, 'warn');
        const ok = await interruptibleSleep(retryDelay);
        if (!ok) return { ok: false, error: 'Aborted' };
      }
      const stepMeta = await executeStep(step, tabId, index, total, rowNum, sessionVars, runExtracted);
      const postDelay = Number(step.delayAfter) || 0;
      if (postDelay > 0) {
        const ok = await interruptibleSleep(postDelay);
        if (!ok) return { ok: false, error: 'Aborted' };
      }
      return { ok: true, ...(stepMeta || {}) };
    } catch (err) {
      lastErr = err;
      if (isAborted) return { ok: false, error: 'Aborted' };
    }
  }
  return { ok: false, error: lastErr?.message || 'Step failed.' };
}

async function runSingleStep(step, tabId, resetSession = false, controls = null) {
  if (controls) activeRunControls = normalizeRunControls(controls);
  isRunning = true;
  isAborted = false;
  if (resetSession) stepSessionVars = {};
  try {
    const tab = await resolveTargetTab(tabId);
    await executeStep(step, tab.id, step.stepIndex || 0, 1, 1, stepSessionVars);
    return { ok: true };
  } catch (err) {
    sendLog(`Step [${step?.type}] failed: ${err.message}`, 'error');
    return { ok: false, error: err.message };
  } finally {
    isRunning = false;
    isAborted = false;
  }
}

async function highlightOnTab(locators, tabId, frame = null, nth = null) {
  const tab = await resolveTargetTab(tabId);
  assertScriptableUrl(tab.url);
  return execPageAction(tab.id, 'highlight', { locators, frame, nth });
}

// --- Step Dispatcher (with Dynamic Session Vars, Control Flow & Network Idle) ---
async function executeStep(step, tabId, index, total, rowNum = 1, sessionVars = {}, runExtracted = null) {
  const { type } = step;
  // Dynamically interpolate any variables produced by earlier storeVar / extractText steps
  const param = (type === 'ifExists' || type === 'ifVisible' || type === 'ifText' || type === 'ifValue' || type === 'repeat' || type === 'whileVisible' || type === 'forEach' || type === 'forEachElement')
    ? step.param
    : resolveVariables(step.param, sessionVars);
  const prefix = `[${index + 1}/${total}] ${type}`;

  // Store Variable (Dynamic Runtime State)
  if (type === 'storeVar') {
    const varName = param?.name || param?.key;
    if (!varName) throw new Error('storeVar requires a "name" field.');
    const val = String(param?.value ?? '');
    sessionVars[varName] = val;
    sendLog(`${prefix} \${${varName}} = "${val.slice(0, 80)}"`, 'success');
    return;
  }

  // Native Loops: repeat, whileVisible, forEach
  if (type === 'repeat') {
    const rawT = Number(param?.times);
    const isInf = rawT === 0;
    const times = isInf ? Infinity : Math.max(1, Math.min(10000, rawT || 1));
    const body = Array.isArray(param?.actions) ? param.actions : [];
    if (isInf && body.length === 0) throw new Error('Infinite repeat requires at least 1 action.');
    const prevLoopIdx = sessionVars.loop_index;
    const prevLoopDepth = sessionVars.__loopDepth;
    const isTopLoop = !prevLoopDepth;
    sessionVars.__loopDepth = (Number(prevLoopDepth) || 0) + 1;
    sendLog(`${prefix} ×${isInf ? '∞' : times} (${body.length} step(s)/iter)`, 'info');
    try {
      const delayBetween = parseDurationMs(param?.delayBetween, 0);
      for (let iter = 1; iter <= times; iter++) {
        if (isAborted) throw new Error('Aborted');
        sessionVars.loop_index = String(iter);
        if (isTopLoop) broadcast({ type: 'LOOP_PROGRESS', stepIndex: index, loopType: 'repeat', current: iter, total: isInf ? 0 : times });
        sendLog(`  ↳ repeat iteration ${iter}/${isInf ? '∞' : times}`, 'info');
        for (let bIdx = 0; bIdx < body.length; bIdx++) {
          if (isAborted) throw new Error('Aborted');
          const sub = body[bIdx];
          const subOut = await runStepWithRetry(sub, tabId, bIdx, body.length, rowNum, sessionVars, runExtracted);
          if (!subOut.ok && !sub.continueOnError) {
            throw new Error(`repeat[#${iter}] step [${sub.type}] failed: ${subOut.error}`);
          }
        }
        const gapMs = delayBetween > 0 ? delayBetween : (isInf ? 50 : 0);
        if (gapMs > 0 && (isInf || iter < times)) {
          const ok = await interruptibleSleep(gapMs);
          if (!ok) throw new Error('Aborted');
        }
      }
    } finally {
      if (prevLoopIdx === undefined) delete sessionVars.loop_index;
      else sessionVars.loop_index = prevLoopIdx;
      if (prevLoopDepth === undefined) delete sessionVars.__loopDepth;
      else sessionVars.__loopDepth = prevLoopDepth;
    }
    return { detail: `repeated ${isInf ? '∞' : times + 'x'}` };
  }

  if (type === 'whileVisible') {
    const tab = await chrome.tabs.get(tabId);
    assertScriptableUrl(tab?.url);
    const rawM = Number(param?.maxIterations);
    const isInf = rawM === 0;
    const maxIt = isInf ? Infinity : Math.max(1, Math.min(10000, rawM || 20));
    const body = Array.isArray(param?.actions) ? param.actions : [];
    const condOnly = { ...param };
    delete condOnly.actions;
    const resolvedCond = resolveVariables(condOnly, sessionVars);
    const locs = normalizeParamLocators(resolvedCond);
    if (locs.length === 0) throw new Error('whileVisible requires locators or ref.');
    const prevLoopIdx = sessionVars.loop_index;
    const prevLoopDepth = sessionVars.__loopDepth;
    const isTopLoop = !prevLoopDepth;
    sessionVars.__loopDepth = (Number(prevLoopDepth) || 0) + 1;
    let ran = 0;
    try {
      for (let iter = 1; iter <= maxIt; iter++) {
        if (isAborted) throw new Error('Aborted');
        const check = await execPageAction(tabId, 'probeElement', { locators: locs, frame: resolvedCond?.frame || null, nth: resolvedCond?.nth ?? resolvedCond?.index ?? null });
        if (!check.found || !check.visible) break;
        ran++;
        sessionVars.loop_index = String(iter);
        if (isTopLoop) broadcast({ type: 'LOOP_PROGRESS', stepIndex: index, loopType: 'whileVisible', current: iter, total: isInf ? 0 : maxIt });
        sendLog(`  ↳ whileVisible iteration ${iter}/${isInf ? '∞' : maxIt}`, 'info');
        for (let bIdx = 0; bIdx < body.length; bIdx++) {
          if (isAborted) throw new Error('Aborted');
          const sub = body[bIdx];
          const subOut = await runStepWithRetry(sub, tabId, bIdx, body.length, rowNum, sessionVars, runExtracted);
          if (!subOut.ok && !sub.continueOnError) {
            throw new Error(`whileVisible[#${iter}] step [${sub.type}] failed: ${subOut.error}`);
          }
        }
        const wvGap = parseDurationMs(param?.delayBetween, 0) || (isInf ? 50 : 0);
        if (wvGap > 0) {
          const ok = await interruptibleSleep(wvGap);
          if (!ok) throw new Error('Aborted');
        }
      }
    } finally {
      if (prevLoopIdx === undefined) delete sessionVars.loop_index;
      else sessionVars.loop_index = prevLoopIdx;
      if (prevLoopDepth === undefined) delete sessionVars.__loopDepth;
      else sessionVars.__loopDepth = prevLoopDepth;
    }
    sendLog(`${prefix} ✓ finished after ${ran} iteration(s)`, 'success');
    return { detail: `${ran} iter(s)` };
  }

  if (type === 'forEachElement') {
    const tab = await chrome.tabs.get(tabId);
    assertScriptableUrl(tab?.url);
    const body = Array.isArray(param?.actions) ? param.actions : [];
    const condOnly = { ...param };
    delete condOnly.actions;
    const resolvedCond = resolveVariables(condOnly, sessionVars);
    const locs = normalizeParamLocators(resolvedCond);
    if (locs.length === 0) throw new Error('forEachElement requires locators or ref.');
    const cntRes = await execPageAction(tabId, 'countElements', { locators: locs, frame: resolvedCond?.frame || null });
    const foundCount = Number(cntRes?.count) || 0;
    const rawMax = Number(param?.maxItems);
    const limit = rawMax === 0 ? foundCount : Math.min(foundCount, Math.max(1, rawMax || 200));
    const prevLoopIdx = sessionVars.loop_index;
    const prevLoopCnt = sessionVars.loop_count;
    const prevScope = sessionVars.__scope;
    const prevLoopDepth = sessionVars.__loopDepth;
    const isTopLoop = !prevLoopDepth;
    sessionVars.__loopDepth = (Number(prevLoopDepth) || 0) + 1;
    const isScoped = Boolean(param?.scope);
    sessionVars.loop_count = String(limit);
    sendLog(`${prefix}: found ${foundCount} matching element(s)${isScoped ? ' [SCOPED]' : ''}, iterating 1..${limit}`, 'info');
    try {
      for (let iter = 1; iter <= limit; iter++) {
        if (isAborted) throw new Error('Aborted');
        sessionVars.loop_index = String(iter);
        if (isScoped) sessionVars.__scope = { locators: locs, nth: iter };
        if (isTopLoop) broadcast({ type: 'LOOP_PROGRESS', stepIndex: index, loopType: 'forEachElement', current: iter, total: limit, scoped: isScoped });
        sendLog(`  ↳ element ${iter}/${limit}${isScoped ? ' (scoped)' : ''}`, 'info');
        for (let bIdx = 0; bIdx < body.length; bIdx++) {
          if (isAborted) throw new Error('Aborted');
          const sub = body[bIdx];
          const subOut = await runStepWithRetry(sub, tabId, bIdx, body.length, rowNum, sessionVars, runExtracted);
          if (!subOut.ok && !sub.continueOnError) {
            throw new Error(`forEachElement[#${iter}] step [${sub.type}] failed: ${subOut.error}`);
          }
        }
        const feeGap = parseDurationMs(param?.delayBetween, 0);
        if (feeGap > 0 && iter < limit) {
          const ok = await interruptibleSleep(feeGap);
          if (!ok) throw new Error('Aborted');
        }
      }
    } finally {
      if (prevLoopIdx === undefined) delete sessionVars.loop_index;
      else sessionVars.loop_index = prevLoopIdx;
      if (prevLoopDepth === undefined) delete sessionVars.__loopDepth;
      else sessionVars.__loopDepth = prevLoopDepth;
      if (prevLoopCnt === undefined) delete sessionVars.loop_count;
      else sessionVars.loop_count = prevLoopCnt;
      if (prevScope === undefined) delete sessionVars.__scope;
      else sessionVars.__scope = prevScope;
    }
    return { detail: `${limit} element(s)` };
  }

  if (type === 'forEach') {
    const items = Array.isArray(param?.items) ? param.items : [];
    const rawAs = String(param?.as || 'item');
    const asVar = (rawAs === '__proto__' || rawAs === 'constructor' || rawAs === 'prototype') ? 'item' : rawAs;
    const body = Array.isArray(param?.actions) ? param.actions : [];
    const prevLoopIdx = sessionVars.loop_index;
    const prevAsVal = sessionVars[asVar];
    const prevLoopDepth = sessionVars.__loopDepth;
    const isTopLoop = !prevLoopDepth;
    sessionVars.__loopDepth = (Number(prevLoopDepth) || 0) + 1;
    sendLog(`${prefix} (${items.length} items as \${${asVar}})`, 'info');
    try {
      for (let idx = 0; idx < items.length; idx++) {
        if (isAborted) throw new Error('Aborted');
        sessionVars.loop_index = String(idx + 1);
        sessionVars[asVar] = String(items[idx] ?? '');
        if (isTopLoop) broadcast({ type: 'LOOP_PROGRESS', stepIndex: index, loopType: 'forEach', current: idx + 1, total: items.length });
        sendLog(`  ↳ forEach ${idx + 1}/${items.length}: ${asVar}="${sessionVars[asVar].slice(0, 40)}"`, 'info');
        for (let bIdx = 0; bIdx < body.length; bIdx++) {
          if (isAborted) throw new Error('Aborted');
          const sub = body[bIdx];
          const subOut = await runStepWithRetry(sub, tabId, bIdx, body.length, rowNum, sessionVars, runExtracted);
          if (!subOut.ok && !sub.continueOnError) {
            throw new Error(`forEach[#${idx + 1}] step [${sub.type}] failed: ${subOut.error}`);
          }
        }
        const feGap = parseDurationMs(param?.delayBetween, 0);
        if (feGap > 0 && idx < items.length - 1) {
          const ok = await interruptibleSleep(feGap);
          if (!ok) throw new Error('Aborted');
        }
      }
    } finally {
      if (prevLoopIdx === undefined) delete sessionVars.loop_index;
      else sessionVars.loop_index = prevLoopIdx;
      if (prevLoopDepth === undefined) delete sessionVars.__loopDepth;
      else sessionVars.__loopDepth = prevLoopDepth;
      if (prevAsVal === undefined) delete sessionVars[asVar];
      else sessionVars[asVar] = prevAsVal;
    }
    return { detail: `${items.length} item(s)` };
  }

  // Conditional Branching: ifExists / ifVisible
  if (type === 'ifExists' || type === 'ifVisible' || type === 'ifText' || type === 'ifValue') {
    const tab = await chrome.tabs.get(tabId);
    assertScriptableUrl(tab?.url);
    const condOnly = { ...param };
    delete condOnly.then;
    delete condOnly.else;
    const resolvedCond = resolveVariables(condOnly, sessionVars);
    const locs = normalizeParamLocators(resolvedCond);
    if (locs.length === 0) throw new Error(`${type} requires locators or ref.`);
    const check = await execPageAction(tabId, 'probeElement', { locators: locs, frame: resolvedCond?.frame || null, nth: resolvedCond?.nth ?? resolvedCond?.index ?? null, scope: sessionVars.__scope || null });
    let conditionMet = false;
    if (type === 'ifVisible') conditionMet = Boolean(check.found && check.visible);
    else if (type === 'ifExists') conditionMet = Boolean(check.found);
    else if (type === 'ifText') {
      const actualTxt = String(check.text ?? '');
      if (resolvedCond.equals !== undefined) conditionMet = check.found && actualTxt.trim() === String(resolvedCond.equals).trim();
      else conditionMet = check.found && actualTxt.toLowerCase().includes(String(resolvedCond.contains ?? resolvedCond.text ?? '').toLowerCase());
    } else if (type === 'ifValue') {
      const actualVal = String(check.value ?? '').trim();
      if (resolvedCond.isEmpty) conditionMet = check.found && actualVal === '';
      else if (resolvedCond.isFilled) conditionMet = check.found && actualVal !== '';
      else conditionMet = check.found && actualVal === String(resolvedCond.equals ?? resolvedCond.value ?? '').trim();
    }
    const branch = conditionMet ? (param?.then || []) : (param?.else || []);
    sendLog(`${prefix} → ${conditionMet ? 'TRUE (then)' : 'FALSE (else)'} [${branch.length} step(s)]`, 'info');
    for (let bIdx = 0; bIdx < branch.length; bIdx++) {
      if (isAborted) throw new Error('Aborted');
      const sub = branch[bIdx];
      const subOutcome = await runStepWithRetry(sub, tabId, bIdx, branch.length, rowNum, sessionVars, runExtracted);
      if (!subOutcome.ok && !sub.continueOnError) {
        throw new Error(`Branch step [${sub.type}] failed: ${subOutcome.error}`);
      }
    }
    return;
  }

  if (type === 'go') {
    const url = typeof param === 'string' ? param : param?.url;
    if (!isSafeNavigableUrl(url)) {
      throw new Error(`Blocked unsafe or invalid URL: "${url}" (only http/https allowed).`);
    }
    sendLog(`${prefix} → ${url}`, 'info');
    const loaded = await runNavigationAndWait(tabId, () => chrome.tabs.update(tabId, { url }), parseDurationMs(param?.timeout, 20000));
    if (isAborted) throw new Error('Aborted');
    if (!loaded) sendLog(`${prefix}: page load timed out, continuing...`, 'warn');
    return;
  }

  if (type === 'reload') {
    sendLog(`${prefix}: reloading tab`, 'info');
    await runNavigationAndWait(tabId, () => chrome.tabs.reload(tabId), 20000);
    return;
  }

  if (type === 'goBack') {
    sendLog(`${prefix}: navigating back`, 'info');
    await runNavigationAndWait(tabId, () => chrome.tabs.goBack(tabId), 15000);
    return;
  }

  if (type === 'pauseFor') {
    const ms = parseDurationMs((param && typeof param === 'object') ? (param.duration ?? param.ms) : param, 1000);
    sendLog(`${prefix} ${ms}ms`, 'info');
    const ok = await interruptibleSleep(ms);
    if (!ok) throw new Error('Aborted');
    return;
  }

  if (type === 'pauseForUser') {
    const message = typeof param === 'string' ? param : (param?.message || 'Complete manual step (CAPTCHA / 2FA / File), then click Resume.');
    isPausedForUser = true;
    sendLog(`${prefix}: ${message}`, 'warn');
    broadcast({ type: 'PAUSED_FOR_USER', message, stepIndex: index });
    const resumed = await new Promise((resolve) => {
      resumeResolver = resolve;
    });
    isPausedForUser = false;
    if (!resumed || isAborted) throw new Error('Aborted');
    sendLog(`${prefix} ✓ resumed by user`, 'success');
    return { detail: 'resumed' };
  }

  if (type === 'assertUrl') {
    const tab = await chrome.tabs.get(tabId);
    const currentUrl = tab?.url || '';
    const expected = typeof param === 'string' ? param : (param?.expected || param?.contains || '');
    const exact = Boolean(param && typeof param === 'object' && param.exact);
    const matched = exact ? currentUrl === expected : currentUrl.includes(expected);
    if (!matched) {
      throw new Error(`URL assertion failed. Expected "${expected}", got "${currentUrl}".`);
    }
    sendLog(`${prefix} ✓ matched "${expected}"`, 'success');
    return;
  }

  const tab = await chrome.tabs.get(tabId);
  assertScriptableUrl(tab?.url);

  // Smart Network Idle Wait (interruptible quiet-window monitor via PerformanceResourceTiming)
  if (type === 'waitForNetworkIdle') {
    const quietMs = parseDurationMs(param?.quietMs ?? param?.quiet ?? param?.idleTime, 500);
    const timeoutMs = parseDurationMs(param?.timeout, 10000);
    sendLog(`${prefix} (quiet ${quietMs}ms, timeout ${timeoutMs}ms)...`, 'info');
    const deadline = Date.now() + timeoutMs;
    let lastCount = -1;
    let quietSince = Date.now();

    while (Date.now() <= deadline) {
      if (isAborted) throw new Error('Aborted');
      const res = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => ({
          ready: document.readyState === 'complete',
          count: performance.getEntriesByType('resource').length
        })
      });
      const snap = res?.[0]?.result || { ready: true, count: 0 };
      if (snap.ready && snap.count === lastCount) {
        if (Date.now() - quietSince >= quietMs) {
          sendLog(`${prefix} ✓ network idle (${snap.count} resources)`, 'success');
          return;
        }
      } else {
        lastCount = snap.count;
        quietSince = Date.now();
      }
      const ok = await interruptibleSleep(150);
      if (!ok) throw new Error('Aborted');
    }
    sendLog(`${prefix}: timeout reached, continuing...`, 'warn');
    return;
  }

  if (type === 'waitFor' || type === 'waitForVisible' || type === 'waitForHidden') {
    const timeoutMs = parseDurationMs(param?.timeout, 10000);
    const locators = normalizeParamLocators(param);
    if (locators.length === 0) throw new Error(`${type} requires locators or ref.`);
    const frameFilter = param?.frame || null;
    sendLog(`${prefix} (timeout ${timeoutMs}ms)...`, 'info');
    const deadline = Date.now() + timeoutMs;

    while (Date.now() <= deadline) {
      if (isAborted) throw new Error('Aborted');
      const check = await execPageAction(tabId, 'probeElement', { locators, frame: frameFilter, nth: param?.nth ?? param?.index ?? null, scope: sessionVars.__scope || null });
      if (type === 'waitFor' && check.found) {
        sendLog(`${prefix} ✓ element present`, 'success');
        return;
      }
      if (type === 'waitForVisible' && check.found && check.visible) {
        sendLog(`${prefix} ✓ element visible`, 'success');
        return;
      }
      if (type === 'waitForHidden' && (!check.found || !check.visible)) {
        sendLog(`${prefix} ✓ element hidden/removed`, 'success');
        return;
      }
      const ok = await interruptibleSleep(200);
      if (!ok) throw new Error('Aborted');
    }
    throw new Error(`Timed out after ${timeoutMs}ms waiting for condition (${type}).`);
  }

  const execParam = (sessionVars.__scope && param && typeof param === 'object' && !Array.isArray(param)) ? { ...param, scope: sessionVars.__scope } : param;
  const res = await execPageAction(tabId, type, execParam);
  if (!res || !res.ok) {
    throw new Error(res?.error || `Action "${type}" failed.`);
  }

  if (type === 'extractText') {
    const key = (param && typeof param === 'object' && (param.saveAs || param.key || param.name))
      || `extract_${index + 1}`;
    const value = res.value ?? '';
    // Also store into live sessionVars so subsequent steps can reference ${key}!
    sessionVars[key] = value;
    sendLog(`${prefix} [\${${key}}] = "${value.slice(0, 120)}${value.length > 120 ? '…' : ''}"`, 'success');
    const extRow = {
      row: rowNum,
      key,
      value,
      step: index + 1,
      scenario: step.scenarioName || 'default',
      timestamp: new Date().toISOString()
    };
    if (Array.isArray(runExtracted)) runExtracted.push(extRow);
    broadcast({ type: 'EXTRACTED_DATA', row: extRow });
    return { detail: `${key}=${value.slice(0, 40)}`, healed: Boolean(res.healed) };
  }

  const frameNote = res.frameId && res.frameId !== 0 ? ` (iframe #${res.frameId})` : '';
  if (res.healed) {
    sendLog(`${prefix} [SELF-HEALED] ${res.healReason} → ${res.healedCss}`, 'warn');
    broadcast({
      type: 'SELF_HEALED',
      stepIndex: index,
      actionType: type,
      originalLocator: res.originalLocator || '',
      healedCss: res.healedCss || '',
      reason: res.healReason || ''
    });
  }
  sendLog(`${prefix} ✓ ${res.detail || 'done'}${frameNote}`, 'success');
  return { detail: res.detail || 'done', healed: Boolean(res.healed) };
}

function normalizeParamLocators(param) {
  if (!param) return [];
  if (Array.isArray(param)) return param;
  if (typeof param === 'string') return [{ CSS: param }];
  if (Array.isArray(param.locators)) return param.locators;
  if (param.CSS || param.ID || param.Name || param.XPath || param.Text) return [param];
  return [];
}

async function execPageAction(tabId, actionType, param) {
  if (param && typeof param === 'object' && !Array.isArray(param)) {
    param = {
      interactionMode: activeRunControls.interactionMode || 'auto',
      typingDelay: activeRunControls.typingDelayMs || 0,
      scrollBehavior: activeRunControls.scrollBehavior || 'instant',
      ...param
    };
  }
  const frameFilter = (param && typeof param === 'object' && param.frame) ? String(param.frame) : null;

  let ranMainFrame = false;
  if (!frameFilter) {
    ranMainFrame = true;
    const mainResults = await chrome.scripting.executeScript({
      target: { tabId },
      func: injectExecuteAction,
      args: [actionType, param ?? null, null, false]
    });
    const mainRes = mainResults?.[0]?.result;
    if (actionType === 'countElements') {
      if (mainRes?.count > 0) return { ...mainRes, frameId: 0 };
    } else if (actionType === 'probeElement') {
      if (mainRes?.found) return { ...mainRes, frameId: 0 };
    } else if (mainRes?.ok) {
      return { ...mainRes, frameId: 0 };
    }
  }

  try {
    const allResults = await chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      func: injectExecuteAction,
      args: [actionType, param ?? null, frameFilter, ranMainFrame]
    });
    for (const entry of allResults || []) {
      const r = entry?.result;
      if (!r || r.skippedFrame) continue;
      if (actionType === 'countElements') {
        if (r.count > 0) return { ...r, frameId: entry.frameId };
      } else if (actionType === 'probeElement') {
        if (r.found) return { ...r, frameId: entry.frameId };
      } else if (r.ok) {
        return { ...r, frameId: entry.frameId };
      }
    }
    if (actionType === 'countElements') {
      return { ok: true, count: 0 };
    }
    if (actionType === 'probeElement') {
      return { ok: true, found: false, visible: false };
    }
    const firstErr = (allResults || []).find((e) => e?.result && !e.result.skippedFrame)?.result;
    return firstErr || { ok: false, error: 'Element not found in main document or any iframe.' };
  } catch (err) {
    return { ok: false, error: err.message || 'Cross-frame execution failed.' };
  }
}

/**
 * Self-contained page-side executor with unified Shadow DOM + Name/ID/CSS/XPath/Text resolution
 * and React / Next.js / Radix UI / Headless UI compatible event dispatch.
 */
function injectExecuteAction(actionType, param, frameFilter, skipTopFrame = false) {
  if (skipTopFrame && window === window.top) {
    return { ok: false, skippedFrame: true };
  }
  if (frameFilter && !String(window.location.href || '').includes(frameFilter)) {
    return { ok: false, skippedFrame: true };
  }

  function getShadow(node) {
    try {
      if (typeof chrome !== 'undefined' && chrome.dom && typeof chrome.dom.openOrClosedShadowRoot === 'function') {
        const closed = chrome.dom.openOrClosedShadowRoot(node);
        if (closed) return closed;
      }
    } catch {
      // Ignore
    }
    return node.shadowRoot || null;
  }

  function queryDeep(root, selector) {
    try {
      const direct = root.querySelector(selector);
      if (direct) return direct;
    } catch {
      return null;
    }
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const sr = getShadow(all[i]);
      if (sr) {
        const found = queryDeep(sr, selector);
        if (found) return found;
      }
    }
    return null;
  }

  function queryByTextDeep(root, targetText) {
    const needle = String(targetText || '').trim().toLowerCase();
    if (!needle) return null;
    const candidates = root.querySelectorAll('button, a, label, [role="button"], [role="menuitem"], [role="tab"], input[type="submit"], span, div, h1, h2, h3, p');
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      const txt = (el.innerText || el.textContent || el.getAttribute?.('aria-label') || '').trim().toLowerCase();
      if (txt === needle || (txt.includes(needle) && el.children.length === 0)) {
        return el;
      }
    }
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const sr = getShadow(all[i]);
      if (sr) {
        const found = queryByTextDeep(sr, targetText);
        if (found) return found;
      }
    }
    return null;
  }

  function queryAllByTextDeep(root, targetText, acc = []) {
    const needle = String(targetText || '').trim().toLowerCase();
    if (!needle) return acc;
    const candidates = root.querySelectorAll('button, a, label, [role="button"], [role="menuitem"], [role="tab"], input[type="submit"], span, div, h1, h2, h3, p');
    for (let i = 0; i < candidates.length; i++) {
      const el = candidates[i];
      const txt = (el.innerText || el.textContent || el.getAttribute?.('aria-label') || '').trim().toLowerCase();
      if (txt === needle || (txt.includes(needle) && el.children.length === 0)) {
        // Avoid double-counting an ancestor container whose child is also a matching element
        if (typeof el.contains === 'function') {
          let hasMatchingChild = false;
          for (let j = i + 1; j < candidates.length; j++) {
            const c = candidates[j];
            if (el.contains(c)) {
              const cTxt = (c.innerText || c.textContent || c.getAttribute?.('aria-label') || '').trim().toLowerCase();
              if (cTxt === needle || (cTxt.includes(needle) && c.children.length === 0)) {
                hasMatchingChild = true;
                break;
              }
            }
          }
          if (hasMatchingChild) continue;
        }
        acc.push(el);
      }
    }
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const sr = getShadow(all[i]);
      if (sr) queryAllByTextDeep(sr, targetText, acc);
    }
    return acc;
  }

  function cssEscapeAttr(val) {
    return String(val).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  }

  function queryAllDeep(root, selector, acc = []) {
    try {
      const list = root.querySelectorAll(selector);
      for (let i = 0; i < list.length; i++) acc.push(list[i]);
    } catch {
      return acc;
    }
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const sr = getShadow(all[i]);
      if (sr) queryAllDeep(sr, selector, acc);
    }
    return acc;
  }

  function findAllElementsDeep(locators, searchRoot = document) {
    if (!Array.isArray(locators) || !searchRoot) return [];
    for (const loc of locators) {
      if (!loc || typeof loc !== 'object') continue;
      let list = [];
      if (loc.Name) {
        list = queryAllDeep(searchRoot, `[name="${cssEscapeAttr(loc.Name)}"]`);
      } else if (loc.ID) {
        const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(String(loc.ID)) : String(loc.ID);
        list = queryAllDeep(searchRoot, `#${escaped}`);
        if (list.length === 0 && searchRoot === document) {
          const byId = document.getElementById(String(loc.ID));
          if (byId) list = [byId];
        }
      } else if (loc.CSS) {
        list = queryAllDeep(searchRoot, String(loc.CSS));
      } else if (loc.XPath) {
        try {
          const snapType = (typeof XPathResult !== 'undefined' && XPathResult.ORDERED_NODE_SNAPSHOT_TYPE) || 7;
          const r = document.evaluate(String(loc.XPath), searchRoot, null, snapType, null);
          if (r && typeof r.snapshotLength === 'number') {
            for (let i = 0; i < r.snapshotLength; i++) list.push(r.snapshotItem(i));
          } else if (r && r.singleNodeValue) {
            list = [r.singleNodeValue];
          }
        } catch {
          list = [];
        }
      } else if (loc.Text) {
        list = queryAllByTextDeep(searchRoot, loc.Text);
      }
      if (list.length > 0) return list;
    }
    return [];
  }

  function findElementDeep(locators, nth = null, searchRoot = document) {
    if (!searchRoot) return null;
    if (nth !== null && nth !== undefined && String(nth).trim() !== '') {
      const all = findAllElementsDeep(locators, searchRoot);
      if (all.length === 0) return null;
      const s = String(nth).trim().toLowerCase();
      if (s === 'last') return all[all.length - 1];
      const idx = Math.floor(Number(s));
      if (Number.isFinite(idx) && idx >= 1) return all[idx - 1] || null;
      return null;
    }
    if (!Array.isArray(locators)) return null;
    for (const loc of locators) {
      if (!loc || typeof loc !== 'object') continue;
      let el = null;

      if (loc.Name) {
        el = queryDeep(searchRoot, `[name="${cssEscapeAttr(loc.Name)}"]`);
      } else if (loc.ID) {
        const escaped = typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(String(loc.ID)) : String(loc.ID);
        el = (searchRoot === document ? document.getElementById(String(loc.ID)) : null) || queryDeep(searchRoot, `#${escaped}`);
      } else if (loc.CSS) {
        el = queryDeep(searchRoot, String(loc.CSS));
      } else if (loc.XPath) {
        try {
          const r = document.evaluate(String(loc.XPath), searchRoot, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null);
          el = r.singleNodeValue;
        } catch {
          el = null;
        }
      } else if (loc.Text) {
        el = queryByTextDeep(searchRoot, loc.Text);
      }

      if (el) return el;
    }
    return null;
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
      return false;
    }
    const rect = el.getBoundingClientRect();
    return rect.width > 0 || rect.height > 0;
  }

  function extractLocators(p) {
    if (!p) return [];
    if (Array.isArray(p)) return p;
    if (typeof p === 'string') return [{ CSS: p }];
    if (Array.isArray(p.locators)) return p.locators;
    if (p.CSS || p.ID || p.Name || p.XPath || p.Text) return [p];
    return [];
  }

  function setNativeValue(el, value) {
    const tag = el.tagName;
    let proto = null;
    if (tag === 'INPUT') proto = HTMLInputElement.prototype;
    else if (tag === 'TEXTAREA') proto = HTMLTextAreaElement.prototype;
    else if (tag === 'SELECT') proto = HTMLSelectElement.prototype;

    const desc = proto ? Object.getOwnPropertyDescriptor(proto, 'value') : null;
    if (desc && typeof desc.set === 'function') {
      desc.set.call(el, value);
    } else {
      el.value = value;
    }
  }

  function computeKeyMeta(key) {
    const map = {
      Escape: { code: 'Escape', keyCode: 27 },
      Enter: { code: 'Enter', keyCode: 13 },
      Tab: { code: 'Tab', keyCode: 9 },
      Backspace: { code: 'Backspace', keyCode: 8 },
      Delete: { code: 'Delete', keyCode: 46 },
      ' ': { code: 'Space', keyCode: 32 },
      Space: { code: 'Space', keyCode: 32 },
      ArrowUp: { code: 'ArrowUp', keyCode: 38 },
      ArrowDown: { code: 'ArrowDown', keyCode: 40 },
      ArrowLeft: { code: 'ArrowLeft', keyCode: 37 },
      ArrowRight: { code: 'ArrowRight', keyCode: 39 }
    };
    if (map[key]) return map[key];
    if (typeof key === 'string' && key.length === 1) {
      const upper = key.toUpperCase();
      if (upper >= 'A' && upper <= 'Z') return { code: `Key${upper}`, keyCode: upper.charCodeAt(0) };
      if (upper >= '0' && upper <= '9') return { code: `Digit${upper}`, keyCode: upper.charCodeAt(0) };
    }
    return { code: String(key || ''), keyCode: 0 };
  }

  const locs = extractLocators(param);

  const nthArg = (param && typeof param === 'object') ? (param.nth ?? param.index ?? null) : null;
  const scrollMode = String(param?.scrollBehavior || 'instant').toLowerCase();
  function scrollTarget(node) {
    if (scrollMode === 'none') return;
    if (typeof node.scrollIntoView === 'function') {
      node.scrollIntoView({ behavior: scrollMode === 'smooth' ? 'smooth' : 'instant', block: 'center' });
    }
  }

  if (actionType === 'countElements') {
    const all = findAllElementsDeep(locs);
    return { ok: true, count: all.length };
  }

  let activeSearchRoot = document;
  if (param && typeof param === 'object' && param.scope && Array.isArray(param.scope.locators) && actionType !== 'countElements') {
    const scEl = findElementDeep(param.scope.locators, param.scope.nth ?? null, document);
    if (!scEl) {
      if (actionType === 'probeElement') return { ok: true, found: false, visible: false, text: '', value: '' };
      return { ok: false, error: `Scoped container not found (nth=${param.scope.nth}).` };
    }
    activeSearchRoot = scEl;
  }

  if (actionType === 'probeElement') {
    const el = findElementDeep(locs, nthArg, activeSearchRoot);
    const elText = el ? (el.innerText || el.textContent || '').trim() : '';
    const elVal = el ? (el.value !== undefined && el.value !== null ? String(el.value) : elText) : '';
    return { ok: true, found: Boolean(el), visible: el ? isElementVisible(el) : false, text: elText, value: elVal };
  }

  if (actionType === 'highlight') {
    const el = findElementDeep(locs, nthArg);
    if (!el) return { ok: false, error: 'Element not found for given locators.' };
    scrollTarget(el);
    const prevOutline = el.style.outline;
    const prevOffset = el.style.outlineOffset;
    const prevTransition = el.style.transition;
    el.style.transition = 'outline 0.15s ease';
    el.style.outline = '3px solid #34d399';
    el.style.outlineOffset = '3px';
    setTimeout(() => {
      el.style.outline = prevOutline;
      el.style.outlineOffset = prevOffset;
      el.style.transition = prevTransition;
    }, 1600);
    const label = (el.innerText || el.value || el.getAttribute?.('aria-label') || '').trim().slice(0, 60);
    return { ok: true, detail: `<${el.tagName.toLowerCase()}> ${label ? `"${label}"` : ''}`.trim() };
  }

  if (actionType === 'pressKey') {
    const key = typeof param === 'string' ? param : (param?.key || 'Enter');
    const keyLocs = (param && typeof param === 'object') ? extractLocators(param) : [];
    const target = keyLocs.length > 0 ? findElementDeep(keyLocs) : (document.activeElement || document.body);
    if (!target) return { ok: false, error: 'Target element for pressKey not found.' };
    if (typeof target.focus === 'function' && keyLocs.length > 0) target.focus();
    const meta = computeKeyMeta(key);
    const init = {
      key: key === 'Space' ? ' ' : key,
      code: meta.code,
      keyCode: meta.keyCode,
      which: meta.keyCode,
      bubbles: true,
      cancelable: true,
      composed: true
    };
    target.dispatchEvent(new KeyboardEvent('keydown', init));
    if (key.length === 1 || key === 'Enter') {
      target.dispatchEvent(new KeyboardEvent('keypress', init));
    }
    target.dispatchEvent(new KeyboardEvent('keyup', init));
    return { ok: true, detail: `key "${key}"` };
  }

  if (actionType === 'scrollTo') {
    if (param && typeof param === 'object' && (typeof param.y === 'number' || typeof param.top === 'number')) {
      const y = typeof param.y === 'number' ? param.y : param.top;
      window.scrollTo({ top: y, behavior: 'instant' });
      return { ok: true, detail: `y=${y}px` };
    }
    if (typeof param === 'number') {
      window.scrollTo({ top: param, behavior: 'instant' });
      return { ok: true, detail: `y=${param}px` };
    }
    const el = findElementDeep(locs);
    if (!el) return { ok: false, error: 'Element for scrollTo not found.' };
    scrollTarget(el);
    return { ok: true, detail: `<${el.tagName.toLowerCase()}>` };
  }

  if (actionType === 'dragAndDrop') {
    const srcLocs = extractLocators(param?.source || param?.from);
    const dstLocs = extractLocators(param?.target || param?.to || param?.targetLocators);
    const srcEl = findElementDeep(srcLocs);
    const dstEl = findElementDeep(dstLocs);
    if (!srcEl) return { ok: false, error: 'dragAndDrop source element not found.' };
    if (!dstEl) return { ok: false, error: 'dragAndDrop target element not found.' };
    scrollTarget(srcEl);
    const dt = typeof DataTransfer === 'function' ? new DataTransfer() : { data: {}, setData(k,v){this.data[k]=v;}, getData(k){return this.data[k]||'';} };
    const mkDrag = (t) => {
      const ev = typeof DragEvent === 'function' ? new DragEvent(t, { bubbles: true, cancelable: true, composed: true, dataTransfer: dt }) : new Event(t, { bubbles: true, cancelable: true, composed: true });
      if (!ev.dataTransfer) { try { Object.defineProperty(ev, 'dataTransfer', { value: dt }); } catch {} }
      return ev;
    };
    const common = { bubbles: true, cancelable: true, composed: true, view: window };
    if (typeof PointerEvent === 'function') srcEl.dispatchEvent(new PointerEvent('pointerdown', { ...common, buttons: 1 }));
    srcEl.dispatchEvent(new MouseEvent('mousedown', { ...common, buttons: 1 }));
    srcEl.dispatchEvent(mkDrag('dragstart'));
    dstEl.dispatchEvent(mkDrag('dragenter'));
    dstEl.dispatchEvent(mkDrag('dragover'));
    dstEl.dispatchEvent(mkDrag('drop'));
    srcEl.dispatchEvent(mkDrag('dragend'));
    if (typeof PointerEvent === 'function') dstEl.dispatchEvent(new PointerEvent('pointerup', common));
    dstEl.dispatchEvent(new MouseEvent('mouseup', common));
    return { ok: true, detail: `dragged <${srcEl.tagName.toLowerCase()}> → <${dstEl.tagName.toLowerCase()}>` };
  }


  // --- v5.5.1: Self-Healing Semantic Locator Fallback ---
  function extractSemanticHints(locators, p) {
    const hints = [];
    if (p && typeof p === 'object' && p._refName) hints.push(String(p._refName));
    for (const loc of locators || []) {
      if (!loc || typeof loc !== 'object') continue;
      if (loc.Name) hints.push(String(loc.Name));
      if (loc.ID) hints.push(String(loc.ID).replace(/[-_]+/g, ' '));
      if (loc.Text) hints.push(String(loc.Text));
      if (loc.CSS) {
        const s = String(loc.CSS);
        const attrMatches = s.matchAll(/(?:aria-label|name|placeholder|data-testid|title)=["']([^"']+)["']/gi);
        for (const m of attrMatches) hints.push(m[1]);
        const idMatch = s.match(/#([A-Za-z0-9_-]+)/);
        if (idMatch) hints.push(idMatch[1].replace(/[-_]+/g, ' '));
      }
    }
    return [...new Set(hints.map((h) => h.trim().toLowerCase()).filter((h) => h.length >= 2))];
  }

  const HEAL_UNSTABLE_ID = /^(?::r[0-9a-z]+:|radix-[^ ]+|headlessui-[^ ]+|mui-[0-9]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9]{5,})$/i;
  function isStableHealId(id) {
    return Boolean(id && id.length <= 64 && !HEAL_UNSTABLE_ID.test(id));
  }
  function cssEscapeId(id) {
    return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(String(id)) : String(id).replace(/([#.;?+*~':"!^$[\]()=>|/])/g, '\\$1');
  }

  function buildHealedCss(el) {
    if (!el) return '';
    const tag = el.tagName.toLowerCase();
    const testId = el.getAttribute?.('data-testid');
    if (testId) return `[data-testid="${cssEscapeAttr(testId)}"]`;
    const name = el.getAttribute?.('name');
    if (name) return `${tag}[name="${cssEscapeAttr(name)}"]`;
    const aria = el.getAttribute?.('aria-label');
    if (aria) return `${tag}[aria-label="${cssEscapeAttr(aria)}"]`;
    if (isStableHealId(el.id)) return `#${cssEscapeId(el.id)}`;
    const typeAttr = el.getAttribute?.('type');
    if ((tag === 'button' || tag === 'input') && typeAttr) {
      const candidate = `${tag}[type="${cssEscapeAttr(typeAttr)}"]`;
      try { if (document.querySelectorAll(candidate).length === 1) return candidate; } catch {}
    }
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 4) {
      let seg = cur.tagName.toLowerCase();
      if (isStableHealId(cur.id)) { parts.unshift(`#${cssEscapeId(cur.id)}`); break; }
      const parent = cur.parentElement;
      if (parent) {
        const same = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (same.length > 1) seg += `:nth-of-type(${same.indexOf(cur) + 1})`;
      }
      parts.unshift(seg);
      cur = parent;
      depth++;
    }
    return parts.join(' > ') || tag;
  }

  function collectCandidatesDeep(root, acc) {
    const nodes = root.querySelectorAll('button, a, input, select, textarea, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [aria-label]');
    for (let i = 0; i < nodes.length; i++) acc.push(nodes[i]);
    const all = root.querySelectorAll('*');
    for (let i = 0; i < all.length; i++) {
      const sr = getShadow(all[i]);
      if (sr) collectCandidatesDeep(sr, acc);
    }
  }

  function selfHealElement(locators, p) {
    if (p && typeof p === 'object' && p.selfHeal === false) return null;
    const hints = extractSemanticHints(locators, p);
    if (hints.length === 0) return null;
    const candidates = [];
    collectCandidatesDeep(document, candidates);
    let bestEl = null;
    let bestScore = 0;
    let bestReason = '';

    const DESTRUCTIVE_RE = /\b(delete|remove|destroy|erase|drop|hapus|logout|log out|sign out|keluar|pay|bayar|checkout|purchase|transfer|unsubscribe)\b/i;

    for (const el of candidates) {
      if (!isElementVisible(el)) continue;
      const fields = [
        { k: 'aria-label', v: (el.getAttribute?.('aria-label') || '').toLowerCase(), w: 60 },
        { k: 'name', v: (el.getAttribute?.('name') || '').toLowerCase(), w: 55 },
        { k: 'data-testid', v: (el.getAttribute?.('data-testid') || '').toLowerCase(), w: 55 },
        { k: 'placeholder', v: (el.getAttribute?.('placeholder') || '').toLowerCase(), w: 50 },
        { k: 'text', v: (el.innerText || el.textContent || '').trim().toLowerCase(), w: 45 },
        { k: 'id', v: (el.id || '').toLowerCase().replace(/[-_]+/g, ' '), w: 40 }
      ];
      const combinedLabel = fields.map((f) => f.v).join(' ');
      const isDestructive = DESTRUCTIVE_RE.test(combinedLabel);

      for (const hint of hints) {
        for (const f of fields) {
          if (!f.v) continue;
          let score = 0;
          if (f.v === hint) {
            score = f.w + 25;
          } else if (!isDestructive && (f.v.includes(hint) || hint.includes(f.v))) {
            score = f.w;
          }
          if (score > bestScore) {
            bestScore = score;
            bestEl = el;
            bestReason = `matched ${f.k}="${f.v.slice(0, 40)}"`;
          }
        }
      }
    }
    if (!bestEl || bestScore < 40) return null;
    const orig = locators?.[0]?.CSS || locators?.[0]?.Name || locators?.[0]?.ID || locators?.[0]?.XPath || '';
    return { el: bestEl, healedCss: buildHealedCss(bestEl), originalLocator: String(orig), healReason: bestReason };
  }

  const hasExplicitNth = nthArg !== null && nthArg !== undefined && String(nthArg).trim() !== '';
  let el = findElementDeep(locs, nthArg, activeSearchRoot);
  let healMeta = null;
  if (!el && !hasExplicitNth && actionType !== 'assertVisible' && actionType !== 'probeElement') {
    const healed = selfHealElement(locs, param);
    if (healed) {
      el = healed.el;
      healMeta = { healed: true, healedCss: healed.healedCss, originalLocator: healed.originalLocator, healReason: healed.healReason };
    }
  }
  if (!el) {
    return { ok: false, error: `Element not found (${JSON.stringify(locs).slice(0, 140)}).` };
  }
  const withHeal = (res) => (healMeta ? { ...res, ...healMeta } : res);



  if (actionType === 'click') {
    scrollTarget(el);
    const mode = String(param?.interactionMode || 'auto').toLowerCase();
    if (mode === 'native') {
      if (typeof el.focus === 'function') el.focus();
      el.click();
      return withHeal({ ok: true, detail: `<${el.tagName.toLowerCase()}> (native)` });
    }
    if (mode === 'js') {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, composed: true, view: window, button: 0 }));
      return withHeal({ ok: true, detail: `<${el.tagName.toLowerCase()}> (js)` });
    }
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const common = { bubbles: true, cancelable: true, composed: true, view: window, clientX: cx, clientY: cy, button: 0 };
    if (typeof PointerEvent === 'function') {
      el.dispatchEvent(new PointerEvent('pointerover', { ...common, pointerId: 1, pointerType: 'mouse' }));
      el.dispatchEvent(new PointerEvent('pointerenter', { ...common, bubbles: false, pointerId: 1, pointerType: 'mouse' }));
    }
    el.dispatchEvent(new MouseEvent('mouseover', common));
    if (typeof PointerEvent === 'function') {
      el.dispatchEvent(new PointerEvent('pointerdown', { ...common, buttons: 1, pointerId: 1, pointerType: 'mouse' }));
    }
    el.dispatchEvent(new MouseEvent('mousedown', { ...common, buttons: 1 }));
    if (typeof el.focus === 'function') el.focus();
    if (typeof PointerEvent === 'function') {
      el.dispatchEvent(new PointerEvent('pointerup', { ...common, pointerId: 1, pointerType: 'mouse' }));
    }
    el.dispatchEvent(new MouseEvent('mouseup', common));
    el.click();
    if (mode === 'dblclick') {
      el.dispatchEvent(new MouseEvent('dblclick', { ...common, detail: 2 }));
      return withHeal({ ok: true, detail: `<${el.tagName.toLowerCase()}> (dblclick)` });
    }
    return withHeal({ ok: true, detail: `<${el.tagName.toLowerCase()}>` });
  }

  if (actionType === 'type') {
    if (param?.skipIfFilled) {
      const cur = el.isContentEditable ? String(el.textContent || '').trim() : String(el.value ?? '').trim();
      if (cur !== '') return withHeal({ ok: true, skipped: true, detail: 'already filled (skipped)' });
    }
    const text = String(param?.text ?? param?.value ?? '');
    const charDelay = Math.max(0, Math.min(500, Math.floor(Number(param?.typingDelay) || 0)));
    scrollTarget(el);
    if (typeof el.focus === 'function') el.focus();
    if (charDelay > 0 && text.length > 0) {
      return (async () => {
        let acc = '';
        for (let i = 0; i < text.length; i++) {
          const ch = text[i];
          acc += ch;
          el.dispatchEvent(new KeyboardEvent('keydown', { key: ch, bubbles: true, cancelable: true, composed: true }));
          if (el.isContentEditable) el.textContent = acc;
          else setNativeValue(el, acc);
          el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: ch, inputType: 'insertText' }));
          el.dispatchEvent(new KeyboardEvent('keyup', { key: ch, bubbles: true, cancelable: true, composed: true }));
          if (i < text.length - 1) await new Promise((r) => setTimeout(r, charDelay));
        }
        if (!el.isContentEditable) el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
        return withHeal({ ok: true, detail: `typed ${text.length} chars (${charDelay}ms/ch)` });
      })();
    }
    if (el.isContentEditable) {
      el.textContent = text;
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: text, inputType: 'insertText' }));
    } else {
      setNativeValue(el, text);
      el.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: text, inputType: 'insertText' }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    }
    return withHeal({ ok: true, detail: `typed ${text.length} chars` });
  }

  if (actionType === 'clear') {
    scrollTarget(el);
    if (typeof el.focus === 'function') el.focus();
    if (el.isContentEditable) el.textContent = '';
    else setNativeValue(el, '');
    el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    return withHeal({ ok: true, detail: 'cleared' });
  }

  if (actionType === 'select') {
    if (param?.skipIfFilled) {
      const cur = String(el.value ?? '').trim();
      if (cur !== '') return withHeal({ ok: true, skipped: true, detail: `already selected "${cur}" (skipped)` });
    }
    const targetVal = String(param?.value ?? param?.option ?? param?.text ?? '');
    scrollTarget(el);
    if (el.tagName === 'SELECT') {
      let chosen = targetVal;
      const opts = Array.from(el.options || []);
      const byVal = opts.find((o) => o.value === targetVal);
      if (!byVal) {
        const byText = opts.find((o) => o.textContent.trim().toLowerCase() === targetVal.trim().toLowerCase());
        if (byText) chosen = byText.value;
      }
      setNativeValue(el, chosen);
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
      return withHeal({ ok: true, detail: `selected "${chosen}"` });
    }
    return { ok: false, error: `Target <${el.tagName.toLowerCase()}> is not a <select> element.` };
  }

  if (actionType === 'check' || actionType === 'uncheck') {
    const wantChecked = actionType === 'check';
    scrollTarget(el);
    if (el.tagName === 'INPUT' && (el.type === 'checkbox' || el.type === 'radio')) {
      if (Boolean(el.checked) !== wantChecked) el.click();
      return withHeal({ ok: true, detail: wantChecked ? 'checked' : 'unchecked' });
    }
    const role = el.getAttribute?.('role');
    if (role === 'checkbox' || role === 'switch') {
      const current = el.getAttribute('aria-checked') === 'true';
      if (current !== wantChecked) el.click();
      return withHeal({ ok: true, detail: `${role} ${wantChecked ? 'on' : 'off'}` });
    }
    el.click();
    return withHeal({ ok: true, detail: actionType });
  }

  if (actionType === 'hover') {
    scrollTarget(el);
    const common = { bubbles: true, cancelable: true, composed: true, view: window };
    if (typeof PointerEvent === 'function') {
      el.dispatchEvent(new PointerEvent('pointerover', { ...common, pointerId: 1, pointerType: 'mouse' }));
      el.dispatchEvent(new PointerEvent('pointerenter', { ...common, bubbles: false, pointerId: 1, pointerType: 'mouse' }));
    }
    el.dispatchEvent(new MouseEvent('mouseover', common));
    el.dispatchEvent(new MouseEvent('mouseenter', { ...common, bubbles: false }));
    return withHeal({ ok: true, detail: `hovered <${el.tagName.toLowerCase()}>` });
  }

  if (actionType === 'assertVisible') {
    if (!isElementVisible(el)) {
      return { ok: false, error: `Element <${el.tagName.toLowerCase()}> exists but is not visible.` };
    }
    return { ok: true, detail: 'visible' };
  }

  if (actionType === 'assertText') {
    const expected = String(param?.expected ?? param?.text ?? '');
    const actual = (el.innerText ?? el.value ?? el.textContent ?? '').trim();
    const exact = Boolean(param?.exact);
    const matched = exact ? actual === expected : actual.includes(expected);
    if (!matched) {
      return { ok: false, error: `Expected text "${expected}", got "${actual.slice(0, 120)}".` };
    }
    return withHeal({ ok: true, detail: `matched "${expected}"` });
  }

  if (actionType === 'extractText') {
    const val = (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT')
      ? String(el.value ?? '')
      : (el.innerText ?? el.textContent ?? '').trim();
    return withHeal({ ok: true, value: val });
  }

  return { ok: false, error: `Unsupported action type: "${actionType}".` };
}

// --- Hardened Smart Recorder (All Frames) ---
async function startRecording(tabId) {
  const tab = await resolveTargetTab(tabId);
  assertScriptableUrl(tab.url);
  isRecording = true;
  recordingTabId = tab.id;

  await chrome.scripting.executeScript({
    target: { tabId: tab.id, allFrames: true },
    func: injectSmartRecorder
  });

  sendLog(`Recorder attached (all frames) to ${tab.url}`, 'info');
  return { status: 'recording', startUrl: tab.url || '' };
}

async function stopRecording() {
  isRecording = false;
  if (recordingTabId) {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: recordingTabId, allFrames: true },
        func: () => {
          if (window.__replayRecorderCleanup) {
            window.__replayRecorderCleanup();
            delete window.__replayRecorderCleanup;
          }
        }
      });
    } catch {
      // Tab may have closed
    }
  }
  recordingTabId = null;
  sendLog('Recorder detached.', 'info');
}

function injectSmartRecorder() {
  if (window.__replayRecorderCleanup) {
    window.__replayRecorderCleanup();
  }

  const UNSTABLE_ID = /^(?::r[0-9a-z]+:|radix-[^ ]+|headlessui-[^ ]+|mui-[0-9]+|ember[0-9]+|ng-[0-9]+|react-[0-9]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9]{5,}|[a-z0-9_-]*[0-9a-f]{10,})$/i;
  const isStableId = (id) => Boolean(id && id.length <= 64 && !UNSTABLE_ID.test(id));
  const cssEscape = (val) => (typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(val) : String(val).replace(/([#.;?+*~':"!^$[\]()=>|/])/g, '\\$1'));

  function buildCss(el) {
    if (!el || el.nodeType !== 1) return '';
    const testId = el.getAttribute('data-testid') || el.getAttribute('data-test') || el.getAttribute('data-cy');
    if (testId) return `[data-testid="${testId.replace(/"/g, '\\"')}"]`;
    if (isStableId(el.id)) return `#${cssEscape(el.id)}`;
    const name = el.getAttribute('name');
    if (name) return `${el.tagName.toLowerCase()}[name="${name.replace(/"/g, '\\"')}"]`;
    const aria = el.getAttribute('aria-label');
    if (aria && aria.length <= 60) return `${el.tagName.toLowerCase()}[aria-label="${aria.replace(/"/g, '\\"')}"]`;

    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 5) {
      let sel = cur.tagName.toLowerCase();
      if (isStableId(cur.id)) {
        parts.unshift(`#${cssEscape(cur.id)}`);
        break;
      }
      const parent = cur.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (sameTag.length > 1) sel += `:nth-of-type(${sameTag.indexOf(cur) + 1})`;
      }
      parts.unshift(sel);
      cur = parent;
      depth++;
    }
    return parts.join(' > ');
  }

  function buildXPath(el) {
    if (!el || el.nodeType !== 1) return '';
    if (isStableId(el.id)) return `//*[@id="${el.id}"]`;
    const parts = [];
    let cur = el;
    let depth = 0;
    while (cur && cur.nodeType === 1 && depth < 6) {
      const tag = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (!parent) {
        parts.unshift(tag);
        break;
      }
      const siblings = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
      const idx = siblings.length > 1 ? `[${siblings.indexOf(cur) + 1}]` : '';
      parts.unshift(`${tag}${idx}`);
      cur = parent;
      depth++;
    }
    return '//' + parts.join('/');
  }

  function emit(event) {
    try {
      chrome.runtime.sendMessage({ type: 'RECORDED_EVENT', event }).catch(() => {});
    } catch {
      // Ignore
    }
  }

  function onClick(e) {
    const rawTarget = (typeof e.composedPath === 'function' && e.composedPath()[0]) || e.target;
    if (!rawTarget || rawTarget.nodeType !== 1) return;
    const interactive = rawTarget.closest?.('button, a, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [aria-expanded], [aria-haspopup], [data-state], summary, label') || rawTarget;
    const tag = interactive.tagName;
    const inPopup = Boolean(interactive.closest?.('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="popover"], dialog[open], details[open], [data-state="open"]'));
    const isTrigger = Boolean(
      tag === 'SUMMARY' ||
      interactive.hasAttribute?.('aria-expanded') ||
      interactive.hasAttribute?.('aria-haspopup') ||
      interactive.hasAttribute?.('aria-controls') ||
      interactive.hasAttribute?.('data-modal') ||
      interactive.hasAttribute?.('data-dialog') ||
      interactive.hasAttribute?.('data-state')
    );
    if (tag === 'SELECT' || tag === 'TEXTAREA') return;
    if (tag === 'INPUT') {
      const t = (interactive.type || 'text').toLowerCase();
      if (t === 'file') {
        emit({ type: 'pauseForUser', message: `Select file for ${buildCss(interactive)}, then click Resume` });
        return;
      }
      if (t === 'checkbox' || t === 'radio') {
        emit({
          type: interactive.checked ? 'check' : 'uncheck',
          name: interactive.getAttribute('name') || '',
          css: buildCss(interactive),
          xpath: buildXPath(interactive),
          inPopup
        });
      }
      return;
    }
    if (lastHoverTrigger && lastHoverTrigger !== interactive && Date.now() - lastHoverTs < 4000 && lastHoverTrigger.contains?.(interactive)) {
      emit({ type: 'hover', name: lastHoverTrigger.getAttribute('name') || '', css: buildCss(lastHoverTrigger), xpath: buildXPath(lastHoverTrigger) });
      lastHoverTrigger = null;
    }
    emit({
      type: 'click',
      name: interactive.getAttribute('name') || '',
      css: buildCss(interactive),
      xpath: buildXPath(interactive),
      isTrigger,
      inPopup
    });
  }

  const lastEmittedInput = new WeakMap();

  function flushPendingInput(el) {
    if (!el || el.nodeType !== 1) return;
    const tag = el.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return;
    const inputType = (el.type || 'text').toLowerCase();
    if (inputType === 'checkbox' || inputType === 'radio' || inputType === 'submit' || inputType === 'button') return;
    if (lastEmittedInput.get(el) === el.value) return;
    lastEmittedInput.set(el, el.value);
    const inPopup = Boolean(el.closest?.('[role="dialog"], [role="alertdialog"], dialog[open], details[open], [data-state="open"]'));
    emit({ type: 'type', inputType, name: el.getAttribute('name') || '', css: buildCss(el), xpath: buildXPath(el), value: el.value, inPopup });
  }

  function onChange(e) {
    const el = (typeof e.composedPath === 'function' && e.composedPath()[0]) || e.target;
    if (!el || el.nodeType !== 1) return;
    if (el.tagName === 'SELECT') {
      const inPopup = Boolean(el.closest?.('[role="dialog"], [role="alertdialog"], dialog[open], details[open], [data-state="open"]'));
      emit({ type: 'select', name: el.getAttribute('name') || '', css: buildCss(el), xpath: buildXPath(el), value: el.value, inPopup });
      return;
    }
    flushPendingInput(el);
  }

  function onKeyDown(e) {
    const el = (typeof e.composedPath === 'function' && e.composedPath()[0]) || e.target;
    if (e.key === 'Enter' && el?.tagName === 'INPUT') {
      flushPendingInput(el);
      emit({ type: 'pressKey', key: 'Enter' });
    } else if (e.key === 'Escape') {
      emit({ type: 'pressKey', key: 'Escape' });
    }
  }

  let lastHoverTrigger = null;
  let lastHoverTs = 0;
  function onMouseOver(e) {
    const raw = (typeof e.composedPath === 'function' && e.composedPath()[0]) || e.target;
    if (!raw || raw.nodeType !== 1) return;
    const trig = raw.closest?.('[aria-haspopup], [aria-expanded], [data-hover], nav li, .dropdown');
    if (trig && trig !== lastHoverTrigger) {
      lastHoverTrigger = trig;
      lastHoverTs = Date.now();
    }
  }

  let lastRecordedScrollY = Math.round(window.scrollY || 0);
  let scrollDebounce = null;
  function onScroll() {
    if (window !== window.top) return;
    clearTimeout(scrollDebounce);
    scrollDebounce = setTimeout(() => {
      const curY = Math.round(window.scrollY || 0);
      if (Math.abs(curY - lastRecordedScrollY) >= 250) {
        lastRecordedScrollY = curY;
        emit({ type: 'scrollTo', y: curY });
      }
    }, 400);
  }

  let dragSourceInfo = null;
  function onDragStart(e) {
    const el = (typeof e.composedPath === 'function' && e.composedPath()[0]) || e.target;
    if (!el || el.nodeType !== 1) return;
    dragSourceInfo = { css: buildCss(el), xpath: buildXPath(el) };
  }
  function onDrop(e) {
    if (!dragSourceInfo) return;
    const el = (typeof e.composedPath === 'function' && e.composedPath()[0]) || e.target;
    if (!el || el.nodeType !== 1) return;
    emit({ type: 'dragAndDrop', source: dragSourceInfo, target: { css: buildCss(el), xpath: buildXPath(el) } });
    dragSourceInfo = null;
  }

  document.addEventListener('mouseover', onMouseOver, true);
  window.addEventListener('scroll', onScroll, { passive: true });
  document.addEventListener('dragstart', onDragStart, true);
  document.addEventListener('drop', onDrop, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('change', onChange, true);
  document.addEventListener('keydown', onKeyDown, true);

  if (window === window.top) {
    const badge = document.createElement('div');
    badge.id = '__replay-rec-badge';
    badge.textContent = 'REC · Re:Play Recording';
    Object.assign(badge.style, {
      position: 'fixed',
      top: '10px',
      right: '10px',
      zIndex: '2147483647',
      background: '#111723',
      color: '#f87171',
      border: '1px solid rgba(248, 113, 113, 0.45)',
      borderRadius: '999px',
      padding: '5px 12px',
      fontFamily: 'Inter, system-ui, sans-serif',
      fontSize: '12px',
      fontWeight: '600',
      boxShadow: '0 6px 20px rgba(0,0,0,0.35)',
      pointerEvents: 'none'
    });
    document.documentElement.appendChild(badge);
  }

  window.__replayRecorderCleanup = () => {
    clearTimeout(scrollDebounce);
    document.removeEventListener('mouseover', onMouseOver, true);
    window.removeEventListener('scroll', onScroll);
    document.removeEventListener('dragstart', onDragStart, true);
    document.removeEventListener('drop', onDrop, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('change', onChange, true);
    document.removeEventListener('keydown', onKeyDown, true);
    document.getElementById('__replay-rec-badge')?.remove();
  };
}


// --- v5.5.1: In-App Live Element Picker (Shadow DOM aware, self-cleaning) ---
function injectElementPicker() {
  if (typeof window.__REPLAY_PICKER_CLEANUP__ === 'function') {
    window.__REPLAY_PICKER_CLEANUP__();
  }
  const overlay = document.createElement('div');
  overlay.id = '__replay_picker_box__';
  Object.assign(overlay.style, {
    position: 'fixed', pointerEvents: 'none', zIndex: '2147483646',
    border: '2px solid #10b981', background: 'rgba(16, 185, 129, 0.14)',
    borderRadius: '4px', transition: 'all 0.05s ease', display: 'none'
  });
  const tip = document.createElement('div');
  tip.id = '__replay_picker_tip__';
  Object.assign(tip.style, {
    position: 'fixed', pointerEvents: 'none', zIndex: '2147483647',
    background: '#0f172a', color: '#f8fafc', fontSize: '11px', fontFamily: 'monospace',
    padding: '3px 7px', borderRadius: '5px', border: '1px solid #10b981',
    boxShadow: '0 4px 12px rgba(0,0,0,0.35)', display: 'none', maxWidth: '340px',
    whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis'
  });
  document.documentElement.append(overlay, tip);

  function isUnstable(id) {
    if (!id) return true;
    return /^:r[0-9a-z]+:$/i.test(id) || /^radix-/i.test(id) || /^headlessui-/i.test(id) || /[0-9a-f]{8}-[0-9a-f]{4}/i.test(id);
  }
  function deepTarget(x, y) {
    let el = document.elementFromPoint(x, y);
    while (el && el.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return el;
  }
  function buildLocators(el) {
    const locs = [];
    const tag = (el.tagName || 'div').toLowerCase();
    const name = el.getAttribute?.('name');
    if (name) locs.push({ Name: name });
    if (el.id && !isUnstable(el.id)) locs.push({ ID: el.id });
    const testId = el.getAttribute?.('data-testid') || el.getAttribute?.('data-test');
    if (testId) locs.push({ CSS: `[data-testid="${testId.replace(/"/g, '\\"')}"]` });
    const aria = el.getAttribute?.('aria-label');
    if (aria) locs.push({ CSS: `${tag}[aria-label="${aria.replace(/"/g, '\\"')}"]` });
    if (name) {
      locs.push({ CSS: `${tag}[name="${name.replace(/"/g, '\\"')}"]` });
    } else if (locs.length === 0) {
      const parts = [];
      let cur = el;
      for (let d = 0; cur && cur.nodeType === 1 && cur !== document.body && d < 4; d++) {
        const t = cur.tagName.toLowerCase();
        if (cur.id && !isUnstable(cur.id)) { parts.unshift(`#${CSS.escape(cur.id)}`); break; }
        const cls = Array.from(cur.classList || []).filter((c) => c.length > 1 && c.length < 30 && !/^(hover|focus|active|ng-)/.test(c)).slice(0, 2);
        let seg = t + (cls.length ? '.' + cls.map((c) => CSS.escape(c)).join('.') : '');
        const parent = cur.parentElement;
        if (parent) {
          const sibs = Array.from(parent.children).filter((s) => s.tagName === cur.tagName);
          if (sibs.length > 1) seg += `:nth-of-type(${sibs.indexOf(cur) + 1})`;
        }
        parts.unshift(seg);
        cur = parent;
      }
      locs.push({ CSS: parts.join(' > ') || tag });
    }
    return locs;
  }

  let hovered = null;
  function onMove(e) {
    const el = deepTarget(e.clientX, e.clientY);
    if (!el || el === overlay || el === tip) return;
    hovered = el;
    const r = el.getBoundingClientRect();
    overlay.style.display = 'block';
    overlay.style.left = `${r.left}px`;
    overlay.style.top = `${r.top}px`;
    overlay.style.width = `${r.width}px`;
    overlay.style.height = `${r.height}px`;
    const locs = buildLocators(el);
    const first = locs[0] ? `${Object.keys(locs[0])[0]}: ${Object.values(locs[0])[0]}` : el.tagName.toLowerCase();
    tip.textContent = `[PICK] ${first} (Esc to cancel)`;
    tip.style.display = 'block';
    tip.style.left = `${Math.max(6, Math.min(window.innerWidth - 350, r.left))}px`;
    tip.style.top = `${Math.max(6, r.top > 28 ? r.top - 26 : r.bottom + 6)}px`;
  }
  function onClick(e) {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
    const target = hovered || deepTarget(e.clientX, e.clientY);
    cleanup();
    if (target) {
      const locs = buildLocators(target);
      chrome.runtime.sendMessage({
        type: 'PICKED_ELEMENT',
        locators: locs,
        tag: (target.tagName || '').toLowerCase(),
        preview: (target.innerText || target.value || '').trim().slice(0, 40)
      });
    }
  }
  function onKey(e) {
    if (e.key === 'Escape') {
      e.preventDefault();
      cleanup();
    }
  }
  function cleanup() {
    document.removeEventListener('mousemove', onMove, true);
    document.removeEventListener('click', onClick, true);
    document.removeEventListener('keydown', onKey, true);
    overlay.remove();
    tip.remove();
    delete window.__REPLAY_PICKER_CLEANUP__;
  }
  window.__REPLAY_PICKER_CLEANUP__ = cleanup;
  document.addEventListener('mousemove', onMove, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', onKey, true);
}
