import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import * as sdk from 'opensarwa';

const order={symbol:'XYZ',side:'buy',qty:'2',type:'limit',limit_price:'10.00'};
const flags = args => Object.entries(args).flatMap(([k,v])=>['--'+k.replaceAll('_','-'),v]);

test('trade compatibility reports timing and recognized controls without returning values or opening an order',async t=>{
  const {run,setup,events}=fixture(t);
  const command=['doctor','--trade'];
  assert.equal((await run(command)).result.reason,'permission_required');
  const id=await setup(),before=events().length;
  const {result}=await run(command,'',{TEST_INLINE_MCP:'1'});
  assert.equal(result.status,'checked');
  assert.equal(result.holdings,'matched');
  assert.equal(result.orders,'visible');
  assert.equal(result.order_view,'references');
  assert.deepEqual(Object.keys(result).sort(),[
    'balance_check','balance_source','elapsed_ms','holdings','navigation','order_view','orders','status'
  ]);
  assert.equal(result.navigation,'reload');
  assert.ok(result.elapsed_ms.home>0 && result.elapsed_ms.trade>0);
  assert.equal(result.elapsed_ms.home,result.elapsed_ms.document+result.elapsed_ms.render);
  assert.doesNotMatch(JSON.stringify(result),/XYZ|venue|51\.00|1\.00|PRIVATE/);
  assert.ok(!JSON.stringify(result).includes(id));
  assert.equal(events().slice(before).split('\n').filter(x=>x==='click').length,1);
  assert.equal((await run([...command,'--submit'])).result.reason,'invalid_command');
  const history=await run(command,'',{TEST_TICKET:'history',TEST_INLINE_MCP:'1'});
  assert.equal(history.result.order_view,'orders');
  assert.equal(history.result.orders,'unverified');
  assert.doesNotMatch(JSON.stringify(history.result),/XYZ|venue|100\.00|PRIVATE/);
});

test('ticket diagnostics reveal only layout checks and never enter an amount or change sides',async t=>{
  const {run,setup,events,home}=fixture(t);
  const args=['doctor','--trade','XYZ'];
  assert.equal((await run(args)).result.reason,'permission_required');
  await setup();
  const prior=events().length;
  const {result}=await run(args,'',{TEST_TICKET:'inline'});
  assert.equal(result.status,'checked');
  assert.equal(result.ticket.disabled_action,true);
  assert.ok(Object.values(result.ticket).every(v=>typeof v==='boolean'));
  assert.doesNotMatch(JSON.stringify(result),/XYZ|PRIVATE|100\.00|venue|\$/);
  assert.equal(events().slice(prior).split('\n').filter(x=>x==='click').length,1);
  assert.ok(!readdirSync(home).includes('.opensarwa-orders'));
  assert.equal((await run(['doctor','--trade','XYZ!'])).result.reason,'invalid_arguments');
});

test('the login dialog distinguishes connecting from confirming an order',()=>{
  const dialog=readFileSync('src/confirm.swift','utf8');
  assert.match(dialog,/Each real order or cancellation requires separate confirmation/);
  assert.doesNotMatch(dialog,/No automatic refresh or trading/);
});

