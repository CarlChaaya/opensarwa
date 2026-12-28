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

export async function serve(operations, {paper = false, demo = false, trade = false, includeSnapshot = !paper && !demo && !trade} = {}) {
  const server = new McpServer({name:pkg.name, version:pkg.version});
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
        : paper || demo || op.name === 'sarwa_prepare_order'
        ? {readOnlyHint:!op.write,destructiveHint:!!op.write,openWorldHint:false} : annotations
    }, async args => response(await op.call(args,reader)));
  }
  if (reader) {
    const close = () => { void reader.close(); };
    server.server.onclose = close;
    process.stdin.once('end',close);
  }
  await server.connect(new StdioServerTransport());
}
