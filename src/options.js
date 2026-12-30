import { Blocked } from './values.js';

// Reads the options screens. It opens lists and contract details only, never
// the Buy or Sell button that starts an order.
function screen({symbol, step, label, type, strike, at, original}) {
  const invalid = {error:true};
  const visible = el => el.checkVisibility({opacityProperty:true,visibilityProperty:true}) && el.getClientRects().length > 0;
  const text = el => el.innerText.trim().replace(/\s+/g,' ');
  const find = (root,css) => [...root.querySelectorAll(css)].filter(visible);
  if (window !== top || location.origin !== 'https://www.sarwa.co' ||
      find(document,'input[type=password],input[autocomplete~="one-time-code" i],[role=alert]').length) return invalid;
  // Press only the control that was checked, in the same task as the check.
  function press(el) {
    if (!el || !original) return el || false;
    el.scrollIntoView({block:'center',inline:'center',behavior:'instant'});
    const {x,y,height} = el.getBoundingClientRect();
    const top = document.elementFromPoint(x + 12,y + height/2);
    if (el !== original || !el.contains(top) || el.closest('a,form') || el.matches(':disabled,[aria-disabled=true]')) return invalid;
    el.click();
    return {clicked:true};
  }
  if (step === 'open') {
    if (location.pathname !== '/trade/asset/' + symbol) return invalid;
    const buttons = find(document,'button,[role=button]').filter(el => text(el) === 'Trade Options');
    return buttons.length > 1 ? invalid : press(buttons[0]);
  }
  if (step === 'details') {
    if (location.pathname !== '/trade/options/view-option-details') return false;
    const dialogs = find(document,'[role=dialog]');
    if (dialogs.length !== 1) return false;
    const values = [], walker = document.createTreeWalker(dialogs[0],NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const value = walker.currentNode.data.trim().replace(/\s+/g,' ');
      if (value && visible(walker.currentNode.parentElement)) values.push(value);
    }
    return values.includes('Vega') && {title:find(dialogs[0],'h1,h2,[role=heading]').map(text),values};
  }
  if (location.pathname !== '/trade/options/' + symbol) return step === 'expiries' ? false : invalid;
  const tabs = find(document,'[role=tab]').filter(el => el.closest('[role=tablist]')?.querySelector('[role=tab][aria-label="Option Screener"]'));
  const names = tabs.map(el => el.ariaLabel?.trim());
  if (step === 'expiries') return names.length > 1 && names.every(Boolean) && {names:names.filter(name => name !== 'Option Screener')};
  const tab = tabs[names.indexOf(label)];
  if (!tab || names.indexOf(label) !== names.lastIndexOf(label)) return invalid;
  if (step === 'expiry') return tab.matches('[aria-selected=true]') ? {ready:true} : press(tab);
  // The asset page underneath has its own Buy and Sell, so find the one group
  // that also holds Call and Put.
  const toggles = find(document,'button[aria-selected],[role=button][aria-selected]');
  const call = toggles.filter(el => /^call$/i.test(text(el))), put = toggles.filter(el => /^put$/i.test(text(el)));
  if (call.length !== 1 || put.length !== 1) return call.length > 1 || put.length > 1 ? invalid : false;
  let bar = call[0].parentElement;
  while (bar && !(bar.contains(put[0]) && find(bar,'[aria-selected]').some(el => /^buy$/i.test(text(el))))) bar = bar.parentElement;
  const buy = bar ? find(bar,'button[aria-selected],[role=button][aria-selected]').filter(el => /^buy$/i.test(text(el))) : [];
  const wanted = type === 'put' ? put[0] : call[0];
  if (step === 'type') return wanted.matches('[aria-selected=true]') ? {ready:true} : press(wanted);
  // Prices are those for buying a contract.
  if (!tab.matches('[aria-selected=true]') || !wanted.matches('[aria-selected=true]') || buy.at(-1)?.matches('[aria-selected=true]') !== true) return false;
  const rows = find(document,'button,[role=button]').filter(el => /^\$[\d,.]+ (Call|Put)\b/.test(text(el)));
  let list = rows[0]?.parentElement;
  while (list && !(list.scrollHeight > list.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(list).overflowY))) list = list.parentElement;
  if (step === 'scroll') {
    if (at) rows.find(el => text(el).startsWith(at + ' '))?.scrollIntoView({block:'start',behavior:'instant'});
    else if (list) list.scrollTop = 0;
    return true;
  }
  // A loading placeholder covers the rows until Sarwa has their figures.
  const ready = rows.some(el => {
    const {x,y,height} = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(x + 12,y + height/2));
  });
  if (!ready) return false;
  if (step === 'contract') {
    const match = rows.filter(el => text(el).split(' ')[0].replaceAll(',','') === '$' + strike);
    if (match.length !== 1) return match.length ? invalid : {missing:true};
    return press(match[0]);
  }
  return {
    top:!list || list.scrollTop < 4,end:!list || list.scrollTop + list.clientHeight > list.scrollHeight - 4,
    rows:rows.map(el => { const {y,height} = el.getBoundingClientRect(); return {text:text(el),y,height}; })
  };
}

