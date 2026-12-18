const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {JSDOM} = require('jsdom');
require('../preservation.js');
const P = globalThis.ContextBridgePreserve;

test('popup and floating panel retain capture, views, save, insertion and no retired controls', () => {
  const popup = fs.readFileSync(require.resolve('../popup.html'),'utf8');
  const content = fs.readFileSync(require.resolve('../content.js'),'utf8');
  const manifest = JSON.parse(fs.readFileSync(require.resolve('../manifest.json'),'utf8'));
  for (const ui of [popup,content]) {
    assert.match(ui,/Capture chat/);
    assert.match(ui,/Save Markdown/);
    assert.match(ui,/Insert into AI/);
    assert.match(ui,/Readable text/);
    assert.match(ui,/Markdown/);
    assert.doesNotMatch(ui,/id="verifyBtn"|id="compactConversation"|id="compactStats"|id="compressionSummary"/);
  }
  assert(!manifest.permissions.includes('nativeMessaging'));
  assert(!manifest.background);
  assert(!manifest.host_permissions);
});

test('all captured messages and code survive export and Readable view', async () => {
  const code = '\r\n\tconst exact = "✓";  \r\n\r\n';
  const original = {schema:1,id:'current',provider:'ChatGPT',budget:1000000,preserveTurns:true,
    exportIds:['m1','m2'],messages:await P.sealMessages([
      {id:'m1',role:'user',segments:[{kind:'prose',text:'Keep everything.'}]},
      {id:'m2',role:'assistant',segments:[{kind:'prose',text:'Here is the exact code.'},
        {kind:'protected',type:'code',language:'js',text:code}]}
    ],'current')};
  const snapshot=P.render(original).text;
  assert.match(snapshot,/Message 1/);
  assert.match(snapshot,/Message 2/);
  assert(snapshot.includes(code));
  const file=P.exportHandoff('Project','Notes',snapshot,original,false,'markdown');
  assert(file.includes(code));
  assert.doesNotThrow(()=>P.verify(snapshot,original,false));
  assert.match(P.readable(snapshot),/Message 2/);
  assert.equal(P.handoffFilename('Project',false,'markdown'),'Project-context.md');
  const dom=new JSDOM('<textarea></textarea>');
  const editor=dom.window.document.querySelector('textarea');
  P.setSnapshot(editor,snapshot);
  P.updateOutline(editor,'readable');
  assert.equal(dom.window.document.querySelectorAll('.cb-message-index button').length,2);
  dom.window.close();
});
test('ChatGPT fallback extracts both message roles', () => {
  const dom = new JSDOM('<main><div class="group/user-message"><div data-message-id="u1">Hello</div></div><div data-chatgpt-assistant-response data-message-id="a1"><p>Hi</p></div></main>', {url:'https://chatgpt.com/c/test', runScripts:'outside-only'});
  const win = dom.window;
  win.ContextBridgePreserve = P;
  win.chrome = {runtime:{id:'test', onMessage:{addListener(){}}}};
  const source = fs.readFileSync(require.resolve('../content.js'), 'utf8').replace('mountFloatingWidget();', 'globalThis.testMessages = messages; ');
  win.eval(source);
  const result = win.testMessages();
  assert.deepEqual(Array.from(result, m => m.role), ['user', 'assistant']);
  assert.match(result[0].segments.map(s => s.text).join(''), /Hello/);
  assert.match(result[1].segments.map(s => s.text).join(''), /Hi/);
  dom.window.close();
})
test('replacement bypasses stale count but rejects gaps', async () => {
  const url = 'https://chatgpt.com/c/test';
  const dom = new JSDOM('<main></main>', {url, runScripts:'outside-only'});
  const win = dom.window;
  win.ContextBridgePreserve = P;
  win.chrome = {runtime:{id:'test', onMessage:{addListener(){}}}, storage:{local:{get:async()=>({captureMetadata:{scope:'all',url,messages:10}})}}};
  const source = fs.readFileSync(require.resolve('../content.js'), 'utf8').replace('mountFloatingWidget();', 'scanHistory = async () => globalThis.testScan; globalThis.testCollect = collectHistory;');
  win.eval(source);
  win.testScan = {messages:Array.from({length:6},()=>({})), complete:true, gap:false, interrupted:false};
  await assert.rejects(win.testCollect('ChatGPT','all',url), /Loaded only 6/);
  assert.equal((await win.testCollect('ChatGPT','all',url,[],true)).messages.length,6);
  win.testScan = {...win.testScan, gap:true};
  await assert.rejects(win.testCollect('ChatGPT','all',url,[],true), /gap/);
  dom.window.close();
})
test('Gemini data-test-id sections extract both roles', () => {
  const dom = new JSDOM('<main><article aria-label="Conversation"><div data-testid="latest-turn-exchange"><section aria-label="You" data-test-id="user-query"><div data-testid="user-prompt-content"><p>hi</p></div></section><section aria-label="Gemini" data-test-id="model-response"><div data-inline-copy-host><p>Hey! How can I help you today?</p></div><button>Like</button></section></div></article></main>', {url:'https://gemini.google.com/app/test', runScripts:'outside-only'});
  const win = dom.window;
  win.ContextBridgePreserve = P;
  win.chrome = {runtime:{id:'test', onMessage:{addListener(){}}}};
  const source = fs.readFileSync(require.resolve('../content.js'),'utf8').replace('mountFloatingWidget();', 'globalThis.testMessages = messages;');
  win.eval(source);
  const result = win.testMessages();
  assert.deepEqual(Array.from(result, m => m.role), ['user','assistant']);
  assert.equal(result[0].segments.map(s => s.text).join(''), 'hi');
  assert.equal(result[1].segments.map(s => s.text).join(''), 'Hey! How can I help you today?');
  dom.window.close();
})
test('inserted-file preview opens nonmodally and can be resized', () => {
  const dom = new JSDOM('<button id="chat">Chat control</button>', {url:'https://claude.ai/chat/test'});
  const {document, HTMLDialogElement} = dom.window;
  let modalCalls = 0;
  HTMLDialogElement.prototype.show = function () { this.open = true; };
  HTMLDialogElement.prototype.showModal = function () { modalCalls++; this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new dom.window.Event('close')); };
  globalThis.ContextBridgeMarkdown = {styles:'', render(doc) { return doc.createTextNode('Preview text'); }};
  const dialog = P.previewFile(document, {filename:'test.md',text:'Preview text'});
  assert.equal(modalCalls, 0);
  assert.equal(dialog.open, true);
  assert.equal(dialog.style.resize, 'both');
  assert.notEqual(document.getElementById('chat').inert, true);
  dialog.close();
  assert.equal(document.getElementById('cb-file-preview'), null);
  delete globalThis.ContextBridgeMarkdown;
  dom.window.close();
});
