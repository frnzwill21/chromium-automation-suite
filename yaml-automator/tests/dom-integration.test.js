/**
 * Re:Play v5.5.0 — Real DOM Integration Test Suite
 * Extracts `injectExecuteAction` directly from `background.js` and executes it
 * against a simulated browser DOM (Light DOM + Shadow DOM + Event Dispatch).
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const bgCode = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
const fnStart = bgCode.indexOf('function injectExecuteAction(');
const fnEnd = bgCode.indexOf('// --- Hardened Smart Recorder');
assert.ok(fnStart > 0 && fnEnd > fnStart, 'Could not locate injectExecuteAction in background.js');
const injectSource = bgCode.slice(fnStart, fnEnd);

class MockEvent {
  constructor(type, init = {}) {
    this.type = type;
    Object.assign(this, init);
  }
}

class MockElement {
  constructor(tagName, attrs = {}, text = '') {
    this.tagName = tagName.toUpperCase();
    this.attrs = { ...attrs };
    this.id = attrs.id || '';
    this.type = attrs.type || '';
    this.value = attrs.value || '';
    this.checked = Boolean(attrs.checked);
    this.innerText = text;
    this.textContent = text;
    this.children = [];
    this.options = [];
    this.style = { display: 'block', visibility: 'visible', opacity: '1' };
    this.isConnected = true;
    this.shadowRoot = null;
    this.events = [];
    this.focused = false;
  }
  getAttribute(k) { return this.attrs[k] ?? null; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  scrollIntoView() {}
  focus() { this.focused = true; }
  getBoundingClientRect() { return { left: 10, top: 20, width: 120, height: 36 }; }
  dispatchEvent(ev) { this.events.push(ev); return true; }
  click() {
    this.events.push({ type: 'native_click' });
    if (this.tagName === 'INPUT' && this.type === 'checkbox') this.checked = !this.checked;
  }
}

function createSandbox(currentUrl = 'https://app.example.com/portal') {
  const inputNameEl = new MockElement('input', { name: 'student_nisn', type: 'text' });
  const radixBtnEl = new MockElement('button', { id: 'open-menu' }, 'Open Menu');
  const selectEl = new MockElement('select', { id: 'grade-select' });
  selectEl.options = [
    { value: '10', textContent: 'Grade X' },
    { value: '12', textContent: 'Grade XII' }
  ];
  const checkboxEl = new MockElement('input', { id: 'agree', type: 'checkbox', checked: false });
  const hiddenEl = new MockElement('div', { id: 'hidden-box' }, 'Secret');
  hiddenEl.style.display = 'none';

  // Shadow DOM host & inner button
  const shadowBtn = new MockElement('button', { 'data-shadow': 'save' }, 'Save Inside Shadow');
  const shadowHost = new MockElement('custom-widget', { id: 'widget-host' });
  shadowHost.shadowRoot = {
    querySelector(sel) {
      if (sel === 'button[data-shadow="save"]') return shadowBtn;
      return null;
    },
    querySelectorAll() { return [shadowBtn]; }
  };

  const allLight = [inputNameEl, radixBtnEl, selectEl, checkboxEl, hiddenEl, shadowHost];

  const documentMock = {
    body: new MockElement('body'),
    activeElement: radixBtnEl,
    getElementById(id) {
      return allLight.find((e) => e.id === id) || null;
    },
    querySelector(sel) {
      if (sel === '[name="student_nisn"]') return inputNameEl;
      if (sel === '#open-menu') return radixBtnEl;
      if (sel === '#grade-select') return selectEl;
      if (sel === '#agree') return checkboxEl;
      if (sel === '#hidden-box') return hiddenEl;
      return null;
    },
    querySelectorAll(sel) {
      if (sel === '*') return allLight;
      return allLight;
    },
    evaluate(xpath) {
      if (xpath === '//button[@id="open-menu"]') return { singleNodeValue: radixBtnEl };
      return { singleNodeValue: null };
    }
  };

  const sandbox = {
    window: {
      location: { href: currentUrl },
      getComputedStyle: (el) => el.style,
      scrollTo: () => {}
    },
    document: documentMock,
    XPathResult: { FIRST_ORDERED_NODE_TYPE: 9 },
    Event: MockEvent,
    InputEvent: MockEvent,
    MouseEvent: MockEvent,
    PointerEvent: MockEvent,
    KeyboardEvent: MockEvent,
    HTMLInputElement: { prototype: {} },
    HTMLTextAreaElement: { prototype: {} },
    HTMLSelectElement: { prototype: {} },
    setTimeout: () => {},
    CSS: { escape: (s) => s }
  };

  sandbox.window.top = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(injectSource, sandbox);

  return {
    exec: (actionType, param, frameFilter = null, skipTopFrame = false) => sandbox.injectExecuteAction(actionType, param, frameFilter, skipTopFrame),
    els: { inputNameEl, radixBtnEl, selectEl, checkboxEl, hiddenEl, shadowBtn }
  };
}

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}\n        ${err.message}`);
    failed++;
  }
}

console.log('=== Re:Play v5.5.0 DOM Integration Test Suite ===');

test('Name locator (Re:Collector Element Picker) locates & types into input with InputEvent + change', () => {
  const { exec, els } = createSandbox();
  const res = exec('type', { locators: [{ Name: 'student_nisn' }], text: '0071234567' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(els.inputNameEl.value, '0071234567');
  assert.strictEqual(els.inputNameEl.focused, true);
  assert.deepStrictEqual(els.inputNameEl.events.map((e) => e.type), ['input', 'change']);
});

test('Shadow DOM piercing locates & clicks button inside shadowRoot with Radix pointerdown sequence', () => {
  const { exec, els } = createSandbox();
  const res = exec('click', { locators: [{ CSS: 'button[data-shadow="save"]' }] });
  assert.strictEqual(res.ok, true);
  const types = els.shadowBtn.events.map((e) => e.type);
  assert.ok(types.includes('pointerdown'), 'Missing pointerdown');
  assert.ok(types.includes('mousedown'), 'Missing mousedown');
  assert.ok(types.includes('mouseup'), 'Missing mouseup');
  assert.ok(types.includes('native_click'), 'Missing native click');
});

test('select action matches by visible option text & dispatches input + change', () => {
  const { exec, els } = createSandbox();
  const res = exec('select', { locators: [{ ID: 'grade-select' }], value: 'Grade XII' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(els.selectEl.value, '12');
  assert.deepStrictEqual(els.selectEl.events.map((e) => e.type), ['input', 'change']);
});

test('pressKey Escape dispatches keydown + keyup with code=Escape, keyCode=27 & composed=true', () => {
  const { exec, els } = createSandbox();
  const res = exec('pressKey', 'Escape');
  assert.strictEqual(res.ok, true);
  const kd = els.radixBtnEl.events.find((e) => e.type === 'keydown');
  assert.ok(kd);
  assert.strictEqual(kd.code, 'Escape');
  assert.strictEqual(kd.keyCode, 27);
  assert.strictEqual(kd.composed, true);
  assert.strictEqual(kd.cancelable, true);
});

test('XPath locator works on extractText & assertText', () => {
  const { exec } = createSandbox();
  const ext = exec('extractText', { locators: [{ XPath: '//button[@id="open-menu"]' }] });
  assert.strictEqual(ext.ok, true);
  assert.strictEqual(ext.value, 'Open Menu');
  const asrt = exec('assertText', { locators: [{ XPath: '//button[@id="open-menu"]' }], expected: 'Open' });
  assert.strictEqual(asrt.ok, true);
});

test('check/uncheck toggles checkbox state idempotently', () => {
  const { exec, els } = createSandbox();
  assert.strictEqual(els.checkboxEl.checked, false);
  exec('check', { locators: [{ ID: 'agree' }] });
  assert.strictEqual(els.checkboxEl.checked, true);
  // Calling check again should keep it checked (not uncheck!)
  exec('check', { locators: [{ ID: 'agree' }] });
  assert.strictEqual(els.checkboxEl.checked, true);
  exec('uncheck', { locators: [{ ID: 'agree' }] });
  assert.strictEqual(els.checkboxEl.checked, false);
});

test('assertVisible passes for visible elements and fails for display:none elements', () => {
  const { exec } = createSandbox();
  assert.strictEqual(exec('assertVisible', { locators: [{ ID: 'open-menu' }] }).ok, true);
  assert.strictEqual(exec('assertVisible', { locators: [{ ID: 'hidden-box' }] }).ok, false);
});

test('frameFilter skips mismatched iframe URLs and executes on matching iframe URLs', () => {
  const { exec } = createSandbox('https://sso.school.sch.id/auth/frame');
  const skipped = exec('click', { locators: [{ ID: 'open-menu' }] }, 'payment.gateway');
  assert.strictEqual(skipped.skippedFrame, true);
  const matched = exec('click', { locators: [{ ID: 'open-menu' }] }, 'sso.school.sch.id');
  assert.strictEqual(matched.ok, true);
});


test('skipTopFrame prevents double execution on top frame during allFrames iframe fallback', () => {
  const { exec } = createSandbox();
  const skipped = exec('click', { locators: [{ ID: 'open-menu' }] }, null, true);
  assert.strictEqual(skipped.skippedFrame, true);
});


test('Self-healing locator recovers from broken CSS selector using semantic _refName & returns healedCss', () => {
  const { exec, els } = createSandbox();
  const res = exec('click', {
    locators: [{ CSS: '.broken-old-selector-xyz' }],
    _refName: 'Open Menu'
  });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.healed, true);
  assert.strictEqual(res.healedCss, '#open-menu');
  assert.ok(els.radixBtnEl.events.some((e) => e.type === 'native_click'));
});


test('Self-healing skips unstable React :r1: IDs and emits valid selector instead of #:r1:', () => {
  const { exec, els } = createSandbox();
  els.radixBtnEl.id = ':r1:';
  els.radixBtnEl.setAttribute('aria-label', 'Open Menu');
  const res = exec('click', { locators: [{ CSS: '.broken-selector' }], _refName: 'Open Menu' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.healed, true);
  assert.ok(!res.healedCss.includes(':r1:'), `Leaked unstable React ID: ${res.healedCss}`);
  assert.strictEqual(res.healedCss, 'button[aria-label="Open Menu"]');
});


test('Self-healing ignores hidden (display:none) elements & blocks partial match on destructive buttons', () => {
  const { exec, els } = createSandbox();
  els.hiddenEl.setAttribute('aria-label', 'Open Menu');
  const res = exec('click', { locators: [{ CSS: '.broken-btn' }], _refName: 'Open Menu' });
  assert.strictEqual(res.ok, true);
  assert.strictEqual(res.healedCss, '#open-menu');

  // Destructive button partial match must be blocked
  els.radixBtnEl.innerText = 'Delete Account';
  els.radixBtnEl.textContent = 'Delete Account';
  const dangerRes = exec('click', { locators: [{ CSS: '.missing-del' }], _refName: 'Delete' });
  assert.strictEqual(dangerRes.ok, false, 'Destructive partial-match self-heal should be blocked!');
});


test('dragAndDrop dispatches full dragstart -> dragenter -> dragover -> drop -> dragend sequence', () => {
  const { exec, els } = createSandbox();
  const res = exec('dragAndDrop', {
    source: [{ ID: 'open-menu' }],
    target: [{ ID: 'grade-select' }]
  });
  assert.strictEqual(res.ok, true, res.error);
  const srcEvs = els.radixBtnEl.events.map((e) => e.type);
  const dstEvs = els.selectEl.events.map((e) => e.type);
  assert.ok(srcEvs.includes('dragstart') && srcEvs.includes('dragend'), `Missing dragstart/dragend: ${srcEvs}`);
  assert.ok(dstEvs.includes('dragover') && dstEvs.includes('drop'), `Missing dragover/drop: ${dstEvs}`);
});


test('countElements & nth (1-based index and "last") target distinct identical elements', () => {
  const { exec, els } = createSandbox();
  // querySelectorAll in mock returns allLight (6 elements); nth: 2 -> radixBtnEl, nth: "last" -> shadowHost
  const cnt = exec('countElements', { locators: [{ CSS: '.any-item' }] });
  assert.strictEqual(cnt.ok, true);
  assert.ok(cnt.count >= 3, `Expected >=3 elements, got ${cnt.count}`);

  const r2 = exec('click', { locators: [{ CSS: '.any-item' }], nth: 2 });
  assert.strictEqual(r2.ok, true);
  assert.ok(els.radixBtnEl.events.some((e) => e.type === 'native_click'), 'nth: 2 should click 2nd element (radixBtnEl)');
});


test('out-of-bounds nth fails cleanly without triggering self-healing to another element', () => {
  const { exec, els } = createSandbox();
  const res = exec('click', {
    locators: [{ CSS: '.any-item' }],
    nth: 99,
    _refName: 'Open Menu'
  });
  assert.strictEqual(res.ok, false, 'Out-of-bounds nth: 99 must fail cleanly');
  assert.strictEqual(Boolean(res.healed), false, 'Out-of-bounds nth must NOT self-heal');
  assert.strictEqual(els.radixBtnEl.events.length, 0, 'Must not click unrelated element #1');
});

test('probeElement respects nth index (in-bounds vs out-of-bounds)', () => {
  const { exec } = createSandbox();
  const okProbe = exec('probeElement', { locators: [{ CSS: '.any-item' }], nth: 2 });
  assert.strictEqual(okProbe.ok, true);
  assert.strictEqual(okProbe.found, true);

  const oobProbe = exec('probeElement', { locators: [{ CSS: '.any-item' }], nth: 99 });
  assert.strictEqual(oobProbe.ok, true);
  assert.strictEqual(oobProbe.found, false);
});


test('invalid nth (0, negative, unresolved var) fails cleanly instead of clicking element #1', () => {
  const { exec, els } = createSandbox();
  for (const bad of [0, -1, '${loop_idx}', 'abc']) {
    const r = exec('click', { locators: [{ CSS: '.any-item' }], nth: bad });
    assert.strictEqual(r.ok, false, `Invalid nth=${bad} must fail cleanly`);
  }
  assert.strictEqual(els.radixBtnEl.events.length, 0, 'Invalid nth must never click element #1');
});

test('Text locator counts and targets multiple identical text elements via countElements & nth', () => {
  const { exec, els } = createSandbox();
  els.radixBtnEl.innerText = 'Detail';
  els.radixBtnEl.textContent = 'Detail';
  els.selectEl.innerText = 'Detail';
  els.selectEl.textContent = 'Detail';
  const cnt = exec('countElements', { locators: [{ Text: 'Detail' }] });
  assert.strictEqual(cnt.ok, true);
  assert.strictEqual(cnt.count, 2, `Expected 2 matching Text elements, got ${cnt.count}`);

  const r2 = exec('click', { locators: [{ Text: 'Detail' }], nth: 2 });
  assert.strictEqual(r2.ok, true);
  assert.ok(els.selectEl.events.some((e) => e.type === 'native_click'), 'Text nth: 2 should click 2nd matching element');
});


test('v5.5.0 click interactionMode supports native, js, and dblclick strategies', () => {
  const { exec, els } = createSandbox();
  const rNative = exec('click', { locators: [{ ID: 'open-menu' }], interactionMode: 'native' });
  assert.strictEqual(rNative.ok, true);
  assert.ok(els.radixBtnEl.events.some((e) => e.type === 'native_click'));
  assert.ok(!els.radixBtnEl.events.some((e) => e.type === 'pointerdown'), 'native mode should skip pointerdown');

  els.radixBtnEl.events.length = 0;
  const rDbl = exec('click', { locators: [{ ID: 'open-menu' }], interactionMode: 'dblclick' });
  assert.strictEqual(rDbl.ok, true);
  assert.ok(els.radixBtnEl.events.some((e) => e.type === 'dblclick'), 'dblclick mode must dispatch dblclick event');

  els.radixBtnEl.events.length = 0;
  const rJs = exec('click', { locators: [{ ID: 'open-menu' }], interactionMode: 'js' });
  assert.strictEqual(rJs.ok, true);
  assert.ok(els.radixBtnEl.events.some((e) => e.type === 'click'), 'js mode must dispatch MouseEvent click');
});


test('v5.5.0 scrollBehavior none skips scrollIntoView on select and click', () => {
  const { exec, els } = createSandbox();
  let scrolled = 0;
  els.selectEl.scrollIntoView = () => { scrolled++; };
  els.radixBtnEl.scrollIntoView = () => { scrolled++; };
  const r1 = exec('select', { locators: [{ ID: 'grade-select' }], value: 'A', scrollBehavior: 'none' });
  const r2 = exec('click', { locators: [{ ID: 'open-menu' }], scrollBehavior: 'none' });
  assert.strictEqual(r1.ok, true);
  assert.strictEqual(r2.ok, true);
  assert.strictEqual(scrolled, 0, 'scrollBehavior: none must skip scrollIntoView on all actions');
});


test('v5.5.0 skipIfFilled skips already-filled inputs/selects & probeElement returns text and value', () => {
  const { exec, els } = createSandbox();
  els.inputNameEl.value = 'existing@example.com';
  const rSkip = exec('type', { locators: [{ Name: 'student_nisn' }], text: 'new@example.com', skipIfFilled: true });
  assert.strictEqual(rSkip.ok, true);
  assert.strictEqual(rSkip.skipped, true, 'type with skipIfFilled must skip non-empty input');
  assert.strictEqual(els.inputNameEl.value, 'existing@example.com', 'Existing value must remain untouched');

  const pr = exec('probeElement', { locators: [{ Name: 'student_nisn' }] });
  assert.strictEqual(pr.ok, true);
  assert.strictEqual(pr.found, true);
  assert.strictEqual(pr.value, 'existing@example.com', 'probeElement must return current input value for ifValue');
});

console.log(`\nDOM Integration Result: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
