import test from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(__dirname, '..', 'src', 'js');

const memory = new Map();
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  writable: true,
  value: {
    getItem: (key) => (memory.has(key) ? memory.get(key) : null),
    setItem: (key, value) => { memory.set(key, String(value)); },
    removeItem: (key) => { memory.delete(key); },
    clear: () => { memory.clear(); }
  }
});
if (typeof globalThis.window === 'undefined') globalThis.window = globalThis;

for (const file of ['utils.js', 'store.js', 'importer.js', 'wechat-bill.js']) {
  const code = fs.readFileSync(path.join(SRC, file), 'utf8');
  vm.runInThisContext(code, { filename: file });
}

const WeChatBill = globalThis.WeChatBill;
const Store = globalThis.Store;

/* ---------- 构造测试用 XLSX（真实 deflate 压缩） ---------- */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let c = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    c = CRC_TABLE[(c ^ buffer[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZip(files) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;
  for (const [name, content] of files) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
    const compressed = zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localParts.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralParts.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }
  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return new Uint8Array(Buffer.concat([...localParts, centralBuf, eocd]));
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildBillXlsx() {
  const shared = [];
  const sharedIndex = (text) => {
    let index = shared.indexOf(text);
    if (index < 0) {
      shared.push(text);
      index = shared.length - 1;
    }
    return index;
  };
  const cellShared = (ref, text) => `<c r="${ref}" t="s"><v>${sharedIndex(text)}</v></c>`;
  const cellInline = (ref, text) => `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(text)}</t></is></c>`;
  const cellNumber = (ref, value) => `<c r="${ref}"><v>${value}</v></c>`;
  const row = (r, cells) => `<row r="${r}">${cells.join('')}</row>`;

  const rows = [
    row(1, [cellInline('A1', '微信支付账单明细')]),
    row(18, [
      cellInline('A18', '对齐测试'),
      '<c r="F18"/>',
      cellInline('G18', '跳跃后')
    ]),
    row(19, [
      cellShared('A19', '交易时间'),
      cellShared('B19', '交易类型'),
      cellShared('C19', '收/支'),
      cellShared('D19', '金额（元）'),
      cellShared('E19', '当前状态'),
      cellShared('F19', '交易单号'),
      cellShared('G19', '交易对方'),
      cellShared('H19', '商品'),
      cellShared('I19', '备注')
    ]),
    row(20, [
      cellShared('A20', '2026-12-15 12:30:00'),
      cellInline('B20', '商户消费'),
      cellShared('C20', '支出'),
      cellShared('D20', '¥1,234.50'),
      cellShared('E20', '支付成功'),
      cellShared('F20', "\t'12345678901234567890'\t"),
      cellShared('G20', '美团外卖'),
      cellInline('H20', '午餐'),
      cellShared('I20', '隐私备注-FAKE-TOKEN-不要泄露')
    ]),
    row(21, [
      cellNumber('A21', '46023.5'),
      cellShared('B21', '转账'),
      cellInline('C21', '收入'),
      cellNumber('D21', '200.00'),
      cellShared('E21', '已收钱'),
      cellInline('F21', '22345678901234567890'),
      cellInline('G21', '妈妈'),
      cellShared('H21', '生活费'),
      cellInline('I21', '家庭敏感备注')
    ]),
    row(22, [
      cellShared('A22', '2026-12-15 12:30:00'),
      cellShared('B22', '商户消费'),
      cellShared('C22', '支出'),
      cellNumber('D22', '1234.50'),
      cellShared('E22', '支付成功'),
      cellInline('F22', '12345678901234567890'),
      cellShared('G22', '美团外卖'),
      cellInline('H22', '午餐')
    ]),
    row(23, [
      cellShared('A23', '2026-12-16 09:00:00'),
      cellShared('B23', '退款'),
      cellShared('C23', '收入'),
      cellNumber('D23', '12.35'),
      cellShared('E23', '已到账'),
      cellShared('F23', '32345678901234567890'),
      cellShared('G23', '美团外卖'),
      cellShared('H23', '退款')
    ]),
    row(24, [
      cellShared('A24', '2026-12-16 09:00:00'),
      cellShared('B24', '零钱通'),
      cellInline('C24', '/'),
      cellNumber('D24', '50.00'),
      cellShared('E24', '支付成功'),
      cellShared('F24', '42345678901234567890'),
      cellShared('G24', '零钱通'),
      cellShared('H24', '转入')
    ]),
    row(25, [
      cellShared('A25', '2026-12-16 09:00:00'),
      cellShared('B25', '商户消费'),
      cellShared('C25', '支出'),
      cellNumber('D25', '18.00'),
      cellShared('E25', '待支付'),
      cellShared('F25', '52345678901234567890'),
      cellShared('G25', '美团外卖'),
      cellShared('H25', '午餐')
    ]),
    row(26, [
      cellShared('A26', '2026-12-16 09:00:00'),
      cellShared('B26', '商户消费'),
      cellShared('C26', '支出'),
      cellNumber('D26', '18.00'),
      cellShared('E26', '支付成功'),
      cellShared('F26', '1.2345678901234567E+19'),
      cellShared('G26', '美团外卖'),
      cellShared('H26', '午餐')
    ]),
    row(27, [
      cellShared('A27', '2026-12-16 09:00:00'),
      cellShared('B27', '商户消费'),
      cellShared('C27', '支出'),
      cellNumber('D27', '12.345'),
      cellShared('E27', '支付成功'),
      cellShared('F27', '62345678901234567890'),
      cellShared('G27', '美团外卖'),
      cellShared('H27', '午餐')
    ]),
    row(28, [
      cellShared('A28', '2026-02-30 09:00:00'),
      cellShared('B28', '商户消费'),
      cellShared('C28', '支出'),
      cellNumber('D28', '9.90'),
      cellShared('E28', '支付成功'),
      cellShared('F28', '72345678901234567890'),
      cellShared('G28', '美团外卖'),
      cellShared('H28', '午餐')
    ])
  ];

  const sheetXml = `<worksheet><sheetData>${rows.join('')}</sheetData></worksheet>`;
  const sharedXml = `<sst count="${shared.length}" uniqueCount="${shared.length}">` +
    shared.map((text) => `<si><t xml:space="preserve">${escapeXml(text)}</t></si>`).join('') + '</sst>';
  const workbookXml = '<workbook><sheets><sheet name="账单" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const relsXml = '<Relationships><Relationship Id="rId1" Type="worksheet" Target="worksheets/sheet1.xml"/></Relationships>';

  return buildZip([
    ['xl/workbook.xml', workbookXml],
    ['xl/_rels/workbook.xml.rels', relsXml],
    ['xl/sharedStrings.xml', sharedXml],
    ['xl/worksheets/sheet1.xml', sheetXml]
  ]);
}

function encodeGb18030(text) {
  const decoder = new TextDecoder('gb18030');
  const needed = new Set();
  for (const ch of text) {
    if (ch.codePointAt(0) > 127) needed.add(ch);
  }
  const map = new Map();
  const pair = new Uint8Array(2);
  for (let b1 = 0x81; b1 <= 0xfe && map.size < needed.size; b1++) {
    for (let b2 = 0x40; b2 <= 0xfe && map.size < needed.size; b2++) {
      if (b2 === 0x7f) continue;
      pair[0] = b1;
      pair[1] = b2;
      const decoded = decoder.decode(pair);
      if (decoded.length === 1 && needed.has(decoded) && !map.has(decoded)) {
        map.set(decoded, [b1, b2]);
      }
    }
  }
  const bytes = [];
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    if (cp < 128) bytes.push(cp);
    else {
      const encoded = map.get(ch);
      if (!encoded) throw new Error('测试用 GB18030 编码缺少字符: ' + ch);
      bytes.push(encoded[0], encoded[1]);
    }
  }
  return new Uint8Array(bytes);
}

test('模块导出与常量', () => {
  assert.equal(WeChatBill.BILL_LIMIT, 2 * 1024 * 1024);
  for (const name of [
    'classify', 'cleanMerchant', 'excelSerialToDateStr', 'extractMatrixFromXml',
    'parseXlsxBuffer', 'parseMatrix', 'parseText', 'parseBytes',
    'parseQuickText', 'parseQuickRoute'
  ]) {
    assert.equal(typeof WeChatBill[name], 'function', name);
  }
});

test('classify 只返回合法账本分类', () => {
  assert.equal(WeChatBill.classify('expense', '美团外卖', '', ''), '餐饮');
  assert.equal(WeChatBill.classify('expense', '', '午餐', ''), '餐饮');
  assert.equal(WeChatBill.classify('expense', '地铁', '', ''), '交通');
  assert.equal(WeChatBill.classify('expense', '新华书店', '教材', ''), '学习');
  assert.equal(WeChatBill.classify('expense', '宿舍', '电费', ''), '住宿');
  assert.equal(WeChatBill.classify('expense', 'KTV', '', ''), '娱乐');
  assert.equal(WeChatBill.classify('expense', '屈臣氏', '日用品', ''), '日用');
  assert.equal(WeChatBill.classify('expense', '未知店铺', '', ''), '其他');
  assert.equal(WeChatBill.classify('income', '学校', '奖学金', ''), '奖学金');
  assert.equal(WeChatBill.classify('income', '', '兼职工资', ''), '兼职');
  assert.equal(WeChatBill.classify('income', '商户', '退款', ''), '退款');
  assert.equal(WeChatBill.classify('income', '妈妈', '生活费', ''), '生活费');
  assert.equal(WeChatBill.classify('income', '陌生人', '转账', ''), '其他');

  for (const type of ['expense', 'income']) {
    for (const sample of ['美团外卖', '地铁', '图书馆', '电费', '电影', '超市', '随便', '奖学金', '家教', '退回', '妈妈']) {
      const category = WeChatBill.classify(type, sample, '', '');
      assert.ok(Store.LEDGER_CATEGORIES[type].includes(category), type + ':' + category);
    }
  }
});

test('cleanMerchant 脱敏清洗', () => {
  assert.equal(WeChatBill.cleanMerchant('美团外卖', '午餐'), '美团外卖');
  assert.equal(WeChatBill.cleanMerchant('', '奶茶'), '奶茶');
  assert.equal(WeChatBill.cleanMerchant('/', ' 星巴克  '), '星巴克');
  assert.equal(WeChatBill.cleanMerchant('—', '便利店'), '便利店');
  assert.equal(WeChatBill.cleanMerchant('-', ''), '');
  assert.equal(WeChatBill.cleanMerchant('店铺13800138000', ''), '店铺');
  assert.equal(WeChatBill.cleanMerchant('12345678901234567890', ''), '');
  assert.equal(WeChatBill.cleanMerchant('  "星巴克  咖啡"  ', ''), '星巴克 咖啡');
  assert.equal(WeChatBill.cleanMerchant('商'.repeat(30), ''), '商'.repeat(24));
});

test('excelSerialToDateStr 转换与范围校验', () => {
  assert.equal(WeChatBill.excelSerialToDateStr(46023), '2026-01-01 00:00:00');
  assert.equal(WeChatBill.excelSerialToDateStr(46023.5), '2026-01-01 12:00:00');
  assert.equal(WeChatBill.excelSerialToDateStr('46023.25'), '2026-01-01 06:00:00');
  assert.equal(WeChatBill.excelSerialToDateStr(19999), '');
  assert.equal(WeChatBill.excelSerialToDateStr(80001), '');
  assert.equal(WeChatBill.excelSerialToDateStr('abc'), '');
});

test('extractMatrixFromXml 轻量 XML 解析', () => {
  const shared = '<sst>' +
    '<si><t>交易&amp;时间</t></si>' +
    '<si><r><t>美</t></r><r><t>团</t></r></si>' +
    '<si><t>a&#x41;&#66;</t></si>' +
    '</sst>';
  const sheet = '<worksheet><sheetData>' +
    '<row r="1">' +
      '<c r="A1" t="s"><v>0</v></c>' +
      '<c r="B1" t="s"><v>1</v></c>' +
      '<c r="C1" t="s"><v>2</v></c>' +
      '<c r="D1" t="inlineStr"><is><t>内联&lt;x&gt;</t></is></c>' +
      '<c r="E1" t="str"><v>文本</v></c>' +
      '<c r="F1" t="b"><v>1</v></c>' +
      '<c r="G1"><v>12.5</v></c>' +
    '</row>' +
    '<row r="2"><c r="A2" t="inlineStr"><is><t>开头</t></is></c><c r="H2"/><c r="I2" t="inlineStr"><is><t>跳</t></is></c></row>' +
    '</sheetData></worksheet>';
  const matrix = WeChatBill.extractMatrixFromXml(sheet, shared);
  assert.deepEqual(matrix[0], ['交易&时间', '美团', 'aAB', '内联<x>', '文本', '1', '12.5']);
  assert.equal(matrix[1][0], '开头');
  assert.equal(matrix[1][7], '');
  assert.equal(matrix[1][8], '跳');
});

test('parseXlsxBuffer / parseBytes 解析真实 deflate XLSX 且不泄露敏感列', async () => {
  const zip = buildBillXlsx();
  const matrix = await WeChatBill.parseXlsxBuffer(zip);
  const alignRow = matrix.find((row) => row.includes('对齐测试'));
  assert.ok(alignRow, '应找到含 F18 空列的测试行');
  assert.equal(alignRow[5], '');
  assert.equal(alignRow[6], '跳跃后');

  const result = await WeChatBill.parseBytes(zip, 'wechat-bill.xlsx');
  assert.equal(result.entries.length, 2);
  assert.equal(result.duplicates, 1);
  assert.equal(result.skipped, 6);
  assert.deepEqual(result.skippedReasons, {
    neutral: 1,
    refundOrTransfer: 1,
    status: 1,
    badOrder: 1,
    invalid: 2
  });

  const expense = result.entries[0];
  const expectedId = 'wxpay-' + createHash('sha256')
    .update('wechat-pay:12345678901234567890').digest('hex');
  assert.equal(expense.id, expectedId);
  assert.match(expense.id, /^wxpay-[0-9a-f]{64}$/);
  assert.equal(expense.type, 'expense');
  assert.equal(expense.date, '2026-12-15');
  assert.equal(expense.amountCents, 123450);
  assert.equal(expense.category, '餐饮');
  assert.equal(expense.suggestedCategory, '餐饮');
  assert.equal(expense.merchantHint, '美团外卖');
  assert.equal(expense.note, '微信账单');

  const income = result.entries[1];
  assert.equal(income.type, 'income');
  assert.equal(income.date, '2026-01-01');
  assert.equal(income.amountCents, 20000);
  assert.equal(income.category, '生活费');
  assert.equal(income.suggestedCategory, '生活费');
  assert.equal(income.merchantHint, '妈妈');
  assert.equal(income.note, '微信账单');

  const serialized = JSON.stringify(result);
  for (const secret of [
    '隐私备注', 'FAKE-TOKEN', '不要泄露', '家庭敏感备注',
    '12345678901234567890', '22345678901234567890', '32345678901234567890',
    '备注'
  ]) {
    assert.equal(serialized.includes(secret), false, '输出不应包含: ' + secret);
  }
  for (const entry of result.entries) {
    assert.equal(entry.note, '微信账单');
    assert.deepEqual(Object.keys(entry).sort(), [
      'amountCents', 'category', 'date', 'id', 'merchantHint',
      'note', 'suggestedCategory', 'type'
    ]);
  }

  const withCsvName = await WeChatBill.parseBytes(zip, 'renamed.csv');
  assert.equal(withCsvName.entries.length, 2);
});

test('UTF-8 CSV / TSV / 文本解析、跳过原因与重复去重', async () => {
  const csv = '\uFEFF微信支付账单明细\r\n' + [
    '交易时间,交易类型,交易对方,商品,收/支,金额（元）,当前状态,交易单号,备注',
    '2026-12-05 10:00:00,商户消费,星巴克,咖啡,支出,"¥1,234.50",支付成功,\t\'72345678901234567890\',隐私CSV备注',
    '2026-12-05 11:00:00,商户消费,地铁,交通,支出,5.00,支付成功,82345678901234567890,普通',
    '2026-12-05 12:00:00,商户消费,地铁,交通,支出,5.00,支付成功,82345678901234567890,重复',
    '2026-12-05 12:00:00,退款,美团外卖,退款,收入,10.00,已到账,92345678901234567890,退款',
    '2026-12-05 12:00:00,零钱通,零钱通,转入,/,50.00,支付成功,A2345678901234567890,中性',
    '2026-12-05 12:00:00,商户消费,便利店,日用,支出,3.00,待支付,B2345678901234567890,状态',
    '2026-12-05 12:00:00,商户消费,便利店,日用,支出,3.00,支付成功,1.23E+18,科学计数',
    '2026-02-30 12:00:00,商户消费,便利店,日用,支出,3.00,支付成功,62345678901234567890,日期非法'
  ].join('\r\n');

  const result = await WeChatBill.parseBytes(new TextEncoder().encode(csv), 'bill.csv');
  assert.equal(result.entries.length, 2);
  assert.equal(result.duplicates, 1);
  assert.equal(result.skipped, 5);
  assert.deepEqual(result.skippedReasons, {
    neutral: 1,
    refundOrTransfer: 1,
    status: 1,
    badOrder: 1,
    invalid: 1
  });
  assert.equal(result.entries[0].amountCents, 123450);
  assert.equal(result.entries[0].category, '餐饮');
  assert.equal(result.entries[0].date, '2026-12-05');
  assert.equal(result.entries[0].id, 'wxpay-' + createHash('sha256')
    .update('wechat-pay:72345678901234567890').digest('hex'));
  assert.equal(result.entries[1].amountCents, 500);
  assert.equal(result.entries[1].category, '交通');
  const serialized = JSON.stringify(result);
  assert.equal(serialized.includes('隐私CSV备注'), false);
  assert.equal(serialized.includes('82345678901234567890'), false);

  const tsv = [
    '交易时间\t交易类型\t收/支\t金额(元)\t当前状态\t交易单号\t交易对方\t商品',
    '2026-12-06 08:00:00\t商户消费\t支出\t18.00\t支付成功\t63345678901234567890\t食堂\t早餐'
  ].join('\n');
  const tsvResult = await WeChatBill.parseText(tsv);
  assert.equal(tsvResult.entries.length, 1);
  assert.equal(tsvResult.entries[0].amountCents, 1800);
  assert.equal(tsvResult.entries[0].category, '餐饮');
  assert.equal(tsvResult.entries[0].date, '2026-12-06');
});

test('GB18030 CSV 字节流回退解码', async () => {
  const text = [
    '交易时间,交易类型,收/支,金额(元),当前状态,交易单号',
    '2026-12-08 08:00:00,商户消费,支出,5.00,支付成功,52345678901234567890'
  ].join('\n');
  const bytes = encodeGb18030(text);
  const result = await WeChatBill.parseBytes(bytes, 'gbk-bill.csv');
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].amountCents, 500);
  assert.equal(result.entries[0].date, '2026-12-08');
  assert.equal(result.entries[0].note, '微信账单');
});

