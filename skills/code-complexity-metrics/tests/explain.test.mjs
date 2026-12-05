import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm, readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {explainRow} from './explain-rows.mjs';

const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url));
const run=(cwd,...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});
test('explain forces markdown and output writes JSON',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(dir,'a.js'),'function f(){ // original\n if(x){save();}\n}');
  const r=run(dir,'--path','a.js','--format','json','--explain');
  assert.equal(r.status,0); assert.match(r.stdout,/```javascript/); assert.doesNotMatch(r.stdout,/original/);
  assert.match(r.stdout,/Cognitive: 1/);
  const w=run(dir,'--path','a.js','--format','json','--output','result.json');
  assert.equal(w.status,0); assert.equal(w.stdout,'');
  assert.equal(JSON.parse(await readFile(path.join(dir,'result.json'),'utf8')).functions[0].name,'f');
 } finally {await rm(dir,{recursive:true,force:true})}
});
test('explain increments sum to reported metrics, including operator lines',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(dir,'a.js'),'function process(a){\n if(a){\n  const inner=()=>{\n   if(ready()){save();}\n  };\n }\n}');
  const r=run(dir,'--path','a.js','--explain'); assert.equal(r.status,0);
  assert.match(r.stdout,/Cognitive: 4/);
  const json=run(dir,'--path','a.js'); assert.equal(json.status,0);
  const {halstead_counts}=JSON.parse(json.stdout).functions[0];
  const body=r.stdout.split('```javascript\n')[1].split('\n```')[0];
  let total=0;
  const halstead=[0,0,0,0];
  for(const line of body.split('\n').slice(1)) {
   const annotation=explainRow(line);
   assert.ok(annotation,line);
   total+=annotation.cognitive;
   for (let i=0;i<halstead.length;i++) halstead[i]+=annotation.halstead[i];
  }
  assert.equal(total,4);
  assert.deepEqual(halstead,[halstead_counts.n1,halstead_counts.n2,halstead_counts.eta1,halstead_counts.eta2]);
 } finally {await rm(dir,{recursive:true,force:true})}
});
test('explain shows increments for an outer inside template interpolation',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(dir,'a.js'),'const x = `start\n${() => {\n if(a) {}\n}}\nend`;');
  const r=run(dir,'--path','a.js','--explain'); assert.equal(r.status,0);
  assert.match(r.stdout,/if\(a\) \{\}/);assert.match(r.stdout,/Line 3: Cognitive: \+1/);
 } finally {await rm(dir,{recursive:true,force:true})}
});
test('scoring comments remain outside multiline literals',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(dir,'a.js'),'function f(){\n const s = `first\nsecond\nlast`;\n return s;\n}');
  const r=run(dir,'--path','a.js','--explain');assert.equal(r.status,0);
  assert.match(r.stdout,/`first\nsecond\nlast`; +\| +0 +\|/);
  assert.match(r.stdout,/Line 2:/);assert.match(r.stdout,/Line 3:/);
 } finally {await rm(dir,{recursive:true,force:true})}
});
test('UC-15 removes comments while preserving literals, Unicode and CRLF',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(dir,'a.js'),'function f(){\r\n const s="ż // literal"; /* remove me */\r\n const r=/\\/\\//; // remove me too\r\n return s;\r\n}');
  const r=run(dir,'--path','a.js','--explain');assert.equal(r.status,0);
  assert.match(r.stdout,/ż \/\/ literal/);assert.match(r.stdout,/\/\\\/\\\/\//);assert.doesNotMatch(r.stdout,/remove me/);
  assert.match(r.stdout,/Cognitive: 0/);
 } finally {await rm(dir,{recursive:true,force:true})}
});

const {version}=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
test('empty explain prints only the report header and metadata', () => {
  const result = run(os.tmpdir(), '--explain');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, [
    '# Code Complexity Metrics',
    '',
    'Files: 0 · Functions: 0 · Function discovery: complete · Analysis errors: no',
    '',
    `Version: ${version}`,
    '',
    '',
  ].join('\n'));
});
test('explain preserves original indentation and annotates each outer independently', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics7-explain-'));
  try {
    await writeFile(path.join(dir, 'a.js'),
      'function longName(){ // original comment\n\tif (ready) work();\n}\nfunction f(){}');
    const result = run(dir, '--path', 'a.js', '--explain');
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /^\| Name \| Location \||original comment/m);
    const blocks = [...result.stdout.matchAll(/```javascript\n([\s\S]*?)\n```/g)].map(match => match[1]);
    assert.equal(blocks.length, 2);
    assert.match(blocks[0], /^Fragment +\| Cognitive \| Halstead N1 \| Halstead N2 \| Halstead Eta1 \| Halstead Eta2\n/);
    const [long, empty] = blocks.map(block => block.split('\n').slice(1).map(explainRow));
    assert.deepEqual(long.map(row => [row.fragment, row.cognitive, row.halstead]), [
      ['function longName(){', 0, [0, 0, 0, 0]],
      ['\tif (ready) work();', 1, [2, 2, 2, 2]],
      ['}', 0, [0, 0, 0, 0]],
    ]);
    assert.deepEqual(empty.map(row => [row.fragment, row.cognitive]), [['function f(){}', 0]]);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

const runHere=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});
test('both languages preserve multiline literals, original rows and source',async()=>{const dir=await mkdtemp(path.join(os.tmpdir(),'metrics7-'));try{for(const [name,source] of [['a.js','function f() {\r\n  const s = `😀\r\nx`; // comment\r\n  make()\r\n    .first()\r\n    .second();\r\n}'],['b.rs','fn f() {\r\n  let s = r#"😀\r\nx"#; // comment\r\n  make()\r\n    .first()\r\n    .second();\r\n}']]){const file=path.join(dir,name);await writeFile(file,source);const json=runHere('--path',file);assert.equal(json.status,0,json.stderr);const report=JSON.parse(json.stdout);assert.equal(report.functions[0].metrics.cognitive_complexity,0);const explain=runHere('--path',file,'--explain');assert.equal(explain.status,0,explain.stderr);assert.ok(explain.stdout.includes('😀\r\nx'));assert.doesNotMatch(explain.stdout,/comment/);assert.match(explain.stdout,/make\(\) +\| +0 +\|/);assert.equal(await readFile(file,'utf8'),source)}}finally{await rm(dir,{recursive:true,force:true})}});
test('explain shows every original line of both multiline call examples',async()=>{const dir=await mkdtemp(path.join(os.tmpdir(),'rows7-'));try{for(const [name,source,expected] of [['a.js','function f() {\n  make()\n    .first()\n    .second();\n}',[0,0,0,0,0]],['b.rs','fn f() {\n    assert_eq!(\n        make()\n            .first()\n            .second(),\n        expected\n    );\n}',[0,0,0,0,0,0,0,0]]]){const file=path.join(dir,name);await writeFile(file,source);const result=runHere('--path',file,'--explain');assert.equal(result.status,0,result.stderr);const body=result.stdout.match(/```(?:javascript|rust)\n([\s\S]*?)\n```/)[1].split('\n').slice(1);assert.equal(body.length,expected.length);for(let i=0;i<body.length;i++){const values=body[i].match(/ +\| +([+\d]+)(?: \| +[+\d]+){4}$/);assert.ok(values,`row ${i+1}`);assert.equal(Number(values[1]),expected[i],`row ${i+1}`)}}}finally{await rm(dir,{recursive:true,force:true})}});

test('explain preserves unterminated multiline lexical constructs',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metric-recovery-'));
 try {
  for(const source of ['function f(){\n  const x = `abc\n  second\n  third\n}', 'function outer(){\n one();\n /* hello\n end']) {
   await writeFile(path.join(dir,'input.js'),source);
   const r=spawnSync(process.execPath,[cli,'--path','input.js','--explain'],{cwd:dir,encoding:'utf8'});
   assert.equal(r.status,1); assert.match(r.stderr,/parse-error/);
   const code=r.stdout.match(/```javascript\n([\s\S]*?)\n```/)[1];
   const tail=source.slice(source.indexOf(source.includes('`abc') ? '  const x' : ' /* hello'));
   assert.ok(code.includes(tail)); assert.match(r.stdout,/Line [234]: Cognitive:/);
  }
 } finally {await rm(dir,{recursive:true,force:true});}
});

const withDirectory = body => async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'g8-'));
  try { await body(dir); } finally { await rm(dir, {recursive: true, force: true}); }
};
test('--explain of a large file does not slow down with the number of functions', withDirectory(async dir => {
  // Splitting the whole file for every function took about a minute for 8000 functions.
  let source = '';
  for (let i = 0; i < 6000; i++) source += `function f${i}(a, b) {\n  if (a > b) { return a + ${i}; }\n  return b * 2;\n}\n`;
  await writeFile(path.join(dir, 'big.js'), source);
  const result = spawnSync(process.execPath, [cli, '--path', 'big.js', '--explain'], {cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 25000});
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  assert.match(result.stdout, /^## f5999 — big\.js:23997:1$/m);
}));

test('explain fences a block with more backticks than the longest run in the source',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(dir,'a.js'),'function f(a){\n const s="````";\n return a ? s : "";\n}');
  const r=run(dir,'--path','a.js','--explain'); assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/\n`````javascript\n/);
  assert.match(r.stdout,/\n`````\n\n/);
  assert.doesNotMatch(r.stdout,/\n```javascript\n/);
 } finally {await rm(dir,{recursive:true,force:true})}
});
