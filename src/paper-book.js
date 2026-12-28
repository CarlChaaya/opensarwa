// Isolated synthetic broker. Cash and prices are integer cents, shares are
// integer millionths. A caller advances the clock, never a timer or feed.
import { Blocked } from './values.js';

const unit = 1_000_000n;
const prices = {
  TEST:[10000n,10000n,10100n,9900n,9800n],
  FUND:[5000n,5050n,4850n,4950n,5000n]
};
function parse(text, places) {
  const [whole,fraction = ''] = text.split('.');
  return BigInt(whole + fraction.padEnd(places,'0'));
}
function fixed(n, places) {
  const s = (n < 0n ? -n : n).toString().padStart(places+1,'0');
  return (n < 0n ? '-' : '') + s.slice(0,-places) + '.' + s.slice(-places);
}
const usd = n => ({amount:fixed(n,2),currency:'USD'});
const qty = n => fixed(n,6).replace(/0+$/,'').replace(/\.$/,'');
const value = (shares,price) => (shares * price + unit / 2n) / unit;
const min = (a,b) => a < b ? a : b;
const fee = gross => gross === 0n ? 0n : gross < 40000n ? 100n : (gross + 200n) / 400n;
const active = o => o.status === 'pending' || o.status === 'partially_filled';

function orderView(o) {
  return {...o.request,id:o.request.client_order_id,status:o.status,filled_qty:qty(o.filled),
    filled_value:usd(o.gross),fee:usd(fee(o.gross)),rejection:o.rejection,replaces:o.replaces,created_tick:o.created};
}

export class PaperBook {
  tick = 0;
  cash = 1_000_000n;
  shares = {TEST:0n,FUND:0n};
  orders = new Map();
  fills = [];
  history = [{tick:0,balance:usd(this.cash)}];

  quote(symbol) {
    const series = prices[symbol];
    return series[this.tick % series.length];
  }

  positions() {
    return Object.keys(this.shares).filter(s => this.shares[s] > 0n).map(symbol => ({
      symbol, quantity:qty(this.shares[symbol]), current_price:usd(this.quote(symbol)),
      market_value:usd(value(this.shares[symbol],this.quote(symbol)))
    }));
  }

  balance() {
    return this.cash + Object.keys(this.shares).reduce((sum,s) => sum + value(this.shares[s],this.quote(s)),0n);
  }

  available(except) {
    let cash = this.cash;
    const shares = {...this.shares};
    for (const o of this.orders.values()) {
      if (!active(o) || o === except) continue;
      const rest = o.size - o.filled;
      const {symbol,side} = o.request;
      if (side === 'sell') shares[symbol] -= rest;
      else {
        const gross = value(rest,o.limit ?? this.quote(symbol));
        cash -= gross + fee(o.gross + gross) - fee(o.gross);
      }
    }
    return {cash,shares};
  }

  account() {
    const available = this.available();
    return {id:'paper-usd',type:'trade',cash:usd(this.cash),balance:usd(this.balance()),
      buying_power:usd(available.cash < 0n ? 0n : available.cash),
      quotes:{TEST:usd(this.quote('TEST')),FUND:usd(this.quote('FUND'))}};
  }

  preview(request, except) {
    const {symbol,side} = request;
    const price = request.limit_price ? parse(request.limit_price,2) : this.quote(symbol);
    const size = parse(request.qty,6);
    const gross = value(size,price);
    const available = this.available(except);
    const cost = (side === 'buy' ? gross : -gross) + fee(gross);
    let rejection = null;
    if (!gross) rejection = 'order_too_small';
    else if (side === 'sell' && size > available.shares[symbol]) rejection = 'insufficient_shares';
    else if (cost > 0n && cost > available.cash) rejection = 'insufficient_cash';
    return {price:usd(price),notional:usd(gross),fee:usd(fee(gross)),cash_change:usd(-cost),rejection};
  }

  find(id) {
    const order = this.orders.get(id);
    if (!order) throw new Blocked('order_not_found');
    return order;
  }

