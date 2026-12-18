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
    statsTimer = null;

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

  // Save each field immediately. A shared timer used to drop the previous
  // field and could overwrite a new capture after the popup had changed modes.
  function saveEdit(data) {
    chrome.storage.local.set(data).catch(error => status('Could not save edits. ' + error.message, 'error'));
    clearTimeout(statsTimer);
    statsTimer = setTimeout(() => {
      if ('chatSnapshot' in data) P.updateOutline(snapshot,$("exportFormat").value);
      savings();
    }, 160);
  }

  function updateScopeNotice() {
    const notice = $("scopeNotice");
    notice.textContent = P.scopeNotice(original, $("messageLimit").value);
    notice.hidden = !notice.textContent;
  }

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

  function savings() {
    $("charCount").textContent = '';
  }
  function updateCaptureWarning() { const savedUrl = original?.url || metadata?.url; const currentUrl = tab?.url; const different = Boolean(savedUrl && currentUrl && supported(tab) && savedUrl.split(/[?#]/)[0] !== currentUrl.split(/[?#]/)[0]); $("captureWarning").hidden = !different; $("captureWarning").textContent = different ? "Saved capture is from another chat. Capture this chat to replace it, or review before inserting." : ""; }
  function refreshCaptureSummary() {
    updateCaptureWarning();
    updateScopeNotice();
    P.updateOutline(snapshot, $("exportFormat").value);
    savings();
    $("captureMeta").textContent = metadata
      ? `${metadata.provider}: ${metadata.messages} messages captured.${metadata.imageNotice || ""}`
      : "Floating icon is also active on AI tabs.";
  }

  function buttons() {
    const isSup = Boolean(supported(tab));
    for (const id of ["messageLimit", "exportFormat"]) $(id).disabled = !ready || busy;
    $("saveBtn").disabled = !ready || busy || !original;
    for (const field of [projectName,business,snapshot]) field.readOnly = !ready || busy;
    $("captureBtn").disabled = !ready || busy || !isSup;
    $("injectBtn").disabled = !ready || busy || !isSup;
    $('viewInsertedFile').hidden = !['Gemini','Claude'].includes(supported(tab));
    $('viewInsertedFile').disabled = busy || !ready;
  }

  async function refresh() {
    tab = await query();
    updateCaptureWarning();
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
        files: ["markdown-preview.js", "preservation.js", "content.js"],
      });
    }
    const res = await send(target.id, msg, msg.action === 'CAPTURE_CHAT' ? 380000 : 12000);
    if (!res?.ok)
      throw new Error(res?.error || "Failed to communicate with AI tab.");
    return res;
  }

  function payload(format = 'markdown') {
    if (!business.value.trim() && !snapshot.value.trim())
      throw new Error("Capture a chat first.");
    return P.exportHandoff(projectName.value, business.value, P.snapshotValue(snapshot), original,
      false, format);
  }
  $("exportFormat").addEventListener("change",()=>{ refreshCaptureSummary(); chrome.storage.local.set({exportFormat:$("exportFormat").value}); });
  projectName.addEventListener("input", () => saveEdit({projectName:projectName.value}));
  business.addEventListener("input", () => saveEdit({businessContext:business.value}));
  snapshot.addEventListener("input", () => {
    saveEdit({chatSnapshot:P.snapshotValue(snapshot)});
    status("Captured text edited. Capture again to restore the saved version.");
  });
  $("messageLimit").addEventListener("change", () => {
    updateScopeNotice();
    saveEdit({messageLimit:$("messageLimit").value});
  });


  $("saveBtn").addEventListener("click", async () => {
    if (busy || !original) return;
    busy = true; buttons();
    try {
      const name = await P.saveMarkdown(document,projectName.value,business.value,
        P.snapshotValue(snapshot),original,false);
      status("Checked against the saved capture. Download requested for " + name, "success");
    } catch (error) { status(error.message, "error"); }
    finally { busy = false; buttons(); }
  });

  $("captureBtn").addEventListener("click", async () => {
    if (busy) return;
    busy = true;
    buttons();
    $("captureBtn").textContent = "Capturing…";
    status("Capturing chat & generating context…");
    try {
      const requestedScope = $("messageLimit").value; if (requestedScope === "all-replace") { $("messageLimit").value = "all"; saveEdit({messageLimit:"all"}); } const res = await request({
        action: "CAPTURE_CHAT",
        messageLimit: requestedScope,
        compactConversation: false,
      });
      const project = res.metadata?.title?.slice(0,50) || projectName.value;
      const context = res.autoContext || business.value;
      // Keep the last usable capture if Chrome refuses a storage write.
      await chrome.storage.local.set({...(requestedScope === "all-replace" ? { previousCaptureBackup: await chrome.storage.local.get(["projectName", "businessContext", "chatSnapshot", "captureMetadata", "originalCapture", "compactConversation"]) } : {}),
        projectName:project, businessContext:context, chatSnapshot:res.snapshot,
        captureMetadata:res.metadata, originalCapture:res.original, compactConversation:false,
      });
      original = res.original;
      P.setSnapshot(snapshot, res.snapshot);
      business.value = context;
      projectName.value = project;
      metadata = res.metadata;
      refreshCaptureSummary();
      status(
        `${res.verification} ${metadata.messages} of ${metadata.loadedMessages ?? metadata.messages} loaded messages.${metadata.scopeNotice || ""} Loaded DOM only.`,
        res.unverified ? "info" : "success",
      );
    } catch (e) {
      status(`${e.message}${snapshot.value ? " Previous capture is still shown; it was not updated." : ""}`, "error");
    } finally {
      busy = false;
      $("captureBtn").textContent = "Capture chat";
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
        text: payload('markdown'),
        projectName: projectName.value,
        compact: false,
        exportFormat: 'markdown',
      });
      status(`${res.verification} Review & send.`, res.unverified ? "info" : "success");
    } catch (e) {
      status(e.message, "error");
    } finally {
      busy = false;
      buttons();
    }
  });

  $('viewInsertedFile').addEventListener('click',async()=>{
    try { status((await request({action:'PREVIEW_INSERTED_FILE'})).verification,'success'); }
    catch (error) { status(error.message,'error'); }
  });

  chrome.storage.local.get(
    [
      "projectName",
      "businessContext",
      "chatSnapshot",
      "messageLimit",
      "captureMetadata",
      "originalCapture",
      "exportFormat",
    ],
    (data) => {
      original = data.originalCapture || null;
      $("exportFormat").value=['readable','markdown'].includes(data.exportFormat) ? data.exportFormat : 'readable';
      projectName.value = data.projectName || "ContextBridge";
      business.value = data.businessContext || "";
      const restored = data.originalCapture && data.compactConversation
        ? P.render(data.originalCapture).text : data.chatSnapshot || "";
      P.setSnapshot(snapshot,restored);
      if (data.compactConversation) chrome.storage.local.set({chatSnapshot:restored,compactConversation:false});
      if (["4", "12", "all", "code"].includes(data.messageLimit))
        $("messageLimit").value = data.messageLimit === "code" ? "all" : data.messageLimit;
      metadata = data.captureMetadata || null;
      refreshCaptureSummary();
      ready = true;
      refresh();
    },
  );
})();
