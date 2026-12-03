import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from '../scripts/parser.mjs';
import {analyze} from '../scripts/analyzers/javascript/analyze.mjs';
import {prepare} from '../scripts/analyzers/javascript/analyze-ast.mjs';
import {cognitive} from '../scripts/analyzers/javascript/cognitive.mjs';
import {analyze as rust} from '../scripts/analyzers/rust/analyze.mjs';

const walk=n=>[n,...n.children.flatMap(walk)];
// try/finally and optional/nullish add zero; ternary uses the enclosing depth.
const cognitiveCases=[
 ['try-finally','function f(){try {if(a){}} finally {if(b){}}}',2,[['try_statement',[0]],['finally_clause',[0]],['if_statement',[1,1]]]],
 ['optional','function f(){return a?.b;}',0,[['optional_chain',[0]]]],
 ['nullish','function f(){return (a && b) ?? (c && d);}',2,[['??',[0]],['&&',[1,1]]]],
 ['header','function f(){if(a?b:c){}}',2,[['if_statement',[1]],['ternary_expression',[1]]]],
 ['body','function f(){if(a){use(b?c:a);}}',3,[['if_statement',[1]],['ternary_expression',[2]],['call_expression',[0]]]]
];
for(const [id,source,expected,checks] of cognitiveCases) test(`J08-cognitive-${id}`,async()=>{
 const q=await parse(source,'javascript');try {
  assert.equal(q.tree.rootNode.hasError,false);const p=analyze(q.tree,source,'js');
  assert.equal(p.functions.length,1);assert.deepEqual(p.diagnostics,[]);
  const owner=p.functions[0].id,nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner);
  for(const [type,values] of checks) assert.deepEqual(nodes.filter(n=>n.type===type).map(n=>n.score.cognitive),values,type);
  assert.equal(nodes.reduce((sum,n)=>sum+n.score.cognitive,0),expected);
 }finally{q.dispose()}
});

const decisionCases=[
 ['nullish','function f(){return a ?? b;}',0,'??',[0]],
 ['optional','function f(){return a?.b;}',0,'optional_chain',[0]],
 ['and-assign','function f(){a &&= b;}',0,'augmented_assignment_expression',[0]],
 ['or-assign','function f(){a ||= b;}',0,'augmented_assignment_expression',[0]],
 ['nullish-assign','function f(){a ??= b;}',0,'augmented_assignment_expression',[0]],
 ['switch','function f(){switch(x){case 1:break;case 2:break;default:break;}}',1,'branch',[0,0,0]]
];
for(const [id,source,expected,type,local] of decisionCases) test(`J08-decision-${id}`,async()=>{
 const q=await parse(source,'javascript');
 try {
  assert.equal(q.tree.rootNode.hasError,false);const p=analyze(q.tree,source,'js');
  assert.equal(p.functions.length,1);assert.deepEqual(p.diagnostics,[]);
  const owner=p.functions[0].id,nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner);
  const selected=nodes.filter(n=>type==='branch'?['switch_case','switch_default'].includes(n.type):n.type===type);
  assert.deepEqual(selected.map(n=>n.score.cognitive),local);
  assert.equal(p.functions[0].root.score.cognitive,0);
  assert.equal(nodes.reduce((sum,n)=>sum+n.score.cognitive,0),expected);
 } finally {q.dispose()}
});

