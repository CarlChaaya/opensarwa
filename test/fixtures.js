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
export const investHome = overview + '<script>' + [
  'function detail(){history.pushState({}, "", "/home/invest/account-detail?accountNumber=TEST");document.body.innerHTML=' +
  JSON.stringify('<section><div>Account Stats</div><div>Net Deposits</div><div>$225.00</div>' +
  '<div>Portfolio Details</div><button onclick="details()">View details</button>' +
  '<button aria-label="transactions" role="tab" onclick="transactions()">Transactions</button></section>') + '}',
  'function details(){history.pushState({}, "", "/home/invest/portfolio-detail?accountNumber=TEST");document.body.innerHTML='+
  JSON.stringify('<button onclick="detail()">Go Back</button><button role="tab" aria-label="current_positions" onclick="current()">Current positions</button><div id="panel">Target portfolio 50%</div>') + '}',
  'function current(){document.getElementById("panel").innerHTML='+
  JSON.stringify('<div>XYZ</div><div>US Bonds</div><div>90%</div><div>Units 3.40</div><div>Market Value $225.00</div><div>Performance +2%</div>' +
  '<div>USD</div><div>Cash (in USD)</div><div>10% | $25.00</div>') + '}',
  'function transactions(){document.body.innerHTML=' +
  JSON.stringify('<div>Transactions</div><div>Feb 3, 2026</div><button>Dividends received $1.20</button>') +
  ';setTimeout(()=>document.body.innerHTML += "<button>Deposits received $50.00</button>",150)}'
].join('\n') + '</script>';
