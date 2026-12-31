import { unit } from './orders.js';
const label = s => s.replaceAll('_',' ').replace(/^./,c => c.toUpperCase());
const display = (value,empty = 'unknown') => {
  if (value == null) return empty;
  if (typeof value === 'object') return value.amount + ' ' + value.currency;
  return String(value);
};

function grid(rows) {
  const widths = rows[0].map((_,i) => Math.max(...rows.map(row => row[i].length)));
  return rows.map(row => row.map((v,i) => v.padEnd(widths[i])).join('  ').trimEnd()).join('\n');
}

function records(rows,empty) {
  if (!rows) return 'Data unavailable';
  if (!rows.length) return 'No entries';
  const keys = [...new Set(rows.flatMap(Object.keys))];
  return grid([keys.map(label), ...rows.map(row => keys.map(key => display(row[key],empty)))]);
}

function details(item,empty) {
  const values = Object.entries(item).filter(([,v]) => !v || typeof v !== 'object' || 'amount' in v);
  const lines = values.map(([key,v]) => [label(key),display(v,empty)]);
  if (item.quotes) for (const [name,price] of Object.entries(item.quotes)) lines.push([name,display(price)]);
  return grid(lines);
}

// Nested figures become one readable cell each.
function holdings(rows) {
  return records(rows?.map(({displayed_return:shown,implied_entry_value:entry,...row})=>{
    const names={all:'All return','1d':'1D return'};
    return {...row,...(shown && {displayed_return:display(shown.amount)+' ('+shown.percent+'%) '+(names[shown.period] ?? 'unknown period')}),
      ...(entry && {implied_entry_value:display(entry.amount)+' ± '+entry.plus_or_minus.amount})};
  }));
}

function events(rows) {
  if (!rows?.some(row => row.fills)) return records(rows);
  return records(rows.map(({fills,...row}) => ({...row,funds:(fills ?? [])
    .map(f => f.symbol+(f.quantity ? ' '+f.quantity+' @ '+f.price.amount : ' '+f.amount.amount)).join(', ')})));
}

function statements(data) {
  const lines=[];
  for (const a of data.accounts) {
    const {cash,coverage:c}=a;
    lines.push(a.account+' · '+a.currency+' · '+a.period.from+' to '+a.period.to,
      'Cash  '+label(cash.status)+' · Opening '+display(cash.opening)+' · Expected '+display(cash.expected)+
      ' · Closing '+display(cash.closing)+' · Difference '+display(cash.residual),
      grid(Object.entries(cash.movements).map(([name,v])=>[label(name),display(v)])));
    if (a.positions.length) lines.push(records(a.positions.map(({reason,...p})=>({...p,reason:reason ? codes(reason) : ''}))));
    if (c.merged_without_reference || c.indistinguishable) lines.push('Equal entries kept '+c.indistinguishable+
      ' · Treated as repeats without a reference '+c.merged_without_reference);
    for (const m of a.missing) lines.push('Missing  '+[codes(m.code),m.symbol,m.reference,m.amount && display(m.amount),
      [...new Set([m.from,m.to])].filter(Boolean).join(' to ')].filter(Boolean).join(' · '));
    lines.push('');
  }
  return [...lines,'Checked from the records you provided. No account was opened.'].join('\n');
}

const codes = s => s.replaceAll('_',' ');
function unreadNotes(a) {
  const names = {account:'account details',positions:'holdings and cash',activity:'activity'};
  return (a.issues ?? []).map(i => 'Could not read '+names[i.section]+' · '+label(i.stage)+' · '+codes(i.reason));
}

function reconciliationNotes(a) {
  const fromTrade=a.trade_components ?
    ['Net deposits plus total return  '+display(a.balance)+' · Home '+display(a.home_balance)] : [];
  if (a.positions_reconciled===false) {
    const lines=[...fromTrade,'Review required. Visible holdings and cash differ from the dashboard balance. Do not total them.',
      'Balance minus cash and visible holdings  '+display(a.balance_difference)];
    if (a.reconciliation==='balance_changed') lines.push('The balance changed during this read.');
    return lines;
  }
  if (a.reconciliation==='matched_after_refresh') fromTrade.push('Reconciled after a second overview check.');
  return fromTrade;
}

function missingLimits(a) {
  return !a.equities_buying_power && !a.available_to_withdraw && !a.held_for_orders && !a.crypto_buying_power;
}
const checkLimits='Trade limits unavailable. Open Total Cash in Sarwa Trade for buying power and withdrawals.';

