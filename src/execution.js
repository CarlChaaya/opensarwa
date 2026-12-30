import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { z } from 'zod';
import { decimal, id, input, money, operation } from './contracts.js';
import { isCrypto, optionContract, order, unit } from './orders.js';
import { macApproval, positionCheck, withTradeSession } from './session.js';
import { readTrade } from './trade.js';
import { pricePeriods, readChart } from './chart.js';
import { previewOption, readOptions } from './options.js';
import { atomicWrite, exists, privateFile } from './storage.js';
import { reviewTicket } from './ticket.js';
import { Blocked } from './values.js';

// A broker fill can be more precise than the independent draft and paper book.
const shares=z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,9})?$/);
const params=order.safeExtend({account:id,qty:shares.regex(/[1-9]/).optional(),
  symbol:z.string().regex(/^(?:[A-Za-z]{1,6}(?:[.-][A-Za-z]{1,2})?|[A-Za-z]{2,7}[Uu][Ss][Dd])$/).toUpperCase()
    .describe('Ticker such as AAPL, or a crypto pair such as BTCUSD.')})
  .refine(o=>o.side!=='sell' || !!o.qty,'Sell by share quantity.');
// Options can be previewed, not submitted, so only the preview takes a contract.
const previewParams=params.safeExtend({account:id.optional(),type:order.shape.type.default('market'),
  symbol:z.union([params.shape.symbol,z.string().toUpperCase().refine(name=>!!optionContract(name))])
    .describe('Ticker such as AAPL, a crypto pair such as BTCUSD, or an option contract such as AAPL270115C00340000.')})
  .refine(o=>!optionContract(o.symbol) || (o.side==='buy' && o.type==='limit' && /^[1-9]\d{0,3}$/.test(o.qty) && o.time_in_force!=='gtc'),
    'An option preview is a limit buy of whole contracts that lasts until the market closes.');
const clientId=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/);
const receipt=z.strictObject({
  order_id:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/),
  filled_qty:shares.optional(),
  average_fill_price:money.extend({amount:z.string().regex(/^\d+(?:\.\d{1,8})?$/),currency:z.literal('USD')}).optional(),
  status:z.enum(['pending','submitted','accepted','partially_filled','filled','rejected','cancelled','cancel_pending','expired'])
});
const lookup=input({account:id,id:receipt.shape.order_id});
const reference=lookup.partial({id:true}).extend({client_order_id:clientId.optional()});
const oneReference=[o=>!!o.id!==!!o.client_order_id,'Choose exactly one order ID or client order ID.'];
const instruction=params.safeExtend({client_order_id:clientId,type:order.shape.type.default('market')});
const details=receipt.extend({
  symbol:order.shape.symbol,side:order.shape.side,type:order.shape.type,
  qty:shares.nullable(),notional:decimal.nullable(),limit_price:decimal.nullable(),
  stop_price:decimal.optional(),trail_price:decimal.optional(),trail_percent:decimal.optional(),
  filled_qty:shares.nullable(),average_fill_price:receipt.shape.average_fill_price.unwrap().nullable()
});
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const hash=z.string().regex(/^[a-f0-9]{64}$/);
const record=z.strictObject({fingerprint:hash,owner:hash.optional(),terms:hash.optional(),receipt:receipt.nullable()});
const source=z.literal('sarwa_trade');
const directory=join(homedir(),'.opensarwa-orders');
const referenceFile=reference=>join(directory,digest(reference)+'.json');

function savedRecord(file) {
  if (!exists(directory,true) || !exists(file)) return null;
  try { return record.parse(JSON.parse(readFileSync(file,'utf8'))); }
  catch { throw new Blocked('invalid_order_record'); }
}

// Resolve a caller's reference to the exact order Sarwa confirmed for it.
function ownOrder(account,client_order_id) {
  const saved=savedRecord(referenceFile(client_order_id));
  if (saved?.owner!==digest([account,client_order_id])) throw new Blocked('order_reference_unknown');
  if (!saved.receipt) throw new Blocked('order_uncertain');
  return saved;
}

