import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { z } from 'zod';
import { decimal, id, input, money, operation } from './contracts.js';
import { order } from './orders.js';
import { macApproval, withTradeSession } from './session.js';
import { atomicWrite, exists, privateFile } from './storage.js';
import { reviewTicket } from './ticket.js';
import { Blocked } from './values.js';

const params=order.safeExtend({account:id}).refine(o=>o.side!=='sell' || !!o.qty,'Sell by share quantity.');
const clientId=z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/);
const receipt=z.strictObject({
  order_id:z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/),
  status:z.enum(['pending','submitted','accepted','partially_filled','filled','rejected','cancelled','cancel_pending','expired'])
});
const lookup=input({account:id,id:receipt.shape.order_id});
const details=receipt.extend({
  symbol:order.shape.symbol,side:order.shape.side,type:order.shape.type,
  qty:decimal.nullable(),notional:decimal.nullable(),limit_price:decimal.nullable(),
  filled_qty:decimal.nullable(),average_fill_price:money.nullable()
});
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const record=z.strictObject({fingerprint:z.string().regex(/^[a-f0-9]{64}$/),receipt:receipt.nullable()});
const source=z.literal('sarwa_trade');

function summary(o,r) {
  if (o.id) return [
    'CANCEL REAL ORDER · Sarwa Trade · Account '+o.account,
    'Order '+o.id+' · '+r.side.toUpperCase()+' '+r.symbol+' · '+(r.qty ? r.qty+' shares' : r.notional+' USD'),
    (r.limit_price ? 'Limit '+r.limit_price+' USD' : 'Market')+' · '+r.status+' · Filled shares '+(r.filled_qty ?? 'unknown'),
    'An order may still fill before Sarwa confirms the cancellation.'
  ];
  const size=o.qty ? o.qty+' shares' : o.notional+' USD';
  const quoted=[];
  if (r.price) {
    const cents=s=>{
      const [whole,part='']=s.split('.');
      return BigInt(whole+part.padEnd(2,'0'));
    };
    const buying=o.side==='buy';
    const total=cents(r.estimated_value.amount)+(buying ? 1n : -1n)*cents(r.fee.amount);
    quoted.push('Estimated '+(r.estimated_shares ?? o.qty)+' shares at '+r.price.amount+' USD per share',
      (buying ? 'Estimated total including fee ' : 'Estimated proceeds after fee ')+
        (total/100n)+'.'+String(total%100n).padStart(2,'0')+' USD',
      'The '+(buying ? 'Buy' : 'Sell')+' button may place this order immediately.');
  }
  return [
    'REAL MONEY · Sarwa Trade · Account '+o.account,
    o.side.toUpperCase()+' '+o.symbol+' · '+size+' · '+(o.limit_price ? 'Limit '+o.limit_price+' USD per share' : 'Market price can change'),
    'Estimated value '+r.estimated_value.amount+' USD · Fee '+r.fee.amount+' USD',
    ...quoted,
    'Client order ID '+o.client_order_id,
    'Confirm only if this is your intended order and your agreement allows automated order entry.'
  ];
}

// No flag, environment variable or MCP argument can supply the approval.
// Expired confirmations and closed terminals never authorize an action.
async function confirm(guided,stage,lines,phrase) {
  const signal=AbortSignal.timeout(60_000);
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
async function submit(args,guided) {
  assertOperator(guided);
  const {account,client_order_id,id}=args;
  const fingerprint=digest(args);
  const output=(result,replayed)=>({source:'sarwa_trade',account,...result,replayed,
    ...(!id && {client_order_id,submitted:result.status!=='rejected'})});
  let dispatched=false;
  try {
    return await withTradeSession(account,async open=>{
      const dir=join(homedir(),'.opensarwa-orders');
      const file=join(dir,digest(id ? ['cancel',id] : client_order_id)+'.json');
      if (exists(dir,true) && exists(file)) {
        let saved;
        try { saved=record.parse(JSON.parse(readFileSync(file,'utf8'))); }
        catch { throw new Blocked('invalid_order_record'); }
        if (saved.fingerprint!==fingerprint) throw new Blocked('order_conflict');
        if (!saved.receipt) throw new Blocked('order_uncertain');
        return output(saved.receipt,true);
      }
      return open(async (page,validate)=>{
        const ticket=await reviewTicket(page,id ? {...args,cancel:true} : args);
        if (id && !details.safeParse(ticket.review).success) throw new Blocked('order_unverified');
        validate();
        await confirm(guided,id ? 'trade-cancel':'trade-submit',summary(args,ticket.review),id ? 'CANCEL '+id:'SUBMIT '+args.symbol);
        validate();
        if (!exists(dir,true)) mkdirSync(dir,{mode:0o700});
        if (exists(file)) throw new Blocked('order_conflict');
        writeFileSync(file,JSON.stringify({fingerprint,receipt:null}),{...privateFile,flush:true});
        dispatched=true;
        const result=receipt.parse(await ticket.submit(async review=>{
          validate();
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
        atomicWrite(file,{fingerprint,receipt:result});
        return output(result,false);
      });
    });
  } catch (error) {
    if (dispatched) throw new Blocked('order_uncertain');
    throw error;
  }
}

export function tradeOperations(guided=false) {
  const preview=operation({
    command:'trade preview',name:'sarwa_preview_order',partial:false,
    params:params.safeExtend({account:id.optional(),type:order.shape.type.default('market')}),
    description:'Preview one stock or ETF by symbol and side. Use notional for a USD market buy, or qty for shares. The single Trade account is selected automatically. Never submits.',
    data:z.strictObject({source,order:params,estimated_value:money,fee:money,estimated_shares:decimal.optional(),
      buying_power:money.optional(),available_shares:decimal.optional(),price:money.optional(),submitted:z.literal(false)}),
    execute:args=>withTradeSession(args.account,open=>open(async (page,validate,account)=>{
      const {review}=await reviewTicket(page,args,true);
      validate();
      return {source:'sarwa_trade',order:{...args,account},...review,submitted:false};
    }))
  });
  const place=operation({
    command:'trade submit',name:'sarwa_submit_order',partial:false,
    description:'Request a real Trade order with separate local operator confirmation. Use a unique client_order_id. A receipt is not a fill. Never retry an uncertain order under a new ID.',
    params:params.safeExtend({client_order_id:clientId}),
    data:receipt.extend({source,account:id,client_order_id:clientId,submitted:z.boolean(),replayed:z.boolean()}),
    execute:args=>submit(args,guided)
  });
  const get=operation({
    command:'trade get',name:'sarwa_get_order',partial:false,params:lookup,
    description:'Check the current Trade order status by the exact Sarwa order ID. Missing fill fields are unknown.',
    data:details.extend({account:id,source}),
    execute:args=>withTradeSession(args.account,open=>open(async (page,validate)=>{
      const {review}=await reviewTicket(page,args);
      validate();
      return {source:'sarwa_trade',account:args.account,...review};
    }))
  });
  const cancel=operation({
    command:'trade cancel',name:'sarwa_cancel_order',partial:false,params:lookup,
    description:'Request cancellation of an open order by exact Sarwa order ID with local operator confirmation. Check final status with sarwa_get_order.',
    data:receipt.extend({account:id,source,replayed:z.boolean()}),
    execute:args=>submit(args,guided)
  });
  return [{...preview,method:'previewOrder'},{...place,method:'submitOrder',write:true},
    {...get,method:'getOrder'},{...cancel,method:'cancelOrder',write:true}];
}

export function createTradingClient() {
  return Object.fromEntries(tradeOperations().map(op=>[op.method,op.call]));
}
