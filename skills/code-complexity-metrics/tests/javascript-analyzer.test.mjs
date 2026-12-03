import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {parse} from '../scripts/parser.mjs';
import {prepare} from '../scripts/analyzers/javascript/analyze-ast.mjs';
import {analyze} from '../scripts/analyzers/javascript/analyze.mjs';
import {aggregate} from '../scripts/aggregation.mjs';

const file = 'C:/fixture.js';
async function get(source) { const p=await parse(source,'javascript'); try { return prepare(p.tree,source,file); } finally { p.dispose(); } }
function all(n) { return [n,...n.children.flatMap(all)]; }
function find(n,t) { return all(n).filter(x=>x.type===t); }
const slice=(s,n)=>s.slice(n.startIndex,n.endIndex);
const child=(n,f)=>n.children.find(c=>c.field===f);
test('step 4: independent tree, UTF-16, ordered tokens and complete ownership after disposal', async()=>{
  const s='// 😀\r\n\tfunction f(){ a && b || c ?? d; x += 1; x++; }';
  const p=await get(s), nodes=all(p.tree);
  assert.equal(p.ownerByNode.size,nodes.length); assert.equal(new Set(nodes).size,nodes.length);
  for(const n of nodes) { assert.deepEqual(n.score,{cognitive:0}); assert.ok(p.ownerByNode.has(n)); assert.ok(p.ownerByNode.get(n)===null || p.functions.some(f=>f.id===p.ownerByNode.get(n))); }
  const f=p.functions[0]; assert.equal(f.name,'f'); assert.equal(p.ownerByNode.get(f.root),f.id);
  for(const t of ['&&','||','??','+=','++']) { const n=find(p.tree,t)[0]; assert.ok(n,t); assert.equal(slice(s,n),t); assert.equal(n.isNamed,false); assert.equal(n.field,'operator'); assert.deepEqual(n.startPosition,{row:1,column:n.startIndex-s.indexOf('\n')-1}); assert.equal(n.endIndex-n.startIndex,t.length); }
  assert.equal(f.root.startIndex,8); assert.deepEqual(f.root.startPosition,{row:1,column:1}); assert.equal(slice(s,f.root),'function f(){ a && b || c ?? d; x += 1; x++; }');
});
test('step 4: computed names preserve surrounding owners even through a function',async()=>{
 for(const [s,outer] of [['function outer(){ return { [(() => key())()] (x = arg()) { body(); } }; }',true],['const o = { [(() => key())()] (x = arg()) { body(); } };',false]]) {
  const p=await get(s), method=find(p.tree,'method_definition')[0], name=child(method,'name'), params=child(method,'parameters'), body=child(method,'body');
  const env=outer?p.functions.find(f=>f.name==='outer').id:null, own=p.ownerByNode.get(method);
  assert.equal(p.ownerByNode.get(name),env); assert.equal(p.ownerByNode.get(params),own); assert.equal(p.ownerByNode.get(body),own);
  const arrow=find(name,'arrow_function')[0]; assert.equal(p.ownerByNode.get(arrow),outer?env:p.functions.find(f=>f.root===arrow).id);
  assert.equal(p.ownerByNode.get(find(name,'call_expression').find(n=>slice(s,n)==='key()')),p.ownerByNode.get(arrow));
  assert.equal(p.functions.length,outer?1:2); assert.equal(p.functions.find(f=>f.root===method)?.name,outer?undefined:'o.(anonymous@1:13)'); if(!outer) assert.equal(p.functions.find(f=>f.root===arrow).name,'o.(anonymous@1:15)');
 }
});
test('step 4: names and function boundaries',async()=>{
 const s='const handler = () => 1; const x = function named() {}; consume(function(){}); const o = { m() {}, [key()]() {} }; class C { static init(){} static { work(); } }';
 const p=await get(s); assert.deepEqual(p.functions.map(f=>f.name),['handler','named','(anonymous@1:65)','o.m','o.(anonymous@1:100)','C.init']);
 assert.equal(find(p.tree,'class_static_block').length,1); assert.equal(p.ownerByNode.get(find(p.tree,'class_static_block')[0]),null);
 assert.equal(p.diagnostics.length,0);
});
test('step 4: retain block, field, complex expression and call roles',async()=>{
 const s='function f(){make()[key()](); switch(x){case 1: {a();} default: b();} try {a()} catch(e) {b()} finally {c()} const s = `literal fake() ${real()}`;} class C { field; #private = init(); static [key()] = select ? a() : b(); static { work(); } static method(){} }';
 const p=await get(s); assert.deepEqual(p.diagnostics,[]);
 const calls=find(p.tree,'call_expression'); for(const x of ['make()','key()','make()[key()]()','real()']) assert.ok(calls.some(n=>slice(s,n)===x),x); assert.ok(!calls.some(n=>slice(s,n)==='fake()'));
 const outer=calls.find(n=>slice(s,n)==='make()[key()]()'); assert.equal(child(outer,'function').type,'subscript_expression'); assert.equal(child(child(outer,'function'),'object').type,'call_expression'); assert.equal(child(child(outer,'function'),'index').type,'call_expression');
 assert.equal(find(p.tree,'switch_case').length,1); assert.equal(find(p.tree,'switch_default').length,1); assert.equal(find(p.tree,'catch_clause').length,1); assert.equal(find(p.tree,'finally_clause').length,1);
 const fields=find(p.tree,'field_definition'); assert.equal(fields.length,3); assert.equal(child(fields[0],'property').type,'property_identifier'); assert.equal(child(fields[1],'property').type,'private_property_identifier'); assert.equal(child(fields[1],'value').type,'call_expression'); assert.equal(child(fields[2],'property').type,'computed_property_name'); assert.ok(fields[2].children.some(n=>n.type==='static')); assert.equal(child(fields[2],'value').type,'ternary_expression');
});
test('step 4: pinned supported syntax and diagnostics for unsupported or invalid syntax',async()=>{
 const s='function f({[key()]: x = init()}) { obj?.method?.(); import("x"); tag`a ${call()}`; await work(); } class C extends B { constructor(){super();} field = init(); }';
 const p=await get(s); assert.deepEqual(p.diagnostics,[]); for(const type of ['optional_chain','import','super','template_substitution','await_expression','computed_property_name','assignment_pattern','field_definition']) assert.ok(find(p.tree,type).length,type);
 const yielding=await get('function* f(){ yield value; }'); assert.deepEqual(yielding.diagnostics,[]);
 const bad=await get('function f(){ return <Widget value={call()}/>; } function good(){}');
 const diagnostic=bad.diagnostics.find(d=>d.category==='unsupported' && d.owner===bad.functions[0].id);
 assert.ok(diagnostic?.range);
 assert.equal(diagnostic.affectsFunctionDiscovery,false);
 assert.deepEqual(diagnostic.affectedMetrics,['cognitive','halstead']);
 assert.equal(bad.functions[1].name,'good');
 const invalid=await get('function f(){ let x = ; } function good(){}'); assert.ok(invalid.diagnostics.some(d=>d.category==='parse' && d.affectsFunctionDiscovery && d.range));
});
test('step 4: presentation retains comment and multiline template after disposal',async()=>{
 const s='function f(){\r\n  const x = `literal // no comment\r\n ${real()}`; // actual\r\n}'; const p=await get(s);
 assert.deepEqual(p.presentation.comments.map(r=>s.slice(r.startIndex,r.endIndex)),['// actual']);
 assert.ok(p.presentation.unsafeCommentRanges.some(r=>s.slice(r.startIndex,r.endIndex)==='`literal // no comment\r\n ${real()}`'));
 assert.equal(p.presentation.lineAnnotations[1].endIndex,null); assert.equal(p.presentation.lineAnnotations[2].endIndex,s.indexOf('\r\n}',s.indexOf('real')));
});

