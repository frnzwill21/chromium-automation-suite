const assert = require('assert');
const fs = require('fs');
const path = require('path');

const jsyaml = require('../js-yaml.min.js');
const Core = require('../replay-core.js');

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

console.log('=== Re:Play v5.5.2 Automated Test Suite ===');

// 1. Re:Collector Compatibility Tests
test('Re:Collector Captured Interactive Flow parses cleanly (go + pauseFor + click + pressKey Escape)', () => {
  const flowYaml = `
scenarios:
  captured_flow:
    requests:
      - label: Captured Modal Flow
        actions:
          - go: "https://example.com/"
          - pauseFor: 500ms
          - click:
              locators:
                - CSS: "button[data-modal='info']"
          - pauseFor: 350ms
          - pressKey: Escape
`;
  const parsed = Core.parseYamlDocument(flowYaml, jsyaml);
  assert.strictEqual(parsed.ok, true);
  const norm = Core.normalizeActions(parsed);
  assert.strictEqual(norm.ok, true);
  assert.strictEqual(norm.steps.length, 5);
  assert.strictEqual(norm.steps[0].type, 'go');
  assert.strictEqual(norm.steps[4].type, 'pressKey');
  assert.strictEqual(norm.steps[4].param, 'Escape');
  assert.strictEqual(norm.unknownActions.length, 0);
});

test('Re:Collector Element Picker snippet (Name + CSS + XPath) is auto-detected from clipboard', () => {
  const pickerSnippet = `locators:
  - Name: "student_nisn"
  - CSS: "input[name='student_nisn']"
  - XPath: "//input[@name='student_nisn']"
`;
  const detected = Core.detectClipboardPayload(pickerSnippet, jsyaml);
  assert.strictEqual(detected.kind, 'picker_locator');
  assert.strictEqual(detected.locators.length, 3);
  assert.strictEqual(detected.locators[0].Name, 'student_nisn');

  const formatted = Core.formatPickerSnippetAsAction(detected.locators, 'click');
  assert.ok(formatted.includes('- Name: "student_nisn"'));
  assert.ok(formatted.includes('- CSS: "input[name=\'student_nisn\']"'));
});

test('Re:Collector ARIA Snapshot refs map is detected & resolved into locators (ref: e1)', () => {
  const ariaSnapshot = `
snapshot:
  - button "Submit" [ref=e1]
refs:
  e1:
    name: "Submit"
    css: "button.primary-submit"
    xpath: "//button[text()='Submit']"
`;
  const detected = Core.detectClipboardPayload(ariaSnapshot, jsyaml);
  assert.strictEqual(detected.kind, 'aria_refs');
  assert.strictEqual(detected.count, 1);

  const scenarioYaml = `
scenarios:
  use_ref:
    requests:
      - label: Click Submit via Ref
        actions:
          - click:
              ref: "e1"
`;
  const parsed = Core.parseYamlDocument(scenarioYaml, jsyaml);
  const norm = Core.normalizeActions(parsed, { externalRefs: detected.refs });
  assert.strictEqual(norm.ok, true);
  assert.strictEqual(norm.steps[0].param.locators[0].CSS, 'button.primary-submit');
  assert.strictEqual(norm.steps[0].param.locators[1].XPath, "//button[text()='Submit']");
});

// 2. Multi-Request & Multi-Scenario Support
test('Multi-request & multi-scenario YAML executes all requests, not just requests[0]', () => {
  const multiYaml = `
scenarios:
  login:
    requests:
      - label: Step A
        url: "https://example.com/a"
        actions:
          - click:
              locators: [{ CSS: "#a" }]
      - label: Step B
        url: "https://example.com/b"
        actions:
          - click:
              locators: [{ CSS: "#b" }]
  logout:
    requests:
      - label: Step C
        actions:
          - click:
              locators: [{ CSS: "#logout" }]
`;
  const parsed = Core.parseYamlDocument(multiYaml, jsyaml);
  assert.deepStrictEqual(parsed.scenarioNames, ['login', 'logout']);

  const all = Core.normalizeActions(parsed, { scenarioName: '__ALL__' });
  assert.strictEqual(all.steps.length, 5);
  assert.strictEqual(all.steps[2].param, 'https://example.com/b');

  const onlyLogout = Core.normalizeActions(parsed, { scenarioName: 'logout' });
  assert.strictEqual(onlyLogout.steps.length, 1);
  assert.strictEqual(onlyLogout.steps[0].param.locators[0].CSS, '#logout');
});

// 3. Variables, Overrides & Retry Metadata
test('Variable interpolation supports YAML variables, runtime overrides, missing vars & retry clamping', () => {
  const yaml = `
variables:
  HOST: "https://example.com"
  USER: "alice"
scenarios:
  test_vars:
    requests:
      - actions:
          - go: "\${HOST}/login"
          - type:
              locators: [{ Name: "user" }]
              text: "\${USER}"
              retry: 99
              retryDelay: 250ms
          - type:
              locators: [{ Name: "pass" }]
              text: "\${PASSWORD}"
`;
  const parsed = Core.parseYamlDocument(yaml, jsyaml);
  const norm = Core.normalizeActions(parsed, { runtimeVars: { USER: 'bob' } });
  assert.strictEqual(norm.steps[0].param, 'https://example.com/login');
  assert.strictEqual(norm.steps[1].param.text, 'bob');
  assert.strictEqual(norm.steps[1].retry, 5); // clamped max 5
  assert.strictEqual(norm.steps[1].retryDelay, 250);
  assert.deepStrictEqual(norm.missingVars, ['PASSWORD']);
});

// 4. v5.5.2 Batch CSV/JSON Data-Driven Loops
test('parseDatasetCsv handles RFC-4180 quoted commas, escaped quotes, BOM, and CRLF', () => {
  const csv = '\uFEFFNISN,NAMA,CATATAN\r\n001,"Budi, Santoso","Nilai ""A"""\r\n002,Siti,Lulus\r\n';
  const rows = Core.parseDatasetCsv(csv);
  assert.strictEqual(rows.length, 2);
  assert.strictEqual(rows[0].NISN, '001');
  assert.strictEqual(rows[0].NAMA, 'Budi, Santoso');
  assert.strictEqual(rows[0].CATATAN, 'Nilai "A"');
  assert.strictEqual(rows[1].NAMA, 'Siti');
});

