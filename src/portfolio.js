import { setTimeout as delay } from 'node:timers/promises';
import { Blocked } from './values.js';
import { historyTime } from './activity.js';
import { readChart } from './chart.js';
import { investButton } from './dashboard.js';
import { breakdowns, dateGroups, investActivity, investFills, investHistory, investPositions, joinGroups, rowLabel } from './invest.js';

const detail = '/home/invest/account-detail';
const portfolio = '/home/invest/portfolio-detail';
const breakdown = '/home/invest/activity-detail';

// Sarwa has labelled these tabs both ways. Accept only these exact names.
const tabs = {
  positions:/^\s*current[_ ]positions\s*$/i,
  activity:/^\s*transactions\s*$/i
};

export const issueStages = ['open_account','account_details','open_holdings','holdings_tab','holdings_rows',
  'return_to_account','activity_tab','activity_rows','activity_fills'];
export const issueReasons = ['control_missing','control_ambiguous','click_timeout','navigation_timeout',
  'panel_timeout','panel_unsettled','rows_rejected'];

// One section could not be read. Everything else on the page stays trusted.
// Carries fixed codes only, never page text, addresses or browser errors.
class Unread extends Error {
  constructor(stage, reason) {
    super(reason);
    Object.assign(this,{stage,reason});
  }
}

function timedOut(stage, reason) {
  return error => { throw error.name === 'TimeoutError' ? new Unread(stage,reason) : error; };
}

// The site opens these panels in the same document. Never create a URL
// containing a private identifier, accept a link or navigate to a detail URL.
function check(page, path) {
  const url = new URL(page.url());
  if (url.pathname === '/login') throw new Blocked('sign_in_required');
  if (url.origin !== 'https://www.sarwa.co' || url.pathname !== path || url.hash) {
    throw new Blocked('unverified_address');
  }
  return url;
}

// A missing section may be skipped only while still on one of these pages.
function approved(page) {
  const { pathname } = new URL(page.url());
  check(page, ['/home',detail,portfolio,breakdown].includes(pathname) ? pathname : detail);
}

// Read only the active panel's fields. Never return an account number or title.
function fields({mode, path}) {
  if (location.origin !== 'https://www.sarwa.co' || location.pathname !== path || location.hash) return false;
  const visible = e => !e.closest('[hidden],[aria-hidden=true],input,textarea,select,[contenteditable],script,style,svg') &&
    e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && e.getClientRects().length;
  if ([...document.querySelectorAll('input[type=password],input[autocomplete~="one-time-code" i],iframe[title*="captcha" i]')]
    .some(e => e.checkVisibility() && e.getClientRects().length)) return { auth:true };
  if ([...document.querySelectorAll('[aria-busy=true],[role=progressbar]')].some(visible)) return false;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let content = '';
  while (walker.nextNode()) {
    const el = walker.currentNode;
    if (visible(el.parentElement)) content += ' ' + el.data;
  }
  const text = content.replace(/\s+/g,' ').trim();
  if (mode === 'stats') {
    const stats = /Account Stats .*?Net Deposits ([-+]?)\s*\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?) .*?Portfolio Details/i.exec(text);
    if (stats) return { deposits:(stats[1] === '-' ? '-' : '') + stats[2].replaceAll(',', '') };
    return false;
  }
  if (mode === 'positions') {
    const current = /Current positions (?:Current positions )?([A-Z]{1,6}(?:[.-][A-Z]{1,2})? .+?USD Cash \(in USD\) [\d.]+ ?% ?\| ?\$ ?[\d,.]+)(?: |$)/i.exec(text);
    return current && current[1].includes('Market Value') ? { tokens:[current[1]] } : false;
  }
  // The newest panel is last in the document.
  if (mode === 'fills') return text.includes(' Date: ') && { tokens:[text.slice(text.lastIndexOf(' Date: ') + 1)] };
  const rows = /Transactions (?:Transactions )?([A-Z][a-z]{2} \d{1,2} *, \d{4} .+)/i.exec(text)?.[1];
  const dated = rows?.match(/^.+\$ ?[\d,.]+/)?.[0];
  return dated ? { tokens:[dated] } : false;
}

