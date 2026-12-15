/* ==========================================================================
 * TimeMate · review.js
 * 每日总结与反思（独立页面，导航第 5 项）
 *
 * 方法：日 YWT + 六维自评
 *   ① YWT（やったこと・わかったこと・次にやること）：日本能率協会把它定义成
 *      「日常反省」用的框架 —— 三格、两分钟，第三格天然是一个动作。
 *      KPT（团队复盘）、AAR（单次行动）、复盘四步法（项目节点）都更适合「事件」，
 *      每天写会累到放弃。这里**故意不写网址** —— 项目自检要求源码里不出现外部地址，
 *      注释会被内联进单文件产物，写进去会让"离线可用"那条检查失败。
 *   ② 光靠文字，一个月后仍然"对自己没数" —— 所以再加六维自评（1~5，点一下就选）：
 *      精力 / 专注 / 情绪 / 作息 / 身体 / 推进感。分数能累积成趋势，
 *      这才是"对自己有一个全面一点的认识"。
 *
 * 「结合」体现在两处：第一格自动带出那天的事实；第三格一键变成第二天的任务。
 *
 * 数据：state.reviews = { "2026-10-13": {
 *   did, learned, next, taskId, at,
 *   win, drain, drainMin,                                     // 详细：最值得的一件事 / 时间黑洞
 *   ratings: { energy, focus, mood, sleep, body, progress }   // 0 = 没评，1~5
 * } }
 * 一天一条（同一天再写就是覆盖），随备份一起导出/导入。
 * ========================================================================== */
