import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

function fixture(t) {
  const home=mkdtempSync(join(tmpdir(),'opensarwa-test-'));
  t.after(()=>rmSync(home,{recursive:true,force:true}));
  const file=join(home,'.opensarwa','permission.json');
  async function run(action,answer='',page='cards',tty=true) {
    const env={PATH:process.env.PATH,HOME:home,TEST_PAGE:page,TEST_TICKET:'yes',
      PLAYWRIGHT_BROWSERS_PATH:process.env.PLAYWRIGHT_BROWSERS_PATH};
    const script=`import * as session from './src/session.js';
      try { console.log(JSON.stringify(await (${action}))); }
      catch(error) { console.log(JSON.stringify({reason:error.message})); }`;
    const child=spawn(process.execPath,['--import','./test/offline.js','--input-type=module','-e',script,
      'test',tty?'login':'noninteractive'],{env,timeout:20000});
    let output='',prompt='';
    child.stdout.on('data',s=>output+=s);
    child.stderr.on('data',s=>{
      prompt+=s;
      if (s.includes('press Enter')) child.stdin.write('\n');
      if (s.includes('Type YES') || s.includes('Type LIVE')) child.stdin.write(answer+'\n');
    });
    const [code]=await once(child,'close');
    assert.equal(code,0,prompt);
    assert.doesNotMatch(prompt,/PRIVATE|51\.00/);
    return {result:JSON.parse(output),prompt};
  }
  return {run,file,grant:()=>JSON.parse(readFileSync(file,'utf8'))};
}
const enable='session.login(false,false,true)';
const replay='session.withTradeSession(undefined,(_open,id)=>({id}),true)';

test('live login requires a private terminal and a distinct explicit decision for a single verified Trade account',async t=>{
  const {run,grant}=fixture(t);
  assert.equal((await run(enable,'LIVE','cards',false)).result.reason,'terminal_required');
  assert.equal((await run('session.login(true,false,true)')).result.reason,'terminal_required');
  assert.equal((await run(enable,'LIVE','mixed')).result.reason,'trade_account_required');
  assert.equal((await run(enable,'YES')).result.reason,'approval_cancelled');
  assert.equal((await run(replay)).result.reason,'live_access_required');
  const {result,prompt}=await run(enable,'LIVE');
  assert.deepEqual(result,{status:'configured',session:'verified',signed_in:true,live:true});
  assert.match(prompt,/real money/i);
  assert.match(prompt,/without.*confirm/i);
  assert.equal(prompt.split('Type LIVE').length,2);
  assert.doesNotMatch(prompt,/Type YES/);
  const account=grant().live_account;
  assert.match(account,/^[a-f0-9]{16}$/);
  assert.equal((await run(replay)).result.id,account);
  const open='session.withTradeSession(undefined,(open,alias)=>open((_page,validate,id)=>{validate();return {id,alias}}),true)';
  assert.deepEqual((await run(open)).result,{id:account,alias:account});
  assert.equal((await run(open,'','overview')).result.reason,'inventory_changed');
  assert.equal((await run('session.withTradeSession("0000000000000000",()=>false,true)')).result.reason,'trade_account_required');
  assert.equal((await run('session.disconnect()')).result.status,'disconnected');
  assert.equal((await run(replay)).result.reason,'live_access_required');
});

test('a saved sign-in is upgraded in place, never implicitly, and access can be removed offline',async t=>{
  const {run,grant,file}=fixture(t);
  assert.equal((await run('session.login()','YES')).result.status,'configured');
  const original=grant();
  assert.equal((await run(replay)).result.reason,'live_access_required');
  assert.equal((await run(enable,'LIVE','overview')).result.reason,'inventory_changed');
  assert.equal((await run(enable,'NO')).result.reason,'approval_cancelled');
  assert.deepEqual(grant(),original);
  const {result,prompt}=await run(enable,'LIVE');
  assert.deepEqual(result,{status:'configured',session:'verified',live:true});
  assert.match(prompt,/Type LIVE/);
  assert.doesNotMatch(prompt,/press Enter|Type YES/);
  const enabled=grant();
  assert.deepEqual(enabled,{...original,live_account:enabled.live_account});
  assert.equal((await run(enable)).prompt,'');
  assert.equal((await run('session.login()')).result.live,true);
  assert.deepEqual((await run('session.disableLive()','','startup')).result,{status:'configured',session:'unchecked'});
  assert.deepEqual(grant(),original);
  assert.equal((await run(replay)).result.reason,'live_access_required');
  await run(enable,'LIVE');
  assert.equal((await run('session.login(false,true)','YES')).result.live,undefined);
  assert.equal(grant().live_account,undefined);
  assert.notEqual(grant().slot,original.slot);
  writeFileSync(file,JSON.stringify({...grant(),live_account:'malformed'}));
  assert.equal((await run('session.status()')).result.reason,'invalid_approval');
});
