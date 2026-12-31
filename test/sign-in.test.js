// Saved sign-ins: how long they are kept, why one ended and how to recover.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const prefix=['--import','./test/offline.js','src/cli.js'];
const mac={skip:process.platform!=='darwin' && 'guided sign-in uses Mac dialogs'};

function setup(t) {
  const home=mkdtempSync(join(tmpdir(),'opensarwa-test-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const directory=join(home,'.opensarwa');
  const env={HOME:home,PATH:process.env.PATH,PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH,TEST_PAGE:'cards'};
  async function run(args,changes={}) {
    const child=spawn(process.execPath,[...prefix,...args],{env:{...env,...changes},timeout:30000});
    let out='',err='';
    child.stdout.on('data',text=>{out+=text;});
    child.stderr.on('data',text=>{
      err+=text;
      if (text.includes('press Enter')) child.stdin.write('\n');
      if (text.includes('Type YES')) child.stdin.write('YES\n');
      if (text.includes('Type LIVE')) child.stdin.write('LIVE\n');
    });
    await once(child,'close');
    assert.doesNotMatch(out+err,/PRIVATE|https?:\/\/|\.opensarwa/);
    return {...JSON.parse(out),err};
  }
  const grant=()=>readFileSync(join(directory,'permission.json'),'utf8');
  const profiles=()=>readdirSync(directory).filter(name=>name.startsWith('browser'));
  const accounts=changes=>run(['accounts','list'],changes);
  return {home,directory,env,run,grant,profiles,accounts};
}

test('a saved session survives a reload through Login, but only one that returns to the approved page',async t=>{
  const {home,run,accounts}=setup(t);
  await run(['login']);
  assert.equal((await accounts({TEST_BOUNCE:'back'})).status,'partial');
  assert.equal(readFileSync(join(home,'bounces'),'utf8'),'login\n');
  const portfolio=await run(['portfolio'],{TEST_BOUNCE:'back'});
  assert.equal(portfolio.data.accounts[0].positions_reconciled,true);
  for (const TEST_BOUNCE of ['stuck','loop']) {
    const {error,data}=await accounts({TEST_BOUNCE});
    assert.equal(data,null);
    assert.deepEqual([error.reason,error.stage],['sign_in_required','saved_session'],TEST_BOUNCE);
    assert.match(error.message,/Do not retry/);
  }
  assert.equal((await accounts({TEST_BOUNCE:'elsewhere'})).error.reason,'unverified_address');
});

test('a new sign-in counts only after a separate browser has read with it',async t=>{
  const {home,run,grant,profiles,accounts}=setup(t);
  const lost=await run(['login'],{TEST_UNSAVED:'1'});
  assert.deepEqual([lost.reason,lost.stage,lost.error.stage],['sign_in_not_saved','saved_check','saved_check']);
  assert.equal((await run(['status'])).status,'disconnected');
  assert.deepEqual(profiles(),[]);

  const first=await run(['login'],{TEST_UNSTEADY:join(home,'unsteady')});
  assert.deepEqual([first.status,first.session,first.signed_in],['configured','verified',true]);
  assert.match(first.err,/Connected\./);
  assert.doesNotMatch(first.err,/Already/);
  const before=grant(),slots=profiles();
  assert.equal((await run(['login','--renew'],{TEST_UNSAVED:'1'})).reason,'sign_in_not_saved');
  assert.equal(grant(),before);
  assert.deepEqual(profiles(),slots);
  assert.equal((await accounts()).status,'partial');
});

test('signing in again after expiry keeps the account IDs, never direct order access',async t=>{
  const {run,accounts,grant,profiles}=setup(t);
  assert.equal((await run(['login','--live'])).live,true);
  const [{id}]=(await accounts()).data.accounts;
  const slot=profiles();
  const again=await run(['login'],{TEST_BOUNCE:'expired-once'});
  assert.equal(again.signed_in,true);
  assert.equal(again.live,undefined);
  assert.match(again.err,/Direct orders are now off/);
  assert.notDeepEqual(profiles(),slot);
  assert.equal(JSON.parse(grant()).live_account,undefined);
  assert.equal((await accounts()).data.accounts[0].id,id);
  await run(['login','--renew']);
  assert.notEqual((await accounts()).data.accounts[0].id,id);
});

test('guided sign-in says what stopped it and leaves the saved login alone',mac,async t=>{
  const {run,grant,profiles,accounts}=setup(t);
  assert.equal((await run(['login','--guided'],{TEST_GUIDED:'yes'})).session,'verified');
  const before=grant(),slots=profiles();
  const expected={timeout:['sign_in_timeout','sign_in'],close:['approval_cancelled','sign_in'],
    stray:['unverified_address','sign_in'],decline:['approval_cancelled','approval']};
  for (const [TEST_GUIDED,result] of Object.entries(expected)) {
    // The saved session has ended, so each attempt opens the window.
    const {reason,stage,message}=await run(['login','--guided'],{TEST_GUIDED,TEST_BOUNCE:'stuck'});
    assert.deepEqual([reason,stage],result,TEST_GUIDED);
    if (reason==='sign_in_timeout') assert.match(message,/Ask the owner/);
    assert.equal(grant(),before);
    assert.deepEqual(profiles(),slots);
  }
  assert.equal((await accounts()).status,'partial');
});

test('a sign-in page that does not load is reported apart from an expired login',async t=>{
  const {run}=setup(t);
  const slow=await run(['login'],{TEST_PAGE:'timeout'});
  assert.deepEqual([slow.reason,slow.stage],['login_timeout','sign_in_page']);
});

test('doctor shows when the login was saved and last worked, and disconnect forgets it',async t=>{
  const {run,accounts,directory}=setup(t);
  assert.deepEqual([(await run(['doctor'])).signed_in_at,(await run(['doctor'])).last_read_at],[null,null]);
  await run(['login']);
  const first=await run(['doctor']);
  assert.ok(Date.parse(first.signed_in_at)<=Date.parse(first.last_read_at));
  await accounts();
  const second=await run(['doctor']);
  assert.equal(second.signed_in_at,first.signed_in_at);
  assert.ok(Date.parse(second.last_read_at)>Date.parse(first.last_read_at));
  assert.equal((await accounts({TEST_STATUS:'401'})).error.stage,'saved_session');
  assert.equal((await run(['doctor'])).last_read_at,second.last_read_at);
  writeFileSync(join(directory,'session.json'),'damaged');
  assert.equal((await run(['doctor'])).last_read_at,null);
  assert.equal((await accounts()).status,'partial');
  rmSync(join(directory,'session.json'));
  mkdirSync(join(directory,'session.json.next'),{mode:0o755});
  assert.equal((await accounts()).status,'partial');
  rmSync(join(directory,'session.json.next'),{recursive:true});
  await accounts();
  await run(['disconnect']);
  assert.equal(existsSync(join(directory,'session.json')),false);
});

test('an app that quits during a read still lets the site save its renewed login',async t=>{
  const {home,env,run,accounts}=setup(t);
  await run(['login']);
  const renewed=join(home,'renewed'),asked=renewed+'-asked';
  const client=new Client({name:'agent',version:'1'});
  const transport=new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp'],
    env:{...env,TEST_RENEW:renewed},stderr:'pipe'});
  await client.connect(transport);
  const {pid}=transport;
  const call=client.callTool({name:'sarwa_get_portfolio',arguments:{}}).catch(()=>{});
  for (let i=0; i<300 && !existsSync(asked); i++) await delay(20);
  assert.ok(existsSync(asked));
  assert.equal(existsSync(renewed),false);
  process.kill(pid,'SIGTERM');
  const alive=()=>{ try { process.kill(pid,0); return true; } catch { return false; } };
  for (let i=0; i<300 && alive(); i++) await delay(20);
  assert.equal(alive(),false);
  assert.equal(readFileSync(renewed,'utf8'),'stored\n');
  await call;
  await client.close();
  assert.equal((await accounts()).status,'partial');
});
