import { setTimeout as delay } from 'node:timers/promises';
import { Blocked, reconcilePositions } from './values.js';

const address = 'https://www.sarwa.co/trade';

// Run inside the page. Return only recognized amounts and symbols.
function holdings({expected, cashOnly,control,includeBalance}) {
  if (document.readyState==='loading' || !document.body) return false;
  if (location.href !== expected) return false;
  const visible = el => !el.closest('[hidden],[aria-hidden="true"]') &&
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && el.getClientRects().length;
  const any = selector => [...document.querySelectorAll(selector)].some(visible);
  if (any('input[type=password],input[autocomplete~="one-time-code" i],iframe[title*="captcha" i]') ||
      [...document.querySelectorAll('h1,h2,h3,h4,h5,h6,[role=heading],button')].some(el =>
        visible(el) && /^(?:log in|sign in|verify|security check|session expired|two.factor|enter code|captcha)\b/i.test(el.innerText.trim()))) {
    return { error: 'sign_in_required' };
  }
  if (!document.body || any('[aria-busy=true],[role=progressbar],dialog[open],[role=dialog]')) return false;

  const scoped = [...document.querySelectorAll('[aria-label="Your Holdings"]')].filter(visible);
  if (scoped.length > 1) return false;
  const root = scoped[0] || document.body;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const parts = [];
  let started = root !== document.body, ended = started;
  while (walker.nextNode()) {
    const node = walker.currentNode.parentElement;
    if (!visible(node) || node.closest('script,style,svg,input,textarea,select,[contenteditable]')) continue;
    const text = walker.currentNode.data.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (text === 'Your Holdings') {
      if (started && parts.length) return false;
      started = true;
      continue;
    }
    if (!started) continue;
    if (text === 'Start Trading' || text === 'Featured Lists' || text.startsWith('The page you are viewing is in relation to services')) { ended = true; break; }
    const button = node.closest('button,[role=button]');
    if (button && parts.at(-1)?.button === button) parts.at(-1).text += ' ' + text;
    else parts.push({ button, text });
  }
  if (!ended) return false;
  const decimal = s => /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(s) && s.length <= 40 ?
    s.replaceAll(',', '') : null;
  const usd = amount => ({ amount, currency: 'USD' });
  const cashRows = parts.filter(p => p.button && /^Total Cash\b/i.test(p.text));
  let cash = null;
  if (cashRows.length === 1) {
    const match = /^Total Cash\s*:\s*(-?)\s*\$?\s*([\d,.]+)\s*USD$/.exec(cashRows[0].text);
    if (match && decimal(match[2])) cash = usd(match[1] + decimal(match[2]));
  }
  if (control!==undefined) {
    const button=cashRows[0]?.button;
    return cash?.amount===control && button && !button.form && !button.closest('form,a[href]') &&
      !button.querySelector('input,textarea,select,button,[role=button],a[href]') ? button : false;
  }
  // A uniquely labeled cash control in the scoped holdings panel does
  // not depend on the layout of the securities table below it.
  if (cashOnly && cash && scoped.length===1) return {cash};
  const other = parts.filter(p => !cashRows.includes(p));
  const last = other.findIndex(p => /(?:^| )1D$/.test(p.text));
  const header = other.slice(0, last + 1).map(p => p.text).join(' ');
  if (header.toLowerCase() !== 'all assets equities crypto options name current price position returns all 1d') return false;
  if (cashOnly && cash) return { cash };
  const rows = other.slice(last + 1);
  if (!rows.length) return false;

  // Bound each displayed number by half its last decimal place. Compare
  // intervals as scaled integers so small fractional positions stay precise.
  function interval(value, exact = false) {
    const places = value.split('.')[1]?.length ?? 0;
    const n = BigInt(value.replace('.', '')) * 2n;
    const tolerance = exact ? 0n : 1n;
    return { min: n > 0n ? n - tolerance : 0n, max: n + tolerance, scale: 2n * 10n ** BigInt(places) };
  }
  function fits(q, price, value) {
    const p = interval(price), v = interval(value);
    return q.min * p.min * v.scale <= v.max * q.scale * p.scale &&
      q.max * p.max * v.scale >= v.min * q.scale * p.scale;
  }

  const positions = [];
  const unknown = { cash, positions: null };
  for (const row of rows) {
    if (!row.button || row.text.length > 256) return unknown;
    const line = row.text.replaceAll('−', '-').replace(/\$\s+/g, '$');
    const returns = /(?:^|\s)[+-]?\s*\$[+-]?[\d,.]+\s*\(\s*[+-]?\s*[\d,.]+\s*%\s*\)(?=\s|$)/;
    if (!returns.test(line)) return unknown;
    const words = line.replace(returns, ' ').trim().split(/\s+/);
    const symbols = words.filter(s => /^[A-Z]{1,6}(?:[.-][A-Z]{1,2})?$/.test(s));
    const quantities = words.filter(s => decimal(s));
    const amounts = words.filter(s => s.startsWith('$')).map(s => decimal(s.slice(1)));
    if (words.length !== 4 || symbols.length !== 1 || quantities.length !== 1 ||
        amounts.length !== 2 || amounts.includes(null)) return unknown;
    const symbol = symbols[0], quantity = decimal(quantities[0]);
    if (positions.some(p => p.symbol === symbol) || !/[1-9]/.test(quantity)) return unknown;
    const q = interval(quantity, !quantity.includes('.'));
    const [a, b] = amounts;
    const direct = fits(q, a, b), reverse = fits(q, b, a);
    if ((!direct && !reverse) || (direct && reverse && a !== b)) return unknown;
    positions.push({ symbol, quantity, market_value: usd(direct ? b : a), current_price: usd(direct ? a : b) });
  }
  // Read a current total only from an unambiguous label/value pair above
  // this holdings panel. Do not inspect charts or use a computed total.
  const result={cash,positions};
  if (includeBalance) {
    const skip='button,[role=button],a,svg,form,table,[role=tooltip],aside,nav,figure,[role=img]';
    // Some layouts label the holdings region, others use a heading in main.
    // In either case a balance in a sidebar or another panel is unrelated.
    const anchors=scoped.length ? scoped : [...document.querySelectorAll(':is(main,[role=main]) :is(h1,h2,h3,h4,[role=heading])')]
      .filter(el=>visible(el) && !el.closest(skip) && el.innerText.trim()==='Your Holdings');
    if (anchors.length!==1) return result;
    const [anchor]=anchors, main=anchor.closest('main,[role=main]');
    if (!scoped.length && (!main || !main.contains(cashRows[0]?.button ?? null) ||
        !rows.every(row=>main.contains(row.button)))) return result;
    const labels=[...document.querySelectorAll('div,span,p,h1,h2,h3,dt')].filter(el=>
      !el.children.length && visible(el) && !el.closest(skip) && el.closest('main,[role=main]')===main &&
      !el.contains(anchor) && (el.compareDocumentPosition(anchor)&Node.DOCUMENT_POSITION_FOLLOWING) &&
      /^(?:(?:total )?(?:account|portfolio) value|account balance|total equity|sarwa trade balance):?$/i.test(el.innerText.trim()));
    if (labels.length===1) {
      const value=labels[0].nextElementSibling;
      if (value && visible(value) && !value.closest(skip) &&
          !value.querySelector('input,button,a,svg,[role=button],[hidden],[aria-hidden=true]')) {
        const match=/^(?:\$\s*([\d,.]+)(?:\s*USD)?|([\d,.]+)\s*USD)$/.exec(value.innerText.trim());
        const amount=match && decimal(match[1] ?? match[2]);
        if (amount) result.tradeBalance=usd(amount);
      }
    }
  }
  return result;
}

