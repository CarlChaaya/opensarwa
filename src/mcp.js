import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { input } from './contracts.js';
import { run } from './errors.js';
import { createReader } from './reader.js';
import pkg from '../package.json' with { type:'json' };

function response(result) {
  return {
    isError:result.status === 'blocked',
    content:[{type:'text', text:JSON.stringify(result)}],
    structuredContent:result
  };
}

const results='Check status first. If it is blocked, act on error.reason and error.message. Null means unknown, never zero. Money uses decimal strings.';
const guidance={
  demo:'Fictional sample accounts. Never present them as the user\'s own.',
  paper:'Simulated trading in TEST and FUND only. Orders fill when sarwa_paper_advance_market moves the clock.',
  read:'Read-only access to the user\'s Sarwa accounts. '+
    'Buying power overlaps with cash, so never add them. Total holdings only if positions_reconciled is true. '+
    'Results can be up to 10 seconds old. Set refresh for a new read. Sign-in happens in the user\'s terminal with opensarwa login.',
  guided:'Real money. The user confirms each order and cancellation in a Mac dialog.',
  live:'Real money. Orders and cancellations are sent without another confirmation, so act only on an explicit user instruction.'
};
const start=' Start with sarwa_get_portfolio, or sarwa_list_accounts for balances alone.';
const markets=' For prices use sarwa_get_quote, sarwa_get_price_history and sarwa_get_options.';
const trading=' Get a price with sarwa_get_quote. Name crypto by its USD pair, such as BTCUSD. Use sarwa_preview_order before each order. Give each instruction its own client_order_id and reuse it for the same instruction. '+
  'Check fills with sarwa_get_order. After order_uncertain, stop and ask the user to check Orders in Sarwa. Never resend. '+
  'Reads wait for each other. An order sent while another request is running returns busy and is not placed.';

export async function serve(operations, {paper = false, demo = false, trade = false, includeSnapshot = !paper && !demo && !trade} = {}) {
  const mode = paper ? 'paper' : demo ? 'demo' : trade || 'read';
  const server = new McpServer({name:pkg.name, version:pkg.version},
    {instructions:guidance[mode]+(operations.some(op => op.name === 'sarwa_get_portfolio') ? start : '')+(trade ? trading : ['sarwa_get_quote','sarwa_get_price_history','sarwa_get_options'].every(name => operations.some(op => op.name === name)) ? markets : '')+' '+results});
  const reader = paper || demo || trade ? undefined : createReader();
  const annotations = {readOnlyHint:true, destructiveHint:false, openWorldHint:true};
  if (includeSnapshot && !paper) server.registerTool('sarwa_snapshot', {
    description:'Read visible balances, positions and recent activity together. Prefer sarwa_list_accounts for balances alone. Check coverage and reconciliation.',
    inputSchema:input({}), annotations
  }, async () => response(await run(() => reader.request(null,true,read => read('snapshot')))));
  for (const op of operations) {
    server.registerTool(op.name, {
      description:op.description, inputSchema:op.params, outputSchema:op.output,
      annotations:trade && op.write ? {readOnlyHint:false,destructiveHint:true,openWorldHint:true,idempotentHint:false}
        : paper || demo || ['sarwa_prepare_order','sarwa_reconcile_statements'].includes(op.name)
        ? {readOnlyHint:!op.write,destructiveHint:!!op.write,openWorldHint:false} : annotations
    }, async (args,{signal}) => response(await op.call(args,reader,signal)));
  }
  // Closing also cancels requests in progress, including an order that has
  // not been sent. An order already sent still finishes recording its receipt.
  server.server.onclose = () => { void reader?.close(); };
  process.stdin.once('end',() => { void server.close(); });
  await server.connect(new StdioServerTransport());
}
