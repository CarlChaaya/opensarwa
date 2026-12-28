import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import * as sdk from 'opensarwa';

const limit = {symbol:'XYZ',side:'buy',qty:'1.005',type:'limit',limit_price:'10.01'};

test('preparing an order computes the gross value exactly and never submits or quotes a fill',async () => {
  const proposal = await sdk.prepareOrder(limit);
  assert.equal(proposal.status,'ok');
  assert.equal(proposal.data.status,'draft');
  assert.equal(proposal.data.submitted,false);
  assert.equal(proposal.data.gross_at_limit.amount,'10.06005');
  assert.equal(proposal.data.gross_at_limit.currency,'USD');
  assert.deepEqual(proposal.data.order,limit);
  const sale = await sdk.prepareOrder({symbol:'XYZ',qty:'1',side:'sell',type:'market'});
  assert.equal(sale.data.gross_at_limit,null);
  assert.equal(sale.data.submitted,false);
  const dollars = await sdk.prepareOrder({symbol:'XYZ',notional:'125.50',side:'buy',type:'market'});
  assert.equal(dollars.data.order.notional,'125.50');
  assert.equal(dollars.data.gross_at_limit,null);
});

test('drafts reject ambiguous instructions, invalid amounts, unknown flags and attempts to submit',async () => {
  for (const change of [{qty:'0'},{qty:'0.0000001'},{qty:'-1'},{qty:'1e7'},{symbol:'!?'},
    {limit_price:undefined},{limit_price:'0.00'},{type:'market'},{notional:'100'},
    {side:'short'},{submit:true},{account:'unapproved'},{qty:undefined,notional:'5.00'},
    {qty:undefined,notional:'-2.00',type:'market',limit_price:undefined}]) {
    const result = await sdk.prepareOrder({...limit,...change});
    assert.equal(result.error.reason,'invalid_arguments');
    assert.equal(result.data,null);
  }
});

test('draft CLI and MCP work without a browser or profile and never expose an approval or submit tool',async t => {
  const home = mkdtempSync(join(tmpdir(),'order-draft-'));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  const env = {PATH:process.env.PATH,HOME:home,PLAYWRIGHT_BROWSERS_PATH:join(home,'no-browsers')};
  const run = (...args) => spawnSync(process.execPath,['src/cli.js',...args],{encoding:'utf8',env}).stdout;
  const flags = Object.entries(limit).flatMap(([name,value]) => ['--'+name.replace('_','-'),value]);
  const result = JSON.parse(run('orders','prepare',...flags));
  assert.equal(result.status,'ok');
  const table = run('orders','prepare',...flags,'--format','table');
  assert.match(table,/not submitted/i);
  assert.match(table,/10.06005 USD/);
  assert.doesNotMatch(table,/filled|executed/i);
  assert.equal(JSON.parse(run('orders','submit',...flags)).reason,'live_trading_unavailable');
  const client = new Client({name:'draft',version:'1'});
  const transport = new StdioClientTransport({command:process.execPath,
    args:['src/cli.js','mcp','--tools','sarwa_prepare_order'],env,stderr:'pipe'});
  try {
    await client.connect(transport);
    const {tools} = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name),['sarwa_prepare_order']);
    assert.equal(tools[0].annotations.readOnlyHint,true);
    assert.equal(tools[0].annotations.openWorldHint,false);
    const output = await client.callTool({name:'sarwa_prepare_order',arguments:limit});
    assert.deepEqual(output.structuredContent,result);
    assert.equal((await client.callTool({name:'sarwa_submit_order',arguments:limit})).isError,true);
  } finally {await client.close();}
  assert.deepEqual(readdirSync(home),[]);
});
