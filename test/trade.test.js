import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { readTrade } from '../src/trade.js';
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
