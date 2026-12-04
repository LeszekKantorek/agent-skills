import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {parse} from '../scripts/parser.mjs';
import {analyze as analyzeRust} from '../scripts/analyzers/rust/analyze.mjs';
import {analyze as analyzeJavascript} from '../scripts/analyzers/javascript/analyze.mjs';
import {assertIncrementSums} from './cognitive-increments.mjs';
import {productionCognitive as score, productionCognitive} from './production-score.mjs';

// Every analysis of this file also proves that the increments add up to the score of each function.
const rust=(...args)=>assertIncrementSums(analyzeRust(...args));
const javascript=(...args)=>assertIncrementSums(analyzeJavascript(...args));

test('decisions and nesting use project rules in both languages',async()=>{
 for (const [lang, flat,nested] of [
  ['javascript','function f(){if(a){} if(b){} if(c){}}','function f(){if(a){if(b){if(c){}}}}'],
  ['rust','fn f(){if a {} if b {} if c {}}','fn f(){if a {if b {if c {}}}}'],
 ]) { assert.equal(await score(flat,lang),3); assert.equal(await score(nested,lang),6); }
});
test('logical sequences add points when operators change',async()=>{
 assert.equal(await score('function f(){return a || b && c || d;}','javascript'),3);
 assert.equal(await score('fn f(){return a || b && c || d;}','rust'),3);
});
test('ternary is a single cognitive decision',async()=>{
 assert.equal(await score('function f(){if(a ? b : c){}}','javascript'),2);
});
test('control flow and nesting rules',async()=>{
 for(const [lang,source,expected] of [
  ['javascript','function f(){if(a){}else if(b){}else{}}',3],
  ['rust','fn f(){if a {} else if b {} else {}}',3],
  ['javascript','function f(){switch(x){case 1:break;case 2:break;default:break;}}',1],
  ['rust','fn f(){match x {1=>{},2=>{},_=>{}}}',1],
  ['javascript','function f(){if(a){const x=()=>{if(b){if(c){}}}}}',8],
  ['rust','fn f(){if a {let x=||{if b {if c {}}};}}',8],
 ]) assert.equal(await score(source,lang),expected,source);
});
test('comments do not change else-if nesting',async()=>{
 assert.equal(await score('function f(){if(a){}else /* x */ if(b){}}','javascript'),2);
});
test('comments in grouping preserve logical sequence',async()=>{
 assert.equal(await score('function f(){return a && (/* x */ b && c);}','javascript'),1);
});
test('Cognitive increases by one per flat decision',async()=>{
 for(const n of [4,8,64]) {
  assert.equal(await score(`function f(){${'if(a){} '.repeat(n)}}`,'javascript'),n);
  assert.equal(await score(`fn f(){${'if a {} '.repeat(n)}}`,'rust'),n);
 }
});
test('logical groups, nullish and optional access',async()=>{
 for(const [expr,cognitive] of [['a && b && c',1],['a || b || c',1],['a && b || c',2],['a && !(b && c)',2]]) {
  assert.equal(await score(`function f(){return ${expr};}`,'javascript'),cognitive);
  assert.equal(await score(`fn f(){return ${expr};}`,'rust'),cognitive);
 }
 assert.equal(await score('function f(){return a ?? b;}','javascript'),0);
 assert.equal(await score('function f(){return a?.b;}','javascript'),0);
});
test('catch, loop, switch and labeled jumps follow profile',async()=>{
 assert.equal(await score('function f(){try{}catch(e){if(a){}}}','javascript'),3);
 assert.equal(await score('function f(){label: while(a){if(b){break label;}}}','javascript'),4);
 assert.equal(await score("fn f(){'label: loop {if b {break 'label;}}}",'rust'),4);
 assert.equal(await score('fn f(){load()?;}','rust'),0);
});

