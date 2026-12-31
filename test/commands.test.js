import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { after, test } from 'node:test';
import { chromium } from 'playwright';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { table, verificationTable } from '../src/table.js';
import { historyDates } from './fixtures.js';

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
  const visible = args.at(-1) === '--schema' ? out.replaceAll('https://json-schema.org/draft/2020-12/schema','') : out;
  assert.doesNotMatch(visible + err, /PRIVATE|https?:\/\/|\.opensarwa/);
  checkPrompt?.(err);
  if (extra.TEST_TTY) return {out,err,code};
  const result = JSON.parse(out);
  assert.equal(code, ['blocked','incomplete'].includes(result.status) ? 1 : 0);
  return result;
}

test('default CLI never launches, validates arguments, and creates no private state', async () => {
  for (const [args, expected] of [
    [['status'], 'disconnected'], [['review'], 'terminal_required'], [['snapshot'], 'permission_required'], [['login'], 'terminal_required'],
    [['verify'], 'terminal_required'],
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
    'opened','/login','closed','opened','/home','/trade','/trade/transactions','closed'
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

test('plain login and verify provision missing Chromium only during interactive setup', async () => {
  const log = join(home,'installer');
  const extra = {TEST_PAGE:'cards',TEST_INSTALL:'ok'};
  assert.equal((await command(['doctor'],extra)).chromium,'missing');
  assert.equal((await command(['accounts','list'],extra)).status,'blocked');
  assert.equal((await command(['login'],{...extra,DEBUG:'test'})).reason,'debug_enabled');
  assert.equal(existsSync(log),false);
  for (const TEST_INSTALL of ['fail','missing']) {
    assert.equal((await command(['login'],{TEST_INSTALL})).reason,'browser_install_failed');
  }
  assert.equal(existsSync(directory),false);
  assert.equal((await command(['verify'],extra)).status,'checked');
  assert.equal(existsSync(directory),false);
  const connected = await command(['login'],extra,true, prompt => {
    assert.match(prompt,/Chromium/);
    assert.match(prompt,/automated reads/);
    assert.match(prompt,/opensarwa accounts list/);
  });
  assert.equal(connected.status,'configured');
  const startup = await command(['login','--renew'],{TEST_PAGE:'timeout'});
  assert.equal(startup.reason,'login_timeout');
  assert.match(startup.message,/Cancel/);
  assert.match(startup.message,/opensarwa verify/);
  assert.equal((await command(['status'])).status,'configured');
  const cancelled = await command(['login','--renew'],{TEST_CONFIRM:'NO'});
  assert.equal(cancelled.reason,'approval_cancelled');
  assert.equal((await command(['accounts','list'],{TEST_PAGE:'cards'})).status,'partial');
  assert.equal(readFileSync(log,'utf8'),'install\n'.repeat(4));
  await command(['disconnect']);
});

test('repeat login validates the saved session and diagnostics reuse it without an approval prompt', async () => {
  const fixture = {TEST_PAGE:'cards',TEST_LOG:join(home,'saved-reads')};
  assert.equal((await command(['verify','--saved'],fixture)).reason,'permission_required');
  await command(['login'],fixture);
  try {
    const key = join(directory,'permission.json');
    const before = readFileSync(key,'utf8');
    const noPrompt = text => assert.doesNotMatch(text,/Type YES|press Enter|XYZ|USD|\$|\.00/);
    const reuse = await command(['login'],{...fixture,TEST_CONFIRM:'NO'},true,noPrompt);
    assert.deepEqual(reuse,{status:'configured',session:'verified'});
    const result = await command(['verify','--saved'],fixture,true,noPrompt);
    assert.equal(result.status,'checked');
    assert.equal(result.session,'reused');
    assert.equal(result.checks[0].positions,'matched');
    assert.equal(result.checks[0].activity,'visible');
    assert.equal(readFileSync(fixture.TEST_LOG,'utf8'),'/home\n/home\n/trade\n/trade/transactions\n');
    assert.equal(readFileSync(key,'utf8'),before);
    assert.equal((await command(['login'],{TEST_PAGE:'overview'},true,noPrompt)).reason,'inventory_changed');
    assert.equal((await command(['verify','--saved'],{TEST_PAGE:'cards',TEST_STATUS:'401'},true,noPrompt)).reason,'sign_in_required');
    assert.equal(readFileSync(key,'utf8'),before);
  } finally { await command(['disconnect']); }
});

test('a late Home timeout preserves only completed check flags, never accepting a discrepancy', async () => {
  const fixture = {TEST_PAGE:'combined',TEST_TIMING:'mismatch',TEST_RECHECK_TIMEOUT:'1'};
  const result = await command(['verify'],fixture);
  assert.equal(result.status,'incomplete');
  assert.equal(result.reason,'timeout');
  assert.equal(result.stage,'balance_recheck');
  assert.equal(result.session,'closed');
  assert.equal(result.home_balance_reconciled,true);
  assert.deepEqual(result.checks.map(c => [c.source,c.positions,c.activity]),
    [['invest','matched','visible'],['trade','mismatch','visible']]);
  assert.doesNotMatch(JSON.stringify(result),/PRIVATE|TEST|XYZ|USD|\.00|[a-f0-9]{16}/);
  assert.equal((await command(['verify'],{TEST_PAGE:'cards',TEST_TIMING:'changed'})).reason,'inventory_changed');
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
  assert.equal(readFileSync(options.TEST_LOG,'utf8'),'/home\n/home\n/trade\n/home\n/trade\n/home\n/trade\n/trade/transactions\n/home\n');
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
  for (const args of [{from:'2026-02-29'},{from:'2027-01-02',to:'2027-01-01'}, {limit:0},{limit:1001},{history:'yes'},{url:'PRIVATE'}]) {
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
        assert.deepEqual(a.balance_difference,{amount:timing === 'mismatch' ? '-1.00' : '0.00',currency:'USD'});
        assert.equal(a.positions_reconciled,timing !== 'mismatch');
        assert.equal(a.balance.amount,timing === 'updated' ? '52.00':'51.00');
        assert.equal(a.cash.amount,timing === 'late' ? '1.00':'2.00');
      }
      assert.equal(readFileSync(log,'utf8'),visits);
    }
  } finally {await command(['disconnect']);}
});

test('agent shares a browser, reports freshness, obeys refresh and yields to disconnect', async () => {
  const log = join(home,'repeat-visits'), lifecycle = join(home,'repeat-browser');
  const fixture = {TEST_PAGE:'cards'};
  await command(['login'],fixture);
  const client = new Client({name:'repeat',version:'1'});
  const transport = new StdioClientTransport({command:process.execPath,
    args:[...prefix,'mcp'],env:{...env,...fixture,TEST_LOG:log,TEST_LIFETIME:lifecycle},stderr:'pipe'});
  const invoke = async (name='sarwa_list_accounts',args={}) =>
    (await client.callTool({name,arguments:args})).structuredContent;
  const events = () => readFileSync(lifecycle,'utf8');
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools;
    assert.equal(tools.find(t => t.name==='sarwa_list_accounts').inputSchema.properties.refresh.type,'boolean');
    const [first,repeat] = await Promise.all([invoke(),invoke()]);
    assert.equal(first.data.freshness.cached,false);
    assert.equal(repeat.data.freshness.cached,true);
    assert.equal(repeat.data.retrieved_at,first.data.retrieved_at);
    assert.ok(repeat.data.freshness.age_ms>=0);
    assert.equal(readFileSync(log,'utf8'),'/home\n');
    const current = await invoke(undefined,{refresh:true});
    assert.equal(current.data.freshness.cached,false);
    assert.equal(readFileSync(log,'utf8'),'/home\n/home\n');
    const positions = await invoke('sarwa_list_positions');
    assert.equal(positions.data.accounts[0].positions_reconciled,true);
    assert.equal((await invoke('sarwa_list_positions')).data.freshness.cached,true);
    const rows = await invoke('sarwa_list_activities',{limit:1});
    assert.equal(rows.data.accounts[0].activity.length,1);
    const filtered = await invoke('sarwa_list_activities',{from:'2026-12-01'});
    assert.deepEqual(filtered.data.accounts[0].activity,[]);
    assert.equal(filtered.data.freshness.cached,false);
    assert.equal(events(),'opened\n');
    const snap = await invoke('sarwa_snapshot');
    assert.equal(snap.status,'partial');
    assert.equal(snap.freshness,undefined);
    assert.equal((await invoke()).data.freshness.cached,false);
    assert.equal((await command(['disconnect'])).status,'disconnected');
    assert.equal(events(),'opened\nclosed\n');
    const revoked = await invoke();
    assert.equal(revoked.error.reason,'permission_required');
    assert.equal(revoked.data,null);
    await command(['login'],fixture);
    const reconnected = await invoke();
    assert.equal(reconnected.data.freshness.cached,false);
    assert.notEqual(reconnected.data.accounts[0].id,first.data.accounts[0].id);
    assert.equal(events(),'opened\nclosed\nopened\n');
  } finally {
    await client.close();
    await command(['disconnect']);
  }
});

test('a failed refresh clears the last response and never serves stale financial data', async () => {
  await command(['login'],{TEST_PAGE:'cards'});
  const client = new Client({name:'expiry',version:'1'});
  const transport = new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp','--tools','sarwa_list_accounts'],
    env:{...env,TEST_PAGE:'cards',TEST_LIFETIME:join(home,'expiry-browser')},stderr:'pipe'});
  const get = async (args={}) => (await client.callTool({name:'sarwa_list_accounts',arguments:args})).structuredContent;
  try {
    await client.connect(transport);
    assert.equal((await get()).status,'partial');
    writeFileSync(join(home,'expire'),'expired');
    for (const args of [{refresh:true},{}]) {
      const result = await get(args);
      assert.equal(result.error.reason,'sign_in_required');
      assert.equal(result.data,null);
    }
  } finally {
    rmSync(join(home,'expire'),{force:true});
    await client.close();
    await command(['disconnect']);
  }
});