test('Importer 缺失时 CSV 兜底解析（含引号转义）', async () => {
  const saved = globalThis.Importer;
  try {
    globalThis.Importer = undefined;
    const csv = [
      '交易时间,交易类型,收/支,金额(元),当前状态,交易单号,交易对方,商品',
      '2026-12-07 09:00:00,商户消费,支出,8.50,支付成功,42345678901234567890,"虚构, 店铺","拿铁""大杯"""'
    ].join('\n');
    const result = await WeChatBill.parseText(csv);
    assert.equal(result.entries.length, 1);
    assert.equal(result.entries[0].amountCents, 850);
    assert.equal(result.entries[0].merchantHint, '虚构, 店铺');
  } finally {
    globalThis.Importer = saved;
  }
});

test('表头缺失、列缺失或重复时明确报错', async () => {
  await assert.rejects(() => WeChatBill.parseText('a,b\n1,2'),
    (error) => error instanceof Error && error.message === '找不到微信支付账单表头，请选择个人对账明细。');
  await assert.rejects(() => WeChatBill.parseText(
    '交易时间,交易类型,收/支,金额(元),交易单号\n2026-12-05 10:00:00,商户消费,支出,5.00,12345678901234567890'),
  (error) => error instanceof Error && error.message === '账单列不完整，请保留交易时间、类型、收支、金额、状态和交易单号。');
  await assert.rejects(() => WeChatBill.parseText(
    '交易时间,交易类型,收/支,金额(元),当前状态,交易单号,交易单号\n2026-12-05 10:00:00,商户消费,支出,5.00,支付成功,12345678901234567890,12345678901234567890'),
  (error) => error instanceof Error && error.message === '账单列不完整，请保留交易时间、类型、收支、金额、状态和交易单号。');
});

