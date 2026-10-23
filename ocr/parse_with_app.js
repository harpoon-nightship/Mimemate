/* 用 TimeMate 自己的课表解析器解析 OCR 输出的 HTML，打印课程 JSON。
 * 这样"截图 → 课程"的准确率就是端到端真实值，不是只看 OCR 文本。
 * 用法: node parse_with_app.js <识别结果.html> [--periods <作息JSON>]
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src', 'js');
const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; }
};
global.window = global;
global.document = {
  createElement: () => ({ style: {}, classList: { add() {}, remove() {} }, appendChild() {}, querySelector: () => null, querySelectorAll: () => [] }),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  body: { appendChild() {}, classList: { add() {}, remove() {} } }
};

['utils.js', 'store.js', 'ui.js', 'courses.js', 'importer.js', 'tasks.js', 'planner.js'].forEach((f) => {
  vm.runInThisContext(fs.readFileSync(path.join(SRC, f), 'utf8'), { filename: f });
});

const argv = process.argv.slice(2);
let periodsJson = null;
const rest = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === '--periods') periodsJson = argv[++i];
  else rest.push(argv[i]);
}
const file = rest[0];
if (!file) { console.error('usage: node parse_with_app.js <result.html> [--periods <json>]'); process.exit(2); }
const html = fs.readFileSync(file, 'utf8');

/* 评估时必须让 App 用"样例自己画的那张作息表"来解析，否则量到的是作息表不一致，
   不是解析器的准确率：样例画的是 08:00 起、45 分钟一节，而 App 默认是广财作息
   （08:30 起）。格子里的 "08:00-09:40" 拿 08:30 的表去对，首节差 30 分钟、
   超过 20 分钟阈值 → 匹配失败 → 退回"按行号猜" → 跨节算成 1 而不是 2。 */
if (periodsJson) {
  try {
    const ps = JSON.parse(periodsJson);
    mem['timemate.state.v1'] = JSON.stringify({ periods: ps });
  } catch (e) {
    console.error('parse_with_app: --periods 不是合法 JSON: ' + e.message);
    process.exit(3);
  }
}

Store.load();
const result = Importer.parseInput(html, html);
console.log(JSON.stringify({
  meta: result.meta,
  warnings: result.warnings,
  courses: result.courses.map((c) => ({
    name: c.name, teacher: c.teacher, location: c.location,
    day: c.day, startPeriod: c.startPeriod, span: c.span, weekExpr: c.weekExpr,
    confidence: c.__src && c.__src.confidence
  }))
}, null, 1));
