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
- UI → sandbox: `init`, `save-api-keys`, `refresh-selection`, `generate-start` (starts shimmer on `nodeId`), `generate-end`, `apply-image` (bytes + optional resize), `close`.
- Sandbox → UI: `init-data` (freeKey, paidKey), `selection` (payload from `readSelection`), `api-keys-saved`, `apply-done`, `apply-error`.
- Selection payload shape is the source of truth for what the UI can do: `kind: 'image'` means an image fill was found and exported → enables Gemini edit mode; `kind: 'frame'` means text-to-image only. `canHostImage` gates this — `fills === figma.mixed` disqualifies a node.

**Two API call shapes** (see `ui.html` around `generateBtn.onclick`):
- Gemini image models (`kind: 'gemini'`) → `:generateContent`, body has `contents[].parts[]` with optional leading `inline_data` parts (the selected image for edits, plus reference uploads), then the text prompt. `generationConfig.responseModalities: ['IMAGE']` plus `imageConfig.aspectRatio` and optional `imageSize`.
- Imagen models (`kind: 'imagen'`) → `:predict`, body has `instances[{prompt}]` + `parameters`. Text-only — no edits, no ref images. The UI hides ref UI / edit UI for these.

**Key selection logic** (`keyForCurrentModel`): `gemini-2.5-flash-image` tries `freeKey` then falls back to `paidKey`; Imagen and preview models (`gemini-3.1-flash-image-preview`, `gemini-3-pro-image-preview`) require `paidKey`. Legacy `gemini_api_key` clientStorage entry is migrated once into the paid slot on `init` — leave that migration in place.

## Conventions specific to this codebase

- Response parsing must handle both `inline_data` and `inlineData` shapes — the API is inconsistent. Also handle `promptFeedback.blockReason` (Gemini safety) and missing `predictions[0]` (Imagen safety).
- Ratios are fixed: `1:1` / `16:9` / `9:16`, with `BASE_SIZES` duplicated in both files. If you add a ratio, update both.
- `MODELS` array in `ui.html` is ordered cheap → expensive deliberately; the first entry is the default. New entries need both `qualities` (with `value: null` meaning "don't send `imageSize`") and a `kind`.
