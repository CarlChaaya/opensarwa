import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';

// Resolve the installed binaries before isolating HOME. Pass no credentials,
// host configuration, debug flags or other personal settings to the tests.
const installed = chromium.executablePath();
const root = installed.match(/^(.*)[/\\]chromium-\d+[/\\]/)?.[1];
if (!root) throw new Error('Cannot locate Playwright Chromium. See README.md.');
const home = mkdtempSync(join(tmpdir(),'sarwa-offline-'));
try {
  const chosen = process.argv.slice(2);
  const tests = chosen.length ? chosen : readdirSync('test').filter(s => s.endsWith('.test.js')).map(s => join('test',s));
  const result = spawnSync(process.execPath,['--test',...tests],{
    stdio:'inherit',
    env:{HOME:home,PATH:process.env.PATH,PLAYWRIGHT_BROWSERS_PATH:root,npm_config_offline:'true'}
  });
  process.exitCode = result.status ?? 1;
} finally {
  rmSync(home,{recursive:true,force:true});
}
