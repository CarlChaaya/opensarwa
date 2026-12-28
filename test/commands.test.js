import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const home = mkdtempSync(join(tmpdir(), 'opensarwa-test-'));
const directory = join(home, '.opensarwa');
after(() => rmSync(home, { force: true, recursive: true }));
let revision = dirname(chromium.executablePath());
while (!/^chromium-\d+$/.test(basename(revision))) {
  assert.notEqual(revision, dirname(revision));
  revision = dirname(revision);
}
const env = { PATH: process.env.PATH, HOME: home, PLAYWRIGHT_BROWSERS_PATH: dirname(revision) };
const prefix = ['--import', './test/offline.js', 'src/cli.js'];

async function command(args, extra = {}, fixture = true, checkPrompt) {
  const child = spawn(process.execPath, [...(fixture ? prefix : ['src/cli.js']), ...args], {
    env: { ...env, ...extra }, timeout: 25_000
  });
  let out = '', err = '';
  child.stdout.on('data', chunk => { out += chunk; });
  child.stderr.on('data', chunk => {
    err += chunk;
    if (chunk.includes('press Enter')) child.stdin.write('\n');
    if (chunk.includes('Type YES')) {
      if (extra.TEST_CONFIRM === 'EOF') child.stdin.end();
      else child.stdin.write((extra.TEST_CONFIRM ?? 'YES') + '\n');
    }
  });
  const [code] = await once(child, 'close');
  assert.doesNotMatch(out + err, /PRIVATE|https?:\/\/|\.opensarwa/);
  checkPrompt?.(err);
  const result = JSON.parse(out);
  assert.equal(code, result.status === 'blocked' ? 1 : 0);
  return result;
}

test('default CLI never launches, validates arguments, and creates no private state', async () => {
  for (const [args, expected] of [
    [['status'], 'disconnected'], [['review'], 'terminal_required'], [['snapshot'], 'permission_required'], [['login'], 'permission_required'],
    [['login','--confirm-permission'], 'terminal_required'], [['snapshot','https://example.invalid/PRIVATE'], 'invalid_command'],
    [['mcp', '--port', '9999'], 'invalid_command'], [['disconnect'], 'disconnected']
  ]) {
    const result = await command(args, {}, false);
    assert.equal(result.reason ?? result.status, expected);
  }
  assert.equal(existsSync(directory), false);
  symlinkSync(home, directory);
  assert.equal((await command(['snapshot'], {}, false)).reason, 'unsafe_storage');
  unlinkSync(directory);
});

test('approval identifies missing ownership without suggesting an unknown product or sharing private labels', async () => {
  const reject = (page, check) => command(['verify','--confirm-permission'],
    {TEST_PAGE:page,TEST_CONFIRM:'NO'},true,check);
  await reject('overview', prompt => {
    assert.match(prompt,/Trade \(ownership unverified\), Invest \(ownership unverified\)/);
    assert.doesNotMatch(prompt,/unknown|Risk|USD|\$/);
  });
  await reject('dashboard', prompt => {
    assert.match(prompt,/Trade \(Individual\), Save\+ \(Joint\), Invest \(Individual\), Invest \(Corporate\)/);
  });
});

test('one-time verification uses a nonpersistent context and returns only safe checks', async () => {
  const run = extra => command(['verify','--confirm-permission'],{TEST_PAGE:'cards',...extra});
  assert.equal((await run({TEST_CONFIRM:'NO'})).reason,'approval_cancelled');
  const result = await run({});
  assert.deepEqual(result,{
    status:'checked',session:'closed',home_balance_reconciled:true,home_earnings_reconciled:true,
    checks:[{source:'trade',positions:'matched',activity:'visible',ambiguous:false,unsupported:false}]
  });
  const mismatch = await run({TEST_TIMING:'mismatch'});
  assert.equal(mismatch.checks[0].positions,'mismatch');
  assert.doesNotMatch(JSON.stringify(mismatch),/XYZ|USD|\.00|[a-f0-9]{16}/);
  assert.equal(existsSync(directory),false);
  assert.equal((await command(['verify','--confirm-permission'],{},false)).reason,'terminal_required');
});

