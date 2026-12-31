import { z } from 'zod';
import { account, accountView } from './accounts.js';
import { decimal, id, input, money, operation, valuationTime, visibility } from './contracts.js';
import { issueReasons, issueStages } from './portfolio.js';
import { portfolioPeriods } from './chart.js';
import { positionCheck, readAccounts } from './session.js';
import { comparePositions, impliedEntry, visibleCashTotal } from './values.js';

const source = z.enum(['home','dashboard','invest','trade']);
const fields = ['cash','unsettled_cash','net_deposits','invested_value','buying_power','available_to_withdraw','fees','earnings'];
const financial = Object.fromEntries(fields.map(name => [name,money.nullable()]));
const detailFields = [...fields,'return_percent','risk_out_of_seven'];
const coverage = account.shape.coverage.extend(Object.fromEntries(detailFields.map(name => [name,visibility])));
export const instrument = z.string().regex(/^[A-Z][A-Z0-9.-]{0,9}$/);
const position = z.strictObject({
  symbol:instrument, quantity:decimal, market_value:money, current_price:money.optional(),
  weight_percent:decimal.optional(), performance_percent:decimal.optional(),
  displayed_return:z.strictObject({amount:money,percent:decimal,
    period:z.enum(['all','1d','unknown']).describe('The selected tab. Only "all" covers the time held.')}).optional(),
  implied_entry_value:z.strictObject({amount:money,plus_or_minus:money,source:z.literal('market_value_minus_all_return')}).optional()
    .describe('Derived from rounded figures. Not the purchase cost, which can include fees and several lots.')
});

export const displayedDate = z.union([z.iso.date(),z.iso.datetime({offset:true})]);
export const activityKinds = ['Buy','Sell','Deposit','Withdrawal','Dividend','Tax','Fee','Transfer','Interest',
  'Reward','Funds invested','Management fee'];
export const activityStatuses = ['unknown','Pending','Processing','Partially filled','Filled','Posted','Settled',
  'Completed','Cancelled','Rejected','Failed'];
export const fills = z.array(z.strictObject({symbol:instrument,quantity:decimal.optional(),price:money.optional(),amount:money}))
  .min(1).max(100).describe('The funds behind an Invest purchase, sale or dividend. They add up to its amount, so never add them to it.');
const activity = z.strictObject({
  date:displayedDate,
  time:z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/).optional(),
  kind:z.enum(activityKinds),
  status:z.enum(activityStatuses),
  amount:money, symbol:instrument.optional(), quantity:decimal.optional(), price:money.optional(),
  fills:fills.optional(),
  indistinguishable:z.literal(true).optional()
});
const asOf = {id,source,valuation_time:valuationTime};
// Present only when part of an account could not be read. Fixed codes, so an
// agent can tell a missing section from an empty one without private text.
const issues = z.array(z.strictObject({
  section:z.enum(['account','positions','activity']),stage:z.enum(issueStages),reason:z.enum(issueReasons)
})).min(1).max(5).optional().describe('Sections that could not be read and where the read stopped. Their values are unknown, not empty.');
const unread = a => a.issues && {issues:a.issues};
function origin(a, result) {
  return a.source ?? (result.inventory.home_balance_reconciled ? 'home' : 'dashboard');
}

const detailOperation = supervised => operation({
  dashboard:true, command:'accounts get', name:'sarwa_get_account', params:input({account:id}),
  description:'Get one approved account by ID, including available cash measures and fees. Missing fields are unknown. Use accounts list for IDs.',
  data:z.strictObject({
    retrieved_at:z.iso.datetime(), source, home_earnings_reconciled:z.boolean().nullable(),
    account:account.extend({...financial,coverage,return_percent:decimal.nullable(),risk_out_of_seven:z.int().min(1).max(7).nullable(),issues})
  }),
  async execute({account},read = readAccounts) {
    const result = await read('details',account);
    const [a] = result.accounts;
    const view = accountView(a,result,supervised);
    for (const field of detailFields) {
      view[field] = a[field];
      view.coverage[field] = a.coverage[field];
    }
    Object.assign(view,unread(a));
    return {retrieved_at:new Date().toISOString(),source:origin(a,result),account:view,
      home_earnings_reconciled:result.inventory.home_earnings_reconciled ?? null};
  }
});

export const details=detailOperation(false), tradeDetails=detailOperation(true);