test('one-shot CLI refresh is explicit and never accepted by unrelated commands', async () => {
  const fixture = {TEST_PAGE:'cards'};
  await command(['login'],fixture);
  try {
    const fresh = await command(['accounts','list','--refresh'],fixture);
    assert.equal(fresh.data.freshness.cached,false);
    for (const args of [['accounts','list','--refresh','--refresh'],['demo','--refresh'],
        ['paper','accounts','list','--refresh'],['accounts','list','--refresh','false']]) {
      assert.equal((await command(args,fixture)).status,'blocked');
    }
  } finally { await command(['disconnect']); }
});

test('terminal output guides first use while pipes, schemas and explicit JSON stay machine-readable', async () => {
  const fixture = {TEST_PAGE:'cards',TEST_TTY:'1'};
  const tty = (...args) => command(args,fixture);
  const blocked = await tty('accounts','list');
  assert.equal(blocked.code,1);
  assert.match(blocked.err,/opensarwa login/);
  assert.equal(blocked.out,'');
  const check = await tty('verify');
  assert.match(check.out,/Trade.*matched/i);
  assert.match(check.out,/closed/i);
  assert.doesNotMatch(check.out,/XYZ|USD|\$|\.00/);
  try {
    const login = await tty('login');
    assert.match(login.out+login.err,/Connected/);
    assert.doesNotMatch(login.out,/unchecked/);
    const table = await tty('accounts','list');
    assert.match(table.out,/Ownership.*Balance/);
    assert.match(table.out,/unverified/);
    assert.match(table.out,/51.00 USD/);
    assert.equal(JSON.parse((await tty('accounts','list','--format','json')).out).status,'partial');
    assert.equal(JSON.parse((await tty('positions','list','--schema')).out).input.properties.refresh.type,'boolean');
    assert.equal((await command(['accounts','list'],{TEST_PAGE:'cards'})).status,'partial');
    assert.match((await tty('disconnect')).out,/Disconnected/);
  } finally { await command(['disconnect']); }
});

