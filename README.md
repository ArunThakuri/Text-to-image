# Text-to-Image

A Figma plugin that generates and edits images inside Figma using Google's **Gemini** (Nano Banana) and **Imagen** models.

Select a frame or an image node, type a prompt, and the plugin drops the result straight into the node as an image fill.

## Features

- **Text-to-image** — select any frame and generate an image sized to fit.
- **Image editing** — select a node that already has an image fill and edit it with a prompt (Gemini models only).
- **Batch generation** — select multiple nodes and the plugin generates one image per node in a single run.
- **Multiple views** — tick a box and the plugin clones the selected node per view (e.g. `front, back, left side, right side, 3/4 angle`) and generates one image per view. Great for character turnarounds.
- **Reference images** — attach up to 6 references via the `+` button, clipboard paste, or drag-and-drop (Gemini models only).
- **History** — the last 12 generations are kept as thumbnails. Click a card to re-apply to your current selection, or "Use prompt" to drop the prompt back into the editor.
- **Aspect ratios** — `1:1`, `16:9`, `9:16`.
- **Multiple models** — pick per-generation between free and paid tiers:
  - `gemini-2.5-flash-image` (Nano Banana) — free tier first, falls back to paid
  - `imagen-4.0-fast-generate-001` — $0.02 / image
  - `imagen-4.0-generate-001` — $0.04 / image
  - `imagen-4.0-ultra-generate-001` — $0.06 / image
  - `gemini-3.1-flash-image-preview` (Nano Banana 2) — ~$0.045–0.151 / image
  - `gemini-3-pro-image-preview` (Nano Banana Pro) — ~$0.134–0.24 / image
- **Shimmer overlay** — animated loading state on the target node while generation is in flight.
- **Keep-size toggle** — preserve the node's current dimensions instead of resizing to the ratio's base size.

## Install (development)

1. Clone this repo.
2. In Figma desktop, open **Plugins → Development → Import plugin from manifest…** and pick `manifest.json`.
3. Run the plugin from **Plugins → Development → Gemini Image (Nano Banana)**.

## Setup

On first run the plugin opens its settings panel. Paste one or both API keys from [Google AI Studio](https://aistudio.google.com/apikey):

- **Free key** — only used with `gemini-2.5-flash-image`. If present it is tried before the paid key.
- **Paid key** — required for Imagen and the preview Gemini models. Also used as the fallback for `gemini-2.5-flash-image`.

Keys are stored in Figma's `clientStorage` (local to your Figma install, never sent anywhere except the Google endpoint).

## Usage

1. Select a frame, rectangle, or any node that can hold an image fill.
2. Pick a model, aspect ratio, and (for some models) a quality / size.
3. Type a prompt. Optionally attach reference images.
4. Click **Generate**. The target node shimmers while the request runs, then the image is applied as a `FILL` image fill.

If the selected node already contains an image and you chose a Gemini model, the existing image is sent along with the prompt so the model edits it rather than generating from scratch.

## Project layout

- `manifest.json` — Figma plugin manifest.
- `code.js` — sandbox script (reads selection, exports bytes, applies image fills, drives the shimmer overlay).
- `ui.html` — plugin UI iframe (model picker, prompt input, API calls to Google).
- `CLAUDE.md` — architecture notes for Claude Code.

## Notes

- Network access is restricted by `manifest.json` to `https://generativelanguage.googleapis.com`.
- No build step, no dependencies — the three source files are loaded by Figma directly.
