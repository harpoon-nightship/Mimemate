/* TimeMate school-page transfer. Preview first; append only. 2026-11-18. */
var SchoolImport = (function () {
  'use strict';
  var started = false;
  function destination() {
    return location.protocol === 'file:' ? 'http://127.0.0.1:8765/index.html' : new URL('index.html', location.href).href.split('#')[0];
  }
  function preview(html, origin, options) {
    options = options || Store.settings();
    try {
      var result = DidaBridge.parse(html, { monday: options.semesterStart, totalWeeks: options.totalWeeks }, Store.get().courses);
      if (!result.courses.length) {
        var duplicate = result.dida.duplicates > 0 && result.dida.empty === 0;
        Toast.show(duplicate ? '这些课程已在课表中，无需重复导入' : result.warnings.join('；') || '没有可导入的课程', duplicate ? 'info' : 'warn', 5000);
        if (!duplicate) open(html, origin, options);
        return { ok: duplicate, duplicate: duplicate };
      }
      result.meta.source = '教务课表';
      result.warnings.unshift('请核对第一周周一：' + options.semesterStart + '；总周数：' + options.totalWeeks + '。日期不对可点“返回调整”。');
      if (origin) result.warnings.unshift('课表来源：' + origin);
      var modal = Importer.openPreview(result);
      // The bridge removes existing courses: replacing with the remainder would lose them.
      modal.root.querySelectorAll('[data-mode="replace"], [data-btn="1"]').forEach(function (b) { b.remove(); });
      var back = document.createElement('button');
      back.type = 'button'; back.className = 'btn btn--ghost'; back.textContent = '返回调整';
      back.addEventListener('click', function () { modal.close(); open(html, origin, options); });
      modal.root.querySelector('[data-btn="0"]').replaceWith(back);
      var label = modal.body.querySelector('.imp__apply > span');
      if (label) { label.firstChild.nodeValue = '同时应用本次核对的 '; label.querySelector('b').textContent = '开学日期 / 总周数'; }
      return { ok: true };
    } catch (e) { Toast.show(e.message, 'warn', 5500); open(html, origin, options); return { ok: false }; }
  }
  function open(raw, origin, options) {
    options = options || Store.settings();
    var modal = Modal.open({ title: '广财教务课表导入', wide: true,
      html: '<div class="imp"><p>首次设置：把下面的蓝色按钮拖到 Chrome / Edge 顶部书签栏（Ctrl + Shift + B 显示）。</p>' +
        '<p><a class="btn btn--primary" data-school-bookmark draggable="true">导入到 TimeMate</a></p>' +
        '<p><a class="btn btn--ghost" href="https://imy.gdufe.edu.cn/" target="_blank" rel="noopener noreferrer" data-school-portal>打开广财融合门户 ↗</a></p>' +
        '<p class="dim">只在学校官方 HTTPS 登录页输入教务账号和密码。</p>' +
        '<ol class="imp__howto"><li>从学校融合门户进入教务系统，打开自己的<b>学期课表</b>。</li><li>点书签栏的“导入到 TimeMate”，自动显示课程预览。</li><li>核对日期和课程，点“追加导入”。已有课程会保留，完全重复的会跳过。</li></ol>' +
        '<div class="formgrid"><label class="field">第一周的周一<input class="input" type="date" data-school-monday></label><label class="field">总周数<input class="input" type="number" min="1" max="30" data-school-total></label></div>' +
        '<p class="dim">连接不上时，在教务页浮窗点“复制课表”，回到下面的框按 Ctrl + V。</p><textarea class="input input--area" rows="4" data-school-paste placeholder="点这里粘贴课表"></textarea><p class="dim" data-school-status></p></div>',
      buttons: [{ label: '关闭', className: 'btn--ghost' }, { label: '核对并预览', className: 'btn--primary', close: false, onClick: function () { submit(); return false; } }]
    });
    var body = modal.body, paste = body.querySelector('[data-school-paste]');
    body.querySelector('[data-school-monday]').value = options.semesterStart;
    body.querySelector('[data-school-total]').value = options.totalWeeks;
    paste.value = raw || '';
    var bookmark = body.querySelector('[data-school-bookmark]');
    bookmark.href = TimetableHandoff.bookmarkletHref(destination());
    bookmark.addEventListener('click', function (e) { e.preventDefault(); body.querySelector('[data-school-status]').textContent = '把蓝色按钮拖到书签栏，再到学校的学期课表页面点击该书签。'; });
    function submit() {
      var html = paste.value.trim();
      if (!html) { Toast.show('请先从教务页导入或粘贴课表', 'warn'); return; }
      var config = { semesterStart: body.querySelector('[data-school-monday]').value, totalWeeks: +body.querySelector('[data-school-total]').value };
      modal.close(); preview(html, origin, config);
    }
    paste.addEventListener('paste', function (e) {
      if (!e.clipboardData) return;
      e.preventDefault(); var rich = e.clipboardData.getData('text/html');
      paste.value = /<table\b/i.test(rich) ? rich : e.clipboardData.getData('text/plain'); submit();
    });
    return modal;
  }
  function init() {
    if (started) return;
    started = true;
    if (!new URLSearchParams(location.hash.slice(1)).has('tm-import')) return;
    var workspace = Store.workspaceVersion;
    TimetableHandoff.install(function (html, source) {
      if (workspace !== Store.workspaceVersion) {
        Toast.show('账号已切换，请从教务页面重新导入。', 'warn');
        return { ok: false };
      }
      return preview(html, source);
    }, function (message) {
      if (workspace !== Store.workspaceVersion) return;
      if (/未建立|超时|无效/.test(message)) { Toast.show(message, 'warn', 6500); open(); }
    });
    App.go('schedule');
  }
  return { open: open, preview: preview, init: init };
})();
