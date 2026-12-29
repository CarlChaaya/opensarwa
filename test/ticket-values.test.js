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
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:
    '<main><input type="search" placeholder="Search stocks"><button id="asset">XYZ Test ETF</button></main>'}));
});
after(async()=>browser?.close());
const order={account:'0123456789abcdef',symbol:'XYZ',type:'market',qty:'0.2',side:'sell'};
async function ticket({position='Positions <span>2.5 shares</span>',estimate='Estimated traded value',market='Market Closed'}={}) {
  await page.goto('https://www.sarwa.co/trade');
  await page.evaluate(({position,estimate,market})=>{
    document.querySelector('#asset').onclick=()=>{
      history.pushState(null,'','/trade/asset/XYZ');
      document.querySelector('main').innerHTML='<h2>XYZ</h2><section>'+
        '<button>Sell In Shares</button><div>'+market+'</div><input placeholder="0">'+
        '<div>XYZ price $100.00</div><div>'+estimate+' <span>$20.00</span></div>'+
        '<div>Fee $1.00</div><div>'+position+'</div><button disabled id="submit">Sell XYZ</button></section>';
      const submit=document.querySelector('#submit');
      document.querySelector('input').oninput=()=>submit.disabled=false;
      submit.onclick=()=>window.placed=true;
    };
  },{position,estimate,market});
}

test('the ticket reports a position separately from available shares, estimate and market status',async()=>{
  await ticket();
  const {review}=await reviewTicket(page,order,true);
  assert.equal(review.position_qty,'2.5');
  assert.equal(review.available_shares,undefined);
  assert.equal(review.market_status,'closed');
  assert.equal(review.estimated_value.amount,'20.00');
  assert.equal(review.checks,'passed');
  assert.equal(await page.evaluate(()=>!!window.placed),false);
  const data={...review,source:'sarwa_trade',order,estimated_total:{amount:'19.00',currency:'USD'},submitted:false};
  const [preview]=tradeOperations();
  assert.ok(preview.output.safeParse({schema_version:1,status:'ok',data,error:null}).success);
  assert.match(table(data),/Position.*2\.5 shares/);
  assert.match(table(data),/Market.*closed/i);
  assert.doesNotMatch(table(data),/Shares available +2\.5/);
});

test('legacy availability remains distinct and standalone market labels are optional',async()=>{
  for (const [market,status] of [['Market Open','open'],['Market Open tomorrow',undefined],['',undefined]]) {
    await ticket({position:'Shares available <span>2.5</span>',estimate:'Estimated value',market});
    const {review}=await reviewTicket(page,order,true);
    assert.equal(review.market_status,status);
    assert.equal(review.available_shares,'2.5');
    assert.equal(review.position_qty,undefined);
  }
});

test('a position bounds sells at the displayed precision and cannot override lower availability',async()=>{
  for (const position of ['Positions 0.199999999 shares','Positions 5 shares <span>Shares available 0.1</span>']) {
    await ticket({position});
    assert.equal((await reviewTicket(page,order,true)).review.checks,'insufficient_shares');
    await ticket({position});
    await assert.rejects(reviewTicket(page,order),{message:'order_unverified'});
    assert.equal(await page.evaluate(()=>!!window.placed),false);
  }
});

test('conflicting quote labels, malformed units and ambiguous status cannot yield a ticket',async()=>{
  for (const changes of [{position:'Positions <span>3 units</span>'},{position:'Positions 3 shares <span>Positions 1 share</span>'},
    {position:'Positions 1 share <span>Shares available 2</span>'},
    {estimate:'Estimated value $20.00 <span>Estimated traded value</span>'},
    {market:'Market Open<span>Market Closed</span>'}]) {
    await ticket(changes);
    await assert.rejects(reviewTicket(page,order),{message:'order_unverified'});
    assert.equal(await page.evaluate(()=>!!window.placed),false);
  }
});

test('a quote reads the untouched ticket and never presses or fills anything',async()=>{
  const quote={symbol:'XYZ',type:'market',side:'buy',quote:true};
  for (const [market,status] of [['Market Closed','closed'],['Market Open','open'],['',undefined]]) {
    await ticket({market});
    const result=await reviewTicket(page,quote,true);
    assert.deepEqual(result,{price:{amount:'100.00',currency:'USD'},...(status && {market_status:status})});
    assert.equal(await page.evaluate(()=>document.querySelector('input').value),'');
    assert.equal(await page.evaluate(()=>!!window.placed),false);
  }
  for (const market of ['Market Open<span>Market Closed</span>','XYZ price $90.00','AED']) {
    await ticket({market});
    await assert.rejects(reviewTicket(page,quote,true),{message:'trade_price_unverified'});
  }
});
