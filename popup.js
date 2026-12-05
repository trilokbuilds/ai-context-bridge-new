(() => {
  // Remove credentials left by the retired API settings page.
  chrome.storage.session?.remove('geminiKey');
  chrome.storage.local.remove?.('geminiModel');
  const P = globalThis.ContextBridgePreserve;
  let original = null;
  const $ = (id) => document.getElementById(id);
  const projectName = $("projectName");
  const business = $("businessContext");
  const snapshot = $("chatSnapshot");

  let metadata = null,
    tab = null,
    ready = false,
    busy = false,
    saveTimer = null;

  const names = {
    "chatgpt.com": "ChatGPT",
    "chat.openai.com": "ChatGPT",
    "gemini.google.com": "Gemini",
    "claude.ai": "Claude",
  };

  const status = (text, kind = "info") => {
    $("status").textContent = text;
    $("status").dataset.kind = kind;
  };

  const supported = (t) => {
    try {
      const u = new URL(t?.url);
      return u.protocol === "https:" && names[u.hostname];
    } catch (_) {
      return false;
    }
  };

  const saveDebounced = (data) => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => chrome.storage.local.set(data), 250);
  };

  const query = () =>
    new Promise((resolve) =>
      chrome.tabs.query({ active: true, currentWindow: true }, (tabs) =>
        resolve(tabs?.[0]),
      ),
    );

  const send = (id, msg, timeout = 12000) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(
        () =>
          reject(new Error("Tab timed out. Refresh the AI tab and try again.")),
        timeout,
      );
      chrome.tabs.sendMessage(id, msg, (res) => {
        clearTimeout(timer);
        if (chrome.runtime.lastError)
          reject(new Error(chrome.runtime.lastError.message));
        else resolve(res);
      });
    });

  function preview() {
    P.updateOutline(snapshot, $("exportFormat").value);
    $("charCount").textContent = P.compactStats(original, snapshot.value, $("compactConversation").checked, $("exportFormat").value);
    $("captureMeta").textContent = metadata
      ? `${metadata.provider}: ${metadata.messages} messages captured.${metadata.imageNotice || ""}`
      : "Floating icon is also active on AI tabs.";
  }

  function buttons() {
    const isSup = Boolean(supported(tab));
    for (const id of ["copyPromptBtn", "compactConversation", "messageLimit", "exportFormat"]) $(id).disabled = !ready || busy;
    $("captureBtn").disabled = !ready || busy || !isSup;
    $("injectBtn").disabled = !ready || busy || !isSup;
  }

  async function refresh() {
    tab = await query();
    const name = supported(tab);
    $("providerName").textContent = name || "Open AI tab";
    $("connection").classList.toggle("ready", Boolean(name));
    buttons();
    return tab;
  }

  async function request(msg) {
    const target = await refresh();
    if (!supported(target) || !Number.isInteger(target?.id)) {
      throw new Error("Switch to ChatGPT, Gemini, or Claude first.");
    }
    let ping;
    try {
      ping = await send(target.id, { action: "BRIDGE_PING" }, 500);
    } catch (_) {}
    if (ping?.version !== chrome.runtime.getManifest().version) {
      await chrome.scripting.executeScript({
        target: { tabId: target.id },
        files: ["preservation.js", "content.js"],
      });
    }
    const res = await send(target.id, msg);
    if (!res?.ok)
      throw new Error(res?.error || "Failed to communicate with AI tab.");
    return res;
  }

  function payload() {
    if (!business.value.trim() && !snapshot.value.trim())
      throw new Error("Capture a chat first.");
    P.checkSnapshot(snapshot.value, original, $("compactConversation").checked);
    const text = P.handoff(projectName.value, business.value, snapshot.value);
    P.verify(text, original, $("compactConversation").checked);
    return $("exportFormat").value === "markdown" ? text : P.readable(text);
  }
  $("exportFormat").addEventListener("change",()=>{ preview(); chrome.storage.local.set({exportFormat:$("exportFormat").value}); });
  $("compactConversation").addEventListener("change", async () => {
    if (original) snapshot.value = P.render(original, $("compactConversation").checked).text;
    await chrome.storage.local.set({ compactConversation: $("compactConversation").checked, chatSnapshot: snapshot.value });
    preview();
    status("Preview rebuilt from original; manual preview edits replaced.");
  });

  projectName.addEventListener("input", () =>
    saveDebounced({ projectName: projectName.value }),
  );
  business.addEventListener("input", () =>
    saveDebounced({ businessContext: business.value }),
  );
  snapshot.addEventListener("input", () => {
    metadata = null;
    preview();
    saveDebounced({ chatSnapshot: snapshot.value, captureMetadata: null });
  });
  $("messageLimit").addEventListener("change", () =>
    chrome.storage.local.set({ messageLimit: $("messageLimit").value }),
  );

  $("captureBtn").addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    buttons();
    $("captureBtn").textContent = "Capturing…";
    status("Capturing chat & generating context…");
    try {
      const res = await request({
        action: "CAPTURE_CHAT",
        messageLimit: $("messageLimit").value,
        compactConversation: $("compactConversation").checked,
      });
      original = res.original;
      $("compactConversation").checked = res.compact;
      snapshot.value = res.snapshot;
      business.value = res.autoContext || business.value;
      metadata = res.metadata;
      if (res.metadata?.title)
        projectName.value = res.metadata.title.slice(0, 50);

      await chrome.storage.local.set({
        projectName: projectName.value,
        businessContext: business.value,
        chatSnapshot: snapshot.value,
        captureMetadata: metadata,
        originalCapture: original,
        compactConversation: res.compact,
      });
      preview();
      status(
        `${res.verification} ${metadata.messages} of ${metadata.loadedMessages ?? metadata.messages} loaded messages.${metadata.scopeNotice || ""}${metadata.truncated ? " Older messages omitted at limit; originals retained." : ""} Loaded DOM only.`,
        "success",
      );
    } catch (e) {
      status(`${e.message}${snapshot.value ? " Previous capture is still shown; it was not updated." : ""}`, "error");
    } finally {
      busy = false;
      $("captureBtn").textContent = "↓ Capture chat";
      buttons();
    }
  });

  $("injectBtn").addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    buttons();
    try {
      const res = await request({
        action: "INJECT_CONTEXT",
        text: payload(),
        projectName: projectName.value,
        compact: $("compactConversation").checked,
        exportFormat: $("exportFormat").value,
      });
      status(`${res.verification} Review & send.`, res.unverified ? "info" : "success");
    } catch (e) {
      status(e.message, "error");
    } finally {
      busy = false;
      buttons();
    }
  });

  $("copyPromptBtn").addEventListener("click", async () => {
    if (busy) return;
    busy = true; buttons();
    try {
      status(await P.copy(payload(), original, $("compactConversation").checked), "success");
    } catch (e) {
      status(e.message, "error");
    } finally {
      busy = false; buttons();
    }
  });

  chrome.storage.local.get(
    [
      "projectName",
      "businessContext",
      "chatSnapshot",
      "messageLimit",
      "captureMetadata",
      "originalCapture",
      "compactConversation",
      "exportFormat",
    ],
    (data) => {
      original = data.originalCapture || null;
      $("exportFormat").value=data.exportFormat === "markdown" ? "markdown" : "readable";
      $("compactConversation").checked = Boolean(data.compactConversation);
      projectName.value = data.projectName || "ContextBridge";
      business.value = data.businessContext || "";
      snapshot.value = data.chatSnapshot || "";
      if (["4", "12", "all", "code"].includes(data.messageLimit))
        $("messageLimit").value = data.messageLimit === "code" ? "all" : data.messageLimit;
      metadata = data.captureMetadata || null;
      preview();
      ready = true;
      refresh();
    },
  );
})();
