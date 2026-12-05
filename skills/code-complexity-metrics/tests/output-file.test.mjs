import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, readdir, readFile, symlink, link, rm, lstat, readlink, mkdir, stat, realpath} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {spawnSync, spawn} from 'node:child_process';

const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
const run = (cwd, args, nodeArgs = []) => spawnSync(process.execPath, [...nodeArgs, cli, ...args], { cwd, encoding: 'utf8' });
test('CLI preserves partial output and refuses publication on errors', async () => {
 const dir = await mkdtemp(path.join(os.tmpdir(),'location-step2-'));
 try {
  await writeFile(path.join(dir,'good.js'),'function good(){}');
  await writeFile(path.join(dir,'bad.js'),'function bad( {');
  await writeFile(path.join(dir,'other.xyz'),'unknown');
  const unsupported = run(dir,['--path','other.xyz']);
  assert.equal(unsupported.status,1);
  assert.deepEqual(JSON.parse(unsupported.stdout).diagnostics, [{code:'unsupported-language',message:'Unsupported language',name:null,location:'other.xyz',end_line:null}]);
  const absentUnsupported = run(dir,['--path','absent.xyz']);
  assert.equal(absentUnsupported.status,1); assert.equal(absentUnsupported.stdout,''); assert.match(absentUnsupported.stderr,/read-error/);
  await writeFile(path.join(dir,'nested.js'),'function outer(){ function nested(){ const x = ; } }');
  const mixed = run(dir,['--path','nested.js','--path','missing.js','--path','other.xyz']);
  assert.equal(mixed.status,1); assert.equal(JSON.parse(mixed.stdout).functions.length,1);
  assert.match(mixed.stderr,/nested\.js:1:46: javascript-parse-error:.*\(outer\)/);
  assert.match(mixed.stderr,/^missing\.js: read-error/m);
  assert.match(mixed.stderr,/^other\.xyz: unsupported-language/m);
  const partial = run(dir,['--path','good.js','--path','bad.js']);
  assert.equal(partial.status,1); assert.equal(JSON.parse(partial.stdout).functions[0].name,'good');
  const csv = run(dir,['--path','bad.js','--format','csv']);
  assert.equal(csv.status,1); assert.match(csv.stdout,/Name,Location/); assert.notEqual(csv.stderr,'');
  for (const glob of ['missing/[z-a]', 'unknown-*/[z-a]', '[z-a]/../good.js', 'missing/[z-a]/../../good.js', '{[z-a],valid}/../good.js', `${dir}/[z-a]/../good.js`, ...(process.platform === 'win32' ? [String.raw`[z-a]\..\good.js`, String.raw`missing\[z-a]\..\..\good.js`] : [])]) {
   for (const target of ['glob-existing.json','glob-missing.json']) {
    if (target.includes('existing')) await writeFile(path.join(dir,target),'untouched');
    const r = run(dir,['--path','good.js','--path',glob,'--output',target]);
    assert.equal(r.status,1); assert.equal(r.stdout,''); assert.match(r.stderr,/input-glob-error/);
    assert.equal(JSON.parse(await readFile(path.join(dir,target),'utf8')).functions[0].name,'good');
   }
  }
  const emptyGlob = run(dir,['--path','missing/*.js']);
  assert.equal(emptyGlob.status,0); assert.deepEqual(JSON.parse(emptyGlob.stdout).functions, []);
  const validGlob = run(dir,['--path','good.*']);
  assert.equal(validGlob.status,0); assert.equal(validGlob.stderr,'');
  assert.deepEqual(JSON.parse(validGlob.stdout).functions.map(item => item.name), ['good']);
  for (const target of ['existing.json','missing.json']) {
   if (target.startsWith('existing')) await writeFile(path.join(dir,target),'untouched');
   for (const bad of ['bad.js','missing.js','[z-a]']) {
    const r = run(dir,['--path','good.js','--path',bad,'--output',target]);
    assert.equal(r.status,1, bad); assert.equal(r.stdout,''); assert.notEqual(r.stderr,'');
    assert.equal(JSON.parse(await readFile(path.join(dir,target),'utf8')).functions[0].name,'good');
   }
  }
 } finally { await rm(dir,{recursive:true,force:true}); }
});
test('relative output symlinks follow intermediate directory symlinks before dot-dot', { skip: process.platform === 'win32' }, async () => {
 const dir = await mkdtemp(path.join(os.tmpdir(),'location-links-'));
 try {
  const work = path.join(dir,'work'), other = path.join(dir,'other'), sub = path.join(other,'sub');
  await mkdir(work); await mkdir(other); await mkdir(sub);
  await writeFile(path.join(work,'a.js'),'function f(){}');
  await writeFile(path.join(work,'report.json'),'wrong destination');
  await symlink(sub,path.join(work,'alias'));
  await symlink('../report.json',path.join(sub,'out'));
  for (const existing of [true, false]) {
   if (existing) await writeFile(path.join(other,'report.json'),'old destination');
   else await rm(path.join(other,'report.json'));
   const result = run(work,['--path','a.js','--output','alias/out']);
   assert.equal(result.status,0,result.stderr); assert.equal(result.stdout,'');
   assert.equal(JSON.parse(await readFile(path.join(other,'report.json'),'utf8')).functions[0].name,'f');
   assert.equal(await readFile(path.join(work,'report.json'),'utf8'),'wrong destination');
   assert.equal((await lstat(path.join(work,'alias'))).isSymbolicLink(),true);
   assert.equal(await readlink(path.join(work,'alias')),sub);
   assert.equal((await lstat(path.join(sub,'out'))).isSymbolicLink(),true);
   assert.equal(await readlink(path.join(sub,'out')),'../report.json');
  }
  await symlink('../source.js',path.join(sub,'input-alias'));
  await writeFile(path.join(other,'source.js'),'function source(){}');
  const alias = run(work,['--path',path.join(other,'source.js'),'--output','alias/input-alias']);
  assert.equal(alias.status,1);
  assert.equal(await readFile(path.join(other,'source.js'),'utf8'),'function source(){}');
  assert.equal((await lstat(path.join(sub,'input-alias'))).isSymbolicLink(),true);
  const targetDir = path.join(other,'target'), inner = path.join(targetDir,'inner');
  await mkdir(targetDir); await mkdir(inner);
  await symlink(inner,path.join(sub,'jump'));
  await symlink('jump/../second.json',path.join(sub,'indirect'));
  await writeFile(path.join(sub,'second.json'),'wrong second destination');
  const indirect = run(work,['--path','a.js','--output','alias/indirect']);
  assert.equal(indirect.status,0,indirect.stderr);
  assert.equal(JSON.parse(await readFile(path.join(targetDir,'second.json'),'utf8')).functions[0].name,'f');
  assert.equal(await readFile(path.join(sub,'second.json'),'utf8'),'wrong second destination');
  assert.equal(await readlink(path.join(sub,'jump')),inner);
  assert.equal(await readlink(path.join(sub,'indirect')),'jump/../second.json');
 } finally { await rm(dir,{recursive:true,force:true}); }
});
test('CLI resolves drive-relative output against the drive working directory', { skip: process.platform !== 'win32' }, async t => {
 const dir = await mkdtemp(path.join(os.tmpdir(),'location-drive-'));
 try {
  if (!/^[a-z]:/i.test(dir)) { t.skip('Temporary directory has no drive letter'); return; }
  await writeFile(path.join(dir,'a.js'),'function f(){}');
  const output = `${path.parse(dir).root.slice(0,2)}report.json`;
  const result = run(dir,['--path','a.js','--output',output]);
  assert.equal(result.status,0,result.stderr); assert.equal(result.stdout,'');
  assert.equal(JSON.parse(await readFile(path.join(dir,'report.json'),'utf8')).functions[0].name,'f');
 } finally { await rm(dir,{recursive:true,force:true}); }
});
test('CLI rejects missing output paths ending in a separator', { skip: process.platform === 'win32' }, async () => {
 const dir = await mkdtemp(path.join(os.tmpdir(),'location-trailing-'));
 try {
  await writeFile(path.join(dir,'a.js'),'function f(){}');
  const direct = run(dir,['--path','a.js','--output','report.json/']);
  assert.equal(direct.status,1); assert.equal(direct.stdout,'');
  await assert.rejects(lstat(path.join(dir,'report.json')),{code:'ENOENT'});
  await symlink('report.json/',path.join(dir,'out'));
  const linked = run(dir,['--path','a.js','--output','out']);
  assert.equal(linked.status,1); assert.equal(linked.stdout,'');
  await assert.rejects(lstat(path.join(dir,'report.json')),{code:'ENOENT'});
  assert.equal((await lstat(path.join(dir,'out'))).isSymbolicLink(),true);
  assert.equal(await readlink(path.join(dir,'out')),'report.json/');
 } finally { await rm(dir,{recursive:true,force:true}); }
});
test('atomic output preserves links, rejects aliases and cleans up a failed write', async t => {
 const dir = await mkdtemp(path.join(os.tmpdir(),'location-step2-'));
 try {
  await writeFile(path.join(dir,'a.js'),'function f(){}');
  const longTarget = 'x'.repeat(215) + '.json';
  await writeFile(path.join(dir,longTarget),'old bytes');
  const longResult = run(dir,['--path','a.js','--output',longTarget]);
  assert.equal(longResult.status,0, longResult.stderr); assert.equal(longResult.stdout,'');
  assert.equal((await readdir(dir)).some(name => name.endsWith('.tmp')),false);
  assert.equal(JSON.parse(await readFile(path.join(dir,longTarget),'utf8')).functions[0].name,'f');
  const direct = run(dir,['--path','a.js','--output','a.js']);
  assert.equal(direct.status,1); assert.equal(await readFile(path.join(dir,'a.js'),'utf8'),'function f(){}');
  try {
   await symlink(path.join(dir,'a.js'),path.join(dir,'alias.js'));
   assert.equal(run(dir,['--path','a.js','--output','alias.js']).status,1);
   await writeFile(path.join(dir,'out.json'),'old');
   await symlink(path.join(dir,'out.json'),path.join(dir,'out-link.json'));
   assert.equal(run(dir,['--path','a.js','--output','out-link.json']).status,0);
   assert.equal(JSON.parse(await readFile(path.join(dir,'out-link.json'),'utf8')).functions[0].name,'f');
   assert.equal((await import('node:fs/promises')).lstat && (await (await import('node:fs/promises')).lstat(path.join(dir,'out-link.json'))).isSymbolicLink(),true);
  } catch (error) { if (!['EPERM','EACCES'].includes(error.code)) throw error; t.diagnostic('Symbolic links unavailable: ' + error.code); }
  try { await link(path.join(dir,'a.js'),path.join(dir,'hard.js')); assert.equal(run(dir,['--path','a.js','--output','hard.js']).status,1); }
  catch (error) { if (!['EPERM','EACCES'].includes(error.code)) throw error; t.diagnostic('Hard links unavailable: ' + error.code); }
  const preload = path.join(dir,'fail.mjs');
  await writeFile(preload, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; fs.promises.rename = async () => { throw Error('forced rename failure'); }; syncBuiltinESMExports();`);
  const collision = path.join(dir, '.ccm-fixed.tmp');
  await writeFile(collision, 'other process');
  const collisionPreload = path.join(dir, 'collision.mjs');
  await writeFile(collisionPreload, `import crypto from 'node:crypto'; import { syncBuiltinESMExports } from 'node:module'; crypto.randomUUID = () => 'fixed'; syncBuiltinESMExports();`);
  const collisionResult = run(dir,['--path','a.js','--output','collision.json'],['--import',pathToFileURL(collisionPreload).href]);
  assert.equal(collisionResult.status,1);
  assert.equal(await readFile(collision,'utf8'),'other process');
  await rm(collision);
  const writePreload = path.join(dir, 'write-fail.mjs');
  await writeFile(writePreload, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; const original = fs.promises.open; fs.promises.open = async (...args) => { const handle = await original(...args); handle.writeFile = async () => { throw Error('forced write failure'); }; return handle; }; syncBuiltinESMExports();`);
  for (const target of ['write-existing.json','write-missing.json']) {
   if (target.includes('existing')) await writeFile(path.join(dir,target),'old bytes');
   const result = run(dir,['--path','a.js','--output',target],['--import',pathToFileURL(writePreload).href]);
   assert.equal(result.status,1); assert.match(result.stderr,/forced write failure/);
   if (target.includes('existing')) assert.equal(await readFile(path.join(dir,target),'utf8'),'old bytes');
   else await assert.rejects(readFile(path.join(dir,target)),{code:'ENOENT'});
   assert.equal((await readdir(dir)).some(name => name.endsWith('.tmp')),false);
  }
  for (const target of ['existing.json','missing.json']) {
   if (target.startsWith('existing')) await writeFile(path.join(dir,target),'old bytes');
   const r = run(dir,['--path','a.js','--output',target],['--import',pathToFileURL(preload).href]);
   assert.equal(r.status,1); assert.match(r.stderr,/forced rename failure/); assert.equal(r.stdout,'');
   if (target.startsWith('existing')) assert.equal(await readFile(path.join(dir,target),'utf8'),'old bytes');
   else await assert.rejects(readFile(path.join(dir,target)),{code:'ENOENT'});
   assert.equal((await readdir(dir)).some(name => name.endsWith('.tmp')),false);
  }
 } finally { await rm(dir,{recursive:true,force:true}); }
});

