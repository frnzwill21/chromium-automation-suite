/**
 * Re:Play v5.5.2 — Interactive Visual Flow Builder (Two-Way Sync with Taurus YAML)
 * MV3 CSP-safe (zero inline handlers, pure DOM APIs), supports nested loops/branches,
 * drag-and-drop reordering, live step status highlighting, per-step timing/interaction
 * controls, and 1-click Smart Generalize to forEachElement.
 */
(function (root) {
  'use strict';

  const ACTION_META = {
    go:                 { label: 'Navigate',       cat: 'nav',    icon: 'nav', hasLoc: false, valKey: 'scalar', valLabel: 'URL', placeholder: 'https://example.com' },
    reload:             { label: 'Reload Page',    cat: 'nav',    icon: 'reload', hasLoc: false },
    goBack:             { label: 'Go Back',        cat: 'nav',    icon: 'back', hasLoc: false },
    click:              { label: 'Click',          cat: 'act',    icon: 'click', hasLoc: true,  hasMode: true },
    type:               { label: 'Type Text',      cat: 'act',    icon: 'type', hasLoc: true,  valKey: 'text',   valLabel: 'Text to type', placeholder: 'Hello or ${VAR}', hasTyping: true },
    clear:              { label: 'Clear Field',    cat: 'act',    icon: 'clear', hasLoc: true },
    select:             { label: 'Select Option',  cat: 'act',    icon: 'select', hasLoc: true,  valKey: 'value',  valLabel: 'Option value or label', placeholder: '5' },
    check:              { label: 'Check Box',      cat: 'act',    icon: 'check', hasLoc: true },
    uncheck:            { label: 'Uncheck Box',    cat: 'act',    icon: 'uncheck', hasLoc: true },
    hover:              { label: 'Hover',          cat: 'act',    icon: 'crosshair', hasLoc: true },
    scrollTo:           { label: 'Scroll To',      cat: 'act',    icon: 'scroll', hasLoc: true },
    dragAndDrop:        { label: 'Drag & Drop',    cat: 'act',    icon: 'drag', hasLoc: false },
    pressKey:           { label: 'Press Key',      cat: 'act',    icon: 'key', hasLoc: false, valKey: 'key',    valLabel: 'Key name', placeholder: 'Enter / Escape / Tab' },
    pauseFor:           { label: 'Wait / Delay',   cat: 'wait',   icon: 'clock', hasLoc: false, valKey: 'scalar', valLabel: 'Duration', placeholder: '500ms or 2s' },
    waitFor:            { label: 'Wait Exists',    cat: 'wait',   icon: 'hourglass', hasLoc: true,  valKey: 'timeout', valLabel: 'Timeout', placeholder: '10s' },
    waitForVisible:     { label: 'Wait Visible',   cat: 'wait',   icon: 'eye', hasLoc: true,  valKey: 'timeout', valLabel: 'Timeout', placeholder: '10s' },
    waitForHidden:      { label: 'Wait Hidden',    cat: 'wait',   icon: 'eyeOff', hasLoc: true,  valKey: 'timeout', valLabel: 'Timeout', placeholder: '10s' },
    waitForNetworkIdle: { label: 'Network Idle',   cat: 'wait',   icon: 'activity', hasLoc: false, valKey: 'quietMs', valLabel: 'Quiet ms', placeholder: '500ms' },
    pauseForUser:       { label: 'Manual Pause',   cat: 'wait',   icon: 'hand', hasLoc: false, valKey: 'scalar', valLabel: 'Prompt message', placeholder: 'Complete CAPTCHA / 2FA then click Resume' },
    forEachElement:     { label: 'Loop Elements',  cat: 'loop',   icon: 'layers', hasLoc: true,  isLoop: true, valKey: 'maxItems', valLabel: 'Max items (0=all)', placeholder: '200' },
    repeat:             { label: 'Repeat N×',      cat: 'loop',   icon: 'repeat', hasLoc: false, isLoop: true, valKey: 'times',    valLabel: 'Times (0 or infinite = ∞)', placeholder: '3' },
    whileVisible:       { label: 'While Visible',  cat: 'loop',   icon: 'infinity', hasLoc: true,  isLoop: true, valKey: 'maxIterations', valLabel: 'Max iterations (0=∞)', placeholder: '15' },
    forEach:            { label: 'For Each List',  cat: 'loop',   icon: 'list', hasLoc: false, isLoop: true, valKey: 'as',       valLabel: 'Variable name', placeholder: 'item' },
    ifVisible:          { label: 'If Visible',     cat: 'branch', icon: 'gitBranch', hasLoc: true,  isBranch: true },
    ifExists:           { label: 'If Exists',      cat: 'branch', icon: 'gitBranch', hasLoc: true,  isBranch: true },
    ifText:             { label: 'If Text Matches',cat: 'branch', icon: 'gitBranch', hasLoc: true,  isBranch: true, valKey: 'contains', valLabel: 'Contains text', placeholder: 'Approved' },
    ifValue:            { label: 'If Value Matches',cat:'branch', icon: 'gitBranch', hasLoc: true,  isBranch: true, valKey: 'equals',   valLabel: 'Expected value (or leave empty w/ isEmpty)', placeholder: '5' },
    extractText:        { label: 'Extract Text',   cat: 'data',   icon: 'download', hasLoc: true,  valKey: 'saveAs', valLabel: 'Save as key', placeholder: 'title' },
    storeVar:           { label: 'Store Variable', cat: 'data',   icon: 'variable', hasLoc: false, valKey: 'value',  valLabel: 'Value', placeholder: 'value' },
    assertText:         { label: 'Assert Text',    cat: 'data',   icon: 'checkCircle', hasLoc: true,  valKey: 'text',   valLabel: 'Expected text', placeholder: 'Success' },
    assertVisible:      { label: 'Assert Visible', cat: 'data',   icon: 'checkCircle', hasLoc: true },
    assertUrl:          { label: 'Assert URL',     cat: 'data',   icon: 'checkCircle', hasLoc: false, valKey: 'scalar', valLabel: 'Expected URL substring', placeholder: '/dashboard' },
    highlight:          { label: 'Highlight',      cat: 'act',    icon: 'sparkles', hasLoc: true }
  };

  const QUICK_STEP_TEMPLATES = {
    click:          () => ({ click: { locators: [{ CSS: 'button.submit' }] } }),
    type:           () => ({ type: { locators: [{ CSS: 'input[type="text"]' }], text: 'Hello' } }),
    select:         () => ({ select: { locators: [{ CSS: 'select' }], value: '1' } }),
    pauseFor:       () => ({ pauseFor: '500ms' }),
    waitForVisible: () => ({ waitForVisible: { locators: [{ CSS: '.loaded' }], timeout: '10s' } }),
    forEachElement: () => ({
      forEachElement: {
        locators: [{ CSS: 'button.item' }],
        actions: [{ click: { locators: [{ CSS: 'button.item' }], nth: '${loop_index}' } }, { pauseFor: '200ms' }]
      }
    }),
    repeat:         () => ({ repeat: { times: 3, actions: [{ click: { locators: [{ CSS: 'button.next' }] } }, { pauseFor: '300ms' }] } }),
    ifVisible:      () => ({ ifVisible: { locators: [{ CSS: '.modal' }], then: [{ pressKey: 'Escape' }] } }),
    ifText:         () => ({ ifText: { locators: [{ CSS: '.status' }], contains: 'Pending', then: [{ click: { locators: [{ CSS: 'button.approve' }] } }] } }),
    ifValue:        () => ({ ifValue: { locators: [{ CSS: 'select' }], isEmpty: true, then: [{ select: { locators: [{ CSS: 'select' }], value: '5' } }] } }),
    extractText:    () => ({ extractText: { locators: [{ CSS: 'h1' }], saveAs: 'heading' } }),
    pauseForUser:   () => ({ pauseForUser: 'Finish manual action, then click Resume' }),
    go:             () => ({ go: 'https://example.com' })
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function mkIcon(name, size = 12) {
    if (root.RePlayIcons && typeof root.RePlayIcons.createIcon === 'function') {
      return root.RePlayIcons.createIcon(name, size);
    }
    return el('span', 'rp-svg-icon', '');
  }

  function getActionEntry(rawAction) {
    if (typeof rawAction === 'string') return { type: rawAction, param: null };
    if (!rawAction || typeof rawAction !== 'object') return null;
    const keys = Object.keys(rawAction);
    if (keys.length === 0) return null;
    const type = keys[0];
    return { type, param: rawAction[type] };
  }

  function getPrimaryLocator(param) {
    if (!param) return { kind: 'CSS', value: '' };
    if (typeof param === 'string') return { kind: 'CSS', value: param };
    if (Array.isArray(param.locators) && param.locators.length > 0 && param.locators[0] && typeof param.locators[0] === 'object') {
      const first = param.locators[0];
      const kind = Object.keys(first)[0] || 'CSS';
      return { kind, value: String(first[kind] ?? '') };
    }
    if (param.ref) return { kind: 'ref', value: String(param.ref) };
    return { kind: 'CSS', value: '' };
  }

  function summarizeStep(type, param) {
    const meta = ACTION_META[type] || { label: type, cat: 'act', icon: 'click' };
    if (type === 'go') return String(typeof param === 'string' ? param : (param?.url || ''));
    if (type === 'pauseFor') return String(typeof param === 'object' ? (param?.duration || '500ms') : (param || '500ms'));
    if (type === 'pauseForUser') return String(typeof param === 'object' ? (param?.message || 'Manual checkpoint') : (param || 'Manual checkpoint'));
    if (type === 'pressKey') return String(typeof param === 'object' ? (param?.key || 'Enter') : (param || 'Enter'));
    if (type === 'repeat') {
      const t = param?.times ?? param?.count ?? 1;
      return `${(t === 0 || String(t).toLowerCase() === 'infinite') ? '∞' : t + '×'} (${(param?.actions || []).length} steps)`;
    }
    if (type === 'forEach') return `as $${param?.as || 'item'} (${(param?.items || []).length} items)`;
    if (type === 'forEachElement') {
      const loc = getPrimaryLocator(param);
      return `${loc.value || '(no selector)'} · ${(param?.actions || []).length} steps`;
    }
    if (type === 'whileVisible') {
      const loc = getPrimaryLocator(param);
      return `${loc.value || '(no selector)'}`;
    }
    if (type === 'storeVar') return `${param?.name || 'var'} = "${param?.value ?? ''}"`;
    if (type === 'assertUrl') return String(typeof param === 'string' ? param : (param?.contains || param?.url || ''));
    const loc = getPrimaryLocator(param);
    if (type === 'type') return `"${String(param?.text ?? param?.value ?? '').slice(0, 28)}" → ${loc.value}`;
    if (type === 'select') return `"${String(param?.value ?? param?.option ?? '')}" → ${loc.value}`;
    if (type === 'extractText') return `${param?.saveAs || param?.key || 'value'} ← ${loc.value}`;
    return loc.value || meta.label;
  }

  function createFlowBuilder({ container, onYamlChange, onTestLocator, onPickElement, onCountElements, onRunFromHere, onNotify }) {
    let currentDoc = null;
    let currentScenarioName = null;
    let currentReqIdx = 0;
    let implicitUrlOffset = 0;
    let expandedKeys = new Set();
    let stepStatuses = new Map(); // top-level stepIndex -> { status, durationMs, healed, error }
    let dragSourcePath = null;

    function getTargetActionsList(doc, scenarioFilter) {
      if (!doc || typeof doc !== 'object') return null;
      if (doc.scenarios && typeof doc.scenarios === 'object') {
        const names = Object.keys(doc.scenarios);
        if (names.length === 0) return null;
        const chosen = (scenarioFilter && scenarioFilter !== '__ALL__' && doc.scenarios[scenarioFilter])
          ? scenarioFilter
          : names[0];
        currentScenarioName = chosen;
        const sc = doc.scenarios[chosen];
        if (sc && Array.isArray(sc.requests) && sc.requests.length > 0) {
          currentReqIdx = 0;
          implicitUrlOffset = sc.requests[0].url ? 1 : 0;
          if (!Array.isArray(sc.requests[0].actions)) sc.requests[0].actions = [];
          return sc.requests[0].actions;
        }
      }
      if (Array.isArray(doc.actions)) { implicitUrlOffset = 0; return doc.actions; }
      return null;
    }

    function commitDoc() {
      if (!currentDoc || !root.jsyaml) return;
      try {
        const yamlStr = root.jsyaml.dump(currentDoc, {
          indent: 2,
          lineWidth: 140,
          noRefs: true,
          quotingType: '"'
        });
        if (typeof onYamlChange === 'function') onYamlChange(yamlStr);
      } catch (err) {
        if (typeof onNotify === 'function') onNotify(`YAML sync error: ${err.message}`, 'error');
      }
    }

    function ensureObjectParam(list, idx, type) {
      if (typeof list[idx] === 'string' || !list[idx] || typeof list[idx] !== 'object') {
        list[idx] = { [type]: {} };
      }
      const cur = list[idx][type];
      if (cur && typeof cur === 'object' && !Array.isArray(cur)) return cur;
      const obj = {};
      if (type === 'go') obj.url = String(cur || '');
      else if (type === 'pauseFor') obj.duration = String(cur || '500ms');
      else if (type === 'pressKey') obj.key = String(cur || 'Enter');
      else if (type === 'pauseForUser') obj.message = String(cur || 'Paused for user');
      else if (type === 'assertUrl') obj.contains = String(cur || '');
      else if (typeof cur === 'string' && cur.trim()) obj.locators = [{ CSS: cur.trim() }];
      list[idx][type] = obj;
      return obj;
    }

    function renderList(list, parentPath, depth = 0) {
      const wrap = el('div', depth === 0 ? 'flow-list' : 'flow-sublist');

      list.forEach((rawAction, idx) => {
        const entry = getActionEntry(rawAction);
        if (!entry) return;
        const { type, param } = entry;
        const meta = ACTION_META[type] || { label: type, cat: 'act', icon: 'click', hasLoc: true };
        const pathKey = parentPath ? `${parentPath}.${idx}` : `${idx}`;
        const isExpanded = expandedKeys.has(pathKey);
        const isDisabled = Boolean(param && typeof param === 'object' && param.disabled);
        const hasBp = Boolean(param && typeof param === 'object' && param.breakpoint);
        const liveStatus = depth === 0 ? stepStatuses.get(idx) : null;

        const card = el('div', `flow-card cat-${meta.cat}${isExpanded ? ' expanded' : ''}${isDisabled ? ' is-disabled' : ''}${hasBp ? ' has-breakpoint' : ''}${liveStatus ? ` status-${liveStatus.status}` : ''}`);
        card.dataset.path = pathKey;
        card.draggable = true;

        // Drag-and-drop reorder within same list
        card.addEventListener('dragstart', (e) => {
          e.stopPropagation();
          dragSourcePath = { list, idx };
          card.classList.add('dragging');
          if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
        });
        card.addEventListener('dragend', () => {
          card.classList.remove('dragging');
          dragSourcePath = null;
        });
        card.addEventListener('dragover', (e) => {
          if (!dragSourcePath || dragSourcePath.list !== list || dragSourcePath.idx === idx) return;
          e.preventDefault();
          e.stopPropagation();
          card.classList.add('drag-over');
        });
        card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
        card.addEventListener('drop', (e) => {
          e.preventDefault();
          e.stopPropagation();
          card.classList.remove('drag-over');
          if (!dragSourcePath || dragSourcePath.list !== list || dragSourcePath.idx === idx) return;
          const [moved] = list.splice(dragSourcePath.idx, 1);
          list.splice(idx, 0, moved);
          commitDoc();
          rerender();
        });

        // Card Header (clickable to expand/collapse)
        const head = el('div', 'flow-card-head');
        const left = el('div', 'flow-card-left');
        const stepBadge = el('button', `flow-num${hasBp ? ' bp-active' : ''}`, hasBp ? '' : `${idx + 1}`);
        stepBadge.type = 'button';
        stepBadge.title = hasBp ? 'Remove Breakpoint' : 'Click to toggle Breakpoint (pause before this step)';
        stepBadge.addEventListener('click', (e) => {
          e.stopPropagation();
          const obj = ensureObjectParam(list, idx, type);
          obj.breakpoint = !obj.breakpoint;
          if (!obj.breakpoint) delete obj.breakpoint;
          commitDoc(); rerender();
        });
        const iconSpan = el('span', `flow-icon cat-${meta.cat}`);
        iconSpan.appendChild(mkIcon(meta.icon, 13));
        const info = el('div', 'flow-info');
        const titleRow = el('div', 'flow-title-row');
        titleRow.appendChild(el('span', 'flow-action-name', meta.label));

        // Micro control chips
        if (param && typeof param === 'object') {
          if (param.nth !== undefined && param.nth !== null && String(param.nth).trim() !== '') {
            titleRow.appendChild(el('span', 'flow-chip chip-nth', `#${param.nth}`));
          }
          if (param.delayBefore || param.delayAfter) {
            titleRow.appendChild(el('span', 'flow-chip chip-delay', `${param.delayBefore || 0}/${param.delayAfter || 0}ms`));
          }
          if (param.interactionMode && param.interactionMode !== 'auto') {
            titleRow.appendChild(el('span', 'flow-chip chip-mode', param.interactionMode));
          }
          if (param.typingDelay > 0) {
            titleRow.appendChild(el('span', 'flow-chip chip-delay', `${param.typingDelay}ms/ch`));
          }
          if (param.delayBetween) {
            titleRow.appendChild(el('span', 'flow-chip chip-delay', `gap ${param.delayBetween}`));
          }
          if (param.retry > 0) {
            titleRow.appendChild(el('span', 'flow-chip', `retry ${param.retry}`));
          }
          if (param.scope || param.scoped) {
            titleRow.appendChild(el('span', 'flow-chip chip-scope', 'SCOPED'));
          }
          if (param.skipIfFilled) {
            titleRow.appendChild(el('span', 'flow-chip chip-delay', 'SKIP-FILLED'));
          }
          if (hasBp) {
            titleRow.appendChild(el('span', 'flow-chip chip-bp', 'BP'));
          }
          if (isDisabled) {
            titleRow.appendChild(el('span', 'flow-chip chip-off', 'OFF'));
          }
        }
        if (liveStatus) {
          const stTxt = liveStatus.status === 'running'
            ? 'Running'
            : liveStatus.status === 'passed'
              ? `${liveStatus.durationMs ?? 0}ms${liveStatus.healed ? ' healed' : ''}`
              : liveStatus.status === 'skipped'
                ? 'Skipped'
                : 'Failed';
          titleRow.appendChild(el('span', `flow-chip chip-live-${liveStatus.status}`, stTxt));
        }

        info.appendChild(titleRow);
        info.appendChild(el('div', 'flow-summary', summarizeStep(type, param)));
        left.append(stepBadge, iconSpan, info);

        // Quick action buttons
        const acts = el('div', 'flow-card-acts');
        const mkAct = (iconName, title, fn, cls = '') => {
          const b = el('button', `flow-mini-btn ${cls}`.trim());
          b.type = 'button';
          b.title = title;
          b.setAttribute('aria-label', title);
          b.appendChild(mkIcon(iconName, 11));
          b.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
          return b;
        };
        if (depth === 0 && typeof onRunFromHere === 'function') {
          acts.appendChild(mkAct('play', 'Run workflow starting from this step', () => {
            onRunFromHere(idx + implicitUrlOffset);
          }, 'run-from dev-only'));
        }
        if (idx > 0) {
          acts.appendChild(mkAct('chevronUp', 'Move up', () => {
            const tmp = list[idx - 1]; list[idx - 1] = list[idx]; list[idx] = tmp;
            commitDoc(); rerender();
          }));
        }
        if (idx < list.length - 1) {
          acts.appendChild(mkAct('chevronDown', 'Move down', () => {
            const tmp = list[idx + 1]; list[idx + 1] = list[idx]; list[idx] = tmp;
            commitDoc(); rerender();
          }));
        }
        acts.appendChild(mkAct(isDisabled ? 'checkMark' : 'skip', isDisabled ? 'Enable step' : 'Skip/disable step', () => {
          const obj = ensureObjectParam(list, idx, type);
          obj.disabled = !obj.disabled;
          if (!obj.disabled) delete obj.disabled;
          commitDoc(); rerender();
        }));
        acts.appendChild(mkAct('copy', 'Duplicate step', () => {
          list.splice(idx + 1, 0, JSON.parse(JSON.stringify(rawAction)));
          commitDoc(); rerender();
        }));
        acts.appendChild(mkAct('close', 'Delete step', () => {
          list.splice(idx, 1);
          expandedKeys.delete(pathKey);
          commitDoc(); rerender();
        }, 'danger'));

        head.append(left, acts);
        head.tabIndex = 0;
        head.setAttribute('role', 'button');
        head.setAttribute('aria-expanded', String(isExpanded));
        const toggleCard = () => {
          if (expandedKeys.has(pathKey)) expandedKeys.delete(pathKey);
          else expandedKeys.add(pathKey);
          rerender();
        };
        head.addEventListener('click', toggleCard);
        head.addEventListener('keydown', (e) => {
          if (e.target !== head) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleCard();
          }
        });
        card.appendChild(head);

        // Expandable Full-Control Inline Inspector
        if (isExpanded) {
          const insp = el('div', 'flow-inspector');

          // 1. Locator Row (if action targets an element)
          if (meta.hasLoc) {
            const loc = getPrimaryLocator(param);
            const locRow = el('div', 'insp-row');
            const kindSel = el('select', 'insp-select dev-only');
            ['CSS', 'Name', 'ID', 'XPath', 'Text', 'ref'].forEach((k) => {
              const opt = el('option', '', k);
              opt.value = k;
              if (loc.kind === k) opt.selected = true;
              kindSel.appendChild(opt);
            });
            const locInput = el('input', 'insp-input');
            locInput.type = 'text';
            locInput.value = loc.value;
            locInput.placeholder = 'Selector (e.g. button.save or select[name$=".impact"])';

            const updateLoc = () => {
              const obj = ensureObjectParam(list, idx, type);
              const k = kindSel.value;
              const v = locInput.value.trim();
              if (k === 'ref') {
                obj.ref = v;
                delete obj.locators;
              } else {
                delete obj.ref;
                if (!Array.isArray(obj.locators) || obj.locators.length === 0) obj.locators = [{ [k]: v }];
                else obj.locators[0] = { [k]: v };
              }
              commitDoc();
              // Update summary live without collapsing focus
              const sumEl = card.querySelector('.flow-summary');
              if (sumEl) sumEl.textContent = summarizeStep(type, list[idx][type]);
            };
            kindSel.addEventListener('change', updateLoc);
            locInput.addEventListener('change', updateLoc);

            const btnTest = el('button', 'btn btn-sm');
            btnTest.appendChild(mkIcon('target', 12));
            btnTest.type = 'button';
            btnTest.title = 'Highlight target element on active tab';
            btnTest.addEventListener('click', () => {
              if (typeof onTestLocator === 'function') {
                const k = kindSel.value;
                const v = locInput.value.trim();
                const nthVal = (param && typeof param === 'object') ? (param.nth ?? param.index ?? null) : null;
                if (k !== 'ref' && v) onTestLocator([{ [k]: v }], nthVal);
              }
            });

            const btnPick = el('button', 'btn btn-sm btn-bridge');
            btnPick.appendChild(mkIcon('crosshair', 12));
            btnPick.type = 'button';
            btnPick.title = 'Pick element directly from active page (Esc to cancel)';
            btnPick.addEventListener('click', () => {
              if (typeof onPickElement === 'function') {
                onPickElement((pickedLocs) => {
                  if (!Array.isArray(pickedLocs) || pickedLocs.length === 0) return;
                  const obj = ensureObjectParam(list, idx, type);
                  delete obj.ref;
                  obj.locators = pickedLocs;
                  commitDoc();
                  rerender();
                });
              }
            });
            locRow.append(kindSel, locInput, btnPick, btnTest);
            insp.appendChild(locRow);

            // Smart Generalize Banner (when single-row locator pattern detected)
            if (root.ReplayCore?.generalizeLocator && loc.kind !== 'ref' && loc.value && !meta.isLoop) {
              const gen = root.ReplayCore.generalizeLocator({ [loc.kind]: loc.value });
              if (gen && gen.changed) {
                const genKey = Object.keys(gen).find((k) => k !== 'changed' && k !== 'reason');
                const genVal = gen[genKey];
                const genBar = el('div', 'insp-gen-bar');
                genBar.appendChild(el('span', 'insp-gen-text', `Pattern detected (${gen.reason}) → ${genVal}`));
                const btnGen = el('button', 'btn btn-sm btn-bridge');
                btnGen.append(mkIcon('zap', 11), el('span', '', 'Loop All'));
                btnGen.type = 'button';
                btnGen.title = 'Wrap this step in forEachElement to run across all matching rows';
                btnGen.addEventListener('click', () => {
                  const clonedStep = JSON.parse(JSON.stringify(rawAction));
                  const innerObj = (clonedStep[type] && typeof clonedStep[type] === 'object') ? clonedStep[type] : {};
                  innerObj.locators = [{ [genKey]: genVal }];
                  innerObj.nth = '${loop_index}';
                  clonedStep[type] = innerObj;
                  list[idx] = {
                    forEachElement: {
                      locators: [{ [genKey]: genVal }],
                      actions: [clonedStep, { pauseFor: '150ms' }]
                    }
                  };
                  commitDoc();
                  rerender();
                  if (typeof onNotify === 'function') onNotify(`Converted to forEachElement (${genVal})`, 'success');
                });
                genBar.appendChild(btnGen);
                insp.appendChild(genBar);
              }
            }
          }

          // 2. Primary Value Row (text / select value / url / duration / times / maxItems / key)
          if (meta.valKey) {
            const valRow = el('div', 'insp-field');
            valRow.appendChild(el('label', 'insp-label', meta.valLabel || 'Value'));
            const valInp = el('input', 'insp-input');
            valInp.type = 'text';
            valInp.placeholder = meta.placeholder || '';
            if (meta.valKey === 'scalar') {
              valInp.value = typeof param === 'object' && param !== null
                ? String(param.url ?? param.duration ?? param.message ?? param.contains ?? '')
                : String(param ?? '');
            } else {
              valInp.value = (param && typeof param === 'object' && param[meta.valKey] !== undefined)
                ? String(param[meta.valKey])
                : (typeof param === 'string' ? param : '');
            }
            valInp.addEventListener('change', () => {
              const v = valInp.value;
              if (meta.valKey === 'scalar' && (typeof list[idx][type] !== 'object' || list[idx][type] === null)) {
                list[idx][type] = v;
              } else {
                const obj = ensureObjectParam(list, idx, type);
                const targetField = meta.valKey === 'scalar'
                  ? (type === 'go' ? 'url' : type === 'pauseFor' ? 'duration' : type === 'pauseForUser' ? 'message' : 'contains')
                  : meta.valKey;
                if ((targetField === 'times' || targetField === 'maxItems' || targetField === 'maxIterations') && /^\d+$/.test(v.trim())) {
                  obj[targetField] = Number(v.trim());
                } else {
                  obj[targetField] = v;
                }
              }
              commitDoc();
              const sumEl = card.querySelector('.flow-summary');
              if (sumEl) sumEl.textContent = summarizeStep(type, list[idx][type]);
            });
            valRow.appendChild(valInp);
            insp.appendChild(valRow);
          }

          // 2b. Interactive Loop Studio Controls (Quick Pills, Live Count, Tag List Editor)
          if (meta.isLoop) {
            const loopCtrl = el('div', 'loop-interactive-box');

            if (type === 'repeat') {
              const curT = (param && typeof param === 'object') ? (param.times ?? 1) : 1;
              const isInf = curT === 0 || String(curT).toLowerCase() === 'infinite';
              const row = el('div', 'loop-pill-row');
              row.appendChild(el('span', 'insp-label', 'Quick Repeat:'));
              [[3, '3×'], [5, '5×'], [10, '10×'], [25, '25×'], [0, '∞']].forEach(([val, lbl]) => {
                const b = el('button', `loop-qpill${(val === 0 ? isInf : Number(curT) === val) ? ' active' : ''}`, lbl);
                b.type = 'button';
                b.addEventListener('click', () => {
                  const obj = ensureObjectParam(list, idx, type);
                  obj.times = val === 0 ? 'infinite' : val;
                  commitDoc(); rerender();
                });
                row.appendChild(b);
              });
              loopCtrl.appendChild(row);
            }

            if (type === 'whileVisible') {
              const curM = (param && typeof param === 'object') ? (param.maxIterations ?? 15) : 15;
              const isInf = curM === 0 || String(curM).toLowerCase() === 'infinite';
              const row = el('div', 'loop-pill-row');
              row.appendChild(el('span', 'insp-label', 'Max Runs:'));
              [[10, '10'], [25, '25'], [50, '50'], [0, '∞']].forEach(([val, lbl]) => {
                const b = el('button', `loop-qpill${(val === 0 ? isInf : Number(curM) === val) ? ' active' : ''}`, lbl);
                b.type = 'button';
                b.addEventListener('click', () => {
                  const obj = ensureObjectParam(list, idx, type);
                  obj.maxIterations = val;
                  commitDoc(); rerender();
                });
                row.appendChild(b);
              });
              loopCtrl.appendChild(row);
            }

            if (type === 'forEachElement') {
              const row = el('div', 'loop-pill-row');
              const btnCount = el('button', 'btn btn-sm btn-bridge');
              btnCount.type = 'button';
              btnCount.append(mkIcon('target', 11), el('span', '', 'Count on Page'));
              const countBadge = el('span', 'loop-count-result', '');
              btnCount.addEventListener('click', () => {
                if (typeof onCountElements !== 'function') return;
                const loc = getPrimaryLocator(list[idx][type]);
                if (!loc.value || loc.kind === 'ref') { countBadge.textContent = 'Set selector first'; return; }
                countBadge.textContent = 'Counting…';
                onCountElements([{ [loc.kind]: loc.value }], (cnt, err) => {
                  if (err) { countBadge.textContent = err; countBadge.className = 'loop-count-result is-zero'; }
                  else {
                    countBadge.textContent = `Matched ${cnt}`;
                    countBadge.className = `loop-count-result ${cnt > 0 ? 'is-ok' : 'is-zero'}`;
                  }
                });
              });
              row.append(btnCount, countBadge);
              loopCtrl.appendChild(row);

              const maxRow = el('div', 'loop-pill-row');
              maxRow.appendChild(el('span', 'insp-label', 'Limit:'));
              const curMax = (param && typeof param === 'object' && param.maxItems !== undefined) ? Number(param.maxItems) : 200;
              [[0, 'All'], [5, '5'], [10, '10'], [50, '50']].forEach(([val, lbl]) => {
                const b = el('button', `loop-qpill${curMax === val ? ' active' : ''}`, lbl);
                b.type = 'button';
                b.addEventListener('click', () => {
                  const obj = ensureObjectParam(list, idx, type);
                  obj.maxItems = val;
                  commitDoc(); rerender();
                });
                maxRow.appendChild(b);
              });
              loopCtrl.appendChild(maxRow);
            }

            if (type === 'forEach') {
              const obj = ensureObjectParam(list, idx, type);
              if (!Array.isArray(obj.items)) obj.items = [];
              const tagWrap = el('div', 'loop-tags-wrap');
              obj.items.forEach((itemVal, tIdx) => {
                const chip = el('span', 'loop-item-chip');
                chip.appendChild(el('span', '', String(itemVal)));
                const rm = el('button', 'loop-item-rm', '×');
                rm.type = 'button';
                rm.title = 'Remove item';
                rm.addEventListener('click', () => {
                  obj.items.splice(tIdx, 1);
                  commitDoc(); rerender();
                });
                chip.appendChild(rm);
                tagWrap.appendChild(chip);
              });
              loopCtrl.appendChild(tagWrap);

              const addRow = el('div', 'insp-row');
              const addInp = el('input', 'insp-input');
              addInp.type = 'text';
              addInp.placeholder = 'Add item value (press Enter)…';
              const addBtn = el('button', 'btn btn-sm btn-primary', 'Add');
              addBtn.type = 'button';
              const doAdd = () => {
                const v = addInp.value.trim();
                if (!v) return;
                obj.items.push(v);
                commitDoc(); rerender();
              };
              addBtn.addEventListener('click', doAdd);
              addInp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } });
              addRow.append(addInp, addBtn);
              loopCtrl.appendChild(addRow);
            }

            // Delay between iterations for ALL loop types
            const gapRow = el('div', 'insp-field');
            gapRow.appendChild(el('label', 'insp-label', 'Delay between iterations (ms)'));
            const gapInp = el('input', 'insp-input');
            gapInp.type = 'text';
            gapInp.value = (param && typeof param === 'object' && param.delayBetween) ? String(param.delayBetween) : '';
            gapInp.placeholder = '0 (e.g. 250ms)';
            gapInp.addEventListener('change', () => {
              const obj = ensureObjectParam(list, idx, type);
              const v = gapInp.value.trim();
              if (!v || v === '0') delete obj.delayBetween;
              else obj.delayBetween = /^\d+$/.test(v) ? `${v}ms` : v;
              commitDoc(); rerender();
            });
            gapRow.appendChild(gapInp);
            loopCtrl.appendChild(gapRow);

            insp.appendChild(loopCtrl);
          }

          // 3. Full Control Grid (Element Index nth, Delays, Interaction Mode, Typing Speed, Scroll, Retry)
          const grid = el('div', 'insp-grid');

          const addGridInput = (labelText, curVal, placeholder, onApply, extraCls = '') => {
            const box = el('div', `insp-field ${extraCls}`.trim());
            box.appendChild(el('label', 'insp-label', labelText));
            const inp = el('input', 'insp-input');
            inp.type = 'text';
            inp.value = curVal ?? '';
            inp.placeholder = placeholder;
            inp.addEventListener('change', () => { onApply(inp.value.trim()); commitDoc(); rerender(); });
            box.appendChild(inp);
            grid.appendChild(box);
          };

          const addGridSelect = (labelText, curVal, options, onApply, extraCls = '') => {
            const box = el('div', `insp-field ${extraCls}`.trim());
            box.appendChild(el('label', 'insp-label', labelText));
            const sel = el('select', 'insp-select');
            options.forEach(([val, lbl]) => {
              const o = el('option', '', lbl);
              o.value = val;
              if (String(curVal || '') === val) o.selected = true;
              sel.appendChild(o);
            });
            sel.addEventListener('change', () => { onApply(sel.value); commitDoc(); rerender(); });
            box.appendChild(sel);
            grid.appendChild(box);
          };

          if (meta.hasLoc && !meta.isLoop) {
            addGridInput('Element # (nth)', (param && typeof param === 'object') ? (param.nth ?? param.index ?? '') : '', '1, last, ${loop_index}', (v) => {
              const obj = ensureObjectParam(list, idx, type);
              delete obj.index;
              if (!v) delete obj.nth;
              else obj.nth = /^\d+$/.test(v) ? Number(v) : v;
            });
          }

          addGridInput('Delay Before (ms)', (param && typeof param === 'object') ? (param.delayBefore ?? '') : '', '0', (v) => {
            const obj = ensureObjectParam(list, idx, type);
            if (!v || v === '0') delete obj.delayBefore;
            else obj.delayBefore = /^\d+$/.test(v) ? `${v}ms` : v;
          });

          addGridInput('Delay After (ms)', (param && typeof param === 'object') ? (param.delayAfter ?? '') : '', '0', (v) => {
            const obj = ensureObjectParam(list, idx, type);
            if (!v || v === '0') delete obj.delayAfter;
            else obj.delayAfter = /^\d+$/.test(v) ? `${v}ms` : v;
          });

          if (meta.hasMode) {
            addGridSelect('Click Mode', (param && typeof param === 'object') ? (param.interactionMode || '') : '', [
              ['', 'Global Default'],
              ['auto', 'Smart Auto (Radix)'],
              ['native', 'Native Click'],
              ['js', 'JS Event Direct'],
              ['dblclick', 'Double Click']
            ], (v) => {
              const obj = ensureObjectParam(list, idx, type);
              if (!v) delete obj.interactionMode;
              else obj.interactionMode = v;
            }, 'dev-only');
          }

          if (meta.hasTyping) {
            addGridInput('Typing (ms/ch)', (param && typeof param === 'object') ? (param.typingDelay ?? '') : '', '0 = instant', (v) => {
              const obj = ensureObjectParam(list, idx, type);
              const n = Number(v);
              if (!v || !Number.isFinite(n) || n <= 0) delete obj.typingDelay;
              else obj.typingDelay = Math.min(500, Math.floor(n));
            });
          }

          if (meta.hasLoc) {
            addGridSelect('Scroll Mode', (param && typeof param === 'object') ? (param.scrollBehavior || '') : '', [
              ['', 'Global Default'],
              ['instant', 'Instant Center'],
              ['smooth', 'Smooth Scroll'],
              ['none', 'No Scroll']
            ], (v) => {
              const obj = ensureObjectParam(list, idx, type);
              if (!v) delete obj.scrollBehavior;
              else obj.scrollBehavior = v;
            }, 'dev-only');
          }

          addGridInput('Auto-Retry', (param && typeof param === 'object') ? (param.retry ?? '') : '', '0–5', (v) => {
            const obj = ensureObjectParam(list, idx, type);
            const n = Number(v);
            if (!v || !Number.isFinite(n) || n <= 0) delete obj.retry;
            else obj.retry = Math.min(5, Math.floor(n));
          }, 'dev-only');

          insp.appendChild(grid);

          // 4. Boolean toggles row
          const toggles = el('div', 'insp-toggles');
          const mkCheck = (labelText, checked, onToggle) => {
            const lbl = el('label', 'insp-check');
            const cb = el('input');
            cb.type = 'checkbox';
            cb.checked = Boolean(checked);
            cb.addEventListener('change', () => { onToggle(cb.checked); commitDoc(); rerender(); });
            lbl.append(cb, el('span', '', labelText));
            return lbl;
          };
          toggles.appendChild(mkCheck('Continue on Error', Boolean(param && typeof param === 'object' && param.continueOnError), (v) => {
            const obj = ensureObjectParam(list, idx, type);
            if (v) obj.continueOnError = true; else delete obj.continueOnError;
          }));
          if (type === 'forEachElement') {
            toggles.appendChild(mkCheck('Scoped Container (within each row)', Boolean(param && typeof param === 'object' && (param.scope || param.scoped)), (v) => {
              const obj = ensureObjectParam(list, idx, type);
              delete obj.scoped;
              if (v) obj.scope = true; else delete obj.scope;
            }));
          }
          if (type === 'type' || type === 'select') {
            toggles.appendChild(mkCheck('Skip if already filled', Boolean(param && typeof param === 'object' && param.skipIfFilled), (v) => {
              const obj = ensureObjectParam(list, idx, type);
              if (v) obj.skipIfFilled = true; else delete obj.skipIfFilled;
            }));
          }
          if (type === 'ifValue') {
            toggles.appendChild(mkCheck('Match when empty (isEmpty)', Boolean(param && typeof param === 'object' && param.isEmpty), (v) => {
              const obj = ensureObjectParam(list, idx, type);
              if (v) { obj.isEmpty = true; delete obj.isFilled; } else delete obj.isEmpty;
            }));
          }
          toggles.appendChild(mkCheck('Skip Step (Disabled)', isDisabled, (v) => {
            const obj = ensureObjectParam(list, idx, type);
            if (v) obj.disabled = true; else delete obj.disabled;
          }));
          insp.appendChild(toggles);

          card.appendChild(insp);
        }

        // Nested child container for Loops & Branches
        if (meta.isLoop && param && typeof param === 'object') {
          if (!Array.isArray(param.actions)) param.actions = [];
          const nested = el('div', 'flow-nested');
          nested.appendChild(renderList(param.actions, `${pathKey}.actions`, depth + 1));
          const childBar = el('div', 'flow-child-palette');
          [['click', 'click', '+ Click'], ['type', 'type', '+ Type'], ['select', 'select', '+ Select'], ['pauseFor', 'clock', '+ Delay'], ['ifValue', 'gitBranch', '+ If Value']].forEach(([tplKey, iconName, lbl]) => {
            const b = el('button', 'flow-add-child');
            b.type = 'button';
            b.append(mkIcon(iconName, 10), el('span', '', lbl));
            b.addEventListener('click', () => {
              param.actions.push(QUICK_STEP_TEMPLATES[tplKey]());
              commitDoc(); rerender();
            });
            childBar.appendChild(b);
          });
          nested.appendChild(childBar);
          card.appendChild(nested);
        } else if (meta.isBranch && param && typeof param === 'object') {
          if (!Array.isArray(param.then)) param.then = [];
          const nested = el('div', 'flow-nested');
          nested.appendChild(el('div', 'flow-branch-tag', 'THEN'));
          nested.appendChild(renderList(param.then, `${pathKey}.then`, depth + 1));
          if (Array.isArray(param.else) && param.else.length > 0) {
            nested.appendChild(el('div', 'flow-branch-tag else-tag', 'ELSE'));
            nested.appendChild(renderList(param.else, `${pathKey}.else`, depth + 1));
          }
          card.appendChild(nested);
        }

        wrap.appendChild(card);
      });

      return wrap;
    }

    let lastScenarioFilter = '__ALL__';

    function rerender() {
      container.innerHTML = '';
      const list = getTargetActionsList(currentDoc, lastScenarioFilter);
      if (!list) {
        const empty = el('div', 'flow-empty');
        empty.appendChild(el('div', 'flow-empty-title', 'No visual flow loaded'));
        empty.appendChild(el('div', 'flow-empty-sub', 'Record a flow, pick a preset, or add your first step below.'));
        container.appendChild(empty);
        return;
      }

      if (list.length === 0) {
        const empty = el('div', 'flow-empty');
        empty.appendChild(el('div', 'flow-empty-title', 'Empty scenario'));
        empty.appendChild(el('div', 'flow-empty-sub', 'Click any step chip below to build your automation visually.'));
        container.appendChild(empty);
      } else {
        container.appendChild(renderList(list, '', 0));
      }

      // Quick-Add Palette at bottom of Flow Canvas
      const palette = el('div', 'flow-palette');
      palette.appendChild(el('div', 'flow-palette-label', '+ Quick Add Step'));
      const chips = el('div', 'flow-palette-chips');
      [
        ['click', 'click', 'Click'],
        ['type', 'type', 'Type'],
        ['select', 'select', 'Select'],
        ['pauseFor', 'clock', 'Delay'],
        ['waitForVisible', 'eye', 'Wait'],
        ['forEachElement', 'layers', 'Loop Elements'],
        ['repeat', 'repeat', 'Repeat'],
        ['ifVisible', 'gitBranch', 'If Visible'],
        ['ifText', 'gitBranch', 'If Text'],
        ['ifValue', 'gitBranch', 'If Value'],
        ['extractText', 'download', 'Extract'],
        ['pauseForUser', 'hand', 'Pause']
      ].forEach(([key, iconName, lbl]) => {
        const btn = el('button', 'flow-palette-btn');
        btn.append(mkIcon(iconName, 11), el('span', '', lbl));
        btn.type = 'button';
        btn.addEventListener('click', () => {
          list.push(QUICK_STEP_TEMPLATES[key]());
          expandedKeys.add(String(list.length - 1));
          commitDoc();
          rerender();
        });
        chips.appendChild(btn);
      });
      palette.appendChild(chips);
      container.appendChild(palette);
    }

    function loadFromYaml(yamlText, scenarioFilter = '__ALL__') {
      lastScenarioFilter = scenarioFilter;
      if (!root.jsyaml) return false;
      try {
        const doc = root.jsyaml.load(yamlText || '');
        if (!doc || typeof doc !== 'object') {
          currentDoc = null;
          rerender();
          return false;
        }
        currentDoc = doc;
        rerender();
        return true;
      } catch (err) {
        container.innerHTML = '';
        const errBox = el('div', 'flow-error-box');
        errBox.appendChild(el('div', 'flow-error-title', 'YAML syntax error — switch to YAML tab to fix'));
        errBox.appendChild(el('div', 'flow-error-msg', err.message));
        container.appendChild(errBox);
        return false;
      }
    }

    function setStepStatus(stepIdx, status, meta = {}) {
      const cardIdx = stepIdx - implicitUrlOffset;
      if (cardIdx < 0) return;
      stepStatuses.set(cardIdx, { status, ...meta });
      const card = container.querySelector(`.flow-list > .flow-card[data-path="${cardIdx}"]`);
      if (!card) return;
      card.classList.remove('status-running', 'status-passed', 'status-failed', 'status-skipped');
      card.classList.add(`status-${status}`);
      let chip = card.querySelector('.flow-title-row .chip-live-running, .flow-title-row .chip-live-passed, .flow-title-row .chip-live-failed, .flow-title-row .chip-live-skipped');
      if (!chip) {
        chip = el('span', 'flow-chip');
        const row = card.querySelector('.flow-title-row');
        if (row) row.appendChild(chip);
      }
      chip.className = `flow-chip chip-live-${status}`;
      chip.textContent = status === 'running'
        ? 'Running'
        : status === 'passed'
          ? `${meta.durationMs ?? 0}ms${meta.healed ? ' healed' : ''}`
          : status === 'skipped'
            ? 'Skipped'
            : 'Failed';
      if (status === 'running' && typeof card.scrollIntoView === 'function') {
        card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }

    function clearStatuses() {
      stepStatuses.clear();
      container.querySelectorAll('.flow-card').forEach((c) => {
        c.classList.remove('status-running', 'status-passed', 'status-failed', 'status-skipped');
      });
      container.querySelectorAll('[class*="chip-live-"]').forEach((c) => c.remove());
    }

    function setLoopProgress(stepIdx, current, total) {
      const cardIdx = stepIdx - implicitUrlOffset;
      if (cardIdx < 0) return;
      const card = container.querySelector(`.flow-list > .flow-card[data-path="${cardIdx}"]`);
      if (!card) return;
      let chip = card.querySelector('.flow-title-row .chip-live-loop');
      if (!chip) {
        chip = el('span', 'flow-chip chip-live-loop');
        const row = card.querySelector('.flow-title-row');
        if (row) row.appendChild(chip);
      }
      chip.textContent = total > 0 ? `Iter ${current}/${total}` : `Iter #${current}`;
    }

    return { loadFromYaml, setStepStatus, setLoopProgress, clearStatuses, rerender };
  }

  root.RePlayFlowBuilder = { createFlowBuilder, ACTION_META };
})(typeof self !== 'undefined' ? self : window);
