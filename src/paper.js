import { setTimeout as delay } from 'node:timers/promises';
import { mkdirSync, readFileSync, statSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { input, money, operation } from './contracts.js';
import { Blocked } from './values.js';
import { atomicWrite, createTurns, exists, withLock } from './storage.js';
import { PaperBook } from './paper-book.js';

const account = z.literal('paper-usd');
const symbol = z.enum(['TEST','FUND']);
const side = z.enum(['buy','sell']);
const quantity = z.string().regex(/^(?:0|[1-9]\d{0,5})(?:\.\d{1,6})?$/);
const positive = s => /[1-9]/.test(s);
const qty = quantity.refine(positive,'Quantity must be positive.');
const limit_price = z.string().regex(/^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/).refine(positive,'Price must be positive.').optional();
const id = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/);
const tick = z.int().nonnegative();
const terms = {account,symbol,side,qty,type:z.enum(['market','limit']),limit_price,time_in_force:z.enum(['day','gtc']).default('day')};
const ticket = fields => input({...terms,...fields}).refine(
  r => (r.type === 'limit') === (r.limit_price !== undefined), 'Supply limit_price only for a limit order.');
const rejection = z.enum(['insufficient_cash','insufficient_shares','order_too_small']).nullable();
const order = z.strictObject({...terms,client_order_id:id,id,created_tick:tick,filled_qty:quantity,filled_value:money,
  fee:money,rejection,replaces:id.nullable(),
  status:z.enum(['pending','partially_filled','filled','cancelled','rejected','expired','replaced'])});
const summary = z.strictObject({id:account,type:z.literal('trade'),cash:money,balance:money,
  buying_power:money,quotes:z.strictObject({TEST:money,FUND:money})});
const optionalAccount = input({account:account.optional()});
const fill = z.strictObject({tick,order_id:id,symbol,side,quantity,price:money,fee:money,cash_change:money});

const methods = {
  listAccounts:['accounts list',input({}),{accounts:z.array(summary)},'List the synthetic USD account with quotes.'],
  getAccount:['accounts get',input({account}),{account:summary},'Read synthetic balances, buying power and quotes.'],
  listPositions:['positions list',optionalAccount,{positions:z.array(z.strictObject({symbol,quantity,current_price:money,market_value:money}))},'List simulated positions.'],
  listActivities:['activities list',optionalAccount,{activity:z.array(fill)},'List simulated fills in tick order.'],
  getPortfolioHistory:['portfolio history',optionalAccount,{history:z.array(z.strictObject({tick,balance:money}))},'Read the simulated equity curve.'],
  previewOrder:['orders preview',ticket({}),{price:money,notional:money,fee:money,cash_change:money,rejection},'Estimate a synthetic order without placing it.'],
  listOrders:['orders list',input({account:account.optional(),status:z.enum(['all','open','closed']).default('all')}),{orders:z.array(order)},'List simulated orders.'],
  getOrder:['orders get',input({account,id}),{order},'Look up a synthetic order by its client order ID.'],
  submitOrder:['orders submit',ticket({client_order_id:id}),{order},'Queue a paper order with a unique client order ID. Fills require a market step.'],
  replaceOrder:['orders replace',input({account,id,client_order_id:id,qty,limit_price}),{order},'Replace the unfilled remainder with a new quantity and new ID.'],
  cancelOrder:['orders cancel',input({account,id}),{order},'Cancel the remaining simulated quantity.'],
  advanceMarket:['market step',input({}),{balance:money},'Advance the simulation one tick and process eligible orders. Four ticks per day.']
};
const writes = new Set(['submitOrder','replaceOrder','cancelOrder','advanceMarket']);
const event = z.strictObject({method:z.enum([...writes]),args:z.record(z.string(),z.unknown())});
const journal = z.strictObject({version:z.literal(1),events:z.array(event).max(2000)});

// Store only validated synthetic instructions. Replay deterministically on
// restart, so partial fills and client IDs survive a lost CLI/MCP response.
function loadBook(file) {
  const book = new PaperBook();
  if (!exists(file)) return {book,events:[]};
  try {
    if (statSync(file).size > 2_000_000) throw new Error();
    const {events} = journal.parse(JSON.parse(readFileSync(file,'utf8')));
    for (const {method,args} of events) book.execute(method,methods[method][1].parse(args));
    return {book,events};
  } catch { throw new Blocked('invalid_paper_book'); }
}

const inTurn = createTurns(1000);

// Every command holds the lock for milliseconds. Wait briefly for another
// process instead of failing parallel CLI calls.
async function locked(path,task) {
  for (const deadline = performance.now()+5000;;) {
    try { return await withLock(path,task); }
    catch (error) {
      if (!(error instanceof Blocked) || error.message !== 'busy' || performance.now() >= deadline) throw error;
      await delay(5+Math.random()*25);
    }
  }
}

function persistent(method,args) {
  const root = join(homedir(),'.opensarwa-paper');
  const file = join(root,'book.json');
  const writing = writes.has(method);
  if (!exists(root,true)) {
    if (!writing) return evaluate(new PaperBook(),method,args);
    try { mkdirSync(root,{mode:0o700}); }
    catch (error) { if (error.code !== 'EEXIST' || !exists(root,true)) throw error; }
  }
  return locked(join(root,'busy'),() => {
    const {book,events} = loadBook(file);
    const count = book.orders.size;
    const wasCancelled = method === 'cancelOrder' && book.orders.get(args.id)?.status === 'cancelled';
    const result = evaluate(book,method,args);
    if (book.orders.size !== count || method === 'advanceMarket' || (method === 'cancelOrder' && !wasCancelled)) {
      if (events.length >= 2000) throw new Blocked('paper_limit');
      events.push({method,args});
      atomicWrite(file,{version:1,events});
    }
    return result;
  });
}

function evaluate(book,method,args) {
  const data = book.execute(method,args);
  return {source:'paper',tick:book.tick,...data};
}

export function paperOperations(persist = true) {
  const book = persist ? null : new PaperBook();
  return Object.entries(methods).map(([method,[command,params,fields,description]]) => {
    const name = 'sarwa_paper_' + method.replace(/[A-Z]/g,c => '_' + c.toLowerCase());
    const op = operation({
      command,name,params,description,partial:false,
      data:z.strictObject({source:z.literal('paper'),tick,...fields}),
      execute:args => persist ? inTurn(() => persistent(method,args)) : evaluate(book,method,args)
    });
    return {...op,method,write:writes.has(method)};
  });
}

export function createPaperClient(options = {}) {
  const {persistent} = input({persistent:z.boolean().default(false)}).parse(options);
  return Object.fromEntries(paperOperations(persistent).map(op => [op.method,op.call]));
}
