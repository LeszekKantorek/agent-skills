import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url));
test('E08 module macro discovery and independent outer survive every format and empty filter',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics08-'));
 try {
  const source='unknown! { fn hidden() {} => custom }\nfn good(){a();}';
  await writeFile(path.join(dir,'input.rs'),source);
  const run=(...args)=>spawnSync(process.execPath,[cli,'--path','input.rs',...args],{cwd:dir,encoding:'utf8'});
  const json=run();assert.equal(json.status,1,json.stderr);
  const report=JSON.parse(json.stdout);
  assert.equal(report.summary.function_discovery_complete,false);
  assert.deepEqual(report.functions.map(f=>f.name),['input::good']);
  assert.equal(report.functions[0].metrics.cognitive_complexity,0);
  assert.equal(report.diagnostics.length,1);
  const d=report.diagnostics[0];
  assert.equal(d.code,'rust-unsupported-macro-arguments');assert.match(d.message,/\S/);assert.equal(d.name,null);assert.equal(d.location,'input.rs:1:1');assert.equal(d.end_line,1);
  for(const args of [[],['--filter','none']]) for(const format of ['json','markdown','csv','explain']) {
   const r=run(...args,...(format==='explain'?['--explain']:['--format',format]));
   assert.equal(r.status,1,`${format} ${args}`);
   if(format==='json') {
    const j=JSON.parse(r.stdout);assert.equal(j.summary.function_discovery_complete,false);
    assert.equal(j.functions.length,args.length?0:1);assert.deepEqual(j.diagnostics,[d]);
   } else {
    assert.match(r.stderr,/rust-unsupported-macro-arguments/);
    if(format==='explain') assert.match(r.stdout,/## Diagnostics[\s\S]*rust-unsupported-macro-arguments/);
    else assert.match(r.stdout,/Function discovery: incomplete · Analysis errors/);
   }
  }
 } finally {await rm(dir,{recursive:true,force:true})}
});