test('equivalent Rust and JS constructions match manually derived Cognitive scores',async()=>{
 const cases=[
  ['function f(){}','fn f(){}',0],
  ['function f(){a().b();}','fn f(){a().b();}',0],
  ['function f(){let [a,b]=pair;}','fn f(){let (a,b)=pair;}',0],
  ['function f(){if(a){x()}else if(b){y()}else{z()}}','fn f(){if a {x();}else if b {y();}else{z();}}',3],
  ['function f(){for(const x of xs){consume(x);}}','fn f(){for x in xs {consume(x);}}',1],
  ['function f(){if(a){const g=()=>{if(b){if(c){work();}}};}}','fn f(){if a {let g=||{if b {if c {work();}}};}}',8],
  ['function f(){function inner(){save();}}','fn f(){fn inner(){save();}}',0],
  ['function f(){return save();}','fn f(){return save();}',0],
 ];
 for(const [js,rs,expected] of cases){assert.equal(await score(js,'javascript'),expected,js);assert.equal(await score(rs,'rust'),expected,rs)}
});
test('comments and literal syntax do not create decisions; interpolation remains code',async()=>{
 assert.equal(await score('function f(){const s="if(x){}"; const r=/if\\(x\\)/; /* if(a){} */}', 'javascript'),0);
 assert.equal(await score('fn f(){let s=r#"if x {}"#; /* if x {} */}', 'rust'),0);
 assert.equal(await score('function f(){const s=`${a ? one() : two()}`;}', 'javascript'),1);
});

const walk=n=>[n,...n.children.flatMap(walk)];
// Each if contributes one point plus its nesting depth.
const nestingCases=[
 ['flat','fn f(){if a{} if b{} if c{}}','function f(){if(a){} if(b){} if(c){}}',3,[1,1,1]],
 ['nested','fn f(){if a{if b{if c{}}}}','function f(){if(a){if(b){if(c){}}}}',6,[1,2,3]],
 ['closure','fn f(){if a{let x=||{if b{if c{}}};}}','function f(){if(a){const x=()=>{if(b){if(c){}}};}}',8,[1,3,4]]
];
for(const [id,rs,js,expected,local] of nestingCases) for(const [language,source] of [['rust',rs],['javascript',js]]) {
 test(`C08-${language}-${id}`,async()=>{
  const q=await parse(source,language);try{
   assert.equal(q.tree.rootNode.hasError,false);const p=(language==='rust'?rust:javascript)(q.tree,source,'c');
   assert.equal(p.functions.length,1);assert.deepEqual(p.diagnostics,[]);
   const owner=p.functions[0].id,nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner);
   const ifs=nodes.filter(n=>['if_expression','if_statement'].includes(n.type));
   assert.deepEqual(ifs.map(n=>n.score.cognitive),local);

   assert.equal(nodes.reduce((sum,n)=>sum+n.score.cognitive,0),expected);
  }finally{q.dispose()}
 });
}