const positionAccount=z.strictObject({
  ...asOf, cash:money.nullable(), balance:money, positions:z.array(position).nullable(),
  positions_observed_at:z.iso.datetime().optional().describe('When these rows were on screen.'),
  changed_during_read:z.enum(['prices_only','cash_or_quantities']).optional()
    .describe('What differed when the holdings had to be read twice.'),
  balance_source:z.enum(['home','trade','trade_components','dashboard']),
  trade_components:z.strictObject({net_deposits:money,total_return:money}).optional()
    .describe('Net deposits plus the dollar total return from Trade. Already included in the calculated balance.'),
  home_balance:money.nullable().describe('Home balance when Trade supplies independent figures.'),
  positions_reconciled:z.boolean().nullable(),
  balance_difference:money.nullable().describe('Balance minus cash and visible holdings. Never treat this as cash.'),
  reconciliation:z.enum(['matched','matched_after_refresh','mismatch','balance_changed','insufficient_evidence']),
  coverage:z.strictObject({positions:z.enum(['visible_rows_only','unknown']),cash:visibility}),issues
});

function positionView(a,result) {
  const {matched,difference}=comparePositions(a);
  return {
    id:a.alias,source:origin(a,result),valuation_time:a.valuation_time,cash:a.cash,balance:a.balance,
    balance_source:a.components ? 'trade_components' : a.homeBalance ? 'trade' : result.inventory.home_balance_reconciled ? 'home' : 'dashboard',
    ...(a.components && {trade_components:a.components}),
    home_balance:a.homeBalance ?? null,
    positions:a.positions && a.positions.map(p=>{
      const implied=impliedEntry(p);
      return {...p,...(implied && {implied_entry_value:implied})};
    }),
    ...(a.positionsObservedAt && {positions_observed_at:a.positionsObservedAt}),
    ...(a.holdingsChange && {changed_during_read:a.holdingsChange}),positions_reconciled:matched,
    reconciliation:positionCheck(a,matched),balance_difference:difference,
    coverage:{positions:a.coverage.positions,cash:a.coverage.cash},...unread(a)
  };
}

// Project only the exact contract requested. No holdings in a cash response,
// no activity or spending limits in a positions response.
function portfolioRows(portfolio,account) {
  if (portfolio.account_filter && account!==portfolio.account_filter) return [];
  return portfolio.accounts.filter(a=>!account || account===a.id);
}

function projectRows(schema) {
  const selected=z.array(z.object(schema.shape));
  return (portfolio,filters)=>{
    const rows=portfolioRows(portfolio,filters.account);
    if (!rows.length) return;
    const accounts=selected.parse(rows);
    return {retrieved_at:portfolio.retrieved_at,accounts,
      ...(schema===cashAccount && {visible_cash_total:visibleCashTotal(accounts)})};
  };
}

export const positions = operation({
  dashboard:true,command:'positions list',name:'sarwa_list_positions',params:input({account:id.optional()}),
  description:'Read visible holdings and cash, optionally for one account ID. Report any mismatch or missing evidence. Never infer a total if positions_reconciled is not true.',
  data:z.strictObject({retrieved_at:z.iso.datetime(),accounts:z.array(positionAccount)}),
  fromPortfolio:projectRows(positionAccount),
  async execute({account},read=readAccounts) {
    const result=await read('positions',account);
    return {retrieved_at:new Date().toISOString(),accounts:result.accounts.map(a=>positionView(a,result))};
  }
});

const count = z.int().nonnegative();
const maxRows = 1000;
const filters = {from:z.iso.date().optional(),to:z.iso.date().optional(),
  limit:z.int().min(1).max(maxRows).optional().describe('Rows per account. Default 50, or 1000 with history.'),
  history:z.boolean().optional().describe('Scroll back through older Invest and Trade activity, as far as "from" if given. Slower.'),
  fills:z.boolean().optional().describe('Open each Invest purchase, sale and dividend for its funds, shares and prices. Needs account. About a second per row.')};

function matchingDates(rows,{from,to}) {
  return rows?.filter(row => {
    const date = row.date.slice(0,10);
    return (!from || date >= from) && (!to || date <= to);
  });
}

// Rows arrive newest first. The oldest date returned can be cut short, by the
// limit or by time, so only the dates after it are certain.
function reach(a, rows, matches, {from,to}) {
  const dates=(a.activity ?? []).map(row=>row.date.slice(0,10));
  const ordered=dates.every((date,i)=>!i || date<=dates[i-1]);
  if (!rows || !ordered || a.activityReport?.unsupported) return {covered_from:null};
  const last=rows.at(-1)?.date.slice(0,10), cut=matches.length>rows.length;
  if (a.activityComplete && !cut) return {covered_from:from ?? last ?? null};
  const next=last && new Date(Date.parse(last)+864e5).toISOString().slice(0,10);
  return {covered_from:next && (!to || next<=to) ? next : null,...(cut && last!==to && {next_to:last})};
}

