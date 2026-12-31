import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, watch, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { atomicWrite, createTurns, exists, privateFile, withLock } from './storage.js';
import { z } from 'zod';
import { dashboardURL, loginURL, readDashboard, waitForOverview } from './dashboard.js';
import { Blocked, holdingsChange, reconcilePositions } from './values.js';
import { readPortfolio } from './portfolio.js';
import { readActivity } from './activity.js';
import { readChart } from './chart.js';
import { openCashBreakdown, readTrade } from './trade.js';
import { installBrowser } from './setup.js';

const directory = join(homedir(), '.opensarwa');
const slots = ['browser','browser-next'];
const marker = join(directory, 'managed-v1');
const grant = join(directory, 'permission.json');
const usage = join(directory, 'session.json');
const lock = join(directory, 'busy');
const idle = join(directory, 'idle');

// One-shot reads and trades in this process. A reader client has its own queue.
const inTurn = createTurns();

// Only an idle owner may be asked to yield. Never retry an operation once
// started and never take the lock away from a process using its profile.
// Closing its browser can take seconds, so wait up to ten for the handoff.
async function exclusive(task) {
  let started = false;
  for (let attempt = 0; ; attempt++) {
    try {
      return await withLock(lock, () => {
        started = true;
        if (exists(idle)) rmSync(idle,{force:true}); // interrupted idle owner
        return task();
      });
    } catch (error) {
      if (started || !(error instanceof Blocked) || error.message !== 'busy' || attempt >= 250) throw error;
      if (!attempt) {
        if (!exists(idle)) throw error;
        rmSync(idle,{force:true});
      }
      await delay(40);
    }
  }
}

// The marker contains no account data. Removing it requests a handoff to
// another CLI or agent. The lock remains held until Chromium has closed.
function onIdle(release) {
  writeFileSync(idle,'',privateFile);
  let watcher;
  try {
    watcher = watch(idle,release);
    watcher.on('error',release);
  } catch { release(); }
  return () => {
    watcher?.close();
    if (!exists(idle)) return false;
    rmSync(idle,{force:true});
    return true;
  };
}

function removeProfile(slot) {
  const path = join(directory,slot);
  if (exists(path, true)) rmSync(path, {recursive:true});
}

function managed() {
  if (!exists(directory, true)) return false;
  if (!exists(marker)) throw new Blocked('unsafe_storage');
  return true;
}

function readGrant() {
  if (!managed() || !exists(grant)) return null;
  let state;
  try {
    state = z.strictObject({
      address: z.string(),
      slot: z.enum(slots).default('browser'),
      key: z.string().regex(/^[a-f0-9]{64}$/),
      inventory: z.string().regex(/^[a-f0-9]{64}$/),
      live_account: z.string().regex(/^[a-f0-9]{16}$/).optional()
    }).parse(JSON.parse(readFileSync(grant, 'utf8')));
  } catch {
    throw new Blocked('invalid_approval');
  }
  dashboardURL(state.address);
  return state;
}

function approval() {
  const state = readGrant();
  return state && exists(join(directory,state.slot), true) ? state : null;
}

export function status() {
  const state=approval();
  return {status:state?'configured':'disconnected',session:'unchecked',...(state?.live_account && {live:true})};
}

// The caller holds the profile lock. Revocation also works if the login expired.
function clearLive(state) {
  if (!state?.live_account) return;
  delete state.live_account;
  atomicWrite(grant,state);
}

export async function disableLive() {
  if (managed()) await exclusive(()=>clearLive(readGrant()));
  return status();
}

// Two timestamps show how long a sign-in lasted. No account data is stored.
const unused = {signed_in_at:null,last_read_at:null};
function sessionTimes() {
  if (!managed() || !exists(usage)) return unused;
  try {
    const time = z.iso.datetime().nullable();
    return z.strictObject({signed_in_at:time,last_read_at:time}).parse(JSON.parse(readFileSync(usage,'utf8')));
  } catch { return unused; }
}

function recordRead(signedIn) {
  const now = new Date().toISOString();
  // Only a diagnostic. It must never fail a read that worked.
  try { atomicWrite(usage,{signed_in_at:signedIn ? now : sessionTimes().signed_in_at,last_read_at:now}); } catch { /* unknown */ }
}

export async function doctor() {
  const { chromium } = await import('playwright');
  const state = status();
  return {
    ...state,
    ...(state.status === 'configured' ? sessionTimes() : unused),
    chromium:existsSync(chromium.executablePath()) ? 'installed' : 'missing',
    debug_logging:Boolean(process.env.DEBUG || process.env.PWDEBUG || process.env.DEBUG_FILE),
    operation_lock:existsSync(lock) ? 'present' : 'absent'
  };
}

export async function disconnect() {
  if (managed()) await exclusive(() => {
    rmSync(grant, { force: true });
    for (const file of [grant + '.next',usage,usage + '.next']) rmSync(file, {force:true});
    for (const slot of slots) removeProfile(slot);
  });
  return status();
}

// Keep one controlled tab at a time. Do not carry the sign-in document or
// its frames into a check, and install read guards on a fresh blank page.
async function temporaryTab(context, work) {
  const page = await context.newPage();
  const closeExtra = other => { void other.close().catch(() => {}); };
  context.on('page',closeExtra);
  try {
    if (context.pages().length !== 1 || page.url() !== 'about:blank') throw new Blocked('unexpected_browser_state');
    return await work(page);
  } finally {
    context.off('page',closeExtra);
    await page.close();
  }
}

