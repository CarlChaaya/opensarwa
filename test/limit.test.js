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
async function site({rows=row('AAPL','Apple Inc.'),expires='Market close',extended='',format=false,menu='',receipt='',late=false,help,fee=true}={}) {
  await page.goto('https://www.sarwa.co/trade');
  await page.evaluate(({rows,expires,extended,format,menu,receipt,late,help,fee})=>{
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
      // A crypto ticket has units, no fee line and one fixed expiry.
      const coin=/^[A-Z]{2,}USD$/.test(symbol),unit=coin?'units':'shares',Unit=coin?'Units':'Shares';
      if (coin) expires='90 days';
      let side='Buy',mode='Dollars',by='Price - $';
      main.innerHTML='<h1>Name</h1><h3>'+(coin?symbol.slice(0,-3):symbol)+'</h3><div>Your Holdings 3 Shares 3 Average Price $40.00</div>'+
        '<div role="radiogroup"><div role="radio" aria-checked="true">1D</div><div role="radio" aria-checked="false">1W</div></div><section></section>';
      const panel=main.querySelector('section'),$=css=>panel.querySelector(css);
      function draw() {
        const limit=/^(Limit|Stop|Trailing)/.test(mode), trailing=/^Trailing/.test(mode), priced=mode==='Limit'||mode==='Stop Limit';
        panel.innerHTML='<div><button style="width:99px" aria-selected="'+(side==='Buy')+'">Buy</button><button style="width:99px" aria-selected="'+(side==='Sell')+'">Sell</button></div>'+
          '<button id="mode"><svg width="9" height="9"></svg>'+(limit?mode+' '+side+' Order':side+' In '+mode)+'</button>'+
          (trailing ? '<button id="by"><div>Trail by</div><div>'+by+'</div></button><input id="trail" aria-label="Trail price">' : '')+
          (/^Stop/.test(mode) ? '<input id="stop" aria-label="Stop price">' : '')+
          (priced ? '<input id="price" placeholder="Limit price" aria-label="Limit price">' : '')+
          (limit ? '<button id="expiry" '+(coin?'disabled':'')+'><div>Expires</div><div>'+expires+'</div></button>'+
            (!coin && ['Limit','Stop'].includes(mode) ? '<div>Extended hours</div><button aria-label="Learn more about Extended hours"></button><input type="checkbox" role="switch" '+extended+'>' : '') : coin ? '' : '<div>Market Closed</div>')+
          '<input id="size" placeholder="0"><div>'+(coin?symbol.slice(0,-3):symbol)+' price</div><div>$50.00</div>'+
          '<div>'+(mode==='Dollars'?'Estimated number of '+unit:trailing?'Initial stop price':'Estimated traded value')+'</div><div id="estimate">'+(mode==='Dollars'?'0':'-')+'</div>'+
          (coin && fee!=='shown' ? '<i id="fee" hidden></i>' : '<div>Fee</div><button aria-label="Learn more about Fee"></button><div id="fee">$0.00</div>')+
          (side==='Buy'?'<div>Buying power</div><h2>$500.00</h2>':'<div>Positions</div><div>3 '+unit+'</div>')+
          '<button id="go" disabled aria-disabled="true">'+side+' '+symbol+'</button>';
        const [buy,sell]=panel.querySelectorAll('button');
        buy.onclick=()=>{side='Buy';mode='Dollars';draw();};
        sell.onclick=()=>{side='Sell';mode='Dollars';draw();};
        const choose=(id,names,pick)=>{if ($(id)) $(id).onclick=()=>{
          panel.insertAdjacentHTML('beforeend','<div role="radiogroup">'+names.map((name,i)=>'<div role="radio" aria-checked="'+!i+'">'+name+'</div>').join('')+'</div>');
          for (const option of panel.querySelectorAll('[role=radio]')) option.onclick=()=>{pick(option.textContent);draw();};
        };};
        choose('#expiry',['Until next market close','Until I cancel (90 days)'],text=>{expires=/90/.test(text)?'90 days':'Market close';});
        choose('#by',['Price - $','Percentage - %'],text=>{by=text;});
        $('#mode').onclick=()=>late ? setTimeout(menuOpen,400) : menuOpen();
        function menuOpen() {
          const s=side.toLowerCase(), opts=[[side+' In '+Unit,side+' '+symbol+' in '+unit+' at the best available price.'],
            [side+' In Dollars',side+' '+symbol+' in $ at the best available price starting at $1'],
            ['Limit '+side+' Order',side+' '+symbol+' at a '+(side==='Buy'?'maximum price or lower.':'minimum price or higher.')],
            ['Stop '+side+' Order','If '+symbol+(side==='Buy'?' rises':' falls')+' to a fixed stop price, trigger a market '+s+'.'],
            ['Stop Limit '+side+' Order','If '+symbol+(side==='Buy'?' rises':' falls')+' to a fixed stop price, trigger a limit '+s+'.'],
            ['Trailing Stop '+side+' Order',side+'s at market price if it '+(side==='Buy'?'rises':'drops')+' by your trail amount.']].slice(0,coin?3:6);
          panel.insertAdjacentHTML('beforeend','<div role="radiogroup">'+opts.map(([a,b],i)=>
            '<div role="radio" aria-checked="'+(i===1)+'"><div>'+a+'</div><div>'+b+'</div>'+
              (/^(Limit|Stop|Trailing)/.test(a)?'<button aria-label="'+(help ?? 'Learn more about ')+a.toLowerCase()+'"></button>':'')+'</div>').join('')+menu+'</div>');
          for (const option of panel.querySelectorAll('[role=radio]')) option.onclick=()=>{
            const text=option.firstElementChild.textContent;
            mode=/Shares|Units/.test(text)?Unit:/Dollars/.test(text)?'Dollars':text.replace(/ (Buy|Sell) Order$/,'');
            draw();
          };
        }
        const update=()=>{
          const size=Number($('#size').value.replaceAll(',','')),number=id=>Number($(id).value.replaceAll(',','')),
            price=trailing?(number('#trail') && 50+(side==='Buy'?1:-1)*(by[0]==='P' && /%/.test(by)?.5:1)*number('#trail')):mode==='Limit'?number('#price'):limit?number('#stop') && (!priced || number('#price')) && number('#stop'):50;
          if (!size || !price) return;
          const usd=n=>'$'+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
          $('#estimate').textContent=mode==='Dollars'?String(size/50):trailing?usd(price):usd(size*price);
          $('#fee').textContent='$1.00';
          $('#go').disabled=false;$('#go').removeAttribute('aria-disabled');
        };
        $('#size').oninput=update;
        for (const id of ['#stop','#trail']) if ($(id)) $(id).oninput=update;
        if (priced) $('#price').oninput=e=>{
          if (format) e.target.value=Number(e.target.value.replaceAll(',','')).toLocaleString('en-US',{minimumFractionDigits:2});
          update();
        };
        $('#go').onclick=()=>{window.placed++;if (receipt) main.innerHTML=receipt;};
      }
      draw();
    }
  },{rows,expires,extended,format,menu,receipt,late,help,fee});
}
// Shorten the wait for controls that must never appear.
const quick={evaluate:(...args)=>page.evaluate(...args),url:()=>page.url(),
  waitForFunction:(fn,args,opts)=>page.waitForFunction(fn,args,{...opts,timeout:1500})};