test('体积上限与畸形 ZIP 被干净拒绝', async () => {
  await assert.rejects(() => WeChatBill.parseText(''), /2 MB/);
  await assert.rejects(() => WeChatBill.parseText('x'.repeat(WeChatBill.BILL_LIMIT + 1)), /2 MB/);
  await assert.rejects(() => WeChatBill.parseBytes(new Uint8Array(0), 'empty.csv'), /2 MB/);
  await assert.rejects(() => WeChatBill.parseBytes(new Uint8Array(WeChatBill.BILL_LIMIT + 1), 'big.csv'), /2 MB/);

  const malformedZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6, 7, 8]);
  await assert.rejects(() => WeChatBill.parseBytes(malformedZip, 'bad.xlsx'),
    (error) => error instanceof Error && /压缩包/.test(error.message));
  await assert.rejects(() => WeChatBill.parseXlsxBuffer(new Uint8Array([0x50, 0x4b, 0x03, 0x04])),
    (error) => error instanceof Error && /压缩包/.test(error.message));
  await assert.rejects(() => WeChatBill.parseBytes(new TextEncoder().encode('not a zip'), 'bad.xlsx'),
    (error) => error instanceof Error && /Excel 压缩包/.test(error.message));
});

test('缺少 WebCrypto 时给出可读错误', async (t) => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
  if (!descriptor || descriptor.configurable === false) {
    t.skip('当前环境 crypto 属性不可配置');
    return;
  }
  const matrix = [
    ['交易时间', '交易类型', '收/支', '金额(元)', '当前状态', '交易单号'],
    ['2026-12-05 10:00:00', '商户消费', '支出', '5.00', '支付成功', '12345678901234567890']
  ];
  Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true, writable: true });
  try {
    await assert.rejects(() => WeChatBill.parseMatrix(matrix),
      (error) => error instanceof Error && error.message === '请使用 HTTPS 站点或本机预览导入账单。');
  } finally {
    Object.defineProperty(globalThis, 'crypto', descriptor);
  }
});

