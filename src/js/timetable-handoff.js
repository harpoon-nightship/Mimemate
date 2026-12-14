/* One-time bookmark setup; course-table-only transfer to a paired preview window. */
var TimetableHandoff = (function () {
  'use strict';

  // Self-contained: this function's source is the bookmark. No downloaded script/eval.
  function run(destination) {
    'use strict';
    var MAX = 2 * 1024 * 1024;
    var panel, message, fallbackText, child, timer, expired, done = false;
    var target = new URL(destination);
    if (!/^https?:$/.test(target.protocol)) return;

    function tell(text) { if (message) message.textContent = text; }
    function showPanel(html) {
      var previous = document.getElementById('timemate-course-transfer');
      if (previous) previous.remove();
      panel = document.createElement('section');
      panel.id = 'timemate-course-transfer';
      panel.setAttribute('role', 'status');
      panel.style.cssText = 'position:fixed;top:18px;right:18px;z-index:2147483647;width:min(390px,90vw);padding:20px;background:#fff;color:#183251;border:2px solid #406dd5;border-radius:14px;box-shadow:0 12px 40px #0003;font:14px/1.7 system-ui,Microsoft YaHei,sans-serif;text-align:left;';
      var title = document.createElement('strong'); title.textContent = 'TimeMate 课表导入';
      message = document.createElement('p'); message.textContent = '正在打开 TimeMate 课程预览…';
      var copy = document.createElement('button'); copy.type = 'button'; copy.textContent = '复制课表（连接不上时用）';
      copy.style.cssText = 'padding:7px 10px;margin:5px 8px 5px 0;cursor:pointer;';
      copy.addEventListener('click', async function () {
        try {
          if (!navigator.clipboard || !navigator.clipboard.writeText) throw new Error('manual');
          await navigator.clipboard.writeText(html);
          tell('已复制。打开 TimeMate，在“粘贴课表”框按 Ctrl + V，即可进入预览。');
        } catch (e) {
          fallbackText.hidden = false; fallbackText.value = html; fallbackText.focus(); fallbackText.select();
          var copied = false;
          try { copied = document.execCommand('copy'); } catch (ignored) {}
          tell(copied ? '已复制。回到 TimeMate，在“粘贴课表”框按 Ctrl + V。' : '课表内容已选中，按 Ctrl + C 复制，再回 TimeMate 粘贴。');
        }
      });
      var open = document.createElement('a'); open.href = target.href; open.target = '_blank'; open.rel = 'noopener'; open.textContent = '打开 TimeMate';
      fallbackText = document.createElement('textarea'); fallbackText.hidden = true; fallbackText.readOnly = true;
      fallbackText.setAttribute('aria-label', '待复制的课表内容'); fallbackText.style.cssText = 'width:100%;height:80px;margin-top:10px;';
      var close = document.createElement('button'); close.type = 'button'; close.textContent = '收起';
      close.style.cssText = 'display:block;margin-top:10px;';
      close.addEventListener('click', function () { cleanup(); panel.remove(); });
      panel.append(title, message, copy, open, fallbackText, close); document.body.appendChild(panel);
    }
    function cleanup() {
      done = true; clearTimeout(expired); clearInterval(timer); window.removeEventListener('message', receive);
    }
    var selected = null;
    function find(doc, depth) {
      if (selected || depth > 3) return;
      var content = doc.querySelector('.kbcontent');
      var table = doc.querySelector('table#kbtable') || (content && content.closest('table'));
      if (table && table.querySelector('.kbcontent')) { selected = table; return; }
      Array.from(doc.querySelectorAll('iframe,frame')).forEach(function (frame) {
        try { if (frame.contentDocument) find(frame.contentDocument, depth + 1); } catch (ignored) {}
      });
    }
    find(document, 0);
    if (!selected) { alert('请先在教务系统打开“学期课表”，看到课程表格后，再点“导入到 TimeMate”。'); return; }
    var clone = selected.cloneNode(true);
    clone.querySelectorAll('script,iframe,object,embed,input,button,textarea,select').forEach(function (el) { el.remove(); });
    var html = clone.outerHTML;
    if (html.length > MAX) { alert('当前课表内容过大，请只打开本学期课表后重试。'); return; }
    showPanel(html);
    var source = location.origin;
    if (!(location.protocol === 'https:' || source === 'http://jwxt.gdufe.edu.cn' || (location.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(location.hostname)))) {
      tell('此页面无法自动连接。点“复制课表”，再回 TimeMate 粘贴即可。'); return;
    }
    var tokenBytes = new Uint8Array(16); crypto.getRandomValues(tokenBytes);
    var token = Array.from(tokenBytes).map(function (n) { return n.toString(16).padStart(2, '0'); }).join('');
    function receive(event) {
      var data = event.data;
      if (done || event.source !== child || event.origin !== target.origin || !data || data.v !== 1 || data.token !== token) return;
      if (data.type === 'timemate:ready') {
        child.postMessage({ v: 1, type: 'timemate:table', token: token, html: html }, target.origin);
      } else if (data.type === 'timemate:ack' && typeof data.ok === 'boolean') {
        cleanup(); tell(data.ok ? (data.duplicate === true ? '这些课程已经在 TimeMate 课表中，无需重复导入。' : '已打开 TimeMate 课程预览。核对学期和课程后，点“追加导入”即可。') : 'TimeMate 已收到课表，但还需要核对内容。请查看导入页的提示。');
      }
    }
    window.addEventListener('message', receive);
    target.hash = new URLSearchParams({ 'tm-import': token, from: source }).toString();
    try { child = window.open(target.href, '_blank'); }
    catch (e) { cleanup(); tell('浏览器阻止了自动连接。点“复制课表”，再打开 TimeMate 粘贴即可。'); return; }
    if (!child) { cleanup(); tell('新页面被浏览器拦住了。点“复制课表”，再打开 TimeMate 粘贴即可。'); return; }
    expired = setTimeout(function () {
      cleanup(); tell('未能自动连接。点“复制课表”，再回 TimeMate 粘贴即可。');
    }, 20000);
  }

  function bookmarkletHref(destination) {
    return 'javascript:' + encodeURIComponent('(' + run.toString() + ')(' + JSON.stringify(destination) + ');void 0;');
  }

  function install(accept, status) {
    var params = new URLSearchParams(location.hash.slice(1));
    var token = params.get('tm-import');
    if (!token) return function () {};
    var source, paired = window.opener, timer, timeout, consumed = false;
    try {
      source = new URL(params.get('from'));
      if (!/^[a-f0-9]{32}$/.test(token) || source.origin !== params.get('from') ||
          !(source.protocol === 'https:' || source.origin === 'http://jwxt.gdufe.edu.cn' || (source.protocol === 'http:' && /^(127\.0\.0\.1|localhost)$/.test(source.hostname)))) throw new Error('origin');
    } catch (e) { status('连接参数无效。请重新在教务课表页点击导入书签。'); return function () {}; }
    history.replaceState(null, '', location.pathname + location.search);
    if (!paired) { status('自动连接未建立。请回课表页点“复制课表”，再粘贴到下方。'); return function () {}; }
    function stop() { clearInterval(timer); clearTimeout(timeout); window.removeEventListener('message', receive); }
    function receive(event) {
      var data = event.data;
      if (consumed || event.source !== paired || event.origin !== source.origin || !data ||
          data.v !== 1 || data.type !== 'timemate:table' || data.token !== token ||
          typeof data.html !== 'string' || !data.html.length || data.html.length > 2 * 1024 * 1024) return;
      consumed = true; stop();
      var result;
      try { result = accept(data.html, source.origin); } catch (e) { result = { ok: false }; }
      try { paired.postMessage({ v: 1, type: 'timemate:ack', token: token, ok: !!(result && result.ok), duplicate: !!(result && result.duplicate) }, source.origin); } catch (ignored) {}
      status(result && result.ok ? (result.duplicate ? '这些课程已在课表中，已跳过重复内容。' : '已收到来自 ' + source.origin + ' 的课表，请在预览中确认后保存。') : '课表已收到，请核对下方的解析提示。');
    }
    function ready() {
      try { paired.postMessage({ v: 1, type: 'timemate:ready', token: token }, source.origin); } catch (ignored) {}
    }
    status('正在接收教务课表…');
    window.addEventListener('message', receive);
    timer = setInterval(ready, 400);
    timeout = setTimeout(function () { stop(); status('自动连接超时。请回课表页点“复制课表”，再粘贴到下方。'); }, 20000);
    ready();
    return stop;
  }

  return { run: run, bookmarkletHref: bookmarkletHref, install: install };
})();
