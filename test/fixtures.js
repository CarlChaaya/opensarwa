// Allow several 250 ms polls for a slow first render, including on busy CI workers.
export const renderTimeout = 3_000;
export const loading = '<div id="loading" aria-busy="true">Loading</div>' +
  '<script>setTimeout(() => document.querySelector("#loading").remove(), 650)</script>';

export const account = (product, id, amount, extra = '', ownership = 'Individual') => `
  <article>
    <h3>${product}</h3>
    <dl>
      <dt>Account number</dt><dd>${id}</dd>
      <dt>Ownership</dt><dd>${ownership}</dd>
      <dt>Balance</dt><dd>${amount}</dd>
      <dt>As of</dt><dd>2026-03-01</dd>
      <dt>Fees</dt><dd>USD 0.00</dd>
    </dl>
    ${extra}
  </article>`;

export const section = content => `<!doctype html><html><body><main>
  <h2>My accounts</h2>${content}</main></body></html>`;

export function dashboard(amount = 'USD 1,200.01000') {
  return section(
    account('Sarwa Trade', 'PRIVATE-A', amount, `
      <table><caption>Holdings</caption>
        <tr><th>Symbol</th><th>Quantity</th><th>Market value</th></tr>
        <tr><td>TEST</td><td>0.000123400</td><td>USD 1000.000</td></tr>
      </table>
      <table><caption>Activity</caption>
        <tr><th>Type</th><th>Date</th><th>Amount</th><th>Reference</th></tr>
        <tr><td>Dividend</td><td>2026-02-28T14:30:00Z</td><td>USD 1.15</td><td>PRIVATE-Z</td></tr>
      </table>
      <a href="https://example.invalid/unsafe">Transfer</a>
      <a href="/unverified">Details</a>
      <button onclick="document.body.innerHTML='BAD'">Sell</button>`) +
    account('Save+', 'PRIVATE-B', '0 AED', '', 'Joint') +
    account('Invest', 'PRIVATE-C', 'USD 2.15') +
    account('Invest', 'PRIVATE-D', 'USD 2.55', '', 'Corporate')
  );
}

const overview = '<div><div>Overall balance</div><div>$250.00</div><div>Earnings</div><span>$25.00</span><div>Returns</div></div>' +
 '<button onclick="detail()"><h3>PRIVATE NAME</h3><div>Risk 3/7</div><div>Account Balance Earnings</div><div>$250.00</div><div>11.11%</div><div>$25.00</div></button>';
// Like the site, each panel covers the previous one, which stays mounted.
// Tab names repeat inside their accessible label. All values are invented.
const tab = (name, action) => '<div role="tab" aria-label="'+name+'" onclick="'+action+'()"><span>'+name+'</span></div>';
const investPanel = {
  detail:'<button aria-label="Go Back" onclick="leave()"></button><div>Account Stats</div><div>Net Deposits</div><div>$225.00</div>' +
    '<div>Portfolio Details</div><button onclick="details()">View details</button>' + tab('Transactions','transactions'),
  portfolio:'<button aria-label="Go Back" onclick="leave()"></button>' + tab('Target portfolio','target') + tab('Current positions','current') +
    '<div class="rows">Target breakdown TGT US Bonds 50%</div>',
  positions:'<div>Current positions</div><div>XYZ</div><div>US Bonds</div><div>90%</div><div>Units 3.40</div><div>Market Value $225.00</div>' +
    '<div>Performance +2%</div><div>USD</div><div>Cash (in USD)</div><div>10% | $25.00</div><div>Last updated: Feb 3rd 2026, 10:15 AM</div>',
  activity:'<div>Transactions</div><div>Feb 3, 2026</div><button>Dividends received $1.20</button>'
};
export const investHome = overview + '<style>.panel{position:fixed;inset:0;background:#fff;overflow:auto}</style><script>' +
  'const panels=' + JSON.stringify(investPanel) + ';' + [
  'function cover(path,body){history.pushState({}, "", path+"?accountNumber=TEST");const el=document.createElement("section");el.className="panel";el.innerHTML=body;document.body.append(el);return el}',
  'function leave(){document.querySelector(".panel:last-of-type").remove();history.pushState({}, "", "/home/invest/account-detail?accountNumber=TEST")}',
  'function detail(){cover("/home/invest/account-detail",panels.detail)}',
  'function details(){cover("/home/invest/portfolio-detail",panels.portfolio)}',
  'function target(){}',
  'function current(){document.querySelector(".panel:last-of-type .rows").innerHTML=panels.positions}',
  'function transactions(){const el=document.querySelector(".panel:last-of-type");el.innerHTML=panels.activity;' +
    'setTimeout(()=>el.insertAdjacentHTML("beforeend","<button>Deposits received $50.00</button><button>See More</button>"),150)}'
].join('\n') + '</script>';

