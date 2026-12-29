import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { chromium } from 'playwright';
import { reviewTicket } from '../src/ticket.js';

let browser,page;
before(async()=>{
  browser=await chromium.launch();
  page=await browser.newPage({offline:true,serviceWorkers:'block'});
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:
    '<main><input type="search" placeholder="Search stocks"><button id="stock">XYZ Example ETF</button></main>'}));
});
after(async()=>browser?.close());

async function open(kind) {
  await page.goto('https://www.sarwa.co/trade');
  await page.evaluate(kind=>{
    const el=id=>document.getElementById(id);
    window.events=[];
    el('stock').onclick=()=>{
      history.pushState(null,'','/trade/asset/XYZ');
      document.querySelector('main').innerHTML='<h2>XYZ</h2><section><div>'+
        '<div style="display:flex"><div role="button">Buy</div><div role="button" id="sell">Sell</div></div>'+
        '<div role="button" id="units"><span>Buy In Dollars</span><img alt=""></div><span>Market Closed</span>'+
        '<div role="button"><span>$</span><input placeholder="0"></div><div>XYZ price <span>$100.00</span></div>'+
        '<div id="quote">Estimated number of shares <span>0</span></div>'+
        '<div>Fee <button aria-label="Learn more about Fee"></button><span id="fee">$0.00</span></div></div>'+
        '<div><div id="funds">Buying Power <span>$100.00</span></div>'+
        '<div role="button" id="submit" aria-disabled="true">Buy XYZ</div></div><button>Trade Options</button></section>';
      const field=document.querySelector('input');
      const showHolding=()=>document.querySelector('h2').insertAdjacentHTML('afterend',
        '<div id="holding">Your Holdings <div>Shares</div>5 <div>Average Price</div>$80.00</div>');
      if (kind==='loading') setTimeout(showHolding,420);
      else if (kind!=='unheld') showHolding();
      if (kind==='selected' || kind==='conflict') {
        el('sell').previousElementSibling.setAttribute('aria-selected','true');
        el('sell').setAttribute('aria-selected',String(kind==='conflict'));
      }
      if (kind==='missing-action') el('submit').remove();
      if (kind==='nonzero') field.value='12';
      if (kind==='wrong-fee') el('fee').innerText='$3.00';
      if (kind==='fractional-fee') el('fee').innerText='$0.75';
      if (kind==='blocked') el('sell').style.pointerEvents='none';
      if (kind==='unsafe') el('sell').setAttribute('form','order');
      if (el('submit')) el('submit').onclick=()=>events.push('SUBMIT');
      el('sell').onclick=()=>{
        if (!el('holding')) events.push('premature');
        events.push('side');
        if (kind==='no-switch') return;
        if (kind==='selected') {
          el('sell').previousElementSibling.setAttribute('aria-selected','false');
          el('sell').setAttribute('aria-selected','true');
        }
        el('units').querySelector('span').innerText='Sell In Dollars';
        el('submit').innerText='Sell XYZ';
        el('funds').innerHTML='Positions <span>5 shares</span>';
      };
      el('units').onclick=()=>{
        events.push('menu');
        const side=el('units').innerText.split(' ')[0];
        const choices=document.createElement('div');
        choices.role='radiogroup';
        const symbol=kind==='wrong-ticker'?'BAD':'XYZ';
        choices.innerHTML='<div id="shares" role="radio" aria-checked="false"><strong>'+side+' In Shares</strong><div>'+
          side+' '+symbol+' in shares at the best available price.</div></div>'+
          '<div role="radio" aria-checked="true">'+side+' In Dollars '+side+' XYZ in $ at the best available price starting at $1.</div>'+
          '<div role="radio" aria-checked="false">Close Position Sell all existing XYZ shares at the best available price.</div>';
        document.body.append(choices);
        if (kind==='other-radio') document.body.insertAdjacentHTML('beforeend','<div role="radio" aria-checked="true">Chart</div>');
        if (kind==='duplicate') choices.append(el('shares').cloneNode(true));
        if (kind==='detached') document.body.append(el('shares'));
        if (kind==='decoy') {
          const trigger=document.createElement('div');
          trigger.role='button';
          trigger.onclick=()=>events.push('SUBMIT');
          choices.prepend(trigger);
          trigger.append(el('shares'));
        }
        if (kind==='ambiguous') el('shares').setAttribute('aria-labelledby','submit');
        el('shares')[kind==='pointer'?'onpointerup':'onclick']=()=>{
          events.push('shares');
          choices.remove();
          el('units').querySelector('span').innerText=side+' In Shares';
          el('quote').innerText='Estimated traded value -';
          if (kind==='share-input') {
            field.placeholder='';
            field.parentElement.firstElementChild.innerText='Shares';
          }
        };
      };
      field.oninput=()=>{
        events.push('fill');
        el('quote').innerHTML='Estimated traded value <span>$20.00</span>';
        el('fee').innerText='$1.00';
        el('submit').removeAttribute('aria-disabled');
      };
    };
  },kind);
}

const request={symbol:'XYZ',type:'market',qty:'0.2',side:'sell'};
test('ticket diagnostics check the units menu without selecting a size or entering shares',async()=>{
  await open();
  const {layout}=await reviewTicket(page,{symbol:'XYZ',type:'market',side:'buy',compatibility:true},true);
  assert.equal(layout.share_option,true);
  assert.equal(layout.active_dollars,true);
  assert.ok(Object.values(layout).every(value=>typeof value==='boolean'));
  assert.deepEqual(await page.evaluate(()=>events),['menu']);
});
test('a paired zero-value ticket switches sides and selects only the exact ticker share radio',async()=>{
  for (const side of ['buy','sell']) for (const kind of ['plain','selected','other-radio','pointer','share-input','loading']) {
    await open(kind);
    const result=await reviewTicket(page,{...request,side},true);
    assert.equal(result.review.estimated_value.amount,'20.00');
    assert.equal(result.review.market_status,'closed');
    if (side==='sell') assert.equal(result.review.position_qty,'5');
    assert.deepEqual(await page.evaluate(()=>events),[...(side==='sell'?['side']:[]),'menu','shares','fill']);
  }
});

test('an inactive or unchanged sale switch never enters a size',async()=>{
  for(const kind of ['blocked','no-switch','unheld']) {
    await open(kind);
    await assert.rejects(reviewTicket(page,request,true),{message:'trade_sell_unavailable'});
    assert.deepEqual(await page.evaluate(()=>events),kind==='no-switch'?['side']:[]);
  }
});

test('an incomplete or contradictory zero-value ticket cannot act as a selector',async()=>{
  const badChoices=['wrong-ticker','duplicate','detached','decoy','ambiguous'];
  for (const kind of ['conflict','missing-action','wrong-fee','fractional-fee','nonzero','unsafe',...badChoices]) {
    await open(kind);
    await assert.rejects(reviewTicket(page,request,true));
    const menu=badChoices.includes(kind);
    assert.deepEqual(await page.evaluate(()=>events),menu?['side','menu']:[],kind);
  }
});
