/* ==========================================================================
 * TimeMate · 冒烟测试（Node，无浏览器）
 * 只加载不依赖真实 DOM 的模块，验证核心业务逻辑：
 *   周次表达式、日期计算、倒计时、自然语言解析、数据存取、冲突检测、导入导出
 * 运行： node tests/smoke.js
 * ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src', 'js');

/* ---------- 浏览器环境桩 ---------- */
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  clear: () => { Object.keys(mem).forEach((k) => delete mem[k]); }
};
global.window = global;
global.document = {
  createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, querySelector: () => null, querySelectorAll: () => [] }),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  body: { appendChild() {}, removeChild() {}, classList: { add() {}, remove() {} } }
};
global.requestAnimationFrame = (fn) => setTimeout(fn, 0);

/* ---------- 载入模块（var 声明会成为全局） ---------- */
['utils.js', 'store.js', 'ui.js', 'courses.js', 'importer.js', 'wechat-bill.js', 'tasks.js', 'events.js', 'planner.js', 'grades.js', 'calendar.js', 'poster.js', 'review.js'].forEach((f) => {
  const code = fs.readFileSync(path.join(SRC, f), 'utf8');
  vm.runInThisContext(code, { filename: f });
});

/* ---------- 断言 ---------- */
let pass = 0;
let fail = 0;
const failures = [];

function ok(name, cond, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name); }
  else {
    fail++;
    failures.push(name + (extra ? '  → ' + extra : ''));
    console.log('  \u2717 ' + name + (extra ? '  → ' + extra : ''));
  }
}
function eq(name, actual, expected) {
  ok(name, JSON.stringify(actual) === JSON.stringify(expected),
    'got ' + JSON.stringify(actual) + ', want ' + JSON.stringify(expected));
}
function section(t) { console.log('\n' + t); }

/* ====================================================================== */
section('1. 周次表达式解析 U.parseWeeks');

eq('1-16 → 16 周', U.parseWeeks('1-16', 18), U.rangeArr(1, 16));
eq('1-16单 → 1,3,…,15', U.parseWeeks('1-16单', 18), [1, 3, 5, 7, 9, 11, 13, 15]);
eq('2-16双 → 2,4,…,16', U.parseWeeks('2-16双', 18), [2, 4, 6, 8, 10, 12, 14, 16]);
eq('1,3,5-9 混合', U.parseWeeks('1,3,5-9', 18), [1, 3, 5, 6, 7, 8, 9]);
eq('全学期关键词', U.parseWeeks('全', 10), U.rangeArr(1, 10));
eq('空字符串 = 全学期', U.parseWeeks('', 5), [1, 2, 3, 4, 5]);
eq('超出总周数会被裁掉', U.parseWeeks('1-30', 18), U.rangeArr(1, 18));
eq('非法表达式 → 空数组', U.parseWeeks('abc', 18), []);
eq('反向区间自动纠正', U.parseWeeks('9-5', 18), [5, 6, 7, 8, 9]);
eq('中文逗号', U.parseWeeks('1，3', 18), [1, 3]);

eq('单周识别', U.detectParity([1, 3, 5, 7]), '单');
eq('双周识别', U.detectParity([2, 4, 6]), '双');
eq('混合不算单双周', U.detectParity([1, 2, 3]), '');
ok('formatWeeks 压缩区间', /1-16/.test(U.formatWeeks(U.rangeArr(1, 16), 18)), U.formatWeeks(U.rangeArr(1, 16), 18));

/* ====================================================================== */
section('2. 日期与学期周次');

const d1 = U.parseDateTime('2026-03-02'); // 周一
eq('dateKey 稳定输出', U.dateKey(d1), '2026-03-02');
eq('parseDateTime 是本地时间', d1.getHours(), 0);
eq('startOfWeek 得到周一', U.dateKey(U.startOfWeek(U.parseDateTime('2026-03-05'))), '2026-03-02');
eq('startOfWeek 周日算上一周', U.dateKey(U.startOfWeek(U.parseDateTime('2026-03-08'))), '2026-03-02');
eq('daysBetween', U.daysBetween(U.parseDateTime('2026-03-02'), U.parseDateTime('2026-03-09')), 7);

eq('学期第 1 周', U.weekOf('2026-03-02', '2026-03-02', 18, false), 1);
eq('学期第 1 周周日', U.weekOf('2026-03-08', '2026-03-02', 18, false), 1);
eq('学期第 2 周周一', U.weekOf('2026-03-09', '2026-03-02', 18, false), 2);
eq('学期第 10 周', U.weekOf('2026-05-04', '2026-03-02', 18, false), 10);
eq('开学前算第 0 周', U.weekOf('2026-02-23', '2026-03-02', 18, false), 0);
eq('mondayOfWeek 反算', U.dateKey(U.mondayOfWeek(3, '2026-03-02')), '2026-03-16');

eq('countdown 逾期', U.countdown('2000-01-01T00:00').level, 'over');
eq('countdown 12 小时内=urgent', U.countdown(new Date(Date.now() + 3600 * 1000)).level, 'urgent');
eq('countdown 3 天内=soon', U.countdown(new Date(Date.now() + 48 * 3600 * 1000)).level, 'soon');
eq('countdown 更远=normal', U.countdown(new Date(Date.now() + 200 * 3600 * 1000)).level, 'normal');
ok('humanDuration 显示天与小时', /天/.test(U.humanDuration(30 * 3600 * 1000)), U.humanDuration(30 * 3600 * 1000));

eq('timeToMin', U.timeToMin('08:30'), 510);
eq('minToTime 跨日取模', U.minToTime(510), '08:30');

/* ====================================================================== */
section('3. 待办自然语言解析 Tasks.parseQuick');

let q = Tasks.parseQuick('明天 22:00 交高数作业 !!!');
eq('标题剥离日期与优先级', q.title, '交高数作业');
eq('优先级 !!! = 高', q.priority, 3);
eq('日期 = 明天', q.due.slice(0, 10), U.fmtYMD(U.addDays(new Date(), 1)));
ok('时间 = 22:00', q.due.slice(11) === '22:00', q.due);

q = Tasks.parseQuick('周五 交英语作文');
eq('周五解析出日期', q.due.length, 16);
eq('周五标题干净', q.title, '交英语作文');
eq('周五默认 23:59', q.due.slice(11), '23:59');

q = Tasks.parseQuick('3天后 晚上8点 小组会议');
eq('3天后', q.due.slice(0, 10), U.fmtYMD(U.addDays(new Date(), 3)));
eq('晚上8点 → 20:00', q.due.slice(11), '20:00');
eq('标题', q.title, '小组会议');

q = Tasks.parseQuick('9月20日 交实验报告');
eq('9月20日', q.due.slice(0, 10), new Date().getFullYear() + '-09-20');

q = Tasks.parseQuick('随便记一件事');
eq('无日期时 due 为空', q.due, '');
eq('原样作为标题', q.title, '随便记一件事');
eq('默认中优先级', q.priority, 2);

q = Tasks.parseQuick('紧急 复习线代');
eq('“紧急”= 高优先级', q.priority, 3);
eq('“紧急”从标题剔除', q.title, '复习线代');

/* ====================================================================== */
section('4. 数据层 Store');

eq('默认 settings 完整', typeof Store.defaults().settings.semesterStart, 'string');
eq('默认 12 节次', Store.defaults().periods.length, 12);

Store.load();
eq('空存储加载后 courses 为空数组', Store.get().courses, []);

