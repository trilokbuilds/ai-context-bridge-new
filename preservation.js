/* Local, deterministic preservation. No API or regenerated code. */
(() => {
  const clean = text => {
    const normalize = t => t.replace(/\r\n/g, '\n').replace(/\u00a0/g, ' ').replace(/\n{3,}/g, '\n\n');
    // Whitespace cleanup applies to prose only, including when a paragraph
    // contains inline code with nonbreaking spaces or intentional blank lines.
    let output = '', end = 0;
    for (const match of text.matchAll(/(`+)([\s\S]*?)\1(?!`)/g)) {
      output += normalize(text.slice(end, match.index)) + match[0];
      end = match.index + match[0].length;
    }
    return (output + normalize(text.slice(end))).trim();
  };
  function extract(element) {
    const segments = [];
    const raw = n => n.nodeType === 3 ? n.data : n.nodeName === 'BR' ? '\n' : Array.from(n.childNodes).map(raw).join('');
    const add = (kind, text, extra = {}) => {
      if (text) segments.push({kind, type:extra.structure ? 'structured' : kind === 'prose' ? 'text' : 'technical', text, language:null, filename:null, ...extra});
    };
    function textRun(text) {
      if (!text) return;
      // Ambiguous technical text stays together and is excluded from compression.
      const technical = /^(?:[ \t]*(?:\x60{3,}|~{3,}|\$[\w{]|\$ |PS\s+[^>]*>|\.\\|&\s+|>>> |winget |Invoke-[A-Za-z]+|Get-[A-Za-z]+|Set-[A-Za-z]+|Start-[A-Za-z]+|npm |pip |git |Traceback\b|\w*(?:Error|Exception):|(?:const|let|var|def|class|import|from|return)\s|\w+\s*=))/m;
      if (technical.test(text)) add('protected', text, {source:'Ambiguous technical text', sourceConfidence:'unknown'});
      else add('prose', clean(text), {source:'DOM prose'});
    }
    const excluded = 'button, nav, script, style, [hidden], [aria-hidden="true"], .sr-only, [data-testid="copy-turn-action-button"]';
    const codeContainer = '[data-chatgpt-copy-code], [data-code-block-source], .cm-content, pre, code[data-language]';
    function captureCode(node) {
      const source = node.matches('[data-chatgpt-copy-code]') ? node : node.querySelector('code') || node;
      // Editors can sit inside <pre>/<code>. Their line elements do not contain
      // newline text nodes, so textContent would silently join separate lines.
      const editor = source.matches('.cm-content') ? source : source.querySelector('.cm-content');
      const languageNode = source.matches('[data-language]') ? source : source.querySelector('[data-language]');
      const declared = languageNode?.getAttribute('data-language') || node.getAttribute('data-language') ||
        /(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(source.getAttribute('class') || '')?.[1] ||
        /(?:^|\s)(?:language|lang)-([\w+#.-]+)/.exec(node.getAttribute('class') || '')?.[1] ||
        (node.querySelector('[data-code-block]')?.innerText || node.querySelector('[data-code-block]')?.textContent)?.split('\n')[0]?.trim().toLowerCase();
      const language = /^[\w+#.-]+$/.test(declared || '') ? declared : null;
      const canonical = node.getAttribute('data-chatgpt-copy-code') ?? source.getAttribute('data-chatgpt-copy-code');
      const lines = editor ? Array.from(editor.children).filter(line => line.matches('.cm-line')) : [];
      const text = canonical ?? (lines.length ? lines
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
        const body=parts.map(s=>s.text).join('\n\n');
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
          if(n.matches('code') && !n.closest('pre')) {
            const value=raw(n);
            const ticks='`'.repeat(Math.max(1,...Array.from(value.matchAll(/`+/g),m=>m[0].length+1)));
            const pad=/^`|`$/.test(value) || (/^ | $/.test(value) && /\S/.test(value)) ? ' ' : '';
            buffer+=ticks+pad+value+pad+ticks;return;
          }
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
  function wrap(segment) {
    const f = fence(segment.text);
    return { start: `${f}${segment.language || ''}\n`, end: `\n${f}` };
  }
  // Use the same boundary for model input and local rules. Uncertain code,
  // structured data, attachments and user text never enter either compressor.
  const critical = /[?\d]|\b(?:need|must|required|requires?|avoid|keep|error|failed|because|decided|fixed|passed|next|please|instead|not|no|never|cannot|should|only|without|TODO|however|except|unless|before|after|first|last|latest|previous|changed|replace|prefer|want|remember|if|until|otherwise|exactly|always|preserve|prohibited)\b|n['\u2019]t\b|\b\w+\.[a-z]{1,8}\b/i;
  const technical = /[`{}\\|<>]|~~~|https?:\/\/|\]\(|(?:^|\s)\/[\w.-]+\/|\w+_\w+|\w+\(.*\)|^\s*(?:[#>$@]|PS\s+[^>]*>|npm |pip |git |python |py |def |import |const |let |class |function |return |curl |node |sudo |select .+ from |[\w.]+\s*=)/im;
  function prosePart(message, segment) {
    if (message.role !== 'assistant' || segment.kind !== 'prose' || segment.visual ||
        segment.source === 'attachment label' || technical.test(segment.text)) return null;
    const marker = /^(?:[-*]|\d+[.)])\s+/.exec(segment.text)?.[0] || '';
    if (segment.structure && !marker) return null;
    const text = segment.text.slice(marker.length);
    if (text.includes('\n') || (marker && technical.test(text))) return null;
    return {marker, text};
  }
  // Keep the old segment index for whole paragraphs. Sentence ranges in
  // mixed paragraphs get separate IDs beyond the existing segment indices.
  function render(original, compact = false) {
    const selected = new Set(original.exportIds);
    const messages = original.messages.filter(message => selected.has(message.id));
    const speaker = message => message.role === 'user' ? 'You' :
      message.role === 'assistant' ? original.provider : 'Unknown speaker';
    const full = {text:'', checks:[]};
    full.text = messages.map(message => {
      const body = message.segments.map((segment, index) => {
        if (segment.kind === 'prose') return segment.text;
        const id = `${original.id}-${message.id}-${index}`;
        const bounds = wrap(segment);
        full.checks.push({id, ...bounds, original: segment.text});
        return bounds.start + segment.text + bounds.end;
      }).filter(Boolean).join('\n\n');
      return `### Message ${message.id.replace(/^m/, '')} - ${speaker(message)} [${message.id}]\n\n${body}`;
    }).join('\n\n---\n\n');
    return full;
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
    const lines=textarea.value.split('\n'), headings=[], offsets=[0];
    for (const line of lines) offsets.push(offsets[offsets.length-1] + line.length + 1);
    let card=body;
    const create=(tag,text)=>{const el=textarea.ownerDocument.createElement(tag);if(text!==undefined)appendInline(el,text);return el;};
    for(let i=0;i<lines.length;i++) {
      const line=lines[i];
      const message=/^### (?:Message )?(\d+) (?:[-\u2014] )?(You|ChatGPT|Gemini|Claude|Unknown speaker)(?: \[m\d+\])?$/.exec(line);
      if (message) {
        // Build the index during the same pass that skips fenced code.
        headings.push({number:message[1], speaker:message[2], index:offsets[i], line:i});
        card=create('section');card.style.cssText='padding:12px;margin:12px 0;border-left:3px solid #0071e3;background:#ffffff;border-radius:8px;';
        const title=create('h3',line.replace(/^### /,'').replace(/\s+\[m\d+\]$/,''));title.style.cssText='color:#0066cc;font-size:16px;margin:0 0 12px;';card.appendChild(title);body.appendChild(card);continue;
      }
      const fenceMatch=/^\s*(`{3,}|~{3,})/.exec(line);
      if (fenceMatch) {
        const language=line.slice(fenceMatch[0].length).trim();
        if (language) {
          const label=create('div');
          label.textContent=language;
          label.style.cssText='font:600 11px monospace;color:#57536e;margin-top:12px;';
          card.appendChild(label);
        }
        const content=[];
        while (i+1<lines.length) {
          const next=lines[++i];
          if (next.trim()===fenceMatch[1]) break;
          content.push(next);
        }
        const pre=create('pre');
        pre.textContent=content.join('\n');
        pre.style.cssText='overflow:auto;background:#f0f0f4;color:#1d1d1f;padding:12px;white-space:pre;font:13px/1.5 monospace;';
        card.appendChild(pre);
        continue;
      }
      if(line.trim().startsWith('|') && /^\s*\|[\s:|\-]+\|\s*$/.test(lines[i+1] || '')) {
        const table=create('table');table.style.cssText='border-collapse:collapse;width:100%;white-space:normal;margin:10px 0;';
        const row=(values,tag)=>{const tr=create('tr');values.forEach(value=>{const cell=create(tag,value);cell.style.cssText='padding:9px;border:1px solid #dedee3;text-align:left;vertical-align:top;';tr.appendChild(cell);});table.appendChild(tr);};
        row(tableCells(line),'th');i++;while(i+1<lines.length && lines[i+1].trim().startsWith('|'))row(tableCells(lines[++i]),'td');card.appendChild(table);continue;
      }
      if(/^---+$/.test(line.trim()) || !line.trim())continue;
      const heading=/^(#{1,6})\s+(.+)/.exec(line);
      const el=create(heading?'h4':'p',heading?heading[2]:line);el.style.margin='6px 0';card.appendChild(el);
    }
    return headings;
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
    if (!original?.messages || original.schema !== 1) throw new Error('No protected original saved. Recapture with this version before Verify/Insert.');
    const {text: expected, checks} = render(original, compact);
    const end = text.lastIndexOf('\n\n---\nContinue from this context.');
    let snapshot = text;
    if (text.startsWith('[CONTEXT BRIDGE HANDOFF') && end !== -1) {
      // A custom project note may contain a heading with the same name.
      const header = compact ? /(?:^|\n)(?:## )?(?:2\. Conversation Snapshot|Conversation)\n/g
        : /(?:^|\n)(?:## )?2\. Conversation Snapshot\n/g;
      const plain = readable(expected);
      for (const marker of text.matchAll(header)) {
        if (marker.index >= end) break;
        snapshot = text.slice(marker.index + marker[0].length, end);
        if (snapshot === expected || snapshot === plain) break;
      }
    }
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
    const uncertain = original.messages.filter(m=>original.exportIds.includes(m.id) &&
      m.segments.some(s=>s.sourceConfidence === 'unknown')).map(m=>m.id.replace(/^m/,''));
    if (uncertain.length) return 'Captured text matches the export. Original code or technical formatting could not be confirmed in message(s) ' + uncertain.join(', ') + '.';
    return hasCode ? (hasProse ? 'Captured messages and code verified.' : 'Captured code verified.') : 'Captured messages verified.';
  }
  function handoff(project, context, snapshot) {
    return `[CONTEXT BRIDGE HANDOFF — Project: ${(project || 'ContextBridge').trim()}]\n\n## 1. Project Context (Review)\n${context || 'Not provided'}\n\n## 2. Conversation Snapshot\n${snapshot || 'Not provided'}\n\n---\nContinue from this context. Review the progress and code above, avoid repeating completed work, and help with the next step.`;
  }
  function compactHandoff(project, context, snapshot, original) {
    const generated = original.generatedContext;
    let notes = context;
    if (generated && context === generated.full) notes = generated.summary + generated.warning;
    // Verify replaces the last auto-generated line. Preserve its entire note.
    if (generated && context && context !== generated.full) {
      const prefix = generated.full.slice(0, generated.full.lastIndexOf('\n'));
      const suffix = context.slice(prefix.length);
      if (context.startsWith(prefix) && /^\n[\u2022\u0007] Verification: /.test(suffix)) {
        notes = generated.summary + suffix;
      }
    }
    return '[CONTEXT BRIDGE HANDOFF - Project: ' + (project || 'ContextBridge').trim() + ']\n' +
      (notes ? notes + '\n\n' : '') + '## Conversation\n' + snapshot +
      '\n\n---\nContinue from this context. Skip completed steps.';
  }
  function exportHandoff(project, context, snapshot, original, compact, format = 'readable') {
    checkSnapshot(snapshot, original, compact);
    const text = compact ? compactHandoff(project, context, snapshot, original) : handoff(project, context, snapshot);
    return format === 'markdown' ? text : readable(text);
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
  function attachmentTarget(target, filename) {
    const element = target?.nodeType === 3 ? target.parentElement : target;
    if (!element?.closest) return null;
    // Never hijack remove/download/menu controls inside an attachment card.
    const action = element.closest('button,[role="button"],a');
    if (/remove|delete|download|menu|dismiss/i.test(action?.getAttribute('aria-label') || '')) return null;
    let node = element;
    for (let depth = 0; node && depth < 7; depth++, node = node.parentElement) {
      if (!node.matches('button,a,[role="button"],[data-testid*="file"],[data-testid*="attachment"]')) continue;
      const label = node.getAttribute('aria-label') || '';
      const text = node.textContent?.trim() || '';
      if (label === filename || text === filename ||
          (label.includes(filename) && label.length < filename.length + 100) ||
          (text.includes(filename) && text.length < filename.length + 80)) return node;
    }
    return null;
  }
  function verificationContext(context, result) {
    const lines = String(context || '').split('\n').filter(line => !/^\s*[•\u0007]\s*(?:Message completeness not verified; loaded DOM only\.|History was collected while scrolling\.|Loaded messages collected while scrolling;|Possible collapsed\/clipped message\.|Capture scope:|Verification:)/.test(line));
    return lines.join('\n').trimEnd() + '\n• Verification: ' + (result.contextNote || result.verification);
  }
  function previewFile(document, file) {
    const previous = document.getElementById('cb-file-preview');
    previous?.close(); previous?.remove();
    const previousFocus = document.activeElement;
    const dialog = document.createElement('dialog');
    dialog.id = 'cb-file-preview';
    dialog.style.cssText = 'position:fixed;box-sizing:border-box;z-index:2147483646;width:min(900px,90vw);height:min(700px,75vh);min-width:min(280px,95vw);min-height:min(220px,90vh);max-width:95vw;max-height:90vh;resize:both;overflow:hidden;padding:16px;border:1px solid #d6d0f0;border-radius:16px;background:#fff;color:#242335;box-shadow:0 20px 80px #0004;';
    dialog.setAttribute('aria-label','ContextBridge inserted file preview');
    dialog.style.maxWidth = 'calc(100vw - 16px)';
    dialog.style.maxHeight = 'calc(100vh - 16px)';
    const title = document.createElement('h2');
    title.textContent = file.filename;
    title.style.cssText = 'font:600 16px system-ui;overflow-wrap:anywhere;margin:0 0 10px;padding:8px 0;cursor:move;touch-action:none;user-select:none;';
    title.title = 'Drag to move preview';
    title.tabIndex = 0;
    title.setAttribute('aria-label',file.filename + '. Drag or use arrow keys to move preview.');
    title.style.flexShrink = '0';
    const note = document.createElement('p');
    note.textContent = 'Drag the filename to move. Drag the corner grip to resize, or choose a screen size. You can keep using the chat behind this window.';
    note.style.cssText = 'font:12px system-ui;color:#696779;';
    note.style.flexShrink = '0';
    const close = document.createElement('button');
    close.textContent = 'Close preview';
    close.type = 'button';
    close.style.cssText = 'font:13px system-ui;padding:8px 12px;border:1px solid #d6d0f0;border-radius:8px;background:#efedfc;color:#4137ad;cursor:pointer;';
    const controls = document.createElement('div');
    controls.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px;flex-shrink:0;';
    const half = close.cloneNode(false), quarter = close.cloneNode(false);
    half.textContent = 'Half screen'; quarter.textContent = 'Quarter screen';
    controls.append(half,quarter,close);
    const grip = document.createElement('button');
    grip.type = 'button'; grip.textContent = '◢';
    grip.setAttribute('aria-label','Resize file preview');
    grip.title = 'Drag to resize, or use arrow keys';
    grip.style.cssText = 'flex-shrink:0;align-self:flex-end;width:28px;height:28px;padding:0;border:0;background:#efedfc;color:#4137ad;border-radius:5px;cursor:nwse-resize;touch-action:none;user-select:none;font:20px system-ui;';
    const text = document.createElement('div');
    text.setAttribute('data-cb-markdown-preview','');
    text.style.cssText = 'flex:1;min-height:0;overflow:auto;padding:20px 14px;background:#fff;';
    const shadow = text.attachShadow({mode:'closed'});
    const style = document.createElement('style');
    const renderer = globalThis.ContextBridgeMarkdown;
    if (!renderer) throw Error('Reload ContextBridge to load the document preview.');
    style.textContent = renderer.styles;
    const article = document.createElement('article');
    const presentation = file.text.replace(/^\[CONTEXT BRIDGE HANDOFF [-\u2014] Project: (.*)\]/,'# $1');
    article.append(renderer.render(document,presentation));
    shadow.append(style,article);
    close.addEventListener('click',()=>dialog.close());
    dialog.addEventListener('close',()=>{dialog.remove();previousFocus?.focus();});
    dialog.append(title,note,controls,text,grip);
    document.body.append(dialog);
    dialog.show();
    dialog.style.display = 'flex';
    dialog.style.flexDirection = 'column';
    const view = document.defaultView;
    let drag = null;
    const place = (left, top) => {
      const rect = dialog.getBoundingClientRect();
      dialog.style.position = 'fixed';
      dialog.style.margin = '0';
      dialog.style.right = 'auto'; dialog.style.bottom = 'auto';
      dialog.style.left = Math.max(0,Math.min(left,Math.max(0,view.innerWidth-rect.width))) + 'px';
      dialog.style.top = Math.max(0,Math.min(top,Math.max(0,view.innerHeight-rect.height))) + 'px';
    };
    const initial = dialog.getBoundingClientRect();
    place((view.innerWidth - initial.width) / 2, Math.max(0, (view.innerHeight - initial.height) / 2));
    // Use an explicit grip because native CSS resize corners can be tiny or
    // obscured by the provider's page styles. Keep resizing inside the viewport.
    const sizeTo = (width, height) => {
      const rect = dialog.getBoundingClientRect();
      const availableWidth = Math.max(1, view.innerWidth - Math.max(0,rect.left) - 8);
      const availableHeight = Math.max(1, view.innerHeight - Math.max(0,rect.top) - 8);
      dialog.style.width = Math.min(availableWidth, Math.max(Math.min(280,availableWidth),width)) + 'px';
      dialog.style.height = Math.min(availableHeight, Math.max(Math.min(220,availableHeight),height)) + 'px';
    };
    const screenSize = fraction => {
      place(8,8);
      sizeTo((view.innerWidth - 24) / 2, fraction === 'half' ? view.innerHeight - 16 : (view.innerHeight - 24) / 2);
    };
    half.addEventListener('click',()=>screenSize('half'));
    quarter.addEventListener('click',()=>screenSize('quarter'));
    let sizing = null;
    grip.addEventListener('pointerdown',event=>{
      if (event.button !== 0) return;
      const rect = dialog.getBoundingClientRect();
      sizing = {id:event.pointerId,x:event.clientX,y:event.clientY,width:rect.width,height:rect.height};
      grip.setPointerCapture?.(event.pointerId);
      event.preventDefault(); event.stopPropagation();
    });
    grip.addEventListener('pointermove',event=>{
      if (sizing && sizing.id === event.pointerId) sizeTo(sizing.width+event.clientX-sizing.x,sizing.height+event.clientY-sizing.y);
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) grip.addEventListener(type,()=>{sizing=null;});
    grip.addEventListener('keydown',event=>{
      const directions={ArrowLeft:[-20,0],ArrowRight:[20,0],ArrowUp:[0,-20],ArrowDown:[0,20]};
      if (!directions[event.key]) return;
      event.preventDefault(); event.stopPropagation();
      const rect=dialog.getBoundingClientRect(),[x,y]=directions[event.key];
      sizeTo(rect.width+x,rect.height+y);
    });
    title.addEventListener('pointerdown',event=>{
      if (event.button !== 0) return;
      const rect = dialog.getBoundingClientRect();
      drag = {x:event.clientX-rect.left,y:event.clientY-rect.top};
      title.setPointerCapture?.(event.pointerId);
      event.preventDefault();
    });
    title.addEventListener('pointermove',event=>{
      if (drag) place(event.clientX-drag.x,event.clientY-drag.y);
    });
    for (const type of ['pointerup','pointercancel','lostpointercapture']) title.addEventListener(type,()=>{drag=null;});
    title.addEventListener('keydown',event=>{
      const directions={ArrowLeft:[-20,0],ArrowRight:[20,0],ArrowUp:[0,-20],ArrowDown:[0,20]};
      if (!directions[event.key]) return;
      event.preventDefault();
      const rect=dialog.getBoundingClientRect(),[x,y]=directions[event.key];
      place(rect.left+x,rect.top+y);
    });
    const resize=()=>{const rect=dialog.getBoundingClientRect();place(rect.left,rect.top);};
    view.addEventListener('resize',resize);
    dialog.addEventListener('close',()=>view.removeEventListener('resize',resize),{once:true});
    close.focus();
    return dialog;
  }
  function checkSnapshot(snapshot, original, compact) {
    verify(snapshot, original, compact);
    if (snapshot.length > original.budget) throw new Error(`Size limit (${original.budget.toLocaleString()} chars) exceeded. Code was not cut. Select fewer messages.`);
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
  // Browsers normalize CRLF to LF in textareas. Retain the original bytes
  // only while the visible value matches what we put in that exact editor.
  // Never normalize inside verify() or accept a modified code block.
  const editorValues = new WeakMap();
  function setSnapshot(editor, text) {
    if (editor.value !== text) editor.value = text;
    editorValues.set(editor, {raw:text, visible:editor.value});
  }
  function snapshotValue(editor) {
    const saved = editorValues.get(editor);
    return saved && saved.visible === editor.value ? saved.raw : editor.value;
  }
  function scopeNotice(original, selected) {
    const previous = original?.captureScope;
    if (!previous || previous === selected) return '';
    const label = selected === 'all' ? 'all messages' : 'the last ' + selected + ' messages';
    const count = original.exportIds.length;
    return 'Saved capture has ' + count + (count === 1 ? ' message. ' : ' messages. ') +
      'Capture again to use ' + label + '.';
  }
  async function saveMarkdown(doc, project, context, snapshot, original, compact) {
    await verifySource(original);
    const text = exportHandoff(project,context,snapshot,original,compact,'markdown');
    const filename = handoffFilename(project,compact,'markdown');
    const view = doc.defaultView;
    const url = view.URL.createObjectURL(new view.Blob([text],{type:'text/markdown;charset=utf-8'}));
    const link = doc.createElement('a');
    link.href = url;
    link.download = filename;
    link.hidden = true;
    try {
      link.click();
    } finally {
      link.remove();
      view.setTimeout(()=>view.URL.revokeObjectURL(url),30000);
    }
    return filename;
  }
  function updateOutline(textarea, format = "readable") {
    const matches=readingView(textarea);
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
    if(!matches.length){panel.textContent='Message index is available in the full conversation view.';panel.style.color='#6e6e73';return;}
    for(let i=0;i<matches.length;i++) {
      const match=matches[i],button=textarea.ownerDocument.createElement('button');button.type='button';
      button.textContent=`Message ${match.number} — ${match.speaker}`;
      button.style.cssText='padding:6px 9px;border:1px solid #64748b;border-radius:6px;background:#233b55;color:#fff;font-weight:700;cursor:pointer;';
      button.addEventListener('click',()=>{if(!markdown){textarea.nextElementSibling.querySelectorAll('section')[i]?.scrollIntoView({block:'nearest'});return;}textarea.hidden=false;textarea.focus();textarea.setSelectionRange(match.index,matches[i+1]?.index ?? textarea.value.length);
        const before=match.line;
        textarea.scrollTop=before*(parseFloat(getComputedStyle(textarea).lineHeight)||18);
      });panel.appendChild(button);
    }
  }
  globalThis.ContextBridgePreserve = { sealMessages, verifySource, setSnapshot, snapshotValue, scopeNotice, saveMarkdown, readable, readingView, updateOutline, extract, render, verify, handoff, exportHandoff, handoffFilename, attachmentTarget, verificationContext, previewFile, checkSnapshot, difference, destination };
})();
