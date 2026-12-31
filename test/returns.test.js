// Position returns, activity limits and account capabilities in read results.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { accountView } from '../src/accounts.js';
import { activities, positions } from '../src/reads.js';
import { table } from '../src/table.js';
import { confirmReturns, holdingsChange, impliedEntry } from '../src/values.js';

const usd = amount => ({ amount,currency:'USD' });
const holding = (value, gain, percent, period = 'all', symbol = 'XYZ') => ({
  symbol,quantity:'10',market_value:usd(value),displayed_return:{ amount:usd(gain),percent,period }
});
const implied = (...fields) => impliedEntry(holding(...fields));

test('two readings of an All return support the same entry value at different prices', () => {
  const expected = { amount:usd('1000.00'),plus_or_minus:usd('0.01'),source:'market_value_minus_all_return' };
  assert.deepEqual(implied('1120.00','120.00','12.00'),expected);
  assert.deepEqual(implied('950.00','-50.00','-5.00'),expected);
  assert.deepEqual(implied('1000.00','0.00','0'),expected);
  // Sarwa's percentage can differ by one in its last digit, seen on 31 December 2026.
  for (const percent of ['11.99','12.01']) assert.deepEqual(implied('1120.00','120.00',percent),expected);
  assert.deepEqual(implied('10.50','0.2501','2.4').plus_or_minus,usd('0.00505'));
  assert.deepEqual(implied('9007199254740993.12','0.02','0').amount,usd('9007199254740993.10'));
});

test('no entry value comes from a daily, unknown, missing or inconsistent return', () => {
  assert.equal(implied('1120.00','120.00','12.00','1d'),null);
  assert.equal(implied('1120.00','120.00','12.00','unknown'),null);
  assert.equal(impliedEntry({ market_value:usd('1120.00') }),null);
  assert.equal(implied('1120.00','120.00','2.00'),null);
  for (const percent of ['11.97','12.03']) assert.equal(implied('1120.00','120.00',percent),null);
  assert.equal(implied('100.00','100.00','12.00'),null);
  assert.equal(impliedEntry({ ...holding('1120.00','120.00','12.00'),market_value:{ amount:'1120.00',currency:'AED' } }),null);
});

test('a period is confirmed only by the same holdings, tab and entry values', () => {
  const first = [holding('1120.00','120.00','12.00')], period = again => confirmReturns(first,again)[0].displayed_return.period;
  assert.equal(period([holding('950.00','-50.00','-5.00')]),'all');
  for (const again of [null,[],[holding('1120.00','3.00','0.27')],[holding('1120.00','120.00','12.00','1d')],
    [holding('1120.00','120.00','12.00','all','ABC')],[{ ...first[0],quantity:'11' }]]) assert.equal(period(again),'unknown');
  // Dollar figures decide. A percentage at the edge of its rounding cannot.
  assert.equal(period([holding('1120.00','120.00','11.90')]),'all');
  // One holding caught between two prices says nothing about the others.
  const both = confirmReturns([...first,holding('50.00','5.00','11.11','all','ABC')],[...first,holding('50.00','4.00','8.70','all','ABC')]);
  assert.deepEqual(both.map(p => p.displayed_return.period),['all','unknown']);
  assert.deepEqual(confirmReturns(first,null)[0].market_value,first[0].market_value);
});

test('a second look at holdings separates new prices from new cash or shares', () => {
  const before = { cash:usd('5.00'),positions:[holding('1120.00','120.00','12.00')] };
  assert.equal(holdingsChange(before,{ cash:usd('5.0'),positions:[holding('1121.00','121.00','12.10')] }),'prices_only');
  assert.equal(holdingsChange(before,{ cash:usd('4.00'),positions:before.positions }),'cash_or_quantities');
  assert.equal(holdingsChange(before,{ cash:usd('5.00'),positions:[{ ...before.positions[0],quantity:'9' }] }),'cash_or_quantities');
  assert.equal(holdingsChange({ ...before,cash:null },before),undefined);
});

