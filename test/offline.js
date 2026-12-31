// Preloaded only by tests. No production fixture switches or custom URLs.
import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { appendFileSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { chromium } from 'playwright';
import { loginURL } from '../src/dashboard.js';
import { account, dashboard, drawChart, investHistory, investHome, orderPage, section, tradeHistory } from './fixtures.js';

const home = process.env.HOME;
assert.match(basename(home), /^opensarwa-test-/);
if (process.env.TEST_TTY) process.stdout.isTTY = true;
if (process.env.TEST_TICKET) {
  const spawn = childProcess.spawn;
  childProcess.spawn = (file,args,opts) => {
    if (file !== '/usr/bin/swift') return spawn(file,args,opts);
    assert.ok(['trade-submit','trade-cancel'].includes(args[1]));
    if (process.env.TEST_TICKET==='accepted' || process.env.TEST_INLINE_MCP) {
      // The test-only child checks the exact confirmation shown to the operator.
      const review=process.env.TEST_INLINE_MCP ? ['BUY XYZ','20 USD','0.2 shares','1.00 USD','21.00 USD','agent-inline'] :
        args[1]==='trade-submit' ? ['BUY XYZ','2 shares','10.00 USD','1.00 USD','mcp-1'] :
        ['CANCEL REAL ORDER','venue-123','BUY XYZ','Filled shares 0.5'];
      return spawn(process.execPath,['-e',`
        const text=require('node:fs').readFileSync(0,'utf8');
        process.exitCode=${JSON.stringify(review)}.every(field=>text.includes(field)) ? 0 : 2;
      `],opts);
    }
    return spawn(process.execPath,['-e','process.stdin.resume();process.exitCode=2'],opts);
  };
  syncBuiltinESMExports();
}
// Guided sign-in on a Mac. The dialogs answer themselves; nothing is shown.
if (process.env.TEST_GUIDED) {
  const spawn = childProcess.spawn;
  childProcess.spawn = (file,args,opts) => {
    if (file !== '/usr/bin/swift') return spawn(file,args,opts);
    assert.ok(['review','approve'].includes(args[1]));
    const code = process.env.TEST_GUIDED === 'decline' && args[1] === 'approve' ? 2 : 0;
    return spawn(process.execPath,['-e','process.stdin.resume();process.exitCode='+code],opts);
  };
  syncBuiltinESMExports();
}
// Simulate first use without invoking an installer or changing the real browser cache.
if (process.env.TEST_INSTALL) {
  const installed = chromium.executablePath.bind(chromium);
  chromium.executablePath = () => join(home,'missing');
  childProcess.spawnSync = (cmd, args) => {
    assert.equal(cmd,process.execPath);
    assert.match(args[0],/playwright\/cli\.js$/);
    assert.deepEqual(args.slice(1),['install','chromium','--no-shell']);
    appendFileSync(join(home,'installer'),'install\n');
    if (process.env.TEST_INSTALL === 'ok') chromium.executablePath = installed;
    return {status:process.env.TEST_INSTALL === 'fail' ? 1 : 0};
  };
  syncBuiltinESMExports();
}
const launchTemporary = chromium.launch.bind(chromium);
chromium.launch = async options => {
  assert.equal(process.argv[2],'verify');
  assert.equal(options.ignoreDefaultArgs,undefined);
  const browser = await launchTemporary({...options,headless:true,chromiumSandbox:false});
  const create = browser.newContext.bind(browser);
  browser.newContext = async settings => {
    assert.equal(settings.storageState,undefined);
    const context = await create({...settings,offline:true});
    await fixture(context,{headless:false,temporary:true});
    if (process.env.TEST_VERIFY_STALL) {
      // Accelerate only the post-approval deadline and simulate a lost response.
      const schedule = globalThis.setTimeout;
      globalThis.setTimeout = (fn,ms,...args) => schedule(fn,ms === 90_000 ? 80 : ms,...args);
      context.on('page', page => {
        const goto = page.goto.bind(page);
        page.goto = (url,options) => url === loginURL ? goto(url,options) : new Promise(() => {});
      });
    }
    return context;
  };
  return browser;
};
const launch = chromium.launchPersistentContext.bind(chromium);
// A new sign-in is opened once more to prove it was saved. Logs count reads.
let proving = false;
chromium.launchPersistentContext = async (profile, options) => {
  if (process.argv[2] === 'verify') {
    assert.equal(process.argv[3],'--saved');
    assert.equal(options.headless,true);
  }
  assert.ok(['browser','browser-next'].some(slot => profile === join(home, '.opensarwa', slot)));
  if (process.env.TEST_PAGE === 'startup') throw new Error('PRIVATE startup');
  if (process.env.TEST_STALL) {
    appendFileSync(process.env.TEST_STALL, 'locked');
    await new Promise(resolve => setTimeout(resolve, 12_000));
  }
  const context = await launch(profile, {
    headless: true, offline: true, serviceWorkers: 'block', acceptDownloads: false,
    handleSIGINT:options.handleSIGINT, handleSIGTERM:options.handleSIGTERM, handleSIGHUP:options.handleSIGHUP
  });
  if (process.env.TEST_SLOW_CLOSE && options.headless) {
    const close = context.close.bind(context);
    context.close = async () => { await new Promise(resolve => setTimeout(resolve,2500)); return close(); };
  }
  if (process.env.TEST_LIFETIME && options.headless) {
    const log = event => appendFileSync(process.env.TEST_LIFETIME,event + '\n');
    log('opened');
    context.once('close', () => log('closed'));
  }
  if (process.env.TEST_READ_STALL && options.headless) {
    const schedule = globalThis.setTimeout;
    globalThis.setTimeout = (fn,ms,...args) => schedule(fn,ms === 90_000 ? 100 : ms,...args);
    // A simulated browser stops responding to its navigation timeout.
    context.pages()[0].goto = () => new Promise((_,reject) => {
      schedule(() => reject(new Error('PRIVATE browser diagnostic')),800);
    });
  }
  const result = await fixture(context,options);
  if (!options.headless && process.argv[2] === 'login') proving = true;
  return result;
};

async function fixture(context,options) {
  const address = new URL('/dashboard', loginURL).href;
  if (process.env.TEST_TICKET==='stale' && options.headless) {
    const [page]=context.pages();
    const evaluate=page.evaluate.bind(page);
    page.evaluate=async (fn,args)=>{
      if (args?.step==='commit') await evaluate(()=>document.querySelector('#place').disabled=true);
      return evaluate(fn,args);
    };
  }
  if (process.env.TEST_GUIDED && !options.headless) {
    // Shorten only the ten-minute wait for the owner.
    const [page] = context.pages();
    const wait = page.waitForURL.bind(page);
    page.waitForURL = (match,settings) => wait(match,{...settings,timeout:settings.timeout === 600_000 ? 900 : settings.timeout});
    if (process.env.TEST_GUIDED === 'close') page.once('load',() => void page.close());
  }
  let homes = 0;
  const review = process.argv[2] === 'review';
  if (process.env.TEST_INLINE_EDIT && options.headless) {
    const [page]=context.pages();
    const evaluate=page.evaluate.bind(page);
    page.evaluate=async (fn,args)=>{
      if (args?.step==='inlineCommit') await evaluate(edit=>{
        const input=document.querySelector('input'),button=document.querySelector('#buy');
        if (edit==='size') input.value='200';
        if (edit==='price') document.querySelector('#estimate').textContent='0.19';
        if (edit==='replace') button.replaceWith(button.cloneNode(true));
        if (edit==='challenge') button.insertAdjacentHTML('beforebegin','<input type="password">');
      },process.env.TEST_INLINE_EDIT);
      return evaluate(fn,args);
    };
  }
  if (review) {
    context.pages()[0].on('domcontentloaded', () => {
      const [page] = context.pages();
      if (page && new URL(page.url()).pathname === '/trade') setTimeout(() => page.close(),250);
    });
  }
  if (process.env.TEST_RECHECK_TIMEOUT) {
    let homes = 0;
    const intercept = page => {
      const goto = page.goto.bind(page);
      page.goto = async (url,opts) => {
        if (new URL(url).pathname === '/home' && ++homes === 2) {
          throw Object.assign(new Error('PRIVATE timeout'),{name:'TimeoutError'});
        }
        return goto(url,opts);
      };
    };
    for (const page of context.pages()) intercept(page);
    context.on('page',intercept);
  }
  if (options.temporary && process.env.TEST_LOG) {
    const log = event => appendFileSync(process.env.TEST_LOG,event + '\n');
    context.on('page', page => {
      log('opened');
      page.once('close', () => log('closed'));
    });
    context.on('request', request => {
      if (request.isNavigationRequest()) log(new URL(request.url()).pathname);
    });
  }
  if (process.env.TEST_PAGE === 'timeout') {
    context.pages()[0].goto = async () => { throw Object.assign(new Error('PRIVATE timeout'),{name:'TimeoutError'}); };
  }
  if (options.headless && process.env.TEST_DEFER) {
    const [page]=context.pages();
    const goto=page.goto.bind(page);
    page.goto=(url,settings)=>goto(url,{...settings,timeout:1500});
  }
  if (options.headless && process.env.TEST_SLOW_PANEL) {
    const [page]=context.pages();
    const wait=page.waitForFunction.bind(page);
    page.waitForFunction=async (fn,args,settings)=>{
      if (page.url()==='https://www.sarwa.co/trade') {
        appendFileSync(process.env.TEST_SLOW_PANEL,String(settings.timeout));
        throw Object.assign(new Error('PRIVATE'),{name:'TimeoutError'});
      }
      return wait(fn,args,settings);
    };
  }
  if ((options.headless || review) && process.env.TEST_LOG && !proving) {
    context.on('request', request => appendFileSync(process.env.TEST_LOG, new URL(request.url()).pathname + '\n'));
    await context.exposeBinding('unexpectedClick', () => appendFileSync(process.env.TEST_LOG, 'click\n'));
    await context.addInitScript(() => addEventListener('click', () => window.unexpectedClick(), true));
  }
  if (process.env.TEST_NO_DETAILS) await context.addInitScript(() => {
    Object.defineProperty(HTMLTableElement.prototype, 'rows', {get(){throw Error('PRIVATE table read');}});
  });
  if (process.env.TEST_RENEW && options.headless && !proving) {
    // Only a stored answer proves that the page received its new login.
    await context.exposeBinding('stored',() => appendFileSync(process.env.TEST_RENEW,'stored\n'));
  }
  let overviews = 0;
  await context.route('**/*', route => {
    const url = route.request().url();
    if (process.env.TEST_DEFER && url.endsWith('/delayed.js')) {
      // Leave an unrelated deferred script pending until the context closes.
      return;
    }
    if (process.env.TEST_RENEW && url.endsWith('/renew')) {
      // The site replaces the saved login while the page is already usable.
      appendFileSync(process.env.TEST_RENEW+'-asked','asked');
      setTimeout(() => void route.fulfill({body:'new'}).catch(() => {}),600);
      return;
    }
    if (process.env.TEST_ASSETS && url.endsWith('/decorative.png')) {
      appendFileSync(join(home,'assets'),'loaded');
      return route.abort();
    }
    if (process.env.TEST_FONTS && url.endsWith('/reader.woff2')) {
      appendFileSync(process.env.TEST_FONTS,'font fetched');
      return route.abort();
    }
    if (process.env.TEST_FONTS && url.endsWith('/reader.css')) {
      return route.fulfill({contentType:'text/css',body:'@font-face{font-family:Reader;src:url(/reader.woff2)}body{font-family:Reader,sans-serif}'});
    }
    if (process.env.TEST_FONTS && url.endsWith('/reader.js')) return route.fulfill({contentType:'text/javascript',body:'void 0'});
    if (process.env.TEST_LIFETIME && existsSync(join(home,'expire'))) {
      return route.fulfill({status:401,body:'<main>Signed out</main>'});
    }
    if (!options.headless && url === loginURL && ['timeout','close','stray'].includes(process.env.TEST_GUIDED)) {
      return route.fulfill({contentType:'text/html',body:process.env.TEST_GUIDED === 'stray' ?
        '<script>setTimeout(()=>location.href="https://example.invalid/PRIVATE",400)</script>' : '<h1>Log in</h1>'});
    }
    if (process.env.TEST_GUIDED === 'stray' && url.startsWith('https://example.invalid/')) return route.fulfill({contentType:'text/html',body:'PRIVATE'});
    // A saved session that is not usable once the sign-in window has closed.
    if (process.env.TEST_UNSAVED && options.headless) return route.fulfill({status:401,body:'<main>Signed out</main>'});
    if (process.env.TEST_UNSTEADY && options.headless && !existsSync(process.env.TEST_UNSTEADY)) {
      appendFileSync(process.env.TEST_UNSTEADY,'failed');
      return route.abort();
    }
    // The app reloads itself through Login while it renews a saved session.
    if (process.env.TEST_BOUNCE && options.headless) {
      const page = body => route.fulfill({contentType:'text/html',body});
      if (url === loginURL) {
        appendFileSync(join(home,'bounces'),'login\n');
        return page('<h1>Log in</h1>'+(['stuck','expired-once'].includes(process.env.TEST_BOUNCE) ? '' : '<script>setTimeout(()=>location.replace("'+
          (process.env.TEST_BOUNCE === 'elsewhere' ? '/settings' : '/home?initial=false')+'"),300)</script>'));
      }
      if (new URL(url).pathname === '/home' && (++homes === 1 || process.env.TEST_BOUNCE === 'loop') &&
          !(process.env.TEST_BOUNCE === 'expired-once' && existsSync(join(home,'bounces')))) {
        return page('<script>location.replace("/login")</script>');
      }
    }
    if (['cards','overview','combined'].includes(process.env.TEST_PAGE)) {
      const home = '/home?initial=false';
      const path = new URL(url).pathname;
      const origin = new URL(loginURL).origin;
      if (!options.headless && !options.temporary && !review && url !== loginURL) return route.abort();
      if (options.temporary && url !== loginURL && ![home, '/trade', '/trade/transactions'].some(dest => url === origin + dest)) return route.abort();
      if (options.headless && ![home, '/trade', '/trade/transactions','/trade/cash-breakdown'].some(dest => url === origin + dest)) return route.abort();
      const views = {
        '/home': '<div><span>Overall balance</span><span>$51.00</span><span>Earnings</span><span>$1.00</span><span>Returns</span></div>' +
          '<button>Sarwa Trade Account Balance Earnings $51.00 2% $1.00</button>',
        '/trade': '<section aria-label="Your Holdings"><button>Total Cash: 1.00 USD</button>' +
          '<span>All Assets Equities Crypto Options Name Current Price Position Returns All 1D</span>' +
          '<button>XYZ 2 $25.00 $50.00 $1.00 (2%)</button></section>',
        '/trade/transactions': '<div><div>Time</div><div>Activity Type</div><div>Price</div><div>Amount</div><div>Total Cost/Credit</div></div>' +
          '<button><span>4/1/25 12:00</span><span>Buy XYZ</span><span>$25.00</span><span>2 shares</span><span>-$50.00</span></button>'
      };
      if (['inline','remount','split','duplicate','navigation','accessible'].includes(process.env.TEST_TICKET)) {
        views['/trade']=`<main><input type="text" aria-label="Search for stocks and crypto" placeholder="Search for an asset">
          <div id="results" hidden><button id="stock"><span>XYZ</span> Example Index ETF</button><button>XYZG Other ETF</button></div></main>
          <script>
          document.querySelector('input').oninput=()=>document.querySelector('#results').hidden=false;
          document.querySelector('#stock').onclick=()=>{
            history.pushState(null,'','/trade/asset/XYZ');
            document.querySelector('main').innerHTML='<h1>Example Index ETF</h1><h3>XYZ</h3><section><button>Buy</button><button>Sell</button>'+
              '<button>Buy In Dollars</button><input placeholder="0"><div><span>XYZ price</span><span>$100.00</span></div>'+
              '<div><span>Estimated number of shares</span><span id="estimate">0</span></div>'+
              '<div><span>Fee</span><button aria-label="Learn more about Fee"></button><span>$1.00</span></div>'+
              '<div><span>Buying Power</span><h2>$100.00</h2></div><button disabled id="buy">Buy XYZ</button><button>Trade Options</button></section>';
            document.querySelector('input').oninput=e=>{
              document.querySelector('#estimate').textContent=String(Number(e.target.value)/100);
              document.querySelector('#buy').disabled=false;
            };
          };
          </script>`;
        if (process.env.TEST_TICKET==='accessible') {
          views['/trade']=views['/trade'].replace('id="buy">Buy XYZ','aria-label="Buy XYZ" id="buy">')
            .replace('<span>Fee</span>','<span>Fee:</span>')
            .replace('Buying Power','Buying power')
            .replace('<span>XYZ price</span>','<span>XYZ Price</span>');
        }
        if (process.env.TEST_SHARES) {
          const kind=process.env.TEST_SHARES;
          const available=kind==='short'?'0.1':'5';
          views['/trade']=views['/trade'].replace('<button>Buy</button><button>Sell</button>',
            '<button role="tab" aria-selected="true">Buy</button><button role="tab" id="sell" aria-selected="false">Sell</button>')
            .replace('<button>Buy In Dollars</button>','<button aria-haspopup="menu" id="mode">Buy In Dollars</button>')
            .replace("document.querySelector('input').oninput=e=>",`
              const el=id=>document.getElementById(id);
              const switchSide=()=>{
                el('mode').textContent="Sell In Shares";
                el('buy').textContent="Sell XYZ";
                const state=el('sell').matches('[role=radio]')?'aria-checked':el('sell').hasAttribute('aria-pressed')?'aria-pressed':'aria-selected';
                document.querySelector('[role=tab],[role=radio],[aria-pressed]').setAttribute(state,"false");
                el('sell').setAttribute(state,"true");
                if (el('buy').ariaLabel) el('buy').ariaLabel="Sell XYZ";
                el('buy').previousElementSibling.innerHTML="<span>Shares available</span><span>${available}</span>";
              };
              el('sell').onclick=switchSide;
              el('mode').onclick=()=>{
                el('mode').insertAdjacentHTML('afterend','<button role="menuitem" id="shares">Buy In Shares</button>');
                el('shares').onclick=()=>{el('shares').remove();el('mode').textContent="Buy In Shares"};
              };
              el('buy').onclick=()=>{
                const side=el('buy').textContent.split(' ')[0].toLowerCase();
                document.querySelector('main').innerHTML='<h2>Order submitted</h2><div><span>Symbol</span><span>XYZ</span></div>'+
                  '<div><span>Order type</span><span>Market '+side+'</span></div><div><span>Quantity</span><span>0.2</span></div>'+
                  '<div><span>Order ID</span><span>shares-1</span></div><div><span>Status</span><span>Pending</span></div>';
              };
              document.querySelector('input').oninput=e=>`)
            .replace('Estimated number of shares','Estimated value')
            .replace('String(Number(e.target.value)/100)',()=>"'$'+(Number(e.target.value)*100).toFixed(2)");
          const plain='role="tab" id="sell" aria-selected="false"';
          if (kind==='subcent') views['/trade']=views['/trade'].replace('toFixed(2)','toFixed(3)');
          if (kind==='filled') views['/trade']=views['/trade']
            .replace('<span>Quantity</span><span>0.2</span>','<span>Quantity</span><span>0.200001234</span>')
            .replace('<span>Status</span><span>Pending</span>', '<span>Status</span><span>Filled</span></div><div><span>Filled quantity</span><span>0.200001234</span></div><div><span>Average fill price</span><span>$100.00</span>');
          if (kind==='plain') views['/trade']=views['/trade'].replace(plain,'id="sell"');
          if (kind==='ready-buy') views['/trade']=views['/trade'].replace('disabled id="buy"','id="buy"');
          if (kind==='detached') views['/trade']=views['/trade'].replace('<section><button role="tab"', '<button role="tab"')
            .replace('<button aria-haspopup="menu"', '<section><button aria-haspopup="menu"');
          if (kind==='absent') views['/trade']=views['/trade'].replace(plain,'id="sell" hidden');
          if (kind==='disabled') views['/trade']=views['/trade'].replace(plain,plain+' disabled');
          if (kind==='not-selected') views['/trade']=views['/trade'].replace(plain,'id="sell" role="tab" data-state="inactive"');
          const pair='<button role="tab" aria-selected="true">Buy</button><button '+plain+'>Sell</button>';
          if (kind==='radio' || kind==='pressed') {
            const radio=kind==='radio',attr=radio?'role="radio" aria-checked':'aria-pressed';
            views['/trade']=views['/trade'].replace(pair,'<div role="'+(radio?'radiogroup':'group')+'">'+
              '<button '+attr+'="true">Buy</button><button id="sell" '+attr+'="false">Sell</button></div>');
          }
          if (kind.endsWith('-pair')) {
            const active=kind==='state-pair'?'data-state="active"':'aria-selected="true"';
            const tab='<button role="tab" id="sell"'+(kind==='accessible-pair'?' aria-label="Sell">':' >Sell')+'</button>';
            const group='<div '+(kind==='unlabelled-pair'?'':'role="tablist"')+'><button role="tab" '+active+'>Buy</button>'+tab+'</div>';
            views['/trade']=views['/trade'].replace(pair,group);
            if (kind==='sibling-pair') views['/trade']=views['/trade'].replace(group,group+'<div>').replace('</section>','</div></section>');
            if (kind==='duplicate-pair') views['/trade']=views['/trade'].replace(group,group+group);
          }
          if (kind==='accessible-submit') views['/trade']=views['/trade'].replace('id="buy">Buy XYZ','id="buy" aria-label="Buy XYZ">');
          if (kind==='contradictory-mode') views['/trade']=views['/trade'].replace('id="mode"','id="mode" aria-label="Sell In Dollars"');
          if (kind==='contradictory-side') views['/trade']=views['/trade'].replace(plain,plain+' aria-label="Buy"');
          if (kind==='both-active') views['/trade']=views['/trade'].replace('aria-selected="false"','aria-selected="true"');
          if (kind==='both-inactive') views['/trade']=views['/trade'].replace('aria-selected="true"','aria-selected="false"');
          if (kind==='actionable') views['/trade']=views['/trade'].replace(plain,plain+' type="submit"');
          if (kind==='prefilled') views['/trade']=views['/trade'].replace('placeholder="0"','placeholder="0" value="1"');
          if (kind==='extra-input') views['/trade']=views['/trade'].replace(pair,pair+'<input type="text">');
          if (kind==='second-action') views['/trade']=views['/trade'].replace(pair,pair+'<button>Sell XYZ</button>');
          if (kind==='wrong-group') views['/trade']=views['/trade'].replace(pair,'<div role="radiogroup">'+pair+'</div>');
          if (kind==='mixed-toggle') views['/trade']=views['/trade'].replaceAll('aria-selected=','aria-pressed=');
        }
        if (process.env.TEST_INLINE) {
          const kind=process.env.TEST_INLINE;
          const terms='<div><span>Symbol</span><span>XYZ</span></div><div><span>Order type</span><span>Market buy</span></div>'+
            '<div><span>Dollar amount</span><span>$20.00</span></div>';
          const confirmation='<h1>Review order</h1>'+terms+'<div><span>Estimated value</span><span>$20.00</span></div>'+
            '<div><span>Fee</span><span>$1.00</span></div><div><span>Available cash</span><span>$100.00</span></div>'+
            '<button id="final">Confirm order</button>';
          let receipt='<h2>Order Submitted</h2>'+terms+'<div><span>Order ID</span><span>venue-inline</span></div>'+
            '<div><span>Order status</span><span>Pending</span></div>';
          if (kind==='filled') receipt=receipt.replace('>Pending<','>Filled<')+
            '<div><span>Filled quantity</span><span>0.200001234</span></div><div><span>Average fill price</span><span>$100.00</span></div>';
          // The page Sarwa showed on 30 December 2026 before a dollar purchase.
          const fee=kind==='purchase-fee' ? 3 : 1;
          const purchase='<div role="dialog"><button aria-label="Go Back"></button><div>Buy XYZ in $</div><h1>$20.00</h1>'+
            '<div>Please confirm your purchase</div><div>Order type</div><div>Market buy</div><div>Estimated price</div><div>$100.00</div>'+
            '<div>Estimated number of shares</div><div>0.20000</div><div>Buying power</div><div>$100.00</div><div>Fee</div><button aria-label="Learn more about Fee"></button><div>$'+fee+'.00</div>'+
            '<div>Total cost</div><div>$'+(20+fee+(kind==='purchase-total' ? 1 : 0))+'.00</div><button id="final">Place Order</button></div>';
          const body=kind.startsWith('purchase') ? purchase : ['confirm','changed'].includes(kind) ? confirmation : receipt;
          const screen=kind==='changed' ? body.replace('$1.00','$3.00') :
            kind==='lost' ? body.replace('venue-inline','') : kind==='wrong' ? body.replace('XYZ','OTHER') : body;
          const handler='document.querySelector("#buy").onclick=()=>{const root=document.querySelector("main");'+
            (kind.startsWith('purchase') ? 'history.pushState(null,"","/trade/asset/order/market/confirm?symbol=XYZ");' : '')+
            'root.innerHTML='+JSON.stringify(screen)+';const last=document.getElementById("final");'+
            'if(last) last.onclick=()=>root.innerHTML='+JSON.stringify(receipt)+';};';
          views['/trade']=views['/trade'].replace("document.querySelector('input').oninput=e=>",handler+"document.querySelector('input').oninput=e=>");
          if (kind==='short') views['/trade']=views['/trade'].replace('Power</span><h2>$100.00','Power</span><h2>$20.99');
          if (kind==='units') views['/trade']=views['/trade'].replace('value)/100','value)/10');
          if (kind==='currency') views['/trade']=views['/trade'].replace('>$1.00</span>','>$1.00 AED</span>');
        }
        if (['split','duplicate'].includes(process.env.TEST_TICKET)) {
          views['/trade']=views['/trade'].replace('XYZ price','<span>XYZ</span> price')
            .replace('Estimated number of shares','Estimated number <span>of shares</span>')
            .replace('<span>$1.00</span>','<span>$<span>1.00</span></span>')
            .replace('Buying Power','Buying <span>Power</span>');
          if (process.env.TEST_TICKET==='duplicate') views['/trade']=views['/trade'].replace('<span>Fee</span>','<span>Fee</span><span>$0.00</span><span>Fee</span>');
        }
        if (process.env.TEST_TICKET==='remount') views['/trade']+=`<script>
          document.querySelector('input').onfocus=function(){
            const active=document.createElement('input');
            active.setAttribute('aria-label','Search for stocks and crypto');
            active.oninput=()=>document.querySelector('#results').hidden=active.value!=='XYZ';
            this.replaceWith(active);
            active.focus();
          }
        </script>`;
      } else if (process.env.TEST_TICKET) {
        views['/trade']=orderPage;
        if (process.env.TEST_TICKET==='empty') views['/trade']=orderPage.replace(
          "show('Orders',button('open','Order details venue-123')+button('other','Order details venue-1234'));",
          "history.pushState(null,'','/trade/orders');show('No pending orders','<button role=\"tab\"><span>Pending Orders</span> Pending Orders</button><button role=\"tab\">Recurring Orders</button><div>Buy or sell to see your pending orders here</div>');return;");
        if (process.env.TEST_TICKET==='history') views['/trade']=orderPage.replace(
          "show('Orders',button('open','Order details venue-123')+button('other','Order details venue-1234'));",
          "history.pushState(null,'','/trade/orders');show('Past Orders','<button role=\"tab\">Pending Orders</button><button role=\"tab\">Past Orders</button><div id=\"open\"><span>Buy XYZ</span><span>Market Order</span><span>Filled</span><span>$100.00</span></div>');");
        if (process.env.TEST_TICKET==='duplicate-order') views['/trade']=orderPage.replaceAll('venue-1234','venue-123');
        if (process.env.TEST_TICKET==='lost') views['/trade']=orderPage.replaceAll("pair('Order ID','venue-123')","pair('Order ID','')");
        if (process.env.TEST_TICKET==='wrong') views['/trade']=orderPage.replaceAll("pair('Symbol','XYZ')","pair('Symbol','OTHER')");
      }
      const timing = process.env.TEST_TIMING;
      if (process.env.TEST_RETURNS) {
        const tab=(name,on)=>'<div role="tab" aria-selected="'+on+'">'+name+'</div>', all=process.env.TEST_RETURNS==='all';
        views['/trade']=views['/trade'].replace(' All 1D</span>','</span>'+tab('All',all)+tab('1D',!all));
      }
      if (timing?.startsWith('summary-')) {
        const fields={'summary-return':'$2.00 (4.00%)','summary-loss':'-4% (-$2.00)',
          'summary-conflict':'$4.00 (8.00%)','summary-only-percent':'4.00%','summary-other':'$2.00 (4.00%)'};
        const cash=timing==='summary-loss'?'1.00':'2.00';
        const tile='<div><div><h4>Account balance</h4></div><canvas></canvas>'+
          '<span>Total return</span><span>'+fields[timing]+'</span><span>Daily return</span><span>+$1.00</span>'+
          '<span>Net deposits</span><span>'+(timing==='summary-other'?'$51.00':'$50.00')+'</span></div>';
        views['/trade']=tile+views['/trade'].replace('1.00 USD',cash+' USD');
      }
      if (process.env.TEST_TICKET==='empty') {
        views['/trade']='<section><h2>Account balance</h2><button>1D</button><span>$51.00</span></section>'+views['/trade'];
      }
      if (process.env.TEST_INLINE_MCP) views['/trade']+=
        '<section aria-label="Your Holdings"><button>Total Cash: '+(timing==='summary-return'?'2.00':'1.00')+' USD</button>'+
        '<span>All Assets Equities Crypto Options Name Current Price Position Returns All 1D</span>'+
        '<button>XYZ 2 $25.00 $50.00 $1.00 (2%)</button></section>';
      views['/trade/cash-breakdown']='<main><h2>Cash Breakdown</h2><div>Total Cash</div><h2>$1.00</h2><div>Cash Balances</div>'+
        '<div>Total deposits</div><div>$80.00</div><div>Cash available to withdraw</div><div>$0.50</div>'+
        '<div>Equities buying power</div><div>$0.75</div><div>Funds held against orders</div><div>$0.25</div>'+
        '<div>Crypto buying power</div><div>$0.33</div></main>';
      if (process.env.TEST_CASH_SPA) {
        if (process.env.TEST_CASH_SPA==='spaced') {
          views['/trade']=views['/trade'].replace('Total Cash: 1.00 USD','Total Cash <span>:</span> $ <span>1.00</span> USD');
        }
        views['/trade/cash-breakdown']=views['/trade/cash-breakdown'].replace('Equities buying power','Equities <span>buying power</span>')
          .replace('Cash available to withdraw','Cash available <span>to withdraw</span>');
        views['/trade']+='<script>document.querySelector("button").onclick=()=>{history.pushState(null,"","/trade/cash-breakdown");document.body.innerHTML='+
          JSON.stringify(views['/trade/cash-breakdown'])+'}</script>';
        views['/trade/cash-breakdown']='<h2>Cash Breakdown</h2>';
      }
      if (path === '/home') overviews++;
      if (['paired','conflict','ambiguous','moving','moving-again'].includes(timing)) {
        if (timing.startsWith('moving') && overviews>1) views['/home']=views['/home'].replaceAll('$51.00','$53.00');
        const cash=overviews>1 && timing==='moving' ? '3.00' : '2.00';
        views['/trade']=views['/trade'].replace('1.00 USD',cash+' USD');
        if (process.env.TEST_CASH_SPA==='vary') {
          views['/trade']=views['/trade'].replace('<h2>$1.00</h2>','<h2>$'+cash+'</h2>')
            .replace('$0.75',overviews>1?'$2.75':'$1.75');
        }
        if (!timing.startsWith('moving')) {
          const total='<div><span>Portfolio value</span><h2>'+(timing==='conflict'?'$49.00':'$52.00')+'</h2></div>';
          views['/trade']='<div hidden>'+total+'</div>'+total.repeat(timing==='ambiguous'?2:1)+views['/trade'];
        }
      }
      if (timing === 'late') {
        views['/trade'] = views['/trade'].replace('1.00 USD','2.00 USD') +
          '<script>setTimeout(()=>document.querySelector("button").textContent="Total Cash: 1.00 USD",140)</script>';
      }
      if (['updated','mismatch','changed'].includes(timing)) {
        views['/trade'] = views['/trade'].replace('1.00 USD','2.00 USD');
        if (overviews > 1 && timing === 'updated') views['/home'] = views['/home'].replaceAll('$51.00','$52.00');
        if (overviews > 1 && timing === 'changed') views['/home'] = views['/home'].replace('Sarwa Trade','Sarwa Save');
      }
      if (process.env.TEST_PAGE === 'overview') {
        views['/home'] = views['/home'].replace('$51.00', process.env.TEST_MISMATCH ? '$62.00' : '$61.00') +
          '<button onclick="location.reload()"><h3>PRIVATE</h3> Risk 3/7 Account Balance Earnings $10.00 0% $0.00</button>';
      }
      if (process.env.TEST_TRADE_HISTORY) views['/trade/transactions'] = tradeHistory();
      if (process.env.TEST_TRADE_MISSING === 'always' || (process.env.TEST_TRADE_MISSING === 'once' && overviews < 2)) {
        views['/trade/transactions'] = '<main>PRIVATE</main>';
      }
      if (process.env.TEST_PAGE === 'combined') {
        views['/home'] = (process.env.TEST_INVEST_HISTORY ? investHistory({fills:process.env.TEST_INVEST_HISTORY === 'fills'}) : investHome).replace('$250.00','$301.00').replace('$25.00','$26.00') +
          '<button>Sarwa Trade Account Balance Earnings $51.00 2% $1.00</button>';
        const unread={holdings:'<div>US Bonds',activity:'Dividends received'}[process.env.TEST_INVEST_UNREAD];
        if (unread) views['/home'] = views['/home'].replace(unread,unread==='Dividends received'?'PRIVATE':'<div>PRIVATE');
      }
      if (process.env.TEST_TRADE_NAV==='mixed') {
        // Invest panels unmount the navigation. Only Home can enter Trade
        // without reloading this synthetic app.
        const menu='<nav><button id="go-home">Home</button><button id="go-history">Transactions</button></nav>';
        const cashReturn=process.env.TEST_CASH_RETURN;
        const openCash=cashReturn ?
          (cashReturn==='intervening'?'history.pushState(null,"","/trade/other");':'')+
          'history.pushState(null,"","/trade/cash-breakdown");document.body.innerHTML='+JSON.stringify(views['/trade/cash-breakdown'])+';' :
          'showTrade("/trade/cash-breakdown",'+JSON.stringify(views['/trade/cash-breakdown'])+');';
        views['/home']+='<nav><button id="go-trade">Trade</button></nav><script>'+
          'const homeMarkup=document.body.innerHTML;'+
          'function showTrade(path,content){if(path)history.pushState(null,"",path);document.body.innerHTML=content+'+JSON.stringify(menu)+';'+
          'document.getElementById("go-home").onclick=()=>{history.pushState(null,"","/home");document.body.innerHTML='+
          (process.env.TEST_CHANGED_MENU?'homeMarkup.replace("Sarwa Trade","Sarwa Save")':'homeMarkup')+'};'+
          'document.getElementById("go-history").onclick=()=>showTrade("/trade/transactions",'+JSON.stringify(views['/trade/transactions'])+');}'+
          'addEventListener("popstate",()=>{'+(cashReturn==='redirect'?'history.replaceState(null,"","/trade/other");':'')+
          (cashReturn==='replace'?'history.replaceState(null,"","/trade");':'')+
          'if(location.pathname==="/trade")setTimeout(()=>showTrade(null,'+JSON.stringify(views['/trade'])+'),120);});'+
          'document.getElementById("go-trade").onclick=()=>{showTrade("/trade",'+JSON.stringify(views['/trade'])+');'+
          'document.querySelector("section button").onclick=()=>{'+openCash+'}}</script>';
      }
      if (['nested','grouped','hidden-peer'].includes(process.env.TEST_TRADE_NAV)) {
        const peer=process.env.TEST_TRADE_NAV==='hidden-peer' ? ' hidden' : '';
        const menu=process.env.TEST_TRADE_NAV==='nested' ? '<div role="tablist"><button role="tab" id="history">Transactions</button></div>' :
          '<div><div><button'+peer+'>Orders</button></div><div><button id="history">Transactions</button></div></div>';
        const dashboard=views['/trade']+menu;
        views['/home']+='<div><div><button>Home</button></div><div><button id="trade">Trade</button></div></div><script>'+
          'document.querySelector("#trade").onclick=()=>{history.pushState(null,"","/trade");document.body.innerHTML='+
          JSON.stringify(dashboard)+';document.querySelector("#history").onclick=()=>{history.pushState(null,"","/trade/transactions");document.body.innerHTML='+
          JSON.stringify(views['/trade/transactions'])+'}}</script>';
      } else if (process.env.TEST_TICKET==='navigation' || ['1','menu'].includes(process.env.TEST_TRADE_NAV)) {
        const trade=views['/trade'];
        views['/home']+='<nav><button id="trade">Trade</button></nav><script>'+
          'document.querySelector("#trade").onclick=()=>{history.pushState(null,"","/trade");'+
          'document.body.innerHTML='+JSON.stringify(trade.split('<script>')[0])+';'+
          (trade.split('<script>')[1]?.split('</script>')[0] ?? '')+
          '}</script>';
        if (process.env.TEST_TRADE_NAV==='menu') {
          views['/home']=views['/home'].replace('<nav><button id="trade">Trade</button></nav>',
            '<div><div role="button">Home</div><div role="button" id="trade">Trade</div></div>');
        }
        views['/trade']='<div role="alert">Trade cannot be opened from a bookmark</div>';
      }
      if (process.env.TEST_TRADE_NAV==='decoy') {
        views['/home']+='<form><nav><button>Home</button><button>Trade</button></nav></form>';
        views['/trade']+='<form><button role="tab">Transactions</button></form>';
      }
      if (process.env.TEST_TRADE_NAV==='return') {
        const next=views['/home'].replaceAll('$51.00','$52.00');
        const trade=views['/trade'].replace('1.00 USD','2.00 USD');
        views['/home']+='<nav><button id="trade">Trade</button></nav><script>'+
          'document.querySelector("#trade").onclick=()=>{history.pushState(null,"","/trade");document.body.innerHTML='+
          JSON.stringify('<nav><button id="home">Home</button><button>Trade</button></nav>'+trade)+';'+
          'document.querySelector("#home").onclick=()=>{history.pushState(null,"","/home");document.body.innerHTML='+
          JSON.stringify(next)+'}}</script>';
      }
      if (process.env.TEST_TRADE_NAV==='remember') {
        // Trade reopens its last section until the whole app is reloaded.
        const menu='<nav><button>Home</button><button>Trade</button><button>Transactions</button></nav>';
        const pages={
          Home:['/home',views['/home'].replaceAll('$51.00','$53.00')+'<nav><button>Home</button><button>Trade</button></nav>'],
          Trade:['/trade',menu+views['/trade']],Transactions:['/trade/transactions',menu+views['/trade/transactions']]
        };
        views['/home']+='<nav><button>Home</button><button>Trade</button></nav><script>'+
          'const pages='+JSON.stringify(pages)+';let last="Trade";document.addEventListener("click",event=>{'+
          'const name=event.target.innerText;if(!pages[name])return;if(name==="Transactions")last=name;'+
          'const [path,content]=pages[name==="Trade"?last:name];history.pushState(null,"",path);document.body.innerHTML=content;});</script>';
      }
      if (process.env.TEST_CHART) views['/trade']+='<script>'+drawChart+(process.env.TEST_CHART==='price' ?
        'document.querySelector("#stock").addEventListener("click",()=>drawChart({kind:"price",points:12}));' :
        'drawChart({kind:"portfolio",points:12});')+'</script>';
      if (process.env.TEST_ASSETS && options.headless) {
        for (const key of ['/home','/trade']) views[key]+='<img src="/decorative.png">';
      }
      if (process.env.TEST_FONTS && options.headless) {
        views['/home']='<link rel="stylesheet" href="/reader.css"><script src="/reader.js"></script>'+views['/home'];
      }
      if (process.env.TEST_DEFER && options.headless) {
        views['/home']+='<script defer src="/delayed.js"></script>';
        if (process.env.TEST_DEFER==='all') {
          views['/trade']+='<script defer src="/delayed.js"></script>';
          views['/trade/transactions']+='<script defer src="/delayed.js"></script>';
        }
      }
      if (process.env.TEST_RENEW && options.headless && !proving) views['/home']+=
        '<script>fetch("/renew").then(r=>r.text()).then(text=>{localStorage.login=text;window.stored()})</script>';
      views['/login'] = views['/home'] + '<script>history.replaceState(null,"","/home?initial=false")</script>';
      return route.fulfill({ contentType:'text/html', body:views[path],status:Number(process.env.TEST_STATUS ?? 200) });
    }
    if (url !== (options.headless ? address : loginURL)) return route.abort();
    let body = dashboard(process.env.TEST_AMOUNT);
    if (process.env.TEST_PAGE === 'cash') body = body.replace('</dl>',
      '<dt>Cash</dt><dd>USD 30.00</dd><dt>Unsettled funds</dt><dd>USD 8.00</dd>' +
      '<dt>Buying power</dt><dd>USD 12.00</dd><dt>Available to withdraw</dt><dd>USD 10.00</dd></dl>');
    if (process.env.TEST_PAGE === 'language') body = body.replace('<html>','<html lang="ar">');
    if (process.env.TEST_PAGE === 'mixed') {
      body = body.replace(/<tr><td>Dividend.*?<\/tr>/, row => row + row + row.replace('Dividend','PRIVATE'));
    }
    if (url === loginURL) body += '<script>history.replaceState(null,"","/dashboard")</script>';
    if (process.env.TEST_PAGE === 'expired') body = '<h2>Session expired</h2><input type=password>';
    if (process.env.TEST_PAGE === 'changed') body = section(account('Trade', 'PRIVATE-A', 'USD 9.99')) +
      (url === loginURL ? '<script>history.replaceState(null,"","/dashboard")</script>' : '');
    if (process.env.TEST_PAGE === 'redirect') body = '<script>location.href="https://example.invalid/PRIVATE"</script>';
    if (process.env.TEST_PAGE === 'popup') body = '<script>window.open("https://example.invalid/PRIVATE")</script>' + body;
    if (process.env.TEST_PAGE === 'reload') body = '<script>if (!window.name) {window.name="once"; location.reload()}</script>' + body;
    return route.fulfill({ contentType: 'text/html', body, status: Number(process.env.TEST_STATUS ?? 200) });
  });
  return context;
}

if (['login','verify','review','trade'].includes(process.argv[2])) {
  process.stdin.isTTY = true;
  process.stderr.isTTY = true;
}
