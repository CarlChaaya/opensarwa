import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { readActivity } from '../src/activity.js';
import { historyDates, loading, renderTimeout, tradeHistory } from './fixtures.js';

const address = 'https://www.sarwa.co/trade/transactions';
let browser, page;
const visits = [];
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await page.route('**/*', route => {
    visits.push(route.request().url());
    return route.fulfill({ contentType: 'text/html', body: '<main></main>' });
  });
  await page.goto(address);
});
after(async () => browser?.close());

const row = (...fields) => '<div>' + fields.map(f => '<div><span>' + f + '</span></div>').join('\n') + '</div>';
const header = row('Time', 'Activity   Type', 'Price', 'Amount', 'Total Cost/Credit');
const dividend = row('2/29/24 09:07', 'XYZ Dividend', '-', '-', '+$0.01');
const buy = row('11/4/26 19:15', 'Buy XYZ', '$23.10', '0.12 shares', '-$2.77');

async function read(body, heading = header) {
  await page.setContent('<main><button onclick="this.remove()">Download CSV</button><button>Filters</button>' +
    heading + '<div>' + body + '</div><a href="/next">Next</a></main>');
  return readActivity(page, renderTimeout);
}

test('reads only visible typed rows, preserving date order, decimal precision and signs without interaction', async () => {
  const result = await read(loading + '<div><svg></svg><div>A</div><div>B</div><div>C</div><div>D</div></div>' + dividend + buy +
    row('12/31/2025 00:00', 'Sell BRK.B', '$1,000.00', '1 share', '+$1,000.00') +
    row('01/10/2026 10:33', 'Cash deposit', '-', '-', '+$5,000.00') +
    row('03/14/2026 17:00', 'Interest', '-', '-', '+$0.0030') +
    row('03/14/2026 17:01', 'Reward', '-', '-', '+$2.50') +
    '<div hidden>' + dividend + '</div>' + row('10/21/2026 10:21', 'PRIVATE free text', '-', '-', '+$7.00'));
  assert.equal(await page.locator('#loading').count(), 0);
  assert.deepEqual(result[0], {
    date: '2024-02-29', time: '09:07', kind: 'Dividend', symbol: 'XYZ',
    amount: { amount: '0.01', currency: 'USD' }, status: 'unknown'
  });
  assert.deepEqual(result[1], {
    date: '2026-11-04', time: '19:15', kind: 'Buy', symbol: 'XYZ', quantity: '0.12',
    price: { amount: '23.10', currency: 'USD' }, amount: { amount: '-2.77', currency: 'USD' }, status: 'unknown'
  });
  assert.deepEqual(result.slice(2).map(r => [r.kind, r.amount.amount]),
    [['Sell', '1000.00'], ['Deposit', '5000.00'], ['Interest', '0.0030'], ['Reward', '2.50']]);
  assert.doesNotMatch(JSON.stringify(result), /PRIVATE|https?:|\/next/);
  assert.equal(await page.locator('button').count(), 2);
  assert.deepEqual(visits, [address]);
});

test('ambiguous or unverified activity stays unknown', async () => {
  for (const body of [
    '', dividend.replace('/24 ', '/25 '), dividend.replace('09:07', '24:07'),
    buy.replace('-$2.77', '+$2.77'), buy.replace('0.12 shares', 'invalid'), buy.replace('$23.10', '$2,3.10'),
    buy.replace('XYZ', 'PRIVATE-123'), buy.replace('0.12', '<span style="opacity:0">0.12</span>'),
    dividend.replace('+$0.01', 'AED 0.01')
  ]) assert.equal(await read(body), null);
  assert.equal(await read(dividend, header.replace('Price', 'Other')), null);
  assert.equal(await read(dividend, header + header), null);
});

test('challenges and any address other than the exact activity page block access', async () => {
  await assert.rejects(read(dividend + '<input autocomplete="one-time-code">'), { message: 'sign_in_required' });
  await assert.rejects(read(dividend + '<h2>Session expired</h2>'), { message: 'sign_in_required' });
  for (const url of [address + '?id=PRIVATE', address + '#trade', 'https://example.invalid/trade/transactions']) {
    await page.goto(url);
    await assert.rejects(readActivity(page, 350), { message: 'unverified_address' });
  }
  await page.goto('https://www.sarwa.co/login');
  await assert.rejects(readActivity(page, 350), { message: 'sign_in_required' });
});

test('recent activity can use a single-digit date, short year and nested text cells', async () => {
  await page.goto(address);
  const wrap = part => '<section>' + part.replaceAll('<div><span>', '<article><span>').replaceAll('</span></div>', '</span></article>').replace('<div>', '<div><span hidden>Ignore</span>') + '</section>';
  const rows = await read(wrap(buy.replace('11/4/26', '9/4/26')), wrap(header));
  assert.equal(rows[0].date, '2026-09-04');
});

