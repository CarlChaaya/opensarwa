// Modelled on the ticket Sarwa showed on 29 December 2026. Synthetic figures.
import assert from 'node:assert/strict';
import { after,before,test } from 'node:test';
import { chromium } from 'playwright';
import { reviewTicket } from '../src/ticket.js';
import { tradeOperations } from '../src/execution.js';
import { table } from '../src/table.js';

let browser,page;
before(async()=>{
  browser=await chromium.launch();
  page=await browser.newPage({offline:true,serviceWorkers:'block'});
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<main></main>'}));
});
after(async()=>browser?.close());

const row=(symbol,name,watch=symbol)=>`<div><button type="button" class="row"><div>${symbol}</div><div>${name}</div></button>`+
  `<button aria-label="Add ${watch} to a watchlist"><svg width="9" height="9"></svg></button></div>`;
async function site({rows=row('AAPL','Apple Inc.'),expires='Market close',extended='',format=false,menu='',receipt='',late=false,help}={}) {
  await page.goto('https://www.sarwa.co/trade');
  await page.evaluate(({rows,expires,extended,format,menu,receipt,late,help})=>{
    const main=document.querySelector('main');
    main.innerHTML='<input placeholder="Search for stocks and crypto" aria-label="Search for an asset">'+
      '<button aria-label="AAPL">AAPL 3 $50.00 $150.00 $1.00 (1%)</button>';
    window.placed=0;
    main.querySelector('input').oninput=()=>{
      document.body.insertAdjacentHTML('beforeend','<div role="dialog">'+rows+'</div>');
      for (const button of document.querySelectorAll('[role=dialog] .row')) button.onclick=()=>{
        document.querySelector('[role=dialog]').remove();
        history.pushState(null,'','/trade/asset/'+button.firstElementChild.textContent);
        open(button.firstElementChild.textContent);
      };
    };
    function open(symbol) {
      let side='Buy',mode='Dollars';
      main.innerHTML='<h1>Name</h1><h3>'+symbol+'</h3><div>Your Holdings 3 Shares 3 Average Price $40.00</div>'+
        '<div role="radiogroup"><div role="radio" aria-checked="true">1D</div><div role="radio" aria-checked="false">1W</div></div><section></section>';
      const panel=main.querySelector('section'),$=css=>panel.querySelector(css);
      function draw() {
        const limit=mode==='Limit';
        panel.innerHTML='<div><button style="width:99px" aria-selected="'+(side==='Buy')+'">Buy</button><button style="width:99px" aria-selected="'+(side==='Sell')+'">Sell</button></div>'+
          '<button id="mode"><svg width="9" height="9"></svg>'+(limit?'Limit '+side+' Order':side+' In '+mode)+'</button>'+
          (limit ? '<input id="price" placeholder="Limit price" aria-label="Limit price"><button><div>Expires</div><div>'+expires+'</div></button>'+
            '<div>Extended hours</div><button aria-label="Learn more about Extended hours"></button><input type="checkbox" role="switch" '+extended+'>' : '<div>Market Closed</div>')+
          '<input id="size" placeholder="0"><div>'+symbol+' price</div><div>$50.00</div>'+
          '<div>'+(mode==='Dollars'?'Estimated number of shares':'Estimated traded value')+'</div><div id="estimate">'+(mode==='Dollars'?'0':'-')+'</div>'+
          '<div>Fee</div><button aria-label="Learn more about Fee"></button><div id="fee">$0.00</div>'+
          (side==='Buy'?'<div>Buying power</div><h2>$500.00</h2>':'<div>Positions</div><div>3 shares</div>')+
          '<button id="go" disabled aria-disabled="true">'+side+' '+symbol+'</button>';
        const [buy,sell]=panel.querySelectorAll('button');
        buy.onclick=()=>{side='Buy';mode='Dollars';draw();};
        sell.onclick=()=>{side='Sell';mode='Dollars';draw();};
        $('#mode').onclick=()=>late ? setTimeout(menuOpen,400) : menuOpen();
        function menuOpen() {
          const s=side.toLowerCase(), opts=[[side+' In Shares',side+' '+symbol+' in shares at the best available price.'],
            [side+' In Dollars',side+' '+symbol+' in $ at the best available price starting at $1'],
            ['Limit '+side+' Order',side+' '+symbol+' at a '+(side==='Buy'?'maximum price or lower.':'minimum price or higher.')],
            ['Stop '+side+' Order','If '+symbol+' moves to a fixed stop price, trigger a market '+s+'.'],
            ['Stop Limit '+side+' Order','If '+symbol+' moves to a fixed stop price, trigger a limit '+s+'.']];
          panel.insertAdjacentHTML('beforeend','<div role="radiogroup">'+opts.map(([a,b],i)=>
            '<div role="radio" aria-checked="'+(i===1)+'"><div>'+a+'</div><div>'+b+'</div>'+
              (/^(Limit|Stop)/.test(a)?'<button aria-label="'+(help ?? 'Learn more about ')+a.toLowerCase()+'"></button>':'')+'</div>').join('')+menu+'</div>');
          for (const option of panel.querySelectorAll('[role=radio]')) option.onclick=()=>{
            const text=option.firstElementChild.textContent;
            mode=/^Limit/.test(text)?'Limit':/Shares/.test(text)?'Shares':'Dollars';
            if (/^Stop/.test(text)) window.placed=-1;
            draw();
          };
        }
        const update=()=>{
          const size=Number($('#size').value.replaceAll(',','')),price=limit?Number($('#price').value.replaceAll(',','')):50;
          if (!size || !price) return;
          const usd=n=>'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
          $('#estimate').textContent=mode==='Dollars'?String(size/50):usd(size*price);
          $('#fee').textContent='$1.00';
          $('#go').disabled=false;$('#go').removeAttribute('aria-disabled');
        };
        $('#size').oninput=update;
        if (limit) $('#price').oninput=e=>{
          if (format) e.target.value=Number(e.target.value.replaceAll(',','')).toLocaleString('en-US',{minimumFractionDigits:2});
          update();
        };
        $('#go').onclick=()=>{window.placed++;if (receipt) main.innerHTML=receipt;};
      }
      draw();
    }
  },{rows,expires,extended,format,menu,receipt,late,help});
}
// Shorten the wait for controls that must never appear.
const quick={evaluate:(...args)=>page.evaluate(...args),url:()=>page.url(),
  waitForFunction:(fn,args,opts)=>page.waitForFunction(fn,args,{...opts,timeout:1500})};
