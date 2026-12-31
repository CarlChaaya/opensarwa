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
// The rows that open a list of funds, by the note in their own panel.
export const breakdowns = { 'Funds invested':'Bought',Sell:'Sold',Dividend:'Received' };
export const rowLabel = kind => Object.keys(kinds).find(name => kinds[name] === kind);
const event = new RegExp('^(' + Object.keys(kinds).join('|') + ') ([+-]?) *\\$ *([\\d,.]+)(?: |$)');

const calendar = (month, day, year) => {
  const m = months.indexOf(month) + 1;
  return m ? year + '-' + String(m).padStart(2,'0') + '-' + day.padStart(2,'0') : null;
};

// Read the panel behind one row. Its date, total and count must match the row,
// each amount must follow from its shares and price, and together they must
// make up the total exactly. Otherwise nothing from the panel is used.
export function investFills(text, row) {
  const head = /^Date: ([A-Z][a-z]{2}) (\d{1,2}) ?, (\d{4}) Total Amount [+-]?\$ ?([\d,.]+) (Bought|Sold|Received) (\d+) (?:\6 )?(assets?|dividends?)\. (Symbol shares Amount\/Share Amount|Symbol Amount) /i
    .exec(text ?? '');
  if (!head) return null;
  const [line,month,day,year,total,verb,count,noun,columns] = head, priced = columns.includes('/');
  if (calendar(month,day,year) !== row.date || decimal(total) !== row.amount.amount.replace('-','') ||
      verb !== breakdowns[row.kind] || (row.kind === 'Dividend') !== /^dividend/i.test(noun) || (row.kind === 'Dividend') === priced) return null;
  const symbol = '([A-Z]{1,6}(?:[.-][A-Z]{1,2})?)', sum = '\\$ ?([\\d,.]+)';
  const fill = new RegExp('^' + symbol + (priced ? ' ([\\d,.]+) ' + sum : '') + ' ' + sum + '(?: |$)');
  const fills = [];
  let rest = text.slice(line.length).trim();
  while (rest) {
    const match = fill.exec(rest);
    if (!match) return null;
    const values = match.slice(2).map(decimal), [amount,price,quantity] = [...values].reverse();
    if (values.includes(null) || !/^\d+\.\d{2}$/.test(amount)) return null;
    if (priced && !agrees(quantity,price,amount)) return null;
    fills.push({ symbol:match[1],...(priced && { quantity,price:usd(price) }),amount:usd(amount) });
    rest = rest.slice(match[0].length);
  }
  const cents = amount => BigInt(amount.replace('.',''));
  const whole = decimal(total);
  // A fund bought in parts has several lines. The count can be of either.
  return [fills.length,new Set(fills.map(f => f.symbol)).size].includes(Number(count)) && /^\d+\.\d{2}$/.test(whole) &&
    fills.reduce((left,f) => left - cents(f.amount.amount),cents(whole)) === 0n ? fills : null;
}

// Each displayed figure can be off by half of its last digit.
function agrees(quantity, price, amount) {
  const half = n => 0.5*10**-(n.split('.')[1]?.length ?? 0);
  const [q,p,a] = [quantity,price,amount].map(Number);
  return q > 0 && Math.abs(q*p - a) <= half(quantity)*p + half(price)*q + half(amount) + 1e-6*a;
}

// Split a list into one text per date heading.
export const dateGroups = list => list.replaceAll('−','-').split(/ (?=[A-Z][a-z]{2} \d{1,2} *, \d{4} )/);
const heading = group => /^[A-Z][a-z]{2} \d{1,2} *, \d{4}/.exec(group)?.[0];

// Join a later piece of the list onto the groups already read. Both must share
// a date and agree on every group from there on. Only the last known group may
// have gained rows. Returns null if they do not line up.
export function joinGroups(known, next) {
  const from = heading(next[0]) ? known.findIndex(group => heading(group) === heading(next[0])) : -1;
  if (from < 0) return null;
  const shared = known.slice(from), last = shared.length - 1;
  if (next.length < shared.length || !shared.every((group,i) => next[i] === group ||
      (i === last && next[i].startsWith(group + ' ')))) return null;
  return [...known.slice(0,from),...next];
}

// Each date must appear once, newest first. Otherwise the pieces could have
// been joined in the wrong place.
export function investHistory(groups) {
  const rows = investActivity([groups.join(' ')]);
  if (!rows) return null;
  const dates = [...new Set(rows.map(row => row.date))];
  return dates.length === groups.length && dates.every((date,i) => !i || date < dates[i - 1]) ? rows : null;
}

export function investActivity(tokens) {
  let rest = text(tokens).replace(/^(?:Transactions )+/, '');
  const rows = [], seen = new Map();
  let date, awaitingRow = false;
  while (rest) {
    const stamp = /^([A-Z][a-z]{2}) (\d{1,2}) *, (\d{4}) /.exec(rest);
    if (stamp) {
      date = calendar(...stamp.slice(1));
      if (!date || awaitingRow) return null;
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