test('script client isolates returned values, closes the idle browser and never extends freshness on a hit', async () => {
  const lifetime = join(home,'client-lifetime');
  const visits = join(home,'client-visits');
  const fixture = {TEST_PAGE:'cards'};
  await command(['login'],fixture);
  const script = `
    import { createClient } from 'opensarwa';
    import assert from 'node:assert/strict';
    import { readFileSync } from 'node:fs';
    import { setTimeout as delay } from 'node:timers/promises';
    const client = createClient();
    const events = () => readFileSync(process.env.TEST_LIFETIME,'utf8').trim().split('\\n');
    assert.equal((await client.listAccounts({refresh:'yes'})).error.reason,'invalid_arguments');
    const first = await client.listAccounts();
    const id = first.data.accounts[0].id;
    first.data.accounts[0].balance.amount = '999';
    const second = await client.listAccounts();
    assert.equal(second.data.accounts[0].balance.amount,'51.00');
    assert.equal(second.data.freshness.cached,true);
    assert.equal(second.data.retrieved_at,first.data.retrieved_at);
    const [details,pos,eventsList] = await Promise.all([
      client.getAccount({account:id}),
      client.listPositions({account:id}),
      client.listActivities({account:id,limit:1})
    ]);
    assert.equal(details.data.account.id,id);
    assert.equal(pos.data.accounts[0].positions_reconciled,true);
    assert.equal(eventsList.data.accounts[0].activity.length,1);
    assert.deepEqual(events(),['opened']);
    for (let i=0; i<65 && events().length<2; i++) await delay(200);
    assert.deepEqual(events(),['opened','closed']);
    const next = await client.listActivities({account:id,limit:1});
    assert.equal(next.data.freshness.cached,false);
    await client.close();
    await client.close();
    assert.deepEqual(events(),['opened','closed','opened','closed']);
    assert.equal((await client.listAccounts()).error.reason,'client_closed');
  `;
  try {
    const child = spawn(process.execPath,['--import','./test/offline.js','--input-type=module','-e',script],{
      env:{...env,...fixture,TEST_LIFETIME:lifetime,TEST_LOG:visits},timeout:25_000
    });
    let error = '';
    child.stderr.on('data', chunk => error += chunk);
    const [status] = await once(child,'close');
    assert.equal(status,0,error);
    assert.equal(readFileSync(visits,'utf8').match(/\/home\n/g).length,5);
    assert.equal(existsSync(join(directory,'idle')),false);
    assert.equal(existsSync(join(directory,'busy')),false);
  } finally { await command(['disconnect']); }
});

test('a stalled dashboard read times out, closes Chromium and frees the profile',async () => {
  const fixture = {TEST_PAGE:'cards'};
  const log = join(home,'timeout-browser');
  await command(['login'],fixture);
  try {
    const result = await command(['accounts','list'],{...fixture,TEST_READ_STALL:'1',TEST_LIFETIME:log});
    assert.equal(result.error.reason,'timeout');
    assert.equal(result.data,null);
    assert.equal(readFileSync(log,'utf8'),'opened\nclosed\n');
    assert.equal((await command(['accounts','list'],fixture)).status,'partial');
  } finally {await command(['disconnect']);}
});

test('unreconciled holdings are checked again even on an immediate repeat',async () => {
  const fixture = {TEST_PAGE:'cards'};
  const visits = join(home,'mismatch-visits');
  await command(['login'],fixture);
  const client = new Client({name:'reconciliation',version:'1'});
  const transport = new StdioClientTransport({command:process.execPath,
    args:[...prefix,'mcp','--tools','sarwa_list_positions'],
    env:{...env,...fixture,TEST_LOG:visits,TEST_TIMING:'mismatch'},stderr:'pipe'});
  try {
    await client.connect(transport);
    for (let i=0; i<2; i++) {
      const answer = await client.callTool({name:'sarwa_list_positions',arguments:{}});
      assert.equal(answer.structuredContent.data.accounts[0].reconciliation,'mismatch');
      assert.equal(answer.structuredContent.data.freshness.cached,false);
    }
    assert.equal(readFileSync(visits,'utf8'),'/home\n/trade\n/home\n'.repeat(2));
  } finally {
    await client.close();
    await command(['disconnect']);
  }
});

test('manual Trade review requires an operator and the approved Trade account and only opens the dashboard',async () => {
  const visits = join(home,'manual-review');
  const fixture = {TEST_PAGE:'cards',TEST_LOG:visits};
  assert.equal((await command(['review','--trade'],{},false)).reason,'terminal_required');
  assert.equal((await command(['review','--trade'])).reason,'permission_required');
  await command(['login'],fixture);
  try {
    assert.equal((await command(['review','--trade'],fixture)).status,'configured');
    assert.equal(readFileSync(visits,'utf8'),'/home\n/trade\n');
    assert.equal((await command(['review','--trade'],{...fixture,TEST_PAGE:'overview'})).reason,'inventory_changed');
    assert.equal(readFileSync(visits,'utf8'),'/home\n/trade\n/home\n');
    assert.equal((await command(['review','--trade','--symbol','XYZ'],fixture)).reason,'invalid_command');
  } finally { await command(['disconnect']); }
});

