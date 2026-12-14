/* Dida parser → TimeMate course objects. Integrated adapter, 2026-11-18.
 * Original parser: Dida(1).zip / Dida/Assets/gdufe_export.js (kept intact).
 * No school requests, desktop service, ICS import, or whole-state restore.
 */
var DidaBridge = (function () {
  'use strict';

  function signature(c) {
    return JSON.stringify([
      String(c.name).trim(), String(c.teacher || '').trim(), String(c.location || '').trim(),
      c.day, c.startPeriod, c.span, U.parseWeeks(c.weekExpr, 30).join(',')
    ]);
  }

  function strictDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var d = new Date(s + 'T12:00:00');
    return !isNaN(d.getTime()) && U.fmtYMD(d) === s;
  }

  function parse(html, options, existing) {
    options = options || {};
    html = String(html || '').trim();
    if (/BEGIN:VCALENDAR/i.test(html)) throw new Error('这里需要教务课表 HTML，暂不支持 ICS 文件。');
    if (html.length > 5 * 1024 * 1024) throw new Error('文件过大，请只保存课表页面（不超过 5 MB）。');
    if (!/<table\b/i.test(html) || !/kbcontent/i.test(html)) {
      throw new Error('未找到 Dida 支持的教务课表结构。请打开课表页并保存 HTML 后重试。');
    }
    var monday = String(options.monday || '');
    if (!strictDate(monday) || new Date(monday + 'T12:00:00').getDay() !== 1) {
      throw new Error('第一周日期必须是有效的周一。');
    }
    var total = Number(options.totalWeeks);
    if (!Number.isInteger(total) || total < 1 || total > 30) throw new Error('总周数须为 1—30 的整数。');
    var skip = String(options.skipWeeks || '').trim();
    if (skip && !/^\d+(\s*[,，;；\s]\s*\d+)*$/.test(skip)) throw new Error('排除周次请用逗号分开，例如 4,5。');
    var skipList = skip.split(/[,，;；\s]+/).filter(Boolean).map(Number);
    if (skipList.some(function (w) { return w < 1 || w > total; })) throw new Error('排除周次超出当前学期范围。');
    var excluded = String(options.exclude || '').trim().split(/[,，;；\s]+/).filter(Boolean);
    if (excluded.some(function (date) { return !strictDate(date); })) throw new Error('排除日期请使用 YYYY-MM-DD 格式。');

    var converted = GDUFE.convert(html, {
      term: 'LOCAL-IMPORT', monday: monday, skipWeeks: skipList.join(','),
      exclude: excluded.join(','), calname: 'TimeMate 课表'
    });
    var warnings = converted.warnings.slice();
    var seen = new Set((existing || []).map(signature));
    var duplicates = 0, empty = 0;
    var mapped = converted.courses.map(function (c) {
      var weeks = Array.from(new Set(converted.events.filter(function (e) {
        return e.cid === c.cid;
      }).map(function (e) { return e.week; }))).sort(function (a, b) { return a - b; });
      if (!weeks.length) { empty++; return null; }
      if (weeks.some(function (w) { return !Number.isInteger(w) || w < 1 || w > total; })) {
        throw new Error('课程「' + c.name + '」的周次超出总周数，请先核对学期设置。');
      }
      if (!Number.isInteger(c.day) || c.day < 1 || c.day > 7 ||
          !Number.isInteger(c.p0) || !Number.isInteger(c.p1) || c.p0 < 1 || c.p1 > 12 || c.p1 < c.p0) {
        throw new Error('课程「' + c.name + '」的星期或节次无效，需人工核对。');
      }
      var rec = { name: c.name, teacher: c.teacher || '', location: c.room || '',
        day: c.day, startPeriod: c.p0, span: c.p1 - c.p0 + 1, weekExpr: weeks.join(','), note: '' };
      var key = signature(rec);
      if (seen.has(key)) { duplicates++; return null; }
      seen.add(key);
      return rec;
    }).filter(Boolean);
    if (empty) warnings.push('跳过 ' + empty + ' 条没有有效上课周次的课程。');
    if (duplicates) warnings.push('跳过 ' + duplicates + ' 条与课表或本次内容完全重复的课程。');
    var result = Importer.parseInput(JSON.stringify({ courses: mapped, settings: {
      semesterStart: monday, totalWeeks: total
    } }));
    result.meta.source = 'Dida / 强智教务 HTML';
    result.warnings = warnings.concat(result.warnings);
    result.rawText = html;
    result.rawHtml = html;
    result.dida = { parsed: converted.courses.length, duplicates: duplicates, empty: empty };
    return result;
  }

  return { parse: parse, signature: signature };
})();