var Review = (function () {
  'use strict';

  var DIMS = [
    { key: 'energy', label: '精力', hint: '今天整体有没有劲' },
    { key: 'focus', label: '专注', hint: '能不能连续坐下来做事' },
    { key: 'mood', label: '情绪', hint: '心情稳不稳' },
    { key: 'sleep', label: '作息', hint: '睡得够不够、起得来吗' },
    { key: 'body', label: '身体', hint: '运动 / 有没有久坐' },
    { key: 'progress', label: '推进感', hint: '正事往前走了吗' }
  ];

  var pageDate = null;   // 页面上正在看/编辑的日期（默认今天）
  var searchQuery = '';  // 「所有总结」的搜索词
  var trendRange = 14;   // 趋势窗口：14 / 30 / 90 天
  var calMonth = null;   // 日历正在看哪个月（'YYYY-MM'，默认本月）

  /**
   * 统一成 'YYYY-MM-DD'。
   * ⚠️ 必须同时接受 Date 和字符串：页面上正在编辑的日期（pageDate）是字符串，
   * 而自测里传的是 Date —— 只处理 Date 的写法会让"在页面上保存"直接崩
   * （真实踩过：Uncaught TypeError: d.getFullYear is not a function）。
   */
  function keyOf(date) {
    if (!date) return U.fmtYMD(U.today());
    if (typeof date === 'string') {
      return /^\d{4}-\d{2}-\d{2}$/.test(date) ? date
        : U.fmtYMD(U.parseDateTime(date) || U.today());
    }
    return U.fmtYMD(date);
  }
  function dimKeys() { return DIMS.map(function (d) { return d.key; }); }

  /* ---------- 数据 ---------- */

  /** 某天的事实：不用手写，数据本来就有 */
  function facts(date) {
    var d;
    if (!date) d = U.today();
    else if (typeof date === 'string') d = U.parseDateTime(date) || U.today();
    else d = date;
    var st = Store.get();
    var k = keyOf(d);
    var timeline = Courses.dayTimeline(d);
    var done = st.tasks.filter(function (t) {
      return t.done && t.doneAt && keyOf(new Date(t.doneAt)) === k;
    });
    var counts = Tasks.counts();
    return {
      date: k,
      week: Store.currentWeek(),
      classes: timeline.length,
      timeline: timeline,
      events: Events.on(d).length,
      doneToday: done.length,
      doneList: done,
      open: counts.open,
      overdue: counts.overdue
    };
  }

  /** 一句话说清那天："3 节课 · 1 个活动 · 完成 2 项 · 还剩 5 项待办（1 项逾期）" */
  function factsLine(f) {
    return [
      f.classes ? f.classes + ' 节课' : '那天没课',
      (f.events ? f.events + ' 个活动' : ''),
      '完成 ' + f.doneToday + ' 项',
      '还剩 ' + f.open + ' 项待办' + (f.overdue ? '（' + f.overdue + ' 项逾期）' : '')
    ].filter(function (s) { return s !== ''; }).join(' · ');
  }

  /**
   * 连续写了几天：从今天往回数；今天还没写就从昨天起算。
   * （否则每天刚打开都显示 0 天，看着像断了，反而泄气。）
   */
  function streak(reviews, today) {
    var d = !today ? U.today()
      : (typeof today === 'string' ? (U.parseDateTime(today) || U.today()) : new Date(today.getTime()));
    var n = 0;
    if (!reviews[keyOf(d)]) d = U.addDays(d, -1);
    while (reviews[keyOf(d)]) { n++; d = U.addDays(d, -1); }
    return n;
  }

  function all() { return Store.reviews(); }
  function get(date) { return all()[keyOf(date)] || null; }

  /** 最近 n 天写过的（新的在前） */
  function recent(n) {
    var a = all();
    var keys = Object.keys(a).sort().reverse();
    return (n ? keys.slice(0, n) : keys).map(function (k) {
      return { date: k, rec: a[k] };
    });
  }

  /** 按月份分组（新的月份在前，月内新的日期在前）—— "一直以来"的记录看这个 */
  function byMonth() {
    var list = recent(0);            // 全部，不截断
    var out = [];
    var cur = null;
    list.forEach(function (it) {
      var m = it.date.slice(0, 7);
      if (!cur || cur.month !== m) {
        cur = { month: m, items: [] };
        out.push(cur);
      }
      cur.items.push(it);
    });
    return out;
  }

  /** 在总结里搜关键词（五个文字字段 + 日期），空词返回全部 */
  function search(q) {
    var s = String(q || '').trim().toLowerCase();
    var list = recent(0);
    if (!s) return list;
    return list.filter(function (it) {
      var r = it.rec;
      var hay = [it.date, r.did, r.learned, r.next, r.win, r.drain].join(' ').toLowerCase();
      return hay.indexOf(s) >= 0;
    });
  }

  /** 有记录的那些天里最长连续了多少天（"一直以来"的坚持度） */
  function longestStreak(reviews) {
    var keys = Object.keys(reviews).sort();
    var best = 0, run = 0, prev = null;
    keys.forEach(function (k) {
      var d = U.parseDateTime(k);
      if (!d) return;
      if (prev && Math.round((d - prev) / 86400000) === 1) run++;
      else run = 1;
      prev = d;
      if (run > best) best = run;
    });
    return best;
  }

  /** 全部时间的汇总（不只是最近 14 天） */
  function statsAll() {
    var a = all();
    var keys = Object.keys(a).sort();
    var out = {
      days: keys.length, longest: longestStreak(a),
      first: keys[0] || '', last: keys[keys.length - 1] || '',
      avg: emptyRatings(), rated: emptyRatings(), drainMin: 0, classes: 0, done: 0
    };
    keys.forEach(function (k) {
      var r = a[k];
      DIMS.forEach(function (d) {
        var v = (r.ratings && r.ratings[d.key]) || 0;
        if (v >= 1) { out.avg[d.key] += v; out.rated[d.key]++; }
      });
      out.drainMin += r.drainMin || 0;
    });
    DIMS.forEach(function (d) {
      var c = out.rated[d.key];
      out.avg[d.key] = c ? Math.round(out.avg[d.key] / c * 10) / 10 : 0;
    });
    return out;
  }

  /**
   * 某个月的日历数据：6 行 × 7 列小格（对齐周一）。
   * 有记录 = 上色（深浅按当天"推进感"1~5），没记录 = 空白格。
   * 这是"一直以来"最直观的一张图：一眼看出哪几段在坚持、哪几段断了。
   */
  function calendarMonth(ym, selDate) {
    var a = all();
    var base = /^\d{4}-\d{2}$/.test(String(ym || '')) ? String(ym) : keyOf().slice(0, 7);
    var parts = base.split('-');
    var y = +parts[0], m = +parts[1];
    var first = new Date(y, m - 1, 1);
    var gridStart = U.addDays(first, -(((first.getDay() + 6) % 7)));
    var todayK = keyOf();
    var selK = keyOf(selDate);          // 正在看/编辑的那天（点格子会跟着走）
    var today = U.today();
    var cells = [];
    for (var i = 0; i < 42; i++) {
      var d = U.addDays(gridStart, i);
      var k = keyOf(d);
      var rec = a[k];
      cells.push({
        date: k,
        day: d.getDate(),
        inMonth: d.getMonth() === m - 1,
        isToday: k === todayK,
        sel: k === selK,
        future: d > today,
        has: !!rec,
        score: (rec && rec.ratings && rec.ratings.progress) || 0
      });
    }
    var inMonth = cells.filter(function (c) { return c.inMonth; });
    var scored = inMonth.filter(function (c) { return c.score; });
    return {
      month: base,
      cells: cells,
      written: inMonth.filter(function (c) { return c.has; }).length,
      daysInMonth: inMonth.length,
      avg: scored.length
        ? Math.round(scored.reduce(function (n, c) { return n + c.score; }, 0) / scored.length * 10) / 10
        : 0
    };
  }

  function emptyRatings() {
    var r = {};
    DIMS.forEach(function (d) { r[d.key] = 0; });
    return r;
  }

  /** 保存某一天的总结（同一天再写就是覆盖；taskId 保留，免得重复建任务） */
  function save(fields, date) {
    var k = keyOf(date);
    var prev = all()[k] || {};
    var inRatings = (fields && fields.ratings) || {};
    var ratings = emptyRatings();
    DIMS.forEach(function (d) {
      var v = Math.round(Number(inRatings[d.key]) || 0);
      ratings[d.key] = (v >= 1 && v <= 5) ? v : 0;
    });
    var rec = {
      did: String((fields && fields.did) || '').slice(0, 2000),
      learned: String((fields && fields.learned) || '').slice(0, 2000),
      next: String((fields && fields.next) || '').slice(0, 200),
      win: String((fields && fields.win) || '').slice(0, 500),
      drain: String((fields && fields.drain) || '').slice(0, 500),
      drainMin: U.clamp(Math.round(Number(fields && fields.drainMin) || 0), 0, 1440),
      ratings: ratings,
      taskId: prev.taskId || null,
      at: Date.now()
    };
    Store.update(function (st) {
      if (!st.reviews) st.reviews = {};
      st.reviews[k] = rec;
    }, 'review:save');
    return rec;
  }

  /** 第三格 → 第二天的任务（"结合"的另一半） */
  function saveAsTask(date) {
    var k = keyOf(date);
    var rec = all()[k];
    if (!rec || !rec.next) return null;
    if (rec.taskId && Store.taskById(rec.taskId)) return rec.taskId;
    var base = U.parseDateTime(k) || U.today();
    var raw = {
      title: rec.next,
      due: U.fmtYMD(U.addDays(base, 1)) + ' 22:00',   // 第二天 22:00：晚上交作业前能看见
      priority: 2,
      repeat: 'none',
      note: '来自 ' + k + ' 的每日总结'
    };
    // 和任务编辑器走同一条规范化路径，字段不会和别处不一致
    var task = Store.normalize({ tasks: [raw] }).tasks[0];
    Store.update(function (st) {
      st.tasks.push(task);
      if (!st.reviews) st.reviews = {};
      var r = st.reviews[k] || {};
      r.taskId = task.id;
      st.reviews[k] = r;
    }, 'review:task');
    return task.id;
  }

  /**
   * 最近 n 天的趋势：只统计"写过的天"来算平均分。
   * 未评（0）不计入平均 —— 0 不是"最差"，是"没评"。
   */
  function trend(n) {
    n = n || 14;
    var days = [];
    for (var i = n - 1; i >= 0; i--) days.push(U.addDays(U.today(), -i));
    var a = all();
    var out = {
      days: [], written: 0,
      avg: emptyRatings(), rated: emptyRatings(),
      doneTotal: 0, classTotal: 0, drainMin: 0
    };
    days.forEach(function (d) {
      var k = keyOf(d);
      var rec = a[k];
      var f = facts(d);
      out.doneTotal += f.doneToday;
      out.classTotal += f.classes;
      if (rec) {
        out.written++;
        DIMS.forEach(function (dim) {
          var v = (rec.ratings && rec.ratings[dim.key]) || 0;
          if (v >= 1) { out.avg[dim.key] += v; out.rated[dim.key]++; }
        });
        out.drainMin += rec.drainMin || 0;
      }
      out.days.push({ date: k, rec: rec || null, done: f.doneToday, classes: f.classes });
    });
    DIMS.forEach(function (dim) {
      var c = out.rated[dim.key];
      out.avg[dim.key] = c ? Math.round(out.avg[dim.key] / c * 10) / 10 : 0;
    });
    return out;
  }

  /* ---------- 渲染 ---------- */

  function esc(s) { return U.esc(String(s == null ? '' : s)); }
  function body(s) { return esc(s).replace(/\n/g, '<br>'); }
  function stars(v) {
    var out = '';
    for (var i = 1; i <= 5; i++) out += (i <= v ? '●' : '○');
    return out;
  }

  function factsPanel(f) {
    var h = '<section class="panel"><div class="panel__head"><h3>那天的事实</h3>' +
      '<span class="dim">自动汇总，不用你写</span></div>' +
      '<p class="revpage__line">第 ' + f.week + ' 周 · ' + esc(factsLine(f)) + '</p>';

    if (f.timeline.length) {
      h += '<div class="revpage__sub">上了这些课</div><div class="revpage__tags">' +
        f.timeline.map(function (it) {
          return '<button type="button" class="revpage__tag" style="--c:' + it.course.color +
            '" data-open-course="' + U.esc(it.course.id) + '">' + esc(it.course.name) + '</button>';
        }).join('') + '</div>';
    } else {
      h += '<div class="revpage__sub dim">那天没有课</div>';
    }

    if (f.doneList.length) {
      h += '<div class="revpage__sub">完成了这些</div><ul class="revpage__done">' +
        f.doneList.map(function (t) {
          return '<li><button type="button" class="linklike" data-open-task="' + U.esc(t.id) + '">' +
            esc(t.title) + '</button></li>';
        }).join('') + '</ul>';
    } else {
      h += '<div class="revpage__sub dim">那天没有勾掉的任务</div>';
    }
    return h + '</section>';
  }

  function formPanel(rec, f) {
    var r = (rec && rec.ratings) || emptyRatings();
    return '<section class="panel revform"><div class="panel__head"><h3>' +
      (pageDate === keyOf() ? '今天的总结' : pageDate + ' 的总结') + '</h3>' +
      '<span class="dim">' + (rec ? '写过了，随时能改' : '三分钟写完') + '</span></div>' +

      '<div class="revform__fields">' +
      '<label class="field"><span class="field__label">1. 今天做了什么</span>' +
      '<textarea class="input input--area" rows="3" data-rev-did>' +
      esc(rec ? rec.did : factsLine(f)) + '</textarea></label>' +

      '<label class="field"><span class="field__label">2. 想明白了什么</span>' +
      '<textarea class="input input--area" rows="3" data-rev-learned ' +
      'placeholder="哪一步卡住了、为什么、下次怎么绕开">' +
      esc(rec ? rec.learned : '') + '</textarea></label>' +

      '<label class="field"><span class="field__label">3. 明天先做什么</span>' +
      '<input class="input" type="text" maxlength="200" data-rev-next ' +
      'placeholder="一句话。存下来之后可以一键变成任务" value="' + esc(rec ? rec.next : '') + '"></label>' +

      '<div class="revpage__two">' +
      '<label class="field"><span class="field__label">4. 今天最值得的一件事</span>' +
      '<input class="input" type="text" maxlength="200" data-rev-win ' +
      'placeholder="哪怕很小 —— 写下来才知道什么在起作用" value="' + esc(rec ? rec.win : '') + '"></label>' +
      '<label class="field"><span class="field__label">5. 最大的时间黑洞</span>' +
      '<input class="input" type="text" maxlength="200" data-rev-drain ' +
      'placeholder="刷手机 / 宿舍闲聊 / 反复切任务…" value="' + esc(rec ? rec.drain : '') + '"></label>' +
      '</div>' +
      '<label class="field field--inline"><span class="field__label">大概浪费了</span>' +
      '<input class="input input--inline" type="number" min="0" max="1440" step="10" data-rev-drainmin ' +
      'value="' + esc((rec && rec.drainMin) || '') + '"><span class="dim">分钟</span></label>' +
      '</div>' +

      '<div class="revform__rating-block">' +
      '<div class="revpage__sub">状态自评（1~5，点选后再次点击可取消）</div>' +
      '<div class="rates">' + DIMS.map(function (d) {
        return '<div class="rate"><span class="rate__label" title="' + esc(d.hint) + '">' + esc(d.label) + '</span>' +
          '<span class="rate__dots">' + [1, 2, 3, 4, 5].map(function (v) {
            return '<button type="button" class="rate__dot' + (r[d.key] === v ? ' is-on' : '') +
              '" data-rate="' + d.key + '" data-val="' + v + '">' + v + '</button>';
          }).join('') + '</span>' +
          '<span class="rate__val dim">' + (r[d.key] ? stars(r[d.key]) : '未评') + '</span></div>';
      }).join('') + '</div></div>' +

      '<div class="revpage__btns">' +
      '<button type="button" class="btn btn--primary btn--sm" data-rev-save>保存</button>' +
      (rec && rec.next && !(rec.taskId && Store.taskById(rec.taskId))
        ? '<button type="button" class="btn btn--ghost btn--sm" data-rev-task>' +
          '把「明天先做什么」存成任务</button>' : '') +
      (rec && rec.taskId && Store.taskById(rec.taskId) ? '<span class="tag">已存成任务</span>' : '') +
      '</div></section>';
  }

  function trendPanel(t) {
    var maxDone = t.days.reduce(function (n, d) { return Math.max(n, d.done); }, 1);
    var h = '<section class="panel"><div class="panel__head"><h3>最近 ' + t.days.length + ' 天</h3>' +
      '<span class="segmented segmented--mini">' + [14, 30, 90].map(function (n) {
        return '<button type="button" class="segmented__btn' + (n === trendRange ? ' is-on' : '') +
          '" data-rev-range="' + n + '">' + n + ' 天</button>';
      }).join('') + '</span></div>';

    h += '<div class="statgrid statgrid--4">' +
      '<div class="stat"><b>' + t.classTotal + '</b><span>节</span><em>上了多少课</em></div>' +
      '<div class="stat"><b>' + t.doneTotal + '</b><span>项</span><em>完成的任务</em></div>' +
      '<div class="stat"><b>' + t.written + '</b><span>天</span><em>写了总结</em></div>' +
      '<div class="stat"><b>' + (Math.round(t.drainMin / 6) / 10) + '</b><span>小时</span><em>记下的黑洞</em></div>' +
      '</div>';

    /* 每天完成任务的迷你柱：一眼看出哪天在动、哪天躺平 */
    h += '<div class="revbars">' + t.days.map(function (d) {
      var pct = Math.round(d.done / maxDone * 100);
      return '<span class="revbars__bar" title="' + d.date + '：完成 ' + d.done + ' 项、' + d.classes +
        ' 节课' + (d.rec ? '（写过总结）' : '') + '">' +
        '<i class="' + (d.rec ? 'is-written' : '') + '" style="height:' +
        (d.done ? Math.max(8, pct) : 3) + '%"></i></span>';
    }).join('') + '</div>' +
      '<div class="revbars__axis dim"><span>' + t.days[0].date.slice(5) + '</span>' +
      '<span>' + t.days[t.days.length - 1].date.slice(5) + '</span></div>';

    var rated = DIMS.filter(function (d) { return t.rated[d.key] > 0; });
    if (rated.length) {
      h += '<div class="revpage__sub">这些天的平均分（只算评过的天）</div><div class="avglist">' +
        rated.map(function (d) {
          var v = t.avg[d.key];
          return '<div class="avgrow"><span class="avgrow__label">' + esc(d.label) + '</span>' +
            '<span class="avgrow__track"><i style="width:' + Math.round(v / 5 * 100) + '%"></i></span>' +
            '<span class="avgrow__val">' + v.toFixed(1) +
            '<em class="dim">（' + t.rated[d.key] + ' 天）</em></span></div>';
        }).join('') + '</div>';
    } else {
      h += '<div class="empty-hint">还没有打过分。每次点几下，过两周就能看出自己的规律 —— ' +
        '哪天精力好、什么事最费你。</div>';
    }
    return h + '</section>';
  }

  /* ---------- 日历（小格，一眼看完整月） ---------- */

  function calPanel() {
    if (!calMonth) calMonth = keyOf().slice(0, 7);
    var cal = calendarMonth(calMonth, pageDate);
    var isThisMonth = cal.month === keyOf().slice(0, 7);
    var h = '<section class="panel"><div class="panel__head"><h3>日历</h3>' +
      '<span class="revcal__nav">' +
      '<button type="button" class="revcal__arrow" data-rev-month="-1" title="上个月">‹</button>' +
      '<b>' + cal.month.slice(0, 4) + ' 年 ' + (+cal.month.slice(5)) + ' 月</b>' +
      '<button type="button" class="revcal__arrow" data-rev-month="1" title="下个月">›</button>' +
      (isThisMonth ? '' : '<button type="button" class="btn btn--ghost btn--sm" data-rev-month="0">回到本月</button>') +
      '</span></div>' +
      '<p class="dim revcal__sum">这个月写了 <b>' + cal.written + '</b> / ' + cal.daysInMonth + ' 天' +
      (cal.avg ? ' · 平均推进感 <b>' + cal.avg.toFixed(1) + '</b>' : '') + '</p>' +
      '<div class="rcal">' +
      '<div class="rcal__dow">' + ['一', '二', '三', '四', '五', '六', '日'].map(function (d) {
        return '<span>' + d + '</span>';
      }).join('') + '</div>' +
      '<div class="rcal__grid">' + cal.cells.map(function (c) {
        /* 颜色深浅 = 推进感 1~5（没评但写了 = 最浅那一档） */
        var lv = c.has ? (c.score ? Math.min(4, Math.max(1, c.score - 1)) : 1) : 0;
        var cls = 'rcal__cell' + (c.inMonth ? '' : ' is-out') + (c.has ? ' is-on is-l' + lv : '') +
          (c.isToday ? ' is-today' : '') + (c.sel ? ' is-sel' : '') + (c.future ? ' is-future' : '');
        return '<button type="button" class="' + cls + '"' + (c.future ? ' disabled' : '') +
          ' data-rev-jump="' + c.date + '" title="' + c.date +
          (c.has ? (c.score ? ' · 推进感 ' + c.score : ' · 写了总结') : ' · 没写') + '">' +
          c.day + '</button>';
      }).join('') + '</div></div>' +
      '<p class="dim revcal__legend">颜色越深 = 那天推进感越好；<b>蓝框</b>是正在看的那天，' +
      '数字下面的小点是今天；点任意一天去看或补写。</p>' +
      '</section>';
    return h;
  }

  /** 一条记录的折叠内容（列表和搜索共用） */
  function revItem(it) {
    var r = it.rec;
    var rawHead = String(r.did || '').split('\n')[0];
    var head = rawHead.slice(0, 26);
    return '<details class="revhist__item"><summary><b data-rev-jump="' + it.date + '">' + it.date + '</b>' +
      '<span class="dim">' + (head ? esc(head) + (rawHead.length > 26 ? '…' : '') : '（没写第一格）') + '</span>' +
      (r.ratings && r.ratings.progress ? '<span class="revhist__score">推进 ' + r.ratings.progress + '</span>' : '') +
      '</summary>' +
      (r.did ? '<div class="revhist__row"><em>做了什么</em>' + body(r.did) + '</div>' : '') +
      (r.learned ? '<div class="revhist__row"><em>想明白了</em>' + body(r.learned) + '</div>' : '') +
      (r.next ? '<div class="revhist__row"><em>明天先做</em>' + body(r.next) + '</div>' : '') +
      (r.win ? '<div class="revhist__row"><em>最值得</em>' + body(r.win) + '</div>' : '') +
      (r.drain ? '<div class="revhist__row"><em>时间黑洞</em>' + body(r.drain) +
        (r.drainMin ? '（' + r.drainMin + ' 分钟）' : '') + '</div>' : '') +
      '<div class="revhist__rates">' + DIMS.map(function (d) {
        var v = (r.ratings && r.ratings[d.key]) || 0;
        return v ? '<span>' + esc(d.label) + ' ' + v + '</span>' : '';
      }).join('') + '</div>' +
      '</details>';
  }

  function recordsPanel() {
    var q = searchQuery;
    var list = search(q);
    var groups = [];
    var cur = null;
    list.forEach(function (it) {
      var m = it.date.slice(0, 7);
      if (!cur || cur.month !== m) { cur = { month: m, items: [] }; groups.push(cur); }
      cur.items.push(it);
    });
    var st = statsAll();
    /* 长期统计放在这一行里，不再单独占一块大卡片（要简洁） */
    var sum = st.days
      ? st.days + ' 天 · 最长连续 ' + st.longest + ' 天 · 累计黑洞 ' +
        (Math.round(st.drainMin / 6) / 10) + ' 小时' +
        (st.rated.progress ? ' · 平均推进感 ' + st.avg.progress.toFixed(1) : '')
      : '还没有记录';
    return '<details class="panel revall"><summary><h3>所有总结</h3>' +
      '<span class="dim">' + sum + '</span></summary>' +
      '<label class="field field--inline"><input class="input" type="search" data-rev-search ' +
      'placeholder="搜总结内容：卡住 / 图书馆 / 刷手机…" value="' + esc(q) + '"></label>' +
      '<p class="dim revall__count">' + (q ? '筛出 ' + list.length + ' 天' : '共 ' + st.days + ' 天') + '</p>' +
      (list.length
        ? groups.map(function (g) {
          return '<div class="revmonth"><div class="revmonth__head"><b>' + g.month + '</b>' +
            '<span class="dim">' + g.items.length + ' 天</span></div>' +
            g.items.map(revItem).join('') + '</div>';
        }).join('')
        : '<div class="empty-hint">' + (q ? '没有匹配「' + esc(q) + '」的记录' : '还没有记录') + '</div>') +
      '</details>';
  }

  function renderPage(host) {
    if (!pageDate) pageDate = keyOf();
    var rec = all()[pageDate] || null;
    var f = facts(pageDate);
    host.innerHTML = '<div class="revpage">' +
      '<div class="revpage-grid">' +
      '<div class="revpage__main">' + formPanel(rec, f) + recordsPanel() + '</div>' +
      '<div class="revpage__side">' + factsPanel(f) + calPanel() + trendPanel(trend(trendRange)) + '</div>' +
      '</div></div>';
    bind(host);
  }

  function bind(host) {
    // onclick / oninput 赋值而不是 addEventListener：视图会被反复渲染，避免监听器叠加
    host.oninput = function (e) {
      if (!e.target.closest('[data-rev-search]')) return;
      var el = e.target;
      searchQuery = el.value;
      var pos = el.selectionStart;
      renderPage(host);
      /* 重新渲染之后要把光标放回搜索框，否则打一个字就丢焦点 */
      var again = host.querySelector('[data-rev-search]');
      if (again) {
        again.focus();
        try { again.setSelectionRange(pos, pos); } catch (err) { /* 某些浏览器不支持就算了 */ }
      }
    };

    host.onclick = function (e) {
      var mo = e.target.closest('[data-rev-month]');
      if (mo) {
        var step = +mo.dataset.revMonth;
        if (step === 0) calMonth = keyOf().slice(0, 7);
        else {
          var p = calMonth.split('-');
          var d2 = new Date(+p[0], (+p[1]) - 1 + step, 1);
          calMonth = U.fmtYMD(d2).slice(0, 7);
        }
        renderPage(host);
        return;
      }

      var jump = e.target.closest('[data-rev-jump]');
      if (jump) {
        pageDate = jump.dataset.revJump;
        calMonth = pageDate.slice(0, 7);            // 日历跟着切到那个月，免得对不上
        renderPage(host);
        var form = host.querySelector('.revform');
        if (form && form.scrollIntoView) form.scrollIntoView({ block: 'start' });
        return;
      }
      var rng = e.target.closest('[data-rev-range]');
      if (rng) { trendRange = +rng.dataset.revRange; renderPage(host); return; }

      var day = e.target.closest('[data-rev-day]');
      if (day) { pageDate = day.dataset.revDay; renderPage(host); return; }
      /* 日历上的格子走 data-rev-jump，已经在上面的分支处理掉了 */

      var rate = e.target.closest('[data-rate]');
      if (rate) {
        var box = rate.closest('.rate');
        var cur = box.querySelector('.rate__dot.is-on');
        var same = cur && +cur.dataset.val === +rate.dataset.val;
        box.querySelectorAll('.rate__dot').forEach(function (b) { b.classList.remove('is-on'); });
        if (!same) rate.classList.add('is-on');      // 再点同一档 = 取消
        box.querySelector('.rate__val').textContent = same ? '未评' : stars(+rate.dataset.val);
        return;
      }

      if (e.target.closest('[data-rev-save]')) {
        var val = function (sel) {
          var el = host.querySelector(sel);
          return el ? el.value : '';
        };
        var ratings = {};
        host.querySelectorAll('[data-rate].is-on').forEach(function (b) {
          ratings[b.dataset.rate] = +b.dataset.val;
        });
        save({
          did: val('[data-rev-did]'),
          learned: val('[data-rev-learned]'),
          next: val('[data-rev-next]'),
          win: val('[data-rev-win]'),
          drain: val('[data-rev-drain]'),
          drainMin: val('[data-rev-drainmin]'),
          ratings: ratings
        }, pageDate);
        renderPage(host);
        Toast.show('已保存 ' + pageDate + ' 的总结', 'ok');
        return;
      }

      if (e.target.closest('[data-rev-task]')) {
        var id = saveAsTask(pageDate);
        renderPage(host);
        Toast.show(id ? '已加到第二天的任务里（22:00）' : '先写「明天先做什么」', id ? 'ok' : 'warn');
        return;
      }

      /* 复用今日页那套跳转：点课程 / 点任务直接打开编辑器 */
      var c = e.target.closest('[data-open-course]');
      if (c) { Courses.openEditor(Store.courseById(c.dataset.openCourse)); return; }
      var t = e.target.closest('[data-open-task]');
      if (t) { Tasks.openEditor(Store.taskById(t.dataset.openTask)); }
    };
  }

  /** 今日页上的一行入口（详细内容都在总结页，这里不重复放卡片） */
  function nudgeHTML() {
    var rec = get();
    var days = streak(all());
    if (rec) {
      var head = String(rec.next || rec.did || '').split('\n')[0].slice(0, 30).replace(/[。！!？?.]+$/, '');
      return '今天已经写过了' + (days > 1 ? '，连续 <b>' + days + '</b> 天' : '') +
        (head ? ' · ' + esc(head) : '') + '。';
    }
    return '还没写。三分钟：做了什么 / 想明白了什么 / 明天先做什么' +
      (days > 0 ? '（上次连续 ' + days + ' 天）' : '') + '。';
  }

  return {
    DIMS: DIMS,
    dimKeys: dimKeys,
    facts: facts,
    factsLine: factsLine,
    streak: streak,
    get: get,
    recent: recent,
    byMonth: byMonth,
    search: search,
    statsAll: statsAll,
    longestStreak: longestStreak,
    calendarMonth: calendarMonth,
    trend: trend,
    save: save,
    saveAsTask: saveAsTask,
    keyOf: keyOf,
    renderPage: renderPage,
    nudgeHTML: nudgeHTML
  };
})();
