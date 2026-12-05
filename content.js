(() => {
  const key = "__contextBridgeV2";
  const uiCleanup = [];
  let retired = false, floatingHost = null, ownedListener = null, ownedStorageListener = null;
  const reloadMessage = "Extension was reloaded/updated. Open the extension popup and click Capture to reconnect. If needed, reload the AI tab once.";
  const runtimeAlive = () => {
    try { return !retired && Boolean(chrome.runtime?.id); } catch (_) { return false; }
  };
  function retire() {
    retired = true;
    uiCleanup.splice(0).forEach(cleanup=>cleanup());
    const shadow = floatingHost?.shadowRoot;
    const status = shadow?.getElementById("st");
    if (status) {status.textContent = reloadMessage;status.className = "status err";}
    shadow?.querySelectorAll("button, input, select, textarea").forEach(el => { el.disabled = true; });
    try { chrome.runtime.onMessage.removeListener(ownedListener); } catch (_) {}
    try { chrome.storage.onChanged.removeListener(ownedStorageListener); } catch (_) {}
  }
  function requireRuntime() {
    if (!runtimeAlive()) { retire(); throw new Error(reloadMessage); }
  }
  function report(error) {
    if (!runtimeAlive() || /context invalidated/i.test(error?.message || "")) { retire(); return; }
    const status = floatingHost?.shadowRoot?.getElementById("st");
    if (status) {status.textContent = error?.message || "Extension operation failed.";status.className = "status err";}
  }
  const localGet = async (keys, callback) => {
    requireRuntime();
    try {
      const data = await chrome.storage.local.get(keys);
      requireRuntime(); callback?.(data); return data;
    } catch (error) { report(error); throw error; }
  };
  const localSet = async data => {
    requireRuntime();
    try { await chrome.storage.local.set(data); requireRuntime(); }
    catch (error) { report(error); throw error; }
  };
  const bind = (element, type, handler) => element.addEventListener(type, event => {
    if (!runtimeAlive()) { retire(); return; }
    try { Promise.resolve(handler(event)).catch(report); } catch (error) { report(error); }
  });
  // A stale execution context cannot re-register itself. The current popup can
  // inject a fresh script with scripting permission; stale scripts fail closed.
  if (!runtimeAlive()) return;
  try { globalThis.__contextBridgeRetire?.(); } catch (_) {}
  if (globalThis[key]) {
    try {
      chrome.runtime.onMessage.removeListener(globalThis[key]);
    } catch (_) {}
  }

  // Re-injection must refresh the floating widget's handlers as well.
  if (globalThis.__contextBridgeStorageListener) {
    try { chrome.storage.onChanged.removeListener(globalThis.__contextBridgeStorageListener); } catch (_) {}
  }
  document.getElementById("cb-floating-host")?.remove();

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = (el) =>
    el &&
    el.getClientRects().length > 0 &&
    !el.closest('[hidden], [aria-hidden="true"]');

  function provider() {
    const host = location.hostname;
    if (host === "chatgpt.com" || host === "chat.openai.com") return "ChatGPT";
    if (host === "gemini.google.com") return "Gemini";
    if (host === "claude.ai") return "Claude";
    return null;
  }

  const P = globalThis.ContextBridgePreserve;

  // Observed class fallbacks supplement, rather than replace, older layouts.
  // Attribute token selectors avoid JavaScript/CSS double-escaping of slashes.
  const chatGPTUser = '[data-message-author-role="user"], [class~="group/user-message"], .bg-user-message';
  const chatGPTAssistant = '[data-message-author-role="assistant"], [data-chatgpt-assistant-response], [class^="MarkdownRoot-"], [class*=" MarkdownRoot-"]';
  const chatGPTTurn = '[data-testid^="conversation-turn-"], [data-turn]';
  const claudeUser = '[data-cds="UserMessage"], [data-testid="user-message"], [data-testid="user-message-content"], .font-user-message';
  const claudeAssistant = '[data-testid="assistant-message"], .font-claude-message, .font-claude-response';

  function findMessageNodes(name, root) {
    const usable = (el) => visible(el) &&
      !el.closest('#cb-floating-host, nav, aside, [role="navigation"], [contenteditable="true"]');
    if (name === "Gemini") {
      let nodes = Array.from(root.querySelectorAll("user-query, model-response")).filter(usable);
      if (!nodes.length) nodes = Array.from(root.querySelectorAll(
        "message-content, [data-message-author-role]",
      )).filter(usable);
      return nodes;
    }
    const selector = name === "ChatGPT"
      ? `${chatGPTTurn}, ${chatGPTUser}, ${chatGPTAssistant}, .markdown`
      : `${claudeUser}, ${claudeAssistant}`;
    const candidates = Array.from(root.querySelectorAll(selector)).filter(el =>
      usable(el) || (!el.closest('[hidden], [aria-hidden="true"]') &&
        getComputedStyle(el).display === "contents" &&
        Array.from(el.querySelectorAll("*")).some(usable))
    );
    const roles = new Map(candidates.map(el => [el, messageRole(el, name)]));
    const mixed = new Set();
    // Conversation wrappers can enclose both roles. They must never take the
    // place of their individual messages.
    for (const [node, role] of roles) {
      if (role === "unknown") continue;
      for (let parent = node.parentElement; parent && parent !== root; parent = parent.parentElement) {
        if (roles.has(parent) && roles.get(parent) !== role) mixed.add(parent);
      }
    }
    return candidates.filter(node => {
      const role = roles.get(node);
      if (role === "unknown" || mixed.has(node)) return false;
      for (let parent = node.parentElement; parent && parent !== root; parent = parent.parentElement) {
        if (!mixed.has(parent) && roles.get(parent) === role) return false;
      }
      return true;
    });
  }

  function conversationRoot(name) {
    const roots = Array.from(document.querySelectorAll('main, [role="main"]'));
    let best = null, bestCount = 0;
    for (const root of roots) {
      const count = findMessageNodes(name, root).length;
      if (count > bestCount) { best = root; bestCount = count; }
    }
    // Only matching message elements are extracted, never the whole page text.
    return best || document.body;
  }

  function messageRole(node, name) {
    const explicit = node.getAttribute("data-message-author-role") || node.getAttribute("data-turn");
    if (explicit === "user" || explicit === "assistant") return explicit;
    if (name === "ChatGPT") {
      const owner = node.closest(`${chatGPTUser}, ${chatGPTAssistant}, [data-turn="user"], [data-turn="assistant"]`);
      if (owner) return owner.matches(`${chatGPTUser}, [data-turn="user"]`) ? "user" : "assistant";
      if (node.matches(".markdown")) return "assistant";
      return "unknown";
    }
    if (name === "Claude") {
      return node.closest(`${claudeUser}, ${claudeAssistant}`)?.matches(claudeUser) ? "user" : "assistant";
    }
    return node.matches('user-query, [data-testid="user-message"], .font-user-message') ? "user" : "assistant";
  }

  function messages() {
    const name = provider();
    if (!name)
      throw new Error("Open a ChatGPT, Gemini, or Claude conversation.");
    const root = conversationRoot(name);
    let nodes = findMessageNodes(name, root).filter(
      (el) => !el.closest("#cb-floating-host"),
    );
    if (name === "Gemini") {
      nodes = nodes.filter(n => !nodes.some(other => n !== other && other.contains(n)));
    }

    const extracted = nodes.map((node) => {
      const role = messageRole(node, name);
      let body = node;
      if (name === "Gemini") {
        body =
          node.querySelector("message-content, .query-text") ||
          node.querySelector(".user-query-container") ||
          node;
      } else if (name === "ChatGPT" && node.matches(chatGPTTurn)) {
        // A turn can contain several response sections. Keep all of them.
        const bodies = Array.from(node.querySelectorAll("[data-message-author-role]"));
        if (bodies.length === 1 && messageRole(bodies[0], name) === role && !Array.from(node.querySelectorAll(`${chatGPTAssistant}, .markdown`)).some(
          part => !bodies[0].contains(part) && !part.contains(bodies[0])
        )) body = bodies[0];
      }
      const segments = P.extract(body);
      return { id: `m${nodes.indexOf(node) + 1}`, role, segments, rawDOMText: body.textContent || "",
        source: { url: location.href, messageId: node.getAttribute("data-message-id") || node.id || null } };
    });
    return extracted.filter(m => m.segments.length);
  }

  const formatHandoffPayload = P.handoff;

  async function capture(req) {
    requireRuntime();
    const name = provider();
    if (!name)
      throw new Error("Open a ChatGPT, Gemini, or Claude conversation.");
    const rawMode = String(req?.messageLimit || "12");
    const mode = ["4", "6", "12", "all"].includes(rawMode) ? rawMode : "all";
    const max = mode === "all" ? 100000 : 24000;

    const captureUrl = location.href;
    const started = Date.now();
    let previousNodes = [], lastText = "", stableSince = Date.now(), settled = false;
    while (Date.now() - started < 8000) {
      requireRuntime();
      if (location.href !== captureUrl) {
        return { ok: false, error: "Chat changed while capturing. Wait for the selected chat, then capture again." };
      }
      // Re-resolve each poll: history navigation may replace the main container.
      const root = conversationRoot(name);
      const nodes = findMessageNodes(name, root);
      const text = nodes.map((n) => n.textContent || "").join("\n");
      const changed = nodes.length !== previousNodes.length ||
        nodes.some((node, i) => node !== previousNodes[i]) || text !== lastText;
      if (changed) { stableSince = Date.now(); previousNodes = nodes; lastText = text; }
      const busy = Array.from(document.querySelectorAll(
        'main [aria-busy="true"], model-response[aria-busy="true"], [data-testid="stop-button"], [aria-label="Stop generating"], [aria-label="Stop response"], [aria-label="Stop streaming"], .result-streaming',
      )).some(visible);
      if (nodes.length && !busy && Date.now() - stableSince >= 450) { settled = true; break; }
      await sleep(140);
    }
    if (location.href !== captureUrl) {
      return { ok: false, error: "Chat changed while capturing. Capture the selected chat again." };
    }
    if (!settled && findMessageNodes(name, conversationRoot(name)).length) {
      return { ok: false, error: "Chat is still loading or generating. Wait for it to finish, then capture again." };
    }

    const found = messages();
    if (!found.length) {
      return {
        ok: false,
        error: `No supported messages found on ${name}. Refresh the tab after updating the extension. Open a conversation and retry.`,
      };
    }

    const selected = mode === "all" ? found : found.slice(-Number(mode));
    const captureId = crypto.randomUUID();
    const original = {
      schema: 1, id: captureId, provider: name,
      url: captureUrl, capturedAt: new Date().toISOString(), budget: max,
      messages: await P.sealMessages(selected, captureId), exportIds: [],
      completeness: "Loaded DOM only; stable for 450ms, no recognized busy indicator. Unloaded history and unrecognized streaming cannot be verified."
    };
    // Export every selected message. The previous budget silently omitted history.
    const compact = req?.compactConversation === true;
    const truncated = false;
    original.exportIds = selected.map(message => message.id);
    await P.verifySource(original);
    original.budget = Math.max(max, P.render(original, compact).text.length,
      P.render(original, false).text.length);
    // The old Code + Prompts choice now uses safe compaction; it no longer
    // drops assistant decisions/tests/errors through a fenced-code regex.
    const snapshot = P.render(original, compact).text;
    const verification = P.verify(snapshot, original, compact);

    const cleanTitle =
      document.title
        .replace(/\s*[-|–]\s*(ChatGPT|Gemini|Claude).*$/i, "")
        .trim() || document.title;
    const visualCount = selected.reduce((count, message) => count + message.segments.filter(s => s.visual).length, 0);
    const metadata = {
      imageNotice: visualCount ? ` ${visualCount} visual item(s). Upload the originals in the destination chat.` : "",
      provider: name,
      title: cleanTitle,
      url: location.href.split(/[?#]/)[0],
      capturedAt: new Date().toISOString(),
      messages: original.exportIds.length,
      loadedMessages: found.length,
      truncated,
      scope: rawMode,
      scopeNotice: selected.length < found.length
        ? " Select All loaded messages to include the earlier loaded messages." : "",
    };
    const warningNodes=Array.from(conversationRoot(name).querySelectorAll('[aria-expanded="false"], [class*="line-clamp"], [data-state="closed"]'));
    const clipped = warningNodes.some(el=>visible(el) && findMessageNodes(name,conversationRoot(name)).some(node=>node.contains(el)));
    metadata.completenessWarning=clipped ? "Possible collapsed/clipped message. Expand it and recapture; completeness is not verified." : "Message completeness not verified; loaded DOM only.";
    const autoContext = `• Source: ${metadata.title} (${name})
• Goal/current task: not inferred. Review the conversation below.
• Capture: loaded messages only; ${metadata.messages} of ${found.length} loaded messages exported.${metadata.scopeNotice}${truncated ? " Older whole messages omitted at character limit; originals retained." : ""}
• ${metadata.completenessWarning}\n• ${original.completeness}`;
    return { ok: true, verification, snapshot, autoContext, metadata, original, compact };
  }

  let inserting = false;
  const lastInsertion = new WeakMap();
  const MESSAGE_CONTAINER_SELECTOR = '[data-message-author-role], user-query, model-response, [data-testid="user-message"], [data-testid="assistant-message"]';
  const ATTACHMENT_SELECTOR = '[data-testid*="attachment"], [data-testid*="file"], [data-testid="file-thumbnail"], [class*="attachment"], [class*="file-chip"], [class*="file-card"], button[aria-label*="Remove" i], button[aria-label*="Delete" i], [role="progressbar"]';

  function composerScopes(box) {
    const scopes = [];
    for (let cur = box.parentElement, depth = 0; cur && depth < 14; depth++, cur = cur.parentElement) {
      if (cur === document.body || cur === document.documentElement) break;
      if (cur.matches?.('main, [role="main"]') || cur.querySelector?.(MESSAGE_CONTAINER_SELECTOR)) break;
      scopes.push(cur);
    }
    return scopes;
  }

  function acceptsFile(input, file) {
    if (!input || input.disabled) return false;
    if (input.closest?.(`#cb-floating-host, ${MESSAGE_CONTAINER_SELECTOR}`)) return false;
    const rawAccept = input.getAttribute?.("accept") || input.accept || "";
    if (!rawAccept.trim()) return true;
    const ext = "." + (file.name.split(".").pop() || "").toLowerCase();
    const mime = (file.type || "").toLowerCase();
    const major = mime.includes("/") ? mime.split("/")[0] + "/*" : "";
    return rawAccept.split(",").some((token) => {
      const rule = token.trim().toLowerCase();
      return rule === "*/*" || rule === ext || (mime && rule === mime) || (major && rule === major);
    });
  }

  function findFileInputs(scopes, file) {
    const inputs = [];
    const collect = (container) => {
      for (const el of container?.querySelectorAll?.('input[type="file"]') || []) {
        if (!inputs.includes(el) && acceptsFile(el, file)) inputs.push(el);
      }
    };
    scopes.forEach(collect);
    if (!inputs.length) collect(document.querySelector?.('main, [role="main"]') || document);
    if (!inputs.length) collect(document);
    return inputs;
  }

  function attachmentSnapshot(box, scopes, filename) {
    const root = scopes[scopes.length - 1] || document;
    const ignored = (el) =>
      !el || el === box || box.contains?.(el) ||
      el.matches?.("input, textarea, select, script, style") ||
      Boolean(el.closest?.("#cb-floating-host"));
    const stem = filename.replace(/\.[^.]+$/, "");
    const prefix = stem.length > 14 ? stem.slice(0, 14) : "";
    let chips = 0, named = 0;
    for (const el of root.querySelectorAll?.(ATTACHMENT_SELECTOR) || []) {
      if (!ignored(el) && visible(el)) chips++;
    }
    for (const el of root.querySelectorAll?.("*") || []) {
      if (ignored(el) || !visible(el)) continue;
      const aria = el.getAttribute?.("aria-label") || "";
      const title = el.getAttribute?.("title") || "";
      const text = (el.textContent || "").length < 300 ? (el.textContent || "") : "";
      const combined = `${aria} ${title} ${text}`;
      if (combined.includes(filename) || (stem.length >= 6 && combined.includes(stem)) || (prefix && combined.includes(prefix))) {
        named++;
      } else if (text && text.length < 120 && /\b(?:Adding|Uploading|Processing)\b/i.test(text)) {
        chips++;
      }
    }
    return { chips, named };
  }

  function hasAttachmentChip(box, scopes, filename, chipsBefore = 0) {
    const snap = attachmentSnapshot(box, scopes, filename);
    return snap.named > 0 || snap.chips > chipsBefore;
  }

  function createFileDataTransfer(file) {
    const dt = new DataTransfer();
    if (dt.items?.add) dt.items.add(file);
    return dt;
  }

  async function waitForAttachment(box, scopes, filename, before, timeoutMs = 1000) {
    const started = Date.now();
    const maxAttempts = Math.max(1, Math.ceil(timeoutMs / 50));
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const now = attachmentSnapshot(box, scopes, filename);
      if (now.chips > before.chips || now.named > before.named) return true;
      if (attempt > 0 && Date.now() - started >= timeoutMs) break;
      await sleep(50);
    }
    const finalSnap = attachmentSnapshot(box, scopes, filename);
    return finalSnap.chips > before.chips || finalSnap.named > before.named;
  }

  async function attachViaInput(input, file, box, scopes, filename, before) {
    if (typeof DataTransfer !== "function") return false;
    try {
      const dt = createFileDataTransfer(file);
      const setter = typeof HTMLInputElement === "function"
        ? Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "files")?.set
        : null;
      if (setter) setter.call(input, dt.files);
      else input.files = dt.files;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
      return await waitForAttachment(box, scopes, filename, before);
    } catch (_) {
      return false;
    }
  }

  async function attachViaPaste(box, file, scopes, filename, before) {
    if (typeof ClipboardEvent !== "function" || typeof DataTransfer !== "function") return false;
    try {
      box.focus?.();
      const dt = createFileDataTransfer(file);
      const paste = new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt });
      box.dispatchEvent(paste);
      return await waitForAttachment(box, scopes, filename, before);
    } catch (_) {
      return false;
    }
  }

  async function attachViaDrop(box, file, scopes, filename, before) {
    if (typeof DragEvent !== "function" || typeof DataTransfer !== "function") return false;
    const targets = [];
    const addTarget = (el) => { if (el && !targets.includes(el)) targets.push(el); };
    for (const scope of scopes) {
      for (const zone of scope.querySelectorAll?.('[xap-file-drop-zone], [data-testid*="drop"], [class*="drop-zone"], [class*="dropzone"]') || []) {
        addTarget(zone);
      }
    }
    addTarget(box);
    if (scopes.length) addTarget(scopes[scopes.length - 1]);
    for (const target of targets) {
      try {
        const dt = createFileDataTransfer(file);
        for (const type of ["dragenter", "dragover", "drop"]) {
          target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
        }
        if (await waitForAttachment(box, scopes, filename, before, 600)) return true;
      } catch (_) {}
    }
    return false;
  }

  async function inject(text, options = {}) {
    if (inserting) return {ok:true, verification:"Insert already in progress."};
    inserting = true;
    try { return await insertDraft(text, options); }
    finally { inserting = false; }
  }

  async function insertDraft(text, options = {}) {
    const saved = await localGet(["originalCapture", "compactConversation", "projectName", "exportFormat"]);
    if (!provider())
      return { ok: false, error: "Open ChatGPT, Gemini, or Claude first." };
    if (typeof text !== "string" || !text.trim())
      return { ok: false, error: "Capture a chat first." };

    const selectors = [
      "#prompt-textarea",
      'rich-textarea .ql-editor[contenteditable="true"]',
      '.ql-editor[contenteditable="true"]',
      '.ProseMirror[contenteditable="true"]',
      'div[contenteditable="true"][role="textbox"]',
      "textarea",
    ];
    const box = selectors
      .flatMap((s) => Array.from(document.querySelectorAll(s)))
      .find(
        (el) =>
          visible(el) &&
          !el.disabled &&
          !el.readOnly &&
          !el.closest("[inert], #cb-floating-host"),
      );

    if (!box)
      return {
        ok: false,
        error: "Chat input box not found. Click inside the chat box first.",
      };

    await P.verifySource(saved.originalCapture);
    const hasUnknownConfidence = saved.originalCapture.messages.some(m => m.segments.some(s => s.sourceConfidence === "unknown"));

    const compact = Boolean(options.compact ?? saved.compactConversation);
    const exportFormat = (options.exportFormat ?? saved.exportFormat) === "markdown" ? "markdown" : "readable";
    const projectName = options.projectName ?? saved.projectName ?? "ContextBridge";
    const filename = P.handoffFilename(projectName, compact, exportFormat);
    const mime = exportFormat === "markdown" ? "text/markdown" : "text/plain";
    if (typeof File !== "function") {
      return { ok: false, error: "File creation is unavailable here. Use Verify & Copy to transfer manually." };
    }
    const file = new File([text], filename, { type: mime });
    if (typeof file.text === "function") {
      const fileText = await file.text();
      const check = P.destination(text, fileText, saved.originalCapture, compact);
      if (!check.ok) return check;
    }

    const scopes = composerScopes(box);
    const previous = lastInsertion.get(box);
    if (previous?.text === text && previous?.filename === filename && previous.result?.ok &&
        hasAttachmentChip(box, scopes, filename, previous.chipsBefore)) {
      return { ok: true, verification: `${filename} is already attached.` };
    }

    const before = attachmentSnapshot(box, scopes, filename);
    let attached = false;
    for (const input of findFileInputs(scopes, file)) {
      if (await attachViaInput(input, file, box, scopes, filename, before)) {
        attached = true;
        break;
      }
    }
    if (!attached) attached = await attachViaPaste(box, file, scopes, filename, before);
    if (!attached) attached = await attachViaDrop(box, file, scopes, filename, before);

    if (!attached) {
      return {
        ok: false,
        error: `Could not attach ${filename} automatically in this chat box. Click the chat's upload (+) button or use Verify & Copy to paste it.`,
      };
    }

    const statusDetail = `Attached ${filename} (${compact ? "compacted" : "full"}; matches captured text).`;
    const result = {
      ok: true,
      filename,
      unverified: hasUnknownConfidence,
      verification: hasUnknownConfidence
        ? `UNKNOWN: Full source could not be confirmed. ${statusDetail}`
        : `Attached ${filename} (${compact ? "compacted" : "full"}; file content verified).`,
    };
    lastInsertion.set(box, { text, filename, chipsBefore: before.chips, result });
    return result;
  }

  // Grammarly-style Floating Widget inside Shadow DOM
  function mountFloatingWidget() {
    if (!provider() || document.getElementById("cb-floating-host")) return;

    const host = document.createElement("div");
    floatingHost = host;
    host.id = "cb-floating-host";
    document.body.appendChild(host);
    const shadow = host.attachShadow({ mode: "open" });

    shadow.innerHTML = `
      <style>
        :host { all: initial; }
        * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
        .wrap { position: fixed; right: 18px; bottom: 110px; z-index: 2147483646; display: flex; flex-direction: column; align-items: flex-end; }
        .fab {
          width: 44px; height: 44px; border-radius: 50%; border: 2px solid #fff;
          background: #0071e3; color: #fff; cursor: pointer;
          display: grid; place-items: center;
          box-shadow: 0 4px 14px rgba(20, 50, 38, 0.32);
          transition: transform 0.15s ease, background 0.15s ease;
          position: relative; user-select: none; touch-action: none;
        }
        .fab:hover { transform: scale(1.06); background: #005bb5; }
        .panel {
          display: none; position: fixed; max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow: auto; width: 255px; background: #f5f5f7; color: #1d1d1f;
          border: 1px solid #dedee3; border-radius: 15px; padding: 12px;
          margin-bottom: 10px; box-shadow: 0 10px 28px rgba(15, 35, 25, 0.22);
        }
        .panel.open { display: block; }
        .panel.expanded { width: 560px; }
        .top { cursor: move; touch-action: none; user-select: none; position: sticky; top: 0; background: #f5f5f7; z-index: 2; display: flex; align-items: center; justify-content: space-between; margin-bottom: 10px; }
        .brand { display: flex; align-items: center; gap: 7px; font-weight: 700; font-size: 13px; }
        .brand-dot { width: 8px; height: 8px; border-radius: 50%; background: #0071e3; }
        .icons { display: flex; gap: 4px; }
        .icon-btn {
          width: 26px; height: 26px; border-radius: 7px; border: 1px solid #dedee3;
          background: #fff; color: #515154; cursor: pointer; display: grid; place-items: center; font-size: 12px;
        }
        .icon-btn:hover { background: #eaf3ff; color: #0071e3; }
        select {
          width: 100%; padding: 7px 9px; border-radius: 9px; border: 1px solid #dedee3;
          background: #fff; color: #1d1d1f; font-size: 11.5px; font-weight: 500; margin-bottom: 8px;
        }
        .btn {
          width: 100%; padding: 9px 11px; border-radius: 10px; border: 0;
          font-size: 12px; font-weight: 650; cursor: pointer;
          display: flex; align-items: center; justify-content: center; gap: 6px;
          margin-bottom: 7px; transition: background 0.15s;
        }
        .btn:disabled { opacity: 0.55; cursor: wait; }
        .btn-cap { background: #0071e3; color: #fff; }
        .btn-cap:hover:not(:disabled) { background: #005bb5; }
        .btn-ins { background: #fff; color: #1d1d1f; border: 1px solid #dedee3; margin-bottom: 0; }
        .btn-ins:hover:not(:disabled) { background: #eaf3ff; border-color: #0071e3; color: #0071e3; }
        .editor { display: none; margin-top: 10px; padding-top: 10px; border-top: 1px solid #dedee3; }
        .panel.expanded .editor { display: block; }
        label { display: block; font-size: 10.5px; font-weight: 650; color: #6e6e73; margin: 6px 0 3px; }
        textarea, input {
          width: 100%; border: 1px solid #dedee3; border-radius: 8px; padding: 7px 8px;
          background: #fff; color: #1d1d1f; font-size: 11px; line-height: 1.4;
        }
        textarea { min-height: 62px; resize: vertical; }
        .copy-btn {
          margin-top: 7px; background: #eaf3ff; color: #0071e3; border: 1px solid #c7ddf5;
        }
        .status { font-size: 10.5px; color: #6e6e73; text-align: center; margin-top: 7px; min-height: 14px; }
        .status.ok { color: #0071e3; font-weight: 600; }
        .status.err { color: #b43e2f; font-weight: 600; }
      .panel{border-radius:20px;padding:16px;box-shadow:0 12px 40px #00000026}.fab{border-radius:15px;background:linear-gradient(145deg,#319bff,#0055c8)}.top{padding-bottom:6px}.btn{min-height:38px}.icon-btn{width:30px;height:30px}input[type=checkbox]{width:14px;accent-color:#0071e3}button:focus-visible,select:focus-visible,input:focus-visible,textarea:focus-visible{outline:3px solid #80baff;outline-offset:2px}@media(prefers-reduced-motion:reduce){*{transition:none!important}}</style>
      <div class="wrap" id="wrap">
        <div class="panel" id="panel">
          <div class="top">
            <div class="brand"><span class="brand-dot"></span><span>Context Bridge</span></div>
            <div class="icons">
              <button class="icon-btn" id="expandBtn" title="Expand editor" aria-label="Expand editor">&#8599;</button>
              <button class="icon-btn" id="closeBtn" title="Close panel" aria-label="Close panel">&#215;</button>
            </div>
          </div>
          <select id="scopeSelect" title="Select messages to capture">
            <option value="12">Last 12 messages (fast)</option>
            <option value="4">Last 4 messages</option>
            <option value="all">All loaded messages</option>
          </select>
          <label><input type="checkbox" id="compactConversation"> Compact conversation (local rules)</label>
          <button class="btn btn-cap" id="capBtn">↓ Capture chat</button>
          <button class="btn btn-ins" id="insBtn">Insert into AI →</button>

          <div class="editor">
            <label>Project Name</label>
            <input id="projInput" type="text" placeholder="ContextBridge">
            <label>Auto Project Context (Editable)</label>
            <textarea id="ctxInput" placeholder="Auto-filled when you capture..."></textarea>
            <label>Copy / Insert format <select id="exportFormat"><option value="readable">Readable text</option><option value="markdown">Markdown</option></select></label><label>Captured Chat Preview</label>
            <textarea id="snapInput" placeholder="Captured messages appear here..."></textarea>
            <div id="compactStats" style="white-space:pre-line;font-size:12px"></div>
            <button class="btn copy-btn" id="copyBtn">📋 Verify & Copy</button>
          </div>
          <div class="status" id="st">Auto-context active</div>
        </div>
        <button class="fab" id="fab" title="Context Bridge — Click to open, drag to move">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M4 20V10a8 8 0 0 1 16 0v10M4 12h16M9 12v8m6-8v8"/>
          </svg>
        </button>
      </div>
    `;

    const $s = (id) => shadow.getElementById(id);
    const panel = $s("panel"),
      fab = $s("fab"),
      st = $s("st");
    const scopeSelect = $s("scopeSelect"),
      projInput = $s("projInput"),
      ctxInput = $s("ctxInput"),
      snapInput = $s("snapInput");

    const setStatus = (msg, kind = "") => {
      if (retired) { retire(); return; }
      st.textContent = msg;
      st.className = `status ${kind}`;
    };

    const syncFromStorage = () => {
      localGet(
        ["projectName", "businessContext", "chatSnapshot", "messageLimit", "compactConversation", "exportFormat", "originalCapture"],
        (data) => {
          $s("exportFormat").value=data.exportFormat === "markdown" ? "markdown" : "readable";
          $s("compactConversation").checked = Boolean(data.compactConversation);
          projInput.value = data.projectName || "ContextBridge";
          ctxInput.value = data.businessContext || "";
          snapInput.value = data.chatSnapshot || "";
          $s("compactStats").textContent = P.compactStats(data.originalCapture, snapInput.value, data.compactConversation, $s("exportFormat").value);
          P.updateOutline(snapInput, $s("exportFormat").value);
          if (["4", "12", "all", "code"].includes(data.messageLimit))
            scopeSelect.value = data.messageLimit === "code" ? "all" : data.messageLimit;
        },
      ).catch(report);
    };
    syncFromStorage();
    globalThis.__contextBridgeStorageListener = syncFromStorage;
    ownedStorageListener = syncFromStorage;
    try { chrome.storage.onChanged.addListener(syncFromStorage); } catch (error) { report(error); return; }

    const wrap=$s("wrap");
    let panelPlaced=false,activeDrag=null,suppressIconClick=false;
    const clamp=(value,max)=>Math.max(8,Math.min(Math.max(8,max),value));
    const place=(element,x,y,width,height)=>{element.style.left=clamp(x,window.innerWidth-width-8)+"px";element.style.top=clamp(y,window.innerHeight-height-8)+"px";element.style.right="auto";element.style.bottom="auto";};
    const panelSize=()=>({width:panel.offsetWidth || (panel.classList.contains("expanded")?560:255),height:panel.offsetHeight || 300});
    const fitPanel=()=>{const r=panel.getBoundingClientRect(),size=panelSize();place(panel,r.left,r.top,size.width,size.height);};
    const showPanel=()=>{
      panel.classList.add("open");
      if(!panelPlaced){const r=fab.getBoundingClientRect(),size=panelSize();place(panel,r.right-size.width,r.top-size.height-10,size.width,size.height);panelPlaced=true;}else fitPanel();
    };
    const startDrag=(event,element)=>{
      if(event.button!==0 || event.target.closest?.('button,input,select,textarea,a') && element===panel)return;
      const rect=element.getBoundingClientRect();activeDrag={element,id:event.pointerId,x:event.clientX,y:event.clientY,left:rect.left,top:rect.top,moved:false};
      try{event.currentTarget.setPointerCapture(event.pointerId);}catch(_){}
      event.preventDefault();
    };
    const moveDrag=event=>{
      if(!activeDrag || event.pointerId!==activeDrag.id)return;
      const dx=event.clientX-activeDrag.x,dy=event.clientY-activeDrag.y;
      if(Math.hypot(dx,dy)<5 && !activeDrag.moved)return;
      activeDrag.moved=true;
      const size=activeDrag.element===wrap?{width:44,height:44}:panelSize();
      place(activeDrag.element,activeDrag.left+dx,activeDrag.top+dy,size.width,size.height);
      if(activeDrag.element===panel)panelPlaced=true;
    };
    const endDrag=event=>{if(!activeDrag || event.pointerId!==activeDrag.id)return;if(activeDrag.element===wrap)suppressIconClick=activeDrag.moved;activeDrag=null;};
    bind(fab,"pointerdown",event=>{suppressIconClick=false;startDrag(event,wrap);});
    const header=shadow.querySelector('.top');bind(header,"pointerdown",event=>startDrag(event,panel));
    for(const handle of [fab,header]){bind(handle,"pointermove",moveDrag);bind(handle,"pointerup",endDrag);bind(handle,"pointercancel",event=>{endDrag(event);suppressIconClick=true;});}
    bind(fab,"click",()=>{if(suppressIconClick){suppressIconClick=false;return;}if(panel.classList.contains("open"))panel.classList.remove("open");else showPanel();});
    bind($s("closeBtn"),"click",()=>panel.classList.remove("open"));
    bind($s("expandBtn"),"click",()=>{panel.classList.toggle("expanded");fitPanel();});
    // A scroll is not a click: no scroll or wheel handler dismisses the panel.
    let outsideGesture=null;
    const outsideStart=event=>{outsideGesture=event.composedPath().includes(host)?null:{x:event.clientX,y:event.clientY,scrolled:false};};
    const outsideMove=event=>{if(outsideGesture && Math.hypot(event.clientX-outsideGesture.x,event.clientY-outsideGesture.y)>5)outsideGesture.scrolled=true;};
    const scrolled=()=>{if(outsideGesture)outsideGesture.scrolled=true;};
    const outside=event=>{if(!event.composedPath().includes(host) && !activeDrag && !outsideGesture?.scrolled)panel.classList.remove("open");outsideGesture=null;};
    const resize=()=>{const r=wrap.getBoundingClientRect();place(wrap,r.left,r.top,44,44);if(panel.classList.contains("open"))fitPanel();};
    const events=[[document,"click",outside,false],[document,"pointerdown",outsideStart,true],[document,"pointermove",outsideMove,true],[document,"scroll",scrolled,true],[document,"wheel",scrolled,true],[window,"resize",resize,false]];
    for(const [target,type,handler,capture] of events){target.addEventListener(type,handler,capture);uiCleanup.push(()=>target.removeEventListener(type,handler,capture));}

    bind($s("exportFormat"), "change",()=>localSet({exportFormat:$s("exportFormat").value}));
    bind(scopeSelect, "change", () =>
      localSet({ messageLimit: scopeSelect.value }),
    );
    bind(projInput, "input", () =>
      localSet({ projectName: projInput.value }),
    );
    bind(ctxInput, "input", () =>
      localSet({ businessContext: ctxInput.value }),
    );
    bind(snapInput, "input", () =>
      localSet({ chatSnapshot: snapInput.value }),
    );

    bind($s("compactConversation"), "change", async () => {
      const compact = $s("compactConversation").checked;
      const data = await localGet(["originalCapture"]);
      const update = { compactConversation: compact };
      if (data.originalCapture) update.chatSnapshot = P.render(data.originalCapture, compact).text;
      await localSet(update);
      setStatus("Preview rebuilt from original; manual preview edits replaced.");
    });

    const actionControls = ["capBtn", "insBtn", "copyBtn", "compactConversation", "scopeSelect", "exportFormat"];
    const lockActions = locked => actionControls.forEach(id => { $s(id).disabled = locked; });
    // 1. Capture Chat + Silent Auto-Context
    bind($s("capBtn"), "click", async () => {
      lockActions(true);
      $s("capBtn").textContent = "Capturing…";
      setStatus("Reading chat & building context…");
      try {
        const res = await capture({ messageLimit: scopeSelect.value, compactConversation: $s("compactConversation").checked });
        if (!res.ok) throw new Error(res.error);
        const proj = res.metadata?.title
          ? res.metadata.title.slice(0, 50)
          : projInput.value || "ContextBridge";
        await localSet({
          projectName: proj,
          businessContext: res.autoContext,
          chatSnapshot: res.snapshot,
          captureMetadata: res.metadata,
          originalCapture: res.original,
          compactConversation: res.compact,
        });
        setStatus(
          `${res.verification} ${res.metadata.messages} of ${res.metadata.loadedMessages} loaded messages.${res.metadata.scopeNotice}${res.metadata.imageNotice || ""}${res.metadata.truncated ? " Older messages omitted at limit; originals retained." : ""} Loaded DOM only.`,
          "ok",
        );
      } catch (e) {
        setStatus(`${e.message || "Capture failed"} Previous saved capture was not updated.`, "err");
      } finally {
        lockActions(false);
        $s("capBtn").textContent = "↓ Capture chat";
        if (!runtimeAlive()) retire();
      }
    });

    // Both floating actions verify the current preview against saved originals.
    async function verifiedPayload() {
      const data = await localGet(["originalCapture", "compactConversation"]);
      P.checkSnapshot(snapInput.value, data.originalCapture, data.compactConversation);
      const text = formatHandoffPayload(projInput.value, ctxInput.value, snapInput.value);
      P.verify(text, data.originalCapture, data.compactConversation);
      return { text: $s("exportFormat").value === "markdown" ? text : P.readable(text), data };
    }
    bind($s("insBtn"), "click", async () => {
      lockActions(true);
      try {
        const {text} = await verifiedPayload();
        const res = await inject(text, {
          projectName: projInput.value,
          compact: $s("compactConversation").checked,
          exportFormat: $s("exportFormat").value,
        });
        setStatus(res.ok ? `${res.verification} Review & send.` : res.error, res.ok ? (res.unverified ? "" : "ok") : "err");
      } catch(e) { setStatus(e.message, "err"); }
      finally { lockActions(false); }
    });
    bind($s("copyBtn"), "click", async () => {
      lockActions(true);
      try {
        const {text, data} = await verifiedPayload();
        setStatus(await P.copy(text, data.originalCapture, data.compactConversation), "ok");
      } catch(e) { setStatus(e.message, "err"); }
      finally { lockActions(false); }
    });
  }

  const listener = (req, sender, respond) => {
    if (!runtimeAlive()) { retire(); respond({ok:false,error:reloadMessage}); return false; }
    if (req?.action === "BRIDGE_PING") {
      respond({ ok: true, version: "2.5.1" });
      return false;
    }
    if (!["CAPTURE_CHAT", "INJECT_CONTEXT"].includes(req?.action)) return false;
    (async () =>
      req.action === "CAPTURE_CHAT" ? await capture(req) : await (async () => {
        const data = await localGet(["originalCapture", "compactConversation", "chatSnapshot", "projectName", "exportFormat"]);
        P.checkSnapshot(data.chatSnapshot || "", data.originalCapture, data.compactConversation);
        P.verify(req.text, data.originalCapture, data.compactConversation);
        return inject(req.text, {
          projectName: req.projectName ?? data.projectName,
          compact: req.compact ?? data.compactConversation,
          exportFormat: req.exportFormat ?? data.exportFormat,
        });
      })())()
      .then(respond)
      .catch((error) =>
        respond({
          ok: false,
          error: error.message || "Unable to process this conversation.",
        }),
      );
    return true;
  };

  try {
    requireRuntime();
    chrome.runtime.onMessage.addListener(listener);
    ownedListener = listener;
    globalThis[key] = listener;
    globalThis.__contextBridgeRetire = retire;
  } catch (error) { report(error); return; }
  mountFloatingWidget();
})();

