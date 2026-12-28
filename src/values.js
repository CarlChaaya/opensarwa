import { createHmac } from 'node:crypto';

export class Blocked extends Error {}

function decimal(value) {
  if (!/^-?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?$/.test(value)) return null;
  return value.replaceAll(',', '');
}

function money(value, unit) {
  if (!value) return null;
  const parts = /^(?:(USD|AED)\s*)?(-?[\d,.]+)(?:\s*(USD|AED))?$/.exec(value);
  if (!parts || (parts[1] && parts[3])) return null;
  const currency = parts[1] || parts[3] || unit;
  if (unit && currency !== unit) return null;
  const amount = decimal(parts[2]);
  return amount && ['USD', 'AED'].includes(currency) ? { amount, currency } : null;
}

function timestamp(value) {
  if (!/^\d{4}-\d{2}-\d{2}(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d))?$/.test(value)) return null;
  const date = value.slice(0, 10);
  return Number.isFinite(Date.parse(value)) && new Date(date).toISOString().startsWith(date) ? value : null;
}

const products = ['Invest', 'Save', 'Save+', 'Save Halal', 'Trade', 'Classic', 'Crypto'];
const activities = ['Buy', 'Sell', 'Dividend', 'Deposit', 'Withdrawal', 'Fee', 'Tax', 'Interest', 'Transfer'];
const states = ['Pending', 'Processing', 'Partially filled', 'Filled', 'Posted', 'Settled', 'Completed', 'Cancelled', 'Rejected', 'Failed'];

function selection(options, text) {
  return options.find(v => v.toLowerCase() === text?.toLowerCase()) ?? null;
}

function table(rows, type, preserveRepeats = false) {
  if (!rows?.length) return null;
  const result = [];
  for (const row of rows) {
    if (type === 'positions') {
      const symbol = row.symbol ?? row.ticker;
      const quantity = decimal(row.quantity);
      const market_value = money(row['market value'], row.currency);
      if (!/^[A-Z][A-Z0-9.-]{0,9}$/.test(symbol ?? '') || !quantity || !market_value) return null;
      result.push({ symbol, quantity, market_value });
    } else {
      const date = timestamp(row.date);
      const kind = selection(activities, row.type);
      const amount = money(row.amount, row.currency);
      if (!date || !kind || !amount) {
        if (preserveRepeats) continue;
        return null;
      }
      result.push({ date, kind, amount, status: selection(states, row.status) ?? 'unknown' });
    }
  }
  // Identical visible rows can be a repeat or distinct entries. Do not guess.
  const seen = new Map();
  for (const row of result) {
    const key = JSON.stringify(row);
    if (seen.has(key)) {
      if (!preserveRepeats) return null;
      row.indistinguishable = seen.get(key).indistinguishable = true;
    } else seen.set(key,row);
  }
  return result.length ? result : null;
}

export function accountAlias(product, id, key) {
  return createHmac('sha256', key).update(JSON.stringify([product, id])).digest('hex').slice(0, 16);
}

function cents(value) {
  const n = decimal(value);
  if (!n || !/^-?\d+(?:\.\d{1,2})?$/.test(n)) throw new Blocked('balance_unverified');
  const [whole, part = ''] = n.split('.');
  return BigInt(whole + part.padEnd(2, '0'));
}

function scaledAmounts(values) {
  const digits = values.map(v => Math.max(2,v.amount.split('.')[1]?.length ?? 0));
  const places = Math.max(...digits);
  const units = values.map(v => {
    const [whole,part = ''] = v.amount.split('.');
    return BigInt(whole + part.padEnd(places,'0'));
  });
  function moneyAtScale(total) {
    const raw=(total<0n ? -total : total).toString().padStart(places+1,'0');
    const amount=(total<0n ? '-' : '')+raw.slice(0,-places)+'.'+raw.slice(-places);
    return {amount,currency:values[0].currency};
  }
  return {units, digits, places, moneyAtScale};
}

export function visibleCashTotal(accounts) {
  const values=accounts.map(a=>a.cash);
  if (!values.length || values.some(v=>!v || v.currency!==values[0]?.currency)) return null;
  const {units,moneyAtScale}=scaledAmounts(values);
  return moneyAtScale(units.reduce((sum,n)=>sum+n,0n));
}

// Use only exact, independently labeled dollar figures from one Trade view.
// Check the deposit basis against the approved Home card, never the holdings.
export function tradeEquity(balance,earnings,netDeposits,totalReturn) {
  const values=[balance,earnings,netDeposits,totalReturn];
  if (!values.every(v=>v?.currency==='USD' && /^-?\d+(?:\.\d{1,2})?$/.test(v.amount))) return null;
  const {units:[home,gain,net,profit],moneyAtScale}=scaledAmounts(values);
  return home-gain===net ? moneyAtScale(net+profit) : null;
}

