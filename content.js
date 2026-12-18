(() => {
  const key = "__contextBridgeV2";
  const uiCleanup = [];
  let retired = false, floatingRoot = null, ownedListener = null, ownedStorageListener = null;
  const reloadMessage = "Extension was reloaded/updated. Open the extension popup and click Capture to reconnect. If needed, reload the AI tab once.";
  const runtimeAlive = () => {
    try { return !retired && Boolean(chrome.runtime?.id); } catch (_) { return false; }
  };
  function retire() {
    retired = true;
    uiCleanup.splice(0).forEach(cleanup=>cleanup());
    const shadow = floatingRoot;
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
    const status = floatingRoot?.getElementById("st");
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
  const chatGPTTurn = '[data-testid^="conversation-turn-"], [data-turn], [data-message-role="user"], [data-message-role="assistant"]';
  const claudeUser = '[data-cds="UserMessage"], [data-testid="user-message"], [data-testid="user-message-content"], .font-user-message';
  const claudeAssistant = '[data-testid="assistant-message"], .font-claude-message, .font-claude-response';

  function findMessageNodes(name, root) {
    const usable = (el) => !el.closest('[hidden], [aria-hidden="true"], #cb-floating-host, nav, aside, [role="navigation"], [contenteditable="true"]') &&
      getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden';
    if (name === "Gemini") {
      let nodes = Array.from(root.querySelectorAll("user-query, section[data-test-id='user-query'], section[data-test-id='model-response'], model-response")).filter(usable);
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
    const explicit = node.getAttribute("data-message-role") || node.getAttribute("data-message-author-role") || node.getAttribute("data-turn");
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
    return node.matches('user-query, [data-test-id="user-query"], [data-testid="user-message"], .font-user-message') ? "user" : "assistant";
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

    const extracted = nodes.map((node,index) => {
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
      // File-only user turns can have an empty text container. Keep their
      // position and state explicitly that the file bytes are unavailable.
      const fileNodes = role === 'user' ? Array.from(node.querySelectorAll(
        '[data-testid*="file" i], [data-testid*="attachment" i], [class*="file-chip"], [class*="attachment"], [class*="file-preview"], [class*="file-container"], [class*="file-name"], a[download], a[href$=".pdf" i], img[alt], img[src]'
      )).filter(el => !el.closest('nav, [role="menu"], [hidden], [aria-hidden="true"]') &&
        getComputedStyle(el).display !== 'none' &&
        !(el.matches('img') && (el.getAttribute('role') === 'presentation' ||
          /avatar|profile|icon/i.test(el.getAttribute('class') || '') ||
          (Number(el.getAttribute('width')) > 0 && Number(el.getAttribute('width')) <= 32 &&
           Number(el.getAttribute('height')) > 0 && Number(el.getAttribute('height')) <= 32)))) : [];
      const fileLabel = el => [el.getAttribute('aria-label'),el.getAttribute('title'),
        el.getAttribute('alt'),el.getAttribute('download'),el.textContent].filter(Boolean).join(' ').trim();
      const fileTypes = [...new Set(fileNodes.map(el => {
        const label = fileLabel(el);
        if (/\.pdf\b|\bpdf\b/i.test(label)) return 'PDF';
        if (el.matches('img') || /\b(?:image|photo|picture)\b|\.(?:png|jpe?g|webp|gif)\b/i.test(label)) return 'photo';
        // Empty attachment containers appear on ordinary Gemini user turns.
        // Require a visible file label or an actual download link.
        return /\.[a-z0-9]{2,8}(?:\s|$)|\b(?:uploaded file|attached file|attachment|upload file)\b/i.test(label) ||
          el.matches('a[download]') ? 'file' : null;
      }).filter(Boolean))];
      const hasFileNotice = segments.some(s => s.visual || s.source === 'attachment label');
      if (fileTypes.length && !hasFileNotice)
        segments.push({kind:'prose',type:'text',text:'[Attachment: ' +
          fileTypes.join(' and ') + '; upload the original in the destination chat.]',
          language:null, filename:null, source:'attachment label'});
      const attachmentTypes = fileTypes.length ? fileTypes :
        segments.filter(s => s.visual || s.source === 'attachment label').map(s =>
          /\.pdf\b|\bpdf\b/i.test(s.text) ? 'PDF' : s.visual ? 'photo' : 'file');
      // data-testid describes a UI component. Claude reuses it on every
      // message of the same role, so it can never identify an individual turn.
      const clipped = Array.from(node.querySelectorAll(
        '[class*="line-clamp"], [style*="line-clamp"], button, [role="button"]'
      )).some(el => {
        if (!visible(el) || el.closest('nav, [role="menu"], pre')) return false;
        if (el.matches('button, [role="button"]')) {
          const label = (el.getAttribute('aria-label') || el.textContent || '').trim();
          return el.getAttribute('aria-expanded') !== 'true' &&
            /^(?:read more|show (?:full|entire) (?:message|text)|expand (?:message|text)|show more text)$/i.test(label);
        }
        return el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2 &&
          parseInt(getComputedStyle(el).webkitLineClamp,10) > 0;
      });
      return {id:'m' + (index + 1), role, segments, clipped,
        attachmentTypes:[...new Set(attachmentTypes)],
        source: {url:location.href, messageId:node.getAttribute('data-message-id') ||
          node.querySelector('[data-message-id]')?.getAttribute('data-message-id') ||
          node.closest('[data-chatgpt-search-unit-key]')?.getAttribute('data-chatgpt-search-unit-key') ||
          node.id || null}};
    });
    return extracted.filter(m => m.segments.length);
  }


  // Scrolling starts at the newest message and moves toward older pages.
  // Match contiguous ranges, never individual repeated words like "OK".
  // A shared turn ID can contain both a user prompt and an assistant reply.
  function mergeHistory(history, batch, allowGap = true) {
    const older = batch.map(message => ({
      key: JSON.stringify([message.role, message.source?.messageId ||
        message.segments.map(s => [s.kind, s.language, s.text])]),
      message,
    }));
    if (!older.length) return true;
    if (!history.length) { history.push(...older); return true; }
    // Scroll anchoring can move a virtual window in either direction. Match
    // the longest contiguous overlap anywhere, including a newer suffix.
    let best = null;
    for (let offset = 1 - older.length; offset < history.length; offset++) {
      const start = Math.max(0,offset), end = Math.min(history.length,offset+older.length);
      const count = end-start;
      if (best && count <= best.count) continue;
      let matches = true;
      for (let i=start;i<end;i++) if (history[i].key !== older[i-offset].key) {matches=false;break;}
      if (matches) best = {offset,count};
    }
    if (best) {
      const merged=[];
      for (let i=Math.min(0,best.offset);i<Math.max(history.length,best.offset+older.length);i++)
        merged.push(older[i-best.offset] || history[i]);
      history.splice(0,history.length,...merged);
      return true;
    }
    // A partial render with familiar source IDs is not another page. Never
    // append those messages a second time; retry after the page settles.
    const known = new Set(history.filter(item=>item.message.source?.messageId).map(item=>item.key));
    if (older.some(item=>item.message.source?.messageId && known.has(item.key))) return false;
    // No anchor between pages. Retain both pages and flag possible gaps.
    if (allowGap) history.unshift(...older);
    return false;
  }

  async function scanHistory(name, mode, captureUrl, retry, deadline) {
    const root = conversationRoot(name);
    const first = findMessageNodes(name, root)[0];
    const named = root.querySelector('[aria-label="Conversation"], .thread-scroll-container');
    let scroller;
    for (let el = first?.parentElement; el; el = el.parentElement) {
      if (el.scrollHeight > el.clientHeight + 2 && el.clientHeight &&
          (el === named || el === document.scrollingElement || /auto|scroll/.test(getComputedStyle(el).overflowY))) {
        scroller = el;
        break;
      }
    }
    scroller ||= first && named?.contains(first) ? named : null;
    if (!scroller) {
      if (loadingHistory() || !first) await sleep(550);
      if (location.href !== captureUrl) throw Error('Chat changed while loading history.');
      return {messages:messages(),complete:false,staticView:true};
    }
    const savedBottom = scroller.scrollHeight - scroller.scrollTop;
    const history = [];
    const move = top => scroller.scrollTo ? scroller.scrollTo({top,behavior:'instant'}) : scroller.scrollTop = top;
    let gap = false, complete = false, topSince = null, nudged = false;
    let lastHeight = 0, lastContent, dirty = true;
    const observer = typeof MutationObserver === 'function' ? new MutationObserver(()=>{ dirty = true; }) : null;
    observer?.observe(root,{subtree:true,childList:true,characterData:true,attributes:true,
      attributeFilter:['data-message-id','data-chatgpt-copy-code','data-code-block-source','data-chatgpt-search-unit-key','aria-hidden']});
    try {
      move(scroller.scrollHeight);
      await sleep(350);
      while (Date.now() < deadline) {
        requireRuntime();
        if (location.href !== captureUrl) throw Error('Chat changed while loading history. Capture again.');
        if (!scroller.isConnected) break;
        if (loadingHistory()) {
          topSince = null;
          await sleep(250);
          continue;
        }
        const atTop = scroller.scrollTop <= 2;
        const content = root.textContent;
        const changed = lastHeight !== scroller.scrollHeight || lastContent !== content;
        const count = history.length;
        // Avoid extracting every code block again on each unchanged scroll step.
        if (dirty || changed || !history.length || (atTop && topSince === null) || mode !== 'all') {
          dirty = false;
          let batch = messages();
          if (!batch.length || !mergeHistory(history,batch,false)) {
            // A virtual list may briefly unmount the intervening page.
            await sleep(550);
            if (location.href !== captureUrl) throw Error('Chat changed while loading history.');
            batch = messages();
            if (!batch.length || loadingHistory()) { topSince=null; continue; }
            if (!mergeHistory(history,batch)) gap = true;
          }
        }
        lastHeight = scroller.scrollHeight;
        lastContent = content;
        if (mode !== 'all' && history.length >= Number(mode)) break;
        if (!atTop || changed || history.length !== count) {
          topSince = null;
          nudged = false;
        }
        if (atTop) {
          topSince ??= Date.now();
          const quiet = Date.now() - topSince;
          if (quiet >= (retry ? 5500 : 4000)) {
            const finalBatch = messages();
            if (!finalBatch.length || loadingHistory()) { topSince = null; continue; }
            if (!mergeHistory(history, finalBatch)) gap = true;
            if (history.length !== count) { topSince = null; continue; }
            complete = !gap;
            break;
          }
          if (quiet >= 1500 && !nudged) {
            nudged = true;
            move(Math.min(120,scroller.clientHeight/3));
            await sleep(180);
            if (location.href !== captureUrl) throw Error('Chat changed while loading history.');
            if (scroller.scrollHeight === lastHeight && root.textContent === content) move(0);
          }
        } else {
          const step = Math.max(1,scroller.clientHeight * (retry ? 0.45 : 0.7));
          move(Math.max(0,scroller.scrollTop - step));
        }
        await sleep(atTop || retry ? 400 : 250);
      }
      return {messages:history.map((item,index)=>({...item.message,id:'m'+(index+1)})),complete,gap,
        interrupted:!complete && !gap && (mode === 'all' || history.length < Number(mode))};
    } finally {
      if (observer) observer.disconnect();
      if (location.href === captureUrl) move(Math.max(0,scroller.scrollHeight - savedBottom));
    }
  }

  let scanning = false;
  async function collectHistory(name, mode, captureUrl, expected = [], overrideBaseline = false) {
    if (scanning) throw Error('History is already being checked. Wait for it to finish.');
    scanning = true;
    try {
      const deadline = Date.now() + 120000;
      const first = await scanHistory(name, mode, captureUrl, false, deadline - 30000);
      const actual = mode === 'all' ? first.messages : first.messages.slice(-Number(mode));
      const differs = expected.length && (actual.length !== expected.length || !first.staticView &&
        expected.some((m,i)=>canonical(m) !== canonical(actual[i])));
      let previousCount = 0;
      if (mode === 'all' && !expected.length && !overrideBaseline && typeof localGet === 'function') {
        const {captureMetadata:prev} = await localGet(['captureMetadata']);
        if (prev?.scope === 'all' && prev.url === captureUrl.split(/[?#]/)[0] &&
            !prev.scopeNotice && new URL(captureUrl).pathname !== '/') previousCount = prev.messages;
      }
      if (!first.interrupted && !first.gap && !differs && actual.length && actual.length >= previousCount &&
          (mode === 'all' || actual.length >= Number(mode) || first.complete)) return first;
      await sleep(550);
      if (location.href !== captureUrl) throw Error('Chat changed while loading history.');
      const second = await scanHistory(name, mode, captureUrl, true, deadline);
      if ((previousCount || overrideBaseline) && (second.gap || second.interrupted))
        throw Error('History still has a gap after retrying. Previous capture kept.');
      if (second.messages.length < previousCount)
        throw Error('Loaded only ' + second.messages.length + ' messages compared with ' + previousCount + ' last time. Previous capture kept. Check for missing history or a changed conversation branch.');
      if (second.messages.length < first.messages.length && !expected.length)
        return first.gap ? first : {...first, interrupted:true};
      return second;
    } finally { scanning = false; }
  }

  const canonical = message => JSON.stringify({role:message.role,segments:message.segments.map(s=>({kind:s.kind,text:s.text,language:s.language || ''}))});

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
      const busy = loadingHistory();
      if (nodes.length && !busy && Date.now() - stableSince >= 450) { settled = true; break; }
      await sleep(140);
    }
    if (location.href !== captureUrl) {
      return { ok: false, error: "Chat changed while capturing. Capture the selected chat again." };
    }
    if (!settled && findMessageNodes(name, conversationRoot(name)).length) {
      return { ok: false, error: "Chat is still loading or generating. Wait for it to finish, then capture again." };
    }

    const collected = await collectHistory(name, mode, captureUrl, [], rawMode === 'all-replace');
    if (collected.interrupted || loadingHistory()) throw Error('History did not finish loading. The previous capture was kept.');
    const found = collected.messages;
    if (!found.length) {
      return {
        ok: false,
        error: `No supported messages found on ${name}. Refresh the tab after updating the extension. Open a conversation and retry.`,
      };
    }

    const selected = mode === "all" ? found : found.slice(-Number(mode));
    const captureId = crypto.randomUUID();
    let original = {
      schema: 1, id: captureId, provider: name, captureScope: mode, preserveTurns:true,
      url: captureUrl, capturedAt: new Date().toISOString(), budget: max,
      messages: await P.sealMessages(selected, captureId), exportIds: [],
      completeness: collected.complete ? 'Reached the top of the loaded conversation.' : 'Loaded messages collected while scrolling; additional history may remain.'
    };
    // Export every selected message. The previous budget silently omitted history.
    const compact = false;
    original.exportIds = selected.map(message => message.id);
    await P.verifySource(original);
    requireRuntime();
    if (location.href !== captureUrl) {
      return {ok:false,error:'Chat changed during capture. Capture the selected chat again.'};
    }
    const snapshot = P.render(original, compact).text;
    original.budget = Math.max(max, snapshot.length);
    P.verify(snapshot, original, compact);
    const verification = 'Export matches captured text.';

    const cleanTitle =
      document.title
        .replace(/\s*[-|–]\s*(ChatGPT|Gemini|Claude).*$/i, "")
        .trim() || document.title;
    const attachmentMessages = selected.filter(message => message.attachmentTypes?.length);
    const metadata = {
      imageNotice: attachmentMessages.length ? ` ${attachmentMessages.length} message(s) contain a PDF, photo or file. Upload the originals in the destination chat.` : "",
      provider: name,
      title: cleanTitle,
      url: location.href.split(/[?#]/)[0],
      capturedAt: new Date().toISOString(),
      messages: original.exportIds.length,
      loadedMessages: found.length,
      truncated: false,
      scope: mode,
      scopeNotice: collected.gap ? ' Loaded pages did not overlap. Some messages may be missing.' : selected.length < found.length
        ? " Select All messages (load history) to include the earlier loaded messages." : "",
    };
    const clipped = selected.some(m=>m.clipped);
    const autoContext = `• Source: ${metadata.title} (${name})
• Goal/current task: not inferred. Review the conversation below.
• Capture: loaded messages only; ${metadata.messages} of ${found.length} loaded messages exported.${metadata.scopeNotice}
• Capture scope: ${clipped ? 'Some content may be collapsed. Expand it before capture.' : 'Available messages in the selected range. Review the capture before inserting.'}`;
    // Only condense context created by this capture. Edited notes and any
    // subsequent Verify result must survive the switch to Compact.
    original.generatedContext = {
      full: autoContext,
      summary: name + ' \u00b7 ' + metadata.messages + '/' + found.length + ' loaded messages.',
      warning: collected.gap ? ' Possible gap between loaded pages.' : clipped ? ' Some content may be collapsed.' : '',
    };
    return { ok: true, unverified:Boolean(collected.gap), verification, snapshot, autoContext, metadata, original, compact };
  }

  const loadingHistory = () => Array.from(document.querySelectorAll(
    'main [aria-busy="true"], model-response[aria-busy="true"], [data-testid="stop-button"], [aria-label="Stop generating"], [aria-label="Stop response"], [aria-label="Stop streaming"], .result-streaming'
  )).some(visible);

  let inserting = false;
  let insertedFile = null;
  async function previewInsertedFile() {
    const saved = insertedFile?.url === location.href ? insertedFile : (await localGet(['lastInsertedFile'])).lastInsertedFile;
    if (!saved || saved.url !== location.href) throw Error('Insert a context file into this chat first.');
    P.previewFile(document,saved);
    return {ok:true,verification:'Opened ContextBridge file preview.'};
  }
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

  function findFileInputs(scopes, file, box) {
    const composerForm = box.closest("form");
    const inputs = [];
    const collect = (container) => {
      for (const el of container?.querySelectorAll?.('input[type="file"]') || []) {
        // Never put a conversation in a different form (profile, search, etc.).
        const form = el.form || el.closest("form");
        if ((form && form !== composerForm) || el.closest('nav, aside, [role="navigation"]')) continue;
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
      Boolean(el.closest?.("#cb-floating-host, #cb-file-preview"));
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

  async function attachViaDrop(box, file, scopes, filename, before, ensureDestination) {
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
      ensureDestination();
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
    const destinationUrl = location.href;
    const saved = await localGet(["originalCapture", "projectName"]);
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
          !el.closest('[inert], #cb-floating-host, nav, aside, [role="navigation"], ' + MESSAGE_CONTAINER_SELECTOR),
      );

    if (!box)
      return {
        ok: false,
        error: "Chat input box not found. Click inside the chat box first.",
      };

    await P.verifySource(saved.originalCapture);
    const hasUnknownConfidence = saved.originalCapture.messages.some(m => m.segments.some(s => s.sourceConfidence === "unknown"));

    const compact = false;
    const exportFormat = 'markdown';
    const projectName = options.projectName ?? saved.projectName ?? "ContextBridge";
    const filename = P.handoffFilename(projectName, compact, exportFormat);
    const mime = 'text/markdown';
    if (typeof File !== "function") {
      return { ok: false, error: "File creation is unavailable here. Try inserting from another supported browser." };
    }
    const file = new File([text], filename, { type: mime });
    if (typeof file.text === "function") {
      const fileText = await file.text();
      const check = P.destination(text, fileText, saved.originalCapture, compact);
      if (!check.ok) return check;
    }

    const ensureDestination = () => {
      if (location.href !== destinationUrl || box.isConnected === false) throw Error("Chat changed. Check the attachment before trying again.");
    };
    ensureDestination();
    const scopes = composerScopes(box);
    const previous = lastInsertion.get(box);
    if (previous?.url === destinationUrl && previous.text === text && previous?.filename === filename && previous.result?.ok &&
        hasAttachmentChip(box, scopes, filename, previous.chipsBefore)) {
      return { ok: true, verification: `${filename} is already attached.` };
    }

    const before = attachmentSnapshot(box, scopes, filename);
    let attached = false;
    for (const input of findFileInputs(scopes, file, box)) {
      ensureDestination();
      if (await attachViaInput(input, file, box, scopes, filename, before)) {
        attached = true;
        break;
      }
    }
    if (!attached) {
      ensureDestination();
      attached = await attachViaPaste(box, file, scopes, filename, before);
    }
    if (!attached) {
      ensureDestination();
      attached = await attachViaDrop(box, file, scopes, filename, before, ensureDestination);
    }
    ensureDestination();

    if (!attached) {
      return {
        ok: false,
        error: `Could not attach ${filename} automatically in this chat box. Use Save Markdown in the editor, then upload the downloaded file.`,
      };
    }

    const previewNotice = ['Gemini','Claude'].includes(provider()) ? ' Use View inserted file to inspect its contents.' : '';
    const statusDetail = `Attached ${filename} (${compact ? "compacted" : "full"}; matches captured text).${previewNotice}`;
    const result = {
      ok: true,
      filename,
      unverified: hasUnknownConfidence,
      verification: hasUnknownConfidence
        ? `Original code or technical formatting could not be confirmed. ${statusDetail}`
        : `Attached ${filename} (${compact ? "compacted" : "full"}; file content verified).${previewNotice}`,
    };
    lastInsertion.set(box, { url:destinationUrl, text, filename, chipsBefore: before.chips, result });
    insertedFile = {text,filename,url:location.href};
    await localSet({lastInsertedFile:insertedFile});
    return result;
  }

  // Grammarly-style Floating Widget inside Shadow DOM
  function mountFloatingWidget() {
    if (!provider() || document.getElementById("cb-floating-host")) return;

    const host = document.createElement("div");
    host.id = "cb-floating-host";
    document.body.appendChild(host);
    const shadow = host.attachShadow({mode:"closed"});
    floatingRoot = shadow;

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
        .btn[hidden] { display: none; }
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
        .verify-btn {
          margin-top: 7px; background: #eaf3ff; color: #0071e3; border: 1px solid #c7ddf5;
        }
        .status { font-size: 10.5px; color: #6e6e73; text-align: center; margin-top: 7px; min-height: 14px; }
        .status.ok { color: #0071e3; font-weight: 600; }
        .status.err { color: #b43e2f; font-weight: 600; }
        .panel { width: 285px; border-radius: 17px; padding: 17px; background: #f6f5f2; color: #242335;
          border-color: #e5e3ed; box-shadow: 0 16px 56px #24233526, 0 2px 8px #2423350d; }
        .fab { border-radius: 14px; background: linear-gradient(145deg,#8277ed,#493dc3);
          box-shadow: 0 4px 16px #5146c940; }
        .fab:hover { background: #4137ad; }
        .top { background: #f6f5f2; padding-bottom: 11px; border-bottom: 1px solid #e5e3ed; margin-bottom: 14px; }
        .brand { font-size: 14px; letter-spacing: -.3px; gap: 9px; }
        .brand-dot { background: #5146c9; width: 9px; height: 9px; border-radius: 3px; box-shadow: 0 0 0 4px #efedfc; }
        .icon-btn { width: 30px; height: 30px; border-color: #e5e3ed; color: #696779; border-radius: 8px; }
        .icon-btn:hover { background: #efedfc; color: #5146c9; }
        select { min-height: 38px; border-color: #e5e3ed; color: #242335; padding: 9px 10px; }
        .btn { min-height: 40px; padding: 10px 12px; border-radius: 10px; }
        .btn-cap { background: #5146c9; }
        .btn-cap:hover:not(:disabled) { background: #4137ad; }
        .btn-ins { border-color: #d9d5e5; color: #453e62; }
        .btn-ins:hover:not(:disabled) { background: #efedfc; border-color: #bcb4e8; color: #5146c9; }
        .panel > label { display: flex; align-items: center; gap: 8px; margin: 3px 0 12px; padding: 10px;
          border: 1px solid #e8e5f6; background: #f8f7fe; border-radius: 9px; color: #49435d; font-size: 11px; font-weight: 500; }
        input[type=checkbox] { width: 16px; height: 16px; flex-shrink: 0; margin: 0; accent-color: #5146c9; }
        .editor { border-color: #e5e3ed; margin-top: 16px; padding-top: 12px; }
        label { color: #696779; margin: 10px 0 6px; font-size: 11px; }
        textarea, input:not([type=checkbox]) { background: #fff; color: #242335; border-color: #e5e3ed;
          padding: 10px 11px; border-radius: 10px; font-size: 12px; line-height: 1.65; }
        textarea::placeholder, input::placeholder { color: #757182; }
        textarea { min-height: 85px; }
        .status { color: #696779; font-size: 11px; line-height: 1.6; margin-top: 12px; overflow-wrap: anywhere; }
        .status.ok { color: #246744; }
        .status.err { color: #b5363c; }
        #scopeNotice { font-size:11px; color:#774a0c; background:#fff6df; border-radius:8px; padding:8px; margin:0 0 10px; }
        .preview-actions { display:flex; gap:6px; margin:8px 0; }
        .preview-actions button { flex:1; margin:0; padding:6px 4px; min-height:32px; font-size:11px; }
        .cb-reading-view { background: #fbfafc !important; border-color: #e5e3ed !important; }
        .cb-reading-body { color: #242335; }
        .cb-message-index { background: #efedfc !important; border-radius: 9px !important; }
        .cb-message-index button { background: #fff !important; color: #5146c9 !important; border-color: #cfc9ee !important; font-size: 11px; }
        .cb-reading-body section { border-left-color: #5146c9 !important; }
        .cb-reading-body h3 { color: #5146c9 !important; }
        button:focus-visible,select:focus-visible,input:focus-visible,textarea:focus-visible { outline:3px solid #a89ff0;outline-offset:3px; }
        @media(prefers-reduced-motion:reduce) { * { transition:none!important; } }
      </style>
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
            <option value="all">All messages (load history)</option><option value="all-replace">All messages (replace saved baseline)</option>
          </select>
          <div id="scopeNotice" role="status" hidden></div>
          <button class="btn btn-cap" id="capBtn">Capture chat</button>
          <button class="btn btn-ins" id="insBtn">Insert into AI ↗</button>
          <button class="btn btn-ins" id="viewFileBtn" hidden>View inserted file</button>

          <div class="editor">
            <label>Project Name</label>
            <input id="projInput" type="text" placeholder="ContextBridge">
            <label>Auto Project Context (Editable)</label>
            <textarea id="ctxInput" placeholder="Auto-filled when you capture..."></textarea>
            <label>View format <select id="exportFormat"><option value="readable">Readable text</option><option value="markdown">Markdown</option></select></label><label>Captured chat</label>
            <textarea id="snapInput" placeholder="Captured messages appear here..."></textarea>
            <div class="preview-actions">
              <button class="btn btn-ins" id="saveBtn" title="Download the same Markdown file used for insertion">Save Markdown</button>
            </div>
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

    const keys = ["projectName","businessContext","chatSnapshot","messageLimit","compactConversation","exportFormat","originalCapture"];
    let syncVersion = 0, shownCapture = null, outlineValue, outlineFormat;
    const syncFromStorage = async () => {
      const version = ++syncVersion;
      const data = await localGet(keys);
      if (version !== syncVersion || !panel.classList.contains("open")) return;
      shownCapture = data.originalCapture?.id;
      const format = data.exportFormat === 'markdown' ? 'markdown' : 'readable';
      $s("exportFormat").value = format;
      if (projInput.value !== data.projectName) projInput.value = data.projectName ?? "ContextBridge";
      if (ctxInput.value !== data.businessContext) ctxInput.value = data.businessContext || "";
      const value = data.originalCapture && data.compactConversation
        ? P.render(data.originalCapture).text : data.chatSnapshot || "";
      if (data.compactConversation) localSet({chatSnapshot:value,compactConversation:false}).catch(report);
      P.setSnapshot(snapInput,value);
      if (panel.classList.contains("expanded") && (outlineValue !== value || outlineFormat !== format)) {
        P.updateOutline(snapInput,format);
        outlineValue = value;
        outlineFormat = format;
      }
      if (["4","12","all","code"].includes(data.messageLimit)) {
        scopeSelect.value = data.messageLimit === "code" ? "all" : data.messageLimit;
      }
      const notice = $s("scopeNotice");
      notice.textContent = [typeof data.originalCapture?.url === "string" && data.originalCapture.url.split(/[?#]/)[0] !== location.href.split(/[?#]/)[0] ? "Saved capture is from another chat. Capture this chat to replace it." : "", P.scopeNotice(data.originalCapture,scopeSelect.value)].filter(Boolean).join(" ");
      notice.hidden = !notice.textContent;
    };
    $s('viewFileBtn').hidden = !['Gemini','Claude'].includes(provider());
    // Closed widgets do not need a copy of a different tab's capture.
    // Only a matching attachment needs a click handler.
    localGet(['lastInsertedFile'],data=>{
      if (!insertedFile && data.lastInsertedFile?.url === location.href) insertedFile = data.lastInsertedFile;
    }).catch(report);
    const storageChanged = (changes,area) => {
      if (area !== 'local') return;
      const file = changes.lastInsertedFile?.newValue;
      if (file?.url === location.href) insertedFile = file;
      if (panel.classList.contains("open") && keys.some(key=>key in changes)) syncFromStorage().catch(report);
    };
    globalThis.__contextBridgeStorageListener = storageChanged;
    ownedStorageListener = storageChanged;
    try { chrome.storage.onChanged.addListener(storageChanged); } catch (error) { report(error); return; }

    const wrap=$s("wrap");
    let panelPlaced=false,activeDrag=null,suppressIconClick=false;
    const clamp=(value,max)=>Math.max(8,Math.min(Math.max(8,max),value));
    const place=(element,x,y,width,height)=>{element.style.left=clamp(x,window.innerWidth-width-8)+"px";element.style.top=clamp(y,window.innerHeight-height-8)+"px";element.style.right="auto";element.style.bottom="auto";};
    const panelSize=()=>({width:panel.offsetWidth || (panel.classList.contains("expanded")?560:255),height:panel.offsetHeight || 300});
    const fitPanel=()=>{const r=panel.getBoundingClientRect(),size=panelSize();place(panel,r.left,r.top,size.width,size.height);};
    const showPanel=()=>{
      panel.classList.add("open");
      syncFromStorage().then(()=>{if(panel.classList.contains("open"))fitPanel();}).catch(report);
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
    bind($s('viewFileBtn'),'click',async()=>{
      try { await previewInsertedFile(); }
      catch (error) { setStatus(error.message,'err'); }
    });
    bind($s("expandBtn"),"click",()=>{panel.classList.toggle("expanded");fitPanel();syncFromStorage().catch(report);});
    // A scroll is not a click: no scroll or wheel handler dismisses the panel.
    let outsideGesture=null;
    const outsideStart=event=>{outsideGesture=event.composedPath().includes(host)?null:{x:event.clientX,y:event.clientY,scrolled:false};};
    const outsideMove=event=>{if(outsideGesture && Math.hypot(event.clientX-outsideGesture.x,event.clientY-outsideGesture.y)>5)outsideGesture.scrolled=true;};
    const scrolled=()=>{if(outsideGesture)outsideGesture.scrolled=true;};
    const outside=event=>{if(!event.composedPath().includes(host) && !activeDrag && !outsideGesture?.scrolled)panel.classList.remove("open");outsideGesture=null;};
    const resize=()=>{const r=wrap.getBoundingClientRect();place(wrap,r.left,r.top,44,44);if(panel.classList.contains("open"))fitPanel();};
    const events=[[document,"click",outside,false],[document,"pointerdown",outsideStart,true],[document,"pointermove",outsideMove,true],[document,"scroll",scrolled,true],[document,"wheel",scrolled,true],[window,"resize",resize,false]];
    const attachmentPreview = event => {
      if (!['Gemini','Claude'].includes(provider()) || !insertedFile) return;
      const chip = P.attachmentTarget(event.target, insertedFile.filename);
      if (!chip) return;
      if (insertedFile.url !== location.href) {
        // A send may assign a new conversation URL; ordinary navigation must
        // not make an old preview replace a different chat's attachment.
        const source = new URL(insertedFile.url);
        const current = new URL(location.href);
        if (source.origin !== current.origin || !['/','/app','/app/','/new'].includes(source.pathname)) return;
        insertedFile = {...insertedFile,url:location.href};
        localSet({lastInsertedFile:insertedFile}).catch(report);
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      P.previewFile(document,insertedFile);
    };
    events.push([document,'click',attachmentPreview,true]);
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
      localSet({ chatSnapshot: P.snapshotValue(snapInput) }),
    );
    const actionControls = ["capBtn","insBtn","scopeSelect","exportFormat","saveBtn"];
    const lockActions = locked => {
      for (const id of actionControls) $s(id).disabled = locked;
      for (const field of [projInput,ctxInput,snapInput]) field.readOnly = locked;
    };
    async function currentCapture() {
      const data = await localGet(["originalCapture"]);
      if (shownCapture !== data.originalCapture?.id) throw Error("The saved capture changed. Capture again and retry.");
      return data;
    }
    bind($s("saveBtn"), "click", async () => {
      lockActions(true);
      try {
        const {originalCapture} = await currentCapture();
        const name = await P.saveMarkdown(document,projInput.value,ctxInput.value,P.snapshotValue(snapInput),originalCapture,false);
        setStatus("Checked against the saved capture. Download requested for " + name,"ok");
      } finally { lockActions(false); }
    });
    // 1. Capture Chat + Silent Auto-Context
    bind($s("capBtn"), "click", async () => {
      lockActions(true);
      $s("capBtn").textContent = "Capturing…";
      setStatus("Reading chat & building context…");
      try {
        const requestedScope = scopeSelect.value; if (requestedScope === "all-replace") { scopeSelect.value = "all"; localSet({messageLimit:"all"}).catch(report); } const res = await capture({ messageLimit: requestedScope, compactConversation: false });
        if (!res.ok) throw new Error(res.error);
        const proj = res.metadata?.title
          ? res.metadata.title.slice(0, 50)
          : projInput.value || "ContextBridge";
        await localSet({...(requestedScope === "all-replace" ? { previousCaptureBackup: await localGet(["projectName", "businessContext", "chatSnapshot", "captureMetadata", "originalCapture", "compactConversation"]) } : {}),
          projectName: proj,
          businessContext: res.autoContext,
          chatSnapshot: res.snapshot,
          captureMetadata: res.metadata,
          originalCapture: res.original,
          compactConversation: false,
        });
        setStatus(
          `${res.verification} ${res.metadata.messages} of ${res.metadata.loadedMessages} loaded messages.${res.metadata.scopeNotice}${res.metadata.imageNotice || ""} Loaded DOM only.`,
          res.unverified ? "" : "ok",
        );
      } catch (e) {
        setStatus(`${e.message || "Capture failed"} Previous saved capture was not updated.`, "err");
      } finally {
        lockActions(false);
        $s("capBtn").textContent = "Capture chat";
        if (!runtimeAlive()) retire();
      }
    });

    // Both floating actions verify the saved capture before use.
    async function verifiedPayload() {
      const data = await currentCapture();
      const text = P.exportHandoff(projInput.value, ctxInput.value, P.snapshotValue(snapInput),
        data.originalCapture, false, 'markdown');
      return {text, data};
    }
    bind($s("insBtn"), "click", async () => {
      lockActions(true);
      try {
        const {text} = await verifiedPayload();
        const res = await inject(text, {
          projectName: projInput.value,
          compact: false,
        });
        setStatus(res.ok ? `${res.verification} Review & send.` : res.error, res.ok ? (res.unverified ? "" : "ok") : "err");
      } catch(e) { setStatus(e.message, "err"); }
      finally { lockActions(false); }
    });
  }

  const listener = (req, sender, respond) => {
    if (!runtimeAlive()) { retire(); respond({ok:false,error:reloadMessage}); return false; }
    if (sender?.id !== chrome.runtime.id) return false;
    if (req?.action === "BRIDGE_PING") {
      respond({ ok: true, version: chrome.runtime.getManifest().version });
      return false;
    }
    if (req?.action === 'PREVIEW_INSERTED_FILE') {
      previewInsertedFile().then(respond).catch(error=>respond({ok:false,error:error.message}));
      return true;
    }
    if (!["CAPTURE_CHAT", "INJECT_CONTEXT"].includes(req?.action)) return false;
    (async () =>
      req.action === "CAPTURE_CHAT" ? await capture(req) : await (async () => {
        const data = await localGet(["originalCapture", "chatSnapshot", "projectName"]);
        P.checkSnapshot(data.chatSnapshot || "", data.originalCapture, false);
        P.verify(req.text, data.originalCapture, false);
        return inject(req.text, {
          projectName: req.projectName ?? data.projectName,
          compact: false,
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