async function prepareSource(s){const p=await parse(s,'javascript');try{return prepare(p.tree,s,'C:/f.js')}finally{p.dispose()}}
const allNodes=n=>[n,...n.children.flatMap(allNodes)];
const of=(n,t)=>allNodes(n).filter(x=>x.type===t);
const field=(n,f)=>n.children.find(x=>x.field===f);
const txt=(s,n)=>s.slice(n.startIndex,n.endIndex);
test('R04-01 JavaScript line terminators retain source offsets and rows',async()=>{
 const s='function f(){\rwork();\u2028again();\u2029last();\r\n}'; const p=await prepareSource(s), calls=of(p.tree,'call_expression');
 assert.deepEqual(calls.map(n=>[n.startIndex,n.endIndex,n.startPosition,n.endPosition,txt(s,n)]),[[14,20,{row:1,column:0},{row:1,column:6},'work()'],[22,29,{row:2,column:0},{row:2,column:7},'again()'],[31,37,{row:3,column:0},{row:3,column:6},'last()']]);
 assert.deepEqual(p.presentation.lineAnnotations.map(x=>x.endIndex),[13,21,30,38,41]);
});
test('R04-02 errors affect each recovered owner and preserve independent function',async()=>{
 const s='(a=()=>x(),b=()=>y()};\nfunction good(){}', p=await prepareSource(s), [a,b,good]=p.functions;
 const ds=p.diagnostics.filter(d=>d.category==='parse');
 assert.deepEqual(new Set(ds.filter(d=>d.owner!==null).map(d=>d.owner)),new Set([a.id,b.id]));
 assert.ok(ds.some(d=>d.owner===null&&d.affectsFunctionDiscovery)); assert.ok(!ds.some(d=>d.owner===good.id));
 for(const d of ds){assert.deepEqual(d.affectedMetrics,['cognitive','halstead']);assert.equal(d.range.startIndex,0);assert.equal(d.range.endIndex,21)}
 const q=await prepareSource('function f(){ const x = ; work(); } function good(){}'); assert.ok(q.diagnostics.some(d=>d.owner===q.functions[0].id)); assert.ok(!q.diagnostics.some(d=>d.owner===q.functions[1].id)); assert.equal(of(q.tree,'call_expression').length,1);
});
test('R04-03 using declarations retain binding and initializer roles',async()=>{
 const s='function f(){using x=make(); await using a=one(), b=two(); for(using z of xs) use(z);}'; const p=await prepareSource(s); assert.deepEqual(p.diagnostics,[]);
 const decls=of(p.tree,'using_declaration'); assert.equal(decls.length,2); const vars=decls.flatMap(d=>of(d,'variable_declarator')); assert.deepEqual(vars.map(v=>txt(s,field(v,'name'))),['x','a','b']); assert.deepEqual(vars.map(v=>field(v,'value').type),['call_expression','call_expression','call_expression']); assert.ok(decls[1].children.some(n=>n.type==='await'));
 const loop=of(p.tree,'for_in_statement')[0]; assert.equal(txt(s,field(loop,'kind')),'using'); assert.equal(txt(s,field(loop,'left')),'z'); assert.equal(field(loop,'body').type,'expression_statement');
});
test('R04-04 delegated syntax is classified without tainting discovery',async()=>{
 for(const s of ['function* f(){yield work();} function good(){}','function f(o){with(o) work();} function good(){}','function f(){debugger;} function good(){}','function* f(){yield (() => work());} function good(){}']){
 const p=await prepareSource(s), d=p.diagnostics.filter(x=>x.category==='unsupported'); assert.equal(d.length,0); assert.equal(p.functions.length,2); assert.ok(!d.some(x=>x.owner===p.functions[1].id)); if(s.includes('=>')) assert.equal(p.ownerByNode.get(of(p.tree,'arrow_function')[0]),p.functions[0].id);
 }
});
test('R04-05 method decorators stay in the surrounding context',async()=>{
 for(const [s,nested] of [['class C { @dec(() => 1) m(){} }',false],['function outer(){class C { @dec(() => 1) m(){} }}',true]]){
 const p=await prepareSource(s), method=of(p.tree,'method_definition')[0], deco=field(method,'decorator'), arrow=of(deco,'arrow_function')[0], call=of(deco,'call_expression')[0]; const env=nested?p.functions[0].id:null;
 assert.equal(p.ownerByNode.get(deco),env); assert.equal(p.ownerByNode.get(call),env); assert.equal(p.ownerByNode.get(arrow),nested?env:p.functions.find(f=>f.root===arrow).id); assert.equal(p.ownerByNode.get(field(method,'body')),p.ownerByNode.get(method)); assert.equal(p.functions.length,nested?1:2);
 assert.ok(p.diagnostics.some(d=>d.code==='javascript-unsupported-syntax'&&d.range.startIndex===s.indexOf('@')&&d.owner===env));
 }
});
test('R04-06 JSX text prevents annotation within text after disposal',async()=>{
 const s='function f(){\nreturn <div>{work()} text\n</div>;}'; const p=await prepareSource(s), n=of(p.tree,'jsx_text')[0]; assert.equal(txt(s,n),' text\n'); assert.equal(p.presentation.lineAnnotations[1].endIndex,null); assert.ok(p.presentation.unsafeCommentRanges.some(r=>r.startIndex===n.startIndex&&r.endIndex===n.endIndex)); assert.equal(p.ownerByNode.get(n),p.functions[0].id);
});
test('R04-T1 switch, exception and static block roles survive prepare',async()=>{
 const p=await prepareSource('function f(){switch(x){case 1:{a();}{b();} default:{c();}} try {a()} catch(e) {b()} finally {c()} class C {static { { work(); } } static m(){} }}');
 const c=of(p.tree,'switch_case')[0], d=of(p.tree,'switch_default')[0]; assert.deepEqual(c.children.filter(x=>x.type==='statement_block').map(x=>x.field),['body','body']); assert.equal(d.children.find(x=>x.type==='statement_block').field,'body');
 const t=of(p.tree,'try_statement')[0]; assert.equal(field(t,'body').type,'statement_block'); assert.equal(field(field(t,'handler'),'body').type,'statement_block'); assert.equal(field(field(t,'finalizer'),'body').type,'statement_block'); const st=of(p.tree,'class_static_block')[0]; assert.equal(field(st,'body').type,'statement_block'); assert.equal(of(field(st,'body'),'statement_block')[1].field,null); assert.equal(field(of(p.tree,'method_definition')[0],'body').type,'statement_block');
});
test('R04-T1 operator tokens retain direct-parent order and both positions',async()=>{
 const s='// 😀\r\n\tfunction f(){ x && y; x || y; x ?? y; x = y; x &&= y; ++x; x--; }',p=await prepareSource(s), tokens=allNodes(p.tree).filter(n=>['&&','||','??','=','&&=','++','--'].includes(n.type));
 assert.deepEqual(tokens.map(n=>txt(s,n)),['&&','||','??','=','&&=','++','--']);
 for(const n of tokens){assert.equal(n.startPosition.row,1); assert.equal(n.endPosition.row,1); assert.equal(n.startPosition.column,n.startIndex-7); assert.equal(n.endPosition.column,n.endIndex-7); const parent=allNodes(p.tree).find(x=>x.children.includes(n)); assert.ok(parent); assert.equal(parent.children.indexOf(n),n.type==='++'?0:1); assert.equal(n.isNamed,false); assert.equal(n.field,n.type==='='?null:'operator');}
});
for (const [label, first, newline] of [['LF','\n','\n'],['CRLF','\r\n','\r\n'],['mixed LF/CRLF','\n','\r\n']]) {
 test(`R04-06a ${label} JSX element protects line boundaries without text node`,async()=>{
  const s=`function f(){${first}return <div>{work()}${newline}</div>;}`;
  const p=await prepareSource(s), element=of(p.tree,'jsx_element')[0], call=of(element,'call_expression')[0], owner=p.functions[0].id;
  assert.equal(txt(s,element),`<div>{work()}${newline}</div>`); assert.equal(txt(s,call),'work()');
  assert.equal(p.ownerByNode.get(element),owner); assert.equal(p.ownerByNode.get(call),owner);
  assert.deepEqual(call.startPosition,{row:1,column:13}); assert.deepEqual(call.endPosition,{row:1,column:19});
  assert.equal(p.presentation.lineAnnotations[1].endIndex,null);
  assert.equal(p.presentation.lineAnnotations[2].endIndex,s.length);
  assert.ok(p.presentation.unsafeCommentRanges.some(r=>r.startIndex===element.startIndex && r.endIndex===element.endIndex));
  assert.ok(p.diagnostics.some(d=>d.category==='unsupported'&&d.owner===owner));
 });
}
test('R04-06a multiline self-closing JSX protects syntax and retains children',async()=>{
 const s='function f(){return <Widget\n value={work()}\n/>;}'; const p=await prepareSource(s), element=of(p.tree,'jsx_self_closing_element')[0], call=of(element,'call_expression')[0];
 assert.equal(txt(s,element),'<Widget\n value={work()}\n/>'); assert.equal(txt(s,call),'work()'); assert.equal(p.ownerByNode.get(call),p.functions[0].id);
 assert.equal(p.presentation.lineAnnotations[0].endIndex,null); assert.equal(p.presentation.lineAnnotations[1].endIndex,null);
});

