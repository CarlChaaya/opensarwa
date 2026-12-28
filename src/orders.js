import { z } from 'zod';
import { input, money, operation } from './contracts.js';

const quantity = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/).regex(/[1-9]/);
const dollars = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/).regex(/[1-9]/);
export const order = input({
  symbol:z.string().regex(/^[A-Z]{1,6}(?:[.-][A-Z]{1,2})?$/),
  side:z.enum(['buy','sell']), type:z.enum(['market','limit']),
  qty:quantity.optional(), notional:dollars.optional(), limit_price:dollars.optional()
}).refine(o => (o.qty !== undefined) !== (o.notional !== undefined) &&
  (o.type === 'limit' ? o.limit_price !== undefined && o.qty !== undefined : o.limit_price === undefined),
  'Choose shares or a USD market amount. A limit requires shares and a USD limit price.');

// Show the exact share quantity × limit price before fees. No price feed,
// browser, account, journal or provider is involved in preparing a draft.
function gross(qty,price) {
  const units = (s,places) => {
    const [whole,part=''] = s.split('.');
    return BigInt(whole + part.padEnd(places,'0'));
  };
  const digits = (units(qty,6) * units(price,2)).toString().padStart(9,'0');
  const fraction = digits.slice(-8).replace(/0+$/,'').padEnd(2,'0');
  return {amount:digits.slice(0,-8)+'.'+fraction,currency:'USD'};
}

const review = 'Enter and confirm the order yourself in Sarwa Trade. Check the symbol, side, quantity or USD amount, price, fees and account. No order was sent.';
export const prepare = operation({
  command:'orders prepare', name:'sarwa_prepare_order', params:order, partial:false,
  description:'Prepare an unsent stock or ETF order draft locally. Enter shares as qty or USD as notional for a market order. Limit orders require qty and limit_price. No validation of tradability, funds, fees or execution. Never describe a draft as submitted.',
  data:z.strictObject({status:z.literal('draft'),submitted:z.literal(false),currency:z.literal('USD'),
    order,gross_at_limit:money.nullable(),review:z.literal(review)}),
  execute:order => ({
    status:'draft',submitted:false,currency:'USD',order,
    gross_at_limit:order.type === 'limit' ? gross(order.qty,order.limit_price) : null, review
  })
});

export const prepareOrder = prepare.call;
