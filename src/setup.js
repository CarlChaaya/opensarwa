import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pkg from '../package.json' with { type:'json' };
import { Blocked } from './values.js';

// Generate a snippet only. Never inspect or rewrite the host's settings.
export function clientConfig(client, mode = '--demo') {
  const profiles = {
    '--demo':['--demo'],
    '--balances':['--tools','sarwa_list_accounts'],
    '--read':['--tools','sarwa_list_accounts,sarwa_get_account,sarwa_get_cash,sarwa_get_portfolio,sarwa_list_positions,sarwa_list_activities,sarwa_prepare_order'],
    '--paper':['--paper'],
    '--trade':['--trade'],
    '--live':['--live']
  };
  if (!Object.hasOwn(profiles,mode)) throw new Blocked('invalid_command');
  const name = pkg.name + '-' + mode.slice(2);
  const command = process.execPath;
  const args = [fileURLToPath(new URL('cli.js',import.meta.url)),'mcp',...profiles[mode]];
  if (client === 'codex') {
    return ['[mcp_servers.' + name + ']','command = ' + JSON.stringify(command),'args = ' + JSON.stringify(args)].join('\n');
  }
  if (client === 'vscode') return JSON.stringify({mcpServers:{[name]:{type:'stdio',command,args,tools:['*']}}},null,2);
  if (['claude','cursor'].includes(client)) return JSON.stringify({mcpServers:{[name]:{command,args}}},null,2);
  throw new Blocked('invalid_command');
}

// Use the exact dependency installed with this package, including for a global
// CLI install where the user's terminal has no Playwright executable on PATH.
export function installBrowser(dryRun) {
  const cli = fileURLToPath(new URL('cli.js',import.meta.resolve('playwright/package.json')));
  const flags = ['install','chromium','--no-shell'];
  if (dryRun) flags.push('--dry-run');
  const child = spawnSync(process.execPath,[cli,...flags],{
    stdio:dryRun ? 'ignore' : ['ignore',process.stderr,process.stderr]
  });
  if (child.status !== 0) throw new Blocked('browser_install_failed');
  return {status:dryRun ? 'dry_run' : 'installed',browser:'chromium'};
}
