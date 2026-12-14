/* ==========================================================================
 * TimeMate · ui.js
 * 通用 UI 组件：Toast、Modal、表单构建器、确认框
 * 依赖：utils.js
 * ========================================================================== */
var Toast = (function () {
  'use strict';
  var host = null;

  function ensure() {
    if (!host) {
      host = document.createElement('div');
      host.className = 'toast-host';
      document.body.appendChild(host);
    }
    return host;
  }

  function show(msg, type, ms) {
    var h = ensure();
    var el = document.createElement('div');
    el.className = 'toast toast--' + (type || 'info');
    el.textContent = msg;
    h.appendChild(el);
    void el.offsetWidth;
    el.classList.add('is-in');
    setTimeout(function () {
      el.classList.remove('is-in');
      setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, 260);
    }, ms || 2200);
  }

  return { show: show };
})();

/* -------------------------------------------------------------------------- */

var Form = (function () {
  'use strict';

  function labelOf(f) {
    return '<label class="field__label" for="f_' + U.esc(f.name) + '">' + U.esc(f.label) +
      (f.required ? '<span class="field__req">*</span>' : '') + '</label>';
  }

  function hintOf(f) {
    return f.hint ? '<div class="field__hint">' + f.hint + '</div>' : '';
  }

  function optionHTML(o, value) {
    var v = typeof o === 'object' ? o.value : o;
    var t = typeof o === 'object' ? o.label : o;
    var sel = String(v) === String(value == null ? '' : value) ? ' selected' : '';
    return '<option value="' + U.esc(v) + '"' + sel + '>' + U.esc(t) + '</option>';
  }

  function control(f) {
    var id = 'f_' + f.name;
    var name = 'name="' + U.esc(f.name) + '" id="' + id + '"';
    var v = f.value == null ? '' : f.value;
    var ph = f.placeholder ? ' placeholder="' + U.esc(f.placeholder) + '"' : '';

    switch (f.type) {
      case 'textarea':
        return '<textarea class="input input--area" ' + name + ph + ' rows="' + (f.rows || 3) + '">' + U.esc(v) + '</textarea>';
      case 'select':
        return '<select class="input" ' + name + '>' +
          (f.options || []).map(function (o) { return optionHTML(o, v); }).join('') +
          '</select>';
      case 'number':
        return '<input class="input" type="number" ' + name + ' value="' + U.esc(v) + '"' +
          (f.min != null ? ' min="' + f.min + '"' : '') +
          (f.max != null ? ' max="' + f.max + '"' : '') +
          (f.step != null ? ' step="' + f.step + '"' : '') + ph + '>';
      case 'date':
        return '<input class="input" type="date" ' + name + ' value="' + U.esc(v) + '">';
      case 'time':
        return '<input class="input" type="time" ' + name + ' value="' + U.esc(v) + '">';
      case 'datetime':
        return '<input class="input" type="datetime-local" ' + name + ' value="' + U.esc(v) + '">';
      case 'color':
        return '<div class="colorpick" data-name="' + U.esc(f.name) + '">' +
          (f.options || Store.PALETTE).map(function (c) {
            return '<button type="button" class="colorpick__dot' + (c === v ? ' is-on' : '') +
              '" data-color="' + U.esc(c) + '" style="--c:' + U.esc(c) + '" aria-label="' + U.esc(c) + '"></button>';
          }).join('') +
          '<input type="hidden" ' + name + ' value="' + U.esc(v) + '"></div>';
      case 'checkbox':
        return '<label class="switch"><input type="checkbox" ' + name + '"' + (v ? ' checked' : '') +
          '><span class="switch__track"><span class="switch__thumb"></span></span>' +
          '<span class="switch__text">' + U.esc(f.onLabel || '开启') + '</span></label>';
      case 'weeks':
        return '<div class="weeksfield">' +
          '<input class="input" type="text" ' + name + ' value="' + U.esc(v) + '"' +
          ' placeholder="如 1-16 / 1-16单 / 2-16双 / 1,3,5-9">' +
          '<div class="weeksfield__quick">' +
          '<button type="button" data-week="全学期">全学期</button>' +
          '<button type="button" data-week="1-16">1-16</button>' +
          '<button type="button" data-week="1-16单">单周</button>' +
          '<button type="button" data-week="1-16双">双周</button>' +
          '</div><div class="weeksfield__preview" data-preview="' + U.esc(f.name) + '"></div></div>';
      case 'day':
        return '<div class="daypick" data-name="' + U.esc(f.name) + '">' +
          U.DAY_NAMES.map(function (d, i) {
            return '<button type="button" class="daypick__btn' + ((i + 1) === +v ? ' is-on' : '') +
              '" data-day="' + (i + 1) + '">' + d + '</button>';
          }).join('') +
          '<input type="hidden" ' + name + '" value="' + U.esc(v) + '"></div>';
      /* 多选星期：值是一个逗号串（"1,3,5"）。为什么需要：
         活动以前只能选一个星期，"每天晚上 22:00 跑步"就得建 7 条 ——
         改时间要改 7 遍、删也要删 7 遍。 */
      case 'days':
        var picked = String(v == null ? '' : v).split(',');
        return '<div class="dayspick" data-name="' + U.esc(f.name) + '">' +
          '<button type="button" class="dayspick__all" data-days-all="1">每天</button>' +
          U.DAY_NAMES.map(function (d, i) {
            return '<button type="button" class="daypick__btn' +
              (picked.indexOf(String(i + 1)) >= 0 ? ' is-on' : '') +
              '" data-days="' + (i + 1) + '">' + d + '</button>';
          }).join('') +
          '<input type="hidden" ' + name + '" value="' + U.esc(v) + '"></div>';
      default:
        return '<input class="input" type="text" ' + name + ' value="' + U.esc(v) + '"' + ph + '>';
    }
  }

  function render(fields) {
    return fields.filter(Boolean).map(function (f) {
      var cls = 'field' + (f.wide ? ' field--wide' : '') + (f.type === 'checkbox' ? ' field--switch' : '');
      return '<div class="' + cls + '">' + labelOf(f) + control(f) + hintOf(f) + '</div>';
    }).join('');
  }

  function read(container) {
    var out = {};
    container.querySelectorAll('.field').forEach(function (wrap) {
      var el = wrap.querySelector('[name]');
      if (!el) return;
      out[el.name] = el.type === 'checkbox' ? el.checked : el.value;
    });
    return out;
  }

  /** 多选星期的隐藏字段 = 已选的那些天，排好序 */
  function syncDays(box) {
    if (!box) return;
    var vals = [];
    box.querySelectorAll('[data-days]').forEach(function (b) {
      if (b.classList.contains('is-on')) vals.push(+b.dataset.days);
    });
    vals.sort(function (a, b) { return a - b; });
    var input = box.querySelector('input[type=hidden]');
    if (input) input.value = vals.join(',');
  }

  /** 让 weeks 字段实时预览、color/day 点选生效 */
  function bind(container) {
    container.addEventListener('click', function (e) {
      var cp = e.target.closest('.colorpick__dot');
      if (cp) {
        var box = cp.closest('.colorpick');
        box.querySelectorAll('.colorpick__dot').forEach(function (d) { d.classList.remove('is-on'); });
        cp.classList.add('is-on');
        box.querySelector('input[type=hidden]').value = cp.dataset.color;
        return;
      }
      var dp = e.target.closest('.daypick__btn');
      if (dp) {
        var dbox = dp.closest('.daypick');
        dbox.querySelectorAll('.daypick__btn').forEach(function (d) { d.classList.remove('is-on'); });
        dp.classList.add('is-on');
        dbox.querySelector('input[type=hidden]').value = dp.dataset.day;
        return;
      }
      /* 多选星期：点一下切换，点「每天」全选。隐藏字段里始终是排好序的逗号串。 */
      var dd = e.target.closest('[data-days]');
      if (dd) { dd.classList.toggle('is-on'); syncDays(dd.closest('.dayspick')); return; }
      var dall = e.target.closest('[data-days-all]');
      if (dall) {
        var abox = dall.closest('.dayspick');
        abox.querySelectorAll('[data-days]').forEach(function (b) { b.classList.add('is-on'); });
        syncDays(abox);
        return;
      }
      var wq = e.target.closest('[data-week]');
      if (wq) {
        var input = wq.closest('.weeksfield').querySelector('input[type=text]');
        input.value = wq.dataset.week;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        return;
      }
    });

    container.addEventListener('input', function (e) {
      var el = e.target;
      if (el.name && el.closest('.weeksfield')) {
        updateWeekPreview(container, el.value);
      }
    });

    container.querySelectorAll('.weeksfield input[type=text]').forEach(function (el) {
      updateWeekPreview(container, el.value);
    });
  }

  function updateWeekPreview(container, expr) {
    var prev = container.querySelector('[data-preview]');
    if (!prev) return;
    var total = Store.settings().totalWeeks;
    var weeks = U.parseWeeks(expr, total);
    if (!weeks.length) { prev.innerHTML = '<span class="dim">该表达式没有匹配到任何周次，请检查</span>'; return; }
    var parity = U.detectParity(weeks);
    prev.innerHTML = '共 <b>' + weeks.length + '</b> 周' +
      (parity ? '（<b>' + parity + '周</b>）' : '') +
      '：<span class="dim">' + U.esc(U.formatWeeks(weeks, total)) + '</span>';
  }

  return { render: render, read: read, bind: bind };
})();

