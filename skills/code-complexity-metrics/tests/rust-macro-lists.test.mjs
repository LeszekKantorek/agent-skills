import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {parse} from '../scripts/parser.mjs';
import {analyze} from '../scripts/analyzers/rust/analyze.mjs';
import {prepare} from '../scripts/analyzers/rust/analyze-ast.mjs';
import ts from '../vendor/tree-sitter/tree-sitter.js';
import {parseMacroTypes} from '../scripts/analyzers/rust/macro-types.mjs';

const walk = n => [n, ...n.children.flatMap(walk)];
async function run(source) { const p = await parse(source, 'rust'); try { return analyze(p.tree, source, 'file'); } finally { p.dispose(); } }
const score = p => walk(p.tree).reduce((sum,n)=>sum+n.score.cognitive,0);
const slice = (source,n) => source.slice(n.startIndex,n.endIndex);
const patternFixtures = [
  // M04: src/http/mod.rs:325
  ['matches!(error, ServerError::Bind { .. })', 0],
  // M15: src/providers/simconnect/native.rs:1079
  ['matches!(\n                connection.next().unwrap().unwrap().message,\n                Message::Attitude { radians: [0.25, -0.5], unit_probe, .. }\n                    if unit_probe.is_some() == unit_probes\n            )', 0],
  // M21: src/providers/simconnect/native.rs:1594
  ['matches!(decode(&bytes).unwrap().message, Message::SystemState {string,..} if string.len()==260)', 0],
];
for (const [fragment, expected] of patternFixtures) test(`pattern fixture ${fragment.slice(0,35)}`, async () => {
  for (const text of [fragment, fragment.replace('matches!', 'other!')]) {
    const source = `// 😀\r\nfn f(){${text};}`, p = await run(source), nodes = walk(p.tree), macro = nodes.find(n => n.type === 'macro_invocation');
    assert.deepEqual(p.diagnostics, []); assert.equal(score(p), expected);

    const children = macro.children.filter(n => ['argument','pattern','guard'].includes(n.field));
    assert.equal(children[0].field, 'argument'); assert.equal(children[1].field, 'pattern');
    assert.equal(children.length, text.includes(' if ') || text.includes('\n                    if ') ? 3 : 2);

    assert.ok(!nodes.some(n => ['match_expression','match_arm','match_pattern'].includes(n.type)));
    for (const n of children) {
      assert.equal(p.ownerByNode.get(n), p.functions[0].id);
      assert.equal(n.startIndex, source.indexOf(slice(source,n)));
      assert.equal(n.endIndex, n.startIndex + slice(source,n).length);
      assert.equal(n.startPosition.column, n.startIndex - source.lastIndexOf('\n',n.startIndex-1) - 1);
    }
  }
});
test('M21 calls and pattern roles have their own original ranges', async () => {
  const source = `// 😀\r\nfn f(){${patternFixtures[2][0]};}`, p = await run(source), nodes = walk(p.tree);
  const calls = nodes.filter(n => n.type === 'call_expression');
  assert.deepEqual(calls.map(n => slice(source,n)), ['decode(&bytes).unwrap()', 'decode(&bytes)', 'string.len()']);
  for (const n of calls) { assert.equal(p.ownerByNode.get(n), p.functions[0].id); }
  assert.deepEqual(nodes.filter(n => ['argument','pattern','guard'].includes(n.field)).map(n => [n.field, slice(source,n)]), [
    ['argument', 'decode(&bytes).unwrap().message'], ['pattern', 'Message::SystemState {string,..}'], ['guard', 'string.len()==260'],
  ]);
});
test('pattern profile has complete coverage, ordinary expression precedence and separate contexts', async () => {
  for (const [text, expected] of [
    ['m!(load(), A { .. } if ok() && ready())', 1],
    ['m!(left && right, A { .. } if ok() && ready())', 2],
    ['m!(v,A(x))', 0],
    ['m!(load(), A { .. } | B { .. } if inner!(ok()))', 0],
    ['m!(load(), Some(A { x, .. }) | B { y, .. } if ok())', 0],
    ['m!(v, A { x: const { match y { B { .. } => 0, _ => 1 } }, .. } if ok())', 1],
    ['m!(load(), A { .. } /* pattern */ if ok() /* guard */)', 0],
  ]) { const p = await run(`fn f(){${text};}`); assert.deepEqual(p.diagnostics, [], text); assert.equal(score(p), expected, text); }
  for (const text of ['m!(value, A { .. } if)', 'm!(value, A { .. } if ready() => extra())', 'm!(value, A { .. }, extra())', 'm!(value, A { .. },,)', 'm!(value, A { .. } if ready(), extra())', 'm!(v, #[cfg(x)] A {..})', 'm!(v, #[cfg(x)] A {..} if ok())', 'm!(v, const { match x { A { .. } => 0, _ => 1 } } if ok())']) {
    const p = await run(`fn f(){${text};}`); assert.ok(p.diagnostics.length, text); assert.ok(!walk(p.tree).some(n => n.field === 'pattern'), text);
  }
});
test('pattern points in CLI and explain share original lines', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metric-pattern-'));
  try {
    await writeFile(path.join(dir, 'input.rs'), 'fn f(){\n m!(load(),\n A { .. } if\n ok() && ready());\n}');
    const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
    const invoke = (...args) => spawnSync(process.execPath, [cli, '--path', 'input.rs', ...args], {cwd:dir, encoding:'utf8'});
    const result = invoke(); assert.equal(result.status,0); assert.equal(JSON.parse(result.stdout).functions[0].metrics.cognitive_complexity,1);
    const explain = invoke('--explain'); assert.equal(explain.status,0); assert.match(explain.stdout, /ok\(\) && ready\(\).* \| +\+1 +\|/);
  } finally { await rm(dir, {recursive:true, force:true}); }
});

