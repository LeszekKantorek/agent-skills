import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {readFile, mkdtemp, rm, writeFile} from 'node:fs/promises';
import os from 'node:os';
import {inputFiles} from '../scripts/input-files.mjs';
import {parse} from '../scripts/parser.mjs';
import {prepare as prepareRust} from '../scripts/analyzers/rust/analyze-ast.mjs';
import {prepare as prepareJavaScript} from '../scripts/analyzers/javascript/analyze-ast.mjs';
import {cognitive as rustCognitive} from '../scripts/analyzers/rust/cognitive.mjs';
import {cognitive as jsCognitive} from '../scripts/analyzers/javascript/cognitive.mjs';
import {analyzerFor} from '../scripts/analyzers/registry.mjs';
import {aggregate} from '../scripts/aggregation.mjs';
import {explainRow} from './explain-rows.mjs';

const root=fileURLToPath(new URL('../../../',import.meta.url));
const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url));
const clone=path.join(root,'.local','msfs2024-artificial-horizon');
const run=(...args)=>spawnSync(process.execPath,[cli,...args],{cwd:root,encoding:'utf8',maxBuffer:8*1024*1024});
const hash=async file=>createHash('sha256').update(await readFile(file)).digest('hex');
test('pinned clone: deterministic output, manual examples, output file and unchanged sources',async t=>{
 const rev=spawnSync('git',['-C',clone,'rev-parse','HEAD'],{encoding:'utf8'});
 if(rev.status!==0 || rev.stdout.trim()!=='3e8fd243938e80083e6629fe53d72591b2f1bbba') {t.skip('Pinned local clone unavailable');return}
 const targets=['web/helpers.js','web/telemetry/validation.js','src/http/sse.rs'];
 const before=await Promise.all(targets.map(f=>hash(path.join(clone,f))));
 const args=targets.flatMap(f=>['--path',path.join(clone,f)]);
 const a=run(...args), b=run(...args); assert.equal(a.status,0);assert.equal(b.status,0);assert.equal(a.stdout,b.stdout);
 const report=JSON.parse(a.stdout);
 // events: if at closure depth +2, else +1, nested match +3.
 const expected={clamp:0,svgElement:1,setAttributes:1,validHeading:2,'http::sse::events':6};
 for(const [name,expectedScore] of Object.entries(expected)) {
  const m=report.functions.find(f=>f.name===name)?.metrics;
  assert.equal(m?.cognitive_complexity,expectedScore,name);
 }
 // function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
 // The three parameters add operands with keys already used in the body.
 const clamp=report.functions.find(f=>f.name==='clamp');
 assert.deepEqual(clamp.halstead_counts,{n1:5,n2:10,eta1:3,eta2:4});
 assert.equal(clamp.metrics.halstead_volume,15*Math.log2(7));
 const temp=await mkdtemp(path.join(os.tmpdir(),'metrics-e2e-'));
 try {
  const dest=path.join(temp,'report.json');const result=run(...args,'--format','json','--output',dest);
  assert.equal(result.status,0);assert.deepEqual(JSON.parse(await readFile(dest,'utf8')),report);
 } finally {await rm(temp,{recursive:true,force:true})}
 assert.deepEqual(await Promise.all(targets.map(f=>hash(path.join(clone,f)))),before);
});
test('pinned clone glob scope covers both languages and remains deterministic',async t=>{
 const rev=spawnSync('git',['-C',clone,'rev-parse','HEAD'],{encoding:'utf8'});
 if(rev.status!==0 || rev.stdout.trim()!=='3e8fd243938e80083e6629fe53d72591b2f1bbba') {t.skip('Pinned local clone unavailable');return}
 const args=['--path',path.join(clone,'**','*.rs'),'--path',path.join(clone,'**','*.js')];
 const paths=await inputFiles([path.join(clone,'**','*.rs'),path.join(clone,'**','*.js')]);
 const before=await Promise.all(paths.map(hash));
 const a=run(...args),b=run(...args);assert.equal(a.status,0);assert.equal(b.status,0);assert.equal(a.stdout,b.stdout);
 const report=JSON.parse(a.stdout);
 const owner=report.functions.find(f=>f.name==='providers::simconnect::native::tests::native_owners_cannot_cross_threads_or_be_shared');
 assert.ok(owner); assert.equal(owner.error,null); assert.equal(owner.metrics.cognitive_complexity,0);
 assert.ok(!report.diagnostics.some(d=>d.name==='providers::simconnect::native::tests::native_owners_cannot_cross_threads_or_be_shared'));
 assert.equal(report.summary.files,68);assert.equal(paths.filter(f=>f.endsWith('.rs')).length,34);assert.equal(paths.filter(f=>f.endsWith('.js')).length,34);
 assert.equal('analyzed_files' in report,false);
 assert.deepEqual(await Promise.all(paths.map(hash)),before);
});

