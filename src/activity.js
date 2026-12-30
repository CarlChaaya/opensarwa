import { setTimeout as delay } from 'node:timers/promises';
import { Blocked } from './values.js';

const address = 'https://www.sarwa.co/trade/transactions';
// Longest time spent loading older rows of one account.
export const historyTime = 60_000;

// Keep unrecognized text, links and identifiers inside the page.
function activity(expected) {
  if (document.readyState==='loading' || !document.body) return false;
  if (location.href !== expected) return false;
  const visible = el => !el.closest('[hidden],[aria-hidden="true"]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getClientRects().length;
  const any = selector => [...document.querySelectorAll(selector)].some(visible);
  const text = el => el.innerText?.replace(/\s+/g, ' ').trim() ?? '';
  if (any('input[type=password],input[autocomplete~="one-time-code" i],iframe[title*="captcha" i]') ||
      [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading],button')].some(el =>
        visible(el) && /^(?:log in|sign in|verify|security check|session expired|two.factor|enter code|captcha)\b/i.test(text(el)))) {
    return { error: 'sign_in_required' };
  }
  if (any('[aria-busy=true],[role=progressbar],dialog[open],[role=dialog]')) return false;

  const columns = ['Time', 'Activity Type', 'Price', 'Amount', 'Total Cost/Credit'];
  const cells = row => [...row.children].filter(visible);
  const candidates = [...document.querySelectorAll('div,tr,[role=row],button,[role=button]')].filter(el =>
    el.childElementCount >= columns.length && visible(el) && cells(el).length === columns.length &&
    !el.querySelector('input,textarea,select,[contenteditable]') &&
    cells(el).every(cell => [...cell.querySelectorAll('*')].every(visible)));
  // A group of five rows also has five children. In document order an
  // enclosing group is immediately followed by its first candidate row.
  const rows = candidates.filter((row,i)=>!row.contains(candidates[i+1] ?? null));
  const headers = rows.filter(row => columns.every((name, i) => text(cells(row)[i]) === name));
  if (headers.length !== 1) return false;
  const header = headers[0];
  const decimal = value => /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(value) ? value.replaceAll(',', '') : null;
  const usd = amount => ({ amount, currency: 'USD' });
  const result = [];
  let observed = 0;
  for (const row of rows) {
    if (!(header.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
    const [when, label, price, quantity, total] = cells(row).map(text);
    const stamp = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4}) ((?:[01]\d|2[0-3]):[0-5]\d)$/.exec(when);
    observed++;
    if (!stamp) continue;
    // The web view also displays M/D/YY for recent activity.
    const date = (stamp[3].length === 2 ? '20' : '') + stamp[3] + '-' +
      stamp[1].padStart(2, '0') + '-' + stamp[2].padStart(2, '0');
    if (!Number.isFinite(Date.parse(date)) || !new Date(date).toISOString().startsWith(date)) continue;

    const trade = /^(Buy|Sell) ([A-Z]{1,6}(?:[.-][A-Z]{1,2})?)$/.exec(label);
    const dividend = /^([A-Z]{1,6}(?:[.-][A-Z]{1,2})?) Dividend$/.exec(label);
    const kind = trade ? trade[1] : dividend ? 'Dividend' : label === 'Cash deposit' ? 'Deposit' :
      ['Interest', 'Reward'].find(name => name === label);
    if (!kind) continue;
    // Sarwa shows a dividend it takes back with a minus sign.
    const cost = /^([+-])\s*\$\s*([\d,.]+)$/.exec(total);
    if (!cost || !decimal(cost[2]) || (kind !== 'Dividend' && (cost[1] === '-') !== (kind === 'Buy'))) continue;
    const amount = usd((cost[1] === '-' ? '-' : '') + decimal(cost[2]));
    const item = { date, time: stamp[4], kind, amount, status: 'unknown' };
    if (trade) {
      const unit = decimal(/^\$\s*([\d,.]+)$/.exec(price)?.[1]);
      const shares = decimal(/^([\d,.]+) shares?$/.exec(quantity)?.[1]);
      if (!unit || !shares) continue;
      item.symbol = trade[2];
      item.quantity = shares;
      item.price = usd(unit);
    } else {
      if (price !== '-' || quantity !== '-') continue;
      if (dividend) item.symbol = dividend[1];
    }
    result.push(item);
  }
  const unsupported = observed - result.length;
  if (!result.length) return observed ? {rows:null,observed,unsupported} : false;
  // The page gives no transaction identifier. Equal minute-level rows can
  // be separate fills. Preserve the display and mark both sides of a tie.
  const seen = new Map();
  for (const item of result) {
    const key = JSON.stringify(item);
    const earlier = seen.get(key);
    if (earlier) earlier.indistinguishable = item.indistinguishable = true;
    else seen.set(key, item);
  }
  return { rows: result, observed, unsupported };
}

