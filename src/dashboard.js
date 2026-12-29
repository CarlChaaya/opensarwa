import { Blocked, summarize } from './values.js';

export const loginURL = 'https://www.sarwa.co/login';

// Only reuse a dashboard address observed and approved during a manual login.
// The one known Home flag carries no identifiers. Reject all other queries.
export function dashboardURL(value) {
  if (value === 'https://www.sarwa.co/home?initial=false') return value;
  let url;
  try { url = new URL(value); } catch { throw new Blocked('unverified_address'); }
  const path = /^\/(?:(?:en|ar)\/)?(?:(?:app|home|accounts|dashboard|overview|portfolios?)(?:\/|$)){0,3}$/;
  if (url.origin !== new URL(loginURL).origin || url.username || url.password ||
      url.href !== value || !path.test(url.pathname) ||
      url.href !== url.origin + url.pathname) throw new Blocked('unverified_address');
  return value;
}

// Do not inspect the login, verification or redirect page, even after a user action.
export function waitForOverview(page, timeout = 600_000) {
  return page.waitForURL(url => {
    try { return url.pathname !== '/' && dashboardURL(url.href) === url.href; }
    catch { return false; }
  }, { timeout, waitUntil: 'domcontentloaded' });
}

// Runs inside the browser. Read only visible inventory labels and table cells.
// Never follow links, open menus, inspect login fields or collect page HTML.
function inventory({address, settling, scope, target, login}) {
  // The app can route back to Login after polling starts. Stop before
  // inspecting that document. A transient form on Home may still recover.
  if (location.href === login) return {error:'auth'};
  if (location.href !== address) return false;
  if (document.readyState==='loading') return settling ? false : {error:'loading'};
  const visible = node => node && !node.closest('[hidden],[aria-hidden="true"]') &&
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && node.getClientRects().length;
  const all = (root, css) => [...root.querySelectorAll(css)].filter(visible);
  function text(node) {
    if (!visible(node) || node.querySelector('input,textarea,select,[contenteditable]') ||
        [...node.querySelectorAll('*')].some(el => !visible(el))) return '';
    const value = node.innerText.replace(/\s+/g, ' ').trim();
    return value.length <= 256 ? value : '';
  }
  const headings = 'h1,h2,h3,h4,h5,h6,[role="heading"]';
  const titles = all(document, headings);
  if (all(document, 'input[type=password],input[autocomplete~="one-time-code" i],iframe[title*="captcha" i]').length ||
      titles.some(h => /^(?:log in|sign in|verify|security check|session expired|two.factor|enter code|captcha)\b/i.test(text(h)))) {
    // During startup Home can briefly display sign-in before restoring
    // its session. Read no account fields until all auth controls are gone.
    return settling && location.pathname === '/home' ? false : { error: 'auth' };
  }
  if (all(document, '[aria-busy=true],[role=progressbar]').length) return settling ? false : {error:'loading'};
  if (all(document, 'dialog[open],[role=dialog]').length) return false;
  const language = document.documentElement.lang;
  if (language && !/^en(?:-|$)/i.test(language)) return {error:'language'};
  // Home has named portfolio buttons and a separate overall balance. Collect
  // visible text nodes so hidden values, charts and editable fields stay out.
  if (location.pathname === '/home') {
    const words = root => {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      const result = [];
      while (walker.nextNode()) {
        const parent = walker.currentNode.parentElement;
        if (!visible(parent) || parent.closest('script,style,svg,input,textarea,select,[contenteditable]')) continue;
        const part = walker.currentNode.data.trim();
        if (part) result.push(part);
      }
      return result.join(' ').replace(/\s+/g, ' ').replace(/\$\s+/g, '$').replace(/\s+%/g, '%');
    };
    const buttons = all(document, 'button,[role=button]');
    const accounts = buttons.map(button => ({button,label:words(button)}))
      .filter(({label}) => /\bAccount Balance Earnings\b/i.test(label));
    if (!accounts.length || accounts.length > 50) return false;
    const cards = [];
    for (const {label,button} of accounts) {
      const match = /^(.{1,120}?) (?:Risk ([1-7])\s*\/\s*7 )?Account Balance Earnings ([-+]?\$[\d,.]+) ([-+]?[\d,.]+)% ([-+]?\$[\d,.]+)$/i.exec(label);
      if (!match) return false;
      const [, name, risk, balance, returns, earnings] = match;
      const product = risk ? 'Invest' : /^Sarwa (Trade|Save|Save\+|Save Halal|Crypto)$/i.exec(name)?.[1];
      if (!product) return { error: 'inventory' };
      cards.push({ fields: { product, 'account name': name, currency: 'USD',
        balance: balance.replace(/[+$]/g, ''), earnings: earnings.replace(/[+$]/g, ''),
        returns: returns.replace('+',''), risk } });
      // Only the selection call retains an in-page reference. Do not return
      // controls to ordinary readers, or select links or form submissions.
      if (scope === 'invest-card' && risk && !button.closest('a[href],form') &&
          !button.querySelector('a[href],input,textarea,select,[contenteditable]')) {
        cards.at(-1).button = button;
      }
    }
    const totals = all(document, 'div,span,p,h1,h2,h3').filter(node =>
      !node.children.length && /^overall balance$/i.test(node.innerText.trim()));
    if (totals.length !== 1) return false;
    for (let block = totals[0].parentElement; block && block !== document.body; block = block.parentElement) {
      const summary = /(?:^| )Overall balance \$([\d,.]+) Earnings ([-+]?)\$([\d,.]+) Returns\b/i.exec(words(block));
      if (summary) return { cards, overall: summary[1], earnings: (summary[2] === '-' ? '-' : '') + summary[3] };
    }
    return false;
  }
  const heading = /^(?:my |your |all )?accounts(?:\s*\((\d+)\))?$/i;
  const titlesFound = titles.filter(h => heading.test(text(h)));
  if (titlesFound.length !== 1) return false;
  const title = titlesFound[0];
  const root = title.closest('section,main,[role=region],[role=main]');
  if (!root) return false;
  const pagination = /^(?:(?:show|load) more|(?:view|show) all accounts|next(?: page)?$)\b/i;
  if (all(root, 'a,button,[role=button]').some(el =>
    el.matches('a[rel~="next" i]') || pagination.test(text(el)) || pagination.test(el.getAttribute('aria-label')))) {
    return { error: 'inventory' };
  }

  const labels = ['product','account number','account id','account name','portfolio name','ownership',
    'balance','account value','portfolio value','currency','as of','valuation date'];
  if (scope === 'positions' || scope === 'verify') labels.push('cash');
  if (scope === 'details') labels.push('unsettled funds','unsettled cash');
  if (['details','snapshot','portfolio','portfolio_activity'].includes(scope)) labels.push('fees','cash','invested value','buying power','available to withdraw');
  const label = el => text(el).toLowerCase().replace(/:$/, '');
  function readTable(table, columns) {
    const rows = [...table.rows].filter(visible);
    if (rows.length < 2 || rows.length > 501 || table.querySelector('table')) return null;
    // Filtering cells separately can put a visible amount under a different heading.
    const ambiguous = cell => !visible(cell) || cell.colSpan !== 1 || cell.rowSpan !== 1;
    const headerCells = [...rows.shift().cells];
    if (headerCells.some(cell => cell.tagName !== 'TH' || ambiguous(cell))) return null;
    const headers = headerCells.map(label);
    if (!headers.length || headers.includes('') || new Set(headers).size !== headers.length) return null;
    const entries = [];
    for (const row of rows) {
      const cells = [...row.cells];
      if (cells.length !== headers.length || cells.some(ambiguous)) return null;
      const entry = {};
      headers.forEach((name, i) => { if (columns.includes(name)) entry[name] = text(cells[i]); });
      entries.push(entry);
    }
    return entries;
  }

  const cards = [];
  const panels = 'article,section,li,[role=listitem],[role=region]';
  const outermost = element => {
    const parent = element.parentElement.closest(panels);
    return !parent || parent === root || !root.contains(parent);
  };
  const boxes = all(root, panels).filter(outermost);
  const tables = all(root, 'table').filter(outermost);
  if (boxes.length && tables.length || tables.length > 1) return { error: 'inventory' };
  if (tables.length === 1) {
    const rows = readTable(tables[0], labels);
    if (!rows) return false;
    for (const fields of rows) cards.push({ fields });
  }
  for (const [index,box] of boxes.entries()) {
    const fields = {};
    for (const term of all(box, 'dt')) {
      const name = label(term);
      if (!labels.includes(name)) continue;
      const value = term.nextElementSibling;
      if (Object.hasOwn(fields, name) || value?.tagName !== 'DD' || value.nextElementSibling?.tagName === 'DD') {
        return { error: 'inventory' };
      }
      fields[name] = text(value);
    }
    fields.product ??= text(all(box, headings)[0]);
    const card = { fields };
    const includeTables = !['accounts','details'].includes(scope) && (target === undefined || target === index);
    for (const table of includeTables ? all(box, 'table') : []) {
      const name = label(table.caption);
      const type = ['positions', 'holdings'].includes(name) ? 'positions' :
        ['activity', 'transactions'].includes(name) ? 'activity' : null;
      if (!type || (!['snapshot','verify','portfolio_activity'].includes(scope) && (scope==='portfolio' ? 'positions' : scope)!==type)) continue;
      if (type in card) return { error: 'inventory' };
      card[type] = readTable(table, type === 'positions' ?
        ['symbol','ticker','quantity','market value','currency'] : ['date','type','status','amount','currency']);
    }
    cards.push(card);
  }
  const count = heading.exec(text(title))[1];
  if (!cards.length || cards.length > 50 || (count && Number(count) !== cards.length)) return false;
  return { cards };
}