test('Orders screen with unselected repeated tab labels and an explicit notice reports only pending scope',async t=>{
  const {run,setup}=fixture(t);
  const account=await setup();
  const {result}=await run(['trade','list','--account',account],'',{TEST_TICKET:'empty'});
  assert.equal(result.status,'partial');
  assert.equal(result.data.complete,false);
  assert.equal(result.data.scope,'pending');
  assert.deepEqual(result.data.orders,[]);
  const {table}=await import('../src/table.js');
  assert.match(table(result.data),/No pending orders.*history/);
  assert.doesNotMatch(table(result.data),/trade get/);
  const check=(await run(['doctor','--trade'],'',{TEST_TICKET:'empty',TEST_INLINE_MCP:'1'})).result;
  assert.equal(check.orders,'empty');
  assert.equal(check.order_view,'pending');
  assert.equal(check.balance_source,'trade');
  const independent=(await run(['doctor','--trade'],'',{TEST_TICKET:'yes',TEST_TIMING:'summary-return',TEST_INLINE_MCP:'1'})).result;
  assert.equal(independent.balance_source,'trade_components');
  assert.equal(independent.balance_check,'deposit_basis_verified');
  assert.equal(independent.holdings,'matched');
  assert.doesNotMatch(JSON.stringify(check),/venue|51\.00/);
});
function fixture(t) {
  const home=mkdtempSync(join(tmpdir(),'opensarwa-test-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const log=join(home,'events');
  const env={HOME:home,PATH:process.env.PATH,PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH,
    TEST_PAGE:'cards',TEST_TICKET:'yes',TEST_LOG:log};
  const prefix=['--import','./test/offline.js','src/cli.js'];
  async function run(args,approval='',changes={}) {
    const child=spawn(process.execPath,[...prefix,...args],{env:{...env,...changes},timeout:30000});
    let out='',err='';
    child.stdout.on('data',chunk=>out+=chunk);
    child.stderr.on('data',chunk=>{
      err+=chunk;
      if (chunk.includes('press Enter')) child.stdin.write('\n');
      if (chunk.includes('Type YES')) child.stdin.write('YES\n');
      if (chunk.includes('Type LIVE')) child.stdin.write(approval+'\n');
      if (chunk.includes('Type SUBMIT')) child.stdin.write(approval+'\n');
      if (chunk.includes('Type CONFIRM')) child.stdin.write((approval==='SUBMIT XYZ'?'CONFIRM XYZ':'')+'\n');
      if (chunk.includes('Type CANCEL')) child.stdin.write(approval+'\n');
    });
    const [code]=await once(child,'close');
    const result=JSON.parse(out);
    assert.equal(code,result.status==='blocked'?1:0);
    const visible = args.at(-1)==='--schema' ? out.replaceAll('https://json-schema.org/draft/2020-12/schema','') : out;
    assert.doesNotMatch(visible+err,/PRIVATE|<script|https?:\/\//);
    return {result,err};
  }
  async function setup() {
    assert.equal((await run(['login'])).result.status,'configured');
    return (await run(['accounts','list'])).result.data.accounts[0].id;
  }
  return {run,env,setup,prefix,home,events:()=>readFileSync(log,'utf8')};
}

test('sell previews preserve sub-cent trade estimates and subtract the fee at the displayed precision',async t=>{
  const {run,setup}=fixture(t);
  await setup();
  const {result}=await run(['trade','preview','XYZ','--side','sell','--qty','0.12345'],'',
    {TEST_TICKET:'inline',TEST_SHARES:'subcent'});
  assert.equal(result.data?.submitted,false);
  assert.equal(result.data.estimated_value.amount,'12.345');
  assert.equal(result.data.estimated_total.amount,'11.345');
  assert.equal(result.data.fee.amount,'1.00');
});

test('direct order operations bind to the authorized account and reject permission flags',async()=>{
  const {tradeOperations}=await import('../src/execution.js');
  const {previewOrder,submitOrder,listOrders,getOrder,cancelOrder}=
    Object.fromEntries(tradeOperations('live').map(op=>[op.method,op]));
  assert.equal(submitOrder.command,'live submit');
  const request={symbol:'xyz',side:'buy',notional:'20',client_order_id:'direct-1'};
  assert.equal(submitOrder.params.parse(request).symbol,'XYZ');
  assert.equal(submitOrder.params.safeParse({...request,client_order_id:undefined}).success,false);
  assert.equal(submitOrder.params.safeParse({...request,live:true}).success,false);
  assert.equal(submitOrder.params.safeParse({...request,confirm:true}).success,false);
  assert.equal(previewOrder.params.safeParse({symbol:'xyz',side:'sell',qty:'0.029015686'}).success,true);
  assert.equal(listOrders.params.safeParse({}).success,true);
  assert.equal(getOrder.params.safeParse({client_order_id:'direct-1'}).success,true);
  assert.equal(cancelOrder.params.safeParse({id:'venue-123'}).success,true);
  assert.equal(tradeOperations()[1].params.safeParse(request).success,false);
});

test('direct CLI submits and cancels without a terminal, sharing the supervised replay journal',async t=>{
  const {run,setup,events}=fixture(t);
  const account=await setup();
  const args=['live','submit','XYZ','--side','buy','--notional','20','--client-order-id','direct-1'];
  assert.equal((await run(args)).result.error?.reason,'live_access_required');
  assert.equal((await run(['login','--live'],'LIVE')).result.live,true);
  assert.equal((await run([...args,'--account','0000000000000000'])).result.error.reason,'trade_account_required');
  const ticket={TEST_TICKET:'inline',TEST_INLINE:'confirm'};
  const {result,err}=await run(args,'',ticket);
  assert.equal(result.data?.order_id,'venue-inline',JSON.stringify(result));
  assert.equal(result.data.account,account);
  assert.equal(result.data.submitted,true);
  assert.equal(result.data.replayed,false);
  assert.doesNotMatch(err,/Type |CONFIRM|SUBMIT/);
  const before=events();
  assert.equal((await run([...args,'--account',account])).result.data.replayed,true);
  assert.equal((await run(['trade',...args.slice(1),'--account',account])).result.data.replayed,true);
  assert.equal((await run(args.map(v=>v==='20'?'21':v))).result.error.reason,'order_conflict');
  assert.equal(events(),before);
  const cancel=['live','cancel','--id','venue-123'];
  assert.equal((await run(cancel)).result.data.status,'cancel_pending');
  assert.equal((await run(cancel)).result.data.replayed,true);
  const stale=args.map(v=>v==='direct-1'?'direct-2':v);
  assert.equal((await run(stale,'',{...ticket,TEST_INLINE:'changed'})).result.error.reason,'order_uncertain');
  const after=events();
  assert.equal((await run(stale)).result.error.reason,'order_uncertain');
  assert.equal(events(),after);
  await run(['live','disable']);
  assert.equal((await run(args)).result.error.reason,'live_access_required');
  assert.equal((await run(cancel)).result.error.reason,'live_access_required');
});

test('opening an interactive review cannot transfer direct access to a different sign-in',async t=>{
  const {run}=fixture(t);
  assert.equal((await run(['login','--live'],'LIVE')).result.live,true);
  const {result,err}=await run(['review','--trade']);
  assert.equal(result.status,'configured');
  assert.equal(result.live,undefined);
  assert.match(err,/direct.*disabled/i);
  assert.equal((await run(['live','list'])).result.error.reason,'live_access_required');
  assert.equal((await run(['accounts','list'])).result.data.accounts.length,1);
});

test('live clients share exact references and a running MCP loses write access immediately on disable',async t=>{
  const {run,env,prefix,events}=fixture(t);
  assert.equal((await run(['login','--live'],'LIVE')).result.live,true);
  const params={...order,client_order_id:'live-agent'};
  const client=new Client({name:'test',version:'1'});
  const transport=new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp','--live'],env,stderr:'pipe'});
  try {
    await client.connect(transport);
    const {tools}=await client.listTools();
    const submit=tools.find(op=>op.name==='sarwa_submit_order');
    assert.equal(submit.annotations.destructiveHint,true);
    assert.equal(submit.inputSchema.required.includes('account'),false);
    assert.match(submit.description,/without.*confirmation/i);
    assert.ok(!tools.some(op=>/enable|login|grant|disable/.test(op.name)));
    const send=async()=> (await client.callTool({name:submit.name,arguments:params})).structuredContent;
    const receipt=await send();
    assert.equal(receipt.data?.order_id,'venue-123',JSON.stringify(receipt));
    const previous=events();
    assert.equal((await send()).data.replayed,true);
    assert.equal(events(),previous);
    const script='import {createLiveClient} from "opensarwa";const api=createLiveClient();'+
      'const input='+JSON.stringify(params)+';'+
      'const result=[await api.submitOrder(input),await api.listOrders(),await api.getOrder({client_order_id:input.client_order_id})];'+
      'console.log(JSON.stringify(result));';
    const child=spawn(process.execPath,['--import','./test/offline.js','--input-type=module','-e',script],{env,timeout:40000});
    let stdout='';
    child.stdout.on('data',part=>stdout+=part);
    const [code]=await once(child,'close');
    assert.equal(code,0);
    const [again,list,detail]=JSON.parse(stdout);
    assert.equal(again.data.replayed,true);
    assert.equal(list.data.orders[0].order_id,receipt.data.order_id);
    assert.equal(detail.data.order_id,receipt.data.order_id);
    assert.equal(detail.data.filled_qty,'0.5');
    await run(['live','disable']);
    assert.equal((await send()).error.reason,'live_access_required');
  } finally {await client.close();}
});

test('trade CLI requires a verified account and a separate exact local approval, survives process restarts', async t=>{
  const {run,setup,events,home}=fixture(t);
  const account=await setup();
  const args={...order,account},id='test-once';
  const preview=await run(['trade','preview',...flags(args)]);
  assert.equal(preview.result.data.submitted,false);
  assert.equal(preview.result.data.fee.amount,'1.00');
  const submit=['trade','submit',...flags({...args,client_order_id:id})];
  const rejected=await run(submit,'YES');
  assert.equal(rejected.result.error.reason,'trade_declined');
  assert.match(rejected.err,/2 shares.*10.00/);
  assert.match(rejected.err,/1.00 USD/);
  assert.equal((await run([...submit,'--yes'])).result.reason,'invalid_command');
  assert.equal((await run(submit,'SUBMIT XYZ',{TEST_TICKET:'wrong'})).result.error.reason,'order_unverified');
  const stale=await run(submit,'SUBMIT XYZ',{TEST_TICKET:'stale'});
  assert.equal(stale.result.error.reason,'order_changed');
  const filled=await run(submit,'SUBMIT XYZ');
  assert.equal(filled.result.status,'ok');
  assert.equal(filled.result.data.order_id,'venue-123');
  assert.equal(filled.result.data.status,'pending');
  assert.equal(filled.result.data.submitted,true);
  assert.equal(filled.result.data.replayed,false);
  const prior=events();
  const again=await run(submit,'SUBMIT XYZ');
  assert.equal(again.result.data.replayed,true);
  assert.equal(again.result.data.order_id,'venue-123');
  assert.equal(events(),prior);
  const conflict=await run(['trade','submit',...flags({...args,side:'sell',client_order_id:id})]);
  assert.equal(conflict.result.error.reason,'order_conflict');
  const dir=join(home,'.opensarwa-orders');
  for (const file of readdirSync(dir)) assert.doesNotMatch(readFileSync(join(dir,file),'utf8'),/XYZ|10\.00|test-once|PRIVATE/);
  await run(['disconnect']);
  assert.equal((await run(submit)).result.error.reason,'permission_required');
});

test('a lost receipt cannot cause a retry, mismatched account IDs and unauthorised profiles fail closed', async t=>{
  const {run,setup,events}=fixture(t);
  const account=await setup();
  const submit=args=>['trade','submit',...flags({...order,account,client_order_id:'lost',...args})];
  assert.equal((await run(submit({account:'0000000000000000'}),'SUBMIT XYZ')).result.error.reason,'trade_account_required');
  assert.equal((await run(submit({}),'SUBMIT XYZ',{TEST_PAGE:'overview'})).result.error.reason,'inventory_changed');
  assert.doesNotMatch(events(),/\/trade/);
  const lost=await run(submit({}),'SUBMIT XYZ',{TEST_TICKET:'lost'});
  assert.equal(lost.result.error.reason,'order_uncertain');
  assert.match(lost.result.error.message,/do not retry/i);
  const prior=events();
  assert.equal((await run(submit({}),'SUBMIT XYZ')).result.error.reason,'order_uncertain');
  assert.equal(events(),prior);
});

test('order lookup reads the actual fill and cancellation does not imply the broker has cancelled', async t=>{
  const {run,setup}=fixture(t);
  const account=await setup();
  const args=flags({account,id:'venue-123'});
  const lookup=await run(['trade','get',...args]);
  assert.equal(lookup.result.data.status,'partially_filled');
  assert.equal(lookup.result.data.order_id,'venue-123');
  assert.equal(lookup.result.data.filled_qty,'0.5');
  assert.equal(lookup.result.data.average_fill_price.amount,'9.98');
  const cancel=['trade','cancel',...args];
  const declined=await run(cancel,'CANCEL venue-1234');
  assert.equal(declined.result.error.reason,'trade_declined');
  assert.match(declined.err,/XYZ/);
  assert.match(declined.err,/0\.5/);
  const accepted=await run(cancel,'CANCEL venue-123');
  assert.equal(accepted.result.data.status,'cancel_pending');
  assert.equal(accepted.result.data.replayed,false);
  assert.equal((await run(cancel)).result.data.replayed,true);
});

test('the SDK and explicit trade MCP mode keep submission out of the default reader',async t=>{
  const {env,prefix,setup,run}=fixture(t);
  assert.equal(sdk.createClient().submitOrder,undefined);
  assert.equal(typeof sdk.createTradingClient().submitOrder,'function');
  const config=(await run(['config','claude','--trade'])).result;
  assert.deepEqual(config.mcpServers['opensarwa-trade'].args.slice(-2),['mcp','--trade']);
  const account=await setup();
  for(const mode of [[],['--trade']]){
    const client=new Client({name:'test',version:'1'});
    const tr=new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp',...mode],env,stderr:'pipe'});
    try {
      await client.connect(tr);
      const {tools}=await client.listTools();
      const submit=tools.find(op=>op.name==='sarwa_submit_order');
      if (!mode.length) { assert.equal(submit,undefined); continue; }
      assert.equal(submit.annotations.readOnlyHint,false);
      assert.equal(submit.annotations.openWorldHint,true);
      assert.equal(submit.annotations.destructiveHint,true);
      assert.equal(tools.find(op=>op.name==='sarwa_cancel_order').annotations.destructiveHint,true);
      assert.equal(tools.find(op=>op.name==='sarwa_get_order').annotations.readOnlyHint,true);
      const args={...order,account};
      const preview=await client.callTool({name:'sarwa_preview_order',arguments:args});
      assert.equal(preview.structuredContent.data.submitted,false);
      const response=await client.callTool({name:'sarwa_submit_order',arguments:{...args,client_order_id:'agent-once'}});
      assert.equal(response.isError,true);
      assert.equal(response.structuredContent.error.reason,process.platform==='darwin'?'trade_declined':'terminal_required');
    } finally {await client.close();}
  }
});

test('scripted command input, approval flags and non-interactive SDK calls cannot grant permission',async t=>{
  const {env}=fixture(t);
  const args={...order,account:'abcd0123456789ff',client_order_id:'no-stdin'};
  for(const cmd of [
    ['src/cli.js','trade','submit',...flags(args)],
    ['--input-type=module','-e','import {createTradingClient} from "opensarwa";console.log(JSON.stringify(await createTradingClient().submitOrder('+JSON.stringify(args)+')));']
  ]) {
    const proc=spawn(process.execPath,cmd,{env});
    let out='';
    proc.stdout.on('data',c=>out+=c);
    proc.stdin.end('SUBMIT XYZ\n');
    await once(proc,'close');
    assert.equal(JSON.parse(out).error.reason,'trade_terminal_required');
  }
});

test('source docs and help distinguish local supervised access from the published read client',async t=>{
  const {run}=fixture(t);
  const readme=['README.md','guides/trading.md','guides/reference.md'].map(f=>readFileSync(f,'utf8')).join('\n');
  for (const op of ['preview','submit','get','cancel']) {
    assert.ok(readme.includes('trade '+op));
    const {result}=await run(['trade',op,'--schema']);
    assert.equal(result.input.required.includes('account'),op!=='preview');
    assert.equal(result.input.additionalProperties,false);
  }
  assert.ok(readme.includes('order_uncertain'));
  assert.ok(readme.includes('mcp --trade'));
  assert.ok(readme.includes('createTradingClient'));
  assert.ok(!readme.includes('OpenSarwa cannot place, change or cancel real orders.'));
});

test('MCP Trade can preview, submit once, look up a partial fill and request cancellation with native decisions',async t=>{
  const {env,prefix,setup,events}=fixture(t);
  const account=await setup();
  const client=new Client({name:'test',version:'1'});
  const tr=new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp','--trade'],
    env:{...env,TEST_TICKET:'accepted'},stderr:'pipe'});
  try {
    await client.connect(tr);
    const call=async (name,args)=>(await client.callTool({name:'sarwa_'+name,arguments:{account,...args}})).structuredContent;
    assert.equal((await call('preview_order',order)).data.submitted,false);
    const submit=()=>call('submit_order',{...order,client_order_id:'mcp-1'});
    const result=await submit();
    if (process.platform!=='darwin') {
      assert.equal(result.error.reason,'terminal_required');
      return;
    }
    assert.equal(result.status,'ok');
    assert.equal(result.data.status,'pending');
    const prior=events();
    assert.equal((await submit()).data.replayed,true);
    assert.equal(events(),prior);
    const key={id:result.data.order_id};
    assert.equal((await call('get_order',key)).data.filled_qty,'0.5');
    assert.equal((await call('cancel_order',key)).data.status,'cancel_pending');
  } finally {await client.close();}
});

test('ticker preview on the inline dollar ticket reads fee, shares and buying power without a buy click',async t=>{
  const {run,setup,events}=fixture(t);
  const account=await setup();
  const {result}=await run(['trade','preview','XYZ','--side','buy','--notional','20'],'',{TEST_TICKET:'inline'});
  assert.equal(result.status,'ok');
  assert.equal(result.data.order.account,account);
  assert.equal(result.data.order.type,'market');
  assert.equal(result.data.estimated_shares,'0.2');
  assert.equal(result.data.fee.amount,'1.00');
  assert.equal(result.data.buying_power.amount,'100.00');
  assert.equal(result.data.submitted,false);
  assert.equal(events().split('\n').filter(e=>e==='click').length,1);
  const again=await run(['trade','preview','XYZ','--side','buy','--notional','20'],'',{TEST_TICKET:'remount'});
  assert.equal(again.result.status,'ok');
  assert.equal(again.result.data.estimated_shares,'0.2');
  const inline=['trade','preview','XYZ','--side','buy','--notional','20'];
  const split=await run(inline,'',{TEST_TICKET:'split'});
  assert.equal(split.result.status,'ok');
  assert.equal(split.result.data.fee.amount,'1.00');
  const accessible=await run(inline,'',{TEST_TICKET:'accessible'});
  assert.equal(accessible.result.status,'ok');
  assert.equal(accessible.result.data.fee.amount,'1.00');
  assert.equal((await run(inline,'',{TEST_TICKET:'duplicate'})).result.error.reason,'trade_fee_unverified');
});

test('headless Home and Trade skip decorative downloads without bypassing the inventory',async t=>{
  const {run,setup,home}=fixture(t);
  await setup();
  const preview=await run(['trade','preview','XYZ','--side','buy','--notional','20'],'',{TEST_TICKET:'inline',TEST_ASSETS:'1'});
  assert.equal(preview.result.status,'ok');
  assert.equal(readdirSync(home).includes('assets'),false);
});

test('Trade navigation reuses an approved Home without a second application load',async t=>{
  const {run,setup,events}=fixture(t);
  await setup();
  const {result}=await run(['trade','preview','XYZ','--side','buy','--notional','20'],'',{TEST_TICKET:'navigation'});
  assert.equal(result.status,'ok');
  assert.equal(result.data.submitted,false);
  assert.doesNotMatch(events(),/\/trade\n/);
  assert.equal(events().split('\n').filter(e=>e==='click').length,2);
  const menu=await run(['trade','preview','XYZ','--side','buy','--notional','20'],'',
    {TEST_TICKET:'navigation',TEST_TRADE_NAV:'menu'});
  assert.equal(menu.result.status,'ok');
  assert.equal(menu.result.data.submitted,false);
  assert.doesNotMatch(events(),/\/trade\n/);
});

test('the inline dollar ticket requires explicit approval, checks funds and replays only a verified receipt',async t=>{
  const {run,setup,events}=fixture(t);
  const account=await setup();
  const submit=['trade','submit','xyz','--side','buy','--notional','20','--account',account,'--client-order-id','inline-once'];
  const screen={TEST_TICKET:'inline',TEST_INLINE:'direct'};
  const clicks=()=>events().split('\n').filter(v=>v==='click').length;
  const declined=await run(submit,'',screen);
  assert.equal(declined.result.error.reason,'trade_declined');
  assert.match(declined.err,/0\.2 shares.*100\.00 USD/);
  assert.match(declined.err,/21\.00 USD/);
  assert.equal(clicks(),1);
  for (const bad of ['short','units','currency']) {
    const n=clicks();
    const fail=await run(submit,'SUBMIT XYZ',{...screen,TEST_INLINE:bad});
    assert.equal(fail.result.error.reason,'order_unverified',bad);
    assert.doesNotMatch(fail.err,/Type SUBMIT/);
    assert.equal(clicks(),n+1);
  }
  for (const edit of ['size','price','replace','challenge']) {
    const n=clicks();
    const fail=await run(submit,'SUBMIT XYZ',{...screen,TEST_INLINE_EDIT:edit});
    assert.equal(fail.result.error.reason,'order_changed',edit);
    assert.equal(clicks(),n+1);
  }
  const before=clicks();
  const {result}=await run(submit,'SUBMIT XYZ',screen);
  assert.equal(result.status,'ok');
  assert.equal(result.data.submitted,true);
  assert.equal(result.data.order_id,'venue-inline');
  assert.equal(result.data.status,'pending');
  assert.equal(clicks(),before+2);
  const visits=events();
  assert.equal((await run(submit,'SUBMIT XYZ',screen)).result.data.replayed,true);
  assert.equal(events(),visits);
});

test('an extra order review needs a separate approval and uncertain inline submissions are never retried',async t=>{
  const {run,setup,events}=fixture(t);
  const account=await setup();
  for (const kind of ['confirm','purchase','purchase-fee','purchase-total','changed','wrong','lost']) {
    const args=['trade','submit',...flags({symbol:'XYZ',type:'market',side:'buy',notional:'20',account,client_order_id:kind})];
    const screen={TEST_TICKET:'inline',TEST_INLINE:kind};
    const n=events().length;
    const {result,err}=await run(args,'SUBMIT XYZ',screen);
    const steps=events().slice(n).split('\n').filter(v=>v==='click');
    if (['confirm','purchase'].includes(kind)) {
      assert.equal(result.status,'ok');
      assert.equal(result.data.order_id,'venue-inline');
      assert.match(err,/Type CONFIRM XYZ/);
      assert.equal(steps.length,3);
    } else {
      assert.equal(result.error.reason,'order_uncertain',kind);
      assert.doesNotMatch(err,/Type CONFIRM/);
      assert.equal(steps.length,2);
      const visits=events();
      assert.equal((await run(args,'SUBMIT XYZ',screen)).result.error.reason,'order_uncertain');
      assert.equal(events(),visits);
    }
  }
});

for (const mode of ['trade','live']) test('a synthetic round trip uses only the receipt quantity in '+mode+' mode',async t=>{
  const {run,setup,events}=fixture(t);
  const grant=mode==='live' ? {} : {account:await setup()};
  if (mode==='live') assert.equal((await run(['login','--live'],'LIVE')).result.live,true);
  const approval=mode==='live' ? '' : 'SUBMIT XYZ';
  const buy={...grant,side:'buy',symbol:'XYZ',notional:'20',client_order_id:'test-entry'};
  const screen={TEST_TICKET:'inline',TEST_INLINE:'filled'};
  const order=[mode,'submit',...flags(buy)];
  const entry=(await run(order,approval,screen)).result.data;
  assert.equal(entry.status,'filled');
  assert.equal(entry.filled_qty,'0.200001234');
  assert.equal(entry.average_fill_price.amount,'100.00');
  const before=events();
  assert.deepEqual((await run(order)).result.data,{...entry,replayed:true});
  assert.equal(events(),before);
  const sell={...grant,side:'sell',symbol:'XYZ',qty:entry.filled_qty};
  const exit={TEST_TICKET:'inline',TEST_SHARES:'filled'};
  const check=(await run([mode,'preview',...flags(sell)],'',exit)).result.data;
  assert.equal(check.order.qty,entry.filled_qty);
  assert.equal(check.order.account,entry.account);
  assert.equal(check.submitted,false);
  const close=[mode,'submit',...flags({...sell,client_order_id:'test-exit'})];
  if (mode==='trade') assert.equal((await run(close,'',exit)).result.error.reason,'trade_declined');
  const receipt=(await run(close,approval,exit)).result.data;
  assert.equal(receipt.account,entry.account);
  assert.equal(receipt.status,'filled');
  assert.equal(receipt.filled_qty,entry.filled_qty);
  assert.notEqual(receipt.order_id,entry.order_id);
  const after=events();
  assert.deepEqual((await run(close)).result.data,{...receipt,replayed:true});
  assert.equal(events(),after);
});

test('sell preview distinguishes a plain action, a missing selector and a verified side switch',async t=>{
  const {run,setup,events,home}=fixture(t);
  await setup();
  const args=['trade','preview','XYZ','--side','sell','--qty','0.2'];
  const verified=['sibling-pair','accessible-pair','accessible-submit','state-pair','labelled-pair','radio','pressed','not-selected'];
  const unverified=['second-action','wrong-group','mixed-toggle','plain','unlabelled-pair','ready-buy','detached','duplicate-pair','both-active','both-inactive',
    'contradictory-side','actionable','extra-input'];
  for (const [kind,reason] of [...verified.map(kind=>[kind,null]),...unverified.map(kind=>[kind,'trade_side_unverified']),
      ['absent','trade_sell_unavailable'],['disabled','trade_sell_unavailable'],
      ['contradictory-mode','trade_ticket_unavailable'],['prefilled','trade_ticket_unavailable']]) {
    const prior=events().length;
    const {result}=await run(args,'',{TEST_TICKET:'inline',TEST_SHARES:kind});
    if (reason) assert.equal(result.error?.reason,reason,kind);
    else {
      assert.equal(result.data?.submitted,false,kind);
      assert.equal(result.data.available_shares,'5',kind);
      assert.equal(result.data.estimated_value.amount,'20.00',kind);
    }
    assert.equal(events().slice(prior).split('\n').filter(x=>x==='click').length,reason ? 1 : 2,kind);
  }
  assert.ok(!readdirSync(home).includes('.opensarwa-orders'));
});

test('inline share orders require the right side, explicit unit selectors and sufficient shares',async t=>{
  const {run,setup,events}=fixture(t);
  const account=await setup();
  for (const kind of ['buy','sell','short']) {
    const side=kind==='buy'?'buy':'sell';
    const fields={symbol:'XYZ',side,type:'market',account,qty:'0.2'};
    const screen={TEST_TICKET:'inline',TEST_SHARES:kind};
    const preview=await run(['trade','preview',...flags(fields)],'',screen);
    assert.equal(preview.result.status,'ok');
    assert.equal(preview.result.data.submitted,false);
    assert.equal(preview.result.data.estimated_value.amount,'20.00');
    if (side==='sell') assert.equal(preview.result.data.available_shares,kind==='short'?'0.1':'5');
    const n=events().length;
    const {result,err}=await run(['trade','submit',...flags({...fields,client_order_id:'shares-'+kind})],'SUBMIT XYZ',screen);
    if (kind==='short') {
      assert.equal(result.error.reason,'order_unverified');
      assert.doesNotMatch(err,/Type SUBMIT/);
      assert.equal(events().slice(n).split('\n').filter(v=>v==='click').length,2);
    } else {
      assert.equal(result.data.order_id,'shares-1');
      assert.match(err,side==='sell'?/Estimated proceeds after fee 19.00 USD/:/Estimated total including fee 21.00 USD/);
    }
  }
});

test('the trading SDK and MCP can refresh positions after a supervised inline order without enabling writes in read mode',async t=>{
  const {env,prefix,setup,events}=fixture(t);
  const account=await setup();
  const live=sdk.createTradingClient();
  for (const method of ['listAccounts','getAccount','listPositions','listActivities','getCash','submitOrder']) {
    assert.equal(typeof live[method],'function',method);
  }
  const client=new Client({name:'test',version:'1'});
  const tr=new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp','--trade'],
    env:{...env,TEST_TICKET:'inline',TEST_INLINE:'direct',TEST_INLINE_MCP:'1'},stderr:'pipe'});
  try {
    await client.connect(tr);
    const {tools}=await client.listTools();
    for(const name of ['sarwa_get_account','sarwa_list_positions','sarwa_list_activities','sarwa_get_cash']){
      assert.equal(tools.find(op=>op.name===name)?.annotations.readOnlyHint,true,name);
    }
    assert.equal(tools.find(op=>op.name==='sarwa_snapshot'),undefined);
    const call=async (name,params)=>(await client.callTool({name:'sarwa_'+name,arguments:{account,...params}})).structuredContent;
    const instruction={symbol:'XYZ',side:'buy',type:'market',notional:'20'};
    assert.equal((await call('preview_order',instruction)).data.submitted,false);
    assert.equal(events().split('\n').filter(e=>e==='click').length,1);
    const send=()=>call('submit_order',{...instruction,client_order_id:'agent-inline'});
    const result=await send();
    if (process.platform!=='darwin') return assert.equal(result.error.reason,'terminal_required');
    assert.equal(result.data.order_id,'venue-inline');
    const after=events();
    assert.equal((await send()).data.replayed,true);
    assert.equal(events(),after);
    assert.equal((await call('list_accounts',{account:undefined})).data.freshness.cached,false);
    const current=await call('list_positions',{refresh:true});
    assert.equal(current.data.freshness.cached,false);
    assert.equal(current.data.accounts[0].positions_reconciled,true);
  } finally {await client.close();}
});