async function runRecord(source, score=true) {const p=await parse(source,'rust'); try{return (score?analyze:prepare)(p.tree,source,'file');} finally{p.dispose();}}
const total=p=>walk(p.tree).reduce((sum,n)=>sum+n.score.cognitive,0);
const recordFixtures = [
 // M07: src/providers/simconnect/journal.rs:283
 ['json!({ "path": path, "size_bytes": metadata.len(),\n        "modified_unix_ms": metadata.modified().ok().and_then(|at| at.duration_since(UNIX_EPOCH).ok()).map(|at| at.as_millis().to_string()),\n        "sha256": format!("{:x}", hash.finalize()) })', 0],
 // M64: src/telemetry.rs:809
 ['serde_json::json!({\n                "vs0_kt": 40.0, "redline_kt": 140.0,\n                "references": {"vr_kt": 55.0, "vg_kt": 90.0}\n            })', 0],
 // M52: src/providers/simconnect/runtime.rs:832
 ['json!({\n                        "sample_index": sample_index,\n                        "raw": { "pitch_radians": number(radians[0]),\n                            "pitch_degrees": unit_probe.as_ref().map(|p| number(p.degrees[0])),\n                            "bank_radians": number(radians[1]),\n                            "bank_degrees": unit_probe.as_ref().map(|p| number(p.degrees[1])) },\n                        "repeated_radians": unit_probe.as_ref().map(|p| json!({\n                            "pitch": number(p.repeated_radians[0]), "bank": number(p.repeated_radians[1]),\n                        })),\n                        "interval_us": last_sample.map(|at| now.saturating_duration_since(at).as_micros().to_string()),\n                    })', 0],
];
for (const [fragment, expected] of recordFixtures) test('record fixture '+fragment.slice(0,25),async()=>{
 for (const macro of [fragment,fragment.replace(/^[\w:]+!/, 'other!')]) {
  const source=`// 😀\r\nfn f(){${macro};}`, p=await runRecord(source), nodes=walk(p.tree);
  assert.deepEqual(p.diagnostics,[]); assert.equal(total(p),expected);
  const records=nodes.filter(n=>n.type==='macro_record'); assert.ok(records.length);
  for(const n of records) {assert.equal(source[n.startIndex],'{');assert.equal(source[n.endIndex-1],'}');assert.ok(Object.values(n.score).every(x=>x===0));assert.equal(p.ownerByNode.get(n),p.functions[0].id);}
  for(const n of nodes.filter(n=>n.type==='macro_record_field')) {assert.equal(n.children[0].field,'key');assert.equal(n.children[1].field,'value'); assert.ok(Object.values(n.score).every(x=>x===0));}
 }
});
test('records: expression contexts, complete consumption and negative cases',async()=>{
 for (const [text,expected] of [['m!({"k":ready && verify()})',1],['m!({"k": {}})',0],['m!({"k": f(|a,b| a+b),})',0],['m!(A(x))',0]]) {
  const p=await runRecord(`fn f(){${text};}`); assert.deepEqual(p.diagnostics,[],text);assert.equal(total(p),expected,text);
 }
 for(const text of ['m!({"ok": work(), "bad":})','m!({"ok": work(), other: value})','m!({"ok": work()} extra)','m!({"a":1} => x)', 'm!({"a": 1,,})', 'm!({"a": 1,, "b": 2})', 'm!({"a": {"b": 1,,}})', 'm!({b"a": 1})', 'm!({br#"a"#: 1})', 'm!({c"a": 1})', 'm!({cr#"a"#: 1})']) {
  const p=await runRecord(`fn f(){${text};}`);assert.ok(p.diagnostics.length,text);assert.equal(walk(p.tree).filter(n=>n.type==='macro_record').length,0,text);
 }
});
test('record keys allow ordinary and raw text strings',async()=>{
 const p=await runRecord('fn f(){m!({"a": 1, r##"b"##: work()});}');
 assert.deepEqual(p.diagnostics,[]);assert.equal(total(p),0);
});
test('record values keep separate logical and closure contexts and local scores',async()=>{
 const source='// 😀\r\nfn f(){ if outer { m!({"a": left && right, "b": || { if inner { call(); } }}); } }';
 const p=await runRecord(source), all=walk(p.tree), macro=all.find(n=>n.type==='macro_invocation');
 assert.deepEqual(p.diagnostics,[]); assert.deepEqual(macro.score,{cognitive:0});
 const op=all.find(n=>n.type==='&&');assert.deepEqual(op.score,{cognitive:1});
 assert.deepEqual(all.filter(n=>n.type==='if_expression').map(n=>n.score.cognitive),[1,3]);
 const call=all.find(n=>n.type==='call_expression');assert.deepEqual(call.score,{cognitive:0});
 for(const n of [macro,op,call]) {assert.equal(p.ownerByNode.get(n),p.functions[0].id);assert.equal(n.startPosition.column,n.startIndex-source.lastIndexOf('\n',n.startIndex-1)-1);}
});
test('record report and explain show the same unmasked points',async()=>{
 const {mkdtemp,writeFile,rm}=await import('node:fs/promises');const os=(await import('node:os')).default;const path=(await import('node:path')).default;const {spawnSync}=await import('node:child_process');const {fileURLToPath}=await import('node:url');
 const dir=await mkdtemp(path.join(os.tmpdir(),'metric-record-'));
 try {await writeFile(path.join(dir,'input.rs'),'fn f(){\n m!({"k":\n ready && verify()\n });\n}');
  const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url));const runRecord=(...args)=>spawnSync(process.execPath,[cli,'--path','input.rs',...args],{cwd:dir,encoding:'utf8'});
  const report=runRecord();assert.equal(report.status,0);const f=JSON.parse(report.stdout).functions[0];assert.equal(f.metrics.cognitive_complexity,1);assert.equal(f.error,null);
  const explain=runRecord('--explain');assert.equal(explain.status,0);assert.match(explain.stdout,/Cognitive: 1/);assert.match(explain.stdout,/ready && verify\(\).* \| +\+1 +\|/);
 } finally {await rm(dir,{recursive:true,force:true});}
});
test('long records stop at the first complete field boundary',async()=>{
 const ts=(await import('../vendor/tree-sitter/tree-sitter.js')).default;
 const source='fn f(){m!({'+Array.from({length:100},(_,i)=>`"k${i}": v`).join(',')+', "bad":});}';
 const p=await parse(source,'rust');const original=ts.Parser.prototype.parse;let calls=0;
 try {ts.Parser.prototype.parse=function(...args){calls++;return original.apply(this,args)};
  const result=prepare(p.tree,source,'file');assert.equal(result.diagnostics.length,1);assert.ok(calls<=105,`wrapper parses: ${calls}`);
 } finally {ts.Parser.prototype.parse=original;p.dispose();}
});

