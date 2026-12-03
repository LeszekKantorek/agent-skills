import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {parse} from '../scripts/parser.mjs';
import {analyze} from '../scripts/analyzers/rust/analyze.mjs';
import {aggregate} from '../scripts/aggregation.mjs';
import {makeReport, markdown} from '../scripts/public-report.mjs';

const walk = n => [n,...n.children.flatMap(walk)];
async function run(source) { const p = await parse(source,'rust'); try { return analyze(p.tree,source,'file'); } finally { p.dispose(); } }
const sum = nodes => nodes.reduce((sum,n)=>sum+n.score.cognitive,0);
// Exact source fragments M01–M03 and M22 from the inventory.
const fragments = [
  "tokio::select! {\n        result = shutdown => result.map_err(ApplicationError::from),\n        result = &mut http => {\n            http_result = Some(result);\n            Err(ApplicationError::Io(io::Error::other(\"HTTP service ended unexpectedly\")))\n        },\n        result = &mut producer => {\n            producer_result = Some(result);\n            Err(ApplicationError::Io(io::Error::other(\"telemetry supervision ended unexpectedly\")))\n        },\n    }",
  "tokio::select! {\n        result = tokio::signal::ctrl_c() => result,\n        _ = async { if receiver.await.is_err() { std::future::pending::<()>().await; } } => Ok(()),\n    }",
  "tokio::select! {\n                result = server.run(std::future::pending()) => result,\n                _ = dropped => Ok(()),\n            }",
  "tokio::select! {\n            result = &mut shutdown => {\n                let signalled = stop.signal();\n                break result.and(signalled);\n            }\n            _ = tokio::time::sleep(Duration::from_millis(50)) => {}\n        }"
];
test('M01–M03 and M22: complete roles, original ranges and owner', async () => {
 for (const fragment of fragments) for (const name of ['tokio::select!', 'renamed!']) {
  const source = `// 😀\r\nfn f(){loop {${fragment.replace('tokio::select!',name)};}}`, p=await run(source), nodes=walk(p.tree), macro=nodes.find(n=>n.type==='macro_invocation');
  assert.deepEqual(p.diagnostics,[]); const roles=macro.children.filter(n=>['pattern','input','body'].includes(n.field));
  assert.deepEqual(roles.map(n=>n.field),Array.from({length:fragment===fragments[0]?3:2},()=>['pattern','input','body']).flat());
  for (const n of roles) {assert.equal(p.ownerByNode.get(n),p.functions[0].id); assert.ok(n.startIndex >= macro.startIndex && n.endIndex <= macro.endIndex); assert.ok(source.slice(n.startIndex,n.endIndex).length > 0); assert.equal(n.startPosition.column,n.startIndex-source.lastIndexOf('\n',n.startIndex-1)-1);}
  assert.ok(!nodes.some(n=>n.type==='match_arm'||n.type==='match_expression'));
 }
});
test('M03 preserves arm roles in statement and async tail positions', async () => {
 for(const tail of [false,true]) {const source=`fn f(){ ${tail?'async move {':''} ${fragments[2]}${tail?' }':';'}; }`, p=await run(source), macro=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.deepEqual(p.diagnostics,[]); assert.equal(sum(walk(macro)),0);
  assert.deepEqual(macro.children.filter(n=>['pattern','input','body'].includes(n.field)).map(n=>[n.field,source.slice(n.startIndex,n.endIndex)]), [['pattern','result'],['input','server.run(std::future::pending())'],['body','result'],['pattern','_'],['input','dropped'],['body','Ok(())']]);
 }
 const original = `fn f(){ let task = tokio::spawn(async move {\n            ${fragments[2]}\n        }); }`;
 const p=await run(original), macro=walk(p.tree).find(n=>n.type==='macro_invocation' && original.slice(n.startIndex,n.endIndex)===fragments[2]);
 assert.deepEqual(p.diagnostics,[]); assert.equal(sum(walk(macro)),0);
});
test('independent arm contexts and invalid lists', async () => {
 for(const [s,expected] of [['m!(x = a && b => c && d)',2], ['m!(x = load() => { run(); }, _ = other() => done())',0], ['m!(x = load() => { break; } _ = other() => {})',0]]) {const p=await run(`fn f(){loop { ${s}; }}`), macro=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.deepEqual(p.diagnostics,[],s); assert.equal(sum(walk(macro)),expected,s);}
 for(const s of ['m!(x = a =>)', 'm!(x = a => b, _ = c =>)', 'm!(x = a => b,, _ = c => d)', 'm!(x = $a => b)', 'm!($x = a => b)', 'm!(x = a => $b)', 'm!(x = a => b _ = c => d)', 'm!(x = a => b, junk)']) {const p=await run(`fn f(){${s};}`); assert.equal(p.diagnostics[0]?.code,'rust-unsupported-macro-arguments',s); assert.equal(p.diagnostics[0].owner,p.functions[0].id); const macro=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.ok(!macro.children.some(n=>['pattern','input','body'].includes(n.field)),s);}
});
test('comments at binding boundaries and nested metavariable constraints', async()=>{
 const source='fn f(){m!(Some(x) /* before */ = /* after */ load() => {run()} _ = next() => done());}';
 const p=await run(source), macro=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.deepEqual(p.diagnostics,[]);
 assert.deepEqual(macro.children.filter(n=>['pattern','input','body'].includes(n.field)).map(n=>source.slice(n.startIndex,n.endIndex)),['Some(x)','load()','{run()}','_','next()','done()']);
 for(const s of ['m!(x = f($a) => b)','m!(x = a => f($b))','m!(Some($x) = a => b)','m!(x = #[doc = $a] a => b)']) { const result=await run(`fn f(){${s};}`); assert.equal(result.diagnostics[0]?.code,'rust-unsupported-macro-arguments',s); }
});
test('attributes, internal comments and commas inside patterns', async()=>{
 for(const s of ['m!(x = #[cfg(x)] a => b)', 'm!(x = f(/* internal */ a) => b)', 'm!(Foo::<A, B>::Bar = load() => done())', 'm!(x = a => {}, Foo::<A, B>::Bar = load() => done())', 'm!(mut x = a => b)', 'm!(x = a => b, mut y = c => d)', 'm!(ref mut x = a => b)']) {
  const p=await run(`fn f(){${s};}`); assert.deepEqual(p.diagnostics,[],s);
  const macro=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.ok(macro.children.some(n=>n.field==='pattern'),s);
 }
 for(const s of ['m!(#[cfg(x)] y = a => b)', 'm!(y if ready() = a => b)', 'm!(mut = a => b)']) { const p=await run(`fn f(){${s};}`); assert.equal(p.diagnostics[0]?.code,'rust-unsupported-macro-arguments',s); }
});
test('a complete next member may follow a block without a separator', async()=>{
 for(const pat of ['| y','&y','(y)','[y]','-1']) {
  const s=`m!(x = a => {} ${pat} = b => c)`, p=await run(`fn f(){${s};}`);
  assert.deepEqual(p.diagnostics,[],s);
  const macro=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.deepEqual(macro.children.filter(n=>['pattern','input','body'].includes(n.field)).map(n=>n.field),['pattern','input','body','pattern','input','body'],s);
  const separated=await run(`fn f(){m!(x = a => {}, ${pat} = b => c);}`); assert.deepEqual(separated.diagnostics,[],pat);
 }
});
test('labeled and attributed blocks can omit the following comma', async()=>{
 for(const separator of ['', ',']) for(const [body,expected] of [["'out: { break 'out; }", "'out: { break 'out; }"],['#[allow(unused)] {}','{}']]) {
  const source=`// 😀\r\nfn f(){m!(x = next() => ${body}${separator} _ = other() => {});}`, p=await run(source), nodes=walk(p.tree), macro=nodes.find(n=>n.type==='macro_invocation');
  assert.deepEqual(p.diagnostics,[],source); const roles=macro.children.filter(n=>['pattern','input','body'].includes(n.field));
  assert.deepEqual(roles.map(n=>n.field),['pattern','input','body','pattern','input','body']);
  assert.equal(source.slice(roles[2].startIndex,roles[2].endIndex),expected);
  assert.equal(roles[2].startPosition.column,roles[2].startIndex-source.lastIndexOf('\n',roles[2].startIndex-1)-1);
  assert.equal(p.ownerByNode.get(roles[2]),p.functions[0].id);
  if(body.startsWith("'out")){const jump=nodes.find(n=>n.type==='break_expression'); assert.equal(source.slice(jump.startIndex,jump.endIndex),"break 'out"); assert.equal(jump.score.cognitive,1);}
  else assert.ok(macro.children.some(n=>n.type==='attribute_item'));
 }
});
test('CLI explain shows recovered arm source on original lines', async()=>{const dir=await mkdtemp(path.join(os.tmpdir(),'macro-arms-'));try {await writeFile(path.join(dir,'input.rs'),'fn f(){\n m!(x = load() =>\n { run(); });\n}');const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url));const r=spawnSync(process.execPath,[cli,'--path','input.rs','--explain'],{cwd:dir,encoding:'utf8'});assert.equal(r.status,0);assert.match(r.stdout,/load\(\)/);assert.match(r.stdout,/run\(\)/);}finally{await rm(dir,{recursive:true,force:true});}});

