import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { orderPage } from './fixtures.js';
import { reviewTicket } from '../src/ticket.js';
import { tradeOperations } from '../src/execution.js';
import { order as draft } from '../src/orders.js';

const request = {account:'abcd0123456789ff',symbol:'XYZ',side:'buy',type:'limit',qty:'2',limit_price:'10.00'};
let browser, page;
before(async () => {
  browser = await chromium.launch();
  page = await browser.newPage({offline:true, serviceWorkers:'block'});
  await page.route('**/*',r => r.fulfill({contentType:'text/html',body:orderPage}));
});
after(async () => browser?.close());

async function start(modify) {
  await page.goto('https://www.sarwa.co/trade');
  if (modify) await page.evaluate(modify);
}
const clicks = () => page.evaluate(() => window.placed || 0);

test('supervised share precision is nine places, independently of drafts and dollar inputs',()=>{
  const [preview,submit]=tradeOperations();
  const instruction={symbol:'XYZ',side:'sell',type:'market',qty:'0.029123456'};
  assert.equal(draft.safeParse(instruction).success,false);
  assert.equal(preview.params.parse(instruction).qty,instruction.qty);
  const fields={...instruction,account:request.account,client_order_id:'exact'};
  assert.equal(submit.params.parse(fields).qty,instruction.qty);
  for (const qty of ['0','0.000000000','0.0291234567','-0.001','1e-9']) {
    assert.equal(submit.params.safeParse({...fields,qty}).success,false);
  }
  assert.equal(preview.params.safeParse({symbol:'XYZ',side:'buy',notional:'20.001'}).success,false);
  const data={account:request.account,source:'sarwa_trade',client_order_id:'exact',replayed:true,
    order_id:'venue-123',status:'filled',submitted:true};
  const valid=extra=>submit.output.safeParse({schema_version:1,status:'ok',error:null,data:{...data,...extra}}).success;
  assert.ok(valid({}));
  assert.ok(valid({filled_qty:instruction.qty,average_fill_price:{amount:'685.10',currency:'USD'}}));
  assert.equal(valid({filled_qty:'0.0291234567'}),false);
});

test('exact fill receipts keep only explicit broker fields and reject conflicting precision',async()=>{
  for (const [qty,price,invalid] of [['0.029123456','686.73'],['0.029123456',null],[null,'686.73'],[null,null],
    ['0.0291234567','686.73',true],['0.029123456','686.123456789',true],
    ['0.291234560','686.73',true],['0.002912345','686.73',true]]) {
    await start();
    const ticket=await reviewTicket(page,{symbol:'XYZ',type:'market',side:'buy',notional:'20'});
    await page.evaluate(([qty,price])=>{
      document.querySelector('#place').addEventListener('click',()=>{
        const root=document.querySelector('main');
        root.querySelector('div:last-child span+span').textContent='Filled';
        if (qty) root.insertAdjacentHTML('beforeend','<div><span>Filled quantity</span><span>'+qty+'</span></div>');
        if (price) root.insertAdjacentHTML('beforeend','<div><span>Average fill price</span><span>$'+price+'</span></div>');
      });
    },[qty,price]);
    if (invalid) await assert.rejects(ticket.submit(),{message:'order_uncertain'});
    else assert.deepEqual(await ticket.submit(),{order_id:'venue-123',status:'filled',
      ...(qty && {filled_qty:qty}),...(price && {average_fill_price:{amount:price,currency:'USD'}})});
    assert.equal(await clicks(),1);
  }
});

test('share sizes on either side of a one-nanoshare limit are compared exactly',async()=>{
  await start();
  const ticket=await reviewTicket(page,{...request,qty:'2.000000001'});
  await page.evaluate(()=>{
    document.querySelector('#place').addEventListener('click',()=>{
      const root=document.querySelector('main');
      root.querySelector('div:last-child span+span').textContent='Filled';
      root.insertAdjacentHTML('beforeend','<div><span>Filled quantity</span><span>2.000000000</span></div>');
    });
  });
  await assert.rejects(ticket.submit(),{message:'order_uncertain'});
});

test('the Orders tab cannot be a submit button masquerading as navigation',async()=>{
  await start(()=>{
    const form=document.createElement('form');
    form.onsubmit=e=>e.preventDefault();
    document.querySelector('main').append(form);
    form.append(document.querySelector('#orders'));
  });
  await assert.rejects(reviewTicket(page,{list:true},true),{message:'order_unverified'});
  assert.equal(await page.locator('#orders').count(),1);
});

