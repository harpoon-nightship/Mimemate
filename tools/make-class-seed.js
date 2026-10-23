#!/usr/bin/env node
/**
 * 从你的真实课表生成"班级课表"种子（class-seed.json）
 *
 * 用途：部署后 https://站点/class/ 打开就有课表，同学零步骤。
 *
 * 会剔除**你个人的**项目（不是你班的公共课）—— 用 --drop 指定关键词。
 *   ⚠️ 这里**不要写真实课程名**：这个文件是进仓库的，写进去等于把课表公开了，
 *      tools/check-history.py 会直接报红（历史上就踩过一次）。
 *   其余课程原样保留（课程名、老师、地点都是班里共同的课表信息）。
 *
 * 用法：
 *   node tools/make-class-seed.js 我的课表-2026-2027-1.json [输出文件]
 *   node tools/make-class-seed.js 我的课表-2026-2027-1.json class-seed.json --drop 足球 --drop 竞赛 --drop 值班
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const args = process.argv.slice(2);

const drops = [];
const positional = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--drop' && args[i + 1]) { drops.push(args[++i]); }
  else positional.push(args[i]);
}
const src = positional[0] || '我的课表-2026-2027-1.json';
const out = positional[1] || 'class-seed.json';
const dropWords = drops.length ? drops : ['足球', '竞赛辅导', '值班'];

const raw = JSON.parse(fs.readFileSync(path.join(ROOT, src), 'utf8'));
const all = raw.courses || [];
const kept = all.filter((c) => !dropWords.some((w) => String(c.name || '').indexOf(w) >= 0));
const dropped = all.filter((c) => dropWords.some((w) => String(c.name || '').indexOf(w) >= 0));

const seed = {
  timemate: 'coursefile',
  name: '班级课表（示例）',
  exportedAt: new Date().toISOString().slice(0, 10),
  meta: raw.meta,
  settings: raw.settings,
  periods: raw.periods,
  courses: kept,
  plans: [],
  tasks: []
};

fs.writeFileSync(path.join(ROOT, out), JSON.stringify(seed, null, 2), 'utf8');

console.log('');
console.log('  班级课表种子已生成: ' + out);
console.log('    原始课程      ' + all.length + ' 条');
console.log('    剔除个人项目  ' + dropped.length + ' 条  ' +
  dropped.map((c) => c.name).join(' / '));
console.log('    保留（班里的）' + kept.length + ' 条');
console.log('    学期          ' + seed.settings.semesterStart + ' 起 ' + seed.settings.totalWeeks + ' 周');
console.log('    作息          ' + seed.periods.length + ' 节');
console.log('');
