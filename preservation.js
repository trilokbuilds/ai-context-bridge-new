/* Local, deterministic preservation. No API or regenerated code. */
(() => {
  const clean = t => t.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  function extract(element) {
    const segments = [];
    const raw = n => n.nodeType === 3 ? n.data : n.nodeName === 'BR' ? '\n' : Array.from(n.childNodes).map(raw).join('');
    const add = (kind, text, extra = {}) => {
      if (text) segments.push({kind, type:extra.structure ? 'structured' : kind === 'prose' ? 'text' : 'technical', text, language:null, filename:null, ...extra});
    };
    function textRun(text) {
      if (!text) return;
      // Ambiguous technical text stays together and is excluded from compression.
      const technical = /^(?:[ \t]*(?:\x60{3,}|~{3,}|\$ |>>> |npm |pip |git |Traceback\b|\w*(?:Error|Exception):|(?:const|let|var|def|class|import|from|return)\s|\w+\s*=))/m;
      if (technical.test(text)) add('protected', text, {source:'Ambiguous technical text', sourceConfidence:'unknown'});
      else add('prose', clean(text), {source:'DOM prose'});
    }
    const excluded = 'button, nav, script, style, [hidden], [aria-hidden="true"], .sr-only, [data-testid="copy-turn-action-button"]';
    const codeContainer = '[data-chatgpt-copy-code], [data-code-block-source], .cm-content, pre, code[data-language]';
    function captureCode(node) {
      const source = node.matches('[data-chatgpt-copy-code]') ? node : node.querySelector('code') || node;
      const languageNode = source.matches('[data-language]') ? source : source.querySelector('[data-language]');
      const declared = languageNode?.getAttribute('data-language') || node.getAttribute('data-language') ||
        /(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(source.getAttribute('class') || '')?.[1] ||
        node.querySelector('[data-code-block]')?.innerText?.split('\n')[0]?.trim().toLowerCase();
      const language = /^[\w+#.-]+$/.test(declared || '') ? declared : null;
      const canonical = node.getAttribute('data-chatgpt-copy-code');
      const editor = node.matches('.cm-content');
      const text = canonical ?? (editor ? Array.from(node.children).filter(line => line.matches('.cm-line'))
        .map(line => line.childNodes.length === 1 && line.firstChild.nodeName === 'BR' ? '' : raw(line)).join('\n') : raw(source));
      segments.push(Object.freeze({kind:'protected', type:'code', text, language, source:'DOM code',
        sourceConfidence: canonical !== null || node.matches('[data-code-block-source]') ? 'provider-source' : 'unknown'}));
    }
    const fileThumbnail = 'button[data-testid="file-thumbnail"]:not([hidden]):not([aria-hidden="true"])';
    function walk(node) {
      if(node.nodeType===3) {textRun(node.data);return;}
      if(node.nodeType===1 && node.matches(fileThumbnail)) {
        Array.from(node.querySelectorAll('img')).forEach(walk);
        return;
      }
      if(node.nodeType!==1 || node.matches(excluded))return;
      if(node.matches(codeContainer)) {captureCode(node);return;}
      if(node.matches('svg, img, canvas, iframe')) {
        const label=node.getAttribute('alt') || node.getAttribute('aria-label') || node.querySelector('title')?.textContent;
        if(node.matches('img') && (node.getAttribute('role')==='presentation' || (node.hasAttribute('alt') && node.getAttribute('alt')==='' && Number(node.getAttribute('width'))>0 && Number(node.getAttribute('width'))<=32 && Number(node.getAttribute('height'))>0 && Number(node.getAttribute('height'))<=32)))return;
        if(node.matches('svg') && !label && node.getAttribute('role') !== 'img')return;
        add('prose',`[Visual: ${label || node.tagName.toLowerCase()}; upload the original in the destination chat.]`,{visual:true});return;
      }
      if(node.matches('li, blockquote')) {
        const container=node.ownerDocument.createElement('div');
        Array.from(node.childNodes).forEach(child=>container.appendChild(child.cloneNode(true)));
        const parts=extract(container);
        if (parts.some(s => s.kind === 'protected')) { segments.push(...parts); return; }
        const body=parts.map(s=>s.kind==='protected' ? wrap(s).start+s.text+wrap(s).end : s.text).join('\n\n');
        if(!body)return;
        let formatted;
        if(node.matches('blockquote')) formatted=body.split('\n').map(line=>'> '+line).join('\n');
        else {
          const list=node.parentElement;
          const items=Array.from(list?.children || []).filter(el=>el.matches('li'));
          let number=Number(list?.getAttribute('start') || (list?.hasAttribute('reversed') ? items.length : 1));
          for(const item of items){if(item.hasAttribute('value'))number=Number(item.getAttribute('value'));if(item===node)break;number+=list.hasAttribute('reversed')?-1:1;}
          const marker=list?.matches('ol') ? number+'. ' : '- ';
          formatted=marker+body.split('\n').map((line,i)=>i?' '.repeat(marker.length)+line:line).join('\n');
        }
        add('prose',formatted,{structure:true});return;
      }
      if(node.matches('table, [role="table"]')) {
        if (node.querySelector(codeContainer)) { Array.from(node.childNodes).forEach(walk); return; }
        const rows=Array.from(node.querySelectorAll('tr, [role="row"]')).filter(r=>r.closest('table, [role="table"]')===node);
        const cells=rows.map(r=>Array.from(r.querySelectorAll('th,td,[role="cell"],[role="columnheader"]')).map(c=>extract(c).map(s=>s.text).join(' ').replace(/\|/g,'\\|').replace(/\n/g,'<br>')));
        const width=Math.max(0,...cells.map(r=>r.length));
        if(width){const line=r=>'| '+Array.from({length:width},(_,i)=>r[i] || '').join(' | ')+' |';
          const header=rows[0].querySelector('th,[role="columnheader"]') ? cells.shift() : Array(width).fill('');
          add('prose',[line(header),line(Array(width).fill('---')),...cells.map(line)].join('\n'));return;}
      }
      if(node.matches('[data-testid="file-upload"], [data-testid^="attachment"], a[download]')) {
        const name=node.getAttribute('download') || node.getAttribute('aria-label') || raw(node);
        add('prose',`[Attachment: ${clean(name)}; file contents not captured.]`,{source:'attachment label'});return;
      }
      // Keep each paragraph/list/table row as one readable unit, including
      // adjacent inline nodes. Code placeholders never undergo cleanup.
      if(node.matches('p, li, h1, h2, h3, h4, h5, h6, blockquote, tr') ||
         !node.querySelector('p, li, h1, h2, h3, h4, h5, h6, blockquote, tr, pre')) {
        let buffer=node.matches('h1,h2,h3,h4,h5,h6') ? '#'.repeat(Number(node.tagName[1]))+' ' : node.matches('li') ? (node.parentElement?.matches('ol') ? String(Array.from(node.parentElement.children).indexOf(node)+Number(node.parentElement.getAttribute('start') || 1))+'. ' : '- ') : node.matches('blockquote') ? '> ' : '';
        const flush=()=>{if(node.matches('h1,h2,h3,h4,h5,h6'))add('prose',clean(buffer));else textRun(buffer);buffer='';};
        const inline=n=>{
          if(n.nodeType===3){buffer+=n.data;return;}
          if(n.nodeType===1 && n.matches(fileThumbnail)){flush();walk(n);return;}
          if(n.nodeType!==1 || n.matches(excluded))return;
          if(n.matches(codeContainer)){flush();captureCode(n);return;}
          if(n.matches('code') && !n.closest('pre')) {const value=raw(n);const ticks='`'.repeat(Math.max(1,...Array.from(value.matchAll(/`+/g),m=>m[0].length+1)));buffer+=ticks+' '+value+' '+ticks;return;}
          if(n.matches('strong,b')){buffer+='**';Array.from(n.childNodes).forEach(inline);buffer+='**';return;}
          if(n.matches('em,i')){buffer+='*';Array.from(n.childNodes).forEach(inline);buffer+='*';return;}
          if(n.matches('a[href]') && !n.matches('a[download]')){buffer+='['+raw(n)+']('+n.getAttribute('href')+')';return;}
          if(n.matches('svg,img,canvas,iframe,table,[role="table"],pre, [data-testid="file-upload"], [data-testid^="attachment"], a[download]')){flush();walk(n);return;}
          if(n.matches('br')){buffer+='\n';return;}
          if(n.matches('td, th')){if(buffer && !buffer.endsWith(' | '))buffer+=' | ';}
          const block=n.matches('p,div,li,tr,h1,h2,h3,h4,blockquote');
          if(block){flush();walk(n);return;}
          Array.from(n.childNodes).forEach(inline);
        };
        Array.from(node.childNodes).forEach(inline);flush();return;
      }
      Array.from(node.childNodes).forEach(walk);
    }
    walk(element);
    return segments;
  }
  function fence(s) { return '`'.repeat(Math.max(3, ...Array.from(s.matchAll(/`+/g), m => m[0].length + 1))); }
  function wrap(segment, id) {
    const f = fence(segment.text);
    return { start: `${f}${segment.language || ''}\n`, end: `\n${f}` };
  }
  function render(original, compact = false) {
    const messages = original.messages.filter(message => original.exportIds.includes(message.id));
    const speaker = message => message.role === 'user' ? 'You' :
      message.role === 'assistant' ? original.provider : 'Unknown speaker';
    const full = { text: '', checks: [] };
    full.text = messages.map(message => {
      const body = message.segments.map((segment, index) => {
        if (segment.kind === 'prose') return segment.text;
        const id = `${original.id}-${message.id}-${index}`;
        const bounds = wrap(segment, id);
        full.checks.push({id, ...bounds, original: segment.text, expansions: []});
        return bounds.start + segment.text + bounds.end;
      }).filter(Boolean).join('\n\n');
      return `### Message ${message.id.replace(/^m/, '')} - ${speaker(message)} [${message.id}]\n\n${body}`;
    }).join('\n\n---\n\n');
    if (!compact) return full;

    const routine = /^(?:hi|hello|hey|thanks|thank you|okay|ok)[!. ]*$|^(?:ran|read|searched) \d+ (?:commands?|files?|results?)(?:, (?:ran|read|searched) \d+ (?:commands?|files?|results?))*[. ]*$/i;
    const filler = /^(?:here(?: is| are|'s) (?:the|an?) (?:example|overview|explanation|details)|happy to help|let me know if you (?:have questions|need anything else))[!:. ]*$/i;
    const critical = /[?]|\b(?:need|must|required|avoid|keep|error|failed|because|decided|fixed|passed|next|please|instead|do not|only|without|TODO)\b|\b\w+\.[a-z]{1,8}\b/i;
    const seen = new Set();
    const seenSentences = new Set();
    const fullChecks = new Map(full.checks.map(check => [check.id, check]));
    const checks = [];
    const text = messages.map(message => {
      const body = message.segments.map((segment, index) => {
        if (segment.kind !== 'prose') {
          const check = fullChecks.get(`${original.id}-${message.id}-${index}`);
          checks.push(check);
          return check.start + segment.text + check.end;
        }
        if (segment.visual || segment.structure || segment.source === 'attachment label' || segment.text.includes('`')) return segment.text;
        const value = segment.text.trim();
        if (routine.test(value)) return '';
        if (message.role === 'user') return segment.text;
        if (seen.has(value)) return '';
        seen.add(value);
        return value.split(/(?<=[.!?])\s+(?=\p{Lu})/u).filter(sentence => {
          if (critical.test(sentence)) return true;
          if (filler.test(sentence)) return false;
          if (seenSentences.has(sentence)) return false;
          seenSentences.add(sentence);
          return true;
        }).map(sentence => sentence.replace(/\bin order to\b/gi, 'to')
          .replace(/\bfor the purpose of\b/gi, 'for')
          .replace(/\bat this point in time\b/gi, 'now')).join(' ');
      }).filter(Boolean).join('\n\n');
      return body ? `**${speaker(message)} [${message.id}]**\n${body}` : '';
    }).filter(Boolean).join('\n\n');
    const brief = {text, checks};
    // A round trip must keep protected content and never expand either format.
    return brief.text && brief.text.length < full.text.length &&
      readable(brief.text).length <= readable(full.text).length ? brief : full;
  }
  // Convert presentation only. Fenced code and inline code spans are untouched.
  function readable(text) {
    const lines=text.split('\n'),out=[];let fenceChar=null,fenceLength=0;
    const prose=line=>{
      if(line.includes("`"))return line;
      const spans=line.split(/(`+[^`]*`+)/g);
      return spans.map((part,i)=>i%2?part:part.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,'$1 — $2').replace(/\*\*([^*]+)\*\*/g,'$1')).join('');
    };
    for(let i=0;i<lines.length;i++) {
      const line=lines[i],match=/^\s*(?:>\s*)?(`{3,}|~{3,})/.exec(line);
      if(fenceChar){out.push(line);if(match && match[1][0]===fenceChar && match[1].length>=fenceLength && !line.slice(match.index+match[0].length).trim()){fenceChar=null;}continue;}
      if(match){fenceChar=match[1][0];fenceLength=match[1].length;out.push(line);continue;}
      if (line.trim().startsWith('|')) { out.push(line); continue; }
      out.push(prose(line.replace(/^#{1,6}\s+/,'').replace(/\s+\[m\d+\]$/,'').replace(/^>\s?/,'Quote: ')));
    }
    return out.join('\n');
  }
  function tableCells(line) {
    return line.trim().replace(/^\|/,'').replace(/\|$/,'').split(/(?<!\\)\|/).map(x=>x.trim().replace(/\\\|/g,'|').replace(/<br>/g,'\n'));
  }
  function appendInline(parent,text) {
    // Use DOM nodes only: captured content must never execute HTML.
    const pattern=/(`+)([\s\S]*?)\1|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*]+)\*\*/g;
    let last=0;
    for(const m of text.matchAll(pattern)) {
      parent.appendChild(parent.ownerDocument.createTextNode(text.slice(last,m.index)));
      const el=parent.ownerDocument.createElement(m[1]?'code':m[3]?'a':'strong');
      el.textContent=m[1]?m[2]:m[3] || m[5];
      if(m[3]){el.href=m[4];el.title=m[4];el.target='_blank';el.rel='noopener noreferrer';el.style.color='#0066cc';}
      if(m[1])el.style.cssText='font-family:monospace;background:#ececf0;padding:2px 4px;';
      parent.appendChild(el);last=m.index+m[0].length;
    }
    parent.appendChild(parent.ownerDocument.createTextNode(text.slice(last)));
  }
  function readingView(textarea) {
    let view=textarea.nextElementSibling;
    if(!view?.classList.contains('cb-reading-view')) {
      view=textarea.ownerDocument.createElement('div');view.className='cb-reading-view';
      view.style.cssText='background:#fafafa;color:#1d1d1f;border:1px solid #dedee3;border-radius:10px;padding:12px;margin:8px 0;';
      const body=textarea.ownerDocument.createElement('div');body.className='cb-reading-body';body.style.cssText='max-height:420px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.6 system-ui;';view.appendChild(body);textarea.after(view);textarea.hidden=true;
    }
    const body=view.querySelector('.cb-reading-body');body.replaceChildren();
    const lines=textarea.value.split('\n');let card=body;
    const create=(tag,text)=>{const el=textarea.ownerDocument.createElement(tag);if(text!==undefined)appendInline(el,text);return el;};
    for(let i=0;i<lines.length;i++) {
      const line=lines[i];
      if(/^### Message \d+ [-\u2014] /.test(line)) {
        card=create('section');card.style.cssText='padding:12px;margin:12px 0;border-left:3px solid #0071e3;background:#ffffff;border-radius:8px;';
        const title=create('h3',line.replace(/^### /,'').replace(/\s+\[m\d+\]$/,''));title.style.cssText='color:#0066cc;font-size:16px;margin:0 0 12px;';card.appendChild(title);body.appendChild(card);continue;
      }
      const fenceMatch=/^\s*(`{3,}|~{3,})/.exec(line);
      if(fenceMatch){const content=[];while(i+1<lines.length){const next=lines[++i];if(next.trim()===fenceMatch[1])break;content.push(next);}const pre=create('pre');pre.textContent=content.join('\n');pre.style.cssText='overflow:auto;background:#f0f0f4;color:#1d1d1f;padding:12px;white-space:pre;font:13px/1.5 monospace;';card.appendChild(pre);continue;}
      if(line.trim().startsWith('|') && /^\s*\|[\s:|\-]+\|\s*$/.test(lines[i+1] || '')) {
        const table=create('table');table.style.cssText='border-collapse:collapse;width:100%;white-space:normal;margin:10px 0;';
        const row=(values,tag)=>{const tr=create('tr');values.forEach(value=>{const cell=create(tag,value);cell.style.cssText='padding:9px;border:1px solid #dedee3;text-align:left;vertical-align:top;';tr.appendChild(cell);});table.appendChild(tr);};
        row(tableCells(line),'th');i++;while(i+1<lines.length && lines[i+1].trim().startsWith('|'))row(tableCells(lines[++i]),'td');card.appendChild(table);continue;
      }
      if(/^---+$/.test(line.trim()) || !line.trim())continue;
      const heading=/^(#{1,6})\s+(.+)/.exec(line);
      const el=create(heading?'h4':'p',heading?heading[2]:line);el.style.margin='6px 0';card.appendChild(el);
    }
  }
  function difference(a, b) {
    let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++;
    return `first difference at UTF-16 offset ${i}; expected ${JSON.stringify(a.slice(i, i + 24))}, got ${JSON.stringify(b.slice(i, i + 24))} (lengths ${a.length}/${b.length})`;
  }
  const sha256 = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
    new TextEncoder().encode(text))), byte => byte.toString(16).padStart(2, '0')).join('');
  async function sealMessages(messages, captureId) {
    return Promise.all(messages.map(async message => ({...message, segments: await Promise.all(
      message.segments.map(async (segment, index) => segment.kind === 'prose' ? segment :
        Object.freeze({...segment, id: `${captureId}-${message.id}-${index}`, length: segment.text.length,
          sha256: await sha256(segment.text)}))
    )})));
  }
  async function verifySource(original) {
    if (!original?.messages) throw new Error('Capture a chat first.');
    for (const message of original.messages) for (const segment of message.segments) {
      if (segment.kind !== 'prose' && (!segment.sha256 || segment.length !== segment.text.length ||
          segment.sha256 !== await sha256(segment.text))) {
        throw new Error(`Source integrity is unknown or changed for ${message.id}, block ${segment.id || 'from an older capture'}. Recapture the chat.`);
      }
    }
  }

  function fencedBlocks(text) {
    const blocks = [];
    const lines = text.split('\n');
    for (let index = 0; index < lines.length; index++) {
      const opening = /^(`{3,})([\w+#.-]*)$/.exec(lines[index]);
      if (!opening) continue;
      const start = ++index;
      while (index < lines.length && lines[index] !== opening[1]) index++;
      if (index === lines.length) throw new Error('Unclosed code fence in export.');
      blocks.push({language:opening[2], text:lines.slice(start, index).join('\n')});
    }
    return blocks;
  }

  function verifyBlocks(snapshot, checks) {
    if (!checks.length) return;
    const blocks = fencedBlocks(snapshot);
    for (let index = 0; index < checks.length; index++) {
      const {id, start, original} = checks[index];
      const block = blocks[index];
      if (!block) throw new Error(`Code block ${id} is missing from the export.`);
      const language = /^`+([^\n]*)/.exec(start)[1];
      if (block.language !== language) throw new Error(`Code block ${id} language mismatch. Expected "${language}", got "${block.language}".`);
      if (block.text !== original) throw new Error(`Code block ${id} mismatch. ${difference(original, block.text)}.`);
    }
    if (blocks.length !== checks.length) throw new Error(`Code block count mismatch. Expected ${checks.length}, got ${blocks.length}.`);
  }
  function verify(text, original, compact = false) {
    if (!original?.messages || original.schema !== 1) throw new Error('No protected original saved. Recapture with this version before Verify & Copy/Insert.');
    const {text: expected, checks} = render(original, compact);
    const marker = /(?:^|\n)(?:## )?2\. Conversation Snapshot\n/.exec(text);
    const end = text.lastIndexOf('\n\n---\nContinue from this context.');
    const snapshot = text.startsWith('[CONTEXT BRIDGE HANDOFF') && marker && end > marker.index
      ? text.slice(marker.index + marker[0].length, end) : text;
    verifyBlocks(snapshot, checks);
    // Verify the entire canonical transcript, including prose, order and inline code.
    // The handoff and an existing draft may surround it; never edit protected content.
    if (!expected || (snapshot !== expected && snapshot !== readable(expected))) {
      throw new Error(`Mismatch detected: captured conversation changed or missing; ${difference(expected, snapshot)}. Recapture to replace an older-format preview.`);
    }
    const segments = original.messages.filter(m => original.exportIds.includes(m.id)).flatMap(m => m.segments);
    const isCode = s => s.source === 'DOM code' || s.language || /^`{3,}/m.test(s.text) ||
      (s.kind === 'protected' && /^\s*(?:const|let|var|def|class|import|function|return)\s/m.test(s.text));
    const hasCode = segments.some(s => isCode(s) || /`+[^`]+`+/.test(s.text));
    const hasProse = segments.some(s => !isCode(s) && s.text.replace(/(`+)[^`]+\1/g, '').trim());
    if (segments.some(s => s.sourceConfidence === 'unknown')) return 'UNKNOWN: Full source could not be confirmed. Export matches the captured text.';
    return hasCode ? (hasProse ? 'Captured messages and code verified.' : 'Captured code verified.') : 'Captured messages verified.';
  }
  function handoff(project, context, snapshot) {
    return `[CONTEXT BRIDGE HANDOFF — Project: ${(project || 'ContextBridge').trim()}]\n\n## 1. Project Context (Review)\n${context || 'Not provided'}\n\n## 2. Conversation Snapshot\n${snapshot || 'Not provided'}\n\n---\nContinue from this context. Review the progress and code above, avoid repeating completed work, and help with the next step.`;
  }
  function handoffFilename(project, compact = false, format = 'readable') {
    const base = String(project || 'ContextBridge')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
      .replace(/\s+/g, '-')
      .replace(/^[.-]+|[.-]+$/g, '')
      .slice(0, 48) || 'ContextBridge';
    const suffix = compact ? '-compact' : '-context';
    const ext = format === 'markdown' ? 'md' : 'txt';
    return `${base}${suffix}.${ext}`;
  }
  function checkSnapshot(snapshot, original, compact) {
    verify(snapshot, original, compact);
    if (snapshot.length > original.budget) throw new Error(`Size limit (${original.budget.toLocaleString()} chars) exceeded. Code was not cut. Select fewer messages or use compact mode.`);
  }
  function destination(expected, actual, original, compact) {
    if(typeof actual !== 'string')return {ok:true,unverified:true,verification:'Inserted; destination read-back not verified.'};
    if(actual===expected)return {ok:true,verification:'Destination text matches export.'};
    if(actual.trim()===expected.trim()) {
      verify(expected,original,compact);
      return {ok:true,verification:'Protected text matches captured original; editor changed outer blank space only.'};
    }
    let detail = difference(expected,actual);
    const handoffStart = actual.lastIndexOf('[CONTEXT BRIDGE HANDOFF');
    if (handoffStart !== -1) {
      try { verify(actual.slice(handoffStart), original, compact); }
      catch (error) { if (/^Code block /.test(error.message)) detail = error.message; }
    }
    return {ok:false,error:`Destination mismatch detected: ${detail} Review draft; do not send.`};
  }
  async function copy(text, original, compact) {
    await verifySource(original);
    const verification = verify(text, original, compact);
    await navigator.clipboard.writeText(text);
    // Query only: never request clipboard permission or trigger a read prompt.
    try {
      const permission = await navigator.permissions?.query({name: 'clipboard-read'});
      if (permission?.state === 'granted' && navigator.clipboard.readText) {
        const read = await navigator.clipboard.readText();
        if (read !== text) throw new Error('Clipboard mismatch detected; copied text differs from export.');
        return verification + ' Copied; clipboard read-back matches.';
      }
    } catch (e) { if (e.message.startsWith('Clipboard mismatch')) throw e; }
    return verification + ' Copied; clipboard read-back not verified.';
  }
  function updateOutline(textarea, format = "readable") {
    readingView(textarea);
    const markdown = format === 'markdown';
    textarea.hidden = !markdown;
    textarea.style.display = markdown ? 'block' : 'none';
    textarea.nextElementSibling.style.display = markdown ? 'none' : 'block';
    let panel=textarea.previousElementSibling;
    if(!panel?.classList.contains('cb-message-index')) {
      panel=textarea.ownerDocument.createElement('div');panel.className='cb-message-index';
      panel.style.cssText='max-height:180px;overflow:auto;display:flex;gap:6px;flex-wrap:wrap;margin:8px 0;padding:8px;background:#f0f0f4;border-radius:8px;';
      panel.setAttribute('aria-label','Captured message index');textarea.before(panel);
    }
    panel.replaceChildren();
    const matches=Array.from(textarea.value.matchAll(/^### Message (\d+) — (.+) \[m\d+\]$/gm));
    if(!matches.length){panel.textContent='Message index is available in the full conversation view.';panel.style.color='#6e6e73';return;}
    for(let i=0;i<matches.length;i++) {
      const match=matches[i],button=textarea.ownerDocument.createElement('button');button.type='button';
      button.textContent=`Message ${match[1]} — ${match[2]}`;
      button.style.cssText='padding:6px 9px;border:1px solid #64748b;border-radius:6px;background:#233b55;color:#fff;font-weight:700;cursor:pointer;';
      button.addEventListener('click',()=>{if(!markdown){textarea.nextElementSibling.querySelectorAll('section')[i]?.scrollIntoView({block:'nearest'});return;}textarea.hidden=false;textarea.focus();textarea.setSelectionRange(match.index,matches[i+1]?.index ?? textarea.value.length);
        const before=textarea.value.slice(0,match.index).split('\n').length-1;
        textarea.scrollTop=before*(parseFloat(getComputedStyle(textarea).lineHeight)||18);
      });panel.appendChild(button);
    }
  }
  function compactStats(original, snapshot, compact, format) {
    if (!compact || !original || !snapshot) return '';
    const formatText = text => format === 'markdown' ? text : readable(text);
    const describe = output => {
      const words = output.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}’'-]*/gu)?.length || 0;
      const chars = Array.from(output).length;
      return `${words.toLocaleString()} words, ${chars.toLocaleString()} characters, ~${Math.ceil(chars / 4).toLocaleString()} tokens`;
    };
    const full = formatText(render(original, false).text);
    const brief = formatText(snapshot);
    const savings = full.length ? Math.round(100 * (1 - brief.length / full.length)) : 0;
    const protectedSize = original.messages.filter(m => original.exportIds.includes(m.id)).flatMap(m => m.segments).filter(s => s.kind !== 'prose').reduce((sum, s) => sum + Array.from(s.text).length, 0);
    const result = savings > 0 ? `${savings}% fewer characters.` : 'No size savings for this capture.';
    return `Original: ${describe(full)}\nCompacted: ${describe(brief)}\n${result} Token counts are estimates. Protected text: ${protectedSize.toLocaleString()} characters.`;
  }
  globalThis.ContextBridgePreserve = { sealMessages, verifySource, compactStats, readable, readingView, updateOutline, extract, render, verify, handoff, handoffFilename, checkSnapshot, copy, difference, destination };
})();
