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
