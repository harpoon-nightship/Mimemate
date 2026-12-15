/* ==========================================================================
 * TimeMate · courses.js
 * 课表：周网格渲染、课程增删改、冲突检测、周次表达式
 * 依赖：utils.js / store.js / ui.js
 * ========================================================================== */
var Courses = (function () {
  'use strict';

  var PERIOD_H = 58;
  var selectedPlanningDay = '';

  function courseWeekLabel(c) {
    var total = Store.settings().totalWeeks;
    var weeks = U.parseWeeks(c.weekExpr, total);
    var parity = U.detectParity(weeks);
    if (weeks.length === total) return '全学期';
    if (parity) return parity + '周 · ' + weeks.length + '次';
    return U.formatWeeks(weeks, total).replace(' 周', '') + ' 周';
  }

  /* ---------- 周课表网格 ---------- */

  /* ----------------------------------------------------------------------
   * 课表 × 任务 的融合
   *
   * 课表和任务本来是两页，但学生真实的问题是"上这门课的时候，
   * 有什么要交的？"。所以这里把两者接起来：
   *   1) 课程块里挂一个截止提醒（挂在这门课"截止前最后一次课"上）
   *   2) 日期表头显示当天有几项 DDL
   *   3) 课表下面给出这一周的任务清单
   * -------------------------------------------------------------------- */

  /** 这一周（周一起 7 天）里，还没完成、且有截止时间的任务 */
  function weekTasks(weekNo) {
    var s = Store.settings();
    var mon = U.mondayOfWeek(weekNo, s.semesterStart);
    var from = U.dateKey(mon);
    var to = U.dateKey(U.addDays(mon, 6));
    return Store.get().tasks.filter(function (t) {
      if (t.done || !t.due) return false;
      var k = U.dateKey(U.parseDateTime(t.due) || t.due);
      return k >= from && k <= to;
    });
  }

  /**
   * 把"有课程关联的任务"分配到它应该出现的那节课上：
   * 截止前这门课的最后一次课（没有更早的课就放到这周第一次课）。
   *
   * 关键：**按课程名找课次，不能按 id 找**。
   * 从教务系统导入（或截图识别）出来的课表，同一门课在不同时段是几条
   * 独立记录、id 各不相同（比如"大学物理"周一第一节、周二第三节、周一第五节
   * 就是三条）。按 id 找只会命中任务关联的那一条，于是提醒永远钉在那一格
   * 上——实测就是高数作业挂到了周一而不是截止前的周二。
   */
  function taskHints(weekNo) {
    var s = Store.settings();
    var mon = U.mondayOfWeek(weekNo, s.semesterStart);
    var hints = {};       // "day|startPeriod" -> [task]

    weekTasks(weekNo).forEach(function (t) {
      if (!t.courseId) return;
      var target = Store.courseById(t.courseId);
      if (!target) return;
      var name = String(target.name || '').trim();
      var due = U.parseDateTime(t.due);
      if (!due) return;
      var dueKey = U.dateKey(due);

      /* 这一周里同名课程的所有课次 */
      var sessions = [];
      for (var d = 1; d <= 7; d++) {
        var date = U.addDays(mon, d - 1);
        var key = U.dateKey(date);
        Store.coursesOn(date).forEach(function (c) {
          if (String(c.name || '').trim() === name) {
            sessions.push({ day: d, start: c.startPeriod, key: key });
          }
        });
      }
      if (!sessions.length) return;
      sessions.sort(function (a, b) { return (a.day - b.day) || (a.start - b.start); });
      /* 截止前最后一次；都在截止之后就用第一次（总比不显示好） */
      var before = sessions.filter(function (x) { return x.key <= dueKey; });
      var pick = before.length ? before[before.length - 1] : sessions[0];
      var k = pick.day + '|' + pick.start;
      (hints[k] = hints[k] || []).push(t);
    });
    return hints;
  }

  /** 某个日期当天有几项未完成的 DDL */
  function dueCountOn(date) {
    var key = U.dateKey(date);
    return Store.get().tasks.filter(function (t) {
      return !t.done && t.due && U.dateKey(U.parseDateTime(t.due) || t.due) === key;
    }).length;
  }

  /* ----------------------------------------------------------------------
   * 单门课的视角：同名课程的课次、剩余次数、下次什么时候上
   *
   * 一律**按课程名**聚合：导入的课表里同一门课在不同时段是几条独立记录，
   * 按 id 只能看到其中一条（这个坑在任务提醒那里踩过一次）。
   * -------------------------------------------------------------------- */

  /** 同名课程的所有记录 */
  function sessionsOf(courseOrName) {
    var name = String((courseOrName && courseOrName.name) || courseOrName || '').trim();
    if (!name) return [];
    return Store.get().courses.filter(function (c) {
      return String(c.name || '').trim() === name;
    });
  }

  /**
   * 这门课整个学期一共几次课（按周次 × 每周课次算）
   */
  function sessionStats(courseOrName) {
    var s = Store.settings();
    var rows = sessionsOf(courseOrName);
    /* 按 (星期, 周次, 起始节次) 去重：同一门课同一天上午下午各一节，算两次课 */
    var total2 = 0;
    var seen = {};
    rows.forEach(function (c) {
      U.parseWeeks(c.weekExpr, s.totalWeeks).forEach(function (w) {
        var k = c.day + '|' + w + '|' + c.startPeriod;
        if (!seen[k]) { seen[k] = true; total2++; }
      });
    });
    var doneCount = 0;
    var cur = Store.currentWeek();
    Object.keys(seen).forEach(function (k) {
      var w = +k.split('|')[1];
      if (w < cur) doneCount++;
    });
    return { total: total2, done: doneCount, left: Math.max(0, total2 - doneCount), rows: rows.length };
  }

  /**
   * 这门课下一次什么时候上（今天之后，含今天没上完的）
   * @returns {Object|null} { date, course, weekNo }
   */
  function nextSession(courseOrName, from) {
    var s = Store.settings();
    var rows = sessionsOf(courseOrName);
    if (!rows.length) return null;
    var start = from ? new Date(from) : U.today();
    for (var i = 0; i < 21; i++) {                 // 往后找三周足够
      var date = U.addDays(start, i);
      var list = Store.coursesOn(date).filter(function (c) {
        return String(c.name || '').trim() === String((courseOrName && courseOrName.name) || courseOrName || '').trim();
      });
      if (list.length) {
        return { date: date, course: list[0], weekNo: U.weekOf(date, s.semesterStart, s.totalWeeks, false) };
      }
    }
    return null;
  }

  /**
   * 从别处跳到课表时应该显示第几周。
   * 承诺是"跳过去一定能看见这门课"，所以按顺序试：
   *   1. 本周有 → 本周
   *   2. 三周内还有课 → 它下次出现的那一周
   *   3. 还没开课 / 已经结课（比如只在 15-19 周上的课）→ 它第一次出现的那一周
   * 少了第 3 步，这类课跳过去是一片空白，看着像课表出错了。
   */
  function weekShowingCourse(courseOrName) {
    var s = Store.settings();
    var cur = Store.currentWeek();
    var name = String((courseOrName && courseOrName.name) || courseOrName || '').trim();
    if (!name) return cur;

    var rows = sessionsOf(name);
    if (!rows.length) return cur;

    var allWeeks = [];
    rows.forEach(function (c) {
      U.parseWeeks(c.weekExpr, s.totalWeeks).forEach(function (w) { allWeeks.push(w); });
    });
    if (allWeeks.indexOf(cur) >= 0) return cur;

    var nx = nextSession(name);
    if (nx && nx.weekNo) return U.clamp(nx.weekNo, 1, s.totalWeeks);

    return allWeeks.length ? Math.min.apply(null, allWeeks) : cur;
  }

  /** 加作业时默认的截止时间：下次上课那天晚上 22:00（比"随便挑一天"贴近真实） */
  function nextDueGuess(courseOrName) {
    var nx = nextSession(courseOrName);
    return nx ? nx.date : U.addDays(U.today(), 3);
  }

  /** 课程编辑器里的一段信息：出勤统计 + 下次上课 + 快捷加作业 */
  function courseInfoHTML(course) {
    var st = sessionStats(course);
    var nx = nextSession(course);
    var parts = [];
    if (st.total) {
      parts.push('本学期共 <b>' + st.total + '</b> 次课' +
        (st.done ? '，已上 ' + st.done + ' 次' : '') +
        '，还剩 <b>' + st.left + '</b> 次');
    }
    if (nx) {
      var d = U.dateKey(nx.date) === U.dateKey(U.today()) ? '今天' : U.fmtMD(nx.date);
      parts.push('下次：<b>' + d + ' 周' + '一二三四五六日'[(nx.date.getDay() === 0 ? 6 : nx.date.getDay() - 1)] +
        ' 第' + nx.course.startPeriod + '节</b>');
    }
    if (!parts.length) return '';
    return '<div class="courseinfo" data-course-info>' +
      '<div class="courseinfo__row">' + parts.join(' · ') + '</div>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-add-hw>+ 给这门课加作业</button>' +
      '</div>';
  }

  function freeSlots(date) {
    var periods = Store.periods();
    if (!periods.length || date < U.today()) return [];
    var from = U.timeToMin(periods[0].start);
    var end = U.timeToMin(periods[periods.length - 1].end);
    if (U.dateKey(date) === U.dateKey(U.today())) {
      var now = new Date();
      from = Math.max(from, now.getHours() * 60 + now.getMinutes() + 1);
    }
    var occupied = dayTimeline(date).map(function (item) {
      return [U.timeToMin(U.fmtHM(item.start)), U.timeToMin(U.fmtHM(item.end))];
    }).concat(Events.on(date).map(function (event) {
      var start = U.timeToMin(event.start);
      var finish = U.timeToMin(event.end);
      return [start, finish > start ? finish : start + 60];
    })).sort(function (a, b) { return a[0] - b[0]; });
    var slots = [];
    occupied.forEach(function (interval) {
      if (interval[1] <= from || interval[0] >= end) return;
      if (interval[0] - from >= 30) slots.push([from, interval[0]]);
      from = Math.max(from, interval[1]);
    });
    if (end - from >= 30) slots.push([from, end]);
    return slots;
  }

  function renderWeekPlan(panel, monday, tasks, revealDay) {
    var today = U.dateKey(U.today());
    var dates = Array.from({ length: 7 }, function (_, index) { return U.addDays(monday, index); });
    var keys = dates.map(U.dateKey);
    var selected = keys.indexOf(selectedPlanningDay);
    if (selected < 0) selected = Math.max(0, keys.indexOf(today));
    var byDate = {};
    tasks.forEach(function (task) {
      var key = U.dateKey(U.parseDateTime(task.due));
      (byDate[key] = byDate[key] || []).push(task);
    });
    panel.innerHTML = '<div class="week-plan__heading"><h2 class="week-plan__title">一周安排</h2>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-add-task-here>+ 待办</button></div>' +
      '<div class="week-plan__days" role="group" aria-label="选择日期">' +
      dates.map(function (date, index) {
        var count = (byDate[keys[index]] || []).length;
        return '<button type="button" data-plan-date="' + index + '"' +
          (keys[index] === today ? ' aria-current="date"' : '') + ' aria-label="' +
          U.DAY_NAMES[index] + ' ' + U.fmtMD(date) + (count ? '，' + count + ' 项待交' : '') + '">' +
          '<span>' + (keys[index] === today ? '今天' : U.DAY_NAMES[index]) + '</span><b>' + date.getDate() + '</b>' +
          (count ? '<i aria-hidden="true"></i>' : '') + '</button>';
      }).join('') + '</div><div data-plan-details></div>';
    var days = panel.querySelector('.week-plan__days');
    var buttons = Array.from(days.querySelectorAll('[data-plan-date]'));
    var details = panel.querySelector('[data-plan-details]');

    function showDay(index) {
      selected = index;
      var date = dates[selected];
      selectedPlanningDay = keys[selected];
      buttons.forEach(function (button, i) { button.setAttribute('aria-pressed', String(i === selected)); });
      var due = byDate[selectedPlanningDay] || [];
      details.innerHTML = '<section class="week-plan__block week-plan__block--due"><h3>当天截止</h3>' +
        (due.length ? '<ul class="week-plan__tasks">' + due.map(function (task) {
          return '<li><button type="button" data-plan-task="' + U.esc(task.id) + '">' +
            '<time>' + U.fmtHM(U.parseDateTime(task.due)) + '</time><span>' + U.esc(task.title) +
            '</span></button></li>';
        }).join('') + '</ul>' : '<p class="dim">没有待交任务</p>') + '</section>';
      if (selectedPlanningDay < today) return;
      var slots = freeSlots(date);
      details.insertAdjacentHTML('beforeend', '<section class="week-plan__block week-plan__block--free"><h3>可安排时间</h3>' +
        (slots.length ? '<div class="week-plan__slots">' + slots.map(function (slot) {
          var start = U.minToTime(slot[0]), end = U.minToTime(slot[1]);
          return '<button type="button" class="btn btn--ghost btn--sm" data-plan-slot="' + start +
            '" data-end="' + end + '" aria-label="安排活动 ' + start + ' 到 ' + end + '">' +
            start + '–' + end + ' <span aria-hidden="true">+</span></button>';
        }).join('') + '</div>' : '<p class="dim">没有 30 分钟以上的空档</p>') + '</section>');
    }

    days.addEventListener('click', function (event) {
      var button = event.target.closest('[data-plan-date]');
      if (button) {
        showDay(Number(button.dataset.planDate));
        revealDay(selected + 1);
      }
    });
    details.addEventListener('click', function (event) {
      var taskButton = event.target.closest('[data-plan-task]');
      var slotButton = event.target.closest('[data-plan-slot]');
      if (taskButton) {
        var task = Store.taskById(taskButton.dataset.planTask);
        if (task) Tasks.openEditor(task);
      }
      if (slotButton) Events.openEditor(null, {
        date: keys[selected], start: slotButton.dataset.planSlot, end: slotButton.dataset.end
      });
    });
    showDay(selected);
  }

  function revealGridDay(host, day) {
    var box = host.querySelector('.wgrid__scroll');
    if (!box || box.scrollWidth <= box.clientWidth + 8) return;
    var col = box.querySelector('.wgrid__day[data-day="' + day + '"]');
    if (col) box.scrollLeft = Math.max(0, col.offsetLeft - 24);
  }

  function renderGrid(host, weekNo) {
    var s = Store.settings();
    var mon = U.mondayOfWeek(weekNo, s.semesterStart);
    var periods = Store.periods();
    var days = s.showWeekend ? 7 : 5;
    var todayKey = U.dateKey(U.today());
    var hints = taskHints(weekNo);
    var outOfHours = [];      // 作息之外的活动（画不进格子，课表下面单列）

    var head = '<div class="wgrid__corner"><span>节次</span></div>';
    for (var d = 1; d <= days; d++) {
      var date = U.addDays(mon, d - 1);
      var isToday = U.dateKey(date) === todayKey;
      var dueN = dueCountOn(date);
      head += '<div class="wgrid__dayhead' + (isToday ? ' is-today' : '') + '" data-day="' + d + '">' +
        '<b>' + U.DAY_NAMES[d - 1] + '</b>' +
        '<span>' + (date.getMonth() + 1) + '/' + date.getDate() + '</span>' +
        (dueN ? '<span class="wgrid__due" title="' + dueN + ' 项截止"><i class="wgrid__duedot" aria-hidden="true"></i>' + dueN + '</span>' : '') +
        '</div>';
    }

    var times = '<div class="wgrid__times">';
    periods.forEach(function (p) {
      times += '<div class="wgrid__ptime" style="height:' + PERIOD_H + 'px">' +
        '<b>' + p.index + '</b><span>' + p.start + '</span><span class="dim">' + p.end + '</span></div>';
    });
    times += '</div>';

    var cols = '';
    for (var dd = 1; dd <= days; dd++) {
      var date2 = U.addDays(mon, dd - 1);
      var isToday2 = U.dateKey(date2) === todayKey;
      var slots = '';
      for (var p2 = 0; p2 < periods.length; p2++) {
        slots += '<div class="wgrid__slot" style="height:' + PERIOD_H + 'px" data-day="' + dd +
          '" data-period="' + (p2 + 1) + '"></div>';
      }

      var list = Store.coursesOn(date2);
      var lanes = assignLanes(list);
      var blocks = list.map(function (c) {
        var lane = lanes[c.id];
        var top = (c.startPeriod - 1) * PERIOD_H;
        var h = c.span * PERIOD_H - 6;
        var w = 100 / lane.total;
        var own = hints[c.day + '|' + c.startPeriod] || [];
        var hintHTML = own.map(function (t) {
          var dueK = U.dateKey(U.parseDateTime(t.due) || t.due);
          var label = dueK === U.dateKey(date2) ? '今天截止' :
            (dueK === U.dateKey(U.addDays(date2, 1)) ? '明天截止' : U.fmtMD(U.parseDateTime(t.due)) + '截止');
          return '<span class="wblock__task" data-open-task="' + U.esc(t.id) + '" title="' + U.esc(t.title) + '">' +
            '<i class="wblock__taskdot" aria-hidden="true"></i>' + U.esc(label) + '</span>';
        }).join('');
        return '<div class="wblock" data-id="' + U.esc(c.id) + '" title="' + U.esc(c.name) + '"' +
          ' style="top:' + (top + 3) + 'px;height:' + h + 'px;left:calc(' + (lane.index * w) + '% + 3px);width:calc(' + w + '% - 5px);' +
          '--c:' + c.color + '">' +
          '<b class="wblock__name">' + U.esc(c.name) + '</b>' +
          (c.location ? '<span class="wblock__loc">@ ' + U.esc(c.location) + '</span>' : '') +
          (c.span > 1 ? '<span class="wblock__meta">' + U.esc(courseWeekLabel(c)) + '</span>' : '') +
          hintHTML +
          '</div>';
      }).join('');

      /* 活动：按**真实时间**换算成格子位置（讲座 19:30 这种跟节次本来就不重合，
         所以只在"重叠到的那几节"里画，虚线样式区分开）。
         完全落在作息之外的（比如 22:00 之后）不能画进格子，收集起来在课表下面单列。 */
      var evBlocks = '';
      Events.on(date2).forEach(function (e) {
        var r = Events.periodRange(e);
        if (!r) { outOfHours.push({ event: e, date: date2 }); return; }
        var overlapCourse = list.some(function (c) {
          var a1 = c.startPeriod, a2 = c.startPeriod + c.span - 1;
          return !(r.startPeriod + r.span - 1 < a1 || a2 < r.startPeriod);
        });
        var evTop = (r.startPeriod - 1) * PERIOD_H;
        var evH = r.span * PERIOD_H - 6;
        evBlocks += '<div class="wblock wblock--event" data-event="' + U.esc(e.id) + '" title="' +
          U.esc(e.title + ' ' + Events.timeText(e)) + '"' +
          ' style="top:' + (evTop + 3) + 'px;height:' + evH + 'px;' +
          'left:' + (overlapCourse ? 'calc(50% + 2px)' : '3px') + ';' +
          'width:' + (overlapCourse ? 'calc(50% - 5px)' : 'calc(100% - 5px)') + ';--c:' + e.color + '">' +
          '<b class="wblock__name">' + U.esc(e.title) + '</b>' +
          '<span class="wblock__loc">' + Events.timeText(e) + '</span>' +
          (e.location ? '<span class="wblock__meta">@ ' + U.esc(e.location) + '</span>' : '') +
          '</div>';
      });

      cols += '<div class="wgrid__day' + (isToday2 ? ' is-today' : '') + '" data-day="' + dd + '"' +
        ' style="height:' + (periods.length * PERIOD_H) + 'px">' + slots + blocks + evBlocks + '</div>';
    }

    var empty = Store.get().courses.length === 0;

    /* 课表下面直接给出这一周的任务清单：
       手机一屏只看得到 3 天，光靠格子里的标记看不全一周的安排。 */
    var wt = weekTasks(weekNo).filter(function (t) { return U.parseDateTime(t.due); })
      .sort(function (a, b) { return U.parseDateTime(a.due) - U.parseDateTime(b.due); });
    var weekTaskHTML = '<section class="panel weektasks"><div class="panel__head">' +
      '<h3>本周待交</h3></div>' +
      (wt.length ? '<ul class="wtlist">' + wt.map(function (t) {
        var due = U.parseDateTime(t.due);
        var c = Store.courseById(t.courseId);
        var cd = U.countdown(t.due, new Date());
        var isPast = cd.level === 'over';
        return '<li class="wt" data-open-task="' + U.esc(t.id) + '">' +
          '<button type="button" class="wt__check" data-toggle-task="' + U.esc(t.id) + '" aria-label="完成"></button>' +
          '<div class="wt__main"><b>' + U.esc(t.title) + '</b>' +
          '<span>' + U.fmtMD(due) + ' ' + U.DAY_NAMES[(due.getDay() + 6) % 7] + ' ' + U.fmtHM(due) +
          (c ? ' · ' + U.esc(c.name) : '') + '</span></div>' +
          '<span class="wt__due' + (isPast ? ' is-over' : '') + '">' + U.esc(cd.text) + '</span></li>';
      }).join('') + '</ul>' : '<div class="empty-hint">这一周没有带截止时间的未完成任务。</div>') +
      '</section>';

    /* 作息之外的活动：画不进格子（比如 22:00 之后、早上 7 点前），
       但也不能装作没有 —— 单列出来，点一下照样能改。 */
    var oohHTML = '';
    if (outOfHours.length) {
      oohHTML = '<section class="panel oohpanel"><div class="panel__head"><h3>作息之外的活动</h3>' +
        '<span class="dim">不在上课节次里，所以画不进格子</span></div><ul class="oohlist">' +
        outOfHours.map(function (o) {
          return '<li data-event="' + U.esc(o.event.id) + '">' +
            '<b>' + U.DAY_NAMES[(o.date.getDay() + 6) % 7] + '</b>' +
            '<span>' + U.esc(o.event.title) + '</span>' +
            '<em>' + Events.timeText(o.event) +
            (o.event.location ? ' · ' + U.esc(o.event.location) : '') + '</em></li>';
        }).join('') + '</ul></section>';
    }

    host.innerHTML =
      '<section class="panel week-plan" data-week-plan></section>' +
      '<h2 class="schedule-grid-title">周课表</h2>' +
      '<div class="wgrid__scroll">' +
      '<div class="wgrid' + (days === 5 ? ' wgrid--5' : '') + '" style="--ph:' + PERIOD_H + 'px">' +
      '<div class="wgrid__head">' + head + '</div>' +
      '<div class="wgrid__body">' + times + cols + '</div>' +
      '</div></div>' +
      (empty ? '<div class="empty-hint">还没有课程。点任意空白格，或右上角「+ 添加课程」开始排课。</div>' : '') +
      weekTaskHTML +
      oohHTML;

    var plan = host.querySelector('[data-week-plan]');
    if (plan) renderWeekPlan(plan, mon, wt, function (day) { revealGridDay(host, day); });

    /* 点活动块 / 列表项 → 打开活动编辑器 */
    host.querySelectorAll('[data-event]').forEach(function (el) {
      el.addEventListener('click', function (ev) {
        ev.stopPropagation();
        Events.openEditor(Events.byId(el.dataset.event));
      });
    });

    host.querySelectorAll('.wgrid__slot').forEach(function (el) {
      el.addEventListener('click', function () {
        openEditor(null, { day: +el.dataset.day, startPeriod: +el.dataset.period, weekNo: weekNo });
      });
    });

    /* 窄屏只显示几列，保存活动或任务后仍定位到选中的日期。 */
    if (plan) {
      setTimeout(function () {
        var activeDay = plan.querySelector('[data-plan-date][aria-pressed="true"]');
        if (activeDay) revealGridDay(host, Number(activeDay.dataset.planDate) + 1);
      }, 0);
    }
    host.querySelectorAll('.wblock').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.stopPropagation();
        /* 点到课程块里的截止提醒 → 打开那个任务，而不是课程 */
        var tk = e.target.closest ? e.target.closest('[data-open-task]') : null;
        if (tk) { Tasks.openEditor(Store.taskById(tk.dataset.openTask)); return; }
        var c = Store.courseById(el.dataset.id);
        if (c) openEditor(c);
      });
    });

    bindWeekTasks(host, weekNo);
  }

  /** 本周任务清单上的交互：勾选完成 / 打开编辑 / 就地加一个 */
  function bindWeekTasks(host, weekNo) {
    host.onclick = function (e) {
      var tg = e.target.closest ? e.target.closest('[data-toggle-task]') : null;
      if (tg) {
        e.stopPropagation();
        Tasks.toggle(tg.dataset.toggleTask);
        renderGrid(host, weekNo);      // 勾完立刻从清单里消失
        return;
      }
      var ot = e.target.closest ? e.target.closest('.wt[data-open-task]') : null;
      if (ot) { Tasks.openEditor(Store.taskById(ot.dataset.openTask)); return; }
      if (e.target.closest && e.target.closest('[data-add-task-here]')) {
        Tasks.openEditor(null, { due: selectedPlanningDay + 'T22:00' });
      }
    };
  }

  /**
   * 同一天内重叠课程分列显示。
   * @returns {Object} id -> {index, total}
   */
  function assignLanes(list) {
    var laneEnds = []; // 每个 lane 最后占用的节次
    var res = {};
    list.slice().sort(function (a, b) { return a.startPeriod - b.startPeriod || b.span - a.span; })
      .forEach(function (c) {
        var end = c.startPeriod + c.span - 1;
        var lane = -1;
        for (var i = 0; i < laneEnds.length; i++) {
          if (laneEnds[i] < c.startPeriod) { lane = i; break; }
        }
        if (lane < 0) { lane = laneEnds.length; laneEnds.push(0); }
        laneEnds[lane] = end;
        res[c.id] = { index: lane, total: 1 };
      });
    var total = Math.max(1, laneEnds.length);
    Object.keys(res).forEach(function (k) { res[k].total = total; });
    return res;
  }

  /* ---------- 编辑器 ---------- */

  /**
   * @param {Object|null} course 要编辑的课程（null = 新建）
   * @param {Object} [preset] 预填 {day, startPeriod, weekNo}
   * @param {Object} [opts] {onSave:fn, noDelete:bool, title:string}
   *        传了 onSave 时只回调、不写库（导入预览里改课程用）
   */
  function openEditor(course, preset, opts) {
    opts = opts || {};
    var isNew = !course;
    var s = Store.settings();
    var curWeek = Store.currentWeek();
    var periodsCount = Store.periods().length;
    var c = course ? U.clone(course) : {
      name: '', teacher: '', location: '',
      color: Store.PALETTE[Store.get().courses.length % Store.PALETTE.length],
      day: (preset && preset.day) || 1,
      startPeriod: (preset && preset.startPeriod) || 1,
      span: 2,
      weekExpr: (preset && preset.weekNo)
        ? String(U.clamp(preset.weekNo, 1, s.totalWeeks)) + '-' + s.totalWeeks
        : '1-' + s.totalWeeks,
      note: ''
    };

    var dayOptions = U.DAY_NAMES.map(function (n, i) { return { value: i + 1, label: n }; });
    var spanOptions = [];
    for (var i = 1; i <= 6; i++) spanOptions.push({ value: i, label: i + ' 节连上' });

    var fields = [
      { name: 'name', label: '课程名称', type: 'text', value: c.name, required: true, placeholder: '如 数据结构与算法', wide: true },
      { name: 'teacher', label: '任课老师', type: 'text', value: c.teacher, placeholder: '选填' },
      { name: 'location', label: '上课地点', type: 'text', value: c.location, placeholder: '如 计算机楼 402' },
      { name: 'day', label: '星期', type: 'day', value: c.day, wide: true },
      { name: 'startPeriod', label: '开始节次', type: 'number', value: c.startPeriod, min: 1, max: periodsCount },
      { name: 'span', label: '连续节数', type: 'select', value: c.span, options: spanOptions },
      { name: 'weekExpr', label: '上课周次', type: 'weeks', value: c.weekExpr, wide: true },
      { name: 'color', label: '颜色标记', type: 'color', value: c.color, wide: true },
      { name: 'note', label: '备注', type: 'textarea', value: c.note, rows: 2, wide: true, placeholder: '考试形式、作业要求等' }
    ];

    var modal = Modal.open({
      title: opts.title || (isNew ? '添加课程' : '编辑课程'),
      wide: true,
      fields: fields,
      html: '<div class="conflict-box" data-conflict></div>' + (isNew ? '' : courseInfoHTML(c)),
      buttons: [
        (!isNew && !opts.noDelete) ? { label: '删除', className: 'btn--danger-ghost', close: false, onClick: function () { confirmDelete(c); } } : null,
        /* 「+ 给这门课加作业」放在顶部信息条里（和"还剩 N 次课"挨着更自然），这里就不再放一个了 */
        { label: '取消', className: 'btn--ghost' },
        { label: opts.onSave ? '确定' : '保存', className: 'btn--primary', close: false, onClick: function (v) { return save(v); } }
      ].filter(Boolean)
    });

    /* 已经存在的课程才显示统计（新建时还没名字）。
       挪到表单最上面：放在底部会被滚动区挡在外面，打开时看不见。 */
    if (!isNew) {
      var statBox = modal.root.querySelector('[data-course-info]');
      if (statBox) {
        var body0 = modal.root.querySelector('.modal__body');
        if (body0 && body0.firstChild) body0.insertBefore(statBox, body0.firstChild);
        statBox.addEventListener('click', function (e) {
          if (e.target.closest('[data-add-hw]')) addHomework(c);
        });
      }
    }

    /** 保存前先存下当前值，加作业时能带上最新的课程信息 */
    function currentCourse() {
      try {
        var v = collect(modal.values());
        var merged = U.clone(c);
        Object.keys(v).forEach(function (k) { merged[k] = v[k]; });
        return merged;
      } catch (e) { return c; }
    }

    function addHomework(courseRow) {
      var row = currentCourse();
      Tasks.openEditor(null, {
        courseId: courseRow.id,
        title: row.name ? row.name + ' ' : '',
        due: U.fmtYMD(nextDueGuess(row)) + 'T22:00'
      });
    }

    var conflictBox = modal.root.querySelector('[data-conflict]');

    function collect(v) {
      return {
        id: c.id,
        name: String(v.name || '').trim(),
        teacher: String(v.teacher || '').trim(),
        location: String(v.location || '').trim(),
        color: v.color || Store.PALETTE[0],
        day: +v.day,
        startPeriod: +v.startPeriod,
        span: +v.span,
        weekExpr: String(v.weekExpr || '').trim(),
        note: String(v.note || '').trim()
      };
    }

    function check() {
      var v = collect(modal.values());
      if (!v.name) { conflictBox.innerHTML = ''; return null; }
      var conflicts = Store.findConflicts(v, course ? course.id : null);
      var weeks = U.parseWeeks(v.weekExpr, s.totalWeeks);
      var msgs = [];
      if (!weeks.length) msgs.push('<div class="conflict-box__warn">⚠ 周次表达式没有匹配到任何周次，这节课不会出现在课表里。</div>');
      if (v.startPeriod + v.span - 1 > periodsCount) {
        msgs.push('<div class="conflict-box__warn">⚠ 结束节次（第 ' + (v.startPeriod + v.span - 1) +
          ' 节）超出了一天的节次范围（共 ' + periodsCount + ' 节）。</div>');
      }
      if (conflicts.length) {
        msgs.push('<div class="conflict-box__warn">⚠ 与以下课程时间重叠：' +
          conflicts.map(function (x) { return U.esc(x.name); }).join('、') + '</div>');
      }
      /* 周六/周日但课表不显示周末 —— 这门课会彻底看不见，必须提醒 */
      if (v.day > 5 && !Store.settings().showWeekend) {
        msgs.push('<div class="conflict-box__warn">⚠ 课表当前设置是<b>不显示周六周日</b>，' +
          '这门课保存后不会出现在课表上。' +
          '<button type="button" class="btn btn--primary btn--sm" data-enable-weekend style="margin-left:6px">' +
          '改成显示周末</button></div>');
      }
      conflictBox.innerHTML = msgs.join('');
      return { v: v, conflicts: conflicts, weeks: weeks };
    }

    /* 「改成显示周末」按钮：就地打开周末显示，并刷新这一页 */
    modal.root.addEventListener('click', function (e) {
      if (!e.target.closest || !e.target.closest('[data-enable-weekend]')) return;
      Store.update(function (st) { st.settings.showWeekend = true; }, 'settings:weekend');
      Toast.show('已改成显示周末', 'ok');
      check();
      App.render();          // 课表要重新渲染才会出现周末两列
    });

    modal.root.addEventListener('change', check);
    modal.root.addEventListener('input', U.debounce(check, 200));
    /* 打开时就检查一次：已有课程进去能立刻看到"周次无效/节次越界/时间重叠/
       周末不显示"这些提示，而不是等你动了某个字段才出现 */
    check();

    function save(v) {
      var r = check();
      if (!r) { Toast.show('请填写课程名称', 'error'); return false; }
      if (!r.v.name) { Toast.show('请填写课程名称', 'error'); return false; }
      /* 只在真正点保存时提示一次。check() 还会在渲染和输入时被调用，
         在那里弹 toast 会一次冒出好几个（实测弹 3 个），很吵。 */
      if (!r.weeks.length) {
        Toast.show('周次表达式无效，请检查（例如 1-16、1-16单、全学期）', 'error');
        return false;
      }
      var finish = function () {
        var rec = Store.normalize({ courses: [r.v] }).courses[0];
        if (opts.onSave) {           // 只回调，交给调用方处理（导入预览）
          opts.onSave(rec);
          modal.close(true);
          return;
        }
        if (isNew) {
          Store.update(function (st) { st.courses.push(rec); }, 'course:add');
          Toast.show('已添加「' + r.v.name + '」', 'ok');
        } else {
          Store.update(function (st) {
            for (var k = 0; k < st.courses.length; k++) {
              if (st.courses[k].id === course.id) { st.courses[k] = rec; break; }
            }
          }, 'course:edit');
          Toast.show('已保存', 'ok');
        }
        modal.close(true);
      };
      if (r.conflicts.length && !opts.skipConflictCheck) {
        Modal.confirm({
          title: '时间冲突',
          message: '该课程与「' + r.conflicts.map(function (x) { return x.name; }).join('、') + '」在上课时间上重叠。',
          detail: '仍然保存吗？',
          okText: '仍然保存', danger: true
        }).then(function (ok) { if (ok) finish(); });
        return false;
      }
      finish();
      return false;
    }

    function confirmDelete() {
      Modal.confirm({
        title: '删除课程',
        message: '确定删除「' + c.name + '」吗？',
        detail: '关联到该课程的待办不会被删除，但会失去课程标签。',
        okText: '删除', danger: true
      }).then(function (ok) {
        if (!ok) return;
        Store.update(function (st) {
          st.courses = st.courses.filter(function (x) { return x.id !== course.id; });
        }, 'course:del');
        Toast.show('已删除', 'ok');
        modal.close(true);
      });
    }

    return modal;
  }

  /* ---------- 列表（设置页 / 管理用） ---------- */

  function renderList(host) {
    var courses = Store.get().courses.slice().sort(function (a, b) {
      return a.day - b.day || a.startPeriod - b.startPeriod;
    });
    if (!courses.length) {
      host.innerHTML = '<div class="empty-hint">暂无课程</div>';
      return;
    }
    host.innerHTML = '<div class="courselist">' + courses.map(function (c) {
      return '<button type="button" class="courselist__item" data-id="' + U.esc(c.id) + '">' +
        '<span class="dot" style="--c:' + c.color + '"></span>' +
        '<span class="courselist__name">' + U.esc(c.name) + '</span>' +
        '<span class="courselist__meta">' + U.DAY_NAMES[c.day - 1] + ' 第' + c.startPeriod +
        '-' + (c.startPeriod + c.span - 1) + '节 · ' + U.esc(courseWeekLabel(c)) + '</span>' +
        '</button>';
    }).join('') + '</div>';

    host.querySelectorAll('.courselist__item').forEach(function (el) {
      el.addEventListener('click', function () {
        var c = Store.courseById(el.dataset.id);
        if (c) openEditor(c);
      });
    });
  }

  /**
   * 某天的课程时间轴（今日视图 / 周视图用）
   */
  function dayTimeline(date) {
    var list = Store.coursesOn(date);
    var now = new Date();
    return list.map(function (c) {
      var r = Store.courseTimeRange(c, date);
      return {
        course: c,
        start: r.start,
        end: r.end,
        state: now > r.end ? 'past' : (now >= r.start ? 'now' : 'future')
      };
    });
  }

  return {
    PERIOD_H: PERIOD_H,
    courseWeekLabel: courseWeekLabel,
    renderGrid: renderGrid,
    weekTasks: weekTasks,
    sessionsOf: sessionsOf,
    sessionStats: sessionStats,
    nextSession: nextSession,
    weekShowingCourse: weekShowingCourse,
    taskHints: taskHints,
    dueCountOn: dueCountOn,
    renderList: renderList,
    openEditor: openEditor,
    dayTimeline: dayTimeline
  };
})();