test('parseDatasetInput & expandDatasetRuns expand multi-row JSON/CSV into per-row compiled runs', () => {
  const jsonText = JSON.stringify([
    { URL: 'https://example.com/1', TAG: 'one' },
    { URL: 'https://example.com/2', TAG: 'two' }
  ]);
  const ds = Core.parseDatasetInput(jsonText, 'targets.json');
  assert.strictEqual(ds.ok, true);
  assert.strictEqual(ds.rows.length, 2);

  const yaml = `
scenarios:
  batch:
    requests:
      - actions:
          - go: "\${URL}"
          - assertText:
              locators: [{ CSS: "h1" }]
              expected: "\${TAG}"
`;
  const parsed = Core.parseYamlDocument(yaml, jsyaml);
  const expanded = Core.expandDatasetRuns(parsed, { dataset: ds.rows });
  assert.strictEqual(expanded.ok, true);
  assert.strictEqual(expanded.runs.length, 2);
  assert.strictEqual(expanded.totalSteps, 4);
  assert.strictEqual(expanded.runs[0].steps[0].param, 'https://example.com/1');
  assert.strictEqual(expanded.runs[1].steps[1].param.expected, 'two');
});

// 5. Duration Parser & URL Safety
test('parseDurationMs handles ms, s, m, numbers, and clamps extremes', () => {
  assert.strictEqual(Core.parseDurationMs('500ms'), 500);
  assert.strictEqual(Core.parseDurationMs('1.5s'), 1500);
  assert.strictEqual(Core.parseDurationMs('2m'), 120000);
  assert.strictEqual(Core.parseDurationMs(250), 250);
  assert.strictEqual(Core.parseDurationMs('999999999ms'), 300000);
  assert.strictEqual(Core.parseDurationMs('invalid', 777), 777);
});

test('isSafeNavigableUrl allows http/https and blocks javascript/data/file/chrome', () => {
  assert.strictEqual(Core.isSafeNavigableUrl('https://example.com/test'), true);
  assert.strictEqual(Core.isSafeNavigableUrl('http://localhost:3000'), true);
  assert.strictEqual(Core.isSafeNavigableUrl('javascript:alert(1)'), false);
  assert.strictEqual(Core.isSafeNavigableUrl('data:text/html,<h1>x</h1>'), false);
  assert.strictEqual(Core.isSafeNavigableUrl('file:///etc/passwd'), false);
  assert.strictEqual(Core.isSafeNavigableUrl('chrome://settings'), false);
});

// 6. Recorder Security & Unstable ID Filtering
test('sanitizeRecordedValue masks password and sensitive fields into variables', () => {
  const pw = Core.sanitizeRecordedValue('password', 'user_pass', 's3cr3t!');
  assert.strictEqual(pw.masked, true);
  assert.strictEqual(pw.value, '${PASSWORD}');

  const tok = Core.sanitizeRecordedValue('text', 'api_token', 'ghp_12345');
  assert.strictEqual(tok.masked, true);
  assert.strictEqual(tok.value, '${SECRET_VALUE}');

  const normal = Core.sanitizeRecordedValue('text', 'username', 'zaenal');
  assert.strictEqual(normal.masked, false);
  assert.strictEqual(normal.value, 'zaenal');
});