test('cash via saved login separates Trade buying power from cash, skips activity and supports MCP',async()=>{
  const visits=join(home,'cash-visits');
  const extra={TEST_PAGE:'combined',TEST_LOG:visits,TEST_CASH_SPA:'1'};
  await command(['login'],extra);
  try {
    const result=await command(['cash'],extra);
    assert.equal(result.status,'partial');
    const trade=result.data.accounts.find(a=>a.type==='trade');
    assert.equal(trade.cash.amount,'1.00');
    assert.equal(trade.equities_buying_power.amount,'0.75');
    assert.equal(trade.available_to_withdraw.amount,'0.50');
    assert.equal(trade.held_for_orders.amount,'0.25');
    assert.equal(trade.crypto_buying_power.amount,'0.33');
    assert.equal(result.data.accounts.find(a=>a.type==='invest').cash.amount,'25.00');
    assert.deepEqual(result.data.visible_cash_total,{amount:'26.00',currency:'USD'});
    const text=table(result.data);
    assert.match(text,/Visible cash +26\.00 USD/);
    assert.match(text,/Equity buying power +0\.75 USD/);
    assert.doesNotMatch(text,/unknown/);
    assert.doesNotMatch(readFileSync(visits,'utf8'),/transactions/);
    assert.doesNotMatch(JSON.stringify(result),/net_deposits|activity|positions|XYZ/);
    const client=new Client({name:'cash',version:'1'});
    try {
      await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp','--tools','sarwa_get_cash'],env:{...env,...extra}}));
      const output=await client.callTool({name:'sarwa_get_cash',arguments:{account:trade.id}});
      assert.deepEqual(output.structuredContent.data.accounts,[trade]);
    assert.deepEqual(output.structuredContent.data.visible_cash_total,trade.cash);
    } finally {await client.close();}
  } finally {await command(['disconnect']);}
});

test('Trade navigation reads the verified cash breakdown without reloading the application',async()=>{
  const visits=join(home,'cash-nav');
  const extra={TEST_PAGE:'cards',TEST_LOG:visits,TEST_TRADE_NAV:'1',TEST_CASH_SPA:'spaced'};
  await command(['login'],extra);
  try {
    const result=await command(['cash'],extra);
    assert.equal(result.data.accounts[0].equities_buying_power.amount,'0.75');
    assert.equal(readFileSync(visits,'utf8'),'/home\nclick\nclick\n');
    const checked=await command(['verify','--saved'],extra);
    assert.equal(checked.checks[0].positions,'matched');
    assert.equal(readFileSync(visits,'utf8'),'/home\nclick\nclick\n/home\nclick\n/trade/transactions\n');
  } finally {await command(['disconnect']);}
});

test('a pending deferred script cannot stall an already rendered and verified Home',async()=>{
  const extra={TEST_PAGE:'cards',TEST_DEFER:'1',TEST_LOG:join(home,'deferred')};
  await command(['login'],extra);
  try {
    const result=await command(['accounts','list'],extra);
    assert.equal(result.status,'partial');
    assert.equal(result.data.accounts[0].type,'trade');
    assert.equal(readFileSync(extra.TEST_LOG,'utf8'),'/home\n/delayed.js\n');
    assert.equal((await command(['accounts','list'],{...extra,TEST_STATUS:'401'})).error.reason,'sign_in_required');
  } finally {await command(['disconnect']);}
});

test('Trade compares a labeled total from the same render and never selects a convenient matching number', async()=>{
  const fixture={TEST_PAGE:'cards'};
  await command(['login'],fixture);
  try {
    for (const [scenario,source,total,matched] of [
      ['paired','trade','52.00',true],['conflict','trade','49.00',false],['ambiguous','home','51.00',false]
    ]) {
      const log=join(home,'visits-'+scenario);
      const result=await command(['positions','list'],{...fixture,TEST_TIMING:scenario,TEST_LOG:log});
      const [a]=result.data.accounts;
      assert.equal(a.balance_source,source);
      assert.equal(a.balance.amount,total);
      assert.equal(a.positions_reconciled,matched);
      if (source==='trade') {
        assert.equal(a.home_balance.amount,'51.00');
        assert.equal(readFileSync(log,'utf8'),'/home\n/trade\n');
      }
    }
  } finally {await command(['disconnect']);}
});

test('a moving balance gets one new complete holdings observation without hiding persistent differences',async()=>{
  const fixture={TEST_PAGE:'cards'};
  await command(['login'],fixture);
  try {
    for (const timing of ['moving','moving-again']) {
      const log=join(home,'visits-'+timing);
      const result=await command(['positions','list'],{...fixture,TEST_TIMING:timing,TEST_LOG:log});
      const [a]=result.data.accounts;
      assert.equal(a.reconciliation,timing==='moving'?'matched_after_refresh':'balance_changed');
      assert.equal(a.cash.amount,timing==='moving'?'3.00':'2.00');
      assert.equal(a.balance.amount,'53.00');
      assert.equal(a.positions_reconciled,timing==='moving');
      assert.equal(readFileSync(log,'utf8'),'/home\n/trade\n/home\n/trade\n');
    }
  } finally {await command(['disconnect']);}
});

test('deferred scripts in Trade and transactions do not stall verified rendered rows',async()=>{
  const fixture={TEST_PAGE:'cards',TEST_DEFER:'all'};
  await command(['login'],fixture);
  try {
    const result=await command(['verify','--saved'],fixture);
    assert.equal(result.status,'checked');
    assert.equal(result.checks[0].positions,'matched');
    assert.equal(result.checks[0].activity,'visible');
  } finally {await command(['disconnect']);}
});

