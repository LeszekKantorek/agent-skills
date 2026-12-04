import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from '../scripts/parser.mjs';
import {analyze as analyzeRust} from '../scripts/analyzers/rust/analyze.mjs';
import {assertIncrementSums} from './cognitive-increments.mjs';
import {prepare} from '../scripts/analyzers/rust/analyze-ast.mjs';
import {cognitive} from '../scripts/analyzers/rust/cognitive.mjs';

const walk=n=>[n,...n.children.flatMap(walk)];
// Every analysis of this file also proves that the increments add up to the score of each function.
const analyze=(...args)=>assertIncrementSums(analyzeRust(...args));
// Propagation, binding and macros add zero; nested controls add 1+depth.
const cognitiveCases=[
 ['propagation','fn f(){load()?;}',0,[['try_expression',[0]]]],
 ['binding','fn f(){if let Some(x)=item{}}',1,[['if_expression',[1]],['let_condition',[0]]]],
 ['macro','fn f(){hello!();}',0,[['macro_invocation',[0]]]],
 ['definition','fn f(){macro_rules! x{()=>{if b{}}}}',0,[['macro_definition',[0]]]],
 ['match','fn f(){match x {1=>first(),2=>second(),_=>third()};}',1,[['match_expression',[1]]]],
 ['match-if','fn f(){match x {1=>{if ready{}},_=>{}}}',3,[['match_expression',[1]],['if_expression',[2]]]],
 ['loop-if','fn f(){loop{if ready{}}}',3,[['loop_expression',[1]],['if_expression',[2]]]],
 ['labeled',"fn f(){'outer: loop{if ready{break 'outer;}}}",4,[['loop_expression',[1]],['if_expression',[2]],['break_expression',[1]]]]
];
for(const [id,source,expected,checks] of cognitiveCases) test(`R08-cognitive-${id}`,async()=>{
 const q=await parse(source,'rust');try{
  assert.equal(q.tree.rootNode.hasError,false);const p=analyze(q.tree,source,'r');
  assert.equal(p.functions.length,1);assert.deepEqual(p.diagnostics,[]);
  const owner=p.functions[0].id,nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner);
  for(const [type,values] of checks) assert.deepEqual(nodes.filter(n=>n.type===type).map(n=>n.score.cognitive),values,type);
  assert.equal(nodes.reduce((sum,n)=>sum+n.score.cognitive,0),expected);
 }finally{q.dispose()}
});

// Control expressions and logical sequences contribute Cognitive points.
const decisionCases=[
 ['if-let','fn f(){if let Some(x)=item{}}',1,'if_expression',[1],'let_condition'],
 ['while-let','fn f(){while let Some(x)=item{}}',1,'while_expression',[1],'let_condition'],
 ['for-pattern','fn f(){for (x,y) in pairs{}}',1,'for_expression',[1],'tuple_pattern'],
 ['guard','fn f(){match x {A if ready => {},_=>{}}}',1,'match_arm',[0,0],'match_pattern'],
 ['guard-logical','fn f(){match x {A if a&&b => {},_=>{}}}',2,'match_arm',[0,0],'match_pattern'],
 ['match-total','fn f(){match x {1=>first(),2=>second(),_=>third()};}',1,'match_arm',[0,0,0],'match_expression'],
 ['propagation','fn f(){load()?;}',0,'try_expression',[0],'try_expression'],
 ['macro','fn f(){hello!();}',0,'macro_invocation',[0],'macro_invocation'],
 ['macro-square','fn f(){hello![a&&b];}',1,'macro_invocation',[0],'macro_invocation'],
 ['macro-braces','fn f(){hello!{a&&b};}',1,'macro_invocation',[0],'macro_invocation'],
 ['macro-definition','fn f(){macro_rules! x{()=>{if b{}}}}',0,'macro_definition',[0],'macro_definition']
];
for(const [id,source,expected,type,local,zero] of decisionCases) test(`R08-decision-${id}`,async()=>{
 const q=await parse(source,'rust');try {
  assert.equal(q.tree.rootNode.hasError,false);const p=analyze(q.tree,source,'r');
  assert.equal(p.functions.length,1);assert.deepEqual(p.diagnostics,[]);
  const owner=p.functions[0].id,nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner);
  assert.deepEqual(nodes.filter(n=>n.type===type).map(n=>n.score.cognitive),local);
  assert.ok(nodes.filter(n=>n.type===zero).length>0);
  if(['guard-logical','macro-square','macro-braces'].includes(id)) assert.deepEqual(nodes.filter(n=>n.type==='&&').map(n=>n.score.cognitive),[1]);
  assert.equal(p.functions[0].root.score.cognitive,0);
  assert.equal(nodes.reduce((sum,n)=>sum+n.score.cognitive,0),expected);
 }finally{q.dispose()}
});

