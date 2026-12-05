/**
 * Re:Play v3.1.0 — Side Panel Studio Controller
 * Supports Batch CSV/JSON Data-Driven Loops, Failure Screenshots, Cross-Frame Locator Testing,
 * Re:Collector Smart Clipboard & Direct External Handoff.
 */
(function () {
  'use strict';

  const Core = window.RePlayCore;
  const $ = (id) => document.getElementById(id);

  // DOM Elements
  const btnTheme = $('btnTheme');
  const btnCopyId = $('btnCopyId');
  const statusDot = $('statusDot');
  const activeTabLabel = $('activeTabLabel');
  const datasetPill = $('datasetPill');
  const refsBadge = $('refsBadge');
  const btnRun = $('btnRun');
  const runRepeatInput = $('runRepeatInput');
  const btnStep = $('btnStep');
  const btnStop = $('btnStop');
  const btnRecord = $('btnRecord');
  const btnImportClip = $('btnImportClip');
  const btnTestLocator = $('btnTestLocator');
  const progressWrap = $('progressWrap');
  const progressStepLabel = $('progressStepLabel');
  const progressCounter = $('progressCounter');
  const progressFill = $('progressFill');
  const toastEl = $('toast');
  const presetSelect = $('presetSelect');
  const insertStepSelect = $('insertStepSelect');
  const datasetSummaryBadge = $('datasetSummaryBadge');
  const scenarioSelect = $('scenarioSelect');
  const btnValidate = $('btnValidate');
  const btnSaveYaml = $('btnSaveYaml');
  const btnLoadYaml = $('btnLoadYaml');
  const btnExportPw = $('btnExportPw');
  const flowCanvas = $('flowCanvas');
  const btnFlowExpandAll = $('btnFlowExpandAll');
  const btnFlowExportPw = $('btnFlowExportPw');
  const btnToggleControls = $('btnToggleControls');
  const controlsDrawer = $('controlsDrawer');
  const ctrlSummaryLabel = $('ctrlSummaryLabel');
  const btnResetControls = $('btnResetControls');
  const ctrlStepDelay = $('ctrlStepDelay');
  const ctrlJitter = $('ctrlJitter');
  const ctrlInteractionMode = $('ctrlInteractionMode');
  const ctrlTypingDelay = $('ctrlTypingDelay');
  const ctrlScrollBehavior = $('ctrlScrollBehavior');
  const ctrlOnError = $('ctrlOnError');
  const btnPause = $('btnPause');
  const flowLibrarySelect = $('flowLibrarySelect');
  const btnSaveToLib = $('btnSaveToLib');
  const btnDeleteFromLib = $('btnDeleteFromLib');
  const saveFlowBar = $('saveFlowBar');
  const saveFlowNameInput = $('saveFlowNameInput');
  const btnConfirmSaveFlow = $('btnConfirmSaveFlow');
  const btnCancelSaveFlow = $('btnCancelSaveFlow');
  const btnModeUser = $('btnModeUser');
  const btnModeDev = $('btnModeDev');
  const btnSpeedFast = $('btnSpeedFast');
  const btnSpeedNormal = $('btnSpeedNormal');
  const btnSpeedCareful = $('btnSpeedCareful');
  const userWorkflowGrid = $('userWorkflowGrid');
  const btnToggleA11y = $('btnToggleA11y');
  const a11yDrawer = $('a11yDrawer');
  const btnResetA11y = $('btnResetA11y');
  const btnScaleCompact = $('btnScaleCompact');
  const btnScaleNormal = $('btnScaleNormal');
  const btnScaleLarge = $('btnScaleLarge');
  const chkHighContrast = $('chkHighContrast');
  const chkReducedMotion = $('chkReducedMotion');
  const chkAlwaysCardActs = $('chkAlwaysCardActs');
  const btnChromeShortcuts = $('btnChromeShortcuts');
  const shortcutsList = $('shortcutsList');

  const DEFAULT_A11Y = { fontScale: 'normal', highContrast: false, reducedMotion: false, alwaysShowActions: false };
  const DEFAULT_SHORTCUTS = {
    run: 'Ctrl+Enter',
    stop: 'Alt+X',
    pause: 'Alt+P',
    step: 'Alt+S',
    toggleMode: 'Alt+M',
    saveYaml: 'Ctrl+S'
  };
  const SHORTCUT_LABELS = {
    run: 'Run Workflow',
    stop: 'Stop Execution',
    pause: 'Pause / Resume',
    step: 'Execute Next Step',
    toggleMode: 'Switch User / Dev Mode',
    saveYaml: 'Save YAML File'
  };
  let a11yCfg = { ...DEFAULT_A11Y };
  let shortcutCfg = { ...DEFAULT_SHORTCUTS };
  let capturingShortcutKey = null;

  function formatKeyCombo(e) {
    const parts = [];
    if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
    if (e.altKey) parts.push('Alt');
    if (e.shiftKey) parts.push('Shift');
    const rawKey = e.key || '';
    if (['Control', 'Shift', 'Alt', 'Meta'].includes(rawKey)) return null;
    const keyName = rawKey === ' ' ? 'Space' : (rawKey.length === 1 ? rawKey.toUpperCase() : rawKey);
    parts.push(keyName);
    return parts.join('+');
  }

  function applyA11yUI(cfg, persist = true) {
    a11yCfg = { ...DEFAULT_A11Y, ...(cfg || {}) };
    document.body.dataset.scale = a11yCfg.fontScale || 'normal';
    document.body.dataset.contrast = a11yCfg.highContrast ? 'high' : 'normal';
    document.body.dataset.motion = a11yCfg.reducedMotion ? 'reduced' : 'normal';
    document.body.dataset.cardActs = a11yCfg.alwaysShowActions ? 'always' : 'hover';
    btnScaleCompact?.classList.toggle('active', a11yCfg.fontScale === 'compact');
    btnScaleNormal?.classList.toggle('active', a11yCfg.fontScale === 'normal');
    btnScaleLarge?.classList.toggle('active', a11yCfg.fontScale === 'large');
    if (chkHighContrast) chkHighContrast.checked = Boolean(a11yCfg.highContrast);
    if (chkReducedMotion) chkReducedMotion.checked = Boolean(a11yCfg.reducedMotion);
    if (chkAlwaysCardActs) chkAlwaysCardActs.checked = Boolean(a11yCfg.alwaysShowActions);
    if (persist) chrome.storage?.local?.set?.({ [STORAGE_KEYS.A11Y]: a11yCfg });
  }

  function updateRunKbdHint() {
    const hint = btnRun?.querySelector?.('.kbd-hint');
    if (!hint) return;
    const raw = String(shortcutCfg.run || DEFAULT_SHORTCUTS.run);
    hint.textContent = raw.replace('Ctrl+', '^').replace('Alt+', '⌥').replace('Shift+', '⇧').replace('Enter', '↵');
  }

  function renderShortcutsList() {
    updateRunKbdHint();
    if (!shortcutsList) return;
    shortcutsList.innerHTML = '';
    Object.keys(SHORTCUT_LABELS).forEach((actionKey) => {
      const row = document.createElement('div');
      row.className = 'shortcut-row';
      const lbl = document.createElement('span');
      lbl.textContent = SHORTCUT_LABELS[actionKey];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `shortcut-kbd${capturingShortcutKey === actionKey ? ' recording' : ''}`;
      btn.textContent = capturingShortcutKey === actionKey ? 'Press keys…' : (shortcutCfg[actionKey] || DEFAULT_SHORTCUTS[actionKey]);
      btn.title = 'Click and press desired key combination (Esc to cancel)';
      btn.addEventListener('click', () => {
        capturingShortcutKey = capturingShortcutKey === actionKey ? null : actionKey;
        renderShortcutsList();
      });
      row.append(lbl, btn);
      shortcutsList.appendChild(row);
    });
  }

  let currentUiMode = 'user';

  function applyUiMode(mode, persist = true) {
    currentUiMode = mode === 'dev' ? 'dev' : 'user';
    document.body.dataset.mode = currentUiMode;
    btnModeUser?.classList.toggle('active', currentUiMode === 'user');
    btnModeDev?.classList.toggle('active', currentUiMode === 'dev');
    if (currentUiMode === 'user') {
      controlsDrawer?.classList.add('hidden');
      const activeTab = document.querySelector('.tab-btn.active')?.dataset?.tab;
      if (activeTab !== 'flow' && activeTab !== 'data') switchTab('flow');
    }
    if (persist) chrome.storage?.local?.set?.({ [STORAGE_KEYS.MODE]: currentUiMode });
  }

  function applyUserSpeedPreset(preset) {
    [btnSpeedFast, btnSpeedNormal, btnSpeedCareful].forEach((b) => b?.classList.remove('active'));
    if (preset === 'normal') {
      btnSpeedNormal?.classList.add('active');
      applyRunControlsUI({ stepDelayMs: 250, jitterPct: 10, interactionMode: 'auto', typingDelayMs: 25, scrollBehavior: 'instant', onError: 'stop' });
    } else if (preset === 'careful') {
      btnSpeedCareful?.classList.add('active');
      applyRunControlsUI({ stepDelayMs: 650, jitterPct: 20, interactionMode: 'auto', typingDelayMs: 55, scrollBehavior: 'smooth', onError: 'pause' });
    } else {
      btnSpeedFast?.classList.add('active');
      applyRunControlsUI({ stepDelayMs: 0, jitterPct: 0, interactionMode: 'auto', typingDelayMs: 0, scrollBehavior: 'instant', onError: 'stop' });
    }
    saveRunControls();
  }

  function renderUserWorkflowCards(activeName = '') {
    if (!userWorkflowGrid) return;
    userWorkflowGrid.innerHTML = '';
    const names = Object.keys(savedFlows).sort((a, b) => a.localeCompare(b));
    names.forEach((name) => {
      const card = document.createElement('div');
      card.className = `user-wf-card${name === activeName ? ' active' : ''}`;
      const title = document.createElement('div');
      title.className = 'user-wf-title';
      title.textContent = name;
      const foot = document.createElement('div');
      foot.className = 'user-wf-foot';
      let stepCnt = 0;
      try {
        const parsed = Core.parseYamlDocument(savedFlows[name], window.jsyaml);
        if (parsed.ok) stepCnt = Core.normalizeActions(parsed).steps.length;
      } catch {}
      const meta = document.createElement('span');
      meta.className = 'user-wf-meta';
      meta.textContent = `${stepCnt} step${stepCnt === 1 ? '' : 's'}`;
      const runBtn = document.createElement('button');
      runBtn.type = 'button';
      runBtn.className = 'user-wf-run';
      runBtn.title = `Run "${name}" now`;
      if (window.RePlayIcons) runBtn.appendChild(window.RePlayIcons.createIcon('play', 11));
      runBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        loadSavedFlowByName(name);
        btnRun?.click();
      });
      foot.append(meta, runBtn);
      card.append(title, foot);
      card.addEventListener('click', () => loadSavedFlowByName(name));
      userWorkflowGrid.appendChild(card);
    });
  }

  function loadSavedFlowByName(name) {
    if (!name || !savedFlows[name]) return;
    pushUndoSnapshot(yamlEditor.value);
    yamlEditor.value = savedFlows[name];
    stepCursor = 0;
    chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
    refreshScenarioDropdown();
    updateEditorGutter();
    syncFlowFromYaml();
    if (flowLibrarySelect) flowLibrarySelect.value = name;
    if (btnDeleteFromLib) btnDeleteFromLib.style.display = '';
    renderUserWorkflowCards(name);
    showToast(`Loaded "${name}".`);
  }
  const btnUndoFlow = $('btnUndoFlow');
  const btnRedoFlow = $('btnRedoFlow');

  let savedFlows = {};
  let undoStack = [];
  let redoStack = [];
  let pendingPickCallback = null;

  function updateUndoRedoButtons() {
    if (btnUndoFlow) btnUndoFlow.disabled = undoStack.length === 0;
    if (btnRedoFlow) btnRedoFlow.disabled = redoStack.length === 0;
  }

  function pushUndoSnapshot(prevYaml) {
    if (typeof prevYaml !== 'string') return;
    if (undoStack.length > 0 && undoStack[undoStack.length - 1] === prevYaml) return;
    undoStack.push(prevYaml);
    if (undoStack.length > 40) undoStack.shift();
    redoStack = [];
    updateUndoRedoButtons();
  }

  function renderLibraryDropdown(selectedName = '') {
    if (!flowLibrarySelect) return;
    const names = Object.keys(savedFlows).sort((a, b) => a.localeCompare(b));
    flowLibrarySelect.innerHTML = '<option value="">Saved Flows (' + names.length + ')…</option>';
    names.forEach((n) => {
      const opt = document.createElement('option');
      opt.value = n;
      opt.textContent = n;
      if (n === selectedName) opt.selected = true;
      flowLibrarySelect.appendChild(opt);
    });
    if (btnDeleteFromLib) btnDeleteFromLib.style.display = flowLibrarySelect.value ? '' : 'none';
    renderUserWorkflowCards(selectedName || flowLibrarySelect.value);
  }

  let flowBuilder = null;
  let syncingFromFlow = false;

  function getRunControls() {
    return {
      stepDelayMs: Math.max(0, Math.min(30000, parseInt(ctrlStepDelay?.value, 10) || 0)),
      jitterPct: Math.max(0, Math.min(50, parseInt(ctrlJitter?.value, 10) || 0)),
      interactionMode: ctrlInteractionMode?.value || 'auto',
      typingDelayMs: Math.max(0, Math.min(500, parseInt(ctrlTypingDelay?.value, 10) || 0)),
      scrollBehavior: ctrlScrollBehavior?.value || 'instant',
      onError: ctrlOnError?.value || 'stop'
    };
  }

  function updateControlsSummary() {
    if (!ctrlSummaryLabel) return;
    const c = getRunControls();
    const modeLbl = c.interactionMode === 'auto' ? 'Auto' : c.interactionMode.toUpperCase();
    const paceLbl = c.stepDelayMs > 0 ? `${c.stepDelayMs}ms${c.jitterPct ? '±' : ''}` : '0ms';
    const typeLbl = c.typingDelayMs > 0 ? ` · ${c.typingDelayMs}ms/ch` : '';
    ctrlSummaryLabel.textContent = `${paceLbl} · ${modeLbl}${typeLbl}`;
  }

  function saveRunControls() {
    updateControlsSummary();
    chrome.storage?.local?.set?.({ [STORAGE_KEYS.CONTROLS]: getRunControls() });
  }

  function applyRunControlsUI(cfg) {
    const c = cfg || {};
    if (ctrlStepDelay) ctrlStepDelay.value = String(c.stepDelayMs ?? 0);
    if (ctrlJitter) ctrlJitter.value = String(c.jitterPct ?? 0);
    if (ctrlInteractionMode) ctrlInteractionMode.value = c.interactionMode || 'auto';
    if (ctrlTypingDelay) ctrlTypingDelay.value = String(c.typingDelayMs ?? 0);
    if (ctrlScrollBehavior) ctrlScrollBehavior.value = c.scrollBehavior || 'instant';
    if (ctrlOnError) ctrlOnError.value = c.onError || 'stop';
    updateControlsSummary();
  }

  function syncFlowFromYaml() {
    if (!flowBuilder || syncingFromFlow) return;
    flowBuilder.loadFromYaml(yamlEditor.value, scenarioSelect?.value || '__ALL__');
  }
  const btnExportTrace = $('btnExportTrace');
  const resumeCard = $('resumeCard');
  const resumeText = $('resumeText');
  const btnResume = $('btnResume');
  const healCard = $('healCard');
  const healText = $('healText');
  const btnApplyHeal = $('btnApplyHeal');
  const schedInterval = $('schedInterval');
  const btnToggleSched = $('btnToggleSched');
  const webhookInput = $('webhookInput');
  const historyBadge = $('historyBadge');
  const fileInput = $('fileInput');
  const yamlEditor = $('yamlEditor');
  const editorGutter = $('editorGutter');
  const chkContinueRowErr = $('chkContinueRowErr');
  const logBox = $('logBox');
  const logCountEl = $('logCount');
  const btnCopyLogs = $('btnCopyLogs');
  const btnClearLogs = $('btnClearLogs');
  const shotCard = $('shotCard');
  const shotTitle = $('shotTitle');
  const shotImg = $('shotImg');
  const btnDownloadShot = $('btnDownloadShot');
  const dataTableBody = $('dataTableBody');
  const dataCountEl = $('dataCount');
  const btnExportJson = $('btnExportJson');
  const btnExportCsv = $('btnExportCsv');
  const btnClearData = $('btnClearData');
  const btnLoadDataset = $('btnLoadDataset');
  const btnClearDataset = $('btnClearDataset');
  const datasetInput = $('datasetInput');
  const datasetMeta = $('datasetMeta');
  const varsList = $('varsList');
  const btnAddVar = $('btnAddVar');
  const btnSyncVars = $('btnSyncVars');

  // State
  let activeTabId = null;
  let activeTabUrl = '';
  let isRunning = false;
  let isRecording = false;
  let recordedEvents = [];
  let recordStartUrl = '';
  let externalRefs = {};
  let runtimeVars = {};
  let datasetRows = [];
  let datasetCols = [];
  let extractedRows = [];
  let logEntries = [];
  let lastFailureShotUrl = '';
  let lastRunTrace = null;
  let lastHealSuggestion = null;
  let scheduleEnabled = false;
  let stepCursor = 0;
  let toastTimer = null;
  let saveTimer = null;

  const STORAGE_KEYS = {
    YAML: 'replay_yaml_draft',
    THEME: 'replay_theme',
    VARS: 'replay_runtime_vars',
    REFS: 'replay_external_refs',
    HANDOFF: 'replay_pending_handoff',
    CONTROLS: 'replay_run_controls',
    LIBRARY: 'replay_saved_flows',
    MODE: 'replay_ui_mode',
    A11Y: 'replay_a11y_cfg',
    SHORTCUTS: 'replay_shortcuts_cfg'
  };

  // --- Utilities ---
  function showToast(msg, kind = 'ok') {
    toastEl.textContent = msg;
    toastEl.className = `toast visible ${kind}`;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.remove('visible');
    }, 3400);
  }

  function appendLog(text, level = 'info') {
    const time = new Date().toLocaleTimeString([], { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const full = `[${time}] ${text}`;
    logEntries.push(full);
    if (logEntries.length > 500) {
      logEntries.shift();
      if (logBox.firstElementChild) logBox.firstElementChild.remove();
    }
    const div = document.createElement('div');
    div.className = `log-line ${level}`;
    div.textContent = full;
    logBox.appendChild(div);
    logBox.scrollTop = logBox.scrollHeight;
    logCountEl.textContent = String(logEntries.length);
  }

  function updateStatusUI() {
    btnRun.disabled = isRunning || isRecording;
    btnStep.disabled = isRunning || isRecording;
    btnStop.disabled = !isRunning;
    if (btnPause) btnPause.disabled = !isRunning;
    btnRecord.disabled = isRunning;
    btnRecord.classList.toggle('active', isRecording);
    btnRecord.innerHTML = '';
    if (window.RePlayIcons) btnRecord.appendChild(window.RePlayIcons.createIcon(isRecording ? 'stop' : 'record', 10));
    const recLbl = document.createElement('span');
    recLbl.textContent = isRecording ? 'Stop Rec' : 'Rec';
    btnRecord.appendChild(recLbl);

    statusDot.classList.remove('running', 'recording');
    if (isRunning) statusDot.classList.add('running');
    else if (isRecording) statusDot.classList.add('recording');
  }

  function updateDatasetUI() {
    if (datasetRows.length > 0) {
      datasetPill.textContent = `${datasetRows.length} row${datasetRows.length === 1 ? '' : 's'}`;
      datasetPill.classList.remove('hidden');
      datasetMeta.textContent = `${datasetRows.length} rows • cols: ${datasetCols.join(', ')}`;
      if (datasetSummaryBadge) datasetSummaryBadge.textContent = `${datasetRows.length} rows`;
      btnClearDataset.style.display = 'inline-flex';
      if (runRepeatInput) { runRepeatInput.disabled = true; runRepeatInput.title = 'Disabled while Batch CSV/JSON dataset is loaded'; }
    } else {
      datasetPill.classList.add('hidden');
      datasetMeta.textContent = 'No batch dataset loaded (single run mode).';
      if (datasetSummaryBadge) datasetSummaryBadge.textContent = 'Single run';
      btnClearDataset.style.display = 'none';
      if (runRepeatInput) { runRepeatInput.disabled = false; runRepeatInput.title = 'Repeat count: 1 = once, N = N times, 0 = ∞ infinite loop until Stop'; }
    }
  }

  function updateRefsBadge(docRefs = {}) {
    const mergedCount = Object.keys({ ...externalRefs, ...docRefs }).length;
    if (mergedCount > 0) {
      refsBadge.textContent = `${mergedCount} ref${mergedCount === 1 ? '' : 's'}`;
      refsBadge.classList.remove('hidden');
    } else {
      refsBadge.classList.add('hidden');
    }
  }

  function switchTab(tabName) {
    document.querySelectorAll('.tab-btn').forEach((b) => {
      const active = b.dataset.tab === tabName;
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
    document.querySelectorAll('.tab-panel').forEach((p) => {
      p.classList.toggle('active', p.id === `tab-${tabName}`);
    });
    if (tabName === 'flow') syncFlowFromYaml();
  }

  // --- Active Tab Tracking ---
  async function refreshActiveTab() {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (tab) {
        activeTabId = tab.id;
        activeTabUrl = tab.url || '';
        let host = activeTabUrl;
        try {
          host = new URL(activeTabUrl).host || activeTabUrl;
        } catch {
          // Keep raw URL
        }
        activeTabLabel.textContent = host || tab.title || 'Active Tab';
        activeTabLabel.title = activeTabUrl;
      }
    } catch {
      activeTabLabel.textContent = 'No active tab';
    }
  }

  function updateEditorGutter() {
    if (!editorGutter) return;
    const count = Math.max(1, yamlEditor.value.split('\n').length);
    const nums = [];
    for (let i = 1; i <= count; i++) nums.push(i);
    editorGutter.textContent = nums.join('\n');
  }

  // --- Scenario & YAML Compilation ---
  function refreshScenarioDropdown() {
    const parsed = Core.parseYamlDocument(yamlEditor.value, window.jsyaml);
    const prev = scenarioSelect.value;
    scenarioSelect.innerHTML = '';

    const allOpt = document.createElement('option');
    allOpt.value = '__ALL__';
    allOpt.textContent = 'All Scenarios';
    scenarioSelect.appendChild(allOpt);

    if (parsed.ok) {
      updateRefsBadge(parsed.refs);
      for (const name of parsed.scenarioNames) {
        const opt = document.createElement('option');
        opt.value = name;
        opt.textContent = name;
        scenarioSelect.appendChild(opt);
      }
      if (parsed.scenarioNames.includes(prev)) {
        scenarioSelect.value = prev;
      }
    } else {
      updateRefsBadge({});
    }
  }

  function getCompiledRuns() {
    const parsed = Core.parseYamlDocument(yamlEditor.value, window.jsyaml);
    if (!parsed.ok) {
      showToast(parsed.error, 'err');
      appendLog(parsed.error, 'error');
      return null;
    }
    const expanded = Core.expandDatasetRuns(parsed, {
      scenarioName: scenarioSelect.value,
      runtimeVars,
      externalRefs,
      dataset: datasetRows,
      repeatCount: currentUiMode === 'user' ? 1 : (() => { const v = parseInt(runRepeatInput?.value, 10); return v === 0 ? 1 : Math.max(1, Math.min(1000, v || 1)); })()
    });
    if (!expanded.ok) {
      showToast(expanded.error, 'err');
      appendLog(expanded.error, 'error');
      return null;
    }
    if (expanded.missingVars.length > 0) {
      appendLog(`Warning: unresolved variables (${expanded.missingVars.join(', ')}). Fill them in Vars tab.`, 'warn');
    }
    if (expanded.unknownActions.length > 0) {
      appendLog(`Warning: unsupported actions (${expanded.unknownActions.join(', ')}).`, 'warn');
    }
    return expanded;
  }

  // --- Apply Incoming Re:Collector Payload (Clipboard or Direct Handoff) ---
  function applyReCollectorPayload(payloadType, data) {
    if (payloadType === 'scenario' && typeof data === 'string') {
      yamlEditor.value = data;
      stepCursor = 0;
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
      refreshScenarioDropdown();
    updateEditorGutter();
      switchTab('flow');
      showToast('Imported Re:Collector Scenario into Visual Flow!');
      appendLog('Imported Scenario YAML from Re:Collector.', 'success');
      return true;
    }
    if (payloadType === 'aria_refs' && data && typeof data === 'object') {
      externalRefs = { ...externalRefs, ...data };
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.REFS]: externalRefs });
      refreshScenarioDropdown();
    updateEditorGutter();
      const count = Object.keys(data).length;
      showToast(`Loaded ${count} ARIA refs (use ref: "e1", etc.).`);
      appendLog(`Imported ${count} ARIA Snapshot refs from Re:Collector.`, 'success');
      return true;
    }
    if (payloadType === 'picker_locator' && Array.isArray(data)) {
      const snippet = Core.formatPickerSnippetAsAction(data, 'click');
      const pos = yamlEditor.selectionStart ?? yamlEditor.value.length;
      yamlEditor.value = yamlEditor.value.slice(0, pos) + '\n' + snippet + '\n' + yamlEditor.value.slice(pos);
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
      switchTab('editor');
      showToast('Inserted Element Picker locator at cursor!');
      appendLog('Inserted Re:Collector Element Picker locator snippet.', 'success');
      return true;
    }
    return false;
  }

  // --- Extracted Data Table ---
  function renderDataTable() {
    dataCountEl.textContent = String(extractedRows.length);
    dataTableBody.innerHTML = '';
    if (extractedRows.length === 0) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 3;
      td.className = 'empty-state';
      td.textContent = 'No extracted values yet. Use extractText in your YAML.';
      tr.appendChild(td);
      dataTableBody.appendChild(tr);
      return;
    }
    for (const row of extractedRows) {
      const tr = document.createElement('tr');
      const tdRow = document.createElement('td');
      tdRow.className = 'mono';
      tdRow.textContent = `#${row.row ?? 1}`;
      const tdKey = document.createElement('td');
      tdKey.className = 'mono';
      tdKey.textContent = row.key;
      const tdVal = document.createElement('td');
      tdVal.textContent = row.value;
      tr.appendChild(tdRow);
      tr.appendChild(tdKey);
      tr.appendChild(tdVal);
      dataTableBody.appendChild(tr);
    }
  }

  function downloadTextFile(filename, content, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // --- Variables Editor ---
  function persistVars() {
    chrome.storage?.local?.set?.({ [STORAGE_KEYS.VARS]: runtimeVars });
  }

  function renderVarsList() {
    varsList.innerHTML = '';
    const keys = Object.keys(runtimeVars);
    if (keys.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.textContent = 'No runtime variable overrides. Click "Sync from YAML" or "+ Add Variable".';
      varsList.appendChild(empty);
      return;
    }

    for (const key of keys) {
      const row = document.createElement('div');
      row.className = 'var-row';

      const keyInput = document.createElement('input');
      keyInput.className = 'text-input';
      keyInput.value = key;
      keyInput.placeholder = 'VAR_NAME';
      keyInput.addEventListener('change', () => {
        const nextKey = keyInput.value.trim();
        if (!nextKey || nextKey === key) return;
        const val = runtimeVars[key];
        delete runtimeVars[key];
        runtimeVars[nextKey] = val;
        persistVars();
        renderVarsList();
      });

      const valInput = document.createElement('input');
      valInput.className = 'text-input';
      valInput.type = Core.isSensitiveField('', key) ? 'password' : 'text';
      valInput.value = runtimeVars[key] ?? '';
      valInput.placeholder = 'Value…';
      valInput.addEventListener('input', () => {
        runtimeVars[key] = valInput.value;
        persistVars();
      });

      const delBtn = document.createElement('button');
      delBtn.className = 'btn btn-sm btn-danger';
      delBtn.textContent = '×';
      delBtn.title = 'Remove variable';
      delBtn.addEventListener('click', () => {
        delete runtimeVars[key];
        persistVars();
        renderVarsList();
      });

      row.appendChild(keyInput);
      row.appendChild(valInput);
      row.appendChild(delBtn);
      varsList.appendChild(row);
    }
  }

  function syncVarsFromYaml() {
    const parsed = Core.parseYamlDocument(yamlEditor.value, window.jsyaml);
    if (!parsed.ok) {
      showToast(parsed.error, 'err');
      return;
    }
    let added = 0;
    for (const [k, v] of Object.entries(parsed.variables || {})) {
      if (!Object.prototype.hasOwnProperty.call(runtimeVars, k)) {
        runtimeVars[k] = String(v ?? '');
        added++;
      }
    }
    const matches = yamlEditor.value.matchAll(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g);
    for (const m of matches) {
      if (!Object.prototype.hasOwnProperty.call(runtimeVars, m[1])) {
        runtimeVars[m[1]] = '';
        added++;
      }
    }
    persistVars();
    renderVarsList();
    showToast(added > 0 ? `Synced ${added} variable(s) from YAML.` : 'Variables already in sync.');
  }

  // --- Event Listeners ---
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  btnCopyId?.addEventListener('click', async () => {
    const id = chrome.runtime?.id || 'unavailable';
    try {
      await navigator.clipboard.writeText(id);
      showToast(`Copied Extension ID: ${id}`);
    } catch {
      showToast(`Extension ID: ${id}`);
    }
  });


  function updateThemeIcon(theme) {
    if (!btnTheme) return;
    btnTheme.innerHTML = '';
    if (window.RePlayIcons) btnTheme.appendChild(window.RePlayIcons.createIcon(theme === 'dark' ? 'sun' : 'moon', 14));
    btnTheme.title = theme === 'dark' ? 'Switch to Daylight Paper (Light)' : 'Switch to Midnight Slate (Dark)';
  }

  const STEP_SNIPPETS = {
    click: '          - click:\n              locators:\n                - CSS: "button"\n',
    type: '          - type:\n              locators:\n                - Name: "field"\n              text: "value"\n',
    waitForVisible: '          - waitForVisible:\n              locators:\n                - CSS: "[role=\'dialog\']"\n              timeout: 5000\n',
    ifVisible: '          - ifVisible:\n              locators:\n                - CSS: ".popup"\n              then:\n                - click:\n                    locators: [{ CSS: ".popup .close" }]\n',
    extractText: '          - extractText:\n              locators:\n                - CSS: "h1"\n              saveAs: "result"\n',
    pressKey: '          - pressKey: "Escape"\n',
    waitForNetworkIdle: '          - waitForNetworkIdle:\n              quietMs: 500\n              timeout: 8000\n',
    hover: '          - hover:\n              locators:\n                - CSS: ".dropdown"\n',
    dragAndDrop: '          - dragAndDrop:\n              source:\n                - CSS: "#draggable"\n              target:\n                - CSS: "#dropzone"\n',
    pauseForUser: '          - pauseForUser: "Complete CAPTCHA / 2FA / File upload, then click Resume"\n',
    repeat: '          - repeat:\n              times: 3\n              actions:\n                - click:\n                    locators: [{ CSS: "button.load-more" }]\n                - pauseFor: 400ms\n',
    whileVisible: '          - whileVisible:\n              locators:\n                - CSS: "button.next-page"\n              maxIterations: 15\n              actions:\n                - click:\n                    locators: [{ CSS: "button.next-page" }]\n                - pauseFor: 500ms\n',
    forEachElement: '          - forEachElement:\n              locators:\n                - CSS: "button.detail"\n              actions:\n                - click:\n                    locators: [{ CSS: "button.detail" }]\n                    nth: "${loop_index}"\n                - pauseFor: 300ms\n',
    forEach: '          - forEach:\n              items: ["item-1", "item-2", "item-3"]\n              as: "item"\n              actions:\n                - type:\n                    locators: [{ Name: "search" }]\n                    text: "${item}"\n                - pressKey: "Enter"\n'
  };

  insertStepSelect?.addEventListener('change', () => {
    const key = insertStepSelect.value;
    if (key && STEP_SNIPPETS[key]) {
      const pos = yamlEditor.selectionStart ?? yamlEditor.value.length;
      const prefix = pos > 0 && yamlEditor.value[pos - 1] !== '\n' ? '\n' : '';
      yamlEditor.value = yamlEditor.value.slice(0, pos) + prefix + STEP_SNIPPETS[key] + yamlEditor.value.slice(pos);
      yamlEditor.dispatchEvent(new Event('input', { bubbles: true }));
      showToast(`Inserted "${key}" step at cursor.`);
    }
    insertStepSelect.value = '';
  });

  // Customizable In-Panel Keyboard Shortcuts & Live Rebind Capture
  document.addEventListener('keydown', (e) => {
    if (capturingShortcutKey) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        capturingShortcutKey = null;
        renderShortcutsList();
        return;
      }
      const combo = formatKeyCombo(e);
      if (!combo) return;
      const isFnKey = /^F([1-9]|1[0-2])$/.test(e.key || '');
      if (!e.ctrlKey && !e.metaKey && !e.altKey && !isFnKey) {
        showToast('Use Ctrl, Alt, or F1–F12 for shortcuts.', 'err');
        return;
      }
      const conflict = Object.entries(shortcutCfg).find(([k, v]) => k !== capturingShortcutKey && v === combo);
      if (conflict) {
        showToast(`${combo} is already used by ${SHORTCUT_LABELS[conflict[0]] || conflict[0]}.`, 'err');
        return;
      }
      shortcutCfg[capturingShortcutKey] = combo;
      capturingShortcutKey = null;
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.SHORTCUTS]: shortcutCfg });
      renderShortcutsList();
      showToast(`Shortcut updated: ${combo}`);
      return;
    }

    if (e.key === 'Escape') {
      if (a11yDrawer && !a11yDrawer.classList.contains('hidden')) {
        a11yDrawer.classList.add('hidden');
        btnToggleA11y?.setAttribute('aria-expanded', 'false');
        return;
      }
      if (controlsDrawer && !controlsDrawer.classList.contains('hidden')) {
        controlsDrawer.classList.add('hidden');
        btnToggleControls?.setAttribute('aria-expanded', 'false');
        return;
      }
    }

    const combo = formatKeyCombo(e);
    if (!combo) return;
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    const hasMod = e.ctrlKey || e.metaKey || e.altKey;
    if ((tag === 'input' || tag === 'textarea' || tag === 'select') && !hasMod) return;

    if (combo === shortcutCfg.run && !btnRun.disabled) {
      e.preventDefault(); btnRun.click();
    } else if (combo === shortcutCfg.stop && !btnStop.disabled) {
      e.preventDefault(); btnStop.click();
    } else if (combo === shortcutCfg.pause) {
      if (resumeCard?.classList.contains('visible')) { e.preventDefault(); btnResume?.click(); }
      else if (btnPause && !btnPause.disabled) { e.preventDefault(); btnPause.click(); }
    } else if (combo === shortcutCfg.step && btnStep && !btnStep.disabled) {
      e.preventDefault(); btnStep.click();
    } else if (combo === shortcutCfg.toggleMode) {
      e.preventDefault(); applyUiMode(currentUiMode === 'user' ? 'dev' : 'user');
    } else if (combo === shortcutCfg.saveYaml) {
      e.preventDefault(); btnSaveYaml?.click();
    }
  });

  btnTheme.addEventListener('click', () => {
    const next = document.body.dataset.theme === 'dark' ? 'light' : 'dark';
    document.body.dataset.theme = next;
    updateThemeIcon(next);
    chrome.storage?.local?.set?.({ [STORAGE_KEYS.THEME]: next });
  });

  yamlEditor.addEventListener('keydown', (e) => {
    if (e.key === 'Tab') {
      e.preventDefault();
      const start = yamlEditor.selectionStart;
      const end = yamlEditor.selectionEnd;
      yamlEditor.value = yamlEditor.value.slice(0, start) + '  ' + yamlEditor.value.slice(end);
      yamlEditor.selectionStart = yamlEditor.selectionEnd = start + 2;
      yamlEditor.dispatchEvent(new Event('input', { bubbles: true }));
    }
  });

  yamlEditor.addEventListener('scroll', () => {
    if (editorGutter) editorGutter.scrollTop = yamlEditor.scrollTop;
  });

  yamlEditor.addEventListener('input', () => {
    stepCursor = 0;
    updateEditorGutter();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
      refreshScenarioDropdown();
    updateEditorGutter();
    }, 250);
  });

  presetSelect.addEventListener('change', () => {
    const key = presetSelect.value;
    if (key && Core.PRESETS[key]) {
      yamlEditor.value = Core.PRESETS[key].yaml;
      stepCursor = 0;
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
      refreshScenarioDropdown();
    updateEditorGutter();
      showToast(`Loaded preset: ${Core.PRESETS[key].label}`);
    }
    presetSelect.value = '';
  });

  btnValidate.addEventListener('click', () => {
    const compiled = getCompiledRuns();
    if (!compiled) return;
    const msg = `Valid YAML: ${compiled.runs.length} run(s), ${compiled.totalSteps} total step(s), ${compiled.refsCount} ref(s)` +
      (compiled.missingVars.length ? ` • ${compiled.missingVars.length} unset var(s)` : '');
    showToast(msg, compiled.missingVars.length ? 'err' : 'ok');
    appendLog(msg, compiled.missingVars.length ? 'warn' : 'success');
  });

  btnSaveYaml.addEventListener('click', () => {
    downloadTextFile('replay-scenario.yaml', yamlEditor.value, 'application/x-yaml;charset=utf-8');
    showToast('Saved replay-scenario.yaml');
  });

  btnLoadYaml.addEventListener('click', () => fileInput.click());
  fileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      yamlEditor.value = String(reader.result || '');
      stepCursor = 0;
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
      refreshScenarioDropdown();
    updateEditorGutter();
      showToast(`Opened ${file.name}`);
    };
    reader.readAsText(file);
    fileInput.value = '';
  });


  // v4.0.0: Export to Playwright (.spec.ts)
  btnExportPw?.addEventListener('click', () => {
    const parsed = Core.parseYamlDocument(yamlEditor.value, window.jsyaml);
    if (!parsed.ok) return showToast(parsed.error, 'err');
    const res = Core.exportToPlaywright(parsed, {
      scenarioName: scenarioSelect.value,
      runtimeVars,
      externalRefs
    });
    if (!res.ok) return showToast(res.error, 'err');
    downloadTextFile('replay-flow.spec.ts', res.code, 'text/typescript;charset=utf-8');
    showToast(`Exported ${res.stepCount} step(s) to replay-flow.spec.ts`);
  });

  // v4.0.0: Export Visual HTML Trace Report
  btnExportTrace?.addEventListener('click', () => {
    if (!lastRunTrace) return showToast('Run a scenario first to generate a Trace Report.', 'err');
    const traceWithShot = { ...lastRunTrace, failureScreenshot: lastFailureShotUrl || '' };
    const html = Core.buildTraceHtmlReport(traceWithShot);
    downloadTextFile(`replay-trace-${Date.now()}.html`, html, 'text/html;charset=utf-8');
    showToast('Downloaded Visual HTML Trace Report.');
  });

  // v4.0.0: Apply 1-Click Self-Healed Selector into YAML Editor
  btnApplyHeal?.addEventListener('click', () => {
    if (!lastHealSuggestion || !lastHealSuggestion.originalLocator || !lastHealSuggestion.healedCss) return;
    const { originalLocator, healedCss } = lastHealSuggestion;
    const escapedOrig = originalLocator.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const lineRe = new RegExp(`^([ \t]*-\s*)(?:CSS|Name|ID|XPath|Text)\s*:\s*["']?${escapedOrig}["']?.*$`, 'm');
    if (lineRe.test(yamlEditor.value)) {
      yamlEditor.value = yamlEditor.value.replace(lineRe, `$1CSS: ${JSON.stringify(healedCss)}`);
      yamlEditor.dispatchEvent(new Event('input', { bubbles: true }));
      healCard.classList.remove('visible');
      showToast(`Healed locator → CSS: ${healedCss}`);
      appendLog(`Applied healed locator in YAML: ${originalLocator} → CSS: ${healedCss}`, 'success');
    } else {
      showToast('Original locator line not found in YAML.', 'err');
    }
  });

  // v4.0.0: Save Schedule & Webhook
  btnToggleSched?.addEventListener('click', () => {
    if (!scheduleEnabled) {
      const compiled = getCompiledRuns();
      if (!compiled) return;
      const hasGo = compiled.runs[0]?.steps?.some((s) => s.type === 'go');
      if (!hasGo) {
        return showToast('Scheduled flows must include a "go:" URL step.', 'err');
      }
    }
    scheduleEnabled = !scheduleEnabled;
    const cfg = {
      enabled: scheduleEnabled,
      intervalMinutes: Number(schedInterval.value) || 60,
      yaml: yamlEditor.value,
      scenarioName: scenarioSelect.value,
      webhookUrl: (webhookInput.value || '').trim()
    };
    chrome.runtime.sendMessage({ type: 'SAVE_SCHEDULE', config: cfg }, () => {
      btnToggleSched.textContent = scheduleEnabled ? 'Disable' : 'Enable';
      btnToggleSched.classList.toggle('btn-danger', scheduleEnabled);
      showToast(scheduleEnabled ? `Scheduled every ${cfg.intervalMinutes} min.` : 'Schedule disabled.');
    });
  });

  // Batch Dataset Upload (CSV / JSON)
  btnLoadDataset.addEventListener('click', () => datasetInput.click());
  datasetInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = Core.parseDatasetInput(String(reader.result || ''), file.name);
      if (!res.ok) {
        showToast(res.error, 'err');
        return;
      }
      datasetRows = res.rows;
      datasetCols = res.columns;
      updateDatasetUI();
      showToast(`Loaded ${res.rows.length} batch row(s) from ${file.name}`);
      appendLog(`Batch dataset loaded: ${res.rows.length} rows (${res.columns.join(', ')}).`, 'success');
    };
    reader.readAsText(file);
    datasetInput.value = '';
  });

  btnClearDataset.addEventListener('click', () => {
    datasetRows = [];
    datasetCols = [];
    updateDatasetUI();
    showToast('Cleared batch dataset (single run mode).');
  });

  // Run All Steps (or Batch Loop)
  btnRun.addEventListener('click', async () => {
    await refreshActiveTab();
    const compiled = getCompiledRuns();
    if (!compiled) return;

    shotCard.classList.remove('visible');
    lastFailureShotUrl = '';
    isRunning = true;
    stepCursor = 0;
    updateStatusUI();
    progressWrap.classList.add('visible');
    progressStepLabel.textContent = 'Starting…';
    progressCounter.textContent = `0 / ${compiled.totalSteps}`;
    progressFill.style.width = '0%';
    flowBuilder?.clearStatuses?.();
    const activeTabBtn = document.querySelector('.tab-btn.active');
    if (activeTabBtn?.dataset?.tab !== 'flow') switchTab('console');

    chrome.runtime.sendMessage({
      type: 'START_AUTOMATION',
      runs: compiled.runs,
      tabId: activeTabId,
      continueOnRowError: Boolean(chkContinueRowErr?.checked),
      infiniteLoop: currentUiMode === 'dev' && datasetRows.length === 0 && parseInt(runRepeatInput?.value, 10) === 0,
      controls: getRunControls()
    });
  });

  // Step-by-Step Execution
  btnStep.addEventListener('click', async () => {
    await refreshActiveTab();
    const compiled = getCompiledRuns();
    if (!compiled) return;
    const steps = compiled.runs[0]?.steps || [];
    if (steps.length === 0) return;

    if (stepCursor >= steps.length) stepCursor = 0;
    if (stepCursor === 0) flowBuilder?.clearStatuses?.();
    const curIdx = stepCursor;
    const step = steps[curIdx];
    const stepStartedAt = Date.now();
    isRunning = true;
    updateStatusUI();
    progressWrap.classList.add('visible');
    progressStepLabel.textContent = `Step ${curIdx + 1}: ${step.type}`;
    progressCounter.textContent = `${curIdx + 1} / ${steps.length}`;
    progressFill.style.width = `${Math.round(((curIdx + 1) / steps.length) * 100)}%`;
    flowBuilder?.setStepStatus?.(curIdx, 'running');

    chrome.runtime.sendMessage(
      { type: 'RUN_SINGLE_STEP', action: step, tabId: activeTabId, resetSession: curIdx === 0, controls: getRunControls() },
      (res) => {
        isRunning = false;
        updateStatusUI();
        const dur = Date.now() - stepStartedAt;
        if (res?.ok) {
          flowBuilder?.setStepStatus?.(curIdx, 'passed', { durationMs: dur });
          stepCursor++;
          showToast(`Step ${stepCursor}/${steps.length} (${step.type}) passed.`);
        } else {
          flowBuilder?.setStepStatus?.(curIdx, 'failed', { durationMs: dur, error: res?.error });
          showToast(`Step ${curIdx + 1} failed: ${res?.error || 'error'}`, 'err');
          switchTab('console');
        }
      }
    );
  });

  btnResume?.addEventListener('click', () => {
    resumeCard?.classList.remove('visible');
    chrome.runtime.sendMessage({ type: 'RESUME_AUTOMATION' });
    showToast('Resumed automation.');
  });

  btnStop.addEventListener('click', () => {
    resumeCard?.classList.remove('visible');
    chrome.runtime.sendMessage({ type: 'STOP_AUTOMATION' });
  });

  // Smart Record Toggle
  btnRecord.addEventListener('click', async () => {
    await refreshActiveTab();
    if (!isRecording) {
      recordedEvents = [];
      recordStartUrl = activeTabUrl;
      chrome.runtime.sendMessage({ type: 'START_RECORDING', tabId: activeTabId }, (res) => {
        if (res?.status === 'recording') {
          isRecording = true;
          recordStartUrl = res.startUrl || activeTabUrl;
          updateStatusUI();
          showToast('Recording started (all frames) — interact with the page.');
        } else {
          showToast(res?.error || 'Could not start recorder on this tab.', 'err');
        }
      });
    } else {
      chrome.runtime.sendMessage({ type: 'STOP_RECORDING' }, () => {
        isRecording = false;
        updateStatusUI();
        if (recordedEvents.length > 0) {
          yamlEditor.value = Core.buildRecordedYaml(recordedEvents, recordStartUrl);
          chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
          refreshScenarioDropdown();
    updateEditorGutter();
          switchTab('flow');
          showToast(`Recorded ${recordedEvents.length} action(s) into Visual Flow.`);
        } else {
          showToast('Recording stopped (no actions captured).', 'err');
        }
      });
    }
  });

  // Re:Collector Smart Clipboard Bridge
  btnImportClip.addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      const detected = Core.detectClipboardPayload(text, window.jsyaml);
      if (detected.kind === 'empty') return showToast('Clipboard is empty.', 'err');
      if (detected.kind === 'scenario') return applyReCollectorPayload('scenario', detected.raw);
      if (detected.kind === 'aria_refs') return applyReCollectorPayload('aria_refs', detected.refs);
      if (detected.kind === 'picker_locator') return applyReCollectorPayload('picker_locator', detected.locators);
      showToast('Clipboard does not contain recognized YAML / Re:Collector data.', 'err');
    } catch (err) {
      showToast(`Clipboard read failed: ${err.message}`, 'err');
    }
  });

  // Live Locator Tester (Cross-Frame + Shadow DOM)
  btnTestLocator.addEventListener('click', async () => {
    await refreshActiveTab();
    const compiled = getCompiledRuns();
    if (!compiled) return;
    const steps = compiled.runs[0]?.steps || [];
    const ordered = [...steps.slice(stepCursor), ...steps.slice(0, stepCursor)];
    const candidate = ordered.find((s) => s.param && (Array.isArray(s.param.locators) || s.param.CSS || s.param.Name || s.param.ID || s.param.XPath));
    if (!candidate) return showToast('No locator step found in YAML to highlight.', 'err');
    const locs = Array.isArray(candidate.param.locators) ? candidate.param.locators : [candidate.param];
    chrome.runtime.sendMessage({ type: 'HIGHLIGHT_LOCATORS', locators: locs, frame: candidate.param.frame || null, tabId: activeTabId }, (res) => {
      if (res?.ok) {
        const frameTxt = res.frameId ? ` in iframe #${res.frameId}` : '';
        showToast(`Matched${frameTxt}: ${res.detail}`);
        appendLog(`Locator test matched ${res.detail}${frameTxt}`, 'success');
      } else {
        showToast(res?.error || 'Element not found on active tab.', 'err');
      }
    });
  });

  // Failure Screenshot Download
  btnDownloadShot.addEventListener('click', () => {
    if (!lastFailureShotUrl) return;
    const a = document.createElement('a');
    a.href = lastFailureShotUrl;
    a.download = `replay-failure-${Date.now()}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
  });

  // Console Actions
  btnCopyLogs.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(logEntries.join('\n'));
      showToast('Copied logs to clipboard.');
    } catch {
      showToast('Could not copy logs.', 'err');
    }
  });

  btnClearLogs.addEventListener('click', () => {
    logEntries = [];
    logBox.innerHTML = '';
    logCountEl.textContent = '0';
    shotCard.classList.remove('visible');
    lastFailureShotUrl = '';
  });

  // Data Export Actions
  btnExportJson.addEventListener('click', () => {
    if (extractedRows.length === 0) return showToast('No data to export.', 'err');
    downloadTextFile('replay-extracted.json', Core.formatExtractedJson(extractedRows), 'application/json;charset=utf-8');
    showToast(`Exported ${extractedRows.length} row(s) as JSON.`);
  });

  btnExportCsv.addEventListener('click', () => {
    if (extractedRows.length === 0) return showToast('No data to export.', 'err');
    downloadTextFile('replay-extracted.csv', Core.formatExtractedCsv(extractedRows), 'text/csv;charset=utf-8');
    showToast(`Exported ${extractedRows.length} row(s) as CSV.`);
  });

  btnClearData.addEventListener('click', () => {
    extractedRows = [];
    renderDataTable();
  });

  // Vars Actions
  btnAddVar.addEventListener('click', () => {
    let idx = Object.keys(runtimeVars).length + 1;
    let key = `VAR_${idx}`;
    while (Object.prototype.hasOwnProperty.call(runtimeVars, key)) {
      idx++;
      key = `VAR_${idx}`;
    }
    runtimeVars[key] = '';
    persistVars();
    renderVarsList();
  });

  btnSyncVars.addEventListener('click', syncVarsFromYaml);

  // --- Background Message Listener ---
  chrome.runtime?.onMessage?.addListener((msg) => {
    if (!msg || !msg.type) return;

    if (msg.type === 'LOG') {
      appendLog(msg.text, msg.level || 'info');
    } else if (msg.type === 'STEP_PROGRESS') {
      progressWrap.classList.add('visible');
      const rowPrefix = msg.totalRows > 1 ? `Row ${msg.rowIndex + 1}/${msg.totalRows} • ` : '';
      progressStepLabel.textContent = `${rowPrefix}Step ${msg.stepIndex + 1}: ${msg.actionType} (${msg.status})`;
      const current = msg.status === 'running' ? Math.min(msg.grandTotal, msg.globalIndex + 1) : Math.min(msg.grandTotal, msg.globalIndex);
      progressCounter.textContent = `${current} / ${msg.grandTotal}`;
      const pct = Math.round(((msg.globalIndex + (msg.status === 'running' ? 0.35 : 0)) / Math.max(1, msg.grandTotal)) * 100);
      progressFill.style.width = `${Math.min(100, pct)}%`;
      flowBuilder?.setStepStatus?.(msg.stepIndex, msg.status, {
        durationMs: msg.durationMs,
        healed: msg.healed,
        error: msg.error
      });
    } else if (msg.type === 'LOOP_PROGRESS') {
      flowBuilder?.setLoopProgress?.(msg.stepIndex, msg.current, msg.total);
      const totLbl = msg.total > 0 ? `${msg.current}/${msg.total}` : `#${msg.current}`;
      progressStepLabel.textContent = `${msg.loopType}: iteration ${totLbl}`;
    } else if (msg.type === 'EXTRACTED_DATA' && msg.row) {
      extractedRows.push(msg.row);
      renderDataTable();
    } else if (msg.type === 'PICKED_ELEMENT' && Array.isArray(msg.locators)) {
      if (typeof pendingPickCallback === 'function') {
        const cb = pendingPickCallback;
        pendingPickCallback = null;
        cb(msg.locators);
        showToast(`Picked <${msg.tag || 'element'}>!`);
      }
    } else if (msg.type === 'PAUSED_FOR_USER') {
      resumeText.textContent = msg.message || 'Complete manual step, then click Resume';
      resumeCard?.classList.add('visible');
      showToast('Paused — click Resume when ready.');
    } else if (msg.type === 'SELF_HEALED' && msg.healedCss) {
      lastHealSuggestion = msg;
      healText.textContent = `Healed: ${msg.originalLocator || 'locator'} → ${msg.healedCss}`;
      healCard.classList.add('visible');
    } else if (msg.type === 'RUN_TRACE' && msg.trace) {
      lastRunTrace = msg.trace;
    } else if (msg.type === 'FAILURE_SCREENSHOT' && msg.dataUrl) {
      lastFailureShotUrl = msg.dataUrl;
      shotImg.src = msg.dataUrl;
      shotTitle.textContent = `Failure @ Step ${msg.stepIndex + 1} [${msg.actionType}]`;
      shotCard.classList.add('visible');
    } else if (msg.type === 'EXTERNAL_HANDOFF' && msg.payload) {
      applyReCollectorPayload(msg.payload.payloadType, msg.payload.data);
      chrome.storage?.local?.remove?.(STORAGE_KEYS.HANDOFF);
    } else if (msg.type === 'AUTOMATION_DONE') {
      isRunning = false;
      resumeCard?.classList.remove('visible');
      updateStatusUI();
      if (msg.status === 'completed') {
        progressFill.style.width = '100%';
        progressStepLabel.textContent = 'Completed';
        showToast('Scenario completed successfully!');
      } else if (msg.status === 'completed_with_errors') {
        progressFill.style.width = '100%';
        progressStepLabel.textContent = `Done (${msg.passedRows} ok, ${msg.failedRows} err)`;
        showToast(`Batch done: ${msg.passedRows} passed, ${msg.failedRows} failed.`, 'err');
      } else if (msg.status === 'aborted') {
        progressStepLabel.textContent = 'Aborted';
        showToast('Automation aborted.', 'err');
      } else {
        progressStepLabel.textContent = 'Failed';
        showToast(msg.error || 'Automation failed.', 'err');
      }
    } else if (msg.type === 'RECORDED_EVENT' && msg.event) {
      recordedEvents.push(msg.event);
      appendLog(`Recorded [${msg.event.type}] ${msg.event.css || msg.event.key || ''}`, 'info');
    } else if (msg.type === 'RECORDING_STATE') {
      const wasRecording = isRecording;
      isRecording = Boolean(msg.isRecording);
      if (isRecording) {
        recordedEvents = [];
        recordStartUrl = msg.startUrl || activeTabUrl;
        showToast('Recording started (shortcut).');
      } else if (wasRecording) {
        if (recordedEvents.length > 0) {
          yamlEditor.value = Core.buildRecordedYaml(recordedEvents, recordStartUrl);
          chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
          refreshScenarioDropdown();
          updateEditorGutter();
          switchTab('flow');
          showToast(`Recorded ${recordedEvents.length} action(s) into Visual Flow.`);
        } else {
          showToast('Recording stopped (no actions captured).', 'err');
        }
      }
      updateStatusUI();
    }
  });

  chrome.tabs?.onActivated?.addListener(refreshActiveTab);
  chrome.tabs?.onUpdated?.addListener((tabId, info) => {
    if (tabId === activeTabId && (info.url || info.status === 'complete')) {
      refreshActiveTab();
    }
  });

  // --- Initialization ---
  async function init() {
    await refreshActiveTab();

    const stored = await new Promise((resolve) => {
      if (!chrome.storage?.local) return resolve({});
      chrome.storage.local.get(Object.values(STORAGE_KEYS), (res) => resolve(res || {}));
    });

    const initMode = stored[STORAGE_KEYS.MODE] || 'user';
    applyUiMode(initMode, false);
    btnModeUser?.addEventListener('click', () => applyUiMode('user'));
    btnModeDev?.addEventListener('click', () => applyUiMode('dev'));
    btnSpeedFast?.addEventListener('click', () => applyUserSpeedPreset('fast'));
    btnSpeedNormal?.addEventListener('click', () => applyUserSpeedPreset('normal'));
    btnSpeedCareful?.addEventListener('click', () => applyUserSpeedPreset('careful'));

    const initTheme = stored[STORAGE_KEYS.THEME] || 'dark';
    document.body.dataset.theme = initTheme;
    updateThemeIcon(initTheme);
    yamlEditor.value = stored[STORAGE_KEYS.YAML] || Core.PRESETS.recollector_bridge.yaml;
    runtimeVars = stored[STORAGE_KEYS.VARS] || {};
    externalRefs = stored[STORAGE_KEYS.REFS] || {};

    if (stored[STORAGE_KEYS.HANDOFF]) {
      const h = stored[STORAGE_KEYS.HANDOFF];
      applyReCollectorPayload(h.payloadType, h.data);
      chrome.storage?.local?.remove?.(STORAGE_KEYS.HANDOFF);
    }

    const stCtrl = stored[STORAGE_KEYS.CONTROLS] || {};
    applyRunControlsUI(stCtrl);
    if (stCtrl.stepDelayMs >= 500) {
      btnSpeedFast?.classList.remove('active'); btnSpeedCareful?.classList.add('active');
    } else if (stCtrl.stepDelayMs >= 150) {
      btnSpeedFast?.classList.remove('active'); btnSpeedNormal?.classList.add('active');
    }

    savedFlows = (stored[STORAGE_KEYS.LIBRARY] && typeof stored[STORAGE_KEYS.LIBRARY] === 'object') ? stored[STORAGE_KEYS.LIBRARY] : {};
    renderLibraryDropdown();

    if (flowCanvas && window.RePlayFlowBuilder) {
      flowBuilder = window.RePlayFlowBuilder.createFlowBuilder({
        container: flowCanvas,
        onYamlChange: (newYaml) => {
          pushUndoSnapshot(yamlEditor.value);
          syncingFromFlow = true;
          try {
            yamlEditor.value = newYaml;
            chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
            refreshScenarioDropdown();
            updateEditorGutter();
          } finally {
            syncingFromFlow = false;
          }
        },
        onTestLocator: async (locators, nth) => {
          await refreshActiveTab();
          chrome.runtime.sendMessage({ type: 'HIGHLIGHT_LOCATORS', locators, nth, tabId: activeTabId }, (res) => {
            if (res?.ok) showToast('Element highlighted on active page!');
            else showToast(res?.error || 'Element not found on active page.', 'err');
          });
        },
        onCountElements: async (locators, cb) => {
          await refreshActiveTab();
          chrome.runtime.sendMessage({ type: 'COUNT_ELEMENTS', locators, tabId: activeTabId }, (res) => {
            if (res?.ok) cb(res.count, null);
            else cb(0, res?.error || 'Count failed');
          });
        },
        onPickElement: async (cb) => {
          await refreshActiveTab();
          pendingPickCallback = cb;
          chrome.runtime.sendMessage({ type: 'START_ELEMENT_PICKER', tabId: activeTabId }, (res) => {
            if (res?.ok) showToast('Element Picker active — click any element (Esc to cancel).');
            else { pendingPickCallback = null; showToast(res?.error || 'Could not start element picker.', 'err'); }
          });
        },
        onRunFromHere: async (startIdx) => {
          if (isRunning) { showToast('Automation is already running.', 'err'); return; }
          await refreshActiveTab();
          const compiled = getCompiledRuns();
          if (!compiled) return;
          shotCard.classList.remove('visible');
          lastFailureShotUrl = '';
          isRunning = true;
          stepCursor = startIdx;
          updateStatusUI();
          flowBuilder?.clearStatuses?.();
          progressWrap.classList.add('visible');
          progressStepLabel.textContent = `Starting from Step ${startIdx + 1}…`;
          progressCounter.textContent = `${startIdx} / ${compiled.totalSteps}`;
          chrome.runtime.sendMessage({
            type: 'START_AUTOMATION',
            runs: compiled.runs,
            tabId: activeTabId,
            continueOnRowError: Boolean(chkContinueRowErr?.checked),
            infiniteLoop: false,
            controls: getRunControls(),
            startFromIndex: startIdx
          });
        },
        onNotify: (msg, level) => showToast(msg, level === 'error' ? 'err' : 'ok')
      });
    }

    btnPause?.addEventListener('click', () => {
      chrome.runtime.sendMessage({ type: 'PAUSE_AUTOMATION' });
      showToast('Pausing before next step…');
    });

    btnUndoFlow?.addEventListener('click', () => {
      if (undoStack.length === 0) return;
      redoStack.push(yamlEditor.value);
      yamlEditor.value = undoStack.pop();
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
      refreshScenarioDropdown();
      updateEditorGutter();
      syncFlowFromYaml();
      updateUndoRedoButtons();
    });

    btnRedoFlow?.addEventListener('click', () => {
      if (redoStack.length === 0) return;
      undoStack.push(yamlEditor.value);
      yamlEditor.value = redoStack.pop();
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
      refreshScenarioDropdown();
      updateEditorGutter();
      syncFlowFromYaml();
      updateUndoRedoButtons();
    });

    document.addEventListener('keydown', (e) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        if (undoStack.length > 0) { e.preventDefault(); btnUndoFlow?.click(); }
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey))) {
        if (redoStack.length > 0) { e.preventDefault(); btnRedoFlow?.click(); }
      }
    });

    function commitSaveToLibrary() {
      const clean = String(saveFlowNameInput?.value || '').trim().slice(0, 60);
      if (!clean) { showToast('Please enter a flow name.', 'err'); return; }
      savedFlows[clean] = yamlEditor.value;
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.LIBRARY]: savedFlows });
      renderLibraryDropdown(clean);
      saveFlowBar?.classList.add('hidden');
      showToast(`Saved "${clean}" to Flows Library.`);
    }

    btnSaveToLib?.addEventListener('click', () => {
      if (!saveFlowBar) return;
      const opening = saveFlowBar.classList.toggle('hidden') === false;
      if (opening && saveFlowNameInput) {
        const defName = flowLibrarySelect?.value || (scenarioSelect?.value && scenarioSelect.value !== '__ALL__' ? scenarioSelect.value : 'My Flow');
        saveFlowNameInput.value = defName;
        saveFlowNameInput.focus();
        saveFlowNameInput.select();
      }
    });
    btnConfirmSaveFlow?.addEventListener('click', commitSaveToLibrary);
    btnCancelSaveFlow?.addEventListener('click', () => saveFlowBar?.classList.add('hidden'));
    saveFlowNameInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); commitSaveToLibrary(); }
      else if (e.key === 'Escape') { e.preventDefault(); saveFlowBar?.classList.add('hidden'); }
    });

    flowLibrarySelect?.addEventListener('change', () => {
      const name = flowLibrarySelect.value;
      if (btnDeleteFromLib) btnDeleteFromLib.style.display = name ? '' : 'none';
      if (name && savedFlows[name]) {
        pushUndoSnapshot(yamlEditor.value);
        yamlEditor.value = savedFlows[name];
        stepCursor = 0;
        chrome.storage?.local?.set?.({ [STORAGE_KEYS.YAML]: yamlEditor.value });
        refreshScenarioDropdown();
        updateEditorGutter();
        syncFlowFromYaml();
        showToast(`Loaded "${name}".`);
      }
    });

    btnDeleteFromLib?.addEventListener('click', () => {
      const name = flowLibrarySelect?.value;
      if (!name || !savedFlows[name]) return;
      delete savedFlows[name];
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.LIBRARY]: savedFlows });
      renderLibraryDropdown('');
      showToast(`Deleted "${name}" from library.`);
    });

    applyA11yUI(stored[STORAGE_KEYS.A11Y], false);
    shortcutCfg = { ...DEFAULT_SHORTCUTS, ...(stored[STORAGE_KEYS.SHORTCUTS] || {}) };
    renderShortcutsList();

    btnToggleA11y?.addEventListener('click', () => {
      controlsDrawer?.classList.add('hidden');
      btnToggleControls?.setAttribute('aria-expanded', 'false');
      const open = a11yDrawer.classList.toggle('hidden') === false;
      btnToggleA11y.setAttribute('aria-expanded', open ? 'true' : 'false');
      if (!open) { capturingShortcutKey = null; renderShortcutsList(); }
    });
    btnScaleCompact?.addEventListener('click', () => applyA11yUI({ ...a11yCfg, fontScale: 'compact' }));
    btnScaleNormal?.addEventListener('click', () => applyA11yUI({ ...a11yCfg, fontScale: 'normal' }));
    btnScaleLarge?.addEventListener('click', () => applyA11yUI({ ...a11yCfg, fontScale: 'large' }));
    chkHighContrast?.addEventListener('change', () => applyA11yUI({ ...a11yCfg, highContrast: chkHighContrast.checked }));
    chkReducedMotion?.addEventListener('change', () => applyA11yUI({ ...a11yCfg, reducedMotion: chkReducedMotion.checked }));
    chkAlwaysCardActs?.addEventListener('change', () => applyA11yUI({ ...a11yCfg, alwaysShowActions: chkAlwaysCardActs.checked }));
    btnChromeShortcuts?.addEventListener('click', () => {
      chrome.tabs?.create?.({ url: 'chrome://extensions/shortcuts' });
    });
    btnResetA11y?.addEventListener('click', () => {
      applyA11yUI(DEFAULT_A11Y, true);
      shortcutCfg = { ...DEFAULT_SHORTCUTS };
      capturingShortcutKey = null;
      chrome.storage?.local?.set?.({ [STORAGE_KEYS.SHORTCUTS]: shortcutCfg });
      renderShortcutsList();
      showToast('Accessibility & shortcuts reset to defaults.');
    });

    btnToggleControls?.addEventListener('click', () => {
      a11yDrawer?.classList.add('hidden');
      btnToggleA11y?.setAttribute('aria-expanded', 'false');
      const open = controlsDrawer.classList.toggle('hidden') === false;
      btnToggleControls.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    [ctrlStepDelay, ctrlJitter, ctrlInteractionMode, ctrlTypingDelay, ctrlScrollBehavior, ctrlOnError].forEach((el) => {
      el?.addEventListener('change', saveRunControls);
    });
    btnResetControls?.addEventListener('click', () => {
      applyRunControlsUI({ stepDelayMs: 0, jitterPct: 0, interactionMode: 'auto', typingDelayMs: 0, scrollBehavior: 'instant', onError: 'stop' });
      saveRunControls();
      showToast('Execution controls reset to defaults.');
    });
    btnFlowExpandAll?.addEventListener('click', () => switchTab('editor'));
    btnFlowExportPw?.addEventListener('click', () => btnExportPw?.click());
    scenarioSelect?.addEventListener('change', () => syncFlowFromYaml());

    refreshScenarioDropdown();
    updateEditorGutter();
    syncFlowFromYaml();
    renderVarsList();
    renderDataTable();
    updateDatasetUI();

    chrome.runtime?.sendMessage?.({ type: 'GET_SCHEDULE' }, (res) => {
      if (res?.schedule) {
        scheduleEnabled = Boolean(res.schedule.enabled);
        if (res.schedule.intervalMinutes) schedInterval.value = String(res.schedule.intervalMinutes);
        if (res.schedule.webhookUrl) webhookInput.value = res.schedule.webhookUrl;
        btnToggleSched.textContent = scheduleEnabled ? 'Disable' : 'Enable';
        btnToggleSched.classList.toggle('btn-danger', scheduleEnabled);
      }
      if (Array.isArray(res?.history)) {
        historyBadge.textContent = `${res.history.length} run${res.history.length === 1 ? '' : 's'}`;
        if (res.history[0] && !lastRunTrace) lastRunTrace = res.history[0];
      }
    });

    chrome.runtime?.sendMessage?.({ type: 'GET_STATE' }, (state) => {
      if (state) {
        isRunning = Boolean(state.isRunning);
        isRecording = Boolean(state.isRecording);
        updateStatusUI();
      }
    });
  }

  init();
})();