test('isUnstableId filters React, Radix, HeadlessUI, UUID, and random hash IDs', () => {
  assert.strictEqual(Core.isUnstableId(':r1a:'), true);
  assert.strictEqual(Core.isUnstableId('radix-:r4:'), true);
  assert.strictEqual(Core.isUnstableId('headlessui-menu-button-12'), true);
  assert.strictEqual(Core.isUnstableId('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.strictEqual(Core.isUnstableId('submit-login-btn'), false);
  assert.strictEqual(Core.isUnstableId('username'), false);
});

test('buildRecordedYaml emits valid YAML with masked password variable & round-trips', () => {
  const events = [
    { type: 'type', inputType: 'text', name: 'email', css: 'input[name="email"]', xpath: '//input[1]', value: 'a@b.com' },
    { type: 'type', inputType: 'password', name: 'password', css: 'input[name="password"]', xpath: '//input[2]', value: 'mySecret123' },
    { type: 'check', name: 'remember', css: '#remember', xpath: '//input[3]' },
    { type: 'click', name: '', css: 'button[type="submit"]', xpath: '//button' },
    { type: 'pressKey', key: 'Escape' }
  ];
  const yamlOut = Core.buildRecordedYaml(events, 'https://example.com/login');
  assert.ok(!yamlOut.includes('mySecret123'), 'Password leaked into recorded YAML!');
  assert.ok(yamlOut.includes('${PASSWORD}'));
  assert.ok(yamlOut.includes('- Name: "email"'));

  const reparsed = Core.parseYamlDocument(yamlOut, jsyaml);
  assert.strictEqual(reparsed.ok, true);
  const norm = Core.normalizeActions(reparsed, { runtimeVars: { PASSWORD: 'filled' } });
  assert.strictEqual(norm.ok, true);
  assert.strictEqual(norm.steps.length, 7);
});

// 7. Extracted Data CSV / JSON Export (with Row Index)
test('formatExtractedCsv properly escapes commas, quotes, newlines and includes row column', () => {
  const rows = [
    { row: 2, key: 'title', value: 'Hello, "World"\nLine 2', step: 3, scenario: 'demo', timestamp: '2026-12-03T00:00:00Z' }
  ];
  const csv = Core.formatExtractedCsv(rows);
  assert.ok(csv.startsWith('row,key,value,step,scenario,timestamp\n'));
  assert.ok(csv.includes('2,title,"Hello, ""World""\nLine 2"'));
  const json = JSON.parse(Core.formatExtractedJson(rows));
  assert.strictEqual(json[0].row, 2);
});

// 8. All Built-in Presets Validate Cleanly
test('All built-in Re:Play presets parse and normalize with 0 unknown actions', () => {
  for (const [k, preset] of Object.entries(Core.PRESETS)) {
    const parsed = Core.parseYamlDocument(preset.yaml, jsyaml);
    assert.strictEqual(parsed.ok, true, `Preset ${k} failed parse: ${parsed.error}`);
    const norm = Core.normalizeActions(parsed);
    assert.strictEqual(norm.ok, true, `Preset ${k} failed normalize: ${norm.error}`);
    assert.strictEqual(norm.unknownActions.length, 0, `Preset ${k} has unknown actions: ${norm.unknownActions}`);
  }
});

// 9. Static Architecture & Manifest Integrity Checks (v5.5.2)
test('background.js contains allFrames iframe engine, captureVisibleTab, onMessageExternal, Shadow DOM & React/Radix hooks', () => {
  const bg = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
  assert.ok(bg.includes('allFrames: true'), 'Missing cross-frame iframe execution');
  assert.ok(bg.includes('captureVisibleTab'), 'Missing automatic failure screenshot');
  assert.ok(bg.includes('onMessageExternal'), 'Missing direct Re:Collector external handoff listener');
  assert.ok(bg.includes('loc.Name'), 'Missing loc.Name support');
  assert.ok(bg.includes('openOrClosedShadowRoot'), 'Missing closed Shadow DOM support');
  assert.ok(bg.includes('pointerdown'), 'Missing Radix/Headless UI pointerdown dispatch');
  assert.ok(bg.includes('HTMLSelectElement.prototype'), 'Missing React controlled select native setter');
  assert.ok(bg.includes('composed: true'), 'Missing Shadow DOM composed: true');
  assert.ok(bg.includes('interruptibleSleep'), 'Missing instant abort sleep');
});

test('manifest.json is valid MV3 with Re:Play v5.5.2 branding, icons 16/48/128, commands & contextMenus', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8'));
  assert.strictEqual(manifest.manifest_version, 3);
  assert.strictEqual(manifest.name, 'Re:Play');
  assert.strictEqual(manifest.version, '5.5.2');
  assert.ok(manifest.icons['16'] && manifest.icons['48'] && manifest.icons['128']);
  assert.ok(manifest.permissions.includes('contextMenus'));
  assert.ok(manifest.commands['open-sidepanel'] && manifest.commands['toggle-record']);
  for (const sz of ['16', '48', '128']) {
    const iconPath = path.join(__dirname, '..', manifest.icons[sz]);
    assert.ok(fs.existsSync(iconPath), `Missing icon file: ${manifest.icons[sz]}`);
  }
});


// 10. v5.5.2 Control Flow (ifVisible/ifExists, continueOnError, storeVar, waitForNetworkIdle)
test('v5.5.2 Control Flow parses ifVisible branches, continueOnError, storeVar & waitForNetworkIdle without false missingVar warnings', () => {
  const cfYaml = `
scenarios:
  control_flow_test:
    requests:
      - label: Branch & Dynamic Var
        actions:
          - waitForNetworkIdle:
              quietMs: 400
              timeout: 5000
          - storeVar:
              name: "DYNAMIC_ID"
              value: "42"
          - ifVisible:
              locators:
                - CSS: ".modal"
              then:
                - click:
                    locators: [{ CSS: ".close" }]
                    continueOnError: true
              else:
                - pauseFor: 100ms
          - extractText:
              locators: [{ CSS: "h1" }]
              saveAs: "PAGE_TITLE"
          - assertText:
              locators: [{ CSS: ".echo" }]
              expected: "\${DYNAMIC_ID}-\${PAGE_TITLE}"
`;
  const parsed = Core.parseYamlDocument(cfYaml, jsyaml);
  assert.strictEqual(parsed.ok, true);
  const norm = Core.normalizeActions(parsed);
  assert.strictEqual(norm.ok, true);
  assert.strictEqual(norm.unknownActions.length, 0);
  // DYNAMIC_ID and PAGE_TITLE are produced dynamically by storeVar/extractText -> not flagged missing!
  assert.deepStrictEqual(norm.missingVars, []);
  const ifStep = norm.steps.find((st) => st.type === 'ifVisible');
  assert.ok(ifStep && ifStep.param.then.length === 1 && ifStep.param.else.length === 1);
  assert.strictEqual(ifStep.param.then[0].continueOnError, true);
});


test('v5.5.2 critic fixes: race-free runNavigationAndWait, skipTopFrame, stepSessionVars & editor white-space: pre', () => {
  const bg = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../panel.css'), 'utf8');
  assert.ok(bg.includes('async function runNavigationAndWait('), 'Missing race-free runNavigationAndWait');
  assert.ok(bg.includes('skipTopFrame && window === window.top'), 'Missing skipTopFrame double-exec guard');
  assert.ok(bg.includes('stepSessionVars'), 'Missing persistent stepSessionVars in Step-by-Step mode');
  assert.ok(css.includes('white-space: pre;'), 'Missing white-space: pre on yaml-editor');
});


test('v5.5.2 critic ronde 2 fixes: recorder auto-reattach, shortcut YAML flush, batch skip progress & scoped ifVisible', () => {
  const bg = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
  const pjs = fs.readFileSync(path.join(__dirname, '../panel.js'), 'utf8');
  assert.ok(bg.includes('Recorder re-attached after navigation'), 'Missing recorder auto-reattach on navigation');
  assert.ok(bg.includes('const remainingInRow = steps.length - i;'), 'Missing batch skip progress advancement');
  assert.ok(bg.includes('delete condOnly.then;'), 'Missing scoped condition variable resolution');
  assert.ok(pjs.includes('else if (wasRecording)'), 'Missing Ctrl+Shift+R stop-recording YAML flush');
});


test('v5.5.2 critic ronde 3 fixes: tabs.onRemoved recorder cleanup & Tab key auto-save dispatch', () => {
  const bg = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
  const pjs = fs.readFileSync(path.join(__dirname, '../panel.js'), 'utf8');
  assert.ok(bg.includes('chrome.tabs?.onRemoved?.addListener'), 'Missing tabs.onRemoved recording cleanup');
  assert.ok(pjs.includes("yamlEditor.dispatchEvent(new Event('input', { bubbles: true }))"), 'Missing Tab auto-save input dispatch');
});


test('v5.5.2 Playwright export compiles Re:Play YAML (including ifVisible & pressKey) into runnable .spec.ts', () => {
  const parsed = Core.parseYamlDocument(Core.PRESETS.recollector_bridge.yaml, jsyaml);
  const res = Core.exportToPlaywright(parsed);
  assert.strictEqual(res.ok, true);
  assert.ok(res.code.includes("import { test, expect } from '@playwright/test';"));
  assert.ok(res.code.includes("await page.goto("));
  assert.ok(res.code.includes("if (await page.locator"));
  assert.ok(res.code.includes("await expect("));
});

test('v5.5.2 Visual HTML Trace Report renders timeline bars, HEALED badges & escapes XSS', () => {
  const html = Core.buildTraceHtmlReport({
    status: 'completed',
    durationMs: 420,
    startedAt: '2026-12-03T09:00:00Z',
    traceSteps: [
      { type: 'go', status: 'passed', durationMs: 300, detail: 'https://example.com' },
      { type: 'click', status: 'passed', durationMs: 120, detail: '<button>', healed: true }
    ],
    extracted: [{ row: 1, key: 'title', value: '<script>alert(1)</script>' }]
  });
  assert.ok(html.includes('Re:Play v4.0 Trace Report'));
  assert.ok(html.includes('HEALED'));
  assert.ok(!html.includes('<script>alert(1)</script>'), 'Unescaped HTML/XSS in Trace Report!');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});

test('v5.5.2 manifest & background include alarms scheduler, webhook delivery & selfHealElement', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '../manifest.json'), 'utf8'));
  const bg = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
  assert.ok(manifest.permissions.includes('alarms'), 'Missing alarms permission');
  assert.ok(bg.includes('chrome.alarms?.onAlarm?.addListener'), 'Missing alarm listener');
  assert.ok(bg.includes('sendWebhookIfConfigured'), 'Missing webhook delivery');
  assert.ok(bg.includes('function selfHealElement('), 'Missing self-healing locator engine');
});


