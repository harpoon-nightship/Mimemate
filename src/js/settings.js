/* ==========================================================================
 * TimeMate · settings.js
 * 设置页：学期信息、节次时间、提醒、课程管理、数据导入导出
 * 依赖：utils.js / store.js / ui.js / courses.js / remind.js
 * ========================================================================== */
var Settings = (function () {
  'use strict';

  function render(host) {
    var s = Store.settings();
    var st = Store.stats();
    var today = U.today();
    var start = U.parseDateTime(s.semesterStart);
    var end = U.addDays(start, s.totalWeeks * 7 - 1);
    var totalDays = U.daysBetween(start, end) + 1;
    var passed = U.clamp(U.daysBetween(start, today) + 1, 0, totalDays);
    var pct = Math.round(passed / totalDays * 100);

    host.innerHTML =
      /* ---------- 学期 ---------- */
      '<section class="panel"><div class="panel__head"><h3>学期设置</h3></div>' +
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
      '<div class="semesterbar">' +
      '<div class="semesterbar__top"><span>第 <b>' + Store.currentWeek() + '</b> 周 / 共 ' + s.totalWeeks + ' 周</span>' +
      '<span class="dim">' + U.fmtYMD(start) + ' → ' + U.fmtYMD(end) + '</span></div>' +
      '<div class="progress"><span style="width:' + pct + '%"></span></div>' +
      '<div class="dim semesterbar__hint">学期已过 ' + pct + '%（第 ' + passed + ' / ' + totalDays + ' 天）</div>' +
      '</div>' +
      '<div class="panel__actions"><button type="button" class="btn btn--primary" data-save-basic>保存设置</button>' +
      '<button type="button" class="btn btn--ghost" data-recalc>按当前日期重设学期开始</button></div>' +
      '</section>' +

      /* ---------- 节次 ---------- */
      '<section class="panel"><div class="panel__head"><h3>上课节次时间</h3>' +
      '<span class="dim">已按广财佛山校区预设，可自行修改</span></div>' +
      '<div class="periods" data-periods></div>' +
      '<div class="panel__actions">' +
      '<button type="button" class="btn btn--ghost btn--sm" data-period-add>+ 增加一节</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-period-del>− 删除最后一节</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-period-reset>套用广财佛山校区作息</button>' +
      '<button type="button" class="btn btn--primary" data-period-save>保存节次</button>' +
      '</div></section>' +

      /* ---------- 提醒 ---------- */
      '<section class="panel"><div class="panel__head"><h3>提醒</h3></div>' +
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
      permText() + '</b>。纯网页应用无法在关闭页面后推送提醒，如果需要后台提醒请把应用固定到手机主屏幕并保持后台运行，或后续接入服务端。</div>' +
      '<div class="panel__actions">' +
      '<button type="button" class="btn btn--ghost" data-ask-perm>申请通知权限</button>' +
      '<button type="button" class="btn btn--ghost" data-test-notify>发送测试提醒</button>' +
      '<button type="button" class="btn btn--primary" data-save-notify>保存提醒设置</button>' +
      '</div></section>' +

      /* ---------- 课程管理 ---------- */
      '<section class="panel"><div class="panel__head"><h3>课程管理</h3>' +
      '<div class="panel__headbtns">' +
      '<button type="button" class="btn btn--ghost btn--sm" data-import-courses>导入课表</button>' +
      '<button type="button" class="btn btn--primary btn--sm" data-add-course>+ 添加课程</button>' +
      '</div></div>' +
      '<div data-courselist></div></section>' +

      /* ---------- 数据 ---------- */
      '<section class="panel"><div class="panel__head"><h3>数据与同步</h3></div>' +
      '<div class="statgrid statgrid--4">' +
      stat(st.courses, '门', '课程') + stat(st.tasksOpen, '项', '未完成任务') +
      stat(st.tasks, '项', '任务总数') + stat(st.plans, '个', '长期计划') +
      '</div>' +
    '<div class="notice">所有数据保存在这台设备的浏览器本地存储里（不上传任何服务器）。</div>' +
    /* ---------- 手机 ↔ 电脑 同步：两步引导 ---------- */
    '<div class="synccard">' +
    '<div class="synccard__title">手机 ↔ 电脑 同步</div>' +
    '<div class="synccard__step"><b>① 在这台设备上</b>' +
    '<button type="button" class="btn btn--primary btn--sm" data-copy>复制同步码</button>' +
    '<span class="dim">然后去微信「文件传输助手」粘贴、发送给自己</span></div>' +
    '<div class="synccard__step"><b>② 在另一台设备上</b>' +
    '<button type="button" class="btn btn--primary btn--sm" data-sync-paste>粘贴同步码</button>' +
    '<span class="dim">从微信里复制那段文字，点这个按钮，自动导入</span></div>' +
    '<div class="dim synccard__hint">同步码就是你全部数据（课表、任务、计划）的文本，几 KB，' +
    '微信发文本就行 —— 不用传文件、不用注册账号。两边不一样时，以你最后导入的那份为准。</div>' +
    '</div>' +
      backupStatusHTML() +
      '<div class="panel__actions panel__actions--wrap">' +
      '<button type="button" class="btn btn--primary" data-export>导出备份（下载 JSON）</button>' +
      '<button type="button" class="btn btn--ghost" data-export-courses>导出课表给同学</button>' +
      '<button type="button" class="btn btn--ghost" data-copy>复制备份到剪贴板</button>' +
      '<button type="button" class="btn btn--ghost" data-import-file>从文件导入</button>' +
      '<input type="file" accept=".json,application/json" data-file hidden>' +
      '</div>' +
      '<div class="panel__actions panel__actions--wrap">' +
      '<button type="button" class="btn btn--primary" data-ics>导出到手机日历（.ics）</button>' +
      '<span class="dim" data-icshint>让手机自带日历在上课前提醒你，不用一直开着这个页面</span>' +
      '</div>' +
      '<details class="details"><summary>粘贴文本导入 / 查看备份内容</summary>' +
      '<textarea class="input input--area" data-paste rows="6" placeholder="把导出的 JSON 粘贴到这里，然后点下面的「导入」"></textarea>' +
      '<div class="panel__actions"><button type="button" class="btn btn--primary btn--sm" data-import-paste>导入</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-show-json>在下方显示当前数据</button></div></details>' +
      '<div class="panel__actions panel__actions--wrap">' +
      '<button type="button" class="btn btn--ghost" data-onboard>重新运行上手向导</button>' +
      '<button type="button" class="btn btn--ghost" data-seed>载入示例数据</button>' +
      '<button type="button" class="btn btn--danger-ghost" data-clear>清空全部数据</button>' +
      '</div></section>' +

      /* ---------- 关于 ---------- */
      /* ---------- 反馈 ---------- */
      '<section class="panel"><div class="panel__head"><h3>反馈问题 / 想要什么功能</h3></div>' +
      '<p class="confirm-text">遇到 bug、或者想要什么功能，写在这里，点「复制反馈内容」再发给我（微信/QQ 都行）。' +
      '下面那段诊断信息<b>你可以自己改</b> —— 要发什么由你决定。</p>' +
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
      '</section>' +

      '<section class="panel"><div class="panel__head"><h3>使用说明</h3></div>' +
      '<div class="help">' +
      '<p><b>1. 先做两件事：</b>填好「开学第一周的周一」和「总周数」——' +
      '节次时间已经按<b>广财佛山校区</b>的作息预设好了（第 1 节 8:30 开始，1-2 节连排），不是这个校区的再自己改。' +
      '之后课表会自动按周次显示单双周。</p>' +
      '<p><b>2. 课表不用手敲：</b>打开教务系统的课表页面，把整张表格连边框一起选中复制，回「课表」页点「<b>导入课表</b>」粘贴进来 —— ' +
      '星期、节次、单双周（如 <code>1-16周(单)</code>）、上课地点、老师会自动识别，解析结果先给你预览确认，再决定「追加」还是「覆盖」。' +
      '也支持上传教务系统导出的 CSV，或一行一门课手写：<code>高等数学 张伟 教三201 周一 1-2节 1-16周</code>。</p>' +
      '<p><b>3. 只有截图也行：</b>双击 TimeMate 文件夹里的 <code>start-server.bat</code>（它自己会打开浏览器，端口被占用也会自动换一个），' +
      '然后在「导入课表」里点「<b>识别课表截图</b>」选图，约 10 秒后自动进预览。' +
      '这个服务同时也能给手机用：手机连同一个 WiFi，打开它打印的那个局域网地址即可。' + '</p>' +
      '<p><b>4. 加待办最快的方式：</b>在「任务」页顶部输入 「<code>明天 22:00 交高数作业 !!!</code>」 回车即可，支持 今天/明天/周五/3天后/9月20日、22:00/晚上8点、! !! !!! 表示优先级。</p>' +
      '<p><b>5. 长期规划：</b>在「规划」页新建计划（期末复习、课程设计、六级…），把里程碑填进去，月视图/周视图里就能看到它们分布在哪几天。</p>' +
      '<p><b>6. 手机上使用：</b>把 <code>TimeMate.html</code> 这个文件传到手机，用浏览器打开，然后「添加到主屏幕」，就会像 App 一样全屏使用。数据存在手机本地，<b>不用联网、也不用电脑开着</b>。</p>' +
      '<p><b>7. 平时最省事的打开方式：</b>电脑上直接双击 <code>TimeMate.html</code> 就行，<b>不需要开任何服务</b>；' +
      '只有要用「截图识别」时才需要双击 <code>start-server.bat</code>。手机和电脑的数据靠「设置 → 导出/导入备份」同步。</p>' +
      '<p><b>8. 上课提醒：</b>「设置 → 数据与同步 → 导出到手机日历（.ics）」会生成一个日历文件，' +
      '发到手机点开导入，系统日历就会在上课前提醒你（按「设置 → 提醒」里设的提前分钟数）。' +
      '每周一个事件，单双周和不规则周次都算准；课表改了重新导出一次即可，不会重复堆积。</p>' +
      '<p><b>9. 快捷键：</b><code>1</code>~<code>5</code> 切换页面，<code>n</code> 新建任务，<code>Esc</code> 关闭弹窗。</p>' +
      '<p class="dim">版本 <b data-ver>__VERSION__</b> · 纯离线单文件应用 · 数据只存在本机浏览器里，请定期导出备份。</p>' +
      '<div class="panel__actions panel__actions--wrap">' +
      '<button type="button" class="btn btn--ghost" data-check-update>检查更新</button>' +
      '<button type="button" class="btn btn--ghost" data-force-update>强制更新（保留数据）</button>' +
      '<span class="dim" data-update-result></span>' +
      '</div>' +
      '<div class="dim imp__hint" data-selfcheck>正在自检…</div>' +
      '<p class="dim">「检查更新」只告诉你网上是什么版本；' +
      '「强制更新」会清掉页面缓存再重新加载 —— <b>课表和任务不受影响</b>，' +
      '浏览器老是给你看旧版本时就点它。</p>' +
      '<p class="dim">网上那份（<a href="https://timemate-nightship.top" target="_blank" rel="noopener">timemate-nightship.top</a>）' +
      '每次打开都会自动拿最新版，不用管这里；这个按钮是给<b>离线单文件版</b>用的：' +
      '它会问一下网上是什么版本，好让你知道该不该重新下载一个。</p>' +
      '</div></section>';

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
    Courses.renderList(host.querySelector('[data-courselist]'));
    bind(host);
  }

  function field(label, control, hint) {
    return '<div class="field"><label class="field__label">' + label + '</label>' + control +
      (hint ? '<div class="field__hint">' + hint + '</div>' : '') + '</div>';
  }

  function stat(v, unit, label) {
    return '<div class="stat"><b>' + v + '</b><span>' + unit + '</span><em>' + label + '</em></div>';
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
    var mine = '__VERSION__';
    out.textContent = '正在检查…';
    out.className = 'dim';
    fetch('https://timemate-nightship.top/version.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
      .then(function (j) {
        if (!j || !j.version) throw new Error('返回内容不对');
        var cmp = U.compareVersion(j.version, mine);
        if (cmp === 0) {
          out.textContent = '已是最新版（' + mine + '）';
          out.className = 'dim oktext';
        } else if (cmp < 0) {
          /* 线上比本机旧：常见于"已经拿到新文件，但站点还没重新部署"。
             说清楚，别让人以为自己该去更新。 */
          out.innerHTML = '你用的比线上的还新（你的 <b>' + U.esc(mine) + '</b>，线上还停在 ' +
            U.esc(j.version) + '）—— 不用更新。';
          out.className = 'dim oktext';
        } else {
          out.innerHTML = '有新版 <b>' + U.esc(j.version) + '</b>（你的是 ' + U.esc(mine) + '）→ ' +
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
        /* 一键：读剪贴板 → 解析 → 确认 → 导入 */
        var _hp = host.querySelector('[data-paste]');
        var _det = host.querySelector('.details');
        if (!navigator.clipboard || !navigator.clipboard.readText) {
          if (_det) _det.open = true;
          if (_hp) _hp.focus();
          Toast.show('这个浏览器读不了剪贴板，请展开下面的输入框手动粘贴', 'warn', 5000);
          return;
        }
        navigator.clipboard.readText().then(function (txt) {
          var s = String(txt || '').trim();
          if (!s) { Toast.show('剪贴板是空的：先在另一台设备上点「复制同步码」', 'warn', 5000); return; }
          var j = null;
          try { j = JSON.parse(s); } catch (e) { j = null; }
          if (!j || (!j.courses && !j.tasks)) {
            Toast.show('剪贴板里的内容不像是同步码（应该是 { 开头的 JSON）', 'error', 5000);
            return;
          }
          Modal.confirm({
            title: '导入同步码',
            okText: '导入',
            html: '<p>这份数据有 <b>' + ((j.courses || []).length) + ' 门课、' +
              ((j.tasks || []).length) + ' 个任务、' + ((j.plans || []).length) + ' 个计划。</p>' +
              '<p class="dim">导入会覆盖这台设备现在的数据；这台设备上如果有想留的，先点上面「复制同步码」留一份。</p>',
            onOk: function () {
              Store.importText(s);
              App.render();
              Toast.show('已导入：' + Store.get().courses.length + ' 门课、' + Store.get().tasks.length + ' 个任务', 'ok', 5000);
            }
          });
        }, function () {
          if (_det) _det.open = true;
          Toast.show('浏览器没给剪贴板权限，请展开输入框手动粘贴', 'warn', 5000);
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
        Modal.confirm({
          title: '恢复上一次的数据',
          message: '会用快照覆盖当前数据' + (snap ? '（' + snap.courses + ' 门课 / ' + snap.tasks + ' 个任务）' : '') + '。',
          detail: '当前状态也会被存成新快照，恢复错了可以再切回来。',
          okText: '恢复'
        }).then(function (okd) {
          if (!okd) return;
          try {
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
        Modal.confirm({
          title: '载入示例数据',
          message: '这会覆盖当前所有课程、任务和计划。',
          detail: '当前数据如果没有导出备份将无法恢复。',
          okText: '覆盖并载入', danger: true
        }).then(function (ok) {
          if (!ok) return;
          Store.seed();
          Toast.show('示例数据已载入，去课表看看', 'ok');
          App.go('schedule');
        });
        return;
      }
      if (t.closest('[data-clear]')) {
        Modal.confirm({
          title: '清空全部数据',
          message: '将删除所有课程、任务、计划和提醒记录。',
          detail: '建议先「导出备份」。此操作不可撤销。',
          okText: '确认清空', danger: true
        }).then(function (ok) {
          if (!ok) return;
          Store.clearAll();
          Toast.show('已清空', 'ok');
          App.go('today');
        });
        return;
      }
    };

    var file = host.querySelector('[data-file]');
    if (file) {
      file.addEventListener('change', function () {
        var f = file.files && file.files[0];
        if (!f) return;
        var reader = new FileReader();
        reader.onload = function () { doImport(String(reader.result)); file.value = ''; };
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

  function exportFile() {
    var txt = Store.exportText();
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
      meta: st.meta,
      settings: st.settings,
      periods: st.periods,
      courses: st.courses,
      plans: [],
      tasks: []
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
        Toast.show('已复制，粘贴到微信/备忘录即可传到手机', 'ok', 3200);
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
      Store.importText(text);
      Toast.show('导入成功', 'ok');
      App.render();
    } catch (err) {
      Toast.show('导入失败：' + err.message, 'error', 4000);
    }
  }

  return { render: render, exportBackup: exportFile, importText: doImport };
})();