test('Orders screen opens from the app menu outside the holdings panel',async()=>{
  await start(()=>{
    const menu=document.createElement('nav');
    document.body.prepend(menu);
    menu.append(document.querySelector('#orders'));
  });
  assert.deepEqual((await reviewTicket(page,{list:true},true)).orders.map(o=>o.order_id),['venue-123','venue-1234']);
});

test('Orders screen recognizes an unlabelled button group with Transactions outside main',async()=>{
  await start(()=>{
    const menu=document.createElement('div');
    menu.innerHTML='<div><button>Transactions</button></div><div></div>';
    menu.lastElementChild.append(document.querySelector('#orders'));
    document.body.prepend(menu);
  });
  const {orders}=await reviewTicket(page,{list:true},true);
  assert.equal(orders.length,2);
  assert.equal(await clicks(),0);
});

test('Orders screen only reports an empty pending view with an explicit no-orders notice',async()=>{
  await start(()=>{
    document.querySelector('#orders').onclick=()=>{
      history.pushState(null,'','/trade/orders');
      document.querySelector('main').innerHTML='<button role="tab" aria-selected="true">Pending Orders</button>'+
        '<h3>No pending orders</h3><span>Buy stocks to get started.</span>';
    };
  });
  assert.deepEqual(await reviewTicket(page,{list:true},true),{orders:[],scope:'pending'});
});

test('Orders screen waits for a pending notice when tabs render first',async()=>{
  await start(()=>{
    document.querySelector('#orders').onclick=()=>{
      history.pushState(null,'','/trade/orders');
      const main=document.querySelector('main');
      main.innerHTML='<button role="tab">Pending Orders</button><button role="tab">Recurring Orders</button>';
      setTimeout(()=>main.insertAdjacentHTML('beforeend','<h2>No pending orders</h2>'),200);
    };
  });
  assert.deepEqual(await reviewTicket(page,{list:true},true),{orders:[],scope:'pending'});
});

async function pendingPage(body) {
  await start();
  await page.evaluate(body=>{
    document.querySelector('#orders').addEventListener('click',()=>{
      history.pushState(null,'','/trade/orders');
      const main=document.querySelector('main');
      main.querySelector('h1').remove();
      main.insertAdjacentHTML('afterbegin','<button role="tab" aria-selected="true">Pending Orders</button>'+body);
      document.querySelector('#open').textContent='Order ID: venue-123';
    });
  },body);
}

test('Orders screen lists and opens only exact visible pending broker IDs',async()=>{
  await pendingPage('<h2>Pending orders</h2>');
  assert.deepEqual(await reviewTicket(page,{list:true},true),
    {scope:'pending',orders:[{order_id:'venue-123'},{order_id:'venue-1234'}]});
  assert.equal(await page.locator('#open').count(),1);
  await pendingPage('<h2>Pending orders</h2>');
  const {review}=await reviewTicket(page,{id:'venue-123'});
  assert.equal(review.order_id,'venue-123');
  assert.equal(review.status,'partially_filled');
});

test('Orders screen refuses empty notices alongside orders, ambiguous tabs and contradictory controls',async()=>{
  for (const extra of ['<span>Order ID: other</span>','<div role="row">Sell XYZ 3 shares</div>',
    '<button aria-label="Order details hidden-id">Details</button>','<h2>No orders</h2><h2>Orders</h2><button role="tab" aria-selected="true">Recurring Orders</button>']) {
    await start();
    await page.evaluate(extra=>{
      document.querySelector('#orders').onclick=()=>{
        history.pushState(null,'','/trade/orders');
        document.querySelector('main').innerHTML='<button role="tab" aria-selected="true">Pending Orders</button>'+
          '<h2>No pending orders</h2>'+extra;
      };
    },extra);
    await assert.rejects(reviewTicket(page,{list:true},true),{message:'order_unverified'});
  }
});

test('order detail selection refuses misleading or form-backed buttons before opening a row',async()=>{
  for (const attribute of [['aria-label','Cancel order'],['form','external'],['aria-labelledby','wrong']]) {
    await start();
    await page.evaluate(attribute=>{
      document.body.insertAdjacentHTML('beforeend','<span id="wrong">Send</span><form id="external"></form>');
      document.querySelector('#orders').addEventListener('click',()=>{
        const target=document.querySelector('#open');
        target.setAttribute(...attribute);
        target.addEventListener('click',()=>window.opened=true);
      });
    },attribute);
    await assert.rejects(reviewTicket(page,{id:'venue-123'}),{message:'order_unverified'});
    assert.equal(await page.evaluate(()=>!!window.opened),false);
  }
});

