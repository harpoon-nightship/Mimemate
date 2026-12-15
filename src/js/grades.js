/* ==========================================================================
 * TimeMate · grades.js
 * 成绩与绩点（独立页面，导航第 5 项）
 *
 * 为什么要有这一页：课表管"什么时候上课"、任务管"什么时候交"、规划管"要什么结果"，
 * 但"我这学期到底考成什么样"没有地方放。学生最常用的两个数是：
 *   ① 加权平均分（按学分加权，奖学金/评优都看它）
 *   ② 绩点 GPA（4.0 制，和出国/保研相关）
 * 这两个数都不用自己算 —— 填学分和分数就够了。
 *
 * 三个刻意的设计：
 *   · **一门课一条，按课程名去重**（同一门课在课表里可能是好几条记录，不能按 id 找课次）
 *   · **没出分 = null，不是 0**。0 分和"还没考"在加权里含义完全不同，混起来平均分直接错
 *   · **反向推演**：知道已出分的课，就能算出"剩下的课平均要考多少才能到目标"。
 *     这是学生真正会问的问题，而且只有本机能算 —— 没有服务器、不联网。
 *
 * 学分为什么要手填：教务导出的课表里没有学分字段（数据层的课程模型里也没有），
 * 而加权平均必须按学分算。所以第一次录入时填一次，之后一直用。
 *
 * 数据：state.grades = [{ id, name, credit, score, level, note, at }]
 * 随备份一起导出/导入（Store.normalize 里已列全字段，不会漏）。
 * ========================================================================== */
