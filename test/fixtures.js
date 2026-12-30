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