// M14: .local/msfs2024-artificial-horizon/src/providers/simconnect/native.rs:870-876
const content=`
        static CLOSE_RESULT: Cell<i32> = const { Cell::new(0) };
        static CLOSE_CALLS: Cell<u32> = const { Cell::new(0) };
        static NEXT_RESULT: Cell<i32> = const { Cell::new(E_FAIL) };
        static NEXT_PACKET: std::cell::RefCell<Vec<u8>> = const { std::cell::RefCell::new(Vec::new()) };
        static ADD_FIELDS: std::cell::RefCell<Vec<(String, String)>> = const { std::cell::RefCell::new(Vec::new()) };
    `;
test('M14 full declarations in module and outer retain original locations and ordinary scoring',async()=>{
 for(const name of ['thread_local','renamed']) for(const outer of [false,true]) {
  const macro=`${name}! {${content}}`, source=`// 😀\r\n${outer?'fn f(){\n':''}${macro}\n${outer?'}\n':''}fn g(){}`;
  const p=await run(source), m=walk(p.tree).find(n=>n.type==='macro_invocation'), items=m.children.filter(n=>n.field==='declaration');
  assert.deepEqual(p.diagnostics,[]); assert.equal(items.length,5); assert.deepEqual(items.map(n=>n.type),Array(5).fill('static_item'));
  assert.equal(items.map(n=>source.slice(n.startIndex,n.endIndex)).join('\n'),content.trim().split('\n').map(x=>x.trim()).join('\n'));
  assert.equal(walk(m).filter(n=>n.type==='call_expression').length,7);
  for(const n of items) assert.equal(p.ownerByNode.get(n),outer?p.functions[0].id:null);
  assert.deepEqual(p.functions.map(f=>f.name),outer?['file::f','file::g']:['file::g']);
  assert.equal(sum(walk(m)),0);
 }
});
test('declaration list recurses into expressions, types and closures',async()=>{
 const source='fn f(){ m!{ const A: [u8; size()] = const { if ready && check() { load() } else { other() } }; static mut B: fn() -> i32 = || value(); } }';
 const p=await run(source), m=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.deepEqual(p.diagnostics,[]);
 assert.deepEqual(m.children.filter(n=>n.field==='declaration').map(n=>n.type),['const_item','static_item']);
 assert.equal(walk(m).find(n=>n.type==='closure_expression') && p.functions.length,1);
 for(const name of ['size()','check()','load()','other()','value()']) assert.ok(walk(m).some(n=>n.type==='call_expression' && source.slice(n.startIndex,n.endIndex)===name),name);
 assert.ok(sum(walk(m))>0);
 const q=await run('m!{static C: fn() = || call();}\nfn g(){}'); assert.deepEqual(q.diagnostics,[]); assert.deepEqual(q.functions.map(f=>f.name),['file::C','file::g']);
});
test('incomplete, mixed, template and metavariable lists are rejected atomically',async()=>{
 for(const content of ['static A:T=load(); static B:T=;', 'static A:T=load(); expr()', 'static A:T=load(); fn other(){}', 'static A:T;', 'static $name:T=load();', 'static A:T=$value;', 'static A:T=load(); #[cfg(test)]', 'static A:T=load(); ,']) {
  for(const outer of [false,true]) {const p=await run(`${outer?'fn f(){':''}m!{${content}}${outer?'}':''}\nfn g(){}`); const m=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.ok(p.diagnostics.length,content); assert.equal(m.children.filter(n=>n.field==='declaration').length,0,content); assert.equal(p.diagnostics[0].affectsFunctionDiscovery,!outer,content);}
 }
});
test('single declaration is recovered without a synthetic wrapper',async()=>{
 const p=await run('fn f(){m!{static X: T = load();};}'); assert.deepEqual(p.diagnostics,[]);
 const m=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.equal(sum(walk(m)),0);
 assert.deepEqual(m.children.filter(n=>n.field==='declaration').map(n=>n.type),['static_item']);
 const q=await run('m!{static X:T=nested!($value);}\nfn g(){}'); assert.equal(q.diagnostics.length,1); assert.equal(q.diagnostics[0].affectsFunctionDiscovery,true);
});
test('doc comments have the same list position requirements as attributes',async()=>{
 for(const doc of ['/// docs\n','/** docs */']) {
  const source=`m!{${doc} /* ordinary */ static X:fn()=|| load(); // ordinary\n}\nfn g(){}`;
  const p=await run(source); assert.deepEqual(p.diagnostics,[],doc); assert.deepEqual(p.functions.map(f=>f.name),['file::X','file::g']);
 }
 for(const suffix of ['/// dangling\n','/** dangling */','#[doc="dangling"]']) {
  const p=await run(`m!{static X:fn()=|| load(); ${suffix}}\nfn g(){}`); assert.ok(p.diagnostics.length,suffix);
  const m=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.equal(m.children.filter(n=>n.field==='declaration').length,0); assert.equal(p.diagnostics[0].affectsFunctionDiscovery,true);
 }
 for(const doc of ['//! inner\n','/*! inner */','#![doc="inner"]']) {
  const p=await run(`m!{${doc} static X:T=load();}\nfn g(){}`); assert.ok(p.diagnostics.length,doc);
  const m=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.equal(m.children.filter(n=>n.field==='declaration').length,0); assert.equal(p.diagnostics[0].affectsFunctionDiscovery,true);
 }
});
test('direct doc attributes occur only at the initializer boundary',async()=>{
 for(const keyword of ['static','const']) {
  for(const doc of ['/** docs */','/// docs\n']) {
   for(const content of [`${keyword} ${doc} X:fn()=|| load();`,`${keyword} X ${doc}:fn()=|| load();`,`${keyword} X:fn() ${doc}=|| load();`,`${keyword} X:fn()=|| load() ${doc};`]) {
    const p=await run(`m!{${content}}\nfn g(){}`); assert.ok(p.diagnostics.length,content);
    const m=walk(p.tree).find(n=>n.type==='macro_invocation'); assert.equal(m.children.filter(n=>n.field==='declaration').length,0);
   }
   const p=await run(`m!{${keyword} X:fn()= /* ordinary */ ${doc} /* ordinary */ || load();}\nfn g(){}`);
   assert.deepEqual(p.diagnostics,[]); assert.deepEqual(p.functions.map(f=>f.name),['file::X','file::g']);
  }
  for(const doc of ['/*! inner */','//! inner\n']) {const p=await run(`m!{${keyword} X:T=${doc} load();}`);assert.ok(p.diagnostics.length,doc);}
  const plain=await run(`m!{${keyword} /* a */ X /* b */ : T /* c */ = load() /* d */;}`);assert.deepEqual(plain.diagnostics,[]);
 }
});
test('nested docs retain their own declaration context',async()=>{
 const p=await run('m!{static X:i32={ /** docs */ const INNER:i32=1; INNER };}\nfn g(){}');
 assert.deepEqual(p.diagnostics,[]); const m=walk(p.tree).find(n=>n.type==='macro_invocation');
 assert.equal(m.children.filter(n=>n.field==='declaration').length,1);
 assert.ok(walk(m).some(n=>n.type==='const_item'));
});