test('order recovery uses the client reference to fetch fresh status without resending',async t=>{
  const {setup,run,events}=fixture(t);
  const account=await setup();
  const ref={account,client_order_id:'recover'};
  const get=['trade','get',...flags(ref)];
  assert.equal((await run(get)).result.error.reason,'order_reference_unknown');
  assert.equal((await run([...get,'--id','venue-123'])).result.error.reason,'invalid_arguments');
  assert.equal((await run(['trade','get','--account',account])).result.error.reason,'invalid_arguments');
  const sent=await run(['trade','submit',...flags({...order,...ref})],'SUBMIT XYZ');
  assert.equal(sent.result.data.status,'pending');
  const n=events().length;
  const current=await run(get);
  assert.equal(current.result.data.order_id,'venue-123');
  assert.equal(current.result.data.status,'partially_filled');
  assert.equal(current.result.data.client_order_id,'recover');
  assert.equal(events().slice(n).split('\n').filter(v=>v==='click').length,2);
  const other=await run(['trade','get',...flags({...ref,account:'0000000000000000'})]);
  assert.equal(other.result.error.reason,'order_reference_unknown');
  const wrong=await run(get,'',{TEST_TICKET:'wrong'});
  assert.equal(wrong.result.error.reason,'order_reference_conflict');
  assert.equal(wrong.result.data,null);
  await run(['disconnect']);
  assert.equal((await run(get)).result.error.reason,'permission_required');
});