const compositionCases=[
 ['depth','fn f(){if a{m!(if b{work();});}}',3,[['if_expression',[1,2]],['macro_invocation',[0]],['call_expression',[0]]]],
 ['arguments','fn f(){m!(a&&b,c&&d);}',2,[['&&',[1,1]],['macro_invocation',[0]]]],
 ['nested','fn f(){m!(outer!(load()));}',0,[['macro_invocation',[0,0]],['call_expression',[0]]]],
 ['closure','fn f(){m!(||{work();});}',0,[['macro_invocation',[0]],['closure_expression',[0]],['call_expression',[0]]]],
 ['block-choice','fn f(){m!({work();},if a{yes()}else{no()});}',2,[['macro_invocation',[0]],['if_expression',[1]],['call_expression',[0,0,0]]]]
];
for(const [id,source,expected,checks] of compositionCases) test(`R08-composition-${id}`,async()=>{
 const q=await parse(source,'rust');try{assert.equal(q.tree.rootNode.hasError,false);const p=analyze(q.tree,source,'r');assert.equal(p.functions.length,1);assert.deepEqual(p.diagnostics,[]);const owner=p.functions[0].id,nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner);
 const score=n=>n.score.cognitive;for(const [type,local] of checks)assert.deepEqual(nodes.filter(n=>n.type===type).map(score),local,type);
 assert.equal(nodes.reduce((s,n)=>s+n.score.cognitive,0),expected);
 }finally{q.dispose()}
});
test('R08-composition-literal-is-not-call',async()=>{
 const source='fn f(){m!("fake()");}',q=await parse(source,'rust');try{assert.equal(q.tree.rootNode.hasError,false);const p=analyze(q.tree,source,'r');assert.equal(p.functions.length,1);assert.deepEqual(p.diagnostics,[]);const nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===p.functions[0].id);assert.equal(nodes.filter(n=>n.type==='call_expression').length,0);assert.equal(nodes.reduce((s,n)=>s+n.score.cognitive,0),0)}finally{q.dispose()}
});
test('R08-composition-unrecognized-repetition-is-explicit',async()=>{
 const source='fn f(){vec![load(); => count()];}',q=await parse(source,'rust');try{assert.equal(q.tree.rootNode.hasError,false);const p=analyze(q.tree,source,'r');assert.equal(p.functions.length,1);const owner=p.functions[0].id,nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner),macro=nodes.find(n=>n.type==='macro_invocation');assert.deepEqual(macro.score,{cognitive:0});assert.equal(nodes.filter(n=>n.type==='call_expression').length,0);assert.equal(p.diagnostics.length,1);assert.equal(p.diagnostics[0].code,'rust-unsupported-macro-arguments');assert.equal(p.diagnostics[0].owner,owner);assert.deepEqual(p.diagnostics[0].affectedMetrics,['cognitive','halstead'])}finally{q.dispose()}
});