async function runDocs(s){const p=await parse(s,'rust');try{return analyze(p.tree,s,'f')}finally{p.dispose()}}
test('doc attributes are validated in all syntax profiles',async()=>{
 for(const input of ["first(); second() /** docs */","first(); //! docs\nsecond()","Connection<'static>, Send /** docs */","Vec</** docs */ u32>, Connection<'static>","first(), second() /** docs */",'"k": value() /** docs */']) {const p=await runDocs(`fn f(){probe!(${input});}`);assert.ok(p.diagnostics.length,input)}
 for(const input of ['first(); /** docs */ second()', 'first(), /** docs */ second()', 'first(); { /** docs */ const X:i32=1; X }']) {const p=await runDocs(`fn f(){probe!(${input});}`);assert.deepEqual(p.diagnostics,[],input)}
});
test('nested macro and definition boundaries remain separate',async()=>{
 const p=await runDocs('fn f(){m!(nested!(/** dangling */));}'); assert.equal(p.diagnostics.length,1); assert.match(p.diagnostics[0].code,/unsupported/);
 const q=await runDocs('fn f(){m!({macro_rules! inner { () => { /** template */ fn hidden(){} } } work()});}');assert.deepEqual(q.diagnostics,[]);
});
test('record, pattern, arms, declarations and type-size contexts',async()=>{
 for(const input of ['m!({"k": value() /** docs */});','m!(v, Foo { x, .. } /** docs */);','m!(x = first() => second() /** docs */);','m!{static X: Vec</** docs */ u32> = load();}']) {const p=await runDocs(`fn f(){${input}}`);assert.ok(p.diagnostics.length,input)}
 for(const input of ['m!({"k": /** docs */ value()});',"m!(Connection<'static>, [T; { /** docs */ const X:usize=1; X }]);",'m!{static X:i32={ /** docs */ const INNER:i32=1; INNER };}']) {const p=await runDocs(`fn f(){${input}}`);assert.deepEqual(p.diagnostics,[],input)}
});
test('doc at expression slots survives parser attribute limitations',async()=>{
 for(const input of ["probe!(&'static T, [T; /** doc */ len()]);",'probe!(x, A { .. } if /** doc */ yes());','probe!{static X: i32 = /** doc */ { const A: i32 = /** doc */ 1; A };}']) {
  const p=await runDocs(`fn f(){${input}}`);assert.deepEqual(p.diagnostics,[],input);
 }
});
test('negation is not a nested macro boundary',async()=>{
 for(const expression of ['!(f() /** docs */)','!!(f() /** docs */)','{return !(f() /** docs */);}']) {
  const p=await runDocs(`fn f(){p!(one(); ${expression});}`);assert.ok(p.diagnostics.length,expression);
 }
 for(const expression of ['nested!(/** docs */ call())','{macro_rules! inner {() => {/** template */ fn g() {}}} work()}']) {
  const p=await runDocs(`fn f(){p!(one(); ${expression});}`);assert.deepEqual(p.diagnostics,[],expression);
 }
});
test('grouped expression admits doc only before its expression',async()=>{
 for(const [open,close] of [['(',')'],['[',']'],['{','}']]) {
  for(const prefix of ['!', '!!', 'return !']) {
   const legal=await runDocs(`fn f(){p!${open}one(); ${prefix}(/** docs */ f())${close};}`); assert.deepEqual(legal.diagnostics,[],`${open} ${prefix}`);
   const invalid=await runDocs(`fn f(){p!${open}one(); ${prefix}(f() /** docs */)${close};}`); assert.ok(invalid.diagnostics.length,`${open} ${prefix}`);
  }
 }
});
test('expression query distinguishes patterns and types from expression roles',async()=>{
 const arm=await runDocs('fn f(){m!(match x { /** doc */ 1 => 2, _ => 0 });}');assert.deepEqual(arm.diagnostics,[]);
 for(const input of ['m!(match x { Foo { x: /** doc */ 1 } => 2 });',"m!(Vec</** doc */ u32>, &'static T);"]) {const p=await runDocs(`fn f(){${input}}`);assert.ok(p.diagnostics.length,input)}
});
test('expression prefix roles across the recovered CST',async()=>{
 for(const expression of ['(/** docs */ f())','[0; /** docs */ count()]','A { x: /** docs */ f() }','f()[ /** docs */ i()]','if /** docs */ test() { yes() }','match x { _ => /** docs */ go() }','{ let x = /** docs */ f(); x }','(1 + /** docs */ f())','{ return /** docs */ f(); }','{ break /** docs */ f(); }','|| /** docs */ f()']) {
  const p=await runDocs(`fn f(){p!(first(); ${expression});}`);assert.deepEqual(p.diagnostics,[],expression);
 }
});
test('ambiguous expression list takes precedence over a forced type list',async()=>{
 for(const [open,close] of [['(',')'],['[',']'],['{','}']]) {
  const expression=await runDocs(`fn f(){p!${open}T, [/** docs */ u32; 4]${close};}`);assert.deepEqual(expression.diagnostics,[],open);
  const type=await runDocs(`fn f(){p!${open}&'static T, [/** docs */ u32; 4]${close};}`);assert.ok(type.diagnostics.length,open);
  const length=await runDocs(`fn f(){p!${open}&'static T, [u32; /** docs */ size()]${close};}`);assert.deepEqual(length.diagnostics,[],open);
 }
});
test('nested macro expression accepts its own prefix doc, not trailing doc',async()=>{
 for(const [open,close] of [['(',')'],['[',']'],['{','}']]) {
  const good=await runDocs(`fn f(){p!${open}one(); (/** doc */ inner!())${close};}`); assert.deepEqual(good.diagnostics,[],open);
  const bad=await runDocs(`fn f(){p!${open}one(); (inner!() /** doc */)${close};}`); assert.ok(bad.diagnostics.length,open);
 }
});

