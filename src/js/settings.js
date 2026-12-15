/* ==========================================================================
 * TimeMate · settings.js
 * 设置页：学期信息、节次时间、提醒、课程管理、数据导入导出
 * 依赖：utils.js / store.js / ui.js / courses.js / remind.js
 * ========================================================================== */
var Settings = (function () {
  'use strict';

  var openSections = new Set();

  function section(key, label, meta) {
    return '<details class="panel settings-section" data-settings-section="' + key + '"' +
      (openSections.has(key) ? ' open' : '') + '><summary><span class="settings-section__label">' + label + '</span>' +
      (meta ? '<span class="settings-section__meta">' + U.esc(meta) + '</span>' : '') +
      '</summary>';
  }

  function render(host) {
    var s = Store.settings();
    var themeLabel = s.theme === 'dark' ? '深色' : (s.theme === 'light' ? '浅色' : '跟随系统');
    var courseCount = Store.get().courses.length;
    var periodCount = Store.periods().length;
    var cloudEnabled = typeof CloudSync !== 'undefined' && CloudSync.enabled();
    var cloudSignedIn = cloudEnabled && CloudSync.signedIn();
    var manualTransfer = '<div class="synccard">' +
      '<div class="synccard__title">用同步码手动迁移</div>' +
      '<div class="synccard__step"><b>在原设备</b>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-copy>复制同步码</button>' +
      '<span class="dim">通过自己控制的渠道传到另一台设备</span></div>' +
      '<div class="synccard__step"><b>在新设备</b>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-sync-paste>粘贴同步码</button>' +
      '<span class="dim">先预览，再确认导入</span></div>' +
      '<p class="dim synccard__hint">同步码和整份 JSON 备份是明文，可能包含成绩和账目，请保存在私人位置。</p></div>';

    host.innerHTML =
      '<section class="panel" data-cloud-sync hidden></section>' +
      '<div class="settings-group">' +
      /* ---------- 学期 ---------- */
      section('semester', '学期与显示', '第 ' + Store.currentWeek() + ' / ' + s.totalWeeks + ' 周 · ' + themeLabel) +
      '<div class="formgrid">' +
      field('姓名 / 昵称', '<input class="input" id="set-name" type="text" value="' + U.esc(s.studentName) + '" placeholder="会显示在首页问候语">') +
      field('学校', '<input class="input" id="set-school" type="text" value="' + U.esc(s.school) + '" placeholder="选填">') +
      field('开学第一周的周一', '<input class="input" id="set-start" type="date" value="' + U.esc(s.semesterStart) + '">',
        '必须选一个<b>周一</b>，整个周次计算都以它为基准。') +
      field('学期总周数', '<input class="input" id="set-weeks" type="number" min="1" max="30" value="' + s.totalWeeks + '">') +
      field('主题', '<select class="input" id="set-theme">' +
        ['auto:跟随系统', 'light:浅色', 'dark:深色'].map(function (o) {
          var v = o.split(':')[0], l = o.split(':')[1];
          return '<option value="' + v + '"' + (s.theme === v ? ' selected' : '') + '>' + l + '</option>';
        }).join('') + '</select>') +
      field('课表显示周末', '<label class="switch"><input type="checkbox" id="set-weekend"' + (s.showWeekend ? ' checked' : '') +
        '><span class="switch__track"><span class="switch__thumb"></span></span><span class="switch__text">显示周六周日</span></label>') +
      '</div>' +
      '<div class="panel__actions"><button type="button" class="btn btn--primary" data-save-basic>保存设置</button>' +
      '<button type="button" class="btn btn--ghost" data-recalc>按当前日期重设学期开始</button></div>' +
      '</details>' +

      /* ---------- 节次 ---------- */
      section('periods', '上课节次', periodCount + ' 节') +
      '<div class="periods" data-periods></div>' +
      '<div class="panel__actions">' +
      '<button type="button" class="btn btn--ghost btn--sm" data-period-add>+ 增加一节</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-period-del>− 删除最后一节</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-period-reset>套用广财佛山校区作息</button>' +
      '<button type="button" class="btn btn--primary" data-period-save>保存节次</button>' +
      '</div></details>' +

      /* ---------- 提醒 ---------- */
      section('reminders', '提醒', s.notify.enabled ? '已开启' : '未开启') +
      '<label class="switch switch--block"><input type="checkbox" id="set-notify"' + (s.notify.enabled ? ' checked' : '') +
      '><span class="switch__track"><span class="switch__thumb"></span></span>' +
      '<span class="switch__text"><b>启用提醒</b><em>页面打开时生效：上课前提醒 + DDL 提醒</em></span></label>' +
      '<div class="formgrid formgrid--2">' +
      field('上课前提醒（分钟）', '<input class="input" id="set-classbefore" type="number" min="0" max="240" value="' + s.notify.classBefore + '">') +
      field('DDL 前提醒（分钟）', '<input class="input" id="set-taskbefore" type="number" min="0" max="10080" value="' + s.notify.taskBefore + '">',
        '1440 = 提前一天，60 = 提前一小时') +
      '</div>' +
      '<label class="switch switch--block"><input type="checkbox" id="set-briefing"' + (s.notify.dailyBriefing ? ' checked' : '') +
      '><span class="switch__track"><span class="switch__thumb"></span></span>' +
      '<span class="switch__text"><b>每日简报</b><em>上午打开应用时汇总今天的课程与待办</em></span></label>' +
      '<div class="notice notice--warn" data-perm-box>浏览器通知权限：<b data-perm>' +
      permText() + '</b>。网页提醒需要保持页面打开。</div>' +
      '<div class="panel__actions">' +
      '<button type="button" class="btn btn--ghost" data-ask-perm>申请通知权限</button>' +
      '<button type="button" class="btn btn--ghost" data-test-notify>发送测试提醒</button>' +
      '<button type="button" class="btn btn--primary" data-save-notify>保存提醒设置</button>' +
      '</div></details>' +

      /* ---------- 课程管理 ---------- */
      section('courses', '课程管理', courseCount + ' 门课') +
      '<div class="panel__actions">' +
      '<button type="button" class="btn btn--ghost btn--sm" data-import-courses>导入课表</button>' +
      '<button type="button" class="btn btn--primary btn--sm" data-add-course>+ 添加课程</button>' +
      '</div><div data-courselist></div></details>' +

      /* ---------- 数据 ---------- */
      section('backup', '本机备份与导出', 'JSON / 日历 .ics / 同步码') +
      backupStatusHTML() +
      '<div class="panel__actions panel__actions--wrap">' +
      '<button type="button" class="btn btn--primary" data-export>导出备份（下载 JSON）</button>' +
      '<button type="button" class="btn btn--ghost" data-export-courses>导出课表给同学</button>' +
      '<button type="button" class="btn btn--ghost" data-import-file>从文件导入</button>' +
      '<input type="file" accept=".json,application/json" data-file hidden>' +
      '</div>' +
      '<div class="panel__actions panel__actions--wrap">' +
      '<button type="button" class="btn btn--primary" data-ics>导出到手机日历（.ics）</button>' +
      '<span class="dim" data-icshint>让手机自带日历在上课前提醒你，不用一直开着这个页面</span>' +
      '</div>' +
      '<details class="details"><summary>手动迁移与文本备份</summary>' +
      manualTransfer +
      '<textarea class="input input--area" data-paste rows="6" placeholder="把导出的 JSON 粘贴到这里，然后点下面的「导入」"></textarea>' +
      '<div class="panel__actions"><button type="button" class="btn btn--primary btn--sm" data-import-paste>导入</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-show-json>在下方显示当前数据</button></div></details>' +
      '<details class="details"><summary>重置数据</summary><div class="panel__actions panel__actions--wrap">' +
      (cloudSignedIn ? '' : '<button type="button" class="btn btn--ghost" data-seed>载入示例数据</button>') +
      '<button type="button" class="btn btn--danger-ghost" data-clear>清空全部数据</button>' +
      '</div></details></details>' +

      /* ---------- 反馈 ---------- */
      section('feedback', '问题反馈', '诊断信息 / Gitee') +
      '<textarea class="input input--area" rows="4" data-fb-text ' +
      'placeholder="比如：第三节的时间显示错了 / 想要一个每周回顾…（可以留空）"></textarea>' +
      '<div class="panel__actions panel__actions--wrap">' +
      '<button type="button" class="btn btn--primary" data-fb-copy>复制反馈内容</button>' +
      '<a class="btn btn--ghost" href="https://gitee.com/Nightship/timemate/issues" ' +
      'target="_blank" rel="noopener">去 Gitee 提 issue</a>' +
      '<span class="dim" data-fb-result></span>' +
      '</div>' +
      '<details class="imp__more"><summary>要发出去的诊断信息（可以改）</summary>' +
      '<textarea class="input input--area" rows="9" data-fb-diag></textarea>' +
      '<p class="dim">只带数量，不带你的课程名和任务内容；识别服务那一行用来判断是环境问题还是功能问题。</p>' +
      '</details>' +
      '</details>' +

      section('help', '帮助与版本', '__VERSION__') +
      '<p>先在「学期与显示」填写开学日期，再从「课表」导入课程。</p>' +
      '<p class="dim">版本 <b data-ver>__VERSION__</b></p>' +
      '<div class="panel__actions panel__actions--wrap">' +
      '<button type="button" class="btn btn--ghost" data-onboard>打开上手向导</button>' +
      '<button type="button" class="btn btn--ghost" data-check-update>检查更新</button>' +
      '<button type="button" class="btn btn--ghost" data-force-update>刷新版本（保留数据）</button>' +
      '<span class="dim" data-update-result></span>' +
      '</div><div class="dim imp__hint" data-selfcheck>正在自检…</div></details></div>';

    host.querySelectorAll('[data-settings-section]').forEach(function (details) {
      details.addEventListener('toggle', function () {
        if (!details.isConnected) return;
        if (details.open) openSections.add(details.dataset.settingsSection);
        else openSections.delete(details.dataset.settingsSection);
      });
    });

    /* 通知权限的说明要分情况说清楚，否则用户会一直点"允许"却毫无变化
       —— 实测就是这样：他用 file:// 打开，浏览器在本地文件下根本不给通知权限。 */
    (function () {
      var box = host.querySelector('[data-perm-box]');
      if (!box) return;
      var p = (typeof Notification !== 'undefined') ? Notification.permission : 'unsupported';
      var tip = '';
      if (p === 'granted') {
        tip = '';
      } else if (typeof Notification === 'undefined') {
        tip = '这个浏览器不支持网页通知。要提醒的话，用下面的「导出到手机日历（.ics）」最可靠。';
      } else if (location.protocol === 'file:') {
        tip = '<b>你现在是双击本地文件打开的</b>，浏览器在这种页面上基本不给通知权限，' +
          '点"申请通知权限"多半没反应 —— 这不是你没点允许。两种做法：' +
          '① 用网址打开（<b>timemate-nightship.top</b>）再申请，那样能成；' +
          '② 或者干脆用下面的「导出到手机日历」—— 它不依赖浏览器权限，' +
          '导进系统日历后上课前手机会自己提醒你。';
      } else if (p === 'denied') {
        tip = '之前被拒绝过，浏览器会一直记着，再点按钮也不会弹窗。' +
          '要恢复：点地址栏左边的图标（锁 / 调节图标）→ 找到「通知」→ 改成「允许」→ ' +
          '然后刷新这个页面。';
      } else {
        tip = '点下面的「申请通知权限」，浏览器会弹一个询问，选「允许」。';
      }
      if (tip) {
        var old = box.querySelector('[data-perm-tip]');
        if (old) old.remove();
        var d = document.createElement('div');
        d.setAttribute('data-perm-tip', '1');
        d.className = 'dim';
        d.style.marginTop = '6px';
        d.innerHTML = tip;
        box.appendChild(d);
      }
    })();

    refreshDiag();
    var sc = host.querySelector('[data-selfcheck]');
    if (sc) selfCheck(sc);
    renderPeriods(host);
    if (typeof CloudSync !== 'undefined') CloudSync.render();
    Courses.renderList(host.querySelector('[data-courselist]'));
    bind(host);
  }

  function field(label, control, hint) {
    return '<div class="field"><label class="field__label">' + label + '</label>' + control +
      (hint ? '<div class="field__hint">' + hint + '</div>' : '') + '</div>';
  }

  function permText() {
    if (!Remind.supported()) return '当前环境不支持';
    var p = Notification.permission;
    if (p === 'granted') return '已授权';
    if (location.protocol === 'file:') return '本地文件打开时不可用（见下方说明）';
    if (p === 'denied') return '已被拒绝（要在地址栏左边的站点设置里改回"允许"）';
    return '未授权（点右边按钮申请）';
  }

  /* ---------- 节次编辑 ---------- */

  function renderPeriods(host) {
    var box = host.querySelector('[data-periods]');
    var ps = Store.periods();
    box.innerHTML = ps.map(function (p, i) {
      return '<div class="periodrow">' +
        '<span class="periodrow__idx">' + (i + 1) + '</span>' +
        '<input class="input" type="time" value="' + p.start + '" data-p-start="' + i + '">' +
        '<span class="periodrow__sep">—</span>' +
        '<input class="input" type="time" value="' + p.end + '" data-p-end="' + i + '">' +
        '</div>';
    }).join('');
  }

  function readPeriods(host) {
    var rows = host.querySelectorAll('.periodrow');
    var out = [];
    rows.forEach(function (r, i) {
      out.push({
        index: i + 1,
        start: r.querySelector('[data-p-start]').value || '08:00',
        end: r.querySelector('[data-p-end]').value || '08:45'
      });
    });
    return out;
  }

  /* ---------- 事件绑定 ---------- */

  /**
   * 单文件版的「检查更新」。
   *
   * 不需要服务器 —— 只是去问一下网上那份的版本号（一个静态的 version.json）。
   * 网上托管的那份每次打开都会自动拿最新版，根本用不到这个；
   * 这个按钮是给"微信里收到的 TimeMate.html"这种离线副本用的：
   * 让你知道该不该重新下载一个。
   */
  function checkUpdate(out) {
    var mine = U.localRelease.version;
    out.textContent = '正在检查…';
    out.className = 'dim';
    fetch('https://timemate-nightship.top/version.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        if (!j || !j.version) throw new Error('返回内容不对');
        var cmp = U.compareRelease(j, U.localRelease);
        if (cmp === 0) {
          out.textContent = '已是最新版（' + mine + '）';
          out.className = 'dim oktext';
        } else if (cmp < 0) {
          /* 线上比本机旧：常见于"已经拿到新文件，但站点还没重新部署"。
             说清楚，别让人以为自己该去更新。 */
          out.textContent = j.version === mine ? '本机的构建时间晚于线上（' + mine + '）。'
            : '本机版本 ' + mine + ' 比线上版本 ' + j.version + ' 更新。';
          out.className = 'dim oktext';
        } else {
          var label = j.version === mine ? '同版本有更新构建' : '有新版';
          out.innerHTML = label + ' <b>' + U.esc(j.version) + '</b> · ' +
            '<a href="https://timemate-nightship.top" target="_blank" rel="noopener">打开新版</a>，' +
            '或从群里重新下载一个 TimeMate.html';
          out.className = 'dim warntext';
        }
      })
      .catch(function () {
        out.textContent = '连不上（可能在离线，或网络被拦了）。直接打开 timemate-nightship.top 看看就行。';
        out.className = 'dim';
      });
  }

  /**
   * 环境自检：把"出问题时最需要知道的三件事"直接摆在设置页上。
   * 这类问题（网页看不到新版 / 识别服务连不上）的共同点是：
   * 用户在页面上看不出是哪一环断了，只能靠猜。所以把答案直接写出来。
   */
  function selfCheck(el) {
    var ver = '__VERSION__';
    var from = location.protocol === 'file:' ? '本地文件（双击打开）' : location.origin;
    var parts = [];
    parts.push('版本 <b>' + U.esc(ver) + '</b>');
    parts.push('来源 ' + U.esc(from));
    parts.push('数据 ' + Store.get().courses.length + ' 门课 / ' + Store.get().tasks.length + ' 个任务');
    el.innerHTML = '自检：' + parts.join(' · ') + ' · <span data-ocr-state>识别服务检测中…</span>';
    var st = el.querySelector('[data-ocr-state]');
    if (typeof Importer.ocrPing !== 'function') { st.textContent = '识别服务：这个版本没有'; return; }
    Importer.ocrPing().then(function (info) {
      st.innerHTML = '识别服务 <b>在线</b>（' + U.esc(info.engine || '?') + '）';
    }, function () {
      st.innerHTML = '识别服务 <b>未连接</b>：要用截图识别，请双击 TimeMate 文件夹里的 ' +
        '<code>start-server.bat</code>（或桌面上的 TimeMate 图标）';
    });
  }

  /**
   * 强制更新：清掉 Service Worker 和 Cache Storage 再重载。
   *
   * 为什么需要：托管站点更新后，浏览器/Service Worker 有时还拿旧的，
   * 用户看到的是"改了没生效"，然后就开始怀疑人生。
   * 这里只清**缓存**，绝不动 localStorage —— 课表和任务必须原样保留。
   */
  function forceUpdate() {
    Toast.show('正在清理页面缓存并重新加载（课表数据不受影响）…', 'ok', 3000);
    var jobs = [];
    if (window.caches && caches.keys) {
      jobs.push(caches.keys().then(function (ks) {
        return Promise.all(ks.map(function (k) { return caches.delete(k); }));
      }));
    }
    if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
      jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) {
        return Promise.all(rs.map(function (r) { return r.unregister(); }));
      }));
    }
    Promise.all(jobs).then(function () {
      location.reload();
    }, function () {
      location.reload();
    });
  }

  /** 收集诊断信息（只有数量，没有内容） */
  function feedbackDiag() {
    var st = Store.get();
    var esc = [];
    if (window.__tmLastError) esc.push(window.__tmLastError);
    var lines = [
      '版本：' + '__VERSION__',
      '来源：' + (location.protocol === 'file:' ? '本地文件' : location.origin),
      '数据：' + st.courses.length + ' 门课 / ' + st.tasks.length + ' 个任务 / ' + st.plans.length + ' 个计划',
      '作息：' + st.periods.length + ' 节',
      '学期：' + (st.settings.semesterStart || '未设') + ' 起 ' + st.settings.totalWeeks + ' 周',
      '浏览器：' + (navigator.userAgent || '').replace(/^Mozilla\/5\.0 \(([^)]*)\).*?(Edge|Chrome|Firefox|Safari)[\/ ]([\d.]+).*$/, '$2 $3'),
      '屏幕：' + window.innerWidth + '×' + window.innerHeight,
      '识别服务：检测中',
      '最近错误：' + (esc.length ? esc[0] : '无')
    ];
    return lines.join('\n');
  }

  function refreshDiag() {
    var el = document.querySelector('[data-fb-diag]');
    if (!el) return;
    el.value = feedbackDiag();
    if (typeof Importer !== 'undefined' && Importer.ocrPing) {
      Importer.ocrPing().then(function (info) {
        el.value = el.value.replace('识别服务：检测中', '识别服务：在线（' + (info.engine || '?') + '）');
      }, function () {
        el.value = el.value.replace('识别服务：检测中', '识别服务：未连接');
      });
    }
  }

  function copyFeedback() {
    var said = (document.querySelector('[data-fb-text]') || {}).value || '';
    var diag = (document.querySelector('[data-fb-diag]') || {}).value || '';
    var text = '【TimeMate 反馈】\n' +
      (said.trim() ? said.trim() + '\n' : '（我没写具体问题，见下面的诊断信息）\n') +
      '---- 诊断信息（由 App 自动带上，可自行删改）----\n' + diag + '\n' +
      '----\n发给作者即可，谢谢！';
    var out = document.querySelector('[data-fb-result]');
    function ok() {
      if (out) { out.textContent = '已复制 ✓ 去微信/QQ 粘贴发给我就行'; out.className = 'dim oktext'; }
      Toast.show('反馈内容已复制，去微信粘贴发给我就行', 'ok', 5000);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(ok, function () {
        if (out) out.textContent = '复制失败，请手动全选下面那段诊断信息';
      });
    } else {
      /* 老浏览器：选中文本让用户自己按 Ctrl+C */
      var ta = document.querySelector('[data-fb-diag]');
      if (ta) { ta.focus(); ta.select(); }
      if (out) out.textContent = '请按 Ctrl+C 复制（已帮你选中）';
    }
  }

  function bind(host) {
    // onclick 赋值：设置页会被反复渲染，避免监听器在同一个容器上叠加
    host.onclick = function (e) {
      var t = e.target;

      if (t.closest('[data-check-update]')) { checkUpdate(host.querySelector('[data-update-result]')); return; }
      if (t.closest('[data-fb-copy]')) { copyFeedback(); return; }
      if (t.closest('[data-force-update]')) { forceUpdate(); return; }
      if (t.closest('[data-save-basic]')) return saveBasic(host);      if (t.closest('[data-recalc]')) return recalcSemester(host);
      if (t.closest('[data-period-reset]')) {
        Store.resetPeriods();
        renderPeriods(host);
        Toast.show('已套用广财佛山校区作息（8:30 开始，1-2 节连排）', 'ok', 4000);
        return;
      }
      if (t.closest('[data-period-add]')) {
        var ps = readPeriods(host);
        var last = ps[ps.length - 1] || { end: '08:45' };
        var em = U.timeToMin(last.end) + 10;
        ps.push({ start: U.minToTime(em), end: U.minToTime(em + 45) });
        Store.update(function (st) { st.periods = Store.normalize({ periods: ps }).periods; }, 'periods:add');
        renderPeriods(host);
        return;
      }
      if (t.closest('[data-period-del]')) {
        var ps2 = readPeriods(host);
        if (ps2.length <= 1) { Toast.show('至少保留一节', 'warn'); return; }
        ps2.pop();
        Store.update(function (st) { st.periods = Store.normalize({ periods: ps2 }).periods; }, 'periods:del');
        renderPeriods(host);
        return;
      }
      if (t.closest('[data-period-save]')) {
        var ps3 = readPeriods(host);
        var bad = ps3.some(function (p) { return U.timeToMin(p.end) <= U.timeToMin(p.start); });
        if (bad) { Toast.show('存在结束时间早于开始时间的节次', 'error'); return; }
        Store.update(function (st) { st.periods = Store.normalize({ periods: ps3 }).periods; }, 'periods:save');
        Toast.show('节次时间已保存', 'ok');
        return;
      }
      /* 这里原来还有一段 data-period-reset 的确认弹窗，永远走不到：
         上面第一个 data-period-reset 分支已经把它拦掉了。
         而且"恢复默认"和"套用广财佛山校区作息"本来就是同一件事
         （Store.resetPeriods() 就是 defaultPeriods()，默认就是广财作息），
         所以按钮也删掉了一个，只留「套用广财佛山校区作息」。 */

      if (t.closest('[data-ask-perm]')) {
        Remind.requestPermission().then(function () {
          var el = host.querySelector('[data-perm]');
          if (el) el.textContent = permText();
          Toast.show('通知权限：' + permText(), 'info');
        });
        return;
      }
      if (t.closest('[data-test-notify]')) return Remind.test();
      if (t.closest('[data-save-notify]')) return saveNotify(host);
      if (t.closest('[data-add-course]')) return Courses.openEditor(null);
      if (t.closest('[data-import-courses]')) return Importer.openWizard();

      if (t.closest('[data-export]')) return exportFile();
      if (t.closest('[data-export-courses]')) return exportCourseFile();
      if (t.closest('[data-ics]')) return exportIcs();
      if (t.closest('[data-sync-paste]')) {
        var paste = host.querySelector('[data-paste]');
        function showPasteField() {
          paste.closest('details').open = true;
          paste.focus();
        }
        if (!navigator.clipboard || !navigator.clipboard.readText) {
          showPasteField();
          Toast.show('这个浏览器读不了剪贴板，请在输入框手动粘贴', 'warn', 5000);
          return;
        }
        var clipboardWorkspace = Store.workspaceVersion;
        navigator.clipboard.readText().then(function (txt) {
          if (clipboardWorkspace !== Store.workspaceVersion) return;
          var s = String(txt || '').trim();
          if (!s) { Toast.show('剪贴板是空的：先在另一台设备上点「复制同步码」', 'warn', 5000); return; }
          doImport(s);
        }, function () {
          if (clipboardWorkspace !== Store.workspaceVersion || !paste.isConnected) return;
          showPasteField();
          Toast.show('浏览器没给剪贴板权限，请在输入框手动粘贴', 'warn', 5000);
        });
        return;
      }
      if (t.closest('[data-copy]')) return copyToClipboard();
      if (t.closest('[data-import-file]')) { host.querySelector('[data-file]').click(); return; }
      if (t.closest('[data-import-paste]')) {
        var ta = host.querySelector('[data-paste]');
        return doImport(ta.value);
      }
      if (t.closest('[data-show-json]')) {
        var ta2 = host.querySelector('[data-paste]');
        ta2.value = Store.exportText();
        ta2.focus();
        Toast.show('当前数据已填入下方文本框', 'ok');
        return;
      }
      if (t.closest('[data-onboard]')) {
        if (typeof Onboard !== 'undefined' && Onboard.start) Onboard.start();
        return;
      }
      if (t.closest('[data-restore-snap]')) {
        var snap = Store.snapshotInfo();
        var restoreWorkspace = Store.workspaceStamp(true);
        Modal.confirm({
          title: '恢复上一次的数据',
          message: '会用快照覆盖当前数据' + (snap ? '（' + snap.courses + ' 门课 / ' + snap.tasks + ' 个任务）' : '') + '。',
          detail: '当前状态会存成新的本机恢复点。登录时，恢复后的内容会按当前账号的同步范围更新到其他设备。',
          okText: '恢复'
        }).then(function (okd) {
          if (!okd) return;
          try {
            Store.assertWorkspaceUnchanged(restoreWorkspace);
            Store.snapshotRestore();
            Toast.show('已恢复上一次的数据', 'ok');
            render(host);
          } catch (e) {
            Toast.show('恢复失败：' + e.message, 'error');
          }
        });
        return;
      }
      if (t.closest('[data-seed]')) {
        var seedWorkspace = Store.workspaceStamp();
        Modal.confirm({
          title: '载入示例数据',
          message: '将用示例替换当前本机工作区。',
          detail: '会先保存本机恢复点，也可以提前导出备份。',
          okText: '覆盖并载入', danger: true
        }).then(function (ok) {
          if (!ok) return;
          try {
            Store.assertWorkspaceUnchanged(seedWorkspace);
            Store.seed();
            Toast.show('示例数据已载入，去课表看看', 'ok');
            App.go('schedule');
          } catch (error) { Toast.show(error.message, 'error', 5000); }
        });
        return;
      }
      if (t.closest('[data-clear]')) {
        var clearWorkspace = Store.workspaceStamp();
        Modal.confirm({
          title: '清空全部数据',
          message: '将清空当前工作区的课程、待办、活动、计划、目标、成绩、账目和总结，操作前会保存本机恢复点。',
          detail: typeof CloudSync !== 'undefined' && CloudSync.signedIn()
            ? '清空也会同步到此账号的其他设备。可先导出备份。' : '可先导出备份。',
          okText: '确认清空', danger: true
        }).then(function (ok) {
          if (!ok) return;
          try {
            Store.assertWorkspaceUnchanged(clearWorkspace);
            Store.clearAll();
            Toast.show('已清空', 'ok');
            App.go('today');
          } catch (error) { Toast.show(error.message, 'error', 5000); }
        });
        return;
      }
    };

    var file = host.querySelector('[data-file]');
    if (file) {
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) return;
        var workspace = Store.workspaceVersion;
        var reader = new FileReader();
        reader.onload = function () {
          if (workspace === Store.workspaceVersion) doImport(String(reader.result));
          file.value = '';
        };
        reader.onerror = function () { Toast.show('文件读取失败', 'error'); };
        reader.readAsText(f, 'utf-8');
      });
    }

    ['set-theme'].forEach(function (id) {
      var el = host.querySelector('#' + id);
      if (el) el.addEventListener('change', function () {
        Store.update(function (st) { st.settings.theme = el.value; }, 'settings:theme');
        App.applyTheme();
      });
    });
  }

  function saveBasic(host) {
    var startVal = host.querySelector('#set-start').value;
    if (!startVal) { Toast.show('请选择开学第一周的周一', 'error'); return; }
    var startDate = U.parseDateTime(startVal);
    if ((startDate.getDay() + 6) % 7 !== 0) {
      Toast.show('所选日期不是周一，请重新选择', 'error');
      return;
    }
    Store.update(function (st) {
      st.settings.studentName = host.querySelector('#set-name').value.trim();
      st.settings.school = host.querySelector('#set-school').value.trim();
      st.settings.semesterStart = startVal;
      st.settings.totalWeeks = U.clamp(parseInt(host.querySelector('#set-weeks').value, 10) || 18, 1, 30);
      st.settings.showWeekend = host.querySelector('#set-weekend').checked;
      st.settings.theme = host.querySelector('#set-theme').value;
    }, 'settings:save');
    App.applyTheme();
    Toast.show('设置已保存', 'ok');
    App.render();
  }

  function recalcSemester(host) {
    Modal.prompt({
      title: '按当前日期重设学期',
      label: '今天是第几周？',
      type: 'number',
      value: String(Store.currentWeek()),
      placeholder: '例如 6'
    }).then(function (v) {
      if (v == null) return;
      var week = U.clamp(parseInt(v, 10) || 1, 1, 30);
      var start = U.addDays(U.startOfWeek(U.today()), -(week - 1) * 7);
      Store.update(function (st) { st.settings.semesterStart = U.fmtYMD(start); }, 'settings:recalc');
      Toast.show('开学第一周周一 = ' + U.fmtYMD(start), 'ok');
      App.render();
    });
  }

  function saveNotify(host) {
    Store.update(function (st) {
      st.settings.notify.enabled = host.querySelector('#set-notify').checked;
      st.settings.notify.classBefore = U.clamp(parseInt(host.querySelector('#set-classbefore').value, 10) || 0, 0, 240);
      st.settings.notify.taskBefore = U.clamp(parseInt(host.querySelector('#set-taskbefore').value, 10) || 0, 0, 10080);
      st.settings.notify.dailyBriefing = host.querySelector('#set-briefing').checked;
    }, 'settings:notify');
    Toast.show('提醒设置已保存', 'ok');
    Remind.check();
  }

  /* ---------- 导入导出 ---------- */

  /** 数据安全网的状态条：上次备份多久了 + 能不能撤销上一次清空/导入 */
  function backupStatusHTML() {
    var s = Store.settings();
    var last = s.lastBackupAt || 0;
    var txt;
    if (!last) {
      txt = '<b>还没备份过。</b>清浏览器数据、换设备、手滑点错都会丢，建议现在就导出一份。';
    } else {
      var days = Math.floor((Date.now() - last) / 86400000);
      var when = days <= 0 ? '今天' : (days === 1 ? '昨天' : days + ' 天前');
      txt = '上次备份：<b>' + when + '</b>（' + U.fmtYMD(new Date(last)) + ' ' +
        U.pad2(new Date(last).getHours()) + ':' + U.pad2(new Date(last).getMinutes()) + '）。' +
        (days >= 14 ? '<b>已经有点久了，建议再导出一份。</b>' : '');
    }

    var snap = Store.snapshotInfo();
    var snapHTML = '';
    if (snap) {
      var d = new Date(snap.at);
      snapHTML = '<div class="panel__actions panel__actions--wrap">' +
        '<button type="button" class="btn btn--ghost btn--sm" data-restore-snap>恢复上一次的数据</button>' +
        '<span class="dim">快照：' + U.esc(snap.reason || '上次改动前') + ' · ' +
        U.fmtYMD(d) + ' ' + U.pad2(d.getHours()) + ':' + U.pad2(d.getMinutes()) +
        ' · ' + snap.courses + ' 门课 / ' + snap.tasks + ' 个任务 / ' + snap.plans + ' 个计划</span>' +
        '</div>';
    } else {
      snapHTML = '<p class="dim">清空数据、覆盖导入之前会自动留一份快照，手滑了点这里就能退回来（目前还没有可恢复的快照）。</p>';
    }

    return '<div class="notice notice--soft">' + txt + '</div>' + snapHTML;
  }

  function exportFile(includeRecovery) {
    var txt = Store.exportText(includeRecovery);
    var blob = new Blob([txt], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var d = new Date();
    a.href = url;
    a.download = 'timemate-' + U.fmtYMD(d) + '-' + U.pad2(d.getHours()) + U.pad2(d.getMinutes()) + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    Store.markBackedUp();      // 记下备份时间，今日页的提醒据此判断
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    Toast.show('备份已导出', 'ok');
  }

  /**
   * 导出「课表文件」给同学。
   *
   * 为什么需要：同学不可能为了导入课表去装识别服务，也不一定愿意翻教务系统复制，
   * 但同班同专业的课表基本一样 —— 你整理好一份发群里，同学打开网址一步导入即可。
   *
   * 只带课表需要的东西：学期设置 + 作息 + 课程。
   * 不含任务、计划、备份时间这些个人数据，也不含任何身份信息。
   * 文件格式沿用备份格式（多一个标记字段），同学那边用现成的「从文件导入」就能读。
   */
  function exportCourseFile() {
    var st = Store.get();
    if (!st.courses.length) {
      Toast.show('还没有课表可以导出', 'warn');
      return;
    }
    var pack = {
      timemate: 'coursefile',
      name: (st.settings.semesterStart || '') + ' 起 ' + (st.settings.totalWeeks || '') + ' 周',
      exportedAt: new Date().toISOString().slice(0, 10),
      settings: { semesterStart: st.settings.semesterStart, totalWeeks: st.settings.totalWeeks },
      periods: st.periods,
      courses: st.courses.map(function (course) {
        return {
          name: course.name, teacher: course.teacher, location: course.location,
          color: course.color, day: course.day, startPeriod: course.startPeriod,
          span: course.span, weekExpr: course.weekExpr
        };
      })
    };
    var txt = JSON.stringify(pack, null, 2);
    var blob = new Blob([txt], { type: 'application/json;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = '课表-' + (st.settings.semesterStart || '未设学期') + '.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    Toast.show('课表文件已导出（' + st.courses.length + ' 门课）。发给同学，他们打开网址一步导入', 'ok', 5000);
  }

  /** 导出成 .ics：手机自带日历能直接打开，上课前会提醒（不用开着这个页面） */
  function exportIcs() {
    var st = Store.get();
    if (!st.courses.length) {
      Toast.show('还没有课程，先导入课表再导出日历', 'warn', 4000);
      return;
    }
    var res = Cal.build({
      courses: st.courses,
      periods: Store.periods(),
      semStart: Store.settings().semesterStart,
      totalWeeks: Store.settings().totalWeeks,
      remindMin: Store.settings().notify && Store.settings().notify.classBefore || 15
    });
    var blob = new Blob([res.text], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    var d = new Date();
    a.href = url;
    a.download = Cal.fileName(d);
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    Modal.open({
      title: '日历文件已导出',
      html:
        '<p class="confirm-text">共生成 <b>' + res.events + '</b> 个课程事件（每周一个，单双周和分散周次都算准了）。</p>' +
        '<ol class="imp__howto">' +
        '<li>文件已下载到「下载」文件夹：<code>' + U.esc(Cal.fileName(d)) + '</code></li>' +
        '<li>把文件发到手机（微信/QQ/网盘），用手机上的<b>文件管理器点开它</b>' +
        '——系统会问用哪个日历打开，选「日历」即可导入。</li>' +
        '<li>电脑上双击它也能导入 Outlook / Windows 日历。</li>' +
        '</ol>' +
        '<p class="dim">导入后在系统日历里能看到整学期课表，并会按「设置 → 提醒」里设的提前 ' +
        ((Store.settings().notify && Store.settings().notify.classBefore) || 15) + ' 分钟提醒。' +
        '课表变了就重新导出一次，同一个 uid 会覆盖旧事件，不会重复。</p>',
      buttons: [{ label: '知道了', className: 'btn--primary' }]
    });
  }

  function copyToClipboard() {
    var txt = Store.exportText();
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        Toast.show('已复制完整备份，请粘贴到自己的设备或私人存储位置', 'ok', 4000);
      } catch (e) {
        Toast.show('复制失败，请改用「导出备份」', 'error');
      }
      document.body.removeChild(ta);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(txt).then(function () {
        Toast.show('已复制到剪贴板', 'ok');
      }, fallback);
    } else fallback();
  }

  function doImport(text) {
    if (!String(text || '').trim()) { Toast.show('内容是空的', 'error'); return; }
    try {
      var parsed = JSON.parse(text);
      if (Store.isCourseFile(parsed) || Array.isArray(parsed)) {
        var preview = Importer.parseInput(text);
        if (!preview.courses.length) throw new Error('课表文件没有可导入的课程');
        Importer.openPreview(preview);
        return;
      }
      var data = Store.backupData(parsed);
      if (parsed.app === 'TimeMate' && parsed.version === 1 && parsed.recovery) {
        var recovery = Store.backupData(parsed.recovery);
        Modal.open({
          title: '选择要恢复的数据',
          html: '<p>这份备份包含导出时的数据，以及清除设备前保存的本机恢复点。请选择一份预览。</p>',
          buttons: [
            { label: '取消', className: 'btn--ghost' },
            { label: '恢复点', className: 'btn--ghost', onClick: function () { doImport(JSON.stringify({ data: recovery })); } },
            { label: '导出时的数据', className: 'btn--primary', onClick: function () { doImport(JSON.stringify({ data: data })); } }
          ]
        });
        return;
      }
      var prior = Store.get(), next = Store.normalize(data), workspace = Store.workspaceStamp();
      var fields = { courses: '课程', tasks: '待办', ledger: '账目', plans: '计划', events: '活动', grades: '成绩', reviews: '总结' };
      var counts = Object.keys(fields).map(function (key) {
        return fields[key] + ' ' + Object.keys(prior[key] || {}).length + ' → ' + Object.keys(next[key] || {}).length;
      }).join('，');
      var detail = typeof CloudSync !== 'undefined' && CloudSync.signedIn()
        ? '覆盖结果会同步到当前账号的其他设备。恢复前会保存本机恢复点。' : '覆盖前会保存本机恢复点。';
      Modal.confirm({ title: '恢复整份备份', message: '将用备份替换当前工作区和学期设置。恢复前后数量为 ' + counts + '。',
        detail: detail, okText: '确认覆盖', danger: true }).then(function (ok) {
        if (!ok) return;
        try {
          Store.assertWorkspaceUnchanged(workspace);
          Store.importText(text);
          Toast.show('备份已恢复', 'ok');
        } catch (error) { Toast.show('恢复失败：' + error.message, 'error', 4000); }
      });
    } catch (err) {
      Toast.show('导入失败：' + err.message, 'error', 4000);
    }
  }

  return { render: render, exportBackup: exportFile, importText: doImport };
})();
