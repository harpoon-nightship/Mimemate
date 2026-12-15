/* ==========================================================================
 * TimeMate · today.js
 * 今日视图：下一节课倒计时、今天的课表时间轴、今日/逾期待办、DDL 倒计时
 * 依赖：utils.js / store.js / courses.js / tasks.js / planner.js
 * ========================================================================== */
var Today = (function () {
  'use strict';

  function nextClass() {
    var now = new Date();
    for (var i = 0; i < 10; i++) {
      var date = U.addDays(U.today(), i);
      var list = Store.coursesOn(date);
      for (var j = 0; j < list.length; j++) {
        var r = Store.courseTimeRange(list[j], date);
        if (r.end > now) return { course: list[j], date: date, range: r, today: i === 0 };
      }
    }
    return null;
  }

  /** 'HH:MM' → 那一天的 Date（活动用真实时间，不按节次） */
  function atTime(date, hhmm) {
    var hh = parseInt(String(hhmm).slice(0, 2), 10);
    var mm = parseInt(String(hhmm).slice(3, 5), 10);
    var d = new Date(date.getTime());
    d.setHours(isFinite(hh) ? hh : 0, isFinite(mm) ? mm : 0, 0, 0);
    return d;
  }

  function render(host) {
    var now = new Date();
    var today = U.today();
    var s = Store.settings();
    var weekNo = Store.currentWeek();
    /* 活动并进同一条时间轴：按**真实时间**排 —— 19:30 的讲座就夹在两节课中间，
       而不是被硬塞进"第几节"的格子里（用户反馈：活动时间跟课表节次对不上）。 */
    var evItems = Events.on(today).map(function (e) {
      var st = atTime(today, e.start), en = atTime(today, e.end);
      return {
        isEvent: true, event: e, start: st, end: en,
        state: now >= en ? 'past' : (now >= st ? 'now' : 'future')
      };
    });
    var timeline = Courses.dayTimeline(today).concat(evItems).sort(function (a, b) {
      return a.start - b.start;
    });
    var classCount = timeline.filter(function (it) { return !it.isEvent; }).length;
    var counts = Tasks.counts();

    var h = '';

    /* --- 备份提醒：数据只在本机浏览器里，久不备份就有丢的风险 --- */
    var br = Store.backupReminder();
    if (br) {
      h += '<div class="backupnudge" data-backup-nudge>' +
        '<span>' + (br.never ? '还没有导出过备份' : '距上次导出备份已过 ' + br.days + ' 天') +
        '。备份可用于换设备或清除浏览器数据后恢复。</span>' +
        '<span class="backupnudge__btns">' +
        '<button type="button" class="btn btn--primary btn--sm" data-backup-now>导出备份</button>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-backup-later>稍后</button>' +
        '</span></div>';
    }

    /* --- 可安装时提示一句（挂到网上、用手机打开时才会出现） ---
       「不用」按钮写的标记必须在这里读一次，否则只挡得住当下这一屏：
       每次切回今日页它又冒出来（实测过：标记写了，但全项目没有任何地方读它）。 */
    var insHidden = false;
    try { insHidden = localStorage.getItem('timemate.hideInstallHint') === '1'; } catch (e) { insHidden = false; }
    var ins = (!insHidden && App.installState) ? App.installState() : null;
    if (ins) {
      h += '<div class="installnudge" data-install-nudge>' +
        (ins === 'installable'
          ? '<span>可以把 TimeMate <b>装到桌面</b>，以后像 App 一样直接打开（离线也能用）。</span>' +
            '<span class="installnudge__btns"><button type="button" class="btn btn--primary btn--sm" data-install-now>安装</button>' +
            '<button type="button" class="btn btn--ghost btn--sm" data-install-hide>不用</button></span>'
          : '<span>iPhone 上可以点底部的「分享」→「<b>添加到主屏幕</b>」，就会像 App 一样打开。</span>' +
            '<span class="installnudge__btns"><button type="button" class="btn btn--ghost btn--sm" data-install-hide>知道了</button></span>') +
        '</div>';
    }

    var notices = h;
    h = '';

    /* --- 顶部：日期 + 下一节课 --- */
    var nc = nextClass();
    var ncHTML = '';
    if (nc) {
      var cd = U.countdown(nc.range.start, now);
      var soon = nc.range.start - now <= 60 * 60 * 1000;
      ncHTML = '<button type="button" class="nextclass' + (soon ? ' is-soon' : '') + '" data-open-course="' + U.esc(nc.course.id) + '" style="--c:' + nc.course.color + '">' +
        '<span class="nextclass__label">' + (nc.today ? (now >= nc.range.start ? '正在上课' : '下一节课') : '下次课 · ' + U.fmtMD(nc.date) + ' ' + U.DAY_NAMES[(nc.date.getDay() + 6) % 7]) + '</span>' +
        '<span class="nextclass__name">' + U.esc(nc.course.name) + '</span>' +
        '<span class="nextclass__meta">' + U.fmtHM(nc.range.start) + ' – ' + U.fmtHM(nc.range.end) +
        (nc.course.location ? ' · ' + U.esc(nc.course.location) : '') + '</span>' +
        '<span class="nextclass__cd">' + (function () {
          if (now < nc.range.start) return cd.text;            // 还没上课：还剩多久上课
          /* 正在上课：说"已经上了多久 + 还有多久下课"。
             不能再显示相对上课时间的倒计时 —— 那个数已经是负数，
             会变成"已逾期 51 分钟"，看着像用户迟到了。 */
          var done = U.humanDuration(now - nc.range.start);
          var left = nc.range.end - now;
          if (left > 0) return '进行中 · 已上 ' + done + ' · 还有 ' + U.humanDuration(left) + ' 下课';
          return '刚下课（' + U.fmtHM(nc.range.end) + ' 结束）';
        })() + '</span>' +
        '</button>';
    } else {
      ncHTML = '<section class="nextclass nextclass--none"><h2 class="nextclass__name">近期没有排课</h2>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-goto="schedule">打开课表</button></section>';
    }

    h += '<div class="today__hero">' +
      '<div class="today__date"><b>' + today.getDate() + '</b>' +
      '<span>' + (today.getMonth() + 1) + '月 · ' + U.DAY_NAMES[(today.getDay() + 6) % 7] + '</span></div>' +
      '<div class="today__intro"><h2>' + greeting() + (s.studentName ? '，' + U.esc(s.studentName) : '') + '</h2>' +
      '<p class="dim">第 ' + weekNo + ' 周 · 今天 ' + classCount + ' 节课' + (evItems.length ? ' · ' + evItems.length + ' 个活动' : '') + '</p></div>' +
      '<div class="today__kpis" aria-label="今日概要">' +
      '<div class="today__kpi"><b>' + classCount + '</b><span>今日课程</span></div>' +
      '<div class="today__kpi' + (counts.overdue ? ' is-warn' : '') + '"><b>' + counts.open + '</b><span>未完成待办</span></div>' +
      '<div class="today__kpi"><b>' + counts.done + '</b><span>已完成</span></div>' +
      '</div></div>';

    var upcoming = Tasks.sorted(Store.get().tasks.filter(function (t) {
      return !t.done && U.parseDateTime(t.due);
    })).slice(0, 3);

    var deadlinesHTML = '<section class="panel today-deadlines"><div class="panel__head"><h2>截止提醒</h2>' +
      (counts.overdue ? '<span class="today-deadlines__late">' + counts.overdue + ' 项逾期</span>' : '') +
      '<button type="button" class="btn btn--ghost btn--sm" data-goto="tasks">全部任务</button></div>' +
      (upcoming.length ? '<ul class="ddllist">' + upcoming.map(function (t) {
        var cd = U.countdown(t.due, now);
        var c = Store.courseById(t.courseId);
        return '<li><button type="button" class="ddl ddl--' + cd.level + '" data-open-task="' + U.esc(t.id) + '">' +
          '<span class="ddl__bar" style="--c:' + (c ? c.color : '#8a94a6') + '"></span>' +
          '<span class="ddl__main"><strong class="ddl__title">' + U.esc(t.title) + '</strong>' +
          '<span class="ddl__meta dim">' + U.fmtDateTime(t.due) + (c ? ' · ' + U.esc(c.name) : '') + '</span></span>' +
          '<span class="ddl__cd">' + cd.text.replace('还剩 ', '') + '</span></button></li>';
      }).join('') + '</ul>' : '<p class="today-empty dim">没有带截止时间的未完成任务。</p>') +
      '</section>';

    var agendaHTML = '<section class="panel" data-today-agenda><div class="panel__head"><h3>今天的安排</h3>' +
      '<span class="panel__actions">' +
      '<button type="button" class="btn btn--ghost btn--sm" data-new-event>+ 活动</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-goto="schedule">查看整周课表</button>' +
      '</span></div>';
    if (!timeline.length) {
      agendaHTML += '<p class="today-empty dim">今天没有课或活动。</p>';
    } else {
      agendaHTML += '<div class="timeline">' + timeline.map(function (it) {
        if (it.isEvent) {
          return '<div class="timeline__item is-event is-' + it.state + '" data-event="' + U.esc(it.event.id) +
            '" style="--c:' + it.event.color + '">' +
            '<div class="timeline__time"><b>' + it.event.start + '</b><span>' + it.event.end + '</span></div>' +
            '<div class="timeline__dot"></div>' +
            '<div class="timeline__body"><div class="timeline__name">' + U.esc(it.event.title) + '</div>' +
            '<div class="timeline__meta dim">活动' +
            (it.event.location ? ' · ' + U.esc(it.event.location) : '') + '</div></div>' +
            (it.state === 'now' ? '<span class="tag tag--live">进行中</span>' : '') +
            '</div>';
        }
        return '<div class="timeline__item is-' + it.state + '" data-open-course="' + U.esc(it.course.id) + '" style="--c:' + it.course.color + '">' +
          '<div class="timeline__time"><b>' + U.fmtHM(it.start) + '</b><span>' + U.fmtHM(it.end) + '</span></div>' +
          '<div class="timeline__dot"></div>' +
          '<div class="timeline__body"><div class="timeline__name">' + U.esc(it.course.name) + '</div>' +
          '<div class="timeline__meta dim">' +
          (it.course.location ? U.esc(it.course.location) : '地点待定') +
          (it.course.teacher ? ' · ' + U.esc(it.course.teacher) : '') +
          '</div></div>' +
          (it.state === 'now' ? '<span class="tag tag--live">正在上课</span>' : '') +
          '</div>';
      }).join('') + '</div>';
    }
    agendaHTML += '</section>';

    var tasksHTML = '<section class="panel"><div class="panel__head"><h3>未完成任务</h3>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-new-task>+ 待办</button></div>' +
      '<div data-today-tasks></div></section>';

    var exams = Planner.upcomingExams(3);
    var todayMs = U.today().getTime();
    var examsHTML = '<section class="panel"><div class="panel__head"><h3>考试倒计时</h3>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-new-exam>+ 添加考试</button></div>';
    if (!exams.length) {
      examsHTML += '<div class="empty-hint empty-hint--compact">还没有安排考试，期末前把考试日期加进来就能倒计时。</div>';
    } else {
      examsHTML += '<ul class="examlist">' + exams.map(function (p) {
        var dt = U.parseDateTime(p.start);
        if (!dt) return '';
        var days = Math.round((new Date(dt.getFullYear(), dt.getMonth(), dt.getDate()).getTime() - todayMs) / 86400000);
        var level = days <= 1 ? 'danger' : (days <= 7 ? 'warn' : 'normal');
        var big = days <= 0 ? '今天' : String(days);
        var small = days <= 0 ? '' : '天后';
        var cdText = days <= 0 ? '就是今天' : (days === 1 ? '明天' : '还有 ' + days + ' 天');
        var c = Store.courseById(p.courseId);
        var where = String(p.note || '').split('\n')[0].trim();
        var dow = '一二三四五六日'[(dt.getDay() === 0 ? 6 : dt.getDay() - 1)];
        return '<li class="exam exam--' + level + '" data-open-plan="' + U.esc(p.id) + '" style="--c:' + p.color + '">' +
          '<div class="exam__days"><b>' + big + '</b>' + (small ? '<span>' + small + '</span>' : '') + '</div>' +
          '<div class="exam__main"><b>' + U.esc(p.title) + '</b>' +
          '<span>' + U.fmtMD(dt) + ' 周' + dow + (c ? ' · ' + U.esc(c.name) : '') +
          (where ? ' · ' + U.esc(where) : '') + '</span></div>' +
          '<div class="exam__cd">' + cdText + '</div>' +
          '</li>';
      }).join('') + '</ul>';
    }
    examsHTML += '</section>';

    var ws = Planner.weekSummary(weekNo);
    var weekHTML = '<section class="panel"><div class="panel__head"><h3>本周概览</h3><span class="dim">第 ' + weekNo + ' 周</span></div>' +
      '<div class="statgrid">' +
      stat(ws.classCount, '节课', '本周课程') +
      stat(ws.hours, '小时', '课时总量') +
      stat(ws.due, '项', '本周 DDL') +
      stat(counts.done, '项', '累计已完成') +
      '</div></section>';

    var cash = Ledger.daySummary(U.fmtYMD(today));
    var pulseHTML = '<div class="today-pulse">' +
      '<section class="panel ledger-today"><div class="panel__head"><h3>今日收支</h3>' +
      '<span class="ledger-actions"><button type="button" class="btn btn--ghost btn--sm" data-today-ledger-add="expense">+ 记支出</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-goto="ledger">账本</button></span></div>' +
      '<div class="today-cash__nums">' +
      '<div><span class="dim">支出</span><b class="is-expense" data-today-ledger-total="expense">' + Ledger.money(cash.expense) + '</b></div>' +
      '<div><span class="dim">收入</span><b class="is-income" data-today-ledger-total="income">' + Ledger.money(cash.income) + '</b></div>' +
      '</div><p class="dim today-cash__sub">' + (cash.count ? '今日已记 ' + cash.count + ' 笔' : '今天还没记账') + '</p></section>' +
      '<section class="panel today-review"><div class="panel__head"><h3>今日总结</h3>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-goto="review">' +
      (Review.get() ? '去看 / 修改' : '去写') + '</button></div>' +
      '<p class="dim today-review__text">' + Review.nudgeHTML() + '</p></section>' +
      '</div>';

    h += notices +
      '<div class="today-focus">' + ncHTML + deadlinesHTML + '</div>' +
      '<div class="today-bento">' +
      '<div class="today-col today-col--main">' + agendaHTML + pulseHTML + weekHTML + '</div>' +
      '<div class="today-col today-col--side">' + tasksHTML + examsHTML + '</div>' +
      '</div>';

    host.innerHTML = h;

    /* 今日待办列表 */
    Tasks.render(host.querySelector('[data-today-tasks]'), {
      filter: 'open',
      emptyText: '没有未完成的任务。'
    });

    bind(host);
  }

  function stat(v, unit, label) {
    return '<div class="stat"><b>' + v + '</b><span>' + unit + '</span><em>' + label + '</em></div>';
  }

  function greeting() {
    var hh = new Date().getHours();
    if (hh < 5) return '夜深了';
    if (hh < 11) return '早上好';
    if (hh < 14) return '中午好';
    if (hh < 18) return '下午好';
    return '晚上好';
  }

  function bind(host) {
    // 用 onclick 赋值而不是 addEventListener：视图容器会被反复渲染，避免监听器叠加
    host.onclick = function (e) {
      var cashAdd = e.target.closest('[data-today-ledger-add]');
      if (cashAdd) { Ledger.openEditor(null, cashAdd.dataset.todayLedgerAdd, U.fmtYMD(U.today())); return; }
      var plan = e.target.closest('[data-open-plan]');
      if (plan) { Planner.openPlanEditor(Store.planById(plan.dataset.openPlan)); return; }
      if (e.target.closest('[data-new-exam]')) {
        Planner.openPlanEditor(null, { type: 'exam', title: '', color: Store.PALETTE[3] });
        return;
      }
      if (e.target.closest('[data-install-now]')) {
        App.doInstall().catch(function (e2) { Toast.show(e2.message, 'warn'); });
        return;
      }
      if (e.target.closest('[data-install-hide]')) {
        try { localStorage.setItem('timemate.hideInstallHint', '1'); } catch (e3) { /* 忽略 */ }
        App.render();
        return;
      }
      if (e.target.closest('[data-backup-now]')) { Settings.exportBackup(); return; }
      if (e.target.closest('[data-backup-later]')) {
        Store.snoozeBackup(7);
        Toast.show('好，7 天后再提醒你备份', 'info');
        App.render();
        return;
      }
      var g = e.target.closest('[data-goto]');
      if (g) { App.go(g.dataset.goto); return; }
      var c = e.target.closest('[data-open-course]');
      if (c) { Courses.openEditor(Store.courseById(c.dataset.openCourse)); return; }
      var t = e.target.closest('[data-open-task]');
      if (t) { Tasks.openEditor(Store.taskById(t.dataset.openTask)); return; }
      if (e.target.closest('[data-new-task]')) { Tasks.openEditor(null); return; }
      if (e.target.closest('[data-new-event]')) { Events.openEditor(null, { date: U.fmtYMD(U.today()) }); return; }
      var ev = e.target.closest('[data-event]');
      if (ev) { Events.openEditor(Events.byId(ev.dataset.event)); }
    };
  }

  return { render: render, nextClass: nextClass };
})();