// Compare the original terms with the broker's current detail view without
// storing symbols, quantities, client references or account IDs in plaintext.
function terms(order) {
  const normalized=n=>n?.includes('.') ? n.replace(/0+$/,'').replace(/\.$/,'') : n;
  // Keep the earlier digest for market and limit orders already recorded.
  const extra=[order.stop_price,order.trail_price,order.trail_percent];
  return digest([order.symbol,order.side,order.type,...[order.qty,order.notional,order.limit_price,
    ...(extra.some(Boolean) ? extra.map(v=>v ?? null) : [])].map(normalized)]);
}

function estimatedTotal(side,review) {
  const units=s=>{
    const [whole,part='']=s.split('.');
    return BigInt(whole+part.padEnd(8,'0'));
  };
  const total=units(review.estimated_value.amount)+(side==='buy' ? 1n : -1n)*units(review.fee?.amount ?? '0');
  const raw=total.toString().padStart(9,'0');
  return {amount:raw.slice(0,-8)+'.'+raw.slice(-8).replace(/0+$/,'').padEnd(2,'0'),currency:'USD'};
}

const priceTerms=o=>o.type==='limit' ? 'Limit '+o.limit_price+' USD per '+unit(o.symbol).slice(0,-1) : [
  o.type.replace('_',' ').replace(/^./,c=>c.toUpperCase()),
  o.stop_price && 'triggers at '+o.stop_price+' USD',o.limit_price && 'limit '+o.limit_price+' USD per share',
  o.trail_price && 'trails by '+o.trail_price+' USD',o.trail_percent && 'trails by '+o.trail_percent+'%'
].filter(Boolean).join(' · ');

function summary(o,r) {
  if (o.id) return [
    'CANCEL REAL ORDER · Sarwa Trade · Account '+o.account,
    'Order '+o.id+' · '+r.side.toUpperCase()+' '+r.symbol+' · '+(r.qty ? r.qty+' '+unit(r.symbol) : r.notional+' USD'),
    (r.type==='market' ? 'Market' : priceTerms(r))+' · '+r.status+' · Filled '+unit(r.symbol)+' '+(r.filled_qty ?? 'unknown'),
    'An order may still fill before Sarwa confirms the cancellation.'
  ];
  const each=unit(o.symbol),size=o.qty ? o.qty+' '+each : o.notional+' USD';
  const quoted=[];
  if (r.market_status) quoted.push('Market '+r.market_status+(r.market_status==='closed'?' · Execution may be delayed.':''));
  if (r.position_qty) quoted.push('Position '+r.position_qty+' '+each+
    (r.available_shares ? ' · Available '+r.available_shares : ' · Available '+each+' unverified.'));
  if (r.price) {
    const buying=o.side==='buy';
    quoted.push(o.type!=='market' ? 'Current price '+r.price.amount+' USD per '+each.slice(0,-1)+' · '+
      (o.time_in_force==='gtc' || isCrypto(o.symbol) ? 'Lasts until cancelled, up to 90 days' : 'Expires at market close') :
      'Estimated '+(r.estimated_shares ?? o.qty)+' '+each+' at '+r.price.amount+' USD per '+each.slice(0,-1),
      (!r.fee ? 'Estimated total ' : buying ? 'Estimated total including fee ' : 'Estimated proceeds after fee ')+
        estimatedTotal(o.side,r).amount+' USD',
      'The '+(buying ? 'Buy' : 'Sell')+' button may place this order immediately.');
  }
  return [
    'REAL MONEY · Sarwa Trade · Account '+o.account,
    o.side.toUpperCase()+' '+o.symbol+' · '+size+' · '+(o.type==='market' ? 'Market price can change' : priceTerms(o)),
    ...(r.initial_stop_price ? ['First trigger price '+r.initial_stop_price.amount+' USD'] : []),
    ...(['stop','trailing_stop'].includes(o.type) ? ['Once triggered this is a market order. The fill price can be worse than the trigger.'] : []),
    'Estimated value '+r.estimated_value.amount+' USD · Fee '+(r.fee ? r.fee.amount+' USD' : 'not shown by Sarwa'),
    ...quoted,
    'Client order ID '+o.client_order_id,
    'Confirm only if this is your intended order and your agreement allows automated order entry.'
  ];
}