test('one-time check covers Invest panels and Trade together and reports the last step without account data', async () => {
  const visits = join(home,'temporary-visits');
  const result = await command(['verify','--confirm-permission'],{TEST_PAGE:'combined',TEST_LOG:visits},true,prompt => {
    assert.match(prompt,/Checking Invest holdings[\s\S]*Checking Trade holdings[\s\S]*Checking recent activity/);
    assert.doesNotMatch(prompt,/XYZ|USD|\$|accountNumber/);
  });
  assert.equal(result.status,'checked');
  assert.deepEqual(result.checks.map(c => [c.source,c.positions,c.activity]),
    [['invest','matched','visible'],['trade','matched','visible']]);
  assert.deepEqual(readFileSync(visits,'utf8').trim().split('\n'),[
    'opened','/login','closed','opened','/home','/trade','closed',
    'opened','/home','/trade/transactions','closed'
  ]);
  assert.equal(existsSync(directory),false);
});

test('one-time checks report progress after approval and time out if a read stops responding', async () => {
  const check = (extra, prompt) => command(['verify','--confirm-permission'],
    {TEST_PAGE:'cards', ...extra},true,prompt);
  const result = await check({TEST_VERIFY_STALL:'1'}, prompt => {
    assert.match(prompt,/Checking balances and holdings/);
    assert.doesNotMatch(prompt,/Checking recent activity|XYZ|USD|\$/);
  });
  assert.equal(result.reason,'timeout');
  assert.equal(existsSync(directory),false);
  await check({}, prompt => assert.match(prompt,/Checking balances and holdings[\s\S]*Checking recent activity/));
  await check({TEST_CONFIRM:'NO'}, prompt => assert.doesNotMatch(prompt,/Checking balances|Checking recent activity/));
});

test('interactive setup, independent CLI and MCP reads, expiry, changed inventory and local disconnect', async () => {
  for (const TEST_CONFIRM of ['NO', 'EOF']) {
    const cancelled = await command(['login', '--confirm-permission'], { TEST_CONFIRM });
    assert.equal(cancelled.reason, 'approval_cancelled');
    assert.equal((await command(['snapshot'])).reason, 'permission_required');
  }
  assert.equal((await command(['login', '--confirm-permission'])).status, 'configured');
  assert.equal((await command(['status'])).session, 'unchecked');
  const grant = join(directory, 'permission.json');
  assert.equal(lstatSync(directory).mode & 0o777, 0o700);
  assert.equal(lstatSync(grant).mode & 0o777, 0o600);
  assert.doesNotMatch(readFileSync(grant, 'utf8'), /PRIVATE|1200\.01000|Trade|USD|Joint|Individual/);
  const result = await command(['snapshot']);
  assert.equal(result.status, 'partial');
  assert.equal(result.accounts[0].balance.amount, '1200.01000');
  for (const [TEST_STATUS, reason] of [['401', 'sign_in_required'], ['403', 'sign_in_required'], ['503', 'unavailable']]) {
    const failure = await command(['snapshot'], { TEST_STATUS });
    assert.equal(failure.reason, reason);
    assert.equal(failure.accounts, undefined);
  }
  assert.equal((await command(['snapshot'], { TEST_PAGE: 'expired' })).reason, 'sign_in_required');
  assert.equal((await command(['snapshot'], { TEST_PAGE: 'changed' })).reason, 'inventory_changed');
  for (const TEST_PAGE of ['redirect', 'popup', 'reload']) {
    assert.equal((await command(['snapshot'], { TEST_PAGE })).reason, 'unverified_address', TEST_PAGE);
  }

  const client = new Client({ name: 'offline-test', version: '0.1.0' });
  const transport = new StdioClientTransport({
    command: process.execPath, args: [...prefix, 'mcp'], stderr: 'pipe',
    env: { ...env, TEST_AMOUNT: 'USD 1,210.03' }
  });
  let err = '';
  transport.stderr.on('data', chunk => { err += chunk; });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.ok(tools.some(t => t.name === 'sarwa_snapshot'));
    assert.equal(tools[0].annotations.readOnlyHint, true);
    assert.equal(tools[0].inputSchema.additionalProperties, false);
    const name = 'sarwa_snapshot';
    const invalid = await client.callTool({ name, arguments: { url: 'https://example.invalid/PRIVATE' } });
    assert.equal(invalid.isError, true);
    assert.doesNotMatch(JSON.stringify(invalid), /PRIVATE/);
    const update = await client.callTool({ name, arguments: {} });
    assert.equal(update.isError, false);
    assert.equal(update.structuredContent.accounts[0].balance.amount, '1210.03');
    assert.deepEqual(update.structuredContent.accounts.map(a => a.alias), result.accounts.map(a => a.alias));
    assert.doesNotMatch(JSON.stringify(update), /PRIVATE/);
    assert.equal((await command(['disconnect'])).status, 'disconnected');
    assert.equal(existsSync(grant), false);
    assert.equal(existsSync(join(directory, 'browser')), false);
    const revoked = await client.callTool({ name, arguments: {} });
    assert.equal(revoked.isError, true);
    assert.equal(revoked.structuredContent.reason, 'permission_required');
    assert.equal((await command(['snapshot'])).reason, 'permission_required');
  } finally { await client.close(); }
  assert.equal(err, '');
});

