/* ==========================================================================
 * TimeMate · wechat-bill.js
 * 微信支付账单解析：CSV / TSV / Excel(.xlsx) 明细、快捷文本与路由参数。
 *
 * 隐私约定：
 *   1. 不读取、不保存账单中的敏感附加列；
 *   2. 交易单号只用于 SHA-256 派生去重 id，明文不进入任何返回字段；
 *   3. 条目备注统一为「微信账单」，商户预览只做脱敏短名。
 *
 * 依赖：Store（分类与金额/日期校验）、Importer（文本矩阵，可选）、U。
 * ========================================================================== */
var WeChatBill = (function () {
  'use strict';

  var BILL_LIMIT = 2 * 1024 * 1024;
  var MAX_XML_ROWS = 20000;
  var MAX_ZIP_ENTRIES = 128;
  var MAX_UNCOMPRESSED_BYTES = 20 * 1024 * 1024;

  var EXPENSE_KEYWORDS = [
    ['餐饮', /食堂|饭堂|餐厅|美食|外卖|美团外卖|饿了么|奶茶|咖啡|瑞幸|星巴克|霸王茶姬|蜜雪|喜茶|古茗|茶百道|肯德基|麦当劳|汉堡|烧烤|火锅|面馆|粉面|包子|早餐|午餐|晚餐|夜宵|水果|零食|面包|蛋糕|烘焙|甜品|饮品|华莱士|塔斯汀|沙县|便利蜂餐饮|吃饭|干饭/i],
    ['交通', /地铁|公交|羊城通|岭南通|交通卡|乘车码|高德|滴滴|打车|网约车|出租车|单车|哈啰|青桔|美团单车|高铁|12306|铁路|火车|机票|航空|大巴|校巴|停车|加油|顺风车|出行|通乘/i],
    ['学习', /书店|图书|教材|文具|打印|复印|考研|四六级|教资|报名费|课程|网课|知网|百度网盘|题库|笔记|考试|论文|新华书店|当当|多抓鱼|学费|校园卡教务|实验|英语|高数/i],
    ['住宿', /水费|电费|水电|宿舍|房租|物业|燃气|宽带|校园网|网费|住宿费|洗衣|烘干|饮水|热水|空调费/i],
    ['娱乐', /电影|影院|淘票票|猫眼|游戏|steam|腾讯游戏|网易游戏|米哈游|b站|哔哩哔哩|爱奇艺|优酷|芒果|qq音乐|网易云|ktv|剧本杀|桌游|台球|演出|门票|景点|旅游|演唱会|漫展|会员影视/i],
    ['日用', /超市|便利店|美宜佳|7-eleven|711|全家|罗森|屈臣氏|名创优品|盒马|山姆|京东|淘宝|拼多多|天猫|唯品会|药房|药店|医院|校医|理发|美发|洗护|快递|菜鸟|顺丰|中通|圆通|申通|韵达|话费|联通|移动|电信|日用品|百货|纸巾/i]
  ];

  var INCOME_KEYWORDS = [
    ['奖学金', /奖学金|助学金|补贴|补助|资助|评优/i],
    ['兼职', /兼职|实习|工资|薪酬|劳务|家教|稿费|设计费|开发费|发薪|结算/i],
    ['退款', /退款|退回|退费|赔付|理赔|售后/i],
    ['生活费', /生活费|爸|妈|父|母|家人|家用|零花钱|亲属卡/i]
  ];

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function cleanMerchant(counterparty, product) {
    var first = String(counterparty == null ? '' : counterparty).trim();
    var source = (first && !/^[\/—\-]+$/.test(first)) ? first : String(product == null ? '' : product);
    var s = source
      .replace(/\d{8,}/g, ' ')
      .replace(/^[\s"'“”‘’「」『』]+|[\s"'“”‘’「」『』]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!s) return '';
    return s.slice(0, 24).trim();
  }

  function classify(type, counterparty, product, kind) {
    var isIncome = type === 'income';
    var text = (String(counterparty == null ? '' : counterparty) + ' ' +
      String(product == null ? '' : product) + ' ' +
      String(kind == null ? '' : kind)).toLowerCase();
    var rules = isIncome ? INCOME_KEYWORDS : EXPENSE_KEYWORDS;
    for (var i = 0; i < rules.length; i++) {
      if (rules[i][1].test(text)) return rules[i][0];
    }
    return '其他';
  }

  function excelSerialToDateStr(serial) {
    var n = typeof serial === 'number' ? serial : Number(String(serial == null ? '' : serial).trim());
    if (!isFinite(n) || n < 20000 || n > 80000) return '';
    var totalSeconds = Math.round(n * 86400);
    var days = Math.floor(totalSeconds / 86400);
    var secOfDay = totalSeconds - days * 86400;
    var base = Date.UTC(1899, 11, 30) + days * 86400000;
    var date = new Date(base);
    var year = date.getUTCFullYear();
    var month = pad2(date.getUTCMonth() + 1);
    var day = pad2(date.getUTCDate());
    var hour = pad2(Math.floor(secOfDay / 3600));
    var minute = pad2(Math.floor((secOfDay % 3600) / 60));
    var second = pad2(secOfDay % 60);
    return year + '-' + month + '-' + day + ' ' + hour + ':' + minute + ':' + second;
  }

  /* ======================================================================
   * 轻量 XML 解析（不依赖 DOMParser，也不引入命名空间地址）
   * ====================================================================== */

  function decodeEntities(s) {
    return String(s == null ? '' : s).replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, function (m, code) {
      if (code === 'amp') return '&';
      if (code === 'lt') return '<';
      if (code === 'gt') return '>';
      if (code === 'quot') return '"';
      if (code === 'apos') return "'";
      var num = code.charAt(1) === 'x' || code.charAt(1) === 'X'
        ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      if (!isFinite(num) || num < 0 || num > 0x10ffff) return '';
      try { return String.fromCodePoint(num); } catch (e) { return ''; }
    });
  }

  function attrValue(tag, name) {
    var safeName = String(name).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    var re = new RegExp('(?:^|\\s)' + safeName + '\\s*=\\s*["\']([^"\']*)["\']', 'i');
    var m = re.exec(String(tag == null ? '' : tag));
    return m ? decodeEntities(m[1]) : '';
  }

  function columnIndexFromRef(ref) {
    var m = /^\$?([A-Za-z]+)/.exec(String(ref == null ? '' : ref).trim());
    if (!m) return -1;
    var letters = m[1].toUpperCase();
    var index = 0;
    for (var i = 0; i < letters.length; i++) {
      index = index * 26 + (letters.charCodeAt(i) - 64);
    }
    return index - 1;
  }

  function extractAllTextNodes(fragment) {
    var out = '';
    var re = /<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g;
    var m;
    while ((m = re.exec(String(fragment == null ? '' : fragment)))) {
      out += decodeEntities(m[1]);
    }
    return out;
  }

  function extractMatrixFromXml(sheetXml, sharedStringsXml) {
    var shared = [];
    if (sharedStringsXml) {
      var siRe = /<si\b[^>]*>([\s\S]*?)<\/si>/g;
      var siMatch;
      var sharedText = String(sharedStringsXml);
      while ((siMatch = siRe.exec(sharedText))) {
        shared.push(extractAllTextNodes(siMatch[1]));
      }
    }

    var rows = [];
    var sheetText = String(sheetXml == null ? '' : sheetXml);
    var rowRe = /<row\b[^>]*>([\s\S]*?)<\/row>/g;
    var rowMatch;
    while (rows.length < MAX_XML_ROWS && (rowMatch = rowRe.exec(sheetText))) {
      var rowInner = rowMatch[1];
      var row = [];
      var nextCol = 0;
      var cellRe = /<c\b([^>]*?)(\/?)>/g;
      var cellMatch;
      while ((cellMatch = cellRe.exec(rowInner))) {
        var attrs = cellMatch[1];
        var selfClosing = cellMatch[2] === '/';
        var ref = attrValue(attrs, 'r');
        var refCol = ref ? columnIndexFromRef(ref) : -1;
        if (selfClosing) {
          if (refCol >= 0) nextCol = refCol + 1;
          else nextCol += 1;
          continue;
        }
        var closeAt = rowInner.indexOf('</c>', cellRe.lastIndex);
        if (closeAt < 0) {
          cellRe.lastIndex = rowInner.length;
          continue;
        }
        var content = rowInner.slice(cellRe.lastIndex, closeAt);
        cellRe.lastIndex = closeAt + 4;

        var col = refCol >= 0 ? refCol : nextCol;
        nextCol = col + 1;
        var cellType = attrValue(attrs, 't');
        var value = '';
        if (cellType === 'inlineStr') {
          value = extractAllTextNodes(content);
        } else {
          var vm = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(content);
          var raw = vm ? decodeEntities(vm[1]) : '';
          if (cellType === 's') {
            var idx = parseInt(raw, 10);
            value = (!isNaN(idx) && idx >= 0 && idx < shared.length) ? shared[idx] : '';
          } else {
            value = raw;
          }
        }
        for (var fill = row.length; fill < col; fill++) row.push('');
        row[col] = value;
      }
      rows.push(row);
    }
    return rows;
  }

  /* ======================================================================
   * ZIP / XLSX 解析
   * ====================================================================== */

  function toUint8(input) {
    if (!input) return null;
    if (input instanceof Uint8Array) return input;
    if (typeof ArrayBuffer !== 'undefined' && input instanceof ArrayBuffer) return new Uint8Array(input);
    if (typeof ArrayBuffer !== 'undefined' && ArrayBuffer.isView(input)) {
      return new Uint8Array(input.buffer, input.byteOffset || 0, input.byteLength);
    }
    return null;
  }

  function decodeUtf8(bytes) {
    if (typeof TextDecoder === 'function') return new TextDecoder('utf-8').decode(bytes);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return out;
  }

  async function inflateRaw(data, limit) {
    if (typeof DecompressionStream !== 'function') {
      throw new Error('当前浏览器不支持解析 Excel 账单，请改用 CSV。');
    }
    var stream = new DecompressionStream('deflate-raw');
    var writer = stream.writable.getWriter();
    var reader = stream.readable.getReader();
    var aborted = false;
    var CHUNK = 64 * 1024;
    var writing = (async function () {
      try {
        for (var off = 0; off < data.length && !aborted; off += CHUNK) {
          await writer.write(data.subarray(off, Math.min(data.length, off + CHUNK)));
        }
        if (!aborted) await writer.close();
        else { try { await writer.abort(); } catch (e) {} }
      } catch (e) {
        if (!aborted) throw e;
      }
    })();

    var chunks = [];
    var total = 0;
    try {
      while (true) {
        var step = await reader.read();
        if (step.done) break;
        var value = step.value;
        total += value.length;
        if (total > limit) {
          aborted = true;
          try { await reader.cancel(); } catch (e) {}
          throw new Error('账单解压后体积过大，已停止解析。');
        }
        chunks.push(value);
      }
    } catch (error) {
      aborted = true;
      try { await reader.cancel(); } catch (e) {}
      try { await writing; } catch (e) {}
      if (error && /体积过大/.test(error.message || '')) throw error;
      throw new Error('账单压缩包已损坏，无法解析。');
    }
    try { await writing; } catch (e) { throw new Error('账单压缩包已损坏，无法解析。'); }

    var out = new Uint8Array(total);
    var pos = 0;
    chunks.forEach(function (chunk) { out.set(chunk, pos); pos += chunk.length; });
    return out;
  }

  function resolveZipPath(basePath, target) {
    var t = String(target == null ? '' : target).replace(/\\/g, '/');
    if (t.charAt(0) === '/') {
      t = t.slice(1);
    } else {
      var baseParts = String(basePath == null ? '' : basePath).split('/');
      baseParts.pop();
      t = baseParts.join('/') + '/' + t;
    }
    var out = [];
    t.split('/').forEach(function (part) {
      if (!part || part === '.') return;
      if (part === '..') out.pop();
      else out.push(part);
    });
    return out.join('/');
  }

  async function parseXlsxBuffer(buffer) {
    var bytes = toUint8(buffer);
    if (!bytes || !bytes.length || bytes.length > BILL_LIMIT) throw new Error('请选择 2 MB 以内的账单。');
    if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 0x03 || bytes[3] !== 0x04) {
      throw new Error('账单文件不是有效的 Excel 压缩包。');
    }

    function readU16(pos) {
      if (pos < 0 || pos + 2 > bytes.length) throw new Error('账单压缩包已损坏，无法解析。');
      return bytes[pos] | (bytes[pos + 1] << 8);
    }
    function readU32(pos) {
      if (pos < 0 || pos + 4 > bytes.length) throw new Error('账单压缩包已损坏，无法解析。');
      return (bytes[pos] | (bytes[pos + 1] << 8) | (bytes[pos + 2] << 16) | (bytes[pos + 3] << 24)) >>> 0;
    }

    var eocd = -1;
    var minPos = Math.max(0, bytes.length - 22 - 65535);
    for (var pos = bytes.length - 22; pos >= minPos; pos--) {
      if (bytes[pos] === 0x50 && bytes[pos + 1] === 0x4b && bytes[pos + 2] === 0x05 && bytes[pos + 3] === 0x06) {
        eocd = pos;
        break;
      }
    }
    if (eocd < 0) throw new Error('账单压缩包已损坏，无法解析。');

    var totalEntries = readU16(eocd + 10);
    var cdSize = readU32(eocd + 12);
    var cdOffset = readU32(eocd + 16);
    if (cdOffset > bytes.length || cdOffset + cdSize > bytes.length) {
      throw new Error('账单压缩包已损坏，无法解析。');
    }

    var entries = [];
    var entriesByName = Object.create(null);
    var cursor = cdOffset;
    var totalUncompressed = 0;
    var count = Math.min(totalEntries, MAX_ZIP_ENTRIES);
    for (var i = 0; i < count; i++) {
      if (cursor + 46 > bytes.length || readU32(cursor) !== 0x02014b50) {
        throw new Error('账单压缩包已损坏，无法解析。');
      }
      var method = readU16(cursor + 10);
      var compSize = readU32(cursor + 20);
      var uncompSize = readU32(cursor + 24);
      var nameLen = readU16(cursor + 28);
      var extraLen = readU16(cursor + 30);
      var commentLen = readU16(cursor + 32);
      var localOffset = readU32(cursor + 42);
      if (cursor + 46 + nameLen + extraLen + commentLen > bytes.length) {
        throw new Error('账单压缩包已损坏，无法解析。');
      }
      var name = decodeUtf8(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
      cursor += 46 + nameLen + extraLen + commentLen;

      if (uncompSize > MAX_UNCOMPRESSED_BYTES || totalUncompressed + uncompSize > MAX_UNCOMPRESSED_BYTES) {
        throw new Error('账单压缩包解压后体积过大，已停止解析。');
      }
      totalUncompressed += uncompSize;
      if (/\/$/.test(name)) continue;
      var entry = {
        name: name,
        method: method,
        compSize: compSize,
        uncompSize: uncompSize,
        localOffset: localOffset
      };
      entries.push(entry);
      entriesByName[name] = entry;
    }

    function lookup(target) {
      if (!target) return null;
      if (entriesByName[target]) return entriesByName[target];
      var lower = String(target).toLowerCase();
      for (var k = 0; k < entries.length; k++) {
        if (entries[k].name.toLowerCase() === lower) return entries[k];
      }
      return null;
    }

    function localData(entry) {
      var off = entry.localOffset;
      if (off > bytes.length || off + 30 > bytes.length || readU32(off) !== 0x04034b50) {
        throw new Error('账单压缩包已损坏，无法解析。');
      }
      var headerNameLen = readU16(off + 26);
      var headerExtraLen = readU16(off + 28);
      var start = off + 30 + headerNameLen + headerExtraLen;
      var end = start + entry.compSize;
      if (start < 0 || end > bytes.length) throw new Error('账单压缩包已损坏，无法解析。');
      return bytes.subarray(start, end);
    }

    async function extractEntry(entry) {
      var data = localData(entry);
      var result;
      if (entry.method === 0) {
        result = data;
      } else if (entry.method === 8) {
        result = await inflateRaw(data, MAX_UNCOMPRESSED_BYTES);
      } else {
        throw new Error('账单压缩包使用了不支持的压缩方式。');
      }
      if (result.length > MAX_UNCOMPRESSED_BYTES || (entry.uncompSize > 0 && result.length !== entry.uncompSize)) {
        throw new Error('账单压缩包内容异常，无法解析。');
      }
      return result;
    }

    var sharedXml = '';
    var sharedEntry = lookup('xl/sharedStrings.xml');
    if (sharedEntry) sharedXml = decodeUtf8(await extractEntry(sharedEntry));

    var sheetEntry = null;
    var workbookEntry = lookup('xl/workbook.xml');
    if (workbookEntry) {
      var workbookXml = decodeUtf8(await extractEntry(workbookEntry));
      var sheetTag = /<sheet\b[^>]*>/.exec(workbookXml);
      if (sheetTag) {
        var rid = attrValue(sheetTag[0], 'r:id') || attrValue(sheetTag[0], 'id');
        if (rid) {
          var relsEntry = lookup('xl/_rels/workbook.xml.rels');
          if (relsEntry) {
            var relsXml = decodeUtf8(await extractEntry(relsEntry));
            var relRe = /<Relationship\b[^>]*>/g;
            var relMatch;
            while ((relMatch = relRe.exec(relsXml))) {
              var relId = attrValue(relMatch[0], 'Id');
              if (relId !== rid) continue;
              var target = attrValue(relMatch[0], 'Target');
              if (target) {
                var resolved = resolveZipPath('xl/workbook.xml', target);
                sheetEntry = lookup(resolved);
                if (sheetEntry) break;
              }
            }
          }
        }
      }
    }
    if (!sheetEntry) sheetEntry = lookup('xl/worksheets/sheet1.xml');
    if (!sheetEntry) {
      for (var s = 0; s < entries.length; s++) {
        if (/^xl\/worksheets\/sheet[^/]*\.xml$/i.test(entries[s].name)) {
          sheetEntry = entries[s];
          break;
        }
      }
    }
    if (!sheetEntry) throw new Error('账单里找不到工作表，请导出为 CSV 后再试。');

    var sheetXml = decodeUtf8(await extractEntry(sheetEntry));
    return extractMatrixFromXml(sheetXml, sharedXml);
  }

  /* ======================================================================
   * 账单矩阵 / 文本解析
   * ====================================================================== */

  function cleanCellText(value) {
    var s = String(value == null ? '' : value).replace(/^\uFEFF/, '');
    s = s.replace(/^[\s\t]+/, '').replace(/[\s\t]+$/, '');
    while (s.charAt(0) === "'") {
      s = s.slice(1).replace(/^[\s\t]+/, '');
    }
    return s.replace(/[\s\t]+$/, '');
  }

  function normalizeHeaderCell(value) {
    return String(value == null ? '' : value)
      .replace(/^\uFEFF/, '')
      .replace(/^[\s\t]+|[\s\t]+$/g, '')
      .replace(/（/g, '(')
      .replace(/）/g, ')');
  }

  function parseBillDate(value) {
    var s = String(value == null ? '' : value).trim();
    if (!s) return '';
    var m = /^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:$|[ T])/.exec(s);
    if (m) return m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]);
    if (/^\d+(?:\.\d+)?$/.test(s)) {
      var converted = excelSerialToDateStr(s);
      return converted ? converted.slice(0, 10) : '';
    }
    return '';
  }

  function sha256Hex(text) {
    var encoder = new TextEncoder();
    return globalThis.crypto.subtle.digest('SHA-256', encoder.encode(text)).then(function (digest) {
      return Array.from(new Uint8Array(digest), function (byte) {
        return byte.toString(16).padStart(2, '0');
      }).join('');
    });
  }

  async function parseMatrix(matrix) {
    if (!globalThis.crypto?.subtle) throw new Error('请使用 HTTPS 站点或本机预览导入账单。');
    var grid = Array.isArray(matrix) ? matrix : [];
    var required = ['交易时间', '交易类型', '收/支', '金额(元)', '当前状态', '交易单号'];
    var headerIndex = -1;
    var headings = null;
    var scanLimit = Math.min(grid.length, 40);
    for (var r = 0; r < scanLimit; r++) {
      var sourceRow = Array.isArray(grid[r]) ? grid[r] : [];
      var normalized = sourceRow.map(normalizeHeaderCell);
      if (normalized.indexOf('交易时间') >= 0 && normalized.indexOf('交易单号') >= 0) {
        headerIndex = r;
        headings = normalized;
        break;
      }
    }
    if (headerIndex < 0) throw new Error('找不到微信支付账单表头，请选择个人对账明细。');

    var columns = {};
    for (var i = 0; i < required.length; i++) {
      var name = required[i];
      var first = headings.indexOf(name);
      var last = headings.lastIndexOf(name);
      if (first < 0 || first !== last) {
        throw new Error('账单列不完整，请保留交易时间、类型、收支、金额、状态和交易单号。');
      }
      columns[name] = first;
    }
    var counterpartyCol = headings.indexOf('交易对方');
    var productCol = headings.indexOf('商品');

    function cellAt(row, col) {
      if (col < 0 || !row) return '';
      return cleanCellText(row[col]);
    }

    var pending = [];
    var seenOrders = Object.create(null);
    var duplicates = 0;
    var reasons = { neutral: 0, refundOrTransfer: 0, status: 0, badOrder: 0, invalid: 0 };

    for (var rowIndex = headerIndex + 1; rowIndex < grid.length; rowIndex++) {
      var row = Array.isArray(grid[rowIndex]) ? grid[rowIndex] : [];
      var time = cellAt(row, columns['交易时间']);
      var kind = cellAt(row, columns['交易类型']);
      var direction = cellAt(row, columns['收/支']);
      var amount = cellAt(row, columns['金额(元)']);
      var status = cellAt(row, columns['当前状态']);
      var order = cellAt(row, columns['交易单号']);
      var counterparty = counterpartyCol >= 0 ? cellAt(row, counterpartyCol) : '';
      var product = productCol >= 0 ? cellAt(row, productCol) : '';

      if (time === '' && kind === '' && direction === '' && amount === '' &&
          status === '' && order === '' && counterparty === '' && product === '') {
        continue;
      }

      var date = parseBillDate(time);
      var cents = Store.moneyCents(amount.replace(/[¥￥\s,]/g, ''));
      var type = direction === '支出' ? 'expense' : direction === '收入' ? 'income' : null;

      if (!type) {
        reasons.neutral++;
        continue;
      }
      if (!/^(支付成功|交易成功|已收钱|对方已收钱|已收款|收款成功|已到账|已全额收款|好友已收钱)$/.test(status)) {
        reasons.status++;
        continue;
      }
      if (/退款|提现|充值|理财|还款|零钱通|信用卡/.test(kind)) {
        reasons.refundOrTransfer++;
        continue;
      }
      order = order.replace(/[\s\t]/g, '').replace(/^'+|'+$/g, '');
      if (/e\+/i.test(order) || !/^\d{16,40}$/.test(order)) {
        reasons.badOrder++;
        continue;
      }
      if (!date || !Store.ledgerDate(date) || cents === null) {
        reasons.invalid++;
        continue;
      }
      if (seenOrders[order]) {
        duplicates++;
        continue;
      }
      seenOrders[order] = true;

      var suggestedCategory = classify(type, counterparty, product, kind);
      pending.push({
        order: order,
        entry: {
          type: type,
          date: date,
          amountCents: cents,
          category: suggestedCategory,
          suggestedCategory: suggestedCategory,
          merchantHint: cleanMerchant(counterparty, product),
          note: '微信账单'
        }
      });
    }

    var entries = [];
    for (var p = 0; p < pending.length; p++) {
      var item = pending[p];
      var hex = await sha256Hex('wechat-pay:' + item.order);
      item.entry.id = 'wxpay-' + hex;
      entries.push({
        id: item.entry.id,
        type: item.entry.type,
        date: item.entry.date,
        amountCents: item.entry.amountCents,
        category: item.entry.category,
        suggestedCategory: item.entry.suggestedCategory,
        merchantHint: item.entry.merchantHint,
        note: item.entry.note
      });
    }

    return {
      entries: entries,
      skipped: reasons.neutral + reasons.refundOrTransfer + reasons.status + reasons.badOrder + reasons.invalid,
      duplicates: duplicates,
      skippedReasons: reasons
    };
  }

  function splitDelimitedFallback(text, delim) {
    var rows = [];
    var row = [];
    var cell = '';
    var inQuotes = false;
    var source = String(text == null ? '' : text);
    for (var i = 0; i < source.length; i++) {
      var ch = source.charAt(i);
      if (inQuotes) {
        if (ch === '"') {
          if (source.charAt(i + 1) === '"') { cell += '"'; i++; }
          else inQuotes = false;
        } else {
          cell += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delim) {
        row.push(cell);
        cell = '';
      } else if (ch === '\r') {
        if (source.charAt(i + 1) === '\n') i++;
        row.push(cell);
        cell = '';
        rows.push(row);
        row = [];
      } else if (ch === '\n') {
        row.push(cell);
        cell = '';
        rows.push(row);
        row = [];
      } else {
        cell += ch;
      }
    }
    row.push(cell);
    rows.push(row);
    return rows;
  }

  async function parseText(text) {
    var source = typeof text === 'string' ? text : String(text == null ? '' : text);
    if (!source.length || source.length > BILL_LIMIT) throw new Error('请选择 2 MB 以内的账单。');
    var lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
    var start = -1;
    for (var i = 0; i < lines.length; i++) {
      if (lines[i].indexOf('交易时间') >= 0 && lines[i].indexOf('交易单号') >= 0) {
        start = i;
        break;
      }
    }
    if (start < 0) throw new Error('找不到微信支付账单表头，请选择个人对账明细。');
    var delim = lines[start].indexOf('\t') >= 0 ? '\t' : ',';
    var body = lines.slice(start).join('\n');
    var matrix;
    if (typeof Importer !== 'undefined' && Importer && typeof Importer.matrixFromText === 'function') {
      matrix = Importer.matrixFromText(body, delim, false).map(function (row) {
        return (row || []).map(function (cell) {
          if (cell && typeof cell === 'object') return String(cell.text == null ? '' : cell.text);
          return String(cell == null ? '' : cell);
        });
      });
    } else {
      matrix = splitDelimitedFallback(body, delim);
    }
    return parseMatrix(matrix);
  }

  async function parseBytes(bytesOrBuffer, filename) {
    var bytes = toUint8(bytesOrBuffer);
    if (!bytes || !bytes.length || bytes.length > BILL_LIMIT) throw new Error('请选择 2 MB 以内的账单。');
    var isZip = bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b &&
      bytes[2] === 0x03 && bytes[3] === 0x04;
    var name = String(filename == null ? '' : filename).toLowerCase();
    if (isZip || /\.xlsx$/.test(name)) {
      var xlsxMatrix = await parseXlsxBuffer(bytes);
      return parseMatrix(xlsxMatrix);
    }
    var text;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch (e) {
      try {
        text = new TextDecoder('gb18030').decode(bytes);
      } catch (e2) {
        throw new Error('无法识别账单文件编码，请另存为 UTF-8 CSV 或 Excel 后再试。');
      }
    }
    return parseText(text);
  }

  /* ======================================================================
   * 快捷记账文本 / 路由参数
   * ====================================================================== */

  function blankOut(match) {
    return new Array(String(match).length + 1).join(' ');
  }

  function maskForAmount(text) {
    return String(text)
      .replace(/\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}/g, blankOut)
      .replace(/\d{1,2}:\d{2}(?::\d{2})?/g, blankOut)
      .replace(/\d{8,}(?:\.\d+)?/g, blankOut);
  }

  function amountCentsOrNull(raw) {
    if (Store && typeof Store.moneyCents === 'function') {
      return Store.moneyCents(String(raw).replace(/,/g, ''));
    }
    return null;
  }

  function firstValidAmount(text, re) {
    re.lastIndex = 0;
    var m;
    while ((m = re.exec(text))) {
      var cents = amountCentsOrNull(m[1]);
      if (cents !== null) return cents;
      if (m.index === re.lastIndex) re.lastIndex++;
    }
    return null;
  }

  function findQuickAmountCents(text) {
    var masked = maskForAmount(text);
    var cents = firstValidAmount(masked, /[¥￥]\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)/g);
    if (cents !== null) return cents;
    cents = firstValidAmount(masked, /((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*[元块]/g);
    if (cents !== null) return cents;
    var numRe = /(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?/g;
    var m;
    while ((m = numRe.exec(masked))) {
      var before = m.index > 0 ? masked.charAt(m.index - 1) : '';
      var after = masked.charAt(m.index + m[0].length);
      if (/[\d\/:\-]/.test(before) || /[\d\/:\-]/.test(after)) continue;
      var c = amountCentsOrNull(m[0]);
      if (c !== null) return c;
    }
    return null;
  }

  function findQuickDate(text) {
    var re = /(?:^|[^\d])(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?!\d)/g;
    var m;
    while ((m = re.exec(String(text)))) {
      var date = m[1] + '-' + pad2(m[2]) + '-' + pad2(m[3]);
      if (Store.ledgerDate(date)) return date;
    }
    return '';
  }

  function buildQuickNote(text) {
    var s = String(text);
    s = s.replace(/微信支付|支付成功|支付给|已支付|收到转账|付款|收款|支付|转账|消费|支出|收入|收到|向/g, ' ');
    s = s.replace(/\d{4}[-\/.]\d{1,2}[-\/.]\d{1,2}/g, ' ');
    s = s.replace(/\d{1,2}:\d{2}(?::\d{2})?/g, ' ');
    s = s.replace(/[¥￥]\s*\d[\d,]*(?:\.\d+)?\s*[元块]?/g, ' ');
    s = s.replace(/\d[\d,]*(?:\.\d+)?\s*[元块]/g, ' ');
    s = s.replace(/\d{8,}(?:\.\d+)?/g, ' ');
    s = s.replace(/\d[\d,]*(?:\.\d+)?/g, ' ');
    s = s.replace(/\s+/g, ' ');
    s = s.replace(/^[\s,，。;；:：\-—]+|[\s,，。;；:：\-—]+$/g, '');
    return s.slice(0, 40).trim();
  }

  function parseQuickText(text) {
    var raw = String(text == null ? '' : text).trim();
    if (!raw) return null;
    var cents = findQuickAmountCents(raw);
    if (cents === null) return null;
    var incomeHint = /收款|收到|收入|转入|到账|退回|奖学金|生活费|兼职工资/.test(raw);
    var expenseHint = /付款|支付给|消费/.test(raw);
    var type = (incomeHint && !expenseHint) ? 'income' : 'expense';
    var date = findQuickDate(raw);
    var note = buildQuickNote(raw);
    var category = classify(type, note, raw, '');
    return {
      type: type,
      amountCents: cents,
      date: date,
      category: category,
      note: note
    };
  }

  function parseQuickRoute(queryString) {
    var params;
    try {
      params = new URLSearchParams(String(queryString == null ? '' : queryString).replace(/^\?/, ''));
    } catch (e) {
      return null;
    }
    var quick = String(params.get('quick') == null ? '' : params.get('quick')).trim().toLowerCase();
    var textParam = params.get('text');
    var amountRaw = params.get('amount');
    var hasText = textParam !== null && String(textParam).trim() !== '';
    var hasAmount = amountRaw !== null && String(amountRaw).trim() !== '';
    if (!quick && !hasText && !hasAmount) return null;

    var base = hasText ? parseQuickText(String(textParam)) : null;

    var type = 'expense';
    if (quick === 'income') type = 'income';
    else if (quick === 'expense') type = 'expense';
    else {
      var explicitType = params.get('type');
      if (explicitType === 'income' || explicitType === 'expense') type = explicitType;
      else if (base && base.type === 'income') type = 'income';
    }

    var amount = '';
    if (params.has('amount')) {
      var cents = Store.moneyCents(amountRaw == null ? '' : String(amountRaw));
      amount = cents === null ? '' : (cents / 100).toFixed(2);
    } else if (base) {
      amount = (base.amountCents / 100).toFixed(2);
    }

    var date = base ? base.date : '';
    if (params.has('date')) {
      var dateValue = String(params.get('date') || '').trim();
      date = Store.ledgerDate(dateValue) ? dateValue : '';
    }

    var noteSource = params.has('note') ? String(params.get('note') || '') : (base ? base.note : '');
    var note = noteSource.replace(/[\u0000-\u001f\u007f-\u009f]/g, '').trim().slice(0, 100);

    var requestedCategory = params.has('category')
      ? String(params.get('category') || '').trim()
      : (base ? base.category : '');
    var allowed = (Store.LEDGER_CATEGORIES && Store.LEDGER_CATEGORIES[type]) || [];
    var category = allowed.indexOf(requestedCategory) >= 0
      ? requestedCategory
      : classify(type, note, '', '');

    return {
      type: type,
      amount: amount,
      date: date,
      category: category,
      note: note
    };
  }

  return {
    BILL_LIMIT: BILL_LIMIT,
    classify: classify,
    cleanMerchant: cleanMerchant,
    excelSerialToDateStr: excelSerialToDateStr,
    extractMatrixFromXml: extractMatrixFromXml,
    parseXlsxBuffer: parseXlsxBuffer,
    parseMatrix: parseMatrix,
    parseText: parseText,
    parseBytes: parseBytes,
    parseQuickText: parseQuickText,
    parseQuickRoute: parseQuickRoute
  };
})();
