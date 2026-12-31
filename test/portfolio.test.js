import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { readDashboard } from '../src/dashboard.js';
import { readPortfolio } from '../src/portfolio.js';
import { historyDates, investHistory, investHome, loading, renderTimeout } from './fixtures.js';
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
      document.addEventListener('click',e => window.clicks.push(e.target.closest('button,[role=tab]')?.getAttribute('aria-label')));
    });
    await readPortfolio(page, account, key, scope);
    const clicks = await page.evaluate(() => window.clicks);
    assert.equal(clicks.includes('Current positions'),scope === 'positions');
    assert.equal(clicks.includes('Transactions'),scope === 'activity');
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

const issue = (section,stage,reason) => ({section,stage,reason});
// Failures wait for real timeouts. Check a few variants at a time.
async function variants(cases, work) {
  const queue = [...cases];
  await Promise.all(Array.from({length:3},async () => {
    while (queue.length) {
      const next = queue.shift(), tab = await browser.newPage({ offline:true, serviceWorkers:'block' });
      try {
        await tab.route('**/*',route => route.fulfill({ contentType:'text/html', body:'<main></main>' }));
        await work(next,async markup => {
          await tab.goto(home);
          await tab.setContent(markup);
          return (await readDashboard(tab,home,key,renderTimeout)).accounts[0];
        },tab);
      } finally { await tab.close(); }
    }
  }));
}
const both = a => [!!a.positions,!!a.cash,!!a.activity];

test('Invest tabs open under both names Sarwa has used, but not under a similar name', async () => {
  for (const [positions,activity] of [['Current positions','Transactions'],['current_positions','transactions']]) {
    const a = await setup(investHome.replace('aria-label=\\"Current positions','aria-label=\\"'+positions)
      .replace('aria-label=\\"Transactions','aria-label=\\"'+activity));
    assert.deepEqual(await readPortfolio(page,a,key,'verify'),[]);
    assert.deepEqual(both(a),[true,true,true]);
    assert.equal(comparePositions(a).matched,true);
  }
  const a = await setup(investHome.replace('aria-label=\\"Current positions','aria-label=\\"Current positions history'));
  assert.deepEqual(await readPortfolio(page,a,key,'positions'),[issue('positions','holdings_tab','control_missing')]);
  assert.deepEqual(both(a),[false,false,false]);
});

test('unreadable holdings leave activity intact and name the step that failed', async () => {
  await variants([
    ['View details','View portfolio','open_holdings','control_missing'],
    ['>View details</button>','>View details</button><button>View details</button>','open_holdings','control_ambiguous'],
    ['onclick=\\"details()\\"','','open_holdings','navigation_timeout'],
    ['onclick=\\"details()\\"','disabled','open_holdings','click_timeout'],
    ['aria-label=\\"Current positions\\"','aria-label=\\"Holdings\\"','holdings_tab','control_missing'],
    ['onclick=\\"current()\\"','','holdings_rows','panel_timeout'],
    ['<div>US Bonds</div>','<div>PRIVATE category</div>','holdings_rows','rows_rejected']
  ],async ([from,to,stage,reason],setup,page) => {
    assert.ok(investHome.includes(from),from);
    const a = await setup(investHome.replace(from,to)), messages = [];
    assert.deepEqual(await readPortfolio(page,a,key,'verify',undefined,m => messages.push(m)),[issue('positions',stage,reason)]);
    assert.deepEqual(both(a),[false,false,true],stage);
    assert.equal(comparePositions(a).matched,null);
    assert.ok(messages.some(m => m.includes(stage)));
    assert.doesNotMatch(messages.join(' '),/PRIVATE|TEST|https?:|accountNumber/);
  });
});

test('unreadable activity leaves reconciled holdings intact and is never reported as empty', async () => {
  await variants([
    ['aria-label=\\"Transactions\\"','aria-label=\\"History\\"','activity_tab','control_missing'],
    ['onclick=\\"transactions()\\"','','activity_rows','panel_timeout'],
    ['Dividends received','PRIVATE event','activity_rows','rows_rejected'],
    ['setTimeout(()=>el.insert','setInterval(()=>el.insert','activity_rows','panel_unsettled']
  ].flatMap(v => ['verify','activity'].map(scope => [...v,scope])),async ([from,to,stage,reason,scope],setup,page) => {
    assert.ok(investHome.includes(from),from);
    const a = await setup(investHome.replace(from,to));
    assert.deepEqual(await readPortfolio(page,a,key,scope),[issue('activity',stage,reason)]);
    assert.deepEqual(both(a),[scope==='verify',scope==='verify',false],stage);
    if (scope==='verify') assert.equal(comparePositions(a).matched,true);
  });
});