  submit(request, previous = null) {
    const id = request.client_order_id;
    const existing = this.orders.get(id);
    const replaces = previous?.request.client_order_id ?? null;
    if (existing) {
      if (existing.replaces !== replaces || JSON.stringify(existing.request) !== JSON.stringify(request)) {
        throw new Blocked('order_conflict');
      }
      return orderView(existing);
    }
    if (previous && !active(previous)) throw new Blocked('order_closed');
    const {rejection} = this.preview(request,previous);
    if (previous) {
      if (rejection) throw new Blocked(rejection);
      previous.status = 'replaced';
    }
    const order = {
      request,replaces,rejection,status:rejection ? 'rejected' : 'pending',created:this.tick,
      size:parse(request.qty,6),limit:request.limit_price ? parse(request.limit_price,2) : null,
      filled:0n,gross:0n
    };
    this.orders.set(id,order);
    return orderView(order);
  }

  replace({id,client_order_id,qty,limit_price}) {
    const previous = this.find(id);
    const request = {...previous.request,client_order_id,qty};
    if (limit_price && request.type !== 'limit') throw new Blocked('invalid_arguments');
    if (limit_price) request.limit_price = limit_price;
    return this.submit(request,previous);
  }

  cancel({id}) {
    const order = this.find(id);
    if (!active(order) && order.status !== 'cancelled') throw new Blocked('order_closed');
    order.status = 'cancelled';
    return orderView(order);
  }

  fill(order, available) {
    const {symbol,side,client_order_id} = order.request;
    const price = this.quote(symbol);
    const buy = side === 'buy';
    if (!available || (order.limit && (buy ? price > order.limit : price < order.limit))) return 0n;
    const size = min(available,order.size - order.filled);
    const gross = value(size,price);
    const commission = fee(order.gross + gross) - fee(order.gross);
    const change = (buy ? -gross : gross) - commission;
    if (!gross || this.cash + change < 0n || (!buy && size > this.shares[symbol])) {
      order.rejection = !gross ? 'order_too_small' : buy ? 'insufficient_cash' : 'insufficient_shares';
      order.status = order.filled ? 'cancelled' : 'rejected';
      return 0n;
    }
    order.gross += gross;
    order.filled += size;
    order.status = order.filled === order.size ? 'filled' : 'partially_filled';
    this.cash += change;
    this.shares[symbol] += buy ? size : -size;
    this.fills.push({tick:this.tick,order_id:client_order_id,symbol,side,quantity:qty(size),
      price:usd(price),fee:usd(commission),cash_change:usd(change)});
    return size;
  }

  advance() {
    this.tick++;
    const liquidity = {TEST:5n * unit,FUND:5n * unit};
    for (const o of this.orders.values()) {
      if (!active(o)) continue;
      const {symbol,time_in_force} = o.request;
      liquidity[symbol] -= this.fill(o,liquidity[symbol]);
      if (active(o) && time_in_force === 'day' && this.tick % 4 === 0) o.status = 'expired';
    }
    const balance = usd(this.balance());
    this.history.push({tick:this.tick,balance});
    return {balance};
  }

  execute(method, args) {
    switch (method) {
      case 'listAccounts': return {accounts:[this.account()]};
      case 'getAccount': return {account:this.account()};
      case 'listPositions': return {positions:this.positions()};
      case 'getPortfolioHistory': return {history:this.history};
      case 'listActivities': return {activity:this.fills};
      case 'previewOrder': return this.preview(args);
      case 'getOrder': return {order:orderView(this.find(args.id))};
      case 'listOrders': {
        const orders = [...this.orders.values()].filter(o => args.status === 'all' ||
          (args.status === 'open' ? active(o) : !active(o)));
        return {orders:orders.map(orderView)};
      }
      case 'submitOrder': return {order:this.submit(args)};
      case 'replaceOrder': return {order:this.replace(args)};
      case 'cancelOrder': return {order:this.cancel(args)};
      case 'advanceMarket': return this.advance();
      default: throw new Blocked('invalid_arguments');
    }
  }
}
