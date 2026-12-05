'use strict';

/**
 * Re:Play v5.5.2 — Varied Real-DOM & Adversarial E2E Test Suite
 * Exercises real W3C JSDOM tables, Shadow DOM, FlowBuilder DOM mutations,
 * Element Picker, async human typing, chaos/fuzz inputs, and V8 Playwright syntax checks.
 * Pure-Node adversarial tests always run (zero deps); W3C JSDOM tests auto-skip if jsdom is absent.
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let JSDOM = null;
try {
  ({ JSDOM } = require('jsdom'));
} catch {
  JSDOM = null;
}

const ROOT = path.join(__dirname, '..');
const jsyaml = require(path.join(ROOT, 'js-yaml.min.js'));
const Core = require(path.join(ROOT, 'replay-core.js'));
const bgSrc = fs.readFileSync(path.join(ROOT, 'background.js'), 'utf8');
const fbSrc = fs.readFileSync(path.join(ROOT, 'flow-builder.js'), 'utf8');
const icSrc = fs.readFileSync(path.join(ROOT, 'icons.js'), 'utf8');

function loadBgFunction(win, fnName) {
  const start = bgSrc.indexOf(`function ${fnName}(`);
  assert.ok(start !== -1, `Could not locate ${fnName} in background.js`);
  const script = new vm.Script(`${bgSrc.slice(start)}\n;globalThis.__EXTRACTED__ = ${fnName};`);
  const ctx = vm.createContext({
    window: win,
    document: win.document,
    Element: win.Element,
    HTMLElement: win.HTMLElement,
    HTMLInputElement: win.HTMLInputElement,
    HTMLTextAreaElement: win.HTMLTextAreaElement,
    HTMLSelectElement: win.HTMLSelectElement,
    Event: win.Event,
    InputEvent: win.InputEvent || win.Event,
    MouseEvent: win.MouseEvent,
    PointerEvent: win.PointerEvent || win.MouseEvent,
    KeyboardEvent: win.KeyboardEvent,
    DragEvent: win.DragEvent || win.Event,
    XPathResult: win.XPathResult,
    CSS: win.CSS || { escape: (s) => String(s).replace(/([^a-zA-Z0-9_-])/g, '\\$1') },
    getComputedStyle: win.getComputedStyle.bind(win),
    chrome: win.chrome || { runtime: { sendMessage: () => {} } },
    setTimeout,
    clearTimeout,
    Promise,
    console
  });
  script.runInContext(ctx);
  return ctx.__EXTRACTED__;
}

let passed = 0;
let failed = 0;
let skipped = 0;

async function runTest(name, fn, { requiresJsdom = false } = {}) {
  if (requiresJsdom && !JSDOM) {
    console.log(`  SKIP  ${name} (optional jsdom not installed)`);
    skipped++;
    return;
  }
  try {
    await fn();
    console.log(`  PASS  ${name}`);
    passed++;
  } catch (err) {
    console.error(`  FAIL  ${name}\n        ${err.message}`);
    failed++;
  }
}

(async () => {
  console.log('=== Re:Play v5.5.2 Varied Adversarial & Real W3C DOM E2E Suite ===');

  // 1. Asymmetric Real HTML Table (Scoped Container + skipIfFilled)
  await runTest('1. Real W3C Table: Scoped forEachElement handles missing dropdown on Row 3 & skipIfFilled on Row 2 without desync', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><body><table><tbody>
      <tr><td>Row 1</td><td><select name="r1.implementation"><option value="">-</option><option value="5">5</option></select></td><td><select name="r1.impact"><option value="">-</option><option value="4">4</option></select></td></tr>
      <tr><td>Row 2</td><td><select name="r2.implementation"><option value="">-</option><option value="3" selected>3</option><option value="5">5</option></select></td><td><select name="r2.impact"><option value="">-</option><option value="4">4</option></select></td></tr>
      <tr><td>Row 3 (locked)</td><td><select name="r3.implementation"><option value="">-</option><option value="5">5</option></select></td><td>Locked</td></tr>
      <tr><td>Row 4</td><td><select name="r4.implementation"><option value="">-</option><option value="5">5</option></select></td><td><select name="r4.impact"><option value="">-</option><option value="4">4</option></select></td></tr>
      <tr><td>Row 5</td><td><select name="r5.implementation"><option value="">-</option><option value="5">5</option></select></td><td><select name="r5.impact"><option value="">-</option><option value="4">4</option></select></td></tr>
    </tbody></table></body>`, { url: 'https://portal.example.edu/eval' });
    const exec = loadBgFunction(dom.window, 'injectExecuteAction');

    const rowCnt = exec('countElements', { locators: [{ CSS: 'tbody > tr' }] }, null, false);
    assert.strictEqual(rowCnt.count, 5);

    for (let r = 1; r <= rowCnt.count; r++) {
      const scope = { locators: [{ CSS: 'tbody > tr' }], nth: r };
      const resImp = exec('select', { locators: [{ CSS: 'select[name$=".implementation"]' }], value: '5', skipIfFilled: true, scope }, null, false);
      assert.strictEqual(resImp.ok, true, resImp.error);
      const resImpact = exec('select', { locators: [{ CSS: 'select[name$=".impact"]' }], value: '4', skipIfFilled: true, scope }, null, false);
      if (r === 3) assert.strictEqual(resImpact.ok, false, 'Row 3 has no impact select and must fail cleanly');
      else assert.strictEqual(resImpact.ok, true, resImpact.error);
    }

    const doc = dom.window.document;
    assert.strictEqual(doc.querySelector('[name="r1.implementation"]').value, '5');
    assert.strictEqual(doc.querySelector('[name="r2.implementation"]').value, '3', 'Row 2 pre-filled value must be preserved');
    assert.strictEqual(doc.querySelector('[name="r4.impact"]').value, '4', 'Row 4 must remain aligned');
    assert.strictEqual(doc.querySelector('[name="r5.impact"]').value, '4');
  }, { requiresJsdom: true });

  // 2. Shadow DOM + Nested Text Dedup
  await runTest('2. Real W3C DOM: Text locator deduplicates nested div>button>span & pierces open Shadow DOM', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><body>
      <div class="row"><button class="b1"><span>Approve</span></button></div>
      <div class="row"><button class="b2"><span>Approve</span></button></div>
      <div class="row"><button class="b3"><span>Approve</span></button></div>
      <div id="host"></div>
    </body>`, { url: 'https://app.example.com' });
    const sr = dom.window.document.getElementById('host').attachShadow({ mode: 'open' });
    let shadowClicked = false;
    const sBtn = dom.window.document.createElement('button');
    sBtn.textContent = 'Approve';
    sBtn.addEventListener('click', () => { shadowClicked = true; });
    sr.appendChild(sBtn);

    const exec = loadBgFunction(dom.window, 'injectExecuteAction');
    const cnt = exec('countElements', { locators: [{ Text: 'Approve' }] }, null, false);
    assert.strictEqual(cnt.count, 4);
    const r4 = exec('click', { locators: [{ Text: 'Approve' }], nth: 4 }, null, false);
    assert.strictEqual(r4.ok, true, r4.error);
    assert.strictEqual(shadowClicked, true);
  }, { requiresJsdom: true });

  // 3. FlowBuilder Interactive E2E (icons.js + flow-builder.js + js-yaml)
  await runTest('3. Real W3C FlowBuilder E2E: render SVGs, disable -reload, Loop All generalize, forEach tag add, child keydown guard & live loop progress', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><body><div id="canvas"></div></body>`, { url: 'https://extension.local/panel.html' });
    const win = dom.window;
    win.jsyaml = jsyaml;
    win.ReplayCore = Core;
    const ctx = vm.createContext(win);
    vm.runInContext(icSrc, ctx);
    vm.runInContext(fbSrc, ctx);

    let latestYaml = '';
    const fb = win.RePlayFlowBuilder.createFlowBuilder({
      container: win.document.getElementById('canvas'),
      onYamlChange: (y) => { latestYaml = y; },
      onTestLocator: () => {},
      onPickElement: () => {},
      onCountElements: () => {},
      onRunFromHere: () => {},
      onNotify: () => {}
    });

    const initialYaml = `execution:
  - scenario: s1
scenarios:
  s1:
    requests:
      - actions:
          - reload
          - select:
              locators:
                - CSS: 'select[name="EO19oA6vGx.implementation"]'
              value: "5"
          - forEach:
              items: ["alpha", "beta"]
              as: "tag"
              actions:
                - pauseFor: 100ms
`;
    assert.strictEqual(fb.loadFromYaml(initialYaml), true);
    assert.ok(win.document.querySelectorAll('#canvas svg.rp-svg-icon').length >= 10);

    win.document.querySelector('.flow-card[data-path="0"] button[title="Skip/disable step"]').click();
    assert.ok(latestYaml.includes('disabled: true'));

    const bpBtn0 = win.document.querySelector('.flow-card[data-path="0"] .flow-num');
    bpBtn0.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    assert.strictEqual(win.document.querySelector('.flow-card[data-path="0"]').classList.contains('expanded'), false);

    win.document.querySelector('.flow-card[data-path="1"] .flow-card-head').click();
    win.document.querySelector('.flow-card[data-path="1"] .insp-gen-bar button').click();
    assert.ok(latestYaml.includes('forEachElement:') && latestYaml.includes('select[name$=".implementation"]'));

    win.document.querySelector('.flow-card[data-path="2"] .flow-card-head').click();
    const addInp = win.document.querySelector('.flow-card[data-path="2"] .loop-interactive-box .insp-row input');
    const addBtn = win.document.querySelector('.flow-card[data-path="2"] .loop-interactive-box .insp-row button');
    addInp.value = 'gamma';
    addBtn.click();
    assert.ok(latestYaml.includes('gamma'));

    fb.setLoopProgress(1, 3, 7);
    assert.strictEqual(win.document.querySelector('.flow-card[data-path="1"] .chip-live-loop')?.textContent, 'Iter 3/7');
    fb.clearStatuses();
    assert.strictEqual(win.document.querySelector('.chip-live-loop'), null);
  }, { requiresJsdom: true });

  // 4. In-App Element Picker
  await runTest('4. Real W3C DOM Element Picker: skips unstable React :r1a: ID, picks aria-label & self-cleans DOM', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><body><button id=":r1a:" aria-label="Submit Grade">Save</button></body>`, { url: 'https://app.example.com' });
    const btn = dom.window.document.querySelector('button');
    dom.window.document.elementFromPoint = () => btn;
    let sentMsg = null;
    dom.window.chrome = { runtime: { sendMessage: (m) => { sentMsg = m; } } };

    loadBgFunction(dom.window, 'injectElementPicker')();
    assert.ok(dom.window.document.getElementById('__replay_picker_box__'));
    dom.window.document.dispatchEvent(new dom.window.MouseEvent('mousemove', { clientX: 10, clientY: 10, bubbles: true }));
    dom.window.document.dispatchEvent(new dom.window.MouseEvent('click', { clientX: 10, clientY: 10, bubbles: true }));

    assert.strictEqual(sentMsg?.type, 'PICKED_ELEMENT');
    assert.strictEqual(sentMsg.locators[0].CSS, 'button[aria-label="Submit Grade"]');
    assert.strictEqual(dom.window.document.getElementById('__replay_picker_box__'), null);
    assert.strictEqual(dom.window.document.getElementById('__replay_picker_tip__'), null);
  }, { requiresJsdom: true });

  // 5. Async Human Typing (typingDelay > 0)
  await runTest('5. Real W3C DOM Human Typing (typingDelay: 5ms): dispatches per-char keydown/input/keyup + final change', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><body><input name="search" type="text" /></body>`, { url: 'https://app.example.com' });
    const inp = dom.window.document.querySelector('input');
    const events = [];
    ['keydown', 'input', 'keyup', 'change'].forEach((t) => inp.addEventListener(t, () => events.push(t)));

    const exec = loadBgFunction(dom.window, 'injectExecuteAction');
    const res = await exec('type', { locators: [{ Name: 'search' }], text: 'Hi!', typingDelay: 5 }, null, false);
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(inp.value, 'Hi!');
    assert.deepStrictEqual(events, ['keydown', 'input', 'keyup', 'keydown', 'input', 'keyup', 'keydown', 'input', 'keyup', 'change']);
  }, { requiresJsdom: true });

  // 6. Pure-Node Chaos / Fuzz & 1,000-Row Stress Test (runs even without jsdom!)
  await runTest('6. Chaos/Fuzz & Stress: malformed YAML, prototype pollution CSV & 1,000-row CSV never crash', async () => {
    for (const y of ['', '   ', ':::\n\tbad:', 'null', '12345', 'scenarios: null', 'scenarios:\n  s:\n    requests: "oops"']) {
      const p = Core.parseYamlDocument(y, jsyaml);
      assert.strictEqual(typeof p.ok, 'boolean');
      if (p.ok) assert.ok(Array.isArray(Core.normalizeActions(p).steps));
    }
    const evilCsv = '__proto__,constructor,prototype,user\npolluted,bad,evil,=CMD|"calc"!A0\n';
    const ds = Core.parseDatasetInput(evilCsv);
    assert.strictEqual(ds.ok, true);
    assert.strictEqual(({}).polluted, undefined);
    assert.strictEqual(Object.prototype.hasOwnProperty.call(ds.rows[0], '__proto__'), false);

    const rows = ['name,score'];
    for (let i = 0; i < 1000; i++) rows.push(`"User, #${i}",${i % 100}`);
    const t0 = Date.now();
    const big = Core.parseDatasetCsv(rows.join('\n'));
    assert.strictEqual(big.length, 1000);
    assert.ok(Date.now() - t0 < 500, `1000-row CSV took ${Date.now() - t0}ms`);
  });

  // 7. Pure-Node V8 Syntax Verification of Generated Playwright .spec.ts (runs even without jsdom!)
  await runTest('7. Playwright Export Syntax Verification: complex nested loops + ifText/ifValue + disabled + delayBetween compiles cleanly in V8', async () => {
    const complexYaml = `
execution:
  - scenario: full-pw
variables:
  TARGET_URL: "https://example.com/app"
scenarios:
  full-pw:
    requests:
      - url: "\${TARGET_URL}"
        actions:
          - forEachElement:
              locators: [{ CSS: "tbody > tr" }]
              maxItems: 15
              delayBetween: 200ms
              actions:
                - ifValue:
                    locators: [{ CSS: 'select[name$=".impact"]' }]
                    isEmpty: true
                    then:
                      - select:
                          locators: [{ CSS: 'select[name$=".impact"]' }]
                          nth: "\${loop_index}"
                          value: "4"
                - ifText:
                    locators: [{ CSS: ".badge" }]
                    contains: "Pending"
                    then:
                      - click:
                          locators: [{ CSS: "button.ok" }]
                          nth: "LAST"
          - repeat:
              times: 2
              delayBetween: 100ms
              actions:
                - hover: { locators: [{ CSS: ".menu" }] }
                - pressKey: "Escape"
          - click:
              locators: [{ CSS: ".skip-me" }]
              disabled: true
`;
    const pw = Core.exportToPlaywright(Core.parseYamlDocument(complexYaml, jsyaml));
    assert.strictEqual(pw.ok, true, pw.error);
    new vm.Script(pw.code.replace(/^import .*$/m, ''), { filename: 'exported.spec.ts' });
  });

  // 8. Real W3C DOM probeElement + malformed CSS/XPath
  await runTest('8. Real W3C DOM probeElement: accurate text, value, display:none visibility, scoped lookup & malformed selector safety', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><body>
      <div class="card"><span class="st">Pending</span><input class="val" value="" /></div>
      <div class="card"><span class="st">Approved</span><input class="val" value="95" /></div>
      <div id="secret" style="display:none">Hidden</div>
    </body>`, { url: 'https://app.example.com' });
    const exec = loadBgFunction(dom.window, 'injectExecuteAction');

    const p1 = exec('probeElement', { locators: [{ CSS: '.st' }], scope: { locators: [{ CSS: '.card' }], nth: 1 } }, null, false);
    assert.strictEqual(p1.text, 'Pending');
    const p2 = exec('probeElement', { locators: [{ CSS: '.val' }], scope: { locators: [{ CSS: '.card' }], nth: 2 } }, null, false);
    assert.strictEqual(p2.value, '95');
    const pHid = exec('probeElement', { locators: [{ ID: 'secret' }] }, null, false);
    assert.strictEqual(pHid.visible, false);
    assert.strictEqual(exec('click', { locators: [{ CSS: '[name=unclosed' }] }, null, false).ok, false);
    assert.strictEqual(exec('click', { locators: [{ XPath: '///[[[bad' }] }, null, false).ok, false);
  }, { requiresJsdom: true });

  // 9. FlowBuilder Nested Loop Child Picker + Duplicate Round-Trip
  await runTest('9. Real W3C FlowBuilder: + Select inside loop & duplicate loop round-trip losslessly through ReplayCore', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><body><div id="canvas"></div></body>`, { url: 'https://extension.local/panel.html' });
    const win = dom.window;
    win.jsyaml = jsyaml;
    win.ReplayCore = Core;
    const ctx = vm.createContext(win);
    vm.runInContext(icSrc, ctx);
    vm.runInContext(fbSrc, ctx);

    let latestYaml = '';
    const fb = win.RePlayFlowBuilder.createFlowBuilder({
      container: win.document.getElementById('canvas'),
      onYamlChange: (y) => { latestYaml = y; },
      onTestLocator: () => {},
      onPickElement: () => {},
      onCountElements: () => {},
      onRunFromHere: () => {},
      onNotify: () => {}
    });

    fb.loadFromYaml(`execution:\n  - scenario: nested\nscenarios:\n  nested:\n    requests:\n      - actions:\n          - forEachElement:\n              locators: [{ CSS: "tbody > tr" }]\n              scope: true\n              actions:\n                - click: { locators: [{ CSS: ".btn" }] }\n`);
    [...win.document.querySelectorAll('.flow-child-palette .flow-add-child')].find((b) => b.textContent.includes('+ Select')).click();
    win.document.querySelector('.flow-list > .flow-card[data-path="0"] button[title="Duplicate step"]').click();

    const norm = Core.normalizeActions(Core.parseYamlDocument(latestYaml, jsyaml));
    assert.strictEqual(norm.steps.length, 2);
    assert.strictEqual(norm.steps[0].param.actions.length, 2);
    assert.strictEqual(norm.steps[0].param.actions[1].type, 'select');
  }, { requiresJsdom: true });

  // 10. Real W3C DOM Self-Healing with Shadow DOM + Hidden Decoy + Destructive Guard
  await runTest('10. Real W3C DOM Self-Healing: skips display:none decoy, blocks destructive Delete & heals visible Shadow DOM target', async () => {
    const dom = new JSDOM(`<!DOCTYPE html><body>
      <button style="display:none">Save Profile</button>
      <button id="danger">Delete Account</button>
      <div id="shost"></div>
    </body>`, { url: 'https://app.example.com' });
    const sr = dom.window.document.getElementById('shost').attachShadow({ mode: 'open' });
    let savedClicked = false;
    const realBtn = dom.window.document.createElement('button');
    realBtn.id = 'save-profile-btn';
    realBtn.textContent = 'Save Profile';
    realBtn.addEventListener('click', () => { savedClicked = true; });
    realBtn.getBoundingClientRect = () => ({ left: 10, top: 10, width: 120, height: 36 });
    dom.window.document.getElementById('danger').getBoundingClientRect = () => ({ left: 10, top: 60, width: 120, height: 36 });
    sr.appendChild(realBtn);

    const exec = loadBgFunction(dom.window, 'injectExecuteAction');
    const rSafe = exec('click', { locators: [{ CSS: '.broken-old-save' }], _refName: 'Save Profile' }, null, false);
    assert.strictEqual(rSafe.ok, true, rSafe.error);
    assert.strictEqual(rSafe.healed, true);
    assert.strictEqual(savedClicked, true);
    assert.strictEqual(exec('click', { locators: [{ CSS: '.broken-del' }], _refName: 'Delete' }, null, false).ok, false);
  }, { requiresJsdom: true });

  console.log(`\nAdversarial E2E Result: ${passed} passed, ${skipped} skipped, ${failed} failed.`);
  if (failed > 0) process.exit(1);
})();
