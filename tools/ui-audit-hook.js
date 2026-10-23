/* ==========================================================================
 * tools/ui-audit-hook.js
 * 界面自动审计：在浏览器里跑，检查三类肉眼很难查全的问题
 *   1. 横向溢出（窄屏上内容被挤出屏幕、出现横向滚动条）
 *   2. 文字对比度不足（深色/浅色主题分别算 WCAG 对比度）
 *   3. 手机上点击区域太小（< 32px，手指点不准）
 *
 * 用法：把这段脚本拼到 TimeMate.html 的 </body> 前面，用无头浏览器打开，
 *       读 document.title 里的结果（见 tools/run-ui-audit.ps1）
 * ========================================================================== */
(function () {
  'use strict';

  var out = { views: [], contrast: [], tap: [], overflow: [] };

  function relLum(rgb) {
    var f = rgb.map(function (v) {
      v = v / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2];
  }
  function ratio(a, b) {
    var l1 = relLum(a), l2 = relLum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  }
  function parseColor(s) {
    var m = /rgba?\(([^)]+)\)/.exec(s || '');
    if (!m) return null;
    var p = m[1].split(',').map(function (x) { return parseFloat(x); });
    return { rgb: [p[0], p[1], p[2]], a: p.length > 3 ? p[3] : 1 };
  }
  /** 往上找第一个不透明的背景色（半透明的按叠加近似） */
  function effectiveBg(el) {
    var e = el, acc = null;
    while (e && e !== document.documentElement.parentNode) {
      var c = parseColor(getComputedStyle(e).backgroundColor);
      if (c && c.a > 0.05) {
        if (c.a >= 0.95) return acc ? mix(c.rgb, acc) : c.rgb;
        acc = acc ? mix(c.rgb, acc) : c.rgb;
      }
      e = e.parentElement;
    }
    return acc || [255, 255, 255];
  }
  function mix(top, bottom) {           // top 盖在 bottom 上的近似结果
    return top.map(function (v, i) { return Math.round(v); });
  }

  function labels() {
    return [
      ['.viewhead h1, .viewhead h2, .viewhead__title', '页面标题'],
      ['.panel__head h3', '面板标题'],
      ['.dim', '次要文字'],
      ['.task__title, .wt__main b, .exam__main b', '条目标题'],
      ['.task__due, .wt__main span, .exam__main span', '条目次要信息'],
      ['.badge', '倒计时徽章'],
      ['.chip', '课程标签'],
      ['.wblock__name', '课程块名'],
      ['.wblock__loc, .wblock__meta', '课程块地点/周次'],
      ['.wblock__task', '课程块里的截止提醒'],
      ['.wgrid__due', '表头 DDL 标记'],
      ['.nav__item, .tabbar__item', '导航项'],
      ['.btn--primary', '主按钮'],
      ['.btn--ghost', '次按钮'],
      ['.input, select.input', '输入框'],
      ['.notice, .backupnudge, .installnudge', '提示条'],
      ['.exam__days b', '考试天数'],
      ['.wt__due', '清单倒计时']
    ];
  }

  function auditContrast(themeName, seen) {
    seen = seen || {};
    labels().forEach(function (pair) {
      if (seen[pair[0]]) return;
      var el = document.querySelector(pair[0]);
      if (!el) return;
      seen[pair[0]] = true;
      var st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden') return;
      var fg = parseColor(st.color);
      if (!fg) return;
      var r = ratio(fg.rgb, effectiveBg(el));
      var size = parseFloat(st.fontSize) || 14;
      var bold = (parseInt(st.fontWeight, 10) || 400) >= 600;
      /* WCAG：大字号（>=18.66px 或 粗体 >=14px）要求 3:1，普通文字 4.5:1 */
      var need = (size >= 18.66 || (bold && size >= 14)) ? 3 : 4.5;
      if (r < need) {
        out.contrast.push({
          theme: themeName, what: pair[1], sel: pair[0].split(',')[0],
          ratio: Math.round(r * 100) / 100, need: need,
          size: size, color: st.color
        });
      }
    });
  }

  function auditOverflow(viewName) {
    var vw = document.documentElement.clientWidth;
    var docOver = document.documentElement.scrollWidth - vw;
    if (docOver > 2) {
      out.views.push(viewName + ' 整页横向溢出 ' + docOver + 'px');
      /* 找出到底是谁宽了 */
      var wide = [];
      document.querySelectorAll('body *').forEach(function (el) {
        var r = el.getBoundingClientRect();
        if (r.width > vw + 2 && r.height > 0 && getComputedStyle(el).overflowX !== 'auto') {
          var p = el.parentElement;
          /* 只报最外层那个（父元素没超的话） */
          var pr = p ? p.getBoundingClientRect().width : 0;
          if (pr <= vw + 2) {
            wide.push((el.className || el.tagName).toString().split(' ')[0] + '(' + Math.round(r.width) + 'px)');
          }
        }
      });
      if (wide.length) out.overflow.push(viewName + ': ' + wide.slice(0, 5).join(', '));
    }
  }

  function auditTap(viewName) {
    var small = [];
    document.querySelectorAll('button, a, .nav__item, .tabbar__item, [data-open], [data-toggle]').forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      if (getComputedStyle(el).display === 'none') return;
      /* WCAG 2.2 SC 2.5.8：点击区最小 24x24 CSS px */
      if (r.height < 24 || r.width < 24) {
        var name = (el.className || el.tagName).toString().split(' ')[0];
        var txt = (el.textContent || '').trim().slice(0, 8);
        small.push(name + '"' + txt + '" ' + Math.round(r.width) + 'x' + Math.round(r.height));
      }
    });
    if (small.length) out.tap.push(viewName + ' 点击区偏小 ' + small.length + ' 个: ' + small.slice(0, 4).join('; '));
  }

  function run() {
    var theme = document.documentElement.getAttribute('data-theme') || 'light';
    var views = ['today', 'schedule', 'tasks', 'planner', 'settings'];
    var seen = {};
    views.forEach(function (v) {
      App.go(v);
      auditOverflow(v);
      auditTap(v);
      /* 对比度在每个页面上都抽查一遍（不是只看首页），同一选择器只报一次 */
      var before = out.contrast.length;
      auditContrast(theme, seen);
      out.contrast.slice(before).forEach(function (c) { c.view = v; });
    });
    App.go('today');
    out.theme = theme;
    out.viewport = document.documentElement.clientWidth + 'x' + document.documentElement.clientHeight;

    var lines = [];
    lines.push('视口 ' + out.viewport + ' 主题 ' + theme);
    lines.push('溢出: ' + (out.views.length ? out.views.join(' / ') : '无'));
    if (out.overflow.length) lines.push('  元凶: ' + out.overflow.join(' | '));
    lines.push('对比度不足: ' + (out.contrast.length ? out.contrast.length + ' 处' : '无'));
    out.contrast.slice(0, 6).forEach(function (c) {
      lines.push('  [' + c.theme + '/' + (c.view || '?') + '] ' + c.what + ' ' + c.ratio + ':1 (需要 ' + c.need + ':1, ' + c.size + 'px ' + c.color + ')');
    });
    lines.push('点击区偏小(<24px, WCAG 2.2): ' + (out.tap.length ? out.tap.length + ' 个' : '无'));
    out.tap.slice(0, 4).forEach(function (t) { lines.push('  ' + t); });
    document.title = 'AUDIT ' + lines.join(' || ');
  }

  setTimeout(run, 1200);
})();
