import { z } from 'zod';
import { input, money, operation } from './contracts.js';
import { activityKinds, activityStatuses, displayedDate, fills as fundList, instrument } from './reads.js';

// Checks statements the user provides. Nothing here opens a browser, reads an
// account or stores a record.
const places = 12;
const scale = 10n ** BigInt(places);
const amount = z.string().regex(/^-?\d{1,18}(?:\.\d{1,12})?$/);
const cash = z.strictObject({ amount,currency:money.shape.currency });
const reference = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/);
const kinds = [...activityKinds,'Reinvestment','Split'];
const purchases = ['Buy','Reinvestment','Funds invested'];
const outflows = [...purchases,'Withdrawal','Fee','Management fee','Tax'];
const dated = v => !v.from || !v.to || v.from <= v.to;

const entry = z.strictObject({
  date:displayedDate, time:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  kind:z.enum(kinds), status:z.enum(activityStatuses).optional(),
  amount:cash.optional().describe('Cash total as displayed. Purchases, fees, taxes and withdrawals always count as money out.'),
  net:cash.optional().describe('Signed cash total from a statement, negative for money out. Use instead of amount.'),
  gross:cash.optional().describe('Price times quantity, before commission and tax.'),
  commission:cash.optional(), tax:cash.optional(),
  symbol:instrument.optional(), quantity:amount.optional(), price:cash.optional(),
  quantity_after:amount.optional().describe('Holding printed after this entry.'),
  closes_position:z.boolean().optional().describe('True only if the document says the position was closed.'),
  reference:reference.optional().describe('Transaction number from the document.'),
  parent:reference.optional().describe('Reference of the deployment or order this fill belongs to.'),
  fills:fundList.optional(),
  indistinguishable:z.literal(true).optional()
}).refine(e => !e.amount || !e.net,'Give amount or net for an entry, not both.')
  .refine(e => e.kind !== 'Split' || (e.symbol && e.quantity_after),'A Split needs symbol and quantity_after.')
  .refine(e => !e.net || !(purchases.includes(e.kind) ? /^[1-9]|^0.*[1-9]/ : e.kind === 'Sell' ? /^-.*[1-9]/ : /^$/).test(e.net.amount),
    'The net amount of a purchase is negative and of a sale positive.');

const holding = z.strictObject({ symbol:instrument,quantity:amount });
const once = rows => !rows || new Set(rows.map(r => r.symbol)).size === rows.length;
const source = z.strictObject({
  from:z.iso.date(),to:z.iso.date(),
  complete:z.boolean().describe('True only if this document or read holds every entry in its dates.'),
  truncated:z.boolean().nullable().optional(),
  covered_from:z.iso.date().nullable().optional().describe('From activities list coverage.'),
  entries:z.array(entry).max(5000)
}).refine(dated,'Invalid date range.');

const book = z.strictObject({
  account:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/).describe('Your own label or an account ID. Never an account number.'),
  state:z.enum(['open','closed','unknown']).default('unknown'),
  currency:money.shape.currency, from:z.iso.date(), to:z.iso.date(),
  opening_cash:cash.nullable().describe('Cash at the start of "from", as printed. Null if no document shows it.'),
  closing_cash:cash.nullable().describe('Cash at the end of "to", as printed or read.'),
  opening_positions:z.array(holding.extend({ cost:cash.optional() })).max(500).refine(once,'List each symbol once.').nullable()
    .describe('Holdings at the start of "from". An empty list means none. Null means unknown.'),
  closing_positions:z.array(holding).max(500).refine(once,'List each symbol once.').optional(),
  sources:z.array(source).min(1).max(50)
}).refine(dated,'Invalid date range.').refine(b => {
  const values = [b.opening_cash,b.closing_cash,...(b.opening_positions ?? []).map(p => p.cost),
    ...b.sources.flatMap(s => s.entries.flatMap(e => [...(e.fills ?? []).flatMap(f => [f.amount,f.price]),e.amount,e.net,e.gross,e.commission,e.tax,e.price]))];
  return values.every(v => !v || v.currency === b.currency);
},'Keep each currency in its own account entry.');

const params = input({ accounts:z.array(book).min(1).max(20) })
  .refine(({ accounts }) => new Set(accounts.map(b => b.account + ' ' + b.currency)).size === accounts.length,
    'List each account and currency once, with all its sources.');