test('one approval supports Home, Trade and transactions in a new process', async () => {
  const fixture = { TEST_PAGE:'cards' };
  assert.equal((await command(['login', '--confirm-permission'], fixture)).status, 'configured');
  const result = await command(['snapshot'], fixture);
  assert.equal(result.status, 'partial');
  assert.equal(result.inventory.home_balance_reconciled, true);
  const [trade] = result.accounts;
  assert.equal(trade.positions_reconciled, true);
  assert.equal(trade.positions[0].symbol, 'XYZ');
  assert.equal(trade.activity[0].amount.amount, '-50.00');
  assert.equal(trade.cash.amount, '1.00');
  assert.equal((await command(['disconnect'])).status, 'disconnected');
});

test('accounts list uses only one approved overview, checks totals, and never opens a detail', async () => {
  const fixture = { TEST_PAGE:'overview', TEST_LOG:join(home,'visits') };
  assert.equal((await command(['login', '--confirm-permission'], fixture)).status, 'configured');
  const result = await command(['accounts','list'], fixture);
  assert.equal(result.status, 'partial');
  assert.equal(result.schema_version, 1);
  assert.equal(result.data.source, 'home');
  assert.deepEqual(result.data.overall_balance, { amount:'61.00', currency:'USD' });
  assert.equal(result.data.inventory.home_balance_reconciled, true);
  assert.deepEqual(result.data.accounts.map(a => a.type), ['trade','invest']);
  assert.equal(result.data.accounts[0].capabilities.positions, 'detail_view');
  assert.equal(result.data.accounts[1].capabilities.trading, false);
  assert.deepEqual(result.data.accounts.map(a => a.valuation_time), [null, null]);
  assert.ok(result.data.omitted.includes('activity'));
  assert.equal(readFileSync(fixture.TEST_LOG, 'utf8'), '/home\n');
  const failure = await command(['accounts','list'], { ...fixture, TEST_MISMATCH:'1' });
  assert.equal(failure.status, 'blocked');
  assert.equal(failure.error.reason, 'balance_mismatch');
  assert.equal(failure.data, null);
  await command(['disconnect']);
});

test('library, CLI and MCP share validated summaries, skip embedded tables and report revocation', async () => {
  const extra = { TEST_NO_DETAILS:'1' };
  await command(['login','--confirm-permission']);
  const result = await command(['accounts','list'], extra);
  assert.equal(result.status, 'partial');
  const {accounts, overall_balance} = result.data;
  assert.equal(accounts.length, 4);
  assert.equal(overall_balance, null);
  assert.equal(accounts[0].balance.amount, '1200.01000');
  assert.equal(accounts[1].balance.amount, '0');
  assert.equal(accounts[1].variant, 'Save+');
  assert.equal(accounts[1].capabilities.activity, 'embedded_only');
  assert.equal(accounts[1].ownership, 'Joint');
  assert.equal(accounts[0].coverage.valuation_time, 'visible');
  for (const a of accounts) {
    assert.equal(a.positions, undefined);
    assert.equal(a.activity, undefined);
    assert.equal(a.fees, undefined);
  }
  const client = new Client({ name:'accounts-test', version:'1' });
  const transport = new StdioClientTransport({command:process.execPath, args:[...prefix,'mcp'], stderr:'pipe', env:{...env,...extra}});
  try {
    await client.connect(transport);
    const name = 'sarwa_list_accounts';
    const tool = (await client.listTools()).tools.find(t => t.name === name);
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.equal(tool.outputSchema.type, 'object');
    assert.equal(tool.annotations.readOnlyHint, true);
    const invalid = await client.callTool({name, arguments:{PRIVATE_KEY:'PRIVATE'}});
    assert.equal(invalid.isError, true);
    assert.doesNotMatch(JSON.stringify(invalid), /PRIVATE/);
    const ok = await client.callTool({name, arguments:{}});
    assert.equal(ok.isError, false);
    assert.deepEqual(JSON.parse(ok.content[0].text), ok.structuredContent);
    assert.deepEqual(ok.structuredContent.data.accounts, accounts);
    await command(['disconnect']);
    const revoked = await client.callTool({name, arguments:{}});
    assert.equal(revoked.isError, true);
    assert.equal(revoked.structuredContent.error.reason, 'permission_required');
    assert.deepEqual(JSON.parse(revoked.content[0].text), revoked.structuredContent);
  } finally { await client.close(); }
  const api = await import('opensarwa');
  assert.equal((await api.listAccounts({url:'PRIVATE'})).error.reason, 'invalid_arguments');
});

