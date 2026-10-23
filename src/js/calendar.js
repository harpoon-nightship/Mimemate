/* ==========================================================================
 * TimeMate · calendar.js
 * 导出手机系统日历能直接订阅的 .ics 文件（iCalendar / RFC 5545）
 *
 * 为什么要有这个：课表只躺在 App 里，上课提醒就得靠 App 开着。
 * 导出成日历后，手机自带日历会在上课前弹提醒，锁屏也能看到。
 *
 * 几个按标准做、容易写错的地方（都按 CalConnect / RFC 5545 的建议处理）：
 *   1. 时间必须带时区：用 DTSTART;TZID=Asia/Shanghai + 一段最简 VTIMEZONE，
 *      不用"浮动本地时间"（那在不同时区的设备上会错）。
 *      上海 1991 年后没有夏令时，所以 VTIMEZONE 只需要一个 +0800 的 STANDARD。
 *   2. 折行按 **字节** 不超过 75 octets，续行以空格开头，而且**不能把一个
 *      UTF-8 汉字劈成两半**（一个汉字 3 字节，按字符数折行是常见 bug）。
 *   3. 换行必须是 CRLF。
 *   4. 文本里的 \ ; , 和换行要转义，否则日历软件会把备注截断。
 *   5. 每周一个 VEVENT，不用 RRULE：单双周、'1,3,5-9' 这种不规则周次都能准确表达，
 *      而且所有日历 App 都支持（RRULE 遇到不规则周次反而要拆成多条）。
 * ========================================================================== */
