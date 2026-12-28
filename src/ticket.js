import { Blocked } from './values.js';

// Runs only in the top-level Trade page. Keep page text and the review
// fingerprint in the browser. Return only normalized order fields to Node.
function inspect({step,order,original,diagnose=false}) {
  const invalid = {error:true};
  const visible = el => el && !el.closest('[hidden],[aria-hidden=true],[inert]') &&
    el.checkVisibility({visibilityProperty:true,opacityProperty:true}) && el.getClientRects().length > 0;
  const find = (root,css) => [...root.querySelectorAll(css)].filter(visible);
  const text = el => el.innerText.trim().replace(/\s+/g,' ');
  const title = 'h1,h2,h3,h4,[role=heading]';
  if (window !== top || location.origin !== 'https://www.sarwa.co' ||
      !/^\/trade(?:\/|$)/.test(location.pathname) ||
      find(document,'input[type=password],input[autocomplete~="one-time-code" i],iframe[title*="captcha" i],[role=alert]').length ||
      find(document,title).some(h=>/^(sign in|log in|session expired|verify|security check|captcha)\b/i.test(text(h)))) return invalid;
  if (find(document,'[aria-busy=true],[role=progressbar]').length) return false;
  const dialogs = find(document,'[role=dialog],dialog[open]');
  const roots = dialogs.length ? dialogs : find(document,'main,[role=main]');
  if (roots.length > 1) return invalid;
  const root = ['search','instrument'].includes(step) ? document.body : roots[0] ?? document.body;
  if (!root) return false;
  const headings = find(root,title).map(text);
  const buttons = find(root,'button,[role=button]');
  const named = (el,pattern) => pattern.test(text(el)) &&
    (!el.ariaLabel || pattern.test(el.ariaLabel.trim()));
  const final = buttons.filter(el=>named(el,/^(place order|confirm order|submit order)$/i));
  const match = candidates => candidates.length > 1 ? invalid : candidates[0] || false;
  const action = pattern => match(buttons.filter(el=>named(el,pattern)));
  const field = pattern => match(find(root,'input').filter(el =>
    ['text','number','search','tel'].includes(el.type) &&
    [el.ariaLabel,el.placeholder,...[...el.labels].filter(visible).map(text)].some(v=>v && pattern.test(v.trim()))));
  const {symbol,side,qty,notional,limit_price} = order;
  const verb = side === 'buy' ? 'Buy' : 'Sell';
  const limit = order.type === 'limit';
  const mode = limit ? 'Limit Order' : notional ? 'in Dollars' : 'in Shares';
  const ticket = verb+' '+symbol;
  const ticketHeading = headings.some(v=>[ticket,ticket+' '+mode].includes(v));
  const review = headings.some(v=>/^review (?:your )?order$/i.test(v));
  const receipt = headings.some(v=>/^order (placed|submitted|received|executed|pending|rejected)$/i.test(v));
  if (step==='receipt' && !receipt) return false;
  if (step==='review' && (!review || !final.length)) return false;
  if (!['review','commit','receipt','details','cancel','cancelResult'].includes(step)) {
    if (review || receipt || final.length) return invalid;
    if (step==='orders') return match(find(root,'button,[role=tab],[role=button]').filter(el=>named(el,/^Orders$/i)));
    if (step==='select') {
      if (!headings.some(v=>/^Orders$/i.test(v))) return false;
      return match(buttons.filter(el=>text(el)==='Order details '+order.id));
    }
    if (step==='search') return field(/^search(?:\s.*)?$/i);
    if (step==='instrument') {
      const rows = find(root,'button,[role=button],[role=option],a[href]').filter(el=>{
        const name = text(el) || el.getAttribute('aria-label') || '';
        return (name===symbol || name.startsWith(symbol+' ')) &&
          /\b(stock|equity|etf)\b/i.test(name) && !/\b(option|crypto|leveraged)\b/i.test(name);
      });
      const row=match(rows);
      if (row?.href) {
        const target=new URL(row.href);
        if (target.origin!==location.origin || !target.pathname.startsWith('/trade/') || row.target) return invalid;
      }
      return row;
    }
    // The web asset page can open with a dollar ticket already selected.
    // "Buy SYMBOL" may be binding. No action on that button is supported.
    if (location.pathname.startsWith('/trade/asset/')) {
      if (location.pathname!=='/trade/asset/'+symbol || !headings.includes(symbol)) return false;
      const modeButton=action(/^Buy In Dollars$/i);
      if (!modeButton) return false;
      if (modeButton.error || side!=='buy' || limit || !notional) return invalid;
      const fields=find(root,'input').filter(el=>el.placeholder==='0' && ['text','tel','number'].includes(el.type));
      if (fields.length!==1) return fields.length ? invalid : false;
      if (step==='side') return {inline:true};
      if (step==='dollars') return fields[0];
      if (step!=='estimate' || fields[0].value!==notional) return invalid;
      const missing=field=>diagnose ? {missing:field} : false;
      const buy=buttons.filter(el=>{
        const label=text(el),accessible=el.ariaLabel?.trim();
        return (label || accessible)===ticket && (!accessible || accessible===ticket);
      });
      if (buy.length!==1 || buy[0].matches(':disabled,[aria-disabled=true]')) return missing('ticket');
      // Keep quote labels inside the ticket. Portfolio information elsewhere
      // on the asset page can also contain the word "Fee".
      let panel=fields[0].parentElement;
      while (panel && !(panel.contains(modeButton) && panel.contains(buy[0]))) panel=panel.parentElement;
      if (!panel || !root.contains(panel)) return invalid;
      const walker=document.createTreeWalker(panel,NodeFilter.SHOW_TEXT);
      const tokens=[];
      while (walker.nextNode()) {
        const el=walker.currentNode.parentElement;
        if (!visible(el) || el.closest('button,[role=button],script,style,textarea')) continue;
        const value=walker.currentNode.data.trim().replace(/\s+/g,' ');
        if (value) tokens.push(value);
      }
      const labels=' '+tokens.join(' ').replace(/\$\s+/g,'$').replace(/\s*:(?= )/g,'').toLowerCase()+' ';
      function amount(label,usd=true) {
        const key=' '+label.toLowerCase()+' ';
        const i=labels.indexOf(key);
        if (i<0 || i!==labels.lastIndexOf(key)) return null;
        const s=labels.slice(i+key.length).split(' ',1)[0];
        const m=(usd ? /^\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,8})?)$/ : /^(\d+(?:\.\d{1,10})?)$/).exec(s);
        if (!m) return null;
        const n=m[1].replaceAll(',','');
        return usd ? {amount:n,currency:'USD'} : n;
      }
      const price=amount(symbol+' price'),estimated_shares=amount('Estimated number of shares',false);
      const fee=amount('Fee'),buying_power=amount('Buying Power');
      if (!price || !/[1-9]/.test(price.amount)) return missing('price');
      if (!estimated_shares || !/[1-9]/.test(estimated_shares)) return missing('shares');
      if (!fee) return missing('fee');
      if (!buying_power) return missing('buying_power');
      return {review:{price,estimated_shares,fee,buying_power,estimated_value:{amount:notional,currency:'USD'}}};
    }
    if (step==='side') {
      if (!headings.includes(symbol) || find(root,'form').length ||
          /\b(close position|short sell|instant order|one.click trading)\b/i.test(text(root))) return false;
      return action(side==='buy' ? /^Buy$/i : /^Sell$/i);
    }
    if (!ticketHeading) return false;
    if (step==='mode') {
      const label=limit ? mode : verb+' '+mode;
      return match(buttons.filter(el=>text(el)===label || text(el).startsWith(label+' '+verb+' '+symbol+' ')));
    }
    if (step==='size') return field(notional ? /^(amount in usd|dollar amount|amount \(usd\))$/i : /^(number of shares|shares|quantity)$/i);
    if (step==='price') return field(/^limit price(?: \(usd\))?$/i);
    if (step==='next') return action(/^review order$/i);
    return invalid;
  }

  // One labeled value per economic term. Never infer dollars from shares,
  // a fee from a known rate, or a security from a nearby chart or quote.
  const labels = find(root,'span,label,dt,th,div,p').filter(el=>el.childElementCount===0);
  function value(pattern) {
    const hits=labels.filter(el=>pattern.test(text(el).replace(/:$/,'')));
    if (!hits.length) return null;
    if (hits.length!==1 || !visible(hits[0].nextElementSibling)) throw Error();
    return text(hits[0].nextElementSibling);
  }
  const number = (str,usd=false) => {
    const match=usd ? /^(?:\$\s*([\d,.]+)(?: USD)?|([\d,.]+) USD)$/.exec(str) : /^([\d,.]+)(?: shares?)?$/i.exec(str);
    const n=match && (match[1] || match[2]);
    if (!n || !/^(?:\d{1,3}(?:,\d{3})+|\d{1,15})(?:\.\d{1,8})?$/.test(n) || n.length>24) throw Error();
    return n.replaceAll(',','');
  };
  const units = n => {
    const [whole,part='']=n.split('.');
    return BigInt(whole+part.padEnd(8,'0'));
  };
  const usd=amount=>({amount,currency:'USD'});
  function confirm(button,review) {
    if (!button || !visible(button) || button.matches(':disabled,[aria-disabled=true]')) return invalid;
    const fingerprint=text(root);
    if (!original) return {button,root,fingerprint,url:location.href,review};
    // Revalidate and click the original node in ONE browser task. Never
    // re-resolve a changed button, retry a click or press Enter.
    if (original.button!==button || original.root!==root || original.url!==location.href ||
        original.fingerprint!==fingerprint) return invalid;
    const rect=button.getBoundingClientRect();
    if (!button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))) return invalid;
    try { button.click(); } catch { return {uncertain:true}; }
    return {clicked:true};
  }
  try {
    const account=value(/^(account|trading account|account name|account number)$/i);
    const currency=value(/^currency$/i);
    const direction=value(/^(side|action)$/i)?.toLowerCase();
    const duration=value(/^(time in force|duration|expires)$/i);
    if ((account!==null && !/^Sarwa Trade$/i.test(account)) ||
        (currency!==null && currency!=='USD') || (duration!==null && !/^day$/i.test(duration)) ||
        find(root,'[aria-label*="switch account" i],[aria-label*="select account" i]').length) return invalid;
    const size = value(/^(number of shares|shares|quantity)$/i);
    const amount = value(/^(amount in usd|dollar amount|amount \(usd\))$/i);
    const price = value(/^limit price(?: \(usd\))?$/i);
    const type = value(/^order type$/i)?.toLowerCase();
    if (direction!==undefined && (!['buy','sell'].includes(direction) || !type?.endsWith(' '+direction))) return invalid;
    const ticker = value(/^(ticker|symbol)$/i);
    const orderId=value(/^(order id|order number)$/i);
    const names={'order pending':'pending',pending:'pending',submitted:'submitted',accepted:'accepted',
      'partially filled':'partially_filled',executed:'filled',filled:'filled',rejected:'rejected',
      cancelled:'cancelled',canceled:'cancelled',expired:'expired','pending cancellation':'cancel_pending'};
    const label=value(/^(order status|status)$/i)?.toLowerCase();
    const status=Object.hasOwn(names,label) ? names[label] : null;
    if (order.id) {
      if (!headings.some(v=>/^Order details$/i.test(v))) return false;
      if (orderId!==order.id || !status || !/^(market|limit) (buy|sell)$/.test(type) ||
          !ticker || !/^[A-Z]{1,6}(?:[.-][A-Z]{1,2})?$/.test(ticker) || (size===null)===(amount===null)) return invalid;
      const [kind,direction]=type.split(' ');
      const filled=value(/^(filled quantity|filled shares)$/i);
      const average=value(/^(average fill price|average execution price)$/i);
      const details={order_id:orderId,status,symbol:ticker,type:kind,side:direction,
        qty:size===null ? null : number(size),notional:amount===null ? null : number(amount,true),
        limit_price:price===null ? null : number(price,true),
        filled_qty:filled===null ? null : number(filled),
        average_fill_price:average===null ? null : usd(number(average,true))};
      if ((kind==='limit')!==(price!==null) || units(details.qty ?? details.notional)===0n ||
          (details.qty && details.filled_qty && units(details.filled_qty)>units(details.qty))) return invalid;
      const active=['pending','submitted','accepted','partially_filled'].includes(status);
      if (step==='cancelResult') return active ? false : {order_id:orderId,status};
      if (step==='details' && !order.cancel) return {review:details};
      if (!active || final.length || find(root,'input,select,textarea,[contenteditable=true]').length) return invalid;
      return confirm(action(/^Cancel order$/i),details);
    }
    if (ticker!==symbol || type!==order.type+' '+side ||
        (qty ? amount!==null || units(number(size))!==units(qty) : size!==null || units(number(amount,true))!==units(notional)) ||
        (limit ? units(number(price,true))!==units(limit_price) : price!==null)) return invalid;
    if (step==='receipt') {
      if (!orderId || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(orderId) || !status) return invalid;
      return {order_id:orderId,status};
    }
    if (!review || receipt || orderId!==null || final.length!==1 || !visible(final[0]) ||
        final[0].matches(':disabled,[aria-disabled=true]') || find(root,'input,textarea,select,[contenteditable=true]').length ||
        /\b(margin|short|option|crypto|recurring|auto trade|stop order|extended hours)\b/i.test(text(root))) return invalid;
    const total=number(value(/^(estimated cost|estimated value|estimated proceeds)$/i),true);
    const fee=number(value(/^(commission|trading fee|fee|fees)$/i),true);
    if (units(total)===0n || (notional && units(total)!==units(notional))) return invalid;
    const gross=limit ? (units(qty)*units(limit_price)+99999999n)/100000000n : units(total);
    if (limit && (side==='buy' ? units(total)>gross : units(total)<gross)) return invalid;
    if (side==='buy') {
      const cash=units(number(value(/^(cash available to trade|available cash)$/i),true));
      if (cash < gross+units(fee) || cash < units(total)+units(fee)) return invalid;
    } else if (!qty || units(fee)>=units(total) ||
        units(number(value(/^(units available|shares available)$/i)))<units(qty)) return invalid;
    return confirm(final[0],{estimated_value:usd(total),fee:usd(fee)});
  } catch { return invalid; }
}