const scriptPath=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url)),base=fileURLToPath(new URL('../../../.local/code-complexity-metrics-evidence/',import.meta.url));
test('symbolic alias in either input/output direction preserves exact bytes',async()=>{const dir=await mkdtemp(path.join(base,'step07-alias-'));try{const file=path.join(dir,'original.js'),alias=path.join(dir,'alias.js'),bytes=Buffer.from('function f(){return "😀";}\r\n');await writeFile(file,bytes);await symlink(file,alias,'file');for(const [input,output] of [[file,alias],[alias,file]]){const result=spawnSync(process.execPath,[scriptPath,'--path',input,'--output',output],{encoding:'utf8'});assert.equal(result.status,1,result.stderr);assert.deepEqual(await readFile(file),bytes);assert.deepEqual(await readFile(alias),bytes)}}finally{await rm(dir,{recursive:true,force:true})}});
test('dangling input links and directory links cannot become partial report destinations',async t=>{
 const dir=await mkdtemp(path.join(base,'step07-dangling-'));
 try {
  const good=path.join(dir,'good.js'), alias=path.join(dir,'input.js'), target=path.join(dir,'gap.js');
  await writeFile(good,'function good(){}');
  try { await symlink('gap.js',alias,'file'); } catch(e) { if(['EPERM','EACCES'].includes(e.code)) { t.skip('symbolic links unavailable'); return; } throw e; }
  const run=(input,output)=>spawnSync(process.execPath,[scriptPath,'--path',good,'--path',input,'--output',output],{encoding:'utf8'});
  let r=run(alias,target); assert.equal(r.status,1); assert.match(r.stderr,/read-error/); assert.match(r.stderr,/aliases an input/); await assert.rejects(readFile(target),{code:'ENOENT'});
  const {mkdir}=await import('node:fs/promises'); await mkdir(path.join(dir,'real')); await symlink('real',path.join(dir,'linked'),'dir');
  await symlink('../gap.js',path.join(dir,'real','nested.js'),'file');
  r=run(path.join(dir,'linked','nested.js'),target); assert.equal(r.status,1); assert.match(r.stderr,/aliases an input/); await assert.rejects(readFile(target),{code:'ENOENT'});
  r=run(alias,path.join(dir,'report.json')); assert.equal(r.status,1); assert.equal(JSON.parse(await readFile(path.join(dir,'report.json'),'utf8')).functions[0].name,'good');
 } finally { await rm(dir,{recursive:true,force:true}); }
});

