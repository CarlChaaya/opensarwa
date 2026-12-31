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
      { symbol: 'XYZ', quantity: '0.1234', market_value: usd('15.23'), current_price: usd('123.45'),
        displayed_return: { amount: usd('-1.23'), percent: '-7.47', period: 'unknown' } },
      { symbol: 'ABC', quantity: '12', market_value: usd('1234.56'), current_price: usd('102.88'),
        displayed_return: { amount: usd('20.05'), percent: '1.65', period: 'unknown' } }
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

test('Trade heading and amount can have presentation wrappers without accepting chart numbers',async()=>{
  const section='<section aria-label="Your Holdings">'+heading+row+'</section>';
  const label='<div><h5>Account Balance</h5></div>';
  async function current(header) {
    await page.setContent('<main>'+header+section+'</main>');
    return (await readTrade(page,renderTimeout,false,usd('1249.23'))).tradeBalance;
  }
  const price='<div><span>$</span><span>1,249.23</span></div>';
  assert.deepEqual(await current(label+price),usd('1249.23'));
  assert.deepEqual(await current('<div role="heading">Account Balance</div>'+price),usd('1249.23'));
  for (const bad of ['<figure>'+price+'</figure>','<div>Historical</div>'+price,
    '<div role="tooltip">'+price+'</div>',price+label+price,
    '<div>$1,249.23<span style="opacity:0"> AED</span></div>']) {
    assert.equal(await current(label+bad),undefined);
  }
});

test('Trade heading accepts the first visible balance beside a hidden icon, ignoring performance controls',async()=>{
  async function readPanel(extra) {
    await page.setContent('<main><div><div><h2>Account balance</h2><span hidden>PRIVATE</span></div>'+
      '<div>'+extra+'<span>$1,249.23</span><button>1D</button></div></div>'+
      '<section aria-label="Your Holdings">'+heading+row+'</section></main>');
    return (await readTrade(page,renderTimeout,false,usd('1249.23'))).tradeBalance;
  }
  assert.deepEqual(await readPanel(''),usd('1249.23'));
  for (const bad of ['<span>Last month</span>','<button>Net deposits</button>','<div role="tooltip">$10.00</div>']) {
    assert.equal(await readPanel(bad),undefined);
  }
});

test('Trade heading may precede an empty help control then a single amount',async()=>{
  async function readPanel(tile) {
    const header='<div><div><h3>Account balance</h3><span hidden>PRIVATE</span></div><div></div>'+
      '<div><button aria-label="Help"><svg></svg></button>'+tile+'</div></div>';
    await page.setContent('<main>'+header+'<section aria-label="Your Holdings">'+heading+row+'</section></main>');
    return (await readTrade(page,renderTimeout,false,usd('1249.23'))).tradeBalance;
  }
  assert.deepEqual(await readPanel('<div><span>$1,249.23</span></div>'),usd('1249.23'));
  for (const fragment of ['<div>$1,249.23 AED</div>','<span>2024</span><span>$1,249.23</span>',
    '<div><button>$1,249.23</button></div>','<div role="tooltip">$1,249.23</div>']) {
    assert.equal(await readPanel(fragment),undefined);
  }
});

test('Trade heading verifies a value immediately before its caption without choosing a matching chart value',async()=>{
  async function readCaption(value,extra='') {
    await page.setContent('<main><div>'+value+'<div><h5>Account Balance</h5><span hidden>PRIVATE</span></div>'+extra+
      '</div><section aria-label="Your Holdings">'+heading+row+'</section></main>');
    return (await readTrade(page,renderTimeout,false,usd('1249.23'))).tradeBalance;
  }
  const price='<div><span>$1,249.23</span></div>';
  assert.deepEqual(await readCaption(price),usd('1249.23'));
  assert.deepEqual(await readCaption(price.replace('249','250')),usd('1250.23'));
  assert.equal(await readCaption(price,price),undefined);
  assert.equal(await readCaption('<figure>'+price+'</figure>'),undefined);
  assert.equal(await readCaption('<div>Daily change</div>'+price),undefined);
});

test('Trade heading with range controls has exactly one current amount outside charts',async()=>{
  async function readCard(body) {
    const card='<section><div><div><h4>Account balance</h4><i hidden></i></div></div>'+
      '<div><button>1D</button><button>1W</button><button>1M</button></div>'+body+'</section>';
    await page.setContent('<main>'+card+'<section aria-label="Your Holdings">'+heading+row+'</section></main>');
    return (await readTrade(page,renderTimeout,false,usd('1249.23'))).tradeBalance;
  }
  const value='<span>$1,250.23</span>';
  assert.deepEqual(await readCard(value),usd('1250.23'));
  for (const bad of ['<figure>'+value+'</figure>',value+value,'<span>Net deposits</span>'+value,
    '<div role="tooltip">'+value+'</div>',value+'<span>AED</span>']) assert.equal(await readCard(bad),undefined);
});

