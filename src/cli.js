#!/usr/bin/env node
import { disableLive, disconnect, doctor, login, review, snapshot, status, verify } from './session.js';
import { tradeAccounts, accounts, demo, demoOperation } from './accounts.js';
import { clientConfig, installBrowser } from './setup.js';
import { cash, tradeDetails, details, positions, activities, portfolio, portfolioHistory } from './reads.js';
import { readFileSync, statSync } from 'node:fs';
import { reconcileOperation } from './ledger.js';
import { paperOperations } from './paper.js';
import { prepare } from './orders.js';
import { checkTrade, marketReads, tradeOperations } from './execution.js';
import { table, verificationTable } from './table.js';
import { run } from './errors.js';
import { Blocked } from './values.js';
import { z } from 'zod';
import pkg from '../package.json' with {type:'json'};

const operations = [accounts, details, cash, positions, activities, portfolio, portfolioHistory, prepare, reconcileOperation];
const help = `OpenSarwa · Sarwa access for people, scripts and agents

  opensarwa demo               Try sample accounts without signing in
  opensarwa login              Connect or check a saved login
  opensarwa accounts list      Get balances only
  opensarwa portfolio          Combine balances, cash and holdings
  opensarwa cash               See buying power and withdrawal limits
  opensarwa positions list     Check holdings and reconciliation
  opensarwa activities list    Read recent activity, or all of it with --history
  opensarwa portfolio history  See your Trade account value over time
  opensarwa trade quote AAPL   See the price of a stock, ETF or crypto pair such as BTCUSD
  opensarwa trade history AAPL See past prices
  opensarwa trade options AAPL See option expirations, strikes and prices
  opensarwa verify --saved     Check access without displaying balances
  opensarwa doctor --trade     Check Trade and Orders, or add a ticker to check an empty ticket
  opensarwa disconnect         Remove the local session

  opensarwa config --help      Connect an agent
  opensarwa paper --help       Practice with simulated money
  opensarwa trade --help       Preview or supervise real orders
  opensarwa live --help        Direct real orders without per-order confirmation

Append --help to a command for options or --schema for a tool contract.
Results use tables in Terminal and JSON in scripts. Use --format to choose.`;