async function panel(page, mode, stage) {
  const path = mode === 'positions' ? portfolio : detail;
  const handle = await page.waitForFunction(fields, {mode,path}, { timeout:5_000, polling:200 })
    .catch(timedOut(stage,'panel_timeout'));
  let data = await handle.jsonValue();
  await handle.dispose();
  // The activity screen renders the newest group before older groups.
  // Require a settled list. Never request another page or merge two reads.
  if (mode === 'activity' && !data.auth) {
    let stable = 0;
    for (let i = 0; i < 18 && stable < 7; i++) {
      await delay(300);
      const next = await page.evaluate(fields, {mode,path});
      if (next.auth) throw new Blocked('sign_in_required');
      stable = next && next.tokens[0] === data.tokens?.[0] ? stable + 1 : 0;
      data = next;
    }
    if (stable < 7) throw new Unread(stage,'panel_unsettled');
  }
  check(page, path);
  if (data.auth) throw new Blocked('sign_in_required');
  return data;
}

// The site drops rows from the middle of a long list and leaves a blank gap.
// Read only the rendered stretch from just above the screen down to the end,
// then scroll to the end so that the site adds the next stretch.
function stretch({path, nudge}) {
  if (location.origin !== 'https://www.sarwa.co' || location.pathname !== path || location.hash) return null;
  const visible = e => !e.closest('[hidden],[aria-hidden=true],script,style,svg') &&
    e.checkVisibility({ opacityProperty:true, visibilityProperty:true }) && e.getClientRects().length;
  const dated = /^[A-Z][a-z]{2} \d{1,2} *, \d{4}$/;
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), nodes = [];
  while (walker.nextNode()) {
    const text = walker.currentNode.data.replace(/\s+/g,' ').trim(), el = walker.currentNode.parentElement;
    if (text && visible(el)) nodes.push({ text,el });
  }
  const start = nodes.findIndex(({text},i) => dated.test(text) && /^Transactions$/i.test(nodes[i - 1]?.text));
  if (start < 0) return null;
  let list = nodes[start].el;
  while (list && !(list.scrollHeight > list.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(list).overflowY))) {
    list = list.parentElement;
  }
  const edge = list ? list.getBoundingClientRect().top - 3*list.clientHeight : -Infinity;
  const near = nodes.slice(start).filter(({el}) => (!list || list.contains(el)) && el.getBoundingClientRect().top >= edge);
  const first = near.findIndex(({text}) => dated.test(text));
  const text = first < 0 ? '' : near.slice(first).map(node => node.text).join(' ').match(/^.+\$ ?[\d,.]+/)?.[0] ?? '';
  const has = name => near.some(node => node.text === name);
  // A small move back makes a stalled list load again.
  if (list) list.scrollTop = list.scrollHeight - (nudge ? 1.5*list.clientHeight : 0);
  return { text,more:has('See More'),ended:has('All records shown') && !has('See More') };
}

// Returns the rows and whether every row back to "since", or to the start of
// the account, was read. Running out of time keeps the newest rows.
async function older(page, recent, since, stage) {
  const end = performance.now() + historyTime;
  let groups = dateGroups(recent), rows = investHistory(groups), joined = true, ended = false;
  if (!rows) throw new Unread(stage,'rows_rejected');
  for (let idle = 0; idle < 10 && performance.now() < end;) {
    if (since && rows.at(-1).date < since) return { rows,complete:true };
    const view = await page.evaluate(stretch, { path:detail,nudge:idle % 2 === 1 });
    check(page, detail);
    const next = view?.text && joinGroups(groups,dateGroups(view.text));
    joined = !!next;
    ended = joined && view.ended;
    if (next && next.join(' ') !== groups.join(' ')) {
      rows = investHistory(next);
      if (!rows) throw new Unread(stage,'rows_rejected');
      groups = next;
      idle = 0;
    } else idle++;
    if (view?.more && idle === 2) await press(page.getByText('See More',{ exact:true }), stage);
    await delay(250);
  }
  if (!joined) throw new Unread(stage,'panel_unsettled');
  // The end note is shown from the start. It counts only once nothing is added.
  return { rows,complete:ended && performance.now() < end };
}

