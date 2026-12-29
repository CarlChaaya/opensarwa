import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';

test('offline package contains only distribution files and runs outside the source tree', t => {
  const home = mkdtempSync(join(tmpdir(),'sarwa-pack-test-'));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  const options = {encoding:'utf8',env:{PATH:process.env.PATH,HOME:home,npm_config_offline:'true'}};
  const [report] = JSON.parse(execFileSync('npm',[
    'pack','--pack-destination',home,'--ignore-scripts','--offline','--json','--no-update-notifier'
  ],options));
  const files = report.files.map(f => f.path);
  assert.equal(report.name,'opensarwa');
  for (const name of ['README.md','LICENSE','SECURITY.md','guides/trading.md','guides/reference.md','guides/troubleshooting.md','src/index.js','src/cli.js','src/confirm.swift','src/execution.js','src/ticket.js']) {
    assert.ok(files.includes(name),name);
  }
  for (const file of files) {
    assert.match(file,/^(?:package\.json|README\.md|LICENSE|SECURITY\.md|guides\/[a-z]+\.md|src\/(?:[a-z-]+\.js|confirm\.swift))$/);
  }
  execFileSync('tar',['-xzf',join(home,report.filename),'-C',home],options);
  const root = join(home,'package');
  const pkg = JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
  assert.equal(pkg.private,true);
  const front = readFileSync(join(root,'README.md'),'utf8');
  const guides = Object.fromEntries(files.filter(f => f.endsWith('.md')).map(f => [f,readFileSync(join(root,f),'utf8')]));
  const readme = Object.entries(guides).filter(([f]) => f !== 'SECURITY.md').map(([,text]) => text).join('\n');
  // The front page stays short, and every link between guides leads somewhere.
  assert.ok(front.split('\n').length < 250);
  const slug = h => h.toLowerCase().replace(/[^\w\s-]/g,'').trim().replace(/\s/g,'-');
  const anchors = text => [...text.matchAll(/^#{1,6} (.+)$/gm)].map(([,h]) => slug(h));
  for (const [file,text] of Object.entries(guides)) {
    for (const [,link] of text.matchAll(/(?:\]\(|href=")([^)"\s]+)/g)) {
      if (/^https?:/.test(link)) continue;
      const [path,anchor] = link.split('#');
      const target = path ? join(file,'..',path) : file;
      assert.ok(existsSync(target.startsWith('assets/') ? target : join(root,target)),file+' links to '+link);
      if (anchor) assert.ok(anchors(guides[target]).includes(anchor),file+' links to '+link);
    }
  }
  for (const guide of ['guides/trading.md','guides/reference.md','guides/troubleshooting.md','SECURITY.md']) assert.ok(front.includes(']('+guide+')'));
  assert.ok(readme.includes('Give your AI agent access to Sarwa'));
  const quickStart = front.split('## Connect your agent')[0];
  const published = pkg.version;
  const publishedFile = 'opensarwa-'+published+'.tgz';
  const url = 'https://github.com/CarlChaaya/opensarwa/releases/download/v'+published+'/'+publishedFile;
  assert.notEqual(pkg.version,'0.3.0-rc.4','Code that can place orders must have its own version.');
  assert.ok(readme.includes(report.filename));
  assert.match(readme,/supervised trading/i);
  assert.doesNotMatch(readme,/0\.3\.0-rc\.4|Release candidate only|already have the .* bundle/i);
  assert.ok(readme.includes('opensarwa doctor --trade'));
  assert.ok(readme.includes('No pending orders'));
  assert.ok(readme.includes('trade_components'));
  assert.ok(readme.includes('await client.getPortfolio('));
  assert.ok(readme.includes('opensarwa portfolio --activity-limit 5'));
  assert.ok(readme.includes('opensarwa config codex --read'));
  assert.ok(readme.includes('releases/tag/v'+published));
  for (const [,link] of readme.matchAll(/releases\/download\/([^\s`]+)/g)) {
    assert.equal(link,'v'+published+'/'+publishedFile,'The README must install the current release.');
  }
  const security=readFileSync(join(root,'SECURITY.md'),'utf8');
  assert.ok(security.includes('doctor --trade'));
  assert.ok(security.includes('order_uncertain'));
  assert.ok(security.includes('filled_qty') && security.includes('average_fill_price'));
  for (const guide of [readme,security]) {
    for (const term of ['trade_sell_unavailable','position_qty','available_shares','market_status','Buy SYMBOL']) {
      assert.ok(guide.includes(term), 'Missing ticket guidance for '+term);
    }
    assert.match(guide,/market_status.{0,80}open.{0,20}closed/i);
    assert.doesNotMatch(guide,/A sell requires a verified available share count/);
  }
  assert.ok(readme.includes('opensarwa trade preview SYMBOL --side sell --qty '));
  const direct=guides['guides/trading.md'].split('## Direct live trading')[1]?.split('## Paper trading')[0];
  assert.ok(direct,'Give direct live orders their own opt-in instructions.');
  assert.doesNotMatch(quickStart,/opensarwa (?:login --live|live (?:submit|cancel))|config \w+ --live/);
  for (const guide of [direct,security]) {
    for (const term of ['opensarwa login --live','`LIVE`','opensarwa live disable','opensarwa status',
      'mcp --live','order_uncertain','without per-order confirmation']) assert.ok(guide.includes(term),term);
  }
  for (const example of ['opensarwa live preview SYMBOL --side buy --notional 20',
    'opensarwa live submit SYMBOL --side buy --notional 20 --client-order-id UNIQUE_ID',
    'opensarwa live list','opensarwa live get --client-order-id UNIQUE_ID','opensarwa live cancel --id ORDER_ID',
    'opensarwa config codex --live','createLiveClient()','submitOrder(']) assert.ok(direct.includes(example),example);
  assert.ok(direct.indexOf('without per-order confirmation')<direct.indexOf('opensarwa login --live'));
  assert.ok(direct.indexOf('opensarwa live disable')<direct.indexOf('opensarwa live submit'));
  assert.ok(direct.includes('"live":true'));
  assert.match(direct,/market (?:close|open|hours)/i);
  assert.match(direct,/broker receipts.*unverified/i);
  for (const phrase of ['nine decimal places','trade_side_unverified','filled_qty','average_fill_price']) {
    assert.ok(readme.includes(phrase),phrase);
  }
  assert.ok(readme.includes('opensarwa cash'));
  assert.ok(readme.includes('trade preview SYMBOL --side buy --notional'));
  assert.ok(readme.includes('sarwa_get_cash'));
  for (const publicName of ['opensarwa portfolio','getPortfolio','sarwa_get_portfolio','--activity-limit',
    'trade list','listOrders','sarwa_list_orders','trade get --account ACCOUNT_ID --client-order-id','estimated_total']) {
    assert.ok(readme.includes(publicName),publicName);
  }
  assert.ok(readme.includes('npm run benchmark'));
  assert.ok(pkg.scripts.benchmark);
  assert.doesNotMatch(readme,/reuse one validated response/);
  const trading=guides['guides/trading.md'].split('## Supervised trading')[1].split('## Direct live trading')[0];
  assert.ok(trading.includes('opensarwa trade submit SYMBOL'));
  const submission=trading.split('\n').find(line=>line.startsWith('opensarwa trade submit SYMBOL'));
  const sameTicket=submission.replace('trade submit','trade preview').split(' --client-order-id')[0];
  assert.ok(trading.includes(sameTicket),'Preview and submission examples should request the same ticket.');
  assert.ok(trading.includes('order_uncertain'));
  assert.ok(trading.includes('second confirmation'));
  assert.ok(readme.includes('balance_source'));
  assert.match(readme,/real order submission and cancellation have not been verified/i);
  assert.doesNotMatch(readme,/Submitting on this layout is unavailable/);
  assert.doesNotMatch(trading,/node src\/cli\.js|development checkout/);
  assert.ok(trading.includes('opensarwa trade get'));
  assert.ok(trading.includes('opensarwa config codex --trade'));
  assert.equal(quickStart.split('\n').find(line => line.startsWith('npm install ')),
    'npm install --global --ignore-scripts '+url);
  assert.ok(readme.includes('npm install --ignore-scripts '+url));
  assert.ok(readme.includes('npm install --global --ignore-scripts ~/Downloads/'+publishedFile));
  assert.match(quickStart,/^opensarwa login$/m);
  assert.match(quickStart,/^opensarwa accounts list$/m);
  assert.doesNotMatch(quickStart,/browser install|--confirm-permission/);
  for (const app of ['claude','codex','vscode','cursor']) assert.ok(front.includes('opensarwa config '+app+' --read'));
  assert.doesNotMatch(readme, /docs\/API\.md|sarwa-live|\/Users\//);
  assert.equal(pkg.version,report.version);
  assert.equal(pkg.license,'MIT');
  symlinkSync(resolve('node_modules'),join(root,'node_modules'),'dir');
  const command = join(root,pkg.bin.opensarwa);
  const invoke = (...args) => execFileSync(command,args,{...options,cwd:home});
  assert.equal(invoke('--version').toString().trim(),report.version);
  assert.equal(JSON.parse(invoke('demo')).data.source,'demo');
  assert.equal(JSON.parse(invoke('paper','accounts','list')).data.source,'paper');
  assert.equal(JSON.parse(invoke('trade','submit','--schema')).input.required.includes('client_order_id'),true);
  assert.equal(JSON.parse(invoke('cash','--schema')).input.additionalProperties,false);
  const result = execFileSync(process.execPath,['--input-type=module','-e',
    'import {demo,createClient} from "opensarwa"; const c=createClient(); await c.close(); console.log((await demo()).data.source)'],{...options,cwd:root});
  assert.equal(result.trim(),'demo');
  assert.equal(existsSync(join(home,'.opensarwa')),false);
});