// Like the site's long list: the first groups stay in the page, a blank gap
// replaces those scrolled past, and only nearby groups are rendered. The end
// note is always present, so it proves nothing until the list stops growing.
export const historyDates = Array.from({length:120},(_,i) =>
  new Date(Date.UTC(2026,1,3-7*i)).toISOString().slice(0,10));
// With "fills", every third date is a purchase and each row opens its own panel.
export const investHistory = (options={}) => investHome.replace('</script>',() => ';(' + (({dates,more,ending,mutate,stall,fills}) => {
  const height=60, months='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  // Every third group repeats an identical row. Neighbours share amounts.
  const group=i=>{
    const [y,m,d]=dates[i].split('-');
    if (fills) {
      const [name,total]=i===6 ? ['Assets sold','300.00'] : i%3===1 ? ['Funds invested','960.00'] : ['Dividends received',(i%4+1)+'.20'];
      return '<div style="height:'+height+'px;overflow:hidden"><div>'+months[m-1]+' '+Number(d)+', '+y+'</div>'+
        '<button onclick="fills('+i+')"><div>'+name+'</div><div>$'+total+'</div></button></div>';
    }
    const row='<button>Dividends received $'+(i%4+1)+'.20</button>';
    return '<div style="height:'+height+'px;overflow:hidden"><div>'+months[m-1]+' '+Number(d)+', '+y+'</div>'+row+(i%3?'':row)+'</div>';
  };
  window.fills=i=>{
    const [y,m,d]=dates[i].split('-'), cell=text=>'<div>'+text+'</div>';
    const [total,note,rows]=i===6 ? ['300.00','Sold 1 assets.',[['AAA','2.5','$120.00','$300.00']]] :
      i%3===1 ? ['960.00','Bought 2 assets.',[['AAA','5.0000','$110.00','$550.00'],['BB.B','4.0000','$102.50','$410.00']]] :
      [(i%4+1)+'.20','Received 1 dividend.',[['AAA','$'+(i%4+1)+'.20']]];
    if (fills==='wrong' && i===4) rows[1][3]='$409.00';
    const body=['Invest Account','PRIVATE: TEST','Date: '+months[m-1]+' '+Number(d)+', '+y,'Total Amount','$'+total,note,
      ...(rows[0].length===4 ? ['Symbol','shares','Amount/Share','Amount'] : ['Symbol','Amount']),...rows.flat()].map(cell).join('');
    const back=fills==='stuck' && i===4 ? '' : '<button aria-label="Go Back" onclick="leave()"></button>';
    cover('/home/invest/activity-detail',back+(fills==='late' ? '<div class="late"></div>' : body));
    if (fills==='late') setTimeout(()=>{document.querySelector('.late').innerHTML=body},200);
    // Going back can leave the account panel without its open list.
    if (['reset','gone'].includes(fills) && i===4 && !window.wasReset) {
      window.wasReset=true;
      const back=window.leave;
      window.leave=()=>{window.leave=back;back();const el=document.querySelector('.panel:last-of-type');
        el.innerHTML=fills==='gone' ? panels.detail.replace(/<div role="tab".*/,'') : panels.detail};
    }
    if (fills==='account') history.replaceState({},'',location.pathname+'?accountNumber=OTHER');
  };
  window.transactions=()=>{
    const panel=document.querySelector('.panel:last-of-type');
    panel.innerHTML='<div>Transactions</div><div class="list" style="height:200px;overflow:auto"></div>';
    const list=panel.querySelector('.list');
    let shown=20, loaded=more?40:dates.length;
    const render=()=>{
      const at=list.scrollTop, first=Math.max(8,Math.floor(at/height)-20);
      let html='';
      for (let i=0;i<8;i++) html+=group(i);
      html+='<div style="height:'+(first-8)*height+'px"></div>';
      for (let i=first;i<shown;i++) html+=group(i);
      if (mutate && at>2000) html=html.replaceAll('$1.20','$9.99');
      list.innerHTML=html+(loaded<dates.length?'<div role="button" onclick="seeMore()">See More</div>':ending?'<div>All records shown</div>':'');
      list.scrollTop=at;
    };
    window.seeMore=()=>{if (more==='broken') return;loaded=dates.length;shown+=10;render()};
    list.onscroll=()=>setTimeout(()=>{
      const next=Math.min(stall??loaded,loaded,Math.floor(list.scrollTop/height)+23);
      if (next>shown) shown=next;
      render();
    },40);
    render();
  };
}).toString() + ')(' + JSON.stringify({dates:historyDates,ending:true,...options}) + ');</script>');