// Find one row in the rendered part of the list. If its date is not rendered,
// scroll one step towards it. Rows are matched by date, label and amount.
function rowAt({path, date, label, amount, start}) {
  if (location.origin !== 'https://www.sarwa.co' || location.pathname !== path || location.hash) return null;
  const visible = e => !e.closest('[hidden],[aria-hidden=true],script,style,svg') &&
    e.checkVisibility({ opacityProperty:true, visibilityProperty:true }) && e.getClientRects().length;
  const plain = text => text.replaceAll('−','-').replace(/\s+/g,' ').trim();
  const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let last, day, list;
  const dates = [], found = [];
  while (walker.nextNode()) {
    const text = plain(walker.currentNode.data), el = walker.currentNode.parentElement;
    if (!text || !visible(el)) continue;
    const stamp = /^([A-Z][a-z]{2}) (\d{1,2}) *, (\d{4})$/.exec(text);
    if (stamp && (day || /^Transactions$/i.test(last))) {
      day = stamp[3] + '-' + String(months.indexOf(stamp[1]) + 1).padStart(2,'0') + '-' + stamp[2].padStart(2,'0');
      dates.push({ day,el });
    } else if (day === date && text === label) {
      const button = el.closest('button,[role=button]');
      if (button && !button.closest('form,a') && plain(button.innerText).replace(/[ ,]/g,'') === (label + amount).replaceAll(' ','')) found.push(button);
    }
    last = text;
  }
  if (!dates.length) return 'closed';
  if (found.length) return found.length === 1 ? found[0] : null;
  list = dates[0]?.el;
  while (list && !(list.scrollHeight > list.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(list).overflowY))) list = list.parentElement;
  if (!list || dates.some(({ day:shown }) => shown === date)) return null;
  if (start) { list.scrollTop = 0; return false; }
  const top = list.getBoundingClientRect().top;
  const near = dates.filter(({ el }) => Math.abs(el.getBoundingClientRect().top - top) < 3*list.clientHeight);
  if (near.length) list.scrollTop += (near.some(({ day:shown }) => shown < date) ? -1 : 1)*1.5*list.clientHeight;
  return false;
}

