const assert = require('node:assert/strict');
const { test } = require('node:test');
const { createHash } = require('node:crypto');
require('../preservation.js');
const P = globalThis.ContextBridgePreserve;
const fixture = require('./seven-block-chat.json');

function element(tag, attrs = {}, ...children) {
  const node = {
    nodeType: 1, tagName: tag.toUpperCase(), nodeName: tag.toUpperCase(),
    childNodes: children.map(child => typeof child === 'string'
      ? {nodeType: 3, data: child, textContent: child} : child),
    get children() { return this.childNodes.filter(child => child.nodeType === 1); },
    get firstChild() { return this.childNodes[0]; },
    get innerText() { return this.textContent; },
    get textContent() { return this.childNodes.map(child => child.textContent).join(''); },
    getAttribute(name) { return attrs[name] ?? null; },
    hasAttribute(name) { return Object.hasOwn(attrs, name); },
    matches(selectors) {
      return selectors.split(',').some(selector => {
        selector = selector.trim();
        if (selector === tag || selector === '*') return true;
        if (selector.startsWith('.')) return (attrs.class || '').split(' ').includes(selector.slice(1));
        const match = /^(\w+)?\[([\w-]+)(?:(\^=|=)"([^"]+)")?\]$/.exec(selector);
        if (!match || (match[1] && match[1] !== tag)) return false;
        const value = attrs[match[2]];
        return value !== undefined && (match[3] === '=' ? value === match[4] :
          match[3] === '^=' ? value.startsWith(match[4]) : true);
      });
    },
    querySelectorAll(selectors) {
      return this.children.flatMap(child => [
        ...(child.matches(selectors) ? [child] : []), ...child.querySelectorAll(selectors),
      ]);
    },
    querySelector(selectors) { return this.querySelectorAll(selectors)[0] || null; },
    closest(selectors) { return this.matches(selectors) ? this : this.parentElement?.closest(selectors); },
  };
  node.children.forEach(child => { child.parentElement = node; });
  return node;
}

// The expected strings come from the original ChatGPT response's copy-source
// attributes and the Markdown source container, independently of the extension.
function originalChat() {
  return element('div', {}, ...fixture.map(([language, source], index) => {
    if (index === 5) return element('div', {'data-code-block-source':'true'},
      element('code', {'data-language':language}, element('span', {}, source)));
    const view = language === 'python'
      ? element('div', {class:'cm-content', 'data-language':language},
          ...source.split('\n').map(line => element('div', {class:'cm-line'},
            line ? element('span', {}, line) : element('br'))))
      : element('pre', {}, element('code', {}, element('span', {}, source)));
    return element('div', {'data-chatgpt-copy-code':source}, element('div', {'data-code-block':'true'},
      element('span', {}, language + '\n'), view, element('button', {}, 'Copy code')));
  }));
}
async function capture(segments) {
  return {schema:1, id:'fixture', provider:'ChatGPT', budget:1e7, exportIds:['m1'],
    messages:await P.sealMessages([{id:'m1', role:'assistant', segments}], 'fixture')};
}
const blocksOf = segments => segments.filter(segment => segment.type === 'code');

test('original seven-block conversation survives capture, both formats, and compaction', async () => {
  const segments = P.extract(originalChat());
  assert.deepEqual(blocksOf(segments).map(s => [s.language, s.text]), fixture);
  assert.equal(segments.length, 7);
  const original = await capture(segments);
  await P.verifySource(original);
  for (const compact of [false, true]) {
    const {text, checks} = P.render(original, compact);
    assert.deepEqual(checks.map(c => c.original), fixture.map(([,source]) => source));
    for (const format of [value => value, P.readable]) {
      const output = format(P.handoff('Test', 'Context', text));
      assert.match(P.verify(output, original, compact), /code verified/i);
      assert(P.destination(output, output, original, compact).ok);
      assert(!P.destination(output, output.replace('self.name', 'self.other'), original, compact).ok);
    }
  }
});