// Local page with the visible stages of a Trade order. Never loads resources.
export const orderPage = `<main><h1>Sarwa Trade</h1><input type="search" placeholder="Search stocks and ETFs">
  <button role="tab" id="orders">Orders</button>
  <button hidden id="result"><span>XYZ</span> Example • ETF</button></main>
<script>
const root=document.querySelector('main');
const byId=id=>document.getElementById(id);
const show=(title,body)=>{root.innerHTML='<h1>'+title+'</h1>'+body};
const pair=(name,value)=>'<div><span>'+name+'</span><span>'+value+'</span></div>';
const button=(id,name)=>'<button type="button" id="'+id+'">'+name+'</button>';
byId('orders').onclick=()=>{
  show('Orders',button('open','Order details venue-123')+button('other','Order details venue-1234'));
  byId('open').onclick=()=>{
    function details(status) {
      show('Order details',pair('Order ID','venue-123')+pair('Symbol','XYZ')+pair('Order type','Limit buy')+
        pair('Quantity','2')+pair('Limit price','$10.00')+pair('Filled quantity','0.5')+
        pair('Average fill price','$9.98')+pair('Order status',status)+button('cancel','Cancel Order'));
    }
    details('Partially filled');
    byId('cancel').onclick=()=>{
      window.cancelled=(window.cancelled||0)+1;
      details('Pending cancellation');
    };
  };
};
const search=document.querySelector('input');
search.oninput=()=>byId('result').hidden=search.value!=='XYZ';
byId('result').onclick=()=> {
  show('XYZ','<div>ETF</div><button type="button" aria-haspopup="menu" id="buy">Buy</button>'+
    '<button type="button" aria-haspopup="menu" id="sell">Sell</button>');
  for (const side of ['Buy','Sell']) byId(side.toLowerCase()).onclick=()=>choose(side);
};
function choose(side) {
  show(side+' XYZ','<h2>Market Order</h2>'+button('shares',side+' in Shares')+
    button('dollars',side+' in Dollars')+'<h2>Conditional Order</h2>'+button('limit','Limit Order'));
  for (const mode of ['shares','dollars','limit']) byId(mode).onclick=()=>form(side,mode);
}
function form(side,mode) {
  const field=mode==='dollars'?'Amount in USD':'Number of shares';
  const limit=mode==='limit';
  show(side+' XYZ '+(limit?'Limit Order':mode==='shares'?'in Shares':'in Dollars'),
    '<label>'+field+'<input type="text" id="size"></label>'+
    (limit?'<label>Limit price<input type="text" id="price"></label>':'')+
    button('review','Review Order'));
  byId('review').onclick=()=> {
    const size=byId('size').value, price=byId('price')?.value;
    const details=pair('Symbol','XYZ')+pair('Order type',(limit?'Limit ':'Market ')+side.toLowerCase())+
      pair(field,(mode==='dollars'?'$':'')+size)+(limit?pair('Limit price','$'+price):'');
    show('Review Order',details+pair(side==='Buy'?'Estimated cost':'Estimated value','$20.00 USD')+
      pair('Trading fee','$1.00')+(side==='Buy'?pair('Cash available to trade','$100.00'):pair('Units Available','3'))+
      button('place','Place Order'));
    byId('place').onclick=()=> {
      window.placed=(window.placed||0)+1;
      show('Order Placed',details+pair('Order ID','venue-123')+pair('Status','Order Pending'));
    };
  };
}
</script>`;

