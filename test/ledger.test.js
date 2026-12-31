// Statement checks run on made-up records without a browser or a sign-in.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { createClient, reconcileStatements } from '../src/index.js';

const usd = amount => ({ amount,currency:'USD' });
const entry = (date, kind, amount, more = {}) => ({ date,kind,...(amount && { amount:usd(amount) }),...more });
const from = '2026-01-01', to = '2026-01-31';
const book = (entries, more = {}) => ({ account:'example',currency:'USD',from,to,opening_cash:usd('0'),closing_cash:null,
  opening_positions:[],sources:[{ from,to,complete:true,entries }],...more });
async function check(...accounts) {
  const result = await reconcileStatements({ accounts });
  assert.equal(result.status,'ok',JSON.stringify(result.error));
  return result.data.accounts;
}
const needs = (a, code) => a.missing.filter(m => m.code === code);
const deposit = entry('2026-01-05','Deposit','1000.00',{ time:'10:00' });
const funded = entry('2026-01-06','Funds invested','960.00',{ reference:'P1' });
const fill = (symbol, amount, more = {}) => entry('2026-01-06','Buy',amount,{ symbol,quantity:'5',parent:'P1',...more });

test('a deposit and a deployment leave the remaining cash, whatever sign the list prints', async () => {
  const [a] = await check(book([funded,deposit],{ closing_cash:usd('40.00'),closing_positions:[{ symbol:'AAA',quantity:'5' },{ symbol:'BBB',quantity:'5' }] }));
  assert.deepEqual([a.cash.status,a.cash.expected,a.cash.residual],['matched',usd('40.00'),usd('0.00')]);
  assert.deepEqual(a.cash.movements.deposits,usd('1000.00'));
  assert.deepEqual(a.cash.movements.deployments,usd('-960.00'));
  // Nothing says how the money was split between the two funds.
  assert.deepEqual(a.positions.map(p => [p.symbol,p.cost]),[['AAA',null],['BBB',null]]);
  assert.deepEqual(needs(a,'executions').map(m => [m.from,m.amount]),[['2026-01-06',usd('-960.00')]]);
});

test('fills linked to their deployment count once and give each fund its cost', async () => {
  const [a] = await check(book([deposit,funded,fill('AAA','550.00'),fill('BBB','410.00')],{ closing_cash:usd('40.00') }));
  assert.deepEqual([a.cash.status,a.cash.expected],['matched',usd('40.00')]);
  assert.deepEqual(a.positions.map(p => [p.symbol,p.quantity,p.cost,p.reason]),[['AAA','5',usd('550.00'),undefined],['BBB','5',usd('410.00'),undefined]]);
  assert.deepEqual(a.missing,[]);
  const [part] = await check(book([deposit,funded,fill('AAA','550.00')]));
  assert.equal(part.positions[0].cost,null);
  assert.deepEqual(needs(part,'executions')[0].amount,usd('-410.00'));
});

test('an unverified opening gives no residual, and a small one stays visible', async () => {
  const [unknown] = await check(book([deposit],{ opening_cash:null,closing_cash:usd('1000.00') }));
  assert.deepEqual([unknown.cash.status,unknown.cash.expected,unknown.cash.residual],['unknown',null,null]);
  assert.equal(needs(unknown,'opening_cash').length,1);
  const [gap] = await check(book([deposit],{ closing_cash:usd('1000.07') }));
  assert.deepEqual([gap.cash.status,gap.cash.residual],['unexplained',usd('0.07')]);
  const [short] = await check(book([deposit],{ closing_cash:usd('999.93') }));
  assert.deepEqual(short.cash.residual,usd('-0.07'));
});