async function run(source){const p=await parse(source,'rust'); try{return analyze(p.tree,source,'file')}finally{p.dispose()}}
function total(p){return walk(p.tree).filter(n=>p.ownerByNode.get(n)===p.functions[0].id).reduce((sum,n)=>sum+n.score.cognitive,0);}
for(const [name,source,expected] of [
 ['empty failure','fn f(){let Some(x)=item else {};}',1],
 ['explicit return','fn f(){let Some(x)=load() else {return;};}',1],
 ['failure call no result','fn f(){let Some(x)=item else {abort()};}',1],
 ['nested if in failure','fn f(){let Some(x)=load() else {if a {return;}};}',3],
 ['condition in initializer','fn f(){let Some(x)=load(a&&b) else {return;};}',2],
 ['nested depth','fn f(){if a {let Some(x)=load() else {if b{return;}};}}',6],
 ['explicit extra block','fn f(){let Some(x)=item else {{work();} return;};}',1],
 ['else with both calls','fn f(){let Some(x)=load() else {recover(); return;};}',1],
 ['plain declaration','fn f(){let Some(x)=load();}',0],
 ['if-let comparison','fn f(){if let Some(x)=item {}}',1],
 ['while-let comparison','fn f(){while let Some(x)=item {}}',1],
 ['match guard comparison','fn f(){match x {A if ready => {}, _=>{}}}',1],
 ['macro argument','fn f(){m!({let Some(x)=item else {abort()};});}',1],
 ['selection initializer','fn f(){let Some(x)=if c {one()}else{two()} else {return;};}',3],
]) test(`let-else: ${name}`,async()=>{const p=await run(source);assert.deepEqual(p.diagnostics,[]);assert.equal(total(p),expected);});
test('let-else: local roles and original lines',async()=>{const s='fn f(){\n let Some(x)=load()\n else {\n if a {return;}\n };\n}',p=await run(s), ns=walk(p.tree), decl=ns.find(n=>n.type==='let_declaration'), block=decl.children.find(n=>n.field==='alternative'), branch=ns.find(n=>n.type==='if_expression'), call=ns.find(n=>n.type==='call_expression'); assert.deepEqual(decl.score,{cognitive:1});assert.equal(branch.score.cognitive,2);assert.equal(decl.startPosition.row,1);assert.equal(branch.startPosition.row,3);assert.ok([decl,block,branch,call].every(n=>p.ownerByNode.get(n)===p.functions[0].id));});

const ownerTotal=p=>walk(p.tree).filter(n=>p.ownerByNode.get(n)===p.functions[0].id).reduce((sum,n)=>sum+n.score.cognitive,0);
for(const [name,source,expected] of [
 ['AC-01 while labeled shadow',"fn f(){'l:loop {'l:while {break 'l 42;} {} break;}}",4],
 ['AC-01 while unlabelled',"fn f(){loop {while {break 42;} {} break;}}",3],
 ['AC-01 labeled block unlabelled',"fn f(){loop {'l:{break 42;} break;}}",1],
 ['AC-02 generic const',"fn f(){'out: loop {g::<{break 'out 42;}>(); break;}}",2],
 ['AC-02 array type length',"fn f(){'out: loop {let x: [u8; {break 'out 42;}] = []; break;}}",2],
 ['AC-02 array repeat length',"fn f(){'out: loop {let x = [0; {break 'out 42;}]; break;}}",2],
]) test(name,async()=>{const p=await run(source), nodes=walk(p.tree), loop=nodes.find(n=>n.type==='loop_expression'), jumps=nodes.filter(n=>n.type==='break_expression');assert.deepEqual(p.diagnostics,[]);assert.equal(ownerTotal(p),expected); assert.ok([loop,...jumps].every(n=>p.ownerByNode.get(n)===p.functions[0].id));});
test('AC-01 visible outer label in while condition',async()=>{const p=await run("fn f()->i32 {'l:loop {while {break 'l 42;} {}}}");assert.equal(ownerTotal(p),4);});
test('AC-01 labeled transfer crosses differently labeled block',async()=>{const p=await run("fn f()->i32 {'outer: loop {'inner: {break 'outer 42;}}}"), jump=walk(p.tree).find(n=>n.type==='break_expression');assert.equal(jump.score.cognitive,1);});
test('AC source positions and owner are retained',async()=>{const s="// 😀\r\nfn f(){\r\n 'out: loop {\r\n g::<{break 'out 42;}>();\r\n break;\r\n }\r\n}",p=await run(s),nodes=walk(p.tree), loop=nodes.find(n=>n.type==='loop_expression'),jump=nodes.find(n=>n.type==='break_expression');assert.equal(loop.startPosition.row,2);assert.equal(jump.startPosition.row,3);assert.equal(s.slice(jump.startIndex,jump.endIndex),"break 'out 42");assert.equal(p.ownerByNode.get(loop),p.functions[0].id);assert.equal(p.ownerByNode.get(jump),p.functions[0].id);});

