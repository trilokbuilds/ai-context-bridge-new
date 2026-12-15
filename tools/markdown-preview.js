import { Marked } from 'marked';
import createDOMPurify from 'dompurify';
import styles from '../preview.css';

const escape = text => text.replace(/[&<>"']/g, character => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[character]));

// Keep the original contents of fenced blocks outside Markdown normalization.
// This preserves tabs, CRLF, trailing spaces and blank lines in the preview.
function protectCode(text) {
  const lines = text.split('\n');
  const blocks = new Map();
  const nonce = 'cb-code-' + crypto.randomUUID();
  const output = [];
  for (let index = 0; index < lines.length; index++) {
    const opening = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)\r?$/.exec(lines[index]);
    if (!opening) { output.push(lines[index]); continue; }
    const fence = opening[1];
    let end = index + 1;
    while (end < lines.length) {
      const closing = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(lines[end]);
      if (closing && closing[1][0] === fence[0] && closing[1].length >= fence.length) break;
      end++;
    }
    if (end === lines.length) { output.push(...lines.slice(index)); break; }
    const key = nonce + '-' + blocks.size;
    blocks.set(key, {text:lines.slice(index + 1,end).join('\n'), language:opening[2].trim()});
    output.push(lines[index],key,lines[end]);
    index = end;
  }
  return {text:output.join('\n'), blocks};
}

function render(document, text) {
  const protectedCode = protectCode(text);
  const parser = new Marked({gfm:true, breaks:false});
  parser.use({renderer:{
    html(token) { return escape(token.text); },
    image(token) { return escape(token.text || 'Image'); },
    code(token) {
      const block = protectedCode.blocks.get(token.text.trim());
      if (block) return '<pre data-cb-code="' + token.text.trim() + '"><code></code></pre>';
      return '<pre><code>' + escape(token.text) + '</code></pre>';
    },
  }});
  const purifier = createDOMPurify(document.defaultView);
  const fragment = purifier.sanitize(parser.parse(protectedCode.text), {
    RETURN_DOM_FRAGMENT:true,
    ADD_ATTR:['data-cb-code'],
    FORBID_TAGS:['img','iframe','form','input','video','audio','style','svg','math'],
  });
  for (const pre of fragment.querySelectorAll('pre[data-cb-code]')) {
    const block = protectedCode.blocks.get(pre.getAttribute('data-cb-code'));
    pre.querySelector('code').textContent = block.text;
    pre.removeAttribute('data-cb-code');
    if (block.language) {
      const label = document.createElement('div');
      label.className = 'code-language';
      label.textContent = block.language;
      pre.before(label);
    }
  }
  for (const link of fragment.querySelectorAll('a')) {
    if (!/^https?:\/\//i.test(link.getAttribute('href') || '')) {
      link.replaceWith(document.createTextNode(link.textContent));
      continue;
    }
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
  }
  return fragment;
}

globalThis.ContextBridgeMarkdown = {render, styles};
