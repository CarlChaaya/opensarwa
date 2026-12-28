// All browser processes run against test/offline.js, inside an empty HOME.
// Only synthetic timings and visit counts leave the process.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {chromium} from 'playwright';
import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StdioClientTransport} from '@modelcontextprotocol/sdk/client/stdio.js';

const root=chromium.executablePath().match(/^(.*)[/\\]chromium-\d+[/\\]/)?.[1];
assert.ok(root,'Install Chrome for Testing with Playwright before running the benchmark.');
const home=mkdtempSync(join(tmpdir(),'opensarwa-test-'));
const log=join(home,'visits');
const env={HOME:home,PATH:process.env.PATH,PLAYWRIGHT_BROWSERS_PATH:root,TEST_PAGE:'cards',TEST_LOG:log,TEST_CASH_SPA:'1'};
const args=['--import','./test/offline.js','src/cli.js'];
const cli=async (...flags)=>{
  const child=spawn(process.execPath,[...args,...flags],{env,timeout:15000});
  let out='';
  child.stdout.on('data',s=>out+=s);
  child.stderr.on('data',s=>{
    if (s.includes('press Enter')) child.stdin.write('\n');
    if (s.includes('Type YES')) child.stdin.write('YES\n');
  });
  assert.equal((await once(child,'close'))[0],0);
  return JSON.parse(out);
};
const homes=()=>readFileSync(log,'utf8').split('\n').filter(s=>s==='/home').length;
const median=async (fn,n)=>{
  const samples=[];
  for(let i=0;i<n;i++) {
    const start=performance.now();
    await fn();
    samples.push(performance.now()-start);
  }
  return +samples.sort((a,b)=>a-b)[Math.floor(n/2)].toFixed(2);
};
const client=new Client({name:'offline-benchmark',version:'1'});
async function read(name,refresh=false) {
  const reply=await client.callTool({name:'sarwa_'+name,arguments:{refresh}});
  assert.equal(reply.structuredContent.status,'partial');
  return reply.structuredContent.data.freshness.cached;
}
try {
  assert.equal((await cli('login')).status,'configured');
  const cold=await median(async()=>assert.equal((await cli('portfolio')).status,'partial'),5);
  await client.connect(new StdioClientTransport({command:process.execPath,args:[...args,'mcp'],env,stderr:'pipe'}));
  const warm=await median(async()=>assert.equal(await read('get_portfolio',true),false),5);
  const before=homes();
  const cached=await median(async()=>assert.equal(await read('get_portfolio'),true),11);
  assert.equal(await read('get_cash'),true);
  assert.equal(await read('list_positions'),true);
  assert.equal(homes(),before);
  for (const name of ['list_accounts','get_cash','list_accounts','get_cash']) {
    await read(name,homes()===before);
  }
  assert.equal(homes()-before,2);
  console.log(JSON.stringify({source:'synthetic_offline',median_ms:{cli_portfolio:cold,mcp_fresh_portfolio:warm,mcp_cached_portfolio:cached},
    extra_visits_after_portfolio:0,home_visits_for_four_alternating_reads:homes()-before},null,2));
} finally {
  await client.close();
  rmSync(home,{force:true,recursive:true});
}