const units = text => {
  const [whole,part = ''] = text.replace('-','').split('.');
  const n = BigInt(whole + part.padEnd(places,'0'));
  return text.startsWith('-') ? -n : n;
};
const size = n => n < 0n ? -n : n;
const sum = values => values.reduce((total,n) => total + n,0n);
function text(n, digits = 0) {
  const raw = size(n).toString().padStart(places + 1,'0');
  const part = raw.slice(-places).replace(/0+$/,'').padEnd(digits,'0');
  return (n < 0n ? '-' : '') + raw.slice(0,-places) + (part && '.' + part);
}
// Half of the last displayed digit. A whole number is taken as exact.
const rounding = quantity => {
  const digits = quantity.split('.')[1]?.length;
  return digits ? scale / 10n ** BigInt(digits) / 2n : 0n;
};

// Signed cash of one entry. Null if the document does not settle it.
function effect(e) {
  const trade = [...purchases,'Sell'].includes(e.kind), sign = purchases.includes(e.kind) ? -1n : 1n;
  const parts = trade && e.gross && e.commission && e.tax ?
    sign*size(units(e.gross.amount)) - size(units(e.commission.amount)) - size(units(e.tax.amount)) : null;
  const shown = e.net ? units(e.net.amount) : !e.amount ? null :
    outflows.includes(e.kind) ? -size(units(e.amount.amount)) : units(e.amount.amount);
  if (shown === null && parts === null) {
    return e.kind === 'Split' || (e.kind === 'Transfer' && e.symbol) ? { cash:0n } : { cash:null,problem:'cash_amount' };
  }
  if (shown !== null && parts !== null && shown !== parts) return { cash:null,problem:'amounts_disagree' };
  return { cash:shown ?? parts };
}

// Combine sources without losing equal entries or counting a replayed one
// again. A reference decides. Without one, keep as many equal rows as a single
// source shows, or more if the displayed times differ.
function merge(sources) {
  const groups = new Map(), known = new Map(), conflicts = new Set();
  const report = { indistinguishable:0,merged_without_reference:0 };
  sources.forEach(({ entries },index) => {
    for (const row of entries) {
      const e = { ...row,date:row.date.slice(0,10),status:row.status ?? 'unknown',...effect(row) };
      const key = JSON.stringify([e.date,e.kind,e.symbol,e.cash === null ? [e.quantity,e.gross?.amount] : text(e.cash)]);
      const earlier = e.reference && known.get(e.reference);
      if (earlier && earlier.key !== key) { conflicts.add(e.reference); continue; }
      if (earlier) {
        const { status } = earlier.e;
        Object.assign(earlier.e,e,{ status:e.status === 'unknown' ? status : e.status });
        earlier.seen.add(index);
        continue;
      }
      const item = { e,key,seen:new Set([index]) };
      if (e.reference) known.set(e.reference,item);
      groups.set(key,[...(groups.get(key) ?? []),item]);
    }
  });
  const entries = [];
  for (const items of groups.values()) {
    const most = rows => Math.max(0,...sources.map((_,i) => rows.filter(r => r.seen.has(i)).length));
    const at = time => items.filter(r => r.e.time === time);
    const times = [...new Set(items.map(r => r.e.time))].filter(Boolean);
    const kept = items.filter(r => r.e.reference);
    // Prefer the most detailed row, then the latest source.
    const spare = items.filter(r => !r.e.reference).reverse()
      .sort((a,b) => Object.keys(b.e).length - Object.keys(a.e).length);
    const take = (count, fits) => {
      while (count-- > 0) {
        const next = spare.findIndex(fits);
        if (next < 0) return;
        kept.push(...spare.splice(next,1));
      }
    };
    for (const time of times) take(most(at(time)) - kept.filter(r => r.e.time === time).length,r => r.e.time === time);
    take(most(items) - kept.length,() => true);
    report.merged_without_reference += spare.length;
    report.indistinguishable += kept.filter(r => !r.e.reference &&
      kept.some(other => other !== r && other.e.time === r.e.time)).length;
    entries.push(...kept.map(r => r.e));
  }
  return { entries,conflicts:[...conflicts],report };
}

const shift = (date, days) => new Date(Date.parse(date) + days*864e5).toISOString().slice(0,10);

