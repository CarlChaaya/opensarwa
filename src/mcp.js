import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { input } from './contracts.js';
import { run } from './errors.js';
import { snapshot } from './session.js';
import pkg from '../package.json' with { type:'json' };

function response(result) {
  return {
    isError:result.status === 'blocked',
    content:[{type:'text', text:JSON.stringify(result)}],
    structuredContent:result
  };
}

export async function serve(operations, {paper = false, demo = false, includeSnapshot = !paper && !demo} = {}) {
  const server = new McpServer({name:pkg.name, version:pkg.version});
  const annotations = {readOnlyHint:true, destructiveHint:false, openWorldHint:true};
  if (includeSnapshot && !paper) server.registerTool('sarwa_snapshot', {
    description:'Read visible balances, positions and recent activity together. Prefer sarwa_list_accounts for balances alone. Check coverage and reconciliation.',
    inputSchema:input({}), annotations
  }, async () => response(await run(snapshot)));
  for (const op of operations) {
    server.registerTool(op.name, {
      description:op.description, inputSchema:op.params, outputSchema:op.output,
      annotations:paper || demo ? {readOnlyHint:!op.write,destructiveHint:!!op.write,openWorldHint:false} : annotations
    }, async args => response(await op.call(args)));
  }
  await server.connect(new StdioServerTransport());
}
