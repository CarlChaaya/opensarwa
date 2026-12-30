import { Blocked } from './values.js';

// Runs only in the top-level Trade page. Keep page text and the review
// fingerprint in the browser. Return only normalized order fields to Node.
function inspect({step,order,original,diagnose=false}) {
  const invalid = {error:true};
  if (document.readyState==='loading' || !document.body) return false;
  const visible = el => el && !el.closest('[hidden],[aria-hidden=true],[inert]') &&
    el.checkVisibility({visibilityProperty:true,opacityProperty:true}) && el.getClientRects().length > 0;
  const find = (root,css) => [...root.querySelectorAll(css)].filter(visible);
  const text = el => el.innerText.trim().replace(/\s+/g,' ');
  const title = 'h1,h2,h3,h4,h5,h6,[role=heading]';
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
  // Re-read the empty ticket and its side selector in the same task that
  // switches sides. A rerender can turn a previously safe tab into an action.
  function chooseSide(el) {
    if (!el || el.error || el.form || el.closest('form,a,[aria-disabled=true]') ||
        el.matches(':disabled,[form],[formaction],[type=submit],[type=reset]') ||
        el.querySelector('a,input,select,textarea')) return invalid;
    // Only a conditional option can contain one button, its own help. The click
    // lands on the center of the option, which must be outside that button.
    const inner=[...el.querySelectorAll('button')];
    const help=step==='inlineChoice' && conditional && inner.length===1 && !text(inner[0]) &&
      inner[0].ariaLabel?.trim().toLowerCase()===`learn more about ${conditional} ${side} order`.toLowerCase() ? inner[0] : null;
    if (inner.length && !help) return invalid;
    if (!original) return el;
    const rect=el.getBoundingClientRect();
    const top=document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2);
    if (el!==original || !el.contains(top) || help?.contains(top)) return invalid;
    // Some radio sheets listen for pointer-up on the option. Use the
    // verified element handle for that gesture, without also firing click().
    if (['inlineChoice','inlineExpiryChoice','inlineTrailChoice'].includes(step) && el.matches('[role=radio]')) return {radio:true};
    el.click();
    return {clicked:true};
  }
  const field = pattern => match(find(root,'input').filter(el =>
    ['text','number','search','tel'].includes(el.type) &&
    [el.ariaLabel,el.placeholder,...[...el.labels].filter(visible).map(text)].some(v=>v && pattern.test(v.trim()))));
  const {symbol,side,qty,notional,limit_price} = order;
  const verb = side === 'buy' ? 'Buy' : 'Sell';
  const limit = order.type === 'limit';
  // Crypto is a pair such as BTCUSD. Its ticket has units in place of shares,
  // names only the coin in its heading and price, shows no fee and always lasts 90 days.
  const crypto = /^[A-Z]{2,}USD$/.test(symbol);
  const unit = crypto ? 'units' : 'shares', assetName = crypto ? symbol.slice(0,-3) : symbol, priceName = assetName+' price';
  // Order types that add their own price fields and an expiry to the ticket.
  const conditional = {limit:'Limit',stop:'Stop',stop_limit:'Stop Limit',trailing_stop:'Trailing Stop'}[order.type];
  const typeName = conditional ?? 'Market';
  const priceTerms = [['stop price',order.stop_price],['limit price',limit_price],
    ['trail price',order.trail_price ?? order.trail_percent]].filter(([,value])=>value!==undefined);
  const mode = limit ? 'Limit Order' : notional ? 'in Dollars' : crypto ? 'in Units' : 'in Shares';
  const ticket = verb+' '+symbol;
  const ticketHeading = headings.some(v=>[ticket,ticket+' '+mode].includes(v));
  const review = headings.some(v=>/^review (?:your )?order$/i.test(v));
  const receiptTitles = headings.filter(v=>/^order (placed|submitted|received|executed|pending|rejected)$/i.test(v));
  const receipt = receiptTitles.length>0;
  const units = (n,places=8) => {
    const [whole,part='']=n.split('.');
    if (part.length>places) throw Error();
    return BigInt(whole+part.padEnd(places,'0'));
  };
  const shareUnits=n=>units(n,9);
  const shareScale=10n**9n;
  // A dollar purchase can open its own confirmation page. Accept only the
  // complete page, with exactly this order's asset, amount, fee and total.
  if (location.pathname==='/trade/asset/order/market/confirm' && ['inlineResult','commit'].includes(step)) {
    if (dialogs.length!==1 || side!=='buy' || order.type!=='market' || !notional || crypto) return invalid;
    const shown=[],walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      const value=walker.currentNode.data.trim().replace(/\s+/g,' ');
      if (value && visible(walker.currentNode.parentElement) && !walker.currentNode.parentElement.closest('button,[role=button]')) shown.push(value);
    }
    const page=/^Buy (\S+) in \$\|\$([\d,.]+)\|Please confirm your purchase\|Order type\|Market buy\|Estimated price\|\$([\d,.]+)\|Estimated number of shares\|([\d,.]+)\|Buying power\|\$([\d,.]+)\|Fee\|\$([\d,.]+)\|Total cost\|\$([\d,.]+)$/.exec(shown.join('|'));
    const wait=step==='commit' ? invalid : false;
    if (!page || page[1]!==symbol || final.length!==1 || find(root,'input,textarea,select,[contenteditable=true]').length) return wait;
    try {
      const [amount,price,shares,power,fee,total]=page.slice(2).map(n=>{
        if (!/^(?:\d{1,3}(?:,\d{3})+|\d{1,12})(?:\.\d{1,8})?$/.test(n)) throw Error();
        return units(n.replaceAll(',',''));
      });
      const gap=price*shares/10n**8n-amount;
      if (amount!==units(notional) || total!==amount+fee || total>power || (gap<0n ? -gap : gap)>price/10n**5n+10n**6n) return wait;
      const button=final[0],review={estimated_value:{amount:notional,currency:'USD'},fee:{amount:page[6].replaceAll(',',''),currency:'USD'}};
      if (button.matches(':disabled,[aria-disabled=true]') || button.closest('a,form')) return wait;
      if (step!=='commit') return {button,root,url:location.href,review};
      // The price can move while the page is open. The dollars cannot.
      const rect=button.getBoundingClientRect();
      if (original.button!==button || original.root!==root || original.url!==location.href ||
          JSON.stringify(original.review)!==JSON.stringify(review) ||
          !button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))) return invalid;
      button.click();
      return {clicked:true};
    } catch { return invalid; }
  }
  if (step==='inlineResult') {
    if (receipt && (review || final.length)) return invalid;
    step=receipt ? 'receipt' : 'review';
  }
  if (step==='receipt' && !receipt) return false;
  if (step==='review' && (!review || !final.length)) return false;
  if (!['review','commit','receipt','details','cancel','cancelResult'].includes(step)) {
    if (review || receipt || final.length) return invalid;
    if (step==='orders') {
      const tabs='button,[role=tab],[role=button]';
      const tab=match(find(document,tabs).filter(el=>named(el,/^Orders$/i)));
      if (!tab || tab.error) return tab;
      if (tab.form || tab.closest('a,form') || tab.querySelector('button,input,a,select,textarea')) return invalid;
      if (root.contains(tab)) return tab;
      if (dialogs.length) return invalid;
      if (tab.closest('nav,[role=navigation],[role=tablist]')) return tab;
      let group=tab.parentElement;
      for (let i=0;i<4 && group && group!==document.body;i++,group=group.parentElement) {
        const peers=find(group,tabs);
        if (peers.length>12 || group.contains(root) || group.querySelector('form')) break;
        if (peers.some(el=>!el.closest('a,form') && named(el,/^Transactions$/i))) return tab;
      }
      return invalid;
    }
    if (step==='list' || step==='select') {
      if (dialogs.length) return invalid;
      const scoped=location.pathname==='/trade/orders';
      const empty=headings.filter(h=>scoped ? /^(?:you have )?no pending orders(?: yet)?[.!]?$/i.test(h) : /^No orders$/i.test(h));
      if (scoped) {
        const tabs=find(document,'[role=tab]');
        const active=tabs.filter(el=>el.matches('[aria-selected=true]'));
        const pending=tabs.filter(el=>/^Pending Orders(?: ?Pending Orders| \(\d+\))?$/i.test(text(el)));
        const recurring=tabs.filter(el=>/^Recurring Orders(?: ?Recurring Orders)?$/i.test(text(el)));
        if (!pending.length) return false;
        if (pending.length!==1 || recurring.length>1 || active.length>1 ||
            pending[0].matches('[aria-selected=false]') || (active.length && active[0]!==pending[0])) return invalid;
        // Tabs can render before their panel. Wait for pending-specific evidence.
        if (!active.length && (!recurring.length || (!empty.length && !headings.some(h=>/^Pending Orders$/i.test(h))))) return false;
        if (empty.length && /\([1-9]\d*\)/.test(text(pending[0]))) return invalid;
      } else if (headings.filter(h=>/^Orders$/i.test(h)).length!==1) return false;
      const reference=/^Order (?:details|ID|number)\b/i;
      if (empty.length) {
        const rows=find(document,'button,[role=button],[role=row],a,span,p,div').some(el=>
          (el.childElementCount===0 || el.matches('button,[role=button],[role=row],a')) &&
          (reference.test(text(el)) || reference.test(el.ariaLabel) || /^(?:Buy|Sell) [A-Z]{1,10}(?:[.-][A-Z]{1,2})?\b/.test(text(el))));
        if (rows || empty.length!==1 || step==='select') return invalid;
      }
      const references=new Map();
      for (const button of buttons) {
        const label=text(button);
        if (!reference.test(label) && !reference.test(button.ariaLabel)) continue;
        const id=/^Order (?:details|ID|number):? ([A-Za-z0-9][A-Za-z0-9_-]{0,79})$/i.exec(label)?.[1];
        if (!id || references.has(id) || references.size>=500 || button.form ||
            button.closest('a,form,[aria-disabled=true]') || button.matches(':disabled,[aria-labelledby],[form]') ||
            button.querySelector('a,button,[role=button],input,select,textarea') ||
            (button.ariaLabel && button.ariaLabel.trim()!==label)) return invalid;
        references.set(id,button);
      }
      if (step==='list') {
        if (!references.size && !empty.length) return false;
        return {orders:Array.from(references.keys(),order_id=>({order_id})),...(scoped && {scope:'pending'})};
      }
      const target=references.get(order.id);
      if (!original) return target || false;
      // Check and open the original broker reference in one browser task.
      if (!target || target!==original) return invalid;
      const rect=target.getBoundingClientRect();
      if (!target.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))) return invalid;
      target.click();
      return {clicked:true};
    }
    if (step==='search') return field(/^search(?:\s.*)?$/i);
    if (step==='instrument') {
      const rows = find(root,'button,[role=button],[role=option],a[href]').filter(el=>{
        const name = text(el) || el.getAttribute('aria-label') || '';
        if ((name!==symbol && !name.startsWith(symbol+' ')) || /\b(options?|crypto|leveraged|warrants?)\b/i.test(name)) return false;
        if (/\b(stock|equity|etf)\b/i.test(name)) return true;
        // Search shows a company as its ticker and name, without the word
        // stock. Require the exact ticker twice, in the row's label and in
        // the one watchlist control beside it. Crypto pairs use the same rows.
        const first=[...el.querySelectorAll('*')].find(part=>visible(part) && !part.childElementCount && text(part));
        let group=el.parentElement, watch=[];
        for (let depth=0; depth<3 && group && !group.matches('[role=dialog]') && !watch.length; depth++,group=group.parentElement) {
          watch=find(group,'button,[role=button]').filter(part=>part!==el).map(part=>part.ariaLabel?.trim());
        }
        return !!el.closest('[role=dialog]') && first && text(first)===symbol && name!==symbol &&
          watch.length===1 && [`Add ${symbol} to a watchlist`,`Remove ${symbol} from a watchlist`].includes(watch[0]);
      });
      const row=match(rows);
      if (row?.href) {
        const target=new URL(row.href);
        if (target.origin!==location.origin || !target.pathname.startsWith('/trade/') || row.target) return invalid;
      }
      return row;
    }
    // Treat the inline action as potentially binding even when the site
    // might present a further review. Preview only touches selectors/size.
    if (location.pathname.startsWith('/trade/asset/')) {
      if (location.pathname!=='/trade/asset/'+symbol || location.search || location.hash) return invalid;
      if ((conditional || side==='sell') && !qty) return invalid;
      const expectedMode=conditional ? conditional+' '+verb+' Order' : verb+' '+mode;
      if (step==='inlineChoice') {
        const options=find(document,'[role=option],[role=menuitem]').filter(el=>
          !el.closest('a,form') && named(el,new RegExp('^'+expectedMode+'$','i')));
        // The Trade sheet repeats the symbol and order type under each radio.
        // "Close Position", automatic and conditional orders share this list.
        const radios=find(document,'[role=radio]');
        if ((qty || order.compatibility) && radios.length) {
          const trigger='If '+symbol+(side==='buy' ? ' rises' : ' falls')+' to a fixed stop price, trigger a ';
          const description={
            limit:verb+' '+symbol+(side==='buy' ? ' at a maximum price or lower.' : ' at a minimum price or higher.'),
            stop:trigger+'market '+side+'.',stop_limit:trigger+'limit '+side+'.',
            trailing_stop:verb+'s at market price if it '+(side==='buy' ? 'rises' : 'drops')+' by your trail amount.'
          }[order.type] ?? verb+' '+symbol+' in '+unit+' at the best available price.';
          const expected=conditional ? expectedMode : verb+(crypto ? ' In Units' : ' In Shares');
          const radio=match(radios.filter(el=>text(el).startsWith(expected)));
          const active=match(radios.filter(el=>text(el).startsWith(verb+' In Dollars')));
          // The price chart has radio buttons too. Without either option the
          // menu is still opening, so keep waiting.
          if (!radio && !active) return false;
          if (!radio || radio.error || !active || active.error) return order.compatibility ?
            {layout:{share_option:!!radio && !radio.error,active_dollars:!!active && !active.error}} : invalid;
          const label=text(radio),aria=radio.ariaLabel?.trim();
          const group=el=>el.closest('[role=radiogroup]') ?? el.parentElement;
          const checked=el=>el.matches('[aria-checked=true],input:checked,[data-state=checked]');
          const layout={
            share_option:[expected+' '+description,expected+description].includes(label),
            accessible_label:!radio.hasAttribute('aria-labelledby') && (!aria || aria===label || aria===expected),
            dollar_label:text(active).includes(verb+' '+symbol+' in $'),
            active_dollars:checked(active) && !active.matches('[aria-checked=false],[data-state=unchecked]'),
            inactive_shares:!checked(radio) && radio.matches('[aria-checked=false],[data-state=unchecked]'),
            single_selection:find(group(radio),'[role=radio]').filter(checked).length===1,
            same_group:group(active)===group(radio),
            separate_option:!radio.parentElement.closest('a,button,[role=button],[role=radio],form')
          };
          if (order.compatibility) return {layout};
          if (!Object.values(layout).every(Boolean)) return invalid;
          options.push(radio);
        }
        if (order.compatibility) return options.length ? {layout:{share_option:options.length===1}} : false;
        return options.length ? chooseSide(match(options)) : false;
      }
      if (!headings.includes(assetName)) return false;
      // An icon-only control can have an exact accessible name. Conflicting
      // labels or a name sourced from another element are ambiguous.
      function controlName(el) {
        const label=text(el),aria=el.ariaLabel?.trim();
        if (el.hasAttribute('aria-labelledby') || (label && aria && label!==aria)) return '';
        return label || aria || '';
      }
      const modePattern=/^(?:(?:Buy|Sell) In (?:Dollars|Shares|Units)|(?:Limit|Stop|Stop Limit|Trailing Stop) (?:Buy|Sell) Order)$/i;
      const modeButton=match(buttons.filter(el=>modePattern.test(text(el)) || modePattern.test(el.ariaLabel?.trim())));
      if (!modeButton) return false;
      if (modeButton.error || !controlName(modeButton) || modeButton.closest('a,form')) return invalid;
      const current=controlName(modeButton).toLowerCase(),correctSide=current.startsWith(side+' ') || current.endsWith(' '+side+' order');
      const fields=find(root,'input').filter(el=>{
        if (!['text','tel','number'].includes(el.type)) return false;
        if (el.placeholder==='0') return true;
        const wrapper=el.closest('button,[role=button]');
        return qty && current===expectedMode.toLowerCase() && wrapper &&
          /^(?:0(?:\.0+)?\s*)?(?:shares|units)$/i.test(text(wrapper)) && !el.form && !el.closest('form,a');
      });
      if (fields.length!==1) return fields.length ? invalid : false;
      // These tickets add price fields, an expiry and sometimes an extended
      // hours switch. Accept only the requested prices and expiry, and the
      // regular session.
      const priceField=name=>match(find(root,'input').filter(el=>el.type==='text' &&
        el.ariaLabel?.trim().toLowerCase()===name && !el.form && !el.closest('form,a')));
      const prices=priceTerms.map(([name,value])=>({name,value,el:priceField(name)}));
      const setting=(name,within=root)=>find(within,'button,[role=button]').filter(el=>new RegExp('^'+name+'\\b','i').test(text(el)));
      const expiryLabel=crypto || order.time_in_force==='gtc' ? /^Expires 90 days$/i : /^Expires Market close$/i;
      const trailLabel=order.trail_percent ? /^Trail by Percentage - %$/i : /^Trail by Price - \$$/i;
      const plain=el=>/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(el.value) ? el.value.replaceAll(',','') : el.value;
      function onlyTicketInputs(panel) {
        const controls='input,select,textarea,[contenteditable=true]';
        if (!conditional) return find(panel,controls).length===1;
        const own=[fields[0],...prices.map(price=>price.el)];
        const all=[...panel.querySelectorAll(controls)],extra=all.filter(el=>!own.includes(el));
        const expiry=setting('Expires',panel),trail=setting('Trail by',panel);
        const hours=/\bextended hours\b/i.test(text(panel));
        return own.every(el=>all.includes(el)) && new Set(own).size===own.length && extra.length===(hours ? 1 : 0) &&
          extra.every(el=>el.type==='checkbox' && el.matches('[role=switch]') && !el.checked && !el.indeterminate &&
            !el.matches('[aria-checked=true],[data-state=checked]')) &&
          expiry.length===1 && expiryLabel.test(text(expiry[0])) && trail.length===(order.type==='trailing_stop' ? 1 : 0) &&
          trail.every(el=>trailLabel.test(text(el)));
      }
      const ticketActions=()=>buttons.filter(el=>[text(el),el.ariaLabel?.trim()].some(
        name=>name==='Buy '+symbol || name==='Sell '+symbol));
      function ticketPanel(submit,group) {
        let panel=fields[0].parentElement;
        while (panel && !(panel.contains(modeButton) && panel.contains(submit) && (!group || panel.contains(group)))) panel=panel.parentElement;
        return panel && root.contains(panel) ? panel : null;
      }
      // Visible ticket text only, so quotes elsewhere on the page never count.
      // An unsupported account, currency or conflicting status returns null.
      function readPanel(panel) {
        const walker=document.createTreeWalker(panel,NodeFilter.SHOW_TEXT);
        const tokens=[];
        while (walker.nextNode()) {
          const el=walker.currentNode.parentElement;
          if (!visible(el) || el.closest('button,[role=button],script,style,textarea')) continue;
          const value=walker.currentNode.data.trim().replace(/\s+/g,' ');
          if (value) tokens.push(value);
        }
        const labels=' '+tokens.join(' ').replace(/\$\s+/g,'$').replace(/\s*:(?= )/g,'').toLowerCase()+' ';
        if (/\b(aed|eur|gbp|margin|short sell|recurring|limit order|stop order|extended hours|auto trade|account number|account name)\b/i
          .test(conditional ? labels.replace(' extended hours ',' ') : labels)) return null;
        const states=tokens.filter(t=>/^Market (Open|Closed)$/i.test(t));
        if (states.length>1) return null;
        const market_status=states[0]?.split(' ')[1].toLowerCase();
        function amount(label,usd=true) {
          const key=' '+label.toLowerCase()+' ';
          const i=labels.indexOf(key);
          if (i<0 || i!==labels.lastIndexOf(key)) return null;
          const s=labels.slice(i+key.length).split(' ',1)[0];
          const m=(usd ? /^\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,8})?)$/ : /^(\d+(?:\.\d{1,9})?)$/).exec(s);
          if (!m || s.length>28) return null;
          const n=m[1].replaceAll(',','');
          return usd ? {amount:n,currency:'USD'} : n;
        }
        return {tokens,labels,amount,market_status};
      }
      // A quote needs no side or size. Read the ticket exactly as it opened.
      if (step==='quote') {
        if (fields[0].value && !/^0(?:\.0+)?$/.test(fields[0].value)) return invalid;
        const submit=match(ticketActions());
        const panel=submit && !submit.error && ticketPanel(submit);
        if (!panel) return submit?.error ? invalid : false;
        const shown=readPanel(panel);
        if (!shown) return invalid;
        const price=shown.amount(priceName);
        if (!price || !/[1-9]/.test(price.amount)) return false;
        return {quote:{price,...(shown.market_status && {market_status:shown.market_status})}};
      }
      // The web ticket also uses a segmented pair of ordinary buttons. Match
      // the complete zero-value form, never an isolated Buy or Sell control.
      function emptyChecks(panel,submit,pair,currentVerb) {
        if (!panel || !submit || submit.error || pair.length!==2) return {complete_ticket:false};
        const controls=find(panel,'button,[role=button]');
        const [buy,sell]=pair.map(el=>el.getBoundingClientRect());
        const content=text(panel);
        return {
          ticket_scope:panel!==root && !panel.closest('form,a') && panel.contains(submit),
          disabled_action:submit.matches(':disabled,[aria-disabled=true]') && controlName(submit)===currentVerb+' '+symbol,
          side_buttons:pair.every(el=>el.matches('button:not([role]),[role=button]')),
          consistent_state:pair.every(el=>controlName(el)===currentVerb ?
            !el.matches('[aria-selected=false],[aria-pressed=false],[aria-checked=false],[data-state=inactive]') :
            !el.matches('[aria-selected=true],[aria-pressed=true],[aria-checked=true],[data-state=active]')),
          side_labels:controlName(pair[0])==='Buy' && controlName(pair[1])==='Sell',
          mode_icon:!!modeButton.querySelector('svg,img,[role=img]'),
          dollar_mode:current.endsWith(' in dollars'),
          single_input:!fields[0].disabled && !fields[0].readOnly && !fields[0].form &&
            find(panel,'input,select,textarea,[contenteditable=true]').length===1,
          control_order:controls[0]===pair[0] && controls[1]===pair[1] && controls[2]===modeButton,
          paired:Math.abs(buy.top-sell.top)<=2 && Math.abs(buy.height-sell.height)<=2 &&
            sell.left>=buy.right-1 && sell.left-buy.right<=24 && Math.abs(buy.width-sell.width)<=4,
          price_label:content.includes(priceName),
          zero_quote:crypto ? /Estimated number of units\s*0(?:\.0+)?(?=\s|$)/i.test(content) :
            /Estimated number of shares\s*0(?:\.0+)?\s*Fee\s*\$\s*0(?:\.00)?(?=\s|$)/i.test(content),
          account_label:(currentVerb==='Buy' ? /Buying Power\s*\$\s*[\d,.]+/i : /Positions\s*[\d,.]+\s*(?:share|unit)s?\b/i).test(content)
        };
      }
      const emptySwitch=(...args)=>Object.values(emptyChecks(...args)).every(Boolean);
      if (['side','inlineSide','inlineMode','layout'].includes(step)) {
        if (fields[0].value && !/^0(?:\.0+)?$/.test(fields[0].value)) return invalid;
        if (step==='side') return {inline:true};
        const choices='button,[role=button],[role=tab],[role=radio]';
        const pair=find(root,choices).filter(el=>/^(Buy|Sell)$/i.test(text(el) || el.ariaLabel?.trim()));
        if (step==='layout') {
          const submit=match(ticketActions());
          const panel=submit && !submit.error && ticketPanel(submit);
          return {layout:emptyChecks(panel,submit,pair,verb)};
        }
        if (step==='inlineSide') {
          if (correctSide) return {ready:true};
          const selector=match(pair.filter(el=>(text(el) || el.ariaLabel.trim()).toLowerCase()===side));
          if (!selector || (!selector.error && (selector.matches(':disabled,[disabled],[aria-disabled=true]') ||
              getComputedStyle(selector).pointerEvents==='none' || getComputedStyle(selector).cursor==='not-allowed'))) {
            return side==='sell' ? {missing:'sell'} : invalid;
          }
          const other=pair.find(el=>el!==selector);
          const opposite=side==='sell'?'Buy':'Sell';
          if (selector.error || pair.length!==2 || controlName(selector).toLowerCase()!==side ||
              controlName(other).toLowerCase()!==opposite.toLowerCase() ||
              selector.matches('[aria-selected=true],[aria-pressed=true],[aria-checked=true],[data-state=active]') ||
              other.matches('[aria-selected=false],[aria-pressed=false],[aria-checked=false],[data-state=inactive]')) return invalid;
          const submit=match(ticketActions());
          if (!submit || submit.error || controlName(submit)!==opposite+' '+symbol ||
              !submit.matches(':disabled,[aria-disabled=true]')) return invalid;
          // Some tickets put the side group next to the amount panel.
          // Only a complete, explicit pair can extend the panel boundary.
          const group=selector.closest('[role=tablist],[role=radiogroup],[role=group]');
          if (group && (!group.contains(other) || find(group,choices).length!==2)) return invalid;
          const panel=ticketPanel(submit,group);
          if (!panel || panel===root || !pair.every(el=>panel.contains(el)) || panel.closest('form,a') ||
              fields[0].disabled || fields[0].readOnly || fields[0].form ||
              find(panel,'input,select,textarea,[contenteditable=true]').length!==1) return invalid;
          const tabs=(!group || group.matches('[role=tablist]')) && pair.every(el=>el.matches('[role=tab]')) &&
            other.matches('[aria-selected=true],[data-state=active]') &&
            (selector.matches('[aria-selected=false],[data-state=inactive]') ||
             (group?.matches('[role=tablist]') && !selector.matches('[aria-selected],[data-state]')));
          const radios=(!group || group.matches('[role=radiogroup]')) &&
            selector.matches('[role=radio][aria-checked=false]') && other.matches('[role=radio][aria-checked=true]');
          const pressed=(!group || group.matches('[role=group]')) && pair.every(el=>el.matches('button:not([role]),[role=button]')) &&
            selector.matches('[aria-pressed=false]') && other.matches('[aria-pressed=true]');
          if (tabs || radios || pressed) return chooseSide(selector);
          if (group || !emptySwitch(panel,submit,pair,opposite)) return invalid;
          // The segmented switch renders before this asset's position.
          // Wait on the asset summary, never click repeatedly to test it.
          if (side==='sell' && !/\bYour Holdings\b.{0,100}\b(?:Shares|Units)\b.{0,48}\bAverage Price\b/i.test(text(root))) {
            return diagnose ? {missing:'sell'} : false;
          }
          return chooseSide(selector);
        }
        if (!correctSide) return diagnose && side==='sell' ? {missing:'sell'} : false;
        if (current===expectedMode.toLowerCase()) return {ready:true};
        const submit=match(ticketActions());
        const known=(qty || order.compatibility) && pair.length===2 && submit && !submit.error &&
          emptySwitch(ticketPanel(submit),submit,pair,verb);
        return known || modeButton.matches('[aria-haspopup=menu],[aria-haspopup=listbox]') ? chooseSide(modeButton) : invalid;
      }
      if (current!==expectedMode.toLowerCase()) return /^inline(Price|Size|Expiry|Trail)/.test(step) ? false : invalid;
      if (step==='inlineSize') return fields[0];
      if (step==='inlinePrice') return prices.find(price=>price.name===order.price_field)?.el ?? invalid;
      // Opening a setting or choosing one of its two options sends nothing.
      if (/^inline(Expiry|Trail)/.test(step)) {
        const expiry=step.startsWith('inlineExpiry'),submit=match(ticketActions());
        const control=match(setting(expiry ? 'Expires' : 'Trail by'));
        if (!submit || submit.error || !control) return submit?.error ? invalid : false;
        if (control.error || !ticketPanel(submit)?.contains(control)) return invalid;
        if (!step.endsWith('Choice')) {
          if ((expiry ? expiryLabel : trailLabel).test(text(control))) return {ready:true};
          return control.closest('a,form') ? invalid : chooseSide(control);
        }
        const names=expiry ? ['Until next market close','Until I cancel (90 days)'] : ['Price - $','Percentage - %'];
        const options=find(document,'[role=radio]').filter(el=>names.includes(text(el)));
        if (options.length<2) return false;
        if (options.length!==2) return invalid;
        return chooseSide(options.find(el=>text(el)===names[(expiry ? order.time_in_force==='gtc' : order.trail_percent) ? 1 : 0]));
      }
      if (!['estimate','inlineReview','inlineCommit'].includes(step) || plain(fields[0])!==(qty ?? notional)) return invalid;
      if (!prices.every(({el,value})=>el && !el.error && plain(el)===value)) return invalid;
      const missing=field=>diagnose ? {missing:field} : false;
      const submit=ticketActions();
      if (submit.length!==1 || controlName(submit[0])!==ticket || submit[0].matches(':disabled,[aria-disabled=true]')) return missing('ticket');
      // Keep quote labels inside the ticket. Portfolio information elsewhere
      // on the asset page can also contain the word "Fee".
      const panel=ticketPanel(submit[0]);
      if (!panel ||
          submit[0].form || submit[0].closest('a,form') || fields[0].disabled || fields[0].readOnly ||
          !onlyTicketInputs(panel) ||
          find(root,'[aria-label*="switch account" i],[aria-label*="select account" i]').length) return invalid;
      const shown=readPanel(panel);
      if (!shown) return invalid;
      const {tokens,labels,amount,market_status}=shown;
      const quoted=amount(priceName),shares=qty ?? amount('Estimated number of '+unit,false);
      const estimates=labels.match(/\bestimated (?:traded )?value\b/g) ?? [];
      if (estimates.length>1) return invalid;
      const displayed=estimates.length ? amount(estimates[0]) : null;
      if (notional && estimates.length && (!displayed || units(displayed.amount)!==units(notional))) return invalid;
      // A trailing stop shows its first trigger price in place of a value.
      const trailing=order.type==='trailing_stop',initial_stop_price=trailing ? amount('Initial stop price') : null;
      if (trailing && (!initial_stop_price || !quoted || !/[1-9]/.test(initial_stop_price.amount))) return missing('price');
      const cents=n=>(n+10n**6n-1n)/10n**6n;
      const money=n=>({amount:n/100n+'.'+String(n%100n).padStart(2,'0'),currency:'USD'});
      const estimated_value=notional ? {amount:notional,currency:'USD'} : trailing ?
        money(cents(units(initial_stop_price.amount)*shareUnits(qty)/shareScale)) : displayed;
      const fee=amount('Fee'),buying_power=amount('Buying Power'),available_shares=amount(unit+' available',false);
      const no_fee=crypto && !labels.includes(' fee ') && !labels.includes(' fees ');
      // A position is only an upper bound. Other orders may reserve shares.
      // The active Sell <ticker> button and exact share mode were checked above.
      let position_qty;
      if (side==='sell' && labels.includes(' positions ')) {
        const rows=tokens.filter(t=>/^Positions(?:\s|:|$)/i.test(t));
        const position=(crypto ? / positions (\d{1,12}(?:\.\d{1,9})?) units? / : / positions (\d{1,12}(?:\.\d{1,9})?) shares? /).exec(labels);
        if (rows.length!==1 || !position || labels.indexOf(' positions ')!==labels.lastIndexOf(' positions ')) return invalid;
        position_qty=position[1];
        if (labels.includes(' '+unit+' available ') && (!available_shares ||
            shareUnits(available_shares)>shareUnits(position_qty))) return invalid;
      }
      if (!quoted || !/[1-9]/.test(quoted.amount)) return missing('price');
      if (!shares || !/[1-9]/.test(shares) || !estimated_value || !/[1-9]/.test(estimated_value.amount)) return missing('shares');
      if (!fee && !no_fee) return missing('fee');
      if (side==='buy' && !buying_power) return missing('buying_power');
      if (side==='sell' && !available_shares && !position_qty) return missing('shares');
      const charged=fee?.amount ?? '0';
      const quote={price:quoted,...(fee && {fee}),estimated_value,...(trailing && {initial_stop_price}),...(notional && {estimated_shares:shares}),
        ...(market_status && {market_status}),...(position_qty && {position_qty}),
        ...(side==='buy' ? {buying_power} : available_shares && {available_shares})};
      // A quote is only executable when buying power covers the fee too.
      // Check the displayed fractional estimate at its quoted precision.
      const gross=units(estimated_value.amount);
      // A limit is valued at its limit and a stop at its stop, not at the
      // current price. A stop limit buy can cost up to its limit.
      const priceUnits=units((trailing ? initial_stop_price.amount : order.stop_price ?? limit_price) ?? quoted.amount);
      const most=order.type==='stop_limit' ? units(limit_price)*shareUnits(shares)/shareScale : gross;
      const cost=(most>gross ? most : gross)+units(charged);
      const gap=priceUnits*shareUnits(shares)-gross*shareScale;
      const places=Math.max(5,shares.split('.')[1]?.length ?? 0);
      // A share quote can show sub-cent proceeds. Preserve the full amount
      // and compare at its displayed precision. User-entered USD stays cents.
      const precision=Math.max(2,estimated_value.amount.split('.')[1]?.length ?? 0);
      const tolerance=(qty ? 0n : priceUnits*10n**BigInt(9-places))+10n**BigInt(8-precision)*shareScale;
      if ((gap<0n ? -gap : gap)>tolerance ||
          !/^\d+(?:\.\d{1,2})?$/.test(charged)) return invalid;
      let checks='passed';
      const now=units(quoted.amount);
      if (trailing) {
        const by=order.trail_percent ? now*units(order.trail_percent)/units('100') : units(order.trail_price);
        const drift=units(initial_stop_price.amount)-(side==='buy' ? now+by : now-by);
        if ((drift<0n ? -drift : drift)>units('0.01')) return invalid;
      }
      // Sarwa would trigger such an order at once, like a market order.
      if (order.stop_price && (side==='buy' ? units(order.stop_price)<=now : units(order.stop_price)>=now)) checks='stop_already_reached';
      if (side==='buy' && cost>units(buying_power.amount)) checks='insufficient_buying_power';
      if (side==='sell') {
        if (units(charged)>=gross) return invalid;
        if (shareUnits(qty)>shareUnits(available_shares ?? position_qty)) checks='insufficient_shares';
      }
      if (step==='estimate') return {review:{...quote,checks}};
      if (checks!=='passed') return invalid;
      return confirm(submit[0],quote,panel,fields[0]);
    }
    if (step==='side') {
      if (order.compatibility || (conditional && !limit)) return invalid;
      if (!headings.includes(symbol) || find(root,'form').length ||
          /\b(close position|short sell|instant order|one.click trading)\b/i.test(text(root))) return false;
      const opener=action(side==='buy' ? /^Buy$/i : /^Sell$/i);
      if (!opener || opener.error) return opener;
      return opener.matches('[aria-haspopup=menu],[aria-haspopup=listbox],[aria-haspopup=dialog]') &&
        !find(root,'input:not([type=search]),textarea,select,[contenteditable=true]').length ? chooseSide(opener) : invalid;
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
  // Order details are opened by ID, so the page names the asset.
  let coin = crypto;
  const number = (str,usd=false) => {
    const match=usd ? /^(?:\$\s*([\d,.]+)(?: USD)?|([\d,.]+) USD)$/.exec(str) : (coin ? /^([\d,.]+)(?: units?)?$/i : /^([\d,.]+)(?: shares?)?$/i).exec(str);
    const n=match && (match[1] || match[2]);
    if (!n || !/^(?:\d{1,3}(?:,\d{3})+|\d{1,15})(?:\.\d{1,9})?$/.test(n) ||
        (usd && /\.\d{9}$/.test(n)) || n.length>24) throw Error();
    return n.replaceAll(',','');
  };
  const usd=amount=>({amount,currency:'USD'});
  function confirm(button,review,box=root,input=null) {
    if (!button || !visible(button) || button.matches(':disabled,[aria-disabled=true]')) return invalid;
    const fingerprint=text(box);
    if (!original) return {button,root,box,input,fingerprint,url:location.href,review};
    // Revalidate and click the original node in ONE browser task. Never
    // re-resolve a changed button, retry a click or press Enter.
    if (original.button!==button || original.root!==root || original.url!==location.href ||
        original.box!==box || original.input!==input || original.fingerprint!==fingerprint ||
        JSON.stringify(review)!==JSON.stringify(original.review)) return invalid;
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
    const ticker = value(/^(ticker|symbol)$/i);
    if (order.id) coin=/^[A-Z]{2,}USD$/.test(ticker);
    const size = value(coin ? /^(number of units|units|quantity)$/i : /^(number of shares|shares|quantity)$/i);
    const amount = value(/^(amount in usd|dollar amount|amount \(usd\))$/i);
    const price = value(/^limit price(?: \(usd\))?$/i);
    const stop = value(/^stop price(?: \(usd\))?$/i);
    const trail = value(/^trail(?:ing)? (?:price|amount|percentage|percent)$/i);
    const type = value(/^order type$/i)?.toLowerCase();
    if (direction!==undefined && (!['buy','sell'].includes(direction) || !type?.endsWith(' '+direction))) return invalid;
    const orderId=value(/^(order id|order number)$/i);
    const names={'order pending':'pending',pending:'pending',submitted:'submitted',accepted:'accepted',
      'partially filled':'partially_filled',executed:'filled',filled:'filled',rejected:'rejected',
      cancelled:'cancelled',canceled:'cancelled',expired:'expired','pending cancellation':'cancel_pending'};
    const label=value(/^(order status|status)$/i)?.toLowerCase();
    const status=Object.hasOwn(names,label) ? names[label] : null;
    // A status and an explicit fill must describe the same order state.
    // Do not infer a share count from a dollar order or an absent field.
    const filled=value(/^(filled quantity|filled shares|filled units)$/i);
    const filled_qty=filled===null ? null : number(filled);
    if (filled_qty!==null) {
      const done=shareUnits(filled_qty), requested=size===null ? null : shareUnits(number(size));
      if (done===0n && ['partially_filled','filled'].includes(status)) return invalid;
      if (done>0n && status==='rejected') return invalid;
      if (requested!==null && (done>requested || (done===requested)!==(status==='filled'))) return invalid;
    }
    const average=value(/^(average fill price|average execution price)$/i);
    const average_fill_price=average===null ? null : usd(number(average,true));
    if (average_fill_price && (units(average_fill_price.amount)===0n || status==='rejected' ||
        (filled_qty!==null && shareUnits(filled_qty)===0n))) return invalid;
    if (status==='filled' && amount!==null && filled_qty!==null && average_fill_price) {
      // Treat the share count as exact. Only the displayed average price
      // and dollar total may round by half their last displayed unit.
      const shares=shareUnits(filled_qty), price=average_fill_price.amount, total=number(amount,true);
      const increment=(n,min)=>10n**BigInt(8-Math.max(min,n.split('.')[1]?.length ?? 0));
      const gap=shares*units(price)-shareScale*units(total);
      if (2n*(gap<0n ? -gap : gap)>shares*increment(price,0)+shareScale*increment(total,2)) return invalid;
    }
    const fills={...(filled_qty!==null && {filled_qty}),...(average_fill_price && {average_fill_price})};
    if (order.id) {
      if (!headings.some(v=>/^Order details$/i.test(v))) return false;
      if (orderId!==order.id || !status || !/^(market|limit|stop|stop limit|trailing stop) (buy|sell)$/.test(type) ||
          !ticker || !/^(?:[A-Z]{1,6}(?:[.-][A-Z]{1,2})?|[A-Z]{2,7}USD)$/.test(ticker) || (size===null)===(amount===null)) return invalid;
      const [,kind,direction]=/^(.+) (buy|sell)$/.exec(type);
      const trailing=kind==='trailing stop';
      const details={order_id:orderId,status,symbol:ticker,type:kind.replace(' ','_'),side:direction,
        qty:size===null ? null : number(size),notional:amount===null ? null : number(amount,true),
        limit_price:price===null ? null : number(price,true),
        ...(kind.startsWith('stop') && {stop_price:stop===null ? null : number(stop,true)}),
        ...(trailing && trail!==null && (/^[\d.]+ ?%$/.test(trail) ? {trail_percent:number(trail.replace(/ ?%$/,''))} : {trail_price:number(trail,true)})),
        filled_qty,average_fill_price};
      if (['limit','stop limit'].includes(kind)!==(price!==null) || (!trailing && kind.startsWith('stop')!==(stop!==null)) || (details.qty ? shareUnits(details.qty) : units(details.notional))===0n) return invalid;
      const active=['pending','submitted','accepted','partially_filled'].includes(status);
      if (step==='cancelResult') return active ? false : {order_id:orderId,status,...fills};
      if (step==='details' && !order.cancel) return {review:details};
      if (!active || final.length || find(root,'input,select,textarea,[contenteditable=true]').length) return invalid;
      return confirm(action(/^Cancel order$/i),details);
    }
    if (ticker!==symbol || type!==typeName.toLowerCase()+' '+side ||
        (qty ? amount!==null || shareUnits(number(size))!==shareUnits(qty) : size!==null || units(number(amount,true))!==units(notional)) ||
        (limit_price ? units(number(price,true))!==units(limit_price) : price!==null) ||
        (order.stop_price ? units(number(stop,true))!==units(order.stop_price) : stop!==null && order.type!=='trailing_stop')) return invalid;
    if (step==='receipt') {
      if (!orderId || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(orderId) || !status || receiptTitles.length!==1) return invalid;
      const stated={executed:'filled',rejected:'rejected',pending:'pending'}[receiptTitles[0].slice(6).toLowerCase()];
      if (stated && status!==stated) return invalid;
      return {order_id:orderId,status,...fills};
    }
    if (!review || receipt || orderId!==null || final.length!==1 || !visible(final[0]) ||
        final[0].matches(':disabled,[aria-disabled=true]') || find(root,'input,textarea,select,[contenteditable=true]').length ||
        /\b(margin|short|option|crypto|recurring|auto trade|extended hours)\b/i.test(text(root)) ||
        (conditional===undefined || limit) && /\bstop order\b/i.test(text(root))) return invalid;
    const total=number(value(/^(estimated cost|estimated value|estimated proceeds)$/i),true);
    const fee=number(value(/^(commission|trading fee|fee|fees)$/i),true);
    if (units(total)===0n || (notional && units(total)!==units(notional))) return invalid;
    const gross=limit ? (shareUnits(qty)*units(limit_price)+shareScale-1n)/shareScale : units(total);
    if (limit && (side==='buy' ? units(total)>gross : units(total)<gross)) return invalid;
    if (side==='buy') {
      const cash=units(number(value(/^(cash available to trade|available cash)$/i),true));
      if (cash < gross+units(fee) || cash < units(total)+units(fee)) return invalid;
    } else if (!qty || units(fee)>=units(total) ||
        shareUnits(number(value(/^(units available|shares available)$/i)))<shareUnits(qty)) return invalid;
    return confirm(final[0],{estimated_value:usd(total),fee:usd(fee)});
  } catch { return invalid; }
}

