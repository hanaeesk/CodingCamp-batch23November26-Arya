/* ==========================================================================
   Expense & Budget Visualizer
   Vanilla JS, no build step. All state lives in localStorage.
   ========================================================================== */

(function () {
  'use strict';

  var TX_KEY = 'sefc.transactions.v1';
  var THEME_KEY = 'sefc.theme';
  var LIMIT_KEY = 'sefc.limits.v1';
  var CATS = ['Food', 'Transport', 'Fun', 'Custom'];
  var CAT_VARS = { Food: '--food', Transport: '--transport', Fun: '--fun' };
  var CUSTOM_VARS = ['--custom-1', '--custom-2', '--custom-3', '--custom-4'];
  var FALLBACK = '#6e6770';

  /* ---------- helpers ---------- */

  // Category colours live in the stylesheet, so light and dark stay in sync.
  function css(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || FALLBACK;
  }

  function label(tx) {
    if (tx.category !== 'Custom') return tx.category;
    return String(tx.label || '').trim() || 'Custom';
  }

  // Same label always maps to the same tint, so colours do not jump between renders.
  function customColor(text) {
    var value = String(text).toLowerCase();
    var hash = 0;
    for (var i = 0; i < value.length; i += 1) hash = (hash * 31 + value.charCodeAt(i)) % 9973;
    return css(CUSTOM_VARS[hash % CUSTOM_VARS.length]);
  }

  function color(tx) {
    return tx.category === 'Custom' ? customColor(label(tx)) : css(CAT_VARS[tx.category]);
  }

  var rupiah = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 });
  var plain = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 });

  function money(value) { return rupiah.format(Math.round(value || 0)); }
  function sum(list) { return list.reduce(function (a, tx) { return a + tx.amount; }, 0); }
  function todayKey() { return new Date().toISOString().slice(0, 7); }
  function monthKey(iso) { return String(iso).slice(0, 7); }

  function monthLabel(key) {
    if (key === 'all') return 'All time';
    var p = key.split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, 1)
      .toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  }

  function shortDate(iso) {
    var date = new Date(iso);
    return isNaN(date.getTime()) ? '' : date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' });
  }

  function newId() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 'tx-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
  }

  // One row per category, plus one row per typed custom label.
  function groupTotals(list) {
    var map = {};
    var rows = [];
    list.forEach(function (tx) {
      var key = tx.category === 'Custom' ? 'c:' + label(tx).toLowerCase() : tx.category;
      if (!map[key]) {
        map[key] = { label: label(tx), category: tx.category, color: color(tx), value: 0 };
        rows.push(map[key]);
      }
      map[key].value += tx.amount;
    });
    // Fixed categories keep their order; custom labels sort alphabetically after them.
    return rows.sort(function (a, b) {
      return CATS.indexOf(a.category) - CATS.indexOf(b.category) || a.label.localeCompare(b.label);
    });
  }

  function node(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  /* ---------- state + dom ---------- */

  var state = { transactions: [], sort: 'newest', month: 'all', limits: {} };
  var chart = null;

  var el = {};
  ['txForm', 'itemName', 'itemAmount', 'itemCategory', 'customField', 'itemCustomLabel', 'formError',
   'totalBalance', 'balanceNote', 'totalCount', 'monthSpent', 'topCategory', 'txList', 'txEmpty',
   'sortSelect', 'categoryChart', 'chartCanvasWrap', 'chartEmpty', 'chartCenterValue', 'chartLegend',
   'monthSelect', 'summaryTotal', 'summaryCount', 'summaryAvg', 'summaryBars',
   'limitBlock', 'limitInput', 'limitClear', 'limitFill', 'limitMark', 'limitNote', 'themeToggle'
  ].forEach(function (id) { el[id] = document.getElementById(id); });
  el.limitField = document.querySelector('.limit-field');

  /* ---------- storage ---------- */

  function read(key) {
    try { return localStorage.getItem(key); } catch (err) { return null; }
  }

  function write(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (err) { return false; }
  }

  function load() {
    var raw = read(TX_KEY);
    if (!raw) return;
    try {
      var parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return;
      state.transactions = parsed.filter(function (tx) {
        return tx && typeof tx.name === 'string' && CATS.indexOf(tx.category) !== -1 &&
          isFinite(Number(tx.amount)) && Number(tx.amount) > 0;
      }).map(function (tx) {
        var custom = tx.category === 'Custom';
        return {
          id: tx.id || newId(),
          name: tx.name.slice(0, 48),
          amount: Number(tx.amount),
          category: tx.category,
          label: custom ? String(tx.label || '').trim().slice(0, 24) || 'Custom' : '',
          createdAt: tx.createdAt || new Date().toISOString()
        };
      });
    } catch (err) {
      state.transactions = [];
    }
  }

  function save() {
    if (!write(TX_KEY, JSON.stringify(state.transactions))) {
      showError('Could not save — browser storage is full or blocked.');
    }
  }

  function loadLimits() {
    var raw = read(LIMIT_KEY);
    if (!raw) return;
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
      var clean = {};
      Object.keys(parsed).forEach(function (key) {
        var value = Number(parsed[key]);
        if (/^\d{4}-\d{2}$/.test(key) && isFinite(value) && value > 0) clean[key] = Math.round(value);
      });
      state.limits = clean;
    } catch (err) {
      state.limits = {};
    }
  }

  function saveLimits() { write(LIMIT_KEY, JSON.stringify(state.limits)); }

  function limitFor(month) { return month === 'all' ? 0 : Number(state.limits[month]) || 0; }

  function setLimit(month, value) {
    if (month === 'all') return;
    if (value > 0) state.limits[month] = Math.round(value);
    else delete state.limits[month];
    saveLimits();
    renderSummary();
  }

  /* ---------- theme ---------- */

  function applyTheme(theme) {
    var dark = theme === 'dark';
    document.documentElement.setAttribute('data-theme', theme);
    el.themeToggle.setAttribute('aria-pressed', String(dark));
    el.themeToggle.setAttribute('aria-label', dark ? 'Switch to light mode' : 'Switch to dark mode');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', dark ? '#1c1616' : '#8DA564');
  }

  function initTheme() {
    var stored = read(THEME_KEY);
    var prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(stored || (prefersDark ? 'dark' : 'light'));

    el.themeToggle.addEventListener('click', function () {
      var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
      applyTheme(next);
      write(THEME_KEY, next);
      renderChart();
    });
  }

  /* ---------- form ---------- */

  function showError(message) {
    el.formError.textContent = message;
    el.formError.hidden = false;
  }

  function clearError() {
    el.formError.textContent = '';
    el.formError.hidden = true;
    [el.itemName, el.itemAmount, el.itemCategory, el.itemCustomLabel].forEach(function (field) {
      field.classList.remove('is-invalid');
    });
  }

  // "Custom" reveals a free-text field so the user can name their own expense type.
  function syncCustomField(focus) {
    var isCustom = el.itemCategory.value === 'Custom';
    el.customField.hidden = !isCustom;
    if (isCustom) {
      if (focus) el.itemCustomLabel.focus();
      return;
    }
    el.itemCustomLabel.value = '';
    el.itemCustomLabel.classList.remove('is-invalid');
  }

  function handleSubmit(event) {
    event.preventDefault();
    clearError();

    var name = el.itemName.value.trim();
    var amountRaw = el.itemAmount.value.trim();
    var amount = Number(amountRaw);
    var category = el.itemCategory.value;

    function fail(field, message) {
      field.classList.add('is-invalid');
      field.focus();
      showError(message);
    }

    if (!name) return fail(el.itemName, 'Item name is required.');
    if (!amountRaw || !isFinite(amount) || amount <= 0) return fail(el.itemAmount, 'Enter an amount greater than 0.');
    if (CATS.indexOf(category) === -1) return fail(el.itemCategory, 'Choose a category.');

    var label = '';
    if (category === 'Custom') {
      label = el.itemCustomLabel.value.trim().slice(0, 24);
      if (!label) return fail(el.itemCustomLabel, 'Name the expense type you want to track.');
    }

    state.transactions.push({
      id: newId(),
      name: name.slice(0, 48),
      amount: Math.round(amount * 100) / 100,
      category: category,
      label: label,
      createdAt: new Date().toISOString()
    });

    save();
    renderAll();
    el.txForm.reset();
    el.itemCategory.value = '';
    syncCustomField(false);
    el.itemName.focus();
  }

  function handleDelete(id) {
    var tx = state.transactions.filter(function (item) { return item.id === id; })[0];
    if (!tx || !window.confirm('Delete "' + tx.name + '" (' + money(tx.amount) + ')?')) return;
    state.transactions = state.transactions.filter(function (item) { return item.id !== id; });
    save();
    renderAll();
  }

  /* ---------- rendering ---------- */

  function sorted() {
    var list = state.transactions.slice();
    var by = {
      newest: function (a, b) { return new Date(b.createdAt) - new Date(a.createdAt); },
      oldest: function (a, b) { return new Date(a.createdAt) - new Date(b.createdAt); },
      'amount-desc': function (a, b) { return b.amount - a.amount; },
      'amount-asc': function (a, b) { return a.amount - b.amount; },
      category: function (a, b) { return label(a).localeCompare(label(b)) || a.name.localeCompare(b.name); }
    };
    return list.sort(by[state.sort] || by.newest);
  }

  function renderBalance() {
    var total = sum(state.transactions);
    var count = state.transactions.length;
    var top = groupTotals(state.transactions).sort(function (a, b) { return b.value - a.value; })[0];
    var thisMonth = state.transactions.filter(function (tx) { return monthKey(tx.createdAt) === todayKey(); });

    el.totalBalance.textContent = money(total);
    el.totalCount.textContent = String(count);
    el.balanceNote.textContent = count
      ? 'Total of ' + count + ' recorded ' + (count === 1 ? 'transaction' : 'transactions')
      : 'No transactions yet';
    el.monthSpent.textContent = money(sum(thisMonth));
    el.topCategory.textContent = top && top.value > 0 ? top.label : '—';
  }

  function renderList() {
    var list = sorted();
    el.txList.textContent = '';
    el.txEmpty.hidden = list.length > 0;
    el.txList.classList.remove('is-scrollable');
    if (!list.length) return;

    var fragment = document.createDocumentFragment();

    list.forEach(function (tx) {
      var item = node('li', 'tx-item');
      var main = node('div', 'tx-main');
      var name = node('p', 'tx-name', tx.name);
      name.title = tx.name;

      var sub = node('div', 'tx-sub');
      var tag = node('span', 'tag', label(tx));
      tag.dataset.category = tx.category;
      if (tx.category === 'Custom') tag.style.setProperty('--dot', color(tx));
      sub.append(tag, node('span', '', shortDate(tx.createdAt)));
      main.append(name, sub);

      var remove = node('button', 'tx-delete');
      remove.type = 'button';
      remove.dataset.id = tx.id;
      remove.setAttribute('aria-label', 'Delete ' + tx.name);
      var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('width', '16');
      svg.setAttribute('height', '16');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '2');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');
      var path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6');
      svg.appendChild(path);
      remove.appendChild(svg);

      item.append(main, node('p', 'tx-amount', money(tx.amount)), remove);
      fragment.appendChild(item);
    });

    el.txList.appendChild(fragment);
    // Only fade the last row when the list actually overflows.
    el.txList.classList.toggle('is-scrollable', el.txList.scrollHeight > el.txList.clientHeight + 1);
  }

  /* Fallback used only if the Chart.js CDN could not load (offline demo). */
  function drawFallbackChart(values, colors) {
    var canvas = el.categoryChart;
    var size = Math.max(canvas.getBoundingClientRect().width, 160);
    var dpr = window.devicePixelRatio || 1;
    canvas.width = size * dpr;
    canvas.height = size * dpr;

    var ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, size, size);

    var total = sum(values);
    var center = size / 2;
    var radius = size / 2 - 6;
    var start = -Math.PI / 2;

    values.forEach(function (value, index) {
      var slice = (value / total) * Math.PI * 2;
      ctx.beginPath();
      ctx.moveTo(center, center);
      ctx.arc(center, center, radius, start, start + slice);
      ctx.closePath();
      ctx.fillStyle = colors[index] || FALLBACK;
      ctx.fill();
      start += slice;
    });

    ctx.globalCompositeOperation = 'destination-out';
    ctx.beginPath();
    ctx.arc(center, center, radius * 0.62, 0, Math.PI * 2);
    ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }

  function renderChart() {
    var rows = groupTotals(state.transactions);
    var labels = rows.map(function (row) { return row.label; });
    var values = rows.map(function (row) { return row.value; });
    var colors = rows.map(function (row) { return row.color; });
    var total = sum(state.transactions);

    el.chartCenterValue.textContent = money(total);
    el.chartLegend.textContent = '';
    el.chartCanvasWrap.style.display = rows.length ? '' : 'none';
    el.chartEmpty.hidden = rows.length > 0;

    if (!rows.length) {
      if (chart) { chart.destroy(); chart = null; }
      return;
    }

    var legend = document.createDocumentFragment();
    rows.forEach(function (row) {
      var item = node('li');
      var dot = node('span', 'legend-dot');
      dot.style.background = row.color;
      item.append(
        dot,
        node('span', 'legend-name', row.label),
        node('span', 'legend-share', Math.round((row.value / total) * 100) + '%'),
        node('span', 'legend-amount', money(row.value))
      );
      legend.appendChild(item);
    });
    el.chartLegend.appendChild(legend);

    if (typeof window.Chart !== 'function') {
      if (chart) { chart.destroy(); chart = null; }
      drawFallbackChart(values, colors);
      return;
    }

    // Chart.js caches resolved colour strings, so the gap + tooltip are re-read
    // from the tokens on every render — that is what makes the theme switch land.
    var surface = css('--surface');
    var ink = css('--ink');

    if (chart) {
      chart.data.labels = labels;
      chart.data.datasets[0].data = values;
      chart.data.datasets[0].backgroundColor = colors;
      chart.data.datasets[0].borderColor = surface;
      chart.options.plugins.tooltip.backgroundColor = ink;
      chart.update();
      return;
    }

    chart = new window.Chart(el.categoryChart.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: labels,
        datasets: [{
          data: values,
          backgroundColor: colors,
          borderColor: surface,
          borderWidth: 3,
          hoverOffset: 5,
          hoverBorderColor: surface
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '68%',
        animation: { duration: 320 },
        plugins: {
          legend: { display: false },
          tooltip: {
            backgroundColor: ink,
            padding: 10,
            cornerRadius: 8,
            displayColors: false,
            callbacks: {
              label: function (context) {
                var total = sum(state.transactions) || 1;
                var share = Math.round((context.parsed / total) * 100);
                return context.label + ': ' + money(context.parsed) + ' (' + share + '%)';
              }
            }
          }
        }
      }
    });
  }

  function renderMonthOptions() {
    var months = {};
    state.transactions.forEach(function (tx) { months[monthKey(tx.createdAt)] = true; });
    months[todayKey()] = true;

    var keys = Object.keys(months).sort().reverse();
    if (state.month !== 'all' && keys.indexOf(state.month) === -1) state.month = 'all';

    el.monthSelect.textContent = '';
    var all = node('option', '', 'All time');
    all.value = 'all';
    el.monthSelect.appendChild(all);

    keys.forEach(function (key) {
      var option = node('option', '', monthLabel(key));
      option.value = key;
      el.monthSelect.appendChild(option);
    });

    el.monthSelect.value = state.month;
  }

  function renderLimit(spent) {
    var isMonth = state.month !== 'all';

    // Always visible: a hidden control looks like a missing feature.
    el.limitBlock.hidden = false;
    el.limitBlock.classList.toggle('is-disabled', !isMonth);
    el.limitInput.disabled = !isMonth;
    el.limitClear.hidden = !isMonth;

    var limit = isMonth ? limitFor(state.month) : 0;

    // Do not fight the user while they are typing.
    if (isMonth && document.activeElement !== el.limitInput) {
      el.limitInput.value = limit > 0 ? plain.format(limit) : '';
    }

    if (!limit) {
      el.limitFill.style.width = '0%';
      el.limitFill.classList.remove('is-warn', 'is-over');
      el.limitNote.classList.remove('is-over');
      el.limitMark.hidden = true;
      if (!isMonth) el.limitInput.value = '';
      el.limitNote.textContent = isMonth
        ? 'No limit set for this month.'
        : 'Tap the field to set a limit for this month.';
      return;
    }

    var over = spent > limit;
    // Scale to whichever is larger, so the limit boundary stays visible when over.
    var scale = Math.max(spent, limit) || 1;
    var fillPct = (spent / scale) * 100;
    var markPct = (limit / scale) * 100;

    el.limitFill.style.width = Math.min(100, Math.max(0, fillPct)) + '%';
    el.limitFill.classList.toggle('is-warn', !over && fillPct >= 80);
    el.limitFill.classList.toggle('is-over', over);
    el.limitNote.classList.toggle('is-over', over);
    el.limitMark.hidden = !over;
    if (over) el.limitMark.style.left = markPct + '%';

    el.limitNote.textContent = over
      ? 'Over by ' + money(spent - limit) + ' — ' + money(spent) + ' of ' + money(limit) + ' used.'
      : money(spent) + ' of ' + money(limit) + ' used · ' + money(limit - spent) + ' left.';
  }

  function renderSummary() {
    var scoped = state.transactions.filter(function (tx) {
      return state.month === 'all' || monthKey(tx.createdAt) === state.month;
    });

    var total = sum(scoped);
    var count = scoped.length;
    var days;

    if (state.month === 'all') {
      var seen = {};
      scoped.forEach(function (tx) { seen[String(tx.createdAt).slice(0, 10)] = true; });
      days = Math.max(Object.keys(seen).length, 1);
    } else {
      var p = state.month.split('-');
      days = new Date(Number(p[0]), Number(p[1]), 0).getDate();
    }

    el.summaryTotal.textContent = money(total);
    el.summaryCount.textContent = String(count);
    el.summaryAvg.textContent = money(count ? total / days : 0);

    renderLimit(total);

    el.summaryBars.textContent = '';
    if (!count) {
      el.summaryBars.appendChild(node('li', 'bars-empty', 'No transactions in this period.'));
      return;
    }

    groupTotals(scoped).forEach(function (row) {
      if (row.value <= 0) return;
      var bar = node('li', 'bar-row');
      var head = node('div', 'bar-head');
      head.append(
        node('span', '', row.label),
        node('span', '', money(row.value) + ' · ' + Math.round((row.value / total) * 100) + '%')
      );
      var track = node('div', 'bar-track');
      var fill = node('div', 'bar-fill');
      fill.style.width = Math.max(4, (row.value / total) * 100) + '%';
      fill.style.background = row.color;
      track.appendChild(fill);
      bar.append(head, track);
      el.summaryBars.appendChild(bar);
    });
  }

  function renderAll() {
    renderBalance();
    renderList();
    renderChart();
    renderMonthOptions();
    renderSummary();
  }

  /* ---------- init ---------- */

  function init() {
    initTheme();
    load();
    loadLimits();

    el.txForm.addEventListener('submit', handleSubmit);
    [el.itemName, el.itemAmount, el.itemCustomLabel].forEach(function (field) {
      field.addEventListener('input', clearError);
    });
    el.itemCategory.addEventListener('change', function () {
      clearError();
      syncCustomField(true);
    });

    el.txList.addEventListener('click', function (event) {
      var button = event.target.closest('.tx-delete');
      if (button) handleDelete(button.dataset.id);
    });

    el.sortSelect.addEventListener('change', function () {
      state.sort = el.sortSelect.value;
      renderList();
    });

    el.monthSelect.addEventListener('change', function () {
      state.month = el.monthSelect.value;
      renderSummary();
    });

    // A disabled input swallows clicks, so the wrapper handles them: tapping the
    // field while "All time" is active jumps to the current month and opens it.
    el.limitField.addEventListener('pointerdown', function (event) {
      if (state.month !== 'all') return;
      event.preventDefault();
      state.month = todayKey();
      el.monthSelect.value = state.month;
      renderSummary();
      el.limitInput.focus();
    });

    function commitLimit() {
      if (state.month === 'all') return;
      var digits = el.limitInput.value.replace(/[^\d]/g, '');
      var value = digits ? Number(digits) : 0;
      if (!isFinite(value) || value < 0) value = 0;
      setLimit(state.month, value);
      el.limitInput.value = value > 0 ? plain.format(value) : '';
    }

    el.limitInput.addEventListener('change', commitLimit);
    el.limitInput.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      commitLimit();
      el.limitInput.blur();
    });

    el.limitClear.addEventListener('click', function () {
      el.limitInput.value = '';
      setLimit(state.month, 0);
    });

    syncCustomField(false);
    renderAll();

    window.addEventListener('resize', function () {
      if (typeof window.Chart !== 'function' && state.transactions.length) renderChart();
    });
  }

  init();
})();
