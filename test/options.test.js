// Modelled on the options screens Sarwa showed on 30 December 2026. Synthetic figures.
import assert from 'node:assert/strict';
import { after,before,test } from 'node:test';
import { chromium } from 'playwright';
import { tradeOperations } from '../src/execution.js';
import { expiryDates,optionRow,readOptions } from '../src/options.js';
import { table } from '../src/table.js';

let browser,page;
before(async()=>{
  browser=await chromium.launch();
  page=await browser.newPage({offline:true,serviceWorkers:'block'});
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<main></main>'}));
});
after(async()=>browser?.close());

// The asset page with its own Buy and Sell stays mounted beneath the list,
// which first draws a few strikes and then the rest. A long list opens in the
// middle and holds only its first rows and those near the scroll position.
async function site({options=true,title='XYZ $30.00 Call 01/08/27',repeat=false,many=false,skip=false}={}) {
  await page.goto('https://www.sarwa.co/trade/asset/XYZ');
  await page.evaluate(({options,title,repeat,many,skip})=>{
    window.ordered=0;
    const main=document.querySelector('main');
    main.innerHTML='<button aria-selected="true">Buy</button><button aria-selected="false">Sell</button>'+
      '<button onclick="window.ordered++">Buy XYZ</button>'+'<div style="height:1500px"></div>'+(options?'<button id="open">Trade Options</button>':'');
    const state={tab:'Option Screener',type:'Call'};
    const layer=document.createElement('div');
    layer.style.cssText='position:fixed;inset:0;background:#fff;overflow:auto';
    function draw(count) {
      const strikes=(many ? Array.from({length:90},(_,i)=>100-i) : [50,40,35,30,25,20].slice(0,count)).map(n=>n.toFixed(2));
      if (repeat && count>3) strikes.push('20.00');
      layer.innerHTML='<div role="tablist">'+['Option Screener','Dec 31','Jan 8','Dec 17','Jan 21'].map(name=>
        '<button role="tab" aria-label="'+name+'" aria-selected="'+(name===state.tab)+'">'+name+'</button>').join('')+'</div>'+
        (state.tab==='Option Screener'?'':'<div><button aria-selected="true">buy</button><button aria-selected="false">Sell</button>'+
          ['Call','Put'].map(name=>'<button aria-selected="'+(name===state.type)+'">'+name+'</button>').join('')+'</div>'+
          '<div id="list" style="height:290px;width:640px;overflow-y:auto"><div style="position:relative;height:'+strikes.length*60+'px"></div></div>');
      const list=layer.querySelector('#list');
      function rows() {
        const near=i=>!many || i<5 || (Math.abs(i*60-list.scrollTop)<900 && !(skip && i>40 && i<48));
        list.firstChild.innerHTML=strikes.map((n,i)=>!near(i) ? '' : '<div role="button" class="row" style="position:absolute;top:'+i*60+'px;width:600px;height:60px"><span>$'+n+'</span> <span>'+state.type+'</span> <span>$1,041.50</span> <span>+4.10%</span> <span>'+
            (n==='50.00'?'-':'-12.50%')+'</span> <button class="price">'+(n==='50.00'?'-':'$1.50')+'</button></div>').join('');
        press();
      }
      for (const el of layer.querySelectorAll('[role=tab]')) el.onclick=()=>{state.tab=el.ariaLabel;draw(2);setTimeout(()=>draw(6),700);
        // A loading placeholder covers the rows until they are ready.
        const cover=document.createElement('div');cover.style.cssText='position:fixed;inset:60px 0 0;background:#eee';
        document.body.append(cover);setTimeout(()=>cover.remove(),3200);};
      for (const el of layer.querySelectorAll('button[aria-selected]:not([role])')) el.onclick=()=>{state.type=el.innerText;draw(6);};
      if (list) {
        rows();
        if (many) { list.scrollTop=2400;rows();list.onscroll=()=>setTimeout(rows,80); }
      }
      function press() {
      for (const el of layer.querySelectorAll('.price')) el.onclick=event=>{event.stopPropagation();window.ordered++;};
      for (const el of layer.querySelectorAll('.row')) el.onclick=()=>{
        history.pushState(null,'','/trade/options/view-option-details?contractSymbol=X');
        const pairs=[['Mark','$1.55'],["Day's high",'-'],['Volume','0'],['Last trade','$1.60'],['Prev close','$1.60'],["Day's low",'$0.09000'],['Open interest','1,651'],['IV','24.37%'],
          ['Delta','0.80'],['Theta','-0.23'],['Rho','0.0638'],['Gamma','0.0218'],['Vega','0.15']];
        document.body.insertAdjacentHTML('beforeend','<div role="dialog" style="position:fixed;inset:0;background:#fff"><h2>'+title+'</h2><div>Bid</div><h2>$1.50</h2><div>x37</div><div>Ask</div><h2>$1.60</h2><div>44x</div>'+
          pairs.map(([a,b])=>'<div>'+a+'</div><div>'+b+'</div>').join('')+'<button onclick="window.ordered++">buy</button></div>');
      };
      }
    }
    if (options) document.querySelector('#open').onclick=()=>{
      history.pushState(null,'','/trade/options/XYZ');document.body.append(layer);draw(0);
    };
  },{options,title,repeat,many,skip});
}
const ask={symbol:'XYZ',type:'call'};