// Like the site, the Trade list adds a page of rows at the end after each
// scroll and shows its end note only once everything is loaded.
export const tradeHistory = (options={}) => '<main><div>Transactions</div><div id="list" style="height:200px;overflow:auto"></div></main><script>(' +
  (({dates,size,ending,stall,drop}) => {
    const row=cells=>'<div style="height:30px">'+cells.map(cell=>'<div style="display:inline-block">'+cell+'</div>').join('')+'</div>';
    const rows=dates.map((date,i)=>{
      const [y,m,d]=date.split('-').map(Number);
      return row([m+'/'+d+'/'+y%100+' 09:07',...(i%5 ? ['XYZ Dividend','-','-',(i%2?'+':'-')+'$'+(i+1)+'.20'] : ['Buy XYZ','$2.00','1 share','-$2.00'])]);
    });
    const list=document.querySelector('#list');
    let shown=size, waiting=false;
    const render=()=>{
      const at=list.scrollTop;
      list.innerHTML=row(['Time','Activity Type','Price','Amount','Total Cost/Credit'])+rows.slice(drop && shown>size*2?size:0,shown).join('')+
        (ending && shown>=rows.length?'<div>All records loaded.</div>':'');
      list.scrollTop=at;
    };
    list.onscroll=()=>{
      if (waiting || shown>=(stall ?? rows.length) || list.scrollTop+list.clientHeight<list.scrollHeight-60) return;
      waiting=true;
      setTimeout(()=>{shown=Math.min(rows.length,shown+size);waiting=false;render()},300);
    };
    render();
  }).toString() + ')(' + JSON.stringify({dates:historyDates,size:25,ending:true,...options}) + ');</script>';

