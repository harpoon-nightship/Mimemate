/* ==========================================================================
 * TimeMate · planner.js
 * 长期规划：月视图 / 周视图 / 计划（目标 · 里程碑）管理
 * 依赖：utils.js / store.js / ui.js / courses.js / tasks.js
 * ========================================================================== */
var Planner = (function () {
  'use strict';

  var state = { mode: 'month', anchor: null }; // anchor: 当前聚焦日期(Date)
  var host = null;

  var TYPE_META = {
    exam: { label: '考试', icon: '📝' },
    project: { label: '课程项目', icon: '🛠' },
    goal: { label: '长期目标', icon: '🎯' },
    other: { label: '其他', icon: '📌' }
  };

  /** 一键创建「国家奖学金」目标（按钮在 .planner__body 之外，所以抽成函数给委托调用） */
  function makeTemplatePlan() {
    var tpl = gongxueTemplate();
    Modal.confirm({
      title: '创建国奖目标',
      okText: '创建',
      html: '<p>会新建一个「拿到国家奖学金」的计划，并拆好 5 个条件、12 个具体动作。</p>' +
        '<p class="dim">这就是"由果推因"：从目标倒推要成立什么、再倒推要做什么。你可以在这个基础上改。</p>',
      onOk: function () {
        Store.update(function (s) {
          s.plans = s.plans || [];
          s.plans.push({
            id: U.uid('p'), title: '拿到国家奖学金', type: 'goal', courseId: null,
            start: '', end: '', color: Store.PALETTE[4], note: '',
            milestones: tpl.milestones
          });
        }, 'plan:template');
        Toast.show('已创建，往下看「长期计划」', 'ok', 4000);
        App.render();
      }
    });
  }


  /* ---------- 科目目标：由目标分倒推期末要考多少 ---------- */

  /**
   * @param {number} target    目标总分（0~100）
   * @param {number} midWeight 平时分权重（百分比，例如 40）
   * @param {number} midScore  目前/预期的平时分（0~100）
   * @param {number} [finWeight] 期末权重，不传则用 100 - midWeight
   * @returns {{ok:boolean, need:number|null, reason:string, text:string}}
   */
  function needFinal(target, midWeight, midScore, finWeight) {
    /* 注意 Number('') === 0：空输入会被当成"0 分"而不是"没填"，
       所以先挡一道，空字符串/纯空白一律算没填。 */
    function num(v) {
      if (v === null || v === undefined) return NaN;
      if (typeof v === 'string' && v.trim() === '') return NaN;
      return Number(v);
    }
    target = num(target); midWeight = num(midWeight); midScore = num(midScore);
    if (finWeight == null || finWeight === '') finWeight = 100 - midWeight;
    finWeight = num(finWeight);

    if (!isFinite(target) || !isFinite(midWeight) || !isFinite(midScore) || !isFinite(finWeight)) {
      return { ok: false, need: null, reason: 'nan', text: '把目标分、权重、平时分都填上' };
    }
    if (finWeight <= 0) {
      return { ok: false, need: null, reason: 'noweight',
               text: '期末权重是 0 —— 这门课只看平时分，期末考多少都不影响' };
    }
    var needVal = (target - midWeight / 100 * midScore) / (finWeight / 100);
    needVal = Math.round(needVal * 10) / 10;        // 留一位小数

    if (needVal > 100) {
      return { ok: false, need: needVal, reason: 'impossible',
               text: '即使期末考满分也拿不到 ' + target + ' 分（按现在的平时分算，最多能到 ' +
                     (Math.round((midWeight / 100 * midScore + finWeight / 100 * 100) * 10) / 10) + ' 分）——' +
                     '要么把目标调低一点，要么平时分还有争取空间' };
    }
    if (needVal <= 0) {
      return { ok: true, need: 0, reason: 'safe',
               text: '平时分已经够了：' + target + ' 分稳了，期末及格就行（' + needVal + ' → 按 0 算）' };
    }
    return { ok: true, need: needVal, reason: 'ok',
             text: '期末至少要考 ' + needVal + ' 分' };
  }

  /** 把一个科目目标变成一棵计划树（平时分/期末分各自拆开） */
  function courseGoalTree(name, target, midWeight, midScore, finWeight) {
    if (finWeight == null || finWeight === '') finWeight = 100 - midWeight;
    var r = needFinal(target, midWeight, midScore, finWeight);
    var ms = [];
    ms.push({ title: '平时分 ' + midWeight + '%（目标 ' + midScore + ' 分）', children: [
      { title: '出勤：不旷课、不迟到' },
      { title: '作业：按时交齐' },
      { title: '课堂表现 / 小测：主动一点' }
    ] });
    ms.push({ title: '期末分 ' + finWeight + '%（' + (r.need != null ? '目标 ' + r.need + ' 分' : '看情况') + '）', children: [
      { title: '考前两周开始复习' },
      { title: '把老师划的重点过一遍' },
      { title: '做两套往年题' }
    ] });
    return { title: name + '：目标 ' + target + ' 分', milestones: ms, note: r.text };
  }


  /** 科目目标：填几个数 → 实时算出期末要考多少 → 一键存成计划 */
  function openCourseGoal(existing) {
    existing = existing || null;
    var courses = Store.get().courses;
    var names = [];
    courses.forEach(function (x) { if (names.indexOf(x.name) < 0) names.push(x.name); });

    var api = Modal.open({
      title: '科目目标（由目标分倒推期末要考多少）',
      html:
        '<div class="cgoal">' +
        '<div class="field"><label class="field__label">哪门课</label>' +
        '<input class="input" list="cgoal-list" data-cg-name placeholder="例如：离散数学" value="' +
        U.esc(existing ? existing.courseName : '') + '">' +
        '<datalist id="cgoal-list">' + names.map(function (n) {
          return '<option value="' + U.esc(n) + '"></option>'; }).join('') + '</datalist></div>' +
        '<div class="cgoal__grid">' +
        '<div class="field"><label class="field__label">目标总分</label>' +
        '<input class="input" type="number" min="1" max="100" step="0.5" value="' + (existing ? existing.target : 90) + '" data-cg-target></div>' +
        '<div class="field"><label class="field__label">平时分占 %</label>' +
        '<input class="input" type="number" min="0" max="100" step="5" value="' + (existing ? existing.midWeight : 40) + '" data-cg-mw></div>' +
        '<div class="field"><label class="field__label">平时分（现在/预期）</label>' +
        '<input class="input" type="number" min="0" max="100" step="0.5" value="' + (existing ? existing.midScore : 85) + '" data-cg-ms></div>' +
        '<div class="field"><label class="field__label">期末分占 %</label>' +
        '<input class="input" type="number" min="0" max="100" step="5" value="' + (existing ? existing.finWeight : 60) + '" data-cg-fw></div>' +
        '</div>' +
        '<div class="cgoal__out" data-cg-out>—</div>' +
        '<p class="dim">算法：期末分 =（目标 − 平时权重 × 平时分）÷ 期末权重。' +
        '权重按你们老师给的比例填；算出来超过 100 我会直接告诉你"拿不到"，不给你一个假数字。</p>' +
        '</div>',
      buttons: [
        { label: '取消', className: 'btn--ghost' },
        { label: '保存', className: 'btn--primary', close: false, onClick: function () {
            var g0 = readGoal(api);
            if (!g0) return false;
            var saved = Store.saveGoal({ id: existing ? existing.id : '', courseName: g0.name,
              target: g0.target, midWeight: g0.mw, midScore: g0.ms, finWeight: g0.fw });
            api.close();
            Toast.show('已保存：' + saved.courseName + ' —— ' +
              needFinal(g0.target, g0.mw, g0.ms, g0.fw).text, 'ok', 5000);
            App.render();
            return false;
          } },
        { label: '存成计划', className: 'btn--ghost', close: false, onClick: function () {
            var g = readGoal(api);
            if (!g) return false;
            var tree = courseGoalTree(g.name, g.target, g.mw, g.ms, g.fw);
            Store.update(function (s) {
              s.plans = s.plans || [];
              s.plans.push({
                id: U.uid('p'), title: tree.title, type: 'goal', courseId: null,
                start: '', end: '', color: Store.PALETTE[2], note: tree.note,
                milestones: tree.milestones
              });
            }, 'plan:coursegoal');
            api.close();
            Toast.show('已存成计划：' + tree.title + '，去下面「长期计划」里看', 'ok', 5000);
            App.render();
            return false;
          } }
      ]
    });

    function readGoal(a) {
      var name = (a.body.querySelector('[data-cg-name]').value || '').trim() || '这门课';
      var target = parseFloat(a.body.querySelector('[data-cg-target]').value);
      var mw = parseFloat(a.body.querySelector('[data-cg-mw]').value);
      var ms = parseFloat(a.body.querySelector('[data-cg-ms]').value);
      var fw = parseFloat(a.body.querySelector('[data-cg-fw]').value);
      if (!isFinite(target) || !isFinite(mw) || !isFinite(ms) || !isFinite(fw)) {
        Toast.show('四个数都要填', 'warn'); return null;
      }
      return { name: name, target: target, mw: mw, ms: ms, fw: fw };
    }

    function refresh() {
      var out = api.body.querySelector('[data-cg-out]');
      var g = readGoal(api);
      if (!g) { out.textContent = '把四个数填上'; out.className = 'cgoal__out'; return; }
      var r = needFinal(g.target, g.mw, g.ms, g.fw);
      out.textContent = r.text;
      out.className = 'cgoal__out ' + (r.ok ? (r.reason === 'safe' ? 'is-ok' : 'is-need') : 'is-bad');
    }
    api.body.addEventListener('input', refresh);
    refresh();
  }


  /* ---------- 目标树（由果推因）---------- */

  /** 只数叶子：有子节点的节点不直接计入，否则父节点永远算不完 */
  function treeProgress(nodes) {
    var done = 0, total = 0;
    (nodes || []).forEach(function (n) {
      var kids = Array.isArray(n.children) ? n.children : [];
      if (kids.length) {
        var sub = treeProgress(kids);
        done += sub.done;
        total += sub.total;
      } else {
        total += 1;
        if (n.done) done += 1;
      }
    });
    return { done: done, total: total };
  }

  /** 父节点状态跟着子节点走：子项全勾 → 父节点算完成 */
  function syncTree(nodes) {
    (nodes || []).forEach(function (n) {
      var kids = Array.isArray(n.children) ? n.children : [];
      if (kids.length) {
        syncTree(kids);
        n.done = kids.every(function (k) { return k.done; });
      }
    });
    return nodes;
  }

  /** 按路径把某个叶子/节点勾上或取消，然后向上同步父节点 */
  function setNodeDone(nodes, path, done) {
    var cur = nodes;
    for (var i = 0; i < path.length; i++) {
      if (!cur || !cur[path[i]]) return false;
      if (i === path.length - 1) {
        cur[path[i]].done = done;
        if (Array.isArray(cur[path[i]].children) && cur[path[i]].children.length) {
          /* 勾选或取消父节点时，同步其下所有子动作，避免 syncTree 立刻覆盖回旧状态 */
          cur[path[i]].children.forEach(function (k) { setAllDone(k, !!done); });
        }
      } else {
        cur = cur[path[i]].children || [];
      }
    }
    syncTree(nodes);
    return true;
  }
  function setAllDone(node, v) {
    node.done = v;
    (node.children || []).forEach(function (k) { setAllDone(k, v); });
  }

  /** 把一个计划里的里程碑画成缩进树（可勾选、子项有独立进度） */
  function treeHTML(plan, nodes, depth, path) {
    depth = depth || 0;
    path = path || [];
    return (nodes || []).map(function (n, i) {
      var p = path.concat([i]);
      var kids = Array.isArray(n.children) ? n.children : [];
      var pr = kids.length ? treeProgress(kids) : null;
      var row = '<div class="gtree__row' + (depth === 0 && kids.length ? ' is-parent' : (depth > 0 ? ' is-child' : '')) + '" style="--d:' + depth + '">' +
        '<button type="button" class="gtree__check' + (n.done ? ' is-done' : '') + '" ' +
        'data-gtoggle="' + U.esc(plan.id) + '|' + p.join('.') + '" ' +
        'aria-pressed="' + (n.done ? 'true' : 'false') + '" ' +
        'aria-label="' + U.esc((n.done ? '取消完成：' : '标记完成：') + n.title) + '">' + (n.done ? '✓' : '') + '</button>' +
        '<span class="gtree__title' + (n.done ? ' is-done' : '') + '">' + U.esc(n.title) + '</span>' +
        (n.date && !kids.length ? '<span class="gtree__date dim">' + U.esc(n.date) + '</span>' : '') +
        (kids.length ? '<span class="gtree__pr' + (pr.done === pr.total && pr.total > 0 ? ' is-all' : '') + '">' + pr.done + '/' + pr.total + '</span>' : '') +
        '</div>';
      if (kids.length) row += treeHTML(plan, kids, depth + 1, p);
      return row;
    }).join('');
  }

  function hasNestedMilestones(nodes) {
    return (nodes || []).some(function (n) {
      return Array.isArray(n.children) && n.children.length > 0;
    });
  }

  /** 卡片内目标树：有子项时按顶层条件分组排成网格，避免长竖条；扁平里程碑直接列表展示 */
  function renderPlanTree(plan) {
    var nodes = plan.milestones || [];
    if (!nodes.length) return '';
    if (!hasNestedMilestones(nodes)) {
      return '<div class="gtree gtree--flat" data-gtree="' + U.esc(plan.id) + '">' +
        treeHTML(plan, nodes, 0, []) + '</div>';
    }
    var groups = nodes.map(function (n, i) {
      var kids = Array.isArray(n.children) ? n.children : [];
      var pr = kids.length ? treeProgress(kids) : { done: n.done ? 1 : 0, total: 1 };
      var allDone = pr.total > 0 && pr.done === pr.total;
      var headRow = '<div class="gtree__row is-parent" style="--d:0">' +
        '<button type="button" class="gtree__check' + (n.done ? ' is-done' : '') + '" ' +
        'data-gtoggle="' + U.esc(plan.id) + '|' + i + '" ' +
        'aria-pressed="' + (n.done ? 'true' : 'false') + '" ' +
        'aria-label="' + U.esc((n.done ? '取消完成：' : '标记完成：') + n.title) + '">' + (n.done ? '✓' : '') + '</button>' +
        '<span class="gtree__title' + (n.done ? ' is-done' : '') + '">' + U.esc(n.title) + '</span>' +
        (kids.length ? '<span class="gtree__pr' + (allDone ? ' is-all' : '') + '">' + pr.done + '/' + pr.total + '</span>' : '') +
        '</div>';
      var bodyRows = kids.length ? '<div class="gtree__children">' + treeHTML(plan, kids, 1, [i]) + '</div>' : '';
      return '<div class="gtree__group' + (allDone ? ' is-all' : '') + '">' + headRow + bodyRows + '</div>';
    }).join('');
    return '<div class="gtree gtree--groups" data-gtree="' + U.esc(plan.id) + '">' + groups + '</div>';
  }

  /** 国家奖学金模板：一份真实可用的"由果推因"样例 */
  function gongxueTemplate() {
    return {
      type: 'goal',
      milestones: [
        { title: '学业成绩排名专业前 10%', children: [
          { title: '高数 ≥ 90' }, { title: '大学英语 ≥ 85' }, { title: '离散数学 ≥ 90' }
        ] },
        { title: '综合素质测评 ≥ 90 分', children: [
          { title: '担任班级/社团职务（+3）' },
          { title: '志愿服务 ≥ 40 小时（+2）' },
          { title: '参加一次校级活动获奖（+3）' }
        ] },
        { title: '无挂科记录', children: [{ title: '至今无补考' }] },
        { title: '科研/竞赛加分 ≥ 5 分', children: [
          { title: '参加一次学科竞赛（院级以上）' }, { title: '提交一份课程设计作品' }
        ] },
        { title: '材料齐全（9 月前）', children: [
          { title: '成绩单打印盖章' }, { title: '获奖证书扫描件' }, { title: '个人陈述（1000 字）' }
        ] }
      ]
    };
  }

  function anchorDate() {
    return state.anchor ? new Date(state.anchor.getTime()) : U.today();
  }

  /* ---------- 数据聚合 ---------- */

  function tasksDueOn(date) {
    var key = U.dateKey(date);
    return Store.get().tasks.filter(function (t) {
      if (!t.due) return false;
      var d = U.parseDateTime(t.due);
      return d && U.dateKey(d) === key;
    }).sort(function (a, b) {
      return U.parseDateTime(a.due) - U.parseDateTime(b.due);
    });
  }

  function plansOn(date) {
    var t = date.getTime();
    var dk = U.dateKey(date);
    return Store.get().plans.filter(function (p) {
      var inRange = false;
      if (p.start && p.end) {
        var a = U.parseDateTime(p.start), b = U.parseDateTime(p.end);
        inRange = t >= a.getTime() && t <= b.getTime() + 86399999;
      }
      var hasMS = p.milestones.some(function (m) { return m.date && m.date === dk && !m.done; });
      return inRange || hasMS;
    });
  }

  function planProgress(p) {
    var total = p.milestones.length;
    var done = p.milestones.filter(function (m) { return m.done; }).length;
    return { total: total, done: done, pct: total ? Math.round(done / total * 100) : 0 };
  }

  function planRemainText(p) {
    if (!p.end) return '';
    var end = U.parseDateTime(p.end);
    var days = U.daysBetween(new Date(), end);
    if (days < 0) return '已结束 ' + (-days) + ' 天';
    if (days === 0) return '今天截止';
    return '还剩 ' + days + ' 天';
  }

  /* ---------- 主渲染 ---------- */

  function render(container) {
    host = container;
    host.innerHTML =
      '<section class="planner-cal">' +
      '<div class="planner-bar">' +
      '<div class="planner__title"></div>' +
      '<div class="planner-bar__ctrl">' +
      '<div class="viewhead__nav">' +
      '<button type="button" class="iconbtn" data-nav="-1" aria-label="上一页">‹</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-nav="0">今天</button>' +
      '<button type="button" class="iconbtn" data-nav="1" aria-label="下一页">›</button>' +
      '</div>' +
      '<div class="segmented" role="tablist" aria-label="日历视图切换">' +
      '<button type="button" role="tab" aria-selected="' + (state.mode === 'month' ? 'true' : 'false') + '" class="segmented__btn' + (state.mode === 'month' ? ' is-on' : '') + '" data-mode="month">月视图</button>' +
      '<button type="button" role="tab" aria-selected="' + (state.mode === 'week' ? 'true' : 'false') + '" class="segmented__btn' + (state.mode === 'week' ? ' is-on' : '') + '" data-mode="week">周视图</button>' +
      '</div></div></div>' +
      '<div class="planner__body"></div>' +
      '</section>' +
      '<div class="plans"></div>';

    if (!host.__plannerDelegated) {
      host.__plannerDelegated = true;
      host.addEventListener('click', function (e) {
        var gt = e.target.closest('[data-gtoggle]');
        if (gt) {
          e.stopPropagation();
          var parts = String(gt.dataset.gtoggle).split('|');
          var path = parts[1].split('.').map(Number);
          var plan = Store.planById(parts[0]);
          if (plan) {
            var nodes = U.clone(plan.milestones || []);
            var cur = nodes, wasDone = false;
            for (var qi = 0; qi < path.length; qi++) {
              if (!cur[path[qi]]) { cur = null; break; }
              if (qi === path.length - 1) wasDone = !!cur[path[qi]].done;
              cur = cur[path[qi]].children || [];
            }
            setNodeDone(nodes, path, !wasDone);
            Store.update(function (s) {
              var pl = (s.plans || []).filter(function (x) { return x.id === plan.id; })[0];
              if (pl) pl.milestones = nodes;
            }, 'milestone:toggle');
            App.render();
          }
          return;
        }
        if (e.target.closest('[data-course-goal]')) { openCourseGoal(); return; }
        if (e.target.closest('[data-gx-template]')) { makeTemplatePlan(); return; }
        if (e.target.closest('[data-add-plan]')) { openPlanEditor(null); return; }
        var editBtn = e.target.closest('[data-edit-plan]');
        if (editBtn) {
          openPlanEditor(Store.planById(editBtn.dataset.editPlan));
          return;
        }
        var planHead = e.target.closest('.plan__head');
        if (planHead && !e.target.closest('button, a, input')) {
          var card = planHead.closest('.plan');
          if (card) openPlanEditor(Store.planById(card.dataset.id));
          return;
        }
        var ge = e.target.closest('[data-goal-edit]');
        if (ge) {
          var g1 = Store.goals().filter(function (x) { return x.id === ge.dataset.goalEdit; })[0];
          if (g1) openCourseGoal(g1);
          return;
        }
        var gd = e.target.closest('[data-goal-del]');
        if (gd) {
          var g2 = Store.goals().filter(function (x) { return x.id === gd.dataset.goalDel; })[0];
          Modal.confirm({
            title: '删除科目目标', okText: '删除', danger: true,
            html: '<p>删掉「' + U.esc(g2 ? g2.courseName : '') + '」的目标？（不影响课表和任务）</p>',
            onOk: function () { Store.removeGoal(gd.dataset.goalDel); App.render(); Toast.show('已删除', 'ok'); }
          });
          return;
        }
      });
    }

    host.querySelectorAll('[data-mode]').forEach(function (b) {
      b.addEventListener('click', function () {
        state.mode = b.dataset.mode;
        render(host);
      });
    });
    host.querySelectorAll('[data-nav]').forEach(function (b) {
      b.addEventListener('click', function () {
        var dir = +b.dataset.nav;
        var a = anchorDate();
        if (dir === 0) state.anchor = U.today();
        else if (state.mode === 'month') state.anchor = new Date(a.getFullYear(), a.getMonth() + dir, 1);
        else state.anchor = U.addDays(a, dir * 7);
        render(host);
      });
    });

    if (state.mode === 'month') renderMonth();
    else renderWeek();

    renderPlans(host.querySelector('.plans'));
    renderGoalPanel();
  }

  /* ---- 科目目标面板：每门课一条，点「改」编辑 ----
     必须等 renderPlans() 把 [data-goalpanel] 建出来之后再填内容。 */
  function renderGoalPanel() {
    var box = host.querySelector('[data-goalpanel]');
    if (!box) return;
    var goals = Store.goals();
    if (!goals.length) {
      box.innerHTML = '<div class="empty-hint empty-hint--compact">还没设科目目标。点右上角「+ 科目目标」，' +
        '按平时和期末权重算一下期末至少要考多少分。</div>';
      return;
    }
    box.innerHTML = '<div class="goals__list">' + goals.map(function (g) {
      var r = needFinal(g.target, g.midWeight, g.midScore, g.finWeight);
      var cls = r.ok ? (r.reason === 'safe' ? 'is-ok' : 'is-need') : 'is-bad';
      return '<div class="goals__row" data-goal="' + U.esc(g.id) + '">' +
        '<div class="goals__main"><div class="goals__name">' + U.esc(g.courseName) + '</div>' +
        '<div class="goals__nums dim">平时 ' + g.midWeight + '% × ' + g.midScore +
        ' · 期末 ' + g.finWeight + '% · 目标 ' + g.target + ' 分</div></div>' +
        '<div class="goals__need ' + cls + '">' + U.esc(r.text) + '</div>' +
        '<div class="goals__ops">' +
        '<button type="button" class="btn btn--ghost btn--sm" data-goal-edit="' + U.esc(g.id) + '" aria-label="编辑科目目标：' + U.esc(g.courseName) + '">改</button>' +
        '<button type="button" class="btn btn--danger-ghost btn--sm" data-goal-del="' + U.esc(g.id) + '" aria-label="删除科目目标：' + U.esc(g.courseName) + '">删</button>' +
        '</div></div>';
    }).join('') + '</div>';
  }

  /* ---------- 月视图 ---------- */

  function renderMonth() {
    var a = anchorDate();
    var first = U.startOfMonth(a);
    var gridStart = U.startOfWeek(first);
    var todayKey = U.dateKey(U.today());
    var s = Store.settings();

    host.querySelector('.planner__title').innerHTML =
      '<b>' + a.getFullYear() + ' 年 ' + (a.getMonth() + 1) + ' 月</b>' +
      '<span class="planner__meta">' + (s.studentName ? U.esc(s.studentName) + ' · ' : '') + '第 ' + Store.currentWeek() + ' / ' + s.totalWeeks + ' 周</span>';

    var head = U.DAY_NAMES.map(function (n, i) {
      return '<div class="mcal__hd' + ((i >= 5) ? ' is-weekend' : '') + '">' + n + '</div>';
    }).join('');

    /* 图例：这一格的东西有三种，颜色要能被读懂，否则就是一格彩色噪点 */
    var legend = '<div class="mcal__legend">' +
      '<span><i class="mcal__lg" style="--dot:var(--accent)"></i>课程</span>' +
      '<span><i class="mcal__lg" style="--dot:var(--warn)"></i>待办 DDL</span>' +
      '<span><i class="mcal__lg" style="--dot:var(--ok)"></i>计划里程碑</span>' +
      '<span class="mcal__legend-hint">点任意一天看详情</span>' +
      '</div>';

    var cells = '';
    for (var i = 0; i < 42; i++) {
      var date = U.addDays(gridStart, i);
      var otherMonth = date.getMonth() !== a.getMonth();
      var key = U.dateKey(date);
      var isToday = key === todayKey;
      var weekNo = U.weekOf(date, s.semesterStart, s.totalWeeks, false);
      var isMonday = ((date.getDay() + 6) % 7) === 0;
      var inSemester = weekNo >= 1 && weekNo <= s.totalWeeks;
      var isWeekend = date.getDay() === 0 || date.getDay() === 6;

      var courses = Store.coursesOn(date);
      var tasks = tasksDueOn(date);
      var plans = plansOn(date);

      var items = [];
      courses.forEach(function (c) {
        var st = (Store.periods()[c.startPeriod - 1] || {}).start || '';
        items.push('<button type="button" class="mcal__item mcal__item--course" data-open-course="' + U.esc(c.id) +
          '" style="--c:' + c.color + '" title="' + U.esc(c.name) + (st ? ' · ' + st : '') + '">' +
          '<i class="mcal__dot"></i>' +
          '<span class="mcal__time">' + st + '</span>' +
          '<span class="mcal__text">' + U.esc(c.name) + '</span></button>');
      });
      plans.forEach(function (p) {
        var ms = p.milestones.filter(function (m) { return m.date === key && !m.done; });
        if (!ms.length && p.start && U.dateKey(U.parseDateTime(p.start)) === key) {
          items.push('<button type="button" class="mcal__item mcal__item--plan" data-open-plan="' + U.esc(p.id) +
            '" title="' + U.esc(p.title) + '">' +
            '<i class="mcal__dot"></i>' +
            '<span class="mcal__text">' + U.esc(p.title) + '</span></button>');
        } else {
          ms.forEach(function (m) {
            items.push('<button type="button" class="mcal__item mcal__item--ms" data-open-plan="' + U.esc(p.id) +
              '" title="' + U.esc(m.title) + '（' + U.esc(p.title) + '）">' +
              '<i class="mcal__dot"></i>' +
              '<span class="mcal__text">' + U.esc(m.title) + '</span></button>');
          });
        }
      });
      tasks.forEach(function (t) {
        var d = U.parseDateTime(t.due);
        items.push('<button type="button" class="mcal__item mcal__item--task' + (t.done ? ' is-done' : '') +
          '" data-open-task="' + U.esc(t.id) + '" title="' + U.esc(t.title) + '">' +
          '<i class="mcal__dot"></i>' +
          '<span class="mcal__time">' + (d ? U.fmtHM(d) : '') + '</span>' +
          '<span class="mcal__text">' + U.esc(t.title) + '</span></button>');
      });

      var MAX = 3;
      var shown = items.slice(0, MAX).join('');
      var more = items.length > MAX
        ? '<button type="button" class="mcal__more" data-more="' + key + '">还有 ' + (items.length - MAX) + ' 项</button>'
        : '';

      cells += '<div class="mcal__cell' + (otherMonth ? ' is-out' : '') + (isToday ? ' is-today' : '') +
        (isWeekend ? ' is-weekend' : '') + '" data-date="' + key + '">' +
        '<div class="mcal__top"><span class="mcal__d">' + date.getDate() + '</span>' +
        (isMonday && inSemester ? '<span class="mcal__wk">W' + weekNo + '</span>' : '') + '</div>' +
        '<div class="mcal__items">' + shown + more + '</div></div>';
    }

    host.querySelector('.planner__body').innerHTML =
      legend +
      '<div class="mcal"><div class="mcal__head">' + head + '</div>' +
      '<div class="mcal__grid">' + cells + '</div></div>';

    var body = host.querySelector('.planner__body');
    body.addEventListener('click', function (e) {
      var c = e.target.closest('[data-open-course]');
      if (c) { e.stopPropagation(); Courses.openEditor(Store.courseById(c.dataset.openCourse)); return; }
      var p = e.target.closest('[data-open-plan]');
      if (p) { e.stopPropagation(); openPlanEditor(Store.planById(p.dataset.openPlan)); return; }
      var t = e.target.closest('[data-open-task]');
      if (t) { e.stopPropagation(); Tasks.openEditor(Store.taskById(t.dataset.openTask)); return; }
      var cell = e.target.closest('.mcal__cell');
      if (cell) openDay(U.parseDateTime(cell.dataset.date));
    });
  }

  /* ---------- 周视图（规划） ---------- */

  function renderWeek() {
    var a = anchorDate();
    var mon = U.startOfWeek(a);
    var s = Store.settings();
    var todayKey = U.dateKey(U.today());
    var weekNo = U.weekOf(mon, s.semesterStart, s.totalWeeks, false);

    host.querySelector('.planner__title').innerHTML =
      '<b>' + U.fmtMD(mon) + ' — ' + U.fmtMD(U.addDays(mon, 6)) + '</b>' +
      '<span class="planner__meta">第 ' + weekNo + ' / ' + s.totalWeeks + ' 周</span>';

    var cols = '';
    for (var i = 0; i < 7; i++) {
      var date = U.addDays(mon, i);
      var key = U.dateKey(date);
      var isToday = key === todayKey;
      var courses = Store.coursesOn(date);
      var tasks = tasksDueOn(date);
      var plans = plansOn(date);
      var now = new Date();

      var courseHTML = courses.map(function (c) {
        var r = Store.courseTimeRange(c, date);
        var st = now > r.end ? 'past' : (now >= r.start ? 'now' : '');
        return '<button type="button" class="wcard__course ' + st + '" data-open-course="' + U.esc(c.id) + '" style="--c:' + c.color + '">' +
          '<span class="wcard__time">' + U.fmtHM(r.start) + '-' + U.fmtHM(r.end) + '</span>' +
          '<span class="wcard__cname">' + U.esc(c.name) + '</span>' +
          (c.location ? '<span class="wcard__loc">' + U.esc(c.location) + '</span>' : '') +
          '</button>';
      }).join('') || '<div class="wcard__none dim">无课</div>';

      var taskHTML = tasks.map(function (t) {
        var cd = U.countdown(t.due, now);
        return '<button type="button" class="wcard__task' + (t.done ? ' is-done' : '') + '" data-open-task="' + U.esc(t.id) + '">' +
          '<span class="wcard__tt">' + U.esc(t.title) + '</span>' +
          '<span class="badge badge--' + cd.level + '">' + U.fmtHM(U.parseDateTime(t.due)) + '</span></button>';
      }).join('');

      var msHTML = '';
      plans.forEach(function (p) {
        p.milestones.filter(function (m) { return m.date === key; }).forEach(function (m) {
          msHTML += '<button type="button" class="wcard__ms' + (m.done ? ' is-done' : '') + '" data-open-plan="' + U.esc(p.id) + '" style="--c:' + p.color + '">' +
            '<span>' + (m.done ? '✓' : '◈') + '</span>' + U.esc(m.title) + '</button>';
        });
      });

      cols += '<div class="wcard' + (isToday ? ' is-today' : '') + '" data-date="' + key + '">' +
        '<header class="wcard__head"><b>' + U.DAY_NAMES[i] + '</b><span>' +
        (date.getMonth() + 1) + '/' + date.getDate() + '</span>' +
        (isToday ? '<em>今天</em>' : '') + '</header>' +
        '<div class="wcard__section">' + courseHTML + '</div>' +
        (taskHTML ? '<div class="wcard__section wcard__section--task"><h4>待办</h4>' + taskHTML + '</div>' : '') +
        (msHTML ? '<div class="wcard__section wcard__section--ms"><h4>里程碑</h4>' + msHTML + '</div>' : '') +
        '</div>';
    }

    host.querySelector('.planner__body').innerHTML = '<div class="wcards-wrap"><div class="wcards">' + cols + '</div></div>';

    var body = host.querySelector('.planner__body');
    body.addEventListener('click', function (e) {
      var c = e.target.closest('[data-open-course]');
      if (c) { Courses.openEditor(Store.courseById(c.dataset.openCourse)); return; }
      var p = e.target.closest('[data-open-plan]');
      if (p) { openPlanEditor(Store.planById(p.dataset.openPlan)); return; }
      var t = e.target.closest('[data-open-task]');
      if (t) { Tasks.openEditor(Store.taskById(t.dataset.openTask)); return; }
    });
  }

  /* ---------- 某天详情 ---------- */

  function openDay(date) {
    var courses = Store.coursesOn(date);
    var tasks = tasksDueOn(date);
    var plans = plansOn(date);
    var s = Store.settings();
    var weekNo = U.weekOf(date, s.semesterStart, s.totalWeeks, false);
    var periods = Store.periods();
    var now = new Date();

    var html = '<div class="daysheet">';
    html += '<div class="daysheet__sub dim">' + U.DAY_NAMES[(date.getDay() + 6) % 7] +
      ' · 第 ' + weekNo + ' 周</div>';

    html += '<h4 class="daysheet__h">课程</h4>';
    if (!courses.length) html += '<div class="dim">无课</div>';
    courses.forEach(function (c) {
      var r = Store.courseTimeRange(c, date);
      html += '<div class="daysheet__row" data-goto-course="' + U.esc(c.id) + '" style="--c:' + c.color + '">' +
        '<span class="daysheet__time">' + U.fmtHM(r.start) + '-' + U.fmtHM(r.end) + '</span>' +
        '<span class="daysheet__main">' + U.esc(c.name) +
        (c.location ? ' <span class="dim">@' + U.esc(c.location) + '</span>' : '') +
        (c.teacher ? ' <span class="dim">· ' + U.esc(c.teacher) + '</span>' : '') + '</span></div>';
    });

    html += '<h4 class="daysheet__h">截止的任务</h4>';
    if (!tasks.length) html += '<div class="dim">无</div>';
    tasks.forEach(function (t) {
      var cd = U.countdown(t.due, now);
      html += '<div class="daysheet__row" data-goto-task="' + U.esc(t.id) + '">' +
        '<span class="daysheet__time">' + U.fmtHM(U.parseDateTime(t.due)) + '</span>' +
        '<span class="daysheet__main' + (t.done ? ' is-done' : '') + '">' + U.esc(t.title) + '</span>' +
        (t.done ? '<span class="badge">已完成</span>' : '<span class="badge badge--' + cd.level + '">' + cd.text + '</span>') +
        '</div>';
    });

    html += '<h4 class="daysheet__h">进行中的计划</h4>';
    if (!plans.length) html += '<div class="dim">无</div>';
    plans.forEach(function (p) {
      var pr = planProgress(p);
      html += '<div class="daysheet__row" data-goto-plan="' + U.esc(p.id) + '" style="--c:' + p.color + '">' +
        '<span class="daysheet__main">' + TYPE_META[p.type].icon + ' ' + U.esc(p.title) + '</span>' +
        '<span class="dim">' + pr.done + '/' + pr.total + '</span></div>';
    });
    html += '</div>';

    var modal = Modal.open({
      title: U.fmtYMD(date) + ' 安排',
      html: html,
      buttons: [
        { label: '添加任务', className: 'btn--ghost', close: false, onClick: function () {
            var d = new Date(date.getTime()); d.setHours(23, 59, 0, 0);
            modal.close(true);
            Tasks.openEditor(null, { due: U.fmtYMD(d) + 'T23:59' });
            return false;
          } },
        { label: '关闭', className: 'btn--primary' }
      ]
    });

    modal.body.addEventListener('click', function (e) {
      var c = e.target.closest('[data-goto-course]');
      if (c) { Courses.openEditor(Store.courseById(c.dataset.gotoCourse)); return; }
      var t = e.target.closest('[data-goto-task]');
      if (t) { Tasks.openEditor(Store.taskById(t.dataset.gotoTask)); return; }
      var p = e.target.closest('[data-goto-plan]');
      if (p) { openPlanEditor(Store.planById(p.dataset.gotoPlan)); }
    });
  }

  /* ---------- 计划列表 ---------- */

  function renderPlans(hostEl) {
    var plans = Store.get().plans.slice().sort(function (a, b) {
      var ae = a.end ? U.parseDateTime(a.end).getTime() : Infinity;
      var be = b.end ? U.parseDateTime(b.end).getTime() : Infinity;
      return ae - be;
    });

    var flatCount = plans.filter(function (p) { return !hasNestedMilestones(p.milestones); }).length;
    var listHTML = plans.length ? plans.map(function (p) {
      var nested = hasNestedMilestones(p.milestones);
      var pr = nested ? treeProgress(p.milestones) : planProgress(p);
      var pct = pr.total ? Math.round(pr.done / pr.total * 100) : 0;
      var remain = planRemainText(p);
      var meta = TYPE_META[p.type] || TYPE_META.other;
      var range = p.start ? (U.fmtMD(U.parseDateTime(p.start)) + (p.end ? ' — ' + U.fmtMD(U.parseDateTime(p.end)) : '')) : '';
      var spanFull = nested || flatCount === 1;
      return '<article class="plan' + (spanFull ? ' plan--tree' : '') + '" data-id="' + U.esc(p.id) + '" style="--c:' + p.color + '">' +
        '<header class="plan__head">' +
        '<div class="plan__head-main">' +
        '<span class="plan__type">' + U.esc(meta.label) + '</span>' +
        '<h4 class="plan__title">' + U.esc(p.title) + '</h4>' +
        '</div>' +
        '<div class="plan__head-side">' +
        (remain ? '<span class="plan__remain' + (/已结束/.test(remain) ? ' is-over' : '') + '">' + U.esc(remain) + '</span>' : '') +
        '<span class="plan__stat">' + (pr.total ? pr.done + '/' + pr.total + ' · ' + pct + '%' : '无里程碑') + '</span>' +
        '<button type="button" class="btn btn--ghost btn--sm plan__edit" data-edit-plan="' + U.esc(p.id) + '" aria-label="编辑计划：' + U.esc(p.title) + '">编辑</button>' +
        '</div></header>' +
        '<div class="plan__bar" aria-hidden="true"><span style="width:' + pct + '%"></span></div>' +
        (range || p.note ? '<div class="plan__sub dim">' +
          (range ? '<span class="plan__range">' + U.esc(range) + '</span>' : '') +
          (p.note ? '<span class="plan__note">' + U.esc(p.note) + '</span>' : '') +
          '</div>' : '') +
        renderPlanTree(p) +
        '</article>';
    }).join('') : '<div class="empty-hint empty-hint--compact">还没有长期计划。把「期末复习」「课程设计」「六级冲刺」这类目标加进来，再拆成里程碑。</div>';

    hostEl.innerHTML =
      '<section class="plans__section">' +
      '<div class="plans__head">' +
      '<div class="plans__titlegroup"><h3>长期计划</h3>' +
      (plans.length ? '<span class="plans__count">' + plans.length + ' 项</span>' : '') +
      '</div>' +
      '<div class="plans__headbtns">' +
      '<button type="button" class="btn btn--ghost btn--sm" data-gx-template>+ 国奖模板</button>' +
      '<button type="button" class="btn btn--primary btn--sm" data-add-plan>+ 新建计划</button>' +
      '</div></div>' +
      '<div class="plans__list">' + listHTML + '</div>' +
      '</section>' +
      '<section class="panel goals-panel">' +
      '<div class="panel__head">' +
      '<div class="goals-panel__headtext"><h3>科目目标</h3>' +
      '<span class="goals-panel__sub dim">按每门课平时/期末权重反推期末最低分</span></div>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-course-goal>+ 科目目标</button>' +
      '</div>' +
      '<div data-goalpanel></div></section>';
  }

  /* ---------- 计划编辑器 ---------- */

  /**
   * 打开计划编辑器。
   * preset 只在新建时生效，用来预填（比如从"考试倒计时"那里点进来，
   * 直接就是「考试」类型、日期定在最近一场考试附近）。
   */
  function openPlanEditor(plan, preset) {
    var isNew = !plan;
    var courses = Store.get().courses;
    var p = plan ? U.clone(plan) : {
      title: '', type: 'goal', courseId: null,
      start: U.fmtYMD(U.today()),
      end: U.fmtYMD(U.addDays(U.today(), 28)),
      color: Store.PALETTE[4], note: '', milestones: []
    };
    if (isNew && preset) {
      Object.keys(preset).forEach(function (k) { p[k] = preset[k]; });
    }

    var courseOptions = [{ value: '', label: '（不关联课程）' }].concat(courses.map(function (c) {
      return { value: c.id, label: c.name };
    }));

    function msRow(m, idx) {
      m = m || { title: '', date: '', done: false };
      var hasKids = Array.isArray(m.children) && m.children.length > 0;
      return '<div class="msrow" data-ms' + (typeof idx === 'number' ? ' data-ms-idx="' + idx + '"' : '') + '>' +
        '<input type="checkbox" class="msrow__done"' + (m.done ? ' checked' : '') + ' aria-label="已完成">' +
        '<input type="text" class="input msrow__title" placeholder="里程碑内容" value="' + U.esc(m.title) + '">' +
        (hasKids ? '<span class="msrow__kids dim">' + m.children.length + ' 项子动作</span>' : '') +
        '<input type="date" class="input msrow__date" value="' + U.esc(m.date || '') + '">' +
        '<button type="button" class="iconbtn msrow__del" aria-label="删除里程碑">✕</button>' +
        '</div>';
    }

    var modal = Modal.open({
      title: isNew ? '新建长期计划' : '编辑长期计划',
      wide: true,
      fields: [
        { name: 'title', label: '计划名称', type: 'text', value: p.title, required: true, wide: true, placeholder: '如 数据结构课程设计 / 期末考试周' },
        { name: 'type', label: '类型', type: 'select', value: p.type, options: Object.keys(TYPE_META).map(function (k) {
            return { value: k, label: TYPE_META[k].icon + ' ' + TYPE_META[k].label };
          }) },
        { name: 'courseId', label: '关联课程', type: 'select', value: p.courseId || '', options: courseOptions },
        { name: 'start', label: '开始日期', type: 'date', value: p.start },
        { name: 'end', label: '结束日期', type: 'date', value: p.end },
        { name: 'color', label: '颜色', type: 'color', value: p.color, wide: true },
        { name: 'note', label: '说明 / 目标', type: 'textarea', value: p.note, rows: 3, wide: true }
      ],
      html: '<div class="mseditor"><div class="mseditor__head"><b>里程碑（拆成可执行的小步）</b>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-add-ms>+ 添加</button></div>' +
        '<div class="mseditor__list" data-mslist>' +
        (p.milestones.length ? p.milestones.map(msRow).join('') : msRow(null)) +
        '</div></div>',
      buttons: [
        !isNew ? {
          label: '删除', className: 'btn--danger-ghost', close: false,
          onClick: function () {
            Modal.confirm({ title: '删除计划', message: '确定删除「' + p.title + '」吗？', okText: '删除', danger: true })
              .then(function (ok) {
                if (!ok) return;
                Store.update(function (st) { st.plans = st.plans.filter(function (x) { return x.id !== p.id; }); }, 'plan:del');
                Toast.show('已删除', 'ok');
                modal.close(true);
              });
            return false;
          }
        } : null,
        { label: '取消', className: 'btn--ghost' },
        {
          label: '保存', className: 'btn--primary', close: false,
          onClick: function (v) {
            if (!String(v.title || '').trim()) { Toast.show('请填写计划名称', 'error'); return false; }
            var milestones = [];
            modal.root.querySelectorAll('[data-ms]').forEach(function (row) {
              var title = row.querySelector('.msrow__title').value.trim();
              if (!title) return;
              var item = {
                title: title,
                date: row.querySelector('.msrow__date').value || '',
                done: row.querySelector('.msrow__done').checked
              };
              var idxAttr = row.getAttribute('data-ms-idx');
              if (idxAttr !== null && p.milestones[+idxAttr] && Array.isArray(p.milestones[+idxAttr].children) && p.milestones[+idxAttr].children.length) {
                item.children = U.clone(p.milestones[+idxAttr].children);
              }
              milestones.push(item);
            });
            var rec = {
              id: p.id, title: String(v.title).trim(), type: v.type,
              courseId: v.courseId || null, start: v.start, end: v.end,
              color: v.color || Store.PALETTE[4], note: String(v.note || ''),
              milestones: milestones
            };
            if (rec.start && rec.end && U.parseDateTime(rec.end) < U.parseDateTime(rec.start)) {
              Toast.show('结束日期早于开始日期，请检查', 'error');
              return false;
            }
            if (isNew) {
              Store.update(function (st) { st.plans.push(Store.normalize({ plans: [rec] }).plans[0]); }, 'plan:add');
              Toast.show('计划已创建', 'ok');
            } else {
              Store.update(function (st) {
                for (var i = 0; i < st.plans.length; i++) {
                  if (st.plans[i].id === p.id) { st.plans[i] = Store.normalize({ plans: [rec] }).plans[0]; break; }
                }
              }, 'plan:edit');
              Toast.show('已保存', 'ok');
            }
            modal.close(true);
            return false;
          }
        }
      ].filter(Boolean)
    });

    var list = modal.root.querySelector('[data-mslist]');
    modal.root.querySelector('[data-add-ms]').addEventListener('click', function () {
      var div = document.createElement('div');
      div.innerHTML = msRow(null);
      list.appendChild(div.firstChild);
    });
    list.addEventListener('click', function (e) {
      var del = e.target.closest('.msrow__del');
      if (del) {
        var row = del.closest('[data-ms]');
        if (list.querySelectorAll('[data-ms]').length > 1) row.remove();
        else {
          row.querySelector('.msrow__title').value = '';
          row.querySelector('.msrow__date').value = '';
          row.querySelector('.msrow__done').checked = false;
        }
      }
    });
  }

  /* ---------- 周报（设置页里的概览用） ---------- */

  function weekSummary(weekNo) {
    var s = Store.settings();
    var mon = U.mondayOfWeek(weekNo, s.semesterStart);
    var classCount = 0, hours = 0;
    for (var i = 0; i < 7; i++) {
      var date = U.addDays(mon, i);
      Store.coursesOn(date).forEach(function (c) {
        classCount++;
        /* 走 courseTimeRange，不自己按下标取作息：
           用户在设置里删过几节之后，课程的节次可能超出作息数组长度，
           直接 periods[n-1] 会拿到 undefined → 读 .start 就崩。
           而今日页的「本周概览」会调用这里 → 整页打不开。 */
        var r = Store.courseTimeRange(c, date);
        hours += Math.max(0, (r.end - r.start) / 3600000);
      });
    }
    var due = 0;
    Store.get().tasks.forEach(function (t) {
      if (!t.due || t.done) return;
      var d = U.parseDateTime(t.due);
      if (d >= mon && d < U.addDays(mon, 7)) due++;
    });
    return { classCount: classCount, hours: Math.round(hours * 10) / 10, due: due, mon: mon };
  }

  /**
   * 接下来要考的试（type='exam' 的计划）。
   * 考试就用「计划」的数据结构存，不另建一套模型：type 已经是 exam，
   * 有日期、有说明（可写考场/时间段）、能关联课程，够用了。
   */
  function upcomingExams(limit) {
    var today = U.fmtYMD(U.today());
    return Store.get().plans
      .filter(function (p) { return p.type === 'exam' && p.start && p.start >= today; })
      .sort(function (a, b) { return a.start < b.start ? -1 : (a.start > b.start ? 1 : 0); })
      .slice(0, limit || 3);
  }

  return {
    render: render,
    state: state,
    weekSummary: weekSummary,
    treeProgress: treeProgress,
    needFinal: needFinal,
    openCourseGoal: openCourseGoal,
    makeTemplatePlan: makeTemplatePlan,
    courseGoalTree: courseGoalTree,
    syncTree: syncTree,
    setNodeDone: setNodeDone,
    treeHTML: treeHTML,
    gongxueTemplate: gongxueTemplate,
    openPlanEditor: openPlanEditor,
    planProgress: planProgress,
    tasksDueOn: tasksDueOn,
    plansOn: plansOn,
    upcomingExams: upcomingExams,
    TYPE_META: TYPE_META
  };
})();
