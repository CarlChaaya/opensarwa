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
  for (const name of ['README.md','LICENSE','SECURITY.md','src/index.js','src/cli.js','src/confirm.swift']) {
    assert.ok(files.includes(name),name);
  }
  for (const file of files) {
    assert.match(file,/^(?:package\.json|README\.md|LICENSE|SECURITY\.md|src\/(?:[a-z-]+\.js|confirm\.swift))$/);
  }
  execFileSync('tar',['-xzf',join(home,report.filename),'-C',home],options);
  const root = join(home,'package');
  const pkg = JSON.parse(readFileSync(join(root,'package.json'),'utf8'));
  assert.equal(pkg.private,true);
  const readme = readFileSync(join(root,'README.md'),'utf8');
  assert.ok(readme.includes('Give your AI agent access to Sarwa'));
  assert.ok(readme.includes('/releases/download/v'+pkg.version+'/opensarwa-'+pkg.version+'.tgz'));
  assert.doesNotMatch(readme, /docs\/API\.md|sarwa-live|\/Users\//);
  assert.equal(pkg.version,report.version);
  assert.equal(pkg.license,'MIT');
  symlinkSync(resolve('node_modules'),join(root,'node_modules'),'dir');
  const command = join(root,pkg.bin.opensarwa);
  const invoke = (...args) => execFileSync(command,args,{...options,cwd:home});
  assert.equal(JSON.parse(invoke('demo')).data.source,'demo');
  assert.equal(JSON.parse(invoke('paper','accounts','list')).data.source,'paper');
  const result = execFileSync(process.execPath,['--input-type=module','-e',
    'import {demo} from "opensarwa"; console.log((await demo()).data.source)'],{...options,cwd:root});
  assert.equal(result.trim(),'demo');
  assert.equal(existsSync(join(home,'.opensarwa')),false);
});
