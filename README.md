# AI Context & Team Bridge

A local, deterministic Chromium (Manifest V3) extension for capturing conversations and code from **ChatGPT**, **Gemini**, and **Claude**, verifying integrity with SHA-256 hashes, and transferring context as clean `.txt` or `.md` handoff files.

## Key Features

- **Cross-provider support**: Runs on `chatgpt.com`, `chat.openai.com`, `gemini.google.com`, and `claude.ai` from both the extension popup and a draggable Shadow DOM floating widget.
- **Zero-API deterministic preservation**: Extracts prose, tables, lists, and code blocks locally (`preservation.js`), seals protected segments with SHA-256 hashes, and verifies exports against the captured DOM before copying or attaching.
- **File-based insertion (`Insert into AI →`)**: Packages the verified handoff into an in-memory `.txt` (Readable) or `.md` (Markdown) `File` (`<project>-context.*` or `<project>-compact.*`) and attaches it via `<input type="file">`, `paste`, or `drop` without overwriting text already typed in the prompt box.
- **Safe local compaction**: Optional **Compact conversation** mode removes routine filler and duplicate sentences while preserving protected code blocks, technical lines, and critical instructions, displaying character and estimated token savings.
- **Verify & Copy**: Copies the verified export to the clipboard and checks clipboard read-back when permission is already granted.

## Project Structure

- `manifest.json` — Chrome/Chromium Manifest V3 extension configuration (`v2.5.1`).
- `preservation.js` — Local DOM extraction, SHA-256 sealing/verification, compaction, readable formatting, and filename generation.
- `content.js` — Provider DOM capture, file-attachment injection, message listener, and floating Shadow DOM widget.
- `popup.html` / `popup.js` — Extension popup UI for capturing, reviewing, formatting, copying, and inserting context.
- `tests/preservation.test.cjs` — Zero-dependency Node.js test suite covering preservation, compaction, and mocked-DOM file attachment.
- `tests/seven-block-chat.json` — Multi-language code-block test fixture.

## Install Unpacked Extension (Chrome / Brave / Edge)

1. Clone or download this repository.
2. Open `chrome://extensions` (or `brave://extensions`).
3. Enable **Developer mode**.
4. Click **Load unpacked** and select the project directory.
5. Open a conversation on ChatGPT, Gemini, or Claude, click **↓ Capture chat**, then use **Verify & Copy** or **Insert into AI →**.

## Running Tests

Requires **Node.js** (uses built-in `node:test`, `node:assert/strict`, `node:crypto`, and `node:vm` — no external dependencies required).

```bash
npm test
```

Or directly:

```bash
node --test tests/preservation.test.cjs
```