// The site can replace the saved login in the background while a page is
// already usable. Closing before the answer is stored loses the new login
// after the old one has ended. Watch timing only, never request contents.
function backgroundWork(context) {
  const limit=3000, pending=new Map();
  context.on('request',request => {
    if (['fetch','xhr'].includes(request.resourceType())) pending.set(request,performance.now());
  });
  for (const event of ['requestfinished','requestfailed']) context.on(event,request => pending.delete(request));
  // A long-running request cannot be a renewal. Never wait on it.
  const active=() => [...pending.values()].some(start => performance.now()-start<limit);
  return async page => {
    const end=performance.now()+limit;
    while (active() && !page.isClosed() && performance.now()<end) {
      while (active() && !page.isClosed() && performance.now()<end) await delay(20);
      await delay(100); // The page still has to store the answer.
    }
  };
}

// Quitting an app during a read must not lose a login the site is replacing.
// Finish that, close the browser and then let the signal take effect. Orders
// keep the browser's default and stop at once.
function closeOnSignal(close) {
  const signals = ['SIGINT','SIGTERM','SIGHUP'];
  const release = () => { for (const signal of signals) process.off(signal,stop); };
  function stop(signal) {
    release(); // A second signal ends the process immediately.
    void close().catch(() => {}).then(() => process.kill(process.pid,signal));
  }
  for (const signal of signals) process.on(signal,stop);
  return release;
}

const settling = new WeakMap();

async function browser(slot, interactive, work, reading = false) {
  if (process.env.DEBUG || process.env.PWDEBUG || process.env.DEBUG_FILE) throw new Blocked('debug_enabled');
  const { chromium } = await import('playwright');
  const options = {headless:!interactive, channel:'chromium', chromiumSandbox:true};
  const isolation = {acceptDownloads:false, serviceWorkers:'block'};
  if (!slot) {
    // No saved session: keep Playwright's isolated browser defaults and
    // put the entire check in one nonpersistent browser context.
    const instance = await chromium.launch(options).catch(() => { throw new Blocked('browser_unavailable'); });
    try {
      const context = await instance.newContext(isolation);
      try { return await work(context); }
      finally { await context.close(); }
    } finally { await instance.close(); }
  }
  const context = await chromium.launchPersistentContext(join(directory,slot), {
    ...options, ...isolation,
    ...(reading && {handleSIGINT:false,handleSIGTERM:false,handleSIGHUP:false}),
    ignoreDefaultArgs: ['--password-store=basic', '--use-mock-keychain']
  }).catch(() => { throw new Blocked('browser_unavailable'); });
  const settle = backgroundWork(context);
  const [page] = context.pages();
  if (page) settling.set(page,settle);
  const release = reading && closeOnSignal(async () => {
    if (page) await settle(page);
    await context.close();
  });
  try {
    if (!page || context.pages().length !== 1 || page.url() !== 'about:blank') throw new Blocked('unexpected_browser_state');
    context.on('page', other => { void other.close().catch(() => {}); });
    return await work(page,settle);
  } finally {
    if (page) await settle(page);
    await context.close();
    if (release) release();
  }
}

function inventory(snapshot) {
  const approved = snapshot.accounts.map(a => a.alias + ':' + a.ownership).sort();
  return createHash('sha256').update(JSON.stringify(approved)).digest('hex');
}

async function openPage(page, address, waitUntil='domcontentloaded') {
  // Leaving a page cancels its requests, including a login being replaced.
  await settling.get(page)?.(page);
  const response = await page.goto(address, {waitUntil,timeout:45_000}).catch(error => {
    if (error.name === 'TimeoutError') throw new Blocked(address === loginURL ? 'login_timeout' : 'timeout');
    throw error;
  });
  if ([401, 403].includes(response?.status())) throw new Blocked('sign_in_required');
  if (response?.status() === 429) throw new Blocked('rate_limited');
  if (!response?.ok()) throw new Blocked('unavailable');
  if (address !== loginURL && response.request().redirectedFrom()) {
    throw new Blocked(page.url() === loginURL ? 'sign_in_required' : 'unverified_address');
  }
}

const tradeURL = 'https://www.sarwa.co/trade';

// Outside interactive sign-in and review the reader needs rendered text,
// controls and styles. Avoid downloading unrelated images and video.
function resource(route,readOnly=false) {
  const request=route.request();
  const type=request.resourceType();
  if (request.method()==='GET' && (type==='image' || type==='media' || (readOnly && type==='font'))) return route.abort();
  return route.fallback();
}

