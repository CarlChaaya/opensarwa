import { setTimeout as delay } from 'node:timers/promises';
import { Blocked, confirmReturns, reconcilePositions, tradeEquity } from './values.js';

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
    else parts.push({ button, text, node });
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
  // Name the period of the returns only if the page marks one tab as selected.
  function period() {
    const [all, day] = other.slice(Math.max(0, last - 1), last + 1);
    if (all?.text !== 'All' || day?.text !== '1D') return 'unknown';
    const names = ['aria-selected', 'aria-checked', 'aria-pressed'];
    const selected = (tab, peer) => {
      const el = tab.node.closest(names.map(name => '[' + name + ']').join());
      if (!el || el.contains(peer.node)) return null;
      const states = names.map(name => el.getAttribute(name)).filter(state => state !== null);
      return states.every(state => state === 'true') ? true : states.every(state => state === 'false') ? false : 'unclear';
    };
    const states = [selected(all, day), selected(day, all)];
    if (states.includes('unclear')) return 'unknown';
    return states[0] === true && !states[1] ? 'all' : states[1] === true && !states[0] ? '1d' : 'unknown';
  }
  const shown = period();
  // Null if the two signs disagree or a number is malformed.
  function displayedReturn([, sign, inner, amount, percentSign, percent]) {
    if ((sign && inner) || !decimal(amount) || !decimal(percent)) return null;
    const signs = [sign + inner === '-', percentSign === '-'];
    const [value, share] = [decimal(amount), decimal(percent)].map((n, i) => (signs[i] && /[1-9]/.test(n) ? '-' : '') + n);
    if (signs[0] !== signs[1] && /[1-9]/.test(amount) && /[1-9]/.test(percent)) return null;
    return { amount: usd(value), percent: share, period: shown };
  }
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
    const returns = /(?:^|\s)([+-]?)\s*\$([+-]?)([\d,.]+)\s*\(\s*([+-]?)\s*([\d,.]+)\s*%\s*\)(?=\s|$)/;
    const pair = returns.exec(line);
    if (!pair) return unknown;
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
    const displayed_return = displayedReturn(pair);
    positions.push({ symbol, quantity, market_value: usd(direct ? b : a), current_price: usd(direct ? a : b),
      ...(displayed_return && { displayed_return }) });
  }
  // Keep an explicit Trade total distinct from a pair of labelled inputs
  // that can be checked against the Home deposit basis outside the page.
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
    const labels=[...document.querySelectorAll('div,span,p,h1,h2,h3,h4,h5,h6,[role=heading],dt')].filter(el=>
      (!el.children.length || el.matches('h1,h2,h3,h4,h5,h6,[role=heading]')) &&
      visible(el) && !el.closest(skip) && el.closest('main,[role=main]')===main &&
      !el.contains(anchor) && (el.compareDocumentPosition(anchor)&Node.DOCUMENT_POSITION_FOLLOWING) &&
      /^(?:(?:total )?(?:account|portfolio) value|account balance|total equity|sarwa trade balance):?$/i.test(el.innerText.trim()));
    const unique=labels.filter(el=>!labels.some(parent=>parent!==el && parent.contains(el)));
    if (unique.length===1) {
      // A balance card can show time-range selectors between the title and
      // the current value. Accept the card only when no other statistic,
      // currency or historical label could describe the number.
      const [title]=unique;
      result.balanceCheck='label_only';
      if (/^account balance:?$/i.test(title.innerText.trim())) {
        // Check the three labelled figures together before considering the
        // chart's display. Its read-only cursor may point at an older date.
        for (let panel=title.parentElement,depth=0;panel && depth<7 && panel!==document.body &&
            !panel.contains(anchor);depth++,panel=panel.parentElement) {
          if (!/net deposits/i.test(panel.innerText) || !/total return/i.test(panel.innerText)) continue;
          result.balanceCheck='unverified_summary';
          const nodes=document.createTreeWalker(panel,NodeFilter.SHOW_TEXT);
          const parts=[];
          while (nodes.nextNode()) {
            const node=nodes.currentNode,owner=node.parentElement;
            if (!node.data.trim() || !visible(owner) || title.contains(node) ||
                owner.closest('button,[role=button],[role=tab],a,form,script,style,svg,canvas,[role=tooltip],input,textarea,select,[contenteditable]')) continue;
            parts.push(node.data.trim());
          }
          const content=parts.join(' ').replaceAll('−','-').replace(/\s+/g,' ');
          const summary=/^Total return:? (.{1,80}) Daily return:? (.{1,80}) Net deposits:? (.{1,40})$/i.exec(content);
          if (summary) {
            result.balanceCheck='unverified_return';
            const dollar=s=>{
              const m=/^([+-]?)\s*\$\s*([+-]?)\s*([\d,.]+)(?: USD)?$/.exec(s);
              if (!m || m[1] && m[2] || !decimal(m[3])) return null;
              return usd((m[1]+m[2]==='-'?'-':'')+decimal(m[3]));
            };
            const pair=s=>{
              const match=/^([^()]+?)\s*\(\s*([^()]+?)\s*\)$/.exec(s);
              if (!match) return null;
              const parts=match.slice(1).map(piece=>piece.trim());
              const pct=parts.findIndex(part=>decimal(/^[+-]?\s*([\d,.]+)\s*%$/.exec(part)?.[1]));
              if (pct===-1) return null;
              const value=dollar(parts[1-pct]);
              if (!value || (/[1-9]/.test(parts[pct]) && parts[pct].startsWith('-')!==value.amount.startsWith('-'))) return null;
              return value;
            };
            const total=pair(summary[1]);
            if (!total || !(pair(summary[2]) || dollar(summary[2])) || !dollar(summary[3])) return result;
            result.earnings=total;
            result.netDeposits=dollar(summary[3]);
          }
          break;
        }
        const named=[...document.querySelectorAll('[role=img][aria-label],[role=status][aria-label],output[aria-label]')]
          .filter(el=>visible(el) && !el.closest('a,button,form,[role=tooltip],figure,aside') &&
            el.closest('main,[role=main]')===main && (el.compareDocumentPosition(anchor)&Node.DOCUMENT_POSITION_FOLLOWING) &&
            /^account balance\b/i.test(el.ariaLabel));
        if (named.length) {
          const match=named.length===1 && /^Account balance:?\s+\$\s*([\d,.]+)(?: USD)?$/i.exec(named[0].ariaLabel);
          if (match && decimal(match[1])) result.tradeBalance=usd(decimal(match[1]));
          return result;
        }
        let card=title.parentElement;
        for (let depth=0;depth<6 && card && card!==main && card!==document.body && !card.contains(anchor);
            depth++,card=card.parentElement) {
          // Only a noneditable display directly beside the heading can
          // supply a total. Never inspect editable fields or a form.
          const displays=depth<2 ? [...card.querySelectorAll('input[readonly]')].filter(visible) : [];
          if (displays.length) {
            if (displays.length!==1 || card.querySelector('canvas:hover,[role=tooltip]')) return result;
            const field=displays[0];
            if (field.type!=='text' || field.form || field.closest(skip) ||
                (field.autocomplete && field.autocomplete!=='off') ||
                (field.ariaLabel && !/^account balance$/i.test(field.ariaLabel))) return result;
            const shown=/^\$\s*([\d,.]+)(?: USD)?$/.exec(field.value.trim());
            if (shown && decimal(shown[1])) result.tradeBalance=usd(decimal(shown[1]));
            if (result.tradeBalance) return result;
          }
          const buttons=[...card.querySelectorAll('button,[role=button],[role=tab]')].filter(visible);
          const range=buttons.some(el=>/^(?:1D|1W|1M|3M|6M|1Y|YTD|ALL)$/i.test(el.innerText.trim()));
          if (!card.innerText.includes('$') || (!range && !card.innerText.includes('%'))) continue;
          if ([...card.querySelectorAll('[role=tooltip]')].some(visible)) return result;
          const text=document.createTreeWalker(card,NodeFilter.SHOW_TEXT);
          const values=[];
          while (text.nextNode()) {
            const node=text.currentNode,el=node.parentElement;
            if (!node.data.trim() || !visible(el) || title.contains(node) || el.closest(skip+',script,style,canvas,[role=tab]')) continue;
            values.push(node.data.trim());
          }
          // The return is signed and accompanied by a percentage. The
          // balance has no sign. Keep dates and unknown statistics out.
          const content=values.join(' ').replaceAll('−','-').replace(/\s+/g,' ');
          result.balanceCheck='unverified_summary';
          if (buttons.some(el=>/deposits|withdrawals|earnings|buying power/i.test(el.innerText))) return result;
          const metrics=/^Total return [+-]?\s*[\d,.]+\s*% (?:Total )?earnings ([+-]?)\s*\$\s*([\d,.]+) Net deposits \$\s*([\d,.]+)$/i.exec(content);
          if (metrics && decimal(metrics[2]) && decimal(metrics[3])) {
            result.earnings=usd((metrics[1]==='-'?'-':'')+decimal(metrics[2]));
            result.netDeposits=usd(decimal(metrics[3]));
            return result;
          }
          const amount=content.replace(/^\(?\s*[+-]?\s*[\d,.]+\s*%\s*\)?\s*[+-]\s*\$\s*[\d,.]+\s*(?:today|all time|past day|1D)?\s*/i,'');
          const match=/^\$\s*([\d,.]+)(?:\s*USD)?$/.exec(amount);
          if (match && decimal(match[1])) result.tradeBalance=usd(decimal(match[1]));
          return result;
        }
      }
      // Only cross an otherwise empty wrapper around the label. Never scan
      // past another field, or select a number because it fits the holdings.
      let label=title;
      for (let i=0;i<2 && !label.nextElementSibling;i++) {
        const wrapper=label.parentElement;
        if (wrapper===main || wrapper===document.body || wrapper.children.length!==1 ||
            wrapper.innerText.trim()!==label.innerText.trim()) break;
        label=wrapper;
      }
      let value=label.nextElementSibling;
      if (label.matches('h1,h2,h3,h4,h5,h6,[role=heading]') && value && !visible(value)) {
        // The web app groups an Account balance title with a hidden icon.
        // Only the immediately following amount can count, never a chart,
        // performance change or another value farther down the card.
        const group=label.parentElement;
        if (group.innerText.trim()!==label.innerText.trim()) return result;
        const card=group.parentElement;
        if (!card || card===main || card===document.body || card.contains(anchor)) return result;
        const preceding=group.previousElementSibling;
        const texts=document.createTreeWalker(card,NodeFilter.SHOW_TEXT);
        texts.currentNode=group;
        value=null;
        while (texts.nextNode()) {
          const node=texts.currentNode;
          if (group.contains(node) || !node.data.trim() || !visible(node.parentElement)) continue;
          value=node.parentElement;
          if (node.data.trim()==='$') value=value.parentElement;
          break;
        }
        if (preceding && visible(preceding) && /^\s*\$\s*[\d,.]+(?:\s*USD)?\s*$/.test(preceding.innerText)) {
          if (preceding.previousElementSibling || (value && !value.closest('button,[role=button]'))) return result;
          value=preceding;
        }
      }
      if (value && visible(value) && !value.closest(skip) && !value.contains(anchor) &&
          !value.querySelector(skip+',input,select,textarea,canvas,[contenteditable]') &&
          [...value.querySelectorAll('*')].every(visible)) {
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

export async function readTrade(page, timeout = 12_000, cashOnly = false, balance, earnings) {
  checkAddress(page);
  let handle, observedAt;
  try {
    const args={expected:address,cashOnly,includeBalance:!!balance};
    const matches=view=>{
      if (!view.tradeBalance && view.netDeposits && view.earnings) {
        const equity=tradeEquity(balance,earnings,view.netDeposits,view.earnings);
        if (equity) {
          view.tradeBalance=equity;
          view.components={net_deposits:view.netDeposits,total_return:view.earnings};
        }
      }
      return reconcilePositions({...view,balance:view.tradeBalance ?? balance},true)===true;
    };
    handle = await page.waitForFunction(holdings, args, { timeout, polling: 250 });
    let result = await handle.jsonValue();
    observedAt = new Date().toISOString();
    // Cash and rows can render separately. Use one complete observation,
    // never a mixture of values from different renders.
    if (balance && !cashOnly && !result.error && !matches(result)) {
      for (let attempt = 0; attempt < 4; attempt++) {
        await delay(250);
        checkAddress(page);
        result = await page.evaluate(holdings,args);
        observedAt = new Date().toISOString();
        if (result.error || (result && matches(result))) break;
      }
      if (!result) return {cash:null,positions:null};
    }
    checkAddress(page);
    if (result.error) throw new Blocked(result.error);
    // A tab can change before its rows do. Look again and keep the first
    // figures, but name the period of a return only if both looks agree.
    if (!cashOnly && result.positions?.some(p => ['all','1d'].includes(p.displayed_return?.period))) {
      await delay(250);
      checkAddress(page);
      const again = await page.evaluate(holdings,args);
      checkAddress(page);
      if (again?.error) throw new Blocked(again.error);
      result.positions = confirmReturns(result.positions,again?.positions);
    }
    if (balance) result.observedAt = observedAt;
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