async function runItem(s){const p=await parse(s,'rust'); try{return analyze(p.tree,s,'file')} finally{p.dispose()}}
function totalOf(p,id=p.functions[0].id){return walk(p.tree).filter(n=>p.ownerByNode.get(n)===id).reduce((sum,n)=>sum+n.score.cognitive,0)}
const controlCases=[
 ['R03-02 guard','fn f(){while a{match x { A if (if p {a}else{b}) => {}, _=>{}}}}',6],
 ['R03-03 empties','fn f(){;;;}',0],
 ['R03-03 comment','fn f(){if a {} /* c */ ;}',1],
 ['R03-03 line comment','fn f(){if a {} // c\n ;}',1],
 ['R03-03 async','fn f(){async {work();};}',0],
 ['R03-03 unsafe','fn f(){unsafe {work();};}',0],
 ['R03-03 const','fn f(){const {42};}',0],
 ['R03-03 extra empties','fn f(){a(b());;;}',0],
 ["R03-04 label","fn f(){'lbl: {}}",0],
 ['R03-04 try','fn f(){try { work()? }}',0],
];
for(const [name,s,expected] of controlCases) test(name,async()=>assert.equal(totalOf(await runItem(s)),expected));
test('R03-01 module branches and owner depth',async()=>{const p=await runItem('const CHOICE: fn() = if p { fn a(){if q{}} a } else { fn b(){if r{}} b };'); assert.deepEqual(p.functions.map(f=>totalOf(p,f.id)),[1,1]);});
test('R03-06 module expression outside closure owner',async()=>{const p=await runItem('const F: fn() = { || { if a{} } };'); assert.equal(totalOf(p),1); assert.equal(p.functions[0].root.score.cognitive,0);});
test('R03-02 guard context differs from arm body',async()=>{
 const p=await runItem('fn f(){while a {match x { A if (if p {a}else{b}) => {if q {}}, _=>{} }}}');
 const ifs=walk(p.tree).filter(n=>n.type==='if_expression');
 assert.deepEqual(ifs.map(n=>n.score.cognitive),[2,3]); assert.ok(ifs.every(n=>p.ownerByNode.get(n)===p.functions[0].id));
});
test('R03-06 nested closure remains in its outer',async()=>{
 const p=await runItem('fn f(){let x={|| {if a{}}};}'), nodes=walk(p.tree), closure=nodes.find(n=>n.type==='closure_expression');
 assert.equal(p.ownerByNode.get(closure),p.functions[0].id); assert.equal(totalOf(p),2);
});
for(const [name,s,type,control] of [
 ['for pattern','fn f(){for\n (a,b) in xs {}}','tuple_pattern','for_expression'],
 ['if-let pattern','fn f(){if let\n Some(x)=foo() {}}','tuple_struct_pattern','let_condition'],
]) test(`R03-05 ${name}`,async()=>{const p=await runItem(s), ns=walk(p.tree), pattern=ns.find(n=>n.type===type && n.field==='pattern'); assert.ok(ns.some(n=>n.type===control)); assert.equal(p.ownerByNode.get(pattern),p.functions[0].id); assert.equal(pattern.startPosition.row,1);});
test('R03-09 module declarators have no outer owner',async()=>{const p=await runItem('const X:i32=load(); static Y:i32=0; fn f(){}'); const ns=walk(p.tree).filter(n=>['const_item','static_item'].includes(n.type)); assert.equal(ns.length,2); assert.ok(ns.every(n=>p.ownerByNode.get(n)===null));});
test('R03-08 let-else traverses declaration and known children',async()=>{
 const p=await runItem('fn f(){let Some(x)=load() else {if a {recover(); return;}};}'), ns=walk(p.tree);
 const decl=ns.find(n=>n.type==='let_declaration'), call=ns.filter(n=>n.type==='call_expression'), branch=ns.find(n=>n.type==='if_expression'), ret=ns.find(n=>n.type==='return_expression');
 assert.equal(decl.score.cognitive,1); assert.equal(call.length,2);
 assert.equal(branch.score.cognitive,2); assert.equal(ret.score.cognitive,0);
 assert.ok([decl,...call,branch,ret].every(n=>p.ownerByNode.get(n)===p.functions[0].id));
});
for(const [name,s,expected] of [
 ['returned loop', 'fn f()->i32 {loop {break 42;}}', 1],
 ['initializer loop', 'fn f(){let x=loop {break 42;};}', 1],
 ['discarded loop', 'fn f(){loop {break 42;};}', 1],
 ['loop without value', 'fn f(){loop {break;}}', 1],
 ['labeled outer break', "fn f()->i32 {'outer: loop {loop {break 'outer 42;}}}", 4],
 ['nested loop break stays inner', 'fn f(){loop {loop {break 42;}; break;}}', 3],
 ['nested closure break boundary', 'fn f(){loop {let c=||{loop {break 42;}}; break;}}', 4],
]) test(`loop result: ${name}`,async()=>assert.equal(totalOf(await runItem(s)),expected));