const guides={
  login:'opensarwa login [--guided | --renew | --live]\nSign in privately on Sarwa. A saved sign-in is checked first. Use --renew to replace it. --guided uses Mac dialogs.\n--live requests direct real orders without per-order confirmation. Use opensarwa live disable to turn this off.',
  config:'opensarwa config claude|cursor|codex|vscode [--demo | --balances | --read | --paper | --trade | --live]\nPrint settings to copy into your app. Default is demo. --trade requests local confirmation. --live can place real orders directly after opensarwa login --live.',
  mcp:'opensarwa mcp [--demo | --paper | --trade | --live | --tools NAME,NAME]\nStart a local stdio server. --trade requires local confirmation for each real order. --live uses direct access granted by opensarwa login --live.',
  paper:'opensarwa paper accounts list\nopensarwa paper positions list\nopensarwa paper orders preview | submit | get | list | cancel | replace\nopensarwa paper market step\nSynthetic TEST and FUND quotes only.',
  trade:`opensarwa trade quote <ticker>
opensarwa trade history <ticker> [--period 1d|1w|1m|3m|1y|2y|5y]
opensarwa trade options <ticker> [--expiry <date>] [--type call|put] [--strike <price>]
opensarwa trade preview <ticker> --side buy --notional <USD>
opensarwa trade list --account <account-id>
opensarwa trade get --account <account-id> (--id <order-id> | --client-order-id <reference>)
opensarwa trade submit <ticker> --side buy --notional <USD> --account <account-id> --client-order-id <reference>
opensarwa trade cancel --account <account-id> (--id <order-id> | --client-order-id <reference>)

Market is the default. For any other type use --qty with
  --type limit --limit-price <USD>
  --type stop --stop-price <USD>
  --type stop_limit --stop-price <USD> --limit-price <USD>
  --type trailing_stop (--trail-price <USD> | --trail-percent <percent>)
These last until market close. Add --time-in-force gtc to keep one for up to 90 days.
Submission and cancellation can move real money. They require local confirmation.
Never send a second order to resolve an uncertain result.`,
  live:`Direct orders can move real money without per-order confirmation.
Enable only on a trusted computer with opensarwa login --live.
Check access with opensarwa status. Turn it off with opensarwa live disable.

opensarwa live quote <ticker>
opensarwa live history <ticker> [--period 1d|1w|1m|3m|1y|2y|5y]
opensarwa live options <ticker> [--expiry <date>] [--type call|put] [--strike <price>]
opensarwa live preview <ticker> --side buy --notional <USD>
opensarwa live list
opensarwa live get (--id <order-id> | --client-order-id <reference>)
opensarwa live submit <ticker> --side buy --notional <USD> --client-order-id <reference>
opensarwa live cancel (--id <order-id> | --client-order-id <reference>)

The authorized Trade account is selected automatically. Add --account <account-id> to verify it.
For shares use --qty. Market is the default. See opensarwa trade --help for limit and stop orders.
If a result is uncertain, check Orders in Sarwa before doing anything else.`,
  accounts:'opensarwa accounts list\nopensarwa accounts get --account <account-id>',
  positions:'opensarwa positions list [--account <account-id>]\nVisible holdings and cash, checked against the account balance.',
  activities:'opensarwa activities list [--account <account-id>] [--from <date>] [--to <date>] [--limit <1-1000>] [--history] [--fills]\nRecent visible activity. Add --history to scroll back through older Invest and Trade activity, as far as --from if given.\nAdd --fills with an Invest --account to open each purchase, sale and dividend for its funds, shares and prices.',
  orders:'opensarwa orders prepare --symbol <ticker> --side buy|sell --type market|limit --qty <shares> [--limit-price <USD>]\nDraft only. See opensarwa trade --help for supervised orders.',
  reconcile:'opensarwa reconcile <file.json> [--format json|table]\nCheck statements or saved activity on this computer. Compares opening cash, movements and closing cash, and shows purchase cost where the records prove it.\nNothing is sent or saved. See --schema for the file format.',
  browser:'opensarwa browser install [--dry-run]\nSign-in installs Chromium automatically if needed.',
  verify:'opensarwa verify --saved\nCheck the saved login. Plain verify uses a one-time sign-in.',
  review:'opensarwa review [--trade]\nOpen a private browser with normal account rights.',
  demo:'opensarwa demo\nShow fictional accounts. Needs no sign-in and never opens Sarwa.',
  status:'opensarwa status\nShow whether a sign-in and direct live access are saved on this computer. Does not contact Sarwa.',
  doctor:'opensarwa doctor [--trade [<ticker>]]\nCheck the local setup. --trade also checks the Trade and Orders pages, and an empty ticket if you add a ticker. No order is sent.',
  disconnect:'opensarwa disconnect\nRemove the saved sign-in and approval from this computer. Orders at Sarwa are unchanged.',
  snapshot:'opensarwa snapshot\nRead every supported view at once. Kept for older integrations. Prefer opensarwa portfolio.',
  'live disable':'opensarwa live disable\nTurn off direct real orders. Reads keep working and existing orders are unchanged.',
  'browser install':'opensarwa browser install [--dry-run]\nInstall Chromium. Sign-in does this automatically if needed.'
};

function parseOptions(op, args) {
  const input = Object.create(null);
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!/^--[a-z]+(-[a-z]+)*$/.test(flag)) throw new Blocked('invalid_command');
    const key = flag.slice(2).replaceAll('-','_');
    if (!Object.hasOwn(op.params.shape,key) || Object.hasOwn(input,key)) throw new Blocked('invalid_command');
    if (['refresh','history','fills'].includes(key)) { input[key] = true; continue; }
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new Blocked('invalid_command');
    input[key] = ['limit','activity_limit'].includes(key) && /^\d{1,4}$/.test(value) ? Number(value) : value;
  }
  return input;
}