// Compare the balance and all its components at one integer scale. Keep
// the signed gap separate from the rounding decision, even on a match.
export function comparePositions(account) {
  const unknown = {matched:null,difference:null};
  if (!account.positions?.length || !account.cash || !account.balance) return unknown;
  const values = [account.balance,account.cash,...account.positions.map(p => p.market_value)];
  if (values.some(v => !v || v.currency !== account.balance.currency)) return unknown;
  const {units, digits, places, moneyAtScale}=scaledAmounts(values);
  const gap = units.slice(1).reduce((total,n) => total - n,units[0]);
  const magnitude = gap < 0n ? -gap : gap;
  const tolerance = digits.reduce((total,d) => total + 10n ** BigInt(places - d),0n);
  return {matched:2n*magnitude <= tolerance,difference:moneyAtScale(gap)};
}

// Preserve the original snapshot's USD-only contract.
export function reconcilePositions(account, extended = false) {
  if (extended) return comparePositions(account).matched;
  if (!account.positions?.length || !account.cash) return null;
  const amounts = [account.cash, ...account.positions.map(p => p.market_value)];
  if ([account.balance, ...amounts].some(v => v?.currency !== 'USD')) return null;
  const gap = cents(account.balance.amount) - amounts.reduce((sum, v) => sum + cents(v.amount), 0n);
  return 2n * (gap < 0 ? -gap : gap) <= BigInt(amounts.length + 1);
}

// Keep free text, account identifiers and unrecognized fields out of the result.
export function summarize(cards, key, summary = {}, scope = 'snapshot') {
  const aliases = new Set();
  const accounts = cards.map(({ fields, positions, activity }) => {
    const product = selection(products, fields.product?.replace(/^Sarwa\s+/i, ''));
    const id = fields['account number'] || fields['account id'] || fields['account name'] || fields['portfolio name'];
    if (!product || !id || /^(?:[-*•…\s]+|loading|n\/a|unknown)$/i.test(id)) throw new Blocked('identity_unverified');
    const alias = accountAlias(product, id, key);
    if (aliases.has(alias)) throw new Blocked('duplicate_account');
    aliases.add(alias);
    const balances = [fields.balance, fields['account value'], fields['portfolio value']].filter(v => v !== undefined);
    if (balances.length !== 1) throw new Blocked('balance_unverified');
    const account = {
      alias, product,
      ownership: selection(['Individual', 'Joint', 'Corporate'], fields.ownership) ?? 'unknown',
      balance: money(balances[0], fields.currency),
      earnings: money(fields.earnings, fields.currency),
      return_percent: decimal(fields.returns),
      risk_out_of_seven: /^[1-7]$/.test(fields.risk) ? Number(fields.risk) : null,
      cash: money(fields.cash, fields.currency),
      net_deposits: null,
      invested_value: money(fields['invested value'], fields.currency),
      buying_power: money(fields['buying power'], fields.currency),
      available_to_withdraw: money(fields['available to withdraw'], fields.currency),
      valuation_time: timestamp(fields['as of'] ?? fields['valuation date']),
      fees: money(fields.fees, fields.currency),
      positions: table(positions, 'positions'),
      activity: table(activity, 'activity', ['activity','verify','portfolio_activity'].includes(scope))
    };
    if (scope === 'details') {
      const unsettled = [fields['unsettled cash'],fields['unsettled funds']].filter(v => v !== undefined);
      account.unsettled_cash = unsettled.length === 1 ? money(unsettled[0],fields.currency) : null;
    }
    if ((['activity','verify','portfolio_activity'].includes(scope)) && activity) {
      account.activityReport = {observed:activity.length,unsupported:activity.length - (account.activity?.length ?? 0)};
    }
    account.coverage = { ownership: account.ownership === 'unknown' ? 'unknown' : 'visible' };
    if (scope === 'details') account.coverage.unsettled_cash = account.unsettled_cash ? 'visible' : 'unknown';
    for (const name of ['balance', 'earnings', 'return_percent', 'risk_out_of_seven', 'net_deposits', 'cash', 'invested_value', 'buying_power', 'available_to_withdraw', 'valuation_time', 'fees']) {
      account.coverage[name] = account[name] ? 'visible' : 'unknown';
    }
    for (const name of ['positions', 'activity']) {
      account.coverage[name] = account[name] ? 'visible_rows_only' : 'unknown';
    }
    return account;
  });
  if (!accounts.length || accounts.some(a => !a.balance)) throw new Blocked('balance_unverified');
  const inventory = { visible_count: accounts.length, completeness: 'unverified' };
  if (summary.overall !== undefined) {
    // Compare the displayed amounts as integer cents. This check never
    // substitutes an aggregate for a missing account or fills in missing cash.
    const sum = field => accounts.reduce((total, a) => total + cents(a[field]?.amount), 0n);
    if (sum('balance') !== cents(summary.overall)) {
      throw new Blocked(scope === 'snapshot' ? 'incomplete_inventory' : 'balance_mismatch');
    }
    inventory.home_balance_reconciled = true;
    inventory.home_earnings_reconciled = sum('earnings') === cents(summary.earnings);
    if (scope === 'details' && !inventory.home_earnings_reconciled) {
      for (const account of accounts) {
        account.earnings = null;
        account.coverage.earnings = 'unknown';
      }
    }
  }
  return {
    status: 'partial',
    scope: 'visible_accounts_only',
    inventory,
    ...(scope === 'snapshot' ? {} : {
      overall_balance: inventory.home_balance_reconciled ? money(summary.overall, 'USD') : null
    }),
    retrieved_at: new Date().toISOString(),
    accounts
  };
}
