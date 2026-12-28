import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import * as sdk from 'opensarwa';

function isolated(t) {
  const home=mkdtempSync(join(tmpdir(),'opensarwa-live-interface-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const env={PATH:process.env.PATH,HOME:home,PLAYWRIGHT_BROWSERS_PATH:join(home,'no-browsers')};
  const run=(...args)=>{
    const child=spawnSync(process.execPath,['src/cli.js',...args],{env,encoding:'utf8',timeout:10000});
    assert.equal(child.stderr,'');
    assert.ok([0,1].includes(child.status));
    return child.stdout;
  };
  return {env,home,run,json:(...args)=>JSON.parse(run(...args))};
}

test('live configuration uses a separate opt-in server without granting access',t=>{
  const {home,run,json}=isolated(t);
  const args=[resolve('src/cli.js'),'mcp','--live'];
  for (const client of ['claude','cursor','vscode']) {
    const {mcpServers}=json('config',client,'--live');
    assert.deepEqual(Object.keys(mcpServers),['opensarwa-live']);
    assert.deepEqual(mcpServers['opensarwa-live'].args,args);
  }
  const codex=run('config','codex','--live');
  assert.match(codex,/\[mcp_servers\.opensarwa-live\]/);
  assert.ok(codex.includes('args = '+JSON.stringify(args)));
  assert.match(run('config','codex'),/opensarwa-demo/);
  assert.equal(json('config','claude','--trade','--live').reason,'invalid_command');
  assert.equal(json('mcp','--live','--trade').reason,'invalid_command');
  assert.equal(json('mcp','--tools','sarwa_submit_order').reason,'invalid_command');
  assert.deepEqual(readdirSync(home),[]);
});

test('live CLI accepts a ticker and requires a client reference without changing supervised order schemas',t=>{
  const {home,run,json}=isolated(t);
  for (const name of ['preview','submit','list','get','cancel']) {
    const {input}=json('live',name,'--schema');
    assert.equal(input.additionalProperties,false);
    assert.ok(!input.required?.includes('account'));
    if (name==='submit') assert.ok(input.required.includes('client_order_id'));
  }
  assert.ok(json('trade','submit','--schema').input.required.includes('account'));
  const order=['live','submit','xyz','--side','buy','--notional','20'];
  assert.equal(json(...order).error.reason,'invalid_arguments');
  assert.equal(json(...order,'--symbol','ABC').reason,'invalid_command');
  assert.equal(json(...order,'--yes').reason,'invalid_command');
  for (const args of [['live','preview','xyz','--side','buy','--qty','1','--format','table'],
      [...order,'--client-order-id','demo-only']]) {
    const denied=json(...args);
    assert.equal(denied.status,'blocked');
    assert.equal(denied.error.reason,'live_access_required');
  }
  assert.match(run('live','--help'),/live disable/);
  assert.match(run('live','--help'),/without .*confirmation/i);
  assert.match(run('live','submit','--help'),/--client-order-id/);
  for (const group of ['config','mcp','login']) assert.match(run(group,'--help'),/--live/);
  assert.equal(json('login','--live').reason,'terminal_required');
  assert.equal(json('login','--live','--renew').reason,'invalid_command');
  assert.equal(json('live','disable','--yes').reason,'invalid_command');
  assert.deepEqual(readdirSync(home),[]);
});

test('direct mode stays visible in terminal status and can be disabled while preserving the login',async t=>{
  const home=mkdtempSync(join(tmpdir(),'opensarwa-test-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const env={PATH:process.env.PATH,HOME:home,PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH,
    TEST_PAGE:'cards',TEST_TTY:'1'};
  async function run(...args) {
    const child=spawn(process.execPath,['--import','./test/offline.js','src/cli.js',...args],{env,timeout:20000});
    let out='',err='';
    child.stdout.on('data',s=>out+=s);
    child.stderr.on('data',s=>{
      err+=s;
      if (s.includes('press Enter')) child.stdin.write('\n');
      if (s.includes('Type LIVE')) child.stdin.write('LIVE\n');
    });
    assert.equal((await once(child,'close'))[0],0,err);
    return out;
  }
  await run('login','--live');
  assert.match(await run('status'),/without per-order confirmation/i);
  assert.equal(JSON.parse(await run('status','--format','json')).live,true);
  assert.match(await run('live','disable'),/disabled/i);
  assert.deepEqual(JSON.parse(await run('status','--format','json')),{status:'configured',session:'unchecked'});
});

test('direct SDK and MCP clients expose fresh reads and mark both real write tools destructive',async t=>{
  const {home,env,json}=isolated(t);
  const live=sdk.createLiveClient();
  assert.deepEqual(Object.keys(live).sort(),Object.keys(sdk.createTradingClient()).sort());
  for (const name of ['getPortfolio','previewOrder','submitOrder','getOrder','listOrders','cancelOrder']) {
    assert.equal(typeof live[name],'function');
  }
  assert.equal(sdk.createClient().submitOrder,undefined);
  const config=json('config','claude','--live').mcpServers['opensarwa-live'];
  const client=new Client({name:'live-interface',version:'1'});
  try {
    await client.connect(new StdioClientTransport({...config,env,stderr:'pipe'}));
    const {tools}=await client.listTools();
    const get=name=>tools.find(tool=>tool.name==='sarwa_'+name);
    for (const name of ['submit_order','cancel_order']) {
      const tool=get(name);
      assert.deepEqual(tool.annotations,{readOnlyHint:false,destructiveHint:true,openWorldHint:true,idempotentHint:false});
      assert.ok(!tool.inputSchema.required?.includes('account'));
    }
    assert.ok(get('submit_order').inputSchema.required.includes('client_order_id'));
    for (const name of ['get_portfolio','preview_order','get_order','list_orders']) {
      assert.equal(get(name).annotations.readOnlyHint,true);
    }
    for (const name of ['login','disable','disconnect','snapshot']) assert.equal(get(name),undefined);
  } finally { await client.close(); }
  assert.deepEqual(readdirSync(home),[]);
});
