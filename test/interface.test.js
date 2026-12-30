import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import pkg from '../package.json' with {type:'json'};

function commands(t) {
  const home = mkdtempSync(join(tmpdir(),'sarwa-interface-'));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  return (...args) => {
    const result = spawnSync(process.execPath,['src/cli.js',...args],{
      env:{PATH:process.env.PATH,HOME:home},encoding:'utf8'
    });
    assert.equal(result.stderr,'');
    for (const path of ['.opensarwa','.opensarwa-paper']) assert.equal(existsSync(join(home,path)),false);
    return result.stdout;
  };
}

test('help and schemas describe optional inputs without opening a store',t => {
  const cli = commands(t);
  const {input} = JSON.parse(cli('paper','orders','submit','--schema'));
  assert.equal(input.required.includes('time_in_force'),false);
  assert.equal(input.additionalProperties,false);
  assert.match(cli('paper','orders','submit','--help'),/--client-order-id/);
  assert.match(cli('activities','list','--help'),/--from/);
  assert.match(cli('demo','--format','table'),/Synthetic/);
  assert.match(cli('positions','list','--help'),/--format/);
  assert.match(cli('paper','accounts','list','--format','table'),/10000.00 USD/);
  assert.match(cli('paper','positions','list','--format','table'),/No entries/);
  assert.equal(cli('--version').trim(),pkg.version);
  assert.equal(JSON.parse(cli('orders','submit')).reason,'live_trading_unavailable');
  assert.equal(JSON.parse(cli('orders','list')).reason,'unsupported_view');
  assert.match(cli('portfolio','history','--help'),/--period <1w\|1m\|3m\|ytd\|1y\|all>/);
});

test('ambiguous or unexpected arguments never start a read', t => {
  const cli = commands(t);
  for (const args of [
    ['activities','list','--limit','3','--limit','4'], ['accounts','list','--url','PRIVATE'],
    ['mcp','--tools','sarwa_paper_submit_order'],['mcp','--tools',''],['paper','login'],
    ['paper','orders','submit','--live','1'],['accounts list'],['accounts','list','--format','xml']
  ]) {
    const raw = cli(...args);
    assert.doesNotMatch(raw,/PRIVATE/);
    assert.equal(JSON.parse(raw).status,'blocked');
  }
});

test('visible cash avoids partial and mixed totals and never includes buying power',async()=>{
  const {visibleCashTotal}=await import('../src/values.js');
  const money=(amount,currency='USD')=>({amount,currency});
  const row=(amount,currency)=>({cash:money(amount,currency),equities_buying_power:money('200.00')});
  assert.deepEqual(visibleCashTotal([row('2.30'),row('0.10')]),money('2.40'));
  assert.deepEqual(visibleCashTotal([row('-2.2','AED'),row('2.10','AED')]),money('-0.10','AED'));
  assert.deepEqual(visibleCashTotal([row('9007199254740993.004'),row('0.006')]),money('9007199254740993.010'));
  assert.equal(visibleCashTotal([]),null);
  assert.equal(visibleCashTotal([row('1'),{cash:null}]),null);
  assert.equal(visibleCashTotal([row('0','AED'),row('2.20')]),null);
});

test('cash table keeps withdrawal amounts from other account types when available',async()=>{
  const {table}=await import('../src/table.js');
  const cash={amount:'100.00',currency:'USD'};
  const save={type:'save',cash,equities_buying_power:null,available_to_withdraw:{...cash,amount:'55.00'}};
  const text=table({accounts:[save],retrieved_at:'2025-03-01T12:00:00Z'});
  assert.match(text,/Withdrawable +55.00 USD/);
  assert.doesNotMatch(text,/buying power|unknown/);
});

test('an unavailable Trade breakdown gives one next step and never substitutes cash or zero',async()=>{
  const {table}=await import('../src/table.js');
  const row={type:'trade',cash:{amount:'35.00',currency:'USD'},equities_buying_power:null,
    crypto_buying_power:null,available_to_withdraw:null,held_for_orders:null};
  const text=table({accounts:[row],retrieved_at:'2025-03-01T12:00:00Z'});
  assert.match(text,/Trade limits unavailable.*Total Cash/);
  assert.doesNotMatch(text,/unknown|0\.00 USD/);
  assert.equal(text.split('35.00 USD').length,2);
});

test('portfolio table explains signed gaps and separates Home and Trade figures',async()=>{
  const {table}=await import('../src/table.js');
  const usd=amount=>({amount,currency:'USD'});
  const account={id:'aa',type:'trade',cash:usd('4.00'),balance:usd('15.00'),balance_source:'home',
    positions:[{symbol:'XYZ',market_value:usd('12.00')}],positions_reconciled:false,
    reconciliation:'balance_changed',balance_difference:usd('-1.00')};
  const render=row=>table({source:'portfolio',accounts:[row],retrieved_at:'2025-03-01T12:00:00Z'});
  assert.match(render(account),/Balance minus cash and visible holdings +-1.00 USD/);
  assert.match(render(account),/balance changed during this read/i);
  assert.match(render(account),/Trade limits unavailable.*Total Cash/);
  const paired=render({...account,balance_source:'trade',home_balance:usd('15.00'),balance:usd('16.00'),
    positions_reconciled:true,reconciliation:'matched',balance_difference:usd('0.00')});
  assert.match(paired,/Trade balance +16.00 USD.*Home +15.00 USD/);
  assert.doesNotMatch(paired,/Balance minus|Do not total/);
});

test('common help commands show a short safe path without needing a profile',t=>{
  const cli=commands(t);
  const welcome=cli('--help');
  assert.match(welcome,/opensarwa portfolio/);
  assert.ok(welcome.split('\n').length<=25);
  assert.match(cli('trade','--help'),/trade preview <ticker>/);
  assert.match(cli('trade','get','--help'),/--client-order-id/);
  assert.match(cli('trade','submit','--help'),/--notional/);
  assert.match(cli('config','--help'),/--read/);
  assert.match(cli('login','--help'),/--renew/);
  assert.match(cli('portfolio','--help'),/--activity-limit/);
  assert.match(cli('paper','--help'),/paper market step/);
  assert.match(cli('mcp','--help'),/--trade/);
  assert.match(cli('accounts','--help'),/accounts list/);
});