test('visible order references are read without opening a row and uncertainty is never resolved by guessing',async t=>{
  const {run,setup,events}=fixture(t);
  const account=await setup();
  const ref={account,client_order_id:'missing'};
  const lost=await run(['trade','submit',...flags({...order,...ref})],'SUBMIT XYZ',{TEST_TICKET:'lost'});
  assert.equal(lost.result.error.reason,'order_uncertain');
  const before=events();
  const result=await run(['trade','get',...flags(ref)]);
  assert.equal(result.result.error.reason,'order_uncertain');
  assert.equal(before,events());
  const listed=await run(['trade','list','--account',account]);
  assert.equal(listed.result.status,'partial');
  assert.equal(listed.result.data.complete,false);
  assert.deepEqual(listed.result.data.orders,[{order_id:'venue-123'},{order_id:'venue-1234'}]);
  assert.equal(events().slice(before.length).split('\n').filter(v=>v==='click').length,1);
  assert.equal((await run(['trade','list','--account',account],'',{TEST_TICKET:'duplicate-order'})).result.error.reason,'order_unverified');
  assert.equal((await run(['trade','get',...flags(ref)])).result.error.reason,'order_uncertain');
});

test('trading clients offer matching symbol defaults, recovery, order listing and account reads',async t=>{
  const {run,env,prefix,setup}=fixture(t);
  const account=await setup();
  assert.equal(typeof sdk.createTradingClient().listOrders,'function');
  assert.equal(typeof sdk.createTradingClient().getPortfolio,'function');
  const client=new Client({name:'recovery',version:'1'});
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp','--trade'],env,stderr:'pipe'}));
    const {tools}=await client.listTools();
    for (const name of ['sarwa_list_orders','sarwa_get_portfolio','sarwa_get_order']) assert.equal(tools.find(t=>t.name===name)?.annotations.readOnlyHint,true);
    const submit=tools.find(t=>t.name==='sarwa_submit_order');
    assert.ok(!submit.inputSchema.required.includes('type'));
    const sent=await run(['trade','submit',...flags({...order,account,client_order_id:'mcp-recovery'})],'SUBMIT XYZ');
    assert.equal(sent.result.data.status,'pending');
    const call=async (name,args)=>(await client.callTool({name:'sarwa_'+name,arguments:{account,...args}})).structuredContent;
    assert.equal((await call('list_orders',{})).data.orders.length,2);
    assert.equal((await call('get_order',{client_order_id:'mcp-recovery'})).data.status,'partially_filled');
  } finally {await client.close();}
});