// Supervised callers always confirm each instruction locally.
async function confirm(guided,stage,lines,phrase,cancelled) {
  const signal=AbortSignal.any([AbortSignal.timeout(60_000),...(cancelled ? [cancelled] : [])]);
  let terminal;
  try {
    if (guided) return await macApproval(stage,signal,lines);
    terminal=createInterface({input:process.stdin,output:process.stderr,historySize:0});
    const typed=await terminal.question(lines.join('\n')+'\nType '+phrase+' to proceed or press Return to stop. ',{signal});
    if (typed!==phrase || signal.aborted) throw new Error();
  } catch { throw new Blocked('trade_declined'); }
  finally { terminal?.close(); }
}

function assertOperator(guided) {
  if (guided && process.platform!=='darwin') throw new Blocked('terminal_required');
  if (!guided && (!process.stdin.isTTY || !process.stderr.isTTY)) throw new Blocked('trade_terminal_required');
}

// The website has no verified client ID input. Reserve a local ID BEFORE
// dispatch. A crash or lost acknowledgement must never trigger another click.
async function submit(request,mode,signal,cancelling=false) {
  const live=mode==='live',guided=mode==='guided';
  if (!live) assertOperator(guided);
  let dispatched=false;
  try {
    return await withTradeSession(request.account,async (open,liveAccount)=>{
      // Resolve defaults under the session lock. Reparse in the same key order
      // as supervised requests so both paths share the existing replay journal.
      const target=live ? liveAccount : request.account;
      const own=cancelling && request.client_order_id ? ownOrder(target,request.client_order_id) : null;
      const args=cancelling ? lookup.parse({account:target,id:own?.receipt.order_id ?? request.id}) :
        instruction.parse({...request,account:target});
      const {account,client_order_id,id}=args;
      const fingerprint=digest(args);
      const output=(result,replayed)=>({source:'sarwa_trade',account,...result,replayed,
        ...(!id && {client_order_id,submitted:result.status!=='rejected'})});
      const file=referenceFile(id ? ['cancel',id] : client_order_id);
      const saved=savedRecord(file);
      if (saved) {
        if (saved.fingerprint!==fingerprint) throw new Blocked('order_conflict');
        if (!saved.receipt) throw new Blocked('order_uncertain');
        return output(saved.receipt,true);
      }
      return open(async (page,validate)=>{
        const ticket=await reviewTicket(page,id ? {...args,cancel:true} : args);
        if (id && !details.safeParse(ticket.review).success) throw new Blocked('order_unverified');
        if (own && terms(ticket.review)!==own.terms) throw new Blocked('order_reference_conflict');
        validate();
        if (!live) {
          await confirm(guided,id ? 'trade-cancel':'trade-submit',summary(args,ticket.review),id ? 'CANCEL '+id:'SUBMIT '+args.symbol,signal);
          validate();
        }
        // An agent that stopped waiting may already be doing something else.
        // This is the last point where nothing can have reached the broker.
        if (signal?.aborted) throw new Blocked('request_cancelled');
        if (!exists(directory,true)) mkdirSync(directory,{mode:0o700});
        if (exists(file)) throw new Blocked('order_conflict');
        const reservation={fingerprint,...(!id && {owner:digest([account,client_order_id]),terms:terms(args)})};
        writeFileSync(file,JSON.stringify({...reservation,receipt:null}),{...privateFile,flush:true});
        dispatched=true;
        const result=receipt.parse(await ticket.submit(async review=>{
          validate();
          if (live) return; // The ticket reader already required identical terms, fee and total.
          await confirm(guided,'trade-submit',[
            'Sarwa is asking for an additional confirmation of this order.',
            ...summary(args,review)
          ],'CONFIRM '+args.symbol);
          validate();
        }).catch(error=>{
          // Only this explicit pre-click refusal proves nothing was sent.
          // A browser failure, transport error or missing receipt keeps the reservation.
          if (error instanceof Blocked && error.message==='order_changed') {
            unlinkSync(file);
            dispatched=false;
          }
          throw error;
        }));
        atomicWrite(file,{...reservation,receipt:result});
        return output(result,false);
      });
    },live,{write:true,signal});
  } catch (error) {
    if (dispatched) throw new Blocked('order_uncertain');
    throw error;
  }
}