test('alternating agent questions reuse results, refresh and revocation clear every entry',async()=>{
  const log=join(home,'mixed-cache');
  const fixture={TEST_PAGE:'cards',TEST_CASH_SPA:'1',TEST_LOG:log};
  await command(['login'],fixture);
  const client=new Client({name:'mixed-cache',version:'1'});
  const invoke=async(name,args={})=>(await client.callTool({name:'sarwa_'+name,arguments:args})).structuredContent;
  const homes=()=>readFileSync(log,'utf8').split('\n').filter(s=>s==='/home').length;
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp'],env:{...env,...fixture}}));
    const first=await invoke('list_accounts');
    await invoke('get_cash');
    assert.equal((await invoke('list_accounts')).data.freshness.cached,true);
    assert.equal((await invoke('get_cash')).data.freshness.cached,true);
    assert.equal(homes(),2);
    assert.equal((await invoke('get_cash',{account:first.data.accounts[0].id})).data.freshness.cached,false);
    assert.equal((await invoke('list_accounts',{refresh:true})).data.freshness.cached,false);
    assert.equal((await invoke('get_cash')).data.freshness.cached,false);
    assert.equal(homes(),5);
    assert.equal((await command(['disconnect'])).status,'disconnected');
    assert.equal((await invoke('list_accounts')).error.reason,'permission_required');
  } finally {await client.close(); await command(['disconnect']);}
});

test('disconnect waits for an idle agent whose browser is slow to close',async()=>{
  const fixture={TEST_PAGE:'cards'};
  await command(['login'],fixture);
  const client=new Client({name:'slow-close',version:'1'});
  const accounts=async()=>(await client.callTool({name:'sarwa_list_accounts',arguments:{}})).structuredContent;
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp'],env:{...env,...fixture,TEST_SLOW_CLOSE:'1'}}));
    assert.equal((await accounts()).error,null);
    assert.equal((await command(['disconnect'])).status,'disconnected');
    assert.equal((await accounts()).error.reason,'permission_required');
  } finally {await client.close(); await command(['disconnect']);}
});

test('a slow successful read gets the full reuse window after completion, without prolonging stale results',async()=>{
  const fixture={TEST_PAGE:'cards'};
  await command(['login'],fixture);
  const script=`
    import assert from 'node:assert/strict';
    import {createReader} from './src/reader.js';
    import {accounts} from './src/accounts.js';
    const reader=createReader();
    const real=performance.now.bind(performance);
    let elapsed=0,loads=0;
    Object.defineProperty(performance,'now',{value:()=>real()+elapsed});
    const read=()=>accounts.call({}, {request:(key,refresh,perform)=>reader.request(key,refresh,async once=>{
      loads++; elapsed+=11000;
      return perform(once);
    })});
    try {
      const a=await read(),b=await read();
      assert.equal(b.data.freshness.cached,true);
      assert.equal(a.data.retrieved_at,b.data.retrieved_at);
      assert.equal(loads,1);
      elapsed+=11000;
      assert.equal((await read()).data.freshness.cached,false);
      assert.equal(loads,2);
    } finally {await reader.close();}
  `;
  try {
    const child=spawn(process.execPath,['--import','./test/offline.js','--input-type=module','-e',script],{env:{...env,...fixture},timeout:15000});
    let err='';child.stderr.on('data',s=>err+=s);
    assert.equal((await once(child,'close'))[0],0,err);
  } finally {await command(['disconnect']);}
});

test('one portfolio request combines cash and reconciled positions without reading history by default',async()=>{
  const log=join(home,'unified');
  const fixture={TEST_PAGE:'combined',TEST_LOG:log,TEST_CASH_SPA:'1'};
  await command(['login'],fixture);
  try {
    const result=await command(['portfolio'],fixture);
    assert.equal(result.status,'partial');
    const p=result.data;
    assert.equal(p.overall_balance.amount,'301.00');
    assert.equal(p.visible_cash_total.amount,'26.00');
    const trade=p.accounts.find(a=>a.type==='trade');
    assert.equal(trade.positions[0].symbol,'XYZ');
    assert.equal(trade.equities_buying_power.amount,'0.75');
    assert.equal(p.accounts.every(a=>a.positions_reconciled===true),true);
    assert.equal(p.accounts.some(a=>'activity' in a),false);
    assert.match(table(p),/Visible cash/);
    assert.match(table(p),/XYZ/);
    assert.doesNotMatch(table(p),/\[object Object\]/);
    assert.equal(readFileSync(log,'utf8').split('\n').filter(s=>s==='/home').length,1);
    assert.doesNotMatch(readFileSync(log,'utf8'),/transactions/);
    const scoped=await command(['portfolio','--account',trade.id,'--activity-limit','1'],fixture);
    assert.equal(scoped.data.overall_balance,null);
    assert.equal(scoped.data.accounts.length,1);
    assert.equal(scoped.data.visible_cash_total.amount,'1.00');
    assert.equal(scoped.data.accounts[0].activity.length,1);
    assert.equal(scoped.data.accounts[0].activity_coverage.complete,false);
    assert.equal((await command(['portfolio','--activity-limit','101'],fixture)).error.reason,'invalid_arguments');
    assert.equal((await command(['portfolio','--account','0000000000000000'],fixture)).error.reason,'account_not_found');
    assert.equal((await command(['portfolio'],{...fixture,TEST_PAGE:'cards'})).error.reason,'inventory_changed');
  } finally {await command(['disconnect']);}
});

test('portfolio answers project only the requested data across MCP reads without a second dashboard visit',async()=>{
  const log=join(home,'portfolio-mcp');
  const fixture={TEST_PAGE:'cards',TEST_LOG:log,TEST_CASH_SPA:'1'};
  await command(['login'],fixture);
  const client=new Client({name:'portfolio-client',version:'1'});
  const invoke=async(name,args={})=>(await client.callTool({name:'sarwa_'+name,arguments:args})).structuredContent;
  try {
    const config=await command(['config','claude','--read']);
    const [server]=Object.values(config.mcpServers);
    assert.ok(server.args.at(-1).includes('sarwa_get_portfolio'));
    await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,...server.args.slice(1)],env:{...env,...fixture}}));
    const p=await invoke('get_portfolio',{activity_limit:1});
    assert.equal(p.data.accounts[0].activity.length,1);
    const cash=await invoke('get_cash');
    const pos=await invoke('list_positions');
    assert.equal(cash.data.freshness.cached,true);
    assert.equal(pos.data.freshness.cached,true);
    assert.equal(cash.data.retrieved_at,p.data.retrieved_at);
    assert.equal(pos.data.retrieved_at,p.data.retrieved_at);
    assert.equal(cash.data.accounts[0].positions,undefined);
    assert.equal(pos.data.accounts[0].activity,undefined);
    assert.equal(pos.data.accounts[0].equities_buying_power,undefined);
    assert.equal(readFileSync(log,'utf8').split('\n').filter(s=>s==='/home').length,1);
    assert.equal((await invoke('list_positions',{refresh:true})).data.freshness.cached,false);
    assert.equal((await invoke('get_cash')).data.freshness.cached,false);
  } finally {await client.close();await command(['disconnect']);}
});