// Open each purchase, sale and dividend in range, newest first, and add what
// its panel lists. Purchases and sales come first if time is short. A row that
// cannot be matched or verified keeps its total and gets no fills.
async function openRows(page, account, { from,to,limit,until = Infinity }, same) {
  const inRange = account.activity.filter(row => (!from || row.date >= from) && (!to || row.date <= to)).slice(0,limit);
  const wanted = inRange.filter(row => breakdowns[row.kind]);
  const report = account.fills = { expected:wanted.length,read:0 };
  const income = row => row.kind === 'Dividend';
  for (const rows of [wanted.filter(row => !income(row)),wanted.filter(income)]) {
    let start = true;
    for (const row of rows) {
      if (performance.now() >= until) return;
      if (row.indistinguishable) continue;
      const target = { path:detail,date:row.date,label:rowLabel(row.kind),amount:'$' + row.amount.amount };
      let opened = false, missed = 0;
      for (let step = 0; step < 80 && !opened && performance.now() < until; step++) {
        const handle = await page.evaluateHandle(rowAt,{ ...target,start });
        try {
          same(detail);
          const button = handle.asElement();
          if (button) {
            opened = await button.click({ timeout:3_000 }).then(() => true,error => {
              if (error.name === 'TimeoutError' || /not attached/i.test(error.message)) return false;
              throw error;
            });
          } else {
            // The list can be empty for a moment, or close after Go Back.
            const state = await handle.jsonValue();
            missed = state === false ? 0 : missed + 1;
            if (missed === 8 && state !== 'closed') break;
            if (missed === 8) {
              await press(page.getByRole('tab', { name:tabs.activity }), 'activity_fills');
              await page.waitForFunction(fields, { mode:'activity',path:detail }, { timeout:5_000, polling:200 })
                .then(shown => shown.dispose(),timedOut('activity_fills','panel_timeout'));
              start = true;
              missed = 0;
              continue;
            }
          }
        } finally { await handle.dispose(); }
        if (!missed) start = false;
        if (!opened) await delay(150);
      }
      if (!opened) continue;
      await page.waitForURL(url => url.pathname === breakdown, { timeout:5_000, waitUntil:'commit' })
        .catch(timedOut('activity_fills','navigation_timeout'));
      same(breakdown);
      let fills = null;
      for (const end = performance.now() + 4_000; !fills && performance.now() < end;) {
        const data = await page.evaluate(fields,{ mode:'fills',path:breakdown });
        same(breakdown);
        if (data?.auth) throw new Blocked('sign_in_required');
        fills = data && investFills(data.tokens[0],row);
        if (!fills) await delay(100);
      }
      await press(page.getByRole('button', { name:'Go Back', exact:true }), 'activity_fills');
      await page.waitForURL(url => url.pathname === detail, { timeout:4_000, waitUntil:'commit' })
        .catch(timedOut('activity_fills','navigation_timeout'));
      same(detail);
      if (fills) {
        row.fills = fills;
        report.read++;
      }
    }
  }
}

// Sarwa keeps earlier panels mounted underneath the current one. Use the only
// matching control, or the only one on top. Never choose between two.
async function press(found, stage) {
  const end = performance.now() + 3_000;
  for (let reason = 'control_missing';;) {
    const handles = await found.elementHandles();
    try {
      const top = [];
      for (const handle of handles) {
        if (handles.length === 1 || await handle.evaluate(el => {
          const { x,y,width,height } = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(x + width/2,y + height/2));
        })) top.push(handle);
      }
      if (top.length === 1) {
        try { return await top[0].click({ timeout:3_000 }); }
        catch (error) {
          if (error.name === 'TimeoutError') throw new Unread(stage,'click_timeout');
          // The page replaced the control while rendering. Look it up again.
          if (!/not attached/i.test(error.message)) throw error;
        }
      }
      reason = handles.length > 1 ? 'control_ambiguous' : 'control_missing';
    } finally { await Promise.all(handles.map(handle => handle.dispose())); }
    if (performance.now() >= end) throw new Unread(stage,reason);
    await delay(100);
  }
}

