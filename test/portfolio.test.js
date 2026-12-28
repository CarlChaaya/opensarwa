import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { readDashboard } from '../src/dashboard.js';
import { readPortfolio } from '../src/portfolio.js';
import { reconcilePositions } from '../src/values.js';

const home = 'https://www.sarwa.co/home?initial=false';
const key = 'synthetic';
let browser, page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:'<main></main>' }));
});
after(async () => browser?.close());

const overview = '<div><div>Overall balance</div><div>$250.00</div><div>Earnings</div><span>$25.00</span><div>Returns</div></div>' +
 '<button onclick="detail()"><h3>PRIVATE NAME</h3><div>Risk 3/7</div><div>Account Balance Earnings</div><div>$250.00</div><div>11.11%</div><div>$25.00</div></button>';
const markup = overview + '<script>' + [
  'function detail(){history.pushState({}, "", "/home/invest/account-detail?accountNumber=TEST");document.body.innerHTML=' +
  JSON.stringify('<section><div>Account Stats</div><div>Net Deposits</div><div>$225.00</div>' +
  '<div>Portfolio Details</div><button onclick="details()">View details</button>' +
  '<button aria-label="transactions" role="tab" onclick="transactions()">Transactions</button></section>') + '}',
  'function details(){history.pushState({}, "", "/home/invest/portfolio-detail?accountNumber=TEST");document.body.innerHTML='+
  JSON.stringify('<button onclick="detail()">Go Back</button><button role="tab" aria-label="current_positions" onclick="current()">Current positions</button><div id="panel">Target portfolio 50%</div>') + '}',
  'function current(){document.getElementById("panel").innerHTML='+
  JSON.stringify('<div>XYZ</div><div>US Bonds</div><div>90%</div><div>Units 3.40</div><div>Market Value $225.00</div><div>Performance +2%</div>' +
  '<div>USD</div><div>Cash (in USD)</div><div>10% | $25.00</div>') + '}',
  'function transactions(){document.body.innerHTML=' +
  JSON.stringify('<div>Transactions</div><div>Feb 3, 2026</div><button>Dividends received $1.20</button>') +
  ';setTimeout(()=>document.body.innerHTML += "<button>Deposits received $50.00</button>",150)}'
].join('\n') + '</script>';

async function setup() {
  await page.goto(home);
  await page.setContent(markup);
  return (await readDashboard(page, home, key, 500)).accounts[0];
}
test('Invest reads only current holdings, matching the approved portfolio, plus activity', async () => {
  const a = await setup();
  await readPortfolio(page, a, key);
  assert.equal(a.positions[0].symbol, 'XYZ');
  assert.equal(a.cash.amount, '25.00');
  assert.equal(a.net_deposits.amount, '225.00');
  assert.equal(a.activity[0].date, '2026-02-03');
  assert.equal(a.activity.length, 2);
  assert.equal(reconcilePositions(a), true);
  assert.equal(reconcilePositions({...a, cash:null}), null);
  a.balance.amount = '400.00';
  assert.equal(reconcilePositions(a), false);
  assert.doesNotMatch(JSON.stringify(a), /PRIVATE|TEST|accountNumber|https?:/);
});

test('a renamed Invest account cannot be opened', async () => {
  const a = await setup();
  await page.locator('h3').evaluate(el => el.textContent = 'DIFFERENT');
  await assert.rejects(readPortfolio(page, a, key), { message: 'inventory_changed' });
  assert.equal(page.url(), home);
});

test('detailed position checks handle precision and currency without conversion', () => {
  const a = {balance:{amount:'0.02999',currency:'AED'},cash:{amount:'0.01',currency:'AED'},
    positions:[{market_value:{amount:'0.01999',currency:'AED'}}]};
  assert.equal(reconcilePositions(a,true),true);
  a.balance.amount = '0.04999';
  assert.equal(reconcilePositions(a,true),false);
  a.cash.currency = 'USD';
  assert.equal(reconcilePositions(a,true),null);
});

test('Invest only opens panels required by the selected operation', async () => {
  for (const scope of ['details','positions','activity']) {
    const account = await setup();
    await page.evaluate(() => {
      window.clicks = [];
      document.addEventListener('click',e => window.clicks.push(e.target.closest('button')?.getAttribute('aria-label')));
    });
    await readPortfolio(page, account, key, scope);
    const clicks = await page.evaluate(() => window.clicks);
    assert.equal(clicks.includes('current_positions'),scope === 'positions');
    assert.equal(clicks.includes('transactions'),scope === 'activity');
    assert.equal(!!account.activity,scope === 'activity');
    assert.equal(!!account.positions,scope === 'positions');
  }
});
