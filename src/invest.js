function text(tokens) {
  if (!Array.isArray(tokens) || !tokens.every(t => typeof t === 'string')) return '';
  return tokens.join(' ').replace(/\s+/g, ' ').replaceAll('−', '-').trim();
}

const decimal = s => /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(s) ? s.replaceAll(',', '') : null;
const weight = s => /^(?:\d{1,2}(?:\.\d+)?|100(?:\.0+)?)$/.test(s);
const usd = amount => ({ amount, currency: 'USD' });

export function investPositions(tokens) {
  let rest = text(tokens).replace(/^(?:Current positions )+/, '');
  const positions = [];
  const row = /^([A-Z]{1,6}(?:[.-][A-Z]{1,2})?) (?:US Stocks|Developed Markets Stocks|Emerging Markets Stocks|Bitcoin|US Real Estate|US Bonds|Global Bonds) ([\d.]+) *% Units ([\d,.]+) Market Value \$ *([\d,.]+) Performance ([+-]?) *([\d.]+) *% /;
  let match;
  while ((match = row.exec(rest))) {
    const [line, symbol, percent, units, value, sign, performance] = match;
    if (symbol === 'USD' || positions.some(p => p.symbol === symbol) || !weight(percent) ||
        !decimal(units) || !decimal(value) || !decimal(performance)) return null;
    positions.push({
      symbol, quantity: decimal(units), market_value: usd(decimal(value)),
      weight_percent: percent, performance_percent: (sign === '-' ? '-' : '') + performance
    });
    rest = rest.slice(line.length);
  }
  const cash = /^USD Cash \(in USD\) ([\d.]+) *% *\| *\$ *([\d,.]+)(?: |$)/.exec(rest);
  if (!positions.length || !cash || !weight(cash[1]) || !decimal(cash[2])) return null;
  // Allow explanatory prose after cash, but never silently drop another row.
  if (/[$%]|\b(?:Units|Market Value|Performance|Current positions|USD Cash)\b/.test(rest.slice(cash[0].length))) return null;
  return { cash: usd(decimal(cash[2])), positions };
}

const months = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ');
const kinds = {
  'Dividends received': 'Dividend',
  'Funds invested': 'Funds invested',
  'Sarwa management fee': 'Management fee',
  'Deposits received': 'Deposit',
  'Assets sold': 'Sell',
  'Rewards/refunds received': 'Reward'
};
const event = new RegExp('^(' + Object.keys(kinds).join('|') + ') ([+-]?) *\\$ *([\\d,.]+)(?: |$)');

export function investActivity(tokens) {
  let rest = text(tokens).replace(/^(?:Transactions )+/, '');
  const rows = [], seen = new Map();
  let date, awaitingRow = false;
  while (rest) {
    const stamp = /^([A-Z][a-z]{2}) (\d{1,2}) *, (\d{4}) /.exec(rest);
    if (stamp) {
      const month = months.indexOf(stamp[1]) + 1;
      if (!month || awaitingRow) return null;
      date = stamp[3] + '-' + String(month).padStart(2, '0') + '-' + stamp[2].padStart(2, '0');
      if (!Number.isFinite(Date.parse(date)) || !new Date(date).toISOString().startsWith(date)) return null;
      rest = rest.slice(stamp[0].length);
      awaitingRow = true;
      continue;
    }
    const row = event.exec(rest);
    if (!date || !row || !decimal(row[3])) return null;
    const kind = kinds[row[1]];
    if ((kind === 'Management fee') !== (row[2] === '-')) return null;
    const amount = usd((row[2] === '-' ? '-' : '') + decimal(row[3]));
    const item = { date, kind, amount, status: 'unknown' };
    const key = JSON.stringify(item);
    const earlier = seen.get(key);
    if (earlier) earlier.indistinguishable = item.indistinguishable = true;
    else seen.set(key, item);
    rows.push(item);
    rest = rest.slice(row[0].length);
    awaitingRow = false;
  }
  return rows.length && !awaitingRow ? rows : null;
}