async function check(language,source,expected,callCount,id) {
 const parser=await parse(source,language);
 try {
  assert.equal(parser.tree.rootNode.hasError,false);
  const p=(language==='rust'?rust:javascript)(parser.tree,source,`pair.${language}`);
  assert.equal(p.functions.length,1);assert.deepEqual(p.diagnostics,[]);
  const fn=p.functions[0], nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===fn.id);
  assert.equal(nodes.reduce((sum,n)=>sum+n.score.cognitive,0),expected);

  assert.equal(fn.root.score.cognitive,0);

  const calls=nodes.filter(n=>n.type==='call_expression');
  assert.equal(calls.length,callCount);

  assert.ok(calls.every(n=>n.score.cognitive===0));
  if (id==='if-chain') {
   const controls=nodes.filter(n=>['if_expression','if_statement'].includes(n.type));
   assert.equal(controls.length,2);
   assert.deepEqual(controls.map(n=>n.score),Array(2).fill({cognitive:1}));
   const elses=nodes.filter(n=>n.type==='else_clause' && n.score.cognitive===1);
   assert.equal(elses.length,1);
   assert.deepEqual(elses[0].score,{cognitive:1});
  }
  if (id==='loop') {
   const controls=nodes.filter(n=>['for_expression','for_in_statement'].includes(n.type));
   assert.equal(controls.length,1);
   assert.deepEqual(controls[0].score,{cognitive:1});
  }
  for (const n of nodes.filter(n=>n!==fn.root && ['function_item','function_declaration'].includes(n.type))) {

   assert.equal(n.score.cognitive,0,'nested declaration adds no Cognitive point');

  }
 } finally {parser.dispose()}
}
// Compare Cognitive points and call ownership in equivalent functions.
const pairCases=[
 ['empty','fn f(){}','function f(){}',0,0],
 ['chain','fn f(){a().b();}','function f(){a().b();}',0,2],
 // Two conditions and one else contribute one point each.
 ['if-chain','fn f(){if a{x();}else if b{y();}else{z();}}','function f(){if(a){x();}else if(b){y();}else{z();}}',3,3],
 ['loop','fn f(){for x in xs{consume(x);}}','function f(){for(const x of xs){consume(x);}}',1,1],
 ['nested-function','fn f(){fn inner(){save();}}','function f(){function inner(){save();}}',0,1],
 ['return-call','fn f(){return save();}','function f(){return save();}',0,1]
];
for(const [id,rs,js,expected,calls] of pairCases) test(`P08-${id}`,async()=>{
 await check('rust',rs,expected,calls,id);
 await check('javascript',js,expected,calls,id);
});

// Cognitive: first operator and every change; negation starts a new sequence.
const logicalCases=[
 ['and','a && b && c',[1,0]],
 ['or','a || b || c',[1,0]],
 ['change','a && b || c',[1,1]],
 ['or-and-or','a || b && c || d',[1,1,1]],
 ['and-or-and','a && b || c && d',[1,1,1]],
 ['group','(a && b) && c',[1,0]],
 ['negation','a && !(b && c)',[1,1]]
];
for(const language of ['rust','javascript']) for(const [id,expression,cognitive] of logicalCases) {
 test(`L08-${language}-${id}`,async()=>{
  const source=`${language==='rust'?'fn':'function'} f(){${expression};}`;
  const parser=await parse(source,language);
  try {
   assert.equal(parser.tree.rootNode.hasError,false);
   const p=(language==='rust'?rust:javascript)(parser.tree,source,'logic');
   assert.deepEqual(p.diagnostics,[]);assert.equal(p.functions.length,1);
   const owner=p.functions[0].id;
   const operators=walk(p.tree).filter(n=>['&&','||'].includes(n.type)).sort((a,b)=>a.startIndex-b.startIndex);
   assert.equal(operators.length,cognitive.length);
   assert.deepEqual(operators.map(n=>n.score.cognitive),cognitive);

   assert.ok(operators.every(n=>p.ownerByNode.get(n)===owner));

   const nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner);
   assert.equal(nodes.reduce((sum,n)=>sum+n.score.cognitive,0),cognitive.reduce((a,b)=>a+b,0));

  } finally {parser.dispose()}
 });
}
for(const [language,source] of [
 ['rust','fn f(){a&&b; c&&d; take(e&&f,g&&h); let x=||{i&&j;};}'],
 ['javascript','function f(){a&&b; c&&d; take(e&&f,g&&h); const x=()=>{i&&j;};}']
]) test(`L08-${language}-separate-contexts`,async()=>{
 const parser=await parse(source,language);try{
  assert.equal(parser.tree.rootNode.hasError,false);const p=(language==='rust'?rust:javascript)(parser.tree,source,'logic');
  assert.equal(p.functions.length,1);assert.deepEqual(p.diagnostics,[]);const owner=p.functions[0].id;
  const nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===owner),ops=nodes.filter(n=>n.type==='&&').sort((a,b)=>a.startIndex-b.startIndex);
  assert.deepEqual(ops.map(n=>n.score.cognitive),Array(5).fill(1));
  assert.equal(nodes.reduce((s,n)=>s+n.score.cognitive,0),5);
 }finally{parser.dispose()}
});