test('exact whitespace, repeated blocks, versions and long code survive', async () => {
  const exact = '\n\tvalue = "🚀"  \n\n    value += 1\n\n';
  const inputs = [exact, exact, exact.replace('+= 1','+= 2'), exact.repeat(2000)];
  const original = await capture(P.extract(element('div', {}, ...inputs.map(text =>
    element('pre', {}, element('code', {class:'language-python'}, element('span', {}, text)))))));
  for (const compact of [false,true]) {
    const {text,checks} = P.render(original, compact);
    assert.deepEqual(checks.map(c => c.original), inputs);
    assert.match(P.verify(text,original,compact), /UNKNOWN/);
    assert.throws(() => P.verify(text.replace('python','javascript'),original,compact), /language mismatch/);
    assert.throws(() => P.verify(text.replace('value += 1','value += 3'),original,compact),
      new RegExp('offset ' + exact.indexOf('1')));
  }
  assert.equal(original.messages[0].segments[0].sha256, createHash('sha256').update(exact).digest('hex'));
  const damaged = structuredClone(original);
  damaged.messages[0].segments[0].text += ' ';
  await assert.rejects(P.verifySource(damaged), /Source integrity/);
});

function createInjectHarness({ original, compactConversation = false, exportFormat = 'readable', projectName = 'Test', withInput = true, onAttach }) {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const path = require('node:path');
  const content = fs.readFileSync(path.join(__dirname, '../content.js'), 'utf8');
  const source = content.slice(content.indexOf('  let inserting = false;'), content.indexOf('  // Grammarly-style'));

  class MockFile {
    constructor(parts, name, opts = {}) {
      this._content = parts.map(p => String(p)).join('');
      this.name = name;
      this.type = opts.type || '';
    }
    async text() { return this._content; }
  }
  class MockDataTransfer {
    constructor() {
      this.files = [];
      this.items = { add: (file) => this.files.push(file) };
    }
  }
  class MockEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.bubbles = Boolean(init.bubbles);
      this.cancelable = Boolean(init.cancelable);
      this.clipboardData = init.clipboardData;
      this.dataTransfer = init.dataTransfer;
      this.defaultPrevented = false;
    }
    preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
  }

  function matchSingle(node, sel) {
    sel = sel.trim();
    if (!sel) return false;
    if (sel === '*') return true;
    const tagMatch = /^([a-z0-9-]+)?(.*)$/i.exec(sel);
    const tag = tagMatch[1]?.toUpperCase();
    if (tag && node.tagName !== tag) return false;
    let rest = tagMatch[2];
    while (rest) {
      if (rest.startsWith('#')) {
        const m = /^#([\w-]+)/.exec(rest);
        if (!m || node.id !== m[1]) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('.')) {
        const m = /^\.([\w-]+)/.exec(rest);
        if (!m || !(node.attrs.class || '').split(/\s+/).includes(m[1])) return false;
        rest = rest.slice(m[0].length);
      } else if (rest.startsWith('[')) {
        const m = /^\[([\w-]+)(?:(\*=|\^=|=)"([^"]+)"(?:\s+(i))?)?\]/.exec(rest);
        if (!m) return false;
        const val = node.attrs[m[1]];
        if (val === undefined) return false;
        if (m[2]) {
          const a = m[4] ? String(val).toLowerCase() : String(val);
          const b = m[4] ? m[3].toLowerCase() : m[3];
          if (m[2] === '=' && a !== b) return false;
          if (m[2] === '*=' && !a.includes(b)) return false;
          if (m[2] === '^=' && !a.startsWith(b)) return false;
        }
        rest = rest.slice(m[0].length);
      } else {
        return false;
      }
    }
    return true;
  }

  function domNode(tag, attrs = {}) {
    const listeners = new Map();
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      attrs: { ...attrs },
      id: attrs.id || '',
      children: [],
      parentElement: null,
      textContent: '',
      value: attrs.value ?? '',
      files: [],
      get accept() { return this.attrs.accept || ''; },
      getAttribute(name) { return this.attrs[name] ?? null; },
      append(child) { child.parentElement = this; this.children.push(child); return child; },
      remove(child) { const i = this.children.indexOf(child); if (i !== -1) this.children.splice(i, 1); },
      focus() {},
      contains(other) {
        if (other === this) return true;
        return this.children.some(c => c.contains(other));
      },
      matches(selectors) {
        return selectors.split(',').some(sel => matchSingle(this, sel));
      },
      closest(selectors) {
        return this.matches(selectors) ? this : (this.parentElement?.closest(selectors) || null);
      },
      querySelectorAll(selectors) {
        return this.children.flatMap(child => [
          ...(child.matches(selectors) ? [child] : []),
          ...child.querySelectorAll(selectors),
        ]);
      },
      querySelector(selectors) { return this.querySelectorAll(selectors)[0] || null; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(ev) {
        ev.target = this;
        for (const fn of listeners.get(ev.type) || []) fn(ev);
        if (ev.bubbles && this.parentElement) this.parentElement.dispatchEvent(ev);
      },
    };
    return node;
  }

  const form = domNode('form');
  const chips = form.append(domNode('div', { class: 'attachments' }));
  const box = form.append(domNode('textarea', { id: 'prompt-textarea' }));
  box.value = 'existing draft';

  const imgInput = withInput ? form.append(domNode('input', { type: 'file', accept: 'image/*' })) : null;
  const docInput = withInput ? form.append(domNode('input', { type: 'file' })) : null;
  const events = [];

  if (imgInput) {
    imgInput.addEventListener('change', () => events.push({ via: 'image-input', file: imgInput.files[0] }));
  }
  if (docInput) {
    docInput.addEventListener('change', () => {
      const file = docInput.files[0];
      events.push({ via: 'doc-input', file });
      onAttach?.({ via: 'doc-input', file, chips, domNode });
    });
  }
  box.addEventListener('paste', (ev) => {
    const file = ev.clipboardData?.files?.[0];
    if (file) {
      events.push({ via: 'paste', file });
      onAttach?.({ via: 'paste', file, chips, domNode, ev });
    }
  });
  form.addEventListener('drop', (ev) => {
    const file = ev.dataTransfer?.files?.[0];
    if (file) {
      events.push({ via: 'drop', file });
      onAttach?.({ via: 'drop', file, chips, domNode, ev });
    }
  });

  const documentObj = {
    body: domNode('body'),
    documentElement: domNode('html'),
    querySelectorAll: (selector) => form.matches(selector) ? [form, ...form.querySelectorAll(selector)] : form.querySelectorAll(selector),
    querySelector: (selector) => documentObj.querySelectorAll(selector)[0] || null,
  };
  documentObj.body.append(form);

  const ctx = vm.createContext({
    P, File: MockFile, DataTransfer: MockDataTransfer, Event: MockEvent,
    InputEvent: MockEvent, ClipboardEvent: MockEvent, DragEvent: MockEvent,
    sleep: async () => {}, visible: () => true, provider: () => 'Claude',
    localGet: async () => ({ originalCapture: original, compactConversation, exportFormat, projectName }),
    document: documentObj,
  });
  vm.runInContext(source, ctx);
  return { ctx, box, chips, events, domNode };
}