test('v5.5.2 expandable & popup recorder auto-inserts waitForVisible + retry: 1 and detects [aria-expanded]/[data-state]', () => {
  const bg = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
  assert.ok(bg.includes('[aria-expanded], [aria-haspopup], [data-state]'), 'Missing expandable attributes in recorder closest()');
  const events = [
    { type: 'click', name: '', css: 'div[aria-expanded="false"]', xpath: '//div[1]', isTrigger: true, inPopup: false },
    { type: 'click', name: '', css: '[role="dialog"] button.confirm', xpath: '//button[2]', isTrigger: false, inPopup: true }
  ];
  const yamlOut = Core.buildRecordedYaml(events, 'https://example.com/');
  assert.ok(yamlOut.includes('- waitForVisible:'), 'Missing auto-inserted waitForVisible before popup click');
  assert.ok(yamlOut.includes('retry: 1'), 'Missing retry: 1 on popup click');
  const parsed = Core.parseYamlDocument(yamlOut, jsyaml);
  assert.strictEqual(parsed.ok, true);
  const norm = Core.normalizeActions(parsed);
  assert.strictEqual(norm.ok, true);
  assert.ok(norm.steps.some((s) => s.type === 'waitForVisible'));
});


test('v5.5.2 red-team hardening: Playwright unique/safe identifiers, CSV prototype denylist & formula neutralization', () => {
  // 1. Duplicate saveAs + reserved keyword + leading digit
  const yaml = `
scenarios:
  rt:
    requests:
      - actions:
          - extractText: { locators: [{ CSS: "h1" }], saveAs: "title" }
          - extractText: { locators: [{ CSS: "h2" }], saveAs: "title" }
          - storeVar: { name: "class", value: "12A" }
          - storeVar: { name: "123num", value: "abc" }
`;
  const pw = Core.exportToPlaywright(Core.parseYamlDocument(yaml, jsyaml));
  assert.strictEqual(pw.ok, true);
  assert.ok(pw.code.includes('const title =') && pw.code.includes('const title_2 ='));
  assert.ok(pw.code.includes('const var_class =') && pw.code.includes('const var_123num ='));

  // 2. Prototype keys blocked in CSV
  const ds = Core.parseDatasetInput('__proto__,constructor,prototype,URL\np,c,pr,https://example.com\n', 't.csv');
  assert.deepStrictEqual(ds.columns, ['URL']);

  // 3. CSV formula injection neutralized
  const csv = Core.formatExtractedCsv([{ row: 1, key: 'c', value: '=HYPERLINK("http://x","y")', step: 1 }]);
  assert.ok(csv.includes('"\'=HYPERLINK'));
});


test('v5.5.2 red-team ronde 2: JSON prototype denylist, Playwright dynamic template vars & webhook AbortController timeout', () => {
  const evilJson = '[{"__proto__":{"p":1},"constructor":"bad","prototype":"bad","URL":"https://example.com"}]';
  const ds = Core.parseDatasetInput(evilJson, 'evil.json');
  assert.strictEqual(ds.ok, true);
  assert.deepStrictEqual(ds.columns, ['URL']);

  const chainYaml = `
scenarios:
  chain:
    requests:
      - actions:
          - extractText: { locators: [{ CSS: "h1" }], saveAs: "heading" }
          - assertText: { locators: [{ CSS: ".echo" }], expected: "\${heading}" }
`;
  const pw = Core.exportToPlaywright(Core.parseYamlDocument(chainYaml, jsyaml));
  assert.strictEqual(pw.ok, true);
  assert.ok(pw.code.includes('toContainText(`${heading}`)'), `Expected dynamic template literal, got:\n${pw.code}`);

  const bg = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
  assert.ok(bg.includes('signal: ctrl.signal'), 'Missing AbortController timeout on webhook fetch');
});


test('v5.5.2 UI/UX polish: 2-tier editor toolbar, + Step snippet inserter, collapsible Vars drawers & in-panel shortcuts', () => {
  const html = fs.readFileSync(path.join(__dirname, '../panel.html'), 'utf8');
  const pjs = fs.readFileSync(path.join(__dirname, '../panel.js'), 'utf8');
  assert.ok(html.includes('id="insertStepSelect"'), 'Missing + Step quick inserter');
  assert.ok(html.includes('class="collapsible-card"'), 'Missing collapsible Batch/Schedule drawers');
  assert.ok(pjs.includes('STEP_SNIPPETS') && pjs.includes('updateThemeIcon'), 'Missing step snippets or dynamic theme icon');
});


test('v5.5.2 full-interaction: hover, scrollTo, dragAndDrop & pauseForUser record, compile & export to Playwright', () => {
  const events = [
    { type: 'hover', name: '', css: '.nav-dropdown', xpath: '//li[1]' },
    { type: 'click', name: '', css: '.nav-dropdown a.sub', xpath: '//a[1]' },
    { type: 'scrollTo', y: 640 },
    { type: 'dragAndDrop', source: { css: '#card-1', xpath: '//div[1]' }, target: { css: '#col-done', xpath: '//div[2]' } },
    { type: 'pauseForUser', message: 'Complete 2FA then click Resume' }
  ];
  const yamlOut = Core.buildRecordedYaml(events, 'https://example.com/');
  const parsed = Core.parseYamlDocument(yamlOut, jsyaml);
  assert.strictEqual(parsed.ok, true);
  const norm = Core.normalizeActions(parsed);
  assert.strictEqual(norm.ok, true);
  assert.strictEqual(norm.unknownActions.length, 0);
  const pw = Core.exportToPlaywright(parsed);
  assert.strictEqual(pw.ok, true);
  assert.ok(pw.code.includes('.hover()'), 'Missing hover() in Playwright export');
  assert.ok(pw.code.includes('.dragTo('), 'Missing dragTo() in Playwright export');
  assert.ok(pw.code.includes('await page.pause()'), 'Missing page.pause() in Playwright export');
});