test('portfolio with embedded rows honors the selected account and preserves repeated events',async()=>{
  await command(['login']);
  try{
    const id=(await command(['accounts','list'])).data.accounts[0].id;
    const p=await command(['portfolio','--activity-limit','2','--account',id],{TEST_PAGE:'mixed'});
    assert.equal(p.data.accounts.length,1);
    assert.equal(p.data.accounts[0].positions[0].quantity,'0.000123400');
    assert.equal(p.data.accounts[0].activity_coverage.ambiguous,2);
    assert.equal(p.data.accounts[0].activity_coverage.unsupported,1);
    assert.equal(p.data.accounts[0].activity.length,2);
    assert.equal(p.data.overall_balance,null);
    assert.equal(p.data.visible_cash_total,null);
  }finally{await command(['disconnect']);}
});

test('verified in-app tabs serve holdings and activity from one load and ignore form lookalikes',async()=>{
  await command(['login'],{TEST_PAGE:'cards'});
  try {
    for (const [mode,expected] of [
      ['nested','/home\nclick\nclick\n'],
      ['grouped','/home\nclick\nclick\n'],
      ['hidden-peer','/home\nclick\n/trade/transactions\n'],
      ['decoy','/home\n/trade\n/trade/transactions\n']
    ]) {
      const visits=join(home,'nav-'+mode);
      const checked=await command(['verify','--saved'],{TEST_PAGE:'cards',TEST_TRADE_NAV:mode,TEST_LOG:visits});
      assert.equal(checked.status,'checked');
      assert.equal(checked.checks[0].activity,'visible');
      assert.equal(checked.checks[0].positions,'matched');
      assert.equal(readFileSync(visits,'utf8'),expected);
    }
  }finally{await command(['disconnect']);}
});

test('background reads skip font downloads while loading stylesheets and scripts',async()=>{
  const log=join(home,'font-visits');
  const fixture={TEST_PAGE:'cards',TEST_FONTS:join(home,'font-fetch'),TEST_LOG:log};
  await command(['login'],fixture);
  try {
    const {data}=await command(['accounts','list'],fixture);
    assert.equal(data.overall_balance.amount,'51.00');
    const requests=readFileSync(log,'utf8');
    assert.match(requests,/reader\.css/);
    assert.match(requests,/reader\.js/);
    assert.match(requests,/reader\.woff2/);
    assert.ok(!existsSync(fixture.TEST_FONTS));
  } finally {await command(['disconnect']);}
});

test('a portfolio refresh cannot mix a new cash amount with an older limit or Home total',async()=>{
  const visits=join(home,'refresh-limits');
  const fixture={TEST_PAGE:'cards',TEST_TIMING:'moving',TEST_CASH_SPA:'vary',TEST_LOG:visits};
  await command(['login'],fixture);
  try {
    const result=await command(['portfolio'],fixture);
    assert.equal(result.status,'partial');
    const a=result.data.accounts[0];
    assert.equal(a.reconciliation,'matched_after_refresh');
    assert.equal(a.cash.amount,'3.00');
    assert.equal(a.equities_buying_power.amount,'2.75');
    assert.equal(result.data.overall_balance.amount,'53.00');
    assert.equal(result.data.overall_balance.amount,a.balance.amount);
    assert.equal(readFileSync(visits,'utf8'),'/home\n/trade\nclick\n/home\n/trade\nclick\n');
  }finally{await command(['disconnect']);}
});

test('mixed accounts visit Trade before Invest in one app and recheck Home before reading another account',async()=>{
  const fixture={TEST_PAGE:'combined',TEST_TRADE_NAV:'mixed'};
  await command(['login'],fixture);
  try {
    for (const args of [['portfolio'],['positions','list'],['cash'],['portfolio','--activity-limit','1']]) {
      const log=join(home,'mixed-'+args.join('-'));
      const {data}=await command(args,{...fixture,TEST_LOG:log});
      assert.deepEqual(data.accounts.map(a=>a.cash.amount),['25.00','1.00']);
      if (args[0]!=='positions') assert.equal(data.accounts[1].equities_buying_power.amount,'0.75');
      if (args[0]!=='cash') assert.ok(data.accounts.every(a=>a.positions_reconciled));
      if (args.includes('--activity-limit')) assert.ok(data.accounts.every(a=>a.activity?.length===1));
      assert.deepEqual(readFileSync(log,'utf8').split('\n').filter(v=>v.startsWith('/')),['/home']);
    }
    const changed=await command(['portfolio'],{...fixture,TEST_CHANGED_MENU:'1'});
    assert.equal(changed.error.reason,'inventory_changed');
    assert.equal(changed.data,null);
  } finally {await command(['disconnect']);}
});

