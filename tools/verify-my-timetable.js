/* ==========================================================================
 * tools/verify-my-timetable.js
 * 拿真实课表数据做一遍"体检"：看到的课是否和教务系统一致、有没有误报冲突。
 *
 * 用法：node tools/verify-my-timetable.js 我的课表-2026-2027-1.json
 * ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'js');

const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  clear: () => Object.keys(mem).forEach((k) => delete mem[k])
};
global.window = global;
global.document = {
  createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {},
    querySelector: () => null, querySelectorAll: () => [] }),
  querySelector: () => null, querySelectorAll: () => [], addEventListener() {},
  body: { appendChild() {}, removeChild() {}, classList: { add() {}, remove() {} } }
};
global.requestAnimationFrame = (fn) => setTimeout(fn, 0);

['utils.js', 'store.js', 'ui.js', 'courses.js', 'importer.js', 'tasks.js', 'planner.js', 'calendar.js', 'poster.js']
  .forEach((f) => vm.runInThisContext(fs.readFileSync(path.join(SRC, f), 'utf8'), { filename: f }));

const file = process.argv[2] || '我的课表-2026-2027-1.json';
Store.importText(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const st = Store.get();
const s = st.settings;

let problems = 0;
function check(cond, label, extra) {
  console.log('  ' + (cond ? '[ok]' : '[!!]') + ' ' + label + (extra ? '  → ' + extra : ''));
  if (!cond) problems++;
}

console.log('');
console.log('课表体检：' + file);
console.log('  ---------------------------------------------');
console.log('  学期：' + s.semesterStart + ' 起，共 ' + s.totalWeeks + ' 周；作息 ' + st.periods.length + ' 节');

const dayNames = ['', '周一', '周二', '周三', '周四', '周五', '周六', '周日'];

/* ---------- 1. 基本规模 ---------- */
console.log('\n[1] 基本规模');
check(st.courses.length === 23, '课程条目 23 条', String(st.courses.length));
const uniq = [...new Set(st.courses.map((c) => c.name))];
console.log('  去重后 ' + uniq.length + ' 门：' + uniq.join('、'));

/* ---------- 2. 逐周核对：每一周显示的课，和"周次包含这一周"的课是否一致 ---------- */
console.log('\n[2] 逐周核对（第 1…' + s.totalWeeks + ' 周）');
let weekBad = 0;
for (let w = 1; w <= s.totalWeeks; w++) {
  const monday = U.mondayOfWeek(w, s.semesterStart);
  // 应用里"这一周看到的课" = 每天 coursesOn(那天) 的并集
  const seen = new Set();
  for (let d = 0; d < 7; d++) {
    const date = U.addDays(monday, d);
    Store.coursesOn(date).forEach((c) => seen.add(c.id));
  }
  const expect = new Set(st.courses.filter((c) =>
    U.parseWeeks(c.weekExpr, s.totalWeeks).indexOf(w) >= 0).map((c) => c.id));
  const missing = [...expect].filter((id) => !seen.has(id));
  const extra = [...seen].filter((id) => !expect.has(id));
  if (missing.length || extra.length) {
    weekBad++;
    console.log('  [!!] 第 ' + w + ' 周：漏 ' + missing.length + ' 门、多 ' + extra.length + ' 门');
  }
}
check(weekBad === 0, '每一周显示的课都与周次设置一致', weekBad ? weekBad + ' 周不一致' : '');

/* ---------- 3. 冲突检查：同周次 + 同时段才算冲突 ---------- */
console.log('\n[3] 冲突检查');
const conflicts = [];
st.courses.forEach((c) => {
  Store.findConflicts(c, c.id).forEach((o) => {
    const key = [c.id, o.id].sort().join('|');
    if (!conflicts.some((x) => x.key === key)) conflicts.push({ key: key, a: c, b: o });
  });
});
check(conflicts.length === 0, '没有真正的时段冲突', conflicts.length + ' 处');
conflicts.forEach((x) => {
  console.log('      ' + x.a.name + ' ↔ ' + x.b.name);
});
/* 同一时段但周次不重叠的，应该被正确放过 */
const sameCell = {};
st.courses.forEach((c) => {
  const k = c.day + '|' + c.startPeriod;
  (sameCell[k] = sameCell[k] || []).push(c);
});
const multi = Object.keys(sameCell).filter((k) => sameCell[k].length > 1);
console.log('  同一时段有多门课的位置：' + multi.length + ' 处（周次错开，不算冲突）');
multi.forEach((k) => {
  const p = k.split('|');
  console.log('      ' + dayNames[+p[0]] + ' 第' + p[1] + '节：' +
    sameCell[k].map((c) => c.name + '(' + c.weekExpr + '周)').join(' + '));
});

/* ---------- 4. 本周（今天所在周）逐日清单 ---------- */
console.log('\n[4] 今天（' + U.fmtYMD(U.today()) + '）是第 ' + Store.currentWeek() + ' 周');
const w = Store.currentWeek();
for (let d = 1; d <= 7; d++) {
  const date = U.addDays(U.mondayOfWeek(w, s.semesterStart), d - 1);
  const list = Store.coursesOn(date);
  const p = st.periods;
  console.log('  ' + dayNames[d] + ' ' + U.fmtMD(date) + '：' +
    (list.length
      ? list.map((c) => {
        const t = p[c.startPeriod - 1] || {};
        const t2 = p[c.startPeriod + c.span - 2] || {};
        return c.name + ' ' + (t.start || '?') + '-' + (t2.end || '?');
      }).join('；')
      : '没课'));
}

/* ---------- 5. 原始数据体检：空字段 / 可疑值 ---------- */
console.log('\n[5] 字段体检');
const noTeacher = st.courses.filter((c) => !c.teacher);
const noLoc = st.courses.filter((c) => !c.location);
const badPeriod = st.courses.filter((c) => !c.startPeriod || c.startPeriod < 1 || c.startPeriod > st.periods.length);
const badWeeks = st.courses.filter((c) => U.parseWeeks(c.weekExpr, s.totalWeeks).length === 0);
check(noTeacher.length === 0, '每门课都有老师', noTeacher.map((c) => c.name).join('、'));
check(noLoc.length === 0, '每门课都有地点', noLoc.map((c) => c.name).join('、'));
check(badPeriod.length === 0, '节次都在有效范围内', badPeriod.map((c) => c.name).join('、'));
check(badWeeks.length === 0, '周次都能解析出来', badWeeks.map((c) => c.name).join('、'));

console.log('\n  ---------------------------------------------');
console.log(problems === 0 ? '  体检通过，没有发现问题 ✓' : '  发现 ' + problems + ' 个问题');
console.log('');
process.exit(problems ? 1 : 0);