for(const [language,source] of [['rust','fn f(){let x=a+b;for x in xs{}}'],['javascript','function f(){let x=a+b;for(const x of xs){}}']]) test(`S08-${language}-implicit-operations`,async()=>{
 const q=await parse(source,language);try{assert.equal(q.tree.rootNode.hasError,false);const p=(language==='rust'?rust:javascript)(q.tree,source,'s');assert.deepEqual(p.diagnostics,[]);assert.equal(p.functions.length,1);
 const nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===p.functions[0].id),binary=nodes.find(n=>n.type==='binary_expression');assert.equal(binary.score.cognitive,0);assert.equal(nodes.filter(n=>n.type==='call_expression').length,0);assert.equal(nodes.reduce((s,n)=>s+n.score.cognitive,0),1);
 }finally{q.dispose()}
});
test('S08-javascript-for-separators',async()=>{const q=await parse('function f(){for(;;){}}','javascript');try{assert.equal(q.tree.rootNode.hasError,false);const p=javascript(q.tree,'function f(){for(;;){}}','s');assert.deepEqual(p.diagnostics,[]);assert.equal(p.functions.length,1);const nodes=walk(p.tree).filter(n=>p.ownerByNode.get(n)===p.functions[0].id);assert.equal(nodes.find(n=>n.type==='for_statement').score.cognitive,1);assert.deepEqual(nodes.filter(n=>n.type==='empty_statement').map(n=>n.score.cognitive),[0,0]);assert.equal(nodes.reduce((s,n)=>s+n.score.cognitive,0),1)}finally{q.dispose()}});