async function runLabeled(source){const parsed=await parse(source,'rust');try{return analyze(parsed.tree,source,'file')}finally{parsed.dispose()}}
const score=(p,id=p.functions[0].id)=>walk(p.tree).filter(n=>p.ownerByNode.get(n)===id).reduce((sum,n)=>sum+n.score.cognitive,0);
for(const [name,source,expected] of [
 ['R1 block result',"fn f()->i32 {'done: {break 'done 42;}}",1],
 ['R1 block initializer',"fn f()->i32 {let x='done: {break 'done 42;}; x}",1],
 ['R1 call result',"fn f()->i32 {'done: {break 'done value();}}",1],
 ['R2 iterator', 'fn f()->i32 {loop {for _ in {if true {break 42;} [0]} {}}}',5],
 ['R2 iterator shadow',"fn f()->i32 {'l: loop {'l: for _ in {if true {break 'l 42;} [0]} {}}}",6],
 ['R2 raw label',"fn f()->i32 {'r#dest: loop {break 'dest 42;}}",2],
 ['R2 NFC label',"fn f()->i32 {'é: loop {break 'e\u0301 42;}}",2],
 ['R3 async',"fn f(){'out: loop {async {break 'out 42;};break;}}",2],
 ['R3 const block',"fn f(){'out: loop {const {break 'out 42;};break;}}",2],
 ['R3 const item',"fn f(){'out: loop {const X: ()={break 'out 42;};break;}}",2],
 ['R3 closure',"fn f(){'out: loop {let c=||{break 'out 42;};break;}}",2],
 ['R3 function',"fn f(){'out: loop {fn nested(){break 'out 42;}break;}}",2],
]) test(name,async()=>{const p=await runLabeled(source);assert.equal(score(p),expected);});
test('R1 labeled break and call preserve position and owner',async()=>{
 const source="fn f()->i32 {\n 'done: {\n break 'done value();\n }\n}", p=await runLabeled(source), nodes=walk(p.tree), call=nodes.find(n=>n.type==='call_expression'), jump=nodes.find(n=>n.type==='break_expression'), block=nodes.find(n=>n.type==='block' && n.children.some(c=>c.type==='label'));
 assert.equal(score(p),1); assert.equal(call.startPosition.row,2); assert.equal(jump.score.cognitive,1); assert.ok([call,jump,block].every(n=>p.ownerByNode.get(n)===p.functions[0].id));
});
test('R1 selection and labeled break both contribute Cognitive points',async()=>{const p=await runLabeled("fn f()->i32 {'x: {break 'x if a {1}else{2};}}"), nodes=walk(p.tree); assert.equal(score(p),3); assert.equal(nodes.filter(n=>n.type==='integer_literal').length,2);});
test('R2 labeled block retains its value and Cognitive jump',async()=>{const p=await runLabeled("fn f(){'x: loop {'x: {break 'x 42;} break;}}"), nodes=walk(p.tree), jump=nodes.find(n=>n.type==='break_expression'), value=nodes.find(n=>n.type==='integer_literal'); assert.equal(jump.score.cognitive,1); assert.equal(p.ownerByNode.get(value),p.functions[0].id);});
test('R2 iterator nodes preserve owner and rows',async()=>{const p=await runLabeled('fn f()->i32 {\n loop {for _ in {if true {break 42;} [0]} {}}\n}'), nodes=walk(p.tree), loop=nodes.find(n=>n.type==='loop_expression'), jump=nodes.find(n=>n.type==='break_expression'), value=nodes.find(n=>n.type==='integer_literal'); assert.equal(loop.startPosition.row,1); assert.ok([loop,jump,value].every(n=>p.ownerByNode.get(n)===p.functions[0].id));});
test('R3 nested functions retain both jumps and their owner',async()=>{for(const body of ["async {break 'out 42;};", "const {break 'out 42;};", "const X: ()={break 'out 42;};", "let c=||{break 'out 42;};", "fn inner(){break 'out 42;}"]){const p=await runLabeled(`fn f(){'out: loop {${body} break;}}`), nodes=walk(p.tree), jumps=nodes.filter(n=>n.type==='break_expression'); assert.deepEqual(jumps.map(n=>n.score.cognitive),[1,0],body); assert.ok(jumps.every(n=>p.ownerByNode.get(n)===p.functions[0].id));}});
for(const [name,source] of [
 ['R4 match','const F: fn() = match p {\n _ => || { if a {} },\n};'],
 ['R4 grouped','const F: fn() = match p {\n _ => (|| { if a {} }),\n};'],
 ['R4 block','const F: fn() = {\n || {if a{}}\n};'],
]) test(name,async()=>{const p=await runLabeled(source), root=p.functions[0].root;assert.equal(score(p),1);assert.equal(root.score.cognitive,0);const branch=walk(root).find(n=>n.type==='if_expression');assert.equal(p.ownerByNode.get(branch),p.functions[0].id);});