test('order detail selection checks the exact control again if the page changes before dispatch',async()=>{
  await start();
  const wait=page.waitForFunction.bind(page);
  page.waitForFunction=async (fn,args,opts)=>{
    const handle=await wait(fn,args,opts);
    if (args.step==='select') await page.evaluate(()=>{
      const button=document.querySelector('#open');
      button.textContent='Cancel Order';
      button.addEventListener('click',()=>window.opened=true);
    });
    return handle;
  };
  try {
    await assert.rejects(reviewTicket(page,{id:'venue-123'}),{message:'order_unverified'});
    assert.equal(await page.evaluate(()=>!!window.opened),false);
  } finally {page.waitForFunction=wait;}
});

test('preview cannot activate a search result or ticket control tied to a form',async()=>{
  for (const id of ['result','buy','limit','review']) {
    await start();
    await page.evaluate(id=>{
      document.body.insertAdjacentHTML('beforeend','<form id="external"></form>');
      const change=()=>{
        const target=document.getElementById(id);
        if (!target) return;
        target.setAttribute('form','external');
        target.addEventListener('click',()=>window.unsafe=true);
      };
      change();
      document.addEventListener('click',change);
    },id);
    const reason={result:'trade_asset_unverified',buy:'trade_ticket_unavailable'}[id] ?? 'order_unverified';
    await assert.rejects(reviewTicket(page,request,true),{message:reason});
    assert.equal(await page.evaluate(()=>!!window.unsafe),false);
  }
});

test('a separate order menu needs explicit navigation semantics on either side',async()=>{
  for (const side of ['buy','sell']) {
    await start();
    await page.evaluate(side=>{
      document.querySelector('#result').addEventListener('click',()=>{
        const button=document.getElementById(side);
        button.removeAttribute('aria-haspopup');
        button.addEventListener('click',()=>window.unsafe=true);
      });
    },side);
    await assert.rejects(reviewTicket(page,{...request,side},true),{message:'trade_ticket_unavailable'});
    assert.equal(await page.evaluate(()=>!!window.unsafe),false);
  }
});

test('the selected side must still be a navigation control at the instant of dispatch',async()=>{
  await start();
  const wait=page.waitForFunction.bind(page);
  page.waitForFunction=async(fn,args,options)=>{
    const handle=await wait(fn,args,options);
    if (args.step==='side') await page.evaluate(()=>{
      const buy=document.getElementById('buy');
      buy.textContent='Buy XYZ';
      buy.onclick=()=>window.unsafe=true;
    });
    return handle;
  };
  try {
    await assert.rejects(reviewTicket(page,request,true),{message:'trade_ticket_unavailable'});
    assert.equal(await page.evaluate(()=>!!window.unsafe),false);
  } finally {page.waitForFunction=wait;}
});

test('stock orders stop at an exact review and only submit the same ticket once',async () => {
  for (const order of [request,{...request,type:'market',side:'sell',limit_price:undefined},
      {...request,type:'market',notional:'20.00',qty:undefined,limit_price:undefined}]) {
    await start();
    const ticket = await reviewTicket(page,order);
    assert.equal(await clicks(),0);
    assert.equal(ticket.review.estimated_value.amount,'20.00');
    assert.equal(ticket.review.fee.amount,'1.00');
    assert.deepEqual(await ticket.submit(),{order_id:'venue-123',status:'pending'});
    assert.equal(await clicks(),1);
    await assert.rejects(ticket.submit(),{message:'order_changed'});
    assert.equal(await clicks(),1);
  }
});

test('confirmation checks the original button, the entire ticket and account again',async () => {
  for (const change of [
    () => document.querySelector('main div span+span').textContent='ABC',
    () => document.querySelector('#place').replaceWith(document.querySelector('#place').cloneNode(true)),
    () => document.querySelector('main').insertAdjacentHTML('beforeend','<div>Fee increased</div>'),
    () => document.querySelector('main').insertAdjacentHTML('beforeend','<input type="password">'),
    () => history.pushState({}, '', '/trade/XYZ?other=1'),
    () => document.querySelector('main').insertAdjacentHTML('beforeend','<button>Place Order</button>')
  ]) {
    await start();
    const ticket=await reviewTicket(page,request);
    await page.evaluate(change);
    await assert.rejects(ticket.submit(),{message:'order_changed'});
    assert.equal(await clicks(),0);
  }
});

