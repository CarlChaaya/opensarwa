import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { dashboardURL, loginURL, readDashboard, waitForOverview } from '../src/dashboard.js';
import { account, section, dashboard, loading, renderTimeout } from './fixtures.js';

const address = new URL('/dashboard', loginURL).href;
const key = 'synthetic-test-only';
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

async function read(markup) {
  await page.setContent(markup);
  return readDashboard(page, address, key, renderTimeout);
}

test('two different rendered reads use stable private aliases, precise amounts, and no controls', async () => {
  const first = await read(dashboard().replace('<main>', '<main>' + loading));
  assert.equal(await page.locator('#loading').count(), 0);
  const next = await read(dashboard('USD 3,500.90'));
  assert.equal(first.status, 'partial');
  assert.equal(first.scope, 'visible_accounts_only');
  assert.deepEqual(first.inventory, { visible_count: 4, completeness: 'unverified' });
  assert.equal(first.accounts.length, 4);
  assert.equal(new Set(first.accounts.map(a => a.alias)).size, 4);
  assert.deepEqual(first.accounts.map(a => a.alias), next.accounts.map(a => a.alias));
  const [trade, save, , joint] = first.accounts;
  assert.deepEqual(trade.balance, { amount: '1200.01000', currency: 'USD' });
  assert.equal(next.accounts[0].balance.amount, '3500.90');
  assert.deepEqual(save.balance, { amount: '0', currency: 'AED' });
  assert.equal(save.ownership, 'Joint');
  assert.equal(joint.ownership, 'Corporate');
  assert.equal(trade.valuation_time, '2026-03-01');
  assert.ok(Date.parse(first.retrieved_at));
  assert.equal(trade.fees.amount, '0.00');
  assert.deepEqual(trade.positions, [{ symbol: 'TEST', quantity: '0.000123400', market_value: { amount: '1000.000', currency: 'USD' } }]);
  assert.equal(trade.activity[0].date, '2026-02-28T14:30:00Z');
  assert.equal(trade.activity[0].status, 'unknown');
  assert.equal(next.accounts[0].activity.length, 1);
  assert.equal(trade.coverage.activity, 'visible_rows_only');
  assert.equal(save.positions, null);
  assert.equal(save.coverage.positions, 'unknown');
  assert.equal(first.total, undefined);
  assert.doesNotMatch(JSON.stringify(first), /PRIVATE|unsafe|\/unverified|https?:/);
  assert.deepEqual(visits, [address]);
});

test('pending activity stays pending and indistinguishable duplicates make the table ambiguous', async () => {
  const markup = dashboard().replace('Dividend', 'Buy').replace('Reference', 'Status').replace('PRIVATE-Z', 'Pending');
  const [trade] = (await read(markup)).accounts;
  assert.equal(trade.activity[0].status, 'Pending');
  const duplicate = markup.replace(/<tr><td>Buy.*?<\/tr>/, '$&$&');
  const [ambiguous] = (await read(duplicate)).accounts;
  assert.equal(ambiguous.activity, null);
  assert.equal(ambiguous.coverage.activity, 'unknown');
  const scoped = await readDashboard(page, address, key, renderTimeout, 'activity');
  assert.deepEqual(scoped.accounts[0].activity.map(row => row.indistinguishable),[true,true]);
  assert.equal(scoped.accounts[0].positions,null);
});

test('different cash measures stay separate and malformed detail rows never become zero or empty', async () => {
  const markup = dashboard().replace('</dl>', [
    '<dt>Cash</dt><dd>USD 0.00</dd>',
    '<dt>Available to withdraw</dt><dd>USD 4.00</dd>',
    '<dt>Buying power</dt><dd>USD 8.00</dd>',
    '<dt>Invested value</dt><dd>USD 14.00</dd></dl>'
  ].join('')).replace('0.000123400', 'unavailable').replace('Dividend', 'Pending');
  const [trade] = (await read(markup)).accounts;
  assert.equal(trade.cash.amount, '0.00');
  assert.equal(trade.available_to_withdraw.amount, '4.00');
  assert.equal(trade.buying_power.amount, '8.00');
  assert.equal(trade.invested_value.amount, '14.00');
  assert.equal(trade.positions, null);
  assert.equal(trade.activity, null);
  assert.equal(trade.coverage.positions, 'unknown');
  assert.equal(trade.coverage.activity, 'unknown');
});