// Restrict in-app navigation to named tabs and menus. Never submit forms,
// use a site-provided href or guess at the next destination.
async function openSection(page,history=false,homeAddress,menuOnly=false) {
  const url=homeAddress ?? (history ? tradeURL+'/transactions' : tradeURL);
  const name=homeAddress ? 'Home' : history ? 'Transactions' : 'Trade';
  const nav=page.getByRole('button',{name,exact:true}).or(page.getByRole('tab',{name,exact:true}));
  async function load() {
    if (menuOnly) return 'missing';
    await openPage(page,url,'commit');
    return 'reload';
  }
  if (await nav.count()!==1) return load();
  const control=await nav.elementHandle({timeout:3000});
  try {
    const valid=await control.evaluate((el,{name,history})=>{
      const path=location.pathname;
      const fromTrade=name==='Home' || history;
      if (location.origin!=='https://www.sarwa.co' ||
          (fromTrade ? !['/trade','/trade/cash-breakdown','/trade/transactions'].includes(path) : !/^\/home(?:\/|$)/.test(path)) ||
          el.closest('form,a,dialog,[role=dialog],[inert]') || el.form ||
          el.querySelector('input,textarea,select,a,button,[role=button]') ||
          el.innerText.trim()!==name) return false;
      if (el.closest('nav,[role=navigation],[role=tablist]')) return true;
      // Unlabelled menus group Transactions beside Orders, or Home beside
      // Trade. Require a visible sibling in a small, unambiguous group.
      const sibling=history ? 'Orders' : name==='Home' ? 'Trade' : 'Home';
      let group=el.parentElement;
      for (let depth=0; depth<4 && group && group!==document.body; depth++,group=group.parentElement) {
        const peers=[...group.querySelectorAll('button,[role=button],[role=tab]')];
        if (peers.length>10 || group.querySelector('form,input,[role=dialog],main,[role=main]')) break;
        const matches=peers.filter(peer=>peer.innerText.trim()===sibling &&
          (!peer.ariaLabel || peer.ariaLabel.trim()===sibling) &&
          peer.checkVisibility({opacityProperty:true,visibilityProperty:true}) && peer.getClientRects().length &&
          !peer.closest('[aria-hidden=true],[hidden],a,[inert]'));
        if (matches.length) return matches.length===1;
      }
      return false;
    },{name,history});
    if (!valid) return load();
    await control.click({timeout:3000});
  } finally {await control.dispose();}
  await page.waitForURL(homeAddress ? /^https:\/\/www\.sarwa\.co\/home(?:\?initial=false)?$/ : url,{timeout:10000,waitUntil:'commit'})
    .catch(error=>{ throw error.name==='TimeoutError' ? new Blocked('timeout') : error; });
  return 'menu';
}

export async function macApproval(stage, signal, products = []) {
  const script = fileURLToPath(new URL('./confirm.swift', import.meta.url));
  const choice = await new Promise((resolve, reject) => {
    const dialog = spawn('/usr/bin/swift', [script, stage], { signal, stdio: ['pipe', 'ignore', 'ignore'] });
    dialog.on('error', reject);
    dialog.on('close', resolve);
    dialog.stdin.on('error', reject);
    dialog.stdin.end(products.join('\n'));
  });
  if (choice !== 0 || signal.aborted) throw new Blocked('approval_cancelled');
}

function tradeAccount(snapshot,account) {
  const trades=snapshot.accounts.filter(a=>a.product==='Trade');
  if (!snapshot.inventory.home_balance_reconciled || trades.length!==1 ||
      trades[0].balance.currency!=='USD' || (account!==undefined && trades[0].alias!==account)) {
    throw new Blocked('trade_account_required');
  }
  return trades[0];
}

async function approveLive(terminal,snapshot,signal,prefix='') {
  const {alias}=tradeAccount(snapshot);
  const prompt=prefix+'Real money · USD Trade account '+alias+'\n'+
    'Apps and agents using live access on this computer can submit and cancel real orders without further confirmation.\n'+
    'Type LIVE only if you authorize recurring reads and direct trading and your agreement permits both. Press Return to cancel. ';
  const answer=await terminal.question(prompt,{signal}).catch(()=>null);
  if (answer!=='LIVE') throw new Blocked('approval_cancelled');
  return alias;
}

async function authorize(page, guided, once, live=false, previousKey) {
  const terminal = guided ? null : createInterface({ input: process.stdin, output: process.stderr, historySize: 0 });
  const cancel = new AbortController();
  terminal?.on('SIGINT', () => cancel.abort());
  terminal?.on('close', () => cancel.abort());
  const ask = prompt => terminal.question(prompt, { signal: cancel.signal });
  let stage = 'sign_in_page', strayed = false;
  try {
    page.on('close', () => cancel.abort());
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame() && !frame.url().startsWith(new URL(loginURL).origin + '/')) {
        strayed = true;
        cancel.abort();
        void page.close().catch(() => {});
      }
    });
    await openPage(page, loginURL);
    if (new URL(page.url()).origin !== new URL(loginURL).origin) throw new Blocked('unverified_address');
    stage = 'sign_in';
    if (guided) {
      // Never race manual login or an OTP page. No DOM reads during sign-in.
      if (once) process.stderr.write('Sign in privately in the Sarwa window. Waiting for the dashboard.\n');
      try {
        await waitForOverview(page);
      } catch (error) {
        if (error.name === 'TimeoutError' && !page.isClosed()) throw new Blocked('sign_in_timeout');
        throw error;
      }
      stage = 'approval';
      if (once) process.stderr.write('Review access in the Mac dialog.\n');
      await macApproval(once ? 'review-once' : 'review', cancel.signal);
    } else {
      await ask('Sign in only at www.sarwa.co in the new window. Keep passwords and codes there.\n' +
        'Continue only if your agreements allow automated reads' +
        (once ? ' for this check.' : ', local sign-in storage and access by your chosen apps.') +
        '\nWhen all accounts are visible, press Enter here to review them. Press Ctrl+C to cancel. ');
    }
    if (page.url() === loginURL) throw new Blocked('sign_in_required');
    const address = dashboardURL(page.url());
    // Signing in again after expiry keeps the account IDs.
    const key = previousKey ?? randomBytes(32).toString('hex');
    stage = 'account_check';
    const snapshot = await readDashboard(page, address, key, undefined, 'accounts');
    const products = snapshot.accounts.map(({product, ownership}) =>
      product + ' (' + (ownership === 'unknown' ? 'ownership unverified' : ownership) + ')');
    let live_account;
    stage = 'approval';
    if (live) {
      live_account=await approveLive(terminal,snapshot,cancel.signal,
        'Detected '+products.length+' accounts — '+products.join(', ')+'\n');
    } else if (guided) {
      if (once) process.stderr.write('Review the account list and choose Check once or Cancel.\n');
      await macApproval(once ? 'approve-once' : 'approve', cancel.signal, products);
    } else {
      const confirm = await ask(
        'Detected ' + products.length + ' accounts — ' + products.join(', ') +
        '\nType YES only if these cover your authorized accounts and you approve ' +
        (once ? 'one check of balances, positions and activity. ' : 'recurring reads. '));
      if (confirm !== 'YES') throw new Blocked('approval_cancelled');
    }
    if (cancel.signal.aborted || page.isClosed() || page.url() !== address) throw new Blocked('approval_cancelled');
    return {address,key,inventory:inventory(snapshot),...(live && {live_account})};
  } catch (error) {
    // Closing the window or leaving the site also breaks the step in progress.
    if (!(error instanceof Blocked) && (cancel.signal.aborted || page.isClosed())) {
      error = new Blocked(strayed ? 'unverified_address' : 'approval_cancelled');
    }
    if (error instanceof Blocked) error.stage ??= stage;
    throw error;
  } finally { terminal?.close(); }
}

