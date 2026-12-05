import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, symlink, writeFile, rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {makeReport} from '../scripts/public-report.mjs';

const metrics = { cognitive: 0 };
const halstead = { volume: 0, n1: 0, n2: 0, eta1: 0, eta2: 0 };
function record(id, fileId, name, startIndex, endIndex, row, column) {
  return { id, fileId, name, metrics, halstead, rootRange: {
    startIndex, endIndex, startPosition: { row, column }, endPosition: { row, column: column + endIndex - startIndex },
  } };
}
function aggregate(functions) {
  return { functions, diagnostics: [], files: [], functionDiscoveryComplete: true, hasErrors: false };
}
test('prepares locations for every outer before filtering and preserves selected order', () => {
  // UTF-16: the leading emoji occupies two units; the selected range has length 14.
  const source = '😀\tfunction f(){}\r\nfunction f(){}';
  const start = source.indexOf('function');
  const next = source.indexOf('function', start + 1);
  const file = path.join(process.cwd(), 'sample.js');
  const first = record('1', file, 'f', start, start + 'function f(){}'.length, 0, 3);
  const second = record('2', file, 'f', next, source.length, 1, 0);
  const hidden = record('3', file, 'g', source.length, source.length, 1, 14);
  const result = makeReport(aggregate([hidden, second, first]), 'f');
  assert.deepEqual(result.presented, [first, second]);
  assert.deepEqual(result.report.functions.map(item => item.location), ['sample.js:1:4', 'sample.js:2:1']);
  assert.deepEqual(result.report.functions.map(item => item.end_line), [1, 2]);
  assert.deepEqual(result.report.functions.map(({ name, location, end_line }) => ({ name, location, end_line })), [
    { name: 'f', location: 'sample.js:1:4', end_line: 1 },
    { name: 'f', location: 'sample.js:2:1', end_line: 2 },
  ]);
  // A function that the filter hid has its location prepared all the same.
  assert.deepEqual(makeReport(aggregate([hidden, second, first]), 'g').report.functions.map(({ name, location, end_line }) => ({ name, location, end_line })),
    [{ name: 'g', location: 'sample.js:2:15', end_line: 2 }]);
});
test('uses native Windows paths for same-drive, different-drive and UNC locations', { skip: process.platform !== 'win32' }, () => {
  const cwdRoot = path.parse(process.cwd()).root;
  const otherDrive = cwdRoot[0].toUpperCase() === 'Z' ? 'Y:' : 'Z:';
  const files = [path.join(process.cwd(), 'nested', 'a.js'), `${otherDrive}\\dir\\b.js`, '\\\\server\\share\\c.js'];
  const locations = files.map((file, index) => makeReport(aggregate([record(String(index), file, 'f', 0, 1, 0, 0)])).report.functions[0].location);
  assert.deepEqual(locations, ['nested/a.js:1:1', `${otherDrive}/dir/b.js:1:1`, '//server/share/c.js:1:1']);
});
test('display paths preserve UNC share roots and POSIX literal backslashes', () => {
  // Exercise the actual private helpers with path semantics and cwd supplied in isolation.
  const moduleSource = readFileSync(new URL('../scripts/public-report.mjs', import.meta.url), 'utf8');
  const start = moduleSource.indexOf('function ordinaryWindowsPath('), end = moduleSource.indexOf('\n// A public diagnostic, and the error');
  assert.ok(start >= 0 && end > start, 'displayPath and its helpers are found in public-report.mjs');
  const helper = moduleSource.slice(start, end);
  function display(pathApi, cwd, file) {
    return runInNewContext(`${helper}\ndisplayPath(file)`, { path: pathApi, process: { cwd: () => cwd }, realpathSync: () => { throw Error('no real path'); }, file });
  }
  const cwd = String.raw`\\server\share\repo`;
  assert.equal(display(path.win32, cwd, String.raw`\\server\share\repo\a.js`), 'a.js');
  assert.equal(display(path.win32, cwd, String.raw`\\server\other\a.js`), '//server/other/a.js');
  assert.equal(display(path.win32, cwd, String.raw`\\other\share\a.js`), '//other/share/a.js');
  assert.equal(display(path.win32, cwd, String.raw`\\SERVER\SHARE\repo\a.js`), 'a.js');
  assert.equal(display(path.win32, String.raw`C:\repo`, String.raw`\\?\C:\repo\a.js`), 'a.js');
  assert.equal(display(path.win32, String.raw`\\?\C:\repo`, String.raw`C:\repo\a.js`), 'a.js');
  assert.equal(display(path.win32, String.raw`C:\repo`, String.raw`\\?\D:\a.js`), 'D:/a.js');
  assert.equal(display(path.win32, cwd, String.raw`\\?\UNC\server\share\repo\a.js`), 'a.js');
  assert.equal(display(path.win32, String.raw`\\?\UNC\server\share\repo`, String.raw`\\server\share\repo\a.js`), 'a.js');
  assert.equal(display(path.win32, cwd, String.raw`\\?\UNC\server\other\a.js`), '//server/other/a.js');
  for (const root of [String.raw`\\server\share`, String.raw`\\?\UNC\server\share`]) {
    for (const suffix of ['', '\\']) {
      assert.equal(display(path.win32, root + suffix, String.raw`\\server\share\a.js`), 'a.js');
      assert.equal(display(path.win32, root + suffix, String.raw`\\?\UNC\server\share\a.js`), 'a.js');
      assert.equal(display(path.win32, root + suffix, String.raw`\\server\other\a.js`), '//server/other/a.js');
    }
  }
  assert.equal(display(path.win32, cwd, String.raw`\\?\Volume{123}\a.js`), '//?/Volume{123}/a.js');
  assert.equal(display(path.win32, cwd, String.raw`\\.\device\a.js`), '//./device/a.js');
  assert.equal(display(path.posix, '/work/repo', '/work/repo/a\\b.js'), 'a\\b.js');
});
test('CLI makes a namespaced same-drive source relative to its working directory', { skip: process.platform !== 'win32' }, async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'location-namespace-'));
  try {
    const file = path.join(dir, 'f.js');
    await writeFile(file, 'function f(){}');
    const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
    const result = spawnSync(process.execPath, [cli, '--path', path.toNamespacedPath(file)], { cwd: dir, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).functions[0].location, 'f.js:1:1');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

const rec = (id, row, column, length, name = id, endRow = row) => ({ id, name, fileId: path.resolve('a.js'), rootRange: { startIndex: row * 100 + column, endIndex: row * 100 + column + length, startPosition: { row: row - 1, column: column - 1 }, endPosition: { row: endRow - 1, column: column - 1 + length } }, metrics: { cognitive: 0 }, halstead });
const diag = (owner, code, fileId = path.resolve('a.js')) => ({ owner, code, message: 'problem', fileId, category: 'parse' });
test('projects and sorts diagnostics numerically before filtering, with end lines', () => {
  const functions = [rec('ten',10,1,2), rec('two',2,10,3), rec('short',2,2,1)];
  const diagnostics = [diag('ten','z'),diag('two','x'),diag('short','b'),diag('short','a'),diag(null,'file'),diag(null,'missing',path.resolve('b.js'))];
  const input = { functions, diagnostics, sources: new Map([[path.resolve('a.js'), { source: '😀' }]]), files: [], hasErrors: true, functionDiscoveryComplete: false };
  const report = makeReport(input, 'no-match').report;
  assert.deepEqual(report.functions, []);
  assert.deepEqual(Object.keys(makeReport(input).report.functions[0]), ['name','location','end_line','metrics','halstead_counts','error']);
  assert.deepEqual(report.diagnostics, [
    { code:'file',message:'problem',name:null,location:'a.js',end_line:null },
    { code:'a',message:'problem',name:'short',location:'a.js:2:2',end_line:2 },
    { code:'b',message:'problem',name:'short',location:'a.js:2:2',end_line:2 },
    { code:'x',message:'problem',name:'two',location:'a.js:2:10',end_line:2 },
    { code:'z',message:'problem',name:'ten',location:'a.js:10:1',end_line:10 },
    { code:'missing',message:'problem',name:null,location:'b.js',end_line:null },
  ]);
  assert.deepEqual(makeReport({ ...input, diagnostics: [...diagnostics].reverse(), functions: [...functions].reverse() }, 'no-match').report, report);
  const mixed = [...diagnostics, { ...diag(null,'read-error'), category:'input' }, { ...diag(null,'GLOBAL',null), category:'internal' }];
  assert.equal(makeReport({ ...input, diagnostics: mixed }, 'no-match').report.diagnostics.length,7);
});
test('computes each outer location once even for multiple filtered diagnostics', () => {
 const outer = rec('owner',2,3,7,'outer');
 const original = outer.rootRange;
 let reads = 0;
 Object.defineProperty(outer, 'rootRange', { get() { reads++; return original; } });
 const input = { functions: [outer], diagnostics: [diag('owner','a'), diag('owner','b')],
  sources: new Map(), files: [], hasErrors: true, functionDiscoveryComplete: false };
 const result = makeReport(input, 'unmatched');
 assert.equal(reads, 1); // location is prepared once for this record
 assert.deepEqual(result.report.diagnostics.map(d => [d.name,d.location,d.end_line]), [['outer','a.js:2:3',2],['outer','a.js:2:3',2]]);
});
test('breaks diagnostic ties by numeric end line, then name, with the file-level diagnostic first', () => {
 // The functions share one start; the diagnostics inherit their location and end line.
 const functions = [rec('z',1,1,10,'zeta',5), rec('a',1,1,10,'alpha',5), rec('n',1,1,10,null,5), rec('s',1,1,2,'short',2), rec('t',1,1,2,'tall',12)];
 const diagnostics = [diag(null,'same'), diag('z','same'), diag('a','same'), diag('n','same'), diag('s','same'), diag('t','same')];
 const input = { functions, diagnostics, sources: new Map(), files: [], hasErrors: true, functionDiscoveryComplete: false };
 const expected = [
  { code:'same',message:'problem', name:null, location:'a.js', end_line:null },
  { code:'same',message:'problem', name:'short', location:'a.js:1:1', end_line:2 },
  { code:'same',message:'problem', name:null, location:'a.js:1:1', end_line:5 },
  { code:'same',message:'problem', name:'alpha', location:'a.js:1:1', end_line:5 },
  { code:'same',message:'problem', name:'zeta', location:'a.js:1:1', end_line:5 },
  { code:'same',message:'problem', name:'tall', location:'a.js:1:1', end_line:12 },
 ];
 assert.deepEqual(makeReport(input).report.diagnostics, expected);
 assert.deepEqual(makeReport({ ...input, diagnostics: [...diagnostics].reverse() }).report.diagnostics, expected);
});

const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url));
const run=(cwd,...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});
test('quoted method and anonymous callback use one location across formats and filters', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics7-names-'));
  try {
    const source = 'const o = {"foo:bar"(){}}; use(()=>{});';
    await writeFile(path.join(dir, 'a.js'), source);
    const json = run(dir, '--path', 'a.js');
    const md = run(dir, '--path', 'a.js', '--format', 'markdown');
    const csv = run(dir, '--path', 'a.js', '--format', 'csv');
    const explain = run(dir, '--path', 'a.js', '--explain');
    for (const result of [json, md, csv, explain]) assert.equal(result.status, 0, result.stderr);
    const functions = JSON.parse(json.stdout).functions;
    const expected = [
      ["o.['foo:bar']", `a.js:1:${source.indexOf('"foo:bar"') + 1}`],
      [`(anonymous@1:${source.indexOf('()=>{}') + 1})`, `a.js:1:${source.indexOf('()=>{}') + 1}`],
    ];
    assert.deepEqual(functions.map(({name, location}) => [name, location]), expected);
    const decode = text => text.replace(/\\([\\`*_\[\]()|!~#])/g, '$1').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
    const rows = md.stdout.split('\n').filter(line => line.startsWith('| ') && !line.includes('---')).slice(1).map(line => line.split('|').slice(1,3).map(cell => decode(cell.trim())));
    assert.deepEqual(rows, expected);
    const csvRows = csv.stdout.trimEnd().split('\n').slice(4);
    const scores = '0,0.00,None';
    assert.deepEqual(csvRows, expected.map(([name, location]) => `${name},${location},1,${scores}`));
    const headings = [...explain.stdout.matchAll(/^## (.*?) — (.*?)$/gm)].map(match => match.slice(1).map(decode));
    assert.deepEqual(headings, expected);
    assert.deepEqual(JSON.parse(run(dir, '--path', 'a.js', '--filter', '(anonymous)').stdout).functions, []);
    const filtered = run(dir, '--path', 'a.js', '--filter', expected[1][0]);
    assert.equal(filtered.status, 0, filtered.stderr);
    assert.deepEqual(JSON.parse(filtered.stdout).functions.map(({name, location}) => [name, location]), [expected[1]]);
  } finally { await rm(dir, {recursive:true, force:true}); }
});

test('UTF-16 locations use CRLF, tab and non-BMP units in both languages', async () => {
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics7-utf16-'));
 try {
  const prefix='/*😀*/\t';
  for(const [file,fragment] of [['a.js','function f(){\r\n  return "😀";\r\n}'],['b.rs','fn f(){\r\n  let x = "😀";\r\n}']]) {
   const source=prefix+fragment+'\r\n';
   await writeFile(path.join(dir,file),source);
   const result=spawnSync(process.execPath,[cli,'--path',file],{cwd:dir,encoding:'utf8'});
   assert.equal(result.status,0,result.stderr);
   assert.equal(JSON.parse(result.stdout).functions[0].location,`${file}:1:${prefix.length+1}`);
   assert.equal(JSON.parse(result.stdout).functions[0].end_line,3);
   assert.equal(source.slice(prefix.length,prefix.length+fragment.length),fragment);
  }
 } finally {await rm(dir,{recursive:true,force:true});}
});

const workspace=fileURLToPath(new URL('../../../.local/code-complexity-metrics-evidence/',import.meta.url));
const execute=(cwd,...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});
test('R07-T3 exact public UTF-16 positions, LS/PS and unsafe annotation placement',async()=>{const d=await mkdtemp(path.join(workspace,'r07-position-'));try{const source='const x="😀"; function f() {\r\n return 1;\u2028 a();\u2029 b();\r }';await writeFile(path.join(d,'a.js'),source);let r=execute(d,'--path','a.js'),j=JSON.parse(r.stdout);assert.equal(j.functions[0].location,'a.js:1:15');assert.equal(j.functions[0].end_line,5);r=execute(d,'--path','a.js','--explain');assert.equal(r.status,0);const content=r.stdout.match(/```javascript\n([\s\S]*?)\n```/)[1];assert.match(content,/\r\n return 1; +\| +0 +\| +\+1 +\| +\+1 +\| +\+1 +\| +\+1\u2028 a\(\); +\| +0 +\| +\+1 +\| +\+1 +\| +\+1 +\| +\+1\u2029 b\(\); +\| +0 +\| +\+1 +\| +\+1 +\| +0 +\| +\+1\r/);await writeFile(path.join(d,'b.js'),'const s="😀"; function f(){return <x/>;}');j=JSON.parse(execute(d,'--path','b.js').stdout);assert.equal(j.functions[0].location,'b.js:1:15');assert.equal(j.functions[0].end_line,1);assert.equal(j.diagnostics[0].location,'b.js:1:35');assert.equal(j.diagnostics[0].end_line,1);const template='const x = `start\n${() => {\n if(a) {}\n}}\nend`;';await writeFile(path.join(d,'c.js'),template);r=execute(d,'--path','c.js','--explain');const body=r.stdout.match(/```javascript\n([\s\S]*?)\n```/)[1];assert.match(body,/if\(a\) \{\}/);assert.doesNotMatch(body,/if\(a\) \{\}[^\n]*\/\/ Cognitive/);assert.ok(r.stdout.indexOf('Line 3: Cognitive: +1') > r.stdout.indexOf('\n```\n'))}finally{await rm(d,{recursive:true,force:true})}});
test('renderer preserves UTF-16 file order and breaks identical positions by internal ID', () => {
 const range = {startIndex:2,endIndex:3,startPosition:{row:0,column:2},endPosition:{row:0,column:3}};
 const metrics = {cognitive:0};
 const halstead = {volume:0,n1:0,n2:0,eta1:0,eta2:0};
 const fn = (fileId,id) => ({fileId,id,name:'same',rootRange:range,metrics,halstead});
 const input = {functions:[fn('\ue000','z'),fn('😀','b'),fn('😀','a'),fn('a','lower'),fn('Z','upper')],files:[{fileId:'\ue000'},{fileId:'😀'},{fileId:'a'},{fileId:'Z'}],diagnostics:[],sources:new Map(),functionDiscoveryComplete:true,hasErrors:false};
 const {report,presented}=makeReport(input);
 assert.deepEqual(report.files.map(f=>f.path),['Z','a','😀','\ue000']);
 assert.deepEqual(report.functions.map(f=>f.location),['Z:1:3','a:1:3','😀:1:3','😀:1:3','\ue000:1:3']);
 assert.deepEqual(presented.map(f=>f.id),['upper','lower','a','b','z']);
});

const scriptPath=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url)),base=fileURLToPath(new URL('../../../.local/code-complexity-metrics-evidence/',import.meta.url));
const runBuffered=(cwd,...args)=>spawnSync(process.execPath,[scriptPath,...args],{cwd,encoding:'utf8',maxBuffer:20_000_000});
test('R07-01 absolute file identity is located relative to the cwd, including owner diagnostics',async()=>{const d=await mkdtemp(path.join(base,'r07-id-'));try{const file=path.join(d,'a.rs');await writeFile(file,'fn f(){unknown!(a; => b);}');const a=JSON.parse(runBuffered(d,'--path','a.rs').stdout),b=JSON.parse(runBuffered(path.dirname(d),'--path',file).stdout);assert.equal(a.files[0].path,'a.rs');assert.equal(b.files[0].path,`${path.basename(d)}/a.rs`);assert.equal(a.functions[0].location,'a.rs:1:1');assert.equal(b.functions[0].location,`${path.basename(d)}/a.rs:1:1`);assert.equal(a.diagnostics[0].name,'a::f');assert.equal(a.diagnostics[0].location,'a.rs:1:8');assert.equal(a.diagnostics[0].end_line,1);assert.equal(b.diagnostics[0].location,`${path.basename(d)}/a.rs:1:8`)}finally{await rm(d,{recursive:true,force:true})}});

const withDirectory = body => async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'g8-'));
  try { await body(dir); } finally { await rm(dir, {recursive: true, force: true}); }
};
// The report of a run; a run with diagnostics exits with 1 and still writes it.
const measure = (dir, ...args) => {
  const result = run(dir, ...args);
  assert.ok(result.stdout, result.stderr);
  return JSON.parse(result.stdout);
};
test('a byte order mark takes no column in JavaScript', withDirectory(async dir => {
  const source = 'run(() => 2);\nfunction f() { return <b/>; }\nconst g = () => 1;\n';
  await writeFile(path.join(dir, 'plain.js'), source);
  await writeFile(path.join(dir, 'bom.js'), '\uFEFF' + source);
  const plain = measure(dir, '--path', 'plain.js');
  const bom = measure(dir, '--path', 'bom.js');
  assert.deepEqual(bom.functions.map(f => f.name), plain.functions.map(f => f.name));
  assert.deepEqual(bom.functions.map(f => f.location), ['bom.js:1:5', 'bom.js:2:1', 'bom.js:3:11']);
  assert.deepEqual(bom.functions.map(f => f.location.replace('bom', 'plain')), plain.functions.map(f => f.location));
  assert.ok(bom.functions.some(f => f.name === '(anonymous@1:5)'), JSON.stringify(bom.functions.map(f => f.name)));
  assert.deepEqual(bom.diagnostics.map(d => d.location.replace('bom', 'plain')), plain.diagnostics.map(d => d.location));
  assert.equal(bom.diagnostics[0].location, 'bom.js:2:23');
  // The explain output holds no mark and the same text and columns as without it.
  const explain = path => run(dir, '--path', path, '--explain').stdout.replaceAll(path.replace('.js', ''), 'x');
  assert.equal(explain('bom.js').includes('\uFEFF'), false);
  assert.equal(explain('bom.js'), explain('plain.js'));
}));
test('a byte order mark takes no column in Rust', withDirectory(async dir => {
  const source = 'fn f() { let c = |x| x; }\nfn g() { let y = ; }\n';
  await writeFile(path.join(dir, 'plain.rs'), source);
  await writeFile(path.join(dir, 'bom.rs'), '\uFEFF' + source);
  const plain = measure(dir, '--path', 'plain.rs');
  const bom = measure(dir, '--path', 'bom.rs');
  assert.deepEqual(bom.functions.map(f => f.name.replace('bom', 'plain')), plain.functions.map(f => f.name));
  assert.equal(bom.functions[0].location, 'bom.rs:1:1');
  assert.deepEqual(bom.functions.map(f => f.location.replace('bom', 'plain')), plain.functions.map(f => f.location));
  assert.ok(bom.diagnostics.length > 0);
  assert.deepEqual(bom.diagnostics.map(d => d.location.replace('bom', 'plain')), plain.diagnostics.map(d => d.location));
  const explain = path => run(dir, '--path', path, '--explain').stdout.replaceAll(path.replace('.rs', ''), 'x');
  assert.equal(explain('bom.rs').includes('\uFEFF'), false);
  assert.equal(explain('bom.rs'), explain('plain.rs'));
}));
// The working directory and the file can be spelled through different links to the
// same place (macOS `/var` -> `/private/var`, a symlinked directory, a Windows junction):
// the location is still relative to the working directory, not `../../..`.
for (const [label, cwdThroughLink] of [['path through the link', false], ['working directory through the link', true]]) {
  test(`a symbolic link between the working directory and the path does not change the location: ${label}`, async t => {
    const base = await mkdtemp(path.join(os.tmpdir(), 'metrics-link-'));
    try {
      const real = path.join(base, 'real'), link = path.join(base, 'link');
      await mkdir(real);
      try { await symlink(real, link, 'junction'); }
      catch (error) { return t.skip(`cannot create a link: ${error.code}`); }
      await writeFile(path.join(real, 'input.js'), 'function f() {}');
      const result = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url)),
        '--path', path.join(cwdThroughLink ? real : link, 'input.js')], { cwd: cwdThroughLink ? link : real, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      const report = JSON.parse(result.stdout);
      assert.deepEqual(report.functions.map(f => f.location), ['input.js:1:1']);
      assert.deepEqual(report.files.map(f => f.path), ['input.js']);
      // A file that does not exist is located by its nearest existing directory.
      const missing = spawnSync(process.execPath, [fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url)),
        '--path', path.join(cwdThroughLink ? real : link, 'input.js'), '--path', path.join(cwdThroughLink ? real : link, 'missing.js')],
      { cwd: cwdThroughLink ? link : real, encoding: 'utf8' });
      const failed = JSON.parse(missing.stdout);
      assert.deepEqual(failed.files.map(f => f.path), ['input.js', 'missing.js']);
      assert.deepEqual(failed.diagnostics.filter(d => d.code === 'read-error').map(d => d.location), ['missing.js']);
    } finally { await rm(base, {recursive: true, force: true}); }
  });
}