// Execution mode belongs to the client, never to a tool argument. The
// dedicated live client also needs a matching account grant for every call.
export function tradeOperations(mode='trade') {
  const live=mode==='live';
  const prefix=live ? 'live ' : 'trade ';
  const accountParam=live ? id.optional() : id;
  const quote=operation({
    command:prefix+'quote',ownSession:true,name:'sarwa_get_quote',partial:false,
    params:input({symbol:params.shape.symbol,account:id.optional()}),
    description:'Get the USD price Sarwa shows for one stock, ETF or crypto pair such as BTCUSD, with market status when displayed. It may be delayed and is not a bid, ask or guaranteed fill price. Never enters an order.',
    data:z.strictObject({source,symbol:order.shape.symbol,price:money,market_status:z.enum(['open','closed']).optional(),retrieved_at:z.iso.datetime()}),
    execute:({symbol,account})=>withTradeSession(account,open=>open(async (page,validate)=>{
      const shown=await reviewTicket(page,{symbol,side:'buy',type:'market',quote:true},true);
      validate();
      return {source:'sarwa_trade',symbol,...shown,retrieved_at:new Date().toISOString()};
    }),live)
  });
  const history=operation({
    command:prefix+'history',ownSession:true,name:'sarwa_get_price_history',partial:false,
    params:input({symbol:params.shape.symbol,period:z.enum(pricePeriods).default('1m'),account:id.optional()}),
    description:'Get the USD prices on Sarwa\'s chart for one asset, oldest first. Points are intraday for 1d and 1w, daily for 1m and 3m, and weekly after that. Long periods can take a minute. Times appear as displayed, without a timezone. Not a feed for exact fills. Never enters an order.',
    data:z.strictObject({source,symbol:order.shape.symbol,period:z.enum(pricePeriods),retrieved_at:z.iso.datetime(),
      points:z.array(z.strictObject({date:z.iso.date().optional(),time:z.string().regex(/^\d\d:\d\d$/).optional(),price:money})).min(2).max(1000)}),
    execute:({symbol,period,account})=>withTradeSession(account,open=>open(async (page,validate)=>{
      await reviewTicket(page,{symbol,side:'buy',type:'market',quote:true},true);
      validate();
      const points=await readChart(page,'price',period);
      validate();
      return {source:'sarwa_trade',symbol,period,retrieved_at:new Date().toISOString(),points};
    }),live)
  });
  const optional=value=>value.nullable();
  const options=operation({
    command:prefix+'options',ownSession:true,name:'sarwa_get_options',partial:false,
    params:input({symbol:params.shape.symbol,expiry:z.iso.date().optional().describe('One of the listed expirations. Omit to list them.'),
      type:z.enum(['call','put']).default('call'),
      strike:z.string().regex(/^(?:0|[1-9]\d{0,6})(?:\.\d{1,3})?$/).optional().describe('Adds bid, ask and greeks for one contract. Needs expiry.'),
      account:id.optional()}).refine(o=>!o.strike || !!o.expiry,'A strike needs an expiry.')
      .refine(o=>!isCrypto(o.symbol),'Options cover stocks and ETFs only.'),
    description:'Read the options Sarwa lists for one stock or ETF. Alone it returns expiration dates. With expiry it returns every call or put with its strike, buy price and breakeven. Add strike for bid, ask, volume and greeks. Prices are indicative and per share, normally 100 shares per contract. Preview a buy with the contract symbol. Options cannot be submitted.',
    data:z.strictObject({source,symbol:order.shape.symbol,type:z.enum(['call','put']).optional(),expiry:z.iso.date().optional(),
      retrieved_at:z.iso.datetime(),expirations:z.array(z.iso.date()).min(1).max(100),
      contracts:z.array(z.strictObject({symbol:z.string().describe('Contract symbol for a preview.'),strike:money,price:optional(money),breakeven:optional(money),
        to_breakeven_percent:optional(decimal),change_percent:optional(decimal)})).max(1000).optional(),
      details:z.strictObject({bid:optional(money),bid_size:optional(decimal),ask:optional(money),ask_size:optional(decimal),
        mark:optional(money),last_trade:optional(money),previous_close:optional(money),day_high:optional(money),day_low:optional(money),
        volume:optional(decimal),open_interest:optional(decimal),implied_volatility_percent:optional(decimal),
        delta:optional(decimal),gamma:optional(decimal),theta:optional(decimal),vega:optional(decimal),rho:optional(decimal)}).optional()}),
    execute:({symbol,expiry,type,strike,account})=>withTradeSession(account,open=>open(async (page,validate)=>{
      await reviewTicket(page,{symbol,side:'buy',type:'market',quote:true},true);
      validate();
      const shown=await readOptions(page,{symbol,expiry,type,strike});
      validate();
      return {source:'sarwa_trade',symbol,...(expiry && {type,expiry}),retrieved_at:new Date().toISOString(),...shown};
    }),live)
  });
  const preview=operation({
    command:prefix+'preview',name:'sarwa_preview_order',partial:false,
    params:previewParams,
    description:'Preview one stock, ETF, crypto or option order by symbol and side. For an option, use the contract symbol from sarwa_get_options with side buy, type limit and qty in contracts. Options can be previewed but not submitted. Name crypto by its USD pair, such as BTCUSD. Use notional for a USD market buy, or qty for shares or units. Crypto takes market and limit only. Shares also take stop, stop_limit and trailing_stop. The single Trade account is selected automatically. Never submits.',
    data:z.strictObject({source,order:previewParams,estimated_value:money,estimated_total:money,
      fee:money.optional().describe('Absent when Sarwa shows no fee, as for crypto. The price can include one.'),
      estimated_shares:decimal.optional().describe('Shares, or units for crypto.'),
      checks:z.enum(['passed','insufficient_buying_power','insufficient_shares','stop_already_reached']),
      initial_stop_price:money.optional().describe('First trigger price of a trailing stop.'),
      market_status:z.enum(['open','closed']).optional(),
      position_qty:shares.optional().describe('Displayed holding. Some shares may be reserved.'),
      buying_power:money.optional(),available_shares:decimal.optional(),price:money.optional(),submitted:z.literal(false)}),
    execute:args=>withTradeSession(args.account,open=>open(async (page,validate,account)=>{
      const contract=optionContract(args.symbol);
      if (contract) await reviewTicket(page,{symbol:contract.symbol,side:'buy',type:'market',quote:true},true);
      const {review}=contract ? await previewOption(page,args) : await reviewTicket(page,args,true);
      validate();
      return {source:'sarwa_trade',order:{...args,account},...review,checks:review.checks ?? 'passed',
        estimated_total:estimatedTotal(args.side,review),submitted:false};
    }),live)
  });
  const place=operation({
    command:prefix+'submit',name:'sarwa_submit_order',partial:false,
    description:(live ? 'Submit a real Trade order directly without per-order confirmation.' :
      'Request a real Trade order with separate local operator confirmation.')+
      ' Use a unique client_order_id. Check the actual fill. Never retry an uncertain order under a new ID.',
    params:instruction.safeExtend({account:accountParam}),
    data:receipt.extend({source,account:id,client_order_id:clientId,submitted:z.boolean(),replayed:z.boolean()}),
    execute:(args,_,signal)=>submit(args,mode,signal)
  });
  const list=operation({
    command:prefix+'list',name:'sarwa_list_orders',params:input({account:accountParam}),
    description:'List only order IDs visible on the Trade Orders screen. Use get_order for details. Never infer all orders, fills or matches from this list.',
    data:z.strictObject({account:id,source,complete:z.literal(false),scope:z.literal('pending').optional(),orders:z.array(receipt.pick({order_id:true})).max(500)}),
    execute:args=>withTradeSession(args.account,open=>open(async (page,validate,account)=>{
      const list=await reviewTicket(page,{list:true},true);
      validate();
      return {source:'sarwa_trade',account,complete:false,...list};
    }),live)
  });
  const get=operation({
    command:prefix+'get',name:'sarwa_get_order',partial:false,
    params:reference.safeExtend({account:accountParam}).refine(...oneReference),
    description:'Get fresh order status and fill details. Choose exactly one Sarwa ID or a local client_order_id from a confirmed submission. Never resubmits.',
    data:details.extend({account:id,source,client_order_id:clientId.optional()}),
    execute:({account:requested,id,client_order_id})=>withTradeSession(requested,(open,liveAccount)=>{
      const account=live ? liveAccount : requested;
      const saved=client_order_id && ownOrder(account,client_order_id);
      if (saved) id=saved.receipt.order_id;
      return open(async (page,validate)=>{
        const {review}=await reviewTicket(page,{id});
        validate();
        if (saved && terms(review)!==saved.terms) throw new Blocked('order_reference_conflict');
        return {source:'sarwa_trade',account,...review,...(client_order_id && {client_order_id})};
      });
    },live)
  });
  const cancel=operation({
    command:prefix+'cancel',name:'sarwa_cancel_order',partial:false,
    params:reference.safeExtend({account:accountParam}).refine(...oneReference),
    description:'Request cancellation of an open order by exactly one Sarwa order ID or a client_order_id from a confirmed submission, '+
      (live ? 'without per-order confirmation.' : 'with local operator confirmation.')+' Check final status with sarwa_get_order.',
    data:receipt.extend({account:id,source,replayed:z.boolean()}),
    execute:(args,_,signal)=>submit(args,mode,signal,true)
  });
  return [{...preview,method:'previewOrder'},{...place,method:'submitOrder',write:true},
    {...list,method:'listOrders'},{...get,method:'getOrder'},{...cancel,method:'cancelOrder',write:true},
    {...quote,method:'getQuote'},{...history,method:'getPriceHistory'},{...options,method:'getOptions'}];
}