const sliceOf = (s,n) => s.slice(n.startIndex,n.endIndex);
test('M16 and general expression lists preserve independent contributions', async () => {
  // M16: .local/code-complexity-metrics-plan/inwentaryzacja-makr-msfs2024.json, src/providers/simconnect/native.rs:1144:25.
  for (const [args, expected] of [
    ['0; size', 0], ['a; b', 0], ['Vec::new(); b', 0],
    ['good(); func()', 0], ['first(); second(); third()', 0],
    ['first(), second(), third()', 0], ['a; ready && limit()', 1],
    ['f(a, b); g()', 0],
  ]) for (const [name,open,close] of [['vec','[',']'],['unknown','(',')'],['m','{','}']]) {
    const source = `// 😀\r\nfn f(){${name}!${open}${args}${close};}`, p = await run(source);
    assert.deepEqual(p.diagnostics, [], source); assert.equal(score(p), expected, source);
    const macro = walk(p.tree).find(n => n.type === 'macro_invocation');

    const children = macro.children.filter(n => n.field === 'argument');
    assert.equal(children.length, args.startsWith('first()') ? 3 : 2);
    for (const n of children) { assert.equal(p.ownerByNode.get(n), p.functions[0].id); assert.equal(n.startIndex, source.indexOf(sliceOf(source,n))); assert.equal(n.startPosition.column, n.startIndex - source.lastIndexOf('\n',n.startIndex-1)-1); }
  }
});
test('attribute values reject metavariables, while token arguments remain opaque', async () => {
  for (const separator of [';', ',']) for (const attribute of ['#[doc = $x]', '#[dummy = f($x)]']) for (const args of [`${attribute} f()${separator} g()`, `f()${separator} ${attribute} g()`]) {
    const fragment = `probe!(${args})`, source = `fn f(){${fragment};}`, p = await run(source);
    assert.deepEqual(p.diagnostics.map(d => [d.code, sliceOf(source,d.range)]), [['rust-unsupported-macro-arguments', fragment]], fragment);
    assert.ok(!walk(p.tree).some(n => n.field === 'argument'), fragment);
  }
  for (const separator of [';', ',']) for (const args of [`#[dummy($x)] f()${separator} g()`, `f()${separator} #[dummy($x)] g()`]) {
    const p = await run(`fn f(){probe!(${args});}`);
    assert.deepEqual(p.diagnostics, [], args);
    assert.equal(score(p), 0, args);
  }
});
test('written calls and logical operators retain their own ranges and nesting', async () => {
  const source = 'fn f(){ if outer { m![good(); ready && limit()]; } }';
  const p = await run(source), nodes = walk(p.tree), macro = nodes.find(n => n.type === 'macro_invocation');
  assert.deepEqual(p.diagnostics, []);
  assert.equal(score(p), 2);
  assert.deepEqual(macro.children.filter(n => n.field === 'argument').map(n => sliceOf(source,n)), ['good()', 'ready && limit()']);
  assert.deepEqual(nodes.filter(n => n.type === 'call_expression').map(n => sliceOf(source,n)), ['good()', 'limit()']);
  const and = nodes.find(n => n.type === '&&');
  assert.deepEqual(and.score, {cognitive: 1});
  assert.ok(!nodes.some(n => n.type === ';' && n.startIndex === source.indexOf(';')));
});
test('complete validation keeps blocks, nested token trees, contexts and rejects mixed lists', async () => {
  for (const [fragment, expected] of [
    ['m!({first(); second();})', 0],
    ['m!([0; size]; f(a,b))', 0],
    ['m!(|a, b| a + b; g())', 0],
    ['m!(a && b; c && d)', 2],
    ['m!(inner!(a; b); g())', 0],
  ]) { const p = await run(`fn f(){${fragment};}`); assert.deepEqual(p.diagnostics, [], fragment); assert.equal(score(p), expected, fragment); }
  for (const fragment of ['m!(a; => b)', 'm!(a;)', 'm!(;b)', 'm!(a;;b)', 'm!(a,b;c)', 'm!(a;b,c)', 'm!(a,;b)', 'm!(a;b,)', 'm!(v, A {..}; x)', 'm!({"x": f()}; g())']) {
    const p = await run(`fn f(){${fragment};}`); assert.ok(p.diagnostics.length, fragment); assert.equal(walk(p.tree).filter(n => n.field === 'argument').length, 0, fragment);
  }
});
test('metavariables are not expressions outside definitions or nested macro token trees', async () => {
  for (const fragment of ['m!(f(); $x)', 'm!(f(), $x)', 'm!($x)', 'm!(f($x); g())', 'm!($x + f())', 'm!({"a": f($x)})', 'm!($x, A {..})', 'm!(f(), A {..} if $x)', 'm!(v, A { x: const { $x }, .. })']) {
    const source = `fn f(){${fragment};}`, p = await run(source);
    assert.deepEqual(p.diagnostics.map(d => [d.code, sliceOf(source,d.range)]), [['rust-unsupported-macro-arguments', fragment]], fragment);
    assert.ok(!walk(p.tree).some(n => ['argument', 'pattern', 'guard'].includes(n.field)), fragment);
  }
  for (const fragment of ['m!("$x"; g())', 'm!({macro_rules! t { ($x:expr) => {$x}; } f()}; g())']) {
    const p = await run(`fn f(){${fragment};}`);
    assert.deepEqual(p.diagnostics, [], fragment);
    assert.equal(walk(p.tree).filter(n => n.field === 'argument').length, 2, fragment);
  }
  for (const fragment of ['m!(f(); inner!($x))', 'm!({"a": inner!($x)})', 'm!(f(), A {..} if inner!($x))']) {
    const source = `fn f(){${fragment};}`, p = await run(source);
    assert.deepEqual(p.diagnostics.map(d => [d.code, sliceOf(source,d.range)]), [['rust-unsupported-macro-arguments', 'inner!($x)']], fragment);
    assert.ok(walk(p.tree).some(n => n.type === 'macro_invocation' && sliceOf(source,n) === 'inner!($x)'), fragment);
  }
});
test('semicolon list Cognitive points appear on original lines in CLI explain', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metric-semicolon-'));
  try {
    await writeFile(path.join(dir, 'input.rs'), 'fn f(){\n m![good();\n ready && limit()];\n}');
    const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
    const invoke = (...args) => spawnSync(process.execPath, [cli, '--path', 'input.rs', ...args], {cwd:dir, encoding:'utf8'});
    const result = invoke(); assert.equal(result.status,0); assert.equal(JSON.parse(result.stdout).functions[0].metrics.cognitive_complexity,1);
    const explain = invoke('--explain'); assert.equal(explain.status,0); assert.match(explain.stdout, /ready && limit\(\).* \| +\+1 +\|/);
  } finally { await rm(dir, {recursive:true, force:true}); }
});

