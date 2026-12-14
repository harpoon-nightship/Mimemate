/* ==========================================================================
 * TimeMate · tasks.js
 * 待办：分组列表、DDL 倒计时、优先级、快捷添加（自然语言解析）
 * 依赖：utils.js / store.js / ui.js / courses.js
 * ========================================================================== */
var Tasks = (function () {
  'use strict';

  var PRIORITY = {
    1: { label: '低', cls: 'p1', mark: '' },
    2: { label: '中', cls: 'p2', mark: '!' },
    3: { label: '高', cls: 'p3', mark: '!!' }
  };

  /* ---------- 自然语言快速解析 ---------- */

  var WEEK_MAP = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7 };

  /**
   * 解析一行文本 -> {title, due:"YYYY-MM-DDTHH:mm", priority}
   * 支持：今天/明天/后天/大后天、周X/下周X、N天后、N月N日、M/D
   *       22:00 / 晚上8点 / 下午3点半 / 中午 / 早上8点
   *       !/!!/!!! 或 低/中/高优先级
   */
  /**
   * 中文数字小时 → 数字（"八"→8、"十"→10、"十一"→11、"二十三"→23）。
   * 手打任务时经常写"八点半""十一点"，不认的话整句都会被当成标题。
   */
  function cnHour(s) {
    var t = String(s == null ? '' : s).trim();
    if (/^\d{1,2}$/.test(t)) return +t;
    var CN = { '一': 1, '两': 2, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };
    if (!t || !/^[一二两三四五六七八九十]+$/.test(t)) return NaN;
    if (t === '十') return 10;
    var i = t.indexOf('十');
    if (i === 0) return 10 + (CN[t[1]] || 0);            // 十一 / 十二
    if (i === t.length - 1) return CN[t[0]] * 10;        // 二十 / 三十
    if (i > 0) return CN[t[0]] * 10 + (CN[t[i + 1]] || 0); // 二十三
    return CN[t] || NaN;
  }

  function parseQuick(text) {
    var raw = String(text || '').trim();
    var out = { title: raw, due: '', priority: 2, repeat: 'none' };
    if (!raw) return out;

    var work = ' ' + raw + ' ';
    var now = new Date();
    var matchedDate = null;
    var matchedTime = null;

    // 优先级
    var bangs = /(?:^|\s)(!{1,3})(?=\s|$)/.exec(work);
    if (bangs) {
      out.priority = U.clamp(bangs[1].length, 1, 3);
      work = work.replace(bangs[0], ' ');
    } else if (/紧急|高优先/.test(work)) {
      out.priority = 3;
      work = work.replace(/紧急|高优先[级]?/, ' ');
    } else if (/低优先/.test(work)) {
      out.priority = 1;
      work = work.replace(/低优先[级]?/, ' ');
    }

    // 时间
    /* 「早上8:30」这种：时间段词要一起吃掉，否则会留在标题里（用户实测踩过） */
    var tm = /(早上|上午|中午|下午|傍晚|晚上|凌晨)?\s*(\d{1,2})\s*[:：]\s*(\d{2})/.exec(work);
    if (tm) {
      var h0 = +tm[2];
      if (/下午|傍晚|晚上/.test(tm[1] || '') && h0 < 12) h0 += 12;
      if (/中午|凌晨/.test(tm[1] || '')) h0 = Math.min(h0, 12) + (/中午/.test(tm[1]) ? 0 : 0);
      matchedTime = { h: U.clamp(h0, 0, 23), m: U.clamp(+tm[3], 0, 59) };
      work = work.replace(tm[0], ' ');
    } else {
      /* 小时也允许写成中文数字："八点半""十一点" —— 手打时经常这么写 */
      var tm2 = /(早上|上午|中午|下午|傍晚|晚上|凌晨)?\s*(\d{1,2}|[一二两三四五六七八九十]{1,3})\s*[点时](半|(\d{1,2})分?)?/.exec(work);
      if (tm2) {
        var h = cnHour(tm2[2]);
        var period = tm2[1] || '';
        if (isFinite(h)) {
          if (/下午|傍晚|晚上/.test(period) && h < 12) h += 12;
          if (/中午/.test(period) && h < 12) h = 12;
          var m = 0;
          if (tm2[3] === '半') m = 30;
          else if (tm2[4]) m = +tm2[4];
          matchedTime = { h: U.clamp(h, 0, 23), m: U.clamp(m, 0, 59) };
          work = work.replace(tm2[0], ' ');
        }
      }
    }

    // 重复：每周 / 每两周 / 每月（"每周三 22:00 交英语作业"）
    // 注意要连"周三"一起吃掉，否则标题里会剩下一个孤零零的"三"。
    // 吃掉之后再把"周三"还给下面的日期解析器，这样"下个周三"的逻辑不用重写。
    var rp = /(每两周|每周|每月|每天|每日)\s*(?:周|星期|礼拜)?\s*([一二三四五六日天])?/.exec(work);
    if (rp) {
      out.repeat = /^每[天日]$/.test(rp[1]) ? 'daily'
        : (rp[1] === '每周' ? 'weekly' : (rp[1] === '每两周' ? 'biweekly' : 'monthly'));
      work = work.replace(rp[0], ' ');
      if (rp[2]) work = work + ' 周' + rp[2] + ' ';
    }

    // 「每月 1 号」这种：给出"下一个 N 号"的日期（超出月末就夹到月末）
    if (out.repeat === 'monthly' && !matchedDate) {
      var dm = /(\d{1,2})\s*[日号]/.exec(work);
      if (dm) {
        var dom = +dm[1];
        if (dom >= 1 && dom <= 31) {
          var t0 = U.today();
          /* ⚠️ 必须先算"目标月有几天"，再构造日期。
             以前是 new Date(y, m, 31) 先构造 —— 在只有 30 天的月份（4/6/9/11）
             构造时就会溢出成下月 1 号，之后那段"夹到月末"的判断永远走不到。
             实测（2026-11-09）：输入"每月 31 号交房租"，due 变成 2026-12-01。 */
          var useNextMonth = dom < t0.getDate();
          var ty = t0.getFullYear();
          var tm = t0.getMonth() + (useNextMonth ? 1 : 0);
          var lastDom = new Date(ty, tm + 1, 0).getDate();   // 目标月的最后一天
          var cand = new Date(ty, tm, Math.min(dom, lastDom));
          matchedDate = cand;
          work = work.replace(dm[0], ' ');
        }
      }
    }

    // 日期
    var rel = /(今天|明天|后天|大后天)/.exec(work);    if (rel) {
      var off = { '今天': 0, '明天': 1, '后天': 2, '大后天': 3 }[rel[1]];
      matchedDate = U.addDays(now, off);
      work = work.replace(rel[0], ' ');
    }
    if (!matchedDate) {
      var nd = /(\d{1,2})\s*天后/.exec(work);
      if (nd) { matchedDate = U.addDays(now, +nd[1]); work = work.replace(nd[0], ' '); }
    }
    if (!matchedDate) {
      var wk = /(下{0,1})\s*(?:周|星期|礼拜)\s*([一二三四五六日天])/.exec(work);
      if (wk) {
        var target = WEEK_MAP[wk[2]];
        var cur = ((now.getDay() + 6) % 7) + 1;
        var delta = target - cur;
        if (wk[1]) delta += 7;
        else if (delta < 0) delta += 7;
        matchedDate = U.addDays(now, delta);
        work = work.replace(wk[0], ' ');
      }
    }
    if (!matchedDate) {
      var md = /(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/.exec(work);
      if (md) {
        matchedDate = new Date(now.getFullYear(), +md[1] - 1, +md[2]);
        work = work.replace(md[0], ' ');
      }
    }
    if (!matchedDate) {
      var sl = /(?:^|\s)(\d{1,2})[\/\-](\d{1,2})(?=\s|$)/.exec(work);
      if (sl) {
        matchedDate = new Date(now.getFullYear(), +sl[1] - 1, +sl[2]);
        work = work.replace(sl[0], ' ');
      }
    }

    if (matchedDate || matchedTime) {
      var d = matchedDate || new Date(now.getFullYear(), now.getMonth(), now.getDate());
      var hh = matchedTime ? matchedTime.h : 23;
      var mm = matchedTime ? matchedTime.m : 59;
      d.setHours(hh, mm, 0, 0);
      out.due = U.fmtYMD(d) + 'T' + U.pad2(hh) + ':' + U.pad2(mm);
    }

    out.title = work.replace(/\s+/g, ' ').trim()
      /* 去掉被"吃掉日期/时间"之后残留的尾巴标点（"联系老师，明天早上8:30" → "联系老师"） */
      .replace(/[，,、;；:：]+$/, '')
      .trim();
    if (!out.title) out.title = raw;
    return out;
  }

  /* ---------- 分组 ---------- */

  function bucket(task, now) {
    if (task.done) return 'done';
    if (!task.due) return 'nodate';
    var due = U.parseDateTime(task.due);
    /* 截止时间写坏了（手改备份、导入半截数据）就当成"没有截止日期"，
       而不是让整页崩掉 —— 之前这里会让任务页和今日页都打不开 */
    if (!due) return 'nodate';
    var d0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    var diff = U.daysBetween(d0, due);
    if (due < now && diff <= 0) return 'overdue';
    if (diff < 0) return 'overdue';
    if (diff === 0) return 'today';
    if (diff === 1) return 'tomorrow';
    if (diff <= 7) return 'week';
    return 'later';
  }

  var GROUP_META = [
    { key: 'overdue', title: '已逾期', icon: '⚠', cls: 'danger' },
    { key: 'today', title: '今天到期', icon: '◉', cls: 'today' },
    { key: 'tomorrow', title: '明天到期', icon: '○', cls: '' },
    { key: 'week', title: '本周内', icon: '○', cls: '' },
    { key: 'later', title: '更远', icon: '○', cls: '' },
    { key: 'nodate', title: '没有截止日期', icon: '○', cls: 'muted' },
    { key: 'done', title: '已完成', icon: '✓', cls: 'muted' }
  ];

  function sorted(list) {
    /* 截止时间解析不出来的（脏数据）排到最后，而不是让 getTime() 崩掉。
       这个函数每次渲染任务列表都会走，一条坏数据就能让整页打不开。 */
    var ms = function (t) {
      if (!t.due) return Infinity;
      var d = U.parseDateTime(t.due);
      return d ? d.getTime() : Infinity;
    };
    return list.slice().sort(function (a, b) {
      var ad = ms(a);
      var bd = ms(b);
      if (ad !== bd) return ad - bd;
      if (a.priority !== b.priority) return b.priority - a.priority;
      return (a.createdAt || 0) - (b.createdAt || 0);
    });
  }

  function counts(courseId) {
    var now = new Date();
    var c = { overdue: 0, today: 0, open: 0, done: 0 };
    Store.get().tasks.forEach(function (t) {
      if (courseId && t.courseId !== courseId) return;
      var b = bucket(t, now);
      if (t.done) c.done++;
      else {
        c.open++;
        if (b === 'overdue') c.overdue++;
        if (b === 'today') c.today++;
      }
    });
    return c;
  }

  /* ---------- 渲染 ---------- */

  /** 课程小标签：点它跳到课表并高亮这门课（不只是装饰） */
  function chip(task) {
    var c = Store.courseById(task.courseId);
    if (!c) return '';
    return '<button type="button" class="chip chip--link" style="--c:' + c.color + '"' +
      ' data-course-jump="' + U.esc(c.id) + '" title="在课表里看这门课">' +
      U.esc(c.name) + '</button>';
  }

  function rowHTML(t, now) {
    var cd = t.due ? U.countdown(t.due, now) : null;
    var pr = PRIORITY[t.priority] || PRIORITY[2];
    var c = Store.courseById(t.courseId);
    return '<li class="task' + (t.done ? ' is-done' : '') + '" data-id="' + U.esc(t.id) + '">' +
      '<button type="button" class="task__check" data-toggle="' + U.esc(t.id) + '" aria-pressed="' + Boolean(t.done) +
      '" aria-label="完成待办：' + U.esc(t.title) + '">' +
      '<span class="task__box" aria-hidden="true">' + (t.done ? '✓' : '') + '</span></button>' +
      '<div class="task__main" data-open="' + U.esc(t.id) + '">' +
      '<div class="task__top">' +
      (c ? '<span class="dot" style="--c:' + c.color + '"></span>' : '') +
      '<button type="button" class="task__title">' + U.esc(t.title) + '</button>' +
      (t.priority > 1 ? '<span class="pr pr--' + pr.cls + '" title="' + pr.label + '优先级">' + pr.mark + '</span>' : '') +
      '</div>' +
      '<div class="task__meta">' +
      (t.due ? '<span class="task__due">' + U.fmtDateTime(t.due) + '</span>' : '<span class="task__due dim">无截止</span>') +
      chip(t) +
      (t.repeat === 'spaced'
        ? '<span class="rep rep--spaced" title="间隔复习：勾掉后自动按 1/3/7/15/30 天排下一次">🔁 ' +
          spacedLabel(t) + '</span>'
        : (t.repeat && t.repeat !== 'none'
          ? '<span class="rep" title="">🔁 ' + (REPEAT_META[t.repeat] || {}).label + '</span>' : '')) +
      (t.est ? '<span class="dim">约 ' + t.est + ' 小时</span>' : '') +
      '</div></div>' +
      /* 倒计时单独放右边一列：一屏十几条时，右边缘是一条能竖着扫的"还有多久" */
      (cd && !t.done ? '<span class="badge badge--' + cd.level + ' task__cd">' + cd.text + '</span>' : '') +
      '</li>';
  }

  /**
   * @param {HTMLElement} host
   * @param {Object} opts {filter:'all'|'open'|'done'|'today'|'overdue', courseId, limit, compact, hideDone}
   */
  function render(host, opts) {
    opts = opts || {};
    var now = new Date();
    var all = Store.get().tasks.filter(function (t) {
      if (opts.courseId && t.courseId !== opts.courseId) return false;
      if (opts.filter === 'open' && t.done) return false;
      if (opts.filter === 'done' && !t.done) return false;
      if (opts.filter === 'overdue' && (t.done || bucket(t, now) !== 'overdue')) return false;
      if (opts.filter === 'today' && (t.done || bucket(t, now) !== 'today')) return false;
      return true;
    });

    if (!all.length) {
      host.innerHTML = '<div class="empty-hint">' + (opts.emptyText || '这里还没有任务') + '</div>';
      return;
    }

    var groups = U.groupBy(all, function (t) { return bucket(t, now); });
    var html = '';
    GROUP_META.forEach(function (g) {
      var list = groups[g.key];
      if (!list || !list.length) return;
      if (opts.hideDone && g.key === 'done') return;
      var sortedList = sorted(list);
      var shown = opts.limit ? sortedList.slice(0, opts.limit) : sortedList;
      html += '<section class="tgroup tgroup--' + g.cls + '">' +
        '<h3 class="tgroup__head"><span class="tgroup__icon">' + g.icon + '</span>' +
        U.esc(g.title) + '<span class="tgroup__count">' + list.length + '</span></h3>' +
        '<ul class="tlist">' + shown.map(function (t) { return rowHTML(t, now); }).join('') + '</ul>' +
        (opts.limit && sortedList.length > shown.length
          ? '<div class="dim tgroup__more">还有 ' + (sortedList.length - shown.length) + ' 项…</div>' : '') +
        '</section>';
    });

    host.innerHTML = html;

    host.querySelectorAll('[data-toggle]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.stopPropagation();
        toggle(el.dataset.toggle);
      });
    });
    /* 点课程小标签 → 跳到课表并高亮这门课（别打开任务编辑器） */
    host.querySelectorAll('[data-course-jump]').forEach(function (el) {
      el.addEventListener('click', function (e) {
        e.stopPropagation();
        App.focusCourse(Store.courseById(el.dataset.courseJump));
      });
    });
    host.querySelectorAll('[data-open]').forEach(function (el) {
      el.addEventListener('click', function () {
        var t = Store.taskById(el.dataset.open);
        if (t) openEditor(t);
      });
    });
  }

  /* ---------- 重复任务 ---------- */

  var REPEAT_META = {
    none: { label: '不重复', mark: '' },
    daily: { label: '每天', mark: '每天' },
    weekly: { label: '每周', mark: '每周' },
    biweekly: { label: '每两周', mark: '每两周' },
    monthly: { label: '每月', mark: '每月' },
    spaced: { label: '间隔复习', mark: '复习' }
  };

  /**
   * 间隔复习的间隔（天）。第 1 次复习在隔天，之后 3、7、15、30 天。
   *
   * 依据是**间隔效应 / 间隔重复**：同样的总时长，分散到多天复习比一次性突击记得牢
   * （这是记忆研究里最稳的结论之一）。这里用的是常见的经验排法，不是某个精确公式 ——
   * 每门课难度不同，别把它当处方；勾掉后按"你真正想起它的那天"往后排，才是它的意义。
   *
   * 与之配套的是**主动回忆**：复习时先合上书自己讲一遍，再翻笔记核对
   * （测试效应：提取一次比再读一遍有用得多）。所以勾掉时会给一句提示。
   */
  var SPACED_INTERVALS = [1, 3, 7, 15, 30];

  function spacedTotal() { return SPACED_INTERVALS.length; }

  /** 第 step 次复习之后，下一次隔多少天；走完返回 0 */
  function spacedGapAfter(step) {
    var next = SPACED_INTERVALS[step];
    return next == null ? 0 : next;
  }

  /** 以"现在"为基准往后推 gap 天，保留原来的时刻（小时:分钟） */
  function spacedNextDue(gap, from, hhmm) {
    var base = from ? U.parseDateTime(from) : new Date();
    var t = String(hhmm || '22:00');
    var h = +t.slice(0, 2), mi = +t.slice(3, 5);
    if (!isFinite(h)) h = 22;
    if (!isFinite(mi)) mi = 0;
    var d = U.addDays(new Date(base.getFullYear(), base.getMonth(), base.getDate()), gap);
    return U.fmtYMD(d) + 'T' + U.pad2(h) + ':' + U.pad2(mi);
  }

  /** 任务上显示成 "第 2/5 次复习" */
  function spacedLabel(t) {
    var done = (t && t.spacedStep) || 0;
    return '第 ' + Math.min(done + 1, spacedTotal()) + '/' + spacedTotal() + ' 次';
  }

  /**
   * 把截止时间往后推一期。纯函数，方便单测。
   * @param {string} due 形如 "2026-10-07T22:00"
   * @param {string} repeat 'weekly' | 'biweekly' | 'monthly'
   * @param {number} [dom] 每月的「几号」锚点：1/31 推到 2/28 之后，如果只按
   *        当前日期继续推，就永远停在 28 号了（3 月明明有 31 号）。
   *
   * 月末要小心：1 月 31 日 + 1 个月应该是 2 月 28/29 日。
   * 直接 setMonth 会溢出成 3 月 3 日，所以先夹到目标月的最后一天。
   */
  function nextDue(due, repeat, dom) {
    var d = U.parseDateTime(due);
    if (!d || !repeat || repeat === 'none') return due;
    var h = d.getHours(), mi = d.getMinutes();
    if (repeat === 'daily') {
      d.setDate(d.getDate() + 1);
      return U.fmtYMD(d) + 'T' + (String(due).split('T')[1] || '22:00');
    }
    if (repeat === 'weekly' || repeat === 'biweekly') {
      var step = repeat === 'weekly' ? 7 : 14;
      var n = new Date(d.getFullYear(), d.getMonth(), d.getDate() + step);
      return U.fmtYMD(n) + 'T' + U.pad2(h) + ':' + U.pad2(mi);
    }
    var y = d.getFullYear(), m = d.getMonth() + 1;
    var day = dom ? dom : d.getDate();
    if (m > 11) { m = 0; y += 1; }
    var lastDay = new Date(y, m + 1, 0).getDate();
    var n2 = new Date(y, m, Math.min(day, lastDay));
    return U.fmtYMD(n2) + 'T' + U.pad2(h) + ':' + U.pad2(mi);
  }

  /**
   * 反复往后推，直到落在"还没到"的那一期上。
   * 为什么需要：一份每周作业逾期了三周，勾一次只往后推一周的话它还是红的 ✗
   * 看起来像没生效。勾选的含义是「这一期做完了」，下一期当然是将来那一次。
   * @param {Date|string} [from] 参考时间，默认现在（测试时注入固定时间）
   */
  function rollForward(due, repeat, dom, from) {
    if (!repeat || repeat === 'none') return due;
    var now = from ? U.parseDateTime(from) : new Date();
    var cur = due;
    var guard = 0;
    while (U.parseDateTime(cur) && U.parseDateTime(cur) <= now && guard < 500) {
      cur = nextDue(cur, repeat, dom);
      guard++;
    }
    return cur;
  }

  /**
   * 勾选任务。重复任务不是"做完了"，而是"这一期做完了，滚到下一期"：
   * 截止时间往后推，任务继续留在待办里。
   */
  function toggle(id) {
    var rolled = null;
    var spacedDone = null;
    Store.update(function (st) {
      var t = null;
      st.tasks.forEach(function (x) { if (x.id === id) t = x; });
      if (!t) return;
      if (!t.done && t.repeat === 'spaced') {
        /* 间隔复习：以「勾掉的这一刻」为基准排下一次 —— 晚两天才复习，就晚两天再排，
           这才是间隔效应的正确用法（不是按原计划死板往后推）。走完 5 轮自动结束。 */
        t.lastDoneAt = Date.now();
        var step = (t.spacedStep || 0) + 1;
        var gap = spacedGapAfter(step);
        t.spacedStep = step;
        t.done = false;
        t.doneAt = null;
        if (gap > 0) {
          var hhmm = String(t.due || '').split('T')[1] || '22:00';
          t.due = spacedNextDue(gap, null, hhmm);
          rolled = t;
        } else {
          /* 第 5 次也复习完了：这条不再重复，正式勾掉 */
          t.repeat = 'none';
          t.done = true;
          t.doneAt = Date.now();
          spacedDone = t;
        }
        return;
      }
      if (!t.done && t.repeat && t.repeat !== 'none' && t.due) {
        t.lastDoneAt = Date.now();
        /* 滚到"还没到"的那一期：逾期好几周的作业勾一次不该还是红的 */
        t.due = rollForward(t.due, t.repeat, t.dueDom, new Date());
        t.done = false;
        t.doneAt = null;
        rolled = t;
      } else {
        t.done = !t.done;
        t.doneAt = t.done ? Date.now() : null;
      }
    }, 'task:toggle');
    if (spacedDone && window.Toast) {
      Toast.show('5 轮间隔复习走完了 🎉 这条可以放心了', 'ok', 4000);
    } else if (rolled && window.Toast) {
      if (rolled.repeat === 'spaced') {
        /* 顺带塞一句主动回忆的提示：提取一次比再读一遍有用得多 */
        Toast.show('已排到 ' + U.fmtDateTime(rolled.due) + '（' + spacedLabel(rolled) +
          '）· 复习时先合上书写一遍，再翻笔记核对', 'ok', 5200);
      } else {
        Toast.show('这一期完成 ✓ 已排到 ' + U.fmtDateTime(rolled.due), 'ok', 3000);
      }
    }
    return rolled || spacedDone;
  }

  /* ---------- 编辑器 ---------- */

  function openEditor(task, preset) {
    var isNew = !task;
    var courses = Store.get().courses;
    var t = task ? U.clone(task) : {
      title: '', courseId: null, due: '', priority: 2, est: 0, done: false, note: ''
    };
    if (preset && preset.title) t.title = preset.title;
    if (preset && preset.due) t.due = preset.due;
    if (preset && preset.courseId) t.courseId = preset.courseId;
    if (preset && preset.priority) t.priority = preset.priority;

    var courseOptions = [{ value: '', label: '（不关联课程）' }].concat(courses.map(function (c) {
      return { value: c.id, label: c.name };
    }));

    var fields = [
      { name: 'title', label: '任务内容', type: 'text', value: t.title, required: true, wide: true, placeholder: '如 高数作业 第7章' },
      { name: 'courseId', label: '关联课程', type: 'select', value: t.courseId || '', options: courseOptions },
      { name: 'due', label: '截止时间', type: 'datetime', value: t.due || '' },
      { name: 'priority', label: '优先级', type: 'select', value: t.priority, options: [
        { value: 1, label: '低' }, { value: 2, label: '中' }, { value: 3, label: '高（紧急）' }
      ] },
      { name: 'repeat', label: '重复', type: 'select', value: t.repeat || 'none', options: [
        { value: 'none', label: '不重复' }, { value: 'daily', label: '每天' },
        { value: 'weekly', label: '每周' },
        { value: 'biweekly', label: '每两周' }, { value: 'monthly', label: '每月' },
        { value: 'spaced', label: '间隔复习（1/3/7/15/30 天）' }],
        hint: '间隔复习：勾掉一次就自动排下一次（隔天 → 3 → 7 → 15 → 30 天），5 轮后自动结束。' +
          '适合"学完一章"这类要靠反复想起来的东西' },
      { name: 'est', label: '预计耗时（小时）', type: 'number', value: t.est || 0, min: 0, step: 0.5 },
      { name: 'note', label: '备注 / 步骤', type: 'textarea', value: t.note, rows: 3, wide: true }
    ];

    var editor = Modal.open({
      title: isNew ? '添加任务' : '编辑任务',
      wide: true,
      fields: fields,
      html: '<div class="taskinfo" data-task-info></div>',
      buttons: [
        !isNew ? {
          label: '删除', className: 'btn--danger-ghost', close: false,
          onClick: function () {
            Modal.confirm({ title: '删除任务', message: '确定删除「' + t.title + '」吗？', okText: '删除', danger: true })
              .then(function (ok) {
                if (!ok) return;
                Store.update(function (st) { st.tasks = st.tasks.filter(function (x) { return x.id !== t.id; }); }, 'task:del');
                Toast.show('已删除', 'ok');
                editor.close(true);
              });
            return false;
          }
        } : null,
        { label: '取消', className: 'btn--ghost' },
        {
          label: '保存', className: 'btn--primary', close: false,
          onClick: function (v) {
            if (!String(v.title || '').trim()) { Toast.show('请填写任务内容', 'error'); return false; }
            var rec = {
              id: t.id, title: String(v.title).trim(), courseId: v.courseId || null,
              due: v.due || '', priority: +v.priority, est: parseFloat(v.est) || 0,
              repeat: v.repeat || 'none', lastDoneAt: t.lastDoneAt || null,
              /* 间隔复习的轮次：改成别的重复方式就清零，重新开始 */
              spacedStep: v.repeat === 'spaced' ? (t.spacedStep || 0) : 0,
              /* 每月任务记下"几号"，这样 1/31→2/28 之后还能回到 31 号 */
              dueDom: (v.repeat === 'monthly' && U.parseDateTime(v.due)) ? U.parseDateTime(v.due).getDate() : null,
              done: !!t.done, doneAt: t.doneAt || null, note: String(v.note || ''), createdAt: t.createdAt
            };
            if (isNew) {
              Store.update(function (st) { st.tasks.push(Store.normalize({ tasks: [rec] }).tasks[0]); }, 'task:add');
              Toast.show('已添加', 'ok');
            } else {
              Store.update(function (st) {
                for (var i = 0; i < st.tasks.length; i++) {
                  if (st.tasks[i].id === t.id) { st.tasks[i] = Store.normalize({ tasks: [rec] }).tasks[0]; break; }
                }
              }, 'task:edit');
              Toast.show('已保存', 'ok');
            }
            editor.close(true);
            return false;
          }
        }
      ].filter(Boolean)
    });

    /* 选了关联课程就显示"这门课下次什么时候上"：
       交作业前最想知道的是"还有几次课能问老师"。 */
    var infoBox = editor.root.querySelector('[data-task-info]');
    function refreshInfo() {
      if (!infoBox) return;
      var v = editor.values();
      var c = Store.courseById(v.courseId);
      if (!c || !Courses.nextSession) { infoBox.innerHTML = ''; return; }
      var nx = Courses.nextSession(c);
      var st = Courses.sessionStats ? Courses.sessionStats(c) : null;
      var bits = [];
      if (nx) {
        var today = U.dateKey(nx.date) === U.dateKey(U.today());
        bits.push('这门课<b>下次' + (today ? '就是今天' : '：' + U.fmtMD(nx.date) + ' 周' +
          '一二三四五六日'[(nx.date.getDay() === 0 ? 6 : nx.date.getDay() - 1)]) + '</b>' +
          '（第 ' + nx.course.startPeriod + ' 节 ' + U.esc(nx.course.location || '') + '）');
      }
      if (st && st.total) bits.push('本学期还剩 <b>' + st.left + '</b> 次课');
      infoBox.innerHTML = bits.length ? bits.join(' · ') : '';
    }
    if (infoBox) {
      var tbody = editor.root.querySelector('.modal__body');
      if (tbody && tbody.firstChild) tbody.insertBefore(infoBox, tbody.firstChild);
      refreshInfo();
      editor.root.addEventListener('change', refreshInfo);
    }

    return editor;
  }

  /* ---------- 快捷添加条 ---------- */

  function quickBar(onAdded) {
    var wrap = document.createElement('div');
    wrap.className = 'quickadd';
    wrap.innerHTML =
      '<input class="input quickadd__input" type="text" aria-label="快速添加待办" placeholder="例如：明天 22:00 交作业">' +
      '<button type="button" class="btn btn--primary quickadd__btn">添加</button>' +
      '<div class="quickadd__preview dim"></div>';

    var input = wrap.querySelector('input');
    var prev = wrap.querySelector('.quickadd__preview');

    function update() {
      var txt = input.value.trim();
      if (!txt) { prev.textContent = ''; return; }
      var p = parseQuick(txt);
      var bits = [];
      bits.push('「' + p.title + '」');
      if (p.due) bits.push('截止 ' + U.fmtDateTime(p.due));
      if (p.repeat && p.repeat !== 'none') bits.push((REPEAT_META[p.repeat] || {}).label + '重复');
      bits.push(p.priority === 3 ? '高优先级' : (p.priority === 1 ? '低优先级' : '普通'));
      prev.textContent = '→ ' + bits.join(' · ');
    }

    function submit() {
      var txt = input.value.trim();
      if (!txt) return;
      var p = parseQuick(txt);
      /* 说了"每周"但没给具体日子 → 默认排到下一个同一时间的今天起算的那天 */
      if (p.repeat && p.repeat !== 'none' && !p.due) {
        /* 说了"每天/每周/每月"但没给具体时间 → 排到下一个周期 */
        var stepDays = p.repeat === 'daily' ? 1
          : (p.repeat === 'monthly' ? 30 : (p.repeat === 'biweekly' ? 14
            : (p.repeat === 'spaced' ? 1 : 7)));
        p.due = U.fmtYMD(U.addDays(U.today(), stepDays)) + 'T22:00';
      }
      try {
        Store.update(function (st) {
          st.tasks.push(Store.normalize({ tasks: [{
            title: p.title, due: p.due, priority: p.priority, repeat: p.repeat || 'none',
            dueDom: (p.repeat === 'monthly' && U.parseDateTime(p.due)) ? U.parseDateTime(p.due).getDate() : null
          }] }).tasks[0]);
        }, 'task:quickadd');
      } catch (error) {
        prev.textContent = error.message;
        input.focus();
        return;
      }
      input.value = '';
      update();
      Toast.show('已添加「' + p.title + '」' + (p.repeat && p.repeat !== 'none' ? '（' + (REPEAT_META[p.repeat] || {}).label + '重复）' : ''), 'ok');
      if (onAdded) onAdded();
    }

    input.addEventListener('input', update);
    input.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      submit();
    });
    wrap.querySelector('.quickadd__btn').addEventListener('click', submit);
    update();
    return wrap;
  }

  return {
    PRIORITY: PRIORITY,
    parseQuick: parseQuick,
    nextDue: nextDue,
    rollForward: rollForward,
    REPEAT_META: REPEAT_META,
    SPACED_INTERVALS: SPACED_INTERVALS,
    spacedGapAfter: spacedGapAfter,
    spacedNextDue: spacedNextDue,
    spacedTotal: spacedTotal,
    spacedLabel: spacedLabel,
    bucket: bucket,
    counts: counts,
    render: render,
    toggle: toggle,
    openEditor: openEditor,
    quickBar: quickBar,
    sorted: sorted
  };
})();