const runHere=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});
test('output cannot truncate input; input error prevents CSV publication',async()=>{const dir=await mkdtemp(path.join(os.tmpdir(),'metrics7-'));try{const source=path.join(dir,'a.js'),alias=path.join(dir,'alias.js'),out=path.join(dir,'out.csv');await writeFile(source,'function f() {}');for(const target of [source]){const result=runHere('--path',source,'--output',target);assert.equal(result.status,1);assert.equal(await readFile(source,'utf8'),'function f() {}')}const result=runHere('--path',source,'--path',path.join(dir,'missing.js'),'--filter','none','--format','csv','--output',out);assert.equal(result.status,1);assert.match(result.stderr,/read-error/);assert.match(await readFile(out,'utf8'),/Name,Location/)}finally{await rm(dir,{recursive:true,force:true})}});

const runBuffered=(cwd,...args)=>spawnSync(process.execPath,[scriptPath,...args],{cwd,encoding:'utf8',maxBuffer:20_000_000});
test('R07-05 empty output is a write error with no stdout',async()=>{const d=await mkdtemp(path.join(base,'r07-output-'));try{await writeFile(path.join(d,'a.js'),'function f(){}');const r=runBuffered(d,'--path','a.js','--output','');assert.equal(r.status,1);assert.equal(r.stdout,'');assert.ok(r.stderr)}finally{await rm(d,{recursive:true,force:true})}});
test('R07-06 missing input cannot be created through directory alias',async()=>{const d=await mkdtemp(path.join(base,'r07-dir-'));try{const real=path.join(d,'real'),alias=path.join(d,'alias');await (await import('node:fs/promises')).mkdir(real);await symlink(real,alias,'dir');const r=runBuffered(d,'--path','real/missing.js','--output','alias/missing.js');assert.equal(r.status,1);assert.equal(r.stdout,'');await assert.rejects(stat(path.join(real,'missing.js')),{code:'ENOENT'});const good=runBuffered(d,'--path','real/missing.js','--output','alias/other.json');assert.equal(good.status,1);assert.match(good.stderr,/read-error/);await assert.rejects(stat(path.join(real,'other.json')),{code:'ENOENT'})}finally{await rm(d,{recursive:true,force:true})}});

