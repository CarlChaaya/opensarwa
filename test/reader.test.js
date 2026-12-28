import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { activities } from '../src/reads.js';

test('one portfolio read covers narrower portfolio and activity requests without leaking account data', async t=>{
  const home=mkdtempSync(join(tmpdir(),'opensarwa-test-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const env={HOME:home,PATH:process.env.PATH,PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH,
    TEST_PAGE:'combined',TEST_LOG:join(home,'visits'),TEST_CASH_SPA:'1'};
  const args=['--import','./test/offline.js','src/cli.js'];
  const login=spawn(process.execPath,[...args,'login'],{env,timeout:20000});
  login.stderr.on('data',msg=>{
    if (msg.includes('press Enter')) login.stdin.write('\n');
    if (msg.includes('Type YES')) login.stdin.write('YES\n');
  });
  assert.equal((await once(login,'close'))[0],0);
  const client=new Client({name:'portfolio-reuse',version:'1'});
  const call=async(name,filters={})=>(await client.callTool({name:'sarwa_'+name,arguments:filters})).structuredContent.data;
  const visits=()=>readFileSync(env.TEST_LOG,'utf8').split('\n').filter(path=>path==='/home').length;
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args:[...args,'mcp'],env,stderr:'pipe'}));
    const all=await call('get_portfolio',{activity_limit:5});
    const trade=all.accounts.find(a=>a.type==='trade'),account=trade.id;
    const scoped=await call('get_portfolio',{account});
    assert.equal(scoped.freshness.cached,true);
    assert.equal(scoped.retrieved_at,all.retrieved_at);
    assert.equal(scoped.overview_at,all.overview_at);
    assert.equal(scoped.account_filter,account);
    assert.equal(scoped.overall_balance,null);
    assert.deepEqual(scoped.visible_cash_total,trade.cash);
    assert.deepEqual(scoped.accounts.map(a=>a.id),[account]);
    assert.equal('activity' in scoped.accounts[0],false);
    assert.equal('activity_coverage' in scoped.accounts[0],false);
    const smaller=await call('get_portfolio',{activity_limit:1});
    assert.ok(smaller.accounts.every(a=>a.activity.length===1));
    assert.equal(smaller.accounts.find(a=>a.type==='invest').activity_coverage.truncated,true);
    assert.equal(smaller.accounts.find(a=>a.type==='trade').activity_coverage.truncated,false);
    const recent=await call('list_activities',{account});
    assert.equal(recent.freshness.cached,true);
    assert.equal(recent.retrieved_at,all.retrieved_at);
    assert.deepEqual(recent.accounts,[{id:account,source:trade.source,activity:trade.activity,coverage:trade.activity_coverage}]);
    assert.equal(visits(),1);
    await call('get_portfolio',{activity_limit:1,refresh:true});
    assert.equal((await call('list_activities',{limit:2})).freshness.cached,false);
    // The new activity observation must retire the older truncated rows.
    assert.equal((await call('get_portfolio',{activity_limit:1})).freshness.cached,false);
    await call('get_portfolio',{account,refresh:true});
    assert.equal((await call('get_portfolio')).freshness.cached,false);
    assert.equal((await call('list_activities',{account})).freshness.cached,false);
  } finally {await client.close();}
});

test('date filtering never guesses about activity outside a cached prefix',async()=>{
  const id='abcd0123456789ff', retrieved_at='2026-01-01T00:00:00Z';
  const first={date:'2025-02-28T23:00:00-05:00',kind:'Buy',status:'unknown',indistinguishable:true,
    amount:{amount:'-2.50',currency:'USD'}};
  const row={id,source:'trade',activity:[first,first],activity_coverage:{
    accepted:3,observed:4,unsupported:1,ambiguous:2,truncated:true,complete:false}};
  const project=async filters=>activities.call(filters,{
    request:(_key,_refresh,_read,fromPortfolio)=>fromPortfolio?.({retrieved_at,account_filter:id,accounts:[row]}) ?? 'miss'
  });
  assert.equal(await project({}),'miss');
  assert.equal(await project({account:id,limit:3}),'miss');
  assert.equal(await project({account:id,from:'2025-03-01'}),'miss');
  assert.equal(await project({account:id,to:'2025-02-28',limit:2}),'miss');
  const prefix=await project({account:id,limit:2});
  assert.deepEqual(prefix.data.accounts[0].activity,[first,first]);
  const filtered=await project({account:id,from:'2025-02-28',to:'2025-02-28',limit:1});
  assert.deepEqual(filtered.data.accounts[0],{id,source:'trade',activity:[first],coverage:row.activity_coverage});
  assert.equal(filtered.data.retrieved_at,retrieved_at);
  row.activity.push({...first,date:'2025-02-27',indistinguishable:undefined});
  row.activity_coverage.truncated=false;
  const empty=await project({account:id,from:'2025-03-01'});
  assert.deepEqual(empty.data.accounts[0].activity,[]);
  assert.deepEqual(empty.data.accounts[0].coverage,row.activity_coverage);
});