test('v5.5.2 native loops: repeat, whileVisible, forEach & UI repeatCount compile and export to Playwright', () => {
  const loopYaml = `
scenarios:
  loop_demo:
    requests:
      - actions:
          - repeat:
              times: 3
              actions:
                - click: { locators: [{ CSS: ".load-more" }] }
          - whileVisible:
              locators: [{ CSS: ".next-btn" }]
              maxIterations: 10
              actions:
                - click: { locators: [{ CSS: ".next-btn" }] }
          - forEach:
              items: ["alpha", "beta"]
              as: "kw"
              actions:
                - type: { locators: [{ Name: "q" }], text: "\${kw}-\${loop_index}" }
`;
  const parsed = Core.parseYamlDocument(loopYaml, jsyaml);
  assert.strictEqual(parsed.ok, true);
  const norm = Core.normalizeActions(parsed);
  assert.strictEqual(norm.ok, true);
  assert.strictEqual(norm.unknownActions.length, 0);
  assert.deepStrictEqual(norm.missingVars, []);

  const expanded = Core.expandDatasetRuns(parsed, { repeatCount: 3 });
  assert.strictEqual(expanded.runs.length, 3);
  assert.strictEqual(expanded.runs[2].rowVars.loop_index, '3');

  const pw = Core.exportToPlaywright(parsed);
  assert.strictEqual(pw.ok, true);
  assert.ok(pw.code.includes('for (let loop_index = 1; loop_index <= 3; loop_index++)'));
  assert.ok(pw.code.includes('isVisible()'));
  assert.ok(pw.code.includes('for (const kw of ["alpha","beta"])'));
});


test('v5.5.2 loop critic fixes: forEach blocks __proto__ as-name & background restores nested loop_index', () => {
  const evilForEach = `
scenarios:
  s:
    requests:
      - actions:
          - forEach:
              items: ["a"]
              as: "__proto__"
              actions:
                - pauseFor: 10ms
`;
  const norm = Core.normalizeActions(Core.parseYamlDocument(evilForEach, jsyaml));
  assert.strictEqual(norm.ok, true);
  assert.strictEqual(norm.steps[0].param.as, 'item');

  const bg = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
  assert.ok(bg.includes('const prevLoopIdx = sessionVars.loop_index;'), 'Missing nested loop_index save/restore');
});


test('v5.5.2 infinite loops: repeat times:infinite & whileVisible maxIterations:0 compile and export cleanly', () => {
  const infYaml = `
scenarios:
  inf_demo:
    requests:
      - actions:
          - repeat:
              times: infinite
              actions:
                - pauseFor: 100ms
          - whileVisible:
              locators: [{ CSS: ".next" }]
              maxIterations: 0
              actions:
                - click: { locators: [{ CSS: ".next" }] }
`;
  const parsed = Core.parseYamlDocument(infYaml, jsyaml);
  const norm = Core.normalizeActions(parsed);
  assert.strictEqual(norm.ok, true);
  assert.strictEqual(norm.steps[0].param.times, 0);
  assert.strictEqual(norm.steps[1].param.maxIterations, 0);

  const pw = Core.exportToPlaywright(parsed);
  assert.strictEqual(pw.ok, true);
  assert.ok(pw.code.includes('for (let loop_index = 1; ; loop_index++)'));
  assert.ok(pw.code.includes('for (let loop_index_2 = 1; await page.locator(".next").isVisible(); loop_index_2++)'));
});


test('v5.5.2 infinite-loop safety: empty-body guard, 50ms yield, dataset mutual exclusion & 500-line log cap', () => {
  const bg = fs.readFileSync(path.join(__dirname, '../background.js'), 'utf8');
  const pjs = fs.readFileSync(path.join(__dirname, '../panel.js'), 'utf8');
  assert.ok(bg.includes('Infinite repeat requires at least 1 action.'), 'Missing empty infinite repeat guard');
  assert.ok(bg.includes('completedGlobal = 0;'), 'Missing cycle progress reset');
  assert.ok(pjs.includes('datasetRows.length === 0 && parseInt(runRepeatInput?.value, 10) === 0'), 'Missing dataset mutual exclusion');
  assert.ok(pjs.includes('if (logEntries.length > 500)'), 'Missing 500-line log cap');
});


test('v5.5.2 forEachElement & nth compile cleanly and export .count() + .nth() to Playwright', () => {
  const yaml = `
scenarios:
  rep_cards:
    requests:
      - actions:
          - forEachElement:
              locators: [{ CSS: ".card button.detail" }]
              actions:
                - click:
                    locators: [{ CSS: ".card button.detail" }]
                    nth: "\${loop_index}"
                - extractText:
                    locators: [{ CSS: ".card h3" }]
                    nth: "\${loop_index}"
                    saveAs: "card_title"
`;
  const parsed = Core.parseYamlDocument(yaml, jsyaml);
  const norm = Core.normalizeActions(parsed);
  assert.strictEqual(norm.ok, true);
  assert.strictEqual(norm.unknownActions.length, 0);
  assert.deepStrictEqual(norm.missingVars, []);

  const pw = Core.exportToPlaywright(parsed);
  assert.strictEqual(pw.ok, true);
  assert.ok(pw.code.includes('await page.locator(".card button.detail").count()'));
  assert.ok(pw.code.includes('.nth(Number(loop_index) - 1).click()'));
});


test('v5.5.2 nth critic fixes: probeElement/highlight forward nth & selfHealElement skips explicit nth', () => {
  const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
  assert.ok(bg.includes("probeElement', { locators, frame: frameFilter, nth:"), 'waitFor* must forward nth to probeElement');
  assert.ok(bg.includes("probeElement', { locators: locs, frame: resolvedCond?.frame || null, nth:"), 'whileVisible/ifVisible must forward nth to probeElement');
  assert.ok(bg.includes("const hasExplicitNth = nthArg !== null"), 'selfHealElement must be skipped when nth is explicitly set');
  assert.ok(bg.includes("if (!el && !hasExplicitNth &&"), 'selfHealElement guard must include !hasExplicitNth');
});