test('equal deposits in one source are both kept and a replayed page adds nothing', async () => {
  const page = { from,to,complete:true,entries:[{ ...deposit,indistinguishable:true },{ ...deposit,indistinguishable:true }] };
  const [a] = await check(book([],{ sources:[page,page],closing_cash:usd('2000.00') }));
  assert.equal(a.cash.status,'matched');
  assert.deepEqual([a.coverage.entries,a.coverage.indistinguishable,a.coverage.merged_without_reference],[2,2,2]);
  const [b] = await check(book([],{ sources:[{ from,to,complete:true,entries:[deposit] },{ from,to,complete:true,entries:[{ ...deposit,time:'11:00' }] }] }));
  assert.equal(b.coverage.entries,2,'Two displayed times are two deposits.');
  const named = reference => ({ ...deposit,reference });
  const [c] = await check(book([],{ sources:[{ from,to,complete:true,entries:[named('A')] },{ from,to,complete:true,entries:[named('A'),named('B')] }] }));
  assert.deepEqual([c.coverage.entries,c.coverage.merged_without_reference],[2,0]);
  // A statement can print the same deposit without its time.
  const [d] = await check(book([],{ sources:[{ from,to,complete:true,entries:[named('A')] },{ from,to,complete:true,entries:[{ date:deposit.date,kind:'Deposit',net:usd('1000') }] }] }));
  assert.deepEqual([d.coverage.entries,d.coverage.merged_without_reference],[1,1]);
});

test('one reference with two different contents is never resolved by choosing one', async () => {
  const [a] = await check(book([{ ...deposit,reference:'A' },{ ...deposit,reference:'A',amount:usd('900.00') }],{ closing_cash:usd('1000.00') }));
  assert.deepEqual([a.cash.status,a.cash.residual],['unknown',null]);
  assert.equal(needs(a,'reference_conflict')[0].reference,'A');
});

test('incomplete, truncated and missing dates are named, and never pass as matched', async () => {
  const source = (from, to, more = {}) => ({ from,to,complete:true,entries:[],...more });
  const [a] = await check(book([],{ closing_cash:usd('1000.00'),sources:[source('2026-01-01','2026-01-10',{ entries:[deposit] }),
    source('2026-01-08','2026-01-12'),source('2026-01-15','2026-01-20'),source('2026-01-13','2026-01-31',{ truncated:true }),
    source('2026-01-21','2026-01-31',{ complete:false })] }));
  assert.deepEqual(a.coverage.uncovered,[{ from:'2026-01-13',to:'2026-01-14' },{ from:'2026-01-21',to:'2026-01-31' }]);
  assert.deepEqual([a.coverage.complete,a.cash.status,a.cash.residual],[false,'unverified',usd('0.00')]);
  assert.equal(needs(a,'activity').length,2);
});

test('a truncated read still counts from its covered date', async () => {
  const [a] = await check(book([],{ sources:[{ from,to,complete:true,truncated:true,covered_from:'2026-01-10',entries:[] },
    { from,to:'2026-01-10',complete:true,truncated:false,covered_from:from,entries:[] }] }));
  assert.equal(a.coverage.complete,true);
});

test('unsettled, cancelled and out-of-range entries stay out of settled cash', async () => {
  const [a] = await check(book([deposit,entry('2026-01-30','Deposit','50.00',{ status:'Pending' }),
    entry('2026-01-30','Withdrawal','20.00',{ status:'Processing' }),entry('2026-01-30','Deposit','9.00',{ status:'Failed' }),
    entry('2025-12-31','Deposit','7.00')],{ closing_cash:usd('1000.00') }));
  assert.equal(a.cash.status,'matched');
  assert.deepEqual(a.cash.unsettled,usd('30.00'));
  assert.deepEqual([a.coverage.outside_period,a.coverage.assumed_settled],[1,1]);
});

test('fees, taxes, income and transfers are kept apart', async () => {
  const [a] = await check(book([deposit,entry('2026-01-07','Dividend','4.00'),entry('2026-01-08','Dividend','-1.00'),
    entry('2026-01-08','Tax','0.60'),entry('2026-01-09','Management fee','-2.00'),entry('2026-01-09','Fee',null,{ net:usd('0.50') }),
    entry('2026-01-10','Reward','5.00'),entry('2026-01-10','Interest','0.0030'),entry('2026-01-11','Transfer','-100.00'),
    entry('2026-01-12','Withdrawal','200.00')]));
  const m = Object.fromEntries(Object.entries(a.cash.movements).map(([k,v]) => [k,v.amount]));
  assert.deepEqual(m,{ deposits:'1000.00',withdrawals:'-200.00',transfers:'-100.00',deployments:'0.00',purchases:'0.00',sales:'0.00',
    dividends:'3.00',interest:'0.003',rewards:'5.00',fees:'-1.50',taxes:'-0.60' });
  assert.deepEqual(a.cash.expected,usd('705.903'));
  assert.deepEqual(a.cash.net_contributed,usd('700.00'));
});