test('previews use the same financial checks as submission without reserving an order ID or pressing Buy',async t=>{
  const {setup,run,events,home}=fixture(t);
  await setup();
  const preview=['trade','preview','--symbol','xyz','--side','buy','--notional','20'];
  for(const [kind,expected] of [['direct','passed'],['short','insufficient_buying_power'],['units','trade_estimate_unverified']]){
    const n=events().length;
    const {result,err}=await run(preview,'',{TEST_TICKET:'inline',TEST_INLINE:kind});
    if (kind==='units') assert.equal(result.error.reason,expected);
    else {
      assert.equal(result.data.checks,expected);
      assert.equal(result.data.estimated_total.amount,'21.00');
      assert.equal(result.data.submitted,false);
      assert.equal(result.data.order.symbol,'XYZ');
    }
    assert.doesNotMatch(err,/Type SUBMIT/);
    assert.equal(events().slice(n).split('\n').filter(s=>s==='click').length,1);
    assert.ok(!readdirSync(home).includes('.opensarwa-orders'));
  }
});

test('account capabilities reflect the selected server and only the verified Trade account',async t=>{
  const {env,prefix,setup}=fixture(t);
  await setup();
  for (const mode of [[],['--trade']]) {
    const client=new Client({name:'capabilities',version:'1'});
    try{
      await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp',...mode],env,stderr:'pipe'}));
      const result=(await client.callTool({name:'sarwa_list_accounts',arguments:{}})).structuredContent;
      const trade=result.data.accounts[0];
      assert.equal(trade.capabilities.trading,mode.length>0);
      assert.equal(trade.capabilities.orders,mode.length>0);
    }finally{await client.close();}
  }
  const code=`
    import assert from 'node:assert/strict';
    import {createTradingClient,listAccounts} from 'opensarwa';
    const client=createTradingClient();
    const a=(await client.listAccounts()).data.accounts[0];
    assert.equal(a.capabilities.trading,true);
    assert.equal((await listAccounts()).data.accounts[0].capabilities.trading,false);
  `;
  const child=spawn(process.execPath,['--import','./test/offline.js','--input-type=module','-e',code],{env});
  assert.equal((await once(child,'close'))[0],0);
});

