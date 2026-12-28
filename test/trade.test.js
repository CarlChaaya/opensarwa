import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { readTrade, readCashBreakdown } from '../src/trade.js';
import { loading, renderTimeout } from './fixtures.js';

const address = 'https://www.sarwa.co/trade';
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

const usd = amount => ({ amount, currency: 'USD' });
const cashButton = '<button>Total Cash: <span>$1,234.00</span> USD</button>';
const heading = '<h2>Your Holdings</h2>' + cashButton +
  ['All Assets','Equities','Crypto','Options'].map(s => '<button>' + s + '</button>').join('') +
  '<div>Name</div><div>Current Price</div><div>Position</div><div>Returns</div><button>All</button><button>1D</button>';
const row = '<div role="button" aria-label="XYZ" onclick="this.remove()">' +
  '<span>XYZ</span><span>0.1234</span><span>$123.45</span><span>$15.23</span><span>-$1.23 (−7.47%)</span></div>';
const other = '<button aria-label="ABC">ABC\n$1,234.56\n12\n$102.88\n$20.05 (1.65%)</button>';
async function read(rows, header = heading, footer = '<h3>Start Trading</h3>') {
  await page.setContent('<main><button>PRIVATE</button>' + header + rows + footer + '<button>Buy</button></main>');
  return readTrade(page, renderTimeout);
}

test('reads only visible Trade holdings, checking rounded prices in either order without clicking', async () => {
  const result = await read(row + '<div hidden>' + row + '</div>' + other);
  assert.deepEqual(result, {
    cash: usd('1234.00'),
    positions: [
      { symbol: 'XYZ', quantity: '0.1234', market_value: usd('15.23'), current_price: usd('123.45') },
      { symbol: 'ABC', quantity: '12', market_value: usd('1234.56'), current_price: usd('102.88') }
    ]
  });
  assert.equal(await page.locator('[role=button]:visible').count(), 1);
  assert.deepEqual(visits, [address]);
  assert.equal((await read(row, heading.replace('1,234.00', '0.00'))).cash.amount, '0.00');
  assert.equal((await read(row, heading.replace('USD', 'AED'))).cash, null);
  assert.equal((await read(row, heading.replace(cashButton, cashButton + cashButton))).cash, null);
});

test('a busy Trade panel can take more than one poll to finish rendering', async () => {
  const result = await read(loading + row);
  assert.equal(await page.locator('#loading').count(), 0);
  assert.deepEqual(result.cash, usd('1234.00'));
  assert.deepEqual(result.positions?.map(p => p.symbol), ['XYZ']);
  assert.deepEqual(visits, [address]);
});

test('a Trade total above an explicit holdings heading must be unique and in the same main panel',async()=>{
  const label='<div><span>Portfolio value</span><h2>$1,249.23 USD</h2></div>';
  async function check(above,before='') {
    await page.setContent(before+'<main>'+above+heading+row+'<h3>Start Trading</h3></main>');
    return readTrade(page,renderTimeout,false,usd('1249.23'));
  }
  const view=await check(label);
  assert.deepEqual(view.tradeBalance,usd('1249.23'));
  assert.equal(view.positions.length,1);
  assert.equal((await check(label+label)).tradeBalance,undefined);
  assert.equal((await check('',label)).tradeBalance,undefined);
  assert.equal((await check('<aside>'+label+'</aside>')).tradeBalance,undefined);
  assert.equal((await check(label.replace('USD','AED'))).tradeBalance,undefined);
  assert.equal((await check(label+'<h3>Your Holdings</h3>')).tradeBalance,undefined);
  await page.setContent('<div role="main">'+label+heading+row+'<h3>Start Trading</h3></div>');
  assert.deepEqual((await readTrade(page,renderTimeout,false,usd('1249.23'))).tradeBalance,usd('1249.23'));
});

test('ambiguous, malformed or mismatched rows never produce guessed positions or free text', async () => {
  for (const markup of [
    row + row, row + '<button>Buy</button>', row.replace('XYZ</span>', 'PRIVATE TEXT</span>'),
    row.replace('0.1234', '0.1111'), row.replace('123.45', '123,45'),
    row.replace('0.1234', '<span style="opacity:0">0.1234</span>'),
    row.replace('$15.23', '$123.44').replace('0.1234', '1.0000'),
    row.replace('$15.23', '15.23'), row.replace('−7.47%', 'unknown')
  ]) assert.deepEqual(await read(markup), { cash: usd('1234.00'), positions: null });
  for (const header of [heading.replace('Name', 'Unknown'), heading.replace('Your Holdings', 'Other')]) {
    assert.deepEqual(await read(row, header), { cash: null, positions: null });
  }
  assert.deepEqual(await read(row, heading, ''), { cash: null, positions: null });
});