test('Trade heading distinguishes the unsigned account value from the signed return and percent',async()=>{
  async function readTile(note='',amount='<span>$1,251.12</span>') {
    const card='<section><div><h4>Account balance</h4></div><button>1D</button>'+
      '<div><span>(</span><span>0.17%</span><span>)</span><span>+$2.12</span></div>'+note+amount+'</section>';
    await page.setContent('<main>'+card+'<section aria-label="Your Holdings">'+heading+row+'</section></main>');
    return (await readTrade(page,renderTimeout,false,usd('1249.23'))).tradeBalance;
  }
  assert.deepEqual(await readTile('<span>All time</span>'),usd('1251.12'));
  for (const bad of ['<span>Deposits</span>','<span>03/01/25</span>','<span>€</span>',
    '<span>$1249.23</span>','<div role="tooltip">Today</div>']) assert.equal(await readTile(bad),undefined);
});

test('Trade reconciliation keeps net deposits separate from displayed balance and uses only labelled earnings',async()=>{
  async function fields(title,earnings,extra='') {
    await page.setContent('<main><section><div><h4>Account balance</h4></div><div>Total return</div><div>+2.1 %</div>'+
      '<div>'+title+'</div><div>'+earnings+'</div><div>Net deposits</div><div>$1,220.50</div>'+extra+
      '</section><section aria-label="Your Holdings">'+heading+row+'</section></main>');
    return readTrade(page,renderTimeout,false,usd('1200.00'));
  }
  const view=await fields('Total earnings','+$28.73');
  assert.equal(view.tradeBalance,undefined);
  assert.deepEqual(view.netDeposits,usd('1220.50'));
  assert.deepEqual(view.earnings,usd('28.73'));
  for (const bad of [['Daily earnings','+$28.73'],['Earnings','-$1.00 AED'],['Earnings','+$28.73','<div>Earnings</div>']]) {
    assert.equal((await fields(...bad)).earnings,undefined);
  }
});

test('Trade reconciliation distinguishes two money and percent pairs on the same balance card',async()=>{
  async function fields(total,daily) {
    await page.setContent('<main><section><h4>Account balance</h4><canvas></canvas><div>Total return</div><div>'+
      total+'</div><div>Daily return</div><div>'+daily+'</div><div>Net deposits</div><div>$1,220.50</div></section>'+
      '<section aria-label="Your Holdings">'+heading+row+'</section></main>');
    return readTrade(page,renderTimeout,false,usd('1249.23'),usd('28.73'));
  }
  const view=await fields('$28.73 (2.35%)','-$1.00 (-0.08%)');
  assert.deepEqual(view.components,{net_deposits:usd('1220.50'),total_return:usd('28.73')});
  assert.deepEqual(view.tradeBalance,usd('1249.23'));
  for (const bad of [['2.35%','-$1.00 (-0.08%)'],['$28.73 (2.35%)','-$1.00 AED (-0.08%)'],
    ['$28.73 (2.35%)','$1.00 (-0.08%)'],['-$28.73 (2.35%)','$1.00 (0.08%)']]) {
    assert.equal((await fields(...bad)).tradeBalance,undefined);
  }
});

test('Trade reconciliation checks the three labelled figures as a group even with a decorated caption',async()=>{
  const section='<section><h4>Account balance<svg></svg></h4><div><button>1D</button><canvas></canvas></div>'+
    '<div><span>Total return</span><div>$28.73 (2.35%)</div><span>Daily return</span><div>-$1.00 (-0.08%)</div>'+
    '<span>Net deposits</span><div>$1,220.50</div></div></section>';
  const panel=async header=>{
    await page.setContent('<main>'+header+'<section aria-label="Your Holdings">'+heading+row+'</section></main>');
    return readTrade(page,renderTimeout,false,usd('1249.23'),usd('28.73'));
  };
  const result=await panel(section);
  assert.equal(result.tradeBalance?.amount,'1249.23');
  assert.equal(result.components.total_return.amount,'28.73');
  const grouped=section.replace('<svg></svg>','').replace('2.35%','1,020.00%');
  assert.equal((await panel(grouped)).components?.total_return.amount,'28.73');
  const native=section.replace('balance<svg></svg></h4>', 'balance:</h4><input readonly aria-label="Chart cursor">');
  assert.equal((await panel(native)).components?.total_return.amount,'28.73');
  for(const invalid of [section+section,section.replace('Daily return','Monthly return'),'<aside>'+section+'</aside>']) {
    assert.equal((await panel(invalid)).tradeBalance,undefined);
  }
});

test('Trade reconciliation reads an explicitly named account balance control and never takes daily return or deposits as equity',async()=>{
  async function readPanel(balance) {
    const stats='<div>Total return</div><span>11.84 %</span><span>Daily return</span><span>+$1.20</span>'+
      '<span>Net deposits</span><div>$1,100.00</div>';
    await page.setContent('<main><section><div><h4>Account balance</h4>'+balance+'</div>'+stats+
      '</section><section aria-label="Your Holdings">'+heading+row+'</section></main>');
    return readTrade(page,renderTimeout,false,usd('1249.23'));
  }
  const value='<div role="img" aria-label="Account balance: $1,249.23 USD">Balance</div>';
  assert.deepEqual((await readPanel(value)).tradeBalance,usd('1249.23'));
  for(const fragment of ['',value+value,value.replace('USD','AED'),value.replace('Account balance','Deposits'),
    value.replace('role','hidden role'),value.replace('role','aria-hidden="true" role')]) {
    const result=await readPanel(fragment);
    assert.equal(result.tradeBalance,undefined);
    assert.equal(result.earnings,undefined);
  }
});

