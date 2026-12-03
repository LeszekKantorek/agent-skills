import {fileURLToPath,pathToFileURL} from 'node:url';
import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,mkdir,writeFile,readFile,symlink,stat,rm} from 'node:fs/promises';import path from 'node:path';import os from 'node:os';import {spawnSync} from 'node:child_process';import ts from '../vendor/tree-sitter/tree-sitter.js';import {parse} from '../scripts/parser.mjs';
const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url)),base=fileURLToPath(new URL('../../../.local/code-complexity-metrics-evidence/',import.meta.url));const run=(cwd,...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8',maxBuffer:20_000_000});
test('R07-01 absolute file identity is cwd independent, including owner diagnostics',async()=>{const d=await isolatedTemp(path.join(base,'r07-id-'));try{const file=path.join(d,'a.rs');await writeFile(file,'fn f(){unknown!(a; => b);}');const a=JSON.parse(run(d,'--path','a.rs').stdout),b=JSON.parse(run(path.dirname(d),'--path',file).stdout);assert.equal(a.files[0].fileId,file.replaceAll('\\','\\\\'));assert.equal(b.files[0].fileId,a.files[0].fileId);assert.equal(a.functions[0].location,'a.rs:1:1:26');assert.equal(b.functions[0].location,`${path.basename(d)}/a.rs:1:1:26`);assert.equal(a.diagnostics[0].name,'f');assert.equal(a.diagnostics[0].location,a.functions[0].location);assert.equal(b.diagnostics[0].location,b.functions[0].location)}finally{await rm(d,{recursive:true,force:true})}});
test('R07-02 cyclic symlink glob aborts publication with an independent file',async()=>{const d=await isolatedTemp(path.join(base,'r07-loop-'));try{await writeFile(path.join(d,'a.js'),'function f(){}');await symlink('loop.js',path.join(d,'loop.js'),'file');for(const args of [['--path','a.js','--path','*.js'],['--path','*.js','--path','a.js']]){const r=run(d,...args);assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).functions.length,1);assert.match(r.stderr,/ELOOP/)}}finally{await rm(d,{recursive:true,force:true})}});
test('R07-03 parser disposes when language assignment or parse throws',async()=>{await parse('function warm(){}','javascript').then(p=>p.dispose());const proto=ts.Parser.prototype,oldSet=proto.setLanguage,oldParse=proto.parse,oldDelete=proto.delete;let deletes=0;try{proto.delete=function(){deletes++;return oldDelete.call(this)};proto.setLanguage=function(){throw Error('set failed')};await assert.rejects(parse('function f(){}','javascript'),/set failed/);assert.equal(deletes,1);proto.setLanguage=oldSet;proto.parse=function(){throw Error('parse failed')};await assert.rejects(parse('function f(){}','javascript'),/parse failed/);assert.equal(deletes,2)}finally{proto.setLanguage=oldSet;proto.parse=oldParse;proto.delete=oldDelete}});
test('R07-04 Markdown literal escaping applies to name in table and explain',async()=>{const d=await isolatedTemp(path.join(base,'r07-md-'));try{await writeFile(path.join(d,'a.js'),'const x = {"*a*<b>[c](d),e|f"(){}};');const expected=JSON.parse(run(d,'--path','a.js').stdout).functions[0].name;const decode=x=>x.replace(/\\([\\`*_\[\]()|!~#])/g,'$1').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');for(const args of [['--format','markdown'],['--explain']]){const r=run(d,'--path','a.js',...args);assert.equal(r.status,0);assert.match(r.stdout,/\\\*a\\\*&lt;b&gt;\\\[c\\\]\\\(d\\\),e\\\|f/);const encoded=args[0]==='--explain'?r.stdout.match(/^## (.*?) — /m)[1]:r.stdout.split('\n').filter(x=>x.startsWith('| ')&&!x.includes('---'))[1].match(/^\| (.*?) \|/)[1];assert.equal(decode(encoded),expected)}}finally{await rm(d,{recursive:true,force:true})}});
test('R07-05 empty output is a write error with no stdout',async()=>{const d=await isolatedTemp(path.join(base,'r07-output-'));try{await writeFile(path.join(d,'a.js'),'function f(){}');const r=run(d,'--path','a.js','--output','');assert.equal(r.status,1);assert.equal(r.stdout,'');assert.ok(r.stderr)}finally{await rm(d,{recursive:true,force:true})}});
test('R07-06 missing input cannot be created through directory alias',async()=>{const d=await isolatedTemp(path.join(base,'r07-dir-'));try{const real=path.join(d,'real'),alias=path.join(d,'alias');await (await import('node:fs/promises')).mkdir(real);await symlink(real,alias,'dir');const r=run(d,'--path','real/missing.js','--output','alias/missing.js');assert.equal(r.status,1);assert.equal(r.stdout,'');await assert.rejects(stat(path.join(real,'missing.js')),{code:'ENOENT'});const good=run(d,'--path','real/missing.js','--output','alias/other.json');assert.equal(good.status,1);assert.match(good.stderr,/READ_ERROR/);await assert.rejects(stat(path.join(real,'other.json')),{code:'ENOENT'})}finally{await rm(d,{recursive:true,force:true})}});
test('R07-07 many backticks use bounded fence scan',async()=>{const d=await isolatedTemp(path.join(base,'r07-long-'));try{const literal='`x'.repeat(150000);await writeFile(path.join(d,'a.js'),`function f(){return "${literal}";}`);const r=run(d,'--path','a.js','--explain');assert.equal(r.status,0,r.stderr);assert.ok(r.stdout.includes(literal));assert.match(r.stdout,/```javascript\n/)}finally{await rm(d,{recursive:true,force:true})}});
test('invalid glob aborts publication with a separate explicit file',async()=>{const d=await isolatedTemp(path.join(base,'r07-invalid-glob-'));try{await writeFile(path.join(d,'a.js'),'function f(){}');for(const args of [['--path','[z-a]','--path','a.js'],['--path','a.js','--path','[z-a]']]){const result=run(d,...args);assert.equal(result.status,1);assert.equal(JSON.parse(result.stdout).functions.length,1);assert.match(result.stderr,/INPUT_GLOB_ERROR/)}}finally{await rm(d,{recursive:true,force:true})}});
test('R07-03 real CLI publishes a partial report and disposes report and graph parsers', async () => {
 const d=await mkdtemp(path.join(os.tmpdir(),'r07-hook-'));
 try {
  const project=path.join(d,'project');
  await mkdir(project);
  await writeFile(path.join(project,'package.json'),'{}');
  await writeFile(path.join(project,'a.js'),'function f(){}');
  await writeFile(path.join(project,'failed.js'),'function broken(){}');
  await writeFile(path.join(project,'graph-only.js'),'function extra(){}');
  const vendor=new URL('../vendor/tree-sitter/tree-sitter.js',import.meta.url).href;
  const hook=path.join(d,'hook.mjs');
  await writeFile(hook,`
   import ts from ${JSON.stringify(vendor)};
   const p=ts.Parser.prototype, original=p.parse, del=p.delete;
   let count=0;
   p.parse=function(s,...rest){
    if(s.includes('broken')) throw Error('injected parse failure');
    return original.call(this,s,...rest);
   };
   p.delete=function(){count++;return del.call(this)};
   process.on('exit',()=>process.stderr.write('PARSER_DELETES='+count+'\\n'));
  `);
  const result=spawnSync(process.execPath,['--import',pathToFileURL(hook).href,cli,'--path','a.js','--path','failed.js'],{cwd:project,encoding:'utf8'});
  assert.equal(result.status,1);
  assert.match(result.stderr,/^PARSER_DELETES=3$/m);
  assert.equal(JSON.parse(result.stdout).functions.length,1);
  assert.match(result.stderr,/ANALYSIS_ERROR/);
 } finally {await rm(d,{recursive:true,force:true});}
});

// Each directory is its own project, so the call graph does not scan other tests.
async function isolatedTemp(prefix) { const dir = await mkdtemp(prefix); await writeFile(path.join(dir, '.git'), ''); return dir; }