const withDirectory = body => async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'g8-'));
  try { await body(dir); } finally { await rm(dir, {recursive: true, force: true}); }
};
test('a reader that closes the pipe early ends the CLI quietly', withDirectory(async dir => {
  let source = '';
  for (let i = 0; i < 3000; i++) source += `function f${i}(a) {\n  if (a) { return ${i}; }\n  return 0;\n}\n`;
  await writeFile(path.join(dir, 'big.js'), source);
  const child = spawn(process.execPath, [cli, '--path', 'big.js', '--explain'], {cwd: dir, stdio: ['ignore', 'pipe', 'pipe']});
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  child.stdout.once('data', () => child.stdout.destroy());
  const [code] = await new Promise(resolve => child.once('close', (...args) => resolve(args)));
  assert.equal(stderr, '');
  assert.equal(code, 0);
}));
// The temporary directory is resolved first, so each test chooses the spelling of
// its working directory; the 8.3 test below spells it short on purpose.
const withInputFile = body => async t => {
  const dir = await mkdtemp(path.join(await realpath(os.tmpdir()), 'output-paths-'));
  try { await writeFile(path.join(dir, 'a.js'), 'function f(){}'); await body(dir, t); }
  finally { await rm(dir, {recursive: true, force: true}); }
};
// Creates a symbolic link, or skips the test where links need a privilege.
const linkOrSkip = async (t, target, file, type) => {
  try { await symlink(target, file, type); return true; }
  catch (error) { if (['EPERM', 'EACCES'].includes(error.code)) { t.skip('symbolic links unavailable'); return false; } throw error; }
};
const noTemporaries = async dir => assert.equal((await readdir(dir)).some(name => name.endsWith('.tmp')), false);
const preloadScript = async (dir, name, source) => {
  const file = path.join(dir, name);
  await writeFile(file, `import fs from 'node:fs'; import { syncBuiltinESMExports } from 'node:module'; ${source} syncBuiltinESMExports();`);
  return ['--import', pathToFileURL(file).href];
};