test('parseQuickText 识别金额、收支、日期与分类', () => {
  let quick = WeChatBill.parseQuickText('微信支付付款 18.50元 二饭堂');
  assert.deepEqual(quick, {
    type: 'expense',
    amountCents: 1850,
    date: '',
    category: '餐饮',
    note: '二饭堂'
  });

  quick = WeChatBill.parseQuickText('向美团外卖支付¥26.80');
  assert.equal(quick.type, 'expense');
  assert.equal(quick.amountCents, 2680);
  assert.equal(quick.category, '餐饮');
  assert.match(quick.note, /美团外卖/);
  assert.equal(/\d/.test(quick.note), false);

  quick = WeChatBill.parseQuickText('微信支付收款 200元 兼职');
  assert.equal(quick.type, 'income');
  assert.equal(quick.amountCents, 20000);
  assert.equal(quick.category, '兼职');
  assert.equal(quick.note, '兼职');

  quick = WeChatBill.parseQuickText('收到转账 500.00 妈妈生活费');
  assert.equal(quick.type, 'income');
  assert.equal(quick.amountCents, 50000);
  assert.equal(quick.category, '生活费');
  assert.match(quick.note, /生活费/);

  quick = WeChatBill.parseQuickText('奶茶 15.5');
  assert.equal(quick.type, 'expense');
  assert.equal(quick.amountCents, 1550);
  assert.equal(quick.category, '餐饮');
  assert.equal(quick.note, '奶茶');

  quick = WeChatBill.parseQuickText('2026-12-15 奶茶 15.5');
  assert.equal(quick.date, '2026-12-15');
  assert.equal(quick.amountCents, 1550);
  assert.equal(quick.note, '奶茶');

  quick = WeChatBill.parseQuickText('12:30 奶茶 15.5');
  assert.equal(quick.date, '');
  assert.equal(quick.amountCents, 1550);

  quick = WeChatBill.parseQuickText('2026-13-40 奶茶 15');
  assert.equal(quick.date, '');
  assert.equal(quick.amountCents, 1500);

  quick = WeChatBill.parseQuickText('微信支付付款 1,234.50元 书店');
  assert.equal(quick.amountCents, 123450);
  assert.equal(quick.category, '学习');

  assert.equal(WeChatBill.parseQuickText('订单号 1234567890123456'), null);
  assert.equal(WeChatBill.parseQuickText('付款 12345678'), null);
  assert.equal(WeChatBill.parseQuickText('没有金额的句子'), null);
  assert.equal(WeChatBill.parseQuickText(''), null);
  assert.equal(WeChatBill.parseQuickText(null), null);
});