// Dates of the period that no complete source covers.
function gaps({ from,to,sources }) {
  const covered = sources.map(s => [s.complete && !s.truncated ? s.from : s.covered_from,s.to])
    .filter(([start,end]) => start && start <= end).sort((a,b) => a[0] < b[0] ? -1 : 1);
  const open = [];
  let next = from;
  for (const [start,end] of covered) {
    if (next > to || start > to) break;
    if (start > next) open.push({ from:next,to:shift(start,-1) });
    if (end >= next) next = shift(end,1);
  }
  if (next <= to) open.push({ from:next,to });
  return open;
}

const zero = value => value !== undefined && units(value) === 0n;
const exits = e => e.closes_position === true || zero(e.quantity_after);

// Follow one symbol. Cost is known only while every purchase since the last
// proven exit is. A partial sale would need a disposal method, so it is not.
function follow(symbol, rows, opening, uncovered, unassigned) {
  const held = opening?.find(p => p.symbol === symbol);
  const state = !opening ? { quantity:null,cost:null,fees:null,reason:'opening_positions' } :
    held ? { quantity:units(held.quantity),cost:held.cost ? units(held.cost.amount) : null,fees:null,...(!held.cost && { reason:'opening_cost' }) } :
    { quantity:0n,cost:0n,fees:0n };
  let slack = held ? rounding(held.quantity) : 0n, since = '';
  const lose = (reason, quantity) => {
    if (state.cost !== null) state.reason = reason;
    state.cost = state.fees = null;
    if (quantity) state.quantity = null;
  };
  const near = (a, b) => size(a - b) <= slack;
  for (const e of rows) {
    const sale = e.kind === 'Sell', moved = e.quantity === undefined ? null : units(e.quantity);
    if (e.kind === 'Split') { state.quantity = units(e.quantity_after); slack = rounding(e.quantity_after); continue; }
    if (e.quantity) slack += rounding(e.quantity);
    if (state.quantity !== null) state.quantity = moved === null ? null : state.quantity + (sale ? -size(moved) : moved);
    if (exits(e)) {
      const agrees = state.quantity === null || near(state.quantity,0n);
      Object.assign(state,{ quantity:0n,cost:0n,fees:0n,reason:undefined });
      slack = 0n;
      since = e.date;
      if (!agrees) lose('quantity_mismatch');
      continue;
    }
    if (e.quantity_after !== undefined) {
      const after = units(e.quantity_after);
      slack += rounding(e.quantity_after);
      if (state.quantity !== null && !near(state.quantity,after)) lose('quantity_mismatch');
      state.quantity = after;
      slack = rounding(e.quantity_after);
    }
    if (sale) {
      lose(state.quantity !== null && near(state.quantity,0n) ? 'exit_unproven' :
        state.quantity !== null && state.quantity < 0n ? 'quantity_mismatch' : 'disposal_method');
    } else if (e.kind === 'Transfer') lose('transfer_cost');
    else if (e.cash === null) lose(e.problem);
    else if (state.cost !== null) {
      state.cost -= e.cash;
      state.fees = state.fees === null || !e.commission || !e.tax ? null :
        state.fees + size(units(e.commission.amount)) + size(units(e.tax.amount));
    }
  }
  const days = Map.groupBy(rows,e => e.date);
  for (const [date,day] of days) {
    const mixed = new Set(day.map(e => e.kind)).size > 1;
    if (date >= since && mixed && (day.some(e => !e.time) || new Set(day.map(e => e.time)).size < day.length)) {
      lose('order_unclear',true);
      state.reason = 'order_unclear';
    }
  }
  if (unassigned.some(p => p.date >= since && (!p.symbol || p.symbol === symbol))) lose('executions',true);
  if (uncovered.some(gap => gap.to >= since)) lose('activity',true);
  return { state,slack,lose };
}

const pending = ['Pending','Processing','Partially filled','Filled'], unexecuted = ['Pending','Processing'];
const failed = ['Cancelled','Rejected','Failed'];
const groups = { Deposit:'deposits',Withdrawal:'withdrawals',Transfer:'transfers','Funds invested':'deployments',
  Buy:'purchases',Reinvestment:'purchases',Sell:'sales',Dividend:'dividends',Interest:'interest',Reward:'rewards',
  Fee:'fees','Management fee':'fees',Tax:'taxes' };
const movementNames = [...new Set(Object.values(groups))];