// Scroll the list to its end so that the site adds the next rows. Returns
// whether the site says that nothing older is left.
function scroll({expected, nudge}) {
  if (location.href !== expected) return false;
  const visible = el => el.checkVisibility({ opacityProperty:true, visibilityProperty:true }) && el.getClientRects().length;
  const leaves = [...document.querySelectorAll('body *')].filter(el => !el.childElementCount && visible(el));
  let list = leaves.findLast(el => /^\d{1,2}\/\d{1,2}\/\d{2,4} \d{2}:\d{2}$/.test(el.textContent.trim()));
  while (list && !(list.scrollHeight > list.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(list).overflowY))) {
    list = list.parentElement;
  }
  // A small move back makes a stalled list load again.
  if (list) list.scrollTop = list.scrollHeight - (nudge ? 1.5*list.clientHeight : 0);
  return leaves.some(el => (!list || list.contains(el)) && /^All records loaded\.?$/.test(el.textContent.trim()));
}

// Load older rows, back to "since" if given. The site only adds rows at the
// end, so everything already read must stay in place. Otherwise a row could be
// lost unnoticed. Running out of time keeps the newest rows.
async function older(page, report, since) {
  const end = performance.now() + historyTime;
  const plain = rows => (rows ?? []).map(({indistinguishable,...row}) => JSON.stringify(row));
  const finish = complete => ({...report,complete:complete && report.unsupported === 0});
  for (let idle = 0, ended = false; performance.now() < end; await delay(250)) {
    const dates = (report.rows ?? []).map(row => row.date);
    if (since && dates.at(-1) < since && dates.every((date,i) => !i || date <= dates[i - 1])) return finish(true);
    if (idle >= (ended ? 2 : 16)) return finish(ended);
    ended = await page.evaluate(scroll, { expected:address,nudge:idle % 4 === 3 });
    const next = await page.evaluate(activity, address);
    checkAddress(page);
    if (next.error) throw new Blocked(next.error);
    if (!next || next.observed === report.observed) { idle++; continue; }
    const known = plain(report.rows), rows = plain(next.rows);
    if (next.observed < report.observed || !known.every((row,i) => row === rows[i])) {
      return {...report,rows:null,complete:false,unsettled:true};
    }
    report = next;
    idle = 0;
  }
  return finish(false);
}

function checkAddress(page) {
  if (/^https:\/\/www\.sarwa\.co\/login(?:[/?#]|$)/.test(page.url())) throw new Blocked('sign_in_required');
  if (page.url() !== address) throw new Blocked('unverified_address');
}

export async function readActivity(page, timeout = 12_000, report = false, history) {
  checkAddress(page);
  let handle;
  try {
    handle = await page.waitForFunction(activity, address, { timeout, polling: 250 });
    let result = await handle.jsonValue();
    // The table can show placeholders before its rows arrive. Report rows as
    // unsupported only if none became readable after a short wait.
    for (const end = performance.now() + Math.min(timeout, 4000); result.rows === null && performance.now() < end;) {
      await delay(250);
      checkAddress(page);
      result = await page.evaluate(activity, address) || result;
    }
    checkAddress(page);
    if (result.error) throw new Blocked(result.error);
    if (history) result = await older(page,result,history.since);
    return report ? result : result.rows;
  } catch (error) {
    checkAddress(page);
    if (error.name === 'TimeoutError') return null;
    throw error;
  } finally {
    await handle?.dispose();
  }
}