const id = 'abcd0123456789ff';
const base = { alias:id,source:'trade',coverage:{},valuation_time:null };
const inventory = { home_balance_reconciled:true };

test('positions show the entry value beside its return, in JSON and in tables', async () => {
  const a = { ...base,balance:usd('1125.00'),cash:usd('5.00'),positions:[holding('1120.00','120.00','12.00')],
    positionsObservedAt:'2026-01-02T10:00:00.000Z',coverage:{ positions:'visible_rows_only',cash:'visible' } };
  const { data } = await positions.call({},{ request:(_k,_r,perform) => perform(async () => ({ inventory,accounts:[a] })) });
  const [row] = data.accounts;
  assert.equal(row.positions_observed_at,'2026-01-02T10:00:00.000Z');
  assert.deepEqual(row.positions[0].implied_entry_value.amount,usd('1000.00'));
  const text = table(data);
  assert.match(text,/All return/);
  assert.match(text,/120\.00 USD \(12\.00%\)/);
  assert.match(text,/1000\.00 USD ± 0\.01/);
  assert.doesNotMatch(text,/object/i);
  a.positions = [holding('1120.00','3.00','0.27','1d')];
  const day = (await positions.call({},{ request:(_k,_r,perform) => perform(async () => ({ inventory,accounts:[a] })) })).data;
  assert.equal('implied_entry_value' in day.accounts[0].positions[0],false);
  assert.match(table(day),/3\.00 USD \(0\.27%\) 1D/);
});

async function history(dates, filters = {}, report = {}) {
  const activity = dates.map(date => ({ date,kind:'Deposit',status:'unknown',amount:usd('5.00') }));
  const a = { ...base,activity,activityComplete:true,activityReport:{ observed:dates.length,unsupported:0 },...report };
  const result = await activities.call({ history:true,...filters },{ request:(_k,_r,perform) => perform(async () => ({ inventory,accounts:[a] })) });
  assert.equal(result.status,'partial',JSON.stringify(result.error));
  return result.data.accounts[0].coverage;
}
const days = ['2026-01-05','2026-01-04','2026-01-03','2026-01-03','2026-01-02'];

test('history says from which date every row is there and where to continue', async () => {
  let c = await history(days);
  assert.deepEqual([c.complete,c.truncated,c.covered_from,c.next_to],[true,false,'2026-01-02',undefined]);
  c = await history(days,{ from:'2026-01-01' });
  assert.equal(c.covered_from,'2026-01-01');
  // The limit can cut a date in half, so that date is read again.
  c = await history(days,{ limit:3 });
  assert.deepEqual([c.truncated,c.covered_from,c.next_to],[true,'2026-01-04','2026-01-03']);
  // One date holds more rows than the limit. Asking again would not help.
  c = await history(days.slice(2),{ limit:1,to:'2026-01-03' });
  assert.deepEqual([c.truncated,c.covered_from,c.next_to],[true,null,undefined]);
  c = await history(days,{},{ activityComplete:false });
  assert.deepEqual([c.complete,c.covered_from,c.next_to],[false,'2026-01-03',undefined]);
});

test('history claims no covered dates after an unreadable row or an unexpected order', async () => {
  assert.equal((await history(days,{},{ activityComplete:false,activityReport:{ observed:6,unsupported:1 } })).covered_from,null);
  assert.equal((await history([...days].reverse(),{ limit:2 })).covered_from,null);
  assert.equal((await history([],{ from:'2026-01-01' })).covered_from,'2026-01-01');
  assert.equal('covered_from' in await history(days,{ history:undefined }),false);
});

