# HTML & Content Extractor Pro (v3.1.0)

Manifest V3 Chromium extension for zero-leak offline web archiving, multi-page site crawling, interactive popup/expandable harvesting, AI-ready Markdown/ARIA extraction, and Taurus/YAML Automator locator generation.

## Key Capabilities

- **Zero-Leak Offline Archive (Single-File HTML)**:
  - Inlines external CSS (`<link>` + recursive `@import` with circular/duplicate protection), images (`img.currentSrc`, comma-safe `srcset`, lazy `data-src`/`data-poster`, SVG `<image>`), favicons, video posters, `<canvas>` snapshots, and Declarative Shadow DOM.
  - Neutralizes cross-origin `<iframe>` embeds into clean `srcdoc` placeholders (`0` external network leaks) and converts same-origin `<iframe>` DOMs into working `srcdoc`.
  - **Unicode-Range Font Pruning**: skips unused `@font-face` subsets (e.g. Cyrillic/Greek/Vietnamese on Latin pages), saving ~280+ KB per page.
  - Optional WebP image compression (`>150 KB`), same-origin script inlining, and lightweight **Offline UI Shim** for tabs, category filters, poster lightboxes, and captured popups.
- **Multi-Page Site Archive (Offline ZIP Crawler)**:
  - Crawls discovered internal routes (or custom route lists) via a single background tab with shared asset caching, local `.html` link rewriting, **Shared `assets/` folder** deduplication, `crawl-report.json`, and native DEFLATE ZIP compression.
- **Manual Multi-State Bundle**:
  - Capture authenticated dashboards, SPAs, or multi-step wizard views manually with **+ Add View** and export all views into one deduplicated offline `.zip` bundle.
- **Interactive State & Popup Harvester + Auto-Scroll**:
  - **Auto-Scroll Hydrator**: forces lazy images eager and scrolls smoothly to trigger `IntersectionObserver` reveals before capture.
  - **Safe Trigger Probing**: auto-clicks safe expandable/popup/tab triggers (plus optional **Custom Trigger CSS** and configurable **Click Wait**) while strictly blocking destructive/auth/submit buttons; replays captured popups offline and exports them to Markdown, JSON, and **YAML Automator** flows.
- **AI & Automation Formats**:
  - Full DOM HTML, Sanitized Clean HTML (DOMPurify), Article Markdown (Defuddle + Readability + Turndown), ARIA Snapshot YAML, Page Metadata JSON, and live-preview Element Picker (`@medv/finder` + XPath + YAML).
- **Productivity**:
  - Per-domain option presets (`chrome.storage.local`), interactive Audit Card with clickable failed URLs, right-click context menu, and keyboard shortcuts (`Ctrl+Shift+E` Side Panel, `Ctrl+Shift+X` Element Picker).

## Installation

1. Open `chrome://extensions/` in Chrome, Edge, or Brave.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select this `html-extractor/` directory.

## Running Tests

```bash
node --test tests/extractor.test.mjs tests/intensive.test.mjs
```
