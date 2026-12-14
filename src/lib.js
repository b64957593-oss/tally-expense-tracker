/*
 * Tally: pure functions for money, dates, aggregation and CSV.
 * No DOM here, so the same file runs in the browser (window.TallyLib) and in Node tests.
 * Amounts are integers in minor units (paise / cents) to avoid float drift.
 */
(function (root) {
  'use strict';

  var CATEGORIES = ['Food', 'Transport', 'Housing', 'Bills', 'Shopping', 'Health', 'Entertainment', 'Other'];

  function pad(n) { return String(n).padStart(2, '0'); }

  /** 'YYYY-MM-DD' for a Date, using local time. */
  function isoDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  function monthKey(isoDay) { return isoDay.slice(0, 7); }

  function daysInMonth(key) {
    var parts = key.split('-').map(Number);
    return new Date(parts[0], parts[1], 0).getDate();
  }

  function shiftMonth(key, delta) {
    var parts = key.split('-').map(Number);
    var d = new Date(parts[0], parts[1] - 1 + delta, 1);
    return d.getFullYear() + '-' + pad(d.getMonth() + 1);
  }

  function isValidIsoDate(s) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
    var p = s.split('-').map(Number);
    var d = new Date(p[0], p[1] - 1, p[2]);
    return d.getFullYear() === p[0] && d.getMonth() === p[1] - 1 && d.getDate() === p[2];
  }

  /** Parse "1,234.50" / "₹ 99" / "12" into minor units; null if it isn't a positive amount. */
  function parseAmount(input) {
    var s = String(input).replace(/[\s,₹$€£]/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
    var parts = s.split('.');
    var minor = Number(parts[0]) * 100 + Number((parts[1] || '').padEnd(2, '0'));
    return minor > 0 && Number.isSafeInteger(minor) ? minor : null;
  }

  function sum(list) { return list.reduce(function (n, e) { return n + e.amount; }, 0); }

  function inMonth(expenses, key) {
    return expenses.filter(function (e) { return monthKey(e.date) === key; });
  }

  function inCategory(expenses, category) {
    return category ? expenses.filter(function (e) { return e.category === category; }) : expenses;
  }

  /** [{category, total, count}] for every category with spending, largest first. */
  function totalsByCategory(expenses) {
    var map = {};
    expenses.forEach(function (e) {
      var t = map[e.category] || (map[e.category] = { category: e.category, total: 0, count: 0 });
      t.total += e.amount;
      t.count += 1;
    });
    return Object.keys(map).map(function (k) { return map[k]; })
      .sort(function (a, b) { return b.total - a.total || a.category.localeCompare(b.category); });
  }

  /**
   * Running total for each day of the month. For the current month the series
   * stops at today (the future hasn't happened); for past months it runs to the end.
   */
  function cumulativeByDay(expenses, key, todayIso) {
    var days = daysInMonth(key);
    var lastDay = days;
    if (todayIso && monthKey(todayIso) === key) lastDay = Number(todayIso.slice(8, 10));
    if (todayIso && key > monthKey(todayIso)) lastDay = 0;
    var daily = new Array(days + 1).fill(0);
    inMonth(expenses, key).forEach(function (e) { daily[Number(e.date.slice(8, 10))] += e.amount; });
    var out = [];
    var running = 0;
    for (var d = 1; d <= lastDay; d++) {
      running += daily[d];
      out.push({ day: d, total: running, spent: daily[d] });
    }
    return out;
  }

  /** Totals for the `count` months ending at `endKey`, oldest first. */
  function monthlyTotals(expenses, endKey, count) {
    var out = [];
    for (var i = count - 1; i >= 0; i--) {
      var key = shiftMonth(endKey, -i);
      out.push({ key: key, total: sum(inMonth(expenses, key)) });
    }
    return out;
  }

  /** Headline numbers for a month. Projection uses the average daily spend so far. */
  function summarize(expenses, key, budget, todayIso) {
    var spent = sum(inMonth(expenses, key));
    var days = daysInMonth(key);
    var current = monthKey(todayIso) === key;
    var future = key > monthKey(todayIso);
    var elapsed = future ? 0 : current ? Number(todayIso.slice(8, 10)) : days;
    var projected = elapsed ? Math.round((spent / elapsed) * days) : 0;
    return {
      spent: spent,
      budget: budget,
      remaining: budget - spent,
      dailyAverage: elapsed ? Math.round(spent / elapsed) : 0,
      daysElapsed: elapsed,
      daysInMonth: days,
      isCurrentMonth: current,
      projected: projected,
      overBudget: budget > 0 && spent > budget,
      onPaceToExceed: budget > 0 && current && spent <= budget && projected > budget,
    };
  }

  /** Round axis ticks: 0 .. a "nice" max covering `max`, about `count` steps. */
  function niceTicks(max, count) {
    count = count || 4;
    if (!(max > 0)) return [0, 1];
    var raw = max / count;
    var mag = Math.pow(10, Math.floor(Math.log10(raw)));
    var step = [1, 2, 2.5, 5, 10].map(function (m) { return m * mag; })
      .find(function (s) { return s >= raw; });
    var ticks = [];
    for (var v = 0; v < max + step * 0.999; v += step) ticks.push(Math.round(v * 100) / 100);
    return ticks;
  }

  // ------------------------------------------------------------------ CSV --

  function csvCell(value) {
    var s = String(value);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // stop spreadsheets running cells as formulas
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(expenses) {
    var rows = [['date', 'amount', 'category', 'note']];
    expenses.slice().sort(function (a, b) { return a.date.localeCompare(b.date); }).forEach(function (e) {
      rows.push([e.date, (e.amount / 100).toFixed(2), e.category, e.note || '']);
    });
    return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n';
  }

  /** Split CSV text into rows of cells (RFC 4180 quoting). */
  function parseCSVRows(text) {
    var rows = [];
    var row = [];
    var cell = '';
    var quoted = false;
    for (var i = 0; i < text.length; i++) {
      var c = text[i];
      if (quoted) {
        if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; }
        else if (c === '"') quoted = false;
        else cell += c;
      } else if (c === '"' && cell === '') quoted = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += c;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return r.some(function (x) { return x.trim() !== ''; }); });
  }

  /** Parse an exported CSV back into expenses. Bad rows are reported, not fatal. */
  function fromCSV(text, makeId) {
    var rows = parseCSVRows(text.replace(/^﻿/, ''));
    var errors = [];
    var expenses = [];
    if (!rows.length) return { expenses: expenses, errors: ['The file is empty'] };
    var header = rows[0].map(function (h) { return h.trim().toLowerCase(); });
    var col = { date: header.indexOf('date'), amount: header.indexOf('amount'),
      category: header.indexOf('category'), note: header.indexOf('note') };
    if (col.date < 0 || col.amount < 0) {
      return { expenses: expenses, errors: ['The first row needs "date" and "amount" columns'] };
    }
    rows.slice(1).forEach(function (r, i) {
      var line = i + 2;
      var date = (r[col.date] || '').trim();
      var amount = parseAmount(r[col.amount] || '');
      var category = col.category >= 0 ? (r[col.category] || '').trim() : '';
      var match = CATEGORIES.find(function (c) { return c.toLowerCase() === category.toLowerCase(); });
      var note = col.note >= 0 ? (r[col.note] || '').replace(/^'(?=[=+\-@\t\r])/, '').trim() : '';
      if (!isValidIsoDate(date)) { errors.push('Row ' + line + ': date must look like 2026-03-31'); return; }
      if (amount === null) { errors.push('Row ' + line + ': amount must be a positive number'); return; }
      expenses.push({ id: makeId(), date: date, amount: amount, category: match || 'Other', note: note.slice(0, 120) });
    });
    return { expenses: expenses, errors: errors };
  }

  // ------------------------------------------------------------ sample data --

  /** Six months of plausible spending ending today, with a fixed seed so demos repeat. */
  function sampleExpenses(todayIso, makeId) {
    var seed = 7;
    function rand() { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }
    var today = new Date(Number(todayIso.slice(0, 4)), Number(todayIso.slice(5, 7)) - 1, Number(todayIso.slice(8, 10)));
    var out = [];
    var recurring = [[1, 'Housing', 1800000, 'Rent'], [5, 'Bills', 240000, 'Electricity'],
      [8, 'Bills', 99900, 'Phone and internet'], [12, 'Entertainment', 64900, 'Streaming']];
    var daily = [['Food', 0.8, 15000, 60000, ['Groceries', 'Lunch', 'Coffee', 'Dinner out', 'Vegetables']],
      ['Transport', 0.45, 6000, 35000, ['Metro', 'Cab', 'Fuel', 'Bus pass top-up']],
      ['Shopping', 0.12, 50000, 450000, ['Clothes', 'Headphones', 'Books', 'Kitchenware']],
      ['Health', 0.05, 30000, 250000, ['Pharmacy', 'Doctor visit', 'Gym']],
      ['Entertainment', 0.1, 20000, 150000, ['Movie', 'Concert', 'Game']],
      ['Other', 0.06, 10000, 120000, ['Gift', 'Haircut', 'Donation']]];
    for (var back = 180; back >= 0; back--) {
      var d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - back);
      var iso = isoDate(d);
      recurring.forEach(function (r) {
        if (d.getDate() === r[0]) out.push({ id: makeId(), date: iso, amount: r[2], category: r[1], note: r[3] });
      });
      daily.forEach(function (c) {
        if (rand() < c[1]) {
          var amount = Math.round((c[2] + rand() * (c[3] - c[2])) / 100) * 100;
          out.push({ id: makeId(), date: iso, amount: amount, category: c[0], note: c[4][Math.floor(rand() * c[4].length)] });
        }
      });
    }
    return out;
  }

  var api = {
    CATEGORIES: CATEGORIES, isoDate: isoDate, monthKey: monthKey, daysInMonth: daysInMonth,
    shiftMonth: shiftMonth, isValidIsoDate: isValidIsoDate, parseAmount: parseAmount, sum: sum,
    inMonth: inMonth, inCategory: inCategory, totalsByCategory: totalsByCategory,
    cumulativeByDay: cumulativeByDay, monthlyTotals: monthlyTotals, summarize: summarize,
    niceTicks: niceTicks, toCSV: toCSV, fromCSV: fromCSV, sampleExpenses: sampleExpenses,
  };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TallyLib = api;
})(this);
