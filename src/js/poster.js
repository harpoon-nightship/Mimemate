/* ==========================================================================
 * TimeMate · poster.js
 * 把课表画成一张图片（PNG），用来发给同学 / 打印 / 当手机壁纸。
 *
 * 为什么要有它：课表是学生最常"分享"的东西。图片发出去，右下角有个小标，
 * 别人问一句"这什么 App"就是最自然的传播；而导出备份 JSON 只适合自己用。
 *
 * 实现上不引任何外部库（整个 App 是离线单文件），用 canvas 自己画：
 *   布局计算（layout）与绘制（draw）分开——布局是纯函数，能在 Node 里跑测试；
 *   绘制依赖 canvas，只在浏览器里执行。
 * ========================================================================== */
var Poster = (function () {
  'use strict';

  var DAY_NAMES = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

  /** 把一个格子里的多门课并排分栏（和课表页的行为一致） */
  function assignLanes(list) {
    var lanes = {};
    list.forEach(function (c, i) { lanes[c.id] = { index: i, total: list.length }; });
    return lanes;
  }

  /**
   * 计算海报布局（纯函数，可在 Node 里单测）
   * @param {Object} o
   *   courses, periods, days(显示的星期数组), weeks(要包含的周次数组)
   *   scale(分辨率倍数), padding, titleH 等
   * @returns {Object} {width, height, header, rows[], cells[], footer}
   */
  /** 当前这一周实际有几门课（用于把导出选项写清楚） */
  function weekCountNow() {
    var s = Store.settings();
    var wk = Store.currentWeek();
    var mon = U.mondayOfWeek(wk, s.semesterStart);
    var seen = {};
    for (var i = 0; i < 7; i++) {
      Store.coursesOn(U.addDays(mon, i)).forEach(function (c) {
        seen[c.id || (c.name + c.day + c.startPeriod)] = 1;
      });
    }
    return Object.keys(seen).length;
  }

  function layout(o) {
    var scale = o.scale || 2;
    var days = o.days || [1, 2, 3, 4, 5];
    var periods = o.periods || [];
    var courses = o.courses || [];
    var weeks = o.weeks || [];

    var pad = 24 * scale;
    var titleH = 76 * scale;
    var headH = 46 * scale;
    var rowH = Math.max(64 * scale, Math.min(96 * scale, 74 * scale));
    var labelW = 108 * scale;
    var colW = 168 * scale;

    var width = pad * 2 + labelW + colW * days.length;
    var gridTop = pad + titleH + headH;
    var height = gridTop + rowH * periods.length + 64 * scale;

    /* 表头：星期 + 日期范围（按第一周算，让学生知道这一列是哪天） */
    var header = days.map(function (d, i) {
      return {
        day: d,
        text: DAY_NAMES[d - 1],
        x: pad + labelW + i * colW,
        w: colW,
        y: pad + titleH,
        h: headH
      };
    });

    /* 行：节次 + 起止时间 */
    var rows = periods.map(function (p, i) {
      return {
        index: i + 1,
        startPeriod: p.index || (i + 1),
        start: p.start,
        end: p.end,
        x: pad,
        y: gridTop + i * rowH,
        w: labelW,
        h: rowH,
        lineY: gridTop + i * rowH
      };
    });

    /* 格子：把落在同一格的多门课分组（一门课可能跨多节） */
    var occ = {};       // (day,startPeriod) -> [course]
    courses.forEach(function (c) {
      var key = c.day + '|' + c.startPeriod;
      (occ[key] = occ[key] || []).push(c);
    });

    var cells = [];
    Object.keys(occ).forEach(function (key) {
      var parts = key.split('|');
      var day = +parts[0], sp = +parts[1];
      var di = days.indexOf(day);
      if (di < 0) return;                       // 这一列没显示（比如只看工作日）
      var span = Math.max.apply(null, occ[key].map(function (c) { return c.span || 1; }));
      var laneMap = assignLanes(occ[key]);
      cells.push({
        day: day,
        startPeriod: sp,
        span: span,
        x: pad + labelW + di * colW,
        y: gridTop + (sp - 1) * rowH,
        w: colW,
        h: span * rowH,
        courses: occ[key].map(function (c) {
          return { course: c, lane: laneMap[c.id] };
        })
      });
    });
    cells.sort(function (a, b) {
      return (a.day - b.day) || (a.startPeriod - b.startPeriod);
    });

    return {
      scale: scale,
      width: Math.round(width),
      height: Math.round(height),
      pad: pad,
      titleH: titleH,
      headH: headH,
      rowH: rowH,
      labelW: labelW,
      colW: colW,
      gridTop: gridTop,
      header: header,
      rows: rows,
      cells: cells,
      footerY: gridTop + rowH * periods.length + 24 * scale
    };
  }

  /** 周次文案：和课表页保持一致 */
  function weekLabel(c, total) {
    var w = U.parseWeeks(c.weekExpr, total);
    if (w.length === total) return '全学期';
    var parity = U.detectParity(w);
    if (parity) return parity + '周 · ' + w.length + '次';
    return U.formatWeeks(w, total).replace(' 周', '') + ' 周';
  }

  /** 取一门课在网格里显示的周次列表（导出整学期时需要展开） */
  function weeksOf(c, total) {
    return U.parseWeeks(c.weekExpr, total);
  }

  /**
   * 单行放不下就在末尾加「…」。
   * 以前是直接截断（wrap 只取一行），看着像"这项数据缺了"，
   * 一格两门课时还会把半截文字画到旁边那个框上。
   */
  function fit(ctx, text, maxW) {
    text = String(text == null ? '' : text);
    if (ctx.measureText(text).width <= maxW) return text;
    var lo = 0, hi = text.length;
    while (lo < hi) {
      var mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(text.slice(0, mid) + '…').width <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return lo > 0 ? text.slice(0, lo) + '…' : '…';
  }

  function roundRect(ctx, x, y, w, h, r) {
    var rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  /** 把课程色（#rrggbb）转成浅底 / 描边 */
  function tint(hex, alpha) {
    var h = String(hex || '#3f6fd8').replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  /**
   * 画到 canvas 上
   * @param {HTMLCanvasElement} canvas
   * @param {Object} o 同 layout，外加：
   *   title(主标题), subtitle(副标题), watermark(右下角小字), dark(深色底)
   */
  function draw(canvas, o) {
    var L = layout(o);
    var s = L.scale;
    var ctx = canvas.getContext('2d');
    canvas.width = L.width;
    canvas.height = L.height;

    var theme = o.dark
      ? { bg: '#141922', card: '#1c2330', line: '#2b3543', text: '#e8eef8', dim: '#93a1b5', head: '#222b3a' }
      : { bg: '#ffffff', card: '#f7f9fd', line: '#dce3f0', text: '#1a2233', dim: '#6d788c', head: '#eef3fb' };

    ctx.fillStyle = theme.bg;
    ctx.fillRect(0, 0, L.width, L.height);

    /* ---- 标题 ---- */
    ctx.fillStyle = theme.text;
    ctx.font = 'bold ' + (26 * s) + 'px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(o.title || '我的课表', L.pad, L.pad);
    if (o.subtitle) {
      ctx.fillStyle = theme.dim;
      ctx.font = (13 * s) + 'px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
      ctx.fillText(o.subtitle, L.pad, L.pad + 34 * s);
    }

    /* ---- 表头 ---- */
    ctx.fillStyle = theme.head;
    roundRect(ctx, L.pad, L.pad + L.titleH, L.labelW + L.colW * L.header.length, L.headH, 8 * s);
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = theme.text;
    ctx.font = 'bold ' + (15 * s) + 'px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
    L.header.forEach(function (h) {
      ctx.fillText(h.text, h.x + h.w / 2, h.y + h.h / 2 - 9 * s);
    });
    ctx.textAlign = 'left';

    /* ---- 网格线 ---- */
    ctx.strokeStyle = theme.line;
    ctx.lineWidth = Math.max(1, s);
    L.rows.forEach(function (r) {
      ctx.beginPath();
      ctx.moveTo(L.pad, r.lineY);
      ctx.lineTo(L.pad + L.labelW + L.colW * L.header.length, r.lineY);
      ctx.stroke();
    });
    ctx.beginPath();
    ctx.moveTo(L.pad, L.gridTop);
    ctx.lineTo(L.pad, L.gridTop + L.rowH * L.rows.length);
    ctx.stroke();
    for (var i = 0; i <= L.header.length; i++) {
      var x = L.pad + L.labelW + i * L.colW;
      ctx.beginPath();
      ctx.moveTo(x, L.pad + L.titleH);
      ctx.lineTo(x, L.gridTop + L.rowH * L.rows.length);
      ctx.stroke();
    }

    /* ---- 节次列 ---- */
    ctx.fillStyle = theme.dim;
    ctx.font = 'bold ' + (15 * s) + 'px system-ui, sans-serif';
    ctx.textAlign = 'center';
    L.rows.forEach(function (r) {
      ctx.fillText(String(r.index), L.pad + L.labelW / 2, r.y + 10 * s);
      ctx.font = (11 * s) + 'px system-ui, sans-serif';
      ctx.fillStyle = theme.dim;
      ctx.fillText(r.start, L.pad + L.labelW / 2, r.y + 30 * s);
      ctx.fillText(r.end, L.pad + L.labelW / 2, r.y + 44 * s);
      ctx.font = 'bold ' + (15 * s) + 'px system-ui, sans-serif';
    });
    ctx.textAlign = 'left';

    /* ---- 课程块 ---- */
    L.cells.forEach(function (cell) {
      cell.courses.forEach(function (item) {
        var c = item.course;
        var lane = item.lane;
        var gap = 3 * s;
        var w = cell.w / lane.total - gap * 2;
        var x = cell.x + lane.index * (cell.w / lane.total) + gap;
        var y = cell.y + gap;
        var h = cell.h - gap * 2;
        var bottom = y + h - 4 * s;          // 文字不许画到这里以下（否则会溢出色块）
        /* 一格塞了多门课（比如周三五六节两门 C语言）→ 用紧凑排版：
           字号小一号、名字最多两行、老师不画（横向只剩半栏，塞不下）。
           但**周次一定要画** —— 那两门 C语言一门单周一门双周，
           不写周次这张图就是误导（用户看过导出的图片后反馈过这一点）。 */
        var tight = lane.total > 1;

        ctx.fillStyle = tint(c.color, 0.16);
        roundRect(ctx, x, y, w, h, 8 * s);
        ctx.fill();
        ctx.fillStyle = c.color || '#3f6fd8';
        roundRect(ctx, x, y, 4 * s, h, 2 * s);
        ctx.fill();

        var tx = x + (tight ? 8 : 10) * s;
        var maxW = w - (tight ? 14 : 18) * s;
        var nameSize = (tight ? 12 : 14) * s;
        var tinySize = (tight ? 10.5 : 11.5) * s;
        var nameStep = (tight ? 15 : 18) * s;
        var tinyStep = (tight ? 13 : 15) * s;

        /* 排版优先级：课程名 → **周次** → 地点 → 老师。
           周次要**完整**显示（用户明确要求：图上要能看到 `3,6,8,10,11,13,15` 这种周次，
           不要"共 7 次"的简写），所以：
             ① 先把周次折行、算出要占多高（keep），名字/地点/老师都不许占掉它；
             ② 半栏放不下就折成两行；极端窄时才在末行加省略号。 */
        var weekText = weekLabel(c, o.totalWeeks || 18);
        ctx.font = tinySize + 'px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
        var allWeekLines = wrap(ctx, weekText, maxW);
        var weekRoom = Math.max(1, Math.floor((bottom - (y + tinyStep)) / tinyStep) - 1);
        var weekLines = allWeekLines.slice(0, Math.min(weekRoom, 4));
        if (allWeekLines.length > weekLines.length) {
          weekLines[weekLines.length - 1] = fit(ctx, weekLines[weekLines.length - 1] + '…', maxW);
        }
        var keep = tinyStep * weekLines.length;

        ctx.fillStyle = theme.text;
        ctx.font = 'bold ' + nameSize + 'px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
        var ty = y + (tight ? 6 : 8) * s;
        wrap(ctx, c.name || '', maxW, 2).forEach(function (ln) {
          if (ty > bottom - keep) return;
          ctx.fillText(ln, tx, ty);
          ty += nameStep;
        });

        ctx.fillStyle = theme.dim;
        ctx.font = tinySize + 'px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
        if (c.location && ty <= bottom - keep) {
          ctx.fillText(fit(ctx, '@ ' + c.location, maxW), tx, ty);
          ty += tinyStep;
        }
        if (!tight && c.teacher && ty <= bottom - keep) {
          ctx.fillText(fit(ctx, c.teacher, maxW), tx, ty);
          ty += tinyStep;
        }

        /* 周次：完整画出来（宁可折两行，也不简写） */
        var wy = Math.min(ty, bottom - (weekLines.length - 1) * tinyStep);
        if (wy < y + tinyStep) wy = y + tinyStep;
        weekLines.forEach(function (ln) {
          ctx.fillText(ln, tx, wy);
          wy += tinyStep;
        });
      });
    });

    /* ---- 页脚 ---- */
    ctx.fillStyle = theme.dim;
    ctx.font = (12 * s) + 'px "Microsoft YaHei", "PingFang SC", system-ui, sans-serif';
    if (o.footer) ctx.fillText(o.footer, L.pad, L.footerY);
    if (o.watermark) {
      ctx.textAlign = 'right';
      ctx.fillStyle = theme.dim;
      ctx.font = 'bold ' + (12 * s) + 'px system-ui, sans-serif';
      ctx.fillText(o.watermark, L.width - L.pad, L.footerY);
      ctx.textAlign = 'left';
    }
    return L;
  }

  /** 按像素宽度折行（中文按字符断，英文尽量按空格） */
  function wrap(ctx, text, maxW, maxLines) {
    var out = [];
    var cur = '';
    var chars = String(text).split('');
    for (var i = 0; i < chars.length; i++) {
      var test = cur + chars[i];
      if (ctx.measureText(test).width > maxW && cur) {
        out.push(cur);
        cur = chars[i];
        if (maxLines && out.length >= maxLines) return out;
      } else {
        cur = test;
      }
    }
    if (cur) out.push(cur);
    if (maxLines && out.length > maxLines) out = out.slice(0, maxLines);
    return out;
  }

  /**
   * 导出对话框：先给预览，再下载。
   * 选项只有两个（够用就行）：整学期 / 本周，浅色 / 深色。
   */
  function openDialog() {
    var st = Store.get();
    if (!st.courses.length) {
      Toast.show('还没有课程，先导入课表再导出图片', 'warn', 4000);
      return;
    }
    var settings = Store.settings();
    var periods = Store.periods();
    var days = settings.showWeekend ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5];
    var state = { whole: false, dark: false };   // 默认「本周」：和页面一致，最不容易误会

    var api = Modal.open({
      title: '导出课表图片',
      wide: true,
      html:
        '<p class="confirm-text">生成一张图片，可以发给同学、打印，或者当手机壁纸。</p>' +
        '<div class="posteropt">' +
        '<label class="field"><span class="field__label">范围</span>' +
        '<select class="input" data-poster-range>' +
        '<option value="week">只看本周（第 ' + Store.currentWeek() + ' 周）—— ' +
        '和你现在页面上看到的一致，共 ' + weekCountNow() + ' 门</option>' +
        '<option value="whole">整学期 —— 把全部 ' + Store.get().courses.length +
        ' 门都画上（每格标周次，适合当壁纸；和当前页面对不上是正常的）</option>' +
        '</select></label>' +
        '<label class="field"><span class="field__label">配色</span>' +
        '<select class="input" data-poster-theme>' +
        '<option value="light">浅色（打印省墨）</option>' +
        '<option value="dark">深色（当壁纸好看）</option>' +
        '</select></label>' +
        '</div>' +
        '<div class="posterwrap" data-poster-wrap></div>',
      buttons: [
        { label: '下载图片', className: 'btn--primary', onClick: function () { download(); return false; } },
        { label: '关闭' }
      ]
    });

    var canvas = document.createElement('canvas');

    function build() {
      var whole = state.whole;
      var week = Store.currentWeek();
      var courses = whole
        ? st.courses
        : st.courses.filter(function (c) { return Poster.weeksOf(c, settings.totalWeeks).indexOf(week) >= 0; });
      var sub = [settings.school, settings.totalWeeks + ' 周'].filter(Boolean).join(' · ') +
        (whole ? '' : ' · 第 ' + week + ' 周');
      draw(canvas, {
        courses: courses,
        periods: periods,
        days: days,
        totalWeeks: settings.totalWeeks,
        dark: state.dark,
        title: (settings.studentName ? settings.studentName + ' 的课表' : '我的课表'),
        subtitle: sub,
        footer: '课表里的时间按学校作息换算' + (settings.semesterStart ? '（' + settings.semesterStart + ' 开学）' : ''),
        watermark: 'TimeMate 生成'
      });
      var wrap = api.body.querySelector('[data-poster-wrap]');
      canvas.className = 'postercanvas';
      wrap.innerHTML = '';
      wrap.appendChild(canvas);
    }

    function download() {
      if (!canvas.toBlob) { Toast.show('当前浏览器不支持导出图片', 'error'); return; }
      canvas.toBlob(function (blob) {
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        var d = new Date();
        a.href = url;
        a.download = '课表-' + U.fmtYMD(d) + (state.whole ? '' : '-第' + Store.currentWeek() + '周') +
          (state.dark ? '-深色' : '') + '.png';
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 3000);
        Toast.show('图片已下载', 'ok');
      }, 'image/png');
    }

    api.body.addEventListener('change', function (e) {
      if (e.target.matches('[data-poster-range]')) { state.whole = e.target.value === 'whole'; build(); }
      if (e.target.matches('[data-poster-theme]')) { state.dark = e.target.value === 'dark'; build(); }
    });
    build();
  }

  return { layout: layout, draw: draw, weekLabel: weekLabel, weeksOf: weeksOf, openDialog: openDialog };
})();