test('a missing way back reopens the verified account from Home, or reports it without losing holdings', async () => {
  const markup = investHome.replace('onclick=\\"leave()\\"></button><div role','></button><div role');
  assert.notEqual(markup,investHome);
  let a = await setup(markup);
  assert.deepEqual(await readPortfolio(page,a,key,'verify'),[issue('activity','return_to_account','navigation_timeout')]);
  assert.deepEqual(both(a),[true,true,false]);
  a = await setup(markup);
  const reload = async content => { await page.goto(home); await page.setContent(content); };
  assert.deepEqual(await readPortfolio(page,a,key,'verify',undefined,undefined,() => reload(markup)),[]);
  assert.deepEqual(both(a),[true,true,true]);
  // A different account behind the same card is an identity failure, not a missing section.
  a = await setup(markup);
  await assert.rejects(readPortfolio(page,a,key,'verify',undefined,undefined,
    () => reload(markup.replace('accountNumber=TEST','accountNumber=OTHER'))),{message:'inventory_changed'});
  a = await setup(markup);
  await assert.rejects(readPortfolio(page,a,key,'verify',undefined,undefined,
    () => reload(markup.replace('PRIVATE NAME','DIFFERENT'))),{message:'inventory_changed'});
  // Going back somewhere unexpected stops the read instead of starting over.
  a = await setup(investHome.replace('.remove();history.pushState({}, "", "/home/invest/account-detail','.remove();history.pushState({}, "", "/trade'));
  await assert.rejects(readPortfolio(page,a,key,'verify',undefined,undefined,() => assert.fail('reopened')),{message:'unverified_address'});
});

test('missing account statistics do not prevent holdings and activity', async () => {
  const a = await setup(investHome.replace('Net Deposits','Total Added'));
  assert.deepEqual(await readPortfolio(page,a,key,'verify'),[issue('account','account_details','panel_timeout')]);
  assert.equal(a.net_deposits,null);
  assert.deepEqual(both(a),[true,true,true]);
});

test('an unapproved address or a sign-in page still stops the whole Invest read', async () => {
  let a = await setup(investHome.replace('"/home/invest/portfolio-detail"','"/home/transfer"'));
  await assert.rejects(readPortfolio(page,a,key,'verify'),{message:'unverified_address'});
  a = await setup(investHome.replace('"/home/invest/portfolio-detail"','"/login"'));
  await assert.rejects(readPortfolio(page,a,key,'verify'),{message:'sign_in_required'});
  a = await setup(investHome.replace('<div>Last updated','<input type=password><div>Last updated'));
  await assert.rejects(readPortfolio(page,a,key,'verify'),{message:'sign_in_required'});
});

test('holdings that differ from the balance are a mismatch, separate from missing evidence', async () => {
  const a = await setup(investHome.replace('Market Value $225.00','Market Value $200.00'));
  assert.deepEqual(await readPortfolio(page,a,key,'positions'),[]);
  assert.deepEqual(comparePositions(a),{matched:false,difference:{amount:'25.00',currency:'USD'}});
});

const expected = historyDates.flatMap((date,i) => Array(i%3 ? 1 : 2).fill([date,(i%4+1)+'.20']));
const seen = a => a.activity.map(row => [row.date,row.amount.amount]);

test('older Invest activity is joined without losing or repeating a row', async () => {
  for (const options of [{},{more:true}]) {
    const a = await setup(investHistory(options));
    assert.deepEqual(await readPortfolio(page,a,key,'activity',undefined,undefined,undefined,{}),[]);
    assert.deepEqual(seen(a),expected);
    assert.equal(a.activityComplete,true);
  }
});