test('Trade reconciliation reads a visible noneditable dollar display beside its title independently of the return chart',async()=>{
  async function shown(display) {
    const card='<section><div><h4>Account balance</h4><span hidden>PRIVATE</span>'+display+'</div>'+
      '<div>Total return</div><span>$149.23 (13.57%)</span><span>Daily return</span><span>+$1.20</span>'+
      '<span>Net deposits</span><div>$1,100.00</div></section>';
    await page.setContent('<main>'+card+'<section aria-label="Your Holdings">'+heading+row+'</section></main>');
    return readTrade(page,renderTimeout,false,usd('1249.23'));
  }
  const price='<input readonly value="$1,249.23">';
  assert.deepEqual((await shown(price)).tradeBalance,usd('1249.23'));
  for (const invalid of [price+price,price.replace('readonly',''),price.replace('readonly','hidden readonly'),
    price.replace('readonly','readonly type="password"'),price.replace('readonly','readonly autocomplete="one-time-code"'),
    price.replace('readonly','readonly aria-label="Net deposits"'),price.replace('$','AED '),
    '<form>'+price+'</form>','<div role="tooltip">'+price+'</div>']) {
    const view=await shown(invalid).catch(e=>e.message);
    if (typeof view==='string') assert.equal(view,'sign_in_required');
    else assert.equal(view.tradeBalance,undefined);
  }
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

const tabs = (all, day, attribute = 'aria-selected') => heading
  .replace('<button>All</button>','<div role="tab"' + (all === null ? '' : ' ' + attribute + '="' + all + '"') + '>All</div>')
  .replace('<button>1D</button>','<div role="tab"' + (day === null ? '' : ' ' + attribute + '="' + day + '"') + '>1D</div>');
const periodOf = async (header, rows = row) => (await read(rows,header)).positions[0].displayed_return?.period;

test('Trade returns keep their sign and row, and name a period only from an explicit selection', async () => {
  await page.goto(address);
  const { positions } = await read(row + other,tabs(true,false));
  assert.deepEqual(positions.map(p => [p.symbol,p.displayed_return]),[
    ['XYZ',{ amount: usd('-1.23'), percent: '-7.47', period: 'all' }],
    ['ABC',{ amount: usd('20.05'), percent: '1.65', period: 'all' }]]);
  assert.equal(await periodOf(tabs(false,true)),'1d');
  assert.equal(await periodOf(tabs(true,null)),'all');
  assert.equal(await periodOf(tabs(true,false,'aria-checked')),'all');
  for (const header of [tabs(true,true),tabs(false,false),tabs(null,null),tabs('mixed',false),
    '<div aria-selected="true">' + heading + '</div>']) assert.equal(await periodOf(header),'unknown');
});

test('a Trade return with conflicting signs is left out without losing the holding', async () => {
  for (const pair of ['$1.23 (−7.47%)','-$1.23 (7.47%)','-$-1.23 (−7.47%)','$1,2.3 (7.47%)']) {
    const { positions } = await read(row.replace('-$1.23 (−7.47%)',pair),tabs(true,false));
    assert.equal(positions[0].symbol,'XYZ');
    assert.equal('displayed_return' in positions[0],false,pair);
  }
});

test('a Trade period that does not survive a second look is unknown', async () => {
  // The page changes just before the reader looks again.
  async function changing(change) {
    await page.setContent('<main>' + tabs(true,false) + row + '<h3>Start Trading</h3></main>');
    await page.evaluate(change => {
      let looks = 0;
      Object.defineProperty(document,'readyState',{ configurable:true,get() {
        if (++looks === 2) new Function(change)();
        return 'complete';
      } });
    },change);
    try { return (await readTrade(page,renderTimeout)).positions[0].displayed_return; }
    finally { await page.evaluate(() => delete document.readyState); }
  }
  const swap = (from,to) => '[...document.querySelectorAll("span")].find(e=>e.textContent==='+JSON.stringify(from)+').textContent='+JSON.stringify(to)+';';
  assert.equal((await changing('void 0')).period,'all');
  assert.equal((await changing('document.querySelector("[role=tab]").ariaSelected="false"')).period,'unknown');
  // Same tab, but the row now shows a return that implies another entry value.
  assert.equal((await changing(swap('-$1.23 (−7.47%)','$0.10 (0.66%)'))).period,'unknown');
  // A new price moves value and return together. The entry value stays put.
  assert.deepEqual(await changing(swap('$15.23','$15.24')+swap('-$1.23 (−7.47%)','-$1.22 (−7.41%)')),
    { amount: usd('-1.23'), percent: '-7.47', period: 'all' });
});