// Holdings and activity are read separately, so a failure in one leaves the
// other intact. Returns what could not be read. A failed identity, sign-in or
// address check still stops everything. "reopen" loads and verifies Home again.
// "history" also reads older activity, back to its optional "since" date.
// "fills" opens each purchase, sale and dividend for the funds behind it.
export async function readPortfolio(page, account, key, scope = 'snapshot', accepts, progress, reopen, history, fills) {
  check(page, '/home');
  const issues = [];
  let source;
  async function attempt(section, work) {
    try {
      await work();
      return true;
    } catch (error) {
      if (!(error instanceof Unread)) throw error;
      approved(page);
      issues.push({ section,stage:error.stage,reason:error.reason });
      progress?.('Could not read Invest ' + section + ' (' + error.stage + ', ' + error.reason + ').');
      return false;
    }
  }
  // Every panel must belong to the account first opened from the approved card.
  function same(path) {
    const { search,searchParams } = check(page, path);
    if (path === breakdown) {
      // This address adds the row's date and type to the account.
      if (![...source.searchParams].every(([name,value]) => searchParams.get(name) === value)) throw new Blocked('inventory_changed');
      return;
    }
    if (!search || (source && search !== source.search)) throw new Blocked('inventory_changed');
  }
  async function open() {
    const selected = await investButton(page,account.alias,key,accepts);
    progress?.('Verified Invest account on Home.');
    try { await selected.click({ timeout:3_000 }).catch(timedOut('open_account','click_timeout')); }
    finally { await selected.dispose(); }
    await page.waitForURL(url => url.pathname === detail, { timeout:5_000, waitUntil:'commit' })
      .catch(timedOut('open_account','navigation_timeout'));
    same(detail);
    source ??= new URL(page.url());
  }
  async function stats() {
    const { deposits } = await panel(page, 'stats', 'account_details');
    same(detail);
    account.net_deposits = { amount:deposits, currency:'USD' };
    progress?.('Verified Invest detail panel.');
  }
  async function holdings() {
    await press(page.getByRole('button', { name:'View details', exact:true }), 'open_holdings');
    // These panels navigate in the same document. Their own field checks
    // establish readiness even if unrelated deferred scripts still run.
    await page.waitForURL(url => url.pathname === portfolio, { timeout:4_000, waitUntil:'commit' })
      .catch(timedOut('open_holdings','navigation_timeout'));
    same(portfolio);
    await press(page.getByRole('tab', { name:tabs.positions }), 'holdings_tab');
    const { tokens } = await panel(page, 'positions', 'holdings_rows');
    same(portfolio);
    const positions = investPositions(tokens);
    if (!positions) throw new Unread('holdings_rows','rows_rejected');
    Object.assign(account, positions, scope !== 'snapshot' && { positionsObservedAt:new Date().toISOString() });
  }
  async function goBack() {
    const { pathname } = new URL(page.url());
    if (source && pathname === detail) return same(detail);
    try {
      if (pathname !== portfolio) throw new Unread('return_to_account','navigation_timeout');
      await press(page.getByRole('button', { name:'Go Back', exact:true }), 'return_to_account');
      await page.waitForURL(url => url.href === source.href, { timeout:4_000, waitUntil:'commit' })
        .catch(timedOut('return_to_account','navigation_timeout'));
    } catch (error) {
      if (!(error instanceof Unread) || !reopen) throw error;
      approved(page);
      await reopen().catch(failure => {
        throw failure.message === 'timeout' ? new Unread('return_to_account','navigation_timeout') : failure;
      });
      await open();
    }
  }
  async function activity() {
    await press(page.getByRole('tab', { name:tabs.activity }), 'activity_tab');
    same(detail);
    const { tokens } = await panel(page, 'activity', 'activity_rows');
    same(detail);
    const rows = investActivity(tokens);
    if (!rows) throw new Unread('activity_rows','rows_rejected');
    if (history) {
      progress?.('Reading older Invest activity.');
      const { rows:all,complete } = await older(page,tokens[0],history.since,'activity_rows');
      same(detail);
      Object.assign(account,{ activity:all,activityComplete:complete });
    } else account.activity = rows;
    if (fills) {
      progress?.('Opening Invest purchases, sales and dividends.');
      await openRows(page,account,fills,same);
    }
  }
  const opened = await attempt('account', open);
  if (opened && scope !== 'value_history') await attempt('account', stats);
  if (scope === 'details') return issues;
  if (scope === 'value_history') {
    if (issues.length) throw new Blocked('chart_unavailable');
    account.points = await readChart(page,'invest',history.period);
    same(detail);
    return issues;
  }
  if (scope !== 'activity' && opened) await attempt('positions', holdings);
  if (scope !== 'positions') await attempt('activity', async () => { await goBack(); await activity(); });
  return issues;
}