test('an output path ending in a separator is refused on every platform', withInputFile(async dir => {
  for (const target of ['report.json/', ...(process.platform === 'win32' ? ['report.json\\'] : [])]) {
    const r = run(dir, ['--path', 'a.js', '--output', target]);
    assert.equal(r.status, 1); assert.equal(r.stdout, ''); assert.equal(r.stderr, 'Output is not a regular file\n');
    await assert.rejects(lstat(path.join(dir, 'report.json')), {code: 'ENOENT'});
  }
}));

test('a directory is not an output file', withInputFile(async dir => {
  await mkdir(path.join(dir, 'sub'));
  for (const target of ['sub', 'sub/..', '.']) {
    const r = run(dir, ['--path', 'a.js', '--output', target]);
    assert.equal(r.status, 1, target); assert.equal(r.stdout, ''); assert.equal(r.stderr, 'Output is not a regular file\n');
  }
}));

test('a missing output directory is an error from realpath', withInputFile(async dir => {
  const r = run(dir, ['--path', 'a.js', '--output', path.join('missing', 'report.json')]);
  assert.equal(r.status, 1); assert.equal(r.stdout, '');
  assert.match(r.stderr, /^ENOENT: no such file or directory, realpath '.*missing'\n$/);
  await assert.rejects(lstat(path.join(dir, 'missing')), {code: 'ENOENT'});
}));