test('v5.5.2 critic fixes: nested forEachElement Playwright export restores outer loop_index, respects maxItems & case-insensitive LAST', () => {
  const nestedYaml = `
execution:
  - scenario: nested-pw
scenarios:
  nested-pw:
    requests:
      - url: https://example.com
        actions:
          - forEachElement:
              locators: [{ CSS: ".card" }]
              maxItems: 10
              actions:
                - forEachElement:
                    locators: [{ CSS: ".tag" }]
                    maxItems: 0
                    actions:
                      - click:
                          locators: [{ CSS: ".tag" }]
                          nth: "\${loop_index}"
                - click:
                    locators: [{ CSS: ".card-close" }]
                    nth: "\${loop_index}"
                - click:
                    locators: [{ CSS: ".footer-btn" }]
                    nth: "LAST"
`;
  const pw = Core.exportToPlaywright(Core.parseYamlDocument(nestedYaml, jsyaml));
  assert.strictEqual(pw.ok, true, pw.error);
  assert.ok(pw.code.includes('Math.min(loop_count, 10)'), 'maxItems: 10 should emit Math.min cap');
  assert.ok(pw.code.includes('.last()'), 'Case-insensitive LAST should emit .last()');
  // Outer click after inner loop must reference outer loop_index, NOT inner loop_index_2
  const closeLine = pw.code.split('\n').find((l) => l.includes('.card-close'));
  assert.ok(closeLine && closeLine.includes('.nth(Number(loop_index) - 1)'), `Outer step should restore loop_index, got: ${closeLine}`);
});


test('v5.5.2 generalizeLocator converts row-specific Name/CSS/XPath into multi-row patterns', () => {
  const g1 = Core.generalizeLocator({ Name: 'EO19oA6vGx.implementation' });
  assert.strictEqual(g1.changed, true);
  assert.strictEqual(g1.CSS, '[name$=".implementation"]');

  const g2 = Core.generalizeLocator({ CSS: 'select[name="EO19oA6vGx.impact"]' });
  assert.strictEqual(g2.changed, true);
  assert.strictEqual(g2.CSS, 'select[name$=".impact"]');

  const g3 = Core.generalizeLocator({ CSS: 'tbody > tr:nth-of-type(1) > td:nth-of-type(5) > button' });
  assert.strictEqual(g3.changed, true);
  assert.strictEqual(g3.CSS, 'tbody > tr > td > button');

  const g4 = Core.generalizeLocator({ XPath: '//table/tbody/tr[1]/td[5]/button' });
  assert.strictEqual(g4.changed, true);
  assert.strictEqual(g4.XPath, '//table/tbody/tr/td[5]/button');
});

test('v5.5.2 per-step execution controls & Visual Flow Studio UI are wired & MV3 CSP-safe', () => {
  const ctrlYaml = `
execution:
  - scenario: ctrl
scenarios:
  ctrl:
    requests:
      - url: https://example.com
        actions:
          - click:
              locators: [{ CSS: "button.save" }]
              delayBefore: 250ms
              delayAfter: 400ms
              interactionMode: "dblclick"
              scrollBehavior: "smooth"
              disabled: true
          - type:
              locators: [{ CSS: "input" }]
              text: "abc"
              typingDelay: 45
`;
  const norm = Core.normalizeActions(Core.parseYamlDocument(ctrlYaml, jsyaml));
  const s0 = norm.steps[1]; // step 0 is implicit go
  assert.strictEqual(s0.disabled, true);
  assert.strictEqual(s0.delayBefore, 250);
  assert.strictEqual(s0.delayAfter, 400);
  assert.strictEqual(s0.interactionMode, 'dblclick');
  assert.strictEqual(s0.scrollBehavior, 'smooth');
  assert.strictEqual(norm.steps[2].typingDelay, 45);

  const html = fs.readFileSync(path.join(__dirname, '..', 'panel.html'), 'utf8');
  assert.ok(html.includes('id="flowCanvas"') && html.includes('id="controlsDrawer"') && html.includes('flow-builder.js'));
  assert.ok(!/\son(click|change|input)=/i.test(html), 'panel.html must remain 100% MV3 CSP-safe (no inline event handlers)');
});


test('v5.5.2 critic fixes: disabled step exports as comment in Playwright, pauseFor reads object duration, no per-keystroke Flow rebuild', () => {
  const y = `
execution:
  - scenario: dis
scenarios:
  dis:
    requests:
      - url: https://example.com
        actions:
          - click:
              locators: [{ CSS: "button.skip-me" }]
              disabled: true
          - pauseFor:
              duration: 250ms
              delayAfter: 100ms
`;
  const pw = Core.exportToPlaywright(Core.parseYamlDocument(y, jsyaml));
  assert.strictEqual(pw.ok, true, pw.error);
  assert.ok(pw.code.includes('// [disabled] click'), 'Disabled step must export as comment');
  assert.ok(!pw.code.includes("button.skip-me"), 'Disabled step selector must not be emitted as active code');

  const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
  assert.ok(bg.includes("param.duration ?? param.ms"), 'pauseFor must parse object duration');
  assert.ok(!bg.includes("el.scrollIntoView({ behavior: 'instant'"), 'No hardcoded instant scrollIntoView calls should remain');

  const fb = fs.readFileSync(path.join(__dirname, '..', 'flow-builder.js'), 'utf8');
  assert.ok(fb.includes("if (typeof list[idx] === 'string'"), 'ensureObjectParam must handle bare string actions');
  assert.ok(fb.includes("valKey: 'quietMs'"), 'waitForNetworkIdle must use quietMs');

  const pj = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  assert.ok(pj.includes("if (tabName === 'flow') syncFlowFromYaml();"), 'Flow view must sync on tab switch');
});


