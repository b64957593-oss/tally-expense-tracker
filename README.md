# Tally: expense tracker with charts

A private expense tracker that answers one question: **am I on pace for my budget this
month?** It runs entirely in the browser, with no build step, no dependencies and no
server. Your data stays in local storage.

![Tally with six months of sample data: spending so far, a pace chart against the budget line, spending by category and the last six months](docs/screenshot.png)

## What it does

- **Pace chart:** your running total for the month against a dashed budget-pace line (an
  even spend that lands exactly on budget). Above the line means you're spending faster
  than planned.
- **Headline numbers:** spent so far, budget left (with a per-day allowance for the rest of
  the month), daily average compared with last month, and a projected month-end total.
  Over-budget warnings carry an icon and words, never colour alone.
- **Where it went:** ranked category bars. Select one to filter the whole dashboard.
- **Last six months:** monthly totals against the budget line. Select a month to open it.
- **Transactions:** add, edit and delete expenses, with undo. Press `n` to add one quickly.
- **Your data:** CSV export and import (with per-row error messages), six months of
  sample data, and a currency choice (₹, $, €, £).

## Run it

Open `index.html` through any static server:

```bash
python -m http.server 5173     # then visit http://localhost:5173
# or: npx serve .
```

It also works as a GitHub Pages site. Turn on Pages for the repository's main branch and
it's live. Add `#sample` to the address (`index.html#sample`) to open an empty tracker
with six months of sample data, which works well as a demo link.

## Tests

```bash
npm test     # or: node --test "test/**/*.test.cjs"
```

The tests cover the pure logic in `src/lib.js`: date maths across month and year
boundaries, amount parsing, aggregation, budget projection, axis ticks, CSV round trips
(including quoting and spreadsheet-formula neutralising) and sample data.

## Design notes

- **Money is stored in integer minor units** (paise or cents), so totals never drift.
- **Charts are hand-built SVG.** Marks are thin with rounded data ends. There's one data
  colour, and inactive months and categories are greyed out instead of rainbow-coloured.
  Every colour was checked for contrast in light and dark mode.
- **Accessible charts:** every chart has a "Show data as a table" view, keyboard focus
  shows the same tooltip as hover, the pace chart can be stepped day by day with the arrow
  keys, and bars are buttons with descriptive labels.
- **Motion:** the pace line draws once when you change month or category, and not at all
  if you've asked your system for reduced motion.
- Light and dark themes follow your system setting.

## Files

```
index.html        page structure and dialogs
src/lib.js        pure functions: dates, money, aggregation, CSV (runs in browser and Node)
src/app.js        rendering, charts, interactions, storage
src/styles.css    theme tokens and layout
test/lib.test.cjs unit tests
```

## Author

Made by [b64957593-oss](https://github.com/b64957593-oss).