function reconcile(b) {
  const usd = n => ({ amount:text(n,2),currency:b.currency });
  const { entries:all,conflicts,report } = merge(b.sources);
  const inside = all.filter(e => e.date >= b.from && e.date <= b.to);
  const entries = inside.filter(e => !failed.includes(e.status));
  const uncovered = gaps(b), missing = [];
  const need = (code, more) => missing.push({ code,...more });
  if (!b.opening_cash) need('opening_cash',{ from:b.from });
  if (!b.closing_cash) need('closing_cash',{ to:b.to });
  if (!b.opening_positions) need('opening_positions',{ from:b.from });
  for (const gap of uncovered) need('activity',gap);

  // A fill explains its parent. Only the parent moves cash.
  const parents = new Map(entries.filter(e => e.reference).map(e => [e.reference,e]));
  const fills = Map.groupBy(entries.filter(e => parents.has(e.parent)),e => e.parent);
  // Rows read with fills carry theirs. Linked entries take precedence.
  const carried = new Map(entries.filter(e => e.fills && !e.symbol && !fills.has(e.reference) && ['Funds invested','Sell'].includes(e.kind))
    .map(e => [e,e.fills.map(f => {
      const kind = e.kind === 'Sell' ? 'Sell' : 'Buy', paid = size(units(f.amount.amount));
      return { ...f,date:e.date,time:e.time,kind,status:e.status,cash:kind === 'Buy' ? -paid : paid };
    })]));
  for (const name of fills.keys()) if (parents.has(parents.get(name).parent)) conflicts.push(name);
  for (const name of new Set(conflicts)) need('reference_conflict',{ reference:name });
  const unassigned = [];
  for (const e of entries) {
    const own = fills.get(e.reference) ?? carried.get(e);
    const bundle = !e.symbol && ['Funds invested','Sell'].includes(e.kind);
    if (e.problem) need(e.problem,{ from:e.date,to:e.date,...(e.symbol && { symbol:e.symbol }),...(e.reference && { reference:e.reference }) });
    if ((!own && !bundle) || unexecuted.includes(e.status) || e.parent) continue;
    const known = e.cash !== null && (own ?? []).every(f => f.cash !== null);
    const left = known ? e.cash - sum((own ?? []).map(f => f.cash)) : null;
    if (left === 0n) continue;
    unassigned.push(e);
    need('executions',{ from:e.date,to:e.date,...(e.reference && { reference:e.reference }),...(left !== null && { amount:usd(left) }) });
  }

  const movements = Object.fromEntries(movementNames.map(name => [name,0n]));
  const counted = entries.filter(e => !parents.has(e.parent) && e.kind !== 'Split');
  const settled = counted.filter(e => !pending.includes(e.status)), waiting = counted.filter(e => pending.includes(e.status));
  for (const e of settled) {
    if (e.cash === null) continue;
    const commission = e.commission ? size(units(e.commission.amount)) : 0n;
    const tax = e.tax ? size(units(e.tax.amount)) : 0n;
    movements[groups[e.kind]] += e.cash + commission + tax;
    movements.fees -= commission;
    movements.taxes -= tax;
  }
  const certain = !conflicts.length && settled.every(e => e.cash !== null);
  const expected = b.opening_cash && certain ? units(b.opening_cash.amount) + sum(settled.map(e => e.cash)) : null;
  const residual = expected === null || !b.closing_cash ? null : units(b.closing_cash.amount) - expected;

  // Newest-first lists and statements sort the same way. An exit is last
  // among sales shown at the same time.
  const trades = [...entries,...[...carried.values()].flat()].filter(e => e.symbol && !fills.has(e.reference) && !unexecuted.includes(e.status) &&
    ['Buy','Sell','Reinvestment','Split','Transfer'].includes(e.kind));
  const order = e => e.date + (e.time ?? '') + (exits(e) ? '~' : '');
  trades.sort((a,z) => order(a) < order(z) ? -1 : order(a) > order(z) ? 1 : 0);
  const symbols = [...new Set([...(b.opening_positions ?? []),...trades,...(b.closing_positions ?? [])].map(p => p.symbol))].sort();
  const positions = symbols.map(symbol => {
    const { state:p,slack,lose } = follow(symbol,trades.filter(e => e.symbol === symbol),b.opening_positions,uncovered,unassigned);
    const closing = b.closing_positions?.find(c => c.symbol === symbol)?.quantity ?? (b.closing_positions && '0');
    const difference = closing === undefined || p.quantity === null ? null : units(closing) - p.quantity;
    if (difference !== null && size(difference) > slack + rounding(closing)) lose('quantity_mismatch');
    if (conflicts.length) lose('reference_conflict');
    return { symbol,quantity:p.quantity === null ? null : text(p.quantity),
      ...(closing !== undefined && { closing_quantity:closing,quantity_difference:difference === null ? null : text(difference) }),
      cost:p.cost === null ? null : usd(p.cost),fees:p.fees === null ? null : usd(p.fees),...(p.reason && { reason:p.reason }) };
  });

  return {
    account:b.account,state:b.state,currency:b.currency,period:{ from:b.from,to:b.to },
    coverage:{ complete:!uncovered.length,uncovered,entries:inside.length,outside_period:all.length - inside.length,
      ...report,assumed_settled:settled.filter(e => e.status === 'unknown').length },
    cash:{
      status:residual === null ? 'unknown' : uncovered.length ? 'unverified' : residual === 0n ? 'matched' : 'unexplained',
      opening:b.opening_cash && usd(units(b.opening_cash.amount)),closing:b.closing_cash && usd(units(b.closing_cash.amount)),
      expected:expected === null ? null : usd(expected),residual:residual === null ? null : usd(residual),
      net_contributed:usd(movements.deposits + movements.withdrawals + movements.transfers),
      movements:Object.fromEntries(Object.entries(movements).map(([name,n]) => [name,usd(n)])),
      unsettled:waiting.some(e => e.cash === null) ? null : usd(sum(waiting.map(e => e.cash)))
    },
    positions,missing
  };
}