// Use exactly the Home parser that established identity. Keep the element
// itself in Chromium so a reordering cannot redirect an indexed locator.
export async function investButton(page, alias, key, accepts) {
  const address = dashboardURL(page.url());
  const view = await page.evaluateHandle(inventory,{address,scope:'invest-card'});
  try {
    const data = await view.evaluate(v => v?.cards ? {
      cards:v.cards.map(({fields}) => ({fields})),overall:v.overall,earnings:v.earnings
    } : {error:v?.error});
    if (data.error === 'auth') throw new Blocked('sign_in_required');
    if (!data.cards || !data.overall || page.url() !== address) throw new Blocked('inventory_changed');
    const snapshot = summarize(data.cards,key,data,'accounts');
    const index = snapshot.accounts.findIndex(a => a.product === 'Invest' && a.alias === alias);
    if (index < 0 || (accepts && !accepts(snapshot))) throw new Blocked('inventory_changed');
    const handle = await view.evaluateHandle((v,i) => v.cards[i].button,index);
    if (!handle.asElement()) {
      await handle.dispose();
      throw new Blocked('unverified_layout');
    }
    return handle.asElement();
  } finally {
    await view.dispose();
  }
}

export async function readDashboard(page, address, key, timeout = 30_000, scope = 'snapshot', target) {
  // A saved session can pass through Login while the app renews it. Wait
  // briefly for the app to return by itself. Never inspect the login page.
  let restored = false;
  async function restore() {
    if (restored) return false;
    restored = true;
    return page.waitForURL(address,{timeout:8000,waitUntil:'commit'}).then(() => true,() => false);
  }
  if (page.url() === loginURL && !await restore()) throw new Blocked('sign_in_required');
  if (page.url() !== dashboardURL(address)) throw new Blocked('unverified_address');
  let result;
  try {
    const handle = await page.waitForFunction(inventory, {address, login:loginURL, settling:true, scope, target}, { timeout, polling: 250 });
    result = await handle.jsonValue();
    await handle.dispose();
    if (result.error === 'auth' && page.url() === loginURL && await restore()) {
      const again = await page.waitForFunction(inventory, {address, login:loginURL, settling:true, scope, target}, { timeout, polling: 250 });
      result = await again.jsonValue();
      await again.dispose();
    }
  } catch (error) {
    if (page.url() === loginURL) throw new Blocked('sign_in_required');
    if (page.url() !== address) throw new Blocked('unverified_address');
    if (error.name === 'TimeoutError') {
      const last = await page.evaluate(inventory, {address,scope,target});
      if (last?.error === 'auth') throw new Blocked('sign_in_required');
      if (last?.error === 'loading') throw new Blocked('timeout');
    }
    throw new Blocked('unverified_layout');
  }
  if (page.url() === loginURL || result.error === 'auth') throw new Blocked('sign_in_required');
  if (page.url() !== address) throw new Blocked('unverified_address');
  if (result.error === 'language') throw new Blocked('unsupported_language');
  if (result.error) throw new Blocked('incomplete_inventory');
  return summarize(result.cards, key, result, scope);
}
