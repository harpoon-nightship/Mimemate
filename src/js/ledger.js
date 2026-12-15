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

  var BILL_LIMIT = WeChatBill.BILL_LIMIT;
  var PREVIEW_MAX_ROWS = 50;

  function formatSkipReasons(reasons) {
    if (!reasons) return '';
    var parts = [];
    if (reasons.neutral) parts.push('不计收支 ' + reasons.neutral);
    if (reasons.refundOrTransfer) parts.push('退款/转入转出 ' + reasons.refundOrTransfer);
    if (reasons.status) parts.push('未完成状态 ' + reasons.status);
    if (reasons.badOrder) parts.push('单号异常（可能被表格转为科学计数法） ' + reasons.badOrder);
    if (reasons.invalid) parts.push('日期或金额无效 ' + reasons.invalid);
    return parts.length ? '跳过明细：' + parts.join(' · ') : '';
  }

  function categorySummaryHTML(items) {
    var map = Object.create(null);
    var order = [];
    items.forEach(function (item) {
      if (!item.selected) return;
      var key = (item.type === 'income' ? '收入·' : '') + item.category;
      if (!map[key]) { map[key] = { label: key, type: item.type, count: 0, cents: 0 }; order.push(key); }
      map[key].count++;
      map[key].cents += item.amountCents;
    });
    if (!order.length) return '<span class="dim">暂未勾选要导入的账目</span>';
    order.sort(function (a, b) { return map[b].cents - map[a].cents; });
    return order.map(function (key) {
      var g = map[key];
      return '<span class="bill-cat' + (g.type === 'income' ? ' is-income' : '') + '">' +
        U.esc(g.label) + ' <em>' + g.count + '笔</em> <b>' + money(g.cents) + '</b></span>';
    }).join('');
  }

  function openBillImport() {
    var reading = false;
    Modal.open({
      title: '导入微信账单',
      html: '<p>直接选微信支付导出的 <b>.xlsx / .csv</b> 个人对账单，或从表格中复制含表头的交易明细。</p>' +
        '<p class="dim">全程在浏览器本机解析，按商户与商品自动归类；默认不写入原始交易单号和账单备注列。开启账目同步时，确认入账的记录会随账本同步。</p>' +
        '<label class="field"><span class="field__label">账单文件（支持 .xlsx / .csv / .tsv）</span>' +
        '<input class="input" type="file" accept=".xlsx,.csv,.tsv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"></label>' +
        '<label class="field"><span class="field__label">或粘贴表格明细</span>' +
        '<textarea class="input input--area" rows="3" placeholder="从 Excel / WPS 打开微信账单后，复制含表头的多行明细粘贴到这里"></textarea></label>' +
        '<details class="bill-guide"><summary>微信里怎么导出个人账单？</summary>' +
        '<ol><li>微信 → 我 → 服务 → 钱包 → 右上角「账单」</li>' +
        '<li>点右上角「常见问题」→「下载账单」→ 选「用于个人对账」</li>' +
        '<li>选时间范围发到邮箱或文件传输助手，解压出 <code>.xlsx</code> 或 <code>.csv</code> 直接上传（不要用表格二次保存以免破坏单号）</li></ol></details>' +
        '<p class="dim" role="status" data-bill-status></p>',
      buttons: [{ label: '预览', className: 'btn--primary', close: false, onClick: function (_, modal) {
        if (reading) return;
        var file = modal.body.querySelector('input').files[0];
        var pasted = modal.body.querySelector('textarea').value.trim();
        var status = modal.body.querySelector('[data-bill-status]');
        if (!pasted && !file) { status.textContent = '请选择文件或粘贴表格。'; return; }
        if (!pasted && file.size > BILL_LIMIT) { status.textContent = '请选择 2 MB 以内的账单。'; return; }
        reading = true;
        status.textContent = '正在本机解析并自动分类…';
        (async function () {
          try {
            var result = pasted
              ? await WeChatBill.parseText(pasted)
              : await WeChatBill.parseBytes(await file.arrayBuffer(), file.name);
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
    var items = result.entries
      .filter(function (entry) { return !existing.has(entry.id); })
      .map(function (entry) {
        return {
          id: entry.id,
          type: entry.type,
          date: entry.date,
          amountCents: entry.amountCents,
          category: entry.category,
          merchantHint: entry.merchantHint || '',
          selected: true
        };
      });
    var duplicates = result.duplicates + result.entries.length - items.length;
    var reasonsText = formatSkipReasons(result.skippedReasons);
    var shown = items.slice(0, PREVIEW_MAX_ROWS);

    var rowsHTML = shown.map(function (item, idx) {
      var cats = Store.LEDGER_CATEGORIES[item.type] || ['其他'];
      var opts = cats.map(function (c) {
        return '<option value="' + U.esc(c) + '"' + (c === item.category ? ' selected' : '') + '>' + U.esc(c) + '</option>';
      }).join('');
      var inc = item.type === 'income';
      return '<div class="bill-row" data-bill-row="' + idx + '">' +
        '<input type="checkbox" class="bill-row__pick" data-bill-pick="' + idx + '" checked aria-label="选择导入此笔">' +
        '<div class="bill-row__main"><span class="bill-row__date">' + U.esc(item.date) + '</span>' +
        (item.merchantHint ? '<span class="bill-row__hint dim">' + U.esc(item.merchantHint) + '</span>' : '') +
        '</div>' +
        '<select class="input input--inline bill-row__cat" data-bill-cat="' + idx + '" aria-label="修改分类">' + opts + '</select>' +
        '<b class="bill-row__amt ' + (inc ? 'is-income' : 'is-expense') + '">' + (inc ? '+' : '−') + money(item.amountCents) + '</b>' +
        '</div>';
    }).join('');

    var importButton = {
      label: '确认导入 ' + items.length + ' 笔', className: 'btn--primary', onClick: function (_, modal) {
        var keepMerchant = !!modal.body.querySelector('[data-bill-keep-merchant]')?.checked;
        var chosen = items.filter(function (item) { return item.selected; }).map(function (item) {
          return {
            id: item.id,
            type: item.type,
            date: item.date,
            amountCents: item.amountCents,
            category: item.category,
            note: (keepMerchant && item.merchantHint) ? item.merchantHint : '微信账单'
          };
        });
        if (!chosen.length) { Toast.show('请至少勾选一笔要导入的账目', 'warn'); return false; }
        try {
          var added = Store.importLedgerEntries(chosen);
          if (added) {
            resetFilters();
            selectMonth(chosen.reduce(function (latest, entry) { return entry.date > latest ? entry.date : latest; }, '').slice(0, 7));
            App.render();
          }
          Toast.show(added ? '已导入 ' + added + ' 笔微信账单' : '这些账目已导入', 'ok');
        } catch (error) { Toast.show(error.message, 'error'); return false; }
      }
    };

    var modal = Modal.open({
      title: '确认微信账单',
      wide: items.length > 0,
      html: '<p class="bill-summary">可导入 <b data-bill-selected-count>' + items.length + '</b> 笔，重复 ' + duplicates + ' 笔，跳过 ' + result.skipped + ' 笔。</p>' +
        (reasonsText ? '<p class="dim bill-reasons">' + U.esc(reasonsText) + '</p>' : '') +
        (items.length
          ? '<div class="bill-cats" data-bill-cats>' + categorySummaryHTML(items) + '</div>' +
            '<label class="bill-opt"><input type="checkbox" data-bill-keep-merchant>' +
            '<span>将脱敏短商户名写入备注（默认统一记为「微信账单」，不读取原账单备注列）</span></label>' +
            '<div class="bill-list">' + rowsHTML + '</div>' +
            (items.length > PREVIEW_MAX_ROWS ? '<p class="dim bill-more">仅展示前 ' + PREVIEW_MAX_ROWS + ' 笔用于微调，其余 ' + (items.length - PREVIEW_MAX_ROWS) + ' 笔将按自动分类一同入账。</p>' : '')
          : '<p class="dim">没有新的可入账交易，请核对表头、交易状态和完整交易单号。</p>'),
      buttons: [{ label: '关闭', className: 'btn--ghost' }, items.length ? importButton : null]
    });

    if (items.length) {
      var refreshSummary = function () {
        var count = items.filter(function (item) { return item.selected; }).length;
        var countEl = modal.body.querySelector('[data-bill-selected-count]');
        if (countEl) countEl.textContent = String(count);
        var catsEl = modal.body.querySelector('[data-bill-cats]');
        if (catsEl) catsEl.innerHTML = categorySummaryHTML(items);
        var btn = modal.root.querySelector('.modal__foot .btn--primary');
        if (btn) {
          btn.textContent = '确认导入 ' + count + ' 笔';
          btn.disabled = count === 0;
        }
      };
      modal.body.onchange = function (event) {
        var pick = event.target.closest('[data-bill-pick]');
        if (pick) {
          var idx = +pick.dataset.billPick;
          if (items[idx]) {
            items[idx].selected = pick.checked;
            var rowEl = pick.closest('.bill-row');
            if (rowEl) rowEl.classList.toggle('is-off', !pick.checked);
            refreshSummary();
          }
          return;
        }
        var sel = event.target.closest('[data-bill-cat]');
        if (sel) {
          var idx2 = +sel.dataset.billCat;
          if (items[idx2]) {
            items[idx2].category = sel.value;
            refreshSummary();
          }
        }
      };
    }
  }

  function shortcutBaseUrl() {
    if (typeof location !== 'undefined' && /^https?:$/i.test(location.protocol) && location.origin && location.origin !== 'null') {
      return location.origin + location.pathname;
    }
    return 'https://timemate-nightship.top/';
  }

  function openShortcutGuide() {
    var base = shortcutBaseUrl();
    var demoLink = base + '#ledger?quick=expense&amount=18.5&category=' + encodeURIComponent('餐饮') + '&note=' + encodeURIComponent('食堂');
    var modal = Modal.open({
      title: '微信付款后 3 秒记账',
      html: '<div class="shortcut-card">' +
        '<h4>方式一：直接粘贴微信支付通知或短句</h4>' +
        '<p class="dim">付完款复制通知文本或随手打一句，自动识别收支方向、金额和分类，确认后入账。</p>' +
        '<div class="quick-parse__row">' +
        '<input class="input" type="text" data-shortcut-input placeholder="例如：微信支付付款 18.50元 二饭堂">' +
        '<button type="button" class="btn btn--primary btn--sm" data-shortcut-go>识别并记账</button>' +
        '</div>' +
        '<p class="dim quick-parse__status" data-shortcut-status></p>' +
        '</div>' +
        '<div class="shortcut-card">' +
        '<h4>方式二：配合手机快捷指令 / 桌面快捷方式</h4>' +
        '<p class="dim">用下面格式的链接打开 TimeMate，会自动弹出预填好的确认框（不会静默写入，安全可控）：</p>' +
        '<code class="shortcut-card__url" data-shortcut-url>' + U.esc(demoLink) + '</code>' +
        '<div class="shortcut-card__ops">' +
        '<button type="button" class="btn btn--ghost btn--sm" data-shortcut-copy>复制示例链接</button>' +
        '<button type="button" class="btn btn--ghost btn--sm" data-shortcut-try>试一下这个链接</button>' +
        '</div>' +
        '<ol class="shortcut-card__steps">' +
        '<li><b>iOS 快捷指令</b>：新建快捷指令 → 添加「要求输入（数字）」和「URL 编码」→「打开 URL」填入 <code>' + U.esc(base) + '#ledger?quick=expense&amp;amount=[输入]&amp;note=[备注]</code>，可绑定轻点背面两下。</li>' +
        '<li><b>传整段通知</b>：也可以直接传 <code>#ledger?text=[剪贴板URL编码]</code>，进页面自动解析金额和分类。</li>' +
        '<li><b>月底集中补录</b>：点记账页「导入微信账单」直接拖入微信导出的 <code>.xlsx</code> 文件，自动去重。</li>' +
        '</ol></div>',
      buttons: [{ label: '关闭', className: 'btn--ghost' }]
    });

    function runPaste() {
      var input = modal.body.querySelector('[data-shortcut-input]');
      var status = modal.body.querySelector('[data-shortcut-status]');
      var parsed = WeChatBill.parseQuickText(input ? input.value : '');
      if (!parsed) {
        status.textContent = '没识别到有效金额，可以试试输入「微信支付付款 18.50元 二饭堂」或「奶茶 15.5」。';
        return;
      }
      modal.close(null);
      openEditor(null, parsed.type, parsed.date, {
        type: parsed.type,
        amount: (parsed.amountCents / 100).toFixed(2),
        date: parsed.date,
        category: parsed.category,
        note: parsed.note
      });
    }

    modal.body.onclick = function (event) {
      if (event.target.closest('[data-shortcut-go]')) { runPaste(); return; }
      if (event.target.closest('[data-shortcut-copy]')) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(demoLink).then(function () {
            Toast.show('已复制快捷记账链接', 'ok');
          }, function () { Toast.show('复制失败，请手动选中上方链接复制', 'warn'); });
        } else {
          Toast.show('请手动选中上方链接复制', 'info');
        }
        return;
      }
      if (event.target.closest('[data-shortcut-try]')) {
        modal.close(null);
        openQuickFromQuery('quick=expense&amount=18.5&category=' + encodeURIComponent('餐饮') + '&note=' + encodeURIComponent('食堂'));
      }
    };
    var pasteInput = modal.body.querySelector('[data-shortcut-input]');
    if (pasteInput) {
      pasteInput.addEventListener('keydown', function (event) {
        if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); runPaste(); }
      });
    }
  }

  function openQuickFromQuery(query) {
    var parsed = WeChatBill.parseQuickRoute(query);
    if (!parsed) return false;
    openEditor(null, parsed.type, parsed.date, parsed);
    return true;
  }

  function overview(month, totals) {
    return '<section class="panel ledger-overview">' +
      '<div class="ledger-heading"><div><h3>每一笔，都记清楚</h3>' +
      '<p class="dim">日常收支随手记，月底可直接导入微信 .xlsx / .csv 账单。</p></div>' +
      '<div class="ledger-actions"><button type="button" class="btn btn--primary" data-ledger-add="expense">+ 记支出</button>' +
      '<button type="button" class="btn btn--ghost" data-ledger-add="income">+ 记收入</button>' +
      '<button type="button" class="btn btn--ghost" data-ledger-import>导入微信账单</button>' +
      '<button type="button" class="btn btn--ghost" data-ledger-shortcut>快捷记账</button></div></div>' +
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
      if (target.closest('[data-ledger-shortcut]')) { openShortcutGuide(); return; }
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

  function openEditor(entry, type, date, prefill) {
    var seed = prefill || {};
    var resolvedType = (entry && entry.type) || (seed.type === 'income' ? 'income' : (type === 'income' ? 'income' : 'expense'));
    var resolvedDate = (entry && entry.date) || (Store.ledgerDate(seed.date) && seed.date) ||
      (Store.ledgerDate(date) && date) || view.day || entryDate(currentMonth());
    var categories = Store.LEDGER_CATEGORIES[resolvedType];
    var resolvedCategory = (entry && entry.category) ||
      (seed.category && categories.indexOf(seed.category) >= 0 ? seed.category : categories[0]);
    var draft = entry || {
      type: resolvedType,
      date: resolvedDate,
      category: resolvedCategory,
      note: seed.note || ''
    };
    var initialAmount = entry ? (entry.amountCents / 100).toFixed(2) : (seed.amount || '');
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

    var quickParseHTML = entry ? '' : (
      '<div class="quick-parse" data-ledger-quick-parse>' +
      '<label class="field__label" for="ledger-quick-text">从微信支付通知或短句自动填充</label>' +
      '<div class="quick-parse__row">' +
      '<input class="input" id="ledger-quick-text" type="text" data-ledger-quick-input placeholder="例如：微信支付付款 18.50元 二饭堂">' +
      '<button type="button" class="btn btn--ghost btn--sm" data-ledger-quick-apply>识别填充</button>' +
      '</div><p class="dim quick-parse__status" data-ledger-quick-status></p></div>'
    );

    var modal = Modal.open({
      title: entry ? '编辑收支' : (draft.type === 'income' ? '记一笔收入' : '记一笔支出'),
      fields: [
        { name: 'amount', label: '金额（元）', value: initialAmount,
          placeholder: '例如 12.50', hint: '大于 0，最多两位小数；单笔最高 9,999,999.99 元' },
        { name: 'type', label: '收支类型', type: 'select', value: draft.type,
          options: [{ value: 'expense', label: '支出' }, { value: 'income', label: '收入' }] },
        { name: 'date', label: '记账日期', type: 'date', value: draft.date },
        { name: 'category', label: '分类', type: 'select', value: draft.category || categories[0], options: categories },
        { name: 'note', label: '备注', value: draft.note, wide: true, placeholder: '例如 午餐、公交、兼职结算（可留空）' }
      ],
      html: quickParseHTML,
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
    function syncCategoryOptions(nextType, preferred) {
      var list = Store.LEDGER_CATEGORIES[nextType] || Store.LEDGER_CATEGORIES.expense;
      var categoryEl = modal.body.querySelector('[name="category"]');
      categoryEl.innerHTML = list.map(function (name) {
        return '<option value="' + U.esc(name) + '">' + U.esc(name) + '</option>';
      }).join('');
      categoryEl.value = (preferred && list.indexOf(preferred) >= 0) ? preferred : list[0];
    }
    modal.body.querySelector('[name="type"]').onchange = function (event) {
      syncCategoryOptions(event.target.value, '');
    };
    if (!entry) {
      var quickInput = modal.body.querySelector('[data-ledger-quick-input]');
      var quickApply = modal.body.querySelector('[data-ledger-quick-apply]');
      var quickStatus = modal.body.querySelector('[data-ledger-quick-status]');
      var applyQuick = function () {
        var parsed = WeChatBill.parseQuickText(quickInput ? quickInput.value : '');
        if (!parsed) {
          if (quickStatus) quickStatus.textContent = '没识别到有效金额，请包含数字金额（如「二饭堂 18.5元」）。';
          return;
        }
        var typeEl = modal.body.querySelector('[name="type"]');
        typeEl.value = parsed.type;
        syncCategoryOptions(parsed.type, parsed.category);
        amount.value = (parsed.amountCents / 100).toFixed(2);
        if (parsed.date) modal.body.querySelector('[name="date"]').value = parsed.date;
        if (parsed.note) modal.body.querySelector('[name="note"]').value = parsed.note;
        if (quickStatus) quickStatus.textContent = '已填充：' + (parsed.type === 'income' ? '收入' : '支出') + ' ¥' + amount.value + ' · ' + parsed.category;
      };
      if (quickApply) quickApply.addEventListener('click', applyQuick);
      if (quickInput) {
        quickInput.addEventListener('keydown', function (event) {
          if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); applyQuick(); }
        });
      }
    }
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
    openEditor: openEditor,
    openBillImport: openBillImport,
    openShortcutGuide: openShortcutGuide,
    openQuickFromQuery: openQuickFromQuery
  };
})();