test('parseQuickRoute 解析并严格校验显式参数', () => {
  let route = WeChatBill.parseQuickRoute(
    'quick=expense&amount=18.5&category=' + encodeURIComponent('餐饮') +
    '&note=' + encodeURIComponent('二饭堂') + '&date=2026-12-15');
  assert.deepEqual(route, {
    type: 'expense',
    amount: '18.50',
    date: '2026-12-15',
    category: '餐饮',
    note: '二饭堂'
  });

  route = WeChatBill.parseQuickRoute('?quick=income&amount=1000&category=' +
    encodeURIComponent('不存在') + '&note=' + encodeURIComponent('奖学金'));
  assert.deepEqual(route, {
    type: 'income',
    amount: '1000.00',
    date: '',
    category: '奖学金',
    note: '奖学金'
  });

  route = WeChatBill.parseQuickRoute('text=' + encodeURIComponent('微信支付付款18.5元二饭堂'));
  assert.equal(route.type, 'expense');
  assert.equal(route.amount, '18.50');
  assert.equal(route.date, '');
  assert.equal(route.category, '餐饮');
  assert.equal(route.note, '二饭堂');

  route = WeChatBill.parseQuickRoute(
    'text=' + encodeURIComponent('微信支付付款18.5元二饭堂') +
    '&quick=income&amount=99.999&date=2026-02-30&note=' + encodeURIComponent('a\nb\u0007c'));
  assert.equal(route.type, 'income');
  assert.equal(route.amount, '');
  assert.equal(route.date, '');
  assert.equal(route.note, 'abc');
  assert.equal(route.category, '其他');

  route = WeChatBill.parseQuickRoute('quick=expense');
  assert.deepEqual(route, { type: 'expense', amount: '', date: '', category: '其他', note: '' });

  route = WeChatBill.parseQuickRoute('quick=expense&amount=2&note=' + encodeURIComponent('字'.repeat(120)));
  assert.equal(route.amount, '2.00');
  assert.equal(route.note.length, 100);

  assert.equal(WeChatBill.parseQuickRoute(''), null);
  assert.equal(WeChatBill.parseQuickRoute('foo=bar'), null);
  assert.equal(WeChatBill.parseQuickRoute('quick='), null);
  assert.equal(WeChatBill.parseQuickRoute(null), null);
});