async function prepareSignIn(guided) {
  if (guided && process.platform !== 'darwin') throw new Blocked('terminal_required');
  if (!guided && (!process.stdin.isTTY || !process.stderr.isTTY)) throw new Blocked('terminal_required');
  if (process.env.DEBUG || process.env.PWDEBUG || process.env.DEBUG_FILE) throw new Blocked('debug_enabled');
  const { chromium } = await import('playwright');
  if (!existsSync(chromium.executablePath())) {
    process.stderr.write('Downloading Chromium for private sign-in. Your default browser stays the same.\n');
    installBrowser(false);
    if (!existsSync(chromium.executablePath())) throw new Blocked('browser_install_failed');
  }
}

// A sign-in is only useful if a new browser can read with it. Open the saved
// copy, as every later read does, before it replaces an earlier approval.
async function checkSaved(state) {
  for (let retried = false; ; retried = true) {
    try {
      return await browser(state.slot,false,page => boundedRead(() => readApproved(page,state,'accounts')));
    } catch (error) {
      const known = error instanceof Blocked;
      if (known && error.message === 'sign_in_required') throw new Blocked('sign_in_not_saved','saved_check');
      if (retried || (known && !['timeout','unavailable'].includes(error.message))) {
        if (known) error.stage ??= 'saved_check';
        throw error;
      }
    }
  }
}

export async function login(guided = false, renew = false, live = false) {
  if (live && guided) throw new Blocked('terminal_required');
  await prepareSignIn(guided);
  if (!managed()) {
    mkdirSync(directory, { mode: 0o700 });
    writeFileSync(marker, '', privateFile);
  }
  return exclusive(async () => {
    // Never recreate the approved slot before commit, even if missing. A
    // crash during sign-in must not pair a staged browser with a prior grant.
    const current = readGrant();
    if (current && exists(join(directory,current.slot),true) && !renew) {
      let snapshot;
      try {
        snapshot=await browser(current.slot,false,page=>readSaved(page,current,'accounts'),true);
      } catch (error) {
        // Only an expired session should lead to a new login.
        if (!(error instanceof Blocked) || error.message!=='sign_in_required') throw error;
      }
      if (snapshot) {
        if (current.live_account) tradeAccount(snapshot,current.live_account);
        else if (live) {
          const terminal=createInterface({input:process.stdin,output:process.stderr,historySize:0});
          const cancel=new AbortController();
          terminal.on('SIGINT',()=>cancel.abort());
          terminal.on('close',()=>cancel.abort());
          try {
            const live_account=await approveLive(terminal,snapshot,cancel.signal);
            atomicWrite(grant,{...current,live_account});
          } finally {terminal.close();}
        }
        return {...status(),session:'verified'};
      }
    }
    const slot = slots.find(name => name !== current?.slot);
    removeProfile(slot);
    mkdirSync(join(directory,slot), {mode:0o700});
    let committed = false;
    try {
      const approved = await browser(slot,true,page => authorize(page,guided,false,live,renew ? undefined : current?.key));
      const state = {...approved,slot};
      process.stderr.write('Checking that the sign-in was saved.\n');
      await checkSaved(state);
      atomicWrite(grant, state);
      committed = true;
      recordRead(true);
      if (current) removeProfile(current.slot);
      if (current?.live_account && !state.live_account) {
        process.stderr.write('Direct orders are now off. To enable them again, run opensarwa login --live.\n');
      }
      return {...status(),session:'verified',signed_in:true};
    } finally {
      if (!committed) removeProfile(slot);
    }
  });
}