test('handoffFilename creates safe .txt and .md names for full and compact captures', () => {
  assert.equal(P.handoffFilename('My Project: v2', false, 'readable'), 'My-Project-v2-context.txt');
  assert.equal(P.handoffFilename('My Project: v2', true, 'readable'), 'My-Project-v2-compact.txt');
  assert.equal(P.handoffFilename('My Project', false, 'markdown'), 'My-Project-context.md');
  assert.equal(P.handoffFilename('My Project', true, 'markdown'), 'My-Project-compact.md');
  assert.equal(P.handoffFilename('...***...', false, 'readable'), 'ContextBridge-context.txt');
});

test('insert attaches verified .txt and .md files via file input for full and compacted chats without altering draft text', async () => {
  const original = await capture(P.extract(originalChat()));
  const fullPayload = P.readable(P.handoff('My Chat', 'Context', P.render(original, false).text));
  const compactPayload = P.handoff('My Chat', 'Context', P.render(original, true).text);
  const { ctx, box, chips, events } = createInjectHarness({
    original,
    onAttach: ({ via, file, chips, domNode }) => {
      if (via !== 'doc-input') return;
      const chip = domNode('div', { 'data-testid': 'file-thumbnail' });
      chip.textContent = file.name;
      chips.append(chip);
    },
  });

  ctx.payload = fullPayload;
  const first = await require('node:vm').runInContext(
    "inject(payload, { projectName: 'My Chat', compact: false, exportFormat: 'readable' })", ctx);
  assert.equal(first.ok, true);
  assert.equal(first.filename, 'My-Chat-context.txt');
  assert.equal(events.length, 1);
  assert.equal(events[0].via, 'doc-input');
  assert.equal(events[0].file.type, 'text/plain');
  assert.equal(await events[0].file.text(), fullPayload);
  assert.equal(box.value, 'existing draft');

  // Repeat click with the same chip still attached does not duplicate.
  const repeat = await require('node:vm').runInContext(
    "inject(payload, { projectName: 'My Chat', compact: false, exportFormat: 'readable' })", ctx);
  assert.equal(repeat.ok, true);
  assert.match(repeat.verification, /already attached/);
  assert.equal(events.length, 1);

  // Removing chip and switching to compact + markdown attaches a new .md file.
  chips.remove(chips.children[0]);
  ctx.payload = compactPayload;
  const compactRes = await require('node:vm').runInContext(
    "inject(payload, { projectName: 'My Chat', compact: true, exportFormat: 'markdown' })", ctx);
  assert.equal(compactRes.ok, true);
  assert.equal(compactRes.filename, 'My-Chat-compact.md');
  assert.equal(events.length, 2);
  assert.equal(events[1].file.type, 'text/markdown');
  assert.equal(await events[1].file.text(), compactPayload);
});