test('v5.5.2 critic fixes: no undefined saveYaml() in panel.js, Flow tab opens after record/import & implicitUrlOffset aligns live status', () => {
  const pj = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  assert.ok(!/\bsaveYaml\s*\(/.test(pj), 'panel.js must NOT call undefined saveYaml()');
  assert.ok(pj.includes('syncingFromFlow = false;') && pj.includes('finally {'), 'syncingFromFlow must reset in finally block');
  assert.ok(pj.includes("switchTab('flow');"), 'Recording stop & scenario import must switch to Visual Flow tab');

  const fb = fs.readFileSync(path.join(__dirname, '..', 'flow-builder.js'), 'utf8');
  assert.ok(fb.includes('implicitUrlOffset = sc.requests[0].url ? 1 : 0'), 'FlowBuilder must track implicitUrlOffset');
  assert.ok(fb.includes('const cardIdx = stepIdx - implicitUrlOffset'), 'setStepStatus must align cardIdx with implicitUrlOffset');
});


test('v5.5.2 polish: loop & branch blocks preserve delayBefore/delayAfter & Step mode highlights Flow cards', () => {
  const y = `
execution:
  - scenario: loop-delay
scenarios:
  loop-delay:
    requests:
      - actions:
          - forEachElement:
              locators: [{ CSS: ".row" }]
              delayBefore: 300ms
              delayAfter: 500ms
              actions:
                - click: { locators: [{ CSS: ".row" }], nth: "\${loop_index}" }
`;
  const norm = Core.normalizeActions(Core.parseYamlDocument(y, jsyaml));
  assert.strictEqual(norm.steps[0].delayBefore, 300);
  assert.strictEqual(norm.steps[0].delayAfter, 500);

  const pj = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  assert.ok(pj.includes("flowBuilder?.setStepStatus?.(curIdx, 'running');"), 'Step mode must highlight active Flow card');
});


test('v5.5.2 Beyond-Industry controls: breakpoints, scoped forEachElement, ifText/ifValue & skipIfFilled compile & export cleanly', () => {
  const y = `
execution:
  - scenario: v51
scenarios:
  v51:
    requests:
      - actions:
          - forEachElement:
              locators: [{ CSS: "tbody > tr" }]
              scope: true
              breakpoint: true
              actions:
                - ifValue:
                    locators: [{ CSS: 'select[name$=".impact"]' }]
                    isEmpty: true
                    then:
                      - select:
                          locators: [{ CSS: 'select[name$=".impact"]' }]
                          value: "4"
                          skipIfFilled: true
                - ifText:
                    locators: [{ CSS: ".status" }]
                    contains: "Pending"
                    then:
                      - click: { locators: [{ CSS: "button.approve" }] }
`;
  const parsed = Core.parseYamlDocument(y, jsyaml);
  const norm = Core.normalizeActions(parsed);
  assert.strictEqual(norm.steps[0].breakpoint, true);
  assert.strictEqual(norm.steps[0].param.scope, true);
  assert.strictEqual(norm.steps[0].param.actions[0].type, 'ifValue');
  assert.strictEqual(norm.steps[0].param.actions[0].param.then[0].skipIfFilled, true);
  assert.strictEqual(norm.steps[0].param.actions[1].type, 'ifText');

  const pw = Core.exportToPlaywright(parsed);
  assert.strictEqual(pw.ok, true, pw.error);
  assert.ok(pw.code.includes('.inputValue()'), 'ifValue should export inputValue() check');
  assert.ok(pw.code.includes('.includes("Pending")'), 'ifText should export includes() check');

  // Verify panel.html IDs, message types & MV3 CSP
  const html = fs.readFileSync(path.join(__dirname, '..', 'panel.html'), 'utf8');
  const pj = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
  const ids = [...pj.matchAll(/\$\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]);
  const missing = ids.filter((id) => !html.includes(`id="${id}"`));
  assert.deepStrictEqual(missing, [], `Missing HTML IDs: ${missing.join(', ')}`);
  assert.ok(bg.includes("function injectElementPicker()"), 'background.js must include in-app Element Picker');
  assert.ok(!/\son(click|change|input)=/i.test(html), 'panel.html must remain 100% MV3 CSP-safe');
});


test('v5.5.2 Bespoke Vector Icon System: zero emojis across all UI & runtime files and icons.js loaded', () => {
  const emojiRe = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{26FF}]/u;
  for (const fn of ['panel.html', 'flow-builder.js', 'panel.js', 'background.js', 'icons.js']) {
    const content = fs.readFileSync(path.join(__dirname, '..', fn), 'utf8');
    assert.strictEqual(emojiRe.test(content), false, `Emoji found in ${fn} — must use RePlayIcons SVG instead`);
  }
  const html = fs.readFileSync(path.join(__dirname, '..', 'panel.html'), 'utf8');
  assert.ok(html.includes('<script src="icons.js"></script>'), 'panel.html must load icons.js');
});


test('v5.5.2 critic fixes: inline Save Flow bar (no window.prompt), scoped waitFor*, allFrames Element Picker & resumeCard hide on done', () => {
  const pj = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'panel.html'), 'utf8');
  const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
  assert.strictEqual(pj.includes('window.prompt'), false, 'panel.js must NOT use window.prompt in Side Panel');
  assert.ok(html.includes('id="saveFlowBar"') && html.includes('id="saveFlowNameInput"'), 'Inline Save Flow bar must exist');
  assert.ok(bg.includes("nth: param?.nth ?? param?.index ?? null, scope: sessionVars.__scope || null"), 'waitFor* must forward scope');
  assert.ok(bg.includes("target: { tabId: tab.id, allFrames: true }, func: injectElementPicker"), 'Element Picker must support allFrames');
});


test('v5.5.2 Dual-Mode Studio (User | Dev): mode switcher, Automa workflow cards & speed presets wired cleanly', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'panel.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'panel.css'), 'utf8');
  const pj = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  assert.ok(html.includes('id="btnModeUser"') && html.includes('id="btnModeDev"'), 'Header must include User/Dev mode switch');
  assert.ok(html.includes('id="userWorkflowGrid"') && html.includes('id="btnSpeedCareful"'), 'User mode must include Automa workflow cards & speed presets');
  assert.ok(css.includes('body[data-mode="user"] .dev-only'), 'CSS must isolate dev-only controls in User mode');
  assert.ok(pj.includes('function applyUiMode(') && pj.includes('function renderUserWorkflowCards('), 'panel.js must implement Dual-Mode switching & workflow cards');
});