const buy = (date, gross, commission, quantity = '10', more = {}) => entry(date,'Buy',null,{ symbol:'XYZ',quantity,gross:usd(gross),
  commission:usd(commission),tax:usd('0'),...more });
const sell = (date, amount, quantity, more = {}) => entry(date,'Sell',amount,{ symbol:'XYZ',quantity,...more });

test('a purchase cost includes its fee and names it', async () => {
  const [a] = await check(book([deposit,deposit,buy('2026-01-06','1000.00','2.50',undefined,{ net:usd('-1002.50') })]));
  assert.deepEqual(a.positions,[{ symbol:'XYZ',quantity:'10',cost:usd('1002.50'),fees:usd('2.50') }]);
  assert.deepEqual([a.cash.movements.purchases,a.cash.movements.fees],[usd('-1000.00'),usd('-2.50')]);
  const [wrong] = await check(book([buy('2026-01-06','1000.00','2.50',undefined,{ net:usd('-1000.00') })],{ closing_cash:usd('0') }));
  assert.deepEqual([wrong.positions[0].cost,wrong.positions[0].reason],[null,'amounts_disagree']);
  assert.equal(needs(wrong,'amounts_disagree').length,1);
  const [amount] = await check(book([sell('2026-01-06','10.00','1',{ symbol:'ABC' }),entry('2026-01-07','Buy','500.00',{ symbol:'XYZ',quantity:'1' })]));
  assert.deepEqual(amount.positions.find(p => p.symbol === 'XYZ').fees,null);
});

test('a repurchase needs proof of the exit, and a partial sale never gets an invented method', async () => {
  const again = buy('2026-01-20','300.00','1.00','3');
  const cost = async (...entries) => {
    const [{ positions:[p] }] = await check(book(entries));
    return [p.quantity,p.cost?.amount ?? null,p.reason];
  };
  const first = buy('2026-01-06','1000.00','2.50','10.123');
  assert.deepEqual(await cost(first,sell('2026-01-10','1100.00','10.123',{ closes_position:true }),again),['3','301.00',undefined]);
  assert.deepEqual(await cost(first,sell('2026-01-10','1100.00','10.123',{ quantity_after:'0' }),again),['3','301.00',undefined]);
  // The displayed share counts cancel out, but they can be rounded.
  assert.deepEqual(await cost(first,sell('2026-01-10','1100.00','10.123'),again),['3',null,'exit_unproven']);
  assert.deepEqual(await cost(first,sell('2026-01-10','400.00','4.001'),again),['9.122',null,'disposal_method']);
  assert.deepEqual(await cost(first,sell('2026-01-10','1100.00','10',{ closes_position:true }),again),['3',null,'quantity_mismatch']);
});

test('same-day trades without a clear order leave the cost unknown', async () => {
  const exit = sell('2026-01-10','1100.00','10',{ closes_position:true });
  const [a] = await check(book([buy('2026-01-10','300.00','1.00','3'),exit,buy('2026-01-06','1000.00','2.50')]));
  assert.deepEqual([a.positions[0].cost,a.positions[0].reason],[null,'order_unclear']);
  const [b] = await check(book([buy('2026-01-10','300.00','1.00','3',{ time:'15:00' }),{ ...exit,time:'10:00' },buy('2026-01-06','1000.00','2.50')]));
  assert.deepEqual(b.positions[0].cost,usd('301.00'));
});

test('unknown opening holdings, gaps and splits affect only the costs they touch', async () => {
  const again = buy('2026-01-20','300.00','1.00','3'), exit = sell('2026-01-10','1100.00','10',{ closes_position:true });
  let [a] = await check(book([again],{ opening_positions:null }));
  assert.deepEqual([a.positions[0].quantity,a.positions[0].cost,a.positions[0].reason],[null,null,'opening_positions']);
  [a] = await check(book([exit,again],{ opening_positions:null }));
  assert.deepEqual(a.positions[0].cost,usd('301.00'));
  const gap = (from, to) => ({ sources:[{ from:'2026-01-01',to:from,complete:true,entries:[exit,again] },{ from:to,to:'2026-01-31',complete:true,entries:[] }],opening_positions:null });
  [a] = await check(book([],gap('2026-01-20','2026-01-25')));
  assert.equal(a.positions[0].reason,'activity');
  [a] = await check(book([],{ ...gap('2026-01-20','2026-01-21'),opening_positions:[{ symbol:'OLD',quantity:'2',cost:usd('50.00') }] }));
  assert.deepEqual(a.positions.find(p => p.symbol === 'OLD'),{ symbol:'OLD',quantity:'2',cost:usd('50.00'),fees:null });
  [a] = await check(book([buy('2026-01-06','1000.00','2.50'),entry('2026-01-08','Split',null,{ symbol:'XYZ',quantity_after:'40' })],
    { closing_positions:[{ symbol:'XYZ',quantity:'39.5' }] }));
  assert.deepEqual(a.positions[0],{ symbol:'XYZ',quantity:'40',closing_quantity:'39.5',quantity_difference:'-0.5',cost:null,fees:null,reason:'quantity_mismatch' });
  [a] = await check(book([entry('2026-01-08','Transfer',null,{ symbol:'XYZ',quantity:'4' })]));
  assert.deepEqual([a.positions[0].quantity,a.positions[0].reason],['4','transfer_cost']);
  assert.deepEqual(a.cash.expected,usd('0.00'));
});

