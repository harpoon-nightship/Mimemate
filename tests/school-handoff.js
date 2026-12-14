// School HTTP exception and paired-message validation. No browser/network/account.
'use strict';
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { webcrypto } = require('node:crypto');
const code = fs.readFileSync(path.join(__dirname, '../src/js/timetable-handoff.js'), 'utf8');
function context(origin) {
  const url = new URL(origin);
  const listeners = new Map(), sent = [], opened = [];
  const node = () => ({ style: {}, setAttribute() {}, addEventListener() {}, append() {}, appendChild() {}, remove() {} });
  const table = { querySelector: () => ({}), cloneNode: () => ({ querySelectorAll: () => [], outerHTML: '<table><div class="kbcontent">Synthetic</div></table>' }) };
  const child = { postMessage: (data, target) => sent.push({ data, target }) };
  const ctx = {
    URL, URLSearchParams, Uint8Array, crypto: webcrypto, navigator: {},
    location: { origin: url.origin, hostname: url.hostname, protocol: url.protocol, hash: '', pathname: '/', search: '' },
    document: { body: node(), getElementById: () => null, createElement: node,
      querySelector: selector => selector === 'table#kbtable' ? table : null, querySelectorAll: () => [] },
    history: { replaceState() {} }, setTimeout: () => 1, setInterval: () => 1, clearTimeout() {}, clearInterval() {},
    addEventListener: (type, fn) => listeners.set(type, fn), removeEventListener: type => listeners.delete(type),
    open: target => { opened.push(target); return child; }, alert() {}
  };
  ctx.window = ctx;
  vm.createContext(ctx); vm.runInContext(code, ctx);
  return { ctx, listeners, sent, opened, child };
}
let passed = 0;
for (const [origin, allowed] of [['http://jwxt.gdufe.edu.cn', true], ['http://other.example', false], ['https://portal.example', true], ['http://127.0.0.1:8877', true]]) {
  const t = context(origin);
  t.ctx.TimetableHandoff.run('http://127.0.0.1:8765/index.html');
  assert.equal(t.opened.length, allowed ? 1 : 0, 'source origin: ' + origin); passed++;
  if (!allowed) continue;
  const token = new URLSearchParams(new URL(t.opened[0]).hash.slice(1)).get('tm-import');
  const receive = t.listeners.get('message');
  receive({ source: {}, origin: 'http://127.0.0.1:8765', data: { v: 1, token, type: 'timemate:ready' } });
  assert.equal(t.sent.length, 0); passed++;
  receive({ source: t.child, origin: 'http://wrong.example', data: { v: 1, token, type: 'timemate:ready' } });
  assert.equal(t.sent.length, 0); passed++;
  receive({ source: t.child, origin: 'http://127.0.0.1:8765', data: { v: 1, token, type: 'timemate:ready' } });
  assert.equal(t.sent.length, 1); assert.equal(t.sent[0].target, 'http://127.0.0.1:8765'); passed++;
}
for (const [origin, allowed] of [['http://jwxt.gdufe.edu.cn', true], ['http://other.example', false], ['https://portal.example', true]]) {
  const t = context('http://127.0.0.1:8765');
  const token = 'a'.repeat(32), opener = { postMessage: (data, target) => t.sent.push({ data, target }) };
  t.ctx.opener = opener;
  t.ctx.location.hash = '#' + new URLSearchParams({ 'tm-import': token, from: origin });
  let accepts = 0;
  t.ctx.TimetableHandoff.install(() => { accepts++; return { ok: true }; }, () => {});
  assert.equal(t.sent.length, allowed ? 1 : 0, 'receiver origin: ' + origin); passed++;
  if (!allowed) continue;
  const receive = t.listeners.get('message');
  const payload = { v: 1, type: 'timemate:table', token, html: '<table>Synthetic</table>' };
  receive({ source: {}, origin, data: payload });
  receive({ source: opener, origin: 'https://wrong.example', data: payload });
  receive({ source: opener, origin, data: { ...payload, token: 'b'.repeat(32) } });
  assert.equal(accepts, 0); passed++;
  receive({ source: opener, origin, data: payload });
  receive({ source: opener, origin, data: payload });
  assert.equal(accepts, 1); assert.equal(t.sent.at(-1).target, origin); passed++;
}
console.log('School transfer checks passed: ' + passed);