// Interactive comparison with the signed-in site. No data leaves this command.
// Never expose a visible, full-rights session as an MCP tool.
export async function review(trade = false) {
  if (!process.stdin.isTTY || !process.stderr.isTTY) throw new Blocked('terminal_required');
  if (!managed()) throw new Blocked('permission_required');
  return exclusive(async () => {
    const state = approval();
    if (!state) throw new Blocked('permission_required');
    // The user can change logins here. Two profiles can have identical
    // account labels, so never carry direct access across manual browsing.
    if (state.live_account) {
      clearLive(state);
      process.stderr.write('Direct orders disabled for manual review. To enable them again, run opensarwa login --live.\n');
    }
    await browser(state.slot, true, async page => {
      page.on('framenavigated', frame => {
        if (frame === page.mainFrame() && !frame.url().startsWith(new URL(loginURL).origin + '/')) {
          void page.close().catch(() => {});
        }
      });
      await openPage(page, state.address);
      const home = await readDashboard(page,state.address,state.key,undefined,'accounts');
      if (inventory(home) !== state.inventory) throw new Blocked('inventory_changed');
      if (trade) {
        if (!home.inventory.home_balance_reconciled || home.accounts.filter(a => a.product === 'Trade').length !== 1) {
          throw new Blocked('unsupported_view');
        }
        const address = 'https://www.sarwa.co/trade';
        await openPage(page,address);
        if (page.url() !== address) throw new Blocked('unverified_address');
        process.stderr.write('Manual review only. No order has been entered or sent by OpenSarwa.\n');
      }
      process.stderr.write('Review the displayed figures privately. Close the browser to finish.\n');
      await page.waitForEvent('close', { timeout: 300_000 }).catch(error => {
        if (error.name !== 'TimeoutError') throw error;
      });
    });
    return status();
  });
}

export function snapshot() {
  return readAccounts('snapshot');
}

export function readAccounts(scope, alias, options) {
  return inTurn(() => withReader(({read}) => read(scope,alias,options)));
}