export async function reviewTicket(page, order, previewOnly=false) {
  let stage;
  const wait = step => {
    stage=step;
    return page.waitForFunction(inspect,{step,order},{polling:150,timeout:step==='search' ? 25000 : 10000});
  };
  async function act(step, fill) {
    const handle=await wait(step);
    try {
      const el=handle.asElement();
      if (!el && step==='side' && previewOnly && await handle.evaluate(item=>item.inline===true)) return 'inline';
      if (!el) throw new Blocked('order_unverified');
      if (fill) {
        if (step==='search') {
          // Focus may replace the idle search field with a new input.
          await el.focus({timeout:3000});
          const active=await wait('search');
          try {
            const input=active.asElement();
            if (!input) throw new Blocked('order_unverified');
            await input.fill(fill,{timeout:3000});
            if (await input.inputValue()!==fill) throw new Blocked('order_unverified');
            return;
          } finally {await active.dispose();}
        }
        await el.fill(fill,{timeout:3000});
        if (await el.inputValue()!==fill) throw new Blocked('order_unverified');
      } else await el.click({timeout:3000});
    } finally { await handle.dispose(); }
  }
  try {
    if (order.id) {
      await act('orders');
      await act('select');
    } else {
      await act('search',order.symbol);
      await act('instrument');
      if (await act('side')==='inline') {
        await act('dollars',order.notional);
        const estimate=await wait('estimate');
        try {
          const review=await estimate.evaluate(item=>item.review);
          if (!review) throw new Blocked('order_unverified');
          return {review};
        } finally {await estimate.dispose();}
      }
      await act('mode');
      await act('size',order.qty ?? order.notional);
      if (order.type==='limit') await act('price',order.limit_price);
      await act('next');
    }
    const original=await wait(order.id ? 'details' : 'review');
    const review=await original.evaluate(item=>item.review);
    if (!review) throw new Blocked('order_unverified');
    if (previewOnly || (order.id && !order.cancel)) return {review};
    let used=false;
    return {review,async submit() {
      if (used) throw new Blocked('order_changed');
      used=true;
      const result=await page.evaluate(inspect,{step:order.cancel ? 'cancel' : 'commit',order,original});
      if (result?.uncertain) throw new Blocked('order_uncertain');
      if (!result?.clicked) throw new Blocked('order_changed');
      const handle=await wait(order.cancel ? 'cancelResult' : 'receipt');
      const receipt=await handle.jsonValue();
      if (!receipt.order_id) throw new Blocked('order_uncertain');
      return receipt;
    }};
  } catch (error) {
    if (previewOnly && stage==='estimate' && error.name==='TimeoutError') {
      // One read of the same ticket. Never retry a user action or return page text.
      const result=await page.evaluate(inspect,{step:'estimate',order,diagnose:true}).catch(()=>null);
      const reasons={ticket:'trade_ticket_unavailable',price:'trade_price_unverified',shares:'trade_shares_unverified',
        fee:'trade_fee_unverified',buying_power:'trade_buying_power_unverified'};
      if (Object.hasOwn(reasons,result?.missing)) throw new Blocked(reasons[result.missing]);
    }
    const errors={search:'trade_search_unavailable',instrument:'trade_asset_unverified',
      side:'trade_ticket_unavailable',dollars:'trade_amount_unverified',estimate:'trade_estimate_unverified'};
    throw new Blocked(previewOnly && errors[stage] || 'order_unverified');
  }
}
