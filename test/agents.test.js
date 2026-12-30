// Agents issue parallel calls, give up on slow ones and act on error fields.
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { table } from '../src/table.js';

const unknownAccount='0000000000000000';
const prefix=['--import','./test/offline.js','src/cli.js'];

function isolated(t,changes={}) {
  const home=mkdtempSync(join(tmpdir(),'opensarwa-test-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const env={HOME:home,PATH:process.env.PATH,PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH,
    TEST_PAGE:'cards',TEST_LOG:join(home,'events'),...changes};
  async function login(...flags) {
    const child=spawn(process.execPath,[...prefix,'login',...flags],{env,timeout:20000});
    child.stderr.on('data',text=>{
      if (text.includes('press Enter')) child.stdin.write('\n');
      if (text.includes('Type YES')) child.stdin.write('YES\n');
      if (text.includes('Type LIVE')) child.stdin.write('LIVE\n');
    });
    assert.equal((await once(child,'close'))[0],0);
  }
  async function connect(...flags) {
    const client=new Client({name:'agent',version:'1'});
    await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp',...flags],env,stderr:'pipe'}));
    return {client,call:async(name,args={},options)=>
      (await client.callTool({name:'sarwa_'+name,arguments:args},undefined,options)).structuredContent};
  }
  const cli=(...args)=>{
    const {stdout,status}=spawnSync(process.execPath,['src/cli.js',...args],{env,encoding:'utf8',timeout:10000});
    return {status,result:JSON.parse(stdout)};
  };
  return {env,home,login,connect,cli};
}

test('parallel paper calls wait for each other within and across processes',async t=>{
  const {env}=isolated(t);
  const script='import {createPaperClient} from "opensarwa";const c=createPaperClient({persistent:true});'+
    'const all=await Promise.all([c.advanceMarket(),c.advanceMarket(),c.listAccounts(),c.listPositions(),c.getPortfolioHistory()]);'+
    'console.log(JSON.stringify(all.map(r=>r.error?.reason ?? r.status)));';
  const outputs=await Promise.all(Array.from({length:3},async()=>{
    const child=spawn(process.execPath,['--input-type=module','-e',script],{env,timeout:15000});
    let out='';
    child.stdout.on('data',part=>out+=part);
    await once(child,'close');
    return JSON.parse(out);
  }));
  assert.deepEqual(outputs.flat(),Array(15).fill('ok'));
  const book=JSON.parse(readFileSync(join(env.HOME,'.opensarwa-paper','book.json'),'utf8'));
  assert.equal(book.events.length,6);
});

test('one unknown account ID does not fail the other queued reads',async t=>{
  const {login,connect}=isolated(t);
  await login();
  const {client,call}=await connect();
  try {
    const [first,wrong,last]=await Promise.all([
      call('list_accounts'),call('get_account',{account:unknownAccount}),call('list_accounts',{refresh:true})]);
    assert.equal(wrong.error.reason,'account_not_found');
    assert.equal(first.status,'partial');
    assert.equal(last.status,'partial',JSON.stringify(last.error));
    // The reader stays usable after rejecting the call.
    assert.equal((await call('list_accounts')).data.freshness.cached,true);
  } finally {await client.close();}
});

test('trading servers queue parallel reads and never queue a real order behind them',async t=>{
  const {home,login,connect}=isolated(t,{TEST_TICKET:'inline',TEST_INLINE:'plain'});
  await login('--live');
  const {client,call}=await connect('--live');
  try {
    const reads=[call('list_accounts'),call('list_accounts')];
    const order=await call('submit_order',{symbol:'XYZ',side:'buy',notional:'20',client_order_id:'not-queued'});
    assert.equal(order.error?.reason,'busy');
    assert.equal(existsSync(join(home,'.opensarwa-orders')),false);
    assert.deepEqual((await Promise.all(reads)).map(r=>r.error?.reason ?? r.status),['partial','partial']);
  } finally {await client.close();}
});

test('an order the client has cancelled or timed out is never sent afterwards',async t=>{
  const {env,home,login,connect}=isolated(t,{TEST_TICKET:'inline',TEST_INLINE:'plain'});
  await login('--live');
  const {client,call}=await connect('--live');
  const order={symbol:'XYZ',side:'buy',notional:'20',client_order_id:'gave-up'};
  const trades=()=>existsSync(env.TEST_LOG) && readFileSync(env.TEST_LOG,'utf8').split('\n').includes('/trade');
  try {
    const stop=new AbortController();
    const pending=call('submit_order',order,{signal:stop.signal}).catch(error=>error);
    for (const end=Date.now()+15000;!trades();) {
      assert.ok(Date.now()<end,'The ticket never opened.');
      await delay(10);
    }
    stop.abort();
    assert.ok(await pending instanceof Error);
    for (const end=Date.now()+20000;existsSync(join(home,'.opensarwa','busy'));) {
      assert.ok(Date.now()<end,'The abandoned request never ended.');
      await delay(20);
    }
    assert.equal(existsSync(join(home,'.opensarwa-orders')),false,'The abandoned order was sent.');
    // Nothing was reserved. The same reference still works when asked again.
    const sent=await call('submit_order',order);
    assert.equal(sent.data?.order_id,'venue-inline',JSON.stringify(sent.error));
    assert.equal(sent.data.replayed,false);
  } finally {await client.close();}
});

test('an order is not sent after its client disconnects',async t=>{
  const {env,home,login,connect}=isolated(t,{TEST_TICKET:'inline',TEST_INLINE:'plain'});
  await login('--live');
  const {client,call}=await connect('--live');
  const pending=call('submit_order',{symbol:'XYZ',side:'buy',notional:'20',client_order_id:'gone'}).catch(error=>error);
  const opened=()=>existsSync(env.TEST_LOG) && readFileSync(env.TEST_LOG,'utf8').split('\n').includes('/trade');
  for (const end=Date.now()+15000;!opened();) {
    assert.ok(Date.now()<end,'The ticket never opened.');
    await delay(10);
  }
  await client.close();
  assert.ok(await pending instanceof Error);
  assert.equal(existsSync(join(home,'.opensarwa-orders')),false);
});

test('every CLI failure has the same error object and names the fields to correct',t=>{
  const {cli}=isolated(t);
  for (const args of [['nonsense'],['accounts','list','--url','PRIVATE'],['snapshot'],['live','list']]) {
    const {status,result}=cli(...args);
    assert.equal(status,1);
    assert.equal(result.status,'blocked');
    assert.equal(typeof result.error?.reason,'string',args.join(' '));
    assert.equal(typeof result.error.message,'string');
    if (result.reason) assert.equal(result.reason,result.error.reason);
  }
  const fields=(...args)=>{
    const {result}=cli(...args);
    assert.equal(result.error.reason,'invalid_arguments');
    assert.doesNotMatch(JSON.stringify(result),/PRIVATE/);
    return result.error.fields;
  };
  assert.deepEqual(fields('accounts','get'),['account']);
  assert.deepEqual(fields('activities','list','--limit','5000','--from','PRIVATE'),['from','limit']);
  assert.deepEqual(fields('live','submit','XYZ','--side','hold','--notional','20'),['client_order_id','side']);
  // Valid fields in an invalid combination: explain the rule instead.
  const {result}=cli('live','preview','XYZ','--side','sell','--notional','20');
  assert.match(result.error.message,/share quantity/i);
});

test('an unset paper field is shown as none, not as missing data',()=>{
  const text=table({source:'paper',tick:1,order:{id:'a',status:'pending',rejection:null,replaces:null}});
  assert.match(text,/Rejection +none/);
  assert.doesNotMatch(text,/unknown/);
});

test('help is available as a word and for each command group',t=>{
  const {env}=isolated(t);
  const run=(...args)=>spawnSync(process.execPath,['src/cli.js',...args],{env,encoding:'utf8'}).stdout;
  assert.equal(run('help'),run('--help'));
  for (const group of ['positions','activities']) assert.match(run(group,'--help'),new RegExp('opensarwa '+group+' list'));
  assert.match(run('trade','preview','XYZ','--help'),/--notional/);
});

test('each server tells a new agent how to use its mode',async t=>{
  const {connect}=isolated(t);
  for (const [flag,expected] of [['--demo',/Fictional/],['--paper',/Simulated/],['--trade',/confirms each order.*order_uncertain/],
    ['--live',/without another confirmation.*order_uncertain/]]) {
    const {client}=await connect(flag);
    try {
      assert.match(client.getInstructions(),expected);
      assert.match(client.getInstructions(),/Check status first/);
    } finally {await client.close();}
  }
  const {client}=await connect();
  try {
    assert.match(client.getInstructions(),/Read-only/);
    assert.doesNotMatch(client.getInstructions(),/submit|Real money/);
    assert.match(client.getInstructions(),/sarwa_get_portfolio/);
  } finally {await client.close();}
  const balances=await connect('--tools','sarwa_list_accounts');
  try { assert.doesNotMatch(balances.client.getInstructions(),/sarwa_/); }
  finally {await balances.client.close();}
});

test('a login the site is renewing is saved before the browser closes or parks',async t=>{
  const {env,home,login,connect}=isolated(t);
  env.TEST_RENEW=join(home,'renewed');
  await login();
  const stored=()=>existsSync(env.TEST_RENEW) ? readFileSync(env.TEST_RENEW,'utf8').trim().split('\n').length : 0;
  const child=spawn(process.execPath,[...prefix,'accounts','list'],{env,timeout:20000});
  assert.equal((await once(child,'close'))[0],0);
  assert.equal(stored(),1);
  const {client,call}=await connect();
  try {
    assert.equal((await call('list_accounts')).status,'partial');
    assert.equal(stored(),2);
  } finally {await client.close();}
});

test('every command explains itself with --help instead of running or failing',() => {
  const help = execFileSync(process.execPath,['src/cli.js','--help'],{encoding:'utf8'});
  const home = mkdtempSync(join(tmpdir(),'opensarwa-test-'));
  try {
    for (const command of ['demo','login','verify','status','doctor','disconnect','snapshot','review','config','mcp',
      'accounts','portfolio','cash','positions','activities','orders','paper','trade','live','live disable','browser','browser install']) {
      for (const flag of ['--help','-h']) {
        const text = execFileSync(process.execPath,['src/cli.js',...command.split(' '),flag],{encoding:'utf8',env:{PATH:process.env.PATH,HOME:home}});
        assert.ok(text.includes('opensarwa '+command.split(' ')[0]),command);
        assert.doesNotMatch(text,/"status"/,command);
      }
    }
    assert.deepEqual(readdirSync(home),[]);
    assert.match(help,/Append --help to a command/);
  } finally { rmSync(home,{recursive:true,force:true}); }
});