test('v5.5.2 Interactive Loop Studio: delayBetween compiles on all loops, COUNT_ELEMENTS & LOOP_PROGRESS wired cleanly', () => {
  const y = `
execution:
  - scenario: loop-ux
scenarios:
  loop-ux:
    requests:
      - actions:
          - repeat:
              times: 3
              delayBetween: 250ms
              actions:
                - pauseFor: 100ms
          - forEachElement:
              locators: [{ CSS: ".item" }]
              delayBetween: 300ms
              actions:
                - click: { locators: [{ CSS: ".item" }], nth: "\${loop_index}" }
          - forEach:
              items: ["alpha", "beta"]
              as: "val"
              delayBetween: 150ms
              actions:
                - pauseFor: 50ms
`;
  const norm = Core.normalizeActions(Core.parseYamlDocument(y, jsyaml));
  assert.strictEqual(norm.steps[0].param.delayBetween, 250);
  assert.strictEqual(norm.steps[1].param.delayBetween, 300);
  assert.strictEqual(norm.steps[2].param.delayBetween, 150);

  const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
  const fb = fs.readFileSync(path.join(__dirname, '..', 'flow-builder.js'), 'utf8');
  const pj = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  assert.ok(bg.includes("msg.type === 'COUNT_ELEMENTS'") && bg.includes("type: 'LOOP_PROGRESS'"), 'background.js must handle COUNT_ELEMENTS & emit LOOP_PROGRESS');
  assert.ok(fb.includes('setLoopProgress') && fb.includes('Count on Page') && fb.includes('loop-tags-wrap'), 'flow-builder.js must provide interactive loop controls');
  assert.ok(pj.includes("msg.type === 'LOOP_PROGRESS'") && pj.includes('onCountElements'), 'panel.js must connect LOOP_PROGRESS & COUNT_ELEMENTS');
});


test('v5.5.2 critic fixes: User mode ignores hidden runRepeatInput, nested loops guard LOOP_PROGRESS & Playwright exports delayBetween', () => {
  const y = `
execution:
  - scenario: pw-gap
scenarios:
  pw-gap:
    requests:
      - actions:
          - repeat:
              times: 3
              delayBetween: 350ms
              actions:
                - click: { locators: [{ CSS: ".btn" }] }
`;
  const pw = Core.exportToPlaywright(Core.parseYamlDocument(y, jsyaml));
  assert.strictEqual(pw.ok, true, pw.error);
  assert.ok(pw.code.includes('await page.waitForTimeout(350);'), 'Playwright loop export must include delayBetween');

  const pj = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  const bg = fs.readFileSync(path.join(__dirname, '..', 'background.js'), 'utf8');
  assert.ok(pj.includes("currentUiMode === 'user' ? 1 :"), 'User mode must ignore hidden runRepeatInput');
  assert.ok(bg.includes("if (isTopLoop) broadcast({ type: 'LOOP_PROGRESS'"), 'Nested loops must not overwrite outer LOOP_PROGRESS');
});


test('v5.5.2 UI/UX Overhaul: zero undefined CSS variables, flex tabs-bar, hover-reveal actions & no duplicate workflow dropdown in User Mode', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'panel.css'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'panel.html'), 'utf8');
  const defined = new Set([...css.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]));
  const used = new Set([...css.matchAll(/var\((--[a-zA-Z0-9_-]+)\)/g)].map((m) => m[1]));
  const undef = [...used].filter((v) => !defined.has(v));
  assert.deepStrictEqual(undef, [], `Undefined CSS custom properties: ${undef.join(', ')}`);
  assert.ok(/\.tabs-bar\s*\{\s*display:\s*flex;/m.test(css), '.tabs-bar must use flex instead of hardcoded 4-col grid');
  assert.ok(html.includes('id="flowLibrarySelect" class="select-input dev-only"'), 'Saved Flows dropdown must be hidden in User Mode to avoid duplicating workflow cards');
});


test('v5.5.2 Accessibility & Custom Shortcuts: text scale, high contrast, reduced motion, always-show card actions & rebindable shortcuts wired cleanly', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'panel.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'panel.css'), 'utf8');
  const pj = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  const fb = fs.readFileSync(path.join(__dirname, '..', 'flow-builder.js'), 'utf8');

  assert.ok(html.includes('id="a11yDrawer"') && html.includes('id="btnToggleA11y"') && html.includes('id="shortcutsList"'), 'Accessibility drawer & shortcuts list must exist');
  assert.ok(css.includes('body[data-contrast="high"]') && css.includes('body[data-motion="reduced"]') && css.includes('body[data-scale="large"]') && css.includes(':focus-visible'), 'CSS must support high contrast, reduced motion, text scale & focus-visible');
  assert.ok(pj.includes('formatKeyCombo') && pj.includes('chrome://extensions/shortcuts'), 'panel.js must support custom shortcut capture & Chrome global shortcuts link');
  assert.ok(fb.includes('head.tabIndex = 0') && fb.includes("e.key === 'Enter' || e.key === ' '"), 'Flow cards must be keyboard-accessible');
});


test('v5.5.2 keyboard & shortcut critic fixes: head target guard, modifier requirement, conflict check & dynamic Run kbd-hint', () => {
  const fb = fs.readFileSync(path.join(__dirname, '..', 'flow-builder.js'), 'utf8');
  const pj = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  assert.ok(fb.includes('if (e.target !== head) return;'), 'Card header keydown must ignore child button targets');
  assert.ok(pj.includes('Use Ctrl, Alt, or F1–F12 for shortcuts.') && pj.includes('is already used by'), 'Shortcut capture must guard modifiers & duplicates');
  assert.ok(pj.includes('function updateRunKbdHint()'), 'Run button kbd-hint must sync dynamically');
});


test('v5.5.2 360px Side Panel ergonomics: controls pill in context-strip, 2-col shortcuts grid, active A11y toggle & Esc drawer close', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'panel.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'panel.css'), 'utf8');
  const pj = fs.readFileSync(path.join(__dirname, '..', 'panel.js'), 'utf8');
  const hdrEnd = html.indexOf('</header>');
  const ctxEnd = html.indexOf('<!-- Collapsible Accessibility');
  const ctrlIdx = html.indexOf('id="btnToggleControls"');
  assert.ok(ctrlIdx > hdrEnd && ctrlIdx < ctxEnd, 'btnToggleControls must live inside .context-strip to keep 360px header overflow-free');
  assert.ok(css.includes('.icon-btn[aria-expanded="true"]') && css.includes('max-height: 52vh'), 'CSS must style active drawer toggle & cap drawer height');
  assert.ok(pj.includes("if (e.key === 'Escape') {") && pj.includes("a11yDrawer.classList.add('hidden')"), 'Escape key must close open drawers');
});

console.log(`\nResult: ${passed} passed, ${failed} failed.`);
if (failed > 0) process.exit(1);