async function runMetrics(source) { const p=await parse(source,'rust'); try {return analyze(p.tree,source,'file');} finally {p.dispose();} }
const totalAll = p => walk(p.tree).reduce((sum,n)=>sum+n.score.cognitive,0);
const examples=[
  ['fn f(){}',0], ['fn f(){a(b());}',0], ['fn f(){let x=a(b());}',0], ['fn f(){a(b())}',0],
  ['fn f(){if a {if b {}}}',3], ['fn f(){assert!(ready && verify());}',1],
  ['fn f(){if a {let c=||{if b{}}; if d{}} if e{}}',7], ['fn f(){m!(a&&b,c&&d);}',2],
  ['fn f(){let x={prepare();calculate()};}',0], ['fn f(){(a+b());}',0], ['fn f(){(||{work();});}',0],
  ['fn f(){let x=if a {1}else{2};}',2], ['fn f(){match a { A|B if a&&b => 1, _ => 2 };}',2],
  ['fn f(){const A:i32=1; static mut B:i32=2;}',0], ['fn f(){for (a,b) in pairs {}}',1],
  ['fn f(){macro_rules! x { () => { if a {work()} }; } x!();}',0],
  ['fn f(){let c=|| async { work() };}',0],
  ['fn f(){if let Some(x)=a && let Some(y)=b {foo();}}',2],
  ["fn f(){'outer: loop {if ready {break 'outer;}}}",4],
  ['fn f(){(a&&b)==(c&&d);}',2], ['fn f(){a&&f(b||c)&&d;}',2],
  ['fn f(){while let Some(x)=next() {consume(x);}}',1],
  ['fn f(){x+=1; ;}',0], ['fn f()->i32 {if a {1}else{2}}',2],
  ['fn f(){struct S;}',0], ['fn f(){use std::mem;}',0],
  ['fn f()->i32{unsafe {42}}',0], ['fn f()->i32{const {42}}',0],
 ];
