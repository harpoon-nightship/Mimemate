/* ==========================================================================
 * tools/check-api.js
 * 静态检查：代码里调用的每一个跨模块函数，是否真的被那个模块导出了？
 *
 * 为什么专门做这个：这类错误（调了不存在的函数）**单元测试抓不到**
 * （测试不渲染界面，走不到那条路径），只有真的点开那个界面才会抛错。
 * 已经踩过两次：
 *   - U.parseDate()        —— utils 里只有 parseDateTime
 *   - currentWeek()        —— app.js 里应该是 Store.currentWeek()
 *
 * 做法：把每个文件里的 `var X = (function () { ... })();` 单独配对括号取出
 * （先用"把字符串和注释替换成空格"的办法消毒，避免花括号出现在字符串里），
 * 再从这个模块自己的 return { ... } 里读出导出的名字。
 *
 * 用法：node tools/check-api.js
 * ========================================================================== */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'src', 'js');

/** 把注释和字符串换成等长空格，这样括号配对不会被字符串里的 { } 干扰 */
function sanitize(code) {
  const out = code.split('');
  let i = 0;
  const blank = (from, to) => { for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' '; };
  while (i < code.length) {
    const c = code[i], n = code[i + 1];
    if (c === '/' && n === '/') { let j = code.indexOf('\n', i); if (j < 0) j = code.length; blank(i, j); i = j; continue; }
    if (c === '/' && n === '*') { let j = code.indexOf('*/', i + 2); j = j < 0 ? code.length : j + 2; blank(i, j); i = j; continue; }
    if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < code.length) {
        if (code[j] === '\\') { j += 2; continue; }
        if (code[j] === c) { j++; break; }
        if (c !== '`' && code[j] === '\n') break;      // 未闭合的字符串就此打住
        j++;
      }
      blank(i, j);
      i = j;
      continue;
    }
    i++;
  }
  return out.join('');
}

/** 在已消毒的文本里，从 openIdx（'{' 的位置）找配对的花括号 */
function matchBrace(s, openIdx) {
  let depth = 0;
  for (let i = openIdx; i < s.length; i++) {
    if (s[i] === '{') depth++;
    else if (s[i] === '}') { depth--; if (depth === 0) return i; }
  }
  return -1;
}

/** 从一个模块体里读出导出的名字（它自己那一层的 return { ... }） */
function exportsIn(sanitizedBody) {
  const names = new Set();
  let idx = -1;
  /* 找最后出现的、位于第一层（depth 1，即模块体内部）的 return { */
  const re = /return\s*\{/g;
  let m;
  while ((m = re.exec(sanitizedBody))) {
    /* 计算这个 return 处的嵌套深度：统计前面未配对的 { */
    let depth = 0;
    for (let i = 0; i < m.index; i++) {
      if (sanitizedBody[i] === '{') depth++;
      else if (sanitizedBody[i] === '}') depth--;
    }
    if (depth === 1) idx = m.index;      // 模块体本身是第一层
  }
  if (idx < 0) return names;
  const open = sanitizedBody.indexOf('{', idx);
  const close = matchBrace(sanitizedBody, open);
  if (close < 0) return names;
  const body = sanitizedBody.slice(open + 1, close);
  body.replace(/([A-Za-z_$][\w$]*)\s*:/g, (mm, k) => { names.add(k); return mm; });
  /* ES5 取值器：get depth() { ... } —— 没有冒号，要单独认 */
  body.replace(/\b(?:get|set)\s+([A-Za-z_$][\w$]*)\s*\(/g, (mm, k) => { names.add(k); return mm; });
  body.split(',').forEach((part) => {
    const t = part.trim();
    if (/^[A-Za-z_$][\w$]*$/.test(t)) names.add(t);
  });
  return names;
}

/** 扫出一个文件里所有 `var X = (function ... )();` 模块及其导出 */
function scanModules(code) {
  const s = sanitize(code);
  const found = {};
  const re = /var\s+([A-Za-z_$][\w$]*)\s*=\s*\(function\s*\([^)]*\)\s*\{/g;
  let m;
  while ((m = re.exec(s))) {
    const name = m[1];
    const open = s.indexOf('{', m.index + m[0].length - 1);
    const close = matchBrace(s, open);
    if (close < 0) continue;
    found[name] = exportsIn(s.slice(open, close + 1));
  }
  return found;
}

/** 跑一遍检查；作为脚本运行时打印报告，被测试 require 时只返回结果 */
function check(opts) {
  opts = opts || {};
  const files = fs.readdirSync(SRC).filter((f) => f.endsWith('.js'));
  const exportMap = {};
  const owner = {};
  const sources = {};

files.forEach((f) => {
  const code = fs.readFileSync(path.join(SRC, f), 'utf8');
  sources[f] = code;
  const mods = scanModules(code);
  Object.keys(mods).forEach((name) => {
    if (exportMap[name]) {
      console.log('  [!!] 模块重名：' + name + ' 同时出现在 ' + owner[name] + ' 和 ' + f);
    }
    exportMap[name] = mods[name];
    owner[name] = f;
  });
});

const defined = Object.keys(exportMap).sort();
const problems = [];
let total = 0;

files.forEach((f) => {
  const lines = sources[f].split('\n');
  const re = new RegExp('\\b(' + defined.join('|') + ')\\.([A-Za-z_$][\\w$]*)', 'g');
  lines.forEach((line, i) => {
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(line))) {
      const mod = m[1], fn = m[2];
      total++;
      const after = line.slice(m.index + m[0].length);
      if (/^\s*=[^=]/.test(after)) continue;              // 在给模块挂属性，不是调用
      if (!exportMap[mod].has(fn)) {
        problems.push({ file: f, line: i + 1, mod: mod, fn: fn, text: line.trim().slice(0, 92) });
      }
    }
  });
});

/* 被测试 require 时：只把结果交回去，不打印、更不能退出进程
   （之前漏了这一步，里面的 process.exit(0) 把整个测试套件提前结束了） */
if (require.main !== module) {
  return { moduleCount: defined.length, calls: total, problems: problems };
}
console.log('');
console.log('跨模块调用检查');
console.log('  ---------------------------------------------');
console.log('  模块 ' + defined.length + ' 个：' +
  defined.map((d) => d + '(' + exportMap[d].size + ')').join(' '));
console.log('  跨模块调用 ' + total + ' 次');
console.log('');
console.log('');

if (!problems.length) {
  console.log('  没有发现问题 ✓ 所有调用的函数都真实存在');
  console.log('');
  process.exit(0);
}

const grouped = {};
problems.forEach((p) => {
  const k = p.mod + '.' + p.fn;
  (grouped[k] = grouped[k] || []).push(p);
});
console.log('  发现问题 ' + Object.keys(grouped).length + ' 个：');
Object.keys(grouped).forEach((k) => {
  const list = grouped[k];
  const mod = k.split('.')[0];
  console.log('\n  [!!] ' + k + ' 不存在（' + list.length + ' 处）');
  const near = [...exportMap[mod]].filter((n) =>
    n.toLowerCase().slice(0, 4) === k.split('.')[1].toLowerCase().slice(0, 4));
  console.log('       ' + mod + ' 实际导出：' + [...exportMap[mod]].join(', '));
  if (near.length) console.log('       最接近的名字：' + near.join(', '));
  list.slice(0, 4).forEach((p) => console.log('       ' + p.file + ':' + p.line + '  ' + p.text));
  });
  console.log('');
  process.exit(1);
}

if (require.main === module) check();

module.exports = { check: check };