// Independent anchors: one outer contains all written calls and no Cognitive points.
const seed = 0x8c0ffee;
const depths = [1, 2, 4, 8, 16];
const expected = depth => ({
  cognitive: 0, calls: depth, callScores: Array(depth).fill(0),
});
function sourceFor(language, shape, depth) {
  // Fixed seed controls harmless whitespace; no context or value role changes.
  let state = seed;
  const space = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state & 1 ? ' ' : '';
  };
  let expression = shape === 'chain' ? 'start()' : 'x';
  for (let i = shape === 'chain' ? 1 : 0; i < depth; i++) {
    expression = shape === 'chain' ? `${expression}.${space()}next()` : `call(${space()}${expression})`;
  }
  return `${language === 'rust' ? 'fn' : 'function'} f(){${expression};}`;
}
async function inspect(language, shape, depth) {
  const source = sourceFor(language, shape, depth);
  let parsed;
  try {
    parsed = await parse(source, language);
    const p = (language === 'rust' ? rust : javascript)(parsed.tree, source, 'generator');
    if (!Array.isArray(p.functions) || !Array.isArray(p.diagnostics) || !(p.ownerByNode instanceof Map)) {
      throw new TypeError('invalid analyzer result');
    }
    const fn = p.functions[0];
    const nodes = walk(p.tree).filter(n => p.ownerByNode.get(n) === fn?.id);
    const actual = nodes.reduce((sum, n) => sum + n.score.cognitive, 0);
    // Inspect calls under the outer independently of the owner map, so a missing owner cannot hide a call.
    const calls = fn ? walk(fn.root).filter(n => n.type === 'call_expression') : [];
    return {
      source, parseError: parsed.tree.rootNode.hasError, functions: p.functions.length,
      diagnostics: p.diagnostics, actual, calls: calls.length,
      callScores: calls.map(n => n.score.cognitive),
      callOwners: calls.map(n => p.ownerByNode.get(n) === fn.id),
    };
  } catch (error) {
    return {source, error: `${error.name}: ${error.message}`};
  } finally {
    parsed?.dispose();
  }
}
// Include the side of a relation, the score delta and exact local deviations in the identity.
// A smaller candidate is accepted only when it preserves every part of this discrepancy.
function discrepancy(result, depth) {
  if (result.error) return {error: result.error};
  return {
    parseError: result.parseError, functions: result.functions,
    diagnostics: result.diagnostics.map(d => d.code),
    delta: result.actual - expected(depth).cognitive,
    callDelta: result.calls - depth,
    badCalls: result.callScores.flatMap((value, index) => value === 0 ? [] : [[index, value]]),
    wrongOwners: result.callOwners.flatMap((value, index) => value ? [] : [index]),
  };
}
function isCorrect(result, depth) {
  const d = discrepancy(result, depth);
  return !d.error && !d.parseError && d.functions === 1 && d.diagnostics.length === 0 &&
    d.delta === 0 && d.callDelta === 0 && d.badCalls.length === 0 && d.wrongOwners.length === 0;
}
async function evaluate(language, shape, depth, relation) {
  const primary = await inspect(language, shape, depth);
  const transformed = relation ? await inspect(language, shape, depth + 1) : null;
  const difference = transformed && !primary.error && !transformed.error
    ? transformed.actual - primary.actual : null;
  return {depth, primary, transformed, difference};
}
function signature(result) {
  return JSON.stringify({
    primary: discrepancy(result.primary, result.depth),
    transformed: result.transformed ? discrepancy(result.transformed, result.depth + 1) : null,
    difference: result.difference,
  });
}
function passes(result) {
  return isCorrect(result.primary, result.depth) &&
    (!result.transformed || (isCorrect(result.transformed, result.depth + 1) &&
      result.difference === 0));
}
async function recordFailure(id, language, shape, original, relation, testContext) {
  const originalSignature = signature(original);
  let reduced = original;
  for (let candidate = 1; candidate < original.depth; candidate++) {
    const trial = await evaluate(language, shape, candidate, relation);
    if (signature(trial) === originalSignature) { reduced = trial; break; }
  }
  const artifact = {
    seed, language, shape, testId: id, original, reduced,
    expected: Object.fromEntries([['original', original], ['reduced', reduced]].map(([key, value]) => [key, {
      primary: expected(value.depth),
      transformed: relation ? expected(value.depth + 1) : null,
      difference: relation ? 0 : null,
      parseError: false, functions: 1, diagnostics: [], allCallOwners: true,
    }])),
    discrepancy: JSON.parse(originalSignature),
    reducedDiscrepancy: JSON.parse(signature(reduced)),
    reproduce: `node --test --test-name-pattern="^${id}$" skills/code-complexity-metrics/tests/cognitive-scoring.test.mjs`,
  };
  const content = JSON.stringify(artifact, null, 2);
  // A missing or unwritable evidence directory must never replace the behavioral assertion.
  try {
    const dir = process.env.G08_ARTIFACT_DIR || fileURLToPath(new URL('../../../.local/code-complexity-metrics-evidence/', import.meta.url));
    await mkdir(dir, {recursive: true});
    await writeFile(path.join(dir, `${id}-failure.json`), content);
  } catch (error) {
    testContext.diagnostic(`Could not save generator artifact (${error.message}); artifact follows:\n${content}`);
  }
}
function assertVariant(result, depth, label) {
  assert.equal(result.error, undefined, `${label}: analysis succeeds`);
  assert.equal(result.parseError, false, `${label}: accepted parse`);
  assert.equal(result.functions, 1, `${label}: one outer`);
  assert.deepEqual(result.diagnostics, [], `${label}: complete metrics`);
  assert.equal(result.actual, expected(depth).cognitive, `${label}: independent metric anchors`);
  assert.equal(result.calls, depth, `${label}: all written calls retained`);
  assert.deepEqual(result.callOwners, Array(depth).fill(true), `${label}: call ownership`);
  assert.deepEqual(result.callScores, expected(depth).callScores, `${label}: local call contributions`);
}
for (const language of ['rust', 'javascript']) for (const shape of ['chain', 'nested']) for (const depth of depths) {
  const id = `G08-${language}-${shape}-${depth}`;
  test(id, async t => {
    const result = await evaluate(language, shape, depth, false);
    if (!passes(result)) await recordFailure(id, language, shape, result, false, t);
    assertVariant(result.primary, depth, 'primary');
  });
}
// Adding one call preserves the Cognitive score and the caller’s owner.
for (const language of ['rust', 'javascript']) for (const shape of ['chain', 'nested']) {
  const id = `G08-relation-${language}-${shape}`;
  test(id, async t => {
    for (const depth of depths) {
      const result = await evaluate(language, shape, depth, true);
      if (!passes(result)) await recordFailure(id, language, shape, result, true, t);
      assertVariant(result.primary, depth, `primary depth ${depth}`);
      assertVariant(result.transformed, depth + 1, `transformed depth ${depth + 1}`);
      assert.equal(result.difference, 0, `metric difference at depth ${depth}`);
      assert.equal(result.transformed.calls - result.primary.calls, 1, `call difference at depth ${depth}`);
    }
  });
}