test('a quote needs a verified login, takes a ticker and leaves no order record',async t=>{
  const {setup,run,home}=fixture(t);
  assert.equal((await run(['trade','quote','XYZ'])).result.error.reason,'permission_required');
  await setup();
  const ticket={TEST_TICKET:'inline'};
  const {result}=await run(['trade','quote','xyz'],'',ticket);
  assert.equal(result.status,'ok',JSON.stringify(result.error));
  assert.equal(result.data.symbol,'XYZ');
  assert.deepEqual(result.data.price,{amount:'100.00',currency:'USD'});
  assert.match(result.data.retrieved_at,/Z$/);
  assert.equal((await run(['live','quote','XYZ'],'',ticket)).result.error.reason,'live_access_required');
  assert.equal((await run(['trade','quote','XYZ!'],'',ticket)).result.error.reason,'invalid_arguments');
  assert.ok(!readdirSync(home).includes('.opensarwa-orders'));
});

test('read-only clients quote prices between other reads and still have no order tools',async t=>{
  const {setup,home,env,prefix}=fixture(t);
  await setup();
  const changes={...env,TEST_TICKET:'inline'};
  const client=new Client({name:'reads',version:'1'});
  const invoke=async (name,args={})=>(await client.callTool({name,arguments:args})).structuredContent;
  try{
    await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp'],env:changes,stderr:'pipe'}));
    const {tools}=await client.listTools();
    for (const name of ['sarwa_get_quote','sarwa_get_price_history','sarwa_get_options']) {
      assert.equal(tools.find(tool=>tool.name===name)?.annotations.readOnlyHint,true,name);
    }
    assert.ok(tools.every(({name})=>!/submit|cancel|preview/.test(name)));
    // Every call uses the same saved login, so none may be turned away.
    const results=await Promise.all([invoke('sarwa_list_accounts'),invoke('sarwa_get_quote',{symbol:'XYZ'}),
      invoke('sarwa_list_accounts',{refresh:true}),invoke('sarwa_get_quote',{symbol:'XYZ'})]);
    assert.deepEqual(results.map(r=>r.error),[null,null,null,null]);
    assert.equal(results[1].data.price.amount,'100.00');
    assert.equal((await invoke('sarwa_list_accounts')).error,null);
  }finally{await client.close();}
  const code=`
    import assert from 'node:assert/strict';
    import {createClient,getQuote} from 'opensarwa';
    const client=createClient();
    const [accounts,quote]=await Promise.all([client.listAccounts(),client.getQuote({symbol:'XYZ'})]);
    assert.equal(accounts.error,null);
    assert.equal(quote.data.price.amount,'100.00');
    assert.equal(client.submitOrder,undefined);
    await client.close();
    assert.equal((await client.getQuote({symbol:'XYZ'})).error.reason,'client_closed');
    assert.equal((await getQuote({symbol:'XYZ'})).data.price.amount,'100.00');
  `;
  const child=spawn(process.execPath,['--import','./test/offline.js','--input-type=module','-e',code],{env:changes,stdio:'inherit'});
  assert.equal((await once(child,'close'))[0],0);
  assert.ok(!readdirSync(home).includes('.opensarwa-orders'));
});