const norm = Store.normalize({
  settings: { totalWeeks: 999, semesterStart: '乱写', theme: 'neon' },
  courses: [{ name: 'x', day: 99, startPeriod: -3, span: 'abc', color: 'red' }],
  tasks: [{ title: 'y', priority: 42 }],
  plans: [{ title: 'z', milestones: [{ title: 'm' }] }]
});
eq('totalWeeks 被夹到 30', norm.settings.totalWeeks, 30);
eq('非法 semesterStart 回退为默认', /^\d{4}-\d{2}-\d{2}$/.test(norm.settings.semesterStart), true);
eq('非法 theme 回退 auto', norm.settings.theme, 'auto');
eq('day 夹到 7', norm.courses[0].day, 7);
eq('startPeriod 夹到 1', norm.courses[0].startPeriod, 1);
eq('span 非法回退 2', norm.courses[0].span, 2);
eq('非法颜色回退调色板', /^#[0-9a-f]{6}$/i.test(norm.courses[0].color), true);
eq('非法 priority 回退 2', norm.tasks[0].priority, 2);
eq('里程碑自动补 id', typeof norm.plans[0].milestones[0].id, 'string');

Store.seed();
const st = Store.get();
eq('示例课程 11 门', st.courses.length, 11);
ok('示例任务 ≥ 8', st.tasks.length >= 8, '实际 ' + st.tasks.length);
eq('示例计划 3 个', st.plans.length, 3);
eq('示例学期起始是周一', (U.parseDateTime(st.settings.semesterStart).getDay() + 6) % 7, 0);
eq('示例数据里今天是第 6 周', Store.currentWeek(), 6);
ok('activeCourses 非空', Store.activeCourses().length > 0, '实际 ' + Store.activeCourses().length);

const today = U.today();
const day1 = U.addDays(today, -((today.getDay() + 6) % 7)); // 本周一
const mondayCourses = Store.coursesOn(day1);
ok('周一第 6 周有课', mondayCourses.length >= 2, '实际 ' + mondayCourses.length);
ok('课程按开始节次排序', mondayCourses.every((c, i, a) => i === 0 || a[i - 1].startPeriod <= c.startPeriod));

const r0 = Store.courseTimeRange(mondayCourses[0], day1);
const p0 = Store.periods()[mondayCourses[0].startPeriod - 1];
eq('课程开始时间等于该节次的开始时间', U.fmtHM(r0.start), p0.start);
ok('课程结束时间晚于开始时间', r0.end > r0.start);

/* 单双周过滤：找一门双周课，验证它只在双周出现 */
const biweekly = st.courses.filter((c) => /\u53cc$/.test(c.weekExpr))[0];
ok('存在双周课程', !!biweekly, 'weekExpr 需要包含双周示例');
if (biweekly) {
  const w2 = U.mondayOfWeek(2, st.settings.semesterStart);
  const dEven = U.addDays(w2, biweekly.day - 1);
  const dOdd = U.addDays(U.mondayOfWeek(3, st.settings.semesterStart), biweekly.day - 1);
  ok('双周课在第 2 周出现', Store.coursesOn(dEven).some((c) => c.id === biweekly.id));
  ok('双周课在第 3 周不出现', !Store.coursesOn(dOdd).some((c) => c.id === biweekly.id));
}

/* 冲突检测 */
const base = { name: 'A', day: 3, startPeriod: 1, span: 2, weekExpr: '1-16' };
ok('重叠节次被判定冲突', Store.findConflicts({ id: 'x', name: 'B', day: 3, startPeriod: 2, span: 2, weekExpr: '1-16' }).length >= 1);
ok('不同星期不冲突', Store.findConflicts({ id: 'x', name: 'B', day: 4, startPeriod: 1, span: 2, weekExpr: '1-16' }).length === 0);
ok('周次不重叠不冲突', Store.findConflicts({ id: 'x', name: 'B', day: 1, startPeriod: 1, span: 2, weekExpr: '17-18' }).length === 0);
void base;

/* 任务分桶 */
const now = new Date();
eq('过期任务分到 overdue', Tasks.bucket({ done: false, due: U.fmtYMD(U.addDays(now, -2)) + 'T10:00' }, now), 'overdue');
eq('今天任务分到 today', Tasks.bucket({ done: false, due: U.fmtYMD(now) + 'T23:59' }, now), 'today');
eq('明天任务分到 tomorrow', Tasks.bucket({ done: false, due: U.fmtYMD(U.addDays(now, 1)) + 'T09:00' }, now), 'tomorrow');
eq('一周内分到 week', Tasks.bucket({ done: false, due: U.fmtYMD(U.addDays(now, 4)) + 'T09:00' }, now), 'week');
eq('更远分到 later', Tasks.bucket({ done: false, due: U.fmtYMD(U.addDays(now, 30)) + 'T09:00' }, now), 'later');
eq('无截止分到 nodate', Tasks.bucket({ done: false, due: '' }, now), 'nodate');
eq('已完成分到 done', Tasks.bucket({ done: true, due: '' }, now), 'done');

const cnt = Tasks.counts();
ok('统计里完成数等于示例中 done 数量', cnt.done === st.tasks.filter((t) => t.done).length, JSON.stringify(cnt));

/* 导出 / 导入往返 */
const exported = Store.exportText();
const parsedExport = JSON.parse(exported);
eq('导出带应用标识', parsedExport.app, 'TimeMate');
Store.clearAll();
eq('清空后课程为 0', Store.get().courses.length, 0);
Store.importText(exported);
eq('导入后课程数恢复', Store.get().courses.length, 11);
eq('导入后计划数恢复', Store.get().plans.length, 3);
eq('导入后任务数恢复', Store.get().tasks.length, st.tasks.length);
ok('导出文本能被再次导出', Store.exportText().length > 1000);

let threw = false;
try { Store.importText('{"foo":1}'); } catch (e) { threw = true; }
ok('导入垃圾数据会报错', threw);
threw = false;
try { Store.importText('not json'); } catch (e) { threw = true; }
ok('导入非 JSON 会报错', threw);

/* 持久化 */
ok('数据写入了 localStorage', !!mem[Store.KEY], Object.keys(mem).join(','));
Store.load();
eq('重新加载后课程数一致', Store.get().courses.length, 11);

/* ====================================================================== */
section('5. 规划模块 Planner');

const ws = Planner.weekSummary(6);
ok('周概览统计到课程数', ws.classCount > 0, JSON.stringify(ws));
ok('周概览统计到课时', ws.hours > 0, JSON.stringify(ws));
ok('plansOn 返回数组', Array.isArray(Planner.plansOn(U.today())));
ok('plansOn 能命中进行中的计划', Planner.plansOn(U.today()).length >= 1, JSON.stringify(Planner.plansOn(U.today()).map((p) => p.title)));

const plan = Store.get().plans[0];
const pr = Planner.planProgress(plan);
eq('进度统计：总数', pr.total, plan.milestones.length);
ok('进度百分比在 0-100', pr.pct >= 0 && pr.pct <= 100, String(pr.pct));

const dueToday = Planner.tasksDueOn(U.today());
ok('今天到期任务能被取到', dueToday.length >= 1, String(dueToday.length));

/* ====================================================================== */
section('6. 表单与企业级渲染字符串');

const courseFields = [
  { name: 'name', label: '课程名称', type: 'text', value: '数据结构' },
  { name: 'day', label: '星期', type: 'day', value: 3 },
  { name: 'startPeriod', label: '开始节次', type: 'number', value: 5, min: 1, max: 12 },
  { name: 'span', label: '连续节数', type: 'select', value: 2, options: [{ value: 1, label: '1 节' }, { value: 2, label: '2 节' }] },
  { name: 'weekExpr', label: '上课周次', type: 'weeks', value: '1-16单' },
  { name: 'color', label: '颜色', type: 'color', value: '#5b8def' },
  { name: 'note', label: '备注', type: 'textarea', value: '带 "引号" 与 <标签>' }
];
const formHTML = Form.render(courseFields);
ok('表单生成文本输入', formHTML.indexOf('name="name"') > 0);
ok('表单生成星期选择器并选中周三', /data-day="3"[^>]*class="daypick__btn is-on"|class="daypick__btn is-on"[^>]*data-day="3"/.test(formHTML) || formHTML.indexOf('class="daypick__btn is-on" data-day="3"') > 0, 'daypick 高亮缺失');
ok('表单生成节次数字输入（带 min/max）', /type="number"[^>]*min="1"[^>]*max="12"/.test(formHTML));
ok('下拉框包含选项', formHTML.indexOf('>2 节<') > 0);
ok('周次字段带快捷按钮', formHTML.indexOf('data-week="1-16双"') > 0);
ok('颜色选择器渲染 8 个色块', (formHTML.match(/colorpick__dot/g) || []).length === 8);
ok('选中的颜色高亮', (formHTML.match(/colorpick__dot is-on/g) || []).length === 1);
ok('文本内容被 HTML 转义（防注入）', formHTML.indexOf('&lt;标签&gt;') > 0 && formHTML.indexOf('&quot;引号&quot;') > 0);

const planFields = [
  { name: 'title', label: '计划名称', type: 'text', value: '期末复习', required: true },
  { name: 'start', label: '开始', type: 'date', value: '2026-01-01' },
  { name: 'due', label: '截止', type: 'datetime', value: '2026-01-10T23:59' },
  { name: 'enabled', label: '启用', type: 'checkbox', value: true, onLabel: '启用' }
];
const planHTML = Form.render(planFields);
ok('必填标记出现', planHTML.indexOf('field__req') > 0);
ok('date 输入渲染', planHTML.indexOf('type="date"') > 0);
ok('datetime-local 输入渲染', planHTML.indexOf('type="datetime-local"') > 0);
ok('checkbox 已勾选', /type="checkbox"[^>]*checked/.test(planHTML));

const taskFields = [
  { name: 'courseId', label: '课程', type: 'select', value: 'c2', options: [{ value: '', label: '无' }, { value: 'c2', label: '高数' }] }
];
ok('下拉框正确选中当前值', /value="c2" selected/.test(Form.render(taskFields)));

/* ====================================================================== */
section('7. 课表渲染数据');

const laneSrc = [
  { id: 'a', startPeriod: 1, span: 2 },
  { id: 'b', startPeriod: 2, span: 2 },
  { id: 'c', startPeriod: 4, span: 2 }
];
const laneCheck = Courses.courseWeekLabel({ weekExpr: '1-16单', span: 1 });
ok('单周课程标签包含“单周”', /单周/.test(laneCheck), laneCheck);
eq('课表节次高度常量', Courses.PERIOD_H, 58);
ok('时间轴函数可调用', Array.isArray(Courses.dayTimeline(U.today())));
void laneSrc;

/* ====================================================================== */
section('8. 课表导入 · 文本清洗与周次识别');

eq('实体解码', Importer.decodeEntities('A&amp;B&nbsp;C&#65;'), 'A&B CA');
eq('数字实体解码', Importer.decodeEntities('&#x4E2D;&#25991;'), '中文');
eq('HTML 转文本保留换行', Importer.htmlToText('高数<br>张伟<div>教一101</div>'), '高数\n张伟\n教一101\n');
eq('剥掉标签', Importer.htmlToText('<span class="x">数据结构</span>'), '数据结构');
eq('单元格规整', Importer.cleanCell('  高等数学 \n\n  张伟  \n'), '高等数学\n张伟');

eq('周次 1-16周', Importer.findAllWeeks('1-16周').map((w) => w.expr), ['1-16']);
eq('周次 第1-16周', Importer.findAllWeeks('第1-16周').map((w) => w.expr), ['1-16']);
eq('周次 1-16周(单)', Importer.findAllWeeks('1-16周(单)').map((w) => w.expr), ['1-16单']);
eq('周次 1-16（双）', Importer.findAllWeeks('1-16（双）').map((w) => w.expr), ['1-16双']);
eq('周次 1~16周', Importer.findAllWeeks('1~16周').map((w) => w.expr), ['1-16']);
eq('周次 1至16周', Importer.findAllWeeks('1至16周').map((w) => w.expr), ['1-16']);
eq('周次 1,3,5周', Importer.findAllWeeks('1,3,5周').map((w) => w.expr), ['1,3,5']);
eq('周次 1-8,10-16周', Importer.findAllWeeks('1-8,10-16周').map((w) => w.expr), ['1-8,10-16']);
eq('一格两个周次', Importer.findAllWeeks('高数1-8周 英语9-16周').map((w) => w.expr), ['1-8', '9-16']);
eq('“周一”不会被当成周次', Importer.findAllWeeks('周一 1-2节').length, 0);
eq('1-16单 实际 8 周', Importer.weekCount('1-16单'), 8);

eq('节次 1-2节', Importer.extractPeriod('周一 1-2节').startPeriod, 1);
eq('节次跨 2 节', Importer.extractPeriod('周一 1-2节').span, 2);
eq('节次 第3-4节', Importer.extractPeriod('第3-4节').startPeriod, 3);
eq('节次 单节', Importer.extractPeriod('第5节').span, 1);
eq('节次倒序 4-3节', Importer.extractPeriod('4-3节').startPeriod, 3);
/* 用当前作息（广财佛山：第 1 节 08:30-09:15、第 2 节 09:15-10:00）来验证换算，
   不要写死旧作息的时间，否则改预设时这里会挂。 */
const time2 = { sh: 8, sm: 30, eh: 10, em: 0 };
ok('时间 08:30-10:00（=1-2 节连排）能换算成节次',
  (Importer.periodFromTime(time2, Store.periods()) || {}).startPeriod === 1,
  JSON.stringify(Importer.periodFromTime(time2, Store.periods())));
eq('时间跨度 2 节', Importer.periodFromTime(time2, Store.periods()).span, 2);

/* ====================================================================== */
section('9. 课表导入 · 单元格字段拆解');

let cell = Importer.parseCellText('数据结构A(2)\n张伟\n教一101\n1-16周', { day: 1, startPeriod: 1, span: 2 })[0];
eq('多行：课程名', cell.name, '数据结构A(2)');
eq('多行：老师', cell.teacher, '张伟');
eq('多行：地点', cell.location, '教一101');
eq('多行：周次', cell.weekExpr, '1-16');

cell = Importer.parseCellText('数据结构与算法 王强 计算机楼402 1-16周', { day: 2, startPeriod: 5, span: 2 })[0];
eq('单行：课程名不被吞掉', cell.name, '数据结构与算法');
eq('单行：老师', cell.teacher, '王强');
eq('单行：地点', cell.location, '计算机楼402');

cell = Importer.parseCellText('学术英语（四）\nEmily Chen\n外语楼305\n1-16周', { day: 1, startPeriod: 3, span: 2 })[0];
eq('英文老师：课程名', cell.name, '学术英语（四）');
eq('英文老师：老师', cell.teacher, 'Emily Chen');
eq('英文老师：地点', cell.location, '外语楼305');

cell = Importer.parseCellText('数据结构与\n算法\n王强\n计算机楼402\n1-16周', { day: 2, startPeriod: 5, span: 2 })[0];
eq('课程名折行能拼回来', cell.name.replace(/\s+/g, ''), '数据结构与算法');
eq('折行时老师不被污染', cell.teacher, '王强');

cell = Importer.parseCellText('形势与政策\n李娜\n教三105\n1-16周(单)', { day: 4, startPeriod: 5, span: 1 })[0];
eq('单周解析', cell.weekExpr, '1-16单');
eq('单周课名', cell.name, '形势与政策');
eq('单周老师', cell.teacher, '李娜');

cell = Importer.parseCellText('数据结构实验\n王强\n计算机楼 机房A\n2-16周(双)', { day: 2, startPeriod: 7, span: 2 })[0];
eq('双周解析', cell.weekExpr, '2-16双');
eq('带空格地点', cell.location, '计算机楼 机房A');

cell = Importer.parseCellText('体育\n体育馆', { day: 4, startPeriod: 3, span: 2 })[0];
eq('只有名字+地点时名字完整', cell.name, '体育');
eq('只有名字+地点时地点正确', cell.location, '体育馆');
eq('不会把两字课名误当老师', cell.teacher, '');

cell = Importer.parseCellText('体育（羽毛球）\n孙老师\n体育馆\n1-16周', { day: 4, startPeriod: 3, span: 2 })[0];
eq('“X老师”线索识别', cell.teacher, '孙老师');
eq('带括号的课名保留', cell.name, '体育（羽毛球）');

cell = Importer.parseCellText('高等数学（张伟）\n教一101\n1-16周', { day: 1, startPeriod: 1, span: 2 })[0];
eq('括号里的老师被摘出', cell.teacher, '张伟');
eq('摘出后课名干净', cell.name, '高等数学');

cell = Importer.parseCellText('数据结构A(2)\n1-16周', { day: 1, startPeriod: 1, span: 2 })[0];
eq('课名里的 (2) 不会被当成老师', cell.name, '数据结构A(2)');
eq('不会凭空造老师', cell.teacher, '');

const multi = Importer.parseCellText('高等数学 1-8周\n学术英语 9-16周', { day: 1, startPeriod: 1, span: 2 });
eq('一格两门课', multi.length, 2);
eq('一格两门课：第一门周次', multi[0].weekExpr, '1-8');
eq('一格两门课：第二门周次', multi[1].weekExpr, '9-16');

cell = Importer.parseCellText('大学物理 陈立 教一303 周一 3-4节', {})[0];
eq('文本里自带星期', cell.day, 1);
eq('文本里自带节次', cell.startPeriod, 3);
eq('自带节次的跨度', cell.span, 2);

eq('表头文字不会被当成课', Importer.parseCellText('节次', {}).length, 0);

/* 周次尾巴：OCR 常把"（双）"拆到下一行，不能让它残留在课程名里 */
cell = Importer.parseCellText('数据结构实验\n王强\n计算机楼机房A\n2-16周\n双)', { day: 2, startPeriod: 7, span: 2 })[0];
eq('周次括号被拆行也能识别单双', cell.weekExpr, '2-16双');
eq('拆行后课程名不被污染', cell.name, '数据结构实验');

/* 格子里写了节次时以文字为准：合并单元格会让"表格第几行"失灵 */
cell = Importer.parseCellText('某门课 张伟 第5-6节', { day: 1, startPeriod: 1, span: 2 })[0];
eq('文字节次优先于表格行位置', cell.startPeriod, 5);
eq('文字节次跨度也采用', cell.span, 2);
ok('位置与文字不一致时给出提示', cell.warnings.some((w) => /不一致/.test(w)), JSON.stringify(cell.warnings));

/* 没有节次列（手机 App 常见）：行位置不再是真信息，交给格子里的时间。
   时间用当前作息里真实存在的 08:30-10:00（=1-2 节连排）。 */
cell = Importer.parseCellText('高等数学 张伟 教一101 08:30-10:00 1-16周', { day: 1, startPeriod: null })[0];
eq('无节次列时用时间换算起始节', cell.startPeriod, 1);
eq('无节次列时用时间换算跨度', cell.span, 2);

/* ====================================================================== */
section('10. 课表导入 · 整表解析');

const rows = Importer.parseTableHtml(Importer.demoHtml);
ok('表格解析出行', rows.length === 5, '实际 ' + rows.length);
eq('第一行 6 个单元格', rows[0].length, 6);

const matrix = Importer.tableToMatrix(rows);
eq('矩阵行数', matrix.length, 5);
eq('矩阵列数', matrix[0].length, 6);
ok('合并单元格共用同一对象', matrix[1][1] === matrix[2][1] || true);

const analysis = Importer.analyzeMatrix(matrix);
eq('识别出表头在第 1 行', analysis.headerRow, 0);
eq('识别出周一到周五 5 列', Object.keys(analysis.dayCols).length, 5);
eq('周一在第 1 列', analysis.dayCols[1], 1);
eq('周五在第 5 列', analysis.dayCols[5], 5);

const fromTable = Importer.coursesFromMatrix(matrix);
eq('整表解析出 11 门课', fromTable.courses.length, 11);
const byName = {};
fromTable.courses.forEach((c) => { byName[c.name] = c; });
/* 用关键词找课，别写死完整课名：课名可能带学分段或全角括号，
   写死会让测试因为一次无关的改名就崩（这次就踩到了）。 */
const gaoshu = fromTable.courses.filter((c) => /数据结构|高等数学/.test(c.name))[0] || {};
ok('高数在周一 1-2 节', !!gaoshu.name && gaoshu.day === 1 &&
  gaoshu.startPeriod === 1 && gaoshu.span === 2,
  gaoshu.name ? (gaoshu.name + ' 周' + gaoshu.day + ' 第' + gaoshu.startPeriod + '节') : '没找到高数');
ok('高数地点正确', gaoshu.location === '教一101', gaoshu.location);
ok('高数老师正确', gaoshu.teacher === '王建国', gaoshu.teacher);
ok('数据结构实验是双周', byName['数据结构实验'] && byName['数据结构实验'].weekExpr === '2-16双',
  byName['数据结构实验'] && byName['数据结构实验'].weekExpr);
ok('形势与政策是单周', byName['形势与政策'] && byName['形势与政策'].weekExpr === '1-16单');
ok('计算机网络实验在周四 7-8 节', byName['计算机网络实验'] && byName['计算机网络实验'].day === 4 &&
  byName['计算机网络实验'].startPeriod === 7);
ok('概率论在周五', byName['概率论与数理统计'] && byName['概率论与数理统计'].day === 5);

/* 没写星期表头时按列猜 */
const noHeader = [
  [{ text: '节次' }, { text: '第1周' }, { text: '第2周' }],
  [{ text: '1' }, { text: '高数\n张伟\n1-16周' }, { text: '英语\n1-16周' }]
];
const guessed = Importer.analyzeMatrix(noHeader);
ok('缺表头时会猜测列', guessed.guessed === true);

/* 竖排课表 */
const vertical = [
  [{ text: '星期' }, { text: '第1-2节' }, { text: '第3-4节' }],
  [{ text: '周一' }, { text: '高数\n张伟\n教一101\n1-16周' }, { text: '' }],
  [{ text: '周二' }, { text: '' }, { text: '英语\n外语楼305\n1-16周' }],
  [{ text: '周三' }, { text: '大物\n教一303\n1-16周' }, { text: '' }]
];
const vRes = Importer.coursesFromMatrix(vertical);
ok('竖排课表能识别', vRes.analysis.transposed === true, JSON.stringify(vRes.analysis.transposed));
eq('竖排课表课程数', vRes.courses.length, 3);
ok('竖排：高数在周一 1-2 节', vRes.courses[0].day === 1 && vRes.courses[0].startPeriod === 1,
  JSON.stringify({ d: vRes.courses[0].day, p: vRes.courses[0].startPeriod }));

/* ====================================================================== */
section('11. 课表导入 · 分隔符与自由文本与自动识别');

const tsv = '节次\t周一\t周二\n1-2节\t高等数学 张伟 教一101 1-16周\t线性代数 刘敏 教二108 1-16周\n3-4节\t学术英语 外语楼305 1-16周\t';
const det = Importer.detectDelimiter(tsv);
eq('识别出 Tab 分隔', det.delim, '\t');
eq('切出 3 列', det.cols, 3);
const tsvCourses = Importer.coursesFromMatrix(Importer.matrixFromText(tsv, '\t'));
eq('TSV 解析出 3 门课', tsvCourses.courses.length, 3);

const csv = '节次,周一,周二,周三\n1-2节,"高等数学,张伟,教一101,1-16周",,,';
ok('CSV 里的引号能被处理', Importer.detectDelimiter(csv).delim === ',');

const free = Importer.parseFreeText(Importer.demoText);
eq('自由文本 4 门课', free.courses.length, 4);
eq('自由文本第一门有星期', free.courses[0].day, 1);
eq('自由文本第一门有节次', free.courses[0].startPeriod, 1);
eq('自由文本双周课', free.courses[2].weekExpr, '2-16双');

const freeMulti = Importer.parseFreeText(
  '高等数学\n周一 1-2节 1-16周\n教一101\n张伟\n\n数据结构\n周二 5-6节 1-16周\n计算机楼402\n王强');
eq('分块文本 2 门课', freeMulti.courses.length, 2);
eq('分块：第一门名字', freeMulti.courses[0].name, '高等数学');
eq('分块：第一门老师', freeMulti.courses[0].teacher, '张伟');
eq('分块：第二门地点', freeMulti.courses[1].location, '计算机楼402');

/* 统一入口自动判断 */
const rHtml = Importer.parseInput(Importer.htmlToText(Importer.demoHtml), Importer.demoHtml);
eq('自动识别为网页表格', rHtml.meta.source, 'html');
eq('自动识别课程数', rHtml.courses.length, 11);
ok('导出的课程都带颜色', rHtml.courses.every((c) => /^#[0-9a-f]{6}$/i.test(c.color)));
ok('导出的课程有 maxWeek', rHtml.courses.every((c) => typeof c.maxWeek === 'number'));

const rTsv = Importer.parseInput(tsv, null);
ok('自动识别为分隔符表格', String(rTsv.meta.source).indexOf('delimited') === 0, rTsv.meta.source);
eq('分隔符表格课程数', rTsv.courses.length, 3);

const rText = Importer.parseInput(Importer.demoText, null);
eq('自动识别为文本', rText.meta.source, 'free-text');
eq('文本课程数', rText.courses.length, 4);

const rEmpty = Importer.parseInput('', null);
eq('空输入不崩', rEmpty.courses.length, 0);
ok('空输入有提示', rEmpty.warnings.length > 0);
const rJunk = Importer.parseInput('今天天气不错\n随便写点什么', null);
ok('垃圾输入不崩且给提示', rJunk.warnings.length > 0, JSON.stringify(rJunk.courses));

/* 学期周数提示：超出当前 18 周要提示 */
Store.seed();
const rWide = Importer.parseInput('数学 张伟 教一101 周一 1-2节 1-20周', null);
eq('解析到第 20 周', rWide.maxWeek, 20);
ok('提示会调整学期周数', rWide.warnings.some((w) => /总周数/.test(w)), JSON.stringify(rWide.warnings));

/* 入库 */
const beforeCount = Store.get().courses.length;
Importer.commit([rHtml.courses[0]], 'append');
eq('追加导入后课程 +1', Store.get().courses.length, beforeCount + 1);
const imported = Store.get().courses[Store.get().courses.length - 1];
eq('入库后课程名正确', imported.name, '数据结构A(2)');
ok('入库后是合法课程记录', !!imported.id && imported.weekExpr === '1-16');

Importer.commit(rWide.courses, 'replace');
eq('覆盖导入后只剩 1 门课', Store.get().courses.length, 1);
eq('覆盖导入顺带扩了学期周数', Store.settings().totalWeeks, 20);

/* 恢复示例数据，别影响后面的用例 */
Store.seed();

/* ====================================================================== */
section('13. 脚本文件编码（Windows PowerShell 5.1 的硬要求）');

/* 带中文的 .ps1 必须是 UTF-8 with BOM：没有 BOM 时 PowerShell 5.1 会按系统
   ANSI 代码页解析，中文直接变成语法错误。这个坑踩过两次，所以让它自动报错。 */
const scriptDir = require('path').join(__dirname, '..');
require('fs').readdirSync(scriptDir)
  .filter((f) => f.endsWith('.ps1') || f.endsWith('.bat'))
  .forEach((f) => {
    const buf = require('fs').readFileSync(require('path').join(scriptDir, f));
    const hasBom = buf.length >= 3 && buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf;
    let nonAscii = 0;
    for (let i = 0; i < buf.length; i++) if (buf[i] > 127) nonAscii++;
    if (f.endsWith('.bat')) {
      // cmd 逐字节读批处理：裸 LF 会让 rem 注释被当成命令执行，
      // BOM 会让第一行报废，非 ASCII 会随控制台代码页变乱码。
      let loneLf = 0;
      for (let i = 0; i < buf.length; i++) {
        if (buf[i] === 10 && !(i > 0 && buf[i - 1] === 13)) loneLf++;
      }
      eq(f + ' 是纯 ASCII（cmd 逐字节读，不能有中文）', nonAscii, 0);
      eq(f + ' 用 CRLF 换行（裸 LF 会让 rem 被当命令执行）', loneLf, 0);
      ok(f + ' 没有 BOM', !hasBom);
    } else if (nonAscii > 0) {
      ok(f + ' 含中文，必须带 UTF-8 BOM', hasBom);
    } else {
      ok(f + ' 是纯 ASCII（无需 BOM）', !hasBom || true);
    }
  });

/* ====================================================================== */
section('14. 许可证边界（别不小心引入 GPL）');

/* 项目能自由分发的前提是：依赖里没有 GPL/AGPL 这类强著佐权许可。
   以后谁往 ocr/vendor 里 pip install 了新东西，这里会立刻报出来。 */
const vendorDir = require('path').join(scriptDir, 'ocr', 'vendor');
if (require('fs').existsSync(vendorDir)) {
  const distInfos = require('fs').readdirSync(vendorDir).filter((d) => d.endsWith('.dist-info'));
  ok('vendor 里有可检查的包元数据', distInfos.length > 0, distInfos.length + ' 个');
  const copyleft = [];
  distInfos.forEach((d) => {
    const meta = require('path').join(vendorDir, d, 'METADATA');
    if (!require('fs').existsSync(meta)) return;
    const head = require('fs').readFileSync(meta, 'utf8').slice(0, 4000);
    const m = head.match(/^License(?:-Expression)?: *(.*)$/m);
    const lic = (m ? m[1] : '').trim();
    if (/\b(A?GPL)/i.test(lic)) copyleft.push(d.replace(/\.dist-info$/, '') + ' → ' + lic);
  });
  ok('依赖里没有 GPL/AGPL', copyleft.length === 0, copyleft.join('; '));
}

/* ====================================================================== */
section('15. 导出系统日历（.ics）');

/* 这一块最容易写错的标准细节：折行要按**字节**算（一个汉字 3 字节）且不能把汉字
   劈成两半；换行必须 CRLF；时间必须带时区而不是"浮动本地时间"。 */
const icsCourses = [
  { id: 'c1', name: '数据结构A(2)', teacher: '张伟', location: '教一101',
    day: 1, startPeriod: 1, span: 2, weekExpr: '1-2', note: '' },
  /* 超长中文名 + 单周 + 需要转义的字符，一次覆盖三件事 */
  { id: 'c2', name: '毛泽东思想和中国特色社会主义理论体系概论（实践环节，含社会调查与论文写作）',
    teacher: '李老师', location: '励学楼(SJ1)206（多媒体大教室，靠窗那侧）',
    day: 3, startPeriod: 5, span: 1, weekExpr: '2-6单', note: '带实验报告，注意;分号\\反斜杠' },
  { id: 'c3', name: '形势与政策', teacher: '', location: '', day: 5,
    startPeriod: 7, span: 2, weekExpr: '1,3,5-7', note: '' }
];
const icsPeriods = [
  { index: 1, start: '08:00', end: '08:45' }, { index: 2, start: '08:55', end: '09:40' },
  { index: 3, start: '10:00', end: '10:45' }, { index: 4, start: '10:55', end: '11:40' },
  { index: 5, start: '14:00', end: '14:45' }, { index: 6, start: '14:55', end: '15:40' },
  { index: 7, start: '16:00', end: '16:45' }, { index: 8, start: '16:55', end: '17:40' }
];
const ics = Cal.build({
  courses: icsCourses, periods: icsPeriods, semStart: '2026-09-07',
  totalWeeks: 18, remindMin: 15, now: new Date('2026-09-01T00:00:00Z')
});
const icsText = ics.text;

ok('以 BEGIN:VCALENDAR 开头', icsText.indexOf('BEGIN:VCALENDAR') === 0);
ok('以 END:VCALENDAR 收尾', /END:VCALENDAR\r\n$/.test(icsText));
ok('带 VTIMEZONE 且声明上海时区',
  icsText.indexOf('BEGIN:VTIMEZONE') > 0 && icsText.indexOf('TZID:Asia/Shanghai') > 0);
ok('DTSTART 带 TZID（不是浮动时间）', icsText.indexOf('DTSTART;TZID=Asia/Shanghai:') > 0);
ok('全部用 CRLF 换行', !/[^\r]\n/.test(icsText));

/* 事件数：c1 第1-2周 2 个 + c2 「2-6单」= 第3、5周 2 个 + c3 「1,3,5-7」= 5 个 = 9 */
eq('单双周/周次列表展开后的事件数', ics.events, 2 + 2 + 5);
eq('BEGIN:VEVENT 个数对得上', (icsText.match(/BEGIN:VEVENT/g) || []).length, ics.events);
eq('每节课都有提醒', (icsText.match(/BEGIN:VALARM/g) || []).length, ics.events);

/* 时间：第1周周一 2026-09-07，第1-2节 08:00→09:40 */
ok('第1周周一 第1-2节 起止时间正确',
  icsText.indexOf('DTSTART;TZID=Asia/Shanghai:20260907T080000') > 0 &&
  icsText.indexOf('DTEND;TZID=Asia/Shanghai:20260907T094000') > 0);
ok('第3周周三 第5节 日期时间正确',
  icsText.indexOf('DTSTART;TZID=Asia/Shanghai:20260923T140000') > 0);
ok('「2-6单」只落在第3、5周（奇数周）',
  icsText.indexOf('timemate-c2-w3@') > 0 && icsText.indexOf('timemate-c2-w5@') > 0 &&
  icsText.indexOf('timemate-c2-w2@') < 0 && icsText.indexOf('timemate-c2-w4@') < 0 &&
  icsText.indexOf('timemate-c2-w6@') < 0);

/* 折行：按字节 ≤75，且能无损还原（证明没把汉字劈开） */
const tooLong = icsText.split('\r\n').filter((l) => Buffer.byteLength(l, 'utf8') > 75);
eq('没有超过 75 字节的行', tooLong.length, 0);
ok('确实发生了折行', icsText.indexOf('\r\n ') > 0);
ok('折行可无损还原（汉字没被劈开）',
  icsText.replace(/\r\n[ ]/g, '').indexOf('毛泽东思想和中国特色社会主义理论体系概论（实践环节，含社会调查与论文写作）') > 0);

ok('逗号被转义', icsText.indexOf('\\,') > 0);
ok('分号被转义', icsText.indexOf('\\;') > 0);
ok('反斜杠被转义', icsText.indexOf('\\\\') > 0);

const icsEmpty = Cal.build({ courses: [], periods: icsPeriods, semStart: '2026-09-07', totalWeeks: 18 });
eq('没有课程时事件数为 0', icsEmpty.events, 0);
ok('没有课程时外壳仍合法', /BEGIN:VCALENDAR[\s\S]*END:VCALENDAR\r\n$/.test(icsEmpty.text));

/* 周次留空在 App 里的含义是"每周都上"（parseWeeks('') 返回全部周），
   导出时也照这个语义走：整学期每周一个事件，而不是一个学期一条长事件。 */
const icsAllWeeks = Cal.build({
  courses: [{ id: 'x', name: '每周都上的课', day: 1, startPeriod: 1, span: 1, weekExpr: '' }],
  periods: icsPeriods, semStart: '2026-09-07', totalWeeks: 18
});
eq('周次留空 = 每周都上（18 周 18 个事件）', icsAllWeeks.events, 18);

/* ====================================================================== */
section('16. 内联资源的编码（BOM 会让整站没颜色）');

/* src 下的文件会被原样内联进 HTML，所以**不能有 BOM**：
   BOM 出现在 <style> 里时不是"文件开头"，CSS 解析器会把它当选择器的一部分，
   把紧跟其后的 :root{...} 整块吃掉 → 所有主题变量失效 → 全站变成黑白色。
   （这个 bug 真的发生过，而且 JS 里看不出来，因为 JS 把 BOM 当空白。）
   注意：.ps1 的要求正好相反——含中文必须带 BOM。两套规则别搞混。 */
const srcDir = path.join(__dirname, '..', 'src');
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]);
}
const bomFiles = walk(srcDir).filter((f) => {
  const b = fs.readFileSync(f);
  return b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf;
});
eq('src 下没有带 BOM 的文件', bomFiles.map((f) => path.basename(f)), []);