const walk = node => [node, ...node.children.flatMap(walk)];
const structure = tree => JSON.stringify(tree, (key, value) => key === 'score' ? undefined : value);
function checkRoles(language, tree, source) {
  const nodes = walk(tree);
  if (language === 'rust') {
    const macro = nodes.find(node => node.type === 'macro_invocation');
    const args = macro.children.filter(node => node.field === 'argument');
    assert.equal(args.length, 1);
    assert.equal(args[0].type, 'binary_expression');
    assert.equal(args[0].children.find(node => node.type === '&&').field, 'operator');
    assert.equal(args[0].children.find(node => node.type === 'call_expression').field, 'right');
    assert.equal(nodes.some(node => node.type === 'token_tree'), false);
    assert.equal(nodes.some(node => node.type === 'identifier' && source.slice(node.startIndex, node.endIndex) === '__capture'), false);
  } else {
    const declarator = nodes.find(node => node.type === 'variable_declarator');
    const constructor = declarator.children.find(node => node.type === 'new_expression');
    assert.equal(constructor.field, 'value');
    const target = constructor.children.find(node => node.field === 'constructor');
    const args = constructor.children.find(node => node.field === 'arguments');
    assert.ok(target, 'new expression preserves constructor field');
    assert.ok(args, 'new expression preserves arguments field');
    assert.equal(source.slice(target.startIndex, target.endIndex), 'Foo');
    assert.equal(args.type, 'arguments');
    const calls = args.children.filter(node => node.type === 'call_expression');
    assert.equal(calls.length, 1);
    assert.equal(source.slice(calls[0].startIndex, calls[0].endIndex), 'load()');
  }
}
const cases = [
  ['rust', 'f.rs', 'fn f(){assert!(ready && verify());}', 1],
  ['javascript', 'f.js', 'function f(){let x=new Foo(load());}', 0],
];
for (const [language, file, source, expected] of cases) {
  test(`E08-positive-${language}`, async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics08-positive-'));
    try {
      const fileId = path.join(dir, file);
      await writeFile(fileId, source);
      const parser = await parse(source, language);
      let analysis;
      try {
        assert.equal(parser.tree.rootNode.hasError, false);
        const prepare = language === 'rust' ? prepareRust : prepareJavaScript;
        const prepared = prepare(parser.tree, source, fileId);
        const before = walk(prepared.tree);
        assert.deepEqual(prepared.diagnostics, []);
        assert.equal(prepared.functions.length, 1);
        assert.ok(before.every(node => node.score.cognitive === 0));
        checkRoles(language, prepared.tree, source);
        const shape = structure(prepared.tree);
        const scoreCognitive = language === 'rust' ? rustCognitive : jsCognitive;
        scoreCognitive(prepared);
        assert.equal(structure(prepared.tree), shape);
        analysis = analyzerFor(language).analyze(parser.tree, source, fileId);
        assert.equal(structure(analysis.tree), shape);
        assert.deepEqual(walk(analysis.tree).map(node => node.score), before.map(node => node.score));
        assert.deepEqual(walk(analysis.tree).map(node => analysis.ownerByNode.get(node)),
          before.map(node => prepared.ownerByNode.get(node)));
      } finally {
        parser.dispose();
      }

      assert.deepEqual(analysis.diagnostics, []);
      assert.equal(analysis.functions.length, 1);
      const fn = analysis.functions[0];
      const nodes = walk(analysis.tree);
      const owner = fn.id;
      assert.deepEqual(fn.root.score, {cognitive: 0});
      const localScores = language === 'rust' ? [
        ['macro_invocation', {cognitive: 0}],
        ['&&', {cognitive: 1}],
        ['call_expression', {cognitive: 0}],
      ] : [
        ['variable_declarator', {cognitive: 0}],
        ['new_expression', {cognitive: 0}],
        ['call_expression', {cognitive: 0}],
      ];
      for (const [type, score] of localScores) {
        const matches = nodes.filter(node => node.type === type);
        assert.equal(matches.length, 1);
        assert.deepEqual(matches[0].score, score);
        assert.equal(analysis.ownerByNode.get(matches[0]), owner);
        assert.equal(matches[0].startPosition.row, 0);
      }

      checkRoles(language, analysis.tree, source);

      const result = aggregate([{fileId, source: {fileId, source}, analysis, diagnostics: []}]);
      assert.equal(result.hasErrors, false);
      assert.deepEqual(result.diagnostics, []);
      assert.equal(result.functionDiscoveryComplete, true);
      assert.equal(result.functions.length, 1);
      assert.equal(result.functions[0].id, owner);
      assert.deepEqual(result.functions[0].metrics, {cognitive: expected});
      assert.equal(result.functions[0].byRow.get(1)?.cognitive ?? 0, expected);
      assert.deepEqual(result.functions[0].rootRange, {
        startIndex: 0, endIndex: source.length,
        startPosition: {row: 0, column: 0}, endPosition: {row: 0, column: source.length},
      });

      const run = (...args) => spawnSync(process.execPath, [cli, '--path', file, ...args], {
        cwd: dir, encoding: 'utf8',
      });
      for (const format of ['json', 'markdown', 'csv', 'explain']) {
        const args = format === 'explain' ? ['--explain'] : ['--format', format];
        const qualified = language === 'rust' ? 'f::f' : 'f';
        const output = run(...args);
        assert.equal(output.status, 0, `${format}: ${output.stderr}`);
        assert.equal(output.stderr, '');
        if (format === 'json') {
          const report = JSON.parse(output.stdout);
          assert.deepEqual(report.diagnostics, []);
          assert.equal(report.functions[0].metrics.cognitive_complexity, expected);
          assert.equal(report.functions.length, 1);
          assert.equal(report.summary.has_errors, false);
          assert.equal(report.summary.function_discovery_complete, true);
        } else if (format === 'markdown') {
          const row = output.stdout.split('\n').find(line => line.startsWith(`| ${qualified} |`));
          assert.ok(row);
          assert.equal(row.split('|')[3].trim(), String(expected));
        } else if (format === 'csv') {
          const row = output.stdout.split('\n').find(line => line.startsWith(`${qualified},`));
          assert.ok(row);
          assert.equal(row.split(',')[3], String(expected));
        } else {
          const row = output.stdout.split('\n').map(explainRow).find(row => row?.fragment === source);
          assert.equal(row?.cognitive, expected);
          assert.doesNotMatch(output.stdout, /^Cognitive: —$/m);
        }
      }
    } finally {
      await rm(dir, {recursive: true, force: true});
    }
  });
}