const placed=()=>page.evaluate(()=>window.placed);
const stop={account:'0123456789abcdef',symbol:'AAPL',side:'buy',type:'stop',qty:'2',stop_price:'60.00'};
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

test('crypto is quoted and previewed in dollars or units without inventing a fee',async()=>{
  const coin={account:'0123456789abcdef',symbol:'BTCUSD',side:'buy',type:'market'};
  const rows=row('BTCUSDT','Tether pair')+row('BTCUSD','Bitcoin');
  const check=async order=>{ await site({rows}); return (await reviewTicket(page,order,true)).review; };
  await site({rows});
  assert.equal((await reviewTicket(page,{...coin,quote:true},true)).price.amount,'50.00');
  const dollars=await check({...coin,notional:'20'});
  assert.equal(dollars.estimated_shares,'0.4');
  assert.equal(dollars.fee,undefined);
  const units=await check({...coin,qty:'0.5'});
  assert.equal(units.estimated_value.amount,'25.00');
  assert.equal((await check({...coin,qty:'11'})).checks,'insufficient_buying_power');
  const limited={...coin,type:'limit',qty:'2',limit_price:'40.00'};
  assert.equal((await check(limited)).estimated_value.amount,'80.00');
  const sale=await check({...coin,side:'sell',qty:'1.5'});
  assert.equal(sale.position_qty,'3');
  assert.equal((await check({...coin,side:'sell',qty:'4'})).checks,'insufficient_shares');
  // A fee that does appear is used.
  await site({rows,fee:'shown'});
  assert.equal((await reviewTicket(page,{...coin,qty:'1'},true)).review.fee.amount,'1.00');
  assert.equal(await placed(),0);
  const op=tradeOperations()[0];
  const data={...units,source:'sarwa_trade',order:{...coin,qty:'0.5'},estimated_total:units.estimated_value,submitted:false};
  assert.ok(op.output.safeParse({schema_version:1,status:'ok',data,error:null}).success);
  assert.match(table(data),/Fee  Not shown by Sarwa\nEstimated total  /);
  assert.match(table({...data,estimated_shares:'0.5'}),/Estimated units  0\.5/);
  // A stock without a fee line stays refused.
  assert.ok(op.params.safeParse(limited).success);
  for (const other of [{type:'stop',stop_price:'60'},{type:'limit',limit_price:'60',time_in_force:'day'}]) {
    assert.ok(!op.params.safeParse({...coin,qty:'1',...other}).success);
  }
});