async function runAttributed(s){const p=await parse(s,'rust'); try{return analyze(p.tree,s,'file');}finally{p.dispose();}}
const score=n=>n.score.cognitive;
test('R123-01: declarations and tail literals keep their source rows and owners',async()=>{
 for(const s of ['fn f(){\nextern crate core;\n}', 'fn f(){\nextern crate core as c;\nwork();\n}', 'fn f(){\nextern crate core;\n;\n}', 'fn f(){\n{ extern crate core; }\n}']){
  const p=await runAttributed(s), nodes=walk(p.tree), declaration=nodes.find(n=>n.type==='extern_crate_declaration');
  assert.deepEqual(p.diagnostics,[]); assert.equal(score(declaration),0,s);
  assert.equal(p.ownerByNode.get(declaration),p.functions[0].id); assert.equal(declaration.startPosition.row,1);
  assert.equal(s.slice(declaration.startIndex,declaration.endIndex).startsWith('extern crate'),true);
 }
 const tail=await runAttributed('fn f()->i32{\n42\n}'); const literal=walk(tail.tree).find(n=>n.type==='integer_literal');
 assert.equal(score(literal),0); assert.equal(literal.startPosition.row,1); assert.equal(tail.ownerByNode.get(literal),tail.functions[0].id);
});
test('R123-02: attributed macro arguments retain roles, children, owner and explain positions',async()=>{
 const s='fn f(){\n m!(#[cfg(all())] (a() && b()), #[allow(unused)] c(),);\n}';
 const p=await runAttributed(s), nodes=walk(p.tree), macro=nodes.find(n=>n.type==='macro_invocation'), args=macro.children.filter(n=>n.field==='argument');
 assert.deepEqual(p.diagnostics,[]); assert.deepEqual(args.map(n=>s.slice(n.startIndex,n.endIndex)),['(a() && b())','c()']);
 assert.equal(macro.children.filter(n=>n.type==='attribute_item').length,2);
 assert.equal(new Set(nodes).size,nodes.length); assert.equal(p.ownerByNode.size,nodes.length);
 const op=nodes.find(n=>n.type==='&&'), calls=nodes.filter(n=>n.type==='call_expression');
 assert.equal(score(op),1); assert.deepEqual(calls.map(score),[0,0,0]);
 for(const n of [macro,...args,op,...calls]) {assert.equal(p.ownerByNode.get(n),p.functions[0].id); assert.equal(n.startPosition.row,1); assert.equal(s.slice(n.startIndex,n.endIndex).length,n.endIndex-n.startIndex);}
 assert.equal(op.startIndex,s.indexOf('&&')); assert.equal(s.slice(op.startIndex,op.endIndex),'&&');
 assert.equal(sum(nodes.filter(n=>n.startPosition.row===1)),1);
});
test('R123-02: a cfg attribute does not filter a complete expression',async()=>{
 const s='fn f(){\n m!(#[cfg(any())] /* note */ #[allow(unused)] (a() && b()));\n}', p=await runAttributed(s), nodes=walk(p.tree);
 const macro=nodes.find(n=>n.type==='macro_invocation'), arg=macro.children.find(n=>n.field==='argument'), op=nodes.find(n=>n.type==='&&');
 assert.deepEqual(p.diagnostics,[]); assert.equal(macro.children.filter(n=>n.type==='attribute_item').length,2);
 assert.equal(macro.children.filter(n=>n.type==='block_comment').length,1); assert.equal(p.presentation.comments.length,1);
 assert.equal(s.slice(arg.startIndex,arg.endIndex),'(a() && b())'); assert.equal(score(op),1);
 assert.equal(sum(nodes),1); assert.equal(sum(nodes.filter(n=>n.startPosition.row===1)),1);
 assert.equal(p.ownerByNode.get(op),p.functions[0].id); assert.equal(op.startIndex,s.indexOf('&&'));
});
test('R123-02: attributed module closure is discovered; incomplete lists remain unsupported',async()=>{
 const s='m!(#[cfg(all())] (|| {}));\nfn good(){}', p=await runAttributed(s), nodes=walk(p.tree), macro=nodes.find(n=>n.type==='macro_invocation'), closure=nodes.find(n=>n.type==='closure_expression');
 assert.deepEqual(p.diagnostics,[]); assert.deepEqual(p.functions.map(f=>f.name),['file::(anonymous@1:19)','file::good']);
 assert.deepEqual(p.functions.map(f=>f.id),['["file",0]','["file",1]']);
 assert.equal(p.ownerByNode.get(macro),null); assert.equal(p.ownerByNode.get(closure),p.functions[0].id);
 assert.equal(score(closure),0); assert.equal(closure.startPosition.row,0); assert.equal(p.functions[1].root.startPosition.row,1);
 for(const content of ['#[cfg(all())]','a, #[cfg(all())]','a; => b']) {const q=await runAttributed(`fn f(){m!(${content});}`); assert.ok(q.diagnostics.some(d=>d.code==='rust-unsupported-macro-arguments')); assert.equal(walk(q.tree).find(n=>n.type==='macro_invocation').children.filter(n=>n.field==='argument').length,0);}
});