/* -------------------------------------------------------------------------- */

var Modal = (function () {
  'use strict';

  var stack = [];

  function open(opts) {
    opts = opts || {};
    var workspace = Store.workspaceVersion;
    var root = document.createElement('div');
    root.className = 'modal-root';

    /* 允许传 null 当"这个按钮这次不显示"（fields 那边一直就是这么过滤的）。
       以前按钮不过滤，于是 events.js 里 `!isNew ? {...} : null` 让**新建活动**
       一打开就抛 TypeError（Cannot read properties of null），
       表现就是点了「+ 添加活动」什么都不发生 —— 和当年 Modal.confirm 不认 onOk 同类。
       注意：data-btn 的下标要和点击处理里的 opts.buttons 索引一致，
       所以下面统一用过滤后的 btns，而不是再过滤一遍。 */
    var btns = (opts.buttons || []).filter(Boolean);
    var foot = btns.map(function (b, i) {
      return '<button type="button" class="btn ' + (b.className || 'btn--ghost') + '" data-btn="' + i + '">' +
        U.esc(b.label) + '</button>';
    }).join('');

    root.innerHTML =
      '<div class="modal-backdrop" data-close="1"></div>' +
      '<div class="modal' + (opts.wide ? ' modal--wide' : '') + '" role="dialog" aria-modal="true">' +
      '<header class="modal__head"><h2 class="modal__title">' + U.esc(opts.title || '') + '</h2>' +
      '<button type="button" class="iconbtn" data-close="1" aria-label="关闭">✕</button></header>' +
      '<div class="modal__body"></div>' +
      (foot ? '<footer class="modal__foot">' + foot + '</footer>' : '') +
      '</div>';

    var body = root.querySelector('.modal__body');
    if (opts.fields && opts.fields.length) {
      var form = document.createElement('form');
      form.className = 'formgrid';
      form.innerHTML = Form.render(opts.fields);
      form.addEventListener('submit', function (e) { e.preventDefault(); });
      body.appendChild(form);
      Form.bind(form);
      if (opts.html) {
        var extra = document.createElement('div');
        extra.innerHTML = opts.html;
        body.appendChild(extra);
      }
    } else if (opts.html) {
      body.innerHTML = opts.html;
    }

    function close(result, immediately) {
      var i = stack.indexOf(api);
      if (i < 0) return;
      stack.splice(i, 1);
      document.removeEventListener('keydown', onKey);
      root.classList.remove('is-in');
      function remove() { if (root.parentNode) root.parentNode.removeChild(root); }
      if (immediately) remove();
      else setTimeout(remove, 200);
      if (!stack.length) document.body.classList.remove('modal-open');
      if (opts.onClose) opts.onClose(result);
    }

    function values() {
      var form = root.querySelector('.formgrid');
      return form ? Form.read(form) : {};
    }

    function onKey(e) {
      if (!active()) return;
      if (e.key === 'Escape' && stack[stack.length - 1] === api) close(null);
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && opts.primaryButton !== false) {
        var p = root.querySelector('.btn--primary');
        if (p) p.click();
      }
    }

    function active() { return workspace === Store.workspaceVersion && stack.indexOf(api) >= 0; }

    var api = {
      root: root,
      body: body,
      values: values,
      close: close,
      active: active,
      setTitle: function (t) { root.querySelector('.modal__title').textContent = t; },
      refresh: function () {
        var form = root.querySelector('.formgrid');
        if (form && opts.fields) {
          form.innerHTML = Form.render(opts.fields);
          Form.bind(form);
        }
      }
    };

    root.addEventListener('click', function (e) {
      if (!active()) return;
      if (e.target.closest('[data-close]')) { close(null); return; }
      var b = e.target.closest('[data-btn]');
      if (b) {
        var idx = +b.dataset.btn;
        var def = btns[idx];      // 必须用过滤后的同一个数组，否则下标会错位
        if (!def) return;
        var res = def.onClick ? def.onClick(values(), api) : null;
        if (res !== false && def.close !== false) close(res);
      }
    });

    document.body.appendChild(root);
    document.body.classList.add('modal-open');
    stack.push(api);
    document.addEventListener('keydown', onKey);
    // 强制回流后再加 is-in：动画照常播放，同时不依赖 requestAnimationFrame
    // （后台标签页 / 无头环境下 rAF 可能不执行，会让弹窗一直停在透明状态）
    void root.offsetWidth;
    root.classList.add('is-in');

    setTimeout(function () {
      if (!active()) return;
      var first = root.querySelector('input:not([type=hidden]), select, textarea');
      if (first && !('ontouchstart' in window)) first.focus();
    }, 60);

    return api;
  }

  function confirm(opts) {
    return new Promise(function (resolve) {
      var done = false;
      /* 两种调用写法都要支持 —— 历史上两种混用过：
         ① 老写法：把动作写在 opts.onOk 里（planner/settings/importer/onboard 共 6 处）；
         ② 新写法：用返回的 Promise —— Modal.confirm({...}).then(function (ok) { ... })。
         这里曾经只支持 ②，于是 ① 那 6 个地方的「确定」点了什么都不发生
         （实测：国奖模板不创建、同步码不导入、示例课表不载入、同学的课表文件导不进来）。
         opts.html 同理：settings / importer / onboard 传的是 html 而不是 message，
         以前会被整个忽略，连对话框里都没内容。 */
      open({
        title: opts.title || '请确认',
        html: opts.html ? opts.html :
          ('<p class="confirm-text">' + U.esc(opts.message || '') + '</p>' +
            (opts.detail ? '<p class="confirm-detail">' + U.esc(opts.detail) + '</p>' : '')),
        buttons: [
          { label: opts.cancelText || '取消', className: 'btn--ghost' },
          {
            label: opts.okText || '确定',
            className: opts.danger ? 'btn--danger' : 'btn--primary',
            onClick: function () {
              done = true;
              if (typeof opts.onOk === 'function') opts.onOk();
              resolve(true);
            }
          }
        ],
        onClose: function () { if (!done) resolve(false); }
      });
    });
  }

  function prompt(opts) {
    return new Promise(function (resolve) {
      var done = false;
      var m = open({
        title: opts.title || '',
        fields: [{ name: 'value', label: opts.label || '', type: opts.type || 'text', value: opts.value || '', placeholder: opts.placeholder || '' }],
        buttons: [
          { label: '取消', className: 'btn--ghost' },
          {
            label: '确定', className: 'btn--primary',
            onClick: function (v) { done = true; resolve(v.value); }
          }
        ],
        onClose: function () { if (!done) resolve(null); }
      });
      m.root.addEventListener('keydown', function (e) {
        if (m.active() && e.key === 'Enter' && e.target.tagName === 'INPUT') {
          done = true; resolve(e.target.value); m.close();
        }
      });
    });
  }

  function closeTop() {
    if (stack.length) stack[stack.length - 1].close(null);
  }

  function closeAll() {
    stack.slice().reverse().forEach(function (modal) { modal.close(null, true); });
    // Remove recently closed dialogs too, including ones still fading out.
    document.querySelectorAll('.modal-root').forEach(function (root) { root.remove(); });
  }

  return { open: open, confirm: confirm, prompt: prompt, closeTop: closeTop, closeAll: closeAll, get depth() { return stack.length; } };
})();
