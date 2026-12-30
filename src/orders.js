import { z } from 'zod';
import { input, money, operation } from './contracts.js';

// Crypto is named by its USD pair, such as BTCUSD.
export const isCrypto = symbol => /^[A-Z]{2,7}USD$/.test(symbol);
// An option contract has its standard symbol: ticker, expiry, C or P, strike.
export const contractSymbol = ({symbol,expiry,type,strike}) => {
  const [whole,part = ''] = strike.split('.');
  return symbol + expiry.slice(2).replaceAll('-','') + type[0].toUpperCase() + (whole + part.replace(/0+$/,'').padEnd(3,'0')).padStart(8,'0');
};
export function optionContract(name) {
  const match = /^([A-Z]{1,6}(?:[.-][A-Z]{1,2})?)(\d\d)(\d\d)(\d\d)([CP])(\d{5})(\d{3})$/.exec(name);
  if (!match) return null;
  const expiry = '20' + match.slice(2,5).join('-'), date = new Date(expiry);
  if (Number.isNaN(date.valueOf()) || date.toISOString().slice(0,10) !== expiry || !Number(match[6] + match[7])) return null;
  return {symbol:match[1],expiry,type:match[5] === 'C' ? 'call' : 'put',strike:Number(match[6]) + '.' + match[7].replace(/0$/,'')};
}
export const unit = symbol => optionContract(symbol) ? 'contracts' : isCrypto(symbol) ? 'units' : 'shares';
const quantity = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,6})?$/).regex(/[1-9]/);
const dollars = z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/).regex(/[1-9]/);
export const order = input({
  symbol:z.string().regex(/^(?:[A-Z]{1,6}(?:[.-][A-Z]{1,2})?|[A-Z]{2,7}USD)$/)
    .describe('Ticker such as AAPL, or a crypto pair such as BTCUSD.'),
  side:z.enum(['buy','sell']), type:z.enum(['market','limit','stop','stop_limit','trailing_stop']),
  qty:quantity.optional(), notional:dollars.optional(), limit_price:dollars.optional(),
  stop_price:dollars.optional().describe('USD price that triggers a stop or stop_limit order.'),
  trail_price:dollars.optional().describe('USD distance for a trailing_stop. Choose this or trail_percent.'),
  trail_percent:z.string().regex(/^(?:0|[1-9]\d?)(?:\.\d{1,2})?$/).regex(/[1-9]/).optional().describe('Percentage distance for a trailing_stop.'),
  time_in_force:z.enum(['day','gtc']).optional().describe('Default day, until the next market close. gtc lasts up to 90 days. Not for market orders.')
}).refine(o => (o.qty !== undefined) !== (o.notional !== undefined) && (o.type === 'market' || o.qty !== undefined),
  'Choose shares, or a USD amount for a market order.').refine(o =>
  (o.limit_price !== undefined) === ['limit','stop_limit'].includes(o.type) &&
  (o.stop_price !== undefined) === ['stop','stop_limit'].includes(o.type) &&
  [o.trail_price,o.trail_percent].filter(v => v !== undefined).length === (o.type === 'trailing_stop' ? 1 : 0) &&
  (o.type !== 'market' || o.time_in_force === undefined),
  'A limit needs limit_price, a stop needs stop_price, a stop_limit needs both, and a trailing_stop needs trail_price or trail_percent.').refine(o =>
  !isCrypto(o.symbol) || (['market','limit'].includes(o.type) && o.time_in_force !== 'day'),
  'Crypto supports market and limit orders. A crypto limit always lasts up to 90 days.');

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
  description:'Prepare an unsent stock, ETF or crypto order draft locally. Enter shares as qty or USD as notional for a market order. Other types require qty and their price fields. No validation of tradability, funds, fees or execution. Never describe a draft as submitted.',
  data:z.strictObject({status:z.literal('draft'),submitted:z.literal(false),currency:z.literal('USD'),
    order,gross_at_limit:money.nullable(),review:z.literal(review)}),
  execute:order => ({
    status:'draft',submitted:false,currency:'USD',order,
    gross_at_limit:order.limit_price ? gross(order.qty,order.limit_price) : null, review
  })
});

export const prepareOrder = prepare.call;