const walkNodes = node => [node, ...node.children.flatMap(walkNodes)];
test('E08 unsupported macro preserves known local explain and null metrics', async () => {
  const source = 'fn bad(){unknown!(a; => b);}\nfn good(){a();}';
  const fileId = 'negative.rs';
  const parser = await parse(source, 'rust');
  let analysis;
  try {
    assert.equal(parser.tree.rootNode.hasError, false);
    analysis = analyze(parser.tree, source, fileId);
  } finally {
    parser.dispose();
  }
  assert.deepEqual(analysis.functions.map(fn => fn.name), ['negative::bad', 'negative::good']);
  const [bad, good] = analysis.functions;
  const macro = walkNodes(analysis.tree).find(node => node.type === 'macro_invocation');
  assert.deepEqual(macro.score, {cognitive: 0});
  assert.equal(analysis.ownerByNode.get(macro), bad.id);
  assert.equal(analysis.diagnostics[0].owner, bad.id);
  assert.deepEqual(analysis.diagnostics[0].affectedMetrics, ['cognitive', 'halstead']);

  const aggregateResult = aggregate([{fileId, source: {fileId, source}, analysis, diagnostics: []}]);
  const [badResult, goodResult] = aggregateResult.functions;
  assert.deepEqual(badResult.knownScore, {cognitive: 0});
  assert.equal(badResult.byRow.has(1), false);
  assert.deepEqual(badResult.metrics, {cognitive: 0});
  assert.equal(goodResult.id, good.id);
  assert.deepEqual(goodResult.metrics, {cognitive: 0});
  const {report, presented} = makeReport(aggregateResult);
  const explain = markdown(report, presented, aggregateResult, true);
  assert.match(explain, /fn bad\(\)\{unknown!\(a; => b\);\} +(?:\| +— +){4}\| +— \/\/ error:/);
  assert.match(explain, /rust-unsupported-macro-arguments/);
});