test('demo and doctor work offline, including without any profile', async () => {
  const demo = await command(['demo'], {}, false);
  assert.equal(demo.data?.source, 'demo');
  assert.deepEqual(demo.data.accounts.map(a => a.type), ['invest','trade','save']);
  const probe = await command(['doctor'], {}, false);
  assert.equal(probe.chromium, 'installed');
  assert.equal(probe.session, 'unchecked');
  assert.equal(probe.status, 'disconnected');
});

test('replacement login is isolated and switches only after approval', async () => {
  await command(['login','--confirm-permission']);
  const first = await command(['accounts','list']);
  const cancelled = await command(['login','--confirm-permission'], { TEST_PAGE:'changed', TEST_CONFIRM:'NO' });
  assert.equal(cancelled.reason, 'approval_cancelled');
  assert.equal((await command(['status'])).status, 'configured');
  assert.deepEqual((await command(['accounts','list'])).data.accounts, first.data.accounts);
  assert.equal((await command(['accounts','list'], { TEST_PAGE:'changed' })).error.reason, 'inventory_changed');
  assert.equal((await command(['login','--confirm-permission'], { TEST_PAGE:'cards' })).status, 'configured');
  assert.equal((await command(['accounts','list'], { TEST_PAGE:'cards' })).data.accounts.length, 1);
  assert.equal(existsSync(join(directory,'browser')), false);
  await command(['disconnect']);
  assert.equal(existsSync(join(directory,'browser-next')), false);
});

test('concurrent readers and disconnect respect a live owner and recover after it exits abruptly', async () => {
  await command(['login','--confirm-permission']);
  const ready = join(home,'locked');
  const child = spawn(process.execPath,[...prefix,'accounts','list'],{
    env:{...env, TEST_STALL:ready}, timeout:15_000, stdio:'ignore'
  });
  try {
    for (let i = 0; i < 100 && !existsSync(ready); i++) await delay(40);
    assert.ok(existsSync(ready));
    assert.equal((await command(['accounts','list'])).error.reason, 'busy');
    assert.equal((await command(['disconnect'])).reason,'busy');
  } finally {
    const exited = once(child,'close');
    child.kill('SIGKILL');
    await exited;
  }
  const result = await command(['accounts','list']);
  assert.equal(result.status,'partial');
  await command(['disconnect']);
});