test('price history and portfolio history work through the CLI and MCP without an order record',async t=>{
  const {setup,run,home,env,prefix}=fixture(t);
  assert.equal((await run(['trade','history','XYZ'])).result.error.reason,'permission_required');
  const account=await setup();
  const price={TEST_TICKET:'inline',TEST_CHART:'price'};
  const {result}=await run(['trade','history','xyz','--period','1y'],'',price);
  assert.equal(result.status,'ok',JSON.stringify(result.error));
  assert.equal(result.data.symbol,'XYZ');
  assert.equal(result.data.points.length,12);
  assert.deepEqual(result.data.points[0],{date:'2026-01-05',price:{amount:'100.00',currency:'USD'}});
  assert.equal((await run(['trade','history','XYZ','--period','6h'],'',price)).result.error.reason,'chart_period_unavailable');
  assert.equal((await run(['trade','history','XYZ','--period','9y'],'',price)).result.error.reason,'invalid_arguments');
  assert.equal((await run(['live','history','XYZ'],'',price)).result.error.reason,'live_access_required');
  const value=(await run(['portfolio','history','--period','3m'],'',{TEST_CHART:'portfolio'})).result;
  assert.equal(value.status,'ok',JSON.stringify(value.error));
  assert.equal(value.data.account,account);
  assert.equal(value.data.points.length,12);
  assert.deepEqual(value.data.points[1],{date:'2026-01-06',balance:{amount:'101.25',currency:'USD'},earnings:{amount:'-1.50',currency:'USD'}});
  const client=new Client({name:'test',version:'1'});
  try{
    await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp'],env:{...env,TEST_CHART:'portfolio'},stderr:'pipe'}));
    const answer=(await client.callTool({name:'sarwa_get_portfolio_history',arguments:{period:'1y'}})).structuredContent;
    assert.deepEqual(answer.data?.points,value.data.points,JSON.stringify(answer));
  }finally{await client.close();}
  assert.ok(!readdirSync(home).includes('.opensarwa-orders'));
});

