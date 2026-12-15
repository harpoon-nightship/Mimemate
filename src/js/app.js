/* ==========================================================================
 * TimeMate · app.js
 * 应用外壳：导航、视图路由、主题、快捷键、初始化
 * 依赖：全部模块
 * ========================================================================== */
var App = (function () {
  'use strict';

  function navSvg(paths) {
    return '<svg class="nav__svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>';
  }

  var VIEWS = [
    { key: 'today', label: '今日', icon: navSvg('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/>'), title: '今日概览' },
    { key: 'schedule', label: '课表', icon: navSvg('<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M3.5 9.5h17M9 9.5v10M15 9.5v10"/>'), title: '我的课表' },
    { key: 'tasks', label: '待办', icon: navSvg('<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><path d="M8.5 12.2l2.4 2.4 4.8-5.1"/>'), title: '待办任务' },
    { key: 'planner', label: '规划', icon: navSvg('<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v3.5M16 3v3.5M3.5 10h17M8 14.5h3M13 14.5h3M8 17.8h3"/>'), title: '长期规划' },
    { key: 'grades', label: '成绩', icon: navSvg('<path d="M4 19h16M7 15.5v-4.5M12 15.5V7.5M17 15.5v-6"/>'), title: '成绩与绩点' },
    { key: 'review', label: '总结', icon: navSvg('<path d="M4 19.5h4.2L19 8.7a2 2 0 0 0 0-2.8l-.9-.9a2 2 0 0 0-2.8 0L4.5 15.8 4 19.5Z"/><path d="M13.8 6.5l3.7 3.7"/>'), title: '每日总结与反思' },
    { key: 'settings', label: '设置', icon: navSvg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 .92-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51.92H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z"/>'), title: '设置与数据' },
    { key: 'ledger', label: '记账', icon: navSvg('<rect x="3" y="6" width="18" height="13" rx="2.5"/><path d="M16 12.5h5M16 12.5a1.5 1.5 0 1 0 0 .01M6.5 6V4.5A1.5 1.5 0 0 1 8 3h8a1.5 1.5 0 0 1 1.5 1.5V6"/>'), title: '记账与收支' }
  ];
  // 导航里设置排最后，数字快捷键沿用 VIEWS 的顺序。
  var navItems = VIEWS.filter(function (v) { return v.key !== 'settings'; })
    .concat(VIEWS.find(function (v) { return v.key === 'settings'; }));

  var current = 'today';
  var viewEl = null;
  var scheduleState = { week: null };

  /* ---------- 主题 ---------- */

  var THEME_ICONS = {
    dark: navSvg('<circle cx="12" cy="12" r="4"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/>'),
    light: navSvg('<path d="M20.2 14.5A8.2 8.2 0 0 1 9.5 3.8a8.2 8.2 0 1 0 10.7 10.7Z"/>')
  };

  function applyTheme() {
    var t = Store.settings().theme || 'auto';
    var resolved = t;
    if (t === 'auto') {
      resolved = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    }
    document.documentElement.dataset.theme = resolved;
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0c0f16' : '#3f6fd8');
    var btn = document.querySelector('[data-theme-toggle]');
    if (btn) {
      btn.innerHTML = THEME_ICONS[resolved];
      var nextLabel = resolved === 'dark' ? '切换到浅色模式' : '切换到深色模式';
      btn.setAttribute('aria-label', nextLabel);
      btn.setAttribute('title', nextLabel);
      btn.setAttribute('aria-pressed', resolved === 'dark' ? 'true' : 'false');
    }
  }

  function toggleTheme() {
    var cur = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
    var next = cur === 'dark' ? 'light' : 'dark';
    Store.update(function (st) { st.settings.theme = next; }, 'theme:toggle');
    applyTheme();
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
      'Tasks', 'Planner', 'Grades', 'WeChatBill', 'Ledger', 'Today', 'Settings'];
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
        if (U.compareRelease(j, U.localRelease) <= 0) return;
        var label = j.version === U.localRelease.version ? '同版本有更新构建 ' : '有新版本 ';
        Toast.show(label + j.version + '。' +
          '到 gitee.com/Nightship/timemate 下载新的 TimeMate.html，' +
          '或者直接用网址 timemate-nightship.top', 'ok', 9000);
      })
      .catch(function () { /* 离线或网络被拦，静默放弃 */ });
  }

  function render() {
    if (!viewEl) return;
    var meta = VIEWS.find(function (v) { return v.key === current; });
    document.querySelectorAll('.tabbar__btn, .nav__item').forEach(function (b) {
      var active = b.dataset.key === current;
      b.classList.toggle('is-on', active);
      if (active) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    });
    var titleEl = document.querySelector('[data-view-title]');
    if (titleEl) titleEl.textContent = meta ? meta.title : '';
    document.title = 'TimeMate · ' + (meta ? meta.label : '');
    var addButton = document.querySelector('[data-header-add]');
    if (addButton) addButton.textContent = current === 'ledger' ? '+ 记一笔'
      : current === 'tasks' ? '+ 新建待办' : '+ 快速添加';
    updateChrome();

    if (current !== 'tasks') viewEl.innerHTML = '';
    viewEl.className = 'view view--' + current;

    /* 任何页面渲染失败都不该只是"一片空白"——给出可操作的说明 */
    try {
      if (current === 'today') Today.render(viewEl);
      else if (current === 'schedule') renderSchedule();
      else if (current === 'tasks') renderTasks();
      else if (current === 'planner') Planner.render(viewEl);
      else if (current === 'grades') Grades.renderPage(viewEl);
      else if (current === 'ledger') Ledger.renderPage(viewEl);
      else if (current === 'review') Review.renderPage(viewEl);
      else if (current === 'settings') Settings.render(viewEl);
    } catch (err) {
      console.error('[TimeMate] 渲染失败', err);
      try { renderFailure(meta ? meta.label : current, err); }
      catch (e2) {
        viewEl.innerHTML = '<div class="panel"><h3>页面出错了</h3><p>' +
          U.esc(err && err.message) + '</p><button class="btn btn--primary" data-render-retry>刷新</button></div>';
        viewEl.querySelector('[data-render-retry]').addEventListener('click', function () { location.reload(); });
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
        '<div class="imp-cta__text"><b>还没有课程</b>' +
        '<p class="dim">可以粘贴课表文本、导入 CSV，或手动添加。</p></div>' +
        '<div class="imp-cta__btns">' +
        '<button type="button" class="btn btn--primary" data-import-cta>从课表文本导入</button>' +
        '<button type="button" class="btn btn--ghost" data-add-cta>手动添加一门</button>' +
        '</div></div>'
      : '';

    viewEl.innerHTML =
      '<div class="schedule-toolbar">' +
      '<div class="schedule-toolbar__week">' +
      '<div class="wkbadge"><b>第 ' + week + ' 周</b><span class="dim">' + U.fmtMD(mon) + ' – ' + U.fmtMD(sun) + '</span></div>' +
      '<div class="schedule-toolbar__arrows">' +
      '<button type="button" class="iconbtn" data-wk="-1" aria-label="上一周"' + (week === 1 ? ' disabled' : '') + '>‹</button>' +
      '<button type="button" class="iconbtn" data-wk="1" aria-label="下一周"' + (week === s.totalWeeks ? ' disabled' : '') + '>›</button>' +
      '</div>' + (week !== U.clamp(cur, 1, s.totalWeeks)
        ? '<button type="button" class="btn btn--ghost btn--sm" data-wk="0">回本周</button>' : '') +
      '</div><div class="schedule-toolbar__actions">' +
      '<details class="schedule-tools"><summary>更多</summary><div class="schedule-tools__content">' +
      '<label>跳转周次<select class="input" data-wkjump>' + options + '</select></label>' +
      '<button type="button" data-add-event>添加活动</button>' +
      '<button type="button" data-import>导入课表</button>' +
      '<button type="button" data-school-import>广财教务导入</button>' +
      '<button type="button" data-conflict>检查冲突</button>' +
      '<button type="button" data-poster>导出图片</button></div></details>' +
      '<button type="button" class="btn btn--primary" data-add-course>+ 课程</button>' +
      '</div></div>' +
      emptyCta +
      '<div data-grid></div>' +
      '<p class="schedule-grid-hint dim">点课程块编辑，点空白格添加课程。</p>';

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
    var toolsMenu = viewEl.querySelector('.schedule-tools');
    toolsMenu.addEventListener('click', function (event) {
      if (event.target.closest('button')) toolsMenu.open = false;
    });
    toolsMenu.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && toolsMenu.open) {
        event.stopPropagation();
        toolsMenu.open = false;
        toolsMenu.querySelector('summary').focus();
      }
    });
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
    viewEl.querySelector('[data-school-import]').addEventListener('click', function () { SchoolImport.open(); });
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

  var taskState = { filter: 'open', courseId: '', workspaceVersion: null };

  function renderTasks() {
    var sameWorkspace = taskState.workspaceVersion === Store.workspaceVersion;
    if (!sameWorkspace) {
      taskState.workspaceVersion = Store.workspaceVersion;
      taskState.filter = 'open';
      taskState.courseId = '';
    }
    var courses = Store.get().courses;
    if (taskState.courseId && !Store.courseById(taskState.courseId)) taskState.courseId = '';
    var counts = Tasks.counts(taskState.courseId);
    var quick = sameWorkspace && viewEl.querySelector('[data-task-quick] .quickadd');
    var focusedInput = quick && document.activeElement === quick.querySelector('input');
    var more = sameWorkspace && viewEl.querySelector('[data-task-more]');
    var filters = [
      { key: 'open', label: '未完成', count: counts.open },
      { key: 'today', label: '今日待交', count: counts.today },
      { key: 'overdue', label: '逾期', count: counts.overdue },
      { key: 'done', label: '已完成', count: counts.done },
      { key: 'all', label: '全部', count: counts.open + counts.done }
    ];
    var selected = filters.find(function (f) { return f.key === taskState.filter; });
    var extraFilter = ['done', 'all'].includes(selected.key);
    var course = Store.courseById(taskState.courseId);

    function filterButton(f) {
      var active = selected === f;
      return '<button type="button" class="segmented__btn' + (active ? ' is-on' : '') +
        '" data-filter="' + f.key + '" aria-pressed="' + active + '">' + f.label +
        (f.count ? '<em>' + f.count + '</em>' : '') + '</button>';
    }

    viewEl.innerHTML =
      '<div data-task-quick></div>' +
      '<div class="taskbar">' +
      '<div class="segmented" role="group" aria-label="常用待办筛选">' +
      filters.slice(0, 3).map(filterButton).join('') + '</div>' +
      '<details class="taskbar__more" data-task-more' + (more && more.open ? ' open' : '') + '>' +
      '<summary class="btn btn--ghost btn--sm">筛选' + (extraFilter ? ' · ' + selected.label : '') + '</summary>' +
      '<div class="taskbar__options"><div class="segmented" role="group" aria-label="其他待办状态">' +
      filters.slice(3).map(filterButton).join('') + '</div>' +
      (courses.length ? '<select class="input input--inline" aria-label="按课程筛选" data-coursefilter>' +
        '<option value="">全部课程</option>' + courses.map(function (c) {
          return '<option value="' + U.esc(c.id) + '"' + (taskState.courseId === c.id ? ' selected' : '') + '>' + U.esc(c.name) + '</option>';
        }).join('') + '</select>' : '') +
      '</div></details></div>' +
      (course ? '<button type="button" class="taskbar__course btn btn--ghost btn--sm" data-clear-course>' +
        U.esc(course.name) + '<span aria-hidden="true">×</span><span class="sr-only">清除课程筛选</span></button>' : '') +
      '<div data-tasks></div>';

    viewEl.querySelector('[data-task-quick]').appendChild(quick || Tasks.quickBar(function () {
      if (current !== 'tasks' || taskState.workspaceVersion !== Store.workspaceVersion) return;
      if (taskState.courseId || !['open', 'all'].includes(taskState.filter)) {
        taskState.courseId = '';
        taskState.filter = 'open';
        renderTasks();
      }
      viewEl.querySelector('[data-task-quick] input').focus({ preventScroll: true });
    }));
    if (focusedInput) quick.querySelector('input').focus({ preventScroll: true });

    var empty = {
      open: '没有未完成的待办',
      today: '今天没有待交的任务',
      overdue: '没有逾期的待办',
      done: '还没有完成的待办',
      all: '还没有待办'
    };
    Tasks.render(viewEl.querySelector('[data-tasks]'), {
      filter: selected.key,
      courseId: taskState.courseId,
      emptyText: empty[selected.key]
    });

    viewEl.querySelectorAll('[data-filter]').forEach(function (b) {
      b.addEventListener('click', function () {
        taskState.filter = b.dataset.filter;
        renderTasks();
        viewEl.querySelector('[data-filter="' + taskState.filter + '"]').focus({ preventScroll: true });
      });
    });
    var cf = viewEl.querySelector('[data-coursefilter]');
    if (cf) cf.addEventListener('change', function () {
      taskState.courseId = cf.value;
      renderTasks();
      viewEl.querySelector('[data-coursefilter]').focus({ preventScroll: true });
    });
    var clearCourse = viewEl.querySelector('[data-clear-course]');
    if (clearCourse) clearCourse.addEventListener('click', function () {
      taskState.courseId = '';
      renderTasks();
      viewEl.querySelector('[data-task-more] summary').focus({ preventScroll: true });
    });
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
    if (current === 'ledger') { Ledger.openEditor(null, 'expense'); return; }
    if (current === 'tasks') { Tasks.openEditor(null); return; }
    var m = Modal.open({
      title: '快速添加任务',
      html: '<div data-quick-modal></div>',
      buttons: [{ label: '关闭', className: 'btn--ghost' }]
    });
    m.body.querySelector('[data-quick-modal]').appendChild(Tasks.quickBar(function () {
      m.close(null);
    }));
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
    // A new device can open the account settings directly without setting up a guest timetable.
    if (current === 'settings' && typeof CloudSync !== 'undefined' && CloudSync.enabled()) return;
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
    var workspace = Store.workspaceStamp();
    Modal.confirm({
      title: '这个文件自带一份课表',
      message: '本机已经有你的数据（' + p.localCourses + ' 门课 / ' + p.localTasks +
        ' 个任务），所以文件里内置的 ' + p.seedCourses + ' 门课没有被载入。',
      detail: '要用内置课表替换本机数据吗？替换前会自动留一份快照，' +
        '可以在「设置 → 本机备份与导出」里撤销。选「保留我的数据」就不再提示。',
      okText: '用内置课表',
      cancelText: '保留我的数据'
    }).then(function (yes) {
      if (workspace.version !== Store.workspaceVersion) return;
      if (yes) {
        try {
          Store.assertWorkspaceUnchanged(workspace);
          var ok = Store.applySeed();
          Toast.show(ok ? '已换成内置课表（' + p.seedCourses + ' 门课）' : '没有可用的内置课表',
            ok ? 'ok' : 'warn', 4000);
        } catch (error) { Toast.show(error.message, 'error', 5000); }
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
      var idx = '123456789'.slice(0, VIEWS.length).indexOf(e.key);
      if (idx >= 0) { go(VIEWS[idx].key); return; }
      if (e.key === 'n' || e.key === 'N') { Tasks.openEditor(null); return; }
      if (e.key === 'c' || e.key === 'C') { Courses.openEditor(null); return; }
      if (e.key === 'ArrowLeft' && current === 'schedule') { scheduleState.week--; render(); return; }
      if (e.key === 'ArrowRight' && current === 'schedule') { scheduleState.week++; render(); return; }
    });
  }

  /* ---------- 启动 ---------- */

  function init() {
    var receivingSchool = new URLSearchParams(location.hash.slice(1)).has('tm-import');
    Store.load();

    var brand = document.querySelector('[data-brand-sub]');
    if (brand) {
      brand.textContent = Store.settings().studentName || '大学生时间管理';
    }

    viewEl = document.querySelector('[data-view]');

    // 底部导航（手机）+ 侧边导航（桌面）共用同一份定义；桌面侧栏按「日程 / 记录」分组
    document.querySelectorAll('[data-nav-host]').forEach(function (host) {
      var isTab = host.dataset.navHost === 'tab';
      var html = '';
      navItems.forEach(function (v) {
        if (!isTab && v.key === 'today') html += '<div class="nav__group">日程</div>';
        if (!isTab && v.key === 'grades') html += '<div class="nav__group">记录</div>';
        html += '<button type="button" class="' + (isTab ? 'tabbar__btn' : 'nav__item') +
          '" data-key="' + v.key + '"><span class="nav__icon" aria-hidden="true">' + v.icon + '</span>' +
          '<span class="nav__label">' + v.label + '</span></button>';
      });
      host.innerHTML = html;
      host.addEventListener('click', function (e) {
        var b = e.target.closest('[data-key]');
        if (b) go(b.dataset.key);
      });
    });

    var themeBtn = document.querySelector('[data-theme-toggle]');
    if (themeBtn) themeBtn.addEventListener('click', toggleTheme);

    applyTheme();
    if (window.matchMedia) {
      var mq = window.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () { if (Store.settings().theme === 'auto') applyTheme(); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
      else if (mq.addListener) mq.addListener(onChange);
    }

    function parseHash(raw) {
      var text = String(raw || '').replace(/^#/, '');
      var idx = text.indexOf('?');
      return {
        route: idx >= 0 ? text.slice(0, idx) : text,
        query: idx >= 0 ? text.slice(idx + 1) : ''
      };
    }

    function handleRouteQuery(parsed) {
      if (parsed.route === 'ledger' && parsed.query && typeof Ledger !== 'undefined' && Ledger.openQuickFromQuery) {
        var opened = Ledger.openQuickFromQuery(parsed.query);
        if (opened) {
          try { history.replaceState(null, '', '#ledger'); } catch (e) { /* file:// 下可能受限 */ }
          return true;
        }
      }
      return false;
    }

    var initialHash = parseHash(location.hash);
    if (VIEWS.some(function (v) { return v.key === initialHash.route; })) current = initialHash.route;

    render();

    Store.subscribe(function (st, reason) {
      if (reason === 'notify') { bumpBadge(); return; }
      // Saving the sync revision changes no page data. Keep inputs and focus in place.
      if (reason === 'cloud:revision') return;
      var sub = document.querySelector('[data-brand-sub]');
      if (sub) sub.textContent = st.settings.studentName || '大学生时间管理';
      render();
    });

    window.addEventListener('hashchange', function () {
      var parsed = parseHash(location.hash);
      if (VIEWS.some(function (v) { return v.key === parsed.route; })) {
        if (parsed.route !== current) go(parsed.route, { silent: true });
        handleRouteQuery(parsed);
      }
    });

    window.addEventListener('storage', function (e) {
      if (e.key === null || e.key === Store.KEY) {
        Store.load();
        render();
        Toast.show('已从其他标签页同步最新数据', 'info');
      }
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) Remind.check();
    });

    bindKeys();
    var addBtn = document.querySelector('[data-header-add]');
    if (addBtn) addBtn.addEventListener('click', openQuickAdd);
    Remind.start();
    autoUpdateCheck();

    var cloudEntryActive = typeof CloudSync !== 'undefined' && CloudSync.init();
    var quickLedgerOpened = handleRouteQuery(initialHash);
    if (receivingSchool || cloudEntryActive || quickLedgerOpened || (typeof CloudConfig !== 'undefined' && CloudConfig.demo)) {
      // Incoming imports, quick ledger links and resumed accounts have their own initialization flow.
    } else if (Store.get().courses.length === 0 && Store.get().tasks.length === 0 && Store.get().plans.length === 0) {
      setTimeout(welcome, 300);
    } else {
      /* 本机有数据 + 文件自带课表 → 问一次要不要换（见 offerSeed 注释） */
      setTimeout(offerSeed, 400);
    }
    addressHint();
    registerSW();
    SchoolImport.init();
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