function activityView(a, result, range) {
  const {limit}=range;
  const matches=matchingDates(a.activity,range);
  const accepted = a.activity?.length ?? (a.activityReport?.observed === undefined ? null : 0);
  return {
    id:a.alias, source:origin(a,result), activity:matches?.slice(0,limit) ?? null,
    coverage:{
      complete:a.activityComplete ?? false, observed:a.activityReport?.observed ?? accepted,
      accepted, unsupported:a.activityReport?.unsupported ?? (accepted === null ? null : 0),
      ambiguous:a.activity?.filter(row => row.indistinguishable).length ?? null,
      truncated:matches ? matches.length > limit : null,
      ...(range.fills && a.fills && {fills:a.fills}),
      ...(range.history && reach(a,matches?.slice(0,limit),matches,range))
    },...unread(a)
  };
}

const activityCoverage=z.strictObject({
  complete:z.boolean().describe('True only if every row in the requested dates was read and recognized. Needs history.'),observed:count.nullable(),accepted:count.nullable(),unsupported:count.nullable(),
  ambiguous:count.nullable(),truncated:z.boolean().nullable(),
  covered_from:z.iso.date().nullable().optional().describe('With history. Every row from this date on is in this result.'),
  fills:z.strictObject({expected:count,read:count}).optional()
    .describe('Rows that list funds, and how many could be read. For the rest, ask for their dates with from and to.'),
  next_to:z.iso.date().optional().describe('Read again with this "to" for the older rows. That date repeats, so replace its rows.')
});
const activityRows=z.array(activity).max(maxRows).nullable();

// Coverage counts describe the original visible rows. A limited prefix is
// useful only when both the requested rows and the truncation flag are known.
function projectActivity({activity,activity_coverage:coverage},range) {
  if (!activity || !coverage || coverage.truncated===null) return;
  const matches=matchingDates(activity,range);
  if (coverage.truncated && (matches.length<range.limit ||
      (matches.length===range.limit && (range.from || range.to)))) return;
  return {activity:matches.slice(0,range.limit),
    coverage:{...coverage,truncated:coverage.truncated || matches.length>range.limit}};
}

export const activities = operation({
  dashboard:true, command:'activities list', name:'sarwa_list_activities',
  params:input({account:id.optional(),...filters}).refine(f => !f.from || !f.to || f.from <= f.to, 'Invalid date range.')
    .refine(f => !f.fills || f.account, 'Give the account for fills.'),
  description:'Filter visible activity by account ID and inclusive displayed dates. Limit applies per account. Only recent rows are read unless history is true. Check coverage.complete before calling a list complete. Preserve indistinguishable rows. For what an Invest purchase bought, set fills.',
  data:z.strictObject({
    retrieved_at:z.iso.datetime(), filters:z.strictObject({...filters,limit:z.int().min(1).max(maxRows)}),
    accounts:z.array(z.strictObject({
      id,source,activity:activityRows,coverage:activityCoverage,issues
    }))
  }),
  fromPortfolio(portfolio,{account,history,fills,...filters}) {
    if (history || fills) return;
    filters.limit ??= 50;
    const accounts=[];
    for (const a of portfolioRows(portfolio,account)) {
      const recent=projectActivity(a,filters);
      if (!recent) return;
      accounts.push({id:a.id,source:a.source,...recent});
    }
    if (accounts.length) return {retrieved_at:portfolio.retrieved_at,filters,accounts};
  },
  async execute({account,from,to,history,fills,limit = history ? maxRows : 50},read = readAccounts) {
    const range = {from,to,limit,...(history && {history}),...(fills && {fills})};
    const result = await read('activity',account,(history || fills) &&
      {...(history && {history:{since:from}}),...(fills && {fills:{from,to,limit}})});
    return {retrieved_at:new Date().toISOString(),filters:range,
      accounts:result.accounts.map(a => activityView(a,result,range))};
  }
});

const cashAccount=z.strictObject({
  ...asOf,type:account.shape.type,cash:money.nullable(),available_to_withdraw:money.nullable(),
  equities_buying_power:money.nullable(),crypto_buying_power:money.nullable(),held_for_orders:money.nullable(),issues
});
const total=money.nullable().describe('Cash in the returned accounts only. Unknown if cash is missing or currencies differ. Includes managed cash.');

