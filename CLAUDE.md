# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Figma plugin that generates/edits images via Google's Gemini and Imagen APIs. Three source files only: `manifest.json`, `code.js`, `ui.html`. No build step, no dependencies, no test suite — Figma loads the files directly.

## Running / debugging

- Load in Figma desktop: **Plugins → Development → Import plugin from manifest…** → pick `manifest.json`. Edits to `code.js` / `ui.html` are picked up by relaunching the plugin (no reload command).
- UI console: right-click the plugin window → **Open Developer Tools** (logs from `ui.html`).
- Sandbox console: **Plugins → Development → Show/hide console** (logs from `code.js`).
- There are no lint/test/build commands. `manifest.json` changes require a full plugin reimport.

## Architecture

Two processes communicating over `postMessage`. Do not confuse their capabilities — this is the single most important thing to keep straight when editing.

**`code.js` — Figma sandbox.** Has `figma.*` API. No `fetch`, no DOM. Responsibilities: read/export the current selection (`readSelection`), persist API keys in `figma.clientStorage`, apply returned image bytes as an `IMAGE` fill on the target node, and drive the shimmer overlay animation during generation. The shimmer is a gradient rectangle inserted on `figma.currentPage` named `__gemini_shimmer_overlay__`; on every plugin start `cleanupOrphanedShimmers()` sweeps leftovers from an aborted prior run — preserve that behavior if you change shimmer code.

**`ui.html` — iframe.** Has DOM + `fetch`. Responsibilities: model/quality/ratio selection, reference-image uploads, and the actual HTTP calls to `https://generativelanguage.googleapis.com/v1beta/models/…`. `code.js` never calls the network; `ui.html` never touches Figma nodes directly. All node mutations must be requested via a message.

**Message contract** (`code.js` ↔ `ui.html`):
- UI → sandbox: `init`, `save-api-keys`, `refresh-selection`, `generate-start` (`nodeIds[]` or `nodeId` — starts shimmer on each), `generate-end`, `apply-image` (bytes + optional resize), `clone-node` (`nodeId`, `count`, `requestId` — creates N-1 clones in a row beside the original, returns all ids), `save-history-item`, `delete-history-item`, `clear-history`, `notify`, `close`.
- Sandbox → UI: `init-data` (freeKey, paidKey, history), `selection` (payload from `readSelections`), `api-keys-saved`, `apply-done` (`nodeId`), `apply-error` (`nodeId`, `message`), `clone-done` (`ids`, `requestId`), `clone-error` (`message`, `requestId`), `history-updated` (`history`, `ok`).
- **Selection payload is always a list**: `{ ok, nodes: [{nodeId, kind, width, height, detectedRatio, imageBase64?, mimeType?}, ...], reason?, skipped? }`. Single-node behavior is just `nodes.length === 1`. Per-node `kind: 'image'` means an image fill was exported → enables Gemini edit mode; `kind: 'frame'` means text-to-image only. `canHostImage` gates this — `fills === figma.mixed` disqualifies a node.
- **Shimmer is per-node** (`Map<nodeId, {overlay, interval}>`). Batch generations start shimmer on every target upfront and stop per-node as each apply lands. Request-correlated flows (clone) use `requestId` to pair the reply with a pending `Promise` resolver held in the UI.

**Two API call shapes** (see `ui.html` around `generateBtn.onclick`):
- Gemini image models (`kind: 'gemini'`) → `:generateContent`, body has `contents[].parts[]` with optional leading `inline_data` parts (the selected image for edits, plus reference uploads), then the text prompt. `generationConfig.responseModalities: ['IMAGE']` plus `imageConfig.aspectRatio` and optional `imageSize`.
- Imagen models (`kind: 'imagen'`) → `:predict`, body has `instances[{prompt}]` + `parameters`. Text-only — no edits, no ref images. The UI hides ref UI / edit UI for these.

**Key selection logic** (`keyForCurrentModel`): `gemini-2.5-flash-image` tries `freeKey` then falls back to `paidKey`; Imagen and preview models (`gemini-3.1-flash-image-preview`, `gemini-3-pro-image-preview`) require `paidKey`. Legacy `gemini_api_key` clientStorage entry is migrated once into the paid slot on `init` — leave that migration in place.

## Batch, views, and history

- **Batch generation** loops tasks sequentially (not in parallel) to stay gentle on the API. `state.pendingApplies` is a `Set<nodeId>` that drains as `apply-done`/`apply-error` arrive; `maybeFinishGenerating()` flips the button back when it reaches zero.
- **Views mode** is only available with exactly one node selected. Enabling it fires a `clone-node` call, gets back N nodeIds (including the original), and issues one generation per view with suffix `", <view> view"`. If multiple nodes are selected, the views toggle is force-disabled with a hint.
- **History** lives in `clientStorage` under `gemini_history_v1` (capped at 12 entries). Entries store a **JPEG thumbnail** (768px, q=0.82) — *not* the full image — to stay under Figma's ~5MB clientStorage budget. Re-apply from history uses that thumbnail; it's intentionally lossy. The thumbnail is produced in the UI via a `<canvas>` → `toDataURL('image/jpeg', …)`.

## Conventions specific to this codebase

- Response parsing must handle both `inline_data` and `inlineData` shapes — the API is inconsistent. Also handle `promptFeedback.blockReason` (Gemini safety) and missing `predictions[0]` (Imagen safety).
- Ratios are fixed: `1:1` / `16:9` / `9:16`, with `BASE_SIZES` duplicated in both files. If you add a ratio, update both.
- `MODELS` array in `ui.html` is ordered cheap → expensive deliberately; the first entry is the default. New entries need both `qualities` (with `value: null` meaning "don't send `imageSize`") and a `kind`.
- Reference images accept three input modes: file picker, clipboard paste (document-level listener, only active on the main panel), drag-drop onto the main panel. Cap is 6 refs.