const placed=()=>page.evaluate(()=>window.placed);
const limit={account:'0123456789abcdef',symbol:'AAPL',side:'buy',type:'limit',qty:'2',limit_price:'40.00'};

test('ordinary company shares are found by exact ticker in Sarwa search',async()=>{
  const quote={symbol:'AAPL',side:'buy',type:'market',quote:true};
  await site({rows:row('AAPU','Direxion Daily AAPL Bull 2X ETF')+row('AAPL','Apple Inc.')});
  assert.equal((await reviewTicket(page,quote,true)).price.amount,'50.00');
  assert.equal(new URL(page.url()).pathname,'/trade/asset/AAPL');
  for (const rows of [row('AAPLW','Apple Inc.'),row('AAPL','Apple Inc.','OTHER'),row('AAPL','Apple Inc. Warrant'),
    row('AAPL','Apple Inc.')+row('AAPL','Apple Inc.')]) {
    await site({rows});
    await assert.rejects(reviewTicket(quick,quote,true),{message:'trade_asset_unverified'});
  }
});

test('a crypto pair is never treated as a stock',async()=>{
  await site({rows:row('BTCUSD','Bitcoin')});
  await assert.rejects(reviewTicket(quick,{symbol:'BTCUSD',side:'buy',type:'market',quote:true},true),{message:'trade_asset_unverified'});
});

test('limit previews on both sides use the limit, the fee and the funds shown on the ticket',async()=>{
  await site();
  const {review}=await reviewTicket(page,limit,true);
  assert.equal(review.estimated_value.amount,'80.00');
  assert.equal(review.price.amount,'50.00');
  assert.equal(review.fee.amount,'1.00');
  assert.equal(review.checks,'passed');
  const data={...review,source:'sarwa_trade',order:limit,estimated_total:{amount:'81.00',currency:'USD'},submitted:false};
  assert.ok(tradeOperations()[0].output.safeParse({schema_version:1,status:'ok',data,error:null}).success);
  assert.match(table(data),/Limit price +40\.00/);
  await site();
  const sale=await reviewTicket(page,{...limit,side:'sell',qty:'1.5',limit_price:'60.00'},true);
  assert.equal(sale.review.estimated_value.amount,'90.00');
  assert.equal(sale.review.position_qty,'3');
  await site();
  assert.equal((await reviewTicket(page,{...limit,side:'sell',qty:'4'},true)).review.checks,'insufficient_shares');
  await site();
  assert.equal((await reviewTicket(page,{...limit,qty:'20'},true)).review.checks,'insufficient_buying_power');
  assert.equal(await placed(),0);
});

test('chart ranges on the page are not mistaken for an order type menu that is still opening',async()=>{
  await site({late:true});
  assert.equal((await reviewTicket(page,limit,true)).review.estimated_value.amount,'80.00');
});

test('a price the site reformats is still the same price',async()=>{
  await site({format:true});
  const {review}=await reviewTicket(page,{...limit,qty:'0.25',limit_price:'1234.50'},true);
  assert.equal(review.estimated_value.amount,'308.63');
});

test('extended hours, a longer expiry or a second limit option stop the order',async()=>{
  for (const changes of [{help:'Buy with '},{extended:'checked'},{expires:'Good till cancelled'},
    {menu:'<div role="radio" aria-checked="false"><div>Limit Buy Order</div><div>Buy AAPL at a maximum price or lower.</div></div>'}]) {
    await site(changes);
    await assert.rejects(reviewTicket(quick,limit),{message:'order_unverified'});
    assert.equal(await placed(),0);
  }
});

test('a changed limit, expiry or hours setting before submission is never sent',async()=>{
  for (const change of [()=>{document.querySelector('#price').value='400.00';},
    ()=>{document.querySelector('[role=switch]').checked=true;},
    ()=>{document.querySelector('#price').nextElementSibling.lastElementChild.textContent='90 days';}]) {
    await site();
    const ticket=await reviewTicket(page,limit);
    await page.evaluate(change);
    await assert.rejects(ticket.submit(),{message:'order_changed'});
    assert.equal(await placed(),0);
  }
});

test('a limit order is sent once and its receipt must repeat the same terms',async()=>{
  const line=(a,b)=>'<div><span>'+a+'</span><span>'+b+'</span></div>';
  const receipt=price=>'<h2>Order submitted</h2>'+line('Symbol','AAPL')+line('Order type','Limit buy')+line('Quantity','2')+
    line('Limit price',price)+line('Order ID','limit-1')+line('Status','Pending');
  await site({receipt:receipt('$40.00')});
  const ticket=await reviewTicket(page,limit);
  assert.deepEqual(await ticket.submit(),{order_id:'limit-1',status:'pending'});
  assert.equal(await placed(),1);
  await assert.rejects(ticket.submit(),{message:'order_changed'});
  await site({receipt:receipt('$41.00')});
  await assert.rejects((await reviewTicket(page,limit)).submit(),{message:'order_uncertain'});
  assert.equal(await placed(),1);
});
