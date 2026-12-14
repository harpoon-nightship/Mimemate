/* ==========================================================================
 * TimeMate · onboard.js
 * 首次上手向导：三步把「学期设置 → 导入课表 → 开始用」走完。
 *
 * 为什么要有它：原来的欢迎框只给了两个选项（载入示例数据 / 直接开始），
 * 结果新手经常先点了示例数据，看到一堆不是自己的课，以为课表被换了。
 *
 * 关键设计：设置学期时**实时显示"今天是第几周"**——
 * 学生自己知道现在是第几周（课表上写着），照着调一下就对上了，
 * 比让他去查校历靠谱得多。
 * ========================================================================== */
var Onboard = (function () {
  'use strict';

  var DEFAULTS = {
    /* 广财佛山校区 2026-2027 学年第一学期（教务处通知：9月7日—9月11日为第一周） */
    gdufe: { start: '2026-09-07', weeks: 19, label: '广财 2026-2027-1 学期' }
  };

  function todayWeek(start, weeks) {
    var w = U.weekOf(U.today(), start, weeks, false);
    return w;
  }

  function weekRangeText(start, w) {
    var mon = U.mondayOfWeek(w, start);
    var sun = U.addDays(mon, 6);
    return U.fmtMD(mon) + ' - ' + U.fmtMD(sun);
  }

  /** 第一步：学期 —— 带实时反馈，学生自己就能校准 */
  function stepSemester(data, onDone) {
    var st = Store.settings();
    var canSignIn = typeof CloudSync !== 'undefined' && CloudSync.enabled() && !CloudSync.signedIn();
    var api = Modal.open({
      title: '第 1 步 / 共 3 步 · 设置学期',
      html:
        '<p class="confirm-text">课表要按周次显示（单双周、第几周），所以先告诉它学期从哪天开始。</p>' +
        '<div class="formgrid">' +
        '<label class="field"><span class="field__label">开学第一周的周一</span>' +
        '<input class="input" type="date" data-ob-start value="' + U.esc(st.semesterStart) + '"></label>' +
        '<label class="field"><span class="field__label">这一学期共几周</span>' +
        '<input class="input" type="number" min="1" max="30" data-ob-weeks value="' + st.totalWeeks + '"></label>' +
        '</div>' +
        '<div class="notice" data-ob-live></div>' +
        '<p class="dim">不确定填哪天？在教务系统课表页看「当前第几周」，' +
        '然后把上面的日期前后调一调，直到下面的提示和你看到的一致就行。</p>' +
        '<p class="dim">快捷填入：<button type="button" class="btn btn--ghost btn--sm" data-ob-preset>' +
        DEFAULTS.gdufe.label + '（9月7日 · 19周）</button></p>',
      buttons: (canSignIn ? [{
        label: '已有账号，登录同步',
        onClick: function () { App.go('settings'); return true; }
      }] : []).concat([
        { label: '跳过', onClick: function () { onDone(); return true; } },
        {
          label: '下一步', className: 'btn--primary',
          onClick: function (values, m) {
            var start = m.body.querySelector('[data-ob-start]').value;
            var weeks = parseInt(m.body.querySelector('[data-ob-weeks]').value, 10) || 18;
            if (!start) { Toast.show('先选一个日期', 'warn'); return false; }
            Store.update(function (s) {
              s.settings.semesterStart = start;
              s.settings.totalWeeks = U.clamp(weeks, 1, 30);
            }, 'onboard:semester');
            data.start = start;
            data.weeks = Store.settings().totalWeeks;
            onDone();          // 推进到第 2 步（漏了这行会导致点完直接关窗）
            return true;
          }
        }
      ])
    });

    function refresh() {
      var box = api.body.querySelector('[data-ob-live]');
      var start = api.body.querySelector('[data-ob-start]').value;
      var weeks = parseInt(api.body.querySelector('[data-ob-weeks]').value, 10) || 18;
      if (!start) { box.textContent = '选个日期就能看到效果'; return; }
      var w = todayWeek(start, weeks);
      if (w < 1) {
        box.innerHTML = '按这个设置，今天<b>还没开学</b>（开学第一周是 ' + weekRangeText(start, 1) + '）。';
      } else if (w > weeks) {
        box.innerHTML = '按这个设置，今天已经是<b>第 ' + w + ' 周</b>，超过了总周数 ' + weeks +
          ' 周 —— 学期可能已经结束了，或者周数填少了。';
      } else {
        box.innerHTML = '按这个设置，<b>今天是第 ' + w + ' 周</b>（' +
          weekRangeText(start, w) + '）。' +
          (w === 5 ? ' ← 如果你的课表显示现在是第 5 周，那就是对的。' : '');
      }
    }
    api.body.addEventListener('input', refresh);
    api.body.addEventListener('click', function (e) {
      if (e.target.closest('[data-ob-preset]')) {
        api.body.querySelector('[data-ob-start]').value = DEFAULTS.gdufe.start;
        api.body.querySelector('[data-ob-weeks]').value = DEFAULTS.gdufe.weeks;
        refresh();
      }
    });
    refresh();
  }

  /** 第二步：导入课表 —— 把三条入口摆出来，导完自动进第三步 */
  function stepImport(data, onDone) {
    var canLoadSample = typeof CloudSync === 'undefined' || !CloudSync.signedIn();
    var api = Modal.open({
      title: '第 2 步 / 共 3 步 · 导入课表',
      html:
        '<div class="imp__ways">' +
        '<button type="button" class="imp__way imp__way--best" data-ob-school>' +
        '<b>从广财教务系统导入</b><span>在电脑上打开学期课表，导入前先核对课程。</span></button>' +
        '<button type="button" class="imp__way" data-ob-coursefile>' +
        '<b>导入同学发的课表文件</b>' +
        '<span>选择课表 JSON 后先核对课程，可同时应用文件中的学期和作息。</span></button>' +
        '</div>' +
        '<details class="imp__more"><summary>其他导入方式和示例课表</summary>' +
        '<div class="imp__ways">' +
        '<button type="button" class="imp__way" data-ob-paste>' +
        '<b>粘贴教务系统的课表</b><span>在教务系统课表页 Ctrl+A 全选、Ctrl+C 复制，回来粘贴 —— 最准</span></button>' +
        '<button type="button" class="imp__way" data-ob-ocr>' +
        '<b>识别课表截图</b><span>选一张课表截图自动认（要在装了识别服务的电脑上，手机上不行）</span></button>' +
        '<button type="button" class="imp__way" data-ob-file>' +
        '<b>从文件导入</b><span>导入之前导出的备份 JSON，或「识别课表截图.bat」生成的 html</span></button>' +
        (canLoadSample ? '<button type="button" class="imp__way" data-ob-sample>' +
          '<b>查看示例课表</b><span>载入虚构课程，熟悉课表和待办的用法。</span></button>' : '') +
        '</div>' +
        '</details>' +
        '<input type="file" hidden accept=".json" data-ob-courseinput>' +
        '<p class="dim" data-ob-count></p>',
      buttons: [
        { label: '先跳过，我自己加课', onClick: function () { onDone(); return true; } },
        { label: '下一步', className: 'btn--primary', onClick: function () { onDone(); return true; } }
      ],
      /* 关掉这一步就退订 showCount 的订阅。
         以前写的是 api.onClose = un，而 Modal 只认 opts.onClose（ui.js 的 close()），
         于是每跑一次上手向导就多留一个常驻订阅者，之后每次改数据都被重复调用一次。
         这里必须包一层函数：un 在下面才赋值，直接写 onClose: un 求值时它还是 undefined。 */
      onClose: function () { if (un) un(); }
    });

    function showCount() {
      var n = Store.get().courses.length;
      var el = api.body.querySelector('[data-ob-count]');
      if (el) el.textContent = n ? '已经导入 ' + n + ' 门课 ✓ 可以点「下一步」了' : '';
      return n;
    }

    api.body.addEventListener('click', function (e) {
      if (e.target.closest('[data-ob-school]')) { SchoolImport.open(); return; }
      if (e.target.closest('[data-ob-paste]')) { Importer.openWizard(); return; }
      if (e.target.closest('[data-ob-ocr]')) { Importer.openWizard({ focus: 'ocr' }); return; }
      if (e.target.closest('[data-ob-file]')) { Importer.openWizard({ focus: 'file' }); return; }
      if (e.target.closest('[data-ob-coursefile]')) {
        api.body.querySelector('[data-ob-courseinput]').click();
        return;
      }
      if (e.target.closest('[data-ob-sample]')) {
        Modal.confirm({
          title: '载入示例课表',
          okText: '载入看看',
          html: '<p>会载入一份示例课表（不是你的课），让你先看看长什么样。</p>' +
            '<p class="dim">看完在「设置 → 清空全部数据」就能清掉，之后再导入自己的。</p>',
          onOk: function () {
            try {
              Store.seed();
              App.render();
              Toast.show('示例课表已载入，去课表页看看', 'ok', 4000);
              showCount();
            } catch (error) { Toast.show(error.message, 'error', 5000); }
          }
        });
        return;
      }
    });

    /* 同学发的课表文件先进入课程预览。 */
    api.body.querySelector('[data-ob-courseinput]').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        if (!api.active()) return;
        var txt = String(reader.result);
        var parsed = Importer.parseInput(txt);
        if (parsed.meta.source !== 'datafile' || !parsed.courses.length) {
          Toast.show('文件里没有可导入的课程', 'error', 5000);
          return;
        }
        Importer.openPreview(parsed);
      };
      reader.onerror = function () { Toast.show('文件读取失败', 'error'); };
      reader.readAsText(f, 'utf-8');
    });

    /* 导入成功后自动提示（导入向导是叠在上面的，关掉就能看到这一步） */
    var un = Store.subscribe(function () { showCount(); });
    showCount();
  }

  /** 第三步：搞定 */
  function stepDone(data, onDone) {
    var st = Store.get();
    var todayCourses = Store.coursesOn(U.today());
    var weeks = st.settings.totalWeeks;
    var w = U.weekOf(U.today(), st.settings.semesterStart, weeks, false);
    Modal.open({
      title: '第 3 步 / 共 3 步 · 可以用了',
      html:
        '<p class="confirm-text">' +
        (st.courses.length
          ? '课表里已经有 <b>' + st.courses.length + ' 门课</b>了。'
          : '课表还是空的，可以随时点「课表 → 导入课表」再导。') +
        '</p>' +
        '<ul class="welcomelist">' +
        '<li><b>今天是第 ' + w + ' 周</b>' +
        (todayCourses.length
          ? '，有 ' + todayCourses.length + ' 门课：' + U.esc(todayCourses.map(function (c) { return c.name; }).join('、'))
          : '，今天没课') + '。</li>' +
        '<li><b>任务</b>页可以直接打字加待办：<code>明天 22:00 交高数作业 !!!</code></li>' +
        '<li><b>规划</b>页放长期目标（期末复习、课程设计…），月/周视图里能看到分布。</li>' +
        '<li><b>想在上课前收到提醒：</b>「设置 → 导出到手机日历」把课表导进手机系统日历。</li>' +
        (typeof CloudSync !== 'undefined' && CloudSync.enabled()
          ? '<li><b>换手机或电脑：</b>在「设置 → 云端同步」登录同一账号，联网打开页面即可同步课表和待办。</li>'
          : '<li><b>换手机或电脑：</b>在「设置 → 本机备份与导出」导出备份，再到新设备导入。</li>') +
        '</ul>',
      buttons: [{ label: '开始使用', className: 'btn--primary', onClick: function () { onDone(); return true; } }]
    });
  }

  function start() {
    var data = {};
    var cleanups = [];
    function go(step) {
      cleanups.forEach(function (fn) { try { fn(); } catch (e) { /* 忽略 */ } });
      cleanups = [];
      if (step === 0) return stepSemester(data, function () { go(1); });
      if (step === 1) return stepImport(data, function () { go(2); });
      return stepDone(data, function () { App.go('today'); });
    }
    go(0);
  }

  return { start: start, DEFAULTS: DEFAULTS };
})();