test('two indistinguishable observations survive with an explicit warning on both rows', async () => {
  await page.goto(address);
  const result = await read(dividend + buy + dividend);
  assert.deepEqual(result.map(r => !!r.indistinguishable), [true, false, true]);
  assert.equal(result.length, 3);
});

test('trade rows rendered as buttons are read without opening an order', async () => {
  await page.goto(address);
  const tradeButton = buy.replace(/^<div>/, '<button onclick="this.remove()">').replace(/<\/div>$/, '</button>');
  await page.setContent('<main>' + header + dividend + tradeButton + '</main>');
  const rows = await readActivity(page, renderTimeout);
  assert.deepEqual(rows.map(r => r.kind), ['Dividend', 'Buy']);
  assert.equal(await page.locator('button').count(), 1);
});

test('reports skipped activity and repeated rows without guessing history', async () => {
  await page.goto(address);
  await page.setContent(header + dividend + dividend + row('2/29/24 10:30','PRIVATE', '-', '-', '+$8.00'));
  const report = await readActivity(page,renderTimeout,true);
  assert.equal(report.observed,3);
  assert.equal(report.unsupported,1);
  assert.equal(report.rows.length,2);
  assert.equal(report.rows[0].indistinguishable,true);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE/);
});

test('mixed Trade activity preserves verified rows and counts unsupported rows once', async () => {
  await page.goto(address);
  const malformed = [dividend.replace('/24 ', '/25 '),buy.replace('-$2.77','+$2.77'),
    buy.replace('0.12 shares','PRIVATE'),dividend.replace('+$0.01','AED 0.01'),
    dividend.replace('>-<','>$9<')];
  for (const invalid of malformed) {
    await page.setContent(header+'<section>'+buy+invalid+dividend+'</section>');
    const report=await readActivity(page,renderTimeout,true);
    assert.equal(report.observed,3);
    assert.equal(report.unsupported,1);
    assert.deepEqual(report.rows.map(r=>r.kind),['Buy','Dividend']);
    assert.doesNotMatch(JSON.stringify(report),/PRIVATE/);
  }
  // A five-row group is a container, not a sixth five-column transaction.
  await page.setContent(header+'<div>'+buy.repeat(5)+'</div>');
  const group=await readActivity(page,renderTimeout,true);
  assert.equal(group.observed,5);
  assert.equal(group.unsupported,0);
  assert.equal(group.rows.length,5);
  assert.ok(group.rows.every(item=>item.indistinguishable));
});

test('placeholder rows are not reported as unsupported while the real rows are still loading', async () => {
  const blank = row('-', '-', '-', '-', '-');
  await page.setContent('<main>' + header + '<div id="rows">' + blank + blank + '</div></main>');
  await page.evaluate(rows => setTimeout(() => { document.querySelector('#rows').innerHTML = rows; }, 700), dividend);
  const report = await readActivity(page, renderTimeout, true);
  assert.equal(report.rows?.length, 1);
  assert.equal(report.unsupported, 0);
});

test('a dividend taken back keeps its minus sign, while other credits must be positive', async () => {
  await page.goto(address);
  const rows = await read(dividend + dividend.replace('+$0.01','-$0.01'));
  assert.deepEqual(rows.map(r => r.amount.amount),['0.01','-0.01']);
  assert.equal(await read(row('01/10/2026 10:33','Cash deposit','-','-','-$5.00')),null);
});

async function history(options, since) {
  await page.goto(address);
  await page.setContent(tradeHistory(options));
  return readActivity(page,renderTimeout,true,{since});
}

test('older Trade activity loads page by page until the end note', async () => {
  const report = await history();
  assert.deepEqual(report.rows.map(r => r.date),historyDates);
  assert.deepEqual([report.observed,report.unsupported,report.complete],[120,0,true]);
  await page.setContent(tradeHistory());
  const recent = await readActivity(page,renderTimeout,true);
  assert.equal(recent.rows.length,25);
  assert.equal(recent.complete,undefined);
});

test('a start date stops older Trade activity early without missing a row in range', async () => {
  const since = historyDates[40], report = await history({},since);
  assert.deepEqual(report.rows.map(r => r.date).filter(date => date >= since),historyDates.slice(0,41));
  assert.ok(report.rows.length < 120);
  assert.equal(report.complete,true);
});

test('Trade history that stalls or lacks its end note is not complete', async () => {
  for (const options of [{stall:50},{ending:false}]) {
    const report = await history(options);
    assert.deepEqual(report.rows.map(r => r.date),historyDates.slice(0,report.rows.length));
    assert.equal(report.complete,false);
  }
});

test('Trade history is rejected if the page removes rows already read', async () => {
  const report = await history({drop:true});
  assert.deepEqual([report.rows,report.unsettled],[null,true]);
});