test('targeted Trade reads use just their own views, preserve coverage and require an approved account', async () => {
  const options = {TEST_PAGE:'cards',TEST_LOG:join(home,'trade-visits')};
  await command(['login','--confirm-permission'], options);
  const {id} = (await command(['accounts','list'],options)).data.accounts[0];
  const details = await command(['accounts','get','--account',id],options);
  assert.equal(details.status,'partial');
  assert.equal(details.data.account.cash.amount,'1.00');
  assert.equal(details.data.account.unsettled_cash,null);
  assert.equal(details.data.account.coverage.unsettled_cash,'unknown');
  assert.equal(details.data.account.buying_power,null);
  assert.equal(details.data.account.coverage.available_to_withdraw,'unknown');
  assert.equal(details.data.account.positions,undefined);
  const positions = await command(['positions','list','--account',id],options);
  assert.equal(positions.data.accounts[0].positions[0].symbol,'XYZ');
  assert.equal(positions.data.accounts[0].positions_reconciled,true);
  assert.equal(positions.data.accounts[0].activity,undefined);
  const activity = await command(['activities','list','--from','2025-04-01','--to','2025-04-01','--limit','1'],options);
  assert.equal(activity.data.accounts[0].activity[0].amount.amount,'-50.00');
  assert.equal(activity.data.accounts[0].coverage.complete,false);
  assert.equal(activity.data.accounts[0].positions,undefined);
  const miss = await command(['positions','list','--account','1111111111111111'],options);
  assert.equal(miss.error.reason,'account_not_found');
  assert.equal(miss.data,null);
  assert.equal(readFileSync(options.TEST_LOG,'utf8'),'/home\n/home\n/trade\n/home\n/trade\n/home\n/trade/transactions\n/home\n');
  await command(['disconnect']);
});

test('filtered reads on the semantic dashboard keep account boundaries and distinguish unknown from empty', async () => {
  await command(['login','--confirm-permission']);
  const ids = (await command(['accounts','list'])).data.accounts.map(a => a.id);
  const pos = await command(['positions','list','--account',ids[0]]);
  assert.equal(pos.data?.accounts.length,1);
  assert.equal(pos.data.accounts[0].positions[0].quantity,'0.000123400');
  const activity = await command(['activities','list','--from','2026-03-01']);
  assert.deepEqual(activity.data.accounts[0].activity,[]);
  assert.equal(activity.data.accounts[0].coverage.accepted,1);
  assert.equal(activity.data.accounts[1].activity,null);
  assert.equal(activity.data.accounts[1].coverage.observed,null);
  await command(['disconnect']);
});

test('typed read methods reject invalid filters before any browser access', async () => {
  const api = await import('opensarwa');
  for (const args of [{from:'2026-02-29'},{from:'2027-01-02',to:'2027-01-01'}, {limit:0},{limit:101},{url:'PRIVATE'}]) {
    assert.equal((await api.listActivities(args)).error.reason,'invalid_arguments');
  }
  assert.equal((await api.getAccount()).error.reason,'invalid_arguments');
  assert.equal((await api.listPositions({account:'PRIVATE'})).error.reason,'invalid_arguments');
});

test('an explicit MCP allowlist never exposes the broad snapshot or a paper write', async () => {
  const client = new Client({name:'restricted',version:'1'});
  const transport = new StdioClientTransport({command:process.execPath,env,stderr:'pipe',
    args:[...prefix,'mcp','--tools','sarwa_list_accounts']});
  try {
    await client.connect(transport);
    assert.deepEqual((await client.listTools()).tools.map(t => t.name),['sarwa_list_accounts']);
    const invalid = await client.callTool({name:'sarwa_snapshot',arguments:{}});
    assert.equal(invalid.isError,true);
  } finally { await client.close(); }
});

test('overview has a smaller payload and fewer visits than a full snapshot',async t => {
  const extra = {TEST_PAGE:'cards',TEST_LOG:join(home,'bench')};
  await command(['login','--confirm-permission'],extra);
  async function measure(args) {
    const start = performance.now();
    const result = await command(args,extra);
    assert.equal(result.status,'partial');
    return {bytes:Buffer.byteLength(JSON.stringify(result)),ms:Math.round(performance.now()-start)};
  }
  const overview = await measure(['accounts','list']);
  const snapshot = await measure(['snapshot']);
  t.diagnostic(JSON.stringify({overview,snapshot}));
  assert.ok(overview.bytes < snapshot.bytes);
  assert.equal(readFileSync(extra.TEST_LOG,'utf8'),'/home\n/home\n/trade\n/trade/transactions\n');
  await command(['disconnect']);
});

test('account filter skips other embedded rows and counts unrecognized events and repeated rows',async () => {
  await command(['login','--confirm-permission']);
  const {accounts} = (await command(['accounts','list'])).data;
  const other = await command(['positions','list','--account',accounts[1].id],{TEST_NO_DETAILS:'1'});
  assert.equal(other.status,'partial');
  assert.equal(other.data.accounts[0].positions,null);
  const result = await command(['activities','list','--account',accounts[0].id,'--limit','1'],{TEST_PAGE:'mixed'});
  const activity = result.data.accounts[0];
  assert.deepEqual(activity.coverage,{observed:3,accepted:2,unsupported:1,ambiguous:2,truncated:true,complete:false});
  assert.equal(activity.activity.length,1);
  assert.equal(activity.activity[0].indistinguishable,true);
  await command(['disconnect']);
});