var Cal = (function () {
  'use strict';

  var CRLF = '\r\n';
  var TZID = 'Asia/Shanghai';
  var PRODID = '-//TimeMate//课表导出//CN';
  var FOLD_OCTETS = 75;

  /** iCalendar 文本转义：\ ; , 和换行 */
  function escText(s) {
    return String(s == null ? '' : s)
      .replace(/\\/g, '\\\\')
      .replace(/;/g, '\\;')
      .replace(/,/g, '\\,')
      .replace(/\r\n|\r|\n/g, '\\n');
  }

  /** UTF-8 字节数（折行要按字节算，不能按字符算） */
  function octets(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      if (c < 0x80) n += 1;
      else if (c < 0x800) n += 2;
      else if (c >= 0xd800 && c <= 0xdbff) { n += 4; i++; }  // 代理对（emoji）
      else n += 3;
    }
    return n;
  }

  /** 按 75 字节折行；续行以单个空格开头。逐字符累加，保证不劈开多字节字符。 */
  function fold(line) {
    if (octets(line) <= FOLD_OCTETS) return line;
    var out = [];
    var cur = '';
    var curBytes = 0;
    var limit = FOLD_OCTETS;
    for (var i = 0; i < line.length; i++) {
      var ch = line.charAt(i);
      var w = octets(ch);
      if (curBytes + w > limit) {
        out.push(cur);
        cur = ' ';                 // 续行前缀（这个空格也占 1 字节）
        curBytes = 1;
        limit = FOLD_OCTETS;
      }
      cur += ch;
      curBytes += w;
    }
    if (cur) out.push(cur);
    return out.join(CRLF);
  }

  function pad2(n) { return (n < 10 ? '0' : '') + n; }

  /** 本地时间 → 20260907T080000（配合 TZID 使用） */
  function stampLocal(date, hhmm) {
    return String(date.getFullYear()) + pad2(date.getMonth() + 1) + pad2(date.getDate()) +
      'T' + String(hhmm || '00:00').replace(':', '') + '00';
  }

  /** UTC 时间戳（DTSTAMP 要求 UTC） */
  function stampUtc(d) {
    return String(d.getUTCFullYear()) + pad2(d.getUTCMonth() + 1) + pad2(d.getUTCDate()) +
      'T' + pad2(d.getUTCHours()) + pad2(d.getUTCMinutes()) + pad2(d.getUTCSeconds()) + 'Z';
  }

  function vtimezone() {
    // 上海没有夏令时：一个 +0800 的 STANDARD 就够，且不需要 RRULE
    return [
      'BEGIN:VTIMEZONE',
      'TZID:' + TZID,
      'BEGIN:STANDARD',
      'DTSTART:19700101T000000',
      'TZOFFSETFROM:+0800',
      'TZOFFSETTO:+0800',
      'TZNAME:CST',
      'END:STANDARD',
      'END:VTIMEZONE'
    ];
  }

  function periodAt(periods, n) {
    var p = periods && periods[n - 1];
    return p || { start: '08:00', end: '08:45' };
  }

  /**
   * 生成 .ics 文本
   * @param {Object} opts
   *   courses  课程数组（{id,name,teacher,location,day,startPeriod,span,weekExpr,note}）
   *   periods  作息（[{index,start,end}]）
   *   semStart 开学第一周的周一（'2026-09-07'）
   *   totalWeeks 总周数
   *   remindMin 提前几分钟提醒（0 或 falsy = 不生成提醒）
   *   now      当前时间（测试用）
   * @returns {string} ics 文本
   */
  function build(opts) {
    opts = opts || {};
    var courses = opts.courses || [];
    var periods = opts.periods || [];
    var semStart = opts.semStart;
    var total = opts.totalWeeks || 18;
    var remind = opts.remindMin === 0 ? 0 : (opts.remindMin || 15);
    var now = opts.now || new Date();
    var dtstamp = stampUtc(now);

    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:' + PRODID,
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH',
      'X-WR-CALNAME:TimeMate 课表',
      'X-WR-TIMEZONE:' + TZID
    ];
    lines = lines.concat(vtimezone());

    var count = 0;
    var skipped = 0;

    courses.forEach(function (c) {
      var weeks = U.parseWeeks(c.weekExpr, total) || [];
      if (!weeks.length) { skipped++; return; }
      var first = periodAt(periods, c.startPeriod);
      var last = periodAt(periods, c.startPeriod + Math.max(0, (c.span || 1) - 1));
      if (!first.start || !last.end) { skipped++; return; }

      weeks.forEach(function (w) {
        var monday = U.mondayOfWeek(w, semStart);
        var day = U.addDays(monday, (c.day || 1) - 1);
        var desc = [];
        if (c.teacher) desc.push('老师：' + c.teacher);
        desc.push('周次：第' + w + '周（' + (c.weekExpr || '') + '）');
        desc.push('节次：第' + c.startPeriod + '节起，共' + (c.span || 1) + '节');
        if (c.note) desc.push(c.note);

        lines.push('BEGIN:VEVENT');
        lines.push('UID:timemate-' + (c.id || 'x') + '-w' + w + '@timemate.local');
        lines.push('DTSTAMP:' + dtstamp);
        lines.push('DTSTART;TZID=' + TZID + ':' + stampLocal(day, first.start));
        lines.push('DTEND;TZID=' + TZID + ':' + stampLocal(day, last.end));
        lines.push('SUMMARY:' + escText(c.name || '未命名课程'));
        if (c.location) lines.push('LOCATION:' + escText(c.location));
        lines.push('DESCRIPTION:' + escText(desc.join('\n')));
        if (remind > 0) {
          lines.push('BEGIN:VALARM');
          lines.push('ACTION:DISPLAY');
          lines.push('TRIGGER:-PT' + remind + 'M');
          lines.push('DESCRIPTION:' + escText((c.name || '上课') + ' 还有 ' + remind + ' 分钟'));
          lines.push('END:VALARM');
        }
        lines.push('END:VEVENT');
        count++;
      });
    });

    lines.push('END:VCALENDAR');
    return {
      text: lines.map(fold).join(CRLF) + CRLF,
      events: count,
      skipped: skipped
    };
  }

  function fileName(now) {
    var d = now || new Date();
    return 'timemate-课表-' + U.fmtYMD(d) + '.ics';
  }

  return {
    build: build,
    fileName: fileName,
    escText: escText,
    fold: fold,
    octets: octets,
    TZID: TZID
  };
})();