// Sarwa draws a chart as a picture without text. Read-only fields follow the
// pointer one frame late, on the price chart only while pressed. Another chart
// is mounted below that one. Runs inside the page.
export function drawChart({kind,points=60,conflict=false,cover=false,stuck=false,moving=false,loading=false,late=0,slow=0,empty=0,opening=0,sliding=false}) {
  if (opening) {
    // An Invest account opens as an empty panel that fills and slides in.
    const panel=document.createElement('div');panel.role='dialog';panel.textContent='Account';document.body.append(panel);
    return void setTimeout(()=>{panel.remove();window.drawChart({kind,points,sliding:true});},opening);
  }
  if (late) return void setTimeout(()=>window.drawChart({kind,points}),late);
  // Invest keeps the Home chart mounted and starts below the visible part.
  const invest=kind==='invest',price=kind==='price',names=price?['1D','1M','1Y','5Y']:['1W','1M','3M','YTD','1Y','ALL'];
  const role=price?'radio':'tab',mark=price?'aria-checked':'aria-selected';
  const field='<input readonly style="width:90px;height:16px;border:0">';
  window.clicked=0;
  const host=document.createElement('div');
  host.style.cssText='position:fixed;top:0;right:0;width:600px';
  if (invest) { host.style.cssText+=';height:260px;overflow:auto';host.role='dialog'; }
  if (sliding) host.animate([{transform:'translateX(480px)'},{transform:'none'}],{duration:900});
  document.body.append(host);
  host.innerHTML=(invest?'<canvas width="500" height="150"></canvas><div role="tablist"><div role="tab" aria-selected="true">1W</div><div role="tab">All</div></div><div style="height:400px"></div>':'')+(price?'<section style="position:absolute;top:0;z-index:-1"><input readonly value="$999.00"><canvas width="500" height="150"></canvas></section>':'')+
    '<div style="background:#fff;width:600px;height:600px"><div style="height:60px" id="fields">'+field.repeat(price?3:invest?4:7)+'</div><canvas width="500" height="150" style="display:block"></canvas>'+
    '<div role="'+(price?'radiogroup':'tablist')+'" '+(price?'aria-label="Chart period"':'')+'>'+names.map((name,i)=>'<div role="'+role+'" '+mark+'="'+!i+'" style="display:inline-block;width:50px">'+name+'</div>').join('')+'</div>'+
    '<button onclick="window.clicked++">Buy XYZ</button></div>'+(cover?'<div style="position:fixed;inset:0;background:#fff"></div>':'');
  const canvas=[...document.querySelectorAll('canvas')].at(-1),inputs=document.querySelectorAll('#fields input');
  const months='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
  let down=false,tick=0;
  const drawn=performance.now()+empty;
  let from=3000; // the first price period has other dates, the first portfolio one the last five
  const show=x=>{
    if (performance.now()<drawn) return;
    // Invest hides its figures just before the edge, even over the last point.
    if (invest && x>499) return void requestAnimationFrame(()=>inputs.forEach(input=>{input.value='';}));
    const week=from && !price?Math.max(points-5,0):0;
    const i=week+Math.round(x/500*(points-1-week)),d=new Date(Date.UTC(2026,0,5+i+(price?from:0))),value=n=>'$'+n.toFixed(2);
    const balance=value(100+i*1.25+(conflict&&x%2?1:0)+(moving&&i===points-1?++tick/100:0)),day=months[d.getUTCMonth()]+' '+d.getUTCDate()+', ';
    const list=price?[balance,'1 (1%)',day.toUpperCase()+d.getUTCFullYear()+' ']:invest?['',day+'26',balance,(i%2?'-':'')+'$'+i+'.50']:[balance,'$1.00','(1%)',day+'26',day+'26',balance,(i%2?'-':'')+'$'+i+'.50'];
    requestAnimationFrame(()=>list.forEach((text,n)=>{inputs[n].value=stuck&&n===2+!price?'':text;}));
  };
  // A price chart shows its points only after a still press of half a second.
  // Moving earlier cancels the press.
  let press;
  canvas.onmousedown=e=>{const x=e.clientX-canvas.getBoundingClientRect().x;press=setTimeout(()=>{down=true;show(x);},500);};
  // Shortly after the release it shows its summary again.
  window.onmouseup=()=>{clearTimeout(press);if (down) setTimeout(()=>{if (!down) ['$1.00','1 (1%)','TODAY'].forEach((text,n)=>{inputs[n].value=text;});},400);down=false;};
  canvas.onpointermove=e=>{if (!down) clearTimeout(press);if (down||!price) show(e.clientX-canvas.getBoundingClientRect().x);};
  for (const el of document.querySelectorAll('[role='+role+']')) el.onclick=()=>{
    for (const other of document.querySelectorAll('[role='+role+']')) other.setAttribute(mark,String(other===el));
    setTimeout(()=>{from=0;},slow);
    if (!loading) return;
    const holder=document.createElement('button');holder.style.cssText='display:block;width:500px;height:150px';
    canvas.replaceWith(holder);setTimeout(()=>holder.replaceWith(canvas),600);
  };
}