test('wrong size, side, limit, fees, available funds, or asset never reach final approval',async () => {
  for (const change of [
    () => {window.change=['Number of shares','20']},
    () => {window.change=['Order type','Limit sell']},
    () => {window.change=['Limit price','$9.00']},
    () => {window.change=['Trading fee','unknown']},
    () => {window.change=['Cash available to trade','$20.99']},
    () => {window.change=['Symbol','XYZ.US']}
  ]) {
    await start(change);
    await page.evaluate(() => {
      const mutate=new MutationObserver(()=>{
        if (!document.querySelector('#place')) return;
        mutate.disconnect();
        const label=[...document.querySelectorAll('span')].find(el=>el.innerText===window.change[0]);
        label.nextElementSibling.innerText=window.change[1];
      });
      mutate.observe(document.querySelector('main'),{subtree:true,childList:true});
    });
    await assert.rejects(reviewTicket(page,request),{message:'order_unverified'});
    assert.equal(await clicks(),0);
  }
});

test('a second account, conflicting side, non-USD currency or excessive limit cost blocks review',async () => {
  for (const extra of [
    ['Account','Sarwa Invest'],['Side','Sell'],['Currency','AED'],['Time in force','Good till cancelled'],
    ['Estimated cost','$30.00'],['Trading fee','$100.00']
  ]) {
    await start();
    await page.evaluate(pair=>{
      const observer=new MutationObserver(()=>{
        if (!document.querySelector('#place')) return;
        observer.disconnect();
        const [name,amount]=pair;
        const label=[...document.querySelectorAll('span')].find(el=>el.innerText===name);
        if (label) label.nextElementSibling.textContent=amount;
        else document.querySelector('main').insertAdjacentHTML('beforeend','<div><span>'+name+'</span><span>'+amount+'</span></div>');
      });
      observer.observe(document.querySelector('main'),{subtree:true,childList:true});
    },extra);
    await assert.rejects(reviewTicket(page,request),{message:'order_unverified'});
    assert.equal(await clicks(),0);
  }
});

test('a cancellation is tied to one visible ID, partial quantity and live button',async ()=>{
  for (const change of [
    ()=>document.querySelector('main div span+span').textContent='venue-1234',
    ()=>document.querySelector('#cancel').remove(),
    ()=>document.querySelector('#cancel').disabled=true,
    ()=>document.querySelector('#cancel').insertAdjacentHTML('beforebegin','<span>Fully filled</span>')
  ]) {
    await start();
    const ticket=await reviewTicket(page,{id:'venue-123',cancel:true});
    assert.equal(ticket.review.filled_qty,'0.5');
    await page.evaluate(change);
    await assert.rejects(ticket.submit(),{message:'order_changed'});
    assert.equal(await page.evaluate(()=>window.cancelled || 0),0);
  }
});

test('an exception after a confirmation cannot be reported as a safe pre-submit failure',async ()=>{
  await start();
  const ticket=await reviewTicket(page,request);
  await page.evaluate(()=>{
    const el=document.querySelector('#place');
    el.click=()=>{window.placed=1;throw new Error('PRIVATE');};
  });
  await assert.rejects(ticket.submit(),{message:'order_uncertain'});
  assert.equal(await clicks(),1);
});

test('a conflicting receipt stays uncertain after one dispatch',async ()=>{
  for (const title of ['Order Rejected','Order Executed']) {
    await start();
    const ticket=await reviewTicket(page,request);
    await page.evaluate(title=>{
      document.querySelector('#place').addEventListener('click',()=>{
        document.querySelector('main h1').textContent=title;
      });
    },title);
    await assert.rejects(ticket.submit(),{message:'order_uncertain'});
    assert.equal(await clicks(),1);
  }
});

test('inconsistent fill quantities block lookup and cancellation without rejecting a genuine full fill',async ()=>{
  async function details(status,qty) {
    await start();
    await page.evaluate(([status,qty])=>{
      const onClick=e=>{
        if (e.target.id!=='open') return;
        document.removeEventListener('click',onClick);
        for (const label of document.querySelectorAll('main div span:first-child')) {
          if (label.textContent==='Order status') label.nextElementSibling.textContent=status;
          if (label.textContent==='Filled quantity') label.nextElementSibling.textContent=qty;
        }
      };
      document.addEventListener('click',onClick);
    },[status,qty]);
  }
  for (const [status,qty,cancel] of [['Filled','0.5',false],['Rejected','0.5',false],
      ['Partially filled','2',true],['Partially filled','0',true],['Pending','2',true]]) {
    await details(status,qty);
    await assert.rejects(reviewTicket(page,{id:'venue-123',cancel}),{message:'order_unverified'});
    assert.equal(await page.evaluate(()=>window.cancelled || 0),0);
  }
  await details('Filled','2.00');
  const {review}=await reviewTicket(page,{id:'venue-123'});
  assert.equal(review.status,'filled');
  assert.equal(review.filled_qty,'2.00');
});
