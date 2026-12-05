# Chromium Automation & Extraction Suite

[![Automated Test Suite](https://github.com/frnzwill21/chromium-automation-suite/actions/workflows/test.yml/badge.svg)](https://github.com/frnzwill21/chromium-automation-suite/actions/workflows/test.yml)


A monorepo suite of two tightly integrated **Manifest V3 Chromium extensions** sharing the **Midnight Slate & Daylight Paper** design language and a direct handoff bridge for web archiving, AI/LLM content extraction, and browser automation.

## Suite Packages

| Extension | Directory | Current Version | Release Tag |
| :--- | :--- | :--- | :--- |
| **Re:Collector** | [`html-extractor/`](html-extractor/) | `v3.3.1` | `recollector-v3.3.1` |
| **Re:Play** | [`yaml-automator/`](yaml-automator/) | `v5.1.2` | `replay-v5.1.2` |

---

## Extensions Included

### 1. Re:Collector (`html-extractor/` — v3.3.1)
Zero-leak offline web archiver, multi-page site crawler, and AI/automation extractor. See [`html-extractor/README.md`](html-extractor/README.md) for full details.
- **Zero-Leak Offline Archive (Single-File HTML)**: Inlines external CSS (`<link>` + recursive `@import`), images (`currentSrc`, `srcset`, lazy `data-*`), fonts (with Unicode-Range pruning), `<canvas>` snapshots, and Declarative Shadow DOM; neutralizes cross-origin `<iframe>` embeds.
- **Multi-Page Site Crawler & Manual Multi-State Bundles**: Crawls internal routes or captures authenticated SPA views into a single deduplicated DEFLATE `.zip` archive with shared `assets/` and `crawl-report.json`.
- **Interactive State & Popup Harvester**: Auto-scroll lazy hydrator + safe trigger probing with offline UI shim replay.
- **AI & Automation Formats**: Full DOM HTML, Sanitized Clean HTML (**DOMPurify**), Article Markdown (**Defuddle** + **Readability** + **Turndown**), ARIA Snapshot YAML, Page Metadata JSON, and Interactive Element Picker (**@medv/finder** + XPath + Re:Play YAML handoff).

### 2. Re:Play (`yaml-automator/` — v5.1.2)
Side Panel browser automation studio powered by **[js-yaml](https://github.com/nodeca/js-yaml)** and **RePlayCore**:
- **Re:Play Studio UI**: Synchronized line-number YAML editor, **Re:Collector** clipboard & external handoff bridge, Data & Vars tabs, and Midnight Slate / Daylight Paper themes.
- **Hardened Automation Engine**: Unified Shadow DOM piercing, Name/ARIA/CSS/XPath/Text locators, Radix/React-compatible events, cross-frame `<iframe>` execution, and password-masking interactive recorder.
- **Control Flow, Native Loops & Smart Element Matching**: `ifVisible` / `ifExists`, `repeat`, `whileVisible`, `forEach`, `forEachElement` + `nth`/`index` (`1`-based or `"last"`), `0 = ∞` infinite loop mode, `continueOnError`, `storeVar`, `waitForNetworkIdle`, batch CSV/JSON loops, auto-retry, and failure screenshots.
- **Self-Healing, Trace & Scheduling**: Specific Self-Healing CSS locators (filtering unstable React IDs), Playwright script export, interactive Trace HTML reports, and `chrome.alarms` scheduled runs with webhook export.

---

## Monorepo Structure & Versioning

```text
chromium-automation-suite/
├── html-extractor/      # Re:Collector extension (v3.3.1)
├── yaml-automator/      # Re:Play extension (v5.1.2)
├── examples/            # Sample Taurus/Re:Play YAML workflows
├── scripts/             # Helper & vendor scripts
└── README.md
```

- **Scoped Commits**: Changes are scoped per extension (`feat(html-extractor): ...`, `feat(replay): ...`).
- **Independent Release Tags**: Each extension is versioned and tagged independently using prefixed tags (`recollector-vX.Y.Z` and `replay-vX.Y.Z`).

---

## Installation (Chrome / Edge / Brave)

1. Clone this repository:
   ```bash
   git clone https://github.com/frnzwill21/chromium-automation-suite.git
   ```
2. Open `chrome://extensions/` in your Chromium browser.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select:
   - `html-extractor/` for **Re:Collector**
   - `yaml-automator/` for **Re:Play**

## Running Tests

```bash
# Re:Collector tests
node --test html-extractor/tests/extractor.test.mjs html-extractor/tests/intensive.test.mjs

# Re:Play tests
node yaml-automator/tests/replay.test.js && node yaml-automator/tests/dom-integration.test.js
```

## Example Workflow

See [`examples/sample-workflow.yaml`](examples/sample-workflow.yaml) for a ready-to-run YAML workflow.

## Open-Source Libraries Integrated

| Library | Purpose | License |
| :--- | :--- | :--- |
| [Defuddle](https://github.com/kepano/defuddle) | Modern article/SPA content & metadata extraction | MIT |
| [@mozilla/readability](https://github.com/mozilla/readability) | Fallback article & metadata extraction | Apache-2.0 |
| [Turndown](https://github.com/mixmark-io/turndown) | HTML to Markdown conversion (+ GFM tables & controls) | MIT |
| [DOMPurify](https://github.com/cure53/DOMPurify) | XSS-safe HTML sanitization | Apache-2.0 / MPL-2.0 |
| [@medv/finder](https://github.com/antonmedv/finder) | Shortest unique CSS selector generator | MIT |
| [js-yaml](https://github.com/nodeca/js-yaml) | YAML 1.2 parser & serializer | MIT |

## What's New in Re:Collector v3.3.1 & Re:Play v5.1.2
- **1-Click Direct Handoff (`Re:Collector → Re:Play`):** Send captured interactive flows directly from Re:Collector to Re:Play via Extension ID pairing (plus smart clipboard fallback).
- **Full-Interaction Smart Recorder:** Auto-inserts `waitForVisible` + `retry: 1` for expandable/popup clicks (`[aria-expanded]`, `[aria-haspopup]`, `[data-state]`), plus **Smart Hover**, **Debounced Scroll**, **Drag-and-Drop**, and **`pauseForUser`** checkpoints for file uploads/CAPTCHA/2FA.
- **Red-Team Hardened Security:** Visibility & destructive-action guards on Self-Healing locators, prototype-key denylist on CSV/JSON datasets, CSV formula-injection neutralization, 10s `AbortController` timeout on Webhooks, and Playwright `.spec.ts` export with dynamic `${var}` templates.
- **Native Loops & Smart Element Iterator (`v4.5–v4.6`):** Added `repeat`, `whileVisible`, `forEach`, `forEachElement` (Shadow DOM + multi-match `Text`/`CSS`/`XPath`/`Name`), `nth`/`index` targeting across all actions, and `0 = ∞` infinite loop mode.
- **Zero-Dependency CI:** All 101 automated tests across both extensions run directly on Node.js via GitHub Actions.
