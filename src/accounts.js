import { z } from 'zod';
import { id, money, operation, valuationTime, visibility } from './contracts.js';
import { readAccounts } from './session.js';
import { summarize } from './values.js';

const access = z.enum(['detail_view','embedded_only','unverified']);
export const account = z.strictObject({
  id, type:z.enum(['trade','invest','save','classic','crypto']),
  variant:z.enum(['Save+','Save Halal']).nullable(),
  ownership:z.enum(['Individual','Joint','Corporate','unknown']),
  balance:money, valuation_time:valuationTime,
  capabilities:z.strictObject({
    positions:access, activity:access, orders:z.boolean(), trading:z.boolean(),
    history:z.literal(false).describe('Always false. Use value_history and activity_history.'),
    value_history:access, activity_history:access
  }),
  coverage:z.strictObject({balance:z.literal('visible'), ownership:visibility, valuation_time:visibility})
});

const overview = z.strictObject({
  source:z.enum(['home','dashboard','demo']),
  retrieved_at:z.iso.datetime(),
  scope:z.literal('visible_accounts_only'),
  inventory:z.strictObject({
    visible_count:z.int().positive().max(50), completeness:z.literal('unverified'),
    home_balance_reconciled:z.literal(true).optional(), home_earnings_reconciled:z.boolean().optional()
  }),
  overall_balance:money.nullable(),
  accounts:z.array(account).min(1).max(50),
  omitted:z.array(z.enum(['details','positions','activity','orders','history']))
});

function routeAllowed(a,result) {
  return result.inventory.home_balance_reconciled===true && a.balance.currency==='USD' &&
    (result.tradeCount ?? result.accounts.filter(row=>row.product==='Trade').length)===1;
}

export function accountView(a,result,supervised=false) {
  const single=(result.tradeCount ?? result.accounts.filter(row=>row.product==='Trade').length)===1;
  const enabled=supervised && a.product==='Trade' && routeAllowed(a,result);

  const save = a.product.startsWith('Save');
  const route = !result.inventory.home_balance_reconciled ? 'embedded_only' :
    ['Trade','Invest'].includes(a.product) ? 'detail_view' : 'unverified';
  const past = route==='detail_view' && (a.product==='Invest' || single) ? route : 'unverified';
  return {
    id:a.alias, type:save ? 'save' : a.product.toLowerCase(),
    variant:save && a.product !== 'Save' ? a.product : null,
    ownership:a.ownership, balance:a.balance, valuation_time:a.valuation_time,
    capabilities:{positions:route,activity:route,orders:enabled,history:false,trading:enabled,
      value_history:past,activity_history:past},
    coverage:{balance:'visible', ownership:a.coverage.ownership, valuation_time:a.coverage.valuation_time}
  };
}

export function accountList(result,supervised=false) {
  const {scope, inventory, overall_balance, retrieved_at} = result;
  return {
    source:inventory.home_balance_reconciled ? 'home' : 'dashboard',
    scope, inventory, overall_balance, retrieved_at,
    accounts:result.accounts.map(a => accountView(a,result,supervised)),
    omitted:['details','positions','activity','orders','history']
  };
}

const listOperation = supervised => operation({
  dashboard:true, command:'accounts list', name:'sarwa_list_accounts', data:overview,
  description:'List visible authorized accounts, IDs, balances and valuation dates in one overview read. Overall balance is the reconciled dashboard figure. Coverage may be partial.',
  execute:async (_,read = readAccounts) => accountList(await read('accounts'),supervised)
});

export const accounts=listOperation(false), tradeAccounts=listOperation(true);

export const demoOperation = operation({
  command:'demo', name:'sarwa_demo_accounts', data:overview,
  description:'Show three synthetic example accounts. No financial account or browser is accessed.',
  execute() {
    const cards = [['Invest','520.31'],['Trade','127.50'],['Save+','0.00']].map(([product,balance]) => ({
      fields:{product,balance,currency:'USD','account name':product, ownership:'Individual'}
    }));
    const data = summarize(cards, 'offline-example', {}, 'accounts');
    return {...accountList(data), source:'demo'};
  }
});

export const demo = demoOperation.call;
