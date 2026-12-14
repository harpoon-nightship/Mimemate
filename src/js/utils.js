/* ==========================================================================
 * TimeMate · utils.js
 * 纯函数工具：日期、周次、节次、周次表达式解析、格式化
 * 不依赖任何其他模块，必须最先加载。
 * ========================================================================== */
var U = (function () {
  'use strict';

  var DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
  var DAY_SHORT = ['一', '二', '三', '四', '五', '六', '日'];

  var pad2 = function (n) { return String(n).padStart(2, '0'); };

  /* ---------- 日期基础 ---------- */

  /** Date -> "YYYY-MM-DD"（本地时区） */
  function dateKey(d) {
    d = d instanceof Date ? d : new Date(d);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  /** "YYYY-MM-DD" 或 "YYYY-MM-DDTHH:mm" -> Date（本地时区，不用 UTC 解析） */
  function parseDateTime(s) {
    if (!s) return null;
    if (s instanceof Date) return s;
    var m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/.exec(String(s));
    if (!m) return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), 0, 0);
  }

  function today() {
    var d = new Date();
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function addDays(d, n) {
    var x = new Date(d.getTime());
    x.setDate(x.getDate() + n);
    return x;
  }

  /** 该日期所在周的周一（周一为一周之始）。日期非法时按"今天"算，不抛异常。 */
  function startOfWeek(d) {
    var x = d instanceof Date ? new Date(d.getTime()) : parseDateTime(d);
    if (!x || isNaN(x.getTime())) x = today();
    x.setHours(0, 0, 0, 0);
    var dow = (x.getDay() + 6) % 7; // 周一=0 ... 周日=6
    return addDays(x, -dow);
  }

  function startOfMonth(d) {
    return new Date(d.getFullYear(), d.getMonth(), 1);
  }

  function daysBetween(a, b) {
    // 按“自然日”计算差值，避开夏令时/时分秒干扰。
    // 参数可能是 null 或非法字符串（脏数据、手改过的备份），此时返回 0 —— 不能让调用方崩。
    var A = a instanceof Date ? a : parseDateTime(a);
    var B = b instanceof Date ? b : parseDateTime(b);
    if (!A || !B) return 0;
    A = new Date(A.getFullYear(), A.getMonth(), A.getDate());
    B = new Date(B.getFullYear(), B.getMonth(), B.getDate());
    return Math.round((B - A) / 86400000);
  }

  /* ---------- 学期周次 ---------- */

  /**
   * 计算某天属于学期第几周。
   * @returns {number} 1..totalWeeks；不在学期内返回 <=0 或 >totalWeeks（会被夹取）
   */
  function weekOf(dateStr, semStart, totalWeeks, clamp) {
    var start = parseDateTime(semStart);
    var d = parseDateTime(dateStr);
    if (!start || !d) return 1;
    var w = Math.floor(daysBetween(startOfWeek(start), startOfWeek(d)) / 7) + 1;
    if (clamp && totalWeeks) {
      if (w < 1) w = 1;
      if (w > totalWeeks) w = totalWeeks;
    }
    return w;
  }

  /** 第 n 周周一的日期 */
  /** 第 n 周的周一。学期起始日期非法（空/乱写）时按"今天那一周"算，不抛异常。 */
  function mondayOfWeek(n, semStart) {
    var start = startOfWeek(parseDateTime(semStart) || today());
    return addDays(start, (n - 1) * 7);
  }

  function fmtMD(d) {
    return (d.getMonth() + 1) + '月' + d.getDate() + '日';
  }

  function fmtYMD(d) {
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function fmtHM(d) {
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function fmtDateTime(s) {
    var d = parseDateTime(s);
    if (!d) return '';
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + fmtHM(d);
  }

  /** 把分钟数转成 "3小时20分" */
  function humanDuration(ms) {
    var min = Math.round(ms / 60000);
    if (min < 1) return '不到 1 分钟';
    var d = Math.floor(min / 1440);
    var h = Math.floor((min % 1440) / 60);
    var m = min % 60;
    var out = [];
    if (d) out.push(d + ' 天');
    if (h) out.push(h + ' 小时');
    if (m && !d) out.push(m + ' 分钟');
    return out.join(' ') || '不到 1 分钟';
  }

  /**
   * 倒计时描述。
   * @returns {{ms:number, text:string, level:string}} level: over | urgent | soon | normal
   */
  function countdown(target, now) {
    var t = parseDateTime(target);
    if (!t) return { ms: 0, text: '', level: 'normal' };
    now = now || new Date();
    var ms = t - now;
    var level = 'normal';
    if (ms < 0) level = 'over';
    else if (ms <= 12 * 3600000) level = 'urgent';
    else if (ms <= 72 * 3600000) level = 'soon';
    var text = ms < 0 ? '已逾期 ' + humanDuration(-ms) : '还剩 ' + humanDuration(ms);
    return { ms: ms, text: text, level: level };
  }

  /* ---------- 节次 ---------- */

  function timeToMin(hhmm) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(hhmm || '').trim());
    if (!m) return 0;
    var h = +m[1], mi = +m[2];
    if (h > 23 || mi > 59) return 0;   // "25:99" 这种脏数据别算成 1599 分钟，会把时间轴搞乱
    return h * 60 + mi;
  }

  function minToTime(min) {
    min = ((min % 1440) + 1440) % 1440;
    return pad2(Math.floor(min / 60)) + ':' + pad2(min % 60);
  }

  /* ---------- 周次表达式 ---------- */
  /**
   * 支持写法：
   *   "1-16"      1 到 16 周
   *   "1-16单"    1-16 周中的单周
   *   "1-16双"    1-16 周中的双周
   *   "1,3,5-9"   枚举 + 区间混合
   *   "全" / ""   全部周次
   * @returns {number[]} 去重升序周次数组
   */
  function parseWeeks(expr, totalWeeks) {
    totalWeeks = totalWeeks || 20;
    var s = String(expr == null ? '' : expr).trim().replace(/\s+/g, '');
    /* 注意：formatWeeks() 会把"整个学期"显示成「全学期」，
       所以这里必须认这个词 —— 否则"显示出来的东西自己解析不回去"，
       用户新建课程（默认就是全学期）一保存就报周次无效。 */
    if (!s || s === '*' ||
        s === '全' || s === '全部' || s === '全学期' || s === '整个学期' ||
        s === '全周' || s === '全部周' || s === '每周' || s === '都' || s === 'all') {
      return rangeArr(1, totalWeeks);
    }
    /* 「全学期单周」「全学期(单)」这种也认 */
    var fullParity = /^(全学期|整个学期|全|全部|all)[（(]?([单双])[)）]?$/.exec(s);
    if (fullParity) {
      var p = fullParity[2] === '单' ? 1 : 2;
      return rangeArr(1, totalWeeks).filter(function (w) { return (w % 2) === (p === 1 ? 1 : 0); });
    }
    /* formatWeeks() 输出的是「1-3,5,8,13 周」这种带「周」字的写法，
       而用户也可能手写「第1-16周」。这里统一剥掉包装字，
       否则又是一个"自己吐出来的读不回去"的 bug（实测被回归测试抓到）。 */
    s = s.replace(/^第/, '').replace(/周$/, '').replace(/学期$/, '');

    var parity = null;
    var last = s.slice(-1);
    if (last === '单') { parity = 1; s = s.slice(0, -1); }
    else if (last === '双') { parity = 2; s = s.slice(0, -1); }

    var set = Object.create(null);
    s.split(/[,，]/).forEach(function (part) {
      if (!part) return;
      var m = /^(\d+)(?:-(\d+))?$/.exec(part);
      if (!m) return;
      var a = parseInt(m[1], 10);
      var b = m[2] ? parseInt(m[2], 10) : a;
      if (b < a) { var t = a; a = b; b = t; }
      for (var w = a; w <= b; w++) {
        if (parity && (w % 2) !== (parity === 1 ? 1 : 0)) continue;
        if (w >= 1 && w <= totalWeeks) set[w] = true;
      }
    });
    return Object.keys(set).map(Number).sort(function (x, y) { return x - y; });
  }

  function rangeArr(a, b) {
    var out = [];
    for (var i = a; i <= b; i++) out.push(i);
    return out;
  }

  /** 把周次数组压回紧凑表达式，用于回显 */
  function formatWeeks(weeks, totalWeeks) {
    if (!weeks || !weeks.length) return '—';
    if (totalWeeks && weeks.length === totalWeeks) return '全学期';
    var sorted = weeks.slice().sort(function (a, b) { return a - b; });
    var parts = [];
    var i = 0;
    while (i < sorted.length) {
      var j = i;
      while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
      if (j - i >= 2) parts.push(sorted[i] + '-' + sorted[j]);
      else for (var k = i; k <= j; k++) parts.push(String(sorted[k]));
      i = j + 1;
    }
    return parts.join(',') + ' 周';
  }

  /** 周次数组是否构成规律的隔周（用于显示“单周/双周”标签） */
  function detectParity(weeks) {
    if (!weeks || weeks.length < 2) return '';
    var odd = weeks.every(function (w) { return w % 2 === 1; });
    var even = weeks.every(function (w) { return w % 2 === 0; });
    return odd ? '单' : (even ? '双' : '');
  }

  /* ---------- 杂项 ---------- */

  var _seq = 0;
  function uid(prefix) {
    _seq++;
    return (prefix || 'id') + '_' + Date.now().toString(36) + '_' + _seq.toString(36);
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function clamp(n, a, b) { return n < a ? a : (n > b ? b : n); }

  /** 深拷贝（结构化数据，够用） */
  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  /** 按 key 分组 */
  function groupBy(arr, keyFn) {
    var out = Object.create(null);
    arr.forEach(function (it) {
      var k = keyFn(it);
      (out[k] || (out[k] = [])).push(it);
    });
    return out;
  }

  function debounce(fn, ms) {
    var t = null;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  /* ---------- 触摸手势 ---------- */

  /**
   * 判断一次触摸滑动算不算"左右甩一下"。纯函数，方便单测。
   * @returns -1 往左滑（看下一周）/ 1 往右滑（看上一周）/ 0 不算
   *
   * 要求：横向位移够大、明显比纵向大（否则会把页面上下滚动误当成切周）、
   * 而且够快（慢慢拖一般是想选文字或做别的）。
   */
  function swipeDir(dx, dy, ms, opt) {
    opt = opt || {};
    var minX = opt.minX || 45;
    var ratio = opt.ratio || 1.5;
    var maxMs = opt.maxMs || 700;
    if (Math.abs(dx) < minX) return 0;
    if (Math.abs(dx) < Math.abs(dy) * ratio) return 0;
    if (ms > maxMs) return 0;
    return dx < 0 ? -1 : 1;
  }

  /**
   * 给元素绑"左右滑动"。
   * 只认触摸事件 —— 桌面鼠标拖动不触发，免得和选文字/拖拽打架。
   * @param {Element} el
   * @param {Object} h { onLeft, onRight, onMove(dx), onEnd(dir, dx) }
   */
  function onSwipe(el, h) {
    h = h || {};
    if (!el || !('ontouchstart' in window)) return;
    var x0 = 0, y0 = 0, t0 = 0, tracking = false;

    el.addEventListener('touchstart', function (e) {
      if (e.touches.length !== 1) { tracking = false; return; }
      // 落在按钮/下拉上时不接管（那是点击，不是滑动）
      if (e.target.closest && e.target.closest('button, a, select, input, textarea')) { tracking = false; return; }
      tracking = true;
      x0 = e.touches[0].clientX;
      y0 = e.touches[0].clientY;
      t0 = Date.now();
    }, { passive: true });

    el.addEventListener('touchmove', function (e) {
      if (!tracking || e.touches.length !== 1 || !h.onMove) return;
      var dx = e.touches[0].clientX - x0;
      if (Math.abs(dx) > Math.abs(e.touches[0].clientY - y0)) h.onMove(dx);
    }, { passive: true });

    el.addEventListener('touchend', function (e) {
      if (!tracking) return;
      tracking = false;
      var t = e.changedTouches && e.changedTouches[0];
      if (!t) return;
      var dir = swipeDir(t.clientX - x0, t.clientY - y0, Date.now() - t0);
      if (h.onEnd) h.onEnd(dir, t.clientX - x0);
      if (dir === -1 && h.onLeft) h.onLeft();
      else if (dir === 1 && h.onRight) h.onRight();
    }, { passive: true });

    el.addEventListener('touchcancel', function () {
      tracking = false;
      if (h.onEnd) h.onEnd(0, 0);
    }, { passive: true });
  }

  /* ----------------------------------------------------------------------
   * 版本号比较
   *
   * 版本号形如 '2026.10.17+138'（日期 + git 提交数），由 build.py 写进产物。
   *
   * 为什么需要它：以前「检查更新」只判断**相不相等**，于是本地比线上新的时候
   * 也会提示「有新版本」—— 实测：本地 +138、线上还停在 +123，一打开就弹
   * "有新版本 2026.10.14+123（你的是 2026.10.17+138）"，方向反了，
   * 还会把人引到更旧的下载页。现在只在线上的版本**更新**时才提示。
   * -------------------------------------------------------------------- */

  function parseVersion(v) {
    var m = String(v == null ? '' : v).match(/(\d{4})\.(\d{2})\.(\d{2})\s*\+\s*(\d+)/);
    if (!m) return null;
    return { y: +m[1], m: +m[2], d: +m[3], n: +m[4] };
  }

  /**
   * 比较两个版本号：a 比 b 新返回 1，一样返回 0，旧返回 -1。
   * 先比日期（年月日压成一个数），同一天再比 +后面的提交数。
   * 认不出来的版本号返回 0 —— 这种情况**不下结论**，免得误报"有新版"。
   */
  function compareVersion(a, b) {
    var pa = parseVersion(a), pb = parseVersion(b);
    if (!pa || !pb) return 0;
    var ka = pa.y * 10000 + pa.m * 100 + pa.d;
    var kb = pb.y * 10000 + pb.m * 100 + pb.d;
    if (ka !== kb) return ka > kb ? 1 : -1;
    if (pa.n !== pb.n) return pa.n > pb.n ? 1 : -1;
    return 0;
  }

  var localRelease = { version: '__VERSION__', builtAt: Number('__BUILT_AT__') };

  function compareRelease(a, b) {
    var order = compareVersion(a.version, b.version);
    if (order || a.version !== b.version) return order;
    if (!Number.isSafeInteger(a.builtAt) || a.builtAt <= 0 ||
        !Number.isSafeInteger(b.builtAt) || b.builtAt <= 0) return 0;
    return Math.sign(a.builtAt - b.builtAt);
  }

  return {
    DAY_NAMES: DAY_NAMES,
    DAY_SHORT: DAY_SHORT,
    pad2: pad2,
    dateKey: dateKey,
    parseDateTime: parseDateTime,
    today: today,
    addDays: addDays,
    startOfWeek: startOfWeek,
    startOfMonth: startOfMonth,
    daysBetween: daysBetween,
    weekOf: weekOf,
    mondayOfWeek: mondayOfWeek,
    fmtMD: fmtMD,
    fmtYMD: fmtYMD,
    fmtHM: fmtHM,
    fmtDateTime: fmtDateTime,
    humanDuration: humanDuration,
    countdown: countdown,
    timeToMin: timeToMin,
    minToTime: minToTime,
    parseWeeks: parseWeeks,
    formatWeeks: formatWeeks,
    detectParity: detectParity,
    rangeArr: rangeArr,
    uid: uid,
    esc: esc,
    clamp: clamp,
    clone: clone,
    groupBy: groupBy,
    debounce: debounce,
    swipeDir: swipeDir,
    onSwipe: onSwipe,
    parseVersion: parseVersion,
    compareVersion: compareVersion,
    localRelease: localRelease,
    compareRelease: compareRelease
  };
})();
