#!/usr/bin/env node
import { disconnect, doctor, login, review, snapshot, status, verify } from './session.js';
import { accounts, demo, demoOperation } from './accounts.js';
import { clientConfig, installBrowser } from './setup.js';
import { cash, details, positions, activities } from './reads.js';
import { paperOperations } from './paper.js';
import { prepare } from './orders.js';
import { tradeOperations } from './execution.js';
import { table, verificationTable } from './table.js';
import { run } from './errors.js';
import { Blocked } from './values.js';
import { z } from 'zod';
import pkg from '../package.json' with {type:'json'};

const operations = [accounts, details, cash, positions, activities, prepare];
const help = `OpenSarwa

  opensarwa login                         Sign in privately and approve account access
  opensarwa accounts list                 Check visible balances
  opensarwa cash                          Cash and buying power by account
  opensarwa disconnect                    Remove the saved sign-in and approval

On first sign-in, OpenSarwa downloads Chromium if needed. Use opensarwa
verify for a one-time check or opensarwa demo for sample data.
Account reads display tables in Terminal and JSON when piped.

opensarwa demo --format table
opensarwa config claude|cursor|vscode|codex [--demo | --balances | --read | --paper | --trade]
opensarwa browser install [--dry-run]
opensarwa verify [--saved | --guided | --confirm-permission]
opensarwa mcp --demo
opensarwa accounts list [--format table | --schema]
opensarwa accounts get --account <id>
opensarwa positions list [--account <id>]
opensarwa activities list [--account <id>] [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--limit 1-100]
opensarwa orders prepare --symbol <ticker> --side buy|sell --type market|limit --qty <shares> [--limit-price <USD>]
opensarwa review --trade                 Open Sarwa Trade for manual review only
opensarwa trade preview <ticker> --side buy --notional <USD>
opensarwa trade submit <ticker> --side buy --notional <USD> --account <id> --client-order-id <unique-id>
opensarwa trade preview [--account <id>] --symbol <ticker> --side buy|sell --type market|limit --qty <shares> [--limit-price <USD>]
opensarwa trade submit --account <id> --symbol <ticker> --type market|limit --side buy|sell --qty <shares> --client-order-id <unique-id>
opensarwa trade get --account <id> --id <Sarwa-order-id>
opensarwa trade cancel --account <id> --id <Sarwa-order-id>
opensarwa mcp --trade                    Separate supervised trading mode (Mac)
opensarwa doctor | status | login [--renew | --guided | --confirm-permission] | review | snapshot | disconnect
opensarwa mcp [--tools sarwa_list_accounts,sarwa_list_positions]
opensarwa paper accounts list | paper accounts get --account paper-usd
opensarwa paper orders preview | submit | get | list | cancel | replace
opensarwa paper market step | paper positions list | paper activities list | paper portfolio history
opensarwa mcp --paper

Add --help for usage or --schema for a JSON contract. Paper trading uses
synthetic TEST and FUND quotes. Trade submission uses real money and requires
local approval. Never send a second order after an uncertain result.

Use login only after verifying permission for automated reads and data processing.
Enter credentials only in the dedicated browser. Financial results are private.
Review opens an interactive browser. Disconnect removes approval and the profile.`;

function parseOptions(op, args) {
  const input = Object.create(null);
  for (let i = 0; i < args.length; i++) {
    const flag = args[i];
    if (!/^--[a-z]+(-[a-z]+)*$/.test(flag)) throw new Blocked('invalid_command');
    const key = flag.slice(2).replaceAll('-','_');
    if (!Object.hasOwn(op.params.shape,key) || Object.hasOwn(input,key)) throw new Blocked('invalid_command');
    if (key === 'refresh') { input.refresh = true; continue; }
    const value = args[++i];
    if (!value || value.startsWith('--')) throw new Blocked('invalid_command');
    input[key] = key === 'limit' && /^\d{1,3}$/.test(value) ? Number(value) : value;
  }
  return input;
}

function usage(op,paper) {
  const shape = z.toJSONSchema(op.params,{io:'input'});
  const options = Object.entries(shape.properties).map(([name,schema]) => {
    if (name === 'refresh') return '[--refresh]';
    const flag = '--' + name.replaceAll('_','-');
    const values = schema.enum?.join('|') ?? schema.const ?? schema.format ?? schema.type;
    const part = flag + ' <' + values + '>';
    return shape.required?.includes(name) ? part : '[' + part + ']';
  });
  options.push('[--format json|table]');
  return ['opensarwa',...(paper ? ['paper'] : []),op.command,...options].join(' ') + '\n' + op.description;
}