const count = z.int().nonnegative();
const reasons = ['opening_positions','opening_cost','activity','executions','cash_amount','amounts_disagree','reference_conflict',
  'quantity_mismatch','exit_unproven','disposal_method','transfer_cost','order_unclear'];
const range = z.strictObject({ from:z.iso.date(),to:z.iso.date() });

export const reconcileOperation = operation({
  command:'reconcile',name:'sarwa_reconcile_statements',params,partial:false,
  description:'Check statement or activity records the user provides, on this computer only. Compares opening cash, movements and closing cash per account and currency, and works out purchase cost where the records prove it. Rows from activities list fit as entries. Never fill a gap or invent an amount. Use null for anything a document does not print.',
  data:z.strictObject({ source:z.literal('statements'),accounts:z.array(z.strictObject({
    account:book.shape.account,state:z.enum(['open','closed','unknown']),currency:money.shape.currency,period:range,
    coverage:z.strictObject({ complete:z.boolean(),uncovered:z.array(range),entries:count,outside_period:count,
      indistinguishable:count.describe('Equal entries kept because one source shows them all.'),
      merged_without_reference:count.describe('Entries treated as repeats of another source without a reference to prove it.'),
      assumed_settled:count.describe('Entries without a status, counted as settled.') }),
    cash:z.strictObject({ status:z.enum(['matched','unexplained','unverified','unknown']),
      opening:money.nullable(),closing:money.nullable(),expected:money.nullable(),
      residual:money.nullable().describe('Closing minus expected cash. Never a transaction.'),
      net_contributed:money.describe('Deposits, withdrawals and cash transfers only.'),
      movements:z.strictObject(Object.fromEntries(movementNames.map(name => [name,money]))),
      unsettled:money.nullable() }),
    positions:z.array(z.strictObject({ symbol:instrument,quantity:amount.nullable(),closing_quantity:amount.optional(),
      quantity_difference:amount.nullable().optional(),
      cost:money.nullable().describe('Purchase debits since the last proven exit, including fees.'),
      fees:money.nullable().describe('Commission and tax already included in cost.'),reason:z.enum(reasons).optional() })),
    missing:z.array(z.strictObject({ code:z.enum(['opening_cash','closing_cash','opening_positions','activity','executions',
      'cash_amount','amounts_disagree','reference_conflict']),from:z.iso.date().optional(),to:z.iso.date().optional(),
      symbol:instrument.optional(),reference:reference.optional(),amount:money.optional() }))
  })) }),
  execute:({ accounts }) => ({ source:'statements',accounts:accounts.map(reconcile) })
});

export const reconcileStatements = reconcileOperation.call;
