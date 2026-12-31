import assert from 'node:assert/strict';
import { test } from 'node:test';
import { investActivity, investFills, investPositions } from '../src/invest.js';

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

test('a breakdown is accepted only if its date, total, count and prices all agree', () => {
  const row = { date:'2026-02-03',kind:'Funds invested',amount:{ amount:'960.00',currency:'USD' } };
  const page = 'Date: Feb 3, 2026 Total Amount $960.00 Bought 2 assets. Symbol shares Amount/Share Amount ' +
    'AAA 5.0000 $110.00 $550.00 BB.B 4 $102.50 $410.00';
  const usd = amount => ({ amount,currency:'USD' });
  assert.deepEqual(investFills(page,row),[{ symbol:'AAA',quantity:'5.0000',price:usd('110.00'),amount:usd('550.00') },
    { symbol:'BB.B',quantity:'4',price:usd('102.50'),amount:usd('410.00') }]);
  // Seen on 31 December 2026: one fund bought in two parts, and an odd singular.
  const parts = page.replace('BB.B','AAA');
  for (const text of [parts,parts.replace('2 assets','1 asset'),parts.replace('2 assets','1 1 asset')]) {
    assert.deepEqual(investFills(text,row).map(f => f.symbol),['AAA','AAA']);
  }
  const sold = page.replace('Bought','Sold');
  assert.equal(investFills(sold,{ ...row,kind:'Sell' }).length,2);
  const dividend = { date:'2026-02-03',kind:'Dividend',amount:usd('1,002.20'.replace(',','')) };
  assert.deepEqual(investFills('Date: Feb 3, 2026 Total Amount $1,002.20 Received 2 dividends. Symbol Amount AAA $1,000.00 BBB $2.20',dividend),
    [{ symbol:'AAA',amount:usd('1000.00') },{ symbol:'BBB',amount:usd('2.20') }]);
  for (const wrong of [page.replace('Feb 3','Feb 4'),page.replace('$960.00','$961.00'),page.replace('2 assets','3 assets'),
    page.replace('$550.00','$549.00'),page.replace('$110.00','$120.00'),sold,page + ' PRIVATE 1',page.replace('2 assets','1 2 assets'),
    page.replace('Amount/Share','Fee'),'',undefined]) assert.equal(investFills(wrong,row),null,wrong);
});