test('new reads distinguish session, temporary and layout failures without echoing details', async () => {
  await command(['login','--confirm-permission']);
  for (const [fixture,reason] of [
    [{TEST_STATUS:'429'},'rate_limited'],[{TEST_PAGE:'language'},'unsupported_language'],
    [{TEST_PAGE:'startup'},'browser_unavailable'],[{TEST_PAGE:'timeout'},'timeout'],
    [{TEST_PAGE:'changed'},'inventory_changed'],[{TEST_PAGE:'expired'},'sign_in_required'],
    [{TEST_PAGE:'popup'},'unverified_address'],[{TEST_PAGE:'redirect'},'unverified_address']
  ]) {
    const result = await command(['accounts','list'],fixture);
    assert.equal(result.error?.reason,reason);
    assert.equal(result.data,null);
  }
  await command(['disconnect']);
});

test('a missing browser slot cannot revive a stale grant during interrupted setup',async () => {
  await command(['login','--confirm-permission']);
  renameSync(join(directory,'browser'),join(home,'missing-browser'));
  assert.equal((await command(['status'])).status,'disconnected');
  const ready = join(home,'starting');
  const child = spawn(process.execPath,[...prefix,'login','--confirm-permission'],{
    env:{...env,TEST_STALL:ready},timeout:15_000,stdio:'ignore'
  });
  try {
    for (let i = 0; i < 100 && !existsSync(ready); i++) await delay(40);
    assert.ok(existsSync(ready));
  } finally {
    const exited = once(child,'close');
    child.kill('SIGKILL');
    await exited;
  }
  assert.equal((await command(['status'])).status,'disconnected');
  assert.equal((await command(['accounts','list'])).error.reason,'permission_required');
  await command(['disconnect']);
});

test('settlement, buying power and withdrawals remain independent, with full field coverage',async () => {
  await command(['login','--confirm-permission']);
  const id = (await command(['accounts','list'])).data.accounts[0].id;
  const result = await command(['accounts','get','--account',id],{TEST_PAGE:'cash'});
  const a = result.data.account;
  assert.equal(a.cash.amount,'30.00');
  assert.equal(a.unsettled_cash.amount,'8.00');
  assert.equal(a.buying_power.amount,'12.00');
  assert.equal(a.available_to_withdraw.amount,'10.00');
  assert.equal(a.coverage.unsettled_cash,'visible');
  assert.equal(a.coverage.return_percent,'unknown');
  const old = await command(['snapshot'],{TEST_PAGE:'cash'});
  assert.equal(old.accounts[0].unsettled_cash,undefined);
  await command(['disconnect']);
});

test('positions handle delayed holdings and a changing Home value without disguising a mismatch',async () => {
  const fixture = {TEST_PAGE:'cards'};
  await command(['login','--confirm-permission'],fixture);
  try {
    for (const [timing,expected,visits] of [
      ['late','matched','/home\n/trade\n'],
      ['updated','matched_after_refresh','/home\n/trade\n/home\n'],
      ['mismatch','mismatch','/home\n/trade\n/home\n'],
      ['changed','inventory_changed','/home\n/trade\n/home\n']
    ]) {
      const log = join(home,'recheck-'+timing);
      const result = await command(['positions','list'],{...fixture,TEST_TIMING:timing,TEST_LOG:log});
      if (timing === 'changed') {
        assert.equal(result.error.reason,expected);
        assert.equal(result.data,null);
      } else {
        const [a] = result.data.accounts;
        assert.equal(a.reconciliation,expected);
        assert.equal(a.positions_reconciled,timing !== 'mismatch');
        assert.equal(a.balance.amount,timing === 'updated' ? '52.00':'51.00');
        assert.equal(a.cash.amount,timing === 'late' ? '1.00':'2.00');
      }
      assert.equal(readFileSync(log,'utf8'),visits);
    }
  } finally {await command(['disconnect']);}
});
