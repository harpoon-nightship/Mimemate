/* ==========================================================================
 * TimeMate · app.js
 * 应用外壳：导航、视图路由、主题、快捷键、初始化
 * 依赖：全部模块
 * ========================================================================== */
var App = (function () {
  'use strict';

  var VIEWS = [
    { key: 'today', label: '今日', icon: '☀', title: '今日概览' },
    { key: 'schedule', label: '课表', icon: '▦', title: '我的课表' },
    { key: 'tasks', label: '任务', icon: '✓', title: '待办任务' },
    { key: 'planner', label: '规划', icon: '◨', title: '长期规划' },
    { key: 'grades', label: '成绩', icon: '★', title: '成绩与绩点' },
    { key: 'review', label: '总结', icon: '✎', title: '每日总结与反思' },
    { key: 'settings', label: '设置', icon: '⚙', title: '设置与数据' }
  ];

  var current = 'today';
  var viewEl = null;
  var scheduleState = { week: null };

  /* ---------- 主题 ---------- */

  function applyTheme() {
    var t = Store.settings().theme || 'auto';
    var resolved = t;
    if (t === 'auto') {
      resolved = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.dataset.theme = resolved;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#12151c' : '#3f6fd8');
  }

  /* ---------- 导航 ---------- */

  function go(key, opts) {
    if (!VIEWS.some(function (v) { return v.key === key; })) key = 'today';
    current = key;
    if (!opts || !opts.silent) {
      try { history.replaceState(null, '', '#' + key); } catch (e) { /* file:// 下可能受限 */ }
    }
    render();
    if (viewEl) viewEl.scrollTop = 0;
    var main = document.querySelector('.main');
    if (main) main.scrollTop = 0;
  }

  /**
   * 界面出错时的兜底说明。
   *
   * 为什么需要：以前任何渲染错误的结果都是**一片空白** —— 外壳还在（侧边栏、
   * 标题都在），内容区什么都没有，用户完全不知道发生了什么，第一反应是
   * "我的数据没了"。所以这里一定要说清楚三件事：出错了、错误是什么、
   * **数据还在**，并给一个刷新按钮。
   */
  function renderFailure(where, err) {
    var msg = (err && err.message) ? err.message : String(err || '未知错误');
    var missing = missingModules();
    /* 光有消息不够定位 —— 把出错位置也报出来（单文件里各模块都带文件名注释） */
    var stack = '';
    if (err && err.stack) {
      stack = String(err.stack).split('\n').slice(0, 6).join('\n');
    }
    viewEl.className = 'view view--error';
    viewEl.innerHTML =
      '<div class="panel failpanel">' +
      '<div class="panel__head"><h3>⚠ 这个页面没能显示出来</h3></div>' +
      '<p class="confirm-text"><b>你的数据没有丢</b>，只是这一次渲染出错了。' +
      '多数情况按下面的按钮刷新一下就恢复正常。</p>' +
      '<p class="dim">出错的页面：' + U.esc(where) + '<br>错误信息：' + U.esc(msg) + '</p>' +
      (missing.length
        ? '<div class="conflict-box__warn">⚠ 有 ' + missing.length + ' 个程序模块没加载进来（' +
          U.esc(missing.join('、')) + '）。这通常是<b>文件没复制完整</b>或者' +
          '<b>在文件正被写入时打开了它</b>。请重新复制/下载一次 <code>TimeMate.html</code>，' +
          '或者先关闭页面再打开。</div>'
        : '') +
      '<div class="panel__actions panel__actions--wrap">' +
      '<button type="button" class="btn btn--primary" data-fail-reload>刷新页面</button>' +
      '<button type="button" class="btn btn--ghost" data-fail-export>先导出备份（更保险）</button>' +
      '<button type="button" class="btn btn--ghost" data-fail-copy>复制错误详情</button>' +
      '</div>' +
      '<p class="dim">数据一直存在这台设备的浏览器里；如果反复出错，' +
      '先把备份导出来，再把「复制错误详情」的内容发给我。</p>' +
      (stack ? '<details class="failpanel__detail"><summary>错误详情（反馈问题时请附上）</summary>' +
        '<pre>' + U.esc(stack) + '</pre></details>' : '') +
      '</div>';

    viewEl.querySelector('[data-fail-reload]').addEventListener('click', function () { location.reload(); });
    viewEl.querySelector('[data-fail-export]').addEventListener('click', function () {
      try { Settings.exportBackup(); } catch (e) { Toast.show('导出失败：' + e.message, 'error'); }
    });
    viewEl.querySelector('[data-fail-copy]').addEventListener('click', function () {
      var text = 'TimeMate 出错详情\n页面：' + where + '\n信息：' + msg +
        (missing.length ? '\n缺失模块：' + missing.join('、') : '') +
        (stack ? '\n\n' + stack : '') +
        '\n\n数据量：课程 ' + Store.get().courses.length + ' / 任务 ' + Store.get().tasks.length +
        ' / 计划 ' + Store.get().plans.length +
        '\n作息节数：' + Store.periods().length +
        '\n版本：' + '__VERSION__' + ' · ' + location.href;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          Toast.show('错误详情已复制，粘贴给开发者即可', 'ok');
        }, function () { Toast.show('复制失败，请手动展开错误详情', 'warn'); });
      } else {
        Toast.show('这个浏览器不支持自动复制，请手动展开错误详情', 'warn');
      }
    });
  }

  /** 哪些模块没加载进来（文件被截断/复制不完整时会缺） */
  function missingModules() {
    var want = ['U', 'Store', 'Toast', 'Modal', 'Courses', 'Importer',
      'Tasks', 'Planner', 'Grades', 'Today', 'Settings'];
    var miss = [];
    want.forEach(function (n) {
      if (typeof window[n] === 'undefined') miss.push(n);
    });
    return miss;
  }

  /**
   * 启动时静默检查一次更新（一天最多一次）。
   * 单文件用户不会主动点按钮，所以这里主动一点，但只提示、不打扰。
   */
  function autoUpdateCheck() {
    var KEY_TIME = 'timemate.lastUpdateCheck';
    var DAY = 24 * 60 * 60 * 1000;
    var last = 0;
    try { last = +(localStorage.getItem(KEY_TIME) || 0); } catch (e) { last = 0; }
    if (last && Date.now() - last < DAY) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try { localStorage.setItem(KEY_TIME, String(Date.now())); } catch (e) {}

    fetch('https://timemate-nightship.top/version.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) {
        if (!j || !j.version) return;
        var mine = '__VERSION__';
        /* 只有**线上更新**时才提示。以前这里判断的是"不相等"，于是本地比线上新
           的时候也会弹「有新版本」—— 实测本地 +138、线上还停在 +123，
           一打开就提示“有新版本 2026.10.14+123”，方向反了。 */
        if (U.compareVersion(j.version, mine) <= 0) return;   // 已是最新 / 线上还是旧版
        /* 有新版：给一行提示 + 两个去处（下载文件 / 直接用网址） */
        Toast.show('有新版本 ' + j.version + '（你的是 ' + mine + '）。' +
          '到 gitee.com/Nightship/timemate 下载新的 TimeMate.html，' +
          '或者直接用网址 timemate-nightship.top', 'ok', 9000);
      })
      .catch(function () { /* 离线或网络被拦，静默放弃 */ });
  }

  function render() {
    if (!viewEl) return;
    document.querySelectorAll('.tabbar__btn, .nav__item').forEach(function (b) {
      b.classList.toggle('is-on', b.dataset.key === current);
    });
    var meta = VIEWS.filter(function (v) { return v.key === current; })[0];
    var titleEl = document.querySelector('[data-view-title]');
    if (titleEl) titleEl.textContent = meta ? meta.title : '';
    document.title = 'TimeMate · ' + (meta ? meta.label : '');
    updateChrome();

    viewEl.innerHTML = '';
    viewEl.className = 'view view--' + current;

    /* 任何页面渲染失败都不该只是"一片空白"——给出可操作的说明 */
    try {
      if (current === 'today') Today.render(viewEl);
      else if (current === 'schedule') renderSchedule();
      else if (current === 'tasks') renderTasks();
      else if (current === 'planner') Planner.render(viewEl);
      else if (current === 'grades') Grades.renderPage(viewEl);
      else if (current === 'review') Review.renderPage(viewEl);
      else if (current === 'settings') Settings.render(viewEl);
    } catch (err) {
      console.error('[TimeMate] 渲染失败', err);
      try { renderFailure(meta ? meta.label : current, err); }
      catch (e2) {
        viewEl.innerHTML = '<div class="panel"><h3>页面出错了</h3><p>' +
          U.esc(err && err.message) + '</p><button class="btn btn--primary" onclick="location.reload()">刷新</button></div>';
      }
    }

    bumpBadge();
  }

  /* ---------- 课表页 ---------- */

  function renderSchedule() {
    var s = Store.settings();
    var cur = Store.currentWeek();
    if (scheduleState.week == null) scheduleState.week = U.clamp(cur, 1, s.totalWeeks);
    var week = U.clamp(scheduleState.week, 1, s.totalWeeks);
    scheduleState.week = week;

    var mon = U.mondayOfWeek(week, s.semesterStart);
    var sun = U.addDays(mon, 6);
    var options = '';
    for (var i = 1; i <= s.totalWeeks; i++) {
      options += '<option value="' + i + '"' + (i === week ? ' selected' : '') + '>第 ' + i + ' 周</option>';
    }

    var emptyCta = Store.get().courses.length === 0
      ? '<div class="panel imp-cta">' +
        '<div class="imp-cta__text"><b>还没有课程？不用一门门手敲</b>' +
        '<p class="dim">打开教务系统的课表页面，把整张表格复制后粘进来，' +
        '星期、节次、单双周、上课地点会自动识别；也可以一行一门课手写，或者上传导出的 CSV。</p></div>' +
        '<div class="imp-cta__btns">' +
        '<button type="button" class="btn btn--primary" data-import-cta>从课表文本导入</button>' +
        '<button type="button" class="btn btn--ghost" data-add-cta>手动添加一门</button>' +
        '</div></div>'
      : '';

    viewEl.innerHTML =
      '<div class="viewhead">' +
      '<div class="viewhead__nav">' +
      '<button type="button" class="iconbtn" data-wk="-1" aria-label="上一周">‹</button>' +
      '<div class="wkbadge"><b>第 ' + week + ' 周</b><span class="dim">' + U.fmtMD(mon) + ' - ' + U.fmtMD(sun) + '</span>' +
      ('ontouchstart' in window ? '<span class="wkbadge__hint">‹ 左右滑动切周 ›</span>' : '') +
      '</div>' +
      '<button type="button" class="iconbtn" data-wk="1" aria-label="下一周">›</button>' +
      (week !== cur ? '<button type="button" class="btn btn--ghost btn--sm" data-wk="0">回到本周</button>' : '') +
      '</div>' +
      '<div class="viewhead__nav">' +
      '<select class="input input--inline" data-wkjump>' + options + '</select>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-conflict>检查冲突</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-poster>导出图片</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-import>导入课表</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-add-event>+ 添加活动</button>' +
      '<button type="button" class="btn btn--primary btn--sm" data-add-course>+ 添加课程</button>' +
      '</div></div>' +
      emptyCta +
      '<div data-grid></div>' +
      '<div class="notice notice--tip">点空白格可以直接在该时间添加课程；点课程块可以编辑。带「单/双周」标记的课程会自动只在对应周次出现。</div>';

    Courses.renderGrid(viewEl.querySelector('[data-grid]'), week);

    viewEl.querySelectorAll('[data-wk]').forEach(function (b) {
      b.addEventListener('click', function () {
        var d = +b.dataset.wk;
        scheduleState.week = d === 0 ? cur : U.clamp(scheduleState.week + d, 1, s.totalWeeks);
        render();
      });
    });

    /* 手机上左右滑动「第 N 周」那条来切周次。
       为什么只挂在这条上：课表本身要横向滚动看别的天，
       整个网格上做左右滑动会和它抢手势。 */
    var badge = viewEl.querySelector('.wkbadge');
    if (badge) {
      var shift = function (dx) {
        badge.style.transform = 'translateX(' + Math.max(-70, Math.min(70, dx * 0.45)) + 'px)';
        badge.style.opacity = String(Math.max(0.35, 1 - Math.abs(dx) / 260));
      };
      var reset = function () {
        badge.classList.remove('is-swiping');
        badge.style.transform = '';
        badge.style.opacity = '';
      };
      badge.classList.add('is-swipable');
      U.onSwipe(badge, {
        onMove: function (dx) { badge.classList.add('is-swiping'); shift(dx); },
        onEnd: function () { reset(); },
        onLeft: function () {
          if (scheduleState.week < s.totalWeeks) { scheduleState.week++; render(); }
          else Toast.show('已经是最后一周了', 'info');
        },
        onRight: function () {
          if (scheduleState.week > 1) { scheduleState.week--; render(); }
          else Toast.show('已经是第一周了', 'info');
        }
      });
    }
    var jump = viewEl.querySelector('[data-wkjump]');
    jump.addEventListener('change', function () {
      scheduleState.week = U.clamp(parseInt(jump.value, 10), 1, s.totalWeeks);
      render();
    });
    viewEl.querySelector('[data-add-course]').addEventListener('click', function () {
      Courses.openEditor(null, { weekNo: week });
    });
    /* 活动：时间不一定落在节次上，所以单独一个入口（也能直接点课表格子里的活动块） */
    var evBtn = viewEl.querySelector('[data-add-event]');
    if (evBtn) evBtn.addEventListener('click', function () { Events.openEditor(null); });
    viewEl.querySelector('[data-conflict]').addEventListener('click', showConflicts);
    var pbtn = viewEl.querySelector('[data-poster]');
    if (pbtn) pbtn.addEventListener('click', function () { Poster.openDialog(); });
    viewEl.querySelector('[data-import]').addEventListener('click', function () { Importer.openWizard(); });
    var cta2 = viewEl.querySelector('[data-import-cta]');
    if (cta2) cta2.addEventListener('click', function () { Importer.openWizard(); });
    var cta3 = viewEl.querySelector('[data-add-cta]');
    if (cta3) cta3.addEventListener('click', function () { Courses.openEditor(null, { weekNo: week }); });
  }

  function showConflicts() {
    var all = Store.get().courses;
    var seen = {};
    var found = [];
    all.forEach(function (c) {
      Store.findConflicts(c, c.id).forEach(function (o) {
        var k = [c.id, o.id].sort().join('|');
        if (seen[k]) return;
        seen[k] = true;
        found.push([c, o]);
      });
    });
    var html;
    if (!found.length) {
      html = '<div class="notice notice--ok">没有发现时间冲突 🎉 所有课程的上课时间都不重叠。</div>';
    } else {
      html = '<div class="notice notice--warn">发现 ' + found.length + ' 组时间重叠：</div>' +
        '<ul class="conflictlist">' + found.map(function (pair) {
          return '<li>' + pair.map(function (c) {
            return '<b>' + U.esc(c.name) + '</b>（' + U.DAY_NAMES[c.day - 1] + ' 第' + c.startPeriod + '-' +
              (c.startPeriod + c.span - 1) + '节, ' + U.esc(Courses.courseWeekLabel(c)) + '）';
          }).join(' × ') + '</li>';
        }).join('') + '</ul>';
    }
    Modal.open({ title: '课程冲突检查', html: html, buttons: [{ label: '知道了', className: 'btn--primary' }] });
  }

  /* ---------- 任务页 ---------- */

  var taskState = { filter: 'open', courseId: '' };

  function renderTasks() {
    var counts = Tasks.counts();
    var courses = Store.get().courses;
    var filters = [
      { k: 'open', label: '未完成', n: counts.open },
      { k: 'today', label: '今天', n: counts.today },
      { k: 'overdue', label: '逾期', n: counts.overdue },
      { k: 'done', label: '已完成', n: counts.done },
      { k: 'all', label: '全部', n: Store.get().tasks.length }
    ];

    viewEl.innerHTML =
      '<div class="taskbar">' +
      '<div class="segmented segmented--wrap">' + filters.map(function (f) {
        return '<button type="button" class="segmented__btn' + (taskState.filter === f.k ? ' is-on' : '') +
          '" data-filter="' + f.k + '">' + f.label + (f.n ? '<em>' + f.n + '</em>' : '') + '</button>';
      }).join('') + '</div>' +
      (courses.length ? '<select class="input input--inline" data-coursefilter>' +
        '<option value="">全部课程</option>' + courses.map(function (c) {
          return '<option value="' + c.id + '"' + (taskState.courseId === c.id ? ' selected' : '') + '>' + U.esc(c.name) + '</option>';
        }).join('') + '</select>' : '') +
      '<button type="button" class="btn btn--primary btn--sm" data-add-task>+ 新建任务</button>' +
      '</div>' +
      '<div data-quick></div>' +
      '<div data-tasks></div>';

    viewEl.querySelector('[data-quick]').appendChild(Tasks.quickBar(function () { /* store 订阅会触发重绘 */ }));

    var opts = {
      filter: taskState.filter === 'all' ? 'all' : taskState.filter,
      courseId: taskState.courseId || null,
      hideDone: taskState.filter === 'open' || taskState.filter === 'today' || taskState.filter === 'overdue',
      emptyText: taskState.filter === 'done' ? '还没有完成任何任务' : '这里空空的，享受一下 😌'
    };
    if (taskState.filter === 'all') opts.hideDone = false;
    Tasks.render(viewEl.querySelector('[data-tasks]'), opts);

    viewEl.querySelectorAll('[data-filter]').forEach(function (b) {
      b.addEventListener('click', function () { taskState.filter = b.dataset.filter; render(); });
    });
    var cf = viewEl.querySelector('[data-coursefilter]');
    if (cf) cf.addEventListener('change', function () { taskState.courseId = cf.value; render(); });
    viewEl.querySelector('[data-add-task]').addEventListener('click', function () { Tasks.openEditor(null); });
  }

  /* ---------- 顶栏 / 侧栏信息 ---------- */

  function updateChrome() {
    var s = Store.settings();
    var w = Store.currentWeek();
    var weekEl = document.querySelector('[data-top-week]');
    if (weekEl) weekEl.textContent = '第 ' + w + ' 周';
    var foot = document.getElementById('side-foot-week');
    if (foot) {
      var mon = U.mondayOfWeek(w, s.semesterStart);
      foot.textContent = '第 ' + w + ' / ' + s.totalWeeks + ' 周 · ' +
        U.fmtMD(mon) + ' - ' + U.fmtMD(U.addDays(mon, 6));
    }
  }

  function openQuickAdd() {
    var m = Modal.open({
      title: '快速添加任务',
      html: '<div data-quick-modal></div>',
      buttons: [{ label: '关闭', className: 'btn--ghost' }]
    });
    m.body.querySelector('[data-quick-modal]').appendChild(Tasks.quickBar(function () {
      m.close(null);
    }));
  }

  function openMenu() {
    var groups = [
      { title: '页面', items: VIEWS.map(function (v) {
        return { label: v.icon + '  ' + v.label, act: function () { go(v.key); } };
      }) },
      { title: '快捷操作', items: [
        { label: '✎  新建任务', act: function () { Tasks.openEditor(null); } },
        { label: '▦  添加课程', act: function () { Courses.openEditor(null); } },
        { label: '🎯  新建长期计划', act: function () { Planner.openPlanEditor(null); } },
        { label: '★  成绩与绩点', act: function () { go('grades'); } },
        { label: '⚙  设置与数据备份', act: function () { go('settings'); } }
      ] }
    ];
    var html = groups.map(function (g) {
      return '<h4 class="daysheet__h">' + g.title + '</h4><div class="menulist">' +
        g.items.map(function (it, i) { return '<button type="button" class="menulist__item" data-mi="' + g.title + '|' + i + '">' + it.label + '</button>'; }).join('') +
        '</div>';
    }).join('');

    var m = Modal.open({ title: '菜单', html: html, buttons: [{ label: '关闭', className: 'btn--ghost' }] });
    m.body.addEventListener('click', function (e) {
      var b = e.target.closest('[data-mi]');
      if (!b) return;
      var parts = b.dataset.mi.split('|');
      var g = groups.filter(function (x) { return x.title === parts[0]; })[0];
      var item = g && g.items[+parts[1]];
      var act = item && item.act;
      m.close(null);
      if (act) setTimeout(act, 120);
    });
  }

  /* ---------- 角标 ---------- */

  function bumpBadge() {
    var c = Tasks.counts();
    var n = c.overdue + c.today;
    var badge = document.querySelector('[data-key="tasks"] .nav__badge, .tabbar__btn[data-key="tasks"] .nav__badge');
    document.querySelectorAll('.nav__badge').forEach(function (b) { b.remove(); });
    if (n > 0) {
      ['.tabbar__btn[data-key="tasks"]', '.nav__item[data-key="tasks"]'].forEach(function (sel) {
        var el = document.querySelector(sel);
        if (!el) return;
        var s = document.createElement('span');
        s.className = 'nav__badge' + (c.overdue ? ' is-danger' : '');
        s.textContent = n > 99 ? '99+' : String(n);
        el.appendChild(s);
      });
    }
  }

  /* ---------- 地址提示 ---------- */

  /**
   * 浏览器里的 localStorage 是按「协议+主机+端口」隔离的：
   * 双击 HTML（file://）、http://127.0.0.1:8765、早期的 :8081 各存各的数据。
   * 用户换个方式打开就会以为课表丢了，所以直接打开文件时提示一句，
   * 并给一个切到服务版的入口（数据都在服务版那边）。
   */
  function addressHint() {
    if (location.protocol !== 'file:') return;
    try {
      if (localStorage.getItem('timemate.hideAddrHint') === '1') return;
    } catch (e) { return; }
    if (typeof Importer === 'undefined' || !Importer.ocrPing) return;

    Importer.ocrPing().then(function () {
      var base = Importer.ocrBase();
      if (!base || base.indexOf('http') !== 0) return;
      var bar = document.createElement('div');
      bar.className = 'addrhint';
      bar.innerHTML =
        '<span class="addrhint__full">你现在是<b>直接打开文件</b>的方式，数据存在这里；用桌面图标打开时数据存在 ' +
        '<code>' + U.esc(base) + '</code>，两边不互通。</span>' +
        '<span class="addrhint__short">数据存在「直接打开文件」这个位置（和桌面图标打开的不是同一份）</span>' +
        '<a class="btn btn--primary btn--sm" href="' + U.esc(base) + '/">切到服务版</a>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-hide>知道了</button>';
      bar.querySelector('[data-hide]').addEventListener('click', function () {
        try { localStorage.setItem('timemate.hideAddrHint', '1'); } catch (e) { /* 忽略 */ }
        bar.parentNode.removeChild(bar);
      });
      var main = document.querySelector('.main') || document.body;
      main.insertBefore(bar, main.firstChild);
    }, function () { /* 没有服务就不提示 */ });
  }

  /**
   * 跳到课表并高亮某门课（从任务里的课程标签点进来）。
   * 三个细节：
   *   1. 选"这一周有这门课"的那一周：本周没有就跳到它下次出现的那一周，
   *      免得跳过去一片空白，让人以为课表错了
   *   2. 高亮**所有同名课程块**——导入的课表里同一门课是几条独立记录
   *   3. 滚动到那一块，手机上（一屏只显示 3 天）尤其需要
   */
  function focusCourse(courseOrName) {
    var name = String((courseOrName && courseOrName.name) || courseOrName || '').trim();
    if (!name) return;
    var week = (typeof Courses !== 'undefined' && Courses.weekShowingCourse)
      ? Courses.weekShowingCourse(name)
      : Store.currentWeek();

    scheduleState.week = week;
    go('schedule');

    /* 视图渲染是同步的，直接找块 */
    setTimeout(function () {
      var host = document.querySelector('[data-grid]');
      if (!host) return;
      var all = host.querySelectorAll('.wblock');
      var hits = [];
      for (var i = 0; i < all.length; i++) {
        var c = Store.courseById(all[i].dataset.id);
        if (c && String(c.name || '').trim() === name) hits.push(all[i]);
      }
      if (!hits.length) return;
      hits.forEach(function (el) { el.classList.add('is-flash'); });
      var first = hits[0];
      if (first.scrollIntoView) {
        try { first.scrollIntoView({ block: 'center', inline: 'center', behavior: 'smooth' }); }
        catch (e) { first.scrollIntoView(); }
      }
      setTimeout(function () {
        hits.forEach(function (el) { el.classList.remove('is-flash'); });
      }, 2600);
      Toast.show('已跳到课表：' + name + '（第 ' + week + ' 周）', 'info');
    }, 60);
  }

  /* ---------- PWA：Service Worker + 安装到桌面 ---------- */

  /**
   * 注册 Service Worker。
   * 只有 http(s) 才能注册（file:// 会被浏览器拒绝，try 里兜住不影响使用）。
   * 为什么必须注册：除了断网可用，Chrome/Edge 判断"这个站点能不能装成 App"
   * 也要求有 manifest + service worker，否则「添加到主屏幕」只能存成书签式快捷方式。
   */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (!/^https?:$/.test(location.protocol)) return;
    navigator.serviceWorker.register('sw.js').catch(function () { /* 不影响使用 */ });
  }

  var installEvent = null;     // beforeinstallprompt 事件（Android/桌面 Chrome 会给）
  var installedFlag = false;

  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
  }

  function isIOS() {
    return /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  }

  /**
   * 能不能/该不该显示「安装到桌面」？
   *   'installable' 系统可以直接弹安装框（Android/桌面 Chrome）
   *   'ios'         iOS Safari 只能手动「分享 → 添加到主屏幕」
   *   null          已安装、或浏览器不支持、或不是 http(s)（比如直接开文件）
   */
  function installState() {
    if (!/^https?:$/.test(location.protocol)) return null;
    if (installedFlag || isStandalone()) return null;
    if (installEvent) return 'installable';
    if (isIOS()) return 'ios';
    return null;
  }

  function doInstall() {
    if (!installEvent) return Promise.reject(new Error('当前浏览器不支持自动安装'));
    var e = installEvent;
    installEvent = null;
    e.prompt();
    return e.userChoice.then(function (r) {
      if (r && r.outcome === 'accepted') { installedFlag = true; Toast.show('已安装到桌面', 'ok'); }
      return r;
    });
  }

  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    installEvent = e;
    render();          // 让"安装"入口立刻出现
  });
  window.addEventListener('appinstalled', function () {
    installedFlag = true;
    installEvent = null;
    Toast.show('安装好了，以后从桌面图标打开', 'ok');
    render();
  });

  /* ---------- 首次使用引导 ---------- */

  /**
   * 第一次打开（或数据为空）时走三步向导：设置学期 → 导入课表 → 可以用了。
   * 以前这里是个二选一的欢迎框，新手很容易先点「载入示例数据」，
   * 然后看到一堆不是自己的课，以为课表被换了。向导把顺序理顺了。
   */
  function welcome() {
    if (typeof Onboard !== 'undefined' && Onboard.start) { Onboard.start(); return; }
    /* 兜底：万一 onboard.js 没加载进来，至少别白屏 */
    Modal.open({
      title: '欢迎使用 TimeMate',
      html: '<p class="confirm-text">这是一个给你（大学生）用的时间管理小工具：' +
        '<b>课表 + 待办 DDL + 长期规划</b>，数据全部存在本机，离线可用。</p>' +
        '<p>先到「设置」填开学第一周的周一和总周数，再把自己的课表导进来。</p>',
      buttons: [{ label: '开始', className: 'btn--primary', onClick: function () { App.go('settings'); } }]
    });
  }

  /**
   * 这个文件自带一份课表（/class/ 版、发给同学的"含课表单文件"）：
   * 如果本机已经有数据，内置课表就不会生效 —— 对方只会觉得"你发给我的文件是坏的"，
   * 完全看不出原因。所以问一次：要不要换成内置课表？选哪边都记住，不再反复问。
   * 触发条件（有内置课表 + 本机有数据 + 这份课表没问过）在 Store.seedPending 里判断。
   */
  function offerSeed() {
    var p = Store.seedPending();
    if (!p) return;
    Modal.confirm({
      title: '这个文件自带一份课表',
      message: '本机已经有你的数据（' + p.localCourses + ' 门课 / ' + p.localTasks +
        ' 个任务），所以文件里内置的 ' + p.seedCourses + ' 门课没有被载入。',
      detail: '要用内置课表替换本机数据吗？替换前会自动留一份快照，' +
        '可以在「设置 → 数据与同步」里撤销。选「保留我的数据」就不再提示。',
      okText: '用内置课表',
      cancelText: '保留我的数据'
    }).then(function (yes) {
      if (yes) {
        var ok = Store.applySeed();
        Toast.show(ok ? '已换成内置课表（' + p.seedCourses + ' 门课）' : '没有可用的内置课表',
          ok ? 'ok' : 'warn', 4000);
      } else {
        Store.dismissSeed();
        Toast.show('已保留你的数据，这个提示不再出现', 'info', 3500);
      }
    });
  }

  /* ---------- 快捷键 ---------- */

  function bindKeys() {
    document.addEventListener('keydown', function (e) {
      var tag = (e.target.tagName || '').toLowerCase();
      var typing = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        var p = document.querySelector('.modal-root .btn--primary');
        if (p) { p.click(); e.preventDefault(); }
        return;
      }
      if (typing || Modal.depth) return;
      var idx = '1234567'.indexOf(e.key);
      if (idx >= 0) { go(VIEWS[idx].key); return; }
      if (e.key === 'n' || e.key === 'N') { Tasks.openEditor(null); return; }
      if (e.key === 'c' || e.key === 'C') { Courses.openEditor(null); return; }
      if (e.key === 'ArrowLeft' && current === 'schedule') { scheduleState.week--; render(); return; }
      if (e.key === 'ArrowRight' && current === 'schedule') { scheduleState.week++; render(); return; }
    });
  }

  /* ---------- 启动 ---------- */

  function init() {
    Store.load();

    var brand = document.querySelector('[data-brand-sub]');
    if (brand) {
      brand.textContent = Store.settings().studentName || '大学生时间管理';
    }

    viewEl = document.querySelector('[data-view]');

    // 底部导航（手机）+ 侧边导航（桌面）共用同一份定义
    document.querySelectorAll('[data-nav-host]').forEach(function (host) {
      host.innerHTML = VIEWS.map(function (v) {
        return '<button type="button" class="' + (host.dataset.navHost === 'tab' ? 'tabbar__btn' : 'nav__item') +
          '" data-key="' + v.key + '"><span class="nav__icon">' + v.icon + '</span>' +
          '<span class="nav__label">' + v.label + '</span></button>';
      }).join('');
      host.addEventListener('click', function (e) {
        var b = e.target.closest('[data-key]');
        if (b) go(b.dataset.key);
      });
    });

    applyTheme();
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () { if (Store.settings().theme === 'auto') applyTheme(); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }

    var hash = (location.hash || '').replace('#', '');
    if (VIEWS.some(function (v) { return v.key === hash; })) current = hash;

    render();

    Store.subscribe(function (st, reason) {
      if (reason === 'notify') { bumpBadge(); return; }
      var sub = document.querySelector('[data-brand-sub]');
      if (sub) sub.textContent = st.settings.studentName || '大学生时间管理';
      render();
    });

    window.addEventListener('storage', function (e) {
      if (e.key === Store.KEY) {
        Store.load();
        render();
        Toast.show('已从其他标签页同步最新数据', 'info');
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) Remind.check();
    });

    bindKeys();
    var menuBtn = document.querySelector('[data-menu]');
    if (menuBtn) menuBtn.addEventListener('click', openMenu);
    var addBtn = document.querySelector('[data-header-add]');
    if (addBtn) addBtn.addEventListener('click', openQuickAdd);
    Remind.start();
    autoUpdateCheck();

    if (Store.get().courses.length === 0 && Store.get().tasks.length === 0 && Store.get().plans.length === 0) {
      setTimeout(welcome, 300);
    } else {
      /* 本机有数据 + 文件自带课表 → 问一次要不要换（见 offerSeed 注释） */
      setTimeout(offerSeed, 400);
    }
    addressHint();
    registerSW();
  }

  return {
    init: init,
    focusCourse: focusCourse,
    installState: installState,
    doInstall: doInstall,
    go: go,
    render: render,
    applyTheme: applyTheme,
    bumpBadge: bumpBadge,
    get current() { return current; },
    VIEWS: VIEWS
  };
})();

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', App.init);
} else {
  App.init();
}
