/**
 * Re:Play v5.5.1 — Pure Core Engine (Shared by Service Worker, Side Panel & Node Tests)
 * Supports Re:Collector v3.3.0 (Name/CSS/XPath, Captured Flows, ARIA Snapshot `refs:`),
 * Control Flow (`ifVisible`, `ifExists`, `continueOnError`, `storeVar`, `waitForNetworkIdle`),
 * Data-Driven CSV/JSON Batch Loops, and Auto-Retry metadata.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.RePlayCore = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const SUPPORTED_ACTIONS = new Set([
    'go',
    'reload',
    'goBack',
    'pauseFor',
    'waitFor',
    'waitForVisible',
    'waitForHidden',
    'waitForNetworkIdle',
    'click',
    'type',
    'clear',
    'select',
    'check',
    'uncheck',
    'hover',
    'scrollTo',
    'dragAndDrop',
    'pauseForUser',
    'pressKey',
    'assertText',
    'assertVisible',
    'assertUrl',
    'extractText',
    'storeVar',
    'ifExists',
    'ifVisible',
    'ifText',
    'ifValue',
    'repeat',
    'whileVisible',
    'forEach',
    'forEachElement',
    'highlight'
  ]);

  const SENSITIVE_FIELD_RE = /(pass(word|wd)?|pwd|secret|token|api[_-]?key|pin|cvv|otp)/i;
  const UNSTABLE_ID_RE = /^(?::r[0-9a-z]+:|radix-[^ ]+|headlessui-[^ ]+|mui-[0-9]+|ember[0-9]+|ng-[0-9]+|react-[0-9]+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9]{5,}|[a-z0-9_-]*[0-9a-f]{10,})$/i;

  function parseDurationMs(val, defaultMs = 1000) {
    if (typeof val === 'number' && Number.isFinite(val)) {
      return Math.max(0, Math.min(300000, Math.round(val)));
    }
    if (typeof val !== 'string') return defaultMs;
    const s = val.trim().toLowerCase();
    const m = s.match(/^(\d+(?:\.\d+)?)\s*(ms|s|m)?$/);
    if (!m) return defaultMs;
    const num = parseFloat(m[1]);
    const unit = m[2] || 'ms';
    let ms = num;
    if (unit === 's') ms = num * 1000;
    else if (unit === 'm') ms = num * 60000;
    return Math.max(0, Math.min(300000, Math.round(ms)));
  }

  function isSafeNavigableUrl(url) {
    if (typeof url !== 'string' || !url.trim()) return false;
    try {
      const parsed = new URL(url.trim());
      return parsed.protocol === 'http:' || parsed.protocol === 'https:';
    } catch {
      return false;
    }
  }

  function isUnstableId(id) {
    if (!id || typeof id !== 'string') return true;
    const trimmed = id.trim();
    if (!trimmed || trimmed.length > 64) return true;
    return UNSTABLE_ID_RE.test(trimmed);
  }

  function isSensitiveField(inputType, fieldName) {
    if (String(inputType || '').toLowerCase() === 'password') return true;
    if (fieldName && SENSITIVE_FIELD_RE.test(String(fieldName))) return true;
    return false;
  }

  function sanitizeRecordedValue(inputType, fieldName, value) {
    if (isSensitiveField(inputType, fieldName)) {
      const varName = String(inputType || '').toLowerCase() === 'password' ? 'PASSWORD' : 'SECRET_VALUE';
    
  return { value: `\${${varName}}`, masked: true, varName };
    }
  
  return { value: String(value ?? ''), masked: false, varName: null };
  }

  function resolveVariables(input, vars = {}, missingSet = new Set()) {
    if (typeof input === 'string') {
      return input.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (match, key) => {
        if (Object.prototype.hasOwnProperty.call(vars, key) && vars[key] !== undefined && vars[key] !== null) {
          return String(vars[key]);
        }
        missingSet.add(key);
        return match;
      });
    }
    if (Array.isArray(input)) {
      return input.map((item) => resolveVariables(item, vars, missingSet));
    }
    if (input && typeof input === 'object') {
      const out = {};
      for (const [k, v] of Object.entries(input)) {
        out[k] = resolveVariables(v, vars, missingSet);
      }
      return out;
    }
    return input;
  }

  function refEntryToLocators(entry) {
    if (!entry || typeof entry !== 'object') return [];
    const locators = [];
    if (entry.css) locators.push({ CSS: String(entry.css) });
    if (entry.xpath) locators.push({ XPath: String(entry.xpath) });
    if (entry.id) locators.push({ ID: String(entry.id) });
    if (entry.name && !entry.css && !entry.xpath) locators.push({ Text: String(entry.name) });
    return locators;
  }

  function resolveRefLocators(param, refs = {}) {
    if (!param || typeof param !== 'object') {
      if (typeof param === 'string' && refs && refs[param]) {
      
  return { locators: refEntryToLocators(refs[param]), _ref: param };
      }
      return param;
    }
    if (param.ref && refs && refs[param.ref]) {
      const resolved = refEntryToLocators(refs[param.ref]);
      const existing = Array.isArray(param.locators) ? param.locators : [];
      const clone = { ...param, locators: [...existing, ...resolved], _ref: param.ref, _refName: refs[param.ref]?.name || '' };
      delete clone.ref;
      return clone;
    }
    return param;
  }

  function parseYamlDocument(yamlText, jsyaml) {
    if (!yamlText || !String(yamlText).trim()) {
    
  return { ok: false, error: 'YAML editor is empty.' };
    }
    if (!jsyaml || typeof jsyaml.load !== 'function') {
    
  return { ok: false, error: 'js-yaml parser is not available.' };
    }
    let doc;
    try {
      doc = jsyaml.load(yamlText);
    } catch (e) {
    
  return { ok: false, error: `YAML syntax error: ${e.message}` };
    }
    if (!doc || typeof doc !== 'object') {
    
  return { ok: false, error: 'YAML root must be an object.' };
    }

    const globalVars = (doc.variables && typeof doc.variables === 'object' && !Array.isArray(doc.variables))
      ? { ...doc.variables }
      : {};

    const refs = (doc.refs && typeof doc.refs === 'object' && !Array.isArray(doc.refs))
      ? { ...doc.refs }
      : {};

    const scenarioNames = [];
    if (doc.scenarios && typeof doc.scenarios === 'object' && !Array.isArray(doc.scenarios)) {
      scenarioNames.push(...Object.keys(doc.scenarios));
    } else if (Array.isArray(doc.actions)) {
      scenarioNames.push('default');
    }

  
  return {
      ok: true,
      doc,
      variables: globalVars,
      refs,
      scenarioNames
    };
  }

  function clampRetry(val) {
    const n = Number(val);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.min(5, Math.floor(n));
  }

  function normalizeActions(parsedResult, options = {}) {
    if (!parsedResult || !parsedResult.ok) {
    
  return { ok: false, error: parsedResult?.error || 'Invalid parsed YAML.', steps: [], missingVars: [] };
    }

    const { doc, variables: globalVars = {}, refs: docRefs = {} } = parsedResult;
    const runtimeVars = { ...globalVars, ...(options.runtimeVars || {}) };
    const mergedRefs = { ...(options.externalRefs || {}), ...docRefs };
    const targetScenario = options.scenarioName || '__ALL__';
    const defaultRetry = clampRetry(doc.retry ?? options.defaultRetry ?? 0);
    const defaultContinue = Boolean(doc.continueOnError ?? options.continueOnError ?? false);
    const dynamicVarDefs = new Set();
    const missingSet = new Set();
    const steps = [];

    function compileSingleAction(raw, scenarioName, requestLabel, reqRetry, reqContinue, indexHolder) {
      if (!raw) return null;
      let type;
      let param;
      if (typeof raw === 'string') {
        type = raw;
        param = null;
      } else if (typeof raw === 'object' && !Array.isArray(raw)) {
        const keys = Object.keys(raw);
        if (keys.length === 0) return null;
        type = keys[0];
        param = raw[type];
      } else {
        return null;
      }

      // Track variables created dynamically by extractText / storeVar so we don't flag them as missing
      if (type === 'extractText' && param && typeof param === 'object') {
        const k = param.saveAs || param.key || param.name;
        if (k) dynamicVarDefs.add(String(k));
      } else if (type === 'storeVar' && param && typeof param === 'object' && param.name) {
        dynamicVarDefs.add(String(param.name));
      }

      param = resolveRefLocators(param, mergedRefs);

      // Handle native loop constructs: repeat, whileVisible, forEach
      if (type === 'repeat' && param && typeof param === 'object') {
        dynamicVarDefs.add('loop_index');
        const rawTimes = resolveVariables(param.times ?? param.count ?? 1, runtimeVars, missingSet);
        const isInfTimes = rawTimes === 0 || /^(0|inf|infinite|infinity|∞|forever)$/i.test(String(rawTimes).trim());
        const times = isInfTimes ? 0 : Math.max(1, Math.min(10000, Math.floor(Number(rawTimes)) || 1));
        const bodyRaw = Array.isArray(param.actions) ? param.actions : (Array.isArray(param.steps) ? param.steps : []);
        const bodySteps = bodyRaw
          .map((sub) => compileSingleAction(sub, scenarioName, requestLabel, reqRetry, reqContinue, indexHolder))
          .filter(Boolean);
        return {
          stepIndex: indexHolder.count++,
          type,
          param: { times, delayBetween: parseDurationMs(param.delayBetween, 0), actions: bodySteps },
          retry: 0,
          retryDelay: 500,
          continueOnError: Boolean(param.continueOnError ?? reqContinue),
          disabled: Boolean(param.disabled),
          breakpoint: Boolean(param.breakpoint),
          delayBefore: param.delayBefore !== undefined ? parseDurationMs(param.delayBefore, 0) : 0,
          delayAfter: param.delayAfter !== undefined ? parseDurationMs(param.delayAfter, 0) : 0,
          scenarioName,
          requestLabel
        };
      }

      if (type === 'whileVisible' && param && typeof param === 'object') {
        dynamicVarDefs.add('loop_index');
        const rawMax = param.maxIterations ?? param.max ?? 20;
        const isInfMax = rawMax === 0 || /^(0|inf|infinite|infinity|∞|forever)$/i.test(String(rawMax).trim());
        const maxIterations = isInfMax ? 0 : Math.max(1, Math.min(10000, Math.floor(Number(rawMax)) || 20));
        const bodyRaw = Array.isArray(param.actions) ? param.actions : (Array.isArray(param.steps) ? param.steps : []);
        const condParam = { ...param };
        delete condParam.actions;
        delete condParam.steps;
        const resolvedCond = resolveVariables(condParam, runtimeVars, missingSet);
        const bodySteps = bodyRaw
          .map((sub) => compileSingleAction(sub, scenarioName, requestLabel, reqRetry, reqContinue, indexHolder))
          .filter(Boolean);
        return {
          stepIndex: indexHolder.count++,
          type,
          param: { ...resolvedCond, maxIterations, delayBetween: parseDurationMs(param.delayBetween, 0), actions: bodySteps },
          retry: 0,
          retryDelay: 500,
          continueOnError: Boolean(param.continueOnError ?? reqContinue),
          disabled: Boolean(param.disabled),
          breakpoint: Boolean(param.breakpoint),
          delayBefore: param.delayBefore !== undefined ? parseDurationMs(param.delayBefore, 0) : 0,
          delayAfter: param.delayAfter !== undefined ? parseDurationMs(param.delayAfter, 0) : 0,
          scenarioName,
          requestLabel
        };
      }

      if (type === 'forEachElement' && param && typeof param === 'object') {
        dynamicVarDefs.add('loop_index');
        dynamicVarDefs.add('loop_count');
        const rawMax = param.maxItems ?? param.max ?? 200;
        const maxItems = rawMax === 0 ? 0 : Math.max(1, Math.min(2000, Math.floor(Number(rawMax)) || 200));
        const bodyRaw = Array.isArray(param.actions) ? param.actions : (Array.isArray(param.steps) ? param.steps : []);
        const condParam = { ...param };
        delete condParam.actions;
        delete condParam.steps;
        const resolvedCond = resolveVariables(condParam, runtimeVars, missingSet);
        const bodySteps = bodyRaw
          .map((sub) => compileSingleAction(sub, scenarioName, requestLabel, reqRetry, reqContinue, indexHolder))
          .filter(Boolean);
        return {
          stepIndex: indexHolder.count++,
          type,
          param: { ...resolvedCond, maxItems, scope: Boolean(param.scope ?? param.scoped), delayBetween: parseDurationMs(param.delayBetween, 0), actions: bodySteps },
          retry: 0,
          retryDelay: 500,
          continueOnError: Boolean(param.continueOnError ?? reqContinue),
          disabled: Boolean(param.disabled),
          breakpoint: Boolean(param.breakpoint),
          delayBefore: param.delayBefore !== undefined ? parseDurationMs(param.delayBefore, 0) : 0,
          delayAfter: param.delayAfter !== undefined ? parseDurationMs(param.delayAfter, 0) : 0,
          scenarioName,
          requestLabel
        };
      }

      if (type === 'forEach' && param && typeof param === 'object') {
        const rawAs = String(param.as || 'item').trim() || 'item';
        const asVar = (rawAs === '__proto__' || rawAs === 'constructor' || rawAs === 'prototype') ? 'item' : rawAs;
        dynamicVarDefs.add(asVar);
        dynamicVarDefs.add('loop_index');
        const rawItems = Array.isArray(param.items) ? param.items : [];
        const resolvedItems = resolveVariables(rawItems, runtimeVars, missingSet);
        const bodyRaw = Array.isArray(param.actions) ? param.actions : (Array.isArray(param.steps) ? param.steps : []);
        const bodySteps = bodyRaw
          .map((sub) => compileSingleAction(sub, scenarioName, requestLabel, reqRetry, reqContinue, indexHolder))
          .filter(Boolean);
        return {
          stepIndex: indexHolder.count++,
          type,
          param: { items: resolvedItems, as: asVar, delayBetween: parseDurationMs(param.delayBetween, 0), actions: bodySteps },
          retry: 0,
          retryDelay: 500,
          continueOnError: Boolean(param.continueOnError ?? reqContinue),
          disabled: Boolean(param.disabled),
          breakpoint: Boolean(param.breakpoint),
          delayBefore: param.delayBefore !== undefined ? parseDurationMs(param.delayBefore, 0) : 0,
          delayAfter: param.delayAfter !== undefined ? parseDurationMs(param.delayAfter, 0) : 0,
          scenarioName,
          requestLabel
        };
      }

      // Handle conditional branches (ifExists / ifVisible)
      if ((type === 'ifExists' || type === 'ifVisible' || type === 'ifText' || type === 'ifValue') && param && typeof param === 'object') {
        const thenRaw = Array.isArray(param.then) ? param.then : [];
        const elseRaw = Array.isArray(param.else) ? param.else : [];
        const condParam = { ...param };
        delete condParam.then;
        delete condParam.else;
        const resolvedCond = resolveVariables(condParam, runtimeVars, missingSet);
        const thenSteps = thenRaw
          .map((sub) => compileSingleAction(sub, scenarioName, requestLabel, reqRetry, reqContinue, indexHolder))
          .filter(Boolean);
        const elseSteps = elseRaw
          .map((sub) => compileSingleAction(sub, scenarioName, requestLabel, reqRetry, reqContinue, indexHolder))
          .filter(Boolean);
      
  return {
          stepIndex: indexHolder.count++,
          type,
          param: { ...resolvedCond, then: thenSteps, else: elseSteps },
          retry: 0,
          retryDelay: 500,
          continueOnError: Boolean(param.continueOnError ?? reqContinue),
          disabled: Boolean(param.disabled),
          breakpoint: Boolean(param.breakpoint),
          delayBefore: param.delayBefore !== undefined ? parseDurationMs(param.delayBefore, 0) : 0,
          delayAfter: param.delayAfter !== undefined ? parseDurationMs(param.delayAfter, 0) : 0,
          scenarioName,
          requestLabel
        };
      }

      param = resolveVariables(param, runtimeVars, missingSet);

      const stepRetry = (param && typeof param === 'object' && param.retry !== undefined)
        ? clampRetry(param.retry)
        : reqRetry;
      const retryDelay = (param && typeof param === 'object' && param.retryDelay !== undefined)
        ? parseDurationMs(param.retryDelay, 500)
        : 500;
      const continueOnError = (param && typeof param === 'object' && param.continueOnError !== undefined)
        ? Boolean(param.continueOnError)
        : reqContinue;

    
      const isObjParam = param && typeof param === 'object' && !Array.isArray(param);
      const disabled = isObjParam ? Boolean(param.disabled) : false;
      const breakpoint = isObjParam ? Boolean(param.breakpoint) : false;
      const skipIfFilled = isObjParam ? Boolean(param.skipIfFilled) : false;
      const delayBefore = isObjParam && param.delayBefore !== undefined ? parseDurationMs(param.delayBefore, 0) : 0;
      const delayAfter = isObjParam && param.delayAfter !== undefined ? parseDurationMs(param.delayAfter, 0) : 0;
      const interactionMode = isObjParam && typeof param.interactionMode === 'string' ? param.interactionMode.trim().toLowerCase() : '';
      const typingDelay = isObjParam && param.typingDelay !== undefined ? Math.max(0, Math.min(500, Math.floor(Number(param.typingDelay)) || 0)) : 0;
      const scrollBehavior = isObjParam && typeof param.scrollBehavior === 'string' ? param.scrollBehavior.trim().toLowerCase() : '';

      return {
        stepIndex: indexHolder.count++,
        type,
        param,
        retry: stepRetry,
        retryDelay,
        continueOnError,
        disabled,
        breakpoint,
        skipIfFilled,
        delayBefore,
        delayAfter,
        interactionMode,
        typingDelay,
        scrollBehavior,
        scenarioName,
        requestLabel
      };
    }

    const indexHolder = { count: 0 };

    function pushActionList(rawActions, scenarioName, requestLabel, reqRetry, reqContinue) {
      if (!Array.isArray(rawActions)) return;
      for (const raw of rawActions) {
        const compiled = compileSingleAction(raw, scenarioName, requestLabel, reqRetry, reqContinue, indexHolder);
        if (compiled) steps.push(compiled);
      }
    }

    if (doc.scenarios && typeof doc.scenarios === 'object') {
      const names = targetScenario === '__ALL__'
        ? Object.keys(doc.scenarios)
        : [targetScenario].filter((n) => Object.prototype.hasOwnProperty.call(doc.scenarios, n));

      for (const sName of names) {
        const sc = doc.scenarios[sName];
        if (!sc || typeof sc !== 'object') continue;
        if (sc.variables && typeof sc.variables === 'object') {
          Object.assign(runtimeVars, sc.variables, options.runtimeVars || {});
        }
        const scRetry = sc.retry !== undefined ? clampRetry(sc.retry) : defaultRetry;
        const scContinue = sc.continueOnError !== undefined ? Boolean(sc.continueOnError) : defaultContinue;
        const requests = Array.isArray(sc.requests) ? sc.requests : [];
        if (requests.length > 0) {
          for (let rIdx = 0; rIdx < requests.length; rIdx++) {
            const req = requests[rIdx];
            if (!req || typeof req !== 'object') continue;
            const reqLabel = req.label || `Request ${rIdx + 1}`;
            const reqActions = Array.isArray(req.actions) ? [...req.actions] : [];
            if (req.url && (!reqActions[0] || !Object.prototype.hasOwnProperty.call(reqActions[0], 'go'))) {
              reqActions.unshift({ go: req.url });
            }
            pushActionList(
              reqActions,
              sName,
              reqLabel,
              req.retry !== undefined ? clampRetry(req.retry) : scRetry,
              req.continueOnError !== undefined ? Boolean(req.continueOnError) : scContinue
            );
          }
        } else if (Array.isArray(sc.actions)) {
          pushActionList(sc.actions, sName, sName, scRetry, scContinue);
        }
      }
    } else if (Array.isArray(doc.actions)) {
      pushActionList(doc.actions, 'default', 'Main', defaultRetry, defaultContinue);
    }

    if (steps.length === 0) {
    
  return { ok: false, error: 'No executable actions found in YAML.', steps: [], missingVars: [] };
    }

    function collectUnknown(list, acc) {
      for (const s of list) {
        if (!SUPPORTED_ACTIONS.has(s.type)) acc.add(s.type);
        if (s.param && Array.isArray(s.param.then)) collectUnknown(s.param.then, acc);
        if (s.param && Array.isArray(s.param.else)) collectUnknown(s.param.else, acc);
        if (s.param && Array.isArray(s.param.actions)) collectUnknown(s.param.actions, acc);
      }
    }
    const unknownSet = new Set();
    collectUnknown(steps, unknownSet);

    // Exclude dynamically produced vars (from extractText / storeVar) from missingVars warning
    const trueMissing = [...missingSet].filter((v) => !dynamicVarDefs.has(v));

  
  return {
      ok: true,
      steps,
      missingVars: trueMissing,
      unknownActions: [...unknownSet],
      refsCount: Object.keys(mergedRefs).length
    };
  }

  // --- RFC-4180 CSV & JSON Batch Dataset Parser ---
  function parseDatasetCsv(csvText) {
    const text = String(csvText || '').replace(/^\uFEFF/, '');
    if (!text.trim()) return [];
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          row.push(field);
          field = '';
        } else if (ch === '\r') {
          if (text[i + 1] === '\n') i++;
          row.push(field);
          if (row.some((c) => c.trim() !== '')) rows.push(row);
          row = [];
          field = '';
        } else if (ch === '\n') {
          row.push(field);
          if (row.some((c) => c.trim() !== '')) rows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    row.push(field);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    if (rows.length < 2) return [];

    const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
    const rawHeaders = rows[0].map((h) => h.trim());
    const validCols = [];
    for (let c = 0; c < rawHeaders.length; c++) {
      if (rawHeaders[c] && !FORBIDDEN_KEYS.has(rawHeaders[c])) validCols.push({ idx: c, key: rawHeaders[c] });
    }
    if (validCols.length === 0) return [];

    const out = [];
    for (let r = 1; r < rows.length; r++) {
      const obj = Object.create(null);
      for (const col of validCols) {
        obj[col.key] = (rows[r][col.idx] ?? '').trim();
      }
      out.push(obj);
    }
    return out;
  }

  function parseDatasetInput(rawText, filename = '') {
    const text = String(rawText || '').trim();
    if (!text) return { ok: false, error: 'Dataset file is empty.', rows: [], columns: [] };
    const isJson = /\.json$/i.test(filename) || text.startsWith('[') || text.startsWith('{');
    if (isJson) {
      try {
        const parsed = JSON.parse(text);
        const arr = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.rows) ? parsed.rows : [parsed]);
        const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
        const rawValid = arr.filter((r) => r && typeof r === 'object' && !Array.isArray(r));
        if (rawValid.length === 0) return { ok: false, error: 'JSON dataset must contain an array of objects.', rows: [], columns: [] };
        const validRows = rawValid.map((r) => {
          const clean = Object.create(null);
          for (const [k, v] of Object.entries(r)) {
            if (!FORBIDDEN_KEYS.has(k)) clean[k] = v;
          }
          return clean;
        });
        const columns = [...new Set(validRows.flatMap((r) => Object.keys(r)))];
        if (columns.length === 0) return { ok: false, error: 'JSON dataset has no valid columns.', rows: [], columns: [] };
        return { ok: true, rows: validRows, columns };
      } catch (e) {
      
  return { ok: false, error: `Invalid JSON dataset: ${e.message}`, rows: [], columns: [] };
      }
    }
    const rows = parseDatasetCsv(text);
    if (rows.length === 0) {
    
  return { ok: false, error: 'CSV dataset must have a header row and at least 1 data row.', rows: [], columns: [] };
    }
  
  return { ok: true, rows, columns: Object.keys(rows[0]) };
  }

  function expandDatasetRuns(parsedResult, options = {}) {
    const dataset = Array.isArray(options.dataset) ? options.dataset : [];
    const repeatCount = Math.max(1, Math.min(100, Math.floor(Number(options.repeatCount) || 1)));
    if (dataset.length === 0) {
      const single = normalizeActions(parsedResult, options);
      if (!single.ok) return single;
      const runs = [];
      for (let rep = 0; rep < repeatCount; rep++) {
        runs.push({ rowIndex: rep, rowVars: { loop_index: String(rep + 1) }, steps: single.steps });
      }
      return {
        ok: true,
        runs,
        totalSteps: single.steps.length * repeatCount,
        missingVars: single.missingVars,
        unknownActions: single.unknownActions,
        refsCount: single.refsCount
      };
    }

    const runs = [];
    const allMissing = new Set();
    const allUnknown = new Set();
    let totalSteps = 0;
    let refsCount = 0;

    for (let i = 0; i < dataset.length; i++) {
      const rowVars = dataset[i] || {};
      const mergedVars = { ...(options.runtimeVars || {}), ...rowVars };
      const norm = normalizeActions(parsedResult, { ...options, runtimeVars: mergedVars });
      if (!norm.ok) return norm;
      norm.missingVars.forEach((v) => allMissing.add(v));
      norm.unknownActions.forEach((a) => allUnknown.add(a));
      refsCount = norm.refsCount;
      totalSteps += norm.steps.length;
      runs.push({ rowIndex: i, rowVars, steps: norm.steps });
    }

  
  return {
      ok: true,
      runs,
      totalSteps,
      missingVars: [...allMissing],
      unknownActions: [...allUnknown],
      refsCount
    };
  }

  function detectClipboardPayload(text, jsyaml) {
    const raw = String(text || '').trim();
    if (!raw) return { kind: 'empty' };
    try {
      const obj = jsyaml.load(raw);
      if (obj && typeof obj === 'object') {
        if (obj.scenarios || Array.isArray(obj.actions)) {
        
  return { kind: 'scenario', parsed: obj, raw };
        }
        if (obj.refs && typeof obj.refs === 'object' && Object.keys(obj.refs).length > 0) {
        
  return { kind: 'aria_refs', refs: obj.refs, count: Object.keys(obj.refs).length, raw };
        }
        if (Array.isArray(obj.locators) && obj.locators.length > 0) {
        
  return { kind: 'picker_locator', locators: obj.locators, raw };
        }
      }
    } catch {
      if (/^\s*locators\s*:/m.test(raw)) {
      
  return { kind: 'picker_locator_raw', raw };
      }
    }
  
  return { kind: 'unknown', raw };
  }

  function formatPickerSnippetAsAction(locators, actionType = 'click') {
    const lines = [`        - ${actionType}:`, '            locators:'];
    for (const loc of locators) {
      for (const [k, v] of Object.entries(loc)) {
        const escaped = String(v).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
        lines.push(`              - ${k}: "${escaped}"`);
      }
    }
    if (actionType === 'type') {
      lines.push('            text: "TODO"');
    }
    return lines.join('\n');
  }

  function escapeCsvCell(val) {
    let s = String(val ?? '');
    if (/^[=+\-@\t\r]/.test(s)) {
      s = `'${s}`;
    }
    if (/[",\r\n]/.test(s)) {
      return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
  }

  function formatExtractedCsv(rows) {
    const header = ['row', 'key', 'value', 'step', 'scenario', 'timestamp'];
    const lines = [header.join(',')];
    for (const r of rows || []) {
      lines.push([
        escapeCsvCell(r.row ?? 1),
        escapeCsvCell(r.key),
        escapeCsvCell(r.value),
        escapeCsvCell(r.step),
        escapeCsvCell(r.scenario || ''),
        escapeCsvCell(r.timestamp || '')
      ].join(','));
    }
    return lines.join('\n');
  }

  function formatExtractedJson(rows) {
    return JSON.stringify(rows || [], null, 2);
  }

  function buildRecordedYaml(events, startUrl, scenarioName = 'recorded_flow') {
    const varsUsed = new Set();
    const actionLines = [];

    if (startUrl && isSafeNavigableUrl(startUrl)) {
      actionLines.push(`        - go: ${JSON.stringify(startUrl)}`);
      actionLines.push('        - pauseFor: 500ms');
    }

    let prevWasTrigger = false;
    for (const ev of events || []) {
      if (ev.type === 'pressKey') {
        if (prevWasTrigger) actionLines.push('        - pauseFor: 300ms');
        actionLines.push(`        - pressKey: ${JSON.stringify(ev.key || 'Enter')}`);
        prevWasTrigger = false;
        continue;
      }
      if (ev.type === 'scrollTo') {
        actionLines.push(`        - scrollTo: ${Math.max(0, Math.round(Number(ev.y) || 0))}`);
        prevWasTrigger = false;
        continue;
      }
      if (ev.type === 'pauseForUser') {
        actionLines.push(`        - pauseForUser: ${JSON.stringify(ev.message || 'Complete manual step (file upload / CAPTCHA / 2FA), then click Resume')}`);
        prevWasTrigger = false;
        continue;
      }
      if (ev.type === 'dragAndDrop' && ev.source && ev.target) {
        actionLines.push('        - dragAndDrop:');
        actionLines.push('            source:');
        if (ev.source.css) actionLines.push(`              - CSS: ${JSON.stringify(ev.source.css)}`);
        if (ev.source.xpath) actionLines.push(`              - XPath: ${JSON.stringify(ev.source.xpath)}`);
        actionLines.push('            target:');
        if (ev.target.css) actionLines.push(`              - CSS: ${JSON.stringify(ev.target.css)}`);
        if (ev.target.xpath) actionLines.push(`              - XPath: ${JSON.stringify(ev.target.xpath)}`);
        prevWasTrigger = false;
        continue;
      }
      const locEntries = [];
      if (ev.name) locEntries.push(`              - Name: ${JSON.stringify(ev.name)}`);
      if (ev.css) locEntries.push(`              - CSS: ${JSON.stringify(ev.css)}`);
      if (ev.xpath) locEntries.push(`              - XPath: ${JSON.stringify(ev.xpath)}`);
      if (locEntries.length === 0) continue;

      if (prevWasTrigger || ev.inPopup) {
        actionLines.push('        - waitForVisible:');
        actionLines.push('            locators:');
        actionLines.push(...locEntries);
        actionLines.push('            timeout: 5000');
      }

      if (ev.type === 'hover') {
        actionLines.push('        - hover:');
        actionLines.push('            locators:');
        actionLines.push(...locEntries);
        prevWasTrigger = true;
        continue;
      }
      if (ev.type === 'click' || ev.type === 'check' || ev.type === 'uncheck') {
        actionLines.push(`        - ${ev.type}:`);
        actionLines.push('            locators:');
        actionLines.push(...locEntries);
        if (prevWasTrigger || ev.inPopup) {
          actionLines.push('            retry: 1');
        }
      } else if (ev.type === 'type') {
        const sanitized = sanitizeRecordedValue(ev.inputType, ev.name, ev.value);
        if (sanitized.masked && sanitized.varName) varsUsed.add(sanitized.varName);
        actionLines.push('        - type:');
        actionLines.push('            locators:');
        actionLines.push(...locEntries);
        actionLines.push(`            text: ${JSON.stringify(sanitized.value)}`);
      } else if (ev.type === 'select') {
        actionLines.push('        - select:');
        actionLines.push('            locators:');
        actionLines.push(...locEntries);
        actionLines.push(`            value: ${JSON.stringify(String(ev.value ?? ''))}`);
      }
      prevWasTrigger = Boolean(ev.type === 'click' && ev.isTrigger);
    }

    const lines = [];
    if (varsUsed.size > 0) {
      lines.push('variables:');
      for (const v of varsUsed) {
        lines.push(`  ${v}: "" # Fill in Vars tab before running`);
      }
      lines.push('');
    }
    lines.push('scenarios:');
    lines.push(`  ${scenarioName}:`);
    lines.push('    requests:');
    lines.push('      - label: Recorded Flow');
    lines.push('        actions:');
    lines.push(...actionLines);
    return lines.join('\n') + '\n';
  }

  const PRESETS = {
    recollector_bridge: {
      label: 'Re:Collector Bridge (Refs + Control Flow)',
      yaml: `variables:
  TARGET_URL: "https://example.com"

refs:
  e1:
    name: "More information"
    css: "a"
    xpath: "//a[1]"

scenarios:
  recollector_bridge_demo:
    requests:
      - label: Inspect with Conditional Flow
        actions:
          - go: "\${TARGET_URL}"
          - waitForNetworkIdle:
              quietMs: 400
              timeout: 5000
          - ifVisible:
              locators:
                - CSS: ".cookie-banner"
              then:
                - click:
                    locators: [{ CSS: ".cookie-accept" }]
                    continueOnError: true
          - extractText:
              locators:
                - CSS: "h1"
              saveAs: "page_heading"
          - assertText:
              locators:
                - CSS: "h1"
              expected: "\${page_heading}"
          - highlight:
              ref: "e1"
`
    },
    batch_scraper: {
      label: 'Batch CSV/JSON Data-Driven Loop',
      yaml: `variables:
  URL: "https://example.com"

# Upload a CSV with column "URL" in the Vars tab to loop automatically!
scenarios:
  batch_title_scraper:
    requests:
      - label: Extract Heading per Row
        actions:
          - go: "\${URL}"
          - waitForVisible:
              locators:
                - CSS: "h1"
              timeout: 6000
          - extractText:
              locators:
                - CSS: "h1"
              saveAs: "heading"
              retry: 1
`
    },
    form_login: {
      label: 'Secure Form Login (Vars + Retry)',
      yaml: `variables:
  LOGIN_URL: "https://the-internet.herokuapp.com/login"
  USERNAME: "tomsmith"
  PASSWORD: "SuperSecretPassword!"

scenarios:
  secure_login_flow:
    requests:
      - label: Authenticate
        actions:
          - go: "\${LOGIN_URL}"
          - waitForVisible:
              locators:
                - Name: "username"
                - CSS: "#username"
              timeout: 8000
          - type:
              locators:
                - Name: "username"
              text: "\${USERNAME}"
          - type:
              locators:
                - Name: "password"
              text: "\${PASSWORD}"
          - click:
              locators:
                - CSS: "button[type='submit']"
              retry: 2
          - waitForVisible:
              locators:
                - CSS: "#flash"
              timeout: 8000
          - assertText:
              locators:
                - CSS: "#flash"
              expected: "You logged into a secure area"
          - extractText:
              locators:
                - CSS: "#flash"
              saveAs: "flash_banner"
`
    },
    modal_harvest_replay: {
      label: 'SPA Modal & Keyboard Replay (Radix/Headless UI)',
      yaml: `scenarios:
  spa_modal_replay:
    requests:
      - label: Open, Read & Close Modal
        actions:
          - waitForVisible:
              locators:
                - CSS: "[role='button'], button"
              timeout: 5000
          - click:
              locators:
                - CSS: "button[aria-haspopup='dialog'], button[data-modal]"
              retry: 1
          - pauseFor: 350ms
          - extractText:
              locators:
                - CSS: "[role='dialog']"
              saveAs: "modal_content"
          - pressKey: "Escape"
          - waitForHidden:
              locators:
                - CSS: "[role='dialog']"
              timeout: 3000
`
    }
  };



  // --- v5.5.1: Export Re:Play YAML to Playwright (.spec.ts) ---
  function locatorToPlaywright(locators) {
    if (!Array.isArray(locators) || locators.length === 0) return "page.locator('body')";
    const first = locators[0];
    if (first.Name) return `page.locator('[name=${JSON.stringify(String(first.Name))}]')`;
    if (first.ID) return `page.locator(${JSON.stringify('#' + String(first.ID))})`;
    if (first.CSS) return `page.locator(${JSON.stringify(String(first.CSS))})`;
    if (first.XPath) return `page.locator(${JSON.stringify('xpath=' + String(first.XPath))})`;
    if (first.Text) return `page.getByText(${JSON.stringify(String(first.Text))})`;
    return "page.locator('body')";
  }

  const JS_RESERVED = new Set([
    'await','break','case','catch','class','const','continue','debugger','default','delete','do','else',
    'enum','export','extends','false','finally','for','function','if','implements','import','in','instanceof',
    'interface','let','new','null','package','private','protected','public','return','static','super','switch',
    'this','throw','true','try','typeof','var','void','while','with','yield','page','test','expect'
  ]);

  function allocatePwVar(rawName, usedVars, varMap) {
    const origKey = String(rawName || 'extracted');
    let base = origKey.replace(/[^A-Za-z0-9_$]/g, '_');
    if (!base || /^[0-9]/.test(base) || JS_RESERVED.has(base)) base = `var_${base}`;
    let candidate = base;
    let n = 2;
    while (usedVars.has(candidate)) {
      candidate = `${base}_${n++}`;
    }
    usedVars.add(candidate);
    if (varMap) varMap.set(origKey, candidate);
    return candidate;
  }

  function pwStringExpr(rawVal, varMap) {
    const s = String(rawVal ?? '');
    if (!varMap || varMap.size === 0 || !s.includes('${')) return JSON.stringify(s);
    let hasKnownRef = false;
    const escaped = s
      .replace(/\\/g, '\\\\')
      .replace(/`/g, '\\`')
      .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m, k) => {
        if (varMap.has(k)) {
          hasKnownRef = true;
          return `\${${varMap.get(k)}}`;
        }
        return `\\${m}`;
      });
    return hasKnownRef ? `\`${escaped}\`` : JSON.stringify(s);
  }

  function stepToPlaywrightLines(step, indent = '  ', usedVars = new Set(), varMap = new Map()) {
    const { type, param } = step;
    if (step?.disabled) {
      return [`${indent}// [disabled] ${type}`];
    }
    const locs = Array.isArray(param?.locators) ? param.locators : (typeof param === 'string' ? [{ CSS: param }] : []);
    let locExpr = locatorToPlaywright(locs);
    if (param && typeof param === 'object' && (param.nth !== undefined || param.index !== undefined)) {
      const rawNth = String(param.nth ?? param.index).trim();
      if (rawNth.toLowerCase() === 'last') locExpr += '.last()';
      else if (/^\$\{([A-Za-z_][A-Za-z0-9_]*)\}$/.test(rawNth)) {
        const vk = rawNth.slice(2, -1);
        const mapped = varMap.get(vk) || vk;
        locExpr += `.nth(Number(${mapped}) - 1)`;
      } else if (Number.isFinite(Number(rawNth)) && Number(rawNth) >= 1) {
        locExpr += `.nth(${Math.floor(Number(rawNth)) - 1})`;
      }
    }
    const lines = [];

    if (type === 'go') {
      const url = typeof param === 'string' ? param : (param?.url || '');
      lines.push(`${indent}await page.goto(${pwStringExpr(url, varMap)}, { waitUntil: 'load' });`);
    } else if (type === 'reload') {
      lines.push(`${indent}await page.reload();`);
    } else if (type === 'goBack') {
      lines.push(`${indent}await page.goBack();`);
    } else if (type === 'pauseFor') {
      lines.push(`${indent}await page.waitForTimeout(${parseDurationMs(param, 500)});`);
    } else if (type === 'waitForNetworkIdle') {
      lines.push(`${indent}await page.waitForLoadState('networkidle');`);
    } else if (type === 'waitFor' || type === 'waitForVisible') {
      lines.push(`${indent}await ${locExpr}.waitFor({ state: 'visible', timeout: ${parseDurationMs(param?.timeout, 10000)} });`);
    } else if (type === 'waitForHidden') {
      lines.push(`${indent}await ${locExpr}.waitFor({ state: 'hidden', timeout: ${parseDurationMs(param?.timeout, 10000)} });`);
    } else if (type === 'click') {
      lines.push(`${indent}await ${locExpr}.click();`);
    } else if (type === 'type') {
      lines.push(`${indent}await ${locExpr}.fill(${pwStringExpr(param?.text ?? param?.value ?? '', varMap)});`);
    } else if (type === 'clear') {
      lines.push(`${indent}await ${locExpr}.clear();`);
    } else if (type === 'select') {
      lines.push(`${indent}await ${locExpr}.selectOption(${JSON.stringify(String(param?.value ?? param?.option ?? ''))});`);
    } else if (type === 'check') {
      lines.push(`${indent}await ${locExpr}.check();`);
    } else if (type === 'uncheck') {
      lines.push(`${indent}await ${locExpr}.uncheck();`);
    } else if (type === 'hover') {
      lines.push(`${indent}await ${locExpr}.hover();`);
    } else if (type === 'scrollTo') {
      if (typeof param === 'number' || typeof param?.y === 'number') {
        lines.push(`${indent}await page.evaluate(() => window.scrollTo(0, ${typeof param === 'number' ? param : param.y}));`);
      } else {
        lines.push(`${indent}await ${locExpr}.scrollIntoViewIfNeeded();`);
      }
    } else if (type === 'pressKey') {
      const key = typeof param === 'string' ? param : (param?.key || 'Enter');
      lines.push(`${indent}await page.keyboard.press(${JSON.stringify(key)});`);
    } else if (type === 'assertVisible') {
      lines.push(`${indent}await expect(${locExpr}).toBeVisible();`);
    } else if (type === 'assertText') {
      lines.push(`${indent}await expect(${locExpr}).toContainText(${pwStringExpr(param?.expected ?? param?.text ?? '', varMap)});`);
    } else if (type === 'assertUrl') {
      const expected = typeof param === 'string' ? param : (param?.expected || '');
      lines.push(`${indent}await expect(page).toHaveURL(new RegExp(${JSON.stringify(expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))}));`);
    } else if (type === 'extractText') {
      const varName = allocatePwVar(param?.saveAs || param?.key || 'extracted', usedVars, varMap);
      lines.push(`${indent}const ${varName} = (await ${locExpr}.innerText()).trim();`);
      lines.push(`${indent}console.log(${JSON.stringify(varName + ':')}, ${varName});`);
    } else if (type === 'storeVar') {
      const varName = allocatePwVar(param?.name || 'v', usedVars, varMap);
      lines.push(`${indent}const ${varName} = ${JSON.stringify(String(param?.value ?? ''))};`);
    } else if (type === 'repeat') {
      const times = Number(param?.times);
      const bodyMap = new Map(varMap);
      const idxVar = allocatePwVar('loop_index', usedVars, bodyMap);
      if (times === 0) {
        lines.push(`${indent}for (let ${idxVar} = 1; ; ${idxVar}++) { // Infinite loop`);
      } else {
        lines.push(`${indent}for (let ${idxVar} = 1; ${idxVar} <= ${Math.max(1, times || 1)}; ${idxVar}++) {`);
      }
      for (const sub of param?.actions || []) lines.push(...stepToPlaywrightLines(sub, indent + '  ', usedVars, bodyMap));
      if (Number(param?.delayBetween) > 0) lines.push(`${indent}  await page.waitForTimeout(${Number(param.delayBetween)});`);
      lines.push(`${indent}}`);
    } else if (type === 'whileVisible') {
      const maxIt = Number(param?.maxIterations);
      const bodyMap = new Map(varMap);
      const idxVar = allocatePwVar('loop_index', usedVars, bodyMap);
      if (maxIt === 0) {
        lines.push(`${indent}for (let ${idxVar} = 1; await ${locExpr}.isVisible(); ${idxVar}++) {`);
      } else {
        lines.push(`${indent}for (let ${idxVar} = 1; ${idxVar} <= ${Math.max(1, maxIt || 20)} && await ${locExpr}.isVisible(); ${idxVar}++) {`);
      }
      for (const sub of param?.actions || []) lines.push(...stepToPlaywrightLines(sub, indent + '  ', usedVars, bodyMap));
      if (Number(param?.delayBetween) > 0) lines.push(`${indent}  await page.waitForTimeout(${Number(param.delayBetween)});`);
      lines.push(`${indent}}`);
    } else if (type === 'forEachElement') {
      const bodyMap = new Map(varMap);
      const cntVar = allocatePwVar('loop_count', usedVars, bodyMap);
      const idxVar = allocatePwVar('loop_index', usedVars, bodyMap);
      const rawMax = Number(param?.maxItems);
      const limitExpr = rawMax > 0 ? `Math.min(${cntVar}, ${rawMax})` : cntVar;
      lines.push(`${indent}const ${cntVar} = await ${locExpr}.count();`);
      lines.push(`${indent}for (let ${idxVar} = 1; ${idxVar} <= ${limitExpr}; ${idxVar}++) {`);
      for (const sub of param?.actions || []) lines.push(...stepToPlaywrightLines(sub, indent + '  ', usedVars, bodyMap));
      if (Number(param?.delayBetween) > 0) lines.push(`${indent}  await page.waitForTimeout(${Number(param.delayBetween)});`);
      lines.push(`${indent}}`);
    } else if (type === 'forEach') {
      const bodyMap = new Map(varMap);
      const itemVar = allocatePwVar(param?.as || 'item', usedVars, bodyMap);
      const itemsJson = JSON.stringify(Array.isArray(param?.items) ? param.items : []);
      lines.push(`${indent}for (const ${itemVar} of ${itemsJson}) {`);
      for (const sub of param?.actions || []) lines.push(...stepToPlaywrightLines(sub, indent + '  ', usedVars, bodyMap));
      if (Number(param?.delayBetween) > 0) lines.push(`${indent}  await page.waitForTimeout(${Number(param.delayBetween)});`);
      lines.push(`${indent}}`);
    } else if (type === 'ifVisible' || type === 'ifExists' || type === 'ifText' || type === 'ifValue') {
      let checkExpr = type === 'ifVisible' ? `await ${locExpr}.isVisible()` : `(await ${locExpr}.count()) > 0`;
      if (type === 'ifText') {
        const exp = JSON.stringify(String(param?.contains ?? param?.equals ?? param?.text ?? ''));
        checkExpr = param?.equals !== undefined
          ? `((await ${locExpr}.innerText()).trim() === ${exp})`
          : `(await ${locExpr}.innerText()).includes(${exp})`;
      } else if (type === 'ifValue') {
        if (param?.isEmpty) checkExpr = `((await ${locExpr}.inputValue()).trim() === '')`;
        else if (param?.isFilled) checkExpr = `((await ${locExpr}.inputValue()).trim() !== '')`;
        else checkExpr = `((await ${locExpr}.inputValue()) === ${JSON.stringify(String(param?.equals ?? param?.value ?? ''))})`;
      }
      lines.push(`${indent}if (${checkExpr}) {`);
      for (const sub of param?.then || []) lines.push(...stepToPlaywrightLines(sub, indent + '  ', usedVars, varMap));
      if (Array.isArray(param?.else) && param.else.length > 0) {
        lines.push(`${indent}} else {`);
        for (const sub of param.else) lines.push(...stepToPlaywrightLines(sub, indent + '  ', usedVars, varMap));
      }
      lines.push(`${indent}}`);
    } else if (type === 'dragAndDrop') {
      const srcLoc = locatorToPlaywright(Array.isArray(param?.source) ? param.source : (param?.source?.locators || []));
      const dstLoc = locatorToPlaywright(Array.isArray(param?.target) ? param.target : (param?.target?.locators || []));
      lines.push(`${indent}await ${srcLoc}.dragTo(${dstLoc});`);
    } else if (type === 'pauseForUser') {
      lines.push(`${indent}await page.pause(); // Manual checkpoint: ${String(param || 'Resume manually')}`);
    } else if (type === 'highlight') {
      lines.push(`${indent}await ${locExpr}.highlight();`);
    } else {
      lines.push(`${indent}// Unsupported action: ${type}`);
    }
    return lines;
  }

  function exportToPlaywright(parsedResult, options = {}) {
    const norm = normalizeActions(parsedResult, options);
    if (!norm.ok) return { ok: false, error: norm.error, code: '' };
    const title = options.scenarioName && options.scenarioName !== '__ALL__'
      ? options.scenarioName
      : (parsedResult.scenarioNames?.[0] || 'replay_flow');
    const out = [
      `import { test, expect } from '@playwright/test';`,
      '',
      `// Generated by Re:Play v5.5.1`,
      `test(${JSON.stringify(title)}, async ({ page }) => {`
    ];
    const usedVars = new Set();
    const varMap = new Map();
    for (const step of norm.steps) {
      out.push(...stepToPlaywrightLines(step, '  ', usedVars, varMap));
    }
    out.push('});', '');
    return { ok: true, code: out.join('\n'), stepCount: norm.steps.length };
  }

  // --- v5.5.1: Self-Contained Visual HTML Trace Report (strict data-URI validation) ---
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function isSafeImageDataUri(val) {
    return typeof val === 'string' && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(val);
  }

  function buildTraceHtmlReport(runRecord) {
    const rec = runRecord || {};
    const steps = Array.isArray(rec.traceSteps) ? rec.traceSteps : [];
    const extracted = Array.isArray(rec.extracted) ? rec.extracted : [];
    const maxDur = Math.max(1, ...steps.map((s) => Number(s.durationMs) || 1));

    const stepRows = steps.map((s, idx) => {
      const dur = Number(s.durationMs) || 0;
      const pct = Math.max(4, Math.round((dur / maxDur) * 100));
      const badgeCls = s.healed ? 'healed' : (s.status === 'passed' ? 'ok' : (s.status === 'failed' ? 'err' : 'warn'));
      const badgeTxt = s.healed ? 'HEALED' : String(s.status || 'done').toUpperCase();
      return `<tr>
        <td class="mono">#${idx + 1}</td>
        <td class="mono">${escapeHtml(s.type)}</td>
        <td><span class="badge ${badgeCls}">${badgeTxt}</span></td>
        <td><div class="bar-wrap"><div class="bar ${badgeCls}" style="width:${pct}%"></div></div><span class="mono">${dur}ms</span></td>
        <td>${escapeHtml(s.detail || s.error || '')}</td>
      </tr>`;
    }).join('');

    const dataRows = extracted.map((r) => `<tr>
      <td class="mono">#${escapeHtml(r.row ?? 1)}</td>
      <td class="mono">${escapeHtml(r.key)}</td>
      <td>${escapeHtml(r.value)}</td>
    </tr>`).join('');

    const shotBlock = isSafeImageDataUri(rec.failureScreenshot)
      ? `<section class="card"><h2>Failure Screenshot</h2><img src="${rec.failureScreenshot}" alt="Failure Screenshot" class="shot" /></section>`
      : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>Re:Play Trace Report — ${escapeHtml(rec.status || 'run')}</title>
<style>
  body { margin:0; padding:24px; background:#090d14; color:#eef2f8; font-family:Inter,system-ui,sans-serif; font-size:13px; }
  .wrap { max-width:960px; margin:0 auto; display:flex; flex-direction:column; gap:16px; }
  h1 { margin:0; font-size:20px; } h2 { margin:0 0 10px; font-size:14px; color:#94a3b8; }
  .meta { display:flex; gap:12px; flex-wrap:wrap; color:#94a3b8; font-family:ui-monospace,monospace; font-size:12px; }
  .card { background:#111723; border:1px solid rgba(148,163,184,0.16); border-radius:12px; padding:16px; }
  table { width:100%; border-collapse:collapse; font-size:12px; }
  th { text-align:left; padding:8px; color:#94a3b8; border-bottom:1px solid rgba(148,163,184,0.16); }
  td { padding:8px; border-bottom:1px solid rgba(148,163,184,0.08); vertical-align:top; }
  .mono { font-family:ui-monospace,Consolas,monospace; white-space:nowrap; }
  .badge { padding:2px 7px; border-radius:999px; font-size:10px; font-weight:700; }
  .badge.ok { background:rgba(16,185,129,0.16); color:#34d399; }
  .badge.healed { background:rgba(245,158,11,0.18); color:#fbbf24; }
  .badge.err { background:rgba(248,113,113,0.18); color:#f87171; }
  .badge.warn { background:rgba(79,139,255,0.18); color:#60a5fa; }
  .bar-wrap { display:inline-block; width:90px; height:6px; background:#1e293b; border-radius:999px; overflow:hidden; margin-right:8px; vertical-align:middle; }
  .bar { height:100%; background:#10b981; } .bar.err { background:#f87171; } .bar.healed { background:#fbbf24; }
  .shot { max-width:100%; border-radius:8px; border:1px solid rgba(148,163,184,0.2); }
</style>
</head>
<body>
  <div class="wrap">
    <header class="card">
      <h1>Re:Play v4.0 Trace Report</h1>
      <div class="meta">
        <span>Status: <strong>${escapeHtml(rec.status || 'unknown')}</strong></span>
        <span>Steps: ${steps.length}</span>
        <span>Duration: ${Number(rec.durationMs) || 0}ms</span>
        <span>Started: ${escapeHtml(rec.startedAt || new Date().toISOString())}</span>
      </div>
    </header>
    <section class="card">
      <h2>Step Timeline</h2>
      <table>
        <thead><tr><th>#</th><th>Action</th><th>Status</th><th>Duration</th><th>Detail</th></tr></thead>
        <tbody>${stepRows || '<tr><td colspan="5">No steps recorded.</td></tr>'}</tbody>
      </table>
    </section>
    ${extracted.length ? `<section class="card"><h2>Extracted Data (${extracted.length})</h2><table><thead><tr><th>Row</th><th>Key</th><th>Value</th></tr></thead><tbody>${dataRows}</tbody></table></section>` : ''}
    ${shotBlock}
  </div>
</body>
</html>`;
  }

  // --- v5.5.1: Smart Locator Generalizer (converts single-row locator into multi-row pattern) ---
  function generalizeLocator(loc) {
    if (!loc || typeof loc !== 'object') return null;
    if (loc.Name) {
      const nameStr = String(loc.Name);
      const dotIdx = nameStr.indexOf('.');
      if (dotIdx > 0 && dotIdx < nameStr.length - 1) {
        const suffix = nameStr.slice(dotIdx);
        return { CSS: `[name$="${suffix.replace(/"/g, '\\"')}"]`, changed: true, reason: `suffix "${suffix}"` };
      }
      const numMatch = nameStr.match(/^(.+?)[-_]?\d+([._-].+)?$/);
      if (numMatch) {
        const prefix = numMatch[1];
        const tail = numMatch[2] || '';
        const sel = tail
          ? `[name^="${prefix.replace(/"/g, '\\"')}"][name$="${tail.replace(/"/g, '\\"')}"]`
          : `[name^="${prefix.replace(/"/g, '\\"')}"]`;
        return { CSS: sel, changed: true, reason: 'numeric index pattern' };
      }
      return { Name: nameStr, changed: false };
    }
    if (loc.CSS) {
      const css = String(loc.CSS);
      const nameAttr = css.match(/^([a-zA-Z0-9_-]*)\[name=["']([^"']+)["']\]$/);
      if (nameAttr) {
        const tag = nameAttr[1] || '';
        const val = nameAttr[2];
        const dotIdx = val.indexOf('.');
        if (dotIdx > 0 && dotIdx < val.length - 1) {
          const suffix = val.slice(dotIdx);
          return { CSS: `${tag}[name$="${suffix.replace(/"/g, '\\"')}"]`, changed: true, reason: `suffix "${suffix}"` };
        }
      }
      const generalized = css
        .replace(/:nth-of-type\(\d+\)/g, '')
        .replace(/:nth-child\(\d+\)/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      if (generalized && generalized !== css) {
        return { CSS: generalized, changed: true, reason: 'removed :nth-* index' };
      }
      return { CSS: css, changed: false };
    }
    if (loc.XPath) {
      const xp = String(loc.XPath);
      const genXp = xp.replace(/\/(tr|li|div|article|section)\[\d+\]/i, '/$1');
      if (genXp !== xp) {
        return { XPath: genXp, changed: true, reason: 'removed XPath row index' };
      }
      return { XPath: xp, changed: false };
    }
    return { ...loc, changed: false };
  }

  return {
    SUPPORTED_ACTIONS,
    parseDurationMs,
    isSafeNavigableUrl,
    isUnstableId,
    isSensitiveField,
    sanitizeRecordedValue,
    resolveVariables,
    refEntryToLocators,
    resolveRefLocators,
    parseYamlDocument,
    normalizeActions,
    parseDatasetCsv,
    parseDatasetInput,
    expandDatasetRuns,
    detectClipboardPayload,
    formatPickerSnippetAsAction,
    formatExtractedCsv,
    formatExtractedJson,
    buildRecordedYaml,
    exportToPlaywright,
    buildTraceHtmlReport,
    generalizeLocator,
    PRESETS
  };
});