test('Cash Breakdown returns only to the preceding Trade document before using its Home or Transactions menu',async()=>{
  const fixture={TEST_PAGE:'combined',TEST_TRADE_NAV:'mixed'};
  await command(['login'],fixture);
  try {
    for (const [name,args] of [['replace',['portfolio','--activity-limit','1']],['activity',['portfolio','--activity-limit','1']],['home',['cash']],['intervening',['cash']]]) {
      const log=join(home,'cash-back-'+name);
      const {data}=await command(args,{...fixture,TEST_CASH_RETURN:name,TEST_LOG:log});
      assert.equal(data.visible_cash_total.amount,'26.00');
      assert.equal(data.accounts[1].equities_buying_power.amount,'0.75');
      if (name==='activity') assert.ok(data.accounts.every(a=>a.activity?.length===1));
      assert.deepEqual(readFileSync(log,'utf8').split('\n').filter(s=>s.startsWith('/')),
        name==='intervening'?['/home','/home']:['/home']);
    }
    const changed=await command(['cash'],{...fixture,TEST_CASH_RETURN:'redirect'});
    assert.equal(changed.error.reason,'unverified_address');
    assert.equal(changed.data,null);
  } finally {await command(['disconnect']);}
});

test('a price change after reading activity rechecks holdings although Trade reopens its last section',async()=>{
  const fixture={TEST_PAGE:'cards',TEST_TRADE_NAV:'remember',TEST_TIMING:'moving'};
  await command(['login'],fixture);
  try {
    const [checked,portfolio]=[await command(['verify','--saved'],fixture),await command(['portfolio','--activity-limit','1'],fixture)];
    assert.equal(checked.status,'checked');
    assert.equal(checked.checks[0].positions,'matched_after_refresh');
    const [a]=portfolio.data.accounts;
    assert.equal(a.reconciliation,'matched_after_refresh');
    assert.equal(a.cash.amount,'3.00');
    assert.equal(a.activity.length,1);
  } finally {await command(['disconnect']);}
});

test('Home navigation rechecks Trade in the existing application with the same verified inventory',async()=>{
  const log=join(home,'menu-refresh');
  const fixture={TEST_PAGE:'cards',TEST_TRADE_NAV:'return',TEST_LOG:log};
  await command(['login'],fixture);
  try {
    const result=await command(['positions','list'],fixture);
    assert.equal(result.data.accounts[0].reconciliation,'matched_after_refresh');
    assert.equal(result.data.accounts[0].balance.amount,'52.00');
    const visits=readFileSync(log,'utf8').split('\n');
    assert.equal(visits.filter(s=>s==='/home').length,1);
    assert.equal(visits.filter(s=>s==='click').length,2);
  } finally {await command(['disconnect']);}
});

test('a slow Trade view has a bounded wait and leaves an approved overview usable',async()=>{
  const log=join(home,'panel-wait');
  const fixture={TEST_PAGE:'cards',TEST_SLOW_PANEL:log};
  await command(['login'],fixture);
  try {
    const {data}=await command(['portfolio'],fixture);
    assert.ok(Number(readFileSync(log,'utf8'))<=12000);
    assert.equal(data.accounts[0].reconciliation,'insufficient_evidence');
    assert.equal(data.overall_balance.amount,'51.00');
    assert.equal(data.visible_cash_total,null);
  } finally {await command(['disconnect']);}
});

test('UI summary compares holdings with net deposits plus dollar total return, independently of Home and day return',async()=>{
  const fixture={TEST_PAGE:'cards'};
  await command(['login'],fixture);
  try {
    for (const [kind,amount,gap] of [['return','52.00','0.00'],['loss','48.00','-3.00'],['conflict','54.00','2.00'],
        ['only-percent',null,'-1.00'],['other',null,'-1.00']]) {
      const log=join(home,'metrics-'+kind);
      const {data}=await command(['positions','list'],{...fixture,TEST_LOG:log,TEST_TIMING:'summary-'+kind});
      const [a]=data.accounts;
      assert.equal(a.balance_source,amount?'trade_components':'home');
      assert.equal(a.balance.amount,amount ?? '51.00');
      assert.equal(a.balance_difference.amount,gap);
      assert.equal(a.positions_reconciled,kind==='return');
      if (amount) {
        assert.equal(a.home_balance.amount,'51.00');
        assert.equal(a.trade_components.net_deposits.amount,'50.00');
        assert.equal(readFileSync(log,'utf8').split('\n').filter(x=>x==='/home').length,1);
        assert.match(table(data),/Net deposits plus total return/);
      }
    }
  } finally {await command(['disconnect']);}
});

test('activity alone opens Trade first, since the page can have no account when opened directly', async () => {
  const log=join(home,'activity-order');
  const extra={TEST_PAGE:'cards',TEST_LOG:log};
  await command(['login'],extra);
  try {
    writeFileSync(log,'');
    const result=await command(['activities','list'],extra);
    assert.equal(result.data.accounts[0].activity.length,1);
    assert.equal(readFileSync(log,'utf8'),'/home\n/trade\n/trade/transactions\n');
  } finally { await command(['disconnect']); }
});

test('an unreadable Invest section is named in every output without hiding the other section or being reused',async()=>{
  const fixture={TEST_PAGE:'combined'};
  await command(['login'],fixture);
  const issue={holdings:{section:'positions',stage:'holdings_rows',reason:'rows_rejected'},
    activity:{section:'activity',stage:'activity_rows',reason:'rows_rejected'}};
  try {
    for (const unread of ['holdings','activity']) {
      const extra={...fixture,TEST_INVEST_UNREAD:unread};
      const checked=await command(['verify','--saved'],extra);
      const row=checked.checks.find(c=>c.source==='invest');
      assert.deepEqual(row.issues,[issue[unread]]);
      assert.equal(row.positions,unread==='holdings'?'insufficient_evidence':'matched');
      assert.equal(row.activity,unread==='activity'?'unknown':'visible');
      assert.equal(checked.checks.find(c=>c.source==='trade').issues,undefined);
      assert.match(verificationTable(checked),/Could not read .* rows rejected/);

      const client=new Client({name:'unread-'+unread,version:'1'});
      try {
        await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp'],env:{...env,...extra}}));
        await client.listTools(); // The client validates results against the schemas.
        for (let i=0;i<2;i++) {
          const {data}=(await client.callTool({name:'sarwa_get_portfolio',arguments:{activity_limit:5}})).structuredContent;
          assert.equal(data.freshness.cached,false);
          const a=data.accounts.find(a=>a.type==='invest');
          assert.deepEqual(a.issues,[issue[unread]]);
          assert.equal(a.positions_reconciled,unread==='holdings'?null:true);
          assert.deepEqual([a.positions,a.cash,a.activity].map(v=>v===null),
            unread==='holdings'?[true,true,false]:[false,false,true]);
          assert.match(table(data),/Could not read/);
          assert.doesNotMatch(JSON.stringify(data),/PRIVATE|TEST|accountNumber/);
        }
      } finally {await client.close();}
    }
    const old=await command(['snapshot'],{...fixture,TEST_INVEST_UNREAD:'holdings'});
    assert.ok(old.accounts.every(a=>!('issues' in a)));
  } finally {await command(['disconnect']);}
});