test('one symbol in two accounts is never merged', async () => {
  const [a,b] = await check(book([buy('2026-01-06','1000.00','2.50')]),
    book([buy('2026-01-06','70.00','1.00','1')],{ account:'closed-one',state:'closed' }));
  assert.deepEqual([a.positions[0].cost.amount,b.positions[0].cost.amount],['1002.50','71.00']);
  assert.deepEqual([a.state,b.state],['unknown','closed']);
});

test('invalid records name their place without repeating a value', async () => {
  const bad = async (...accounts) => (await reconcileStatements({ accounts })).error;
  let error = await bad(book([deposit,entry('2026-01-06','Deposit','PRIVATE')]));
  assert.equal(error.reason,'invalid_arguments');
  assert.deepEqual(error.fields,['accounts[0].sources[0].entries[1].amount.amount']);
  assert.doesNotMatch(JSON.stringify(error),/PRIVATE/);
  for (const accounts of [[book([]),book([])],[book([],{ to:'2025-01-01' })],[book([{ ...deposit,amount:{ amount:'5',currency:'AED' } }])],
    [book([{ ...deposit,net:usd('5') }])],[book([entry('2026-01-06','Buy',null,{ net:usd('5'),symbol:'XYZ' })])]]) {
    assert.equal((await bad(...accounts)).reason,'invalid_arguments');
  }
  error = await bad(book([{ ...deposit,PRIVATE:1 }]));
  assert.doesNotMatch(JSON.stringify(error),/PRIVATE/);
});

test('the CLI, Node.js and MCP give the same answer and store nothing', async t => {
  const home = mkdtempSync(join(tmpdir(),'opensarwa-ledger-')), file = join(home,'statement.json');
  t.after(() => rmSync(home,{ recursive:true,force:true }));
  const request = { accounts:[book([deposit,funded],{ closing_cash:usd('40.07') })] };
  writeFileSync(file,JSON.stringify(request));
  const env = { PATH:process.env.PATH,HOME:home };
  const cli = (...args) => spawnSync(process.execPath,['src/cli.js','reconcile',...args],{ env,encoding:'utf8' });
  const expected = await reconcileStatements(request);
  assert.deepEqual(JSON.parse(cli(file).stdout),expected);
  const text = cli(file,'--format','table').stdout;
  assert.match(text,/Unexplained/);
  assert.match(text,/0\.07 USD/);
  assert.doesNotMatch(text,/\[object|undefined/);
  assert.match(cli('--help').stdout,/reconcile <file\.json>/);
  assert.ok(JSON.parse(cli('--schema').stdout).input.properties.accounts);
  writeFileSync(join(home,'bad.json'),'PRIVATE');
  for (const args of [[join(home,'bad.json')],[join(home,'missing-PRIVATE.json')],[home],[],[file,file]]) {
    const { stdout,status } = cli(...args);
    assert.equal(status,1);
    assert.equal(JSON.parse(stdout).status,'blocked');
    assert.doesNotMatch(stdout,/PRIVATE/);
  }
  const node = createClient();
  assert.deepEqual(await node.reconcileStatements(request),expected);
  await node.close();
  const client = new Client({ name:'ledger',version:'1' });
  try {
    await client.connect(new StdioClientTransport({ command:process.execPath,args:['src/cli.js','mcp','--tools','sarwa_reconcile_statements'],env,stderr:'pipe' }));
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => [tool.name,tool.annotations.readOnlyHint,tool.annotations.openWorldHint]),[['sarwa_reconcile_statements',true,false]]);
    assert.deepEqual((await client.callTool({ name:'sarwa_reconcile_statements',arguments:request })).structuredContent,expected);
  } finally { await client.close(); }
  assert.deepEqual(readdirSync(home).sort(),['bad.json','statement.json']);
});