test('expiry dates get their year from the order Sarwa lists them in',()=>{
  const today=new Date('2026-12-30T15:00:00Z');
  assert.deepEqual(expiryDates(['Dec 30','Dec 31','Jan 4','Jan 8','Dec 17','Jan 21','Jun 16'],today),
    ['2026-12-30','2026-12-31','2027-01-04','2027-01-08','2027-12-17','2028-01-21','2028-06-16']);
  // A weekend, an unknown label or no date at all is refused.
  for (const names of [['Jan 9'],['Weekly'],['Foo 8'],['Feb 30'],[]]) assert.throws(()=>expiryDates(names,today),{message:'options_unverified'});
});

test('rows keep missing figures as null and refuse anything unexpected',()=>{
  assert.deepEqual(optionRow('$1,030.00 Put $1,020.50 -0.012% - $9.50','put'),{strike:{amount:'1030.00',currency:'USD'},price:{amount:'9.50',currency:'USD'},
    breakeven:{amount:'1020.50',currency:'USD'},to_breakeven_percent:'-0.012',change_percent:null});
  for (const row of ['$30.00 Call $31.50 +4% +1% $1.50','$30.00 Put $31.50 +4% +1%','$30.00 Put $31.50 +4% +1% $1.50 New','$30.00 Put $31.50 4 +1% $1.50']) {
    assert.throws(()=>optionRow(row,'put'),{message:'options_unverified'},row);
  }
});

test('a complete list and one contract are read without pressing a price or order button',async t=>{
  // Fix the date so that the listed weekdays stay valid.
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-30T15:00:00Z')});
  await site();
  assert.deepEqual(await readOptions(page,ask),{expirations:['2026-12-31','2027-01-08','2027-12-17','2028-01-21']});
  await site();
  const list=await readOptions(page,{...ask,type:'put',expiry:'2027-01-08'});
  assert.deepEqual(list.contracts.map(c=>c.strike.amount),['20.00','25.00','30.00','35.00','40.00','50.00']);
  assert.equal(list.contracts.at(-1).price,null);
  assert.equal(list.contracts[0].breakeven.amount,'1041.50');
  await site();
  const one=await readOptions(page,{...ask,expiry:'2027-01-08',strike:'30'});
  assert.equal(one.contracts.length,1);
  assert.deepEqual([one.details.bid.amount,one.details.bid_size,one.details.ask_size,one.details.open_interest,one.details.day_high,one.details.theta,one.details.day_low.amount],
    ['1.50','37','44','1651',null,'-0.23','0.09000']);
  assert.equal(await page.evaluate(()=>window.ordered),0);
  const op=tradeOperations().find(o=>o.method==='getOptions');
  const data={source:'sarwa_trade',symbol:'XYZ',type:'call',expiry:'2027-01-08',retrieved_at:'2026-12-30T15:00:00Z',...one};
  assert.ok(op.output.safeParse({schema_version:1,status:'ok',data,error:null}).success);
  assert.match(table(data),/Calls expiring 2027-01-08[^]*Delta/);
  assert.match(table({...data,contracts:undefined,details:undefined}),/Expiration dates\n2026-12-31/);
  for (const bad of [{strike:'30'},{symbol:'BTCUSD'}]) assert.ok(!op.params.safeParse({symbol:'XYZ',...bad}).success);
});

test('a long list is read from its first strike to its last without a gap',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-30T15:00:00Z')});
  await site({many:true});
  const {contracts}=await readOptions(page,{...ask,expiry:'2027-01-08'});
  assert.deepEqual(contracts.map(c=>Number(c.strike.amount)),Array.from({length:90},(_,i)=>i+11));
  await site({many:true,title:'XYZ $20.00 Call 01/08/27'});
  assert.equal((await readOptions(page,{...ask,expiry:'2027-01-08',strike:'20'})).details.bid.amount,'1.50');
  await site({many:true,skip:true});
  await assert.rejects(readOptions(page,{...ask,expiry:'2027-01-08'},3500),{message:'options_unverified'});
  assert.equal(await page.evaluate(()=>window.ordered),0);
});

test('missing options, unknown choices and a different contract return nothing',async t=>{
  t.mock.timers.enable({apis:['Date'],now:new Date('2026-12-30T15:00:00Z')});
  for (const [options,request,message] of [[{options:false},{},'options_unavailable'],[{},{expiry:'2027-01-15'},'option_not_listed'],
    [{},{expiry:'2027-01-08',strike:'31'},'option_not_listed'],[{title:'XYZ $30.00 Call 01/08/28'},{expiry:'2027-01-08',strike:'30'},'options_unverified'],
    [{repeat:true},{expiry:'2027-01-08'},'options_unverified']]) {
    await site(options);
    await assert.rejects(readOptions(page,{...ask,...request},4500),{message});
    assert.equal(await page.evaluate(()=>window.ordered),0);
  }
});
