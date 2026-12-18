# AI Context & Team Bridge

A Chromium extension for capturing conversations from ChatGPT, Gemini and Claude and attaching the captured context as a Markdown file.

## Install from GitHub

1. On the repository page, choose Code > Download ZIP and extract the ZIP.
2. In Chrome 109 or newer, open chrome://extensions and turn on Developer mode.
3. Click Load unpacked and select the extracted folder containing manifest.json, not the ZIP.

The bundled viewer is included; Node.js and npm are not needed to install. Unpacked extensions do not update automatically.

## Use

1. Load this folder as an unpacked extension in your browser's extension page.
2. Refresh the conversation tab after reloading the extension.
3. Choose Last 4, Last 12 or All messages, then Capture chat.
4. Review the numbered messages in Readable text or Markdown, edit the project context if needed, and use Save Markdown or Insert into AI. The file is attached for you to review and send; it is not sent automatically.
5. Gemini and Claude also offer View inserted file. PDF, image and other file contents are not copied; upload those originals in the destination chat.

In View inserted file, drag the filename header to move the preview and drag the visible lower-right corner grip to resize it freely. Half screen uses half the browser width and the available height; Quarter screen uses half the width and half the height. You can also focus the grip and use arrow keys to resize. The chat behind the preview stays usable.

Capture reads the loaded conversation and attempts to load earlier history. If pages do not overlap, the capture reports a possible gap. Exact code and captured text are checked against the saved original during export and insertion. This internal integrity check does not prove that the provider loaded all history.

Verify and Compact have been removed, along with the local compression model, native host and startup scripts. Existing compact captures return to their saved full text when the extension is reloaded. Reload the unpacked extension and refresh each open AI tab after updating.

Run `npm ci` and `npm test` to build the local Markdown viewer and test the remaining controls and capture format.