test('inventory tables require labeled columns and skip hidden rows, missing dates remain unknown', async () => {
  const data = await read(section(`<table>
    <tr><th>Product</th><th>Account ID</th><th>Balance</th><th>Currency</th><th>As of</th></tr>
    <tr hidden><td>Trade</td><td>PRIVATE-X</td><td>999</td><td>USD</td><td></td></tr>
    <tr><td>Classic</td><td>PRIVATE-Y</td><td>99.010</td><td>USD</td><td>2026-02-30</td></tr>
  </table>`));
  assert.equal(data.accounts.length, 1);
  assert.equal(data.accounts[0].product, 'Classic');
  assert.equal(data.accounts[0].ownership, 'unknown');
  assert.equal(data.accounts[0].valuation_time, null);
  assert.equal(data.accounts[0].fees, null);
  assert.equal(data.accounts[0].coverage.valuation_time, 'unknown');
});

test('mismatched, hidden or spanning columns cannot shift values into another field', async () => {
  const detail = dashboard().replace('<th>Quantity</th>', '<th colspan="2">Quantity</th>');
  assert.equal((await read(detail)).accounts[0].positions, null);
  const table = section(`<table>
    <tr><th>Product</th><th>Account ID</th><th hidden>Cash</th><th>Balance</th></tr>
    <tr><td>Trade</td><td>PRIVATE-Y</td><td>USD 50.00</td><td hidden>USD 500.00</td></tr>
  </table>`);
  await assert.rejects(read(table), { message: 'unverified_layout' });
});

test('unknown layout, auth challenge, pagination, identity errors and ambiguous balances fail closed', async () => {
  const one = account('Trade', 'PRIVATE-A', 'USD 4.00');
  for (const [markup, code] of [
    ['<main><h1>Portfolio</h1></main>', 'unverified_layout'],
    [section(one + '<input type=password>'), 'sign_in_required'],
    [section(one + '<input autocomplete=one-time-code>'), 'sign_in_required'],
    [section(one + '<input autocomplete="section-verification one-time-code">'), 'sign_in_required'],
    [section(one + '<button>Load more</button>'), 'incomplete_inventory'],
    [section(one + '<button aria-label="Next page">›</button>'), 'incomplete_inventory'],
    [section(one + '<button>Show more accounts</button>'), 'incomplete_inventory'],
    [section(one + one), 'duplicate_account'],
    [section(one.replace('Trade', 'UNKNOWN')), 'identity_unverified'],
    [section(one.replace('PRIVATE-A', '')), 'identity_unverified'],
    [section(one.replace('<dd>USD', '<dd hidden>USD')), 'balance_unverified'],
    [section(one.replace('USD 4.00</dd>', 'USD 4.00</dd><dd>USD 9.00</dd>')), 'incomplete_inventory'],
    [section(one.replace('USD 4.00', 'USD <span style="opacity:0">4.00</span>')), 'balance_unverified'],
    [section(one.replace('</dl>', '<dt>Currency</dt><dd>AED</dd></dl>')), 'balance_unverified'],
    [section(one.replace('</dl>', '<dt>Account value</dt><dd>USD 1.00</dd></dl>')), 'balance_unverified'],
    [section(one.replace('USD 4.00', 'USD 4,00')), 'balance_unverified'],
    [section(one.replace('USD 4.00', '$4.00')), 'balance_unverified'],
    [section(one).replace('My accounts', 'Accounts (2)'), 'unverified_layout']
  ]) await assert.rejects(read(markup), { message: code });
});