test('cancellation accepts the caller reference only for the same recorded order',async t=>{
  const {setup,run,events}=fixture(t);
  const account=await setup();
  const ref={account,client_order_id:'mine'};
  const cancel=['trade','cancel',...flags(ref)];
  assert.equal((await run(cancel)).result.error.reason,'order_reference_unknown');
  assert.equal((await run([...cancel,'--id','venue-123'])).result.error.reason,'invalid_arguments');
  assert.equal((await run(['trade','cancel','--account',account])).result.error.reason,'invalid_arguments');
  assert.equal((await run(['trade','submit',...flags({...order,...ref})],'SUBMIT XYZ')).result.data.order_id,'venue-123');
  assert.equal((await run(cancel,'',{TEST_TICKET:'wrong'})).result.error.reason,'order_reference_conflict');
  const done=await run(cancel,'CANCEL venue-123');
  assert.equal(done.result.data?.status,'cancel_pending',JSON.stringify(done.result));
  assert.equal(done.result.data.order_id,'venue-123');
  const before=events();
  // Both forms name one cancellation, so neither can send it again.
  assert.equal((await run(cancel)).result.data.replayed,true);
  assert.equal((await run(['trade','cancel',...flags({account,id:'venue-123'})])).result.data.replayed,true);
  assert.equal(events(),before);
  const lost=await run(['trade','submit',...flags({...order,account,client_order_id:'lost'})],'SUBMIT XYZ',{TEST_TICKET:'lost'});
  assert.equal(lost.result.error.reason,'order_uncertain');
  assert.equal((await run(['trade','cancel',...flags({account,client_order_id:'lost'})])).result.error.reason,'order_uncertain');
});