test('J08-with-restores-cognitive-context',async()=>{
 const source='function f(){if(a){with(load()){if(b){work();}} if(c){}} if(d){}}';const parser=await parse(source,'javascript');
 try{
  assert.equal(parser.tree.rootNode.hasError,false);const p=analyze(parser.tree,source,'js');assert.equal(p.functions.length,1);assert.deepEqual(p.diagnostics,[]);
  const owner=p.functions[0].id,nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner),ifs=nodes.filter(n=>n.type==='if_statement'),withNode=nodes.find(n=>n.type==='with_statement');
  assert.deepEqual(ifs.map(n=>n.score.cognitive),[1,2,2,1]);assert.deepEqual(withNode.score,{cognitive:0});
  assert.equal(withNode.children.find(n=>n.field==='body').type,'statement_block');
  assert.equal(nodes.reduce((sum,n)=>sum+n.score.cognitive,0),6);
 }finally{parser.dispose()}
});
test('J08-with-header-retains-cognitive-depth',async()=>{
 const source='function f(){if(top){with(flag?a():b()){if(inner) work();} if(sibling) done();}}';
 const parser=await parse(source,'javascript');
 try {
  assert.equal(parser.tree.rootNode.hasError,false);
  const p=analyze(parser.tree,source,'js');
  assert.equal(p.functions.length,1);
  assert.deepEqual(p.diagnostics,[]);
  const owner=p.functions[0].id;
  const nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner);
  const ifs=nodes.filter(n=>n.type==='if_statement');
  const withNode=nodes.find(n=>n.type==='with_statement');
  const ternary=nodes.find(n=>n.type==='ternary_expression');
  assert.deepEqual(ifs.map(n=>n.score),[
   {cognitive:1},
   {cognitive:2},
   {cognitive:2},
  ]);
  assert.deepEqual(withNode.score,{cognitive:0});
  assert.deepEqual(ternary.score,{cognitive:2});
  assert.equal(nodes.reduce((sum,n)=>sum+n.score.cognitive,0),7);
 }finally{parser.dispose()}
});

// Wrapper and field are separate expression contexts. An initializer's '=' is not an assignment.
const fieldCases=[
 ['public-empty','a;',0,0],
 ['private-empty','#a;',0,0],
 ['static-public-empty','static a;',0,0],
 ['static-private-empty','static #a;',0,0],
 ['call','a=load();',0,1],
 ['selection','a=c?one():two();',1,2],
 ['function','a=()=>{work();};',0,1]
];
for(const [id,field,expected,calls] of fieldCases) test(`F08-${id}`,async()=>{
 const source=`function f(){(class {${field}});}`,parser=await parse(source,'javascript');
 try {
  assert.equal(parser.tree.rootNode.hasError,false);const p=analyze(parser.tree,source,'field');
  assert.equal(p.functions.length,1);assert.deepEqual(p.diagnostics,[]);
  const owner=p.functions[0].id,nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner);
  const fields=nodes.filter(n=>n.type==='field_definition');assert.equal(fields.length,1);
  assert.deepEqual(fields[0].score,{cognitive:0});
  const wrapper=nodes.find(n=>n.type==='expression_statement');assert.ok(wrapper);
  const cs=nodes.filter(n=>n.type==='call_expression');assert.equal(cs.length,calls);
  assert.ok(cs.every(n=>n.score.cognitive===0));
  if(id==='selection') {
   const choice=nodes.find(n=>n.type==='ternary_expression');
   assert.deepEqual(choice.score,{cognitive:1});
   assert.equal(cs.length,2);
  }
  if(id==='function') assert.equal(nodes.filter(n=>n.type==='arrow_function').length,1);
  assert.ok(nodes.filter(n=>['=',';'].includes(n.type)).every(n=>n.score.cognitive===0));
  assert.equal(nodes.reduce((sum,n)=>sum+n.score.cognitive,0),expected);
 } finally {parser.dispose()}
});

