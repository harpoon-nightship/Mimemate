/* ==========================================================================
 * TimeMate · 收支账本
 * 按日记账、按月汇总。金额始终以整数分计算，结余仅代表所选月的已记收支差额。
 * 依赖：U、Store、Modal、Form、Toast；数据经 Store 统一保存和备份。
 * ========================================================================== */
var Ledger = (function () {
  'use strict';

  var view = { month: '', day: '', type: 'all', category: 'all', query: '' };

  function validMonth(month) { return /^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(String(month || '')); }
  function currentMonth() { return view.month || U.fmtYMD(U.today()).slice(0, 7); }

  function money(cents) {
    var number = (Math.abs(cents) / 100).toFixed(2).split('.');
    return (cents < 0 ? '−' : '') + '¥' + number[0].replace(/\B(?=(\d{3})+(?!\d))/g, ',') + '.' + number[1];
  }

  /** rows 可传入，便于独立验证跨月统计；省略时读取本机账本。 */
  function summary(month, rows) {
    var entries = (rows || Store.ledger()).filter(function (entry) { return entry.date.slice(0, 7) === month; });
    var income = 0, expense = 0;
    entries.forEach(function (entry) {
      if (entry.type === 'income') income += entry.amountCents;
      else expense += entry.amountCents;
    });
    return { income: income, expense: expense, net: income - expense, count: entries.length };
  }

  function selectMonth(month) {
    if (!validMonth(month)) return false;
    view.month = month;
    view.day = '';
    return true;
  }

  function shiftMonth(month, step) {
    if (!validMonth(month)) return month;
    var parts = month.split('-');
    var date = new Date(+parts[0], +parts[1] - 1 + step, 1);
    var target = U.fmtYMD(date).slice(0, 7);
    return validMonth(target) ? target : month;
  }

  function entryDate(month, from) {
    var today = (from && U.parseDateTime(from)) || U.today();
    if (!validMonth(month)) return U.fmtYMD(today);
    var parts = month.split('-');
    var lastDay = new Date(+parts[0], +parts[1], 0).getDate();
    return U.fmtYMD(new Date(+parts[0], +parts[1] - 1, Math.min(today.getDate(), lastDay)));
  }

  function daySummary(day, rows) {
    return summary(String(day).slice(0, 7), (rows || Store.ledger()).filter(function (entry) { return entry.date === day; }));
  }

  function resetFilters() { view.day = ''; view.type = 'all'; view.category = 'all'; view.query = ''; }

  function filterEntries(month, filters, rows) {
    var selected = filters || view;
    var query = String(selected.query || '').trim().toLowerCase();
    return (rows || Store.ledger()).filter(function (entry) {
      return entry.date.slice(0, 7) === month && (!selected.day || entry.date === selected.day) &&
        (!selected.type || selected.type === 'all' || entry.type === selected.type) &&
        (!selected.category || selected.category === 'all' || entry.category === selected.category) &&
        (!query || (entry.category + ' ' + entry.note).toLowerCase().indexOf(query) >= 0);
    }).slice().sort(function (a, b) {
      return b.date.localeCompare(a.date) || b.at - a.at || b.id.localeCompare(a.id);
    });
  }

  var BILL_LIMIT = 2 * 1024 * 1024;

  async function parseWeChatBill(text) {
    if (!text.length || text.length > BILL_LIMIT) throw new Error('请选择 2 MB 以内的账单。');
    if (!globalThis.crypto?.subtle) throw new Error('请使用 HTTPS 站点或本机预览导入账单。');
    var fields = ['交易时间', '交易类型', '收/支', '金额(元)', '当前状态', '交易单号'];
    var lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
    var start = lines.findIndex(function (line) { return line.includes('交易时间') && line.includes('交易单号'); });
    if (start < 0) throw new Error('找不到微信支付账单表头，请选择个人对账明细。');
    var delim = lines[start].includes('\t') ? '\t' : ',';
    var rows = Importer.matrixFromText(lines.slice(start).join('\n'), delim, false);
    var headings = rows[0].map(function (cell) { return cell.text.replace(/（/g, '(').replace(/）/g, ')'); });
    var columns = fields.map(function (heading) { return headings.indexOf(heading); });
    if (columns.includes(-1) || columns.some(function (column) { return headings.lastIndexOf(headings[column]) !== column; })) {
      throw new Error('账单列不完整，请保留交易时间、类型、收支、金额、状态和交易单号。');
    }
    var pending = new Map();
    var skipped = 0, duplicates = 0;
    for (var row of rows.slice(1)) {
      var [time, kind, direction, amount, status, order] = columns.map(function (index) { return row[index]?.text || ''; });
      var date = time.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:$|[ T])/);
      date = date && [date[1], date[2].padStart(2, '0'), date[3].padStart(2, '0')].join('-');
      var cents = Store.moneyCents(amount.replace(/^[¥￥]\s*/, ''));
      var type = direction === '支出' ? 'expense' : direction === '收入' ? 'income' : null;
      var success = /^(支付成功|交易成功|已收钱|对方已收钱|已收款|收款成功|已到账)$/.test(status);
      if (!type || !date || !Store.ledgerDate(date) || cents === null || !success ||
          /退款|提现|充值|理财|还款/.test(kind) || !/^\d{16,40}$/.test(order)) {
        skipped++;
        continue;
      }
      if (pending.has(order)) { duplicates++; continue; }
      pending.set(order, { type: type, date: date, amountCents: cents, category: '其他', note: '微信账单' });
    }
    var encoder = new TextEncoder();
    var entries = await Promise.all(Array.from(pending, async function ([order, entry]) {
      var digest = await crypto.subtle.digest('SHA-256', encoder.encode('wechat-pay:' + order));
      entry.id = 'wxpay-' + Array.from(new Uint8Array(digest), function (byte) {
        return byte.toString(16).padStart(2, '0');
      }).join('');
      return entry;
    }));
    return { entries: entries, skipped: skipped, duplicates: duplicates };
  }

  function openBillImport() {
    var reading = false;
    Modal.open({
      title: '导入微信账单',
      html: '<p>选择微信支付「用于个人对账」的 CSV，或从表格中复制包含表头的交易明细。</p>' +
        '<p class="dim">账单在浏览器内解析。已开启账目同步时，确认入账的记录会随账本同步。</p>' +
        '<label class="field">账单文件<input class="input" type="file" accept=".csv,.tsv,text/csv"></label>' +
        '<label class="field">粘贴表格<textarea class="input input--area" rows="3"></textarea></label>' +
        '<p class="dim">请保留交易单号的完整数字。退款、充值提现和未完成交易会跳过。</p>' +
        '<p class="dim" role="status" data-bill-status></p>',
      buttons: [{ label: '预览', className: 'btn--primary', close: false, onClick: function (_, modal) {
        if (reading) return;
        var file = modal.body.querySelector('input').files[0];
        var pasted = modal.body.querySelector('textarea').value.trim();
        var status = modal.body.querySelector('[data-bill-status]');
        if (!pasted && !file) { status.textContent = '请选择文件或粘贴表格。'; return; }
        if (!pasted && file.size > BILL_LIMIT) { status.textContent = '请选择 2 MB 以内的账单。'; return; }
        reading = true;
        status.textContent = '正在本机解析…';
        (async function () {
          try {
            var text = pasted;
            if (!text) {
              var bytes = await file.arrayBuffer();
              try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
              catch (_) { text = new TextDecoder('gb18030').decode(bytes); }
            }
            var result = await parseWeChatBill(text);
            if (!modal.active()) return;
            modal.close(null);
            previewBill(result);
          } catch (error) {
            if (modal.active()) status.textContent = error.message;
          } finally { reading = false; }
        })();
      } }]
    });
  }

  function previewBill(result) {
    var existing = new Set(Store.ledger().map(function (entry) { return entry.id; }));
    var entries = result.entries.filter(function (entry) { return !existing.has(entry.id); });
    var duplicates = result.duplicates + result.entries.length - entries.length;
    var rows = entries.slice(0, 10).map(function (entry) {
      return '<li>' + entry.date + ' · ' + (entry.type === 'income' ? '收入 ' : '支出 ') + money(entry.amountCents) + '</li>';
    }).join('');
    var importButton = {
      label: '确认导入 ' + entries.length + ' 笔', className: 'btn--primary', onClick: function () {
        try {
          var added = Store.importLedgerEntries(entries);
          if (added) {
            resetFilters();
            selectMonth(entries.reduce(function (latest, entry) { return entry.date > latest ? entry.date : latest; }, '').slice(0, 7));
            App.render();
          }
          Toast.show(added ? '已导入 ' + added + ' 笔微信账单' : '这些账目已导入', 'ok');
        } catch (error) { Toast.show(error.message, 'error'); return false; }
      }
    };
    Modal.open({
      title: '确认微信账单',
      html: '<p>可导入 <b>' + entries.length + '</b> 笔，重复 ' + duplicates + ' 笔，跳过 ' + result.skipped + ' 笔。</p>' +
        (rows ? '<ul>' + rows + '</ul>' : '<p>没有新的可入账交易，请核对表头、交易状态和完整交易单号。</p>') +
        (entries.length > 10 ? '<p class="dim">仅预览前 10 笔。</p>' : ''),
      buttons: [{ label: '关闭', className: 'btn--ghost' }, entries.length ? importButton : null]
    });
  }

  function overview(month, totals) {
    return '<section class="panel ledger-overview">' +
      '<div class="ledger-heading"><div><h3>每一笔，都记清楚</h3>' +
      '<p class="dim">日常收支随手记，月底回看钱花在哪里。</p></div>' +
      '<div class="ledger-actions"><button type="button" class="btn btn--primary" data-ledger-add="expense">+ 记支出</button>' +
      '<button type="button" class="btn btn--ghost" data-ledger-add="income">+ 记收入</button>' +
      '<button type="button" class="btn btn--ghost" data-ledger-import>导入微信账单</button></div></div>' +
      '<div class="ledger-monthbar"><div class="ledger-monthpick">' +
      '<button type="button" class="btn btn--ghost btn--sm" data-ledger-month-step="-1" aria-label="上个月">‹</button>' +
      '<label><span class="sr-only">统计月份</span><input class="input" type="month" min="1000-01" max="9999-12" data-ledger-month value="' + month + '"></label>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-ledger-month-step="1" aria-label="下个月">›</button></div>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-ledger-this-month>回到本月</button></div>' +
      '<div class="ledger-stats">' +
      '<div class="ledger-stat is-income"><span>本月收入</span><b data-ledger-total="income">' + money(totals.income) + '</b></div>' +
      '<div class="ledger-stat is-expense"><span>本月支出</span><b data-ledger-total="expense">' + money(totals.expense) + '</b></div>' +
      '<div class="ledger-stat"><span>本月结余</span><b data-ledger-total="net">' + money(totals.net) + '</b></div></div>' +
      '<p class="dim ledger-caption">' + U.esc(month.replace('-', ' 年 ')) + ' 月 · 共 ' + totals.count + ' 笔。结余为已记收入减支出，不含期初余额。</p></section>';
  }

  function categoryPanel(month) {
    var sums = Object.create(null), total = 0;
    Store.ledger().forEach(function (entry) {
      if (entry.type !== 'expense' || entry.date.slice(0, 7) !== month) return;
      sums[entry.category] = (sums[entry.category] || 0) + entry.amountCents;
      total += entry.amountCents;
    });
    var categories = Object.keys(sums).sort(function (a, b) { return sums[b] - sums[a]; });
    var body = categories.length ? categories.map(function (category) {
      var percent = sums[category] / total * 100;
      return '<div class="ledger-category"><div><span>' + U.esc(category) + '</span><b>' + money(sums[category]) +
        '</b><span class="dim">' + percent.toFixed(1) + '%</span></div>' +
        '<div class="ledger-bar"><i style="width:' + percent.toFixed(2) + '%"></i></div></div>';
    }).join('') : '<p class="dim ledger-empty">这个月还没有记支出。记下第一笔后，这里会显示分类占比。</p>';
    return '<section class="panel ledger-categories"><h3>本月支出去向</h3>' + body + '</section>';
  }

  function entryHTML(entry) {
    var income = entry.type === 'income';
    var label = entry.date + ' ' + entry.category + ' ' + (income ? '收入 ' : '支出 ') + (entry.amountCents / 100).toFixed(2) + ' 元';
    return '<div class="ledger-row" data-ledger-entry="' + U.esc(entry.id) + '">' +
      '<span class="ledger-symbol ' + (income ? 'is-income' : 'is-expense') + '" aria-hidden="true">' + (income ? '↙' : '↗') + '</span>' +
      '<div class="ledger-row__text"><b>' + U.esc(entry.category) + '</b><span class="dim">' +
      U.esc(entry.note || (income ? '收入' : '支出')) + '</span></div>' +
      '<b class="ledger-amount ' + (income ? 'is-income' : 'is-expense') + '">' + (income ? '+' : '−') + money(entry.amountCents) + '</b>' +
      '<div class="ledger-row__actions"><button type="button" class="btn btn--ghost btn--sm" data-ledger-edit="' + U.esc(entry.id) +
      '" aria-label="编辑 ' + U.esc(label) + '">编辑</button>' +
      '<button type="button" class="btn btn--ghost btn--sm" data-ledger-delete="' + U.esc(entry.id) +
      '" aria-label="删除 ' + U.esc(label) + '">删除</button></div></div>';
  }

  function daysPanel(month) {
    var entries = filterEntries(month);
    var filteredTotals = summary(month, entries);
    var groups = Object.create(null), days = [];
    entries.forEach(function (entry) {
      if (!groups[entry.date]) { groups[entry.date] = []; days.push(entry.date); }
      groups[entry.date].push(entry);
    });
    var rows = days.map(function (day) {
      var totals = summary(month, groups[day]);
      var date = U.parseDateTime(day);
      return '<section class="ledger-day"><header><h4>' + U.esc(day.slice(5).replace('-', ' 月 ')) + ' 日 <span class="dim">' +
        U.DAY_NAMES[(date.getDay() + 6) % 7] + '</span></h4><span class="dim ledger-day__totals">' +
        '收入 ' + money(totals.income) + ' · 支出 ' + money(totals.expense) + '</span></header>' +
        groups[day].map(entryHTML).join('') + '</section>';
    }).join('');
    if (!rows) {
      rows = '<div class="ledger-empty"><p>' + (view.day || view.type !== 'all' || view.category !== 'all' || view.query ? '筛选范围内还没有收支记录，可清除筛选后查看全月。' : '这个月还是一张白纸，从今天的一笔开始。') +
        '</p><button type="button" class="btn btn--primary" data-ledger-add="expense">记一笔支出</button></div>';
    }
    var categories = view.type === 'all' ? Store.LEDGER_CATEGORIES.expense.concat(Store.LEDGER_CATEGORIES.income) : Store.LEDGER_CATEGORIES[view.type];
    categories = categories.filter(function (category, index, list) { return list.indexOf(category) === index; });
    return '<section class="panel ledger-details"><div class="ledger-heading"><div><h3>每日明细</h3>' +
      '<p class="dim">当前显示 ' + entries.length + ' 笔，按日期从新到旧排列。</p></div></div>' +
      '<form class="ledger-search" data-ledger-search-form><label><span class="sr-only">搜索备注或分类</span>' +
      '<input class="input" type="search" name="query" data-ledger-query maxlength="100" placeholder="搜索备注或分类" value="' + U.esc(view.query) + '"></label>' +
      '<button class="btn btn--ghost btn--sm" type="submit">查找</button></form>' +
      '<div class="ledger-filters"><label><span>按天查看</span><input class="input" type="date" data-ledger-day value="' + U.esc(view.day) + '"></label>' +
      '<label><span>收支类型</span><select class="input" data-ledger-type>' +
      [{ value: 'all', label: '全部收支' }, { value: 'expense', label: '只看支出' }, { value: 'income', label: '只看收入' }].map(function (option) {
        return '<option value="' + option.value + '"' + (view.type === option.value ? ' selected' : '') + '>' + option.label + '</option>';
      }).join('') + '</select></label>' +
      '<label><span>分类</span><select class="input" data-ledger-category><option value="all">全部分类</option>' +
      categories.map(function (category) { return '<option value="' + U.esc(category) + '"' + (view.category === category ? ' selected' : '') + '>' + U.esc(category) + '</option>'; }).join('') +
      '</select></label><button type="button" class="btn btn--ghost btn--sm" data-ledger-reset>清除筛选</button></div>' +
      '<div class="ledger-filter-totals" aria-live="polite">筛选合计：<span>收入 <b data-ledger-filter-total="income">' + money(filteredTotals.income) +
      '</b></span><span>支出 <b data-ledger-filter-total="expense">' + money(filteredTotals.expense) +
      '</b></span><span>差额 <b data-ledger-filter-total="net">' + money(filteredTotals.net) + '</b></span></div>' + rows + '</section>';
  }

  function renderPage(host) {
    var month = currentMonth();
    host.innerHTML = '<div class="ledger-page">' + overview(month, summary(month)) +
      '<div class="ledger-layout">' + daysPanel(month) + categoryPanel(month) + '</div>' +
      '<p class="dim ledger-caption">金额单位为人民币元。账本随设置页的备份一起导出与恢复。</p></div>';
    host.onclick = function (event) {
      var target = event.target;
      if (target.closest('[data-ledger-import]')) { openBillImport(); return; }
      var add = target.closest('[data-ledger-add]');
      if (add) { openEditor(null, add.dataset.ledgerAdd); return; }
      var edit = target.closest('[data-ledger-edit]');
      if (edit) { openEditor(Store.ledgerById(edit.dataset.ledgerEdit)); return; }
      var del = target.closest('[data-ledger-delete]');
      if (del) { removeEntry(del.dataset.ledgerDelete); return; }
      var step = target.closest('[data-ledger-month-step]');
      if (step) { selectMonth(shiftMonth(month, +step.dataset.ledgerMonthStep)); renderPage(host); return; }
      if (target.closest('[data-ledger-this-month]')) {
        selectMonth(U.fmtYMD(U.today()).slice(0, 7)); resetFilters(); renderPage(host); return;
      }
      if (target.closest('[data-ledger-reset]')) { resetFilters(); renderPage(host); }
    };
    host.onchange = function (event) {
      var target = event.target;
      if (target.matches('[data-ledger-month]')) {
        if (selectMonth(target.value)) renderPage(host);
      } else if (target.matches('[data-ledger-day]')) {
        if (target.value && !Store.ledgerDate(target.value)) return;
        view.day = target.value;
        if (view.day) view.month = view.day.slice(0, 7);
        renderPage(host);
      } else if (target.matches('[data-ledger-type]')) {
        view.type = target.value;
        if (view.type !== 'all' && Store.LEDGER_CATEGORIES[view.type].indexOf(view.category) < 0) view.category = 'all';
        renderPage(host);
      } else if (target.matches('[data-ledger-category]')) {
        view.category = target.value;
        renderPage(host);
      }
    };
    host.onsubmit = function (event) {
      if (!event.target.matches('[data-ledger-search-form]')) return;
      event.preventDefault();
      view.query = event.target.querySelector('[data-ledger-query]').value.trim().slice(0, 100);
      renderPage(host);
      host.querySelector('[data-ledger-query]').focus();
    };
  }

  function openEditor(entry, type, date) {
    var draft = entry || { type: type === 'income' ? 'income' : 'expense', date: (Store.ledgerDate(date) && date) || view.day || entryDate(currentMonth()), note: '' };
    var categories = Store.LEDGER_CATEGORIES[draft.type];
    var savedAndClosed = false;

    function saveDraft(values, keepOpen) {
      if (savedAndClosed) return true;
      var cents = Store.moneyCents(values.amount);
      if (cents === null) { Toast.show('金额须大于 0，最多两位小数，单笔不超过 9,999,999.99 元', 'warn'); return false; }
      if (!Store.ledgerDate(values.date)) { Toast.show('请选择有效的记账日期', 'warn'); return false; }
      var previous = { month: view.month, day: view.day, type: view.type, category: view.category, query: view.query };
      view.month = values.date.slice(0, 7);
      if (view.day) view.day = values.date;
      view.type = 'all'; view.category = 'all'; view.query = '';
      try {
        Store.saveLedgerEntry({ id: entry ? entry.id : undefined, type: values.type, amountCents: cents,
          date: values.date, category: values.category, note: values.note });
        if (!keepOpen) savedAndClosed = true;
        Toast.show(keepOpen ? '已保存，可以继续记下一笔' : (entry ? '收支已修改' : '已记好这一笔'), 'ok');
        return true;
      } catch (error) {
        Object.keys(previous).forEach(function (key) { view[key] = previous[key]; });
        Toast.show(error.message || '保存失败', 'error');
        return false;
      }
    }

    var modal = Modal.open({
      title: entry ? '编辑收支' : (draft.type === 'income' ? '记一笔收入' : '记一笔支出'),
      fields: [
        { name: 'amount', label: '金额（元）', value: entry ? (entry.amountCents / 100).toFixed(2) : '',
          placeholder: '例如 12.50', hint: '大于 0，最多两位小数；单笔最高 9,999,999.99 元' },
        { name: 'type', label: '收支类型', type: 'select', value: draft.type,
          options: [{ value: 'expense', label: '支出' }, { value: 'income', label: '收入' }] },
        { name: 'date', label: '记账日期', type: 'date', value: draft.date },
        { name: 'category', label: '分类', type: 'select', value: draft.category || categories[0], options: categories },
        { name: 'note', label: '备注', value: draft.note, wide: true, placeholder: '例如 午餐、公交、兼职结算（可留空）' }
      ],
      buttons: [
        { label: '取消', className: 'btn--ghost' },
        !entry ? { label: '保存并继续', className: 'btn--ghost', close: false, onClick: function (values, api) {
          if (!saveDraft(values, true)) return false;
          api.body.querySelector('[name="amount"]').value = '';
          api.body.querySelector('[name="note"]').value = '';
          api.body.querySelector('[name="amount"]').focus();
          return false;
        } } : null,
        { label: '保存', className: 'btn--primary', onClick: function (values) { return saveDraft(values, false); } }
      ]
    });
    var amount = modal.body.querySelector('[name="amount"]');
    amount.setAttribute('inputmode', 'decimal');
    amount.setAttribute('maxlength', '12');
    modal.body.querySelector('[name="note"]').setAttribute('maxlength', '200');
    modal.body.querySelector('[name="type"]').onchange = function (event) {
      var category = modal.body.querySelector('[name="category"]');
      category.innerHTML = Store.LEDGER_CATEGORIES[event.target.value].map(function (name) {
        return '<option value="' + U.esc(name) + '">' + U.esc(name) + '</option>';
      }).join('');
    };
  }

  function removeEntry(id) {
    var entry = Store.ledgerById(id);
    if (!entry) return;
    Modal.confirm({ title: '删除收支记录', message: '删除 ' + entry.date + ' 的这笔' +
      (entry.type === 'income' ? '收入 ' : '支出 ') + money(entry.amountCents) + '？',
      detail: '删除前会留一份数据快照，可在设置页恢复。', okText: '删除', danger: true
    }).then(function (yes) {
      if (!yes) return;
      try { Store.removeLedgerEntry(id); Toast.show('已删除这笔收支', 'ok'); }
      catch (error) { Toast.show(error.message || '删除失败，记录已保留', 'error'); }
    });
  }

  return {
    money: money,
    summary: summary,
    daySummary: daySummary,
    entryDate: entryDate,
    filterEntries: filterEntries,
    selectMonth: selectMonth,
    shiftMonth: shiftMonth,
    renderPage: renderPage,
    openEditor: openEditor
  };
})();