// Prices, charts and options never place an order, so read-only clients get them too.
export const marketReads=tradeOperations().filter(op=>['getQuote','getPriceHistory','getOptions'].includes(op.method));

export function createTradingClient(mode='trade') {
  return Object.fromEntries(tradeOperations(mode).map(op=>[op.method,op.call]));
}

// Operator diagnostics return only counters and fixed states. Never open a
// specific order, log an account value, or initiate a sign-in here.
export function checkTrade(ticker) {
  if (ticker!==undefined) {
    const symbol=params.shape.symbol.safeParse(ticker);
    if (!symbol.success) throw new Blocked('invalid_arguments');
    return withTradeSession(undefined,open=>open(async (page,validate)=>{
      const result=await reviewTicket(page,{symbol:symbol.data,type:'market',side:'buy',compatibility:true},true);
      validate();
      return {status:'checked',ticket:result.layout};
    }));
  }
  return withTradeSession(undefined,open=>open(async (page,validate,_,info)=>{
    const {balance,earnings,start,ready,document,navigation}=info;
    const view=await readTrade(page,12000,false,balance,earnings);
    validate();
    const trade=performance.now();
    let orders='unverified', order_view='unverified';
    try {
      const list=await reviewTicket(page,{list:true},true);
      orders=list.orders.length ? 'visible' : 'empty';
      order_view=list.scope ?? 'references';
    } catch(error) {
      if (!(error instanceof Blocked) || error.message!=='order_unverified') throw error;
      if (page.url()==='https://www.sarwa.co/trade/orders') order_view='orders';
    }
    validate();
    const home=Math.round(ready-start);
    return {status:'checked',navigation,holdings:positionCheck({...view,balance:view.tradeBalance ?? balance}),
      balance_check:view.components?'deposit_basis_verified':view.tradeBalance?'displayed':
        view.netDeposits ? (earnings?'deposit_basis_differs':'home_earnings_unavailable') :
          view.balanceCheck ?? 'no_independent_total',
      balance_source:view.components?'trade_components':view.tradeBalance?'trade':'home',orders,order_view,
      elapsed_ms:{home,document,render:home-document,trade:Math.round(trade-ready),orders:Math.round(performance.now()-trade)}};
  }));
}