test('order details keep units for crypto and shares for stocks',async()=>{
  const field=(a,b)=>`<div><span>${a}</span><span>${b}</span></div>`;
  for (const [symbol,name,ok] of [['BTCUSD','Units',true],['AAPL','Shares',true],['AAPL','Units',false],['BTCUSD','Shares',false]]) {
    await page.goto('https://www.sarwa.co/trade');
    await page.evaluate(html=>{
      document.querySelector('main').innerHTML='<h1>Orders</h1><nav><button>Orders</button></nav><button id="one">Order details: abc-1</button>';
      document.querySelector('#one').onclick=()=>{document.querySelector('main').innerHTML=html;};
    },'<h1>Order details</h1>'+field('Symbol',symbol)+field('Order type','Market buy')+field(name,'0.5')+field('Order ID','abc-1')+field('Status','Pending'));
    const read=reviewTicket(quick,{id:'abc-1'});
    if (ok) assert.equal((await read).review.qty,'0.5'); else await assert.rejects(read,{message:'order_unverified'});
  }
});

test('a crypto order is submitted once and keeps its units on the receipt',async()=>{
  const field=(a,b)=>`<div><span>${a}</span><span>${b}</span></div>`;
  const receipt='<h2>Order Submitted</h2>'+field('Symbol','BTCUSD')+field('Order type','Market buy')+field('Units','0.5')+
    field('Order ID','coin-1')+field('Order status','Pending');
  await site({rows:row('BTCUSD','Bitcoin'),receipt});
  const ticket=await reviewTicket(page,{account:'0123456789abcdef',symbol:'BTCUSD',side:'buy',type:'market',qty:'0.5'});
  assert.deepEqual(await ticket.submit(),{order_id:'coin-1',status:'pending'});
  assert.equal(await placed(),1);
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

test('extended hours or a second limit option stop the order',async()=>{
  for (const changes of [{help:'Buy with '},{extended:'checked'},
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

const preview=async order=>(await reviewTicket(page,order,true)).review;
const value=review=>[review.estimated_value.amount,review.checks];

test('stop, stop limit and trailing stop previews use their own prices on both sides',async()=>{
  for (const [order,expected] of [
    [stop,['120.00','passed']],
    [{...stop,side:'sell',stop_price:'40.00'},['80.00','passed']],
    [{...stop,type:'stop_limit',limit_price:'61.00'},['120.00','passed']],
    [{...stop,type:'stop_limit',side:'sell',stop_price:'40.00',limit_price:'39.00'},['80.00','passed']],
    [{...stop,type:'trailing_stop',stop_price:undefined,trail_price:'5'},['110.00','passed']],
    [{...stop,type:'trailing_stop',side:'sell',stop_price:undefined,trail_percent:'10'},['90.00','passed']]
  ]) {
    await site();
    const review=await preview(order);
    assert.deepEqual(value(review),expected,order.type+' '+order.side);
    if (order.type==='trailing_stop') assert.equal(review.initial_stop_price.amount,order.side==='buy'?'55.00':'45.00');
    const data={...review,source:'sarwa_trade',order,estimated_total:{amount:'1.00',currency:'USD'},submitted:false};
    assert.ok(tradeOperations()[0].output.safeParse({schema_version:1,status:'ok',data:JSON.parse(JSON.stringify(data)),error:null}).success);
    assert.equal(await placed(),0);
  }
});

test('a stop that would trigger at once is flagged and never sent',async()=>{
  for (const order of [{...stop,stop_price:'50.00'},{...stop,side:'sell',stop_price:'55.00'}]) {
    await site();
    assert.equal((await preview(order)).checks,'stop_already_reached');
    await site();
    await assert.rejects(reviewTicket(quick,order),{message:'order_unverified'});
    assert.equal(await placed(),0);
  }
});

test('a stop limit buy needs enough funds for its limit, not only its stop',async()=>{
  await site();
  // Two shares cost $120 at the stop and up to $600 at the limit. Funds are $500.
  assert.deepEqual(value(await preview({...stop,type:'stop_limit',limit_price:'300.00'})),['120.00','insufficient_buying_power']);
});

test('orders last until market close unless 90 days is requested',async()=>{
  for (const [order,label] of [[{...stop,time_in_force:'gtc'},'90 days'],[{...limit,time_in_force:'gtc'},'90 days'],[{...limit,time_in_force:'day'},'Market close']]) {
    await site();
    assert.equal((await preview(order)).checks,'passed');
    assert.equal(await page.locator('#expiry').innerText().then(s=>s.split('\n').at(-1)),label);
  }
  // A saved 90 day choice is switched back for a day order.
  await site({expires:'90 days'});
  assert.equal((await preview(stop)).checks,'passed');
  assert.match(await page.locator('#expiry').innerText(),/Market close/);
});

test('a changed stop, trail unit or expiry before submission is never sent',async()=>{
  const trailing={...stop,type:'trailing_stop',stop_price:undefined,trail_price:'5'};
  for (const [order,change] of [[stop,()=>{document.querySelector('#stop').value='51.00';}],
    [stop,()=>{document.querySelector('[role=switch]').checked=true;}],
    [stop,()=>{document.querySelector('#expiry').lastElementChild.textContent='90 days';}],
    [trailing,()=>{document.querySelector('#by').lastElementChild.textContent='Percentage - %';}]]) {
    await site();
    const ticket=await reviewTicket(page,order);
    await page.evaluate(change);
    await assert.rejects(ticket.submit(),{message:'order_changed'});
    assert.equal(await placed(),0);
  }
});

test('a stop order is sent once and its receipt must repeat the stop price',async()=>{
  const line=(a,b)=>'<div><span>'+a+'</span><span>'+b+'</span></div>';
  const receipt=(type,price)=>'<h2>Order submitted</h2>'+line('Symbol','AAPL')+line('Order type',type)+line('Quantity','2')+
    line('Stop price',price)+line('Order ID','stop-1')+line('Status','Pending');
  await site({receipt:receipt('Stop buy','$60.00')});
  assert.deepEqual(await (await reviewTicket(page,stop)).submit(),{order_id:'stop-1',status:'pending'});
  assert.equal(await placed(),1);
  for (const shown of [['Stop buy','$61.00'],['Market buy','$60.00'],['Stop limit buy','$60.00']]) {
    await site({receipt:receipt(...shown)});
    await assert.rejects((await reviewTicket(page,stop)).submit(),{message:'order_uncertain'});
    assert.equal(await placed(),1);
  }
});

test('incomplete or mixed price fields are rejected before the browser opens',async()=>{
  const {params}=tradeOperations()[0], valid=order=>params.safeParse(order).success, base={symbol:'AAPL',side:'buy',qty:'1'};
  for (const order of [{type:'stop',stop_price:'5'},{type:'stop_limit',stop_price:'5',limit_price:'6'},{type:'trailing_stop',trail_price:'1'},
    {type:'trailing_stop',trail_percent:'2.5',time_in_force:'gtc'},{type:'limit',limit_price:'5'},{type:'market'}]) assert.ok(valid({...base,...order}),order.type);
  for (const order of [{type:'stop'},{type:'stop',limit_price:'5'},{type:'stop',stop_price:'5',limit_price:'5'},{type:'stop_limit',stop_price:'5'},
    {type:'trailing_stop'},{type:'trailing_stop',trail_price:'1',trail_percent:'1'},{type:'trailing_stop',trail_percent:'100'},
    {type:'limit',limit_price:'5',stop_price:'5'},{type:'market',stop_price:'5'},{type:'market',time_in_force:'gtc'},
    {type:'stop',stop_price:'5',qty:undefined,notional:'20'}]) assert.ok(!valid({...base,...order}),JSON.stringify(order));
});
