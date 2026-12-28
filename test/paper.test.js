import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import * as api from 'opensarwa';

const account = 'paper-usd';
const order = {account,symbol:'TEST',side:'buy',qty:'6.25',type:'market',client_order_id:'order-1'};
const key = {account,id:'order-1'};
function data(result) {
  assert.equal(result.status,'ok',JSON.stringify(result.error));
  assert.equal(result.schema_version,1);
  assert.equal(result.data.source,'paper');
  return result.data;
}

test('a preview changes nothing, repeats cannot duplicate a fill and partial fills reconcile exactly', async () => {
  const paper = api.createPaperClient();
  const {client_order_id,...preview} = order;
  const estimate = data(await paper.previewOrder(preview));
  assert.equal(estimate.fee.amount,'1.56');
  assert.equal(data(await paper.listOrders()).orders.length,0);
  const pending = data(await paper.submitOrder(order)).order;
  assert.equal(pending.status,'pending');
  assert.equal(data(await paper.getAccount({account})).account.buying_power.amount,'9373.44');
  assert.deepEqual(data(await paper.submitOrder(order)).order,pending);
  assert.equal((await paper.submitOrder({...order,qty:'3'})).error.reason,'order_conflict');
  await paper.advanceMarket();
  const partial = data(await paper.getOrder(key)).order;
  assert.equal(partial.status,'partially_filled');
  assert.equal(partial.filled_qty,'5');
  assert.equal(partial.fee.amount,'1.25');
  await paper.advanceMarket();
  const filled = data(await paper.submitOrder(order)).order;
  assert.equal(filled.status,'filled');
  assert.equal(filled.filled_qty,'6.25');
  assert.equal(filled.fee.amount,'1.57');
  assert.equal(data(await paper.listPositions()).positions[0].quantity,'6.25');
  assert.equal(data(await paper.listActivities()).activity.length,2);
  assert.equal(data(await paper.getAccount({account})).account.cash.amount,'9372.18');
  assert.equal(data(await paper.getPortfolioHistory()).history.length,3);
  assert.equal((await paper.cancelOrder(key)).error.reason,'order_closed');
  assert.equal(data(await paper.listOrders({status:'open'})).orders.length,0);
  assert.equal(data(await api.createPaperClient().listOrders()).orders.length,0);
});

test('cancel, replace, buying power, reserved shares, expiration and atomic failed replacement', async () => {
  const paper = api.createPaperClient();
  const low = {...order,qty:'1',type:'limit',limit_price:'90.00'};
  assert.equal(data(await paper.submitOrder(low)).order.status,'pending');
  const replace = {...key,qty:'2',limit_price:'100.00',client_order_id:'order-2'};
  assert.equal((await paper.replaceOrder({...replace,qty:'200'})).error.reason,'insufficient_cash');
  assert.equal(data(await paper.getOrder(key)).order.status,'pending');
  const next = data(await paper.replaceOrder(replace)).order;
  assert.equal(next.replaces,key.id);
  assert.deepEqual(data(await paper.replaceOrder(replace)).order,next);
  assert.equal(data(await paper.getOrder(key)).order.status,'replaced');
  await paper.advanceMarket();
  const sell = {...order,side:'sell',qty:'1.25',client_order_id:'sell-1'};
  assert.equal(data(await paper.submitOrder(sell)).order.status,'pending');
  assert.equal(data(await paper.submitOrder({...sell,client_order_id:'sell-2'})).order.rejection,'insufficient_shares');
  await paper.advanceMarket();
  assert.equal(data(await paper.listPositions()).positions[0].quantity,'0.75');
  assert.equal(data(await paper.submitOrder({...order,qty:'101',client_order_id:'huge'})).order.rejection,'insufficient_cash');
  const cancel = {account,id:'cancel'};
  await paper.submitOrder({...low,client_order_id:cancel.id});
  assert.equal(data(await paper.cancelOrder(cancel)).order.status,'cancelled');
  assert.equal(data(await paper.cancelOrder(cancel)).order.status,'cancelled');
  await paper.submitOrder({...low,client_order_id:'expire'});
  await paper.advanceMarket();
  await paper.advanceMarket();
  assert.equal(data(await paper.getOrder({account,id:'expire'})).order.status,'expired');
});

test('invalid or live requests never enter a paper book', async () => {
  const paper = api.createPaperClient();
  for (const patch of [{qty:'0'}, {qty:1},{qty:'-1'},{qty:'1e5'},{type:'limit'},{limit_price:'1.00'},
    {symbol:'OTHER'},{client_order_id:''},{account:'live'},{live:true},{qty:'0.0000001'}]) {
    assert.equal((await paper.submitOrder({...order,...patch})).error.reason,'invalid_arguments');
  }
  assert.equal(data(await paper.listOrders()).orders.length,0);
  assert.equal((await paper.getOrder(key)).error.reason,'order_not_found');
});