function statementFile(args) {
  try {
    const [path] = args;
    if (args.length !== 1 || path.startsWith('-') || !statSync(path).isFile() || statSync(path).size > 10e6) throw new Error();
    return JSON.parse(readFileSync(path,'utf8'));
  } catch { throw new Blocked('invalid_file'); }
}

function usage(op,paper) {
  const shape = z.toJSONSchema(op.params,{io:'input'});
  const options = Object.entries(shape.properties).map(([name,schema]) => {
    if (schema.type === 'boolean') return '[--' + name + ']';
    const flag = '--' + name.replaceAll('_','-');
    const values = schema.enum?.join('|') ?? schema.const ?? schema.format ?? schema.type;
    const part = flag + ' <' + values + '>';
    return shape.required?.includes(name) ? part : '[' + part + ']';
  });
  options.push('[--format json|table]');
  return ['opensarwa',...(paper ? ['paper'] : []),op.command,...options].join(' ') + '\n' + op.description;
}

async function dispatch(args) {
  if (args.length===2 && args[0]==='doctor' && args[1]==='--trade') return checkTrade();
  if (args.length===3 && args[0]==='doctor' && args[1]==='--trade' && !args[2].startsWith('-')) return checkTrade(args[2]);
  if (args[0] === 'config' && (args.length === 2 || args.length === 3)) return clientConfig(args[1],args[2]);
  if (args[0] === 'browser' && args[1] === 'install' &&
      (args.length === 2 || (args.length === 3 && args[2] === '--dry-run'))) return installBrowser(args.length === 3);
  const paper = args[0] === 'paper';
  if (paper) args = args.slice(1);
  const commands = paper ? paperOperations() : ['trade','live'].includes(args[0]) ? tradeOperations(args[0]) : operations;
  const count = !paper && ['cash','portfolio','reconcile'].includes(args[0]) && args[1]!=='history' ? 1 : 2;
  const op = args.length >= count && commands.find(o => o.command === args.slice(0,count).join(' '));
  if (op) {
    let flags=args.slice(count);
    if (flags.length === 1 && flags[0] === '--schema') {
      return {input:z.toJSONSchema(op.params,{io:'input'}),output:z.toJSONSchema(op.output)};
    }
    if (['--help','-h'].includes(flags.at(-1)) &&
        (flags.length === 1 || (flags.length === 2 && !flags[0].startsWith('-')))) return usage(op,paper);
    if (['trade quote','trade history','live history','trade options','live options','trade preview','trade submit','live quote','live preview','live submit'].includes(op.command) && flags[0] && !flags[0].startsWith('-')) {
      flags=['--symbol',flags[0].toUpperCase(),...flags.slice(1)];
    }
    return op.call(op === reconcileOperation ? statementFile(flags) : parseOptions(op,flags));
  }
  if (paper) throw new Blocked('invalid_command');
  if (args.length===2 && args[0]==='live' && args[1]==='disable') return disableLive();
  if (args.length === 2 && args[0] === 'review' && args[1] === '--trade') return review(true);
  if (args[0] === 'orders') throw new Blocked(['list','get'].includes(args[1]) ? 'unsupported_view' : 'live_trading_unavailable');
  if (args.length === 2 && args[0] === 'verify' && args[1] === '--saved') return verify(false,true);
  if (['login','verify'].includes(args[0]) && (args.length === 1 ||
      (args.length === 2 && (['--guided','--confirm-permission'].includes(args[1]) ||
       (args[0] === 'login' && ['--renew','--live'].includes(args[1])))))) {
    const guided = args[1] === '--guided';
    if (args[0] === 'verify') return verify(guided);
    const result = await login(guided,args[1] === '--renew' || args[1] === '--confirm-permission',args[1]==='--live');
    const state = result.signed_in ? 'Connected.' : 'Already connected.';
    process.stderr.write(state + ' Check your balances with opensarwa accounts list\n');
    if (result.live) process.stderr.write(liveWarning+'\n');
    return result;
  }
  if (args.length === 1) {
    if (args[0] === 'demo') return demo();
    if (args[0] === 'doctor') return doctor();
    if (args[0] === 'status') return status();
    if (args[0] === 'review') return review();
    if (args[0] === 'snapshot') return snapshot();
    if (args[0] === 'disconnect') return disconnect();
  }
  throw new Blocked('invalid_command');
}