test('replaying every source, in any order, changes no figure', async () => {
  const fills = [fill('AAA','550.00',{ reference:'F1' }),fill('BBB','410.00')];
  const parts = [[deposit,deposit,funded],fills,[deposit,entry('2026-01-07','Dividend','4.00')],[buy('2026-01-08','100.00','1.00')]]
    .map(entries => ({ from,to,complete:true,entries }));
  const figures = async sources => {
    const [{ cash,positions,missing,coverage }] = await check(book([],{ sources,closing_cash:usd('1000.00') }));
    return { cash,positions,missing,entries:coverage.entries };
  };
  const expected = await figures(parts);
  assert.equal(expected.entries,7);
  assert.deepEqual(expected.cash.expected,usd('943.00'));
  assert.deepEqual(await figures([...parts,...parts]),expected);
  assert.deepEqual(await figures([...parts].reverse()),expected);
  assert.deepEqual(await figures(parts.map(p => ({ ...p,entries:[...p.entries].reverse() }))),expected);
});

test('rows from an activity read fit as they are', async () => {
  const activity = [
    { date:'2026-01-06',time:'15:00',kind:'Buy',symbol:'XYZ',quantity:'0.5',price:usd('100.00'),amount:usd('-51.00'),status:'unknown' },
    { date:'2026-01-05T09:00:00+04:00',kind:'Deposit',amount:usd('60.00'),status:'Settled' }];
  const [a] = await check(book([],{ closing_cash:usd('9.00'),sources:[{ from,to,complete:true,truncated:false,covered_from:from,entries:activity }] }));
  assert.equal(a.cash.status,'matched');
  assert.deepEqual(a.positions,[{ symbol:'XYZ',quantity:'0.5',cost:usd('51.00'),fees:null }]);
});

test('an Invest read with fills gives each fund its cost without any typing', async () => {
  const fill = (symbol, quantity, price, amount) => ({ symbol,quantity,price:usd(price),amount:usd(amount) });
  const deployed = { date:'2026-01-06',kind:'Funds invested',amount:usd('960.00'),status:'unknown',
    fills:[fill('AAA','5.0000','110.00','550.00'),fill('BBB','4','102.50','410.00')] };
  const income = { date:'2026-01-07',kind:'Dividend',amount:usd('1.20'),status:'unknown',fills:[{ symbol:'AAA',amount:usd('1.20') }] };
  const entries = [income,deployed,{ date:'2026-01-05',kind:'Deposit',amount:usd('1000.00'),status:'unknown' }];
  const source = rows => ({ from,to,complete:true,entries:rows });
  // The same row without its fills, from an earlier read, adds nothing.
  const { fills,...plain } = deployed;
  for (const sources of [[source(entries)],[source(entries),source([plain])],[source([plain]),source(entries)]]) {
    const [a] = await check(book([],{ closing_cash:usd('41.20'),sources }));
    assert.equal(a.cash.status,'matched');
    assert.deepEqual(a.positions.map(p => [p.symbol,p.quantity,p.cost?.amount]),[['AAA','5','550.00'],['BBB','4','410.00']]);
    assert.deepEqual(a.missing,[]);
  }
  const sold = { date:'2026-01-08',kind:'Sell',amount:usd('100.00'),status:'unknown',fills:[fill('BBB','1','100.00','100.00')] };
  const [a] = await check(book([],{ closing_cash:usd('141.20'),sources:[source([sold,...entries])] }));
  assert.equal(a.cash.status,'matched');
  assert.deepEqual(a.positions.map(p => [p.symbol,p.quantity,p.cost?.amount ?? p.reason]),[['AAA','5','550.00'],['BBB','3','disposal_method']]);
  const short = { ...deployed,fills:deployed.fills.slice(0,1) };
  const [b] = await check(book([],{ closing_cash:usd('40.00'),sources:[source([short,entries[2]])] }));
  assert.deepEqual(b.missing.map(m => [m.code,m.amount?.amount]),[['executions','-410.00']]);
});