function cashView(a,result) {
  return {
    id:a.alias,type:accountView(a,result).type,source:origin(a,result),valuation_time:a.valuation_time,
    cash:a.cash,available_to_withdraw:a.available_to_withdraw,
    equities_buying_power:a.equities_buying_power ?? null,crypto_buying_power:a.crypto_buying_power ?? null,
    held_for_orders:a.held_for_orders ?? null,...unread(a)
  };
}

export const cash = operation({
  dashboard:true,command:'cash',name:'sarwa_get_cash',params:input({account:id.optional()}),
  description:'Check cash by account and currency. Trade cash, withdrawable cash and buying power overlap. Never add them together or treat managed Invest cash as spendable in Trade.',
  data:z.strictObject({retrieved_at:z.iso.datetime(),visible_cash_total:total,accounts:z.array(cashAccount)}),
  fromPortfolio:projectRows(cashAccount),
  async execute({account},read=readAccounts) {
    const result=await read('cash',account);
    return {retrieved_at:new Date().toISOString(),visible_cash_total:visibleCashTotal(result.accounts),
      accounts:result.accounts.map(a=>cashView(a,result))};
  }
});

export const portfolio = operation({
  dashboard:true,command:'portfolio',name:'sarwa_get_portfolio',
  description:'Get balances, visible cash, Trade spending limits and reconciled holdings together. Optional activity_limit includes recent events per account. Check reconciliation before totaling positions. Never add buying power to cash.',
  params:input({account:id.optional(),activity_limit:z.int().min(1).max(100).optional()}),
  data:z.strictObject({
    source:z.literal('portfolio'),account_filter:id.nullable(),retrieved_at:z.iso.datetime(),
    overview_at:z.iso.datetime(),overall_balance:money.nullable(),visible_cash_total:total,
    accounts:z.array(positionAccount.extend({...cashAccount.shape,variant:account.shape.variant,
      ownership:account.shape.ownership,activity:activityRows.optional(),activity_coverage:activityCoverage.optional()}))
  }),
  fromPortfolio(portfolio,{account,activity_limit}) {
    const accounts=[];
    for (const a of portfolioRows(portfolio,account)) {
      const {activity,activity_coverage,...row}=a;
      if (activity_limit) {
        const recent=projectActivity(a,{limit:activity_limit});
        if (!recent) return;
        row.activity=recent.activity;
        row.activity_coverage=recent.coverage;
      }
      accounts.push(row);
    }
    if (accounts.length) return {...portfolio,account_filter:account ?? null,accounts,
      overall_balance:account ? null : portfolio.overall_balance,visible_cash_total:visibleCashTotal(accounts)};
  },
  async execute({account,activity_limit},read=readAccounts) {
    const result=await read(activity_limit ? 'portfolio_activity' : 'portfolio',account);
    return {source:'portfolio',account_filter:account ?? null,retrieved_at:new Date().toISOString(),
      overview_at:result.retrieved_at,overall_balance:account ? null : result.overall_balance,
      visible_cash_total:visibleCashTotal(result.accounts),
      accounts:result.accounts.map(a=>{
        const {variant,ownership}=accountView(a,result);
        const recent=activity_limit && activityView(a,result,{limit:activity_limit});
        return {...positionView(a,result),...cashView(a,result),variant,ownership,
          ...(recent && {activity:recent.activity,activity_coverage:recent.coverage})};
      })};
  }
});

export const portfolioHistory = operation({
  dashboard:true,command:'portfolio history',name:'sarwa_get_portfolio_history',partial:false,
  description:'Get the value of one Trade or Invest account over time from Sarwa\'s chart: balance and earnings per displayed date. Defaults to Trade. For Invest give its account ID. Long periods may skip days and can take a minute. Balance includes deposits, so use earnings to judge performance.',
  params:input({period:z.enum(portfolioPeriods).default('1m'),account:id.optional()}),
  data:z.strictObject({
    source:z.enum(['trade','invest']),account:id,retrieved_at:z.iso.datetime(),period:z.enum(portfolioPeriods),
    points:z.array(z.strictObject({date:z.iso.date(),balance:money,earnings:money})).min(2).max(1000)
  }),
  async execute({period,account:chosen},read = readAccounts) {
    const {source,account,points} = await read('value_history',chosen,{period});
    return {source,account,retrieved_at:new Date().toISOString(),period,points};
  }
});
