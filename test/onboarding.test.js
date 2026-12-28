import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import pkg from '../package.json' with {type:'json'};

function local(t) {
  const home = mkdtempSync(join(tmpdir(),'onboarding-'));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  const env = {PATH:process.env.PATH,HOME:home,PLAYWRIGHT_BROWSERS_PATH:join(home,'no-browsers')};
  const run = (...args) => {
    const child = spawnSync(process.execPath,['src/cli.js',...args],{env,encoding:'utf8',timeout:8000});
    assert.equal(child.stderr,'');
    return child.stdout;
  };
  return {env,home,run};
}

test('generated local server configuration uses absolute paths and the chosen access level', t => {
  const {run,home} = local(t);
  const path = resolve('src/cli.js');
  const modes = {
    '--demo':['--demo'],
    '--balances':['--tools','sarwa_list_accounts'],
    '--read':['--tools','sarwa_list_accounts,sarwa_get_account,sarwa_get_cash,sarwa_get_portfolio,sarwa_list_positions,sarwa_list_activities,sarwa_prepare_order'],
    '--paper':['--paper'],
    '--trade':['--trade'],
    '--live':['--live']
  };
  for (const [mode,extra] of Object.entries(modes)) {
    const args = [path,'mcp',...extra];
    const config = JSON.parse(run('config','claude',mode));
    assert.deepEqual(Object.values(config.mcpServers),[{command:process.execPath,args}]);
    if (mode === '--demo') {
      assert.deepEqual(JSON.parse(run('config','cursor')),config);
      const vscode = JSON.parse(run('config','vscode'));
      assert.deepEqual(Object.values(vscode.mcpServers),[{type:'stdio',command:process.execPath,args,tools:['*']}]);
      const toml = run('config','codex');
      assert.ok(toml.includes('[mcp_servers.'+pkg.name+'-demo]'));
      assert.ok(toml.includes('command = '+JSON.stringify(process.execPath)));
      assert.ok(toml.includes('args = '+JSON.stringify(args)));
    }
  }
  for (const args of [['config','other'],['config','codex','--unknown'],['config','cursor','--paper','--balances'],
    ['browser','install','--url','PRIVATE'],['mcp','--demo','--paper']]) {
    assert.equal(JSON.parse(run(...args)).status,'blocked');
  }
  assert.deepEqual(readdirSync(home),[]);
});

test('demo client can actually call the sample tool and cannot open the normal dashboard',async t => {
  const {run,env,home} = local(t);
  const [config] = Object.values(JSON.parse(run('config','claude')).mcpServers);
  const client = new Client({name:'first-use',version:'1'});
  const transport = new StdioClientTransport({...config,env,stderr:'pipe'});
  try {
    await client.connect(transport);
    const {tools} = await client.listTools();
    assert.deepEqual(tools.map(t => t.name),['sarwa_demo_accounts']);
    assert.equal(tools[0].annotations.openWorldHint,false);
    const sample = await client.callTool({name:'sarwa_demo_accounts',arguments:{}});
    assert.equal(sample.structuredContent.data.source,'demo');
    assert.equal(sample.structuredContent.data.accounts.length,3);
    const blocked = await client.callTool({name:'sarwa_snapshot',arguments:{}});
    assert.equal(blocked.isError,true);
  } finally {await client.close();}
  assert.deepEqual(readdirSync(home),[]);
});

test('browser install command resolves the bundled Playwright without downloading during tests', t => {
  const {run,home} = local(t);
  const result = JSON.parse(run('browser','install','--dry-run'));
  assert.equal(result.browser,'chromium');
  assert.equal(result.status,'dry_run');
  assert.deepEqual(readdirSync(home),[]);
});
