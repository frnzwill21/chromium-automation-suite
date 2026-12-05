# Re:Play (v5.5.2)

**Re:Play** is a Manifest V3 Chromium Side Panel YAML Automation Studio built to pair seamlessly with **Re:Collector**.

## Key Capabilities
- **Taurus YAML & Re:Collector Bridge:** Native support for `Name`, `CSS`, `ID`, `XPath`, `Text`, and Re:Collector ARIA Snapshot `refs:` (`ref: e1`), plus 1-click direct handoff (`RECOLLECTOR_HANDOFF`) and smart clipboard import.
- **Modern SPA & Cross-Frame Engine:** Unified open/closed Shadow DOM piercing, automatic `iframe` (`allFrames`) execution, Radix/Headless UI `pointerdown` click sequences, React controlled `<input>`/`<select>` setters, and instant abort.
- **Control Flow, Native Loops & Smart Element Matching:** `ifVisible` / `ifExists`, `repeat`, `whileVisible`, `forEach`, `forEachElement` (Shadow DOM + multi-match `Text`/`CSS`/`XPath`/`Name`), `nth`/`index` (`1`-based, `"last"`, or `${loop_index}`), `0 = ∞` infinite loop mode (UI `×N` & YAML `times: infinite`), `continueOnError`, `storeVar`, `waitForNetworkIdle`, Batch CSV/JSON runner, and RFC-4180 CSV/JSON data export.
- **Self-Healing, Trace & Playwright Export:** Visibility-checked & destructive-guarded Self-Healing locators with 1-click **Heal YAML**, Visual HTML Trace Report, `chrome.alarms` Scheduler + Webhook POST (10s timeout), and runnable `@playwright/test` `.spec.ts` export.
- **Full-Interaction Smart Recorder (`● Rec` / `Ctrl+Shift+R`):** Auto-reattaches across navigations, masks passwords to `${PASSWORD}`, auto-inserts `waitForVisible` for expandables/popups, and captures Smart Hover, Debounced Scroll, Drag-and-Drop, and `pauseForUser` checkpoints.

## Quick Start
1. Open `chrome://extensions`, enable **Developer mode**, and click **Load unpacked** → select `yaml-automator/`.
2. Open the Side Panel via the toolbar icon or `Ctrl+Shift+Y`.
3. Run tests locally with zero dependencies:
   ```bash
   node yaml-automator/tests/replay.test.js
   node yaml-automator/tests/dom-integration.test.js
   node yaml-automator/tests/adversarial-e2e.test.js
   ```
