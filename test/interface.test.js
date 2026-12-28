import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import pkg from '../package.json' with {type:'json'};

function commands(t) {
  const home = mkdtempSync(join(tmpdir(),'sarwa-interface-'));
  t.after(() => rmSync(home,{recursive:true,force:true}));
  return (...args) => {
    const result = spawnSync(process.execPath,['src/cli.js',...args],{
      env:{PATH:process.env.PATH,HOME:home},encoding:'utf8'
    });
    assert.equal(result.stderr,'');
    for (const path of ['.opensarwa','.opensarwa-paper']) assert.equal(existsSync(join(home,path)),false);
    return result.stdout;
  };
}

test('help and schemas describe optional inputs without opening a store',t => {
  const cli = commands(t);
  const {input} = JSON.parse(cli('paper','orders','submit','--schema'));
  assert.equal(input.required.includes('time_in_force'),false);
  assert.equal(input.additionalProperties,false);
  assert.match(cli('paper','orders','submit','--help'),/--client-order-id/);
  assert.match(cli('activities','list','--help'),/--from/);
  assert.match(cli('demo','--format','table'),/Synthetic/);
  assert.match(cli('positions','list','--help'),/--format/);
  assert.match(cli('paper','accounts','list','--format','table'),/10000.00 USD/);
  assert.match(cli('paper','positions','list','--format','table'),/No entries/);
  assert.equal(cli('--version').trim(),pkg.version);
  assert.equal(JSON.parse(cli('orders','submit')).reason,'live_trading_unavailable');
  assert.equal(JSON.parse(cli('orders','list')).reason,'unsupported_view');
  assert.equal(JSON.parse(cli('portfolio','history')).reason,'unsupported_view');
});

test('ambiguous or unexpected arguments never start a read', t => {
  const cli = commands(t);
  for (const args of [
    ['activities','list','--limit','3','--limit','4'], ['accounts','list','--url','PRIVATE'],
    ['mcp','--tools','sarwa_paper_submit_order'],['mcp','--tools',''],['paper','login'],
    ['paper','orders','submit','--live','1'],['accounts list'],['accounts','list','--format','xml']
  ]) {
    const raw = cli(...args);
    assert.doesNotMatch(raw,/PRIVATE/);
    assert.equal(JSON.parse(raw).status,'blocked');
  }
});