const all=n=>[n,...n.children.flatMap(all)];
async function get(s,fn=analyze){const p=await parse(s,'javascript');try{return fn(p.tree,s,'C:/fixture.js')}finally{p.dispose()}}
const total=p=>all(p.tree).filter(n=>p.ownerByNode.get(n)===p.functions[0].id).reduce((sum,n)=>sum+n.score.cognitive,0);
test('step 5 basic and recursive totals',async()=>{
 for(const [s,want] of [
 ['function f(){}',0],['function f(){a(b());}',0],['function f(){return a(b());}',0],['function f(){let x=new Foo(load());}',0],['function f(){const x=b?first():second();}',1],['function f(){if(a){if(b){}}}',3],['function f(){make()[key()]();}',0],['function f(){try {prepare()} finally {cleanup()}}',0],['function f(){switch(x){case 1: {a()} {b()} break;}}',1],['function f(){(class {static {work()}});}',0],['function f(){(class {x=load();});}',0],['function f(x = a ? b : c){}',1],['function f(){for(const x of xs) consume(x);}',1],['function f(){a && f(b || c) && d;}',2],['function f(){if(a){const x=()=>{if(b){if(c){}}};} if(d){}}',9]
 ]) assert.equal(total(await get(s)),want,s);
});
test('Cognitive scoring preserves prepared nodes, owners and diagnostics',async()=>{
 const source='function f(){if(a){if(b){}}} function* g(){yield x;}';
 const prepared=await get(source,prepare), nodes=all(prepared.tree), owners=[...prepared.ownerByNode];
 const shape=JSON.stringify(prepared.tree,(key,value)=>key==='score'?undefined:value);
 assert.equal(total(prepared),0);
 cognitive(prepared);
 assert.equal(total(prepared),3);
 assert.equal(JSON.stringify(prepared.tree,(key,value)=>key==='score'?undefined:value),shape);
 assert.ok(all(prepared.tree).every((node,i)=>node===nodes[i]));
 assert.deepEqual([...prepared.ownerByNode],owners);
 assert.deepEqual(prepared.diagnostics,[]);
 const fresh=await get(source);
 assert.deepEqual(all(fresh.tree).map(node=>node.score),nodes.map(node=>node.score));
 assert.deepEqual(fresh.diagnostics,prepared.diagnostics);
});
test('decisions, boundaries, and zero parents retain scored children',async()=>{
 for(const [s,want] of [
 ['function f(){if(a){}else if(b){}else{}}',3],
 ['function f(){for(;;){} for(x in y){} for(x of y){} while(x){} do{}while(x);}',5],
 ['function f(){switch(x){case 1: case 2: default:}}',1],
 ['function f(){try {if(a){}} catch(e){if(b){}} finally {if(c){}}}',5],
 ['function f(){return a?.b ?? (c && d);}',1],
 ['function f(){x &&= a ? b() : c();}',1],
 ['function f(){x++; ++x; x--; --x;}',0],
 ['function f(){const {a,b}=load(); let x=1,y=2;}',0],
 ['function f(){const a=()=>42;const b=()=>calculate();}',0],
 ['function f(){const a=()=>x ? 1 : y ? 2 : 3;}',5],
 ['function f(){(a && b) == (c && d);}',2],
 ['function f(){(a && b) || (c && d);}',3],
 ['function f(){a && !(b && c);}',2],
 ['function f(){1 + call(); (()=>{call();});}',0],
 ['function f(){return { [key()] (x = a ? b : c) { if(d){} } };}',4],
 ]) assert.equal(total(await get(s)),want,s);
});
test('delegated suspension, environment and debugging operations preserve descendants',async()=>{
 const s='function* f(){yield work(); with(load()){consume();} debugger;} function ok(){done();}';
 const p=await get(s), nodes=all(p.tree), byType=t=>nodes.filter(n=>n.type===t);
 assert.deepEqual(p.diagnostics,[]);
 assert.equal(p.functions.length,2);
 assert.equal(byType('call_expression').length,4);
 for(const type of ['yield_expression','with_statement','debugger_statement']) {
  assert.equal(byType(type).length,1);
  assert.equal(p.ownerByNode.get(byType(type)[0]),p.functions[0].id);
 }
 assert.equal(byType('with_statement')[0].children.find(n=>n.field==='body').type,'statement_block');
 assert.ok(!p.diagnostics.some(d=>d.owner===p.functions[1].id));
});
test('delegated operations retain owner and original rows',async()=>{
 const s=`function* f(){
 const x = yield work();
 yield* other();
 with(load()) {
  { consume(); }
 }
 debugger;
 if(a){debugger;}
}`;
 const p=await get(s), nodes=all(p.tree), pick=t=>nodes.filter(n=>n.type===t);
 assert.deepEqual(p.diagnostics,[]); assert.equal(total(p),1);
 for(const [type,rows] of [['yield_expression',[1,2]],['with_statement',[3]],['debugger_statement',[6,7]]]) {
  assert.deepEqual(pick(type).map(n=>n.startPosition.row),rows);
  for(const n of pick(type)){assert.deepEqual(n.score,{cognitive:0});assert.equal(p.ownerByNode.get(n),p.functions[0].id);}
 }
 const withBody=pick('with_statement')[0].children.find(n=>n.field==='body');
 assert.ok(withBody.children.some(n=>n.type==='statement_block'));
 assert.equal(pick('call_expression').length,4);
 for(const n of pick('call_expression')) assert.equal(p.ownerByNode.get(n),p.functions[0].id);
});
test('yield nesting, wrapper and independent diagnostics',async()=>{
 for(const [s,w] of [['function* f(){yield;}',0],['function* f(){yield (()=>work());}',0],['function* f(){if(a){yield (b?c():d());} if(e) work();}',4],['function* f(){use(a && (yield (b && c)) && d, p || q);}',3]]) assert.equal(total(await get(s)),w,s);
 const p=await get('function bad(){return <X/>;} function good(){debugger;}');assert.ok(p.diagnostics.some(d=>d.owner===p.functions[0].id));assert.ok(!p.diagnostics.some(d=>d.owner===p.functions[1].id));
});
test('field declarators, initializer boundaries, and computed method owners',async()=>{
 const s='function outer(){(class { a; #b=load(); static c=x?one():two(); static {work()} [key()] (x=arg()) {if(x){}} });}';const p=await get(s), n=all(p.tree), owner=p.functions[0].id;
 for(const field of n.filter(x=>x.type==='field_definition')) {assert.equal(p.ownerByNode.get(field),owner);}
 const method=n.find(x=>x.type==='method_definition'), name=method.children.find(x=>x.field==='name');assert.equal(p.ownerByNode.get(name),owner);
 assert.equal(method.children.find(x=>x.field==='body').children.find(x=>x.type==='if_statement').score.cognitive,2);
 assert.ok(n.some(x=>x.type==='class_static_block'));assert.deepEqual(p.diagnostics,[]);
 const isolated=await get('function f(){(class {a=load();});}');const nodes=all(isolated.tree);assert.ok(nodes.some(x=>x.type==='expression_statement'));assert.equal(total(isolated),0);
});
test('operators and multiline calls retain local explain positions',async()=>{
 const s=`function f(){
  a && b || c && d;
  client
    .first()
    .second()
    .third();
}`;const p=await get(s),nodes=all(p.tree),ops=nodes.filter(n=>['&&','||'].includes(n.type));
 assert.deepEqual(ops.map(n=>n.score.cognitive),[1,1,1]);
 const calls=nodes.filter(n=>n.type==='call_expression');assert.equal(calls.length,3);for(const c of calls){assert.equal(c.startPosition.row,2);assert.equal(p.ownerByNode.get(c),p.functions[0].id);}

});

