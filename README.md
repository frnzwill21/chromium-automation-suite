# Chromium Automation & Extraction Suite

A powerful pair of **Manifest V3 Chromium extensions** designed for web scraping, AI/LLM content extraction, and BlazeMeter/Taurus YAML UI automation — enhanced with top open-source libraries.

## Extensions Included

### 1. HTML & Content Extractor Pro (`html-extractor/`)
Capture web pages in multiple formats with one click:
- **Offline Archive (Single-File HTML)**: Self-contained `.html` archive with inlined external CSS (`<link rel="stylesheet">`), recursive `@import` rules, `url(...)` fonts/images as Base64 data URIs, `<canvas>` snapshots, Shadow DOM styles, absolute links, and `download_date`/`source_url` metadata.
- **Full DOM HTML**: Serializes the complete live DOM including **Shadow DOM** (Declarative Shadow DOM), **Constructable Stylesheets** (`adoptedStyleSheets`), **`<canvas>` snapshots**, live **`<dialog open>`** & `<input>` / `<textarea>` / `<select>` states, `<template>`, and same-origin **iframes**.
- **Sanitized Clean HTML**: Powered by **[DOMPurify](https://github.com/cure53/DOMPurify)** (v3.2.7) to strip unsafe scripts, inline styles, SVGs, trackers, and inline event handlers while keeping automation attributes (`data-testid`, `name`, `aria-*`, `role`).
- **Article Markdown (AI-Ready)**: Powered by **[Defuddle](https://github.com/kepano/defuddle)** (v0.19.13) + **[Mozilla Readability](https://github.com/mozilla/readability)** (v0.6.0) + **[Turndown](https://github.com/mixmark-io/turndown)** (v7.2.0) — preserves code blocks/math/metadata on articles and switches automatically to GFM table + form-control mode on web apps.
- **ARIA Snapshot (YAML Tree)**: Playwright/Browser-Use style hierarchical accessibility tree (`snapshot` + `refs` locators) for low-token AI reasoning and deterministic element targeting.
- **Page Metadata & Structure (JSON)**: Extracts `<meta>` tags, headings (`h1`–`h6`), tables, links, and interactive controls with live state, context, and unique locators.
- **Interactive Element Picker**: Hover and click any element on a page to copy shortest unique CSS selectors via **[@medv/finder](https://github.com/antonmedv/finder)** (v4.0.2), single-quoted **XPath**, `Name`, and ready-to-paste **YAML Automator** locator snippets.
- **One-Click Copy or Download** with live size/word/ref stats and preview.

### 2. YAML Automator Studio (`yaml-automator/`)
A full Side Panel browser automation studio powered by **[js-yaml](https://github.com/nodeca/js-yaml)**:
- **Live YAML Editor & Validator**: Upload `.yaml`/`.yml` files, edit directly in the Side Panel, load built-in templates, or export your scripts.
- **Interactive Action Recorder**: Click **Record**, interact with any webpage (clicks, typing, dropdown selects), and automatically generate valid Taurus/BlazeMeter YAML.
- **Expanded Action Engine** (with **Shadow DOM piercing**):
  - Navigation & Window: `go`, `resizeWindow`, `scrollTo`, `pauseFor` / `sleep`
  - Interactions: `click`, `type` / `keys`, `selectByValue`, `selectByLabel`, `hover`, `pressKey`
  - Synchronization & Assertions: `waitFor`, `assertText`, `assertTitle`, `assertVisible`
  - Data & Media: `extractText`, `screenshot` (auto-downloads PNG)
- **Execution Controls**: Run, Stop, Loop Mode, configurable step delay, live progress bar, and exportable execution logs.
- **Saved Workflows**: Save, load, and manage multiple YAML scripts locally via `chrome.storage.local`.

## Installation (Chrome / Edge / Brave)

1. Clone this repository:
   ```bash
   git clone https://github.com/frnzwill21/chromium-automation-suite.git
   ```
2. Open `chrome://extensions/` in your Chromium browser.
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select:
   - `html-extractor/` for **HTML & Content Extractor Pro**
   - `yaml-automator/` for **YAML Automator Studio**

## Example Workflow

See [`examples/sample-workflow.yaml`](examples/sample-workflow.yaml) for a ready-to-run Taurus YAML workflow.

## Open-Source Libraries Integrated

| Library | Purpose | License |
| :--- | :--- | :--- |
| [Defuddle](https://github.com/kepano/defuddle) | Modern article/SPA content & metadata extraction | MIT |
| [@mozilla/readability](https://github.com/mozilla/readability) | Fallback article & metadata extraction | Apache-2.0 |
| [Turndown](https://github.com/mixmark-io/turndown) | HTML to Markdown conversion (+ GFM tables & controls) | MIT |
| [DOMPurify](https://github.com/cure53/DOMPurify) | XSS-safe HTML sanitization | Apache-2.0 / MPL-2.0 |
| [@medv/finder](https://github.com/antonmedv/finder) | Shortest unique CSS selector generator | MIT |
| [js-yaml](https://github.com/nodeca/js-yaml) | YAML 1.2 parser & serializer | MIT |