test('external, ambiguous, actionable and credential-bearing addresses fail before DOM inspection', async () => {
  for (const value of [
    'https://www.sarwa.co.example.invalid/dashboard', 'https://www.sarwa.co:444/dashboard',
    'https://someone@www.sarwa.co/dashboard', 'http://www.sarwa.co/dashboard',
    address + '?secret=PRIVATE', address + '#trade', address + '/orders', loginURL, 'not a URL'
  ]) assert.throws(() => dashboardURL(value), { message: 'unverified_address' });
  await page.goto('https://example.invalid/dashboard');
  await assert.rejects(readDashboard(page, address, key), { message: 'unverified_address' });
  await page.goto(loginURL);
  await assert.rejects(readDashboard(page, address, key), { message: 'sign_in_required' });
});


test('guided setup waits for a safe dashboard, without reading a sign-in page', async () => {
  await page.goto(loginURL);
  await assert.rejects(waitForOverview(page, 80), { name: 'TimeoutError' });
  await page.goto(address + '?code=PRIVATE');
  await assert.rejects(waitForOverview(page, 80), { name: 'TimeoutError' });
  const ready = waitForOverview(page, 3000);
  await page.goto(address);
  await ready;
  assert.equal(page.url(), address);
});

test('Home recognizes only the fixed initial flag and reconciles visible Invest and Trade', async () => {
  const home = new URL('/home?initial=false', loginURL).href;
  assert.equal(dashboardURL(home), home);
  for (const suffix of ['#', '&other=x', '&initial=false', '#token', '?']) {
    assert.throws(() => dashboardURL(home + suffix), { message: 'unverified_address' });
  }
  await page.goto(home);
  const markup = '<div><div>Overall balance</div><h2>$1,200.00</h2><div>Earnings</div><div>-$12.12</div><div>Returns</div><span>-1%</span></div>' +
    '<div>Invest Accounts</div><button>View all</button>' +
    '<div role="button"><h3>PRIVATE INVEST</h3><div>Risk 4/7</div><div>Account Balance Earnings</div><h3>$1,050.01</h3><div>-1.43%</div><div>-$15.00</div></div>' +
    '<div>Trade Account</div><button><h3>Sarwa Trade</h3><span>Account Balance</span><span>Earnings</span><h3>$149.99</h3><div>2.0%</div><div>$2.88</div></button>' +
    '<h4>Explore another product</h4><button>Earn with Sarwa Save Accounts</button>';
  const render = async body => {
    await page.setContent(body);
    return readDashboard(page, home, key, renderTimeout);
  };
  const data = await render(markup);
  assert.deepEqual(data.accounts.map(a => a.product), ['Invest','Trade']);
  assert.equal(data.accounts[0].risk_out_of_seven, 4);
  assert.equal(data.accounts[0].earnings.amount, '-15.00');
  assert.equal(data.accounts[1].return_percent, '2.0');
  assert.equal(data.inventory.home_balance_reconciled, true);
  assert.equal(data.inventory.home_earnings_reconciled, true);
  assert.doesNotMatch(JSON.stringify(data), /PRIVATE/);
  await page.setContent(markup.replace('-$12.12','-$12.13'));
  const checked = await readDashboard(page,home,key,renderTimeout,'details');
  assert.equal(checked.inventory.home_earnings_reconciled,false);
  assert.equal(checked.accounts[0].earnings,null);
  assert.equal(checked.accounts[0].coverage.earnings,'unknown');
  await assert.rejects(render(markup.replace('1,200.00', '1,200.01')), { message: 'incomplete_inventory' });
  await assert.rejects(render(markup.replace('Sarwa Trade','Unrelated')), { message: 'incomplete_inventory' });
  await assert.rejects(render(markup.replace('<h3>$149.99', '<h3 hidden>$149.99')), { message: 'unverified_layout' });
  await assert.rejects(render(markup + '<input type=password>'), { message: 'sign_in_required' });
});