test('insert falls back to paste or drop with File when no compatible file input exists, and errors cleanly if unaccepted', async () => {
  const vm = require('node:vm');
  const original = await capture(P.extract(originalChat()));
  const payload = P.handoff('Test', 'Context', P.render(original, true).text);

  // Paste fallback
  const pasteHarness = createInjectHarness({
    original,
    withInput: false,
    onAttach: ({ via, file, chips, domNode }) => {
      if (via !== 'paste') return;
      const chip = domNode('div', { 'data-testid': 'attachment-chip' });
      chip.textContent = file.name;
      chips.append(chip);
    },
  });
  pasteHarness.ctx.payload = payload;
  const pasteRes = await vm.runInContext(
    "inject(payload, { projectName: 'Test', compact: true, exportFormat: 'markdown' })", pasteHarness.ctx);
  assert.equal(pasteRes.ok, true);
  assert.equal(pasteHarness.events[0].via, 'paste');
  assert.equal(pasteHarness.events[0].file.name, 'Test-compact.md');

  // Drop fallback
  const dropHarness = createInjectHarness({
    original,
    withInput: false,
    onAttach: ({ via, file, chips, domNode }) => {
      if (via !== 'drop') return;
      const chip = domNode('div', { class: 'file-chip' });
      chip.textContent = file.name;
      chips.append(chip);
    },
  });
  dropHarness.ctx.payload = payload;
  const dropRes = await vm.runInContext(
    "inject(payload, { projectName: 'Test', compact: true, exportFormat: 'readable' })", dropHarness.ctx);
  assert.equal(dropRes.ok, true);
  assert.equal(dropHarness.events.some(e => e.via === 'drop'), true);
  assert.equal(dropRes.filename, 'Test-compact.txt');

  // No attachment accepted -> fails cleanly without dumping text into box
  const failHarness = createInjectHarness({ original, withInput: false });
  failHarness.ctx.payload = payload;
  const failRes = await vm.runInContext(
    "inject(payload, { projectName: 'Test', compact: false, exportFormat: 'readable' })", failHarness.ctx);
  assert.equal(failRes.ok, false);
  assert.match(failRes.error, /Could not attach/);
  assert.equal(failHarness.box.value, 'existing draft');
});

