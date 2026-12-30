// Modelled on the charts Sarwa showed on 30 December 2026. Synthetic figures.
import assert from 'node:assert/strict';
import { after,before,test } from 'node:test';
import { chromium } from 'playwright';
import { chartPoint,readChart } from '../src/chart.js';
import { table } from '../src/table.js';
import { drawChart } from './fixtures.js';

let browser,page;
before(async()=>{
  browser=await chromium.launch();
  page=await browser.newPage({offline:true,serviceWorkers:'block'});
  await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<main></main>'}));
});
after(async()=>browser?.close());

const date=i=>new Date(Date.UTC(2026,0,5+i)).toISOString().slice(0,10);
const amount=i=>(100+i*1.25).toFixed(2);

async function site(kind,options) {
  await page.goto('https://www.sarwa.co'+{price:'/trade/asset/XYZ',portfolio:'/trade',invest:'/home/invest/account-detail'}[kind]);
  await page.evaluate('window.drawChart='+drawChart+';window.drawChart('+JSON.stringify({kind,...options})+')');
}

test('every point of a portfolio chart is read once with its own balance and earnings',async()=>{
  await site('portfolio');
  const points=await readChart(page,'portfolio','3m');
  assert.deepEqual(points.map(p=>[p.date,p.balance.amount,p.earnings.amount]),
    Array.from({length:60},(_,i)=>[date(i),amount(i),(i%2?'-':'')+i+'.50']));
  assert.equal(await page.locator('[aria-selected=true]').innerText(),'3M');
  assert.match(table({source:'trade',account:'0123456789abcdef',period:'3m',retrieved_at:'2026-01-01T00:00:00Z',points}),/Balance includes deposits/);
});

test('the Invest chart is read below the fold and never confused with the Home chart',async()=>{
  await site('invest',{points:20});
  const points=await readChart(page,'invest','1y');
  assert.deepEqual(points.map(p=>[p.date,p.balance.amount,p.earnings.amount]),
    Array.from({length:20},(_,i)=>[date(i),amount(i),(i%2?'-':'')+i+'.50']));
  assert.equal(await page.evaluate(()=>window.clicked),0);
  // Any other dialog on top still stops the read.
  await page.evaluate(()=>document.body.insertAdjacentHTML('beforeend','<div role="dialog">Notice</div>'));
  await assert.rejects(readChart(page,'invest','1y',500),{message:'chart_unavailable'});
  await site('portfolio');
  await assert.rejects(readChart(page,'invest','1y',500),{message:'chart_unavailable'});
});

test('the latest day of a dense Invest chart is kept although no pointer position shows it',async()=>{
  for (const empty of [0,3000]) {
    await site('invest',{points:258,empty});
    const points=await readChart(page,'invest','ytd');
    assert.deepEqual(points.map(p=>[p.date,p.balance.amount]),Array.from({length:258},(_,i)=>[date(i),amount(i)]));
  }
});

test('the latest date can move while the chart is read and keeps its newest figure',async()=>{
  await site('portfolio',{moving:true,points:20});
  const points=await readChart(page,'portfolio','1m');
  assert.deepEqual(points.map(p=>p.date),Array.from({length:20},(_,i)=>date(i)));
  assert.deepEqual(points.slice(0,-1).map(p=>p.balance.amount),Array.from({length:19},(_,i)=>amount(i)));
  assert.ok(Number(points.at(-1).balance.amount)>Number(amount(19))+.01);
});

test('the period already selected is waited for until its figures arrive',async()=>{
  await site('invest',{empty:3000,points:20});
  assert.deepEqual((await readChart(page,'invest','1w')).map(p=>p.date),[15,16,17,18,19].map(date));
});

test('an Invest account that is still opening is waited for',async()=>{
  await site('invest',{opening:800,points:20});
  assert.equal((await readChart(page,'invest','1y')).length,20);
});

test('points of the previous period are never mixed with the chosen one',async()=>{
  for (const kind of ['portfolio','price']) {
    await site(kind,{slow:4000,points:20});
    assert.deepEqual((await readChart(page,kind,'1y')).map(p=>p.date),Array.from({length:20},(_,i)=>date(i)));
  }
});

test('a price chart that is still loading is waited for, not mistaken for the one beneath',async()=>{
  for (const options of [{loading:true},{late:600}]) {
    await site('price',{...options,points:20});
    assert.equal((await readChart(page,'price','1y')).length,20);
  }
  assert.equal(await page.evaluate(()=>window.clicked),0);
});

test('a dense price chart is read by dragging without pressing any order control',async()=>{
  await site('price',{points:257});
  const points=await readChart(page,'price','1y');
  assert.deepEqual(points.map(p=>[p.date,p.price.amount]),Array.from({length:257},(_,i)=>[date(i),amount(i)]));
  assert.equal(await page.evaluate(()=>window.clicked),0);
});

test('conflicting, incomplete or covered charts return no points',async()=>{
  for (const options of [{conflict:true},{stuck:true}]) {
    await site('portfolio',options);
    await assert.rejects(readChart(page,'portfolio','1m',1500),{message:'chart_unavailable'});
  }
  await site('portfolio',{cover:true});
  await assert.rejects(readChart(page,'portfolio','1m',1500),{message:'chart_unavailable'});
  await site('price');
  await assert.rejects(readChart(page,'price','6h'),{message:'chart_period_unavailable'});
  await page.goto('https://www.sarwa.co/home');
  await assert.rejects(readChart(page,'price','1y',500),{message:'chart_unavailable'});
});

test('chart labels are parsed only in the formats Sarwa shows',()=>{
  const price=label=>chartPoint('price',['$1,234.50','1 (1%)',label]);
  assert.deepEqual(price('DEC 23, 2026, 18:30'),{date:'2026-12-23',time:'18:30',price:{amount:'1234.50',currency:'USD'}});
  assert.equal(price('03:15 OVERNIGHT').time,'03:15');
  assert.equal(price('JAN 5, 2026').date,'2026-01-05');
  for (const label of ['PAST YEAR','TODAY','FEB 30, 2026','FOO 3, 2026','25:99 X','']) assert.equal(price(label),null,label);
  const row=['$10.00','$1.00','(1%)','Dec 3, 26','Dec 3, 26','$10.00','-$2.00'];
  assert.deepEqual(chartPoint('portfolio',row),{date:'2026-12-03',balance:{amount:'10.00',currency:'USD'},earnings:{amount:'-2.00',currency:'USD'}});
  for (const [i,value] of [[0,'$11.00'],[3,'Dec 2, 26'],[6,''],[5,'AED 10.00']]) assert.equal(chartPoint('portfolio',row.with(i,value)),null);
});
