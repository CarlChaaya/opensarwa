import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { orderPage } from './fixtures.js';
import { reviewTicket } from '../src/ticket.js';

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