// A trade has no cached reads or shared tab. Keep the profile lock from
// before the duplicate check until any receipt has been recorded.
export async function withTradeSession(account, task, live=false, {write=false,signal}={}) {
  if (!managed()) throw new Blocked(live?'live_access_required':'permission_required');
  // A price can move while other work finishes. Never hold a real order in line.
  return inTurn(() => exclusive(async () => {
    if (signal?.aborted) throw new Blocked('request_cancelled');
    const state = approval();
    if (live && !state?.live_account) throw new Blocked('live_access_required');
    if (!state) throw new Blocked('permission_required');
    const liveAccount=live ? state.live_account : undefined;
    if (live && account!==undefined && account!==liveAccount) throw new Blocked('trade_account_required');
    return task(work => browser(state.slot,false,async page => {
      const start=performance.now();
      let document;
      const committed=frame=>{
        if (frame===page.mainFrame()) document ??= Math.round(performance.now()-start);
      };
      page.on('framenavigated',committed);
      const home = await readSaved(page,state,'accounts');
      page.off('framenavigated',committed);
      const ready=performance.now();
      const trade=tradeAccount(home,liveAccount ?? account);
      const safe = url => /^https:\/\/www\.sarwa\.co\/trade(?:[/?#]|$)/.test(url);
      let blocked = false;
      const reject = () => { blocked=true; void page.close().catch(()=>{}); };
      page.on('framenavigated',frame => {
        if (frame===page.mainFrame() && !safe(frame.url())) reject();
      });
      page.context().on('page',reject);
      await page.context().route('**/*',route=>{
        const request=route.request();
        if (!request.isNavigationRequest()) return resource(route);
        let frame;
        try { frame=request.frame(); } catch { return route.abort(); }
        if (frame===page.mainFrame() && request.method()==='GET' && safe(request.url())) return route.fallback();
        if (frame===page.mainFrame()) blocked=true;
        return route.abort();
      });
      const navigation=await openSection(page);
      function validate() {
        const current=approval();
        if (!current || Object.keys(state).some(k=>current[k]!==state[k])) throw new Blocked('permission_required');
        if (blocked || page.isClosed() || !safe(page.url())) throw new Blocked('order_changed');
      }
      validate();
      if (page.url()!==tradeURL) throw new Blocked('unverified_address');
      return work(page,validate,trade.alias,{balance:trade.balance,
        earnings:home.inventory.home_earnings_reconciled ? trade.earnings : null,start,ready,document,navigation});
    }),liveAccount);
  }),{wait:!write});
}

// Playwright timeouts cover individual calls. Bound the whole read too.
// On failure the enclosing browser callback closes all outstanding work.
const timeLimit = options => options?.history || options?.fills || options?.period ? 180_000 : 90_000;
async function boundedRead(work, limit = timeLimit()) {
  let timer;
  const deadline = new Promise((_,reject) => {
    timer = setTimeout(() => reject(new Blocked('timeout')),limit);
  });
  try { return await Promise.race([work(),deadline]); }
  finally { clearTimeout(timer); }
}

// Every read with the saved login. Name an ended session as such and note
// when the login last worked.
async function readSaved(page,state,scope,alias,options) {
  try {
    const result = await boundedRead(() => readApproved(page,state,scope,alias,options),timeLimit(options));
    recordRead();
    return result;
  } catch (error) {
    if (error instanceof Blocked && error.message === 'sign_in_required') error.stage ??= 'saved_session';
    throw error;
  }
}

export async function withReader(work) {
  if (!managed()) throw new Blocked('permission_required');
  return exclusive(async () => {
    const state = approval();
    if (!state) throw new Blocked('permission_required');
    return browser(state.slot,false,(page,settle) => work({
      read:(scope,alias,options) => readSaved(page,state,scope,alias,options),
      validate() {
        const current = approval();
        if (!current || Object.keys(state).some(k => current[k] !== state[k])) throw new Blocked('permission_required');
        if (page.isClosed() || page.url() !== 'about:blank') throw new Blocked('unexpected_browser_state');
      },
      async park() {
        // Stop the site's scripts and background refresh between requests.
        await settle(page);
        await page.goto('about:blank',{waitUntil:'commit',timeout:3000});
      },
      onIdle
    }),true);
  });
}

export function positionCheck(a,matched = reconcilePositions(a,true)) {
  if (matched === true) return a.rechecked ? 'matched_after_refresh' : 'matched';
  if (matched === false) return a.balanceChanged ? 'balance_changed' : 'mismatch';
  return 'insufficient_evidence';
}

function checkFlags(result) {
  return {
    home_balance_reconciled:result.inventory.home_balance_reconciled ?? null,
    home_earnings_reconciled:result.inventory.home_earnings_reconciled ?? null,
    checks:result.accounts.map(a => ({
      source:a.source ?? 'overview',
      positions:positionCheck(a),
      activity:a.activity?.length ? 'visible' : 'unknown',
      ambiguous:a.activity?.some(row => row.indistinguishable) ?? null,
      unsupported:a.activityReport?.unsupported == null ? null : a.activityReport.unsupported > 0,
      ...(a.issues && {issues:a.issues})
    }))
  };
}

async function checkSession(session, perform) {
  let partial;
  const progress = message => process.stderr.write(message + '\n');
  const checkpoint = (result,stage) => { partial = {stage,...checkFlags(result)}; };
  progress('Checking balances and holdings. No further approval needed.');
  try {
    const result = await perform(progress,checkpoint);
    return {status:'checked',session,...checkFlags(result)};
  } catch (error) {
    // A timeout may retain only check flags. An identity, authorization or
    // navigation failure invalidates everything, including earlier checks.
    if (!partial || !(error instanceof Blocked) || error.message !== 'timeout') throw error;
    return {status:'incomplete',session,reason:'timeout',...partial};
  }
}

export async function verify(guided = false, saved = false) {
  if (saved) return checkSession('reused',(progress,checkpoint) =>
    withReader(({read}) => read('verify',undefined,{progress,checkpoint})));
  await prepareSignIn(guided);
  return browser(null,true,async context => {
    const state = await temporaryTab(context, page => authorize(page,guided,true));
    return checkSession('closed',(progress,checkpoint) => boundedRead(() =>
      temporaryTab(context,page => readApproved(page,state,'verify',undefined,{progress,checkpoint}))));
  });
}

async function readApproved(page,state,scope,alias,options={}) {
  const {progress,checkpoint}=options;
  const verifying = scope === 'verify';
  const portfolio = scope==='portfolio' || scope==='portfolio_activity';
  const positions = scope==='positions' || portfolio || verifying;
  const history = scope==='activity' || scope==='portfolio_activity' || scope==='snapshot' || verifying;
  const started=performance.now();
  // Do not spend the remaining request budget waiting on one missing panel.
  const remaining=()=>Math.max(1000,Math.min(12000,timeLimit(options)-2000-Math.ceil(performance.now()-started)));
  const home = new URL(state.address).pathname==='/home';
  // Allow one main-frame GET per requested view. Never follow a site link
  // or accept a destination from the caller or dashboard text.
  let pending, rejected, cashEntry;
  // While renewing a saved session the site can reload itself through Login.
  // Allow that once, before anything is read, and only back to this address.
  let renewal = 'possible';
  let refuse;
  const refused = new Promise((_,reject) => { refuse = reject; });
  refused.catch(() => {});
  async function visit(address) {
    if (rejected) throw new Blocked(rejected);
    pending = address;
    // Home has its own readiness check. A deferred script can delay
    // DOMContentLoaded even after all approved cards and totals are visible.
    const waitForContent=home && address===state.address;
    await openPage(page, address, waitForContent ? 'commit' : 'domcontentloaded');
    if ((pending && renewal !== 'login') || rejected) throw new Blocked(rejected || 'unverified_address');
  }
  async function section(history=false,homeAddress,menuOnly=false) {
    if (rejected) throw new Blocked(rejected);
    const entry=cashEntry;
    cashEntry=undefined;
    if (entry!=null && (history || homeAddress) && page.url()===tradeURL+'/cash-breakdown') {
      // Prefer an existing menu. Some Cash Breakdown layouts replace it.
      // Only undo our own single same-document step, never an arbitrary Back.
      if (await section(history,homeAddress,true)==='menu') return 'menu';
      const returned=await page.evaluate(async ({index,url})=>{
        const nav=window.navigation;
        if (location.href!==url+'/cash-breakdown' || !nav?.canGoBack ||
            nav.currentEntry?.index!==index+1) return 'unsupported';
        const previous=nav.entries()[index];
        if (!previous?.sameDocument || previous.url!==url) return 'unsupported';
        try { await nav.back().finished; } catch { return 'rejected'; }
        // replaceState can replace the JS object while keeping its entry
        // key. Require the same position, exact address and navigation key.
        await new Promise(resolve=>setTimeout(resolve,0));
        return nav.currentEntry?.index===index && nav.currentEntry.key===previous.key &&
          location.href===url ? 'restored' : 'rejected';
      },{index:entry,url:tradeURL});
      if (returned==='rejected' || (returned==='restored' && page.url()!==tradeURL) || rejected) {
        throw new Blocked(rejected || 'unverified_address');
      }
      if (returned==='restored') {
        // The URL may be restored one render before the app restores its
        // menu. Wait only for visibility; openSection still validates it.
        const target={name:history?'Transactions':'Home',exact:true};
        const menu=page.getByRole('button',target).or(page.getByRole('tab',target));
        await menu.first().waitFor({state:'visible',timeout:1500}).catch(error=>{
          if (error.name!=='TimeoutError') throw error;
        });
        if (page.url()!==tradeURL || rejected) throw new Blocked(rejected || 'unverified_address');
      }
    }
    pending=homeAddress ?? (history ? tradeURL+'/transactions' : tradeURL);
    let navigation;
    try { navigation=await openSection(page,history,homeAddress,menuOnly); }
    finally { pending=undefined; }
    if (rejected) throw new Blocked(rejected);
    return navigation;
  }
  async function tradeView(account,overview,entered=false) {
    if (!entered) await section();
    const holdings=await readTrade(page, remaining(), scope==='details' || scope==='cash',
      positions ? account.balance : undefined,overview.inventory.home_earnings_reconciled ? account.earnings : null);
    if (account.rechecked && (!holdings?.cash || !holdings.positions?.length)) return;
    if (scope!=='snapshot' && holdings?.positions?.length) {
      const change=account.rechecked && holdingsChange(account,holdings);
      if (change) account.holdingsChange=change;
      account.positionsObservedAt=holdings.observedAt;
    }
    if (holdings?.cash) account.cash=holdings.cash;
    if (holdings?.positions?.length) account.positions=scope!=='snapshot' ? holdings.positions :
      holdings.positions.map(({displayed_return,...row})=>row);
    if (holdings?.tradeBalance) {
      account.components=holdings.components;
      account.homeBalance=account.balance;
      account.balance=holdings.tradeBalance;
      account.valuation_time=null;
    }
    if ((scope==='cash' || portfolio) && holdings?.cash) {
      // Keep the breakdown tied to this exact holdings observation. If
      // refreshing it fails, the prior limits no longer describe this read.
      for (const key of ['available_to_withdraw','equities_buying_power','crypto_buying_power','held_for_orders']) {
        account[key]=null;
      }
      const entry=await page.evaluate(()=>window.navigation?.currentEntry?.index);
      pending=tradeURL+'/cash-breakdown';
      try {
        const breakdown=await openCashBreakdown(page,account.cash);
        if (breakdown.cash && entry>=0) cashEntry=entry;
        Object.assign(account,breakdown);
      }
      finally { pending=undefined; }
    }
  }
  const guard = route => {
    const request = route.request();
    if (!request.isNavigationRequest()) return resource(route,true);
    // Embedded help and analytics frames aren't account views. Keep them
    // blocked without confusing them with attempts to replace the main page.
    let frame;
    try { frame = request.frame(); } catch { /* initial popup */ }
    if (frame?.parentFrame()) return route.abort();
    if (frame === page.mainFrame() && request.method() === 'GET' && request.url() === pending) {
      pending = undefined;
      return route.fallback();
    }
    if (frame === page.mainFrame() && request.method() === 'GET' && request.url() === loginURL && renewal === 'possible') {
      renewal = 'login';
      pending = state.address;
      return route.fallback();
    }
    rejected = request.url() === loginURL ? 'sign_in_required' : 'unverified_address';
    refuse(new Blocked(rejected)); // The page will not become ready now.
    return route.abort();
  };
  await page.context().route('**/*',guard);
  try {
    progress?.('Checking approved accounts on Home.');
    await visit(state.address);
    const selectTable = alias && (positions || scope === 'activity');
    let result = await Promise.race([refused,readDashboard(page, state.address, state.key, home ? 65000 : undefined,
      selectTable ? 'accounts' : scope==='cash' ? 'details' : scope)]);
    renewal = 'over';
    pending = undefined;
    if (inventory(result) !== state.inventory) throw new Blocked('inventory_changed');
    const tradeCount = result.accounts.filter(a => a.product === 'Trade').length;
    if (alias) {
      const target = result.accounts.findIndex(a => a.alias === alias);
      if (target < 0) throw new Blocked('account_not_found');
      // The fallback layout can contain every account's tables on one page.
      // Verify the index again after extracting just the selected panel.
      if (selectTable && !result.inventory.home_balance_reconciled) {
        result = await readDashboard(page, state.address, state.key, undefined, scope, target);
        if (inventory(result) !== state.inventory || result.accounts[target]?.alias !== alias) {
          throw new Blocked('inventory_changed');
        }
      }
      result.accounts = [result.accounts[target]];
    }
    if (scope === 'accounts') return result;
    if (scope === 'value_history') {
      const chosen = alias && result.accounts[0];
      if (chosen?.product === 'Invest' && result.inventory.home_balance_reconciled) {
        await readPortfolio(page,chosen,state.key,scope,view => inventory(view) === state.inventory,progress,undefined,options);
        return {source:'invest',account:chosen.alias,points:chosen.points};
      }
      if (chosen && chosen.product !== 'Trade') throw new Blocked('unsupported_view');
      const {alias:account} = tradeAccount(result);
      await section();
      await readTrade(page,remaining(),true);
      return {source:'trade',account,points:await readChart(page,'portfolio',options.period)};
    }
    if (scope === 'details') result.tradeCount=tradeCount;
    if (!result.inventory.home_balance_reconciled) return result;
    const investments = result.accounts.filter(a => a.product === 'Invest');
    const trade = tradeCount===1 && result.accounts.find(a => a.product==='Trade');
    // Invest details can unmount the Trade menu. Use it while on Home,
    // but keep the original order when the site has no safe shortcut.
    const tradeFirst=trade && investments.length && (portfolio || scope==='positions' || scope==='cash') &&
      await section(false,undefined,true)==='menu';
    if (tradeFirst) await readTradeAccount(true);
    async function returnHome(menu) {
      if (menu) await section(false,state.address);
      else await visit(state.address);
      const again = await readDashboard(page,dashboardURL(page.url()),state.key,undefined,'accounts');
      if (!again.inventory.home_balance_reconciled || inventory(again)!==state.inventory) throw new Blocked('inventory_changed');
    }
    for (const [i, account] of investments.entries()) {
      if (i || tradeFirst) {
        await returnHome(!i);
      }
      progress?.(scope === 'activity' ? 'Checking Invest activity.' : 'Checking Invest holdings.');
      checkpoint?.(result,'invest');
      const issues = await readPortfolio(page, account, state.key, scope==='cash' || scope==='portfolio' ? 'positions' : scope,
        view => inventory(view) === state.inventory, progress, () => returnHome(false), options.history,
        options.fills && {...options.fills,until:started+timeLimit(options)-15000});
      if (scope !== 'snapshot') {
        account.source = 'invest';
        if (issues.length) account.issues = issues;
      }
    }
    if (trade && !tradeFirst) await readTradeAccount(false);
    async function readTradeAccount(entered) {
      if (scope !== 'snapshot') trade.source = 'trade';
      if (scope !== 'activity') {
        checkpoint?.(result,'trade');
        progress?.('Checking Trade holdings.');
        await tradeView(trade,result,entered);
      }
      if (history) {
        checkpoint?.(result,'activity');
        if (verifying) progress?.('Checking recent activity.');
        progress?.('Checking Trade activity.');
        // Opened directly, the page can load without the selected account.
        // Enter through Trade and wait until its account is on screen.
        const open = async () => {
          if (scope === 'activity') {
            await section();
            await readTrade(page,remaining(),true);
          }
          await section(true);
          if (options.history) progress?.('Reading older Trade activity.');
          return readActivity(page, remaining(), true, options.history);
        };
        let report = await open();
        // A history read has time for one more try from the start.
        if (!report && options.history) {
          await returnHome(false);
          report = await open();
        }
        if (report?.rows?.length) trade.activity = report.rows;
        if (report?.complete !== undefined) trade.activityComplete = report.complete;
        const reason = !report ? 'panel_timeout' : report.unsettled && 'panel_unsettled';
        if (reason && scope !== 'snapshot') trade.issues = [{section:'activity',stage:'activity_rows',reason}];
        if (scope !== 'snapshot') trade.activityReport = report;
      }
    }
    // Do not substitute a Home value for a contradictory same-screen total.
    if (positions) {
      const mismatches = result.accounts.filter(a => !a.homeBalance && reconcilePositions(a,true) === false);
      if (mismatches.length) {
        checkpoint?.(result,'balance_recheck');
        progress?.('Rechecking balances on Home.');
        // Trade reopens its last section, so after Transactions only a full
        // reload of Home makes the Trade menu lead to the holdings again.
        if (home && !history && page.url().startsWith(tradeURL)) await section(false,state.address);
        else await visit(state.address);
        const fresh = await readDashboard(page,home ? dashboardURL(page.url()) : state.address,state.key,undefined,'accounts');
        if (inventory(fresh) !== state.inventory || fresh.inventory.home_balance_reconciled !== true) {
          throw new Blocked('inventory_changed');
        }
        if (portfolio) {
          result.overall_balance=fresh.overall_balance;
          result.retrieved_at=fresh.retrieved_at;
        }
        for (const account of portfolio ? result.accounts : mismatches) {
          const latest = fresh.accounts.find(a => a.alias === account.alias);
          if (account.homeBalance) {
            account.homeBalance=latest.balance;
            continue;
          }
          account.balanceChanged = latest.balance.amount !== account.balance.amount;
          account.balance = latest.balance;
          account.earnings=latest.earnings;
          account.valuation_time = latest.valuation_time;
          account.rechecked = mismatches.includes(account) || account.balanceChanged;
          // A moving market can make both Home observations stale relative
          // to the rows. Refresh the whole panel once within the read budget.
          if (account.source==='trade' && account.balanceChanged &&
              reconcilePositions(account,true)===false && performance.now()-started<30000) {
            checkpoint?.(result,'holdings_recheck');
            progress?.('Rechecking Trade holdings against the new balance.');
            await tradeView(account,fresh);
          }
        }
      }
    }
    for (const account of result.accounts) {
      for (const name of ['cash','net_deposits','positions','activity']) {
        if (account[name]) account.coverage[name] = Array.isArray(account[name]) ? 'visible_rows_only' : 'visible';
      }
      if (scope === 'snapshot') account.positions_reconciled = reconcilePositions(account);
    }
    return result;
  } finally {
    await page.context().unroute('**/*',guard);
    if (rejected) throw new Blocked(rejected);
  }
}