for(const [s,expected] of examples) test(`Rust example: ${s}`, async()=>{ const p=await runMetrics(s); assert.deepEqual(p.diagnostics,[]); assert.equal(totalAll(p),expected); });
test('Rust: argument boundaries, token locations, owner and preserved diagnostic',async()=>{
 const s='fn f(){m!(a&&b,c&&d); bad!(value; => count);}'; const p=await runMetrics(s), all=walk(p.tree), ops=all.filter(n=>n.type==='&&');
 assert.deepEqual(ops.map(n=>n.score),[{cognitive:1},{cognitive:1}]);
 for(const op of ops) {assert.equal(s.slice(op.startIndex,op.endIndex),'&&'); assert.equal(p.ownerByNode.get(op),p.functions[0].id);}
 assert.equal(p.diagnostics.length,1); assert.equal(p.diagnostics[0].owner,p.functions[0].id); assert.deepEqual(p.diagnostics[0].affectedMetrics,['cognitive','halstead']);
 assert.equal(totalAll(p),2);
});
test('Rust: nested closure depth is restored for siblings',async()=>{
 const s='fn f(){if a {let c=||{if b{}}; if d{}} if e{}}', p=await runMetrics(s);
 const conditions=walk(p.tree).filter(n=>n.type==='if_expression');
 assert.deepEqual(conditions.map(n=>n.score.cognitive),[1,3,2,1]);
 assert.ok(conditions.every(n=>p.ownerByNode.get(n)===p.functions[0].id));
});
test('Rust: logical source order and argument boundaries',async()=>{
 for(const [s, expected] of [['fn f(){(a&&b)||(c&&d);}',[1,1,1]], ['fn f(){a&&f(b||c)&&d;}',[1,1,0]]]) {
  const p=await runMetrics(s), ops=walk(p.tree).filter(n=>['&&','||'].includes(n.type)).sort((a,b)=>a.startIndex-b.startIndex);
  assert.deepEqual(ops.map(n=>n.score.cognitive),expected);
 }
});
test('Rust: Cognitive scoring preserves prepared structure and ownership',async()=>{
 const source='fn f(){assert!(ready && verify());}', parser=await parse(source,'rust');
 try {
  const p=prepare(parser.tree,source,'f');
  const structure = () => JSON.stringify(p.tree, (key,value) => key==='score' ? undefined : value);
  const shape=structure(), owners=[...p.ownerByNode];
  assert.equal(totalAll(p),0);
  cognitive(p);
  assert.equal(structure(),shape);
  assert.deepEqual([...p.ownerByNode],owners);
  assert.equal(totalAll(p),1);
  const fresh=analyze(parser.tree,source,'f');
  assert.equal(totalAll(fresh),1);
  assert.deepEqual(walk(fresh.tree).map(n=>n.score),walk(p.tree).map(n=>n.score));
 } finally {parser.dispose();}
});
test('Rust: self-contained true airspeed fixture',async()=>{
 const s=`fn f() { for value in [f64::NAN, f64::INFINITY, f64::NEG_INFINITY, -0.01] { assert!(TrueAirspeed::new(value).is_err()); } for value in [0.0, 85.5, 999.0, 999.01, 1000.0, f64::MAX] { assert_eq!(TrueAirspeed::new(value).unwrap().knots(), value); } }`;
 const p=await runMetrics(s); assert.deepEqual(p.diagnostics,[]); assert.equal(totalAll(p),2);
});

const all=n=>[n,...n.children.flatMap(all)];
test('delegated Rust yield uses the same suspension role',async()=>{
 for(const s of ['fn f(){yield;}','fn f(){yield work();}','fn f(){let x = yield work();}']) {
  const q=await parse(s,'rust');let p;try{p=analyze(q.tree,s,'C:/fixture.rs')}finally{q.dispose()}
  const nodes=all(p.tree), y=nodes.find(n=>n.type==='yield_expression');assert.ok(y);assert.deepEqual(y.score,{cognitive:0});assert.equal(p.ownerByNode.get(y),p.functions[0].id);assert.equal(y.startPosition.row,0);
  const calls=nodes.filter(n=>n.type==='call_expression');assert.equal(calls.length,s.includes('work()')?1:0);assert.ok(calls.every(n=>p.ownerByNode.get(n)===p.functions[0].id));
  assert.equal(nodes.reduce((sum,n)=>sum+n.score.cognitive,0),0);
  assert.deepEqual(p.diagnostics,[]);
 }
});