test('capabilities say which history each account really has', () => {
  const account = (product, others = []) => {
    const a = { ...base,product,ownership:'Individual',balance:usd('1.00') };
    return result => accountView(a,{ inventory:result,accounts:[a,...others] }).capabilities;
  };
  const pick = c => [c.history,c.value_history,c.activity_history];
  assert.deepEqual(pick(account('Trade')(inventory)),[false,'detail_view','detail_view']);
  assert.deepEqual(pick(account('Invest')(inventory)),[false,'detail_view','detail_view']);
  assert.deepEqual(pick(account('Save+')(inventory)),[false,'unverified','unverified']);
  assert.deepEqual(pick(account('Trade')({})),[false,'unverified','unverified']);
  assert.deepEqual(pick(account('Trade',[{ product:'Trade' }])(inventory)),[false,'unverified','unverified']);
});

test('fresh and cached reads carry returns through the CLI, Node.js and MCP, and the old snapshot stays the same', async t => {
  const home = mkdtempSync(join(tmpdir(),'opensarwa-test-'));
  t.after(() => rmSync(home,{ recursive:true,force:true }));
  const env = { HOME:home,PATH:process.env.PATH,PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH,
    TEST_PAGE:'cards',TEST_RETURNS:'all' };
  const offline = ['--import','./test/offline.js'];
  async function start(args, changes = {}) {
    const child = spawn(process.execPath,[...offline,...args],{ env:{ ...env,...changes },timeout:25_000 });
    let out = '';
    child.stdout.on('data',part => { out += part; });
    child.stderr.on('data',part => {
      if (part.includes('press Enter')) child.stdin.write('\n');
      if (part.includes('Type YES')) child.stdin.write('YES\n');
    });
    await once(child,'close');
    return JSON.parse(out);
  }
  const cli = (args, changes) => start(['src/cli.js',...args],changes);
  await cli(['login']);
  const expected = { symbol:'XYZ',quantity:'2',market_value:usd('50.00'),current_price:usd('25.00'),
    displayed_return:{ amount:usd('1.00'),percent:'2',period:'all' },
    implied_entry_value:{ amount:usd('49.00'),plus_or_minus:usd('0.01'),source:'market_value_minus_all_return' } };
  const { data } = await cli(['positions','list']);
  assert.deepEqual(data.accounts[0].positions,[expected]);
  assert.ok(data.accounts[0].positions_observed_at <= data.retrieved_at);
  const day = (await cli(['positions','list'],{ TEST_RETURNS:'day' })).data.accounts[0].positions[0];
  assert.deepEqual([day.displayed_return.period,'implied_entry_value' in day],['1d',false]);
  const node = await start(['--input-type=module','-e','import {getPortfolio} from "opensarwa";console.log(JSON.stringify(await getPortfolio()))']);
  assert.deepEqual(node.data.accounts[0].positions,[expected]);
  const snapshot = await cli(['snapshot']);
  assert.deepEqual(snapshot.accounts[0].positions,[{ symbol:'XYZ',quantity:'2',market_value:usd('50.00'),current_price:usd('25.00') }]);
  assert.doesNotMatch(JSON.stringify(snapshot),/bserved|holdingsChange/);
  const moved = (await cli(['positions','list'],{ TEST_TIMING:'moving' })).data.accounts[0];
  assert.deepEqual([moved.reconciliation,moved.changed_during_read],['matched_after_refresh','cash_or_quantities']);
  const client = new Client({ name:'returns',version:'1' });
  try {
    await client.connect(new StdioClientTransport({ command:process.execPath,args:[...offline,'src/cli.js','mcp'],env,stderr:'pipe' }));
    const call = async name => (await client.callTool({ name:'sarwa_' + name,arguments:{} })).structuredContent.data;
    const fresh = await call('get_portfolio'), cached = await call('list_positions');
    assert.deepEqual([fresh.freshness.cached,cached.freshness.cached],[false,true]);
    assert.deepEqual(fresh.accounts[0].positions,[expected]);
    assert.deepEqual(cached.accounts[0].positions,[expected]);
    assert.equal(cached.accounts[0].positions_observed_at,fresh.accounts[0].positions_observed_at);
    assert.equal('implied_entry_value' in (await call('get_cash')).accounts[0],false);
  } finally { await client.close(); }
});