const plain = value => value.replaceAll(',','');
const usd = value => {
  if (value === '-') return null;
  const match = /^(-?)\$((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,8})?)$/.exec(value ?? '');
  if (!match) throw new Blocked('options_unverified');
  return {amount:match[1] + plain(match[2]),currency:'USD'};
};
const number = pattern => value => {
  if (value === '-') return null;
  const match = pattern.exec(value ?? '');
  if (!match) throw new Blocked('options_unverified');
  return plain(match[1]).replace(/^\+/,'');
};
const percent = number(/^([+-]?[\d,]+(?:\.\d+)?)%$/);
const decimal = number(/^(-?\d+(?:\.\d+)?)$/);
const count = number(/^(\d{1,3}(?:,\d{3})+|\d+)$/);

// Sarwa names a date without its year. Dates are listed in order, so the year
// moves on whenever the month and day go back.
export function expiryDates(names, today = new Date()) {
  const now = new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(today);
  let year = Number(now.slice(0,4)), last = now.slice(5);
  const dates = names.map((name,i) => {
    const parsed = /^([A-Z][a-z]{2}) (\d{1,2})$/.exec(name), month = parsed && 'JanFebMarAprMayJunJulAugSepOctNovDec'.indexOf(parsed[1]);
    if (!parsed || month < 0 || month % 3) throw new Blocked('options_unverified');
    const day = String(month/3 + 1).padStart(2,'0') + '-' + parsed[2].padStart(2,'0');
    if (day < last || (i > 0 && day === last)) year++;
    last = day;
    const date = new Date(year + '-' + day);
    // Contracts expire on weekdays. A weekend means the year is wrong.
    if (Number.isNaN(date.valueOf()) || date.toISOString().slice(5,10) !== day || [0,6].includes(date.getUTCDay())) throw new Blocked('options_unverified');
    return year + '-' + day;
  });
  if (!dates.length) throw new Blocked('options_unverified');
  return dates;
}

export function optionRow(row, type) {
  const [strike,kind,breakeven,to_breakeven_percent,change_percent,price,extra] = row.split(' ');
  if (kind.toLowerCase() !== type || extra !== undefined) throw new Blocked('options_unverified');
  return {strike:usd(strike),price:usd(price),breakeven:usd(breakeven),
    to_breakeven_percent:percent(to_breakeven_percent),change_percent:percent(change_percent)};
}

export function optionDetails({title,values}, {symbol,strike,type,expiry}) {
  const [year,month,day] = expiry.split('-');
  const name = title.map(value => /^([A-Z.-]+) \$([\d,.]+) (Call|Put) (\d\d\/\d\d\/\d\d)$/.exec(value)).filter(Boolean);
  if (name.length !== 1 || name[0][1] !== symbol || plain(name[0][2]) !== strike || name[0][3].toLowerCase() !== type ||
      name[0][4] !== month + '/' + day + '/' + year.slice(2)) throw new Blocked('options_unverified');
  const after = (label,offset = 1) => {
    const i = values.indexOf(label);
    if (i < 0 || i !== values.lastIndexOf(label)) throw new Blocked('options_unverified');
    return values[i + offset];
  };
  const size = (label,pattern) => after(label) === '-' ? null : number(pattern)(after(label,2));
  return {
    bid:usd(after('Bid')),bid_size:size('Bid',/^x ?([\d,]+)$/),ask:usd(after('Ask')),ask_size:size('Ask',/^([\d,]+) ?x$/),
    mark:usd(after('Mark')),last_trade:usd(after('Last trade')),previous_close:usd(after('Prev close')),
    day_high:usd(after("Day's high")),day_low:usd(after("Day's low")),
    volume:count(after('Volume')),open_interest:count(after('Open interest')),implied_volatility_percent:percent(after('IV')),
    delta:decimal(after('Delta')),gamma:decimal(after('Gamma')),theta:decimal(after('Theta')),vega:decimal(after('Vega')),rho:decimal(after('Rho'))
  };
}