test('lost response, partial cancellation and overlapping submissions preserve one order and one fill', async () => {
  const paper = api.createPaperClient();
  await Promise.all([paper.submitOrder(order),paper.submitOrder(order)]);
  assert.equal(data(await paper.listOrders()).orders.length,1);
  await paper.advanceMarket();
  const [cancelled] = await Promise.all([paper.cancelOrder(key),paper.advanceMarket()]);
  assert.equal(data(cancelled).order.status,'cancelled');
  const retry = data(await paper.submitOrder(order)).order;
  assert.equal(retry.status,'cancelled');
  assert.equal(retry.filled_qty,'5');
  assert.equal(data(await paper.listActivities()).activity.length,1);
  assert.equal(data(await paper.getAccount({account})).account.buying_power.amount,'9498.75');
});

test('GTC orders survive the close and volume is shared in submission order',async () => {
  const paper = api.createPaperClient();
  const hold = {...order,type:'limit',limit_price:'80.00',time_in_force:'gtc'};
  await paper.submitOrder(hold);
  await paper.submitOrder({...order,client_order_id:'first',qty:'4.5'});
  await paper.submitOrder({...order,client_order_id:'second',qty:'1'});
  await paper.advanceMarket();
  assert.deepEqual(data(await paper.listActivities()).activity.map(f => f.quantity),['4.5','0.5']);
  for (let i=0;i<3;i++) await paper.advanceMarket();
  assert.equal(data(await paper.getOrder(key)).order.status,'pending');
  assert.equal(data(await paper.getOrder({account,id:'second'})).order.status,'filled');
});

test('paper CLI persists across restarts, shares its book with isolated MCP, and never opens a browser', async t => {
  const home = mkdtempSync(join(tmpdir(),'sarwa-paper-test-'));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  const env = {PATH:process.env.PATH,HOME:home,PLAYWRIGHT_BROWSERS_PATH:join(home,'no-browser')};
  const cli = (...args) => {
    const {status,stdout,stderr} = spawnSync(process.execPath,['src/cli.js',...args],{env,encoding:'utf8'});
    assert.equal(stderr,'');
    const output = JSON.parse(stdout);
    assert.equal(status,output.status === 'blocked' ? 1 : 0);
    return output;
  };
  const args = ['orders','submit','--account',account,'--symbol','TEST','--side','buy','--qty','1',
    '--type','market','--client-order-id','repeat'];
  assert.equal(cli(...args).status,'blocked');
  assert.equal(cli('paper',...args,'--live').status,'blocked');
  assert.equal(data(cli('paper',...args)).order.status,'pending');
  assert.equal(data(cli('paper',...args)).order.status,'pending');
  assert.equal(data(cli('paper','orders','list')).orders.length,1);
  assert.equal(existsSync(join(home,'.opensarwa')),false);
  const file = join(home,'.opensarwa-paper','book.json');
  assert.equal(statSync(file).mode & 0o777,0o600);
  const client = new Client({name:'paper-test',version:'1'});
  const transport = new StdioClientTransport({command:process.execPath,args:['src/cli.js','mcp','--paper'],env,stderr:'pipe'});
  try {
    await client.connect(transport);
    const {tools} = await client.listTools();
    assert.ok(tools.every(tool => tool.name.startsWith('sarwa_paper_') && tool.outputSchema));
    assert.equal(tools.find(tool => tool.name === 'sarwa_paper_submit_order').annotations.readOnlyHint,false);
    const step = await client.callTool({name:'sarwa_paper_advance_market',arguments:{}});
    assert.equal(data(step.structuredContent).tick,1);
    const get = await client.callTool({name:'sarwa_paper_get_order',arguments:{account,id:'repeat'}});
    assert.equal(data(get.structuredContent).order.status,'filled');
    assert.deepEqual(JSON.parse(get.content[0].text),get.structuredContent);
  } finally { await client.close(); }
  assert.equal(data(cli('paper',...args)).order.status,'filled');
  assert.equal(data(cli('paper','activities','list')).activity.length,1);
  assert.doesNotMatch(readFileSync(file,'utf8'),/https?:|cookie|profile/);
  const corrupted = '{"version":1,"events":[{"method":"PRIVATE","args":{}}]}';
  writeFileSync(file,corrupted);
  const failed = cli('paper',...args);
  assert.equal(failed.error.reason,'invalid_paper_book');
  assert.equal(failed.data,null);
  assert.doesNotMatch(JSON.stringify(failed),/PRIVATE/);
  assert.equal(readFileSync(file,'utf8'),corrupted);
});