async function checkScore(language, source, expected) {
  assert.equal(await productionCognitive(source,language), expected, source);
}
test('R1: Rust let-chains count conjunctions, sequence changes and separate initializers', async()=>{
  for(const [source, expected] of [
    ['fn f(){if let Some(x)=value && x>0 {}}', 2],
    ['fn f(){while let Some(x)=next() && check(x) {consume(x);}}', 2],
    ['fn f(){if let Some(x)=a && x>0 && let Some(y)=b && y>0 {}}', 2],
    ['fn f(){if let Some(x)=a && (x>0 || ready) {}}', 3],
    ['fn f(){if let Some(x)=a && !(ready && other) {}}', 3],
    ['fn f(){if let Some(x)=get(a && b) && ready {}}', 3],
    ['fn f(){let g=||{if let Some(x)=a && ready {}};}', 3],
  ]) await checkScore('rust', source, expected);
});
test('R2: Rust non-block closures score nested control flow', async()=>{
  for(const [source, expected] of [
    ['fn f(){let g=|| return 42;}', 0],
    ['fn f(){let g=|| return load();}', 0],
    ['fn f(){let g=|| (/* comment */ return 42);}', 0],
    ['fn f(){let g=|| return if b {1}else{2};}', 3],
    ['fn f(){let g=|| 42;}', 0],
    ['fn f(){let g=|| {return 42;};}', 0],
    ['fn f(){let g=|| {};}', 0],
    ['fn f(){let g=|| || 42;}', 0],
    ['fn f(){let g=|| loop {};}', 2],
  ]) await checkScore('rust', source, expected);
});
test('R3: Rust items retain the control flow in their initializers', async()=>{
  for(const [source, expected] of [
    ['fn f(){struct S;}', 0],
    ['fn f(){use std::mem;}', 0],
    ['fn f(){type T=i32;}', 0],
    ['fn f(){mod m {}}', 0],
    ['fn f(){trait T {}}', 0],
    ['fn f(){{struct S;}}', 0],
    ['fn f(){let x={struct S;};}', 0],
    ['fn f()->i32{struct S; 42}', 0],
    ['fn f(){fn inner(){}}', 0],
    ['fn f(){const X:i32=1;}', 0],
    ['fn f(){static X:i32=1;}', 0],
    ['fn f(){static mut X:i32=1;}', 0],
    ['fn f(){const X:i32=load();}', 0],
    ['fn f(){const X:i32=1;save();}', 0],
    ['fn f(){const X:i32=if true {1}else{2};}', 2],
    ['fn f(){const X:i32=match true {true=>1,false=>2};}', 1],
    ['fn f(){const X:i32={prepare();calculate()};}', 0],
    ['fn f(){static X:i32={42};}', 0],
  ]) await checkScore('rust', source, expected);
});
test('J1: JavaScript computed method calls add no Cognitive points', async()=>{
  for(const [source, expected] of [
    ['function f(){const x={ [factory()](){} };}', 0],
    ['function f(){class C{[factory()](){}}}', 0],
    ['function f(){const x={ [factory().name()](){} };}', 0],
    ['function f(){const x={ [factory()](){work();} };}', 0],
    ['function f(){const x={ get [factory()](){return 1;} };}', 0],
    ['function f(){const x={ [factory()](x=load()){save();} };}', 0],
    ['const x={ [factory()](){} };', 0],
  ]) await checkScore('javascript', source, expected);
});
test('J2: JavaScript labels and blocks retain nested decisions', async()=>{
  for(const [source, expected] of [
    ['function f(){label:{}}', 0],
    ['function f(){label:{work();}}', 0],
    ['function f(){label:{{work();}}}', 0],
    ['function f(){label:while(a){}}', 1],
    ['function f(){class C{static {}}}', 0],
    ['function f(){class C{static {work();}}}', 0],
    ['function f(){try{}catch(e){}finally{}}', 1],
    ['function f(){switch(x){case 1:{}}}', 1],
    ['function f(){switch(x){default:{}}}', 1],
    ['function f(){switch(x){case 1:{work();}}}', 1],
    ['function f(){switch(x){case 1:{{work();}}}}', 1],
    ['function f(){switch(x){case 1:{}{}}}', 1],
    ['function f(){switch(x){case 1:work();{}{} default:{}{}}}', 1],
    ['function f(){switch(x){case 1:{}{{}}}}', 1],
  ]) await checkScore('javascript', source, expected);
});
test('J3: decisions retain their Cognitive points in standalone expressions', async()=>{
  for(const [language, source, expected] of [
    ['javascript', 'function f(){(()=>{});}', 0],
    ['javascript', 'function f(){(()=>{return 1;});}', 0],
    ['javascript', 'function f(){(()=>{;});}', 0],
    ['javascript', 'function f(){(()=>{work();});}', 0],
    ['javascript', 'function f(){(()=>work());}', 0],
    ['javascript', 'function f(){(()=>{return 1;})();}', 0],
    ['javascript', 'function f(){const g=()=>{return 1;};}', 0],
    ['javascript', 'function f(){1+(()=>{return 1;});}', 0],
    ['javascript', 'function f(){({method(){return 1;}});}', 0],
    ['javascript', 'function f(){({[factory()](){return 1;}});}', 0],
    ['rust', 'fn f(){||{return 1;};}', 0],
    ['rust', 'fn f(){||{work();};}', 0],
    ['rust', 'fn f(){|| 42;}', 0],
    ['rust', 'fn f(){|| work();}', 0],
    ['javascript', 'function f(){(class {});}', 0],
    ['javascript', 'function f(){(class {static {}});}', 0],
    ['javascript', 'function f(){(class {static {;}});}', 0],
    ['javascript', 'function f(){(class {static {if(a){}}});}', 1],
    ['javascript', 'function f(){(class {static {factory();}});}', 0],
    ['javascript', 'function f(){(class {static {x=1;}});}', 0],
    ['javascript', 'function f(){(class {static {x++;}});}', 0],
    ['javascript', 'function f(){a?2:3;}', 1],
    ['javascript', 'function f(){1+(a?2:3);}', 1],
    ['javascript', 'function f(){-(a?2:3);}', 1],
    ['javascript', 'function f(){1+(a?(b?2:3):4);}', 3],
    ['javascript', 'function f(){({x:a?1:2});}', 1],
    ['javascript', 'function f(){(class {static {a?1:2;}});}', 1],
    ['javascript', 'function f(){(class {static {1+(a?1:2);}});}', 1],
    ['javascript', 'function f(){(class {static {const x=a?1:2;}});}', 1],
    ['javascript', 'function f(){({[a?1:2](){}});}', 1],
    ['javascript', 'function f(){({method(){a?1:2;}});}', 2],
    ['rust', 'fn f(){1+if b {1}else{2};}', 2],
    ['rust', 'fn f(){1+{if b {1}else{2}};}', 2],
    ['rust', 'fn f(){1+{42};}', 0],
  ]) await checkScore(language, source, expected);
});