async function analyzeSource(s,lang='javascript',fn=lang==='rust'?rust:analyze){const q=await parse(s,lang);try{return fn(q.tree,s,'C:/fixture.'+(lang==='rust'?'rs':'js'))}finally{q.dispose()}}
const nodes=(p,t)=>all(p.tree).filter(n=>n.type===t);
test('R05-01 comments and grouping preserve Cognitive',async()=>{
 for(const [s,lang,w] of [['const f=()=>(/* note */ value);','javascript',0],['function f(){const x=p ? (/* note */ foo()) : bar;}','javascript',1],['fn f(){(/* note */ yield work())}','rust',0]]){const p=await analyzeSource(s,lang);assert.equal(total(p),w);for(const n of all(p.tree).filter(n=>['comment','block_comment','parenthesized_expression'].includes(n.type)))assert.equal(n.score.cognitive,0);}
});
test('R05-02 outer closures exclude surrounding module decisions',async()=>{
 for(const s of ['const x=p?(()=>work()):other;','const x=p?()=>work():other;']) {const p=await analyzeSource(s),arrow=p.functions[0].root;assert.equal(total(p),0);assert.equal(p.ownerByNode.get(arrow),p.functions[0].id);assert.equal(p.ownerByNode.get(nodes(p,'variable_declarator')[0]),null);assert.equal(p.ownerByNode.get(nodes(p,'call_expression')[0]),p.functions[0].id);}
 const p=await analyzeSource('function f(){return p ? (()=>work()) : other;}');assert.equal(p.ownerByNode.get(nodes(p,'arrow_function')[0]),p.functions[0].id);assert.equal(total(p),1);
});
test('R05-03 and 04 binding location and using declarations',async()=>{
 for(const kind of ['const','let','var','using','await using']) {const p=await analyzeSource(`async function f(){for (${kind}\n{x} of xs) work();}`),loop=nodes(p,'for_in_statement')[0],left=loop.children.find(c=>c.field==='left');assert.equal(total(p),1,kind);assert.equal(loop.score.cognitive,1);assert.equal(left.score.cognitive,0);assert.equal(left.startPosition.row,1);assert.equal(p.ownerByNode.get(left),p.functions[0].id);}
 const p=await analyzeSource('function f(){using x=work(); await using a=one(),b=two(); for(x of xs) work();}');assert.equal(nodes(p,'variable_declarator').length,3);for(const n of nodes(p,'variable_declarator')) assert.equal(p.ownerByNode.get(n),p.functions[0].id);assert.equal(nodes(p,'for_in_statement')[0].children.find(c=>c.field==='left').score.cognitive,0);assert.equal(total(p),1);
});
test('5.4 preserves immutable shape, owners and diagnostics during Cognitive scoring',async()=>{
 const p=await analyzeSource('function bad(){return <X>{known()}</X>;} function good(){debugger;}', 'javascript',prepare);
 const list=all(p.tree);
 const shape=()=>JSON.stringify(p.tree,(key,value)=>key==='score'?undefined:value);
 const before=shape();
 const owners=[...p.ownerByNode];
 const diagnostics=structuredClone(p.diagnostics);
 cognitive(p);
 assert.equal(shape(),before);
 const actualNodes=all(p.tree);
 assert.equal(actualNodes.length,list.length);
 actualNodes.forEach((node,i)=>assert.strictEqual(node,list[i]));
 assert.equal(p.ownerByNode.size,list.length);
 assert.equal(p.ownerByNode.get(p.tree),null);
 for(const [node,owner] of owners) assert.equal(p.ownerByNode.get(node),owner);
 assert.deepEqual(p.diagnostics,diagnostics);
 const id=p.functions[0].id;
 assert.deepEqual(
  p.diagnostics.map(d=>[d.range.startIndex,d.range.endIndex,d.owner,d.affectedMetrics,d.affectsFunctionDiscovery]),
  [[22,38,id,['cognitive','halstead'],false],[22,25,id,['cognitive','halstead'],false],[25,34,id,['cognitive','halstead'],false],[34,38,id,['cognitive','halstead'],false]],
 );
});
test('5.4 each logical assignment is not a decision',async()=>{
 for(const op of ['&&=','||=','??=']) for(const rhs of ['value','a?b:c']){const p=await analyzeSource(`function f(){x ${op} ${rhs};}`),assign=nodes(p,'augmented_assignment_expression')[0];assert.equal(assign.score.cognitive,0);assert.equal(total(p),rhs==='value'?0:1,op+rhs);}
});
test('R05-01 comments preserve results and positions across variants',async()=>{
 for(const [withComment,without,lang] of [
  ['const f=()=>(/*note*/value);','const f=()=>(value);','javascript'],
  ['function f(){const x=p?(/*note*/foo()):bar;}','function f(){const x=p?(foo()):bar;}','javascript'],
  ['fn f(){(/*note*/yield work())}','fn f(){(yield work())}','rust']
 ]) {
  const a=await analyzeSource(withComment,lang),b=await analyzeSource(without,lang);assert.equal(total(a),total(b));
  for(const c of all(a.tree).filter(n=>['comment','block_comment','line_comment'].includes(n.type)))assert.equal(c.score.cognitive,0);
 }
});
test('R05-03 bindings use identifier roles and await using kinds',async()=>{
 for(const kind of ['const','using','await using']) {
  const p=await analyzeSource(`async function f(){for (${kind}\n x of items) work();}`),loop=nodes(p,'for_in_statement')[0],left=loop.children.find(n=>n.field==='left');
  assert.equal(left.type,'identifier');assert.equal(left.score.cognitive,0);assert.equal(left.startPosition.row,1);assert.equal(loop.score.cognitive,1);assert.equal(p.ownerByNode.get(left),p.functions[0].id);
 }
});
