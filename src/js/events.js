/* ==========================================================================
 * TimeMate · events.js
 * 活动：讲座 / 社团例会 / 临时开会 / 兼职……**时间不一定落在"第几节"上**
 *
 * 为什么要有这一类（用户的反馈）：
 *   课表是按节次排的（第 1-2 节…），可活动经常是"19:30 开始""20:00 到 21:30"，
 *   跟节次对不上。硬塞进节次格只能四舍五入，等于把时间记错。
 *   所以活动存**真实起止时间**，只分两种：
 *     · 单次（once）：认日期
 *     · 每周（weekly）：认星期 + 周次（和课程同一套周次写法，支持单双周）
 *
 * 显示在三个地方：
 *   ① 今日页：并进"今天的课"时间轴，按真实时间排序（几点的活动夹在两节课之间）
 *   ② 课表页：能对上节次的活动会进格子（虚线样式），对不上的列在"作息之外"
 *   ③ 总结页的事实行：那天几个活动
 * ========================================================================== */
var Events = (function () {
  'use strict';

  function list() { return Store.events(); }
  function byId(id) { return Store.eventById(id); }

  /** 某天是第几周（和 Store.currentWeek 用同一套算法） */
  function weekOf(date) {
    var s = Store.settings();
    return U.weekOf(date || U.today(), s.semesterStart, s.totalWeeks, false);
  }

  /** 这条活动在星期几（1=周一…7=周日）。老数据只有 day，新数据用 days 数组。 */
  function daysOf(e) {
    if (e && Array.isArray(e.days) && e.days.length) return e.days;
    return (e && e.day) ? [e.day] : [];
  }

  /** 某一天的活动（单次命中日期 + 每周命中任一个星期与周次），按开始时间排序 */
  function on(date) {
    var d = date || U.today();
    var k = U.fmtYMD(d);
    var dow = ((d.getDay() + 6) % 7) + 1;
    var wk = weekOf(d);
    return list().filter(function (e) {
      if (e.kind !== 'weekly') return e.date === k;
      if (daysOf(e).indexOf(dow) < 0) return false;
      return U.parseWeeks(e.weekExpr, Store.settings().totalWeeks).indexOf(wk) >= 0;
    }).sort(function (a, b) { return U.timeToMin(a.start) - U.timeToMin(b.start); });
  }

  /** 一段时间内的活动（给周课表用）：给定这一周的周一 */
  function inWeek(monday) {
    var out = [];
    for (var i = 0; i < 7; i++) {
      var d = U.addDays(monday, i);
      on(d).forEach(function (e) { out.push({ event: e, date: d }); });
    }
    return out;
  }

  /**
   * 活动落在课表哪几节：取与它时间重叠的节次范围。
   * 返回 null = 完全在作息之外（比如 22:00 之后、或早上 7 点前），
   * 那就不能画进格子，界面要老实列出来而不是硬塞。
   */
  function periodRange(e) {
    var periods = Store.periods();
    var s = U.timeToMin(e.start), en = U.timeToMin(e.end);
    if (!(en > s)) en = s + 60;                    // 结束时间写反/相等 → 按一小时算
    var first = null, last = null;
    periods.forEach(function (p, i) {
      var ps = U.timeToMin(p.start), pe = U.timeToMin(p.end);
      if (pe <= s || ps >= en) return;             // 不重叠
      if (first === null) first = i + 1;
      last = i + 1;
    });
    if (first === null) return null;
    return { startPeriod: first, span: last - first + 1 };
  }

  /** "19:30-21:00" */
  function timeText(e) { return e.start + '-' + e.end; }

  function openEditor(ev, preset) {
    var isNew = !ev;
    var e = ev ? U.clone(ev) : {
      title: '', kind: 'once', date: U.fmtYMD(U.today()), day: 1, days: [1], weekExpr: '1-16',
      start: '19:30', end: '21:00', location: '', note: '', color: Store.PALETTE[2]
    };
    if (preset) {
      Object.keys(preset).forEach(function (k) { if (preset[k] !== undefined) e[k] = preset[k]; });
    }

    var fields = [
      { name: 'title', label: '活动名称', type: 'text', value: e.title, wide: true,
        placeholder: '如 机器人协会例会 / 讲座：AI 与就业' },
      { name: 'kind', label: '什么时候', type: 'select', value: e.kind === 'weekly' ? 'weekly' : 'once',
        options: [
          { value: 'once', label: '只这一次（选日期）' },
          { value: 'weekly', label: '每周固定（选星期 + 周次）' }
        ] },
      { name: 'date', label: '日期', type: 'date', value: e.date || '' },
      { name: 'days', label: '星期（每周固定时用，可多选）', type: 'days', wide: true,
        value: (e.days && e.days.length ? e.days.join(',') : String(e.day || 1)) },
      { name: 'weekExpr', label: '周次（每周固定时用，支持单双周）', type: 'weeks',
        value: e.weekExpr || '1-16', wide: true },
      { name: 'start', label: '开始时间', type: 'time', value: e.start },
      { name: 'end', label: '结束时间', type: 'time', value: e.end },
      { name: 'location', label: '地点', type: 'text', value: e.location || '', placeholder: '可留空' },
      { name: 'color', label: '颜色', type: 'color', value: e.color },
      { name: 'note', label: '备注', type: 'textarea', value: e.note || '', rows: 2, wide: true }
    ];

    var editor = Modal.open({
      title: isNew ? '添加活动' : '编辑活动',
      wide: true,
      fields: fields,
      buttons: [
        !isNew ? {
          label: '删除', className: 'btn--danger-ghost', close: false,
          onClick: function () {
            Modal.confirm({
              title: '删除活动', message: '确定删除「' + e.title + '」吗？', okText: '删除', danger: true
            }).then(function (ok) {
              if (!ok) return;
              Store.update(function (st) {
                st.events = st.events.filter(function (x) { return x.id !== e.id; });
              }, 'event:del');
              Toast.show('已删除', 'ok');
              editor.close(true);
            });
            return false;
          }
        } : null,
        { label: '取消', className: 'btn--ghost' },
        {
          label: '保存', className: 'btn--primary', close: false,
          onClick: function (v) {
            if (!String(v.title || '').trim()) { Toast.show('请填活动名称', 'error'); return false; }
            if (U.timeToMin(v.end) <= U.timeToMin(v.start)) {
              Toast.show('结束时间要晚于开始时间', 'error');
              return false;
            }
            var days = String(v.days || '').split(',')
              .map(function (x) { return Math.round(Number(x)); })
              .filter(function (x) { return x >= 1 && x <= 7; });
            var isWeekly = v.kind === 'weekly';
            if (isWeekly && !days.length) {
              Toast.show('请至少选一个星期（点「每天」全选）', 'error');
              return false;
            }
            var rec = {
              id: e.id, title: String(v.title).trim(),
              kind: isWeekly ? 'weekly' : 'once',
              date: isWeekly ? '' : (v.date || ''),
              day: days[0] || 1,
              days: days.length ? days : [1],
              weekExpr: String(v.weekExpr || '1-16'),
              start: v.start, end: v.end,
              location: String(v.location || ''),
              color: v.color || Store.PALETTE[2],
              note: String(v.note || ''),
              createdAt: e.createdAt
            };
            var rec2 = Store.normalize({ events: [rec] }).events[0];
            if (isNew) {
              Store.update(function (st) { st.events.push(rec2); }, 'event:add');
              Toast.show('已添加活动', 'ok');
            } else {
              Store.update(function (st) {
                for (var i = 0; i < st.events.length; i++) {
                  if (st.events[i].id === e.id) { st.events[i] = rec2; break; }
                }
              }, 'event:edit');
              Toast.show('已保存', 'ok');
            }
            editor.close(true);
            return false;
          }
        }
      ]
    });
  }

  return {
    list: list,
    byId: byId,
    on: on,
    daysOf: daysOf,
    inWeek: inWeek,
    weekOf: weekOf,
    periodRange: periodRange,
    timeText: timeText,
    openEditor: openEditor
  };
})();