const sum = nodes => nodes.reduce((sum,n)=>sum+n.score.cognitive,0);
test('M12 and M13, changed names and original UTF-16 ranges', async()=>{
 for(const trait of ['Send','Sync']) for(const name of ['assert_not_impl','renamed']) {
  const source=`// 😀\r\nfn native_owners_cannot_cross_threads_or_be_shared(){\n        ${name}!(Connection<'static>, ${trait});\n}`;
  const p=await run(source), macro=walk(p.tree).find(n=>n.type==='macro_invocation');
  assert.deepEqual(p.diagnostics,[]); assert.equal(p.functions[0].name,'file::native_owners_cannot_cross_threads_or_be_shared');
  const roles=macro.children.filter(n=>n.field==='type');
  assert.deepEqual(roles.map(n=>source.slice(n.startIndex,n.endIndex)),["Connection<'static>",trait]);
  for(const n of roles){assert.equal(p.ownerByNode.get(n),p.functions[0].id); assert.equal(n.startPosition.row,2); assert.equal(n.startPosition.column,n.startIndex-source.lastIndexOf('\n',n.startIndex-1)-1);}
  assert.equal(sum(walk(macro)),0);
 }
});
test('generic commas, embedded expression and complete validation', async()=>{
 const source="fn f(){m!(Connection<'static>, Outer<A, Inner<B, C>>, (A, B), [T; limit()]);}", p=await run(source), macro=walk(p.tree).find(n=>n.type==='macro_invocation');
 assert.deepEqual(p.diagnostics,[]); assert.deepEqual(macro.children.filter(n=>n.field==='type').map(n=>source.slice(n.startIndex,n.endIndex)),["Connection<'static>",'Outer<A, Inner<B, C>>','(A, B)','[T; limit()]']);
 assert.equal(sum(walk(macro)),0); const call=walk(macro).find(n=>n.type==='call_expression'); assert.equal(source.slice(call.startIndex,call.endIndex),'limit()'); assert.equal(p.ownerByNode.get(call),p.functions[0].id);
 for(const s of ["m!(Connection<'static, Send)","m!(Connection<'static>, +)","m!(Connection<'static>, 42 + 3)","m!(Connection<'static>, $t)","m!(Connection<'static>, Send,, Sync)"]) {const q=await run(`fn f(){${s};}`); assert.ok(q.diagnostics.length,s);}
 const expr=await run('fn f(){m!(a < b, f());}'), m=walk(expr.tree).find(n=>n.type==='macro_invocation'); assert.deepEqual(expr.diagnostics,[]); assert.deepEqual(m.children.filter(n=>n.field==='argument').map(n=>n.type),['binary_expression','call_expression']); assert.equal(sum(walk(m)),0);
});
test('CLI explain reports expression inside type on original line',async()=>{const dir=await mkdtemp(path.join(os.tmpdir(),'macro-types-')); try {await writeFile(path.join(dir,'input.rs'),"fn f(){\n m!(Connection<'static>,\n [T; limit()]);\n}"); const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url)); const r=spawnSync(process.execPath,[cli,'--path','input.rs','--explain'],{cwd:dir,encoding:'utf8'}); assert.equal(r.status,0); assert.match(r.stdout,/\[T; limit\(\)\]\); +\| +0 +\|/);}finally{await rm(dir,{recursive:true,force:true});}});
test('whole-list probe is bounded and single types preserve trailing commas', async()=>{
 for(const suffix of ['', ',']) {
  const source=`fn f(){m!(Connection<'static>${suffix});}`, p=await run(source), macro=walk(p.tree).find(n=>n.type==='macro_invocation');
  assert.deepEqual(p.diagnostics,[]); assert.deepEqual(macro.children.filter(n=>n.field==='type').map(n=>source.slice(n.startIndex,n.endIndex)),["Connection<'static>"]);
 }
 for(const count of [100,200,400]) {
  const source=`fn f(){m!(${Array.from({length:count},()=>"Connection<'static>").join(', ')}, @);}`;
  const parsed=await parse(source,'rust'); try {
   const find=n=>n.type==='token_tree'?n:n.namedChildren.map(find).find(Boolean), token=find(parsed.tree.rootNode); let probes=0, volume=0;
   const original=ts.Parser.prototype.parse; ts.Parser.prototype.parse=function(text,...args){probes++;volume+=text.length;return original.call(this,text,...args);};
   let result; try {result=parseMacroTypes(parsed.tree.language,token,source,0,()=>true);} finally {ts.Parser.prototype.parse=original;}
   assert.equal(result,null); assert.equal(probes,1); assert.ok(volume<=source.length+100);
  } finally {parsed.dispose();}
  const valid="fn f(){m!(" + Array.from({length:count},()=> "Path").join(", ") + ", Connection<'static>);}";
  const p=await parse(valid,'rust'); try {
   const find=n=>n.type==='token_tree'?n:n.namedChildren.map(find).find(Boolean); let probes=0, volume=0;
   const original=ts.Parser.prototype.parse; ts.Parser.prototype.parse=function(text,...args){probes++;volume+=text.length;return original.call(this,text,...args);};
   let result; try {result=parseMacroTypes(p.tree.language,find(p.tree.rootNode),valid,0,()=>true);} finally {ts.Parser.prototype.parse=original;}
   assert.equal(result.length,count+1); assert.equal(probes,count+2); assert.ok(volume < valid.length * 8);
  } finally {p.dispose();}
 }
});
