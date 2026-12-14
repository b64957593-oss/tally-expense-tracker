const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const L = require('../src/lib.js');

let n = 0;
const id = () => `id${++n}`;
const e = (date, rupees, category = 'Food', note = '') => ({ id: id(), date, amount: rupees * 100, category, note });

describe('dates', () => {
  it('knows month lengths, including leap years', () => {
    assert.equal(L.daysInMonth('2026-02'), 28);
    assert.equal(L.daysInMonth('2028-02'), 29);
    assert.equal(L.daysInMonth('2026-12'), 31);
  });

  it('shifts months across year boundaries', () => {
    assert.equal(L.shiftMonth('2026-01', -1), '2025-12');
    assert.equal(L.shiftMonth('2026-12', 1), '2027-01');
    assert.equal(L.shiftMonth('2026-03', -14), '2025-01');
  });

  it('validates calendar dates', () => {
    assert.ok(L.isValidIsoDate('2026-02-28'));
    assert.ok(!L.isValidIsoDate('2026-02-30'));
    assert.ok(!L.isValidIsoDate('26-2-3'));
  });
});

describe('parseAmount', () => {
  it('reads amounts into minor units', () => {
    assert.equal(L.parseAmount('12'), 1200);
    assert.equal(L.parseAmount('1,234.5'), 123450);
    assert.equal(L.parseAmount('₹ 99.99'), 9999);
  });

  it('rejects zero, negatives, extra decimals and junk', () => {
    for (const bad of ['0', '-5', '1.234', 'abc', '', '1e5']) assert.equal(L.parseAmount(bad), null, bad);
  });
});

describe('aggregation', () => {
  const data = [
    e('2026-11-03', 500, 'Food'), e('2026-11-03', 200, 'Transport'), e('2026-11-20', 300, 'Food'),
    e('2026-12-01', 1000, 'Housing'), e('2026-12-02', 50, 'Food'), e('2026-12-10', 150, 'Food'),
  ];

  it('totals by category, largest first', () => {
    assert.deepEqual(L.totalsByCategory(L.inMonth(data, '2026-11')).map((t) => [t.category, t.total, t.count]),
      [['Food', 80000, 2], ['Transport', 20000, 1]]);
  });

  it('builds a running total that stops at today in the current month', () => {
    const series = L.cumulativeByDay(data, '2026-12', '2026-12-05');
    assert.equal(series.length, 5);
    assert.deepEqual(series.map((p) => p.total / 100), [1000, 1050, 1050, 1050, 1050]);
    assert.equal(L.cumulativeByDay(data, '2026-11', '2026-12-05').length, 30);
    assert.equal(L.cumulativeByDay(data, '2027-01', '2026-12-05').length, 0);
  });

  it('totals the last N months, including empty ones', () => {
    assert.deepEqual(L.monthlyTotals(data, '2026-12', 3).map((m) => [m.key, m.total / 100]),
      [['2026-10', 0], ['2026-11', 1000], ['2026-12', 1200]]);
  });

  it('summarizes a month against its budget and projects month-end spend', () => {
    const s = L.summarize(data, '2026-12', 300000, '2026-12-10');
    assert.equal(s.spent, 120000);
    assert.equal(s.remaining, 180000);
    assert.equal(s.dailyAverage, 12000);
    assert.equal(s.projected, 372000);
    assert.equal(s.onPaceToExceed, true);
    assert.equal(s.overBudget, false);
    const past = L.summarize(data, '2026-11', 50000, '2026-12-10');
    assert.equal(past.overBudget, true);
    assert.equal(past.daysElapsed, 30);
  });
});

describe('niceTicks', () => {
  it('produces round steps that cover the maximum', () => {
    assert.deepEqual(L.niceTicks(42000, 4), [0, 20000, 40000, 60000]);
    assert.deepEqual(L.niceTicks(38000, 4), [0, 10000, 20000, 30000, 40000]);
    assert.deepEqual(L.niceTicks(9, 4), [0, 2.5, 5, 7.5, 10]);
    assert.deepEqual(L.niceTicks(0), [0, 1]);
  });
});

describe('CSV', () => {
  it('round-trips expenses, including quotes and commas in notes', () => {
    const original = [e('2026-12-01', 12.5, 'Food', 'Lunch, "the good place"'), e('2026-11-30', 99, 'Bills', 'Phone')];
    const back = L.fromCSV(L.toCSV(original), id);
    assert.deepEqual(back.errors, []);
    assert.deepEqual(back.expenses.map((x) => [x.date, x.amount, x.category, x.note]),
      [['2026-11-30', 9900, 'Bills', 'Phone'], ['2026-12-01', 1250, 'Food', 'Lunch, "the good place"']]);
  });

  it('neutralizes spreadsheet formulas on export and restores them on import', () => {
    const csv = L.toCSV([e('2026-12-01', 1, 'Food', '=HYPERLINK("x")')]);
    assert.match(csv, /'=HYPERLINK/);
    assert.equal(L.fromCSV(csv, id).expenses[0].note, '=HYPERLINK("x")');
  });

  it('reports bad rows and keeps the good ones', () => {
    const csv = 'Date,Amount,Category\n2026-12-01,10,food\n2026-13-01,5,Food\n2026-12-02,-3,Food\n2026-12-03,7,Mystery\n';
    const r = L.fromCSV(csv, id);
    assert.equal(r.expenses.length, 2);
    assert.equal(r.expenses[0].category, 'Food');
    assert.equal(r.expenses[1].category, 'Other');
    assert.equal(r.errors.length, 2);
  });

  it('needs date and amount columns', () => {
    assert.match(L.fromCSV('foo,bar\n1,2', id).errors[0], /date/);
  });
});

describe('sample data', () => {
  it('is deterministic and covers six months', () => {
    const a = L.sampleExpenses('2026-12-14', id);
    const b = L.sampleExpenses('2026-12-14', id);
    assert.deepEqual(a.map((x) => x.amount), b.map((x) => x.amount));
    const months = new Set(a.map((x) => L.monthKey(x.date)));
    assert.ok(months.size >= 6);
    assert.ok(a.every((x) => L.CATEGORIES.includes(x.category) && x.amount > 0));
  });
});