test('insert attaches verified file with warning for unknown-confidence captures (e.g. Gemini/Claude code)', async () => {
  const vm = require('node:vm');
  const unknownOriginal = await capture(P.extract(element('div', {},
    element('pre', {}, element('code', { class: 'language-js' }, element('span', {}, 'const x = 1;\n'))))));
  assert.equal(unknownOriginal.messages[0].segments[0].sourceConfidence, 'unknown');
  const payload = P.handoff('GeminiChat', 'Context', P.render(unknownOriginal, false).text);
  const harness = createInjectHarness({
    original: unknownOriginal,
    projectName: 'GeminiChat',
    exportFormat: 'markdown',
    onAttach: ({ via, file, chips, domNode }) => {
      if (via !== 'doc-input') return;
      const chip = domNode('div', { 'data-testid': 'file-thumbnail' });
      chip.textContent = file.name;
      chips.append(chip);
    },
  });
  harness.ctx.payload = payload;
  const res = await vm.runInContext(
    "inject(payload, { projectName: 'GeminiChat', compact: false, exportFormat: 'markdown' })", harness.ctx);
  assert.equal(res.ok, true);
  assert.equal(res.unverified, true);
  assert.match(res.verification, /^UNKNOWN: Full source could not be confirmed/);
  assert.equal(res.filename, 'GeminiChat-context.md');
  assert.equal(await harness.events[0].file.text(), payload);
});

test('compact output retains critical complete text and does not grow', async () => {
  const rule = 'The user requires exact whitespace and we must preserve this sentence in its entirety.';
  const repeated = 'The design background was discussed in a few examples in the original conversation.';
  const original = await capture([rule, repeated, repeated, 'Ran 3 commands, read 2 files']
    .map(text => ({kind:'prose',text})));
  const full = P.render(original).text;
  const compact = P.render(original,true).text;
  assert(compact.length < full.length);
  assert(compact.includes(rule));
  assert(!compact.includes('Ran 3'));
  assert(P.readable(compact).length <= P.readable(full).length);
});


test('capture respects the checkbox for every scope including the legacy compact scope', async () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const content = fs.readFileSync(require.resolve('../content.js'), 'utf8');
  let clock = 0;
  class Clock extends Date { static now() { return clock; } }
  const node = {textContent:'test'};
  const ctx = vm.createContext({P, crypto, Date:Clock, sleep:async ms => { clock += ms; },
    requireRuntime() {}, visible:() => true, provider:() => 'Claude', location:{href:'https://claude.ai/chat/test'},
    conversationRoot:() => ({querySelectorAll:() => []}), findMessageNodes:() => [node],
    document:{title:'test',querySelectorAll:() => []}, messages:() => [
      {id:'m1',role:'assistant',segments:[{kind:'prose',text:'Run the tests.'},{kind:'prose',text:'Thanks'}]}]});
  vm.runInContext(content.slice(content.indexOf('  async function capture('),content.indexOf('  let inserting')),ctx);
  for (const messageLimit of ['all','12','4','code']) for (const compactConversation of [false,true]) {
    const result = await ctx.capture({messageLimit,compactConversation});
    assert.equal(result.compact,compactConversation);
    assert.equal(result.snapshot.includes('Thanks'),!compactConversation);
    assert(P.render(result.original,false).text.includes('Thanks'));
    assert(!P.render(result.original,true).text.includes('Thanks'));
  }
});

test('readable export keeps table rows, escaped pipes and headers', () => {
  const table = '| A | B |\n|---|---|\n| x\\|y | **two** |';
  assert.equal(P.readable(table),table);
});
