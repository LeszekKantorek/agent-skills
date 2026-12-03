import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mkdir, mkdtemp, writeFile, symlink, rm, readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {inputFiles, languageFor} from '../scripts/input-files.mjs';

test('globs select only requested files and deduplicate literals', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'complexity-'));
  try {
    await mkdir(path.join(root, 'ż test'));
    await mkdir(path.join(root, '.hidden'));
    for (const name of ['a.rs', 'a.js', 'ż test/b.rs', 'ż test/generated.js', '.hidden/ignored.rs'])
      await writeFile(path.join(root, name), '');
    const relative = files => files.map(f => path.relative(root, f).replaceAll('\\', '/')).sort();
    assert.deepEqual(relative(await inputFiles(['*.rs'], root)), ['a.rs']);
    assert.deepEqual(relative(await inputFiles(['**/*.rs', 'a.rs'], root)), ['.hidden/ignored.rs', 'a.rs', 'ż test/b.rs']);
    assert.deepEqual(relative(await inputFiles(['ż test/*.js', 'missing.rs', '*.none'], root)), ['missing.rs', 'ż test/generated.js']);
    assert.equal(languageFor('a.rs'), 'rust');
    assert.equal(languageFor('a.js'), 'javascript');
    assert.equal(languageFor('a.xyz'), null);
  } finally { await rm(root, { recursive: true, force: true }); }
});
test('same Windows file with different casing is selected once', {skip: process.platform !== 'win32'}, async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(root,'Sample.js'),'');
  const files=await inputFiles(['Sample.js','sample.js'],root);
  assert.equal(files.length,1);
  for (const patterns of [['Sample.js','Sample.JS'],['Sample.JS','Sample.js'],['SAMPLE.JS','sample.js']]) {
   const selected=await inputFiles(patterns,root);
   assert.equal(selected.length,1);
   assert.equal(languageFor(selected[0]),'javascript');
  }
 } finally {await rm(root,{recursive:true,force:true})}
});
test('glob validation precedes resolution and missing traversal is quiet', async () => {
 const root=await mkdtemp(path.join(os.tmpdir(),'glob[-'));
 try {
  await writeFile(path.join(root,'one.js'),'');
  const errors=[];
  assert.deepEqual(await inputFiles(['*.js', 'one.js/*.js', 'missing/**/*.js', 'absent.js'],root,errors),[path.join(root,'absent.js'),path.join(root,'one.js')]);
  assert.deepEqual(errors,[]);
  const invalid='[z-a]/../*.js';
  assert.deepEqual(await inputFiles([invalid],root,errors),[]);
  assert.equal(errors.length,1); assert.equal(errors[0].file,invalid);
 } finally {await rm(root,{recursive:true,force:true});}
});
test('recursive glob terminates at symlink cycles and deduplicates aliases', async t => {
 const base=fileURLToPath(new URL('../../../.local/code-complexity-metrics-evidence/',import.meta.url));
 await mkdir(base,{recursive:true});
 const root=await mkdtemp(path.join(base,'glob-cycle-'));
 try {
  await mkdir(path.join(root,'dir')); await writeFile(path.join(root,'dir','file.js'),'');
  try { await symlink('..',path.join(root,'dir','cycle'),'dir'); }
  catch (e) { if (['EPERM','EACCES','ENOSYS'].includes(e.code)) {t.skip('symlinks unavailable'); return;} throw e; }
  const errors=[];
  assert.deepEqual(await inputFiles(['**/*.js'],root,errors),[path.join(root,'dir','file.js')]);
  const files=await inputFiles(['**/*.js','dir/file.js'],root,errors);
  assert.deepEqual(files,[path.join(root,'dir','file.js')]); assert.deepEqual(errors,[]);
 } finally {await rm(root,{recursive:true,force:true});}
});

test('mjs paths and globs analyze ES modules with locations in JSON and explain', async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'mjs-metrics-'));
  try {
    await writeFile(path.join(root, 'module.mjs'), "import {x} from './other.mjs';\nawait x();\nexport function f(){ return x(); }\n");
    assert.equal(languageFor('module.mjs'), 'javascript');
    assert.deepEqual(await inputFiles(['module.mjs'], root), [path.join(root, 'module.mjs')]);
    assert.deepEqual(await inputFiles(['*.mjs'], root), [path.join(root, 'module.mjs')]);
    const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
    for (const pattern of ['module.mjs', '*.mjs']) {
      const run = args => spawnSync(process.execPath, [cli, '--path', pattern, ...args], {cwd: root, encoding: 'utf8'});
      const json = run([]); assert.equal(json.status, 0, json.stderr);
      const report = JSON.parse(json.stdout);
      assert.equal(report.functions.length, 1);
      assert.equal(report.functions[0].name, 'f');
      assert.equal(report.functions[0].metrics.cognitive_complexity, 0);
      assert.match(report.functions[0].location, /^module\.mjs:3:/);
      const explain = run(['--explain']); assert.equal(explain.status, 0, explain.stderr);
      assert.match(explain.stdout, /module\.mjs:3:/);
    }
  } finally { await rm(root, {recursive: true, force: true}); }
});

const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url));
const run=(cwd,...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});
test('missing literal file aborts publication alongside valid files',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(dir,'a.js'),'function a(){}');await writeFile(path.join(dir,'z.rs'),'fn z(){}');
  const r=run(dir,'--path','a.js','--path','missing.rs','--path','z.rs');
  assert.equal(r.status,1); assert.equal(JSON.parse(r.stdout).functions.length,2); assert.match(r.stderr,/missing\.rs/);
 } finally {await rm(dir,{recursive:true,force:true})}
});