function serverOptions(args) {
  const reads = [...operations,...marketReads];
  if (args.length === 1) return [reads];
  if (args.length === 2 && args[1] === '--demo') return [[demoOperation],{demo:true}];
  if (args.length === 2 && args[1] === '--paper') return [paperOperations(),{paper:true}];
  if (args.length === 2 && ['--trade','--live'].includes(args[1])) {
    const mode=args[1]==='--live' ? 'live' : 'guided';
    return [[tradeAccounts,tradeDetails,cash,positions,activities,portfolio,portfolioHistory,reconcileOperation,...tradeOperations(mode)],{trade:mode,includeSnapshot:false}];
  }
  if (args.length === 3 && args[1] === '--tools') {
    const names = new Set(args[2].split(','));
    const selected = reads.filter(op => names.has(op.name));
    const includeSnapshot = names.has('sarwa_snapshot');
    if (selected.length + Number(includeSnapshot) === names.size) return [selected,{includeSnapshot}];
  }
  throw new Blocked('invalid_command');
}

const liveWarning='Direct real orders enabled without per-order confirmation. Turn off with opensarwa live disable.';

async function main(args) {
  if (!args.length || (args.length === 1 && ['help','--help','-h'].includes(args[0]))) return help;
  const topic = ['--help','-h'].includes(args.at(-1)) && args.slice(0,-1).join(' ');
  if (topic && Object.hasOwn(guides,topic)) return guides[topic];
  if (args.length === 1 && args[0] === '--version') return pkg.version;
  if (args[0] === 'mcp') {
    const config = serverOptions(args);
    try { await (await import('./mcp.js')).serve(...config); }
    catch {
      console.error('The MCP server could not start. Check the Node.js version and reinstall OpenSarwa.');
      process.exitCode = 1;
    }
    return;
  }
  const formatted = args.at(-2) === '--format';
  if (formatted && (!['json','table'].includes(args.at(-1)) || args[0] === 'config' ||
      (args.at(-1) === 'table' && !['accounts','cash','portfolio','positions','activities','orders','trade','live','demo','paper','reconcile'].includes(args[0])))) {
    throw new Blocked('invalid_command');
  }
  const result = await dispatch(formatted ? args.slice(0,-2) : args);
  if (result.status === 'incomplete') process.exitCode = 1;
  if (result.data && (formatted ? args.at(-1) === 'table' : process.stdout.isTTY)) return table(result.data);
  if (!formatted && process.stdout.isTTY) {
    if (args[0] === 'login') return;
    if (args[0] === 'verify') return verificationTable(result);
    if (args[0] === 'disconnect') return 'Disconnected. Local sign-in and approval removed.';
    if (args[0] === 'live' && args[1] === 'disable' && result.status!=='blocked') return 'Direct real orders disabled. Existing orders are unchanged.';
    if (args[0] === 'status') return result.status === 'configured'
      ? 'Sign-in saved. Run opensarwa accounts list to check the session.'+(result.live ? '\n'+liveWarning : '')
      : 'Disconnected. Run opensarwa login to connect.';
  }
  return result;
}

const args = process.argv.slice(2);
const result = await run(() => main(args));
if (result?.status === 'blocked') {
  process.exitCode = 1;
  // Setup and syntax failures keep their flat fields. Every failure also has
  // the error object used by operations, so callers can always read error.reason.
  result.error ??= {reason:result.reason,message:result.message,...(result.stage && {stage:result.stage})};
}
if (result?.status === 'blocked' && process.stdout.isTTY && args.at(-2) !== '--format') {
  const {reason,message,fields} = result.error;
  console.error(message + ' (' + reason + ')' + (fields ? '\nCheck: --' + fields.join(', --').replaceAll('_','-') : '').replaceAll('--accounts[','accounts['));
} else if (result !== undefined) console.log(typeof result === 'string' ? result : JSON.stringify(result));