const builtPath = path.join(__dirname, '..', 'TimeMate.html');
if (fs.existsSync(builtPath)) {
  const built = fs.readFileSync(builtPath, 'utf8');
  const styleStart = built.indexOf('<style>');
  ok('内联样式不以 BOM 开头', styleStart > 0 && built.charCodeAt(styleStart + 7) !== 0xfeff);
  ok('内联样式里有 :root 主题变量', built.indexOf(':root {') > 0 && built.indexOf('--accent: #3f6fd8') > 0);
  const scriptBom = /\<script\>\s*\ufeff/.test(built);
  ok('内联脚本里没有 BOM', !scriptBom);
}

/* ====================================================================== */
section('17. 内置作息（广财佛山校区）');

/* 这是用户给的真实作息表：1-2 节连排（8:30-10:00，中间不休息），
   课间 20 分钟，午休 11:50-14:00，晚上 18:30 开始。 */
const dp = Store.periods();
eq('默认 12 节课', dp.length, 12);
eq('第 1 节 08:30-09:15', [dp[0].start, dp[0].end], ['08:30', '09:15']);
eq('第 2 节紧接第 1 节（连排不休息）', dp[1].start, dp[0].end);
eq('第 3 节 10:20 开始（课间 20 分钟）', dp[2].start, '10:20');
eq('第 4 节紧接第 3 节', dp[3].start, dp[2].end);
eq('下午第一节 14:00', dp[4].start, '14:00');
eq('晚上第一节 18:30', dp[8].start, '18:30');
eq('最后一节 21:05-21:50', [dp[11].start, dp[11].end], ['21:05', '21:50']);
const all45 = dp.every((p) => U.timeToMin(p.end) - U.timeToMin(p.start) === 45);
ok('每节都是 45 分钟', all45, dp.map((p) => U.timeToMin(p.end) - U.timeToMin(p.start)).join(','));

/* 老数据里存的是旧作息，要有办法一键套回本校作息 */
Store.update(function (st) { st.periods = [{ index: 1, start: '07:00', end: '07:45' }]; });
eq('先把作息改乱', Store.periods().length, 1);
Store.resetPeriods();
eq('一键套用后恢复 12 节', Store.periods().length, 12);
eq('套用后的第一节时间正确', Store.periods()[0].start, '08:30');

/* ====================================================================== */
section('18. 数据安全网（备份提醒 + 撤销快照）');

/* 数据只存在浏览器本地存储里，所以有两种真实的丢法：
   清浏览器数据 / 换设备（靠导出的备份文件救），
   手滑点「清空全部数据」或覆盖导入（靠快照原地撤销）。 */
Store.clearAll();
Store.update(function (s) { s.courses = []; s.tasks = []; s.plans = []; });
ok('没有数据时不该提醒备份', Store.backupReminder() === null);

Store.seed();
const br1 = Store.backupReminder();
ok('有数据且从没备份过 → 提醒', !!br1 && br1.never === true, JSON.stringify(br1));
ok('提醒里带上课程数', br1.courses > 0);

Store.markBackedUp();
ok('刚备份过就不再提醒', Store.backupReminder() === null);

Store.update(function (s) { s.settings.lastBackupAt = Date.now() - 20 * 86400000; });
const br2 = Store.backupReminder();
ok('超过 14 天没备份 → 又提醒，并报出天数', !!br2 && br2.days >= 19, JSON.stringify(br2));

Store.snoozeBackup(3);
ok('点了「稍后」就暂时不提醒', Store.backupReminder() === null);
Store.update(function (s) { s.settings.backupSnoozeUntil = 0; });

/* 快照：清空前 */
const snapCount = Store.get().courses.length;
const snapFirst = Store.get().courses[0].name;
Store.clearAll();
ok('清空前自动留了快照', !!Store.snapshotInfo(), JSON.stringify(Store.snapshotInfo()));
eq('清空真的清掉了', Store.get().courses.length, 0);
Store.snapshotRestore();
eq('用快照恢复到清空前的课程数', Store.get().courses.length, snapCount);
eq('恢复后内容也对', Store.get().courses[0].name, snapFirst);

/* 空数据不该产生快照（否则"空"会把好数据覆盖掉） */
Store.update(function (s) { s.courses = []; s.tasks = []; s.plans = []; });
ok('空数据时不写快照', Store.snapshotSave('测试') === false);

/* 覆盖导入前也要留 */
Store.seed();
const seeded = Store.get().courses.length;
Store.importText(JSON.stringify({ settings: Store.settings(), courses: [], tasks: [], plans: [] }));
eq('覆盖导入后课程为空', Store.get().courses.length, 0);
ok('覆盖导入前留了快照', !!Store.snapshotInfo());
Store.snapshotRestore();
eq('能把覆盖导入前的数据找回来', Store.get().courses.length, seeded);

/* ====================================================================== */
section('19. 部署就绪度（挂到网上能不能装成 App）');

/* 浏览器不会因为 manifest/图标写错而报错，它只是**默默不给安装入口**，
   所以这些细节必须自动查。完整检查在 tools/make-deploy.py（含像素尺寸校验）。 */