export function table(data) {
  if (data.source==='statements') return statements(data);
  if (data.points) {
    const rows=data.points.map(({date,time,...values})=>({date:[date,time].filter(Boolean).join(' '),...values}));
    return (data.symbol ? data.symbol+' price' : label(data.source)+' account value')+' · '+data.period.toUpperCase()+'\n'+records(rows)+
      '\n'+(data.symbol ? 'Prices' : 'Balance includes deposits. Values')+' as shown on Sarwa\'s chart. Retrieved '+data.retrieved_at;
  }
  if (data.expirations) {
    const title=data.symbol+' options';
    if (!data.contracts) return title+' · Expiration dates\n'+data.expirations.join('\n')+'\nAdd --expiry <date> to see contracts.';
    return title+' · '+label(data.type)+'s expiring '+data.expiry+'\n'+records(data.contracts,'none')+
      (data.details ? '\n\n'+details(data.details,'none') : '')+'\nIndicative prices per share. Retrieved '+data.retrieved_at;
  }
  if (data.source==='sarwa_trade') {
    if (data.scope==='pending' && data.orders?.length===0) return 'No pending orders shown. This view excludes order history and recurring orders.';
    if (data.orders) return 'Sarwa Trade · Visible orders only\n'+records(data.orders)+'\nRefresh an order with opensarwa trade get --account '+data.account+' --id ORDER_ID';
    if (data.price && data.symbol) return data.symbol+'  '+display(data.price)+(data.market_status ? ' · Market '+data.market_status : '')+
      '\nPrice shown by Sarwa Trade. It may be delayed. Retrieved '+data.retrieved_at;
    if (data.order) return 'Sarwa Trade · Preview only · Not submitted\n'+details(data.order)+
      '\nEstimated value  '+display(data.estimated_value)+'\nFee  '+(data.fee ? display(data.fee) : 'Not shown by Sarwa')+
      (!data.fee ? '\nEstimated total  ' : data.order.side==='buy'?'\nEstimated cost including fee  ':'\nEstimated proceeds after fee  ')+display(data.estimated_total)+
      '\nTicket checks  '+data.checks.replaceAll('_',' ')+
      (data.market_status ? '\nMarket  '+data.market_status : '')+
      (data.position_qty ? '\nPosition  '+data.position_qty+' '+unit(data.order.symbol)+(data.available_shares?'':' · Available '+unit(data.order.symbol)+' unverified.') : '')+
      (data.estimated_shares ? '\nEstimated '+unit(data.order.symbol)+'  '+data.estimated_shares : '')+
      (data.price ? '\nPrice  '+display(data.price) : '')+
      (data.buying_power ? '\nBuying power  '+display(data.buying_power) : '')+
      (data.available_shares ? '\nAvailable '+unit(data.order.symbol)+'  '+data.available_shares : '');
    // An order has shares or dollars, and only a limit order has a limit.
    // Those gaps are part of the order, not figures that failed to load.
    const shown=Object.fromEntries(Object.entries(data).filter(([key,v])=>
      v!==null || !['qty','notional','limit_price'].includes(key)));
    return 'Sarwa Trade · '+(data.replayed ? 'Saved receipt · Check current status in Orders' : 'Order status')+'\n'+details(shown);
  }
  if (data.status === 'draft') {
    const {symbol,side,type,qty,notional,limit_price} = data.order;
    const size = qty ? qty + ' ' + unit(symbol) : notional + ' USD';
    const lines = ['Order draft · Not submitted',label(side) + ' ' + symbol + ' · ' + size + ' · ' + label(type)];
    if (data.order.stop_price) lines.push('Triggers at ' + data.order.stop_price + ' USD');
    if (data.order.trail_price || data.order.trail_percent) lines.push('Trails by ' + (data.order.trail_price ? data.order.trail_price + ' USD' : data.order.trail_percent + '%'));
    if (limit_price) lines.push('Limit ' + limit_price + ' USD per ' + unit(symbol).slice(0,-1) + ' · Gross at limit before fees ' + display(data.gross_at_limit));
    return [...lines,data.review,'Open Sarwa Trade manually with opensarwa review --trade'].join('\n');
  }
  if (data.source === 'paper') {
    const entries = data.orders ?? data.positions ?? data.activity ?? data.history;
    const body = entries ? records(entries,'none') : details(data.order ?? data.account ?? data.accounts?.[0] ?? data,'none');
    return 'Paper trading · tick ' + data.tick + '\n' + body;
  }
  const lines = [];
  if (data.source==='portfolio') {
    if (data.overall_balance) lines.push('Home balance  '+display(data.overall_balance));
    if (data.visible_cash_total) lines.push('Visible cash  '+display(data.visible_cash_total));
    for (const a of data.accounts) {
      const balance=a.trade_components ? 'Calculated balance '+display(a.balance) :
        a.balance_source==='trade' ? 'Trade balance '+display(a.balance)+' · Home '+display(a.home_balance) :
        label(a.balance_source)+' balance '+display(a.balance);
      lines.push('',(a.variant ?? label(a.type))+' · '+a.id+' · '+balance+' · Cash '+display(a.cash));
      if (a.type==='trade') lines.push(missingLimits(a) ? checkLimits :
        'Equity buying power '+display(a.equities_buying_power)+' · Withdrawable '+display(a.available_to_withdraw)+' · Held '+display(a.held_for_orders));
      lines.push('Holdings · '+a.reconciliation.replaceAll('_',' '),...reconciliationNotes(a));
      if (a.positions_reconciled===null) lines.push('Breakdown unverified. Do not add holdings to cash.');
      lines.push(holdings(a.positions),...unreadNotes(a));
      if (a.activity_coverage) {
        lines.push('Recent activity · Incomplete history',records(a.activity));
        const c=a.activity_coverage;
        if (c.ambiguous || c.unsupported) lines.push('Indistinguishable rows '+display(c.ambiguous)+' · Unsupported '+display(c.unsupported));
      }
    }
    lines.push('','Buying power overlaps with cash. Managed cash stays in Invest.','Retrieved '+data.retrieved_at);
    return lines.join('\n');
  }
  if (data.accounts?.some(a=>'equities_buying_power' in a)) {
    const rows=data.accounts.map(a=>[label(a.type),display(a.cash)]);
    if (data.visible_cash_total && rows.length>1) rows.push(['Visible cash',display(data.visible_cash_total)]);
    lines.push(grid([['Account','Cash'],...rows]));
    for (const a of data.accounts) {
      if (a.type!=='trade') {
        if (a.available_to_withdraw) lines.push(label(a.type)+' · Withdrawable  '+display(a.available_to_withdraw));
        continue;
      }
      if (missingLimits(a)) {
        lines.push(checkLimits);
        continue;
      }
      lines.push('', 'Trade',grid([
        ['Equity buying power',display(a.equities_buying_power)],
        ['Withdrawable',display(a.available_to_withdraw)],
        ['Held for orders',display(a.held_for_orders)],
        ['Crypto buying power',display(a.crypto_buying_power)]
      ]),'Buying power and withdrawable cash overlap.');
    }
    for (const a of data.accounts) lines.push(...unreadNotes(a));
    if (data.accounts.some(a=>a.type==='invest')) lines.push('Invest cash stays within its managed portfolio.');
    lines.push('Retrieved '+data.retrieved_at);
    return lines.join('\n');
  }
  if (data.account) {
    lines.push(details(data.account),...unreadNotes(data.account));
    if (data.home_earnings_reconciled === false) lines.push('Earnings withheld because the Home amounts did not reconcile.');
  } else if (data.scope === 'visible_accounts_only') {
    lines.push(grid([['Account ID','Type','Ownership','Balance','Valuation date'],
      ...data.accounts.map(a => [a.id,a.variant ?? label(a.type),a.ownership === 'unknown' ? 'unverified' : a.ownership,
        display(a.balance),display(a.valuation_time)])]));
    if (data.overall_balance) lines.push('Dashboard balance  ' + display(data.overall_balance));
  } else {
    for (const a of data.accounts) {
      lines.push('Account ' + a.id + ' · ' + a.source);
      if ('positions' in a) {
        lines.push(...reconciliationNotes(a));
        lines.push('Cash ' + display(a.cash) + ' · Balance ' + display(a.balance) +
          ' · Reconciled ' + display(a.positions_reconciled) + ' · Valuation ' + display(a.valuation_time));
        lines.push(holdings(a.positions));
      } else {
        lines.push(events(a.activity));
        const c = a.coverage;
        lines.push((c.complete ? 'Complete for these dates' : 'Incomplete history') + ' · Unsupported ' + display(c.unsupported) +
          ' · Ambiguous ' + display(c.ambiguous) + (c.truncated ? ' · Limit reached' : '')+(c.fills ? ' · Fund details '+c.fills.read+' of '+c.fills.expected : '')+
          (c.next_to ? ' · Continue with --to '+c.next_to : ''));
      }
      lines.push(...unreadNotes(a));
    }
  }
  lines.push(data.source === 'demo' ? 'Synthetic example. No account access.' : 'Visible data only. Retrieved ' + data.retrieved_at);
  return lines.join('\n');
}

// Only pre-defined verification states are shown here. A one-time check
// deliberately excludes amounts, account IDs and transaction details.
export function verificationTable(result) {
  const state = value => value == null ? 'unverified' : value ? 'matched' : 'mismatch';
  const lines = [result.session === 'reused' ? 'Checked the saved sign-in.' : 'Temporary session closed. No sign-in saved.',
    'Home balance ' + state(result.home_balance_reconciled) + ' · Earnings ' + state(result.home_earnings_reconciled)];
  if (result.status === 'incomplete') {
    lines.unshift('Incomplete check. Timed out during ' + result.stage.replaceAll('_',' ') + '.');
  }
  for (const row of result.checks) {
    const flags = [row.ambiguous && 'possible repeats', row.unsupported && 'unsupported rows'].filter(Boolean);
    lines.push(label(row.source) + ' · Holdings ' + row.positions.replaceAll('_',' ') +
      ' · Recent activity ' + row.activity + (flags.length ? ' (' + flags.join(', ') + ')' : ''),...unreadNotes(row));
  }
  if (result.checks.some(row => !row.positions.startsWith('matched'))) {
    lines.push('Check the breakdown in Sarwa before adding holdings and cash.');
  }
  return lines.join('\n');
}