// The page must already show the verified asset.
export async function readOptions(page, {symbol,expiry,type,strike}, timeout = 12_000) {
  const wait = async (step,more) => {
    try { return await page.waitForFunction(screen,{symbol,type,step,...more},{timeout,polling:200}); }
    catch (error) { throw error.name === 'TimeoutError' ? new Blocked(step === 'open' ? 'options_unavailable' : 'options_unverified') : error; }
  };
  async function read(step,more) {
    const handle = await wait(step,more);
    try {
      const result = await handle.jsonValue();
      if (result.error) throw new Blocked('options_unverified');
      return result;
    } finally { await handle.dispose(); }
  }
  async function press(step,more) {
    const handle = await wait(step,more);
    try {
      const result = handle.asElement() ? await page.evaluate(screen,{symbol,type,step,...more,original:handle}) : await handle.jsonValue();
      if (result?.missing) throw new Blocked('option_not_listed');
      if (!result?.clicked && !result?.ready) throw new Blocked('options_unverified');
    } finally { await handle.dispose(); }
  }
  // Sarwa keeps only the rows near the scroll position, and opens a list near
  // the current price. Go from the first row to the last. Add only rows that
  // directly follow the ones already read, so that a gap can never be missed.
  async function readList(label) {
    const seen = new Map(), until = performance.now() + 4*timeout;
    const name = row => row.text.split(' ')[0], wanted = strike && Number(strike);
    let last = null, same = 0;
    await read('rows',{label});
    await page.evaluate(screen,{symbol,type,label,step:'scroll'});
    while (performance.now() < until) {
      await page.waitForTimeout(250);
      const {rows,top,end} = await read('rows',{label});
      if (new Set(rows.map(name)).size !== rows.length) throw new Blocked('options_unverified');
      let i = last ? rows.findIndex(row => name(row) === last) : top ? 0 : -1;
      if (i < 0) continue;
      seen.set(name(rows[i]),rows[i].text);
      while (rows[i + 1] && Math.abs(rows[i + 1].y - rows[i].y - rows[i].height) < rows[i].height*.9) seen.set(name(rows[++i]),rows[i].text);
      if (wanted && [...seen.keys()].some(key => Number(plain(key.slice(1))) === wanted)) return [...seen.values()];
      same = end && name(rows[i]) === last && i === rows.length - 1 ? same + 1 : 0;
      if (same === 2) return [...seen.values()];
      last = name(rows[i]);
      await page.evaluate(screen,{symbol,type,label,step:'scroll',at:last});
    }
    throw new Blocked('options_unverified');
  }
  await press('open');
  const {names} = await read('expiries');
  const expirations = expiryDates(names);
  if (!expiry) return {expirations};
  const label = names[expirations.indexOf(expiry)];
  if (!label) throw new Blocked('option_not_listed');
  await press('expiry',{label});
  await press('type',{label});
  const rows = await readList(label);
  const contracts = rows.map(row => optionRow(row,type)).sort((a,b) => a.strike.amount - b.strike.amount);
  if (!strike) return {expirations,contracts};
  const listed = contracts.find(item => Number(item.strike.amount) === Number(strike));
  if (!listed) throw new Blocked('option_not_listed');
  await press('contract',{label,strike:listed.strike.amount});
  // The labels can appear before their figures.
  for (const until = performance.now() + timeout;;) {
    try {
      const shown = optionDetails(await read('details'),{symbol,type,expiry,strike:listed.strike.amount});
      return {expirations,contracts:[listed],details:shown};
    } catch (error) {
      if (!(error instanceof Blocked) || performance.now() > until) throw error;
      await page.waitForTimeout(300);
    }
  }
}