const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
const walk = node => [node, ...node.children.flatMap(walk)];
// ANON stands for the anonymous name at the fragment's start, e.g. C.(anonymous@1:21).
const cases = [
  ['instance', 'class C { handler = () => work(); }', 'C.handler', '() => work()'],
  ['static', 'class C { static handler = () => work(); }', 'C.handler', '() => work()'],
  ['private', 'class C { #handler = () => work(); }', 'C.#handler', '() => work()'],
  ['private-static', 'class C { static #handler = () => work(); }', 'C.#handler', '() => work()'],
  ['number', 'class C { 123 = () => work(); }', 'C.123', '() => work()'],
  ['string', 'class C { "handler" = () => work(); }', 'C.handler', '() => work()'],
  ['computed', 'class C { [key()] = () => work(); }', 'C.ANON', '() => work()'],
  ['named', 'class C { handler = function named(){work();}; }', 'C.named', 'function named(){work();}'],
  ['anonymous-function', 'class C { handler = function(){work();}; }', 'C.handler', 'function(){work();}'],
  ['generator', 'class C { using = function*(){work();}; }', 'C.using', 'function*(){work();}'],
  ['indirect', 'class C { handler = wrap(() => work()); }', 'C.ANON', '() => work()'],
  ['object', 'const obj = { handler: () => work() };', 'obj.handler', '() => work()'],
  ['method', 'class C { handler(){work();} }', 'C.handler', 'handler(){work();}'],
];
for (const [label, source, nameTemplate, fragment] of cases) {
  test(`R19 field names ${label}: prepare, owner, scores and CLI filter`, async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'metrics19-name-'));
    try {
      const file = path.join(dir, 'input.js');
      writeFileSync(file, source);
      const parsed = await parse(source, 'javascript');
      let prepared, analysis;
      try {
        assert.equal(parsed.tree.rootNode.hasError, false);
        prepared = prepare(parsed.tree, source, file);
        analysis = analyze(parsed.tree, source, file);
      } finally {
        parsed.dispose();
      }
      assert.deepEqual(prepared.diagnostics, []);
      assert.equal(prepared.functions.length, 1);
      const fn = prepared.functions[0];
      const start = source.indexOf(fragment), end = start + fragment.length;
      const expectedName = nameTemplate.replace('ANON', `(anonymous@1:${start + 1})`);
      const id = JSON.stringify([file, 0]);
      assert.equal(fn.name, expectedName);
      assert.equal(fn.id, id);
      assert.equal(fn.root.startIndex, start);
      assert.equal(fn.root.endIndex, end);
      assert.deepEqual(fn.root.startPosition, {row: 0, column: start});
      assert.deepEqual(fn.root.endPosition, {row: 0, column: end});
      const nodes = walk(prepared.tree);
      assert.ok(nodes.every(node => Object.values(node.score).every(value => value === 0)));
      assert.equal(prepared.ownerByNode.get(fn.root), id);

      const scored = analysis.functions[0];
      assert.equal(scored.name, expectedName);
      assert.equal(scored.id, id);
      assert.deepEqual(scored.root.score, {cognitive: 0});
      const call = walk(scored.root).find(node => node.type === 'call_expression');
      assert.equal(analysis.ownerByNode.get(call), id);
      assert.deepEqual(call.score, {cognitive: 0});
      const result = aggregate([{fileId: file, source: {fileId: file, source}, analysis, diagnostics: []}]);
      assert.deepEqual(result.diagnostics, []);
      assert.deepEqual(result.functions[0].metrics, {cognitive: 0});
      assert.equal(result.functions[0].byRow.has(1), false);

      const run = (...args) => spawnSync(process.execPath, [cli, '--path', file, ...args], {cwd: dir, encoding: 'utf8'});
      const json = run(), selected = run('--filter', expectedName), explain = run('--explain');
      for (const output of [json, selected, explain]) {
        assert.equal(output.status, 0, output.stderr);
        assert.equal(output.stderr, '');
      }
      const report = JSON.parse(json.stdout), filtered = JSON.parse(selected.stdout);
      assert.equal(report.functions.length, 1);
      assert.deepEqual(Object.keys(report.functions[0]), ['name', 'location', 'end_line', 'metrics', 'halstead_counts', 'error']);
      assert.equal(report.functions[0].location, `input.js:1:${start + 1}`);
      assert.equal(report.functions[0].name, expectedName);
      assert.equal(report.functions[0].metrics.cognitive_complexity, 0);
      assert.equal(filtered.functions.length, 1);
      assert.equal(filtered.functions[0].location, `input.js:1:${start + 1}`);
      assert.ok(explain.stdout.includes(fragment));
      assert.match(explain.stdout, /Cognitive: 0/);
    } finally {
      rmSync(dir, {recursive: true, force: true});
    }
  });
}
test('R19 field in outer keeps a single owner and original local scores', async () => {
  const source = 'function outer() {\n  class C { handler = () => work(); }\n}';
  const file = 'C:/outer.js';
  const parsed = await parse(source, 'javascript');
  let analysis;
  try {
    analysis = analyze(parsed.tree, source, file);
  } finally {
    parsed.dispose();
  }
  assert.deepEqual(analysis.diagnostics, []);
  assert.equal(analysis.functions.length, 1);
  const fn = analysis.functions[0], id = JSON.stringify([file, 0]);
  assert.equal(fn.name, 'outer');
  assert.equal(fn.id, id);
  const nodes = walk(analysis.tree);
  const field = nodes.find(node => node.type === 'field_definition');
  const arrow = nodes.find(node => node.type === 'arrow_function');
  const call = nodes.find(node => node.type === 'call_expression');
  for (const node of [field, arrow, call]) {
    assert.equal(analysis.ownerByNode.get(node), id);
    assert.equal(node.startPosition.row, 1);
  }
  assert.deepEqual(field.score, {cognitive: 0});
  assert.deepEqual(arrow.score, {cognitive: 0});
  assert.deepEqual(call.score, {cognitive: 0});
  const result = aggregate([{fileId: file, source: {fileId: file, source}, analysis, diagnostics: []}]);
  assert.deepEqual(result.functions[0].metrics, {cognitive: 0});
  assert.equal(result.functions[0].byRow.has(2), false);

  const dir = mkdtempSync(path.join(tmpdir(), 'metrics19-nested-'));
  try {
    const inputFile = path.join(dir, 'input.js');
    writeFileSync(inputFile, source);
    const run = (...args) => spawnSync(process.execPath, [cli, '--path', inputFile, ...args], {cwd: dir, encoding: 'utf8'});
    const all = run(), filtered = run('--filter', 'handler'), explain = run('--explain');
    for (const output of [all, filtered, explain]) {
      assert.equal(output.status, 0, output.stderr);
      assert.equal(output.stderr, '');
    }
    const report = JSON.parse(all.stdout);
    assert.deepEqual(report.functions.map(fn => fn.name), ['outer']);
    assert.equal(report.functions[0].metrics.cognitive_complexity,0);
    assert.equal(JSON.parse(filtered.stdout).functions.length, 0);
    assert.match(explain.stdout, /class C \{ handler = \(\) => work\(\); \} +\| +0 +\|/);
  } finally {
    rmSync(dir, {recursive: true, force: true});
  }
});
