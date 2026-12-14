/* ==========================================================================
 * TimeMate · store.js
 * 数据层：默认数据结构、localStorage 持久化、订阅通知、导入导出、示例数据
 * 依赖：utils.js
 * ========================================================================== */
var Store = (function () {
  'use strict';

  var GUEST_KEY = 'timemate.state.v1';
  var KEY = GUEST_KEY;
  var workspaceVersion = 0;
  var APP_TAG = 'TimeMate';

  var PALETTE = [
    '#5b8def', '#f2789f', '#f5a524', '#22b07d',
    '#9b6bf2', '#e0574d', '#12a5b8', '#8a94a6'
  ];

  var VALID_PRIORITY = [1, 2, 3];

  /* ---------- 默认结构 ---------- */

  function defaultPeriods() {
    // 广东财经大学（佛山校区）作息：1-2 节连排、课间 20 分钟、午休 11:50-14:00。
    // 这是我们自己的学校，所以直接内置成默认值；别校同学可以在「设置 → 上课节次时间」里改，
    // 或者点「恢复默认」旁边的校区预设。
    var starts = ['08:30', '09:15', '10:20', '11:05',
      '14:00', '14:45', '15:50', '16:35',
      '18:30', '19:15', '20:20', '21:05'];
    return starts.map(function (s, i) {
      var sh = +s.slice(0, 2), sm = +s.slice(3, 5);
      var endMin = sh * 60 + sm + 45;
      return {
        index: i + 1,
        start: s,
        end: U.minToTime(endMin)
      };
    });
  }

  function defaults() {
    // 默认学期：把“今天”所在周设为第 6 周，便于示例数据看起来合理
    var start = U.addDays(U.startOfWeek(U.today()), -5 * 7);
    return {
      meta: { app: APP_TAG, version: 1, updatedAt: Date.now() },
      settings: {
        studentName: '',
        school: '',
        semesterStart: U.fmtYMD(start),
        totalWeeks: 18,
        showWeekend: true,
        theme: 'auto',
        targetAvg: 85,         // 成绩页的「目标加权平均」（反推要用）
        lastBackupAt: 0,       // 上次导出备份的时间（0 = 从没备份过）
        backupSnoozeUntil: 0,  // 「稍后再说」到期时间
        notify: {
          enabled: false,
          classBefore: 15,   // 上课前 N 分钟提醒
          taskBefore: 60,    // DDL 前 N 分钟提醒
          dailyBriefing: false // 每天早上汇总一次
        }
      },
      periods: defaultPeriods(),
      courses: [],
      /** 活动：讲座、社团例会、临时开会…时间不一定落在"第几节"上 */
      events: [],
      tasks: [],
      plans: [],
      /** 每日总结（YWT）：{"2026-10-13": {did, learned, next, taskId, at}} 一天一条 */
      reviews: {},
      /** 成绩：一门课一条（课表里没有学分，所以学分记在这里） */
      grades: [],
      /** 收支：金额用整数分保存，避免浮点误差；旧备份没有账本时保持为空。 */
      ledger: [],
      ledgerSync: { owner: '', service: '', base: {}, conflicts: {}, lastSyncAt: 0 },
      /** 提醒去重记录：{"2025-09-01|c_xxx|1": timestamp} */
      notified: {}
    };
  }

  /* ---------- 规范化 ---------- */

  function num(v, dflt) {
    var n = typeof v === 'number' ? v : parseFloat(v);
    return isFinite(n) ? n : dflt;
  }

  function normPeriods(list) {
    if (!Array.isArray(list) || !list.length) return defaultPeriods();
    return list.map(function (p, i) {
      return {
        index: i + 1,
        start: /^\d{1,2}:\d{2}$/.test(p && p.start) ? p.start : '08:00',
        end: /^\d{1,2}:\d{2}$/.test(p && p.end) ? p.end : '08:45'
      };
    });
  }

  function normCourse(c) {
    c = c || {};
    return {
      id: c.id || U.uid('c'),
      name: String(c.name || '未命名课程').slice(0, 60),
      teacher: String(c.teacher || '').slice(0, 30),
      location: String(c.location || '').slice(0, 40),
      color: /^#[0-9a-fA-F]{6}$/.test(c.color) ? c.color : PALETTE[0],
      day: U.clamp(Math.round(num(c.day, 1)), 1, 7),
      startPeriod: U.clamp(Math.round(num(c.startPeriod, 1)), 1, 40),
      span: U.clamp(Math.round(num(c.span, 2)), 1, 20),
      weekExpr: String(c.weekExpr == null ? '1-16' : c.weekExpr).slice(0, 60),
      note: String(c.note || '').slice(0, 300)
    };
  }

  /**
   * 活动（讲座 / 社团例会 / 临时开会…）规范化。
   *
   * 为什么单独一类：课表是按"第几节"排的，而活动的时间经常不落在节次上
   * （19:30 开始的讲座、20:00 的例会）。硬塞进节次格里只能四舍五入，不准。
   * 所以活动用**真实的起止时间**，只分两种情况：
   *   · kind='once'   单次：认 date（'YYYY-MM-DD'）
   *   · kind='weekly' 每周：认 days（1~7 的数组，可多天）+ weekExpr（和课程同一套写法）
   *
   * 为什么是 days 而不是 day：用户要"每天晚上 22:00 跑步"，按单个 day 得建 7 条
   * （改时间要改 7 遍、删也要删 7 遍）。字段保留 day = days[0] 只为兼容老数据和导出文件。
   */
  function normEvent(e) {
    e = e || {};
    var weekly = e.kind === 'weekly' || (!e.date && (e.day || (e.days && e.days.length)));
    var days = Array.isArray(e.days) && e.days.length ? e.days : [num(e.day, 1)];
    days = days.map(function (d) { return U.clamp(Math.round(num(d, 1)), 1, 7); })
      .filter(function (d, i, arr) { return arr.indexOf(d) === i; })
      .sort(function (a, b) { return a - b; });
    if (!days.length) days = [1];
    return {
      id: e.id || U.uid('e'),
      title: String(e.title || '未命名活动').slice(0, 80),
      kind: weekly ? 'weekly' : 'once',
      date: weekly ? '' : (/^\d{4}-\d{2}-\d{2}$/.test(String(e.date || '')) ? e.date : U.fmtYMD(U.today())),
      day: days[0],          // 兼容字段：老代码和导出文件只认 day
      days: days,
      weekExpr: String(e.weekExpr == null ? '1-16' : e.weekExpr).slice(0, 60),
      start: /^\d{1,2}:\d{2}$/.test(String(e.start || '')) ? e.start : '19:30',
      end: /^\d{1,2}:\d{2}$/.test(String(e.end || '')) ? e.end : '21:00',
      location: String(e.location || '').slice(0, 40),
      color: /^#[0-9a-fA-F]{6}$/.test(e.color || '') ? e.color : PALETTE[2],
      note: String(e.note || '').slice(0, 300),
      createdAt: e.createdAt || Date.now()
    };
  }

  function normTask(t) {
    t = t || {};
    return {
      id: t.id || U.uid('t'),
      title: String(t.title || '未命名任务').slice(0, 120),
      courseId: t.courseId || null,
      due: t.due || '',
      priority: VALID_PRIORITY.indexOf(+t.priority) >= 0 ? +t.priority : 2,
      est: Math.max(0, num(t.est, 0)),
      repeat: ['none', 'daily', 'weekly', 'biweekly', 'monthly', 'spaced'].indexOf(t.repeat) >= 0 ? t.repeat : 'none',
      dueDom: (+t.dueDom >= 1 && +t.dueDom <= 31) ? +t.dueDom : null,   // 每月任务锚定'几号'
      /* 间隔复习：已经复习过几次（0 = 还没开始）。下一次的间隔由它决定，
         见 tasks.js 的 SPACED_INTERVALS。 */
      spacedStep: U.clamp(Math.round(num(t.spacedStep, 0)), 0, 20),
      lastDoneAt: t.lastDoneAt || null,
      done: !!t.done,
      doneAt: t.doneAt || null,
      note: String(t.note || '').slice(0, 500),
      createdAt: t.createdAt || Date.now()
    };
  }

  /**
   * 六维自评的字段名。
   * ⚠️ 和 review.js 的 DIMS 是同一份名单（store.js 先于 review.js 加载，不能反向引用）。
   * 改一处必须改另一处，否则新维度在导入备份时会被丢掉。
   */
  var REVIEW_DIMS = ['energy', 'focus', 'mood', 'sleep', 'body', 'progress'];

  function normRatings(raw) {
    var out = {};
    REVIEW_DIMS.forEach(function (k) {
      var v = Math.round(num(raw && raw[k], 0));
      out[k] = (v >= 1 && v <= 5) ? v : 0;      // 0 = 没评（不是"最差"）
    });
    return out;
  }

  /**
   * 每日总结规范化：
   * { "2026-10-13": { did, learned, next, win, drain, drainMin, ratings, taskId, at } }
   *
   * ⚠️ 这里必须显式列出每个字段。normalize() 是"按已知字段重建一个新对象"，
   * 没列进来的会被静默丢掉 —— 表现就是"导入备份后总结全没了"。
   */
  function normReviews(raw) {
    var out = {};
    if (!raw || typeof raw !== 'object') return out;
    Object.keys(raw).forEach(function (k) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) return;      // 只认日期当 key
      var r = raw[k] || {};
      out[k] = {
        did: String(r.did || '').slice(0, 2000),
        learned: String(r.learned || '').slice(0, 2000),
        next: String(r.next || '').slice(0, 200),
        win: String(r.win || '').slice(0, 500),
        drain: String(r.drain || '').slice(0, 500),
        drainMin: U.clamp(Math.round(num(r.drainMin, 0)), 0, 1440),
        ratings: normRatings(r.ratings),
        taskId: r.taskId || null,
        at: num(r.at, 0)
      };
    });
    return out;
  }

  /**
   * 里程碑（目标树的节点）规范化。
   *
   * 结构：{ id, title, done, date, children: [...] }
   * children 是递归的 —— 这就是"由果推因"的形状：
   *   目标 → 必须成立的条件 → 条件下面的具体动作
   * 老数据没有 children，读进来就是空数组，界面和以前一样。
   */
  function normMilestones(list, depth) {
    if (!Array.isArray(list) || (depth || 0) > 4) return [];   // 层数设上限，防脏数据递归爆栈
    return list.map(function (m) {
      m = m || {};
      return {
        id: m.id || U.uid('m'),
        title: String(m.title || '').slice(0, 120),
        done: !!m.done,
        date: m.date || '',
        note: String(m.note || '').slice(0, 200),
        children: normMilestones(m.children, (depth || 0) + 1)
      };
    }).filter(function (m) { return m.title; });
  }

  /** 科目目标：每门课一条，记它自己的权重和目标分 */
  function normGoal(g) {
    g = g || {};
    var w = g.midWeight;
    w = (w === '' || w === null || w === undefined) ? 40 : Number(w);
    if (!isFinite(w)) w = 40;
    return {
      id: g.id || U.uid('g'),
      courseName: String(g.courseName || '').slice(0, 60),
      target: isFinite(Number(g.target)) ? Number(g.target) : 85,
      midWeight: Math.min(100, Math.max(0, w)),
      midScore: isFinite(Number(g.midScore)) ? Number(g.midScore) : 80,
      finWeight: (g.finWeight === '' || g.finWeight === null || g.finWeight === undefined)
        ? Math.max(0, 100 - w)
        : Math.min(100, Math.max(0, Number(g.finWeight) || 0)),
      note: String(g.note || '').slice(0, 200)
    };
  }


  /**
   * 五级制等级。**唯一一份名单**：grades.js 通过 Store.GRADE_LEVELS 读它。
   * （以前 importer.js 的 SURNAMES 重复声明过两次，字符串版被数组版静默覆盖 —— 别再犯。）
   */
  var GRADE_LEVELS = ['优', '良', '中', '及格', '不及格'];

  /**
   * 成绩规范化。一门课一条。
   *
   * 为什么单独存、而不挂到 course 上：课表里**没有学分**（教务导出也没有），
   * 而加权平均和绩点都按学分算。另外成绩是"期末才有的"，和课表节次无关：
   * 同一门课改时间/换老师都不该影响成绩，删了课表也不该把成绩删掉。
   *
   * score 用 null 表示"还没出分"（不是 0 —— 0 分和没出分是两件事，会算错平均分）。
   * level 是五级制课程的分数替身；两样都有时以 score 为准（grades.js 的 effScore）。
   */
  function normGrade(g) {
    g = g || {};
    var sc = g.score;
    sc = (sc === '' || sc === null || sc === undefined) ? null : Number(sc);
    if (sc !== null && !isFinite(sc)) sc = null;
    if (sc !== null) sc = U.clamp(Math.round(sc * 10) / 10, 0, 100);
    return {
      id: g.id || U.uid('gr'),
      name: String(g.name || '').slice(0, 60),
      credit: U.clamp(Math.round(num(g.credit, 0) * 10) / 10, 0, 30),
      score: sc,
      level: GRADE_LEVELS.indexOf(g.level) >= 0 ? g.level : '',
      note: String(g.note || '').slice(0, 200),
      at: num(g.at, 0) || Date.now()
    };
  }


  var LEDGER_CATEGORIES = {
    expense: ['餐饮', '交通', '日用', '学习', '娱乐', '住宿', '其他'],
    income: ['生活费', '兼职', '奖学金', '退款', '其他']
  };

  function ledgerDate(value) {
    var text = String(value || '');
    if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(text)) return false;
    var date = U.parseDateTime(text);
    return !!date && U.fmtYMD(date) === text;
  }

  /** 人民币元转整数分；不接受负数、科学计数或超过两位的小数。 */
  function moneyCents(value) {
    var text = String(value == null ? '' : value).trim();
    if (!/^(?:\d+|\d*\.\d{1,2})$/.test(text)) return null;
    var parts = text.split('.');
    var cents = Number(parts[0] || 0) * 100 + Number(((parts[1] || '') + '00').slice(0, 2));
    return cents > 0 && cents <= 999999999 && Math.floor(cents) === cents ? cents : null;
  }

  function normLedgerEntry(entry) {
    if (!entry || (entry.type !== 'income' && entry.type !== 'expense') || !ledgerDate(entry.date)) return null;
    var cents = entry.amountCents;
    if (typeof cents !== 'number' || !isFinite(cents) || cents <= 0 || cents > 999999999 || Math.floor(cents) !== cents) return null;
    var categories = LEDGER_CATEGORIES[entry.type];
    return {
      id: String(entry.id || U.uid('cash')),
      type: entry.type,
      amountCents: cents,
      date: entry.date,
      category: categories.indexOf(entry.category) >= 0 ? entry.category : '其他',
      note: String(entry.note || '').trim().slice(0, 200),
      at: num(entry.at, 0) || Date.now()
    };
  }

  function ledger() { return state.ledger || []; }
  function ledgerById(id) { return ledger().filter(function (entry) { return entry.id === id; })[0] || null; }

  /** 写入失败时保留原账本，并让编辑器保持打开，不能把失败报成成功。 */
  function writeLedger(entries, reason) {
    var previous = state.ledger;
    state.ledger = entries;
    if (!persist()) {
      state.ledger = previous;
      throw new Error('账目未保存：本地存储写入失败，请先导出备份并检查空间');
    }
    emit(reason);
  }

  function saveLedgerEntry(entry) {
    var record = normLedgerEntry(entry);
    if (!record) throw new Error('请检查收支类型、日期和金额（大于 0，最多两位小数）');
    var previous = entry.id ? ledgerById(String(entry.id)) : null;
    if (entry.id && !previous) throw new Error('这笔记录已不存在，请刷新后重试');
    if (previous) record.at = previous.at;
    var entries = ledger().slice();
    var index = previous ? entries.indexOf(previous) : -1;
    if (index >= 0) entries[index] = record;
    else entries.push(record);
    writeLedger(entries, 'ledger:save');
    return record;
  }

  function removeLedgerEntry(id) {
    if (!ledgerById(id)) return false;
    if (!snapshotSave('删除收支记录前')) throw new Error('未能保存删除前快照，已保留这笔记录，请先导出备份');
    writeLedger(ledger().filter(function (entry) { return entry.id !== id; }), 'ledger:remove');
    return true;
  }

  function importLedgerEntries(records) {
    var entries = ledger().slice();
    var ids = new Set(entries.map(function (entry) { return entry.id; }));
    var added = 0;
    records.forEach(function (record) {
      var entry = normLedgerEntry(record);
      if (!entry) throw new Error('导入记录格式不正确');
      if (ids.has(entry.id)) return;
      ids.add(entry.id);
      entries.push(entry);
      added++;
    });
    if (added) withRecovery('导入账单前', function () { writeLedger(entries, 'ledger:import'); });
    return added;
  }

  function normPlan(p) {
    p = p || {};
    var ms = normMilestones(p.milestones);
    return {
      id: p.id || U.uid('p'),
      title: String(p.title || '未命名计划').slice(0, 100),
      type: ['exam', 'project', 'goal', 'other'].indexOf(p.type) >= 0 ? p.type : 'goal',
      courseId: p.courseId || null,
      start: p.start || '',
      end: p.end || '',
      color: /^#[0-9a-fA-F]{6}$/.test(p.color) ? p.color : PALETTE[4],
      note: String(p.note || '').slice(0, 1000),
      /* ms 已经由 normMilestones 递归规范化过了（含 children）——
         这里不能再 map 一遍，否则会把子节点整个抹掉。 */
      milestones: ms
    };
  }

  // 同步基线随账本一起落盘：断网、刷新或上传响应丢失后仍能判断哪些记录待同步。
  // 登录凭证另外保存，不进入本结构、备份或快照。
  function normLedgerSync(raw) {
    var out = { owner: '', service: '', base: {}, conflicts: {}, lastSyncAt: 0 };
    if (!raw || !raw.owner || !raw.service) return out;
    out.owner = String(raw.owner);
    out.service = String(raw.service);
    out.lastSyncAt = Math.max(0, num(raw.lastSyncAt, 0));
    ['base', 'conflicts'].forEach(function (key) {
      Object.keys(raw[key] || {}).forEach(function (id) {
        if (['__proto__', 'constructor', 'prototype'].indexOf(id) >= 0) return;
        var row = raw[key][id];
        if (!row || !Number.isSafeInteger(row.revision) || row.revision < 1) return;
        var value = row.value === null ? null : normLedgerEntry(row.value);
        if (row.value !== null && (!value || value.id !== id)) return;
        out[key][id] = { revision: row.revision, value: value };
      });
    });
    return out;
  }

  function ledgerSyncState() { return U.clone(state.ledgerSync); }

  function commitLedgerSync(entries, sync) {
    update(function (s) {
      s.ledger = entries.map(function (entry) {
        var record = normLedgerEntry(entry);
        if (!record) throw new Error('云端账目格式不兼容，已停止同步');
        return record;
      });
      s.ledgerSync = normLedgerSync(sync);
    }, 'cloud:ledger');
  }

  function normalize(raw) {
    var base = defaults();
    if (!raw || typeof raw !== 'object') return base;
    var s = raw.settings || {};
    var st = base.settings;
    base.settings = {
      studentName: String(s.studentName || ''),
      school: String(s.school || ''),
      semesterStart: /^\d{4}-\d{2}-\d{2}$/.test(s.semesterStart) ? s.semesterStart : st.semesterStart,
      totalWeeks: U.clamp(Math.round(num(s.totalWeeks, st.totalWeeks)), 1, 30),
      showWeekend: s.showWeekend === undefined ? true : !!s.showWeekend,
      theme: ['auto', 'light', 'dark'].indexOf(s.theme) >= 0 ? s.theme : 'auto',
      targetAvg: U.clamp(num(s.targetAvg, 85), 0, 100),
      lastBackupAt: Math.max(0, num(s.lastBackupAt, 0)),
      backupSnoozeUntil: Math.max(0, num(s.backupSnoozeUntil, 0)),
      notify: {
        enabled: !!(s.notify && s.notify.enabled),
        classBefore: U.clamp(num(s.notify && s.notify.classBefore, 15), 0, 240),
        taskBefore: U.clamp(num(s.notify && s.notify.taskBefore, 60), 0, 10080),
        dailyBriefing: !!(s.notify && s.notify.dailyBriefing)
      }
    };
    base.periods = normPeriods(raw.periods);
    base.courses = (Array.isArray(raw.courses) ? raw.courses : []).map(normCourse);
    base.events = (Array.isArray(raw.events) ? raw.events : []).map(normEvent);
    base.tasks = (Array.isArray(raw.tasks) ? raw.tasks : []).map(normTask);
    base.goals = (Array.isArray(raw.goals) ? raw.goals : []).map(normGoal);
    base.grades = (Array.isArray(raw.grades) ? raw.grades : []).map(normGrade);
    var ledgerIds = Object.create(null);
    base.ledger = (Array.isArray(raw.ledger) ? raw.ledger : []).map(normLedgerEntry).filter(function (entry) {
      if (!entry || ledgerIds[entry.id]) return false;
      ledgerIds[entry.id] = true;
      return true;
    });
    base.plans = (Array.isArray(raw.plans) ? raw.plans : []).map(normPlan);
    base.ledgerSync = normLedgerSync(raw.ledgerSync);
    base.reviews = normReviews(raw.reviews);
    base.notified = (raw.notified && typeof raw.notified === 'object') ? raw.notified : {};
    if (raw.meta && raw.meta.updatedAt) base.meta.updatedAt = raw.meta.updatedAt;
    return base;
  }

  /* ---------- 状态容器 ---------- */

  var state = defaults();
  var subs = [];
  var lastSaved = null;
  var cloudWriteAllowed = null;

  function canWrite() {
    return (!cloudWriteAllowed || cloudWriteAllowed()) && localStorage.getItem(KEY) === lastSaved;
  }

  function emit(reason) {
    subs.forEach(function (fn) {
      try { fn(state, reason); } catch (e) { console.error('[TimeMate] subscriber error', e); }
    });
  }

  /**
   * 立即写入 localStorage。
   * 数据量很小（几 KB），同步写入可以彻底避免「刚改完就关页面导致丢数据」。
   */
  function persist() {
    state.meta.updatedAt = Date.now();
    try {
      if (!canWrite()) {
        throw new Error('另一标签页已更新数据，请刷新后重试');
      }
      var text = JSON.stringify(state);
      localStorage.setItem(KEY, text);
      lastSaved = text;
      return true;
    } catch (e) {
      console.error('[TimeMate] 保存失败', e);
      if (window.Toast) Toast.show('本地存储写入失败（可能空间已满），请导出备份', 'error', 5000);
      return false;
    }
  }

  function load() {
    var raw = null;
    try {
      var txt = localStorage.getItem(KEY);
      lastSaved = txt;
      if (txt) raw = JSON.parse(txt);
    } catch (e) {
      console.error('[TimeMate] 读取本地数据失败', e);
    }
    /* 内置课表版（/class/ 那种）：页面上带了 window.__TM_SEED，
       只在本地还没有数据时用一次 —— 等于"第一次打开就已经有课表了"。
       之后一律用用户自己的数据，他自己改的课不会被内置数据覆盖。 */
    if (!raw && KEY === GUEST_KEY && typeof window !== 'undefined' && window.__TM_SEED) {
      try {
        raw = window.__TM_SEED;
        /* 已经用上了就把"这份课表问过了"记下来，免得下次启动又问
           "要不要用内置课表替换" —— 那会变成替换它自己。 */
        markSeedOffered(seedFingerprint(raw));
        console.log('[TimeMate] 使用内置课表初始化');
      } catch (e) {
        console.error('[TimeMate] 内置课表读取失败', e);
      }
    }
    state = normalize(raw);
    if (KEY !== GUEST_KEY) {
      var base = raw && raw.cloudBase;
      state.cloudBase = base && Number.isSafeInteger(base.revision) && base.revision >= 0 && typeof base.signature === 'string'
        ? { revision: base.revision, signature: base.signature, scope: base.scope === 'workspace-v2' ? base.scope : 'schedule-tasks-v1' }
        : { revision: 0, signature: cloudSignature(cloudData()) };
    }
    if (raw && raw.timemate === 'coursefile') {
      persist();
    }
    return state;
  }

  /* ----------------------------------------------------------------------
   * 数据安全网
   *
   * 数据只存在浏览器的本地存储里，所以有两种真实的丢数据方式：
   *   1) 浏览器数据被清掉 / 换设备 —— 只能靠导出的备份文件救回来
   *   2) 手滑点了「清空全部数据」或「覆盖导入」 —— 可以用快照原地撤销
   * 这里分别处理：记备份时间（用于提醒）+ 破坏性操作前留快照。
   * -------------------------------------------------------------------- */

  var SNAP_KEY = KEY + '.snapshot';

  var CLOUD_EXTRA_LISTS = ['events', 'plans', 'goals', 'grades', 'ledger'];

  function cloudScope() {
    return (state.cloudBase && state.cloudBase.scope) || 'schedule-tasks-v1';
  }

  function cloudData(scope) {
    var payload = {
      scope: scope || cloudScope(),
      settings: { semesterStart: state.settings.semesterStart, totalWeeks: state.settings.totalWeeks },
      periods: state.periods,
      courses: state.courses,
      tasks: state.tasks
    };
    if (payload.scope === 'workspace-v2') {
      payload.extras = { reviews: state.reviews, targetAvg: state.settings.targetAvg };
      CLOUD_EXTRA_LISTS.forEach(function (key) { payload.extras[key] = state[key] || []; });
    }
    return U.clone(payload);
  }

  function hasCloudExtras(data) {
    var extras = data ? data.extras : cloudData('workspace-v2').extras;
    return CLOUD_EXTRA_LISTS.some(function (key) { return extras[key].length > 0; }) ||
      Object.keys(extras.reviews).length > 0 || extras.targetAvg !== defaults().settings.targetAvg;
  }

  function copyCloudExtras(data, target) {
    var next = normalize(Object.assign({ settings: { targetAvg: data.extras.targetAvg } }, data.extras));
    CLOUD_EXTRA_LISTS.forEach(function (key) { target[key] = next[key]; });
    target.reviews = next.reviews;
    target.settings.targetAvg = next.settings.targetAvg;
  }

  function importGuestCloudExtras(data) {
    if (hasCloudExtras()) throw new Error('账号在这台设备上已有其他资料，已保留原内容');
    update(function (s) { copyCloudExtras(data, s); }, 'cloud:guest-extras');
  }

  function hasLocalOnlyData() {
    var initial = defaults().settings;
    var changedPreferences = ['studentName', 'school', 'showWeekend', 'theme', 'notify'].some(function (key) {
      return cloudSignature(state.settings[key]) !== cloudSignature(initial[key]);
    });
    return changedPreferences || (cloudScope() !== 'workspace-v2' && hasCloudExtras());
  }

  // Postgres JSONB can return object keys in a different order.
  function cloudSignature(data) {
    return JSON.stringify(data, function (key, value) {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
      var sorted = Object.create(null);
      Object.keys(value).sort().forEach(function (name) { sorted[name] = value[name]; });
      return sorted;
    });
  }

  function workspaceStamp(includeRecovery) {
    // Background sync and backup reminders can change metadata without changing user data.
    var data = Object.assign({}, state, { settings: Object.assign({}, state.settings) });
    delete data.meta;
    delete data.notified;
    delete data.cloudBase;
    delete data.ledgerSync;
    delete data.settings.lastBackupAt;
    delete data.settings.backupSnoozeUntil;
    return {
      version: workspaceVersion,
      data: cloudSignature(data),
      recovery: includeRecovery ? localStorage.getItem(SNAP_KEY) : undefined
    };
  }

  function assertWorkspaceUnchanged(stamp) {
    var current = workspaceStamp(stamp.recovery !== undefined);
    if (current.version !== stamp.version || current.data !== stamp.data ||
        current.recovery !== stamp.recovery || !canWrite()) {
      throw new Error('工作区数据已变化，请重新打开确认窗口后再操作');
    }
  }

  function useCloudAccount(account, writeAllowed) {
    var key = account ? 'timemate.cloud.v1.' + account : GUEST_KEY;
    if (key === KEY) return;
    KEY = key;
    workspaceVersion++;
    SNAP_KEY = key + '.snapshot';
    lastSaved = null;
    cloudWriteAllowed = account ? writeAllowed : null;
    load();
    emit('cloud:account');
  }

  function cloudBase() {
    if (!state.cloudBase) throw new Error('请先登录云端账号');
    return U.clone(state.cloudBase);
  }

  function clearCloudCache() {
    if (KEY === GUEST_KEY || !canWrite()) {
      throw new Error('本机数据已在另一标签页变化，请重新核对后再清除');
    }
    localStorage.removeItem(SNAP_KEY);
    localStorage.removeItem(KEY);
  }

  function recordCloudRevision(data, revision) {
    cloudBase();
    update(function (s) {
      s.cloudBase = { revision: revision, scope: data.scope, signature: cloudSignature(data) };
    }, 'cloud:revision');
  }

  function applyCloudData(data, revision, keepSnapshot) {
    cloudBase();
    var next = normalize(data);
    function apply() {
      update(function (s) {
        s.settings.semesterStart = next.settings.semesterStart;
        s.settings.totalWeeks = next.settings.totalWeeks;
        s.periods = next.periods;
        s.courses = next.courses;
        s.tasks = next.tasks;
        if (data.scope === 'workspace-v2') copyCloudExtras(data, s);
        s.cloudBase = { revision: revision, scope: data.scope, signature: cloudSignature(cloudData(data.scope)) };
      }, 'cloud:pull');
    }
    if (keepSnapshot) withRecovery('采用云端版本前', apply);
    else apply();
  }

  function hasData() {
    return ['courses', 'tasks'].concat(CLOUD_EXTRA_LISTS).some(function (key) {
      return (state[key] || []).length > 0;
    }) || Object.keys(state.reviews || {}).length > 0;
  }

  /** 破坏性操作前留一份快照（当前数据为空就不留）。reason 说明来源。 */
  function snapshotSave(reason, includeEmpty) {
    if (!includeEmpty && !hasData()) return false;
    try {
      writeRecovery(reason);
      return true;
    } catch (e) {
      return false;
    }
  }

  function writeRecovery(reason) {
    if (!canWrite()) throw new Error('本机数据或账号已变化');
    var value = JSON.stringify({ at: Date.now(), reason: reason || '', data: state });
    localStorage.setItem(SNAP_KEY, value);
    return value;
  }

  function withRecovery(reason, apply) {
    var key = SNAP_KEY;
    var previous, written;
    try {
      previous = localStorage.getItem(key);
      written = writeRecovery(reason);
    } catch (e) {
      throw new Error('无法保存本机恢复点，已保留原数据。请先导出备份或刷新后重试');
    }
    try {
      return apply();
    } catch (error) {
      // Leave another tab's recovery point alone.
      try {
        if (localStorage.getItem(key) === written) {
          if (previous === null) localStorage.removeItem(key);
          else localStorage.setItem(key, previous);
        }
      } catch (ignored) {}
      throw error;
    }
  }

  /** 快照信息（没有则 null） */
  function snapshotInfo() {
    try {
      var raw = localStorage.getItem(SNAP_KEY);
      if (!raw) return null;
      var o = JSON.parse(raw);
      if (!o || !o.data) return null;
      var d = o.data;
      return {
        at: o.at, reason: o.reason || '',
        courses: (d.courses || []).length,
        tasks: (d.tasks || []).length,
        plans: (d.plans || []).length
      };
    } catch (e) { return null; }
  }

  /** 用快照恢复（会先把当前状态也存成快照，恢复错了还能退回来） */
  function snapshotRestore() {
    if (KEY !== GUEST_KEY && !canWrite()) throw new Error('本机数据或账号已变化，请刷新后重试');
    var raw = null;
    try { raw = localStorage.getItem(SNAP_KEY); } catch (e) { raw = null; }
    if (!raw) throw new Error('没有可恢复的数据');
    var o = JSON.parse(raw);
    var data = backupData(o);
    replaceAll(data, 'restore', '恢复前的状态');
    return state;
  }

  /** 记下「刚导出过备份」 */
  function markBackedUp() {
    update(function (s) { s.settings.lastBackupAt = Date.now(); }, 'backup');
  }

  /**
   * 该不该提醒备份？返回 null = 不用提醒。
   * 规则：有数据 +（从没备份过 或 超过 7 天没备份）+ 不在「稍后」期内。
   */
  function backupReminder() {
    var s = state.settings;
    if (!hasData()) return null;
    var last = s.lastBackupAt || 0;
    if ((s.backupSnoozeUntil || 0) > Date.now()) return null;
    /* 7 天提醒一次：数据只在本机，清浏览器数据 / 换设备都会丢，\
       手机上的浏览器还可能被系统自动清理（iOS 长期不访问会清掉站点数据）。 */
    if (last && Date.now() - last < 7 * 86400000) return null;
    return {
      never: !last,
      days: last ? Math.floor((Date.now() - last) / 86400000) : 0,
      courses: state.courses.length,
      tasks: state.tasks.length,
      plans: state.plans.length,
      ledger: ledger().length
    };
  }

  /** 「稍后再说」：N 天内不再提醒 */
  function snoozeBackup(days) {
    update(function (s) { s.settings.backupSnoozeUntil = Date.now() + (days || 3) * 86400000; }, 'snooze');
  }

  function get() { return state; }
  function settings() { return state.settings; }
  function periods() { return state.periods; }

  /* ----------------------------------------------------------------------
   * 内置课表：本机已有数据时，问一次"要不要换成内置课表"
   *
   * 为什么需要：给同学准备的"含课表单文件"（/class/ 也是同一套机制）只在
   * **本机没有数据**时才会用内置课表 —— 这是对的（不能覆盖用户自己的课）。
   * 但如果对方以前用过 TimeMate（哪怕只剩一条测试数据），内置课表就静默不生效，
   * 对方只会觉得"你发给我的文件是坏的"。
   *   实测踩到：同事机器上 file:// 里有一条旧的垃圾课程（把一个 JSON 文件当课表
   *   文本粘进去过），于是打开含课表的文件后看到的还是那条垃圾课，完全看不出原因。
   *
   * 所以：本机有数据 + 文件带内置课表 + **这份课表还没问过** → 问一次。
   * 用指纹（课程内容 + 开学日期）记"问过没"，换了新课表会再问一次。
   * 替换前留快照，设置页能撤销。
   * -------------------------------------------------------------------- */

  var SEED_KEY = 'timemate.seedOffered';

  function seedState() {
    if (typeof window === 'undefined' || !window.__TM_SEED) return null;
    return window.__TM_SEED;
  }

  /** 课表指纹：课程内容或开学日期变了就变（djb2，只需要"变了就不同"） */
  function seedFingerprint(seed) {
    var s = seed || seedState();
    if (!s) return '';
    var str = (s.courses || []).map(function (c) {
      return [c.name, c.day, c.startPeriod, c.span, c.weekExpr].join(',');
    }).join('|') + '#' + ((s.settings && s.settings.semesterStart) || '');
    var h = 5381;
    for (var i = 0; i < str.length; i++) h = ((h * 33) ^ str.charCodeAt(i)) >>> 0;
    return h.toString(36);
  }

  function seedOffered(fp) {
    try { return localStorage.getItem(SEED_KEY) === fp; } catch (e) { return true; }  // 读不到就别打扰
  }

  function markSeedOffered(fp) {
    try { localStorage.setItem(SEED_KEY, String(fp)); } catch (e) { /* 无痕模式等，忽略 */ }
  }

  /**
   * 要不要问用户？三种情况同时成立才问：
   *   ① 这个文件带内置课表  ② 本机已经有数据（所以内置课表没被采用）  ③ 这份课表没问过
   * 返回 null = 不用问；否则返回提示要用到的数字。
   */
  function seedPending() {
    var seed = KEY === GUEST_KEY && seedState();
    if (!seed || !hasData()) return null;
    var fp = seedFingerprint(seed);
    if (seedOffered(fp)) return null;
    return {
      fingerprint: fp,
      seedCourses: (seed.courses || []).length,
      localCourses: state.courses.length,
      localTasks: state.tasks.length,
      localPlans: state.plans.length
    };
  }

  /** 用内置课表替换本机数据（先留快照，设置页可撤销）。返回是否成功。 */
  function applySeed() {
    var seed = KEY === GUEST_KEY && seedState();
    if (!seed) return false;
    var fp = seedFingerprint(seed);
    replaceAll(seed, 'seed', '用内置课表替换前');
    markSeedOffered(fp);
    return true;
  }

  /** 用户选了「保留我的数据」：这份课表以后不再问 */
  function dismissSeed() { markSeedOffered(seedFingerprint()); }

  /** 把作息恢复成本校默认（广财佛山校区）。老数据里存的是旧作息，用它一键套过来。 */
  function resetPeriods() {
    update(function (st) { st.periods = defaultPeriods(); });
    return state.periods;
  }

  function subscribe(fn) {
    subs.push(fn);
    return function () {
      var i = subs.indexOf(fn);
      if (i >= 0) subs.splice(i, 1);
    };
  }

  /** 所有写操作的统一入口 */
  function update(mutator, reason) {
    var previous = U.clone(state);
    var r;
    try {
      r = mutator(state);
      if (!persist()) throw new Error('本地保存失败，请导出备份或刷新后重试');
    } catch (e) { state = previous; throw e; }
    emit(reason || 'update');
    return r;
  }

  function replaceAll(next, reason, recoveryReason) {
    var previous = state;
    var replacement = normalize(next);
    // 备份来自另一设备时不能把它的同步身份带进本机；导入的账目视为本机修改。
    replacement.ledgerSync = previous.ledgerSync;
    if (previous.cloudBase) replacement.cloudBase = previous.cloudBase;
    withRecovery(recoveryReason || '导入新数据前', function () {
      state = replacement;
      if (!persist()) { state = previous; throw new Error('修改未保存，请刷新后重试'); }
      emit(reason || 'replace');
    });
  }

  /* ---------- 查询辅助 ---------- */

  function currentWeek() {
    var s = state.settings;
    return U.weekOf(U.today(), s.semesterStart, s.totalWeeks, false);
  }

  function courseById(id) {
    if (!id) return null;
    for (var i = 0; i < state.courses.length; i++) if (state.courses[i].id === id) return state.courses[i];
    return null;
  }

  function taskById(id) {
    for (var i = 0; i < state.tasks.length; i++) if (state.tasks[i].id === id) return state.tasks[i];
    return null;
  }

  /** 新增或更新一条科目目标（同名覆盖） */
  function saveGoal(g) {
    var item = normGoal(g);
    update(function (s) {
      s.goals = s.goals || [];
      var i = -1;
      for (var k = 0; k < s.goals.length; k++) {
        if (s.goals[k].id === item.id || s.goals[k].courseName === item.courseName) { i = k; break; }
      }
      if (i >= 0) { item.id = s.goals[i].id; s.goals[i] = item; }
      else s.goals.push(item);
    }, 'goal:save');
    return item;
  }
  function removeGoal(id) {
    update(function (s) {
      s.goals = (s.goals || []).filter(function (x) { return x.id !== id; });
    }, 'goal:remove');
  }


  function planById(id) {
    for (var i = 0; i < state.plans.length; i++) if (state.plans[i].id === id) return state.plans[i];
    return null;
  }

  /* ---------- 成绩 ---------- */

  function grades() { return state.grades || []; }

  function gradeById(id) {
    var a = grades();
    for (var i = 0; i < a.length; i++) if (a[i].id === id) return a[i];
    return null;
  }

  /**
   * 新增或更新一条成绩。
   * 课程名去掉首尾空格后**同名视为同一条**（和 saveGoal 一致）——
   * 否则"高等数学A(2)"和"高等数学A(2) "会各算一份学分，加权直接翻倍出错。
   */
  function saveGrade(g) {
    var item = normGrade(g);
    if (!item.name) throw new Error('课程名不能为空');
    update(function (s) {
      s.grades = s.grades || [];
      var key = item.name.trim();
      var i = -1;
      for (var k = 0; k < s.grades.length; k++) {
        if (s.grades[k].id === item.id || String(s.grades[k].name).trim() === key) { i = k; break; }
      }
      if (i >= 0) { item.id = s.grades[i].id; s.grades[i] = item; }
      else s.grades.push(item);
    }, 'grade:save');
    return item;
  }

  function removeGrade(id) {
    update(function (s) {
      s.grades = (s.grades || []).filter(function (x) { return x.id !== id; });
    }, 'grade:remove');
  }

  /** 某一天（Date）的课程安排，按开始节次排序 */
  function coursesOn(date) {
    var s = state.settings;
    var w = U.weekOf(date, s.semesterStart, s.totalWeeks, false);
    var day = ((date.getDay() + 6) % 7) + 1;
    return state.courses.filter(function (c) {
      if (c.day !== day) return false;
      var weeks = U.parseWeeks(c.weekExpr, s.totalWeeks);
      return weeks.indexOf(w) >= 0;
    }).sort(function (a, b) { return a.startPeriod - b.startPeriod; });
  }

  /** 课程在第 w 周、星期 day 的节次时间区间 -> {start:Date, end:Date} */
  function courseTimeRange(course, date, periodsList) {
    var ps = periodsList || state.periods;
    /* 作息被清空、或课程节次越界时，不能直接下标取——取到 undefined 就会崩。
       退化成"当天零点到零点"的空区间，界面照常显示，不会整页打不开。 */
    if (!ps || !ps.length) {
      var zero = new Date(date.getFullYear(), date.getMonth(), date.getDate());
      return { start: zero, end: new Date(zero.getTime()) };
    }
    var startP = ps[course.startPeriod - 1] || ps[ps.length - 1];
    var endP = ps[Math.min(course.startPeriod - 1 + course.span - 1, ps.length - 1)] || startP;
    var base = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    var sm = U.timeToMin(startP.start);
    var em = U.timeToMin(endP.end);
    var st = new Date(base.getTime()); st.setHours(0, sm, 0, 0);
    var en = new Date(base.getTime()); en.setHours(0, em, 0, 0);
    return { start: st, end: en };
  }

  function activeCourses() {
    var s = state.settings;
    var w = U.weekOf(U.today(), s.semesterStart, s.totalWeeks, false);
    return state.courses.filter(function (c) {
      return U.parseWeeks(c.weekExpr, s.totalWeeks).indexOf(w) >= 0;
    });
  }

  /** 同一格（同一天且节次重叠）的冲突课程 */
  function findConflicts(course, ignoreId) {
    var a1 = course.startPeriod, a2 = course.startPeriod + course.span - 1;
    var w1 = U.parseWeeks(course.weekExpr, state.settings.totalWeeks);
    return state.courses.filter(function (c) {
      if (c.id === ignoreId || c.id === course.id) return false;
      if (c.day !== course.day) return false;
      var b1 = c.startPeriod, b2 = c.startPeriod + c.span - 1;
      if (a2 < b1 || b2 < a1) return false;
      var w2 = U.parseWeeks(c.weekExpr, state.settings.totalWeeks);
      return w1.some(function (w) { return w2.indexOf(w) >= 0; });
    });
  }

  /* ---------- 导入 / 导出 ---------- */

  function backupCopy(source) {
    var data = U.clone(source);
    delete data.ledgerSync;
    delete data.cloudBase;
    return data;
  }

  function exportObject(includeRecovery) {
    var backup = {
      app: APP_TAG,
      version: 1,
      exportedAt: new Date().toISOString(),
      data: backupCopy(state)
    };
    if (includeRecovery) {
      var saved = localStorage.getItem(SNAP_KEY);
      if (saved) {
        var snapshot = JSON.parse(saved);
        backup.recovery = { at: snapshot.at, data: backupCopy(backupData(snapshot)) };
      }
    }
    return backup;
  }

  function exportText(includeRecovery) {
    return JSON.stringify(exportObject(includeRecovery), null, 2);
  }

  function isCourseFile(parsed) {
    var data = parsed && (parsed.data || parsed);
    if (!data || typeof data !== 'object') return false;
    if (data.timemate === 'coursefile' || parsed.timemate === 'coursefile') return true;
    return Array.isArray(data.courses) && !['tasks', 'events', 'plans', 'goals', 'reviews', 'grades', 'ledger'].some(function (key) {
      return Object.prototype.hasOwnProperty.call(data, key);
    });
  }

  function backupData(parsed) {
    var data = parsed && (parsed.data || parsed);
    var arrays = ['courses', 'tasks'].concat(CLOUD_EXTRA_LISTS);
    var objects = ['settings', 'reviews'];
    function contains(key) { return Object.prototype.hasOwnProperty.call(data, key); }
    function isObject(value) { return value && typeof value === 'object' && !Array.isArray(value); }
    if (!isObject(data) || !arrays.concat(objects).some(contains)) {
      throw new Error('文件内容不像 TimeMate 备份');
    }
    if (arrays.some(function (key) { return contains(key) && !Array.isArray(data[key]); }) ||
        objects.some(function (key) { return contains(key) && !isObject(data[key]); }) ||
        (contains('periods') && !Array.isArray(data.periods))) {
      throw new Error('备份中的数据格式无效，已保留原数据');
    }
    return data;
  }

  /** 接受 TimeMate 导出文件，也接受裸数据对象。课表文件只能追加课程。 */
  function importText(text) {
    var parsed;
    try { parsed = JSON.parse(text); } catch (e) {
      throw new Error('不是合法的 JSON 文件');
    }
    var data = parsed && parsed.data ? parsed.data : parsed;
    if (isCourseFile(parsed)) {
      if (!Array.isArray(data.courses)) throw new Error('课表文件缺少课程列表');
      var courses = data.courses.filter(function (course) { return course && String(course.name || '').trim(); })
        .map(function (course) { return normCourse(Object.assign({}, course, { id: U.uid('c') })); });
      if (courses.length) update(function (s) { s.courses = s.courses.concat(courses); }, 'courses:import');
      return state;
    }
    replaceAll(backupData(parsed), 'import');
    return state;
  }

  function stats() {
    return {
      courses: state.courses.length,
      tasks: state.tasks.length,
      tasksOpen: state.tasks.filter(function (t) { return !t.done; }).length,
      plans: state.plans.length,
      grades: (state.grades || []).length,
      ledger: ledger().length,
      milestones: state.plans.reduce(function (n, p) { return n + p.milestones.length; }, 0)
    };
  }

  /* ---------- 示例数据 ---------- */

  function seed() {
    if (KEY !== GUEST_KEY) throw new Error('请先退出云端账号，再试用本机示例数据');
    var s = defaults();
    var mon = U.startOfWeek(U.today());
    s.settings.semesterStart = U.fmtYMD(U.addDays(mon, -5 * 7)); // 今天 = 第 6 周
    s.settings.studentName = '同学';
    s.settings.totalWeeks = 18;

    var C = function (name, teacher, location, day, startPeriod, span, weekExpr, color, note) {
      return normCourse({
        name: name, teacher: teacher, location: location, day: day,
        startPeriod: startPeriod, span: span, weekExpr: weekExpr,
        color: color, note: note || ''
      });
    };

    s.courses = [
      C('高等数学 A(2)', '张伟', '教三 201', 1, 1, 2, '1-16', PALETTE[0]),
      C('大学英语（四）', 'Emily Chen', '外语楼 305', 1, 3, 2, '1-16', PALETTE[1]),
      C('线性代数', '刘敏', '教二 108', 2, 1, 2, '1-16', PALETTE[2]),
      C('数据结构与算法', '王强', '计算机楼 402', 2, 5, 2, '1-16', PALETTE[3]),
      C('数据结构实验', '王强', '计算机楼 机房A', 2, 7, 2, '2-16双', PALETTE[3]),
      C('大学物理', '陈立', '教一 303', 3, 1, 2, '1-16', PALETTE[4]),
      C('计算机网络', '赵鹏', '计算机楼 401', 3, 5, 2, '1-16', PALETTE[5]),
      C('体育（羽毛球）', '孙老师', '体育馆', 4, 3, 2, '1-16', PALETTE[6]),
      C('形势与政策', '李娜', '教三 105', 4, 5, 1, '1-16单', PALETTE[7]),
      C('概率论与数理统计', '周涛', '教二 210', 5, 1, 2, '1-16', PALETTE[0]),
      C('计算机网络实验', '赵鹏', '计算机楼 机房B', 5, 7, 2, '3-15单', PALETTE[5])
    ];

    var cMath = s.courses[0].id, cEng = s.courses[1].id,
      cDS = s.courses[3].id, cNet = s.courses[6].id, cPhy = s.courses[5].id;

    function due(dayOffset, hh, mm) {
      var d = U.addDays(U.today(), dayOffset);
      var H = (hh == null) ? 23 : hh;
      var M = (mm == null) ? 59 : mm;
      d.setHours(H, M, 0, 0);
      return U.fmtYMD(d) + 'T' + U.pad2(H) + ':' + U.pad2(M);
    }

    s.tasks = [
      normTask({ title: '高数作业 第7章 习题 7.1-7.20', courseId: cMath, due: due(0, 22, 0), priority: 3, est: 2 }),
      normTask({ title: '数据结构 Lab2：二叉搜索树', courseId: cDS, due: due(1, 23, 59), priority: 3, est: 4, note: '需要提交源码 + 实验报告' }),
      normTask({ title: '英语 Unit 6 听力练习', courseId: cEng, due: due(2, 20, 0), priority: 2, est: 1 }),
      normTask({ title: '大物实验预习报告', courseId: cPhy, due: due(3, 23, 59), priority: 2, est: 1.5 }),
      normTask({ title: '计算机网络 第4章 课后题', courseId: cNet, due: due(5, 23, 59), priority: 2, est: 2 }),
      normTask({ title: '概率论作业 3', courseId: s.courses[9].id, due: due(7, 22, 0), priority: 1, est: 1.5 }),
      normTask({ title: '归还图书馆借书', courseId: null, due: due(-1, 18, 0), priority: 2, est: 0.2, note: '已逾期示例：记得去还' }),
      normTask({ title: '整理上周课堂笔记', courseId: null, due: due(0, 21, 0), priority: 1, est: 1 }),
      normTask({ title: '选课系统确认下学期课程', courseId: null, due: due(9, 23, 59), priority: 1, est: 0.5 })
    ];

    var examDate = U.addDays(mon, 4 * 7); // 4 周后
    var projEnd = U.addDays(mon, 2 * 7 + 3);

    s.plans = [
      normPlan({
        title: '数据结构课程设计', type: 'project', courseId: cDS,
        start: U.fmtYMD(mon), end: U.fmtYMD(projEnd), color: PALETTE[3],
        note: '最终交付：可运行程序 + 设计文档 + 答辩 PPT',
        milestones: [
          { title: '确定选题与需求', date: U.fmtYMD(mon), done: true },
          { title: '完成核心模块编码', date: U.fmtYMD(U.addDays(mon, 7)), done: false },
          { title: '测试与文档撰写', date: U.fmtYMD(U.addDays(mon, 14)), done: false },
          { title: '答辩演示', date: U.fmtYMD(projEnd), done: false }
        ]
      }),
      normPlan({
        title: '期末考试周', type: 'exam', courseId: null,
        start: U.fmtYMD(examDate), end: U.fmtYMD(U.addDays(examDate, 6)), color: PALETTE[5],
        note: '高数 / 线代 / 大物 / 计网 / 概率论 共 5 门',
        milestones: [
          { title: '高数：错题重做一轮', date: U.fmtYMD(U.addDays(examDate, -14)), done: false },
          { title: '计网：背诵协议栈', date: U.fmtYMD(U.addDays(examDate, -7)), done: false },
          { title: '大物：公式卡整理', date: U.fmtYMD(U.addDays(examDate, -10)), done: false }
        ]
      }),
      normPlan({
        title: '英语六级冲刺', type: 'goal', courseId: cEng,
        start: U.fmtYMD(mon), end: U.fmtYMD(U.addDays(mon, 9 * 7)), color: PALETTE[1],
        note: '目标 550+，每天 30 分钟听力 + 每周一套真题',
        milestones: [
          { title: '背完核心词汇 2000', date: U.fmtYMD(U.addDays(mon, 21)), done: false },
          { title: '真题 1-6 套', date: U.fmtYMD(U.addDays(mon, 42)), done: false },
          { title: '模考 2 次', date: U.fmtYMD(U.addDays(mon, 56)), done: false }
        ]
      })
    ];

    replaceAll(s, 'seed', '载入示例数据前');
    return s;
  }

  function clearAll() {
    var s = defaults();
    s.settings.semesterStart = state.settings.semesterStart;
    s.settings.totalWeeks = state.settings.totalWeeks;
    s.periods = state.periods;
    replaceAll(s, 'clear', '清空全部数据前');
  }

  return {
    get KEY() { return KEY; },
    get workspaceVersion() { return workspaceVersion; },
    workspaceStamp: workspaceStamp,
    assertWorkspaceUnchanged: assertWorkspaceUnchanged,
    cloudData: cloudData,
    cloudScope: cloudScope,
    hasCloudExtras: hasCloudExtras,
    importGuestCloudExtras: importGuestCloudExtras,
    clearCloudCache: clearCloudCache,
    hasLocalOnlyData: hasLocalOnlyData,
    hasData: hasData,
    cloudSignature: cloudSignature,
    cloudBase: cloudBase,
    useCloudAccount: useCloudAccount,
    recordCloudRevision: recordCloudRevision,
    applyCloudData: applyCloudData,
    PALETTE: PALETTE,
    GRADE_LEVELS: GRADE_LEVELS,
    LEDGER_CATEGORIES: LEDGER_CATEGORIES,
    ledgerDate: ledgerDate,
    moneyCents: moneyCents,
    ledger: ledger,
    ledgerById: ledgerById,
    normLedgerEntry: normLedgerEntry,
    ledgerSyncState: ledgerSyncState,
    commitLedgerSync: commitLedgerSync,
    saveLedgerEntry: saveLedgerEntry,
    importLedgerEntries: importLedgerEntries,
    removeLedgerEntry: removeLedgerEntry,
    defaults: defaults,
    normalize: normalize,
    load: load,
    get: get,
    settings: settings,
    periods: periods,
    resetPeriods: resetPeriods,
    snapshotSave: snapshotSave,
    snapshotInfo: snapshotInfo,
    snapshotRestore: snapshotRestore,
    withRecovery: withRecovery,
    markBackedUp: markBackedUp,
    backupReminder: backupReminder,
    snoozeBackup: snoozeBackup,
    subscribe: subscribe,
    update: update,
    replaceAll: replaceAll,
    currentWeek: currentWeek,
    courseById: courseById,
    taskById: taskById,
    goals: function () { return state.goals || []; },
    saveGoal: saveGoal,
    removeGoal: removeGoal,
    planById: planById,
    grades: grades,
    gradeById: gradeById,
    saveGrade: saveGrade,
    removeGrade: removeGrade,
    seedPending: seedPending,
    applySeed: applySeed,
    dismissSeed: dismissSeed,
    events: function () { return state.events || []; },
    eventById: function (id) {
      return (state.events || []).filter(function (e) { return e.id === id; })[0] || null;
    },
    reviews: function () { return state.reviews || {}; },
    coursesOn: coursesOn,
    courseTimeRange: courseTimeRange,
    activeCourses: activeCourses,
    findConflicts: findConflicts,
    exportText: exportText,
    backupData: backupData,
    isCourseFile: isCourseFile,
    importText: importText,
    stats: stats,
    seed: seed,
    clearAll: clearAll
  };
})();
