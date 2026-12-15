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
  const code = '\r\n\tconst exact = "code";  \r\n\r\n';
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
