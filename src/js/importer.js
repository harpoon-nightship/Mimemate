/* ==========================================================================
 * TimeMate · importer.js
 * 课表导入：教务系统网页表格 / Excel-CSV-TSV / 一行一门课的文本
 *
 * 设计原则：
 *   1. 纯函数解析，不依赖 DOM（方便自测，也不怕各校教务系统页面千奇百怪）
 *   2. 先解析成"候选课程"，再由用户勾选/修改后入库，绝不直接覆盖数据
 *   3. 认不出来的时候宁可少猜，把不确定的地方留给预览界面标出来
 *
 * 依赖：utils.js / store.js / ui.js / courses.js
 * ========================================================================== */
var Importer = (function () {
  'use strict';

  /* ======================================================================
   * 一、文本清洗
   * ====================================================================== */

  function safeChar(code) {
    try { return String.fromCodePoint(code); } catch (e) { return ''; }
  }

  function decodeEntities(s) {
    return String(s == null ? '' : s)
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#0*39;|&apos;/gi, "'")
      .replace(/&#x([0-9a-f]+);/gi, function (m, h) { return safeChar(parseInt(h, 16)); })
      .replace(/&#(\d+);/g, function (m, d) { return safeChar(parseInt(d, 10)); })
      .replace(/&amp;/gi, '&');
  }

  /** HTML 片段 → 纯文本（保留换行结构） */
  function htmlToText(html) {
    var s = String(html == null ? '' : html);
    s = s.replace(/<\s*(script|style)\b[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
    s = s.replace(/<\s*br\b[^>]*>/gi, '\n');
    s = s.replace(/<\s*(p|div|li|tr|h[1-6])\b[^>]*>/gi, '\n');
    s = s.replace(/<\s*\/\s*(p|div|li|tr|h[1-6]|td|th)\s*>/gi, '\n');
    s = s.replace(/<[^>]*>/g, '');
    return decodeEntities(s);
  }

  function stripTags(s) { return decodeEntities(String(s == null ? '' : s).replace(/<[^>]*>/g, '')); }

  /** 单元格文本规整：全角空格、连续空白、空行 */
  function cleanCell(s) {
    return String(s == null ? '' : s)
      .replace(/\u00a0|\u3000/g, ' ')
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map(function (l) { return l.replace(/[ \t]+/g, ' ').trim(); })
      .join('\n')
      .replace(/\n{2,}/g, '\n')
      .trim();
  }

  function textLines(s) {
    return String(s == null ? '' : s).split('\n')
      .map(function (x) { return x.trim(); })
      .filter(function (x) { return x !== ''; });
  }

  function flat(s) { return textLines(s).join(' '); }

  /* ======================================================================
   * 二、HTML 表格 → 矩阵
   * ====================================================================== */

  /** 取出所有最外层 <table>（教务系统偶尔会嵌套表格） */
  function extractTables(html) {
    var re = /<\s*table\b[^>]*>|<\s*\/\s*table\s*>/gi;
    var out = [], depth = 0, start = -1, m;
    while ((m = re.exec(html))) {
      if (/^<\s*table/i.test(m[0])) {
        if (depth === 0) start = m.index;
        depth++;
      } else {
        depth--;
        if (depth <= 0 && start >= 0) {
          out.push(html.slice(start, re.lastIndex));
          start = -1;
        }
        if (depth < 0) depth = 0;
      }
    }
    if (start >= 0) out.push(html.slice(start));
    return out;
  }

  function attrNum(attrs, name) {
    var m = new RegExp(name + '\\s*=\\s*["\']?\\s*(\\d+)', 'i').exec(attrs || '');
    return m ? Math.max(1, parseInt(m[1], 10)) : 1;
  }

  /**
   * 解析单个 <table>。
   * 用"下一个 td/th/tr 之前"的方式截断，能兼容没写 </td> 的脏 HTML。
   */
  function parseTableHtml(tableHtml) {
    var rows = [];
    var rowRe = /<\s*tr\b[^>]*>([\s\S]*?)(?=<\s*\/\s*tr\b|<\s*\/\s*table\b|$)/gi;
    var rowMatch;
    while ((rowMatch = rowRe.exec(tableHtml))) {
      var inner = rowMatch[1];
      var cells = [];
      var cellRe = /<\s*(td|th)\b([^>]*)>([\s\S]*?)(?=<\s*\/?\s*(?:td|th|tr)\b|<\s*\/\s*table\b|$)/gi;
      var cm;
      while ((cm = cellRe.exec(inner))) {
        cells.push({
          text: cleanCell(htmlToText(cm[3])),
          rowspan: attrNum(cm[2], 'rowspan'),
          colspan: attrNum(cm[2], 'colspan'),
          html: cm[3]
        });
      }
      if (cells.length) rows.push(cells);
    }
    return rows;
  }

  /** 带 rowspan / colspan 的表格 → 二维矩阵（合并单元格共用同一个对象） */
  function tableToMatrix(rows) {
    var grid = [];
    var pending = [];
    for (var r = 0; r < rows.length; r++) {
      var row = [];
      var carry = {};
      pending.forEach(function (p) {
        if (p.r + p.h > r) {
          for (var k = 0; k < p.w; k++) carry[p.c + k] = p.obj;
        }
      });
      var col = 0;
      for (var i = 0; i < rows[r].length; i++) {
        while (carry[col]) { row[col] = carry[col]; col++; }
        var cell = rows[r][i];
        var obj = {
          text: cell.text,
          html: cell.html,
          rowspan: cell.rowspan,
          colspan: cell.colspan,
          r: r,
          c: col,
          primary: true
        };
        for (var y = 0; y < cell.rowspan; y++) {
          for (var x = 0; x < cell.colspan; x++) row[col + x] = obj;
        }
        pending.push({ r: r, c: col, w: cell.colspan, h: cell.rowspan, obj: obj });
        col += cell.colspan;
      }
      while (carry[col]) { row[col] = carry[col]; col++; }
      // 补齐空隙
      for (var z = 0; z < row.length; z++) if (!row[z]) row[z] = { text: '', r: r, c: z };
      grid.push(row);
    }
    // 统一列宽
    var width = grid.reduce(function (n, row) { return Math.max(n, row.length); }, 0);
    grid.forEach(function (row) {
      for (var c = row.length; c < width; c++) row[c] = { text: '', r: 0, c: c };
    });
    return grid;
  }

  function matrixFromHtml(html) {
    var best = null;
    extractTables(html).forEach(function (t, i) {
      var raw = parseTableHtml(t);
      if (!raw.length) return;
      var m = tableToMatrix(raw);
      var filled = 0;
      m.forEach(function (row) { row.forEach(function (cl) { if (cl && cl.text) filled++; }); });
      if (!best || filled > best.filled) {
        best = { matrix: m, rows: raw.length, cols: m.length ? m[0].length : 0, filled: filled, index: i, source: 'html' };
      }
    });
    return best;
  }

  /* ======================================================================
   * 三、CSV / TSV / 纯文本表格 → 矩阵
   * ====================================================================== */

  function splitCsvLine(line, delim) {
    /* 制表符也要处理引号：从 Excel 复制的表格，格子里的换行是被引号包起来的，\
       直接按 \\t 切会把一个格子拆成两半。 */
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (q) {
        if (ch === '"') {
          if (line[i + 1] === '"') { cur += '"'; i++; } else q = false;
        } else cur += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  }

  function countDelim(line, d) { return line.split(d).length - 1; }

  /** 猜分隔符：看哪个分隔符切出来的列数最一致且 >1 */
  function detectDelimiter(text) {
    var ls = String(text).split('\n').map(function (l) { return l.replace(/\r$/, ''); })
      .filter(function (l) { return l.trim() !== ''; }).slice(0, 12);
    if (!ls.length) return null;
    var best = null;
    ['\t', ',', ';', '|'].forEach(function (d) {
      var counts = ls.map(function (l) { return countDelim(l, d); });
      if (counts.every(function (c) { return c === 0; })) return;
      var freq = {};
      counts.forEach(function (c) { freq[c] = (freq[c] || 0) + 1; });
      var mode = 0, modeN = 0;
      Object.keys(freq).forEach(function (k) { if (freq[k] > modeN) { modeN = freq[k]; mode = +k; } });
      if (mode < 1) return;
      var score = modeN * mode;
      if (!best || score > best.score) best = { delim: d, cols: mode + 1, score: score, consistency: modeN / ls.length };
    });
    return best;
  }

  /** 多空格分隔（从 Excel 复制有时会变成空格对齐） */
  function looksSpaceAligned(ls) {
    var counts = ls.map(function (l) { return l.split(/\s{2,}/).length - 1; });
    return counts.filter(function (c) { return c >= 1; }).length >= Math.ceil(ls.length * 0.6);
  }

  /**
   * 引号里的换行接回去。
   * Excel / CSV 导出时，格子里的换行是包在 "..." 里的：
   *     1-2节\t"数据结构1
   *     王建国"\t...
   * 不先接回去，就会被当成两行，列全错位。
   */
  function joinQuotedLines(text) {
    var src = String(text);
    if (src.indexOf('"') < 0) return src;
    var out = [], cur = '', q = false;
    for (var i = 0; i < src.length; i++) {
      var ch = src[i];
      if (ch === '"') { q = !q; cur += ch; continue; }
      if (ch === '\n' && q) { cur += ' '; continue; }   // 引号内的换行 → 空格
      if (ch === '\n') { out.push(cur); cur = ''; continue; }
      cur += ch;
    }
    out.push(cur);
    return out.join('\n');
  }

  function matrixFromText(text, delim, aligned) {
    var ls = joinQuotedLines(text).split(/\r?\n/).filter(function (l) { return l.trim() !== ''; });
    return ls.map(function (line, r) {
      var parts = aligned ? line.trim().split(/\s{2,}/) : splitCsvLine(line, delim);
      return parts.map(function (t, c) {
        return { text: cleanCell(t), r: r, c: c, rowspan: 1, colspan: 1, primary: true };
      });
    });
  }

  /* ======================================================================
   * 四、周次 / 节次 / 星期 的识别
   * ====================================================================== */

  var RE_WEEK = /(?:第\s*)?(\d{1,2}(?:\s*[-~—－–至]\s*\d{1,2})?(?:\s*[,，、]\s*\d{1,2}(?:\s*[-~—－–至]\s*\d{1,2})?)*)\s*周\s*(?:[（(]\s*([单双])\s*[)）])?/g;
  // 强智等系统写成「2-16（周）」「2-16（单周）」「7,9,12,14（周）」——周字在括号里
  var RE_WEEK_CN = /(\d{1,2}(?:\s*[-~—－–至]\s*\d{1,2})?(?:\s*[,，、]\s*\d{1,2}(?:\s*[-~—－–至]\s*\d{1,2})?)*)\s*[（(]\s*([单双])?\s*周\s*[)）]/g;
  var RE_WEEK_PAREN = /(\d{1,2}\s*[-~—－–至]\s*\d{1,2})\s*[（(]\s*([单双])\s*[)）]/g;
  var RE_PARITY_NEAR = /[（(]?\s*([单双])\s*周?\s*[)）]?/;
  /* "2-16单" / "3-15双"：省掉"周"字的写法（本校数据里就有）。
     要求：前面不是数字（挡掉"教一201"这种），后面不是数字或"周"（有"周"的走前面几条）。 */
  var RE_WEEK_BARE = /(?:^|[^\d])(\d{1,2}\s*[-~—－–至]\s*\d{1,2})\s*([单双])(?![周\d])/g;

  function normWeekExpr(numPart, parity) {
    var s = String(numPart).replace(/[~—－–至]/g, '-').replace(/[，、]/g, ',').replace(/\s+/g, '');
    if (!/^\d{1,2}(?:-\d{1,2})?(?:,\d{1,2}(?:-\d{1,2})?)*$/.test(s)) return '';
    return s + (parity === '单' || parity === '双' ? parity : '');
  }

  /** 找出文本里所有周次标记 */
  function findAllWeeks(text) {
    text = String(text || '');
    var found = [];
    var m;
    RE_WEEK.lastIndex = 0;
    while ((m = RE_WEEK.exec(text))) {
      if (!m[0].length) { RE_WEEK.lastIndex++; continue; }
      // 「教一101 周一」里的 201 会被读成「01周」，用前一个字符挡掉这种假周次
      var prev = m.index > 0 ? text.charAt(m.index - 1) : '';
      if (/\d/.test(prev)) { RE_WEEK.lastIndex = m.index + 1; continue; }
      var parity = m[2];
      var tailLen = 0;
      if (!parity) {
        // 形如 "1-16周，单周"，或者 OCR 把"（双）"拆到了下一行。
        // 这里连尾巴一起吃掉，否则会残留 "双)" 混进课程名。
        var tail = text.slice(RE_WEEK.lastIndex, RE_WEEK.lastIndex + 8);
        var pm = /^[（(]?\s*([单双])\s*周?\s*[)）]?/.exec(tail);
        if (pm && pm[1]) {
          parity = pm[1];
          tailLen = pm[0].length;
        }
      }
      var expr = normWeekExpr(m[1], parity);
      if (expr) {
        found.push({ index: m.index, length: m[0].length + tailLen, expr: expr, raw: m[0] });
      }
    }
    if (!found.length) {
      RE_WEEK_CN.lastIndex = 0;
      while ((m = RE_WEEK_CN.exec(text))) {
        var prev3 = m.index > 0 ? text.charAt(m.index - 1) : '';
        if (/\d/.test(prev3)) { RE_WEEK_CN.lastIndex = m.index + 1; continue; }
        var e3 = normWeekExpr(m[1], m[2]);
        if (e3) found.push({ index: m.index, length: m[0].length, expr: e3, raw: m[0] });
      }
    }
    if (!found.length) {
      RE_WEEK_PAREN.lastIndex = 0;
      while ((m = RE_WEEK_PAREN.exec(text))) {
        var prev2 = m.index > 0 ? text.charAt(m.index - 1) : '';
        if (/\d/.test(prev2)) { RE_WEEK_PAREN.lastIndex = m.index + 1; continue; }
        var e2 = normWeekExpr(m[1], m[2]);
        if (e2) found.push({ index: m.index, length: m[0].length, expr: e2, raw: m[0] });
      }
    }
    /* 最后兜底：**省掉"周"字**的写法，比如 "2-16单"。
       本校数据里真的长这样（导出的课表文件、教务页面上都有），
       不认就会退化成默认周次（1-30），把单双周整个丢掉。
       放最后是因为它最容易误判：前面几种带"周"的写法必须先有机会匹配。 */
    if (!found.length) {
      RE_WEEK_BARE.lastIndex = 0;
      while ((m = RE_WEEK_BARE.exec(text))) {
        var e4 = normWeekExpr(m[1], m[2]);
        if (e4) found.push({ index: m.index + m[0].indexOf(m[1]), length: m[1].length + 1, expr: e4, raw: m[0] });
      }
    }
    found.sort(function (a, b) { return a.index - b.index; });
    return found.filter(function (f, i) {
      return i === 0 || f.index >= found[i - 1].index + found[i - 1].length;
    });
  }

  /** "1-16单" 这种表达式实际包含多少周 */
  function weekCount(expr, total) {
    return U.parseWeeks(expr, total || 30).length;
  }

  var RE_PERIOD_RANGE = /第?\s*(\d{1,2})\s*[-~—－–]\s*(\d{1,2})\s*节/;
  var RE_PERIOD_SINGLE = /第?\s*(\d{1,2})\s*节/;
  var RE_PERIOD_LIST = /第?\s*(\d{1,2})\s*[,，、]\s*(\d{1,2})\s*节/;
  // 强智等系统写成「[01-02]节」
  var RE_PERIOD_BRACKET = /\[\s*(\d{1,2})\s*[-~—－–]\s*(\d{1,2})\s*\]\s*节?/;
  var RE_PERIOD_BRACKET1 = /\[\s*(\d{1,2})\s*\]\s*节?/;
  // 中文数字写法：「第一二节」「第三四节」「第十一十二节」
  var RE_PERIOD_CN = /第\s*([一二三四五六七八九十]+)\s*节/;
  var RE_TIME_RANGE = /(\d{1,2})\s*[:：]\s*(\d{2})\s*[-~—－–]\s*(\d{1,2})\s*[:：]\s*(\d{2})/;
  var RE_TIME_SINGLE = /(\d{1,2})\s*[:：]\s*(\d{2})/;

  var CN_DIGITS = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9 };

  /** 「一二」→[1,2]，「十一十二」→[11,12]，「九十」→[9,10]，「十二」→[12] */
  function cnNumbers(s) {
    var out = [], i = 0;
    while (i < s.length) {
      var ch = s.charAt(i);
      var nx = s.charAt(i + 1);
      if (ch === '十') {
        if (CN_DIGITS[nx]) { out.push(10 + CN_DIGITS[nx]); i += 2; }
        else { out.push(10); i += 1; }
        continue;
      }
      if (nx === '十') {
        var n = (CN_DIGITS[ch] || 0) * 10;
        var nx2 = s.charAt(i + 2);
        if (CN_DIGITS[nx2]) { n += CN_DIGITS[nx2]; i += 3; } else { i += 2; }
        out.push(n);
        continue;
      }
      if (CN_DIGITS[ch]) { out.push(CN_DIGITS[ch]); i += 1; continue; }
      break;
    }
    // 「第九十节」里的"九十"是"第9、10节"，不是第90节——课表节次不可能有 90 节
    if (out.length === 1 && out[0] > 15 && out[0] % 10 === 0) {
      var tens = out[0] / 10;
      if (tens >= 1 && tens <= 9) return [tens, 10];
    }
    return out;
  }

  /** 从文本里抠出节次信息 */
  function extractPeriod(text) {
    text = String(text || '');
    var m = RE_PERIOD_BRACKET.exec(text);
    if (m) {
      var ba = +m[1], bb = +m[2];
      return { startPeriod: Math.min(ba, bb), span: Math.abs(bb - ba) + 1, raw: m[0] };
    }
    m = RE_PERIOD_BRACKET1.exec(text);
    if (m) return { startPeriod: +m[1], span: 1, raw: m[0] };
    m = RE_PERIOD_RANGE.exec(text);
    if (m) {
      var a = +m[1], b = +m[2];
      return { startPeriod: Math.min(a, b), span: Math.abs(b - a) + 1, raw: m[0] };
    }
    m = RE_PERIOD_LIST.exec(text);
    if (m) return { startPeriod: Math.min(+m[1], +m[2]), span: Math.abs(+m[2] - +m[1]) + 1, raw: m[0] };
    m = RE_PERIOD_CN.exec(text);
    if (m) {
      var nums = cnNumbers(m[1]);
      if (nums.length >= 2) {
        return { startPeriod: Math.min(nums[0], nums[1]),
          span: Math.abs(nums[1] - nums[0]) + 1, raw: m[0] };
      }
      if (nums.length === 1) return { startPeriod: nums[0], span: 1, raw: m[0] };
    }
    m = RE_PERIOD_SINGLE.exec(text);
    if (m) return { startPeriod: +m[1], span: 1, raw: m[0] };
    m = RE_TIME_RANGE.exec(text);
    if (m) return { time: { sh: +m[1], sm: +m[2], eh: +m[3], em: +m[4] }, raw: m[0] };
    m = RE_TIME_SINGLE.exec(text);
    if (m) return { time: { sh: +m[1], sm: +m[2] }, raw: m[0] };
    return null;
  }

  /** 时间 → 节次（按当前作息表匹配） */
  function periodFromTime(time, periods) {
    periods = periods || Store.periods();
    var startMin = time.sh * 60 + time.sm;
    var endMin = (time.eh != null) ? time.eh * 60 + time.em : startMin + 45;
    var idx = -1, bestDiff = 999;
    for (var i = 0; i < periods.length; i++) {
      var d = Math.abs(U.timeToMin(periods[i].start) - startMin);
      if (d < bestDiff) { bestDiff = d; idx = i; }
    }
    if (idx < 0 || bestDiff > 20) return null;
    var span = 1;
    for (var j = idx; j < periods.length; j++) {
      if (U.timeToMin(periods[j].end) <= endMin + 12) span = j - idx + 1;
      else break;
    }
    return { startPeriod: idx + 1, span: Math.max(1, Math.min(span, 8)) };
  }

  var DAY_MAP = { '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7, '7': 7 };
  var RE_DAY = /(?:周|星期|礼拜)\s*([一二三四五六日天])/;

  function dayFromText(text) {
    var m = RE_DAY.exec(String(text || ''));
    return m ? (DAY_MAP[m[1]] || null) : null;
  }

  /* ======================================================================
   * 五、把一堆杂乱的字段分成 课程名 / 老师 / 地点
   * ====================================================================== */

  var RE_LOC = /(楼|室|馆|场|区|园|中心|机房|实验|阶梯|校区|幢|栋|号|座|操场|球场|游泳|艺术|音乐|美术|礼堂|报告厅|综合|南教|北教|东教|西教|教[一二三四五六七八九十]|[A-Z]\s?\d{2,4}$|\d{3,4}$)/;
  var RE_ONLY_DIGITS = /^\d+$/;
  var RE_JUNK = /^(周次|节次|时间|地点|教师|老师|课程|课程名称|备注|教室|星期|上课时间|任课教师|上课地点)[:：]?$/;
  // 整屏截图里常见的非课程文字：页脚版权、备注行、学号/班级
  var RE_JUNK_LINE = new RegExp(
    '^(?:' +
    '.*(?:copyright|all\\s*rights|湘?icp备|版权所有).*' +
    '|备注[:：].*' +
    '|.*未安排时间课程.*' +
    '|\\d{6,}' +                                   // 纯学号
    '|\\d{2,}\\s*[\\u4e00-\\u9fa5]{0,4}\\d*\\s*班' + // 26计实1班
    ')$', 'i');

  function isJunkLine(s) {
    return RE_JUNK_LINE.test(String(s || '').trim());
  }

  /* 复姓（这里这份是给 looksLikeChineseName 用的 19 个；
     下面 isSurnameStart 用的 COMPOUND 是另一份 27 个的 —— 两份都保留，
     合并会改变"像不像人名"的判断结果。） */
  var COMPOUND_SURNAMES = ['欧阳', '司马', '上官', '诸葛', '东方', '皇甫', '尉迟', '公孙', '慕容', '司徒', '令狐', '宇文', '长孙', '夏侯', '独孤', '南宫', '西门', '端木', '呼延'];

  /**
   * 像不像人名。中文名基本都以常见姓氏开头，靠这个把「王建国」和「羽毛球」区分开。
   * 这是启发式，判断不了的地方交给预览页让用户改。
   * （姓氏表见下面 isSurnameStart 前面那份 SURNAMES —— 这里不要再声明一份，
   *   以前重复声明过：函数作用域里后声明的会静默覆盖前面那份，两份还不一样长。） */
  function looksLikeChineseName(s) {
    s = String(s || '').trim();
    if (!/^[\u4e00-\u9fa5]{2,4}$/.test(s)) return false;
    if (COMPOUND_SURNAMES.some(function (c) { return s.indexOf(c) === 0; })) return true;
    return SURNAMES.indexOf(s.charAt(0)) >= 0;
  }

  function looksLikePersonName(s) {
    s = String(s || '').trim();
    if (looksLikeChineseName(s)) return true;
    if (/(老师|教授|讲师|助教)$/.test(s)) return true;
    return /^[A-Z][a-zA-Z.\-]+(?:\s+[A-Z][a-zA-Z.\-]+)+$/.test(s);   // Emily Chen
  }

  function isLocation(s) {
    s = String(s || '').trim();
    if (!s || RE_ONLY_DIGITS.test(s)) return false;
    return RE_LOC.test(s);
  }

  function cleanField(s) {
    return String(s || '')
      .replace(/^(教师|老师|任课教师|上课地点|地点|教室|课程名称|课程)[:：]\s*/, '')
      .trim();
  }

  /** 有明确线索的老师：带"老师/教授"后缀的中文名，或"Emily Chen"这种英文全名 */
  function extractTeacherByClue(s) {
    var m = /([\u4e00-\u9fa5]{2,4})\s*(?:老师|教授|讲师|助教)/.exec(s);
    if (m) return { teacher: m[1], raw: m[0] };
    m = /(?:^|[\s,，、])([A-Z][a-zA-Z.\-]+(?:\s+[A-Z][a-zA-Z.\-]+){1,2})(?=[\s,，、]|$)/.exec(s);
    if (m) return { teacher: m[1], raw: m[0] };
    return null;
  }

  /** 切分成候选字段：优先按行，其次按空格 */
  /**
   * 识别结果的收尾清理。
   *
   * 修的是真实截图里反复出现的三类毛病（不是随便加的规则）：
   *   ① 职称被截断：格子太窄时「王建国副教授」会认成「王建国副」
   *   ② 老师名混进课程名：水印压字时会认成「人工智能导论李国强.张文英副」
   *   ③ 课程名被换行拆开：「职业生涯与发展 规划」
   *
   * 注意 ③ 的取舍：中文课程名里本来极少用空格（"体育 羽毛球"这种会有，
   * 但比 OCR 拆行的概率低得多），所以这里选择合并。合并错了用户改一下就行，
   * 不合并则每张截图都会留下断词。
   */
  /* 常见姓氏（含复姓）。只用来判断"往左切几个字算人名"，
     不在表里就退回默认长度，不影响正常数据。 */
  var SURNAMES = '王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘于蒋蔡余杜叶程苏魏吕丁任沈姚卢姜崔钟谭陆汪范金石廖贾夏韦付方白邹孟熊秦邱江尹薛闫段雷侯龙史陶黎贺顾毛郝龚邵万钱严覃武戴莫孔向汤温康施文牛樊葛邢安齐易乔伍庞颜倪庄聂章鲁岳翟殷詹申欧耿关兰焦俞左柳甘祝包宁尚符舒阮柯纪梅童凌毕单季裴霍涂成苗谷盛曲翁冉骆蓝路游辛靳管柴蒙鲍华喻祁蒲房滕屈饶解牧艾尤阳时穆农司卓古吉缪简车项连芦麦褚娄窦戚岑景党宫费卜冷晏席卫米柏宗瞿桂全佟应臧闵苟邬边卞姬邰盖竺鄂乐'.split('');
  var COMPOUND = ['欧阳', '司马', '上官', '诸葛', '东方', '皇甫', '尉迟', '公孙', '慕容', '长孙', '宇文', '司徒', '鲜于', '独孤', '南宫', '令狐', '轩辕', '夏侯', '西门', '百里', '呼延', '端木', '澹台', '公冶', '宗政', '濮阳', '淳于'];

  function isSurnameStart(s) {
    if (!s) return false;
    for (var i = 0; i < COMPOUND.length; i++) {
      if (s.indexOf(COMPOUND[i]) === 0) return true;
    }
    return SURNAMES.indexOf(s.charAt(0)) >= 0;
  }

  /**
   * 从"职称词"前面切出人名。
   *
   * 直接从职称往前贪心取 4 个字会多切一个字：
   *   人工智能导论李国强副教授 → 会切出「康李国强」✗
   * 所以从右往左、由短到长试（2 字 → 3 字），只接受**以常见姓氏开头**的候选：
   * 李国强 ✓ 李静 ✓ 王芳 ✓ 张文英 ✓ 都能切对，
   * 也不会把"康"这种恰好也同姓的字带进来。
   */
  /* 常见的姓（前 30）：只有这些才允许"2 个字也算人名"。
     因为「文」「农」「司」这类字虽然是姓，但更常出现在别的词里 ——
     「张文英副教授」如果允许 2 字，会被切出一个假的「文英」。 */
  var COMMON = '王李张刘陈杨黄赵吴周徐孙马朱胡郭何高林罗'.split('');

  function personBefore(text, endIndex) {
    var head = text.slice(Math.max(0, endIndex - 4), endIndex);
    /* 先试 2 字，但只认常见姓开头 */
    if (head.length >= 2) {
      var two = head.slice(-2);
      if (COMMON.indexOf(two.charAt(0)) >= 0) return { name: two, at: endIndex - 2 };
    }
    /* 再试 3 字（常见姓、罕见姓、复姓都接受） */
    if (head.length >= 3) {
      var three = head.slice(-3);
      if (isSurnameStart(three)) return { name: three, at: endIndex - 3 };
    }
    if (head.length >= 4) {
      var four = head.slice(-4);
      if (isSurnameStart(four)) return { name: four, at: endIndex - 4 };
    }
    if (head.length >= 2) return { name: head.slice(-2), at: endIndex - 2 };
    return null;
  }

  function tidyFields(name, teacher) {
    var n = String(name == null ? '' : name).trim();
    var t = String(teacher == null ? '' : teacher).trim();

    /* ① 职称补全：只补「副/讲/助」这三个不会歧义的结尾
          （「教」单独出现太含糊，可能是"教育"，不动它） */
    function fixTitle(s) {
      return s
        .replace(/([\u4e00-\u9fa5]{2,4})\s*副(?=$|[\s、,，.。])/, '$1副教授')
        .replace(/([\u4e00-\u9fa5]{2,4})\s*讲(?=$|[\s、,，.。])/, '$1讲师')
        .replace(/([\u4e00-\u9fa5]{2,4})\s*助(?=$|[\s、,，.。])/, '$1助教');
    }
    t = fixTitle(t);
    n = fixTitle(n);

    /* ② 课程名里混进来的老师（水印压字）：切出去，接到 teacher 上 */
    var re = /(?:副教授|讲师|教授|助教|老师)/g;
    var m = re.exec(n);
    if (m) {
      var p = personBefore(n, m.index);
      if (p) {
        var stolen = n.slice(p.at, m.index + m[0].length);
        if (!t) t = stolen;
        n = (n.slice(0, p.at) + ' ' + n.slice(m.index + m[0].length)).trim();
      }
    }

    /* ②b 课程名末尾还挂着「姓氏+名+点」的：那多半是另一位老师
           （水印压字时"李国强.张文英副"里前一位的职称被吃掉了）
           只在"以常见姓氏开头"时才搬，避免误伤正常课程名。 */
    var tail = /([\u4e00-\u9fa5]{2,3})[.。·]\s*$/.exec(n);
    if (tail && isSurnameStart(tail[1]) && n.length > tail[1].length + 1) {
      t = (tail[1] + ' / ' + t).replace(/^\/\s*|\s*\/$/g, '').trim();
      n = n.slice(0, tail.index).trim();
    }

    /* ③ 去掉中文之间的空格 */
    n = n.replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, '$1');
    n = n.replace(/^[\s.。·、,，-]+|[\s.。·、,，-]+$/g, '').trim();
    t = t.replace(/\s+/g, ' ').trim();
    return { name: n, teacher: t };
  }

  function splitFields(work) {
    var s = String(work == null ? '' : work);
    if (/\n/.test(s)) {
      return textLines(s).map(function (l) { return l.replace(/\s+/g, ' ').trim(); }).filter(Boolean);
    }
    return s.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  }

  /**
   * 字段归位。经验：
   *   · 第一段一定是课程名（课程名可能折成好几行）
   *   · 带"楼/室/馆/机房/A305"字样的是地点
   *   · 像人名的（常见姓氏开头 / Emily Chen / 张老师）是老师
   *   · 剩下的都并回课程名
   * 比"按位置猜"稳，因为各校教务系统的字段顺序并不统一。
   */
  function assignFields(parts, knownTeacher) {
    parts = (parts || []).map(function (p) { return String(p || '').trim(); }).filter(Boolean);
    var nameParts = [], teachers = [], locations = [];
    if (knownTeacher) teachers.push(knownTeacher);

    parts.forEach(function (p, i) {
      if (i === 0) { nameParts.push(p); return; }
      if (isLocation(p)) { locations.push(cleanField(p)); return; }
      if (looksLikePersonName(p)) { teachers.push(cleanField(p)); return; }
      nameParts.push(p);
    });

    return {
      name: nameParts.join(' ').trim(),
      teacher: teachers.join(' / ').trim(),
      location: locations.join(' ').trim()
    };
  }

  /* ======================================================================
   * 六、单元格文本 → 课程（可能一格多门课）
   * ====================================================================== */

  /**
   * 有些教务系统（强智等）用一条虚线把同一个格子里的多门课分开，
   * 而且每门课的字段顺序是「课程名 / 老师 / 周次 / 地点 / 节次」——
   * 地点在周次**后面**。所以不能按周次的位置切段，否则上一门的地点会被切给下一门。
   * 有虚线就按虚线切，这才是真正的分隔符。
   */
  function splitCellBlocks(text) {
    var lines = String(text || '').split('\n');
    var blocks = [], cur = [];
    lines.forEach(function (l) {
      if (/^[\s\-—_=·.…~＊*]{4,}$/.test(l)) {
        if (cur.length) { blocks.push(cur.join('\n')); cur = []; }
        return;
      }
      cur.push(l);
    });
    if (cur.length) blocks.push(cur.join('\n'));
    return blocks.filter(function (b) { return b.trim() !== ''; });
  }

  /** 一段文本 → 按周次标记再细分成若干段（一格多门课的通用处理） */
  function segmentsOf(text) {
    var weeks = findAllWeeks(text);
    if (weeks.length <= 1) {
      return [{ text: text, expr: weeks.length ? weeks[0].expr : '' }];
    }
    var segments = [];
    var start = 0;
    weeks.forEach(function (w) {
      var end = w.index + w.length;
      var seg = text.slice(start, end).trim();
      if (seg) segments.push({ text: seg, expr: w.expr });
      start = end;
    });
    var tail = text.slice(start).trim();
    if (tail) {
      if (segments.length) segments[segments.length - 1].text += ' ' + tail;
      else segments.push({ text: tail, expr: weeks[weeks.length - 1].expr });
    }
    return segments;
  }

  var RE_PERIOD_ANY = /\[\s*\d{1,2}\s*[-~—－–]\s*\d{1,2}\s*\]\s*节?|第?\s*\d{1,2}\s*[-~—－–]\s*\d{1,2}\s*节|第\s*[一二三四五六七八九十]{1,6}\s*节|第?\s*\d{1,2}\s*节/g;

  /** 文本里所有节次标记的位置 */
  function periodMarks(text) {
    var out = [], m;
    RE_PERIOD_ANY.lastIndex = 0;
    while ((m = RE_PERIOD_ANY.exec(text))) {
      if (!m[0].length) { RE_PERIOD_ANY.lastIndex++; continue; }
      out.push({ index: m.index, length: m[0].length });
    }
    return out;
  }

  /** 在指定的位置把文本切成若干段（切点 = 每门课的结尾） */
  function cutAt(text, ends) {
    var segments = [], start = 0;
    ends.forEach(function (e) {
      var seg = text.slice(start, e).trim();
      if (seg) {
        var w = findAllWeeks(seg);
        segments.push({ text: seg, expr: w.length ? w[0].expr : '' });
      }
      start = e;
    });
    var tail = text.slice(start).trim();
    if (tail) {
      var w2 = findAllWeeks(tail);
      segments.push({ text: tail, expr: w2.length ? w2[0].expr : '' });
    }
    return segments;
  }

  /**
   * 一个格子里可能塞了好几门课，切成课程候选。
   * 三种分隔依据，按可靠性依次尝试：
   *   1. 虚线分隔线（有的系统画一条 ----------）
   *   2. 节次标记结尾——强智等系统的字段顺序是「课程名/老师/周次/地点/节次」，
   *      节次在每门课的最后，所以"多个节次标记"就是天然的分隔点
   *      （按周次位置切会把上一门的地点切给下一门，这里踩过坑）
   *   3. 周次标记（字段顺序是「课程名/老师/地点/周次」的系统）
   */
  function splitCourses(raw) {
    var blocks = splitCellBlocks(raw);
    if (blocks.length > 1) {
      var out = [];
      blocks.forEach(function (b) { out = out.concat(segmentsOf(b)); });
      return out;
    }
    var marks = periodMarks(raw);
    if (marks.length >= 2) {
      return cutAt(raw, marks.map(function (m) { return m.index + m.length; }));
    }
    return segmentsOf(raw);
  }

  /**
   * @param {string} text 单元格/一行的原始文本
   * @param {Object} ctx {day, startPeriod, span, totalWeeks}
   * @returns {Array} 课程候选
   */
  function parseCellText(text, ctx) {
    ctx = ctx || {};
    var total = ctx.totalWeeks || 30;
    var raw = cleanCell(text);
    if (!raw || RE_JUNK.test(flat(raw))) return [];

    // 逐行丢掉页脚/备注/学号这类显然不是课程的行
    var lines = textLines(raw).filter(function (l) { return !isJunkLine(l); });
    if (!lines.length) return [];
    raw = lines.join('\n');

    var segments = splitCourses(raw);

    return segments.map(function (seg) {
      return parseOneCourse(seg.text, seg.expr, ctx, total);
    }).filter(Boolean);
  }

  function parseOneCourse(text, weekExpr, ctx, total) {
    var work = String(text == null ? '' : text);
    var out = {
      name: '',
      teacher: '',
      location: '',
      weekExpr: weekExpr || '',
      weekSource: weekExpr ? 'cell' : 'none',
      day: ctx.day || null,
      startPeriod: ctx.startPeriod || null,
      span: ctx.span || null,
      note: '',
      confidence: 'high',
      warnings: []
    };

    // 星期
    var d = dayFromText(work);
    if (d) {
      out.day = d;
      work = work.replace(RE_DAY, ' ');
    }

    // 节次 / 时间。格子里明明白白写了"第3-4节 / 08:00-09:40"时，
    // 它比"表格第几行"更可信（比如合并单元格、表格没标节次的情况），所以文字优先；
    // 两者不一致时按文字走，但把置信度降下来，让预览页标出来给人核对。
    var p = extractPeriod(work);
    if (p) {
      var fromText = null;
      if (p.startPeriod) fromText = { startPeriod: p.startPeriod, span: p.span };
      else if (p.time) {
        var conv = periodFromTime(p.time);
        if (conv) fromText = conv;
      }
      if (fromText) {
        if (ctx.startPeriod && ctx.startPeriod !== fromText.startPeriod) {
          out.warnings.push('格子里的节次（第' + fromText.startPeriod + '节）和表格行位置（第' +
            ctx.startPeriod + '节）不一致，已按格子里的文字处理');
          if (out.confidence === 'high') out.confidence = 'mid';
        }
        out.startPeriod = fromText.startPeriod;
        out.span = fromText.span;
      }
      if (p.raw) work = work.replace(p.raw, ' ');
    }

    // 去掉周次文字
    findAllWeeks(work).forEach(function (w) {
      work = work.slice(0, w.index) + ' ' + work.slice(w.index + w.length);
    });

    // 表头残留
    work = work.replace(/(周次|节次|时间|备注|星期)[:：]/g, ' ');

    // 带线索的老师先摘出来（"孙老师" / "Emily Chen"）
    var clue = extractTeacherByClue(work);
    var knownTeacher = '';
    if (clue) {
      knownTeacher = clue.teacher;
      work = work.replace(clue.raw, ' ');
    }

    // 名称括号里的老师（"数据结构（王建国）"）。课程名里的括号很常见
    // （「体育（羽毛球）」「数据结构A(2)」），所以只有明确像人名才摘出来。
    var parens = [];
    work = work.replace(/[（(]([^（()）]{1,20})[)）]/g, function (m0, inner) {
      var t = inner.trim();
      if (looksLikeChineseName(t) ||
          /^[A-Z][a-zA-Z.\-]+(?:\s+[A-Z][a-zA-Z.\-]+)+$/.test(t)) {
        parens.push(t);
        return ' ';
      }
      return m0;
    });

    var parts = splitFields(work).concat(parens);
    var assigned = assignFields(parts, knownTeacher);
    out.name = assigned.name.replace(/^[\s\-—·、,，]+|[\s\-—·、,，]+$/g, '').trim();
    out.teacher = assigned.teacher;
    out.location = assigned.location;
    var tidied = tidyFields(out.name, out.teacher);
    out.name = tidied.name;
    out.teacher = tidied.teacher;

    if (!out.name) return null;

    // 兜底
    if (!out.weekExpr) {
      out.weekExpr = '1-' + Math.min(total, 30);
      out.weekSource = 'default';
      out.warnings.push('未识别到周次，已按整学期处理');
      out.confidence = 'mid';
    }
    if (!out.day && !ctx.day) {
      out.warnings.push('未识别到星期，需要手动指定');
      out.confidence = 'low';
    }
    if (!out.startPeriod) {
      out.warnings.push('未识别到节次，需要手动指定');
      out.confidence = 'low';
    }
    return out;
  }

  /* ======================================================================
   * 七、矩阵 → 课程
   * ====================================================================== */

  function transpose(matrix) {
    var width = matrix.reduce(function (n, r) { return Math.max(n, r.length); }, 0);
    var out = [];
    for (var c = 0; c < width; c++) {
      var row = [];
      for (var r = 0; r < matrix.length; r++) row.push(matrix[r][c] || { text: '', r: r, c: c });
      out.push(row);
    }
    return out;
  }

  function dayColumnMap(row) {
    var found = {};
    (row || []).forEach(function (cell, c) {
      var d = dayFromText(cell && cell.text);
      if (d && found[d] == null) found[d] = c;
    });
    return found;
  }

  /** 判断是"横着是星期"还是"竖着是星期" */
  function analyzeMatrix(matrix) {
    var best = { headerRow: -1, dayCols: {} };
    var limit = Math.min(matrix.length, 8);
    for (var r = 0; r < limit; r++) {
      var found = dayColumnMap(matrix[r]);
      if (Object.keys(found).length > Object.keys(best.dayCols).length) {
        best = { headerRow: r, dayCols: found };
      }
    }
    if (Object.keys(best.dayCols).length >= 2) {
      return { matrix: matrix, headerRow: best.headerRow, dayCols: best.dayCols, transposed: false };
    }

    // 试试转置（竖排课表）
    var t = transpose(matrix);
    var bestCol = { headerRow: -1, dayCols: {} };
    for (var c2 = 0; c2 < Math.min(t.length, 8); c2++) {
      var f2 = dayColumnMap(t[c2]);
      if (Object.keys(f2).length > Object.keys(bestCol.dayCols).length) {
        bestCol = { headerRow: c2, dayCols: f2 };
      }
    }
    if (Object.keys(bestCol.dayCols).length >= 2) {
      return { matrix: t, headerRow: bestCol.headerRow, dayCols: bestCol.dayCols, transposed: true };
    }

    // 完全没有星期名 → 猜：第一列是节次，后面 7 列是周一到周日
    var cols = matrix.reduce(function (n, row) { return Math.max(n, row.length); }, 0);
    var guess = {};
    if (cols >= 8) { for (var i = 1; i <= 7; i++) guess[i] = i; }
    else if (cols === 7) { for (var j = 1; j <= 7; j++) guess[j] = j - 1; }
    return { matrix: matrix, headerRow: -1, dayCols: guess, transposed: false, guessed: true };
  }

  function labelColumn(analysis) {
    var daySet = {};
    Object.keys(analysis.dayCols).forEach(function (d) { daySet[analysis.dayCols[d]] = true; });
    var cols = analysis.matrix.reduce(function (n, row) { return Math.max(n, row.length); }, 0);
    for (var c = 0; c < cols; c++) {
      if (!daySet[c]) return c;
    }
    return -1;
  }

  /**
   * 行标签 → 起始节次 / 跨几节
   * @param {boolean} hasLabelCol 表里到底有没有"节次"这一列。
   *   没有这一列时，按行号顺序编号是合理猜测；
   *   有这一列但这一行没读出节次时，宁可返回 null，
   *   让格子里写的"1-2节 / 08:00-09:40"来决定——那才是真信息。
   */
  function rowPeriodAt(label, index, periods, hasLabelCol) {
    label = String(label || '').trim();
    if (label) {
      var p = extractPeriod(label);
      if (p && p.startPeriod) return { startPeriod: p.startPeriod, span: p.span };
      if (p && p.time) {
        var conv = periodFromTime(p.time, periods);
        if (conv) return conv;
      }
      var m = /^\d{1,2}$/.exec(label);
      if (m) return { startPeriod: +m[0], span: 1 };
    }
    if (hasLabelCol) return { startPeriod: null, span: null };
    return { startPeriod: index + 1, span: 1 };
  }

  /**
   * 矩阵 → 课程候选
   * @param {Array} matrix
   * @param {Object} opts {matrix rows/cols 元信息}
   */
  function coursesFromMatrix(matrix, opts) {
    opts = opts || {};
    var periods = Store.periods();
    var analysis = analyzeMatrix(matrix);
    var m = analysis.matrix;
    var labelCol = labelColumn(analysis);
    var daySet = {};
    Object.keys(analysis.dayCols).forEach(function (d) { daySet[String(analysis.dayCols[d])] = +d; });

    var firstDataRow = analysis.headerRow >= 0 ? analysis.headerRow + 1 : 0;
    var rowPeriods = [];
    for (var r = 0; r < m.length; r++) {
      var label = labelCol >= 0 ? (m[r][labelCol] || {}).text : '';
      rowPeriods.push(rowPeriodAt(label, r, periods, labelCol >= 0));
    }

    var courses = [];
    var skipped = 0;
    var multiCells = 0;

    for (var r2 = firstDataRow; r2 < m.length; r2++) {
      for (var c = 0; c < m[r2].length; c++) {
        if (daySet[String(c)] == null) continue;
        var cell = m[r2][c];
        if (!cell || !cell.text || !cell.text.trim()) continue;
        if (cell.__seen) continue;          // 合并单元格：只在上限那一行产出一次
        cell.__seen = true;

        var day = daySet[String(c)];
        var base = rowPeriods[r2] || { startPeriod: 1, span: 1 };
        var parsed = parseCellText(cell.text, {
          day: day,
          startPeriod: base.startPeriod,
          span: Math.max(base.span, cell.rowspan || 1),
          totalWeeks: 30
        });
        if (!parsed.length) { skipped++; continue; }
        if (parsed.length > 1) multiCells++;
        parsed.forEach(function (course) {
          // 格子自身跨行 → 以跨行为准（更可信）
          if (cell.rowspan > 1) course.span = cell.rowspan;
          course.source = 'table';
          courses.push(course);
        });
      }
    }

    return {
      courses: courses,
      analysis: analysis,
      meta: {
        mode: 'table',
        rows: m.length,
        cols: m.reduce(function (n, row) { return Math.max(n, row.length); }, 0),
        headerRow: analysis.headerRow,
        transposed: !!analysis.transposed,
        guessedDays: !!analysis.guessed,
        skipped: skipped,
        multiCells: multiCells
      }
    };
  }

  /* ======================================================================
   * 八、自由文本 → 课程
   * ====================================================================== */

  function parseFreeText(text) {
    var ls = textLines(text);
    var RE_SCHED = /(?:(?:周|星期|礼拜)\s*[一二三四五六日天])|(?:第?\s*\d{1,2}\s*[-~—－–]\s*\d{1,2}\s*节)/;
    var blocks = [];
    var cur = null;
    var curHasSched = false;

    for (var i = 0; i < ls.length; i++) {
      var line = ls[i];
      var hasSched = RE_SCHED.test(line);
      if (cur === null) { cur = line; curHasSched = hasSched; continue; }

      var nextHasSched = (i + 1 < ls.length) && RE_SCHED.test(ls[i + 1]);
      var startsNew = false;
      if (hasSched && curHasSched) startsNew = true;                              // 上一门已经写完整了
      else if (!hasSched && nextHasSched &&                                                  // 这一行是下一门的课程名
        !isLocation(line) && !looksLikePersonName(line)) startsNew = true;

      if (startsNew) { blocks.push(cur); cur = line; curHasSched = hasSched; }
      else { cur += ' ' + line; curHasSched = curHasSched || hasSched; }
    }
    if (cur) blocks.push(cur);

    var courses = [];
    var skipped = 0;
    blocks.forEach(function (b) {
      var parsed = parseCellText(b, { totalWeeks: 30 });
      if (!parsed.length) { skipped++; return; }
      parsed.forEach(function (c) { c.source = 'text'; courses.push(c); });
    });
    return {
      courses: courses,
      meta: { mode: 'text', blocks: blocks.length, skipped: skipped }
    };
  }

  /* ======================================================================
   * 九、统一入口：自动判断格式
   * ====================================================================== */

  function normCourse(c) {
    var out = {
      id: U.uid('c'),
      name: c.name || '未命名课程',
      teacher: c.teacher || '',
      location: c.location || '',
      color: c.color || Store.PALETTE[0],
      day: c.day || 1,
      startPeriod: c.startPeriod || 1,
      span: Math.max(1, Math.min(8, c.span || 2)),
      weekExpr: c.weekExpr || '1-18',
      note: '',
      __src: {
        confidence: c.confidence || 'high',
        warnings: c.warnings || [],
        weekSource: c.weekSource || 'cell',
        source: c.source || ''
      }
    };
    out.maxWeek = U.parseWeeks(out.weekExpr, 30).reduce(function (n, w) { return Math.max(n, w); }, 0);
    return out;
  }

  function dedupe(courses) {
    var seen = {};
    return courses.filter(function (c) {
      var k = [c.name, c.day, c.startPeriod, c.span, c.weekExpr, c.location].join('|');
      if (seen[k]) return false;
      seen[k] = true;
      return true;
    });
  }

  function assignColors(courses) {
    var byName = {};
    var idx = 0;
    courses.forEach(function (c) {
      if (!byName[c.name]) {
        byName[c.name] = Store.PALETTE[idx % Store.PALETTE.length];
        idx++;
      }
      c.color = byName[c.name];
    });
    return courses;
  }

  /**
   * 这一行是不是教务系统的"页面文字"（页眉页脚按钮），不是课表内容。
   * 只在整行都很短、且完全没有星期/节次/周次线索时才判为噪声 —— 宁可漏删也别误删。
   */
  var NOISE_LINE = /^(我的课表|学生课表|教师课表|班级课表|课表查询|课表打印|打印|打印预览|关闭|返回|首页|退出|登录|更多|共\s*\d+\s*页|第\s*\d+\s*页|\d+\s*\/\s*\d+\s*页|\d{4}\s*[-–—~至]\s*\d{4}\s*学年.*|.*学年(第[一二三四])?学期.*|.*学期(课表|校历).*|.*教务(系统|处|管理).*|星期[一二三四五六日天]?节次|节次时间)$/;
  function isNoiseLine(l) {
    var s = String(l == null ? '' : l).replace(/\s+/g, ' ').trim();
    if (!s) return true;
    if (s.length > 30) return false;                       // 长行多半有内容
    if (/\d/.test(s) && /(周|节|\d{1,2}:\d{2})/.test(s)) return false;   // 有周次/节次线索
    if (/(周|星期|礼拜)[一二三四五六日天]/.test(s)) return false;
    return NOISE_LINE.test(s);
  }

  /**
   * 把"被换行折断的格子"接回上一行。
   *
   * 表格型文本里，一个格子可能写成好几行（课程名/老师/周次/地点），
   * 粘成纯文本后这些换行会让一行变多行、列全错位（症状：星期全是周一）。
   * 判断依据：真正的新行一定以 节次（1-2节 / 第3-4节 / 5,6）或时间（08:30）开头。
   */
  var RE_ROW_START = /^(第?\s*\d{1,2}\s*[-~—–－,、/]\s*\d{1,2}\s*节?|\d{1,2}\s*[-~—–－]\s*\d{1,2}|[0-2]?\d:[0-5]\d)/;
  function rejoinWrappedRows(lines) {
    var out = [];
    lines.forEach(function (l) {
      var s = String(l);
      var isHeader = /(周|星期|礼拜)[一二三四五六日天]/.test(s) &&
        s.replace(/[^一二三四五六日天]/g, '').length >= 3;
      if (!out.length || isHeader || RE_ROW_START.test(s.trim())) out.push(s);
      else out[out.length - 1] += ' ' + s;      // 接回上一行
    });
    return out;
  }

  /**
   * 这段内容是不是一份 JSON？是就返回解析结果，不是返回 null。
   * （只在开头像 { 或 [ 时才试解析，避免把正常课表文本拖进 JSON.parse）
   */
  function asJson(rawText) {
    var t = String(rawText == null ? '' : rawText).trim();
    if (!/^[{[]/.test(t)) return null;
    try { return JSON.parse(t); } catch (e) { return null; }
  }

  /**
   * 数据文件里能"一起应用"的东西：学期开始日期、总周数、作息。
   *
   * 只挑这三样。提醒开关、主题、姓名、备份时间这些属于"这台设备上的人"，
   * 不该被一个文件改掉。
   *
   * 作息必须校验：写坏的作息如果当成合法值传进去，normPeriods 会退回**默认作息**，
   * 等于把用户自己的作息悄悄重置了 —— 那比不应用更糟。
   */
  function fileApply(data) {
    var out = { semesterStart: '', totalWeeks: 0, periods: null };
    var s = data && data.settings;
    if (s) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(String(s.semesterStart || ''))) out.semesterStart = s.semesterStart;
      var tw = Math.round(Number(s.totalWeeks) || 0);
      if (tw >= 1 && tw <= 30) out.totalWeeks = tw;
    }
    var ps = data && data.periods;
    if (Array.isArray(ps) && ps.length && ps.every(function (p) {
      return p && /^\d{1,2}:\d{2}$/.test(String(p.start || '')) &&
        /^\d{1,2}:\d{2}$/.test(String(p.end || ''));
    })) {
      out.periods = ps.map(function (p, i) { return { index: i + 1, start: p.start, end: p.end }; });
    }
    return (out.semesterStart || out.totalWeeks || out.periods) ? out : null;
  }

  /**
   * 把 TimeMate 的数据文件（课表文件 / 整份备份）转成导入器认识的课程对象。
   *
   * 为什么要有这一支：数据文件里是 JSON，按"课表文本"解析只会把 JSON 原文
   * 当成一门奇怪的课 —— 实测用户把导出的课表文件粘进这个框，预览显示"1 门课"，
   * 点「覆盖导入」就把课表覆盖成了垃圾。所以入口先认数据文件。
   */
  function coursesFromDataFile(list, data) {
    var warnings = [];
    var courses = [];
    var skipped = 0;
    list.forEach(function (c) {
      c = c || {};
      var name = String(c.name || '').trim();
      if (!name) { skipped++; return; }
      var rec = {
        name: name,
        teacher: String(c.teacher || ''),
        location: String(c.location || ''),
        color: /^#[0-9a-fA-F]{6}$/.test(c.color || '') ? c.color : null,
        day: Math.round(Number(c.day) || 0) || null,
        startPeriod: Math.round(Number(c.startPeriod) || 0) || null,
        span: Math.round(Number(c.span) || 0) || null,
        weekExpr: String(c.weekExpr == null ? '' : c.weekExpr),
        note: String(c.note || ''),
        source: 'datafile'
      };
      rec.maxWeek = U.parseWeeks(rec.weekExpr, 30).reduce(function (n, w) { return Math.max(n, w); }, 0);
      /* 数据文件里的字段是确定的，不存在"没认出来"，所以一律标成高置信度，
         预览里不会出现"需要确认"的黄标 */
      rec.__src = { confidence: 'high', warnings: [], raw: '' };
      courses.push(rec);
    });
    /* 缺星期/节次要先数出来（下面的兜底会把它们补上） */
    var noTime = courses.filter(function (c) { return !c.day || !c.startPeriod; }).length;

    /* 兜底自己来，**不能用 applyDefaults**：它会调 assignColors，
       而 assignColors 是按名字顺序发调色板颜色 —— 数据文件里现成的颜色会被
       全部改写，导进来跟在原设备上看到的不是一套色（实测第三门课 #e0574d 变成 #f5a524）。
       所以只给缺颜色的补，已有的原样保留。 */
    fillMissingColors(fallbackTimes(courses));

    if (skipped) warnings.push(skipped + ' 条没写课程名，已跳过');
    if (noTime) warnings.push(noTime + ' 门课缺星期/节次，已按顺序兜底，请在预览里确认');
    if (!data || !data.settings) warnings.push('这份文件里没带学期/作息信息，只导入课程');
    return { courses: courses, warnings: warnings, skipped: skipped };
  }

  /* ======================================================================
   * AI 识图：把视觉模型吐回来的东西变成**能直接录进去的课程**
   *
   * 为什么要这条：本地 OCR 是"先认字、再按规则猜布局"，表格一歪、有合并单元格、
   * 有页眉页脚就会猜错；视觉模型是**整张图一起看**，"这是周二的连堂课、
   * 第 1-2 节、1-16 周"它能直接说出来。
   *
   * 输出必须落到导入器认识的那套字段（name/day/startPeriod/span/weekExpr/…），
   * 这样点一下就能进现有的预览 → 追加导入；也就能顺手导出成课表文件给同学。
   *
   * 模型输出不可控，所以这一层必须宽容：围栏、前后废话、中英文字段名、时间串、
   * 缺字段都要能接住；接不住的记进 warnings 让人自己看，绝不硬塞。
   * ====================================================================== */

  var DAY_WORDS = {
    '一': 1, '二': 2, '三': 3, '四': 4, '五': 5, '六': 6, '日': 7, '天': 7,
    mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7
  };

  /**
   * 从"周一第1,2节{第1-16周}"这种时间串里拆出 day / 节次 / 周次。
   * 教务接口和模型都会吐这种写法（广财那个非官方 API 返回的正是它）。
   */
  function parseTimeString(s) {
    s = String(s == null ? '' : s);
    var out = {};
    var dm = /(?:周|星期|礼拜)\s*([一二三四五六日天]|[1-7])/.exec(s);
    if (dm) out.day = DAY_WORDS[dm[1]] || parseInt(dm[1], 10);
    else {
      var en = /\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*/i.exec(s);
      if (en) out.day = DAY_WORDS[en[1].toLowerCase()];
    }
    var p = extractPeriod(s);
    if (p && p.startPeriod) { out.startPeriod = p.startPeriod; out.span = p.span || 1; }
    var ws = findAllWeeks(s);
    if (ws.length) out.weekExpr = ws[0].expr;
    return out;
  }

  /** 缺颜色的按课程名发一个调色板颜色；**已有颜色原样保留** */
  function fillMissingColors(courses) {
    var idx = 0;
    var byName = {};
    courses.forEach(function (c) {
      if (c.color) return;
      if (!byName[c.name]) {
        byName[c.name] = Store.PALETTE[idx % Store.PALETTE.length];
        idx++;
      }
      c.color = byName[c.name];
    });
    return courses;
  }

  /** 缺星期/节次的兜底（不动颜色 —— 那是 fillMissingColors 的事） */
  function fallbackTimes(courses) {
    var nextPeriod = 1;
    courses.forEach(function (c) {
      if (!c.day) c.day = 1;
      if (!c.startPeriod) { c.startPeriod = nextPeriod; c.span = c.span || 1; }
      nextPeriod = Math.min(12, c.startPeriod + (c.span || 1));
    });
    return courses;
  }

  /** AI 的回答 → 课程（宽容解析，输出就是导入器认识的那套字段） */
  function parseAiAnswer(text) {
    var raw = String(text == null ? '' : text).trim();
    var fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
    if (fence) raw = fence[1].trim();

    /* 从第一个 { 或 [ 开始，逐步缩短到能解析为止（模型常在 JSON 后面再补一句人话） */
    var iArr = raw.indexOf('['), iObj = raw.indexOf('{');
    var start = iArr < 0 ? iObj : (iObj < 0 ? iArr : Math.min(iArr, iObj));
    var boxed = null;
    if (start >= 0) {
      for (var end = raw.length; end > start; end--) {
        try {
          var cand = JSON.parse(raw.slice(start, end));
          if (cand && typeof cand === 'object') { boxed = cand; break; }
        } catch (e) { /* 缩短一点再试 */ }
      }
    }
    if (!boxed) {
      return { courses: [], warnings: ['没能从 AI 的回答里找到 JSON。回答开头：' + raw.slice(0, 80)] };
    }
    var list = Array.isArray(boxed) ? boxed
      : (Array.isArray(boxed.courses) ? boxed.courses
        : (boxed.data && Array.isArray(boxed.data.courses) ? boxed.data.courses : null));
    if (!list) return { courses: [], warnings: ['AI 的回答里没有课程数组'] };

    var warnings = [];
    var skipped = 0;
    var courses = [];
    list.forEach(function (c) {
      if (!c || typeof c !== 'object') { skipped++; return; }
      var name = String(c.name || c.courseName || c.course || c.title ||
        c['课程'] || c['课程名'] || '').trim();
      if (!name) { skipped++; return; }
      var rec = {
        name: name,
        teacher: String(c.teacher || c['老师'] || c['教师'] || c['任课老师'] || '').trim(),
        location: String(c.location || c.room || c.place ||
          c['教室'] || c['地点'] || c['上课地点'] || '').trim(),
        color: /^#[0-9a-fA-F]{6}$/.test(c.color || '') ? c.color : null,
        day: Math.round(Number(c.day) || 0) || null,
        startPeriod: Math.round(Number(c.startPeriod || c.period || c['节次']) || 0) || null,
        span: Math.round(Number(c.span) || 0) || null,
        weekExpr: String(c.weekExpr || c.weeks || c['周次'] || '').trim(),
        note: String(c.note || ''),
        source: 'ai'
      };
      /* 时间串兜底："周一第1,2节{第1-16周}" */
      var t = c.time || c.when || c['时间'] || '';
      if (t) {
        var fromTime = parseTimeString(t);
        if (!rec.day && fromTime.day) rec.day = fromTime.day;
        if (!rec.startPeriod && fromTime.startPeriod) {
          rec.startPeriod = fromTime.startPeriod;
          rec.span = rec.span || fromTime.span;
        }
        if (!rec.weekExpr && fromTime.weekExpr) rec.weekExpr = fromTime.weekExpr;
      }
      if (!rec.weekExpr) rec.weekExpr = '1-' + Store.settings().totalWeeks;
      /* 周次字段要归一化：模型常写成"7,9,12,14周"甚至"全学期"，
         原样存下去导入后是"周次无效"（预览里看不出来，但课表会少课）。 */
      if (/全学期|每周|每周都上/.test(rec.weekExpr)) {
        rec.weekExpr = '1-' + Store.settings().totalWeeks;
      } else {
        var wsIn = findAllWeeks(rec.weekExpr);
        if (wsIn.length) rec.weekExpr = wsIn[0].expr;
      }
      rec.maxWeek = U.parseWeeks(rec.weekExpr, 30).reduce(function (n, w) { return Math.max(n, w); }, 0);
      rec.__src = { confidence: 'high', warnings: [], raw: '' };
      courses.push(rec);
    });

    var noTime = courses.filter(function (c) { return !c.day || !c.startPeriod; }).length;
    fillMissingColors(fallbackTimes(courses));
    if (skipped) warnings.push(skipped + ' 条没有课程名，已跳过');
    if (noTime) warnings.push(noTime + ' 门课缺星期/节次（AI 没给全），已按顺序兜底，请在预览里确认');
    if (!courses.length) warnings.push('AI 没有识别出任何课程');
    return { courses: courses, warnings: warnings };
  }

  /* ======================================================================
   * 书签小工具：在教务课表页点一下，课表进剪贴板
   *
   * 为什么需要它：教务系统没有"导出课表"的按钮，同学只能 Ctrl+A、Ctrl+C 再回来粘，
   * 手机上更难操作（长按选中一大片表格）。
   *
   * 为什么不用 navigator.clipboard：教务系统是 **http** 页面（不是 https），
   * 不属于安全上下文，navigator.clipboard 直接不可用。所以走
   * "选中表格 + document.execCommand('copy')" 这条老路 —— 反而更好：
   * 它会同时写入 text/html，**rowspan（连堂课）能保住**，
   * 而 TimeMate 的导入器优先读的正是 text/html。
   *
   * 写成真函数而不是字符串常量：这样它本身可以被自测（拿假 document 调），
   * 书签链接由它的源码拼出来，不会出现"说明和代码两处不一致"。
   * ====================================================================== */

  function jwGrab() {
    var tables = [].slice.call(document.querySelectorAll('table'));
    if (!tables.length) {
      alert('这个页面上没有表格。\n先打开教务系统的「课表查询」页面，再点这个书签。');
      return;
    }
    /* 正方教务的课表表格 id 通常是 kbtable；没有就挑行数最多的那张 */
    var t = document.getElementById('kbtable');
    if (!t) {
      tables.sort(function (a, b) {
        return (b.rows ? b.rows.length : 0) - (a.rows ? a.rows.length : 0);
      });
      t = tables[0];
    }
    var rows = t.rows ? t.rows.length : 0;
    if (rows < 3) {
      alert('找到的表格只有 ' + rows + ' 行，看着不像课表。\n先打开「课表查询」页面再点。');
      return;
    }
    var range = document.createRange();
    range.selectNode(t);            // 连 <table> 一起选，剪贴板里才带表格结构（不是纯文字）
    var sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    sel.removeAllRanges();
    alert(ok
      ? '课表已复制（' + rows + ' 行）✅\n\n回到 TimeMate → 导入课表 → 点「读取剪贴板并预览」'
      : '浏览器不让自动复制。表格已经帮你选中了，按一次 Ctrl+C 就行。');
  }

  /** 拼出书签链接（javascript: + 百分号编码的函数源码） */
  function bookmarkletHref() {
    return 'javascript:' + encodeURIComponent('(' + jwGrab.toString() + ')();void 0');
  }

  /**
   * @param {string} rawText 粘贴/上传的文本
   * @param {string} [rawHtml] 剪贴板里的 text/html（如果有）
   */
  function parseInput(rawText, rawHtml) {
    /* ---- 0) 数据文件（JSON）优先认：它不是课表文本，按文本解析只会得到垃圾 ---- */
    var json = asJson(rawText);
    if (json && typeof json === 'object') {
      var data = (json.data && typeof json.data === 'object') ? json.data : json;
      var list = null;
      if (Array.isArray(data.courses)) list = data.courses;
      else if (Array.isArray(json)) list = json;          // 也接受裸的课程数组
      if (list) {
        var conv = coursesFromDataFile(list, data);
        /* 课表文件带 timemate:'coursefile' 标记；整份备份里有 tasks/plans/meta。
           不能只看"有没有 settings" —— 课表文件也带 settings，那样会把课表文件叫成备份。 */
        var isCoursefile = data.timemate === 'coursefile' ||
          !(data.tasks || data.plans || data.meta);
        return {
          courses: conv.courses,
          warnings: conv.warnings,
          meta: {
            source: 'datafile',
            fileKind: isCoursefile ? 'coursefile' : 'backup',
            hasSettings: !!data.settings,
            skipped: conv.skipped
          },
          maxWeek: conv.courses.reduce(function (n, c) { return Math.max(n, c.maxWeek || 0); }, 0),
          rawText: rawText,
          rawHtml: '',
          apply: fileApply(data)
        };
      }
      /* 是 JSON 但不是课程数据（比如只有设置）→ 明确说清楚，别让它当成课表导进去 */
      return {
        courses: [],
        warnings: ['这段内容是一份 JSON，但里面没有课程数据。' +
          '要导入数据文件请用「设置 → 从文件导入」；要粘贴课表，请贴教务系统的课表页面文字。'],
        meta: { source: 'json-unknown' },
        maxWeek: 0,
        rawText: rawText,
        rawHtml: ''
      };
    }
    var warnings = [];
    var result = null;
    var html = rawHtml && /<table/i.test(rawHtml) ? rawHtml : null;
    if (!html && /<table/i.test(String(rawText || ''))) html = String(rawText);

    if (html) {
      var fromHtml = matrixFromHtml(html);
      if (fromHtml && fromHtml.filled >= 2) {
        var r1 = coursesFromMatrix(fromHtml.matrix);
        r1.meta.source = 'html';
        r1.meta.tableIndex = fromHtml.index;
        result = r1;
      } else {
        warnings.push('HTML 里没找到有效表格，已改用文本方式解析');
      }
    }

    if (!result) {
      var text = stripTagsSync(rawText);
      var ls = text.split(/\r?\n/).filter(function (l) { return l.trim() !== ''; });

      /* 清掉教务系统的页眉页脚 —— 否则它们会变成莫名其妙的"课程"。
         只在整行都是噪声词、且不含星期/节次线索时才删，避免误伤真课表。 */
      var beforeNoise = ls.length;
      ls = ls.filter(function (l) { return !isNoiseLine(l); });
      if (ls.length < beforeNoise) {
        warnings.push('已忽略 ' + (beforeNoise - ls.length) + ' 行页面文字（页眉/页脚/按钮之类）');
      }
      if (!ls.length) return { courses: [], warnings: ['没认出任何课表内容'], meta: { source: 'text' } };

      /* 分隔符检测要在「引号合并后」的文本上做：Excel 那种多行格子会让原始文本
         看起来很乱，检测器会直接放弃，于是白白错过表格解析那条更准的路。 */
      var flat = joinQuotedLines(text);
      var delim = detectDelimiter(flat);
      var aligned = ls.length > 2 && looksSpaceAligned(ls);

      // 先看是不是"表格型"文本：任意一行的星期名数量 >= 3
      var headerish = ls.slice(0, 8).some(function (l) {
        var n = 0;
        ['一', '二', '三', '四', '五', '六', '日', '天'].forEach(function (d) {
          if (new RegExp('(周|星期|礼拜)' + d).test(l)) n++;
        });
        return n >= 3;
      });

      /* 表格型文本里，格子内容常常自带换行（"数据结构1\n王建国\n1-16周"）。
         粘成纯文本后这些换行会把一行拆成好几行，列就对不齐了 ——
         用户看到的现象是"星期全变成周一"。以节次/时间开头的行才算新行，
         其余接回上一行，把格子拼回来。 */
      if (headerish) {
        var rejoined = rejoinWrappedRows(ls);
        if (rejoined.length < ls.length) {
          warnings.push('已把折行的格子拼回去（' + ls.length + ' 行 → ' + rejoined.length + ' 行）');
          ls = rejoined;
          text = ls.join('\n');
        }
      }

      if (delim && delim.cols >= 3 && (headerish || ls.length >= 2)) {
        var m1 = matrixFromText(text, delim.delim, false);
        var r2 = coursesFromMatrix(m1);
        r2.meta.source = 'delimited:' + (delim.delim === '\t' ? 'tab' : delim.delim);
        if (r2.courses.length) {
          result = r2;
          /* 纯文本里"格子内的换行"和"行的结束"是同一个字符，无引号时理论上无法还原。
             遇到列数参差不齐的情况，别让用户拿到悄悄错位的结果 —— 明确告诉他怎么最准。 */
          var counts = {};
          ls.forEach(function (l) { counts[l.split('\t').length] = 1; });
          if (Object.keys(counts).length > 2) {
            warnings.push('这段纯文本里有些格子是折行的，行数可能对不齐。' +
              '最准的做法：在教务系统课表页 Ctrl+A 全选 → Ctrl+C → 回来点「读取剪贴板并预览」' +
              '（那样会带上网页表格，行列都是准的）。');
          }
        }
        else warnings.push('按分隔符（' + (delim.delim === '\t' ? 'Tab' : delim.delim) + '）切分后没解析出课程，已改用逐行解析');
      }

      if ((!result || !result.courses.length) && aligned) {
        var m2 = matrixFromText(text, null, true);
        var r3 = coursesFromMatrix(m2);
        r3.meta.source = 'space-aligned';
        if (r3.courses.length) result = r3;
      }

      if (!result || !result.courses.length) {
        var r4 = parseFreeText(text);
        r4.meta.source = 'free-text';
        if (!result || r4.courses.length > result.courses.length) result = r4;
      }
    }

    var courses = dedupe(applyDefaults(result.courses.map(normCourse)));
    var maxWeek = courses.reduce(function (n, c) { return Math.max(n, c.maxWeek); }, 0);

    if (!courses.length) warnings.push('没能从内容里解析出任何课程，检查一下格式，或者试试「填入示例」看看支持的写法');
    if (maxWeek > Store.settings().totalWeeks) {
      warnings.push('解析到第 ' + maxWeek + ' 周，导入后学期总周数会从 ' + Store.settings().totalWeeks + ' 调整为 ' + maxWeek);
    }
    var lowCount = courses.filter(function (c) { return c.__src.confidence !== 'high'; }).length;
    if (lowCount) warnings.push(lowCount + ' 门课有字段没完全识别（标黄），建议在预览里确认一下');

    return {
      courses: courses,
      warnings: warnings,
      meta: result.meta,
      maxWeek: maxWeek,
      rawText: rawText,
      rawHtml: rawHtml || ''
    };
  }

  function stripTagsSync(s) {
    s = String(s || '');
    if (/<[a-z][\s\S]*>/i.test(s)) return htmlToText(s);
    return s;
  }

  /** 兜底：没写清星期/节次的给个默认值，避免入不了库 */
  function applyDefaults(courses) {
    var nextPeriod = 1;
    courses.forEach(function (c) {
      if (!c.day) c.day = 1;
      if (!c.startPeriod) { c.startPeriod = nextPeriod; c.span = c.span || 1; }
      nextPeriod = Math.min(12, c.startPeriod + c.span);
    });
    return assignColors(courses);
  }

  /* ======================================================================
   * 十、预览与入库
   * ====================================================================== */

  var DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

  function courseLine(c) {
    return DAY_NAMES[c.day - 1] + ' 第' + c.startPeriod + '-' + (c.startPeriod + c.span - 1) + '节 · ' +
      weekLabel(c.weekExpr);
  }

  function weekLabel(expr) {
    var weeks = U.parseWeeks(expr, 30);
    var parity = U.detectParity(weeks);
    if (!weeks.length) return '周次无效';
    var base = parity ? String(expr).replace(/[单双]$/, '') : String(expr);
    return base.replace(/-/g, '–') + ' 周' + (parity ? '（' + parity + '）' : '') +
      ' · 共 ' + weeks.length + ' 次';
  }

  function findConflictsWithExisting(course) {
    return Store.get().courses.filter(function (x) {
      if (x.day !== course.day) return false;
      var a1 = course.startPeriod, a2 = course.startPeriod + course.span - 1;
      var b1 = x.startPeriod, b2 = x.startPeriod + x.span - 1;
      if (a2 < b1 || b2 < a1) return false;
      var w1 = U.parseWeeks(course.weekExpr, 30), w2 = U.parseWeeks(x.weekExpr, 30);
      return w1.some(function (w) { return w2.indexOf(w) >= 0; });
    });
  }

  function renderPreviewList(host, state) {
    if (!state.list.length) {
      host.innerHTML = '<div class="empty-hint">没有可导入的课程</div>';
      return;
    }
    host.innerHTML = state.list.map(function (c, i) {
      var conflict = state.mode === 'append' ? findConflictsWithExisting(c) : [];
      var conf = c.__src.confidence;
      return '<li class="imp__row' + (state.sel[i] ? '' : ' is-off') + '">' +
        '<label class="imp__check"><input type="checkbox" data-sel="' + i + '"' + (state.sel[i] ? ' checked' : '') + '></label>' +
        '<span class="dot" style="--c:' + c.color + '"></span>' +
        '<div class="imp__main" data-edit="' + i + '">' +
        '<div class="imp__name">' + U.esc(c.name) +
        (conf === 'low' ? '<span class="imp__flag imp__flag--low" title="' +
          U.esc(c.__src.warnings.join('；')) + '">需要确认</span>' : '') +
        (conf === 'mid' ? '<span class="imp__flag" title="' +
          U.esc(c.__src.warnings.join('；')) + '">周次待确认</span>' : '') +
        '</div>' +
        '<div class="imp__sub dim">' + U.esc(courseLine(c)) +
        (c.location ? ' · ' + U.esc(c.location) : '') +
        (c.teacher ? ' · ' + U.esc(c.teacher) : '') +
        '</div>' +
        (conflict.length ? '<div class="imp__sub imp__sub--warn">⚠ 与已有课程「' +
          U.esc(conflict.map(function (x) { return x.name; }).join('、')) + '」时间重叠</div>' : '') +
        '</div>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-edit="' + i + '">修改</button>' +
        '</li>';
    }).join('');
  }

  /**
   * 预览里那行"同时应用文件里的学期/总周数/作息"。
   * 默认勾上（用户要的就是一起应用），但把"会改成什么"一条条列出来 ——
   * 免得出现"我的作息怎么被换了"这种事故。
   */
  function applyRowHTML(apply, checked) {
    var st = Store.settings();
    var bits = [];
    if (apply.semesterStart && apply.semesterStart !== st.semesterStart) {
      bits.push('开学日期 ' + st.semesterStart + ' → ' + apply.semesterStart);
    }
    if (apply.totalWeeks && apply.totalWeeks !== st.totalWeeks) {
      bits.push('总周数 ' + st.totalWeeks + ' → ' + apply.totalWeeks);
    }
    if (apply.periods) {
      bits.push('作息换成文件里的 ' + apply.periods.length + ' 节（第一节 ' + apply.periods[0].start + '）');
    }
    return '<label class="imp__apply"><input type="checkbox" data-apply' + (checked ? ' checked' : '') + '>' +
      '<span>同时应用文件里的 <b>学期 / 总周数 / 作息</b>' +
      '<span class="dim">' + (bits.length ? '：' + U.esc(bits.join('；')) : '（和现在一致）') +
      '</span></span></label>';
  }

  function openPreview(result) {
    var workspace = Store.workspaceVersion;
    var appendOnly = result.meta && result.meta.source === 'datafile';
    var state = {
      list: result.courses.slice(),
      sel: result.courses.map(function () { return true; }),
      mode: 'append'
    };

    var metaText = describeMeta(result);

    var modal = Modal.open({
      title: '导入预览（' + state.list.length + ' 门课）',
      wide: true,
      html:
        '<div class="imp">' +
        '<div class="imp__meta">' + metaText + '</div>' +
        (result.warnings.length ? '<div class="notice notice--warn">' +
          result.warnings.map(U.esc).join('<br>') + '</div>' : '') +
        (appendOnly ? '<p class="dim">本次只追加课程。勾选下方选项可一并应用文件中的学期和作息。</p>' : '') +
        (result.apply ? applyRowHTML(result.apply, !appendOnly) : '') +
        '<div class="imp__toolbar">' +
        '<div class="segmented">' +
        '<button type="button" class="segmented__btn is-on" data-mode="append">追加到现有课表</button>' +
        (appendOnly ? '' : '<button type="button" class="segmented__btn" data-mode="replace">覆盖现有课表</button>') +
        '</div>' +
        '<div class="imp__toolbar-right">' +
        '<button type="button" class="btn btn--ghost btn--sm" data-all="1">全选</button>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-all="0">全不选</button>' +
        '</div></div>' +
        '<ul class="imp__list" data-list></ul>' +
        '<div class="dim imp__tip">点任意一行可以修改内容（不会立刻写进课表）。取消勾选的课程不会导入。</div>' +
        '</div>',
      buttons: [
        {
          label: '返回重新粘贴', className: 'btn--ghost', close: false,
          onClick: function () {
            modal.close();
            setTimeout(function () {
              if (workspace === Store.workspaceVersion) openWizard(result.rawText, result.rawHtml);
            }, 220);
            return false;
          }
        },
        appendOnly ? null : {
          label: '覆盖导入', className: 'btn--danger-ghost', close: false,
          onClick: function () {
            var chosen = pick();
            if (!chosen.length) { Toast.show('至少选一门课', 'warn'); return false; }
            var confirmation = Store.workspaceStamp();
            var apply = pickApply();
            Modal.confirm({
              title: '覆盖现有课表',
              message: '将删除现有 ' + Store.get().courses.length + ' 门课程，导入 ' + chosen.length + ' 门。',
              detail: '操作前会保存本机恢复点。若课表已开启云同步，覆盖结果也会同步到同账号的其他设备。',
              okText: '覆盖导入', danger: true
            }).then(function (ok) {
              if (!ok || workspace !== Store.workspaceVersion) return;
              try {
                Store.assertWorkspaceUnchanged(confirmation);
                commit(chosen, 'replace', apply);
                modal.close();
              } catch (error) { Toast.show(error.message, 'error', 5000); }
            });
            return false;
          }
        },
        {
          label: '追加导入', className: 'btn--primary', close: false,
          onClick: function () {
            var chosen = pick();
            if (!chosen.length) { Toast.show('至少选一门课', 'warn'); return false; }
            try {
              commit(chosen, 'append', pickApply());
              modal.close();
            } catch (error) { Toast.show(error.message, 'error', 5000); }
            return false;
          }
        }
      ]
    });

    var listHost = modal.body.querySelector('[data-list]');

    function refresh() {
      renderPreviewList(listHost, state);
    }

    function pick() {
      return state.list.filter(function (c, i) { return state.sel[i]; });
    }

    /* 预览里那个"同时应用学期/作息"的勾选：勾了才应用（默认勾上） */
    function pickApply() {
      var cb = modal.body.querySelector('[data-apply]');
      return (result.apply && cb && cb.checked) ? result.apply : null;
    }

    refresh();

    modal.body.addEventListener('click', function (e) {
      var mb = e.target.closest('[data-mode]');
      if (mb) {
        state.mode = mb.dataset.mode;
        modal.body.querySelectorAll('[data-mode]').forEach(function (b) {
          b.classList.toggle('is-on', b === mb);
        });
        refresh();
        return;
      }
      var ab = e.target.closest('[data-all]');
      if (ab) {
        var on = ab.dataset.all === '1';
        state.sel = state.list.map(function () { return on; });
        refresh();
        return;
      }
      var eb = e.target.closest('[data-edit]');
      if (eb) {
        var i = +eb.dataset.edit;
        var course = state.list[i];
        Courses.openEditor(course, null, {
          noDelete: true,
          skipConflictCheck: true,   // 冲突在预览列表里已经标出来了
          title: '修改导入的课程',
          onSave: function (saved) {
            saved.__src = course.__src;
            saved.maxWeek = U.parseWeeks(saved.weekExpr, 30).reduce(function (n, w) { return Math.max(n, w); }, 0);
            state.list[i] = saved;
            refresh();
            Toast.show('已更新（还没导入，记得点追加/覆盖）', 'ok', 3000);
          }
        });
      }
    });

    modal.body.addEventListener('change', function (e) {
      var cb = e.target.closest('[data-sel]');
      if (cb) {
        state.sel[+cb.dataset.sel] = cb.checked;
        cb.closest('.imp__row').classList.toggle('is-off', !cb.checked);
      }
    });

    return modal;
  }

  function describeMeta(result) {
    var m = result.meta || {};
    var bits = [];
    if (m.source === 'ocr') bits.push('来源：课表截图识别（' + (m.engine || 'OCR') + '）');
    else if (m.source === 'ai') bits.push('来源：AI 识图（' + (m.model || '视觉模型') + '）· 整张图一起看，布局歪了也能认');
    else if (m.source === 'datafile') bits.push('来源：TimeMate 数据文件（' +
      (m.fileKind === 'backup' ? '整份备份' : '课表文件') + '）· 字段是现成的，不需要识别');
    else if (String(m.source) === 'json-unknown') bits.push('这段是 JSON，但不是课表数据');
    else if (m.source === 'html') bits.push('来源：网页表格');
    else if (String(m.source).indexOf('delimited') === 0) bits.push('来源：' + (m.source === 'delimited:tab' ? 'Tab 分隔表格（Excel 复制）' : 'CSV 表格'));
    else if (m.source === 'space-aligned') bits.push('来源：空格对齐表格');
    else if (m.source === 'free-text') bits.push('来源：逐行文本');
    else bits.push('来源：' + (m.source || '未知'));
    if (m.rows) bits.push(m.rows + ' 行 × ' + m.cols + ' 列');
    if (m.headerRow >= 0) bits.push('表头在第 ' + (m.headerRow + 1) + ' 行');
    if (m.transposed) bits.push('识别为竖排课表');
    if (m.guessedDays) bits.push('没找到星期表头，按"第一列节次 + 后面 7 列周一到周日"猜测');
    if (m.skipped) bits.push('跳过 ' + m.skipped + ' 个无法识别的单元格');
    if (m.multiCells) bits.push(m.multiCells + ' 个格子里解析出多门课');
    if (m.blocks) bits.push(m.blocks + ' 行文本');
    return '<b>解析完成</b> · ' + bits.join(' · ');
  }

  /**
   * 入库。
   * @param {Array} list 要导入的课程
   * @param {string} mode 'append' | 'replace'
   * @param {Object} [apply] 数据文件里的学期/总周数/作息（预览里勾选了才传进来）
   */
  function commit(list, mode, apply) {
    var maxWeek = list.reduce(function (n, c) { return Math.max(n, c.maxWeek || 0); }, 0);
    var added = list.length;
    function updateCourses(st) {
      if (mode === 'replace') st.courses = [];
      list.forEach(function (c) {
        var rec = {
          name: c.name, teacher: c.teacher, location: c.location, color: c.color,
          day: c.day, startPeriod: c.startPeriod, span: c.span, weekExpr: c.weekExpr, note: c.note || ''
        };
        st.courses.push(Store.normalize({ courses: [rec] }).courses[0]);
      });
      if (maxWeek > st.settings.totalWeeks) {
        st.settings.totalWeeks = U.clamp(maxWeek, 1, 30);
      }
      /* 数据文件里带来的学期设置：学期开始日期、总周数、作息。
         走 Store.normalize 过一遍，作息照旧由 normPeriods 校验 ——
         非法作息会退回默认值，所以 fileApply() 已经先挡了一道。 */
      if (apply) {
        if (apply.semesterStart) st.settings.semesterStart = apply.semesterStart;
        if (apply.totalWeeks) st.settings.totalWeeks = U.clamp(apply.totalWeeks, 1, 30);
        if (apply.periods) st.periods = Store.normalize({ periods: apply.periods }).periods;
      }
    }
    if (mode === 'replace') {
      Store.withRecovery('覆盖导入课表前', function () { Store.update(updateCourses, 'courses:import'); });
    } else Store.update(updateCourses, 'courses:import');
    var extra = apply ? '，学期/作息也一起应用了' : '';
    Toast.show((mode === 'replace' ? '已覆盖导入 ' : '已追加 ') + added + ' 门课程' + extra, 'ok', 3200);
    if (typeof App !== 'undefined' && App.go) App.go('schedule');
  }

  /* ======================================================================
   * 十一、本地识别服务（截图识别）
   * 识别要跑 OCR，浏览器里做不了（小字号中文必错），所以由 start-server.bat
   * 起的本地服务来做：App 把图片 POST 过去，拿回识别好的表格 HTML，
   * 再走上面同一套解析 + 预览流程。
   * ====================================================================== */

  // 找到的服务地址记在这里。直接双击 HTML 文件打开时，页面并不知道服务在哪个端口，
  // 所以按顺序试：先试固定的 8765（正常情况就是它），再兼容早期的 8080 那一段。
  var ocrFoundBase = null;
  var OCR_PORT_RANGES = [[8765, 8799], [8080, 8099]];

  function ocrPorts() {
    var out = [];
    OCR_PORT_RANGES.forEach(function (r) {
      for (var p = r[0]; p <= r[1]; p++) out.push(p);
    });
    return out;
  }

  function ocrOpenedAsFile() {
    return !(location.protocol === 'http:' || location.protocol === 'https:');
  }

  function ocrBase() {
    if (!ocrOpenedAsFile()) return location.origin;
    return ocrFoundBase || 'http://127.0.0.1:8765';
  }

  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('超时')); }, ms);
      promise.then(function (v) { clearTimeout(t); resolve(v); },
        function (e) { clearTimeout(t); reject(e); });
    });
  }

  function pingBase(base) {
    return withTimeout(
      fetch(base + '/api/ping', { cache: 'no-store' })
        .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
        .then(function (j) { if (!j || !j.ok) throw new Error('服务响应异常'); return j; }),
      1500);
  }

  function ocrPing() {
    if (!ocrOpenedAsFile()) return pingBase(location.origin);
    if (ocrFoundBase) {
      return pingBase(ocrFoundBase).catch(function (e) {
        ocrFoundBase = null;                 // 服务可能重启换端口了，重新找一遍
        throw e;
      });
    }
    var ports = ocrPorts();
    var deadline = Date.now() + 8000;        // 总时限，防止某个端口卡住时一直转圈
    return new Promise(function (resolve, reject) {
      (function tryNext(i) {
        if (i >= ports.length || Date.now() > deadline) {
          reject(new Error('没找到本地识别服务'));
          return;
        }
        var base = 'http://127.0.0.1:' + ports[i];
        pingBase(base).then(function (info) {
          ocrFoundBase = base;
          resolve(info);
        }, function () { tryNext(i + 1); });
      })(0);
    });
  }

  /** AI 配置状态：base_url / model / 有没有填 key（服务端不回显 key） */
  function aiStatus() {
    return withTimeout(
      fetch(ocrBase() + '/api/ai', { cache: 'no-store' })
        .then(function (r) { return r.json(); }),
      4000);
  }

  /** 保存 AI 配置（只在你自己这台机器上落盘） */
  function aiSaveConfig(cfg) {
    return withTimeout(
      fetch(ocrBase() + '/api/ai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(cfg)
      }).then(function (r) { return r.json(); }),
      8000);
  }

  /**
   * 把截图交给视觉模型，拿回它吐的原文。
   * 解析成课程由 parseAiAnswer() 负责 —— 服务端保持"哑"，两边各管一段。
   */
  function aiUpload(file) {
    return withTimeout(
      file.arrayBuffer().then(function (buf) {
        return fetch(ocrBase() + '/api/ai-ocr', {
          method: 'POST',
          headers: { 'Content-Type': file.type || 'image/png' },
          body: buf
        }).then(function (r) { return r.json(); });
      }),
      180000);        // 视觉模型慢，给三分钟
  }

  function ocrUpload(file, onProgress) {
    return fetch(ocrBase() + '/api/ocr', {
      method: 'POST',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-Filename': file.name || 'shot.png'
      },
      body: file
    }).then(function (r) {
      if (!r.ok) throw new Error('服务返回 HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      if (!j || !j.ok) throw new Error((j && j.error) || '识别失败');
      return j;
    }, function (e) {
      ocrFoundBase = null;                   // 连不上了，下次重新找
      throw e;
    });
  }

  /**
   * 截图识别用不了时的提示。
   * 设计原则：**只给一步**。解释、备选方案都收进「其他办法」里，
   * 而且只要服务起来了就自动继续（不用用户再点一次）。
   */
  function openOcrHelp(err, onReady) {
    var timer = null;
    var done = false;

    function finish(info) {
      if (done) return;
      done = true;
      if (timer) clearInterval(timer);
      if (onReady) onReady(info);
    }

    var modal = Modal.open({
      title: '还差一步：启动识别服务',
      html:
        '<p class="confirm-text">识别截图要靠电脑上的一个小服务，它现在没在运行' +
        '（浏览器不允许网页自己启动程序，这是所有浏览器的限制）。</p>' +
        '<p><b>双击桌面上的 <code>TimeMate</code> 图标</b>，它等于「启动服务 + 打开本页」。' +
        '回来之后不用做别的 —— 这个窗口会自己连上并继续识别。</p>' +
        '<p class="dim" data-ocrstate>正在等待服务…（大概 10 秒）</p>',
      buttons: [
        {
          label: '再试一次',
          className: 'btn--primary',
          onClick: function (values, api) {
            var st = api.body.querySelector('[data-ocrstate]');
            if (st) st.textContent = '正在检测…';
            ocrPing().then(function (info) {
              api.close('retry');
              finish(info);
            }, function () {
              if (st) st.textContent = '还没连上。确认那个黑窗口还开着（关掉窗口 = 服务停了）。';
            });
            return false;
          }
        },
        { label: '其他办法', onClick: function () { openOcrHelpMore(); return true; } }
      ]
    });

    // 自动重连：服务一起来就关掉弹窗、直接弹出选图窗口
    timer = setInterval(function () {
      ocrPing().then(function (info) {
        modal.close('auto');
        finish(info);
      }, function () { /* 还没起来，继续等 */ });
    }, 3000);
  }

  /** 详细说明（收在「其他办法」里，不进主弹窗） */
  function openOcrHelpMore() {
    Modal.open({
      title: '识别截图的几种用法',
      html:
        '<ol class="imp__howto">' +
        '<li><b>桌面图标（推荐）：</b>双击桌面上的 <code>TimeMate</code> 图标 = 启动服务 + 打开本页，' +
        '以后固定用它打开就行。</li>' +
        '<li><b>一劳永逸：</b>双击一次文件夹里的 <code>开机自动启动识别服务.bat</code>，' +
        '以后服务随开机在后台静默运行，你<b>直接双击 <code>TimeMate.html</code></b> 就能识别，' +
        '不用图标、不用管地址。取消就双击 <code>取消开机自动启动.bat</code>。</li>' +
        '<li><b>完全不开服务：</b>把截图拖到 <code>识别课表截图.bat</code> 上，' +
        '它会生成 <code>xxx_识别结果.html</code>，再用「导入课表 → 选择文件」导进来。</li>' +
        '</ol>' +
        '<p class="dim">服务地址固定是 <code>http://127.0.0.1:8765/</code>。' +
        '这个页面会自己找到它，所以只要它在跑，不用管端口和地址。</p>',
      buttons: [{ label: '知道了', className: 'btn--primary' }]
    });
  }


  var DEMO_HTML =
    '<table border="1">' +
    '<tr><td>节次</td><td>周一</td><td>周二</td><td>周三</td><td>周四</td><td>周五</td></tr>' +
    '<tr><td>1-2节</td><td>数据结构A(2)<br>王建国<br>教一101<br>1-16周</td><td>线性代数<br>刘敏<br>教二108<br>1-16周</td>' +
    '<td>大学物理<br>陈立<br>教一303<br>1-16周</td><td></td><td>概率论与数理统计<br>周涛<br>教二210<br>1-16周</td></tr>' +
    '<tr><td>3-4节</td><td>大学英语（四）<br>Emily Chen<br>外语楼305<br>1-16周</td><td></td><td></td>' +
    '<td>体育（羽毛球）<br>孙老师<br>体育馆<br>1-16周</td><td></td></tr>' +
    '<tr><td>5-6节</td><td></td><td>数据结构与算法<br>王强<br>计算机楼402<br>1-16周</td>' +
    '<td>计算机网络<br>赵鹏<br>计算机楼401<br>1-16周</td><td>形势与政策<br>李娜<br>教三105<br>1-16周(单)</td><td></td></tr>' +
    '<tr><td>7-8节</td><td></td><td>数据结构实验<br>王强<br>计算机楼机房A<br>2-16周(双)</td><td></td>' +
    '<td>计算机网络实验<br>赵鹏<br>计算机楼机房B<br>3-15周(单)</td><td></td></tr>' +
    '</table>';

  var DEMO_TEXT =
    '数据结构 王建国 教一101 周一 1-2节 1-16周\n' +
    '数据结构与算法 王强 计算机楼402 周二 5-6节 1-16周\n' +
    '数据结构实验 王强 计算机楼机房A 周二 7-8节 2-16周(双)\n' +
    '大学物理 陈立 教一303 周三 1-2节 1-16周';

  /**
   * @param {string} prefill
   * @param {string} prefillHtml
   */
  function openWizard(prefill, prefillHtml) {
    var workspace = Store.workspaceVersion;
    var htmlPaste = prefillHtml || null;

    var modal = Modal.open({
      title: '导入课表',
      wide: true,
      html:
        '<div class="imp">' +
        '<ol class="imp__howto">' +
        '<li><b>最快：先在教务系统里选中课表复制，回来点下面那个「读取剪贴板」</b>。' +
        '一步到预览，不用点输入框、不用按 Ctrl+V（手机上尤其省事）。</li>' +
        '<li><b>手动粘也行</b>：打开课表页面，把表格连边框一起拖选 → Ctrl+C → 点输入框 → Ctrl+V。' +
        '这样连单双周、上课地点都能一起带过来，最准。</li>' +
        '<li><b>Excel / CSV</b>：教务系统导出后用「选择文件」，或把表格内容直接粘进来。</li>' +
        '<li><b>一行一门课</b>：<code>数据结构 王建国 教一101 周一 1-2节 1-16周</code>，一行一门，顺序随意。</li>' +
        '<li><b>只有截图、又懒得开电脑？</b>也可以不识别 —— 让有电脑的同学用「识别课表截图」导一份、' +
        '在「设置 → 导出课表给同学」发给群里，你一步导入就行。</li>' +
        '</ol>' +
        '<div class="imp__actions imp__actions--main">' +
        '<button type="button" class="btn btn--primary" data-clip>📋 读取剪贴板并预览</button>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-file>选择文件…</button>' +
        '<input type="file" hidden data-fileinput accept=".html,.htm,.csv,.txt,.tsv,.json">' +
        '</div>' +
        '<textarea class="input input--area imp__paste" rows="9" data-paste ' +
        'placeholder="也可以在这里手动粘贴（Ctrl+V）…&#10;支持网页表格、Excel 复制的内容、或一行一门课的纯文本"></textarea>' +
        '<div class="dim imp__hint" data-hint>还没有内容。</div>' +
        /* 截图识别单独成块：服务在跑时会被整块提到最前面当主操作 */
        '<div data-ocr-block>' +
        '<div class="imp__actions">' +
        '<button type="button" class="btn btn--primary btn--sm" data-ai>🤖 AI 识图（更准）</button>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-ocr>📷 本地识别截图</button>' +
        '<input type="file" hidden data-ocrfile accept="image/*">' +
        '<input type="file" hidden data-aifile accept="image/*">' +
        '</div>' +
        '<div class="dim imp__hint" data-ocrhint>检测本地识别服务…</div>' +
        '<div class="dim imp__hint" data-aihint></div>' +
        '</div>' +
        /* 书签小工具：教务课表页点一下 → 课表进剪贴板。零账号、零安装，手机也能用。 */
        '<details class="imp__more"><summary>更省事：拖一个「抓课表」书签</summary>' +
        '<div class="bmk">' +
        '<div class="bmk__row">' +
        '<a class="btn btn--primary btn--sm" data-bmk href="' + bookmarkletHref() + '">📋 抓课表</a>' +
        '<span class="dim">← 把它拖到浏览器的书签栏</span>' +
        '</div>' +
        '<ol class="bmk__steps">' +
        '<li>把左边那个按钮<b>拖到书签栏</b>（手机上：用下面的「复制代码」自己新建一个书签，网址粘进去）</li>' +
        '<li>打开教务系统的<b>课表查询</b>页面，<b>点一下这个书签</b> —— 课表就进剪贴板了</li>' +
        '<li>回到这里，点上面的「读取剪贴板并预览」</li>' +
        '</ol>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-bmk-copy>复制书签代码</button>' +
        '<div class="dim imp__hint">它只做一件事：把你眼前那张课表原样复制到剪贴板。' +
        '不联网、不碰你的账号密码 —— 因为是在你自己已经登录的页面上点一下。</div>' +
        '</div></details>' +
        '<details class="imp__more"><summary>其它导入方式（示例数据）</summary>' +
        '<div class="imp__actions">' +
        '<button type="button" class="btn btn--ghost btn--sm" data-demo="html">填入网页示例</button>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-demo="text">填入文本示例</button>' +
        '</div>' +
        '<div class="dim imp__hint">截图识别在电脑本地跑（不发到网上），结果会有少量错字，' +
        '在预览里核对一遍即可；嫌麻烦也可以粘贴表格，或让有电脑的同学识别后发课表文件给你。</div>' +
        '</details>' +
        '</div>',
      buttons: [
        { label: '取消', className: 'btn--ghost' },
        {
          label: '解析并预览', className: 'btn--primary', close: false,
          onClick: function () { parseAndPreview(); return false; }
        }
      ]
    });

    /** 解析当前内容并跳到预览（主按钮和「读取剪贴板」共用） */
    function parseAndPreview() {
      if (!modal.active()) return false;
      var text = ta.value;
      if (!text.trim() && !htmlPaste) { Toast.show('先粘贴或选择一个文件', 'warn'); return false; }
      var result;
      try {
        result = parseInput(text, htmlPaste);
      } catch (err) {
        console.error(err);
        Toast.show('解析出错：' + err.message, 'error', 4000);
        return false;
      }
      showPreview(result);
      return false;
    }

    function showPreview(result) {
      if (!modal.active()) return;
      modal.close();
      setTimeout(function () {
        if (workspace === Store.workspaceVersion) openPreview(result);
      }, 200);
    }

    /**
     * 一键读剪贴板。
     *
     * 优先用 clipboard.read()：它能拿到 text/html —— 也就是教务系统网页里
     * **真正的表格**，比纯文本准得多（纯文本会把行列关系丢掉）。
     * 拿不到就退化成 readText()，再不行就提示用户手动 Ctrl+V。
     */
    function readClipboard() {
      var cb = navigator.clipboard;
      if (!cb) return Promise.reject(new Error('no-api'));
      if (cb.read) {
        return cb.read().then(function (items) {
          var out = { text: '', html: '' };
          var jobs = [];
          Array.prototype.forEach.call(items, function (it) {
            var types = it.types || [];
            if (types.indexOf('text/html') >= 0) {
              jobs.push(it.getType('text/html').then(function (b) { return b.text(); })
                .then(function (s) { out.html = s; }, function () {}));
            }
            if (types.indexOf('text/plain') >= 0) {
              jobs.push(it.getType('text/plain').then(function (b) { return b.text(); })
                .then(function (s) { out.text = s; }, function () {}));
            }
          });
          return Promise.all(jobs).then(function () { return out; });
        }).catch(function () {
          if (!cb.readText) throw new Error('denied');
          return cb.readText().then(function (s) { return { text: s, html: '' }; });
        });
      }
      if (cb.readText) return cb.readText().then(function (s) { return { text: s, html: '' }; });
      return Promise.reject(new Error('no-api'));
    }


    var ta = modal.body.querySelector('[data-paste]');
    var hint = modal.body.querySelector('[data-hint]');
    var ocrBtn = modal.body.querySelector('[data-ocr]');
    var ocrInput = modal.body.querySelector('[data-ocrfile]');
    var ocrHint = modal.body.querySelector('[data-ocrhint]');
    var ocrReady = false;
    if (prefill) ta.value = prefill;

    // 探测本地识别服务
    ocrPing().then(function (info) {
      ocrReady = true;
      ocrBtn.classList.remove('btn--ghost');
      ocrBtn.classList.add('btn--primary');
      ocrBtn.textContent = '📷 识别课表截图（推荐）';
      ocrHint.innerHTML = '已连接本地识别服务（引擎 <b>' + U.esc(info.engine || '?') +
        '</b>）· 选一张课表截图，约 10 秒后直接进预览';
      /* 服务在跑 → 把截图识别整块提到弹窗最前面，成为默认那条路 */
      var box = modal.body.querySelector('.imp');
      var blk = modal.body.querySelector('[data-ocr-block]');
      if (box && blk && box.firstChild !== blk) box.insertBefore(blk, box.firstChild);
    }, function () {
      ocrReady = false;
      ocrBtn.classList.remove('btn--primary');
      ocrBtn.classList.add('btn--ghost');
      /* 连不上本地服务时，说清楚"为什么"和"怎么办"。
         最坑的是：从网上的 https 页面去访问本机 127.0.0.1，部分浏览器会直接拦掉
         （混合内容 / 私有网络访问限制），用户看到的只是"服务没启动"，
         然后他会去反复双击 start-server.bat，怎么都没用。 */
      var isWeb = location.protocol !== 'file:';
      ocrHint.innerHTML = ocrOpenedAsFile()
        ? '想用截图识别？双击<b>桌面上的 TimeMate 图标</b>（= 启动服务 + 打开本页）；' +
          '或者点这个按钮看另一种不用服务的办法'
        : (isWeb
          ? '没连上本机识别服务。<b>网页版可能被浏览器拦住访问本机</b>（安全限制，不是服务没启动）——' +
            '要用截图识别，请直接<b>双击打开本地的 TimeMate.html</b>（或桌面上的 TimeMate 图标）。' +
            '网页版用粘贴导入同样很方便。'
          : '想用截图识别？先在 TimeMate 文件夹里双击 <code>start-server.bat</code>（点按钮看详细说明）');
    });

    ocrBtn.addEventListener('click', function () {
      if (ocrReady) { ocrInput.click(); return; }
      ocrPing().then(function () { ocrReady = true; ocrInput.click(); },
        function (e) {
          openOcrHelp(e, function () { ocrReady = true; ocrInput.click(); });
        });
    });

    /* ---------- AI 识图：截图 → 视觉模型 → 课程 → 预览导入 ---------- */
    var aiBtn = modal.body.querySelector('[data-ai]');
    var aiInput = modal.body.querySelector('[data-aifile]');
    var aiHint = modal.body.querySelector('[data-aihint]');

    function aiConfigDialog(status, after) {
      /* 默认值从**本机服务**取（/api/ai 会返回它记着的 base_url / model）。
         故意不在 App 里写死任何外部地址 —— 那会把"离线、不引用外部地址"这条自检打破。 */
      var st = status || {};
      Modal.open({
        title: '配置 AI 识图（只存在你自己这台电脑上）',
        wide: true,
        fields: [
          { name: 'base_url', label: '接口地址（OpenAI 兼容，填到 /v1 为止）', type: 'text', wide: true,
            value: st.base_url || '', placeholder: '本机服务里已经存了一个默认值；想换就整段替换' },
          { name: 'model', label: '模型', type: 'text',
            value: st.model || '', placeholder: '如视觉模型的名字（qwen-vl-max / glm-4v-plus / gpt-4o-mini）' },
          { name: 'key', label: 'API Key（只写在本机，不进仓库、不回显）', type: 'text', wide: true,
            placeholder: 'sk-…' }
        ],
        html: '<div class="dim imp__hint">密钥保存在本机 <code>ai.json</code> 里，' +
          '只有你自己的识别服务会读它。截图会发给你填的这个模型服务 —— 介意的话就用「本地识别截图」。</div>',
        buttons: [
          { label: '取消', className: 'btn--ghost' },
          {
            label: '保存并继续', className: 'btn--primary', close: false,
            onClick: function (v) {
              if (!String(v.key || '').trim()) { Toast.show('请填 API Key', 'error'); return false; }
              aiSaveConfig({
                base_url: v.base_url, model: v.model, key: v.key
              }).then(function (r) {
                if (!r || !r.ok) { Toast.show((r && r.error) || '保存失败', 'error', 4000); return; }
                Toast.show('已保存，可以选图了', 'ok');
                if (after) after();
              }, function (e) {
                Toast.show('保存失败：' + e.message + '（识别服务在跑吗？）', 'error', 5000);
              });
              return false;
            }
          }
        ]
      });
    }

    function aiStart() {
      aiStatus().then(function (s) {
        if (!modal.active()) return;
        if (!s.configured) {
          aiHint.textContent = '还没配置：填一次接口地址 + 模型 + Key 就能用（只存在本机）';
          aiConfigDialog(s, function () { aiInput.click(); });
          return;
        }
        aiHint.textContent = 'AI：' + s.model + '（截图会发给你配置的模型服务）';
        aiInput.click();
      }, function () {
        aiHint.textContent = '识别服务没在跑：双击 start-server.bat 之后再试';
        Toast.show('没连上本地识别服务（start-server.bat）', 'warn', 5000);
      });
    }

    if (aiBtn) {
      aiStatus().then(function (s) {
        aiHint.textContent = s.configured
          ? 'AI 已配置：' + s.model
          : 'AI 识图还没配置 —— 点一下按提示填（只存在本机）';
      }, function () { aiHint.textContent = '识别服务没在跑（双击 start-server.bat）'; });

      aiBtn.addEventListener('click', aiStart);
      aiInput.addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0];
        e.target.value = '';
        if (!f) return;
        aiBtn.disabled = true;
        aiHint.innerHTML = '<b>AI 正在看图…</b> 大图可能要十几秒';
        aiUpload(f).then(function (j) {
          if (!modal.active()) return;
          aiBtn.disabled = false;
          if (!j || !j.ok) {
            if (j && j.need_config) { aiHint.textContent = '还没配置 AI'; aiConfigDialog(s, function () { aiInput.click(); }); return; }
            aiHint.textContent = '';
            Toast.show('AI 识图失败：' + ((j && j.error) || '未知错误'), 'error', 6000);
            return;
          }
          var parsed = parseAiAnswer(j.text);
          parsed.meta = { source: 'ai', model: j.model };
          showPreview(parsed);
        }, function (err) {
          if (!modal.active()) return;
          aiBtn.disabled = false;
          aiHint.textContent = '';
          Toast.show('AI 识图失败：' + err.message, 'error', 5000);
        });
      });
    }

    ocrInput.addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      e.target.value = '';
      if (!f) return;
      ocrBtn.disabled = true;
      ocrHint.innerHTML = '<b>识别中…</b> 正在跑 OCR，大约 5~15 秒（图片越大越久）';
      ocrUpload(f).then(function (j) {
        if (!modal.active()) return;
        var res = parseInput(j.html, j.html);
        res.meta.engine = j.engine;
        res.meta.source = 'ocr';
        (j.warnings || []).forEach(function (w) { res.warnings.push(w); });
        showPreview(res);
      }).catch(function (err) {
        if (!modal.active()) return;
        ocrBtn.disabled = false;
        ocrHint.textContent = '';
        Toast.show('识别失败：' + err.message, 'error', 5000);
        openOcrHelp(err, function () { ocrReady = true; ocrInput.click(); });
      });
    });

    function updateHint() {
      var t = ta.value;
      if (!t.trim() && !htmlPaste) { hint.textContent = '还没有内容。'; return; }
      var kind = htmlPaste ? '剪贴板里带网页表格（会按表格解析）' :
        (/<table/i.test(t) ? '内容里有 <table> 标签（会按表格解析）' :
          (detectDelimiter(t) && detectDelimiter(t).consistency > 0.6 ? '看起来是分隔符表格' : '看起来是逐行文本'));
      hint.innerHTML = '已收到 ' + t.split('\n').length + ' 行 · ' + kind +
        (textLines(t).length ? ' · 点击右下角「解析并预览」' : '');
    }
    updateHint();

    ta.addEventListener('input', function () {
      if (htmlPaste) { htmlPaste = null; }   // 手动改过就不再用剪贴板 HTML
      updateHint();
    });
    ta.addEventListener('paste', function (e) {
      var dt = e.clipboardData;
      if (!dt) return;
      var h = dt.getData('text/html');
      htmlPaste = (h && /<table/i.test(h)) ? h : null;
      setTimeout(updateHint, 0);
    });

    /* 书签小工具：这个链接是给人拖到书签栏的，在我们自己的页面上点它没意义 */
    var bmk = modal.body.querySelector('[data-bmk]');
    if (bmk) {
      bmk.addEventListener('click', function (e) {
        e.preventDefault();
        Toast.show('把它拖到浏览器的书签栏，然后在教务「课表查询」页点它', 'info', 5000);
      });
    }
    var bmkCopy = modal.body.querySelector('[data-bmk-copy]');
    if (bmkCopy) {
      bmkCopy.addEventListener('click', function () {
        var code = bookmarkletHref();
        var done = function () { Toast.show('书签代码已复制 —— 新建一个书签，把网址粘进去', 'ok', 5000); };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(code).then(done, function () {
            window.prompt('复制下面这段，作为书签的网址：', code);
          });
        } else {
          window.prompt('复制下面这段，作为书签的网址：', code);
        }
      });
    }

    modal.body.querySelector('[data-clip]').addEventListener('click', function () {
      var btn = this;
      btn.disabled = true;
      hint.textContent = '正在读取剪贴板…';
      readClipboard().then(function (r) {
        if (!modal.active()) return;
        btn.disabled = false;
        if (r.html && /<table/i.test(r.html)) {
          htmlPaste = r.html;
          ta.value = stripTagsSync(r.html).slice(0, 20000);
        } else {
          htmlPaste = null;
          ta.value = r.text || '';
        }
        updateHint();
        if (!ta.value.trim() && !htmlPaste) {
          hint.textContent = '剪贴板里没有文字。先在教务系统里选中课表 → Ctrl+C，再回来点这个按钮。';
          return;
        }
        parseAndPreview();          // 直接进预览，不用再点一次
      }).catch(function () {
        if (!modal.active()) return;
        btn.disabled = false;
        ta.focus();
        hint.innerHTML = '读不到剪贴板（浏览器没给权限，或你在用不支持的浏览器）。' +
          '没关系：<b>点一下上面的输入框，按 Ctrl+V 粘进去</b>，效果一样。';
      });
    });

    modal.body.querySelector('[data-file]').addEventListener('click', function () {
      modal.body.querySelector('[data-fileinput]').click();
    });
    modal.body.querySelector('[data-fileinput]').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var reader = new FileReader();
      reader.onload = function () {
        if (!modal.active()) return;
        var content = String(reader.result);
        if (/\.json$/i.test(f.name) || asJson(content)) {
          var result = parseInput(content);
          if (result.meta.source !== 'datafile') { Toast.show('文件里没有可识别的课程。整份备份请在设置里恢复。', 'warn', 5000); return; }
          showPreview(result); return;
        }
        if (/<table/i.test(content)) { htmlPaste = content; ta.value = stripTagsSync(content).slice(0, 20000); }
        else { ta.value = content; htmlPaste = null; }
        updateHint();
        Toast.show('已读取 ' + f.name, 'ok');
      };
      reader.onerror = function () { Toast.show('文件读取失败', 'error'); };
      reader.readAsText(f, 'utf-8');
      e.target.value = '';
    });

    modal.body.addEventListener('click', function (e) {
      var d = e.target.closest('[data-demo]');
      if (!d) return;
      if (d.dataset.demo === 'html') { htmlPaste = DEMO_HTML; ta.value = stripTagsSync(DEMO_HTML); }
      else { htmlPaste = null; ta.value = DEMO_TEXT; }
      updateHint();
    });

    return modal;
  }

  return {
    // 解析内核（可单测）
    decodeEntities: decodeEntities,
    htmlToText: htmlToText,
    cleanCell: cleanCell,
    extractTables: extractTables,
    parseTableHtml: parseTableHtml,
    tableToMatrix: tableToMatrix,
    matrixFromHtml: matrixFromHtml,
    detectDelimiter: detectDelimiter,
    matrixFromText: matrixFromText,
    findAllWeeks: findAllWeeks,
    weekCount: weekCount,
    normWeekExpr: normWeekExpr,
    extractPeriod: extractPeriod,
    periodFromTime: periodFromTime,
    dayFromText: dayFromText,
    looksLikeChineseName: looksLikeChineseName,
    looksLikePersonName: looksLikePersonName,
    isLocation: isLocation,
    assignFields: assignFields,
    tidyFields: tidyFields,
    isNoiseLine: isNoiseLine,      // 页眉页脚判定（可单测）
    rejoinWrappedRows: rejoinWrappedRows,      // 识别结果的收尾清理（可单测）
    splitFields: splitFields,
    extractTeacherByClue: extractTeacherByClue,
    parseCellText: parseCellText,
    parseFreeText: parseFreeText,
    analyzeMatrix: analyzeMatrix,
    coursesFromMatrix: coursesFromMatrix,
    parseInput: parseInput,
    jwGrab: jwGrab,                 // 书签小工具的内核（可单测）
    parseAiAnswer: parseAiAnswer,   // AI 回答 → 课程（可单测）
    parseTimeString: parseTimeString,
    bookmarkletHref: bookmarkletHref,
    // UI
    openWizard: openWizard,
    openPreview: openPreview,
    commit: commit,
    ocrBase: ocrBase,
    ocrPing: ocrPing,
    ocrUpload: ocrUpload,
    aiStatus: aiStatus,             // AI 配置状态（GET /api/ai）
    aiSaveConfig: aiSaveConfig,     // 保存 AI 配置（POST /api/ai）
    aiUpload: aiUpload,             // 截图 → 视觉模型 → 原文（POST /api/ai-ocr）
    demoHtml: DEMO_HTML,
    demoText: DEMO_TEXT
  };
})();
