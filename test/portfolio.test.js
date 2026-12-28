import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { readDashboard } from '../src/dashboard.js';
import { readPortfolio } from '../src/portfolio.js';
import { investHome, loading, renderTimeout } from './fixtures.js';
import { comparePositions, reconcilePositions } from '../src/values.js';

const home = 'https://www.sarwa.co/home?initial=false';
const key = 'synthetic';
let browser, page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({ offline: true, serviceWorkers: 'block' });
  await page.route('**/*', route => route.fulfill({ contentType:'text/html', body:'<main></main>' }));
});
after(async () => browser?.close());

async function setup(markup = investHome) {
  await page.goto(home);
  await page.setContent(markup);
  return (await readDashboard(page, home, key, renderTimeout)).accounts[0];
}
test('Invest reads only current holdings, matching the approved portfolio, plus activity', async () => {
  const a = await setup(loading + investHome);
  assert.equal(await page.locator('#loading').count(), 0);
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

test('Invest selects the approved visible Home card even when balances are headings or risk is split', async () => {
  for (const replacement of [
    ['<div>$250.00</div><div>11.11%', '<h4>$250.00</h4><div>11.11%'],
    ['Risk 3/7','Risk <span>3</span> / <span>7</span>'],
    ['<h3>PRIVATE NAME</h3>', '<span>PRIVATE NAME</span>']
  ]) {
    await page.goto(home);
    await page.setContent(investHome.replace(...replacement));
    const a = (await readDashboard(page,home,key,renderTimeout)).accounts[0];
    await readPortfolio(page,a,key,'positions');
    assert.equal(reconcilePositions(a),true);
    assert.doesNotMatch(JSON.stringify(a),/PRIVATE|TEST|accountNumber/);
  }
});

test('a second copy of the same Invest card blocks selection even with different heading markup', async () => {
  const a = await setup();
  await page.locator('button').evaluate(el => {
    const copy = el.cloneNode(true);
    copy.querySelector('h3').outerHTML = '<span>PRIVATE NAME</span>';
    el.after(copy);
  });
  await assert.rejects(readPortfolio(page,a,key,'positions'),{message:'duplicate_account'});
  assert.equal(page.url(),home);
});

test('Invest skips a card with competing headings instead of selecting the first name', async () => {
  const account = await setup();
  await page.locator('h3').evaluate(title => {
    const second = document.createElement('h3');
    second.textContent = 'ANOTHER PORTFOLIO';
    title.after(second);
  });
  await assert.rejects(readPortfolio(page, account, key, 'positions'), { message:'inventory_changed' });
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

test('signed position differences retain exact display precision without converting currencies or editing balances', () => {
  const usd = amount => ({amount,currency:'USD'});
  const row = {balance:usd('9007199254740993.14'),cash:usd('-0.03'),
    positions:[{market_value:usd('9007199254740993.169997')}]};
  assert.deepEqual(comparePositions(row),{matched:true,difference:usd('0.000003')});
  row.cash = usd('1.00');
  assert.deepEqual(comparePositions(row),{matched:false,difference:usd('-1.029997')});
  assert.equal(row.balance.amount,'9007199254740993.14');
  for (const other of [{cash:null},{positions:null},{cash:{amount:'0',currency:'AED'}}]) {
    assert.deepEqual(comparePositions({...row,...other}),{matched:null,difference:null});
  }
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

test('Invest accepts the same dotted stock symbols in its panel and position parser',async()=>{
  const a=await setup(investHome.replace('XYZ','ABC.B'));
  await readPortfolio(page,a,key,'positions');
  assert.equal(a.positions?.[0].symbol,'ABC.B');
  assert.equal(reconcilePositions(a),true);
});

test('Invest verifies a ready positions panel without waiting on unrelated deferred scripts',async()=>{
  const tab=await browser.newPage({offline:true,serviceWorkers:'block'});
  try {
    await tab.route('**/*',route=>{
      if (route.request().url()===home) return route.fulfill({contentType:'text/html',
        body:investHome+'<script defer src="/delayed.js"></script>'});
      // Keep the synthetic deferred script pending until the tab closes.
    });
    await tab.goto(home,{waitUntil:'commit'});
    const a=(await readDashboard(tab,home,key,renderTimeout)).accounts[0];
    await readPortfolio(tab,a,key,'positions');
    assert.equal(reconcilePositions(a),true);
  } finally {await tab.close();}
});

test('Invest net deposits preserve the whole displayed amount without matching a prefix',async()=>{
  const a=await setup(investHome.replace('$225.00','$225.1234'));
  await readPortfolio(page,a,key,'details');
  assert.deepEqual(a.net_deposits,{amount:'225.1234',currency:'USD'});
});

test('Invest activity accepts a date split into visible month, day, comma and year',async()=>{
  const a=await setup(investHome.replace('Feb 3, 2026','<span>Feb</span><span>3</span><span>,</span><span>2026</span>'));
  await readPortfolio(page,a,key,'activity');
  assert.deepEqual(a.activity?.map(row=>row.date),['2026-02-03','2026-02-03']);
});
