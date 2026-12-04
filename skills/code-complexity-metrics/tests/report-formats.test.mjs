import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm, readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {makeReport, markdown, csv, diagnosticText} from '../scripts/public-report.mjs';
import {outerId, createAnalyzeNode} from '../scripts/analyzers/contracts.mjs';
import {aggregate} from '../scripts/aggregation.mjs';
import {explainRow} from './explain-rows.mjs';
import {noTreeFacts} from './tree-facts.mjs';

const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url));
const run=(cwd,...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});
test('JSON, CSV, Markdown and explain agree on metrics for Rust and JavaScript', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics-release-'));
  try {
    await writeFile(path.join(dir, 'package.json'), '{}');
    await writeFile(path.join(dir, 'example.mjs'), [
      'function target(flag) {',
      '  if (flag) helper();',
      '  second();',
      '}',
      'function helper() {}',
      'function second() {}',
      'function caller() { target(true); }',
      'function idle() {}',
      'function partial(cb) { cb(); }',
    ].join('\n'));
    await writeFile(path.join(dir, 'lib.rs'), [
      'fn target(flag: bool) {',
      '    if flag { helper(); }',
      '    second();',
      '}',
      'fn helper() {}',
      'fn second() {}',
      'fn caller() { target(true); }',
      'fn idle() {}',
      'fn partial(cb: fn()) { cb(); }',
    ].join('\n'));
    const args = ['--path', 'example.mjs', '--path', 'lib.rs', '--filter', 'target|idle|partial'];
    const json = run(dir, ...args);
    const csv = run(dir, ...args, '--format', 'csv');
    const md = run(dir, ...args, '--format', 'markdown');
    const explain = run(dir, ...args, '--explain');
    for (const result of [json, csv, md, explain]) assert.equal(result.status, 0, result.stderr);

    const report = JSON.parse(json.stdout);
    const columns = ['Name', 'Location', 'Cognitive', 'Halstead Volume', 'Error'];
    const csvColumns = ['Name', 'Location', 'End Line', 'Cognitive', 'Halstead Volume', 'Error'];
    const csvLines = csv.stdout.trimEnd().split('\n');
    const mdLines = md.stdout.split('\n').filter(line => line.startsWith('| '));
    const mdCells = line => line.split('|').slice(1, -1).map(cell => cell.trim());
    assert.deepEqual(csvLines[3].split(','), csvColumns);
    assert.deepEqual(mdCells(mdLines[0]), columns);
    const summary = 'Files: 2 · Functions: 6 of 12 · Function discovery: complete · Analysis errors: no';
    assert.equal(md.stdout.split('\n')[2], summary);
    assert.equal(csvLines[1], '# ' + summary);
    const sections = explain.stdout.split(/^## /m).slice(1);
    assert.equal(report.functions.length, 6);
    assert.equal(csvLines.length - 4, report.functions.length);
    assert.equal(mdLines.length - 2, report.functions.length);
    assert.equal(sections.length, report.functions.length);
    assert.doesNotMatch(explain.stdout, /Fan-In|Fan-Out|Instability|Call graph/);

    for (const [index, f] of report.functions.entries()) {
      assert.deepEqual(Object.keys(f.metrics), ['cognitive_complexity', 'halstead_volume']);
      const {cognitive_complexity: cognitive, halstead_volume: volume} = f.metrics;
      const {n1, n2, eta1, eta2} = f.halstead_counts;
      const values = [f.name, f.location, cognitive, volume.toFixed(2), 'None'].map(String);
      assert.deepEqual(mdCells(mdLines[index + 2]), values);
      assert.deepEqual(csvLines[index + 4].split(','), [values[0], values[1], String(f.end_line), ...values.slice(2)]);
      assert.deepEqual(sections[index].split('\n').slice(0, 4), [
        `${f.name} — ${f.location}`,
        `Cognitive: ${cognitive}`,
        `Halstead Volume: ${volume.toFixed(2)} (N1 = ${n1}, N2 = ${n2}, Eta1 = ${eta1}, Eta2 = ${eta2})`,
        '',
      ]);
      if (f.name === 'target') {
        // Operators: if, call (twice). Operands: flag (parameter and condition),
        // helper and second; the Rust parameter also has the type operand bool.
        const rust = f.location.startsWith('lib.rs');
        assert.deepEqual([cognitive, volume, n1, n2, eta1, eta2],
          rust ? [1, 8 * Math.log2(6), 3, 5, 2, 4] : [1, 7 * Math.log2(5), 3, 4, 2, 3]);
        const rows = sections[index].split('\n').map(explainRow).filter(Boolean);
        assert.deepEqual(rows.map(row => [row.cognitive, ...row.halstead]),
          [[0, 0, rust ? 2 : 1, 0, rust ? 2 : 1], [1, 2, 2, 2, 1], [0, 1, 1, 0, 1], [0, 0, 0, 0, 0]]);
      }
    }
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});
test('input order does not change public report or diagnostics',async()=>{const dir=await mkdtemp(path.join(os.tmpdir(),'metrics7-'));try{await writeFile(path.join(dir,'a.rs'),'fn bad(){unknown!(a; => b);}');await writeFile(path.join(dir,'b.js'),'function f(){work();}');const a=run(dir,'--path','a.rs','--path','b.js'),b=run(dir,'--path','b.js','--path','a.rs');assert.equal(a.status,1);assert.equal(b.status,1);assert.equal(a.stdout,b.stdout)}finally{await rm(dir,{recursive:true,force:true})}});

test('CSV format writes filtered metrics and explain still produces Markdown',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(dir,'a,b.js'),'function process(){save();} function other(){}');
  const r=run(dir,'--path','a,b.js','--format','csv','--filter','process','--output','report.csv');
  assert.equal(r.status,0);assert.equal(r.stdout,'');
  const csv=await readFile(path.join(dir,'report.csv'),'utf8');
  assert.match(csv,/^# Code Complexity Metrics\n# Files: 1 · Functions: 1 of 2 · Function discovery: complete · Analysis errors: no\n/);
  assert.match(csv,/Name,Location,End Line,Cognitive,Halstead Volume,Error\nprocess,"a,b\.js:1:1",1,0,2\.00,None\n$/);
  const explained=run(dir,'--path','a,b.js','--format','csv','--explain');
  assert.equal(explained.status,0);assert.match(explained.stdout,/^Files: 1 · Functions: 2 · Function discovery: complete · Analysis errors: no$/m);assert.match(explained.stdout,/```javascript/);
 } finally {await rm(dir,{recursive:true,force:true})}
});
test('UC-09/16 JSON and Markdown present the same selected names and totals',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metrics-'));
 try {
  await writeFile(path.join(dir,'a.js'),'function process(){save();} const save=()=>{}; export default ()=>{};');
  const json=run(dir,'--path','a.js','--filter','process|save','--format','json');
  const md=run(dir,'--path','a.js','--filter','process|save','--format','markdown');
  assert.equal(json.status,0);assert.equal(md.status,0);const report=JSON.parse(json.stdout);
  assert.deepEqual(report.summary,{files:1,functions_found:3,functions_selected:2,functions_presented:2,function_discovery_complete:true,has_errors:false});
  assert.deepEqual(report.functions.map(f=>f.name),['process','save']);
  assert.match(md.stdout,/^Files: 1 · Functions: 2 of 3 · Function discovery: complete · Analysis errors: no$/m);
  assert.match(md.stdout,/^\| Name \| Location \| Cognitive \| Halstead Volume \| Error \|$/m);
  assert.match(md.stdout,/^\| process \| a\.js:1:1 \| 0 \| 2\.00 \| None \|$/m);
  assert.match(md.stdout,/^\| save \| a\.js:[^|]+\| 0 \| 0\.00 \| None \|$/m);
  assert.doesNotMatch(md.stdout,/Analyzed files:/);
  const none=run(dir,'--path','a.js','--filter','null');assert.equal(JSON.parse(none.stdout).summary.functions_presented,0);
 } finally {await rm(dir,{recursive:true,force:true})}
});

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

// This fixture is hand-built at the renderer boundary: aggregate() is never called.
test('E08 manual AggregateResult keeps complete and partial owners across renderers and filters', () => {
  const fileId = path.resolve('manual.js');
  const source = 'function ok(){}\nfunction bad(){}';
  const split = source.indexOf('\n');
  const id = ordinal => JSON.stringify([fileId, ordinal]);
  const range = (startIndex, endIndex, row, endColumn) => ({
    startIndex, endIndex,
    startPosition: {row, column: 0}, endPosition: {row, column: endColumn},
  });
  const complete = {cognitive: 1};
  const knownPartial = {cognitive: 2};
  const halstead = {volume: 0, n1: 0, n2: 0, eta1: 0, eta2: 0};
  const result = {
    files: [{fileId, analyzed: true, functionDiscoveryComplete: false}],
    functions: [
      {id: id(0), fileId, name: 'ok', rootRange: range(0, split, 0, split),
        metrics: complete, knownScore: complete, byRow: new Map([[1, complete]]), halstead, halsteadOccurrences: []},
      {id: id(1), fileId, name: 'bad', rootRange: range(split + 1, source.length, 1, source.length - split - 1),
        metrics: knownPartial, knownScore: knownPartial, byRow: new Map([[2, knownPartial]]), halstead, halsteadOccurrences: []},
    ],
    diagnostics: [
      {code: 'PARTIAL', category: 'unsupported', message: 'partial', fileId, owner: id(1),
        range: range(split + 1, source.length, 1, source.length - split - 1),
        affectedMetrics: ['cognitive'], affectsFunctionDiscovery: false},
      {code: 'GLOBAL', category: 'unsupported', message: 'discovery', fileId, owner: null,
        range: null, affectedMetrics: [], affectsFunctionDiscovery: true},
    ],
    functionDiscoveryComplete: false,
    hasErrors: true,
    sources: new Map([[fileId, {fileId, source}]]),
    presentation: new Map([[fileId, {
      comments: [], unsafeCommentRanges: [],
      lineAnnotations: [
        {row: 0, contentEndIndex: split, endIndex: split},
        {row: 1, contentEndIndex: source.length, endIndex: source.length},
      ],
    }]]),
  };

  result.functions[1].error = result.diagnostics[0];

  const {report, presented} = makeReport(result);
  const json = JSON.parse(JSON.stringify(report));
  assert.equal(json.summary.functions_found, 2);
  assert.equal(json.summary.function_discovery_complete, false);
  assert.equal(json.summary.has_errors, true);
  assert.deepEqual(json.functions.map(fn => fn.metrics), [{cognitive_complexity: 1, halstead_volume: 0}, {cognitive_complexity: null, halstead_volume: null}]);
  assert.deepEqual(json.functions.map(fn => fn.halstead_counts), [{n1: 0, n2: 0, eta1: 0, eta2: 0}, null]);
  assert.deepEqual(json.functions.map(fn => fn.location), ['manual.js:1:1', 'manual.js:2:1']);
  assert.deepEqual(json.diagnostics.map(d => [`${d.code}: ${d.message}`, d.name, d.location]), [['GLOBAL: discovery', null, 'manual.js'], ['PARTIAL: partial', 'bad', 'manual.js:2:1']]);
  assert.deepEqual(json.diagnostics.map(d => d.end_line), [null, 2]);

  const table = markdown(report, presented, result);
  assert.match(table, /\| ok \|.*\| 1 \|/);
  assert.match(table, /\| bad \| manual\.js:2:1 \| — \| — \| PARTIAL: partial \|/);
  assert.match(table, /Function discovery: incomplete · Analysis errors: yes/);
  assert.doesNotMatch(table, /GLOBAL/);
  const csvOutput = csv(report);
  assert.match(csvOutput, /^ok,.*:1:1,1,1,0\.00,None$/m);
  assert.match(csvOutput, /^bad,.*:2:1,2,,,PARTIAL: partial$/m);
  const diagnosticOutput = diagnosticText(report);
  assert.match(diagnosticOutput, /GLOBAL/);
  assert.match(diagnosticOutput, /PARTIAL/);
  assert.deepEqual(diagnosticOutput.split('\n'), ['manual.js: GLOBAL: discovery', 'manual.js:2:1: PARTIAL: partial (bad)']);

  const explain = markdown(report, presented, result, true);
  assert.match(explain, /function ok\(\)\{\} +\| +\+1 +\|/);
  assert.match(explain, /function bad\(\)\{\} +\| +\+2 +\|/);
  assert.match(explain, /GLOBAL/);
  assert.match(explain, /PARTIAL/);
  for (const [filter, expectedNames] of [['ok', ['ok']], ['bad', ['bad']], ['none', []]]) {
    const filtered = makeReport(result, filter);
    assert.deepEqual(filtered.report.functions.map(fn => fn.name), expectedNames);
    assert.equal(filtered.report.summary.functions_found, 2);
    assert.equal(filtered.report.summary.has_errors, true);
    assert.equal(filtered.report.summary.function_discovery_complete, false);
    assert.deepEqual(filtered.report.diagnostics, json.diagnostics);
    const filteredCsv = csv(filtered.report);
    const csvNames = filteredCsv.split('\n').slice(4).filter(Boolean).map(line => line.split(',')[0]);
    assert.deepEqual(csvNames, expectedNames);
    const filteredTable = markdown(filtered.report, filtered.presented, result);
    assert.equal(filteredTable.split('\n')[2],
      `Files: 1 · Functions: ${expectedNames.length} of 2 · Function discovery: incomplete · Analysis errors: yes`);
    assert.doesNotMatch(filteredTable, /## Diagnostics|GLOBAL/);
    for (const name of ['ok', 'bad']) {
      assert.equal(filteredTable.includes(`| ${name} |`), expectedNames.includes(name));
    }
    const filteredExplain = markdown(filtered.report, filtered.presented, result, true);
    assert.match(filteredExplain, /PARTIAL/);
    if (filter === 'bad') {
      assert.match(filteredCsv, /^bad,.*:2:1,2,,,PARTIAL: partial$/m);
      assert.match(filteredExplain, /Cognitive: —\nHalstead Volume: —\n/); assert.match(filteredExplain, /function bad\(\)\{\} +\| +\+2 +\|/);
    }
    assert.match(diagnosticText(filtered.report), /GLOBAL/);
  }
});

test('manual owner contributions outside root, partial metric and filtered diagnostic',()=>{const id=outerId('a.js',0),n=(row,score,children=[])=>Object.assign(createAnalyzeNode({type:'x',isNamed:true,startIndex:row*2,endIndex:row*2+1,startPosition:{row,column:0},endPosition:{row,column:1},children}),{score}),z={cognitive:0},outside=n(2,{cognitive:2}),root=n(0,{cognitive:1}),tree=n(0,z,[root,outside]);const d={code:'X',category:'unsupported',message:'partial',fileId:'a.js',range:{startIndex:4,endIndex:5,startPosition:{row:2,column:0},endPosition:{row:2,column:1}},owner:id,affectedMetrics:['cognitive'],affectsFunctionDiscovery:false},p={comments:[],unsafeCommentRanges:[],lineAnnotations:[0,1,2].map(row=>({row,contentEndIndex:row*2+1,endIndex:row*2+1}))};const result=aggregate([{fileId:'a.js',source:{fileId:'a.js',source:'a\nb\nc'},analysis:{tree,functions:[{id,name:'f',root}],ownerByNode:new Map([[tree,null],[root,id],[outside,id]]),diagnostics:[d],presentation:p,halsteadOccurrences:[],treeFacts:noTreeFacts(id),cognitiveIncrements:[root,outside].map(node=>({node,structural:node.score.cognitive,nesting:0,inNestedFunction:false}))},diagnostics:[]}]);const {report,presented}=makeReport(result);assert.deepEqual(report.functions[0].metrics,{cognitive_complexity:null,halstead_volume:null});assert.equal(report.functions[0].halstead_counts,null);const explain=markdown(report,presented,result,true);assert.match(explain,/\na +\| +\+1 +\|/);assert.match(explain,/\nFragment[^\n]*\nc +(?:\| +— +){4}\| +— \/\/ error:/);assert.match(csv(report),/,,,X: partial\n/);assert.match(markdown(report,presented,result),/X: partial/);const hidden=makeReport(result,'none').report;assert.equal(hidden.functions.length,0);assert.equal(hidden.diagnostics[0].name,'f');assert.equal(hidden.diagnostics[0].location,'a.js:3:1');assert.equal(hidden.summary.has_errors,true)});

test('R07-T2 renderer orders reversed aggregate independently of input selection',()=>{const score={cognitive:0},halstead={volume:0,n1:0,n2:0,eta1:0,eta2:0},range=n=>({startIndex:n,endIndex:n+1,startPosition:{row:0,column:n},endPosition:{row:0,column:n+1}}),fn=(id,n)=>({fileId:'x',id,name:'same',rootRange:range(n),metrics:score,halstead});const functions=[fn('b',10),fn('a',2)],diagnostics=[{fileId:'x',owner:'b',code:'B',message:'b',category:'parse'},{fileId:'x',owner:'a',code:'A',message:'a',category:'parse'}],a={functions,files:[{fileId:'x'}],diagnostics,sources:new Map([['x',{source:'01234567890'}]]),functionDiscoveryComplete:false,hasErrors:true},b={...a,functions:[...functions].reverse(),diagnostics:[...diagnostics].reverse()};const ra=makeReport(a).report;assert.deepEqual(ra,makeReport(b).report);assert.deepEqual(ra.functions.map(f=>f.location),['x:1:3','x:1:11']);assert.deepEqual(ra.diagnostics.map(d=>[`${d.code}: ${d.message}`,d.name,d.location]),[['A: a','same','x:1:3'],['B: b','same','x:1:11']])});
const workspace=fileURLToPath(new URL('../../../.local/code-complexity-metrics-evidence/',import.meta.url));
const execute=(cwd,...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});
test('R07-T3 independent JSON Markdown CSV scores for complete and partial JS and Rust',async()=>{const d=await mkdtemp(path.join(workspace,'r07-formats-'));try{for(const [file,source] of [['a.js','function f(){let x=new Foo(load());} function partial(){return <span/>;}'],['b.rs','fn f(){assert!(ready && verify());} fn partial(){unknown!(a; => b);}']]){await writeFile(path.join(d,file),source);const prefix=file==='b.rs'?'b::':'';const args=['--path',file],json=execute(d,...args),md=execute(d,...args,'--format','markdown'),csv=execute(d,...args,'--format','csv'),explain=execute(d,...args,'--explain');for(const r of [json,md,csv,explain])assert.equal(r.status,1);const j=JSON.parse(json.stdout);assert.equal(j.functions[0].metrics.cognitive_complexity,null);assert.equal(j.functions[1].metrics.cognitive_complexity,null);assert.ok(j.functions.every(f=>f.error&&f.metrics.halstead_volume===null&&f.halstead_counts===null));const rows=md.stdout.split('\n').filter(x=>x.startsWith('| ')&&!x.includes('---')).slice(1).map(x=>x.split('|').slice(1,-1).map(x=>x.trim()));assert.deepEqual(rows.map(x=>[x[0],...x.slice(2,3)]),[[prefix+'f','—'],[prefix+'partial','—']]);const cells=csv.stdout.trimEnd().split('\n').slice(4).map(x=>x.split(','));assert.deepEqual(cells.map(x=>[x[0],...x.slice(3,4)]),[[prefix+'f',''],[prefix+'partial','']]);assert.match(csv.stderr,/unsupported/i);assert.match(explain.stdout,/(?: \| +—){5} \/\/ error:/)}}finally{await rm(d,{recursive:true,force:true})}});

test('review regressions agree in JSON, CSV and explain, including output-file writes', async()=>{
  const dir=await mkdtemp(path.join(os.tmpdir(), 'metrics-review-'));
  const run=(...args)=>spawnSync(process.execPath, [cli,...args], {cwd:dir, encoding:'utf8'});
  try {
    await writeFile(path.join(dir,'review.rs'), `fn chain() {
    if let Some(x)=value
        && x>0 {}
}
fn returned_closure(){let g=|| return 42;}
fn trailing_item(){struct S;}
fn constant(){const X:i32=if true {1}else{2};}
`);
    await writeFile(path.join(dir,'review.js'), `function computed(){const x={ [factory()](){} };}
function labeled(){label:{}}
function standalone(){(()=>{return 1;});}
function switch_blocks(){switch(x){case 1:{}{} default:{}{{}}}}
function class_value(){(class {static {;}});}
function selection_value(){1+(a?1:2);}
`);
    const args=['--path','review.rs','--path','review.js'];
    const result=run(...args);
    assert.equal(result.status,0,result.stderr);
    const report=JSON.parse(result.stdout);
    const expected={'review::chain':2,'review::returned_closure':0,'review::trailing_item':0,'review::constant':2,computed:0,labeled:0,standalone:0,switch_blocks:1,class_value:0,selection_value:1};
    assert.deepEqual(report.summary,{files:2,functions_found:10,functions_selected:10,functions_presented:10,function_discovery_complete:true,has_errors:false});
    for(const fn of report.functions) assert.equal(fn.metrics.cognitive_complexity,expected[fn.name],fn.name);
    const written=run(...args,'--output','report.json');
    assert.equal(written.status,0,written.stderr);
    assert.equal(written.stdout,'');
    assert.deepEqual(JSON.parse(await readFile(path.join(dir,'report.json'),'utf8')),report);
    const csv=run(...args,'--format','csv');
    assert.equal(csv.status,0,csv.stderr);
    const csvRows=csv.stdout.trimEnd().split('\n').slice(4);
    assert.deepEqual(csvRows.map(row=>{
      const [name,,,cognitive]=row.split(',');
      return [name,Number(cognitive)];
    }), report.functions.map(fn=>[fn.name,expected[fn.name]]));
    const explained=run(...args,'--format','json','--explain');
    assert.equal(explained.status,0,explained.stderr);
    const blocks=[...explained.stdout.matchAll(/```(?:rust|javascript)\n([\s\S]*?)\n```/g)];
    assert.equal(blocks.length,10);
    blocks.forEach((match,index)=>{
      const lines=match[1].split('\n').slice(1);
      let total=0;
      const halstead=[0,0,0,0];
      for(const line of lines) {
        const annotation=explainRow(line);
        assert.ok(annotation,line);
        total+=annotation.cognitive;
        for (let i=0;i<halstead.length;i++) halstead[i]+=annotation.halstead[i];
      }
      const {name,halstead_counts:{n1,n2,eta1,eta2}}=report.functions[index];
      assert.equal(total,expected[name],name);
      assert.deepEqual(halstead,[n1,n2,eta1,eta2],name);
    });
    assert.match(explained.stdout,/&& x>0 \{\} +\| +\+1 +\|/);
  } finally { await rm(dir,{recursive:true,force:true}); }
});