test('older Invest and Trade activity is available through the CLI and MCP, and says whether it is complete',async()=>{
  const fixture={TEST_PAGE:'combined',TEST_INVEST_HISTORY:'1',TEST_TRADE_HISTORY:'1'};
  await command(['login'],fixture);
  const client=new Client({name:'history',version:'1'});
  try {
    const since=historyDates[50];
    const result=await command(['activities','list','--history','--from',since],fixture);
    const [invest,trade]=['invest','trade'].map(source=>result.data.accounts.find(a=>a.source===source));
    assert.equal(result.data.filters.history,true);
    assert.equal(invest.activity.at(-1).date,since);
    assert.equal(invest.coverage.complete,true);
    assert.equal(invest.coverage.truncated,false);
    assert.deepEqual(trade.activity.map(row=>row.date),historyDates.slice(0,51));
    assert.equal(trade.coverage.complete,true);
    assert.match(table(result.data),/Complete for these dates[^]*Complete for these dates/);

    await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp'],env:{...env,...fixture}}));
    await client.listTools();
    const call=async args=>(await client.callTool({name:'sarwa_list_activities',arguments:{account:invest.id,...args}})).structuredContent.data;
    const recent=await call({});
    assert.equal(recent.accounts[0].coverage.complete,false);
    assert.match(table(recent),/Incomplete history/);
    // Recent rows already in memory can never stand in for the full history.
    const all=await call({history:true,limit:60});
    assert.equal(all.freshness.cached,false);
    assert.equal(all.accounts[0].activity.length,60);
    assert.equal(all.accounts[0].coverage.accepted,160);
    assert.deepEqual([all.accounts[0].coverage.complete,all.accounts[0].coverage.truncated],[true,true]);
    assert.doesNotMatch(JSON.stringify(all),/PRIVATE|TEST|accountNumber/);
  } finally {await client.close();await command(['disconnect']);}
});

test('Trade activity that does not load is read again for history, and otherwise named as unread',async()=>{
  const fixture={TEST_PAGE:'cards',TEST_TRADE_HISTORY:'1'};
  await command(['login'],fixture);
  try {
    const [again]=(await command(['activities','list','--history'],{...fixture,TEST_TRADE_MISSING:'once'})).data.accounts;
    assert.deepEqual([again.activity.length,again.coverage.complete,again.issues],[historyDates.length,true,undefined]);
    const {data}=await command(['activities','list'],{...fixture,TEST_TRADE_MISSING:'always'});
    assert.equal(data.accounts[0].activity,null);
    assert.deepEqual(data.accounts[0].issues,[{section:'activity',stage:'activity_rows',reason:'panel_timeout'}]);
    assert.match(table(data),/Could not read/);
  } finally {await command(['disconnect']);}
});

test('fund details of Invest activity reach the CLI, MCP and the statement check, only when asked for',async()=>{
  const fixture={TEST_PAGE:'combined',TEST_INVEST_HISTORY:'fills'};
  await command(['login'],fixture);
  const client=new Client({name:'fills',version:'1'});
  try {
    assert.equal((await command(['activities','list','--fills'],fixture)).error.reason,'invalid_arguments');
    await client.connect(new StdioClientTransport({command:process.execPath,args:[...prefix,'mcp'],env:{...env,...fixture}}));
    const call=async(name,args={})=>(await client.callTool({name:'sarwa_'+name,arguments:args})).structuredContent.data;
    const list=await call('list_accounts'),[invest,trade]=['invest','trade'].map(type=>list.accounts.find(a=>a.type===type).id);
    const plain=await call('list_activities',{account:invest,limit:5});
    assert.ok(!plain.accounts[0].activity.some(row=>row.fills) && !('fills' in plain.accounts[0].coverage));
    const detailed=await call('list_activities',{account:invest,limit:5,fills:true});
    assert.equal(detailed.freshness.cached,false);
    const [{activity,coverage}]=detailed.accounts;
    assert.deepEqual(coverage.fills,{expected:5,read:5});
    assert.equal(activity[1].fills[1].symbol,'BB.B');
    assert.match(table(detailed),/AAA 5\.0000 @ 110\.00, BB\.B 4\.0000 @ 102\.50/);
    assert.match(table(detailed),/Fund details 5 of 5/);
    const usd=amount=>({amount,currency:'USD'}),period={from:historyDates[1],to:historyDates[1]};
    const checked=await call('reconcile_statements',{accounts:[{account:invest,currency:'USD',...period,opening_cash:usd('1000'),closing_cash:usd('40'),
      opening_positions:[],sources:[{...period,complete:true,entries:[activity[1]]}]}]});
    assert.equal(checked.accounts[0].cash.status,'matched');
    assert.deepEqual(checked.accounts[0].positions.map(p=>p.cost.amount),['550.00','410.00']);
    const other=await call('list_activities',{account:trade,fills:true});
    assert.equal('fills' in other.accounts[0].coverage,false);
    assert.doesNotMatch(JSON.stringify([detailed,other]),/PRIVATE|TEST|accountNumber/);
  } finally {await client.close();await command(['disconnect']);}
});