async function dispatch(args) {
  if (args[0] === 'config' && (args.length === 2 || args.length === 3)) return clientConfig(args[1],args[2]);
  if (args[0] === 'browser' && args[1] === 'install' &&
      (args.length === 2 || (args.length === 3 && args[2] === '--dry-run'))) return installBrowser(args.length === 3);
  const paper = args[0] === 'paper';
  if (paper) args = args.slice(1);
  const commands = paper ? paperOperations() : args[0]==='trade' ? tradeOperations() : operations;
  const count = !paper && args[0]==='cash' ? 1 : 2;
  const op = args.length >= count && commands.find(o => o.command === args.slice(0,count).join(' '));
  if (op) {
    let flags=args.slice(count);
    if (flags.length === 1 && flags[0] === '--schema') {
      return {input:z.toJSONSchema(op.params,{io:'input'}),output:z.toJSONSchema(op.output)};
    }
    if (flags.length === 1 && ['--help','-h'].includes(flags[0])) return usage(op,paper);
    if (['trade preview','trade submit'].includes(op.command) && flags[0] && !flags[0].startsWith('-')) {
      flags=['--symbol',flags[0].toUpperCase(),...flags.slice(1)];
      if (op.command==='trade submit' && !flags.includes('--type')) flags.push('--type','market');
    }
    return op.call(parseOptions(op,flags));
  }
  if (paper) throw new Blocked('invalid_command');
  if (args.length === 2 && args[0] === 'review' && args[1] === '--trade') return review(true);
  if (args[0] === 'orders') throw new Blocked(['list','get'].includes(args[1]) ? 'unsupported_view' : 'live_trading_unavailable');
  if (args[0] === 'portfolio' && args[1] === 'history') throw new Blocked('unsupported_view');
  if (args.length === 2 && args[0] === 'verify' && args[1] === '--saved') return verify(false,true);
  if (['login','verify'].includes(args[0]) && (args.length === 1 ||
      (args.length === 2 && (['--guided','--confirm-permission'].includes(args[1]) ||
       (args[0] === 'login' && args[1] === '--renew'))))) {
    const guided = args[1] === '--guided';
    if (args[0] === 'verify') return verify(guided);
    const result = await login(guided,args[1] === '--renew' || args[1] === '--confirm-permission');
    const state = result.session === 'verified' ? 'Already connected.' : 'Connected.';
    process.stderr.write(state + ' Check your balances with opensarwa accounts list\n');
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
  if (args.length === 1) return [operations];
  if (args.length === 2 && args[1] === '--demo') return [[demoOperation],{demo:true}];
  if (args.length === 2 && args[1] === '--paper') return [paperOperations(),{paper:true}];
  if (args.length === 2 && args[1] === '--trade') return [[accounts,details,cash,positions,activities,...tradeOperations(true)],{trade:true,includeSnapshot:false}];
  if (args.length === 3 && args[1] === '--tools') {
    const names = new Set(args[2].split(','));
    const selected = operations.filter(op => names.has(op.name));
    const includeSnapshot = names.has('sarwa_snapshot');
    if (selected.length + Number(includeSnapshot) === names.size) return [selected,{includeSnapshot}];
  }
  throw new Blocked('invalid_command');
}

async function main(args) {
  if (!args.length || (args.length === 1 && ['--help','-h'].includes(args[0]))) return help;
  if (args.length === 1 && args[0] === '--version') return pkg.version;
  if (args[0] === 'mcp') {
    const config = serverOptions(args);
    try { await (await import('./mcp.js')).serve(...config); }
    catch { process.exitCode = 1; }
    return;
  }
  const formatted = args.at(-2) === '--format';
  if (formatted && (!['json','table'].includes(args.at(-1)) || args[0] === 'config' ||
      (args.at(-1) === 'table' && !['accounts','cash','positions','activities','orders','trade','demo','paper'].includes(args[0])))) {
    throw new Blocked('invalid_command');
  }
  const result = await dispatch(formatted ? args.slice(0,-2) : args);
  if (result.status === 'incomplete') process.exitCode = 1;
  if (result.data && (formatted ? args.at(-1) === 'table' : process.stdout.isTTY)) return table(result.data);
  if (!formatted && process.stdout.isTTY) {
    if (args[0] === 'login') return;
    if (args[0] === 'verify') return verificationTable(result);
    if (args[0] === 'disconnect') return 'Disconnected. Local sign-in and approval removed.';
    if (args[0] === 'status') return result.status === 'configured'
      ? 'Sign-in saved. Run opensarwa accounts list to check the session.'
      : 'Disconnected. Run opensarwa login to connect.';
  }
  return result;
}

const args = process.argv.slice(2);
const result = await run(() => main(args));
if (result?.status === 'blocked') process.exitCode = 1;
if (result?.status === 'blocked' && process.stdout.isTTY && args.at(-2) !== '--format') {
  const error = result.error ?? result;
  console.error(error.message + ' (' + error.reason + ')');
} else if (result !== undefined) console.log(typeof result === 'string' ? result : JSON.stringify(result));