test('Home waits for a settled session without reading a sign-in form', async () => {
  const home = new URL('/home?initial=false', loginURL).href;
  await page.goto(home);
  const ready = '<div><span>Overall balance</span><div>$30.00</div><span>Earnings</span><div>$1.00</div><div>Returns</div></div>' +
    '<button>Sarwa Trade Account Balance Earnings $30.00 3.45% $1.00</button>';
  await page.setContent('<h1>Sign in</h1><script>setTimeout(() => document.body.innerHTML = ' + JSON.stringify(ready) + ', 100)</script>');
  assert.equal((await readDashboard(page, home, key, renderTimeout)).accounts[0].product, 'Trade');
  await page.setContent('<h1>Sign in</h1><input type="password">');
  await assert.rejects(readDashboard(page,home,key,300), {message:'sign_in_required'});
});

test('a redirect to login interrupts Home polling without waiting for the page timeout', async()=>{
  const home=new URL('/home?initial=false',loginURL).href;
  await page.goto(home);
  let timedOut=false;
  const redirected={
    url:()=>page.url(),
    waitForURL:async()=>{throw Object.assign(new Error(),{name:'TimeoutError'});},
    waitForFunction:async(fn,args,opts)=>{
      // A same-document redirect can happen after the initial URL check.
      await page.evaluate(url=>history.replaceState(null,'',url),loginURL);
      try {return await page.waitForFunction(fn,args,{...opts,timeout:1500});}
      catch(error) {timedOut=error.name==='TimeoutError';throw error;}
    }
  };
  await assert.rejects(readDashboard(redirected,home,key),{message:'sign_in_required'});
  assert.equal(timedOut,false);
});

test('a saved session that passes through Login is given time to restore itself', async()=>{
  const home=new URL('/home?initial=false',loginURL).href;
  const body='<div><span>Overall balance</span><span>$10.00 Earnings $1.00 Returns</span></div>'+
    '<button>Sarwa Trade Account Balance Earnings $10.00 10% $1.00</button>';
  for (const before of [0,300]) {
    await page.goto(home);
    // The app routes to Login, renews the session, then returns by itself.
    await page.evaluate(({home,login,body,before})=>{
      const leave=()=>{
        history.replaceState(null,'',login);
        document.body.innerHTML='<h1>Sign in</h1><input type="password">';
        setTimeout(()=>{history.replaceState(null,'',home);document.body.innerHTML=body;},900);
      };
      if (before) setTimeout(leave,before);
      else leave();
    },{home,login:loginURL,body,before});
    assert.equal((await readDashboard(page,home,key)).accounts[0].product,'Trade');
  }
});

test('a slow Home restoration can finish without a new login or navigation', async () => {
  const home = new URL('/home?initial=false',loginURL).href;
  await page.goto(home);
  const before=visits.length;
  const body='<div><span>Overall balance</span><span>$10.00 Earnings $1.00 Returns</span></div>'+
    '<button>Sarwa Trade Account Balance Earnings $10.00 10% $1.00</button>';
  await page.setContent('<div role="progressbar"></div><script>setTimeout(()=>document.body.innerHTML='+
    JSON.stringify(body)+',900)</script>');
  // Compress the normal browser budget twentyfold while retaining real DOM polling.
  const slow={
    url:()=>page.url(),
    evaluate:(...args)=>page.evaluate(...args),
    waitForFunction:(fn,args,opts)=>page.waitForFunction(fn,args,{...opts,timeout:opts.timeout/20})
  };
  assert.equal((await readDashboard(slow,home,key)).accounts[0].product,'Trade');
  assert.equal(visits.length,before);
  await page.setContent('<main><div role="progressbar"></div></main>');
  await assert.rejects(readDashboard(page,home,key,400),{message:'timeout'});
});
