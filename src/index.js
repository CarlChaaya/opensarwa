import { tradeAccounts, accounts } from './accounts.js';
import { cash, tradeDetails, details, positions, activities, portfolio, portfolioHistory } from './reads.js';
import { reconcileStatements } from './ledger.js';
import { createReader } from './reader.js';
import { createTradingClient as orderMethods, marketReads } from './execution.js';

function methods(reader,list=accounts,get=details) {
  return {
    listAccounts:args => list.call(args,reader),
    getCash:args => cash.call(args,reader),
    getPortfolio:args => portfolio.call(args,reader),
    getAccount:args => get.call(args,reader),
    listPositions:args => positions.call(args,reader),
    listActivities:args => activities.call(args,reader),
    reconcileStatements,
    getPortfolioHistory:args => portfolioHistory.call(args,reader),
    ...Object.fromEntries(marketReads.map(op => [op.method,args => op.call(args,reader)]))
  };
}

// One-shot calls release the profile before returning. A client can reuse
// one browser for a burst of reads and can always be closed explicitly.
export const {listAccounts,getAccount,getCash,getPortfolio,listPositions,listActivities,getPortfolioHistory,
  getQuote,getPriceHistory,getOptions} = methods();

export function createClient() {
  const reader = createReader();
  return {...methods(reader),close:reader.close,[Symbol.asyncDispose]:reader.close};
}
export { reconcileStatements } from './ledger.js';
export { demo } from './accounts.js';
export { createPaperClient } from './paper.js';
export { prepareOrder } from './orders.js';
// Trading clients always make fresh reads, including immediately after a write.
export function createTradingClient() {
  return {...methods(undefined,tradeAccounts,tradeDetails),...orderMethods()};
}
// Only the explicit direct client can use a separately authorized live grant.
export function createLiveClient() {
  return {...methods(undefined,tradeAccounts,tradeDetails),...orderMethods('live')};
}