export async function reviewTicket(page, order, previewOnly=false) {
  let stage;
  const wait = step => {
    stage=step;
    const timeout=step==='search' ? 25000 : ['inlineSide','inlineMode','inlineExpiry','inlineTrail'].includes(step) ? 3500 : 10000;
    return page.waitForFunction(inspect,{step,order},{polling:150,timeout});
  };
  async function act(step, fill, field) {
    order={...order,price_field:field};
    const handle=await wait(step);
    try {
      const el=handle.asElement();
      if (!el && step==='side' && await handle.evaluate(item=>item.inline===true)) return 'inline';
      if (!el && ['inlineSide','inlineMode','inlineExpiry','inlineTrail'].includes(step) && await handle.evaluate(item=>item.ready===true)) return 'ready';
      if (!el && previewOnly && step==='inlineSide' && await handle.evaluate(item=>item.missing==='sell')) {
        throw new Blocked('trade_sell_unavailable');
      }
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
        const shown=await el.inputValue();
        // The site can add thousands separators to the same number.
        if (shown!==fill && (!/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(shown) || shown.replaceAll(',','')!==fill)) throw new Blocked('order_unverified');
      } else if (['select','side','inlineSide','inlineMode'].includes(step) || /^inline(Expiry|Trail|Choice)/.test(step)) {
        await el.scrollIntoViewIfNeeded({timeout:3000});
        const result=await page.evaluate(inspect,{step,order,original:handle});
        if (step.endsWith('Choice') && result?.radio) await el.click({timeout:3000});
        else if (!result?.clicked) throw new Blocked('order_unverified');
      } else {
        if (await el.evaluate(button=>!!button.form || button.matches('[form]') || !!button.closest('form'))) {
          throw new Blocked('order_unverified');
        }
        await el.click({timeout:3000});
      }
    } finally { await handle.dispose(); }
  }
  try {
    let inline=false;
    if (order.list) {
      await act('orders');
      const view=await wait('list');
      try {
        const {orders,scope}=await view.jsonValue();
        if (!orders) throw new Blocked('order_unverified');
        return {orders,...(scope && {scope})};
      } finally {await view.dispose();}
    } else if (order.id) {
      await act('orders');
      await act('select');
    } else {
      await act('search',order.symbol);
      await act('instrument');
      if (order.quote) {
        const view=await wait('quote');
        try {
          const {quote}=await view.jsonValue();
          if (!quote) throw new Blocked('order_unverified');
          return quote;
        } finally {await view.dispose();}
      }
      if (await act('side')==='inline') {
        if (previewOnly && order.compatibility) {
          const report=await page.evaluate(inspect,{step:'layout',order});
          if (!report?.layout) throw new Blocked('order_unverified');
          if (Object.values(report.layout).every(Boolean) && await act('inlineMode')!=='ready') {
            const menu=await wait('inlineChoice');
            try { Object.assign(report.layout,(await menu.jsonValue()).layout ?? {share_option:false}); }
            finally { await menu.dispose(); }
          }
          return report;
        }
        inline=true;
        await act('inlineSide');
        if (await act('inlineMode')!=='ready') await act('inlineChoice');
        if (!['market',undefined].includes(order.type)) {
          if (order.type==='trailing_stop' && await act('inlineTrail')!=='ready') await act('inlineTrailChoice');
          if (await act('inlineExpiry')!=='ready') await act('inlineExpiryChoice');
        }
        for (const [name,value] of [['stop price',order.stop_price],['limit price',order.limit_price],
          ['trail price',order.trail_price ?? order.trail_percent]]) {
          if (value!==undefined) await act('inlinePrice',value,name);
        }
        await act('inlineSize',order.qty ?? order.notional);
      } else {
        await act('mode');
        await act('size',order.qty ?? order.notional);
        if (order.type==='limit') await act('price',order.limit_price);
        await act('next');
      }
    }
    const original=await wait(inline ? (previewOnly ? 'estimate' : 'inlineReview') : order.id ? 'details' : 'review');
    const review=await original.evaluate(item=>item.review);
    if (!review) throw new Blocked('order_unverified');
    if (previewOnly || (order.id && !order.cancel)) {
      await original.dispose();
      return {review};
    }
    let used=false;
    return {review,async submit(approveReview) {
      if (used) throw new Blocked('order_changed');
      used=true;
      const result=await page.evaluate(inspect,{step:inline ? 'inlineCommit' : order.cancel ? 'cancel' : 'commit',order,original});
      if (result?.uncertain) throw new Blocked('order_uncertain');
      if (!result?.clicked) throw new Blocked('order_changed');
      // After a potentially binding action, never clear the reservation
      // on a timeout, even if the next page looks like another review.
      try {
        let handle=await wait(inline ? 'inlineResult' : order.cancel ? 'cancelResult' : 'receipt');
        if (inline) {
          const next=await handle.evaluate(item=>item.review);
          if (next) {
            const cents=s=>BigInt(s.split('.')[0]+(s.split('.')[1] ?? '').padEnd(8,'0'));
            if (!approveReview || cents(next.fee.amount)!==cents(review.fee?.amount ?? '0') ||
                cents(next.estimated_value.amount)!==cents(review.estimated_value.amount)) throw Error();
            await approveReview(next);
            const committed=await page.evaluate(inspect,{step:'commit',order,original:handle});
            if (!committed?.clicked) throw Error();
            handle=await wait('receipt');
          }
        }
        const receipt=await handle.jsonValue();
        if (!receipt.order_id) throw Error();
        return receipt;
      } catch { throw new Blocked('order_uncertain'); }
    }};
  } catch (error) {
    if (previewOnly && error instanceof Blocked && error.message==='trade_sell_unavailable') throw error;
    if (previewOnly && ['inlineSide','inlineMode'].includes(stage) && error.name==='TimeoutError' && order.side==='sell') {
      const result=await page.evaluate(inspect,{step:stage,order,diagnose:true}).catch(()=>null);
      if (result?.missing==='sell') throw new Blocked('trade_sell_unavailable');
    }
    if (previewOnly && stage==='estimate' && error.name==='TimeoutError') {
      // One read of the same ticket. Never retry a user action or return page text.
      const result=await page.evaluate(inspect,{step:'estimate',order,diagnose:true}).catch(()=>null);
      const reasons={ticket:'trade_ticket_unavailable',price:'trade_price_unverified',shares:'trade_shares_unverified',
        fee:'trade_fee_unverified',buying_power:'trade_buying_power_unverified'};
      if (Object.hasOwn(reasons,result?.missing)) throw new Blocked(reasons[result.missing]);
    }
    const errors={search:'trade_search_unavailable',instrument:'trade_asset_unverified',
      side:'trade_ticket_unavailable',inlineSide:'trade_side_unverified',inlineChoice:'trade_units_unverified',
      inlineMode:'trade_units_unverified',inlineSize:'trade_amount_unverified',inlinePrice:'trade_amount_unverified',
      inlineExpiry:'trade_units_unverified',inlineExpiryChoice:'trade_units_unverified',inlineTrail:'trade_units_unverified',inlineTrailChoice:'trade_units_unverified',estimate:'trade_estimate_unverified',
      quote:'trade_price_unverified'};
    throw new Blocked(previewOnly && errors[stage] || 'order_unverified');
  }
}