test('CLI distinguishes missing namespaced files from namespaced globs', { skip: process.platform !== 'win32' }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'location-namespace-'));
  try {
    await writeFile(path.join(dir, 'f.js'), 'function f(){}');
    const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
    const run = args => spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
    const missing = path.toNamespacedPath(path.join(dir, 'missing.js'));
    for (const target of ['existing.json', 'absent.json']) {
      if (target === 'existing.json') await writeFile(path.join(dir, target), 'old report');
      for (const inputs of [['--path', missing], ['--path', 'f.js', '--path', missing]]) {
        const result = run([...inputs, '--output', target]);
        assert.equal(result.status, 1); assert.equal(result.stdout, ''); assert.match(result.stderr, /read-error/);
        if (inputs.length > 2) assert.equal(JSON.parse(await readFile(path.join(dir, target), 'utf8')).functions[0].name,'f');
        else if (target === 'existing.json') assert.equal(await readFile(path.join(dir, target), 'utf8'), 'old report');
        else await assert.rejects(readFile(path.join(dir, target)), { code: 'ENOENT' });
      }
    }
    const matching = run(['--path', path.toNamespacedPath(path.join(dir, '*.js'))]);
    assert.equal(matching.status, 0, matching.stderr);
    assert.deepEqual(JSON.parse(matching.stdout).functions.map(item => item.name), ['f']);
    const unmatched = run(['--path', path.toNamespacedPath(path.join(dir, 'none-*.js'))]);
    assert.equal(unmatched.status, 0, unmatched.stderr);
    assert.deepEqual(JSON.parse(unmatched.stdout).functions, []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const runNode = (cwd, args, nodeArgs = []) => spawnSync(process.execPath, [...nodeArgs, cli, ...args], { cwd, encoding: 'utf8' });
test('CLI treats wildcard characters in cwd literally', async () => {
 const dir = await mkdtemp(path.join(os.tmpdir(),'cwd-glob-'));
 try {
  await writeFile(path.join(dir,'parent.js'),'function parent(){}');
  for (const name of ['case[z-a]', 'case[abc]', ...(process.platform === 'win32' ? [] : ['case*?', 'case\\literal'])]) {
   const cwd = path.join(dir,name);
   await mkdir(cwd);
   await writeFile(path.join(cwd,'f.js'),'function f(){}');
   for (const pattern of ['*.js','./*.js','f.js','nested/../*.js']) {
    const result = runNode(cwd,['--path',pattern]);
    assert.equal(result.status,0, `${name}, ${pattern}: ${result.stderr}`);
    assert.deepEqual(JSON.parse(result.stdout).functions.map(item => item.name), ['f']);
   }
   const parent = runNode(cwd,['--path','../*.js']);
   assert.equal(parent.status,0, parent.stderr);
   assert.deepEqual(JSON.parse(parent.stdout).functions.map(item => item.name), ['parent']);
   const bad = runNode(cwd,['--path','[z-a]/../f.js']);
   assert.equal(bad.status,1); assert.equal(bad.stdout,''); assert.match(bad.stderr,/input-glob-error/);
  }
 } finally { await rm(dir,{recursive:true,force:true}); }
});

const scriptPath=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url)),base=fileURLToPath(new URL('../../../.local/code-complexity-metrics-evidence/',import.meta.url));
const runBuffered=(cwd,...args)=>spawnSync(process.execPath,[scriptPath,...args],{cwd,encoding:'utf8',maxBuffer:20_000_000});
test('R07-02 cyclic symlink glob aborts publication with an independent file',async()=>{const d=await mkdtemp(path.join(base,'r07-loop-'));try{await writeFile(path.join(d,'a.js'),'function f(){}');await symlink('loop.js',path.join(d,'loop.js'),'file');for(const args of [['--path','a.js','--path','*.js'],['--path','*.js','--path','a.js']]){const r=runBuffered(d,...args);assert.equal(r.status,1);assert.equal(JSON.parse(r.stdout).functions.length,1);assert.match(r.stderr,/ELOOP/)}}finally{await rm(d,{recursive:true,force:true})}});
test('invalid glob aborts publication with a separate explicit file',async()=>{const d=await mkdtemp(path.join(base,'r07-invalid-glob-'));try{await writeFile(path.join(d,'a.js'),'function f(){}');for(const args of [['--path','[z-a]','--path','a.js'],['--path','a.js','--path','[z-a]']]){const result=runBuffered(d,...args);assert.equal(result.status,1);assert.equal(JSON.parse(result.stdout).functions.length,1);assert.match(result.stderr,/input-glob-error/)}}finally{await rm(d,{recursive:true,force:true})}});

const withDirectory = body => async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'g8-'));
  try { await body(dir); } finally { await rm(dir, {recursive: true, force: true}); }
};
test('a read error names the file by its location only', withDirectory(async dir => {
  for (const file of ['missing.js', 'missing.txt']) {
    const result = run(dir, '--path', file);
    assert.equal(result.status, 1);
    assert.equal(result.stderr, `${file}: read-error: ENOENT: no such file or directory\n`);
  }
}));
test('--path . names the working directory as . in its read error', withDirectory(async dir => {
  const result = run(dir, '--path', '.');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '.: read-error: Input is not a regular file\n');
}));
