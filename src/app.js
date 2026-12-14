/* Tally: UI. Depends on window.TallyLib (src/lib.js). */
(function () {
  'use strict';

  var L = window.TallyLib;
  var STORE_KEY = 'tally.v1';
  var SVG_NS = 'http://www.w3.org/2000/svg';
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  // ------------------------------------------------------------------ state --

  function newId() {
    return (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2);
  }

  function load() {
    try {
      var saved = JSON.parse(localStorage.getItem(STORE_KEY));
      if (saved && Array.isArray(saved.expenses)) return saved;
    } catch (e) { /* fall through to defaults */ }
    return { expenses: [], budget: 5000000, currency: 'INR' };
  }

  var data = load();
  var today = L.isoDate(new Date());
  var view = { month: L.monthKey(today), category: '' };
  var animateNext = true;

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(data));
    } catch (e) {
      showToast('Could not save: browser storage is full or blocked', false);
    }
  }

  // ------------------------------------------------------------- formatting --

  var fmtCache = {};
  function fmt(minor, opts) {
    opts = opts || {};
    var key = data.currency + (opts.cents ? 'c' : '') + (opts.compact ? 'k' : '');
    if (!fmtCache[key]) {
      fmtCache[key] = new Intl.NumberFormat(undefined, {
        style: 'currency', currency: data.currency,
        notation: opts.compact ? 'compact' : 'standard',
        minimumFractionDigits: opts.cents ? 2 : 0,
        maximumFractionDigits: opts.cents ? 2 : opts.compact ? 1 : 0,
      });
    }
    return fmtCache[key].format(minor / 100);
  }

  function monthName(key, short) {
    var p = key.split('-').map(Number);
    return new Date(p[0], p[1] - 1, 1).toLocaleDateString(undefined, short ? { month: 'short' } : { month: 'long', year: 'numeric' });
  }

  function dayLabel(key, day) {
    var p = key.split('-').map(Number);
    return new Date(p[0], p[1] - 1, day).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // -------------------------------------------------------------------- DOM --

  var $ = function (id) { return document.getElementById(id); };

  function el(tag, attrs, parent) {
    var node = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs || {}).forEach(function (k) { node.setAttribute(k, attrs[k]); });
    if (parent) parent.appendChild(node);
    return node;
  }

  function text(parent, x, y, str, cls, anchor) {
    var t = el('text', { x: x, y: y, class: cls, 'text-anchor': anchor || 'start' }, parent);
    t.textContent = str;
    return t;
  }

  /** Bar path with 4px rounded data-end and a square base. dir: 'up' or 'right'. */
  function barPath(x, y, w, h, dir) {
    var r = Math.min(4, dir === 'up' ? w / 2 : h / 2, dir === 'up' ? h : w);
    if (dir === 'up') {
      return 'M' + x + ',' + (y + h) + 'V' + (y + r) + 'Q' + x + ',' + y + ' ' + (x + r) + ',' + y +
        'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) + 'V' + (y + h) + 'Z';
    }
    return 'M' + x + ',' + y + 'H' + (x + w - r) + 'Q' + (x + w) + ',' + y + ' ' + (x + w) + ',' + (y + r) +
      'V' + (y + h - r) + 'Q' + (x + w) + ',' + (y + h) + ' ' + (x + w - r) + ',' + (y + h) + 'H' + x + 'Z';
  }

  function svgFor(container, height) {
    container.textContent = '';
    var width = Math.max(container.clientWidth, 280);
    var svg = el('svg', { viewBox: '0 0 ' + width + ' ' + height, height: height, role: 'img' }, container);
    return { svg: svg, width: width, height: height };
  }

  function dataTable(target, headers, rows) {
    target.innerHTML = '<table><thead><tr>' + headers.map(function (h, i) {
      return '<th scope="col"' + (i ? ' class="num"' : '') + '>' + esc(h) + '</th>';
    }).join('') + '</tr></thead><tbody>' + rows.map(function (r) {
      return '<tr>' + r.map(function (c, i) { return '<td' + (i ? ' class="num"' : '') + '>' + esc(c) + '</td>'; }).join('') + '</tr>';
    }).join('') + '</tbody></table>';
  }

  // ---------------------------------------------------------------- tooltip --

  var tip = $('tooltip');
  function showTip(html, clientX, clientY) {
    tip.innerHTML = html;
    tip.hidden = false;
    var rect = tip.getBoundingClientRect();
    var x = Math.min(clientX + 14, window.innerWidth - rect.width - 8);
    var y = clientY - rect.height - 12;
    if (y < 8) y = clientY + 16;
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = y + 'px';
  }
  function hideTip() { tip.hidden = true; }
  window.addEventListener('scroll', hideTip, { passive: true });

  /** Show a tooltip for a focused SVG element, anchored above it. */
  function tipForElement(node, html) {
    var r = node.getBoundingClientRect();
    showTip(html, r.left + r.width / 2, r.top);
  }

  // ---------------------------------------------------------------- summary --

  var WARN_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5 15 14H1L8 1.5Zm-.75 4.5v4h1.5V6h-1.5Zm0 5v1.5h1.5V11h-1.5Z"/></svg>';

  function renderSummary(monthExpenses, s) {
    var filtered = Boolean(view.category);
    var spent = L.sum(monthExpenses);
    $('hero-label').textContent = filtered ? 'Spent on ' + view.category : (s.isCurrentMonth ? 'Spent this month' : 'Spent in ' + monthName(view.month));
    $('hero-value').textContent = fmt(spent);

    var meter = $('meter');
    var note = $('hero-note');
    if (!filtered && data.budget > 0) {
      var share = Math.min(spent / data.budget, 1);
      meter.classList.remove('none');
      meter.classList.toggle('over', s.overBudget);
      $('meter-fill').style.width = (share * 100).toFixed(1) + '%';
      meter.setAttribute('aria-label', Math.round((spent / data.budget) * 100) + '% of the ' + fmt(data.budget) + ' budget used');
      if (s.overBudget) {
        note.innerHTML = '<span class="flag">' + WARN_ICON + 'Over budget by ' + esc(fmt(spent - data.budget)) + '</span>';
      } else if (s.onPaceToExceed) {
        note.innerHTML = '<span class="flag">' + WARN_ICON + 'On pace to spend ' + esc(fmt(s.projected)) + ', over your ' + esc(fmt(data.budget)) + ' budget</span>';
      } else if (s.isCurrentMonth && s.daysElapsed) {
        note.textContent = 'On pace to spend ' + fmt(s.projected) + ' of your ' + fmt(data.budget) + ' budget.';
      } else {
        note.textContent = Math.round((spent / data.budget) * 100) + '% of your ' + fmt(data.budget) + ' budget.';
      }
    } else {
      meter.classList.add('none');
      var total = L.sum(L.inMonth(data.expenses, view.month));
      note.textContent = filtered
        ? (total ? Math.round((spent / total) * 100) + '% of everything spent in ' + monthName(view.month) + '.' : 'No spending this month yet.')
        : 'Set a monthly budget to see your pace.';
    }

    if (filtered) {
      $('tile2-label').textContent = 'Transactions';
      $('tile2-value').textContent = String(monthExpenses.length);
      $('tile2-note').textContent = monthExpenses.length ? 'Largest: ' + fmt(Math.max.apply(null, monthExpenses.map(function (e) { return e.amount; }))) : '';
    } else {
      $('tile2-label').textContent = s.remaining >= 0 ? 'Budget left' : 'Over budget';
      $('tile2-value').textContent = data.budget > 0 ? fmt(Math.abs(s.remaining)) : 'No budget';
      var daysLeft = s.daysInMonth - s.daysElapsed;
      $('tile2-note').textContent = data.budget > 0 && s.isCurrentMonth && s.remaining > 0 && daysLeft > 0
        ? fmt(Math.floor(s.remaining / daysLeft)) + ' a day for the ' + daysLeft + ' days left'
        : data.budget > 0 ? 'Budget ' + fmt(data.budget) : '';
    }

    var elapsed = s.daysElapsed || 1;
    $('tile3-value').textContent = s.daysElapsed ? fmt(Math.round(spent / elapsed)) : fmt(0);
    var prevSpent = L.sum(L.inCategory(L.inMonth(data.expenses, L.shiftMonth(view.month, -1)), view.category));
    var prevAvg = Math.round(prevSpent / L.daysInMonth(L.shiftMonth(view.month, -1)));
    $('tile3-note').textContent = prevSpent ? 'Last month: ' + fmt(prevAvg) + ' a day' : 'Over ' + s.daysElapsed + ' day' + (s.daysElapsed === 1 ? '' : 's');
  }

  // ------------------------------------------------------------- pace chart --

  function renderPace(monthExpenses) {
    var box = $('pace-chart');
    var key = view.month;
    var days = L.daysInMonth(key);
    var series = L.cumulativeByDay(monthExpenses, key, today);
    var showBudget = !view.category && data.budget > 0;
    var top = Math.max(series.length ? series[series.length - 1].total : 0, showBudget ? data.budget : 0);

    var c = svgFor(box, 260);
    var pad = { l: 56, r: showBudget ? 96 : 24, t: 12, b: 28 };
    var w = c.width - pad.l - pad.r;
    var h = c.height - pad.t - pad.b;
    var ticks = L.niceTicks(top / 100, 4).map(function (t) { return t * 100; });
    var yMax = ticks[ticks.length - 1];
    var x = function (d) { return pad.l + (d / days) * w; };
    var y = function (v) { return pad.t + h - (v / yMax) * h; };
    c.svg.setAttribute('aria-label', 'Running total for ' + monthName(key) +
      (series.length ? ': ' + fmt(series[series.length - 1].total) + ' by ' + dayLabel(key, series.length) : ': nothing spent') +
      (showBudget ? ', budget ' + fmt(data.budget) : ''));

    ticks.forEach(function (t, i) {
      el('line', { x1: pad.l, x2: pad.l + w, y1: y(t), y2: y(t), class: i ? 'grid' : 'baseline' }, c.svg);
      text(c.svg, pad.l - 8, y(t) + 4, fmt(t, { compact: true }), 'tick', 'end');
    });
    [1, 8, 15, 22, days].forEach(function (d) {
      text(c.svg, x(d), c.height - 8, dayLabel(key, d), 'tick', d === days ? 'end' : 'middle');
    });

    if (showBudget) {
      el('line', { x1: x(0), y1: y(0), x2: x(days), y2: y(data.budget), class: 'ref' }, c.svg);
      text(c.svg, x(days) + 8, y(data.budget) - 2, 'Budget', 'ref-label');
      text(c.svg, x(days) + 8, y(data.budget) + 13, fmt(data.budget, { compact: true }), 'ref-label');
    }

    if (!series.length) {
      text(c.svg, pad.l + w / 2, pad.t + h / 2, key > L.monthKey(today) ? 'This month has not started yet' : 'Nothing spent this month', 'empty-note', 'middle');
      dataTable($('pace-table'), ['Day', 'Running total'], []);
      return;
    }

    var pts = [[x(0), y(0)]].concat(series.map(function (p) { return [x(p.day), y(p.total)]; }));
    var linePath = 'M' + pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join('L');
    var area = el('path', { d: linePath + 'L' + pts[pts.length - 1][0].toFixed(1) + ',' + y(0) + 'L' + x(0) + ',' + y(0) + 'Z', class: 'area' }, c.svg);
    var line = el('path', { d: linePath, class: 'line' }, c.svg);
    if (animateNext && !reduceMotion.matches) {
      var len = line.getTotalLength();
      line.style.setProperty('--len', len);
      line.style.strokeDasharray = len;
      line.classList.add('draw');
      area.classList.add('draw');
    }

    var last = series[series.length - 1];
    el('circle', { cx: x(last.day), cy: y(last.total), r: 4.5, class: 'dot' }, c.svg);
    var labelRight = x(last.day) + 8 + 70 < c.width - (showBudget ? 0 : pad.r);
    text(c.svg, x(last.day) + (labelRight ? 8 : -8), y(last.total) - 8, fmt(last.total, { compact: true }), 'value', labelRight ? 'start' : 'end');

    // Hover / keyboard: crosshair snaps to the nearest day.
    var cross = el('line', { y1: pad.t, y2: pad.t + h, class: 'crosshair', visibility: 'hidden' }, c.svg);
    var marker = el('circle', { r: 4.5, class: 'dot', visibility: 'hidden' }, c.svg);
    var overlay = el('rect', { x: pad.l, y: pad.t, width: w, height: h, class: 'hit' }, c.svg);
    c.svg.setAttribute('tabindex', '0');
    c.svg.setAttribute('data-plot', '');
    var active = series.length - 1;

    function point(i, clientX, clientY) {
      active = Math.max(0, Math.min(series.length - 1, i));
      var p = series[active];
      cross.setAttribute('x1', x(p.day)); cross.setAttribute('x2', x(p.day));
      marker.setAttribute('cx', x(p.day)); marker.setAttribute('cy', y(p.total));
      cross.setAttribute('visibility', 'visible'); marker.setAttribute('visibility', 'visible');
      var html = '<strong>' + esc(dayLabel(key, p.day)) + '</strong>' + esc(fmt(p.total)) + ' so far' +
        (p.spent ? '<br>' + esc(fmt(p.spent)) + ' that day' : '') +
        (showBudget ? '<br>Pace line: ' + esc(fmt(Math.round((data.budget * p.day) / days))) : '');
      if (clientX === undefined) tipForElement(marker, html); else showTip(html, clientX, clientY);
    }
    function clear() { cross.setAttribute('visibility', 'hidden'); marker.setAttribute('visibility', 'hidden'); hideTip(); }

    overlay.addEventListener('pointermove', function (ev) {
      var r = c.svg.getBoundingClientRect();
      var sx = (ev.clientX - r.left) * (c.width / r.width);
      point(Math.round(((sx - pad.l) / w) * days) - 1, ev.clientX, ev.clientY);
    });
    overlay.addEventListener('pointerleave', clear);
    c.svg.addEventListener('focus', function () { point(active); });
    c.svg.addEventListener('blur', clear);
    c.svg.addEventListener('keydown', function (ev) {
      var step = { ArrowLeft: -1, ArrowRight: 1, Home: -1e9, End: 1e9 }[ev.key];
      if (step === undefined) return;
      ev.preventDefault();
      point(active + step);
    });

    dataTable($('pace-table'), ['Day', 'Spent that day', 'Running total'],
      series.filter(function (p) { return p.spent; }).map(function (p) { return [dayLabel(key, p.day), fmt(p.spent, { cents: true }), fmt(p.total, { cents: true })]; }));
  }

  // --------------------------------------------------------- category chart --

  function renderCategories() {
    var box = $('category-chart');
    var totals = L.totalsByCategory(L.inMonth(data.expenses, view.month));
    var rowH = 36;
    var c = svgFor(box, Math.max(totals.length, 1) * rowH + 8);
    if (!totals.length) {
      c.svg.setAttribute('height', 120); c.svg.setAttribute('viewBox', '0 0 ' + c.width + ' 120');
      text(c.svg, c.width / 2, 60, 'No spending to break down', 'empty-note', 'middle');
      dataTable($('category-table'), ['Category', 'Spent'], []);
      return;
    }
    var labelW = 108;
    var valueW = 76;
    var w = c.width - labelW - valueW;
    var max = totals[0].total;
    var monthTotal = L.sum(totals.map(function (t) { return { amount: t.total }; }));
    c.svg.setAttribute('aria-label', 'Spending by category in ' + monthName(view.month));
    c.svg.setAttribute('role', 'group');

    totals.forEach(function (t, i) {
      var cy = i * rowH + 4;
      var g = el('g', { class: 'bar-group', tabindex: 0, role: 'button',
        'aria-pressed': String(view.category === t.category),
        'aria-label': t.category + ': ' + fmt(t.total) + ', ' + Math.round((t.total / monthTotal) * 100) + '% of the month. Select to filter.' }, c.svg);
      el('rect', { x: 0, y: cy, width: c.width, height: rowH - 4, class: 'hit' }, g);
      var bw = Math.max((t.total / max) * w, 2);
      var bar = el('path', { d: barPath(labelW, cy + 8, bw, 16, 'right'), class: 'bar' + (view.category && view.category !== t.category ? ' muted' : '') }, g);
      el('rect', { x: 1, y: cy + 1, width: c.width - 2, height: rowH - 6, rx: 6, class: 'focus-ring' }, g);
      text(g, 0, cy + 21, t.category, 'label');
      text(g, labelW + bw + 8, cy + 21, fmt(t.total, { compact: true }), 'value');
      var html = '<strong>' + esc(t.category) + '</strong>' + esc(fmt(t.total)) + ' · ' + t.count + ' expense' + (t.count === 1 ? '' : 's') +
        '<br>' + Math.round((t.total / monthTotal) * 100) + '% of the month';
      g.addEventListener('pointermove', function (ev) { showTip(html, ev.clientX, ev.clientY); });
      g.addEventListener('pointerleave', hideTip);
      g.addEventListener('focus', function () { tipForElement(bar, html); });
      g.addEventListener('blur', hideTip);
      function pick() { hideTip(); setCategory(view.category === t.category ? '' : t.category); }
      g.addEventListener('click', pick);
      g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); } });
    });

    dataTable($('category-table'), ['Category', 'Spent', 'Share'], totals.map(function (t) {
      return [t.category, fmt(t.total, { cents: true }), Math.round((t.total / monthTotal) * 100) + '%'];
    }));
  }

  // ------------------------------------------------------------ month chart --

  function renderMonths() {
    var box = $('month-chart');
    var months = L.monthlyTotals(L.inCategory(data.expenses, view.category), view.month, 6);
    var c = svgFor(box, 220);
    var pad = { l: 56, r: 8, t: 22, b: 28 };
    var w = c.width - pad.l - pad.r;
    var h = c.height - pad.t - pad.b;
    var max = Math.max.apply(null, months.map(function (m) { return m.total; }).concat(view.category ? [] : [data.budget]));
    var ticks = L.niceTicks(max / 100, 4).map(function (t) { return t * 100; });
    var yMax = ticks[ticks.length - 1];
    var y = function (v) { return pad.t + h - (v / yMax) * h; };
    var band = w / months.length;
    var bw = Math.min(24, band * 0.5);
    c.svg.setAttribute('aria-label', 'Monthly spending for the six months ending ' + monthName(view.month));
    c.svg.setAttribute('role', 'group');

    ticks.forEach(function (t, i) {
      el('line', { x1: pad.l, x2: pad.l + w, y1: y(t), y2: y(t), class: i ? 'grid' : 'baseline' }, c.svg);
      text(c.svg, pad.l - 8, y(t) + 4, fmt(t, { compact: true }), 'tick', 'end');
    });

    months.forEach(function (m, i) {
      var cx = pad.l + band * i + band / 2;
      var selected = m.key === view.month;
      var g = el('g', { class: 'bar-group', tabindex: 0, role: 'button',
        'aria-current': selected ? 'true' : 'false',
        'aria-label': monthName(m.key) + ': ' + fmt(m.total) + (selected ? ', showing now' : '. Select to open.') }, c.svg);
      el('rect', { x: cx - band / 2 + 2, y: pad.t, width: band - 4, height: h, class: 'hit' }, g);
      var bh = Math.max((m.total / yMax) * h, m.total ? 2 : 0);
      var bar = el('path', { d: barPath(cx - bw / 2, y(0) - bh, bw, bh, 'up'), class: 'bar' + (selected ? '' : ' muted') }, g);
      el('rect', { x: cx - band / 2 + 2, y: pad.t - 18, width: band - 4, height: h + 18 + pad.b - 2, rx: 6, class: 'focus-ring' }, g);
      text(g, cx, c.height - 8, monthName(m.key, true), 'tick', 'middle');
      if (selected && m.total) text(g, cx, y(0) - bh - 8, fmt(m.total, { compact: true }), 'value', 'middle');
      var html = '<strong>' + esc(monthName(m.key)) + '</strong>' + esc(fmt(m.total)) +
        (!view.category && data.budget > 0 ? '<br>' + Math.round((m.total / data.budget) * 100) + '% of budget' : '');
      g.addEventListener('pointermove', function (ev) { showTip(html, ev.clientX, ev.clientY); });
      g.addEventListener('pointerleave', hideTip);
      g.addEventListener('focus', function () { tipForElement(bar.getTotalLength() ? bar : g, html); });
      g.addEventListener('blur', hideTip);
      function pick() { hideTip(); if (!selected) setMonth(m.key); }
      g.addEventListener('click', pick);
      g.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); pick(); } });
    });

    // Reference line runs over the bars, as the budget is the thing to compare against.
    if (!view.category && data.budget > 0) {
      el('line', { x1: pad.l, x2: pad.l + w, y1: y(data.budget), y2: y(data.budget), class: 'ref', 'pointer-events': 'none' }, c.svg);
      text(c.svg, pad.l + w, y(data.budget) - 6, 'Budget ' + fmt(data.budget, { compact: true }), 'ref-label', 'end');
    }

    dataTable($('month-table'), ['Month', 'Spent'], months.map(function (m) { return [monthName(m.key), fmt(m.total, { cents: true })]; }));
  }

  // ----------------------------------------------------------- transactions --

  var EDIT_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 16h3l8.5-8.5a2.1 2.1 0 0 0-3-3L4 13v3Z"/></svg>';
  var DELETE_ICON = '<svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 6h12M8 6V4h4v2m-6 0 .7 10h6.6L14 6"/></svg>';

  function renderTransactions(monthExpenses) {
    var rows = monthExpenses.slice().sort(function (a, b) { return b.date.localeCompare(a.date) || b.amount - a.amount; });
    $('tx-count').textContent = rows.length
      ? rows.length + ' in ' + monthName(view.month) + (view.category ? ' · ' + view.category : '')
      : '';
    $('empty').hidden = rows.length > 0;
    $('tx-body').closest('table').hidden = !rows.length;
    $('tx-body').innerHTML = rows.map(function (e) {
      var label = (e.note || e.category) + ', ' + fmt(e.amount, { cents: true });
      return '<tr>' +
        '<td class="date">' + esc(dayLabel(e.date.slice(0, 7), Number(e.date.slice(8)))) + '</td>' +
        '<td class="note' + (e.note ? '' : ' blank') + '">' + esc(e.note || 'No note') + '</td>' +
        '<td><span class="chip">' + esc(e.category) + '</span></td>' +
        '<td class="num">' + esc(fmt(e.amount, { cents: true })) + '</td>' +
        '<td class="row-actions">' +
        '<button type="button" class="icon-btn" data-edit="' + esc(e.id) + '" aria-label="Edit ' + esc(label) + '">' + EDIT_ICON + '</button>' +
        '<button type="button" class="icon-btn" data-delete="' + esc(e.id) + '" aria-label="Delete ' + esc(label) + '">' + DELETE_ICON + '</button>' +
        '</td></tr>';
    }).join('');
  }

  // ----------------------------------------------------------------- render --

  function render() {
    $('month-label').textContent = monthName(view.month);
    var monthExpenses = L.inCategory(L.inMonth(data.expenses, view.month), view.category);
    var s = L.summarize(data.expenses, view.month, data.budget, today);
    renderSummary(monthExpenses, s);
    renderPace(monthExpenses);
    renderCategories();
    renderMonths();
    renderTransactions(monthExpenses);
    $('pace-title').textContent = view.category ? 'Running total' : 'Pace against budget';
    $('pace-sub').textContent = view.category
      ? 'Running total for ' + view.category + ' this month.'
      : 'Running total for the month. The dashed line is an even spend that lands exactly on budget.';
    animateNext = false;
  }

  function setMonth(key) { view.month = key; animateNext = true; render(); }
  function setCategory(cat) { view.category = cat; $('category-filter').value = cat; animateNext = true; render(); }

  // ---------------------------------------------------------------- dialogs --

  var expenseDialog = $('expense-dialog');
  var expenseForm = $('expense-form');
  var editingId = null;

  function fillCategorySelects() {
    $('f-category').innerHTML = L.CATEGORIES.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
    $('category-filter').innerHTML = '<option value="">All categories</option>' +
      L.CATEGORIES.map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  }

  function setError(input, errorEl, message) {
    $(errorEl).textContent = message || '';
    if (message) $(input).setAttribute('aria-invalid', 'true'); else $(input).removeAttribute('aria-invalid');
    if (message) $(input).setAttribute('aria-describedby', errorEl); else $(input).removeAttribute('aria-describedby');
  }

  function openExpense(expense) {
    editingId = expense ? expense.id : null;
    $('expense-title').textContent = expense ? 'Edit expense' : 'Add expense';
    $('expense-submit').textContent = expense ? 'Save changes' : 'Add expense';
    expenseForm.amount.value = expense ? (expense.amount / 100).toFixed(2) : '';
    var defaultDate = L.monthKey(today) === view.month ? today : view.month + '-01';
    expenseForm.date.value = expense ? expense.date : defaultDate;
    expenseForm.category.value = expense ? expense.category : (view.category || 'Food');
    expenseForm.note.value = expense ? expense.note : '';
    setError('f-amount', 'e-amount'); setError('f-date', 'e-date');
    expenseDialog.showModal();
    expenseForm.amount.focus();
  }

  expenseForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var amount = L.parseAmount(expenseForm.amount.value);
    var date = expenseForm.date.value;
    setError('f-amount', 'e-amount', amount === null ? 'Enter an amount above zero, like 250 or 99.50' : '');
    setError('f-date', 'e-date', L.isValidIsoDate(date) ? '' : 'Pick a date');
    if (amount === null) { expenseForm.amount.focus(); return; }
    if (!L.isValidIsoDate(date)) { expenseForm.date.focus(); return; }
    var record = { id: editingId || newId(), date: date, amount: amount, category: expenseForm.category.value, note: expenseForm.note.value.trim().slice(0, 120) };
    if (editingId) {
      data.expenses = data.expenses.map(function (e) { return e.id === editingId ? record : e; });
    } else {
      data.expenses.push(record);
    }
    save();
    expenseDialog.close();
    if (L.monthKey(date) !== view.month) view.month = L.monthKey(date);
    if (view.category && view.category !== record.category) view.category = '';
    $('category-filter').value = view.category;
    render();
    showToast(editingId ? 'Expense updated' : 'Added ' + fmt(amount, { cents: true }) + ' to ' + record.category, false);
  });

  var settingsDialog = $('settings-dialog');
  var settingsForm = $('settings-form');

  function openSettings() {
    settingsForm.budget.value = data.budget ? (data.budget / 100).toFixed(0) : '';
    settingsForm.currency.value = data.currency;
    setError('s-budget', 'e-budget');
    $('data-msg').textContent = '';
    settingsDialog.showModal();
  }

  settingsForm.addEventListener('submit', function (ev) {
    ev.preventDefault();
    var raw = settingsForm.budget.value.trim();
    var budget = raw === '' || raw === '0' ? 0 : L.parseAmount(raw);
    if (budget === null) { setError('s-budget', 'e-budget', 'Enter a number, or leave it empty for no budget'); settingsForm.budget.focus(); return; }
    data.budget = budget;
    data.currency = settingsForm.currency.value;
    fmtCache = {};
    save();
    settingsDialog.close();
    render();
  });

  document.querySelectorAll('[data-close]').forEach(function (b) {
    b.addEventListener('click', function () { b.closest('dialog').close(); });
  });
  [expenseDialog, settingsDialog].forEach(function (d) {
    d.addEventListener('click', function (ev) { if (ev.target === d) d.close(); });
  });

  // ------------------------------------------------------------------- data --

  $('export-csv').addEventListener('click', function () {
    var blob = new Blob([L.toCSV(data.expenses)], { type: 'text/csv' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'tally-expenses-' + today + '.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    $('data-msg').textContent = 'Exported ' + data.expenses.length + ' expenses.';
  });

  $('import-csv').addEventListener('change', function (ev) {
    var file = ev.target.files[0];
    ev.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) { $('data-msg').textContent = 'That file is over 5 MB.'; return; }
    file.text().then(function (txt) {
      var result = L.fromCSV(txt, newId);
      data.expenses = data.expenses.concat(result.expenses);
      save();
      render();
      var msg = 'Imported ' + result.expenses.length + ' expense' + (result.expenses.length === 1 ? '' : 's') + '.';
      if (result.errors.length) msg += '\nSkipped ' + result.errors.length + ':\n' + result.errors.slice(0, 5).join('\n') + (result.errors.length > 5 ? '\n…' : '');
      $('data-msg').textContent = msg;
    });
  });

  function loadSample() {
    var before = data.expenses.length;
    var sample = L.sampleExpenses(today, newId);
    data.expenses = data.expenses.concat(sample);
    if (!data.budget) data.budget = 5000000;
    save();
    view.month = L.monthKey(today);
    animateNext = true;
    render();
    showUndo('Loaded ' + sample.length + ' sample expenses', function () {
      data.expenses = data.expenses.slice(0, before);
      save();
      render();
    });
  }
  $('load-sample').addEventListener('click', function () { settingsDialog.close(); loadSample(); });
  $('empty-sample').addEventListener('click', loadSample);

  $('clear-all').addEventListener('click', function () {
    if (!data.expenses.length) { $('data-msg').textContent = 'There is nothing to delete.'; return; }
    if (!window.confirm('Delete all ' + data.expenses.length + ' expenses from this browser? Export a CSV first if you want a backup.')) return;
    var backup = data.expenses;
    data.expenses = [];
    save();
    settingsDialog.close();
    render();
    showUndo('Deleted all expenses', function () { data.expenses = backup; save(); render(); });
  });

  // ------------------------------------------------------------------ toast --

  var toastTimer;
  var undoFn = null;
  function showToast(message, withUndo) {
    $('toast-text').textContent = message;
    $('toast-undo').hidden = !withUndo;
    $('toast').hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { $('toast').hidden = true; undoFn = null; }, withUndo ? 6000 : 3000);
  }
  function showUndo(message, fn) { undoFn = fn; showToast(message, true); }
  $('toast-undo').addEventListener('click', function () {
    if (undoFn) undoFn();
    undoFn = null;
    $('toast').hidden = true;
  });

  // ----------------------------------------------------------------- events --

  $('prev-month').addEventListener('click', function () { setMonth(L.shiftMonth(view.month, -1)); });
  $('next-month').addEventListener('click', function () { setMonth(L.shiftMonth(view.month, 1)); });
  $('category-filter').addEventListener('change', function (ev) { setCategory(ev.target.value); });
  $('open-add').addEventListener('click', function () { openExpense(null); });
  $('empty-add').addEventListener('click', function () { openExpense(null); });
  $('open-settings').addEventListener('click', openSettings);

  $('tx-body').addEventListener('click', function (ev) {
    var editBtn = ev.target.closest('[data-edit]');
    var delBtn = ev.target.closest('[data-delete]');
    if (editBtn) {
      openExpense(data.expenses.find(function (e) { return e.id === editBtn.dataset.edit; }));
    } else if (delBtn) {
      var index = data.expenses.findIndex(function (e) { return e.id === delBtn.dataset.delete; });
      if (index < 0) return;
      var removed = data.expenses.splice(index, 1)[0];
      save();
      render();
      $('transactions').focus();
      showUndo('Deleted ' + fmt(removed.amount, { cents: true }) + (removed.note ? ' (' + removed.note + ')' : ''), function () {
        data.expenses.splice(index, 0, removed);
        save();
        render();
      });
    }
  });

  document.addEventListener('keydown', function (ev) {
    if (ev.key === 'n' && !ev.ctrlKey && !ev.metaKey && !ev.altKey && !document.querySelector('dialog[open]') &&
        !/^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement.tagName)) {
      ev.preventDefault();
      openExpense(null);
    }
  });

  // Keep "today" fresh if the tab stays open past midnight.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && L.isoDate(new Date()) !== today) { today = L.isoDate(new Date()); render(); }
  });

  var resizeTimer;
  new ResizeObserver(function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(render, 120);
  }).observe(document.querySelector('.charts'));

  window.addEventListener('storage', function (ev) {
    if (ev.key === STORE_KEY) { data = load(); fmtCache = {}; render(); }
  });

  // Demo link: index.html#sample fills an empty tracker with sample data.
  if (location.hash === '#sample' && !data.expenses.length) {
    data.expenses = L.sampleExpenses(today, newId);
    if (!data.budget) data.budget = 5000000;
    save();
  }

  fillCategorySelects();
  render();
  // Animate the meter only on later changes, never on first paint.
  requestAnimationFrame(function () { $('meter').classList.add('ready'); });
})();