test('an output path through a file writes nothing', withInputFile(async dir => {
  const r = run(dir, ['--path', 'a.js', '--output', 'a.js/report.json']);
  assert.equal(r.status, 1); assert.equal(r.stdout, '');
  // The message comes from the file system: lstat on POSIX, opening the temporary file on Windows.
  assert.match(r.stderr, /^(ENOENT|ENOTDIR): /);
  assert.equal(await readFile(path.join(dir, 'a.js'), 'utf8'), 'function f(){}');
  await noTemporaries(dir);
}));

test('an output link loop is refused and kept', withInputFile(async (dir, t) => {
  if (!await linkOrSkip(t, 'loop.json', path.join(dir, 'loop.json'), 'file')) return;
  const r = run(dir, ['--path', 'a.js', '--output', 'loop.json']);
  assert.equal(r.status, 1); assert.equal(r.stdout, ''); assert.equal(r.stderr, 'Too many output symbolic links\n');
  assert.equal(await readlink(path.join(dir, 'loop.json')), 'loop.json');
  await noTemporaries(dir);
}));

test('an output reached through a chain of links replaces the last target and keeps the links', withInputFile(async (dir, t) => {
  await writeFile(path.join(dir, 'final.json'), 'old');
  if (!await linkOrSkip(t, 'final.json', path.join(dir, 'second.json'), 'file')) return;
  await symlink('second.json', path.join(dir, 'first.json'), 'file');
  const r = run(dir, ['--path', 'a.js', '--output', 'first.json']);
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, '');
  assert.equal(JSON.parse(await readFile(path.join(dir, 'final.json'), 'utf8')).functions[0].name, 'f');
  assert.equal(await readlink(path.join(dir, 'first.json')), 'second.json');
  assert.equal(await readlink(path.join(dir, 'second.json')), 'final.json');
}));

test('an input link loop stops the output check', withInputFile(async (dir, t) => {
  if (!await linkOrSkip(t, 'loop.js', path.join(dir, 'loop.js'), 'file')) return;
  const r = run(dir, ['--path', 'a.js', '--path', 'loop.js', '--output', 'report.json']);
  assert.equal(r.status, 1); assert.equal(r.stdout, '');
  assert.match(r.stderr, /^loop\.js: read-error: ELOOP/m);
  assert.match(r.stderr, /^Too many symbolic links in input path$/m);
  await assert.rejects(lstat(path.join(dir, 'report.json')), {code: 'ENOENT'});
}));

test('a dot-dot typed after a directory link follows the platform', withInputFile(async (dir, t) => {
  const other = path.join(dir, 'other'), sub = path.join(other, 'sub'), work = path.join(dir, 'work');
  await mkdir(other); await mkdir(sub); await mkdir(work);
  await writeFile(path.join(work, 'a.js'), 'function f(){}');
  if (!await linkOrSkip(t, sub, path.join(work, 'alias'), 'dir')) return;
  const r = run(work, ['--path', 'a.js', '--output', 'alias/../third.json']);
  assert.equal(r.status, 0, r.stderr); assert.equal(r.stdout, '');
  // POSIX resolves '..' after the link, as open() does; Windows removes 'alias/..' first, as CreateFile does.
  const [written, untouched] = process.platform === 'win32' ? [work, other] : [other, work];
  assert.equal(JSON.parse(await readFile(path.join(written, 'third.json'), 'utf8')).functions[0].name, 'f');
  await assert.rejects(lstat(path.join(untouched, 'third.json')), {code: 'ENOENT'});
}));