test('Trade blocks sign-in, challenges, off-site pages and all URL variations', async () => {
  await assert.rejects(read(row + '<input autocomplete="one-time-code">'), { message: 'sign_in_required' });
  await assert.rejects(read(row + '<h2>Session expired</h2>'), { message: 'sign_in_required' });
  for (const url of [address + '?token=PRIVATE', address + '#other', address + '/transactions', 'https://example.invalid/trade']) {
    await page.goto(url);
    await assert.rejects(readTrade(page, 350), { message: 'unverified_address' });
  }
  await page.goto('https://www.sarwa.co/login?next=PRIVATE');
  await assert.rejects(readTrade(page, 350), { message: 'sign_in_required' });
});

test('labeled panel ends before featured market tickers, USD can be a suffix alone', async () => {
  await page.goto(address);
  const start = '<div aria-label="Your Holdings">' +
    heading.replace('<h2>Your Holdings</h2>', '').replace('$1,234.00', '1,234.00').replace('Name', 'name').replace('All Assets', 'all assets');
  const end = '</div><span>The page you are viewing is in relation to services provided by the broker.</span>' +
    '<div>Featured Lists</div>' + other;
  const data = await read(row, start, end);
  assert.deepEqual(data.cash, usd('1234.00'));
  assert.deepEqual(data.positions.map(item => item.symbol), ['XYZ']);
});

test('cash-only Trade reads accept a single visible cash label when the holdings columns have changed',async()=>{
  await page.goto(address);
  await page.setContent('<main><section aria-label="Your Holdings">'+cashButton+'<p>Equity prices</p></section></main>');
  assert.deepEqual(await readTrade(page,650,true),{cash:usd('1234.00')});
  await page.setContent('<main><section aria-label="Your Holdings">'+cashButton+cashButton+'</section></main>');
  assert.equal((await readTrade(page,450,true)).cash,null);
});

test('cash breakdown scopes a labeled panel independently of its heading and rechecks cash',async()=>{
  await page.goto(address+'/cash-breakdown');
  const panel='<h2>Cash Breakdown</h2><div>Equities buying power $900.00</div>'+
    '<section aria-label="Cash Breakdown"><div>Total cash</div><h2>$1,234.00</h2>'+
    '<h3>Cash balances</h3><div>Cash available to withdraw</div><div>$50.00</div>'+
    '<div>Equities <span>buying power</span></div><div>$ <span>90.00</span></div>'+
    '<div>Funds held against orders</div><div>$0.00</div>'+
    '<div>Crypto buying power</div><div>$80.00</div></section>';
  await page.setContent(panel);
  const result=await readCashBreakdown(page,usd('1234'));
  assert.deepEqual(result,{cash:usd('1234.00'),available_to_withdraw:usd('50.00'),
    equities_buying_power:usd('90.00'),held_for_orders:usd('0.00'),crypto_buying_power:usd('80.00')});
  await assert.rejects(readCashBreakdown(page,usd('1233.99')),{message:'cash_changed'});
  await page.setContent(panel.replace('Crypto buying power','Equities buying power'));
  assert.equal((await readCashBreakdown(page,usd('1234'))).equities_buying_power,null);
});

test('cash breakdown accepts a named dialog and visible button rows but never combines it with background content',async()=>{
  await page.goto(address+'/cash-breakdown');
  await page.setContent('<div>Cash available to withdraw $777.00</div><div role="dialog" aria-label="Cash Breakdown">'+
    '<div>Total Cash</div><h2>USD 100.00</h2><button>Cash Balances</button>'+
    '<div role="button">Cash available to withdraw <span>$10.00</span></div>'+
    '<div>Equities buying power</div><div>$90.00</div>'+
    '<div>Funds held against orders</div><div>$0.00</div>'+
    '<div>Crypto buying power</div><div>$8.00</div></div>');
  const result=await readCashBreakdown(page,usd('100'));
  assert.deepEqual(result.cash,usd('100.00'));
  assert.deepEqual(result.available_to_withdraw,usd('10.00'));
  assert.deepEqual(result.held_for_orders,usd('0.00'));
});
