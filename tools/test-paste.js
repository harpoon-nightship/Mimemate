#!/usr/bin/env node
/**
 * 粘贴导入的容错实测
 *
 * 同学遇到的现实是：教务系统五花八门，复制出来的东西千奇百怪。
 * 这里放一堆**真实会出现的形态**，跑一遍 Importer.parseInput，
 * 看能不能都解析对。跑不通的就是要补的容错。
 *
 * 用法：node tools/test-paste.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');

const mem = {};
global.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  clear: () => {}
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

['utils.js', 'store.js', 'ui.js', 'importer.js'].forEach((f) => {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, 'src', 'js', f), 'utf8'), { filename: f });
});

Store.load();
Store.update((st) => {
  st.settings.semesterStart = '2026-09-07';
  st.settings.totalWeeks = 19;
});

/* ---------------- 素材 ---------------- */

const CASES = [
  {
    name: '① 正方教务：一行一门课',
    text: [
      '数据结构 王建国副教授 教学楼A305 周一 1-2节 1-16周',
      '学术英语 李静讲师 教学楼B205 周二 3-4节 1-16周',
      'Python程序设计 孙立 教学楼B214 周四 5-6节 2-16周'
    ].join('\n'),
    want: 3
  },
  {
    name: '② Excel 式引号 TSV（真实场景会同时带 HTML，走更准的那条路；这里只要求给出警告）',
    text: [
      '节次\t周一\t周二\t周三',
      '1-2节\t"数据结构\n王建国\n1-16周"\t"学术英语\n李静\n1-16周"\t',
      '3-4节\t\t"Python程序设计\n孙立\n2-16周"\t"专业导论\n赵敏\n7,9,12,14周"'
    ].join('\n'),
    wantWarn: true
  },
  {
    name: '②b 纯文本折行（无法还原，但必须给出警告）',
    text: [
      '节次\t周一\t周二\t周三',
      '1-2节\t数据结构\n王建国\n1-16周\t学术英语\n李静\n1-16周\t',
      '3-4节\t\tPython程序设计\n孙立\n2-16周\t专业导论\n赵敏\n7,9,12,14周'
    ].join('\n'),
    wantWarn: true
  },
  {
    name: '③ 全角空格 / 全角数字混用',
    text: [
      '高等数学１　王建国副教授　教学楼A305　星期一　第１-２节　１-１６周',
      '学术英语　李静　教学楼B205　星期三　第3-4节　1-16周(单)'
    ].join('\n'),
    want: 2
  },
  {
    name: '④ 节次/周次的多种写法',
    text: [
      '高等数学 张伟 教一101 周一 1~2节 1-16周',
      '学术英语 李静 教一102 周二 1,2节 1-16周',
      '程序设计 王芳 教一103 周三 第1-2节 单周',
      '体育 赵敏 田径场 周五 3-4节 1,3,5,7周'
    ].join('\n'),
    want: 4
  },
  {
    name: '⑤ 带教务系统的页眉页脚（常见噪声）',
    text: [
      '我的课表',
      '2026-2027学年第一学期',
      '节次\t星期一\t星期二\t星期三',
      '1-2\t数据结构 王建国 1-16周 教学楼A305\t\t',
      '打印 关闭',
      '共 1 页'
    ].join('\n'),
    want: 1
  },
  {
    name: '⑥ 课程名带括号和英文',
    text: [
      '体育（羽毛球） 赵敏 体育馆 周一 3-4节 1-16周',
      'College English Ⅱ 李静 教一102 周二 1-2节 1-16周'
    ].join('\n'),
    want: 2
  },
  {
    name: '⑦ 缺周次（应能兜底成整学期）',
    text: '工程导论 周涛 教学楼B201 周五 5-6节',
    want: 1
  },
  {
    name: '⑧ 中文数字节次/星期',
    text: '工程伦理 吴强 教学楼C103 星期四 第三、四节 1-16周',
    want: 1
  }
];

/* ---------------- 跑 ---------------- */

console.log('');
console.log('  粘贴导入容错实测');
console.log('  ---------------------------------------------');

let pass = 0;
const failures = [];

CASES.forEach((c) => {
  let res = null;
  let err = null;
  try {
    res = Importer.parseInput(c.text, null);
  } catch (e) {
    err = e;
  }
  const n = res && res.courses ? res.courses.length : 0;
  var ok = false;
  if (c.wantWarn) ok = !err && !!res && (res.warnings || []).length > 0;
  else ok = !err && n === c.want;
  if (ok) pass++;
  else failures.push({ name: c.name, want: c.want, got: n, err: err && err.message, res: res });

  const mark = ok ? '✓' : '✗';
  console.log('  ' + mark + ' ' + c.name + '   ' + (c.wantWarn ? ('警告 ' + ((res && res.warnings || []).length) + ' 条') : ('期望 ' + c.want + ' 门，解析出 ' + n + ' 门')) +
    (err ? '  （抛错：' + err.message + '）' : ''));
  if (!ok && res && res.courses) {
    res.courses.slice(0, 6).forEach((k) => {
      console.log('        ' + [k.name, k.teacher, k.location, '周' + (k.day || '?'), (k.startPeriod || '?') + '节', k.weekExpr]
        .join(' | '));
    });
  }
});

console.log('');
console.log('  通过 ' + pass + ' / ' + CASES.length);
console.log('');
process.exit(pass === CASES.length ? 0 : 1);