test('a missing input cannot be created through a junction', {skip: process.platform !== 'win32'}, withInputFile(async dir => {
  await mkdir(path.join(dir, 'real'));
  await symlink(path.join(dir, 'real'), path.join(dir, 'junction'), 'junction');
  const r = run(dir, ['--path', 'a.js', '--path', 'real/missing.js', '--output', 'junction/missing.js']);
  assert.equal(r.status, 1); assert.equal(r.stdout, '');
  assert.match(r.stderr, /^Output aliases an input file$/m);
  await assert.rejects(lstat(path.join(dir, 'real', 'missing.js')), {code: 'ENOENT'});
}));

// The 8.3 short name of a path, or the path itself where the volume makes none.
const shortName = file => spawnSync('cmd.exe', ['/d', '/c', `for %I in ("${file}") do @echo %~sI`],
  {encoding: 'utf8', windowsVerbatimArguments: true}).stdout.trim();

test('a missing input behind a junction is found from a working directory spelled with 8.3 names', {skip: process.platform !== 'win32'}, withInputFile(async (dir, t) => {
  const short = shortName(dir);
  if (!short || short.toLowerCase() === dir.toLowerCase()) { t.skip('no 8.3 names on this volume'); return; }
  await mkdir(path.join(dir, 'real'));
  await symlink(path.join(dir, 'real'), path.join(dir, 'junction'), 'junction');
  const r = run(short, ['--path', 'a.js', '--path', 'real/missing.js', '--output', 'junction/missing.js']);
  assert.equal(r.status, 1); assert.equal(r.stdout, '');
  assert.match(r.stderr, /^Output aliases an input file$/m);
  await assert.rejects(lstat(path.join(dir, 'real', 'missing.js')), {code: 'ENOENT'});
}));

test('an output file that appears during publication is kept', withInputFile(async dir => {
  const target = path.join(dir, 'report.json');
  const args = await preloadScript(dir, 'appear.mjs', `const open = fs.promises.open; fs.promises.open = async (...a) => { const handle = await open(...a); const close = handle.close.bind(handle); handle.close = async () => { await close(); fs.writeFileSync(${JSON.stringify(target)}, 'other writer'); }; return handle; };`);
  const r = run(dir, ['--path', 'a.js', '--output', 'report.json'], args);
  assert.equal(r.status, 1); assert.equal(r.stdout, ''); assert.equal(r.stderr, 'Output changed during publication\n');
  assert.equal(await readFile(target, 'utf8'), 'other writer');
  await noTemporaries(dir);
}));

test('file identity that the system cannot give stops the output', withInputFile(async dir => {
  await writeFile(path.join(dir, 'report.json'), 'old');
  const zero = await preloadScript(dir, 'zero.mjs', `const stat = fs.promises.stat; fs.promises.stat = async (file, options) => { const info = await stat(file, options); if (options?.bigint) info.ino = 0n; return info; };`);
  let r = run(dir, ['--path', 'a.js', '--output', 'report.json'], zero);
  assert.equal(r.status, 1); assert.equal(r.stderr, 'Cannot establish file identity\n');
  const denied = await preloadScript(dir, 'denied.mjs', `const stat = fs.promises.stat; fs.promises.stat = async (file, options) => { if (options?.bigint && String(file).endsWith('a.js')) throw Object.assign(Error('forced stat failure'), {code: 'EACCES'}); return stat(file, options); };`);
  r = run(dir, ['--path', 'a.js', '--output', 'report.json'], denied);
  assert.equal(r.status, 1); assert.equal(r.stderr, 'Cannot establish input identity: forced stat failure\n');
  const lstatDenied = await preloadScript(dir, 'lstat.mjs', `const lstat = fs.promises.lstat; fs.promises.lstat = async (file, ...rest) => { if (String(file).endsWith('a.js')) throw Object.assign(Error('forced lstat failure'), {code: 'EACCES'}); return lstat(file, ...rest); };`);
  r = run(dir, ['--path', 'a.js', '--output', 'report.json'], lstatDenied);
  assert.equal(r.status, 1); assert.equal(r.stderr, 'forced lstat failure\n');
  assert.equal(await readFile(path.join(dir, 'report.json'), 'utf8'), 'old');
  await noTemporaries(dir);
}));