var Grades = (function () {
  'use strict';

  /**
   * 五级制 → 百分制中值。
   * 各校规定不同（有的把"优"算 90，有的算 95），这里取常见中值，并在页面上
   * **把这个换算写明**、允许用户改用百分制分数覆盖 —— 不让人被一个黑箱数字误导。
   */
  var LEVEL_SCORE = { '优': 95, '良': 85, '中': 75, '及格': 65, '不及格': 50 };

  /**
   * 4.0 分段表（多数国内高校的常见换算）。
   * 表是数据不是逻辑：要改换算规则只改这张表，gpaOf() 不用动。
   * 界面上会展开成一张对照表 —— 用户能一眼看出自己学校的规定差在哪。
   */
  var GPA_TABLE = [
    { min: 90, gp: 4.0, label: '90-100' },
    { min: 85, gp: 3.7, label: '85-89' },
    { min: 82, gp: 3.3, label: '82-84' },
    { min: 78, gp: 3.0, label: '78-81' },
    { min: 75, gp: 2.7, label: '75-77' },
    { min: 72, gp: 2.3, label: '72-74' },
    { min: 68, gp: 2.0, label: '68-71' },
    { min: 64, gp: 1.5, label: '64-67' },
    { min: 60, gp: 1.0, label: '60-63' },
    { min: 0, gp: 0, label: '60 以下' }
  ];

  function r1(v) { return Math.round(v * 10) / 10; }
  function r2(v) { return Math.round(v * 100) / 100; }
  function r3(v) { return Math.round(v * 1000) / 1000; }

  /** 分数 → 绩点 */
  function gpaOf(score) {
    var s = Number(score);
    if (!isFinite(s)) return 0;
    for (var i = 0; i < GPA_TABLE.length; i++) {
      if (s >= GPA_TABLE[i].min) return GPA_TABLE[i].gp;
    }
    return 0;
  }

  /**
   * 这门课按多少分算：百分制分数优先；没有分数才用等级折算。
   * 返回 null = 还没出分（不参与加权，也不当成 0）。
   */
  function effScore(g) {
    if (!g) return null;
    var s = g.score;
    if (s !== null && s !== undefined && s !== '' && isFinite(Number(s))) {
      return U.clamp(Number(s), 0, 100);
    }
    if (g.level && LEVEL_SCORE[g.level] != null) return LEVEL_SCORE[g.level];
    return null;
  }

  /** 课程名比较用的键：去空格、统一大小写（全角空格也去） */
  function normName(s) {
    return String(s == null ? '' : s).replace(/[\s\u3000]+/g, '').toLowerCase();
  }

  /**
   * 汇总。全部按**学分加权**；没有学分的条目单列出来，不偷偷算进去。
   *
   * 为什么把 noCreditScored 单独计数：学分填 0 时这门课对加权没有任何影响，
   * 用户会以为"我填了成绩就算进去了"，实际结果偏低 —— 必须提示。
   */
  function summary(list) {
    var arr = list || Store.grades();
    var out = {
      count: arr.length,
      credits: 0,          // 全部学分（含还没出分的）
      scoredCredits: 0,    // 已出分的学分（加权分母）
      pendingCredits: 0,   // 还没出分的学分
      pendingCount: 0,
      noCreditScored: 0,   // 已出分但没填学分（进不了加权）
      weightedSum: 0,      // Σ 分数×学分
      gpSum: 0,            // Σ 绩点×学分
      avg: 0,
      gpa: 0,
      best: null,
      worst: null
    };
    arr.forEach(function (g) {
      var c = Number(g.credit) || 0;
      var s = effScore(g);
      out.credits += c;
      if (s === null) { out.pendingCount++; out.pendingCredits += c; return; }
      if (c <= 0) { out.noCreditScored++; return; }
      out.scoredCredits += c;
      out.weightedSum += s * c;
      out.gpSum += gpaOf(s) * c;
      if (!out.best || s > out.best.score) out.best = { name: g.name, score: s };
      if (!out.worst || s < out.worst.score) out.worst = { name: g.name, score: s };
    });
    out.credits = r1(out.credits);
    out.scoredCredits = r1(out.scoredCredits);
    out.pendingCredits = r1(out.pendingCredits);
    out.avg = out.scoredCredits ? r2(out.weightedSum / out.scoredCredits) : 0;
    out.gpa = out.scoredCredits ? r3(out.gpSum / out.scoredCredits) : 0;
    return out;
  }

  /**
   * 反向推演：剩下的课平均要考多少分，才能让**加权平均**达到目标。
   *
   * 原理只有一行算术：目标分是"按全部学分加权"的平均，所以
   *   T × (已出分学分 + 未出分学分) = Σ(已出分 分数×学分) + 剩余学分 × x
   * 解出 x。GPA 不做反解 —— 它是分段表，非线性，反解出来的数会骗人；
   * 界面上如果要看 GPA，就给"全部考满能到多少"这种确定的上界。
   */
  function needScore(list, target) {
    var sum = summary(list);
    var T = Number(target);
    if (!isFinite(T) || T <= 0) T = 0;

    var cDone = sum.scoredCredits;
    var cRem = sum.pendingCredits;
    var out = {
      target: r1(T),
      doneCredits: cDone,
      remainingCredits: cRem,
      remainingCount: sum.pendingCount,
      required: null,
      possible: false,
      alreadyMet: false,
      maxAvg: null,       // 剩下全考 100 能到的分数（上界）
      minAvg: null        // 剩下全考 0 会掉到的分数（下界）
    };

    if (cRem <= 0) return out;                 // 没有未出分的课，无从推演

    var total = cDone + cRem;
    var need = (T * total - sum.weightedSum) / cRem;
    out.required = r1(need);
    out.possible = need <= 100 && need >= 0;
    out.alreadyMet = need <= 0;
    out.maxAvg = r2((sum.weightedSum + 100 * cRem) / total);
    out.minAvg = r2(sum.weightedSum / total);
    return out;
  }

  /** 课表里有、成绩表里还没有的课程名（去重，保持课表顺序）—— 零重复录入用 */
  function missingFromCourses() {
    var have = {};
    Store.grades().forEach(function (g) { have[normName(g.name)] = true; });
    var seen = {};
    var out = [];
    Store.get().courses.forEach(function (c) {
      var name = String(c.name || '').trim();
      var k = normName(name);
      if (!name || have[k] || seen[k]) return;
      seen[k] = true;
      out.push(name);
    });
    return out;
  }

  /**
   * 把课表里的课一次性加进成绩表（学分留空，等用户填）。
   * 不自动猜学分：猜错了加权平均就是错的，而错的数字比没有数字更坏。
   */
  function addFromCourses() {
    var names = missingFromCourses();
    if (!names.length) return 0;
    Store.update(function (s) {
      if (!s.grades) s.grades = [];
      names.forEach(function (n) {
        s.grades.push(Store.normalize({ grades: [{ name: n, credit: 0 }] }).grades[0]);
      });
    }, 'grade:bulk');
    return names.length;
  }

  function setTarget(v) {
    var t = U.clamp(Number(v) || 0, 0, 100);
    Store.update(function (s) { s.settings.targetAvg = t; }, 'grade:target');
    return t;
  }

  /* ---------- 渲染 ---------- */

  function esc(s) { return U.esc(String(s == null ? '' : s)); }

  function scoreText(g) {
    var s = effScore(g);
    if (s === null) return { text: '未出分', gp: null, level: g.level || '' };
    /* 等级制：显示"85（良）"这种，让人知道这个 85 是折算来的，不是真考了 85 */
    var base = (g.score === null || g.score === undefined || g.score === '') ? String(s) : String(g.score);
    return {
      text: base + (g.level ? '（' + g.level + '）' : ''),
      gp: gpaOf(s),
      level: g.level || ''
    };
  }

  function summaryPanel(s) {
    var h = '<section class="panel"><div class="panel__head"><h3>总览</h3>' +
      '<span class="dim">按学分加权</span></div>';

    if (!s.count) {
      return h + '<div class="empty-hint">还没有任何成绩。上面点「+ 添加成绩」，' +
        '或者直接从课表把课程名带过来（学分和分数再填）。</div></section>';
    }

    if (s.scoredCredits) {
      h += '<div class="gbig">' +
        '<div class="gbig__cell"><b>' + s.avg.toFixed(2) + '</b><span>加权平均分</span></div>' +
        '<div class="gbig__cell"><b>' + s.gpa.toFixed(2) + '</b><span>GPA（4.0 制）</span></div>' +
        '</div>' +
        '<div class="statgrid statgrid--4">' +
        '<div class="stat"><b>' + s.scoredCredits + '</b><span>学分</span><em>已出分</em></div>' +
        '<div class="stat"><b>' + s.pendingCredits + '</b><span>学分</span><em>还没出分</em></div>' +
        '<div class="stat"><b>' + s.count + '</b><span>门</span><em>共录入</em></div>' +
        '<div class="stat"><b>' + (s.pendingCount ? s.pendingCount : '—') + '</b><span>门</span><em>待出分</em></div>' +
        '</div>';
    } else {
      h += '<div class="empty-hint">已经录了 ' + s.count + ' 门，但还没有「已出分且填了学分」的课，' +
        '所以算不出加权平均。期末出分后回来填一下就好。</div>';
    }

    /* 两个必须说清的口径问题，否则数字看着对、其实不对 */
    if (s.noCreditScored) {
      h += '<div class="notice notice--warn">有 <b>' + s.noCreditScored + '</b> 门已经填了成绩、' +
        '但学分是 0 —— 它们<b>没有算进</b>上面的加权平均。把学分补上，数字才准。</div>';
    }
    if (s.scoredCredits && s.pendingCredits) {
      h += '<div class="notice notice--tip">加权的分母是<b>已出分的 ' + s.scoredCredits +
        ' 学分</b>；还有 ' + s.pendingCredits + ' 学分没出分，出分后这个数会变。</div>';
    }
    if (s.best && s.worst && s.best.name !== s.worst.name) {
      h += '<p class="dim gfoot">最高 <b>' + esc(s.best.name) + '</b> ' + esc(String(s.best.score)) +
        ' 分 · 最低 <b>' + esc(s.worst.name) + '</b> ' + esc(String(s.worst.score)) + ' 分</p>';
    }
    return h + '</section>';
  }

  function goalPanel(s) {
    var target = Number(Store.settings().targetAvg);
    if (!isFinite(target)) target = 85;
    var n = needScore(null, target);
    var msg;

    if (!s.count) {
      msg = '<p class="dim">先录入成绩，这里就能算出「剩下的课要考多少」。</p>';
    } else if (!s.scoredCredits && !n.remainingCredits) {
      msg = '<p class="dim">先把各门课的学分补上，这里就能推演目标分。</p>';
    } else if (!n.remainingCredits) {
      msg = '<p class="gneed__big">全部 ' + n.doneCredits + ' 学分都已出分，' +
        '加权平均 <b>' + r2(s.weightedSum / (s.scoredCredits || 1)).toFixed(2) + '</b>。</p>';
    } else if (n.required === null) {
      msg = '<p class="dim">还有课程没填学分，先补上学分才能推演。</p>';
    } else if (n.required > 100) {
      msg = '<p class="gneed__big">已经<b>不可能</b>到了</p>' +
        '<p class="dim">剩下 ' + n.remainingCount + ' 门（' + n.remainingCredits + ' 学分）' +
        '就算全部考 100 分，加权平均也只有 <b>' + n.maxAvg.toFixed(2) + '</b>。' +
        '把目标调到这个数以下，或者下学期再补。</p>';
    } else if (n.required <= 0) {
      msg = '<p class="gneed__big">已经<b>稳了</b></p>' +
        '<p class="dim">剩下 ' + n.remainingCount + ' 门（' + n.remainingCredits + ' 学分）' +
        '只要都在 <b>0</b> 分以上，加权平均就不会低于 ' + n.target.toFixed(1) + '。' +
        '现在的下限是 <b>' + n.minAvg.toFixed(2) + '</b>。</p>';
    } else {
      msg = '<p class="gneed__big">接下来平均要考 <b>' + n.required.toFixed(1) + '</b> 分</p>' +
        '<p class="dim">剩下 ' + n.remainingCount + ' 门、共 ' + n.remainingCredits + ' 学分；' +
        '已出分 ' + n.doneCredits + ' 学分。' +
        '（剩下全考 100 能到 ' + n.maxAvg.toFixed(2) + '，全考 0 会掉到 ' + n.minAvg.toFixed(2) + '）</p>';
    }

    return '<section class="panel"><div class="panel__head"><h3>还差多少分</h3>' +
      '<span class="dim">反推，不是猜</span></div>' +
      '<label class="field field--inline"><span class="field__label">目标加权平均</span>' +
      '<input class="input input--inline" type="number" min="0" max="100" step="0.5" ' +
      'data-grade-target value="' + esc(target) + '"><span class="dim">分</span></label>' +
      msg + '</section>';
  }

  function rowsPanel(s) {
    var list = Store.grades();
    var missing = missingFromCourses();
    var h = '<section class="panel"><div class="panel__head"><h3>各门课</h3>' +
      '<span class="panel__headbtns">' +
      (missing.length ? '<button type="button" class="btn btn--ghost btn--sm" data-grade-pull>' +
        '从课表补齐 ' + missing.length + ' 门</button>' : '') +
      '<button type="button" class="btn btn--primary btn--sm" data-grade-add>+ 添加成绩</button>' +
      '</span></div>';

    if (!list.length) {
      return h + '<div class="empty-hint">还没有成绩。' +
        (missing.length ? '点上面「从课表补齐」把 ' + missing.length + ' 门课的名字带过来，' : '') +
        '再填学分和分数。</div></section>';
    }

    h += '<div class="glist">' + list.map(function (g) {
      var st = scoreText(g);
      var sc = effScore(g);
      var tier = sc === null ? ' is-pending' : (sc >= 90 ? ' is-high' : (sc >= 80 ? ' is-mid' : (sc < 60 ? ' is-low' : '')));
      return '<div class="grow">' +
        '<div class="grow__main">' +
        '<b class="grow__name">' + esc(g.name) + '</b>' +
        '<span class="grow__meta">' + (g.credit ? esc(String(g.credit)) + ' 学分' : '学分未填') + '</span>' +
        '</div>' +
        '<div class="grow__score' + tier + '">' +
        '<b>' + esc(st.text) + '</b>' +
        (st.gp === null ? '' : '<em>' + st.gp.toFixed(1) + '</em>') +
        '</div>' +
        '<div class="grow__acts">' +
        '<button type="button" class="btn btn--ghost btn--sm" data-grade-edit="' + esc(g.id) + '">改</button>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-grade-del="' + esc(g.id) + '">删</button>' +
        '</div></div>';
    }).join('') + '</div>';

    return h + '<p class="dim gfoot">点「改」填分数或补学分。一门课一条，' +
      '课程名相同的会合并成一条。</p></section>';
  }

  /** 换算规则（折叠）：让人能自己核对每个数字是怎么来的 */
  function rulesPanel() {
    var rows = GPA_TABLE.map(function (t) {
      return '<tr><td>' + esc(t.label) + '</td><td>' + t.gp.toFixed(1) + '</td></tr>';
    }).join('');
    var levels = Store.GRADE_LEVELS.map(function (l) {
      return esc(l) + ' = ' + LEVEL_SCORE[l] + ' 分';
    }).join(' · ');

    return '<details class="panel grules"><summary><h3>怎么算的</h3>' +
      '<span class="dim">两步：先按学分加权求平均分，再按分段表换成绩点</span></summary>' +
      '<p class="grules__p"><b>加权平均分</b> = Σ(分数 × 学分) ÷ Σ学分，只算已经出分的课。</p>' +
      '<p class="grules__p"><b>GPA</b> = Σ(单科绩点 × 学分) ÷ Σ学分，单科绩点按下面这张表换算：</p>' +
      '<table class="grules__table"><thead><tr><th>分数</th><th>绩点</th></tr></thead>' +
      '<tbody>' + rows + '</tbody></table>' +
      '<p class="grules__p dim">五级制课程没有百分制分数时按中值折算：' + levels + '。</p>' +
      '<p class="grules__p dim">各校规定不同（有的学校 90 分以上算 5.0 制、有的「优」算 90 分）。' +
      '这里的换算只求一个自己能对上账的参考值 —— 保研、出国、评奖学金请以教务系统的正式成绩单为准。</p>' +
      '</details>';
  }

  function renderPage(host) {
    var s = summary(null);
    host.innerHTML = '<div class="gradepage">' +
      '<div class="grades-top">' + summaryPanel(s) + goalPanel(s) + '</div>' +
      rowsPanel(s) +
      rulesPanel() +
      '</div>';
    bind(host);
  }

  /* ---------- 编辑 ---------- */

  function openEditor(g) {
    var isNew = !g;
    var draft = g || { name: '', credit: '', score: null, level: '', note: '' };
    Modal.open({
      title: isNew ? '添加成绩' : '编辑成绩',
      fields: [
        {
          name: 'name', label: '课程名称', value: draft.name, required: true,
          placeholder: '和课表里保持一致（同名的会合并）'
        },
        {
          name: 'credit', label: '学分', type: 'number', min: 0, max: 30, step: 0.5,
          value: draft.credit || '', hint: '课表里没有学分，填一次就好。加权平均按它算'
        },
        {
          name: 'score', label: '百分制成绩', type: 'number', min: 0, max: 100, step: 0.5,
          value: (draft.score === null || draft.score === undefined) ? '' : draft.score,
          hint: '还没出分就留空（留空不算 0 分）；出分后再回来填'
        },
        {
          name: 'level', label: '或按等级记', type: 'select', value: draft.level || '',
          options: [{ value: '', label: '（不用）' }].concat(Store.GRADE_LEVELS.map(function (l) {
            return { value: l, label: l + '（按 ' + LEVEL_SCORE[l] + ' 分计）' };
          })),
          hint: '五级制课程用这个；两样都填时以分数为准'
        },
        {
          name: 'note', label: '备注', value: draft.note || '', placeholder: '可选'
        }
      ],
      buttons: [
        { label: '取消', className: 'btn--ghost' },
        {
          label: '保存', className: 'btn--primary',
          onClick: function (v) {
            var name = String(v.name || '').trim();
            if (!name) { Toast.show('请填课程名称', 'warn'); return false; }
            var score = String(v.score === undefined ? '' : v.score).trim();
            if (score !== '' && !(Number(score) >= 0 && Number(score) <= 100)) {
              Toast.show('成绩要在 0~100 之间', 'warn'); return false;
            }
            try {
              Store.saveGrade({
                id: isNew ? undefined : g.id,
                name: name,
                credit: v.credit,
                score: score,
                level: v.level,
                note: v.note
              });
              Toast.show(isNew ? '已添加：' + name : '已保存：' + name, 'ok');
            } catch (e) {
              Toast.show(e.message || '保存失败', 'error');
              return false;
            }
            return true;
          }
        }
      ]
    });
  }

  function removeGrade(id) {
    var g = Store.gradeById(id);
    if (!g) return;
    Modal.confirm({
      title: '删除成绩',
      message: '删除「' + g.name + '」这条成绩？',
      detail: '只删成绩，课表里的课不受影响。',
      okText: '删除', danger: true
    }).then(function (yes) {
      if (!yes) return;
      Store.removeGrade(id);
      Toast.show('已删除', 'ok');
    });
  }

  function bind(host) {
    // onclick/onchange 赋值而不是 addEventListener：页面会反复重渲染，避免监听器叠加
    host.onclick = function (e) {
      if (e.target.closest('[data-grade-add]')) { openEditor(null); return; }
      var ed = e.target.closest('[data-grade-edit]');
      if (ed) { openEditor(Store.gradeById(ed.dataset.gradeEdit)); return; }
      var del = e.target.closest('[data-grade-del]');
      if (del) { removeGrade(del.dataset.gradeDel); return; }
      if (e.target.closest('[data-grade-pull]')) {
        var n = addFromCourses();
        Toast.show(n ? '从课表加了 ' + n + ' 门，下一步填学分' : '课表里的课都已经在成绩表里了',
          n ? 'ok' : 'info');
      }
    };

    /* 目标分用 change（不是 input）：每敲一个数字就重渲染会把焦点弄丢 */
    host.onchange = function (e) {
      var t = e.target.closest('[data-grade-target]');
      if (!t) return;
      var v = setTarget(t.value);
      Toast.show('目标改成 ' + v + ' 分', 'info');
    };
  }

  return {
    LEVEL_SCORE: LEVEL_SCORE,
    GPA_TABLE: GPA_TABLE,
    gpaOf: gpaOf,
    effScore: effScore,
    normName: normName,
    summary: summary,
    needScore: needScore,
    missingFromCourses: missingFromCourses,
    addFromCourses: addFromCourses,
    setTarget: setTarget,
    openEditor: openEditor,
    removeGrade: removeGrade,
    renderPage: renderPage
  };
})();