function checkAddress(page) {
  if (/^https:\/\/www\.sarwa\.co\/login(?:[/?#]|$)/.test(page.url())) throw new Blocked('sign_in_required');
  if (page.url() !== address) throw new Blocked('unverified_address');
}

export async function readTrade(page, timeout = 12_000, cashOnly = false, balance) {
  checkAddress(page);
  let handle;
  try {
    const args={expected:address,cashOnly,includeBalance:!!balance};
    const matches=view=>reconcilePositions({...view,balance:view.tradeBalance ?? balance},true)===true;
    handle = await page.waitForFunction(holdings, args, { timeout, polling: 250 });
    let result = await handle.jsonValue();
    // Cash and rows can render separately. Use one complete observation,
    // never a mixture of values from different renders.
    if (balance && !cashOnly && !result.error && !matches(result)) {
      for (let attempt = 0; attempt < 4; attempt++) {
        await delay(250);
        checkAddress(page);
        result = await page.evaluate(holdings,args);
        if (result.error || (result && matches(result))) break;
      }
      if (!result) return {cash:null,positions:null};
    }
    checkAddress(page);
    if (result.error) throw new Blocked(result.error);
    return result;
  } catch (error) {
    checkAddress(page);
    if (error.name === 'TimeoutError') return { cash: null, positions: null };
    throw error;
  } finally {
    await handle?.dispose();
  }
}

// Use the precise visible button and amount identified by the holdings reader.
// Reloading the destination directly can leave it without the selected account.
export async function openCashBreakdown(page,cash) {
  checkAddress(page);
  const handle=await page.evaluateHandle(holdings,{expected:address,control:cash.amount});
  try {
    const button=handle.asElement();
    if (!button) return {};
    await button.click({timeout:3000});
    await page.waitForURL(address+'/cash-breakdown',{timeout:4000,waitUntil:'domcontentloaded'});
    return await readCashBreakdown(page,cash);
  } catch(error) {
    if (error.name!=='TimeoutError') throw error;
    checkAddress(page);
    return {};
  } finally {await handle.dispose();}
}

// Sarwa's Cash Breakdown separates the same dollars into spending limits.
// Accept amounts only by visible label, never by their position in the list.
export async function readCashBreakdown(page,expectedCash) {
  const url=address+'/cash-breakdown';
  if (page.url()!==url) throw new Blocked('unverified_address');
  let handle;
  try {
    handle=await page.waitForFunction(expected=>{
      if (location.href!==expected) return {error:'unverified_address'};
      const visible=el=>el && !el.closest('[hidden],[aria-hidden=true],script,style') &&
        el.checkVisibility({opacityProperty:true,visibilityProperty:true}) && el.getClientRects().length;
      const any=css=>[...document.querySelectorAll(css)].some(visible);
      if (any('input[type=password],input[autocomplete~="one-time-code" i],iframe[title*="captcha" i]')) return {error:'sign_in_required'};
      const dialogs=[...document.querySelectorAll('[role=dialog],dialog[open]')].filter(visible);
      if (dialogs.length>1) return false;
      const root=dialogs[0] ?? document.body;
      const named='[aria-label="Cash Breakdown" i]';
      const title=[...root.querySelectorAll('h1,h2,h3,h4,[role=heading]')].some(el=>
        visible(el) && /^Cash Breakdown$/i.test(el.innerText.trim()));
      if (dialogs.length && !title && !root.matches(named)) return false;
      const panels=[...root.querySelectorAll(named)].filter(el=>
        visible(el) && !el.matches('button,[role=button],h1,h2,h3,h4,[role=heading]'));
      if (panels.length>1) return false;
      const panel=panels[0] ?? root;
      const busy='[aria-busy=true],[role=progressbar]';
      if (panel.closest(busy) || [...panel.querySelectorAll(busy)].some(visible)) return false;
      const walker=document.createTreeWalker(panel,NodeFilter.SHOW_TEXT);
      const parts=[];
      while (walker.nextNode()) {
        const node=walker.currentNode, label=node.data.trim().replace(/\s+/g,' ');
        if (label && visible(node.parentElement) &&
            !node.parentElement.closest('input,textarea,select,svg,[contenteditable]')) parts.push(label);
      }
      const labels=' '+parts.join(' ').replace(/\$\s+/g,'$').replace(/\s*:(?= )/g,'').toLowerCase()+' ';
      if ((!panel.matches(named) && !title && !labels.includes(' cash breakdown ')) || !labels.includes(' cash balances ')) return false;
      function amount(name) {
        const key=' '+name.toLowerCase()+' ';
        const index=labels.indexOf(key);
        if (index<0 || index!==labels.lastIndexOf(key)) return null;
        const after=labels.slice(index+key.length);
        const [text,suffix]=after.replace(/^usd /,'$').split(' ',2);
        const parsed=/^(\$?)((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,8})?)$/.exec(text);
        if (!parsed || (!parsed[1] && suffix!=='usd') || suffix==='aed') return null;
        return {amount:parsed[2].replaceAll(',',''),currency:'USD'};
      }
      const cash=amount('Total Cash');
      if (!cash) return false;
      return {cash,available_to_withdraw:amount('Cash available to withdraw'),
        equities_buying_power:amount('Equities buying power'),held_for_orders:amount('Funds held against orders'),
        crypto_buying_power:amount('Crypto buying power')};
    },url,{timeout:10000,polling:200});
    const data=await handle.jsonValue();
    if (page.url()!==url) throw new Blocked('unverified_address');
    if (data.error) throw new Blocked(data.error);
    const canonical=s=>s.includes('.') ? s.replace(/0+$/,'').replace(/\.$/,'') : s;
    if (expectedCash && (expectedCash.currency!=='USD' || canonical(data.cash.amount)!==canonical(expectedCash.amount))) {
      throw new Blocked('cash_changed');
    }
    return data;
  } catch(error) {
    if (error.name==='TimeoutError' && page.url()===url) return {};
    throw error;
  } finally {await handle?.dispose();}
}
