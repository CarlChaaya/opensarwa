import assert from 'node:assert/strict';
import { test } from 'node:test';
import { investActivity, investPositions } from '../src/invest.js';

const usd = amount => ({ amount, currency: 'USD' });
const asset = ['XYZ', 'Developed Markets Stocks', '19.20%', 'Units 123.45', 'Market Value $1,234.56', 'Performance +3.45%'];
const cash = ['USD', 'Cash (in USD)', '1% | $65.28'];
const dividend = 'Dividends received $2.20';

test('Invest positions preserve precision and omit labels and trailing prose', () => {
  const second = ['ABC', 'US Bonds', '79.80%', 'Units 345', 'Market Value $5,129.33', 'Performance -1.45%'];
  const input = [...asset, ...second, ...cash, 'PRIVATE disclosure'];
  const expected = {
    cash: usd('65.28'),
    positions: [
      { symbol: 'XYZ', quantity: '123.45', market_value: usd('1234.56'), weight_percent: '19.20', performance_percent: '3.45' },
      { symbol: 'ABC', quantity: '345', market_value: usd('5129.33'), weight_percent: '79.80', performance_percent: '-1.45' }
    ]
  };
  assert.deepEqual(investPositions(input), expected);
  assert.deepEqual(investPositions(['Current positions', 'Current positions', ...input.join(' ').split(' ')]), expected);
  for (const label of ['US Stocks', 'Emerging Markets Stocks', 'Bitcoin', 'US Real Estate', 'Global Bonds']) {
    const split = ['XYZ', label, '100', '%', 'Units', '0.0020', 'Market', 'Value', '$', '1.00', 'Performance', '+', '0', '%',
      'USD', 'Cash', '(in USD)', '0%', '|', '$', '0.00'];
    assert.equal(investPositions(split).positions[0].quantity, '0.0020');
    assert.equal(investPositions(split).cash.amount, '0.00');
  }
});

test('unsupported, incomplete and ambiguous Invest positions stay unknown', () => {
  const holdings = [...asset, ...cash].join(' ');
  for (const tokens of [
    null, [], cash, asset, [...asset, ...asset, ...cash], [...asset, ...cash, ...cash], [...asset, ...cash, ...asset],
    [holdings.replace('USD Cash', 'AED Cash')], [holdings.replace('US', 'EUR')],
    [holdings.replace(asset[1], 'Unsupported')], [holdings.replace('19.20%', '101%')],
    [holdings.replace('1,234.56', '1,2.3')], [holdings.replace('123.45', 'unknown')],
    [holdings.replace('XYZ', 'PRIVATE-123')], [holdings.replace('Performance', 'Expected return')]
  ]) assert.equal(investPositions(tokens), null);
});

test('Invest activity groups each row by the preceding calendar date and flags both identical entries', () => {
  const result = investActivity(['Transactions', 'Transactions', 'Dec 2, 2026', 'Dividends received', '$2.20', 'Funds invested $5.50',
    dividend, 'Oct 14, 2025', 'Sarwa management fee -$1.25', 'Deposits received $500.00', dividend]);
  const entry = (date, kind, amount) => ({ date, kind, amount: usd(amount), status: 'unknown' });
  const first = { ...entry('2026-12-02', 'Dividend', '2.20'), indistinguishable: true };
  assert.deepEqual(result, [
    first, entry('2026-12-02', 'Funds invested', '5.50'), first,
    entry('2025-10-14', 'Management fee', '-1.25'),
    entry('2025-10-14', 'Deposit', '500.00'), entry('2025-10-14', 'Dividend', '2.20')
  ]);
  assert.deepEqual(investActivity(['Feb', '29', ',', '2024', 'Deposits', 'received', '$', '1,000.020']),
    [entry('2024-02-29', 'Deposit', '1000.020')]);
});

test('asset sales and rewards are recognized without discarding the other rows', () => {
  assert.deepEqual(investActivity(['Sep 9, 2025', 'Assets sold $1,234.50', dividend, 'Sep 8, 2025', 'Rewards/refunds received $5.00'])
    ?.map(row => [row.date,row.kind,row.amount.amount]),
  [['2025-09-09','Sell','1234.50'],['2025-09-09','Dividend','2.20'],['2025-09-08','Reward','5.00']]);
  assert.equal(investActivity(['Sep 9, 2025', 'Assets sold -$1.00']),null);
});

test('malformed dates, unmatched amounts and unknown events cannot inherit an earlier date', () => {
  const date = 'Dec 2, 2026';
  for (const tokens of [
    null, [], ['Transactions'], [date], [dividend], [date, dividend, date], [date, date, dividend],
    [date, dividend, 'Feb 29, 2025', dividend], [date, dividend, 'Fake 14, 2026', dividend],
    [date, dividend, 'Jan 44, 2025', dividend], [date, dividend, 'Pending $2.00'],
    [date, 'Dividends received -$2.20'], [date, 'Sarwa management fee $1.25'],
    [date, 'Deposits received $1,02.00'], [date, dividend, '$2.20'], [date, dividend, null]
  ]) assert.equal(investActivity(tokens), null);
});