test('without the history option only the first Invest view is read', async () => {
  const a = await setup(investHistory());
  await readPortfolio(page,a,key,'activity');
  assert.ok(a.activity.length < 40);
  assert.equal(a.activityComplete,undefined);
});

test('a start date stops the history read once every row in range is known', async () => {
  const a = await setup(investHistory()), since = historyDates[50];
  await readPortfolio(page,a,key,'activity',undefined,undefined,undefined,{since});
  const rows = seen(a);
  assert.deepEqual(rows.filter(([date]) => date >= since),expected.filter(([date]) => date >= since));
  assert.ok(rows.length < expected.length);
  assert.equal(a.activityComplete,true);
});

test('history that stops early is never reported as complete', async () => {
  for (const options of [{ending:false},{ending:false,stall:60},{more:'broken'}]) {
    const a = await setup(investHistory(options));
    assert.deepEqual(await readPortfolio(page,a,key,'activity',undefined,undefined,undefined,{}),[]);
    assert.deepEqual(seen(a),expected.slice(0,a.activity.length));
    assert.equal(a.activityComplete,false);
  }
});

test('history pieces that contradict each other are rejected', async () => {
  const a = await setup(investHistory({mutate:true}));
  assert.deepEqual(await readPortfolio(page,a,key,'activity',undefined,undefined,undefined,{}),
    [issue('activity','activity_rows','panel_unsettled')]);
  assert.equal(a.activity,null);
});

const opened = (a, rows) => readPortfolio(page,a,key,'activity',undefined,undefined,undefined,{},{ limit:1000,...rows });
const read = a => a.activity.filter(row => row.fills).map(row => row.date);

test('purchases, sales and dividends open one by one across a long list, newest first', async () => {
  for (const fills of [true,'late']) {
    const a = await setup(investHistory({ fills,dates:historyDates.slice(0,60) }));
    const from = fills === 'late' ? historyDates[8] : undefined;
    assert.deepEqual(await opened(a,{ from }),[]);
    const rows = a.activity.filter(row => !from || row.date >= from);
    assert.deepEqual(a.fills,{ expected:rows.length,read:rows.length });
    assert.deepEqual(read(a),rows.map(row => row.date));
    assert.deepEqual(a.activity[1].fills.map(f => [f.symbol,f.quantity,f.amount.amount]),[['AAA','5.0000','550.00'],['BB.B','4.0000','410.00']]);
    assert.equal(a.activity[6].fills[0].price.amount,'120.00');
    assert.deepEqual(a.activity[0].fills,[{ symbol:'AAA',amount:{ amount:'1.20',currency:'USD' } }]);
    assert.doesNotMatch(JSON.stringify(a),/PRIVATE|TEST|accountNumber/);
  }
});

test('a breakdown that disagrees or cannot be closed never supplies a figure', async () => {
  const dates = historyDates.slice(0,20);
  let a = await setup(investHistory({ fills:'wrong',dates }));
  assert.deepEqual(await opened(a),[]);
  assert.deepEqual(a.fills,{ expected:20,read:19 });
  assert.equal(a.activity[4].fills,undefined);
  a = await setup(investHistory({ fills:'stuck',dates }));
  assert.deepEqual(await opened(a),[issue('activity','activity_fills','control_missing')]);
  assert.equal(a.activity.length,20);
  assert.ok(a.fills.read < a.fills.expected);
  a = await setup(investHistory({ fills:'account',dates }));
  await assert.rejects(opened(a),{ message:'inventory_changed' });
  a = await setup(investHistory({ fills:true,dates }));
  assert.deepEqual(await opened(a,{ until:performance.now() }),[]);
  assert.deepEqual(a.fills,{ expected:20,read:0 });
});

test('a list that closes between two rows is reopened, or named as the reason', async () => {
  const dates = historyDates.slice(0,20);
  let a = await setup(investHistory({ fills:'reset',dates }));
  assert.deepEqual(await opened(a),[]);
  assert.deepEqual(a.fills,{ expected:20,read:20 });
  a = await setup(investHistory({ fills:'gone',dates }));
  assert.deepEqual(await opened(a),[issue('activity','activity_fills','control_missing')]);
  assert.equal(a.activity.length,20);
  assert.ok(a.fills.read > 0 && a.fills.read < 20);
});