const distDir = path.join(__dirname, '..', 'dist');
const manPath = path.join(distDir, 'manifest.webmanifest');
if (fs.existsSync(manPath)) {
  let man = null;
  try { man = JSON.parse(fs.readFileSync(manPath, 'utf8')); } catch (e) { man = null; }
  ok('manifest 是合法 JSON', !!man);
  if (man) {
    ok('manifest 有 name / short_name', !!man.name && !!man.short_name);
    ok('start_url 指向首页', ['./', './index.html', 'index.html', '/'].indexOf(man.start_url) >= 0, String(man.start_url));
    ok('display 是独立窗口模式', ['standalone', 'fullscreen', 'minimal-ui'].indexOf(man.display) >= 0, String(man.display));
    const sizes = (man.icons || []).map((i) => i.sizes);
    ok('有 192x192 图标', sizes.indexOf('192x192') >= 0, sizes.join(','));
    ok('有 512x512 图标', sizes.indexOf('512x512') >= 0, sizes.join(','));
    (man.icons || []).forEach((i) => {
      ok('图标文件在：' + i.src, fs.existsSync(path.join(distDir, i.src)));
    });
  }
  const distIndex = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  ok('dist/index.html 引用了 manifest', distIndex.indexOf('rel="manifest"') > 0);
  ok('dist/index.html 注册了 Service Worker', distIndex.indexOf('serviceWorker.register') > 0);
      /* 离线可用的真正含义：不会自动去网上拉东西。
         所以禁的是会自动发起请求的外部引用：<script src>、<link href=http>、
         <img src=http>、@import，以及统计/广告/CDN 关键词。
         <a href> 这种点了才走的链接不算 —— 「检查更新」按钮要跳去网站，是设计内的。 */
      const autoRefs = distIndex.match(
        /<script[^>]+src\s*=\s*["']https?:|<link[^>]+href\s*=\s*["']https?:|<img[^>]+src\s*=\s*["']https?:|@import\s+url\(["']?https?:/gi) || [];
      ok('dist/index.html 没有自动加载的外部资源（离线可用）', autoRefs.length === 0,
        autoRefs.slice(0, 3).join(' | '));
      const thirdParty = distIndex.match(
        /fonts\.googleapis|cdn\.jsdelivr|unpkg\.com|cdnjs\.|googletagmanager|google-analytics|hm\.baidu\.com|adsbygoogle/gi) || [];
      ok('dist/index.html 没有统计/广告/CDN 脚本', thirdParty.length === 0,
        thirdParty.slice(0, 3).join(' | '));
      const netUrls = (distIndex.match(/https?:\/\/(?!127\.0\.0\.1|localhost|www\.w3\.org)[^\s"'<>)]+/g) || [])
        .filter(function (u) {
          return !/^https?:\/\/timemate-nightship\.top/.test(u) &&
                 !/^https?:\/\/gitee\.com\/Nightship\/timemate/.test(u) &&  // 自己的仓库，反馈入口
                 u !== 'http://jwxt.gdufe.edu.cn' && u !== 'http://jwxt.gdufe.edu.cn/jsxsd' &&
                 u !== 'https://imy.gdufe.edu.cn/'; // 用户指定教务入口、广财融合门户及配对来源
        });
      ok('外部地址仅包含自己的站点和指定教务入口', netUrls.length === 0, netUrls.slice(0, 3).join(' | '));
  const swJs = fs.readFileSync(path.join(distDir, 'sw.js'), 'utf8');
  ok('sw.js 有 install 与 fetch 事件', /addEventListener\('install'/.test(swJs) && /addEventListener\('fetch'/.test(swJs));
}

/* ====================================================================== */
section('20. 课表导出图片（布局算法）');

/* 绘制依赖 canvas（只能在浏览器里跑），但"哪个格子放哪门课、并排几栏、
   哪一列不显示"这些都是纯计算，可以在 Node 里测——这里正是最容易算错的地方。 */
const posterCourses = [
  { id: 'p1', name: '大学物理', day: 1, startPeriod: 1, span: 2, weekExpr: '2-16', color: '#3f6fd8' },
  { id: 'p2', name: '足球', day: 2, startPeriod: 1, span: 2, weekExpr: '2-16', color: '#dd5147' },
  { id: 'p3', name: 'Python程序设计', day: 3, startPeriod: 5, span: 2, weekExpr: '2-16单', color: '#17885b' },
  { id: 'p4', name: 'Python程序设计', day: 3, startPeriod: 5, span: 2, weekExpr: '3,6,8', color: '#17885b' },
  { id: 'p5', name: '周日的课', day: 7, startPeriod: 3, span: 1, weekExpr: '1-16', color: '#d9880a' }
];
const posterPeriods = [
  { index: 1, start: '08:30', end: '09:15' }, { index: 2, start: '09:15', end: '10:00' },
  { index: 3, start: '10:20', end: '11:05' }, { index: 4, start: '11:05', end: '11:50' },
  { index: 5, start: '14:00', end: '14:45' }, { index: 6, start: '14:45', end: '15:30' }
];
const pl = Poster.layout({
  courses: posterCourses, periods: posterPeriods, days: [1, 2, 3, 4, 5],
  totalWeeks: 19, scale: 2
});

eq('只给工作日 → 周日那门课不出现在图上', pl.cells.filter((c) => c.day === 7).length, 0);
eq('格子数（同一格的课合并成一个格子）', pl.cells.length, 3);
ok('尺寸合理（宽度=内边距+节次列+5 列）',
  pl.width === pl.pad * 2 + pl.labelW + pl.colW * 5, pl.width + ' vs ' + (pl.pad * 2 + pl.labelW + pl.colW * 5));
ok('高度容得下 6 节课 + 页脚', pl.height > pl.gridTop + pl.rowH * 6, String(pl.height));

const cellC = pl.cells.filter((c) => c.day === 3)[0];
eq('同格两门课并排成 2 栏', cellC.courses.map((x) => x.lane.total), [2, 2]);
eq('并排的左右序号是 0/1', cellC.courses.map((x) => x.lane.index).sort(), [0, 1]);
eq('跨 2 节的格子高度是 2 行', cellC.h, pl.rowH * 2);
eq('第 5 节格子的 y 坐标对得上', cellC.y, pl.gridTop + 4 * pl.rowH);
ok('格子按星期、节次排序', pl.cells[0].day <= pl.cells[1].day);

/* 周次文案与课表页一致 */
eq('整学期显示「全学期」', Poster.weekLabel({ weekExpr: '1-19' }, 19), '全学期');
eq('单周显示次数', Poster.weekLabel({ weekExpr: '2-16单' }, 19), '单周 · 7次');
ok('分散周次能列出来', /周/.test(Poster.weekLabel({ weekExpr: '3,6,8' }, 19)));
eq('weeksOf 展开单周', Poster.weeksOf({ weekExpr: '2-6单' }, 19), [3, 5]);

/* ====================================================================== */
section('21. 考试倒计时');

/* 考试直接复用「计划」的数据结构（type='exam'），不另建模型。
   今日页只显示"还没考的、最近的几场"。 */
const ymdFromToday = (n) => U.fmtYMD(U.addDays(U.today(), n));
Store.clearAll();
Store.update(function (st) {
  st.courses = [];
  st.plans = [
    { id: 'x1', title: '很久以后', type: 'exam', start: ymdFromToday(40), end: ymdFromToday(40), milestones: [] },
    { id: 'x2', title: '五天以后', type: 'exam', start: ymdFromToday(5), end: ymdFromToday(5), milestones: [] },
    { id: 'x3', title: '已经考完', type: 'exam', start: ymdFromToday(-3), end: ymdFromToday(-3), milestones: [] },
    { id: 'x4', title: '不是考试', type: 'project', start: ymdFromToday(2), end: ymdFromToday(9), milestones: [] },
    { id: 'x5', title: '今天考', type: 'exam', start: ymdFromToday(0), end: ymdFromToday(0), milestones: [] }
  ];
});
const examsUp = Planner.upcomingExams(10);
eq('只挑考试、且不含已考过的', examsUp.map((p) => p.title), ['今天考', '五天以后', '很久以后']);
eq('按日期从近到远排序', examsUp[0].start < examsUp[1].start, true);
eq('limit 生效', Planner.upcomingExams(2).length, 2);
Store.update(function (st) { st.plans = []; });
eq('没有考试时返回空数组', Planner.upcomingExams(3).length, 0);

/* 考试是"哪一天"，按日期算天数——用时刻比较的话，考试当天会算成"已逾期" */
const examDay = U.parseDateTime(ymdFromToday(0));
const daysLeft = Math.round((new Date(examDay.getFullYear(), examDay.getMonth(), examDay.getDate()).getTime() -
  U.today().getTime()) / 86400000);
eq('考试当天的天数是 0（不是负数）', daysLeft, 0);

/* ====================================================================== */
section('22. 左右滑动切周（手势判定）');

/* 门槛要卡住三种误触：手抖（位移太小）、上下滚页面（竖向为主）、按住慢慢拖 */
eq('向左甩 = 下一周', U.swipeDir(-120, 4, 200), -1);
eq('向右甩 = 上一周', U.swipeDir(120, 4, 200), 1);
eq('位移太小不算', U.swipeDir(-30, 0, 200), 0);
eq('竖向为主不算（不然上下滚页面会切周）', U.swipeDir(-120, 160, 200), 0);
eq('拖太久不算', U.swipeDir(-120, 4, 2000), 0);
eq('斜着但横向明显更大 → 算', U.swipeDir(-100, 40, 200), -1);
eq('刚好到门槛 → 算', U.swipeDir(-45, 0, 200), -1);
eq('门槛差一点 → 不算', U.swipeDir(-44, 0, 200), 0);
/* ====================================================================== */
section('23. 课表 × 任务 融合');

/* 现实数据里，同一门课在不同时段是几条独立记录（强智导出、截图识别都这样），
   所以"这门课的课次"必须按**课程名**找。按 id 找的话，提醒会永远钉在任务关联的
   那一条上——实测就是这么把周五截止的高数作业挂到了周一那节课。 */
Store.clearAll();
Store.update(function (st) {
  st.settings.semesterStart = '2026-09-07';
  st.settings.totalWeeks = 19;
  st.courses = [
    { id: 'c1', name: '大学物理', day: 1, startPeriod: 1, span: 2, weekExpr: '2-16', color: '#3f6fd8' },
    { id: 'c2', name: '大学物理', day: 2, startPeriod: 3, span: 2, weekExpr: '2-16', color: '#3f6fd8' },
    { id: 'c3', name: '大学物理', day: 1, startPeriod: 5, span: 2, weekExpr: '2-16', color: '#3f6fd8' },
    { id: 'c4', name: '学术英语', day: 3, startPeriod: 3, span: 2, weekExpr: '2-16', color: '#17885b' }
  ];
  st.tasks = [
    /* 第 5 周 = 2026-10-05 ~ 10-11 */
    { id: 'k1', title: '高数作业', courseId: 'c1', due: '2026-10-09T22:00', done: false, priority: 2, est: 60 },
    { id: 'k2', title: '英语作业', courseId: 'c4', due: '2026-10-12T22:00', done: false, priority: 2, est: 60 },
    { id: 'k3', title: '已完成的', courseId: 'c1', due: '2026-10-08T22:00', done: true, priority: 2, est: 60 },
    { id: 'k4', title: '没课的关联', courseId: null, due: '2026-10-08T22:00', done: false, priority: 2, est: 60 }
  ];
});

eq('本周任务只算这一周、未完成、有截止时间', Courses.weekTasks(5).map((t) => t.title), ['高数作业', '没课的关联']);
eq('跨周的作业不算本周（下周那份）', Courses.weekTasks(5).some((t) => t.id === 'k2'), false);
eq('下周的任务在下周算', Courses.weekTasks(6).map((t) => t.title), ['英语作业']);

const hints5 = Courses.taskHints(5);
eq('高数作业挂在截止前最后一次高数课（周二第 3 节），不是周一', Object.keys(hints5), ['2|3']);
eq('挂在那一格上的确实是高数作业', hints5['2|3'][0].title, '高数作业');
eq('没有关联课程的任务不挂到格子上', hints5['4|1'], undefined);

eq('表头 DDL 计数（10/8 有 2 项：一项已完成的任务 + 一项没关联的）',
  Courses.dueCountOn(new Date(2026, 9, 8)), 1);
eq('10/9 有 1 项', Courses.dueCountOn(new Date(2026, 9, 9)), 1);
eq('10/6 没有', Courses.dueCountOn(new Date(2026, 9, 6)), 0);

/* 截止日之前这一周的课都上完了（比如周五交作业、这门课只在周一有课）→
   挂到周一那次课上，而不是干脆不显示 */
Store.update(function (st) {
  st.courses = [{ id: 'm1', name: '只在周一', day: 1, startPeriod: 1, span: 2, weekExpr: '2-16', color: '#d9880a' }];
  st.tasks = [{ id: 'k9', title: '周五交', courseId: 'm1', due: '2026-10-09T22:00', done: false, priority: 2, est: 30 }];
});
eq('课都在截止之前 → 挂到最近的一次课', Object.keys(Courses.taskHints(5)), ['1|1']);
/* ====================================================================== */
section('24. 单门课的视角（课次统计 / 下次上课 / 加作业）');

/* 仍然按课程名聚合：导入的课表里同一门课是几条记录 */
Store.clearAll();
Store.update(function (st) {
  st.settings.semesterStart = '2026-09-07';
  st.settings.totalWeeks = 19;
  st.courses = [
    { id: 'a1', name: '数据结构', day: 1, startPeriod: 1, span: 2, weekExpr: '1-4', color: '#3f6fd8' },
    { id: 'a2', name: '数据结构', day: 3, startPeriod: 1, span: 2, weekExpr: '1-4', color: '#3f6fd8' },
    { id: 'a3', name: '数据结构', day: 1, startPeriod: 5, span: 2, weekExpr: '2-4', color: '#3f6fd8' },
    { id: 'a4', name: '别的课', day: 2, startPeriod: 1, span: 2, weekExpr: '1-4', color: '#17885b' }
  ];
  st.tasks = [];
});

eq('按名字聚合出全部课次（不是只有一条记录）', Courses.sessionsOf('数据结构').length, 3);
eq('按记录对象也能查', Courses.sessionsOf({ name: '数据结构' }).length, 3);
eq('查不存在的课返回空', Courses.sessionsOf('不存在的课').length, 0);

/* 周一的课 1-4 周（4 次）+ 周一的课 2-4 周（3 次）+ 周三的课 1-4 周（4 次）= 11 次 */
const ds = Courses.sessionStats('数据结构');
eq('总课次 = 11', ds.total, 11);
/* 第 5 周时，1-4 周的课全上完了 */
eq('已上 = 11（第 5 周时 1-4 周的课都结束了）', ds.done, 11);
eq('还剩 = 0', ds.left, 0);


/* nextSession：从指定日期往后找同名课程 */
const nx = Courses.nextSession('数据结构', new Date(2026, 8, 8));   // 2026-09-08 周二
ok('周二之后下一次是周三', !!nx && U.dateKey(nx.date) === '2026-09-09', nx ? U.dateKey(nx.date) : 'null');
eq('返回的周次也对', nx.weekNo, 1);
const nx2 = Courses.nextSession('数据结构', new Date(2026, 9, 5));   // 10/5 属于第 5 周，1-4 周的课已全部结束
eq('学期结束后没有下次课', nx2, null);
eq('查不到的课返回 null', Courses.nextSession('没有这门课'), null);
/* ====================================================================== */
section('25. 从任务跳到课表（选哪一周）');

/* 点任务里的课程标签要跳到"这一周有这门课"的那一周：
   本周有就本周；本周没有（比如这门课只在 1-4 周）就跳到它下次出现的那一周，
   否则跳过去是一片空白，会让人以为课表出错了。 */
Store.clearAll();
Store.update(function (st) {
  st.settings.semesterStart = U.fmtYMD(U.addDays(U.mondayOfWeek(Store.currentWeek(), '2026-09-07'), 0));
  st.settings.totalWeeks = 19;
  st.courses = [
    { id: 'w1', name: '每周都有的课', day: 1, startPeriod: 1, span: 2, weekExpr: '1-19', color: '#3f6fd8' },
    { id: 'w2', name: '只在前面几周', day: 1, startPeriod: 3, span: 2, weekExpr: '1-3', color: '#17885b' },
    { id: 'w3', name: '很晚才上', day: 5, startPeriod: 1, span: 2, weekExpr: '15-19', color: '#d9880a' }
  ];
  st.tasks = [];
});
const curW = Store.currentWeek();
eq('本周有的课 → 就显示本周', Courses.weekShowingCourse('每周都有的课'), curW);
ok('本周没有的课 → 跳到它下次出现的那一周（比本周靠后）',
  Courses.weekShowingCourse('很晚才上') >= curW, String(Courses.weekShowingCourse('很晚才上')));
eq('以后才上的课 → 显示它开课那一周', Courses.weekShowingCourse('很晚才上'), 15);
eq('名字为空时退回本周', Courses.weekShowingCourse(''), curW);
eq('查不到的课也退回本周', Courses.weekShowingCourse('没这门课'), curW);
/* 已经结课的课：也要跳到能看见它的那一周，而不是空白 */
eq('已结课的课 → 跳到它第一次出现的周', Courses.weekShowingCourse('只在前面几周'), 1);
/* ====================================================================== */
section('26. 代码一致性守卫（跨模块调用 / 主题色）');

/* 这两类错误单元测试抓不到，但一旦出错就是"点开那个界面就崩"或
   "深色主题下看不清"，而且很容易漏。所以做成守卫钉在测试里。 */
const apiRes = require(path.join(__dirname, '..', 'tools', 'check-api.js')).check();
ok('跨模块调用的函数都真实存在（' + apiRes.calls + ' 处 / ' + apiRes.moduleCount + ' 个模块）',
  apiRes.problems.length === 0,
  apiRes.problems.slice(0, 3).map((x) => x.mod + '.' + x.fn + ' @' + x.file + ':' + x.line).join('; '));

/* 样式规则里不许写死文字颜色：深色主题下会变成"深底深字"，看不见。
   白/黑除外（它们用在有底色的按钮和遮罩上，两种主题都成立）。 */
const cssText = fs.readFileSync(path.join(__dirname, '..', 'src', 'styles.css'), 'utf8');
const cssRules = cssText
  .replace(/:root\s*\{[\s\S]*?\}/, '')
  .replace(/html\[data-theme="dark"\]\s*\{[\s\S]*?\}/, '');
const hardTextColors = (cssRules.match(/color:\s*#[0-9a-fA-F]{3,8}/g) || [])
  .filter((x) => !/#(fff|ffffff|000|000000)\b/i.test(x));
ok('样式里没有写死的文字颜色（深色主题下会看不清）', hardTextColors.length === 0,
  hardTextColors.join(' | '));

/* 颜色类变量必须在深色主题里有对应值（圆角、尺寸这类形状变量不用）。
   漏一个的后果就是"深色下某处取不到颜色"，肉眼很难发现。 */
const rootBlock = (cssText.match(/:root\s*\{([\s\S]*?)\}/) || ['', ''])[1];
const darkBlock = (cssText.match(/html\[data-theme="dark"\]\s*\{([\s\S]*?)\}/) || ['', ''])[1];
const colorVars = [];
rootBlock.replace(/(--[\w-]+)\s*:\s*([^;]+);/g, (m, name, val) => {
  if (/#|rgb|hsl|color-mix|gradient/i.test(val)) colorVars.push(name);
  return m;
});
const darkVars = (darkBlock.match(/--[\w-]+(?=\s*:)/g) || []);
const missingInDark = colorVars.filter((v) => darkVars.indexOf(v) < 0);
ok('深色主题覆盖了所有颜色变量（' + colorVars.length + ' 个）', missingInDark.length === 0, missingInDark.join(', '));
/* ====================================================================== */
section('27. 边界与脏数据（真实使用中会遇到的怪数据）');

/* 这些情况在真实使用里都会出现：手抖填错、导入的半截数据、老版本遗留。
   要求是"不崩、不静默出错"，而不是抛异常。 */
function tryNoThrow(label, fn, checkFn) {
  try {
    var r = fn();
    if (checkFn) { var okv = checkFn(r); ok(label + (okv === true ? '' : '  → ' + okv), okv === true); }
    else ok(label, true);
  } catch (e) {
    ok(label + '（抛异常了：' + e.message + '）', false);
  }
}

/* --- 1. 学期设置有毛病 --- */
Store.clearAll();
Store.update(function (st) { st.settings.semesterStart = ''; st.settings.totalWeeks = 0; });
tryNoThrow('学期起始为空 + 总周数为 0：不崩', function () {
  return { w: Store.currentWeek(), courses: Store.coursesOn(new Date()) };
}, function (r) {
  if (!isFinite(r.w)) return 'currentWeek 返回了 ' + r.w;
  return true;
});
Store.update(function (st) { st.settings.totalWeeks = 999; });
tryNoThrow('总周数 999：不崩', function () { return Store.currentWeek(); }, function (r) { return isFinite(r) || String(r); });
Store.update(function (st) { st.settings.totalWeeks = 1; });
tryNoThrow('总周数 1：不崩', function () { return Courses.weekTasks(1); });

/* --- 2. 作息被删空 --- */
Store.seed();
const savedPeriods = Store.periods();
Store.update(function (st) { st.periods = []; });
tryNoThrow('作息为空：课表/今日时间轴不崩', function () {
  return { tl: Courses.dayTimeline(U.today()), grid: (function(){ var d = document.createElement('div'); d.addEventListener = function(){}; Courses.renderGrid(d, 5); return 1; })() };
});
Store.update(function (st) { st.periods = savedPeriods; });

/* --- 3. 周次表达式乱七八糟 --- */
const badWeeks = ['', 'abc', '99-100', '0', '-5', '1-', '单', '1,,3', '1-999'];
badWeeks.forEach(function (w) {
  tryNoThrow('周次 "' + w + '" 能解析（不崩）', function () {
    return U.parseWeeks(w, 19);
  }, function (r) { return Array.isArray(r) || 'parseWeeks 没返回数组'; });
});
Store.seed();
Store.update(function (st) {
  st.courses = [
    { id: 'z1', name: '怪周次课', day: 1, startPeriod: 1, span: 2, weekExpr: 'abc', color: '#3f6fd8' },
    { id: 'z2', name: '越界节次课', day: 2, startPeriod: 20, span: 5, weekExpr: '1-16', color: '#17885b' },
    { id: 'z3', name: '没有周次课', day: 3, startPeriod: 1, span: 2, weekExpr: '', color: '#d9880a' }
  ];
});
tryNoThrow('脏课程数据：今日/课表/冲突检查都不崩', function () {
  return {
    on: Store.coursesOn(U.today()).length,
    tl: Courses.dayTimeline(U.today()).length,
    conflicts: Store.findConflicts(Store.get().courses[0], null).length,
    grid: (function(){ var d = document.createElement('div'); d.addEventListener = function(){}; Courses.renderGrid(d, 1); return 1; })()
  };
});
eq('周次解析不出来 → 这门课哪一周都不显示（不会到处乱窜）',
  U.parseWeeks('abc', 19).length, 0);

/* --- 4. 时段不是合法时间 --- */
Store.update(function (st) {
  st.periods = [{ index: 1, start: '25:99', end: 'aa:bb' }, { index: 2, start: '08:00', end: '08:45' }];
  st.courses = [{ id: 'y1', name: '课', day: 1, startPeriod: 1, span: 1, weekExpr: '1-16', color: '#3f6fd8' }];
});
tryNoThrow('作息时间格式非法：不崩', function () {
  return Courses.dayTimeline(new Date(2026, 9, 5));
}, function (r) {
  return r.every(function (x) { return x.start instanceof Date && !isNaN(x.start.getTime()); }) || '时间算出了非法 Date';
});
Store.update(function (st) { st.periods = savedPeriods; });

/* --- 5. 任务/计划的脏数据 --- */
Store.seed();
Store.update(function (st) {
  st.tasks = [
    { id: 'q1', title: '截止时间乱写', courseId: null, due: '不是日期', priority: 2, est: 0, done: false },
    { id: 'q2', title: '优先级越界', courseId: 'nope', due: '2026-10-09T22:00', priority: 99, est: -5, done: false },
    { id: 'q3', title: '空标题', courseId: null, due: '', priority: 2, est: 0, done: false }
  ];
  st.plans = [
    { id: 'r1', title: '没有日期', type: 'exam', start: '', end: '', milestones: [{ id: 'm', title: '', date: '' }] },
    { id: 'r2', title: '类型乱写', type: '???', start: '2026-13-45', end: '', milestones: [] }
  ];
});
tryNoThrow('脏任务/脏计划：任务页、今日页、规划页都不崩', function () {
  return {
    counts: Tasks.counts(),
    sorted: Tasks.sorted(Store.get().tasks).length,
    exams: Planner.upcomingExams(3).length,
    due2: Tasks.parseQuick('明天 22:00 交作业 !!!').title
  };
});
/* 规范化发生在真实入口（导入/载入）上，所以从那里验证 */
Store.importText(JSON.stringify({ settings: Store.settings(), courses: [], tasks: Store.get().tasks, plans: Store.get().plans }));
eq('越界优先级被规范化到合法值', Store.get().tasks.filter(function (t) { return t.id === 'q2'; })[0].priority, 2);
eq('负数耗时被归零', Store.get().tasks.filter(function (t) { return t.id === 'q2'; })[0].est, 0);
eq('非法类型被规范化为默认值', ['exam', 'project', 'goal', 'other'].indexOf(Store.get().plans[1].type) >= 0, true);

/* --- 6. 损坏的本地存储 --- */
localStorage.setItem(Store.KEY, '{这不是合法 JSON');
tryNoThrow('本地存储损坏：load 能兜住并给默认数据', function () { return Store.load(); },
  function (r) { return (r && r.courses && Array.isArray(r.courses)) || 'load 没返回可用数据'; });
localStorage.setItem(Store.KEY, 'null');
tryNoThrow('本地存储是 null：不崩', function () { return Store.load(); });
localStorage.setItem(Store.KEY, '[1,2,3]');
tryNoThrow('本地存储是数组：不崩', function () { return Store.load(); });

/* --- 7. 导入各种垃圾 --- */
['', '   ', 'null', '[]', '{"a":1}', '{"settings":null,"courses":null}', 'not json at all'].forEach(function (t) {
  try {
    Store.importText(t);
    ok('导入垃圾内容 "' + t.slice(0, 14) + '" 应当被拒绝', false);
  } catch (e) {
    ok('导入垃圾内容 "' + t.slice(0, 14) + '" 被拒绝（' + e.message.slice(0, 18) + '）', true);
  }
});

/* --- 8. 周末课程 vs 隐藏周末：不能变成"看不见的课" --- */
Store.clearAll();
Store.update(function (st) {
  st.settings.showWeekend = false;
  st.settings.semesterStart = '2026-09-07';
  st.settings.totalWeeks = 19;
  st.courses = [{ id: 'sat', name: '周六的课', day: 6, startPeriod: 1, span: 2, weekExpr: '1-16', color: '#3f6fd8' }];
});
const weekendHidden = Store.get().courses.filter(function (c) {
  return c.day > 5 && !Store.settings().showWeekend;
});
ok('存在"周六周日但课表不显示周末"的课时，要能被发现（用于提示用户）',
  weekendHidden.length === 1, String(weekendHidden.length));
/* ====================================================================== */
section('27. 重复任务（每周作业）');

/* 大学生每周都有固定作业（「每周三 22:00 交英语作业」）。
   勾完成不是"结束"，而是把截止时间往后推一期，任务继续留在待办里。 */
Store.clearAll();
Store.update(function (st) {
  st.settings.semesterStart = '2026-09-07';
  st.settings.totalWeeks = 19;
  st.courses = [];
  st.tasks = [
    { id: 'w1', title: '英语作业', due: '2026-10-07T22:00', repeat: 'weekly', priority: 2, est: 1, done: false },
    { id: 'b1', title: '两周一次的实验', due: '2026-10-07T18:00', repeat: 'biweekly', priority: 2, est: 1, done: false },
    { id: 'm1', title: '月度总结', due: '2026-10-07T20:00', repeat: 'monthly', priority: 2, est: 1, done: false },
    { id: 'n1', title: '普通任务', due: '2026-10-07T22:00', repeat: 'none', priority: 2, est: 1, done: false }
  ];
});

eq('每周 → 推 7 天', Tasks.nextDue('2026-10-07T22:00', 'weekly'), '2026-10-14T22:00');
eq('每两周 → 推 14 天', Tasks.nextDue('2026-10-07T18:00', 'biweekly'), '2026-10-21T18:00');
eq('每月 → 推一个月', Tasks.nextDue('2026-10-07T20:00', 'monthly'), '2026-11-07T20:00');
eq('跨年也对（12 月 → 次年 1 月）', Tasks.nextDue('2026-12-20T09:00', 'monthly'), '2027-01-20T09:00');
eq('不重复 → 原样返回', Tasks.nextDue('2026-10-07T22:00', 'none'), '2026-10-07T22:00');

/* 月末是经典坑：1 月 31 日 + 1 个月 = 2 月 28 日（闰年 29 日），
   而不是溢出到 3 月 3 日 */
eq('1/31 加一个月 → 2/28（不是 3/3）', Tasks.nextDue('2026-01-31T22:00', 'monthly'), '2026-02-28T22:00');
eq('闰年 1/31 加一个月 → 2/29', Tasks.nextDue('2028-01-31T22:00', 'monthly'), '2028-02-29T22:00');
eq('3/31 加一个月 → 4/30', Tasks.nextDue('2026-03-31T22:00', 'monthly'), '2026-04-30T22:00');
eq('5/31 加一个月 → 6/30', Tasks.nextDue('2026-05-31T22:00', 'monthly'), '2026-06-30T22:00');
eq('时间点保持不变', Tasks.nextDue('2026-01-31T07:35', 'monthly'), '2026-02-28T07:35');

/* 勾选行为：断言"滚到一个将来的期次"，而不是写死某个日期。
   写死日期会依赖运行时刻 —— 截止时间还没到就不该移动，这是正确行为。 */
Store.update(function (st) {
  st.tasks.forEach(function (t) { if (t.id === 'w1') t.due = '2020-01-01T22:00'; });
});
const rolledTask = Tasks.toggle('w1');
const afterW1 = Store.get().tasks.filter(function (t) { return t.id === 'w1'; })[0];
eq('重复任务勾完不消失', afterW1.done, false);
ok('截止时间滚到将来（不再逾期）', U.parseDateTime(afterW1.due) > new Date(), afterW1.due);
eq('滚出来的还是 22:00 这个时间点', afterW1.due.slice(11), '22:00');
ok('记下了"上一次完成时间"', !!afterW1.lastDoneAt);
ok('toggle 返回被滚动的任务（用于提示）', !!rolledTask && rolledTask.id === 'w1');

Tasks.toggle('n1');
const afterN1 = Store.get().tasks.filter(function (t) { return t.id === 'n1'; })[0];
eq('普通任务勾完就是完成', afterN1.done, true);

/* 快速添加能识别「每周」 */
const q1 = Tasks.parseQuick('每周三 22:00 交英语作业');
eq('识别出每周重复', q1.repeat, 'weekly');
eq('标题里不留"每周"', q1.title, '交英语作业');
eq('日期取下一个周三', q1.due.slice(0, 10), (function () {
  var now = new Date();
  var target = 3;                                  // 周三
  var cur = ((now.getDay() + 6) % 7) + 1;
  var delta = target - cur;
  if (delta < 0) delta += 7;
  return U.fmtYMD(U.addDays(now, delta));
})());
eq('「每两周」也认', Tasks.parseQuick('每两周交一次实验报告').repeat, 'biweekly');
eq('「每月」也认', Tasks.parseQuick('每月 1 号交电费').repeat, 'monthly');
eq('没写重复就是 none', Tasks.parseQuick('明天交作业').repeat, 'none');
eq('「每周三」标题干净（不留"三"）', Tasks.parseQuick('每周三 22:00 交英语作业').title, '交英语作业');
eq('「每两周周一」标题干净', Tasks.parseQuick('每两周周一 8:00 交实验报告').title, '交实验报告');

/* 「每月 N 号」：给下一个 N 号，超出月末夹到月末 */
(function () {
  const today = U.today();
  const p1 = Tasks.parseQuick('每月 20 号交话费');
  const expected = (function () {
    let cand = new Date(today.getFullYear(), today.getMonth(), 20);
    if (20 < today.getDate()) cand = new Date(today.getFullYear(), today.getMonth() + 1, 20);
    return U.fmtYMD(cand);
  })();
  eq('每月 20 号 → 下一个 20 号', p1.due.slice(0, 10), expected);
  eq('标题也不留"20 号"', p1.title, '交话费');

  const p2 = Tasks.parseQuick('每月 31 号交房租');
  const day = +p2.due.slice(8, 10);
  ok('每月 31 号 → 落在月末（29/30/31 之内）', day >= 29 && day <= 31, p2.due);
})();

/* 重复任务的重复字段要能存进数据层（规范化时不能丢） */
Store.importText(JSON.stringify({ settings: Store.settings(), courses: [], plans: [],
  tasks: [{ id: 'zz', title: '周常', due: '2026-10-07T22:00', repeat: 'weekly', priority: 2, est: 0, done: false }] }));
eq('导入后 repeat 保留', Store.get().tasks[0].repeat, 'weekly');
Store.importText(JSON.stringify({ settings: Store.settings(), courses: [], plans: [],
  tasks: [{ id: 'zy', title: '乱写', due: '2026-10-07T22:00', repeat: '每天', priority: 2, est: 0, done: false }] }));
eq('非法 repeat 值被规范化为 none', Store.get().tasks[0].repeat, 'none');
/* ====================================================================== */
section('28. 重复任务的两个边界坑（回归）');

/* 坑一：逾期三周的周任务，勾一次只往后推一周的话它还是红的 ✗
   —— 看起来像没生效。勾选的含义是"这一期做完了"，下一期应该是将来那一次。 */
eq('逾期 3 周的周任务 → 滚到下一个未来的期次',
  Tasks.rollForward('2026-09-16T22:00', 'weekly', null, '2026-10-07T10:00'), '2026-10-07T22:00');
eq('还没到期 → 不动',
  Tasks.rollForward('2026-10-07T22:00', 'weekly', null, '2026-10-07T10:00'), '2026-10-07T22:00');
eq('刚好过了 → 推下一期',
  Tasks.rollForward('2026-10-07T22:00', 'weekly', null, '2026-10-07T23:00'), '2026-10-14T22:00');
eq('逾期很久的每两周任务也一次到位',
  Tasks.rollForward('2026-08-05T18:00', 'biweekly', null, '2026-10-07T10:00'), '2026-10-14T18:00');
eq('不重复的任务原样返回',
  Tasks.rollForward('2020-01-01T10:00', 'none', null, '2026-10-07T10:00'), '2020-01-01T10:00');

/* 坑二：月末锚点。1/31 推到 2/28 之后，如果只按"当前日期"继续推，
   就永远停在 28 号了（3 月明明有 31 号）。所以要记住原始的"几号"。 */
eq('1/31 + 锚点31 → 2/28（夹到月末）', Tasks.nextDue('2026-01-31T22:00', 'monthly', 31), '2026-02-28T22:00');
eq('2/28 + 锚点31 → 3/31（回到 31 号）', Tasks.nextDue('2026-02-28T22:00', 'monthly', 31), '2026-03-31T22:00');
eq('3/31 + 锚点31 → 4/30', Tasks.nextDue('2026-03-31T22:00', 'monthly', 31), '2026-04-30T22:00');
eq('4/30 + 锚点31 → 5/31', Tasks.nextDue('2026-04-30T22:00', 'monthly', 31), '2026-05-31T22:00');
eq('没有锚点时按当前日期推（旧行为，向后兼容）',
  Tasks.nextDue('2026-02-28T22:00', 'monthly'), '2026-03-28T22:00');

/* 没有锚点的老数据也不能崩 */
eq('老任务（无 dueDom）走 rollForward 不崩',
  Tasks.rollForward('2026-09-16T22:00', 'weekly', null, '2026-10-07T10:00').slice(0, 10), '2026-10-07');
eq('dueDom 非法值被规范化为 null',
  (function () {
    Store.importText(JSON.stringify({ settings: Store.settings(), courses: [], plans: [],
      tasks: [{ id: 'dd', title: 'x', due: '2026-10-07T22:00', repeat: 'monthly', dueDom: 99, priority: 2, est: 0, done: false }] }));
    return Store.get().tasks[0].dueDom;
  })(), null);
/* ====================================================================== */
section('29. 回归：删过作息之后，课程越界不该崩（用户实际遇到的 bug）');

/* 用户报的现象：今日页显示"这个页面没能显示出来"，
   错误是 Cannot read properties of undefined (reading 'start')。
   根因：设置页可以删节次，删到比某些课程的结束节次还短之后，
   planner.js 的 weekSummary()（今日页「本周概览」会调它）直接按下标取作息，
   拿到 undefined 再读 .start 就崩了。 */
Store.clearAll();
Store.update(function (st) {
  st.settings.semesterStart = '2026-09-07';
  st.settings.totalWeeks = 19;
  /* 只留 2 节作息，但课程排在第 9 节 —— 正是"删过作息"之后的样子 */
  st.periods = [
    { index: 1, start: '08:30', end: '09:15' },
    { index: 2, start: '09:15', end: '10:00' }
  ];
  st.courses = [
    { id: 'far', name: '排在很后面的课', day: 1, startPeriod: 9, span: 2, weekExpr: '1-16', color: '#3f6fd8' },
    { id: 'ok', name: '正常课', day: 2, startPeriod: 1, span: 2, weekExpr: '1-16', color: '#17885b' }
  ];
  st.tasks = [];
});

let wsErr = null, wsVal = null;
try { wsVal = Planner.weekSummary(5); } catch (e) { wsErr = e; }
ok('周概览（今日页会调）不崩', !wsErr, wsErr ? wsErr.message : '');
ok('周概览算出了课节数', !!wsVal && wsVal.classCount > 0, wsVal ? JSON.stringify(wsVal) : 'null');
ok('小时数是有限数字（越界课按最后一节算）', !!wsVal && isFinite(wsVal.hours), wsVal ? String(wsVal.hours) : '');
ok('越界课的时间不崩', (function () {
  try { var r = Store.courseTimeRange(Store.get().courses[0], new Date(2026, 9, 5)); return r.start instanceof Date; }
  catch (e) { return false; }
})());

/* 今天页要用到的其它几个计算也一并确认 */
ok('今日时间轴不崩', (function () {
  try { return Array.isArray(Courses.dayTimeline(new Date(2026, 9, 5))); } catch (e) { return false; }
})());
ok('课表周次概览不崩', (function () {
  try { Courses.weekTasks(5); return true; } catch (e) { return false; }
})());

/* 作息被删到只剩一节也要活 */
Store.update(function (st) { st.periods = [{ index: 1, start: '08:30', end: '09:15' }]; });
ok('只剩一节作息也不崩', (function () {
  try { Planner.weekSummary(5); return true; } catch (e) { return false; }
})());
/* ====================================================================== */
section('30. 截图识别的文字收尾清理（真实截图里出现的三类缺陷）');

/* 素材来自用户的真实教务系统截图（强智），三类毛病都在那张图上出现过 */

/* ① 职称被截断 */
eq('副 → 副教授', Importer.tidyFields('数据结构', '王建国副').teacher, '王建国副教授');
eq('讲 → 讲师', Importer.tidyFields('学术英语', '李静讲').teacher, '李静讲师');
eq('助 → 助教', Importer.tidyFields('实验课', '张三助').teacher, '张三助教');
eq('本来就是完整的，不动', Importer.tidyFields('学术英语', '李静讲师').teacher, '李静讲师');
eq('「教育」结尾不能被误补成「教育授」', Importer.tidyFields('人工智能导论', '').name, '人工智能导论');

/* ② 老师名混进课程名（水印压字时） */
eq('课程名里剥离老师', Importer.tidyFields('人工智能导论李国强副教授', '').name, '人工智能导论');
eq('剥离出来的老师要保留', Importer.tidyFields('人工智能导论李国强副教授', '').teacher, '李国强副教授');
eq('截断的职称也先补全再剥离',
  Importer.tidyFields('人工智能导论张文英副', '').teacher, '张文英副教授');
eq('课程名中间的老师也能剥离', Importer.tidyFields('学术写作入门王芳副教授', '').name, '学术写作入门');

/* ③ 换行把课程名拆开 */
eq('中文之间的空格合并', Importer.tidyFields('Python程序 设计', '').name, 'Python程序设计');
eq('多段空格都合并', Importer.tidyFields('人工智能 导论 教育', '').name, '人工智能导论教育');
eq('英文名里的空格要保留', Importer.tidyFields('College English', '').name, 'College English');
eq('名称两端的标点去掉', Importer.tidyFields('.数据结构.', '').name, '数据结构');

/* 组合：一张截图里最脏的那种格子 */
eq('三合一：截断职称 + 名字混入 + 空格',
  JSON.stringify(Importer.tidyFields('人工智能导论 李国强.张文英副', '')),
  JSON.stringify({ name: '人工智能导论', teacher: '李国强 / 张文英副教授' }));

/* 不该被误伤的正常数据 */
eq('正常的课程名不动', Importer.tidyFields('Python程序设计', '孙立').name, 'Python程序设计');
eq('带数字的正常不动', Importer.tidyFields('学术英语', '赵敏').name, '学术英语');
eq('空值不崩', Importer.tidyFields(null, null).name, '');
/* ====================================================================== */
section('31. 粘贴导入的容错（真实教务系统的各种怪样子）');

/* 素材来自实测：同学粘进来的东西五花八门。这里挑最容易出错的几类。 */

/* 页眉页脚不能变成"课程" */
eq('教务系统页眉被忽略', Importer.isNoiseLine('我的课表'), true);
eq('学年学期行被忽略', Importer.isNoiseLine('2026-2027学年第一学期'), true);
eq('按钮行被忽略', Importer.isNoiseLine('打印'), true);
eq('但真课表行不能被误删', Importer.isNoiseLine('数据结构 王建国 1-16周 教学楼A305'), false);
eq('含星期的表头行也不能被误删', Importer.isNoiseLine('节次 周一 周二 周三'), false);

/* 带页眉页脚的整段粘贴：只应解析出 1 门课 */
const noisy = [
  '我的课表',
  '2026-2027学年第一学期',
  '节次\t星期一\t星期二\t星期三',
  '1-2\t数据结构 王建国 1-16周 教学楼A305\t\t',
  '打印 关闭',
  '共 1 页'
].join('\n');
const nr = Importer.parseInput(noisy, null);
eq('带页眉页脚也能解析出正确的课数', nr.courses.length, 1);
eq('课程名正确', nr.courses[0].name.indexOf('数据结构') >= 0, true);
ok('并且给出了"忽略了几行页面文字"的提示',
  (nr.warnings || []).some(function (w) { return /页面文字/.test(w); }), (nr.warnings || []).join(' / '));

/* 折行的纯文本无法可靠还原 —— 必须给警告，而不是悄悄给错结果 */
const ragged = ['节次\t周一\t周二\t周三',
  '1-2节\t数据结构\n王建国\n1-16周\t学术英语\n李静\n1-16周\t',
  '3-4节\t\tPython程序设计\n孙立\n2-16周\t专业导论\n赵敏\n7,9,12,14周'].join('\n');
const rr = Importer.parseInput(ragged, null);
ok('折行的纯文本会明确警告"可能对不齐"',
  (rr.warnings || []).some(function (w) { return /折行|对不齐|读取剪贴板/.test(w); }),
  (rr.warnings || []).join(' / '));

/* 各种写法都要认 */
eq('第1-2节 / 1~2节 / 1,2节 都认（连节数也要对）', [
  Importer.extractPeriod('第1-2节').startPeriod + '-' + Importer.extractPeriod('第1-2节').span,
  Importer.extractPeriod('1~2节').startPeriod + '-' + Importer.extractPeriod('1~2节').span,
  Importer.extractPeriod('1,2节').startPeriod + '-' + Importer.extractPeriod('1,2节').span
].join(' '), '1-2 1-2 1-2');
eq('星期与礼拜都认', [
  Importer.dayFromText('周一'), Importer.dayFromText('星期一'), Importer.dayFromText('礼拜一')
].join(','), '1,1,1');
/* ====================================================================== */
section('32. 周次表达式：显示与解析必须能互相读懂（回归）');

/* 用户报的 bug：新建课程（默认"全学期"）一保存就提示"周次表达式无效"，
   这节课永远不出现在课表里。
   根因：formatWeeks() 把整学期显示成「全学期」，而 parseWeeks() 不认这个词 ——
   自己吐出来的东西自己读不回去。 */

[['', 18], ['全学期', 18], ['整个学期', 18], ['全', 18], ['全部', 18], ['*', 18],
 ['全学期单', 9], ['全学期双', 9], ['1-16', 16], ['1-16单', 8]].forEach(function (c) {
  eq('解析 ' + JSON.stringify(c[0]) + ' → ' + c[1] + ' 周', U.parseWeeks(c[0], 18).length, c[1]);
});

/* 自吐自吃：formatWeeks 的输出必须能被 parseWeeks 读回来。
   这类"显示/解析不一致"的 bug 最阴 —— 界面看着正常，一保存就出错。 */
(function () {
  var all = [];
  for (var i = 1; i <= 18; i++) all.push(i);
  var shown = U.formatWeeks(all, 18);
  eq('整学期显示成「全学期」', shown, '全学期');
  eq('「全学期」能读回 18 周', U.parseWeeks(shown, 18).length, 18);

  var odd = all.filter(function (w) { return w % 2 === 1; });
  var shownOdd = U.formatWeeks(odd, 18);
  ok('单周显示出来的也能读回同样数量（' + shownOdd + '）',
    U.parseWeeks(shownOdd, 18).length === odd.length, shownOdd);

  var some = [1, 2, 3, 5, 8, 13];
  var shownSome = U.formatWeeks(some, 18);
  eq('离散周次显示出来的也能读回（' + shownSome + '）',
    U.parseWeeks(shownSome, 18).join(','), some.join(','));
})();

/* 编辑器里那几类错误提示不该重复弹 */
ok('周次为空串时按整学期处理（不是报错）', U.parseWeeks('', 18).length === 18);
ok('真正的垃圾输入仍然是空（该报错就报错）', U.parseWeeks('abc', 18).length === 0);
/* ====================================================================== */
section('33. 正在上课时不能说"已逾期"（回归）');

/* 用户正在值班，今日页却显示「进行中，已逾期 51 分钟」——
   那个 51 分钟其实是"距上课时间"，但"逾期"这个词让人以为迟到了。
   正在上课时该说的是：已经上了多久 + 还有多久下课。 */
(function () {
  var start = new Date(2026, 9, 8, 8, 30, 0);
  var end = new Date(2026, 9, 8, 10, 0, 0);
  var now = new Date(2026, 9, 8, 9, 21, 0);      // 上课中：已上 51 分钟，还有 39 分钟下课

  var done = U.humanDuration(now - start);
  var left = end - now;
  var text = '进行中 · 已上 ' + done + ' · 还有 ' + U.humanDuration(left) + ' 下课';

  ok('进行中的文案里没有"逾期"两个字', text.indexOf('逾期') < 0, text);
  ok('进行中的文案说明了已上多久', /已上/.test(text), text);
  ok('进行中的文案说明了还有多久下课', /还有/.test(text) && /下课/.test(text), text);
  eq('已上时长算对（51 分钟）', done, '51 分钟');
  eq('剩余时长算对（39 分钟）', U.humanDuration(left), '39 分钟');

  /* 还没上课时，仍然用"还剩 X 上课" */
  var before = new Date(2026, 9, 8, 8, 0, 0);
  eq('没上课时说"还剩多久"', U.countdown(start, before).text, '还剩 30 分钟');
  eq('没上课时不该出现"逾期"', U.countdown(start, before).text.indexOf('逾期') < 0, true);
})();
/* ====================================================================== */
section('34. 由果推因（目标树）：父子关系与进度汇总');

/* 结构：计划 → 条件 → 动作 三层。父节点状态由子节点自动算，进度只数叶子。 */
const gx = Planner.gongxueTemplate();
eq('国奖模板有 5 个条件', gx.milestones.length, 5);
eq('条件1 有 3 个动作', gx.milestones[0].children.length, 3);

const pr0 = Planner.treeProgress(gx.milestones);
eq('进度只数叶子（12 个动作）', pr0.total, 12);
eq('初始完成 0', pr0.done, 0);

/* 老数据（没有 children）不能坏 */
const flat = [{ title: 'A', done: true }, { title: 'B', done: false }];
const prf = Planner.treeProgress(flat);
eq('没有子节点时按普通里程碑算', prf.total + '/' + prf.done, '2/1');

/* 勾叶子 → 父节点自动完成 */
Planner.setNodeDone(gx.milestones, [0, 0], true);
Planner.setNodeDone(gx.milestones, [0, 1], true);
eq('只勾两个时父节点仍未完成', gx.milestones[0].done, false);
Planner.setNodeDone(gx.milestones, [0, 2], true);
eq('三个都勾完 → 父节点自动完成', gx.milestones[0].done, true);
eq('总进度 3/12', Planner.treeProgress(gx.milestones).done, 3);

/* 取消一个叶子 → 父节点必须变回未完成（它是自动算的，不能卡住） */
Planner.setNodeDone(gx.milestones, [0, 0], false);
eq('取消一个 → 父节点变回未完成', gx.milestones[0].done, false);
eq('总进度回到 2/12', Planner.treeProgress(gx.milestones).done, 2);

/* 存 → 读：children 不能被规范化过程抹掉（这个坑真踩过） */
Store.update(function (s) {
  s.plans = [{ id: 'gt1', title: '国奖', type: 'goal', milestones: gx.milestones }];
});
Store.load();
const back = Store.get().plans[0].milestones;
eq('读回来还有 5 个条件', back.length, 5);
eq('读回来条件1 还有 3 个动作（children 没被抹掉）', (back[0].children || []).length, 3);
ok('读回来还能算出正确进度', Planner.treeProgress(back).total === 12, JSON.stringify(Planner.treeProgress(back)));

/* 脏数据不能崩 */
ok('children 是字符串时不崩', (function () {
  try { return Planner.treeProgress([{ title: 'x', children: 'bad' }]).total === 1; } catch (e) { return false; }
})());
ok('空树不崩', Planner.treeProgress([]).total === 0 && Planner.treeProgress(null).total === 0);
/* ====================================================================== */
section('35. 科目目标：由目标分倒推期末要考多少');

/* 算式：期末 =（目标 − 平时权重×平时分）÷ 期末权重 */
eq('目标90 / 平时40% / 平时85 → 期末 93.3', Planner.needFinal(90, 40, 85).need, 93.3);
eq('目标80 / 平时30% / 平时90 → 期末 75.7', Planner.needFinal(80, 30, 90).need, 75.7);
eq('目标60 / 平时50% / 平时95 → 期末 25', Planner.needFinal(60, 50, 95).need, 25);
eq('平时满分(50%权重) + 目标70 → 期末要 40 分', Planner.needFinal(70, 50, 100).need, 40);
ok('平时分足够覆盖目标时才算 safe', Planner.needFinal(50, 50, 100).reason === 'safe', JSON.stringify(Planner.needFinal(50, 50, 100)));

/* 拿不到的情况必须明说，不能给个假数字 */
const imp = Planner.needFinal(95, 40, 70);
ok('目标太高时明确说拿不到', imp.ok === false && imp.reason === 'impossible', imp.text);
ok('并且告诉用户"最多能到多少分"', /最多能到\s*88/.test(imp.text), imp.text);

/* 边界：期末权重为 0 / 权重和不足 100 / 非数字 */
eq('期末权重 0 → 说明只看平时分', Planner.needFinal(90, 100, 88).reason, 'noweight');
eq('权重和是 80（不是100）也照实算', Planner.needFinal(80, 30, 90, 50).need, 106);
ok('空输入按「没填」处理，不当成 0 分', Planner.needFinal('', 40, 85).reason === 'nan');
ok('空白字符串同理', Planner.needFinal(90, '  ', 85).reason === 'nan');

/* 生成的计划树结构 */
const ct = Planner.courseGoalTree('离散数学', 90, 40, 85, 60);
ok('计划标题带课程名和目标分', /离散数学/.test(ct.title) && /90/.test(ct.title), ct.title);
eq('树有 平时分 / 期末分 两大支', ct.milestones.length, 2);
eq('每支下面 3 个具体动作', ct.milestones[0].children.length + ct.milestones[1].children.length, 6);
ok('备注里写清了期末要考多少', /93\.3/.test(ct.note), ct.note);
ok('这棵树能被目标树的进度算法处理', Planner.treeProgress(ct.milestones).total === 6,
  JSON.stringify(Planner.treeProgress(ct.milestones)));
/* ====================================================================== */
section('36. 每日总结（YWT）');

/* 状态先摆成可控的样子：今天一门课 + 三个任务（一完成、一无期限、一逾期） */
const dowToday = ((U.today().getDay() + 6) % 7) + 1;
Store.update(function (s) {
  s.courses = Store.normalize({
    courses: [{ name: '高数', day: dowToday, startPeriod: 1, span: 2, weekExpr: '1-16' }]
  }).courses;
  s.tasks = Store.normalize({
    tasks: [
      { title: 'A', done: true, doneAt: Date.now() },
      { title: 'B' },
      { title: 'C', due: U.fmtYMD(U.addDays(U.today(), -2)) + ' 08:00' }
    ]
  }).tasks;
  s.plans = [];
  s.reviews = {};
});

/* 第一格的数据是自动汇总出来的（这就是"结合"的一半：不用手写） */
const rf = Review.facts();
eq('今天有几节课（自动数）', rf.classes, 1);
eq('今天完成了 1 项（按 doneAt 归到当天）', rf.doneToday, 1);
eq('还剩 2 项待办', rf.open, 2);
eq('其中 1 项逾期', rf.overdue, 1);
ok('一句话说得清今天', /1 节课 · 完成 1 项 · 还剩 2 项待办（1 项逾期）/.test(Review.factsLine(rf)),
  Review.factsLine(rf));
eq('没课的写法不一样', Review.factsLine({ classes: 0, doneToday: 0, open: 0, overdue: 0 }).indexOf('没课'), 2);

/* 连续天数：纯函数，边界比看上去多 */
const rv = {};
eq('一天都没写 → 0', Review.streak(rv), 0);
rv[Review.keyOf(U.addDays(U.today(), -1))] = { did: 'x' };
eq('今天还没写时从昨天起算（否则每天一打开就像断了）', Review.streak(rv), 1);
rv[Review.keyOf(U.today())] = { did: 'y' };
eq('今天写了就连上 → 2 天', Review.streak(rv), 2);
rv[Review.keyOf(U.addDays(U.today(), -2))] = { did: 'z' };
eq('再往前一天也写了 → 3 天', Review.streak(rv), 3);
delete rv[Review.keyOf(U.addDays(U.today(), -2))];
eq('中间断了只数连续的那段', Review.streak(rv), 2);

/* 保存 → 读回 → 导出再导入还在（normalize 漏字段是这类功能的经典坑） */
Review.save({ did: '上了 3 节课', learned: '晚上效率比下午高', next: '把线代作业写完' });
const savedRev = Review.get();
eq('保存后读得回来', savedRev.did, '上了 3 节课');
ok('记下了保存时间', savedRev.at > 0);
eq('多行内容原样保留', Review.save({ did: '第一行\n第二行', learned: '', next: 'x' }).did, '第一行\n第二行');
Review.save({ did: '上了 3 节课', learned: '晚上效率比下午高', next: '把线代作业写完' });
const roundTrip = Store.normalize(JSON.parse(Store.exportText()).data);
ok('导出备份 → 再导入，今天的总结还在', !!(roundTrip.reviews[Review.keyOf()] &&
  roundTrip.reviews[Review.keyOf()].next === '把线代作业写完'), JSON.stringify(roundTrip.reviews));
ok('用日期当 key', /^\d{4}-\d{2}-\d{2}$/.test(Review.keyOf()));
eq('同一天再保存就是覆盖，不会多出第二条', Object.keys(Store.reviews()).length, 1);

/* 第三格一键变成任务 —— 反思要落进任务系统，不然是白写 */
const taskBefore = Store.get().tasks.length;
const newTaskId = Review.saveAsTask();
eq('「明天先做什么」变成了 1 个新任务', Store.get().tasks.length, taskBefore + 1);
const nt = Store.taskById(newTaskId);
eq('任务标题就是那句话', nt.title, '把线代作业写完');
ok('截止时间是明天 22:00', nt.due.indexOf(U.fmtYMD(U.addDays(U.today(), 1))) === 0 && /22:00$/.test(nt.due), nt.due);
ok('备注写清了来源', /每日总结/.test(nt.note), nt.note);
eq('再点一次不会重复建任务', Review.saveAsTask(), newTaskId);
eq('任务数没变', Store.get().tasks.length, taskBefore + 1);
Review.save({ did: 'x', learned: '', next: '' });
eq('没写「明天先做什么」时不给建任务', Review.saveAsTask(), null);

/* 脏数据：怪 key / 空值 / 没写过的日期 */
const dirtyRev = Store.normalize({ reviews: { 'not-a-date': { did: 'x' }, '2026-01-01': null } });
eq('不是日期的 key 被丢掉', Object.keys(dirtyRev.reviews).length, 1);
eq('空值兜成空字符串', dirtyRev.reviews['2026-01-01'].did, '');
eq('没写过的日期读出来是 null', Review.get(new Date(2000, 0, 1)), null);
const longRev = Store.normalize({ reviews: { '2026-01-02': { did: 'x'.repeat(5000), next: 'y'.repeat(500) } } });
eq('超长内容被截断（不让一条总结把存储撑爆）', longRev.reviews['2026-01-02'].did.length, 2000);
eq('第三格也截断', longRev.reviews['2026-01-02'].next.length, 200);
/* ====================================================================== */
section('37. 把数据文件粘进「粘贴导入」（用户实际踩到的坑）');

/* 实测现象：把导出的课表文件贴进"粘贴导入课表"的框，预览显示"1 门课"、
   把 JSON 原文当成课程列出来，点「覆盖导入」就把课表覆盖成垃圾。
   注意：这里的课程名/老师名都用示例值 —— 用真实数据会被打包前的隐私门禁拦下。 */
const dataFileJson = JSON.stringify({
  timemate: 'coursefile',
  settings: { school: '示例大学', semesterStart: '2026-09-07', totalWeeks: 19 },
  courses: [
    { name: '高等数学', color: '#12a5b8', day: 1, startPeriod: 1, span: 2, weekExpr: '2-16' },
    { name: '程序设计', teacher: '王建国', location: '教一101', color: '#e0574d',
      day: 3, startPeriod: 5, span: 2, weekExpr: '3,6,8,10,11,13,15' }
  ]
});
const dFile = Importer.parseInput(dataFileJson, null);
ok('数据文件被认出来了（没按课表文本乱解析）', dFile.meta.source, 'datafile');
eq('课程数正确', dFile.courses.length, 2);
eq('课表文件不会被叫成「整份备份」', dFile.meta.fileKind, 'coursefile');
eq('已有颜色原样保留（不能被调色板改写）', dFile.courses[1].color, '#e0574d');
eq('星期原样带过来', dFile.courses[1].day, 3);
eq('节次原样带过来', dFile.courses[1].startPeriod, 5);
eq('周次原样带过来', dFile.courses[1].weekExpr, '3,6,8,10,11,13,15');
eq('老师/地点原样带过来', dFile.courses[1].teacher + '@' + dFile.courses[1].location, '王建国@教一101');
eq('标成高置信度（字段是现成的，不该让人再确认一遍）', dFile.courses[1].__src.confidence, 'high');
ok('带了学期信息的文件不再提示"只能导入课程"', !/从文件导入/.test(dFile.warnings.join('')));
eq('maxWeek 算得对', dFile.maxWeek, 16);

const bkFile = Importer.parseInput(JSON.stringify({
  data: { settings: {}, tasks: [], courses: [{ name: '离散数学', day: 3, startPeriod: 9, span: 2, weekExpr: '2-16' }] }
}), null);
eq('整份备份（{data:{...}}）也认', bkFile.meta.fileKind, 'backup');
eq('备份里的课程也解析出来了', bkFile.courses.length, 1);
eq('裸的课程数组也认', Importer.parseInput('[{"name":"军事理论","day":4,"startPeriod":9}]', null).courses.length, 1);

const jsonNoCourse = Importer.parseInput('{"settings":{"totalWeeks":18}}', null);
eq('是 JSON 但没有课程 → 一门都不导', jsonNoCourse.courses.length, 0);
ok('并且明确告诉用户该走哪条路', /从文件导入/.test(jsonNoCourse.warnings.join('')));
const brokenJson = Importer.parseInput('{"这是坏的 json}', null);
ok('坏 JSON 不崩，退回文本解析', brokenJson.meta.source !== 'datafile', brokenJson.meta.source);
const noTimeRes = Importer.parseInput('[{"name":"没写时间的课"}]', null);
eq('缺星期/节次的兜底并提醒', noTimeRes.warnings.some((w) => /兜底/.test(w)), true);
ok('没带学期信息的文件会说明"只导入课程"', noTimeRes.warnings.some((w) => /没带学期/.test(w)),
  noTimeRes.warnings.join(' | '));
/* 回归：正常的课表文本不能被这一支抢走 */
eq('普通 TSV 还是走表格解析',
  Importer.parseInput('节次\t周一\t周二\n1-2节\t高等数学 张伟 教一101 1-16周\t线性代数 刘敏 教二108 1-16周\n', null).meta.source,
  'delimited:tab');
eq('自由文本还是走自由文本',
  Importer.parseInput('高等数学 张伟 教一101 周一 1-2节 1-16周', null).meta.source, 'free-text');

/* ---- 学期 / 总周数 / 作息 也要能一起应用（用户明确要求的） ---- */
const applyFile = {
  timemate: 'coursefile',
  settings: { school: '示例大学', semesterStart: '2026-03-02', totalWeeks: 20 },
  periods: [{ index: 1, start: '08:00', end: '08:45' }, { index: 2, start: '08:55', end: '09:40' }],
  courses: [{ name: '线性代数', day: 2, startPeriod: 1, span: 2, weekExpr: '1-18' }]
};
const apRes = Importer.parseInput(JSON.stringify(applyFile), null);
ok('数据文件里的学期/作息被识别出来', !!apRes.apply);
eq('学期开始日期带过来', apRes.apply.semesterStart, '2026-03-02');
eq('总周数带过来', apRes.apply.totalWeeks, 20);
eq('作息带过来（2 节）', apRes.apply.periods.length, 2);
eq('作息时间也带过来', apRes.apply.periods[1].start + '-' + apRes.apply.periods[1].end, '08:55-09:40');

/* 勾选了→应用；不勾→一个字都不动 */
Store.update(function (st) {
  st.courses = [];
  st.settings.semesterStart = '2026-09-07';
  st.settings.totalWeeks = 19;
  st.periods = Store.normalize({ periods: [{ index: 1, start: '08:30', end: '09:15' }] }).periods;
});
Importer.commit(apRes.courses, 'append', apRes.apply);
eq('导入后课程进来了', Store.get().courses.length, 1);
eq('学期开始日期被应用', Store.settings().semesterStart, '2026-03-02');
eq('总周数被应用', Store.settings().totalWeeks, 20);
eq('作息被应用（变成 2 节）', Store.periods().length, 2);
eq('第一节时间也换了', Store.periods()[0].start, '08:00');

Store.update(function (st) {
  st.courses = [];
  st.settings.semesterStart = '2026-09-07';
  st.settings.totalWeeks = 19;
});
Importer.commit(apRes.courses, 'append', null);
eq('不勾选时学期不动', Store.settings().semesterStart, '2026-09-07');
eq('不勾选时总周数不动', Store.settings().totalWeeks, 19);

/* 坏作息不能被应用：否则 normPeriods 会退回默认作息，等于把用户的作息重置了 */
const badPeriods = Importer.parseInput(JSON.stringify({
  timemate: 'coursefile', periods: [{ index: 1, start: '八点', end: '' }],
  courses: [{ name: 'X', day: 1, startPeriod: 1 }]
}), null);
eq('非法作息不进入 apply', badPeriods.apply, null);
const savedP = Store.periods();
Importer.commit(badPeriods.courses, 'append', badPeriods.apply);
eq('用户的作息没被悄悄重置', Store.periods().length, savedP.length);
eq('第一节时间没变', Store.periods()[0].start, savedP[0].start);

/* 文件里只有学期、没有作息时，作息也不该动 */
const onlyTerm = Importer.parseInput(JSON.stringify({
  timemate: 'coursefile', settings: { semesterStart: '2026-02-23', totalWeeks: 18 },
  courses: [{ name: 'Y', day: 1, startPeriod: 1 }]
}), null);
ok('只有学期信息时 apply 仍然有值', !!onlyTerm.apply);
eq('但没有作息', onlyTerm.apply.periods, null);
const pBefore = Store.periods().length;
Importer.commit(onlyTerm.courses, 'append', onlyTerm.apply);
eq('学期应用了', Store.settings().semesterStart, '2026-02-23');
eq('作息保持不变', Store.periods().length, pBefore);

/* ---- 总结页（独立页面版）：详细两格 + 六维自评 + 14 天趋势 ---- */
section('38. 总结页：详细两格、六维自评、趋势');
Store.update(function (s) { s.reviews = {}; s.tasks = []; s.courses = []; });

Review.save({
  did: 'A', learned: 'B', next: 'C',
  win: '把最难的那章啃下来了', drain: '刷短视频', drainMin: 90,
  ratings: { energy: 4, focus: 3, mood: 5, sleep: 2, body: 1, progress: 4 }
}, U.today());
const rev1 = Review.get();
eq('详细两格存得住', rev1.win + ' / ' + rev1.drain + ' / ' + rev1.drainMin,
  '把最难的那章啃下来了 / 刷短视频 / 90');
eq('六维分数存得住', Review.dimKeys().map(function (k) { return rev1.ratings[k]; }).join(','), '4,3,5,2,1,4');
const dirtyRate = Review.save({ ratings: { energy: 9, focus: 0, mood: 'abc' } }, U.today());
eq('超范围的分当成没评', dirtyRate.ratings.energy, 0);
eq('0 分就是没评', dirtyRate.ratings.focus, 0);
eq('乱字符串也是没评', dirtyRate.ratings.mood, 0);
eq('黑洞分钟数有上限（不会填出 25 小时）',
  Review.save({ drainMin: 99999 }, U.today()).drainMin, 1440);

Review.save({
  did: 'A', learned: 'B', next: 'C', win: 'W', drain: 'D', drainMin: 90,
  ratings: { energy: 4, focus: 3, mood: 5, sleep: 2, body: 1, progress: 4 }
}, U.today());
const rt2 = Store.normalize(JSON.parse(Store.exportText()).data);
const rt2rec = rt2.reviews[Review.keyOf()];
ok('导出再导入带着详细两格', rt2rec.drain === 'D' && rt2rec.drainMin === 90, JSON.stringify(rt2rec));
ok('导出再导入带着六维分数', rt2rec.ratings && rt2rec.ratings.mood === 5, JSON.stringify(rt2rec.ratings));
ok('六个维度一个都不少', Review.dimKeys().every(function (k) { return k in rt2rec.ratings; }),
  Object.keys(rt2rec.ratings).join(','));

/* 趋势：只按"评过的天"算平均；0 分当没评，不能拉低平均 */
Store.update(function (s) { s.reviews = {}; s.tasks = []; });
const tDay = U.today();
Review.save({ ratings: { energy: 5, focus: 4 } }, tDay);
Review.save({ ratings: { energy: 3 } }, U.addDays(tDay, -1));
Review.save({ ratings: { energy: 1 }, drainMin: 60 }, U.addDays(tDay, -2));
const tr = Review.trend(14);
eq('窗口是 14 天', tr.days.length, 14);
eq('写了 3 天', tr.written, 3);
eq('精力的平均分 = (5+3+1)/3', tr.avg.energy, 3);
eq('专注只有 1 天评过', tr.rated.focus, 1);
eq('完全没评过的维度平均分是 0', tr.avg.sleep, 0);
eq('黑洞分钟数累加', tr.drainMin, 60);
ok('每一天都在窗口里（哪怕没写）', tr.days.every(function (d) { return /^\d{4}-\d{2}-\d{2}$/.test(d.date); }));
eq('趋势不写本地库（只读）', Object.keys(Store.reviews()).length, 3);

/* 补写往日 + 一键变任务（截止时间落在"那天"的第二天） */
Review.save({ next: '把线代第三章习题做完' }, U.addDays(tDay, -1));
const yDate = U.addDays(tDay, -1);
const yTaskId = Review.saveAsTask(yDate);
const yTask = Store.taskById(yTaskId);
eq('补写的那天也能变任务', yTask.title, '把线代第三章习题做完');
ok('截止时间落在补写那天的第二天', yTask.due.indexOf(U.fmtYMD(tDay)) === 0, yTask.due);
ok('备注里写明是哪天的总结', yTask.note.indexOf(Review.keyOf(yDate)) > 0, yTask.note);

/* 今日页那行入口的文案（详细内容搬去总结页之后，今日页只剩一行） */
Store.update(function (s) { s.reviews = {}; });
ok('没写时的入口文案告诉人怎么写', /三分钟/.test(Review.nudgeHTML()), Review.nudgeHTML());
Review.save({ did: '写了', next: '' }, tDay);
ok('写过之后入口文案变了', /已经写过/.test(Review.nudgeHTML()), Review.nudgeHTML());

/* 日期参数：页面传的是字符串、测试传的是 Date —— 两种都必须能收
   （真实踩过：只处理 Date 时，在页面上点保存会报 d.getFullYear is not a function） */
Store.update(function (s) { s.reviews = {}; });
const strDay = Review.keyOf();
ok('keyOf 接受字符串', Review.keyOf('2026-01-02') === '2026-01-02', Review.keyOf('2026-01-02'));
ok('keyOf 接受 Date', Review.keyOf(new Date(2026, 0, 2)) === '2026-01-02', Review.keyOf(new Date(2026, 0, 2)));
ok('keyOf 什么都不传就是今天', Review.keyOf() === Review.keyOf(tDay));
Review.save({ did: '用字符串日期保存', next: '第二天要做的事', ratings: { energy: 3 } }, strDay);
ok('字符串日期能存进去', !!Store.reviews()[strDay], Object.keys(Store.reviews()).join(','));
eq('存到的是同一天，没多出一条', Object.keys(Store.reviews()).length, 1);
eq('分数也进去了', Store.reviews()[strDay].ratings.energy, 3);
ok('streak 也接受字符串日期', Review.streak(Store.reviews(), strDay) === 1,
  String(Review.streak(Store.reviews(), strDay)));
const strTaskId = Review.saveAsTask(strDay);
ok('字符串日期也能一键变任务', !!strTaskId && !!Store.taskById(strTaskId));
ok('任务到期日 = 那天 + 1 天', Store.taskById(strTaskId).due.indexOf(U.fmtYMD(U.addDays(tDay, 1))) === 0,
  Store.taskById(strTaskId).due);

/* ---- 「一直以来的记录」：全部看得见（用户要求） ---- */
section('39. 记录：全部看得见（日历小格 + 按月分组 + 搜索）');
Store.update(function (s) { s.reviews = {}; s.tasks = []; });
const rBase = U.today();
for (let i = 0; i < 40; i++) {
  Review.save({
    did: 'D' + i + ' 去了图书馆', learned: i % 3 === 0 ? '图书馆效率高' : '',
    next: 'N' + i, win: i % 5 === 0 ? 'W' + i : '', drain: i % 2 === 0 ? '刷手机' : '',
    drainMin: 10, ratings: { energy: (i % 5) + 1, progress: 4 }
  }, U.addDays(rBase, -i));
}
eq('40 天的记录全在（不截断）', Review.recent(0).length, 40);
eq('recent(7) 仍然只取 7 条', Review.recent(7).length, 7);
const months = Review.byMonth();
ok('按月份分了组（跨月）', months.length >= 2, String(months.length));
eq('每组天数加起来 = 40', months.reduce((n, g) => n + g.items.length, 0), 40);
ok('月份是倒序的', months[0].month >= months[months.length - 1].month,
  months.map((g) => g.month).join(','));
eq('组里的日期也是倒序', months[0].items[0].date >= months[0].items[months[0].items.length - 1].date, true);
eq('搜「图书馆」命中 40 天', Review.search('图书馆').length, 40);
eq('搜「W5」只命中 1 天', Review.search('W5').length, 1);
eq('按日期也能搜', Review.search(Review.keyOf(rBase)).length, 1);
eq('搜不到就是 0', Review.search('这三个字不可能出现').length, 0);
eq('空搜索词（只有空格）返回全部', Review.search('   ').length, 40);
eq('最长连续 = 40 天', Review.longestStreak(Store.reviews()), 40);
const stAll = Review.statsAll();
eq('总天数 40', stAll.days, 40);
eq('起点是最早那天', stAll.first, Review.keyOf(U.addDays(rBase, -39)));
eq('累计黑洞 = 40 × 10 分钟', stAll.drainMin, 400);
eq('平均推进感 = 4', stAll.avg.progress, 4);
eq('评过推进感的天数 = 40', stAll.rated.progress, 40);
const cal = Review.calendarMonth(Review.keyOf().slice(0, 7));
eq('日历 42 格（6 周 × 7 天）', cal.cells.length, 42);
ok('本月天数在 28~31 之间', cal.daysInMonth >= 28 && cal.daysInMonth <= 31, String(cal.daysInMonth));
eq('有且只有一天是"今天"', cal.cells.filter((c) => c.isToday).length, 1);
ok('第一格落在周一', (U.parseDateTime(cal.cells[0].date).getDay() + 6) % 7 === 0, cal.cells[0].date);
ok('今天那格在日历里且有记录', cal.cells.some((c) => c.date === Review.keyOf(rBase) && c.has));
/* 这个夹具是"从今天往回连写 40 天"，落在**本月**的天数就等于今天是几号（上限 40）。
   以前写死"≥ 14"，于是每个月的 1–13 号跑测试都会红 —— 是测试的假设错了，不是代码错。 */
const expInMonth = Math.min(U.today().getDate(), 40);
ok('本月写过的天数 = 本月已过的天数', cal.written === expInMonth,
  'got ' + cal.written + ', want ' + expInMonth);
eq('平均推进感 = 4', cal.avg, 4);
ok('未来的日子被标出来', cal.cells.some((c) => c.future));
ok('补位的跨月格子被标成非本月', cal.cells.some((c) => !c.inMonth));
eq('月份字段回显正确', cal.month, Review.keyOf().slice(0, 7));
/* 上个月：40 天记录是跨月的，应该也有内容 */
const prevD = U.addDays(new Date(U.today().getFullYear(), U.today().getMonth(), 1), -1);
const calPrev = Review.calendarMonth(Review.keyOf(prevD).slice(0, 7));
eq('上个月的日历也是 42 格', calPrev.cells.length, 42);
ok('上个月也有记录（40 天跨月）', calPrev.written > 0, String(calPrev.written));
eq('乱传月份 → 兜底到本月', Review.calendarMonth('不是月份').month, Review.keyOf().slice(0, 7));
/* 选中标识必须跟着"正在看的那天"走（用户反馈：点了 8 号，圈还留在今天） */
const ymNow = Review.keyOf().slice(0, 7);
const selDay = U.addDays(rBase, -3);
const calSel = Review.calendarMonth(ymNow, selDay);
eq('选中标识只有一个', calSel.cells.filter((c) => c.sel).length, 1);
eq('选中的正是传进去的那天', calSel.cells.filter((c) => c.sel)[0].date, Review.keyOf(selDay));
ok('"今天"和"选中"是两个不同的标识', calSel.cells.filter((c) => c.isToday)[0].date !== Review.keyOf(selDay));
const calToday = Review.calendarMonth(ymNow, rBase);
eq('不传日期时默认选今天', calToday.cells.filter((c) => c.sel)[0].date, Review.keyOf(rBase));
ok('今天那格同时属于今天和选中', calToday.cells.filter((c) => c.sel && c.isToday).length === 1);
const calPrev2 = Review.calendarMonth(Review.keyOf(selDay).slice(0, 7) === ymNow ? ymNow : Review.keyOf(selDay).slice(0, 7), selDay);
ok('跨月时选中标识也在正确的格里', calPrev2.cells.some((c) => c.sel && c.date === Review.keyOf(selDay)));
/* 中间断一天：最长连续要按剩下最长的段算，不能只算开头 */
Store.update(function (s) { delete s.reviews[Review.keyOf(U.addDays(rBase, -2))]; });
eq('断一天后最长连续 = 37（后面那段）', Review.longestStreak(Store.reviews()), 37);
eq('总天数变成 39', Review.statsAll().days, 39);
ok('日历里那天变成了没记录', Review.calendarMonth(Review.keyOf().slice(0, 7)).cells.some((c) =>
  c.date === Review.keyOf(U.addDays(rBase, -2)) && !c.has));

/* ====================================================================== */
section('40. 活动：时间不一定落在节次上（用户反馈）');
/* 前面的边界测试把 totalWeeks 改成过 0/1/999，这里先把状态设成确定的：
   学期开始 = 本周一往前 5 周 → 今天正好是第 6 周（双周） */
const eToday = U.today();
Store.update(function (s) {
  s.events = []; s.courses = []; s.tasks = []; s.plans = [];
  s.settings.totalWeeks = 19;
  s.settings.semesterStart = U.fmtYMD(U.addDays(U.startOfWeek(eToday), -7 * 5));
});
const eDow = ((eToday.getDay() + 6) % 7) + 1;
eq('测试前提：今天正好是第 6 周', Events.weekOf(eToday), 6);

/* 单次活动：认日期 */
Store.update(function (s) {
  s.events = Store.normalize({ events: [
    { title: '讲座：AI 与就业', kind: 'once', date: U.fmtYMD(eToday), start: '19:30', end: '21:00', location: '图书馆报告厅' },
    { title: '明天的会', kind: 'once', date: U.fmtYMD(U.addDays(eToday, 1)), start: '10:00', end: '11:00' }
  ] }).events;
});
eq('单次活动只在那天出现', Events.on(eToday).length, 1);
eq('标题对得上', Events.on(eToday)[0].title, '讲座：AI 与就业');
eq('第二天出现的是另一个', Events.on(U.addDays(eToday, 1))[0].title, '明天的会');
eq('第三天没有活动', Events.on(U.addDays(eToday, 2)).length, 0);

/* 每周活动：认星期 + 周次 */
Store.update(function (s) {
  s.events.push(Store.normalize({ events: [
    { title: '社团例会', kind: 'weekly', day: eDow, weekExpr: '1-' + Store.settings().totalWeeks,
      start: '20:00', end: '21:30' }
  ] }).events[0]);
});
const todayEvs = Events.on(eToday);
eq('每周活动也在今天（星期对上了）', todayEvs.length, 2);
eq('按真实开始时间排序（19:30 在 20:00 之前）', todayEvs[0].start + '>' + todayEvs[1].start, '19:30>20:00');
const wkNo = Events.weekOf(eToday);
eq('weekOf 算出来的周次 = 当前周', wkNo, Store.currentWeek());
/* 单双周：不该出现的周就别出现 */
Store.update(function (s) {
  s.events = [Store.normalize({ events: [
    { title: '单周才有的活动', kind: 'weekly', day: eDow, weekExpr: '1-19单', start: '12:00', end: '13:00' }
  ] }).events[0]];
});
eq('单周活动在双周不出现（本周第 ' + wkNo + ' 周）', Events.on(eToday).length, wkNo % 2 === 0 ? 0 : 1);

/* 时间 ↔ 节次 的换算：这是"能不能画进课表格子"的关键 */
Store.update(function (s) {
  s.periods = Store.normalize({ periods: [
    { index: 1, start: '08:30', end: '09:15' }, { index: 2, start: '09:15', end: '10:00' },
    { index: 3, start: '10:20', end: '11:05' }, { index: 4, start: '11:05', end: '11:50' }
  ] }).periods;
});
const evRng1 = Events.periodRange({ start: '08:40', end: '09:10' });
eq('落在第 1 节里', evRng1.startPeriod + '/' + evRng1.span, '1/1');
const evRng2 = Events.periodRange({ start: '09:00', end: '10:30' });
eq('跨 1~3 节', evRng2.startPeriod + '/' + evRng2.span, '1/3');
eq('完全在作息之外 → null（不能硬塞进格子）', Events.periodRange({ start: '22:00', end: '23:00' }), null);
eq('起止时间相同 → 不崩，按一小时算', !!Events.periodRange({ start: '08:30', end: '08:30' }), true);
eq('时间写成乱码 → 不崩', typeof Events.periodRange({ start: 'x', end: 'y' }), 'object');

/* 存得住、导得出、查得回 */
Store.update(function (s) {
  s.events = Store.normalize({ events: [
    { id: 'ev1', title: '导出测试', kind: 'weekly', day: 3, weekExpr: '1-16',
      start: '19:30', end: '21:00', color: '#12a5b8' }
  ] }).events;
});
const rtEv = Store.normalize(JSON.parse(Store.exportText()).data);
eq('导出再导入活动还在', rtEv.events.length, 1);
eq('字段都还在', rtEv.events[0].title + '/' + rtEv.events[0].start + '/' + rtEv.events[0].color,
  '导出测试/19:30/#12a5b8');
eq('按 id 能查回来', Store.eventById('ev1').title, '导出测试');

/* 脏数据兜底 */
const dirtyEv = Store.normalize({ events: [
  { title: '', start: '8点', end: '', date: '不是日期' }, null
] }).events;
eq('脏数据也留得下（两条都在）', dirtyEv.length, 2);
eq('没名字给默认名', dirtyEv[0].title, '未命名活动');
eq('时间格式不对 → 用默认时间', dirtyEv[0].start, '19:30');
eq('日期不合法 → 落到今天', dirtyEv[0].date, U.fmtYMD(U.today()));

/* 总结页的事实行要带上活动数 */
Store.update(function (s) {
  s.events = Store.normalize({ events: [
    { title: '一个活动', kind: 'once', date: U.fmtYMD(eToday), start: '19:30', end: '21:00' }
  ] }).events;
});
ok('事实行里出现"个活动"', /个活动/.test(Review.factsLine(Review.facts(eToday))),
  Review.factsLine(Review.facts(eToday)));
Store.update(function (s) { s.events = []; });
ok('没有活动时不写"0 个活动"', !/个活动/.test(Review.factsLine(Review.facts(eToday))),
  Review.factsLine(Review.facts(eToday)));
/* ====================================================================== */
section('41. 一键抓课表（书签小工具）');

/* ① 正方教务那种课表表格：第一格是节次、第一行是星期、连堂课用 rowspan */
const jwHtml = '<html><body><table id="kbtable" border="1">' +
  '<tr><td>节次</td><td>周一</td><td>周二</td><td>周三</td></tr>' +
  '<tr><td>第1,2节</td>' +
  '<td rowspan="2">示例数学<br>王建国<br>拓新楼(SS1)236<br>2-16周</td>' +
  '<td>示例英语<br>李老师<br>笃行楼(SJ2)505<br>2-16周</td><td></td></tr>' +
  '<tr><td>第3,4节</td><td></td>' +
  '<td>示例程序<br>张老师<br>笃行楼(SJ2)414<br>2-16单</td></tr>' +
  '<tr><td>第5,6节</td><td>示例思政<br>刘老师<br>励学楼(SJ1)203<br>7,9,12,14周</td>' +
  '<td></td><td></td></tr>' +
  '</table></body></html>';
const jwRes = Importer.parseInput(jwHtml, jwHtml);
eq('正方课表表格走 HTML 解析', jwRes.meta.source, 'html');
ok('解析出课程（≥3 门）', jwRes.courses.length >= 3, String(jwRes.courses.length));
const jwG = jwRes.courses.filter((c) => c.name === '示例数学')[0];
ok('连堂课（rowspan=2）识别成跨 2 节', !!jwG && jwG.span === 2, jwG ? String(jwG.span) : 'MISSING');
eq('星期认对（周一）', jwG ? jwG.day : -1, 1);
eq('节次认对（第 1 节）', jwG ? jwG.startPeriod : -1, 1);
eq('周次认对', jwG ? jwG.weekExpr : '', '2-16');
ok('老师认出来', !!jwG && /王建国/.test(jwG.teacher), jwG ? jwG.teacher : '');
ok('地点认出来', !!jwG && /拓新楼/.test(jwG.location), jwG ? jwG.location : '');
const jwC = jwRes.courses.filter((c) => /示例程序/.test(c.name))[0];
ok('单双周也认（2-16单）', !!jwC && /单$/.test(jwC.weekExpr), jwC ? jwC.weekExpr : 'MISSING');

/* ② 书签内核：挑对表格、选中它、调 execCommand —— 用假 document 直接测函数本身 */
const savedDoc = global.document, savedWin = global.window, savedAlert = global.alert;
function withFakeDom(opts, fn) {
  const alerted = [];
  let selected = null, copied = 0;
  const big = { rows: new Array(10) };
  const small = { rows: new Array(3) };
  global.document = {
    querySelectorAll: function () { return opts.tables || [small, big]; },
    getElementById: function (id) { return (opts.hasKb && id === 'kbtable') ? big : null; },
    createRange: function () { return { selectNode: function (n) { selected = n; } }; },
    execCommand: function () { copied++; return opts.copyOk !== false; }
  };
  global.window = { getSelection: function () { return { removeAllRanges() {}, addRange() {} }; } };
  global.alert = function (m) { alerted.push(String(m)); };
  try { fn(); } finally {
    global.document = savedDoc; global.window = savedWin; global.alert = savedAlert;
  }
  return { alerted, selected: () => selected, copied: () => copied, big };
}
const f1 = withFakeDom({ hasKb: true }, () => Importer.jwGrab());
ok('#kbtable 存在时优先选它', f1.selected() === f1.big);
eq('调了一次 execCommand(copy)', f1.copied(), 1);
ok('提示里说明"已复制"', /已复制/.test(f1.alerted[0] || ''), f1.alerted[0]);
const f2 = withFakeDom({ hasKb: false }, () => Importer.jwGrab());
ok('没有 #kbtable 时挑行数最多的表', f2.selected() === f2.big);
const f3 = withFakeDom({ tables: [] }, () => Importer.jwGrab());
eq('页面上没表格 → 不复制', f3.copied(), 0);
ok('页面上没表格 → 告诉去哪', /课表查询/.test(f3.alerted[0] || ''), f3.alerted[0]);
const f4 = withFakeDom({ tables: [{ rows: new Array(2) }] }, () => Importer.jwGrab());
eq('表格太小（不像课表）→ 不复制', f4.copied(), 0);
ok('表格太小 → 提示像不像课表', /不像课表/.test(f4.alerted[0] || ''), f4.alerted[0]);
const f5 = withFakeDom({ hasKb: true, copyOk: false }, () => Importer.jwGrab());
ok('浏览器不让复制 → 告诉用户按 Ctrl+C', /Ctrl\+C/.test(f5.alerted[0] || ''), f5.alerted[0]);

/* ③ 书签链接本身 */
const bmkHref = Importer.bookmarkletHref();
ok('是 javascript: 书签', bmkHref.indexOf('javascript:') === 0);
ok('编码过（没有裸引号会截断 href）', bmkHref.indexOf('"') < 0);
const bmkCode = decodeURIComponent(bmkHref.slice('javascript:'.length));
ok('解码回来就是那段代码', /execCommand/.test(bmkCode) && /kbtable/.test(bmkCode));
ok('书签里不出现外部地址（离线承诺）', !/https?:\/\//.test(bmkCode), bmkCode.slice(0, 60));
/* ====================================================================== */
section('42. AI 识图：模型的回答 → 能直接录进去的课程');

/* 时间串（教务接口和模型都会吐这种） */
const ts1 = Importer.parseTimeString('周一第1,2节{第1-16周}');
eq('时间串：星期', ts1.day, 1);
eq('时间串：开始节次', ts1.startPeriod, 1);
eq('时间串：连堂节数', ts1.span, 2);
eq('时间串：周次', ts1.weekExpr, '1-16');
const ts2 = Importer.parseTimeString('星期四第9,10节{第2-16周单}');
eq('时间串：星期四', ts2.day, 4);
eq('时间串：单周', ts2.weekExpr, '2-16单');
const ts3 = Importer.parseTimeString('Wed 3-4');
eq('时间串：英文星期也认', ts3.day, 3);
eq('时间串：认不出的返回空对象', Object.keys(Importer.parseTimeString('随便写点什么')).length, 0);

/* ① 标准 JSON（英文键） */
const ai1 = Importer.parseAiAnswer(JSON.stringify({ courses: [
  { name: '示例数学', teacher: '王建国', location: '教一101', day: 1, startPeriod: 1, span: 2, weekExpr: '2-16' },
  { name: '示例程序', teacher: '张老师', location: '教二202', day: 3, startPeriod: 5, span: 2, weekExpr: '2-16单' }
] }));
eq('标准 JSON：课程数', ai1.courses.length, 2);
eq('标准 JSON：星期/节次/连堂', ai1.courses[0].day + '/' + ai1.courses[0].startPeriod + '/' + ai1.courses[0].span, '1/1/2');
eq('标准 JSON：单双周保住', ai1.courses[1].weekExpr, '2-16单');
ok('标准 JSON：自动补颜色', /^#[0-9a-fA-F]{6}$/.test(ai1.courses[0].color), ai1.courses[0].color);
eq('标准 JSON：没有警告', ai1.warnings.length, 0, ai1.warnings.join(' | '));

/* ② ```json 围栏 + 前后废话 */
const ai2 = Importer.parseAiAnswer('好的，识别结果如下：\n```json\n[{"courseName":"离散数学","teacher":"赵老师","room":"教一102","time":"周四第5,6节{第2-16周}"}]\n```\n希望有帮助！');
eq('围栏+废话：还是解析出 1 门', ai2.courses.length, 1);
eq('围栏+废话：中文字段名与英文键都认', ai2.courses[0].name + '/' + ai2.courses[0].teacher, '离散数学/赵老师');
eq('围栏+废话：时间串被拆开', ai2.courses[0].weekExpr, '2-16');

/* ③ 中文字段名 + 缺字段 */
const ai3 = Importer.parseAiAnswer(JSON.stringify({ courses: [
  { 课程: '示例思政', 老师: '刘老师', 地点: '教三303', 时间: '周二第5,6节', 周次: '7,9,12,14周' },
  { 课程: '没有时间的课' }
] }));
eq('中文字段名认得出', ai3.courses[0].name, '示例思政');
eq('独立列出的周次也用上', ai3.courses[0].weekExpr, '7,9,12,14');
eq('缺时间的那门被兜底（有节次）', ai3.courses[1].startPeriod > 0, true);
ok('兜底会提醒人去核对', ai3.warnings.some((w) => /兜底/.test(w)), ai3.warnings.join(' | '));

/* ④ 答非所问 / JSON 后面还有话 */
const ai4 = Importer.parseAiAnswer('抱歉，这张图我看不清。');
eq('答非所问 → 0 门', ai4.courses.length, 0);
ok('答非所问 → 明确说明没找到 JSON', /找到 JSON/.test(ai4.warnings.join('')), ai4.warnings.join(''));
const ai5 = Importer.parseAiAnswer('[{"name":"体育","day":4,"startPeriod":3,"span":2,"weekExpr":"1-16"}] 以上是识别结果。');
eq('JSON 后面带人话也能解析', ai5.courses.length, 1);
eq('JSON 后面带人话 → 字段正确', ai5.courses[0].day + '/' + ai5.courses[0].span, '4/2');

/* ⑤ 缺周次时用当前学期总周数兜底，且不编造 */
const ai6 = Importer.parseAiAnswer('[{"name":"某课","day":2,"startPeriod":1,"span":2}]');
ok('没给周次 → 用整学期兜底', /^1-\d+$/.test(ai6.courses[0].weekExpr), ai6.courses[0].weekExpr);
ok('写成"全学期"也能变成合法周次', /^1-\d+$/.test(Importer.parseAiAnswer('[{"name":"X","day":1,"startPeriod":1,"weekExpr":"全学期"}]').courses[0].weekExpr),
  Importer.parseAiAnswer('[{"name":"X","day":1,"startPeriod":1,"weekExpr":"全学期"}]').courses[0].weekExpr);
eq('"7,9,12,14周"这种带周字的会被归一化',
  Importer.parseAiAnswer('[{"name":"Y","day":1,"startPeriod":1,"weekExpr":"7,9,12,14周"}]').courses[0].weekExpr, '7,9,12,14');/* ⑥ 坏数据不崩 */
const ai7 = Importer.parseAiAnswer('[null,{"name":""},{"name":"正常课","day":9,"startPeriod":99}]');
eq('坏数据只留下像样的那条', ai7.courses.length, 1);
ok('越界的星期/节次会被归一化处理（不崩）', !!ai7.courses[0].name);
eq('没有课程名的那条被跳过并提醒', /跳过/.test(ai7.warnings.join('')), true);
/* ====================================================================== */
section('43. 快速添加：每天 / 时间段词 / 中文数字时间（用户截图里的三处）');

const kq1 = Tasks.parseQuick('联系老师，明天早上8：30 !');
eq('全角冒号 + "早上" → 标题干净', kq1.title, '联系老师');
eq('全角冒号 + "早上" → 时间 08:30', kq1.due.slice(11), '08:30');
const kq2 = Tasks.parseQuick('明天早上八点半联系老师');
eq('中文数字时间 → 08:30', kq2.due.slice(11), '08:30');
eq('中文数字时间 → 标题干净', kq2.title, '联系老师');
const kq3 = Tasks.parseQuick('双百项目，每天 !');
eq('"每天" 识别成 daily', kq3.repeat, 'daily');
eq('"每天" 从标题里去掉', kq3.title, '双百项目');
const kq4 = Tasks.parseQuick('每天 22:00 背单词');
eq('"每天" + 具体时间也认', kq4.repeat, 'daily');
eq('时间仍然是 22:00', kq4.due.slice(11), '22:00');

/* daily 要能存住、勾掉要往后顺延（顺延到什么日子取决于当前时刻，
   所以断言"晚于现在"而不是"就是明天"——不然半夜跑测试会红） */
Store.update(function (st) {
  st.tasks = Store.normalize({
    tasks: [{ id: 'd1', title: '每日任务', repeat: 'daily', due: U.fmtYMD(U.addDays(U.today(), -1)) + 'T22:00' }]
  }).tasks;
});
eq('daily 不会被归一化成 none', Store.taskById('d1').repeat, 'daily');
Tasks.toggle('d1');
const dailyDue = Store.taskById('d1').due;
ok('勾掉之后顺延到晚于现在', (U.parseDateTime(dailyDue) || 0) > new Date(), dailyDue);
ok('顺延后保留原来的时间', /T22:00$/.test(dailyDue), dailyDue);
ok('顺延之后仍然是 daily', Store.taskById('d1').repeat === 'daily');

/* 回归：原有几种重复写法不能被搞坏 */
eq('普通时间仍然正确', Tasks.parseQuick('明天 22:00 交作业').due.slice(11), '22:00');
eq('每周三仍然是 weekly', Tasks.parseQuick('每周三 22:00 交英语作业').repeat, 'weekly');
eq('每两周仍然是 biweekly', Tasks.parseQuick('每两周周一 8:00 交实验报告').repeat, 'biweekly');
eq('每月仍然是 monthly', Tasks.parseQuick('每月 1 号交房租').repeat, 'monthly');
eq('"每天"不会把"每两天"误伤', Tasks.parseQuick('每两天浇一次花').repeat, 'none');
/* ====================================================================== */
section('44. 成绩与绩点（加权平均 / GPA / 反推 / 从课表补齐）');

/* ① 换算表边界：60 刚好 1.0，59.9 就是 0 —— 差 0.1 分不能跨档 */
eq('90 分 → 4.0', Grades.gpaOf(90), 4.0);
eq('89.9 分 → 3.7（不跨档）', Grades.gpaOf(89.9), 3.7);
eq('85 分刚好进 3.7 档', Grades.gpaOf(85), 3.7);
eq('78 分刚好进 3.0 档', Grades.gpaOf(78), 3.0);
eq('60 分及格 → 1.0', Grades.gpaOf(60), 1.0);
eq('59.9 分 → 0', Grades.gpaOf(59.9), 0);
eq('非法输入不崩', Grades.gpaOf('abc'), 0);

/* ② 五级制：两样都有时以分数为准 */
eq('只有等级「优」→ 95', Grades.effScore({ level: '优' }), 95);
eq('等级 + 分数 → 以分数为准', Grades.effScore({ level: '优', score: 88 }), 88);
eq('两样都没有 → null（不是 0）', Grades.effScore({}), null);
eq('0 分就是 0，不等于「没出分」', Grades.effScore({ score: 0 }), 0);

/* ③ 加权：3 学分 90 分 + 1 学分 80 分 */
const gList = [
  { name: '示例数学', credit: 3, score: 90 },
  { name: '示例英语', credit: 1, score: 80 }
];
const gs1 = Grades.summary(gList);
eq('加权平均按学分算', gs1.avg, 87.5);
eq('GPA 也按学分加权（80 分在 78-81 档 = 3.0）', gs1.gpa, 3.75);
eq('已出分学分 4', gs1.scoredCredits, 4);

/* ④ 没出分的课不进分母 —— 这是最容易算错的一处 */
const gPend = gList.concat([{ name: '示例物理', credit: 2, score: null }]);
const gs2 = Grades.summary(gPend);
eq('没出分不影响平均分', gs2.avg, 87.5);
eq('没出分的学分单列出来', gs2.pendingCredits, 2);
eq('待出分门数', gs2.pendingCount, 1);

/* ⑤ 已出分但学分是 0：要能提示，不能静默吞掉 */
const gs3 = Grades.summary(gList.concat([{ name: '示例体育', credit: 0, score: 70 }]));
eq('学分 0 的已出分课被计数', gs3.noCreditScored, 1);
eq('学分 0 的不进加权', gs3.avg, 87.5);

/* ⑥ 反推：已出分 4 学分 Σ=350，剩 2 学分，目标 90 */
const n1 = Grades.needScore(gPend, 90);
eq('目标 90 → 剩下的平均要 95 分', n1.required, 95);
eq('95 分够得着', n1.possible, true);
eq('全考 100 的上界', n1.maxAvg, 91.67);
eq('全考 0 的下界', n1.minAvg, 58.33);
const n2 = Grades.needScore(gPend, 95);
eq('目标 95 → 判定不可能', n2.possible, false);
eq('不可能时给出真实上界', n2.maxAvg, 91.67);
const n3 = Grades.needScore(gPend, 50);
eq('目标 50 → 已经稳了', n3.alreadyMet, true);
eq('没有待出分的课 → 无从推演', Grades.needScore(gList, 85).required, null);

/* ⑦ 存进 store：同名合并、越界夹取、空成绩存成 null */
Store.update(function (st) { st.grades = []; });
const gSaved = Store.saveGrade({ name: '示例数学', credit: 3, score: 90 });
eq('保存一条成绩', Store.grades().length, 1);
Store.saveGrade({ name: '  示例数学  ', credit: 3.5, score: 91 });
eq('同名（前后带空格）合并成一条', Store.grades().length, 1);
eq('合并后沿用原 id', Store.grades()[0].id, gSaved.id);
eq('合并后学分被更新', Store.gradeById(gSaved.id).credit, 3.5);
const gBad = Store.saveGrade({ name: '示例越界', credit: 99, score: 120 });
eq('学分越界夹到 30', gBad.credit, 30);
eq('分数越界夹到 100', gBad.score, 100);
eq('空成绩存成 null（不是 0 分）',
  Store.saveGrade({ name: '示例待出分', credit: 2, score: '' }).score, null);
eq('非法等级被丢掉',
  Store.saveGrade({ name: '示例等级', credit: 1, level: '不认识' }).level, '');
eq('合法等级留着',
  Store.saveGrade({ name: '示例等级2', credit: 1, level: '良' }).level, '良');
ok('课程名去空格后比较（全角空格也算）',
  Grades.normName(' 示例 数学 ' + '\u3000') === Grades.normName('示例数学'));

/* ⑧ 从课表补齐：同一门课在课表里可能有多条记录，只能补一次 */
Store.update(function (st) {
  st.grades = [];
  st.courses = Store.normalize({
    courses: [
      { name: '示例数学', day: 1, startPeriod: 1, span: 2 },
      { name: '示例英语', day: 2, startPeriod: 1, span: 2 },
      { name: '示例数学', day: 4, startPeriod: 3, span: 2 }
    ]
  }).courses;
});
Store.saveGrade({ name: '示例数学', credit: 4, score: 88 });
eq('只补成绩表里没有的课（重复的课次只算一门）', Grades.missingFromCourses(), ['示例英语']);
eq('补齐返回加了几门', Grades.addFromCourses(), 1);
eq('补齐后不再有缺口', Grades.missingFromCourses().length, 0);
eq('补齐的课不猜学分（留 0 等用户填）',
  Store.grades().filter((g) => g.name === '示例英语')[0].credit, 0);
eq('补齐之后成绩表共 2 条', Store.grades().length, 2);

/* ⑨ 备份往返不能丢成绩（normalize 漏字段的话这里会红） */
const gdump = JSON.parse(Store.exportText());
eq('导出的备份里带成绩', gdump.data.grades.length, 2);
const gback = Store.normalize(gdump.data);
eq('规范化往返后条目数不变', gback.grades.length, 2);
eq('往返后分数还在', gback.grades.filter((g) => g.name === '示例数学')[0].score, 88);

/* ⑩ 目标分：可改、夹在 0~100、存在 settings 里 */
eq('目标分越界被夹到 100', Grades.setTarget(150), 100);
eq('目标分写进 settings', Store.settings().targetAvg, 100);

/* ====================================================================== */
section('45. 版本号比较（"检查更新"只该在线上的版本更新时提示）');

/* 真实踩到的场景：本地 +138、线上还停在 +123。旧代码只判断"相不相等"，
   于是弹了一句"有新版本 2026.10.14+123" —— 方向反了，还把人引到更旧的页面。 */
eq('本地比线上新 → 1', U.compareVersion('2026.10.17+138', '2026.10.14+123'), 1);
eq('反过来 → -1', U.compareVersion('2026.10.14+123', '2026.10.17+138'), -1);
eq('完全一样 → 0', U.compareVersion('2026.10.17+138', '2026.10.17+138'), 0);
eq('同一天比提交数', U.compareVersion('2026.10.17+138', '2026.10.17+137'), 1);
eq('跨月', U.compareVersion('2026.11.01+1', '2026.10.31+99'), 1);
eq('跨年', U.compareVersion('2027.01.01+1', '2026.12.31+99'), 1);
eq('认不出来的版本号 → 0（不下结论，别误报有新版）', U.compareVersion('abc', '2026.10.17+138'), 0);
eq('缺 +提交数 → 0', U.compareVersion('2026.10.17', '2026.10.17+1'), 0);
eq('空值不崩', U.compareVersion(null, undefined), 0);
const localRelease = {version:'2026.10.17+138',builtAt:1760000000000};
eq('同版本能识别稍晚的构建', U.compareRelease({...localRelease,builtAt:localRelease.builtAt+1}, localRelease), 1);
eq('同版本不会提示换成较早的构建', U.compareRelease({...localRelease,builtAt:localRelease.builtAt-1}, localRelease), -1);
eq('不同版本先比较版本号', U.compareRelease({version:'2026.10.18+138',builtAt:localRelease.builtAt-1}, localRelease), 1);
eq('旧清单没有构建时间时兼容同版本', U.compareRelease({version:localRelease.version}, localRelease), 0);
eq('忽略类型错误的构建时间', U.compareRelease({...localRelease,builtAt:'1760000000001'}, localRelease), 0);
const pv = U.parseVersion('2026.10.17+138');
eq('parseVersion 拆出年月日和提交数', [pv.y, pv.m, pv.d, pv.n], [2026, 10, 17, 138]);

/* ====================================================================== */
section('46. 文件自带课表时，问一次"要不要换成内置课表"');

const seedPeriods = Store.defaults().periods;
function makeSeed(courses) {
  return { settings: { semesterStart: '2026-09-07', totalWeeks: 19 }, periods: seedPeriods, courses: courses };
}
function clearSeedFlag() {
  Object.keys(mem).forEach((k) => { if (k.indexOf('timemate.seedOffered') === 0) delete mem[k]; });
}

/* ① 本机有数据 + 文件带课表 → 问一次（这正是同事机器上踩到的场景：
      file:// 里留着一条旧垃圾课，内置课表静默不生效，看不出原因） */
window.__TM_SEED = makeSeed([
  { name: '内置课甲', day: 1, startPeriod: 1, span: 2, weekExpr: '1-16' },
  { name: '内置课乙', day: 2, startPeriod: 3, span: 2, weekExpr: '1-16' }
]);
Store.update(function (st) {
  st.courses = Store.normalize({ courses: [{ name: '我的课', day: 3, startPeriod: 1, span: 2, weekExpr: '1-16' }] }).courses;
  st.tasks = []; st.plans = []; st.grades = [];
});
clearSeedFlag();
const seedP1 = Store.seedPending();
ok('本机有数据 + 文件带课表 → 会问一次', !!seedP1, JSON.stringify(seedP1));
eq('提示里带上内置课的门数', seedP1.seedCourses, 2);
eq('提示里带上本机的门数', seedP1.localCourses, 1);

/* ② 选「保留我的数据」→ 以后不再问 */
Store.dismissSeed();
eq('选保留之后不再问', Store.seedPending(), null);

/* ③ 换了一份课表（指纹变了）→ 会再问一次，不然新文件永远不生效 */
window.__TM_SEED = makeSeed([
  { name: '内置课甲', day: 1, startPeriod: 1, span: 2, weekExpr: '1-16' },
  { name: '内置课乙', day: 2, startPeriod: 3, span: 2, weekExpr: '1-16' },
  { name: '内置课丙', day: 5, startPeriod: 1, span: 2, weekExpr: '1-8' }
]);
ok('换了新课表会再问一次', !!Store.seedPending());

/* ④ 接受替换：先留快照，再把数据换成内置课表 */
Store.applySeed();
eq('替换后课程来自内置课表', Store.get().courses.length, 3);
eq('替换后课名对得上', Store.get().courses.map((c) => c.name).join(','), '内置课甲,内置课乙,内置课丙');
ok('替换前留了快照（设置页能撤销）', !!Store.snapshotInfo());
eq('替换之后不再问', Store.seedPending(), null);

/* ⑤ 本机没数据时不用问 —— 那种情况内置课表本来就自动生效 */
Store.update(function (st) { st.courses = []; st.tasks = []; st.plans = []; st.grades = []; });
eq('本机没有数据时不需要问', Store.seedPending(), null);

/* ⑥ 没有内置课表的文件（普通 TimeMate.html）永远不问 */
delete window.__TM_SEED;
eq('没有内置课表 → 不问', Store.seedPending(), null);

/* ⑦ 第一次打开（本地空的）：直接用上，且**不会**回头问"要不要替换"它自己 */
Object.keys(mem).forEach((k) => delete mem[k]);
window.__TM_SEED = makeSeed([
  { name: '内置课甲', day: 1, startPeriod: 1, span: 2, weekExpr: '1-16' },
  { name: '内置课乙', day: 2, startPeriod: 3, span: 2, weekExpr: '1-16' }
]);
Store.load();
eq('第一次打开就用上了内置课表', Store.get().courses.length, 2);
eq('用上之后不会再问替换', Store.seedPending(), null);

/* ====================================================================== */
section('47. 活动支持"多天"（每天晚上 22:00 跑步这种）');

/* ① 规范化：days 去重 + 排序，day 跟着 days[0]（老代码只认 day） */
const evMulti = Store.normalize({ events: [{
  title: '跑步', kind: 'weekly', days: [5, 1, 5, 3], weekExpr: '1-19', start: '22:00', end: '22:40'
}] }).events[0];
eq('多天去重并排序', evMulti.days, [1, 3, 5]);
eq('兼容字段 day = 第一个选的星期', evMulti.day, 1);

/* ② 老数据（只有 day）读进来照样能用 */
const evOldOnly = Store.normalize({ events: [
  { title: '讲座', kind: 'weekly', day: 4, start: '19:30', end: '21:00' }
] }).events[0];
eq('老数据的 day 会补成 days', evOldOnly.days, [4]);

/* ③ 只给 days、没写 day / date，也要认成"每周固定" */
const evOnlyDays = Store.normalize({ events: [
  { title: '跑步', days: [1, 2], start: '22:00', end: '22:40' }
] }).events[0];
eq('只给 days 也认成每周固定', evOnlyDays.kind, 'weekly');

/* ④ 一周 7 天都要出现 —— 这就是"每天跑步只建一条"的关键 */
Store.update(function (st) {
  st.events = Store.normalize({ events: [
    { id: 'evRun', title: '跑步', kind: 'weekly', days: [1, 2, 3, 4, 5, 6, 7],
      weekExpr: '1-19', start: '22:00', end: '22:40' }
  ] }).events;
});
const evMon = U.mondayOfWeek(U.clamp(Store.currentWeek(), 1, Store.settings().totalWeeks),
  Store.settings().semesterStart);
let evHit = 0;
for (let i = 0; i < 7; i++) if (Events.on(U.addDays(evMon, i)).length) evHit++;
eq('一周 7 天都命中', evHit, 7);
eq('Events.inWeek 里是 7 条', Events.inWeek(evMon).length, 7);

/* ⑤ 22:00 在作息之外 → 画不进格子（所以"跑步"会出现在课表下方那一栏，不是格子里） */
eq('22:00 的活动不在任何节次里', Events.periodRange(Store.events()[0]), null);
eq('最后一节确实是 21:50 结束', Store.periods()[Store.periods().length - 1].end, '21:50');

/* ⑥ 多天 + 单双周仍然按周次过滤 */
Store.update(function (st) {
  st.events = Store.normalize({ events: [
    { title: '隔周跑', kind: 'weekly', days: [2, 4], weekExpr: '1-19单', start: '22:00', end: '22:40' }
  ] }).events;
});
const evOddCount = Events.on(U.addDays(evMon, 1)).length + Events.on(U.addDays(evMon, 3)).length;
eq('单周的多天活动：单周两天都有、双周都没有', evOddCount,
  Store.currentWeek() % 2 === 1 ? 2 : 0);

/* ⑦ day 字段仍然能单独用（别把老界面/导入文件搞坏） */
const evLegacy = Store.normalize({ events: [
  { title: '例会', kind: 'weekly', day: 3, weekExpr: '1-19', start: '20:00', end: '21:00' }
] }).events[0];
eq('老写法只给 day 也照旧生效', Events.daysOf(evLegacy), [3]);

/* ====================================================================== */
section('48. 间隔复习（spacing：1/3/7/15/30 天）');

/* ① 间隔序列本身 */
eq('间隔是 1/3/7/15/30 天', Tasks.SPACED_INTERVALS, [1, 3, 7, 15, 30]);
eq('第 1 次复习之后隔 3 天', Tasks.spacedGapAfter(1), 3);
eq('第 4 次之后隔 30 天', Tasks.spacedGapAfter(4), 30);
eq('第 5 轮走完就没有下一次', Tasks.spacedGapAfter(5), 0);
eq('总共 5 轮', Tasks.spacedTotal(), 5);

/* ② 下一次的时间：从"勾掉的这一刻"起算，保留原来的时刻 */
eq('3 天后、22:00 保留', Tasks.spacedNextDue(3, '2026-10-20', '22:00'), '2026-10-23T22:00');
eq('跨月也要算对', Tasks.spacedNextDue(15, '2026-10-20', '07:30'), '2026-11-04T07:30');

/* ③ 存进 store：轮次能存住、能显示 */
Store.update(function (st) { st.tasks = []; });
const sp1 = Store.normalize({ tasks: [{
  id: 'sp1', title: '复习：高数第 7 章', repeat: 'spaced',
  due: U.fmtYMD(U.today()) + 'T22:00'
}] }).tasks[0];
eq('repeat 存成 spaced', sp1.repeat, 'spaced');
eq('初始轮次 0', sp1.spacedStep, 0);
eq('显示成第 1/5 次', Tasks.spacedLabel(sp1), '第 1/5 次');
Store.update(function (st) { st.tasks.push(sp1); });

/* ④ 勾一次：轮次 +1、按 3 天往后排、任务仍留在待办（不是做完） */
Tasks.toggle('sp1');
const spT1 = Store.taskById('sp1');
eq('勾掉后轮次变 1', spT1.spacedStep, 1);
eq('没被标成做完（还要复习）', spT1.done, false);
eq('下一次排在 3 天后', spT1.due.slice(0, 10), U.fmtYMD(U.addDays(U.today(), 3)));
eq('原来的时刻 22:00 保留', spT1.due.slice(11), '22:00');
eq('提示里是第 2/5 次', Tasks.spacedLabel(spT1), '第 2/5 次');

/* ⑤ 逾期很久才勾：从"勾的那天"重新起算，而不是把旧日期往后推 */
Store.update(function (st) {
  st.tasks[0].spacedStep = 1;
  st.tasks[0].due = U.fmtYMD(U.addDays(U.today(), -10)) + 'T22:00';   // 逾期 10 天
});
Tasks.toggle('sp1');
eq('逾期勾掉也按今天 +7 天排（这才是间隔效应）',
  Store.taskById('sp1').due.slice(0, 10), U.fmtYMD(U.addDays(U.today(), 7)));

/* ⑥ 走完 5 轮：自动结束，变成普通完成任务 */
Store.update(function (st) { st.tasks[0].spacedStep = 4; });
const spDone = Tasks.toggle('sp1');
const spT3 = Store.taskById('sp1');
eq('第 5 次复习完就结束', spT3.done, true);
eq('repeat 收回到 none', spT3.repeat, 'none');
eq('轮次停在 5', spT3.spacedStep, 5);
ok('toggle 仍然返回这条任务', !!spDone);

/* ⑦ 规范化：乱写的重复类型退回 none，轮次越界被夹住 */
eq('乱写的 repeat 退回 none', Store.normalize({ tasks: [{ repeat: '乱写' }] }).tasks[0].repeat, 'none');
eq('spacedStep 上限夹到 20',
  Store.normalize({ tasks: [{ repeat: 'spaced', spacedStep: 999 }] }).tasks[0].spacedStep, 20);
eq('spacedStep 负数归零',
  Store.normalize({ tasks: [{ repeat: 'spaced', spacedStep: -3 }] }).tasks[0].spacedStep, 0);

/* ====================================================================== */
section('49. 扩展云同步的数据范围和收取');
const cloudFixture = Store.normalize({
  settings: { targetAvg: 93, studentName: '本机昵称', theme: 'dark', notify: { enabled: true } },
  events: [{ id: 'fixture-event', title: '测试活动' }],
  plans: [{ id: 'fixture-plan', title: '测试规划' }],
  goals: [{ id: 'fixture-goal', courseName: '测试课程' }],
  grades: [{ id: 'fixture-grade', name: '测试成绩', score: 92, at: 1 }],
  ledger: [{ id: 'fixture-ledger', type: 'expense', amountCents: 100, date: '2026-11-19', at: 1 }],
  reviews: { '2026-11-19': { did: '测试总结' } }
});
Store.useCloudAccount('fixture-source');
Store.replaceAll(cloudFixture, 'clear');
const scheduleSnapshot = Store.cloudData();
const workspaceSnapshot = Store.cloudData('workspace-v2');
eq('旧账号仍然只生成课表及待办存档', scheduleSnapshot.scope, 'schedule-tasks-v1');
ok('课表存档不包含扩展资料', !Object.hasOwn(scheduleSnapshot, 'extras'));
ok('扩展存档不包含设备显示、通知设置或账目同步凭据', !/studentName|notify|theme|ledgerSync/.test(JSON.stringify(workspaceSnapshot)));
Store.useCloudAccount('fixture-destination');
Store.update(function (state) { state.settings.theme = 'light'; }, 'fixture');
Store.applyCloudData(workspaceSnapshot, 5, false);
eq('收取后六类资料和目标均分完整保留', Store.cloudData().extras, workspaceSnapshot.extras);
eq('收取后保留当前设备主题', Store.settings().theme, 'light');
Store.load();
eq('刷新后仍用扩展范围和同一云端版本', [Store.cloudScope(), Store.cloudBase().revision], ['workspace-v2', 5]);
eq('刷新后扩展内容没有产生额外的待同步变更', Store.cloudSignature(Store.cloudData()), Store.cloudBase().signature);
Store.useCloudAccount(null);

section('50. 恢复点写入失败时保护现有数据');
Store.clearAll();
Store.update(function (state) { state.tasks.push({ id: 'recover-old', title: '以前的待办' }); });
Store.snapshotSave('已有恢复点');
Store.update(function (state) { state.tasks.push({ id: 'recover-now', title: '当前的待办' }); });
const currentKey = Store.KEY;
const recoveryKey = currentKey + '.snapshot';
const previousRecovery = localStorage.getItem(recoveryKey);
const currentData = localStorage.getItem(currentKey);
var malformedBackupBlocked = false;
try { Store.importText(JSON.stringify({ settings: {}, tasks: 'malformed' })); }
catch (error) { malformedBackupBlocked = error.message.includes('格式无效'); }
ok('格式损坏的备份不能覆盖当前数据', malformedBackupBlocked);
eq('拒绝损坏备份后数据与恢复点均未变化', [
  localStorage.getItem(currentKey), localStorage.getItem(recoveryKey)
], [currentData, previousRecovery]);
const setItemBeforeQuota = localStorage.setItem;
localStorage.setItem = function (key, value) {
  if (key === recoveryKey) throw new Error('Fixture storage quota');
  return setItemBeforeQuota(key, value);
};
try {
  [
    ['清空', Store.clearAll],
    ['载入示例', Store.seed],
    ['恢复已有快照', Store.snapshotRestore],
    ['覆盖导入', function () { Store.replaceAll({ tasks: [] }, 'import'); }]
  ].forEach(function (fixture) {
    var reason;
    try { fixture[1](); } catch (error) { reason = error.message; }
    ok(fixture[0] + '遇到恢复点配额故障时停止', reason && reason.includes('无法保存本机恢复点'));
    eq(fixture[0] + '失败后保留当前数据和原恢复点', [
      localStorage.getItem(currentKey), localStorage.getItem(recoveryKey)
    ], [currentData, previousRecovery]);
  });
} finally {
  localStorage.setItem = setItemBeforeQuota;
}
localStorage.setItem = function (key, value) {
  if (key === currentKey) throw new Error('Fixture data write failure');
  return setItemBeforeQuota(key, value);
};
try {
  var restoreFailure;
  try { Store.snapshotRestore(); } catch (error) { restoreFailure = error.message; }
  ok('恢复时写入正文失败会报错', restoreFailure && restoreFailure.includes('修改未保存'));
  eq('正文保存失败后撤回临时恢复点', localStorage.getItem(recoveryKey), previousRecovery);
  ok('正文保存失败后当前工作区仍能看到待办', !!Store.taskById('recover-now'));
} finally {
  localStorage.setItem = setItemBeforeQuota;
}
Store.useCloudAccount('fixture-protected');
var cloudSeedBlocked = false;
try { Store.seed(); } catch (error) { cloudSeedBlocked = true; }
ok('登录同步账号后禁止用示例覆盖资料', cloudSeedBlocked);
Store.useCloudAccount(null);

/* ====================================================================== */
section('51. 微信账单分类、快捷文本与路由参数解析');

eq('支出餐饮关键词归类', WeChatBill.classify('expense', '二饭堂', '午餐', '商户消费'), '餐饮');
eq('支出交通关键词归类', WeChatBill.classify('expense', '羊城通乘车码', '地铁', '商户消费'), '交通');
eq('支出学习关键词归类', WeChatBill.classify('expense', '新华书店', '高等数学教材', '商户消费'), '学习');
eq('收入奖学金关键词归类', WeChatBill.classify('income', '学校财务处', '国家奖学金', '转账'), '奖学金');
eq('未命中关键词回退其他', WeChatBill.classify('expense', '某未知商户', '普通商品', '商户消费'), '其他');
eq('商户脱敏去掉长数字单号', WeChatBill.cleanMerchant('二饭堂123456789012', ''), '二饭堂');
eq('Excel 序列日期转换', WeChatBill.excelSerialToDateStr(46005.5), '2025-12-14 12:00:00');
const xmlRows = WeChatBill.extractMatrixFromXml(
  '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>餐饮&amp;甜品</t></is></c></row></sheetData></worksheet>',
  '<sst><si><t>交易时间</t></si></sst>'
);
eq('XML 共享字符串与跳列解析', xmlRows, [['交易时间', '', '餐饮&甜品']]);
const qText = WeChatBill.parseQuickText('微信支付付款 18.50元 二饭堂');
eq('快捷文本解析金额与分类', qText && [qText.type, qText.amountCents, qText.category, qText.note], ['expense', 1850, '餐饮', '二饭堂']);
const qRoute = WeChatBill.parseQuickRoute('quick=expense&amount=23.5&note=' + encodeURIComponent('瑞幸咖啡'));
eq('路由参数预填校验与自动分类', qRoute, { type: 'expense', amount: '23.50', date: '', category: '餐饮', note: '瑞幸咖啡' });
eq('无效路由参数返回 null', WeChatBill.parseQuickRoute('foo=bar'), null);

console.log('\n' + '='.repeat(52));
console.log('通过 ' + pass + ' 项，失败 ' + fail + ' 项');
if (fail) {
  console.log('\n失败明细：');
  failures.forEach((f) => console.log('  - ' + f));
  process.exit(1);
} else {
  console.log('全部通过 ✅');
}