const runInDir=(cwd,...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});
test('UC-14 public CLI compares equivalent Rust and JS with manual expectations',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(dir,'a.js'),'function f(){if(a){const g=()=>{if(b){if(c){work();}}};}}');
  await writeFile(path.join(dir,'b.rs'),'fn f(){if a {let g=||{if b {if c {work();}}};}}');
  const r=runInDir(dir,'--path','*.js','--path','*.rs','--format','json');assert.equal(r.status,0);
  const report=JSON.parse(r.stdout); assert.deepEqual(report.summary,{files:2,functions_found:2,functions_selected:2,functions_presented:2,function_discovery_complete:true,has_errors:false});
  for(const item of report.functions) assert.equal(item.metrics.cognitive_complexity,8);
 } finally {await rm(dir,{recursive:true,force:true})}
});
test('UC-15 assigns logical operators to their lines and sums increments',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(dir,'a.js'),'function f(){\n return a &&\n b ||\n c;\n}');
  const r=runInDir(dir,'--path','a.js','--explain','--format','json');assert.equal(r.status,0);
  const rows=r.stdout.split('\n').map(explainRow).filter(Boolean);
  assert.deepEqual(rows.slice(1,3), [
   {fragment:' return a &&',cognitive:1,halstead:[2,1,2,1],error:undefined},
   {fragment:' b ||',cognitive:1,halstead:[1,1,1,1],error:undefined},
  ]);
  assert.match(r.stdout,/Cognitive: 2/);
 } finally {await rm(dir,{recursive:true,force:true})}
});
