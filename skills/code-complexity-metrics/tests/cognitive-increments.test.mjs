import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from '../scripts/parser.mjs';
import {analyzerFor} from '../scripts/analyzers/registry.mjs';
import {aggregate} from '../scripts/aggregation.mjs';
import {makeReport} from '../scripts/public-report.mjs';
import {assertIncrementSums, incrementsOf} from './cognitive-increments.mjs';

async function analysis(language, source, fileId = 'fixture') {
  const parsed = await parse(source, language);
  try {
    assert.equal(parsed.tree.rootNode.hasError, false, source);
    return analyzerFor(language).analyze(parsed.tree, source, fileId);
  } finally { parsed.dispose(); }
}
const sums = list => list.reduce((sum, [, structural, nesting]) => sum + structural + nesting, 0);

// [node type, structural, nesting, inNestedFunction] per increment, in the order of the walk.
const splitCases = [
  ['rust', 'nesting grows with depth', 'fn f(){if a {if b {if c {}}}}',
    [['if_expression', 1, 0, false], ['if_expression', 1, 1, false], ['if_expression', 1, 2, false]]],
  ['rust', 'else-if is flat, else is structural', 'fn f(){if a {} else if b {} else {}}',
    [['if_expression', 1, 0, false], ['if_expression', 1, 0, false], ['else_clause', 1, 0, false]]],
  ['rust', 'else-if keeps the nesting of its chain only for the first if', 'fn f(){loop {if a {} else if b {} }}',
    [['loop_expression', 1, 0, false], ['if_expression', 1, 1, false], ['if_expression', 1, 0, false]]],
  ['rust', 'logical sequences count changes, never nesting', 'fn f(){if x {a && b || c && d;}}',
    [['if_expression', 1, 0, false], ['&&', 1, 0, false], ['||', 1, 0, false], ['&&', 1, 0, false]]],
  ['rust', 'labeled jumps are structural', "fn f(){'o: loop {if r {break 'o;} else {continue 'o;}}}",
    [['loop_expression', 1, 0, false], ['if_expression', 1, 1, false], ['break_expression', 1, 0, false], ['else_clause', 1, 0, false], ['continue_expression', 1, 0, false]]],
  ['rust', 'let-else and match carry nesting', 'fn f(){if a {let Some(x)=y else {return;}; match x {_=>{}}}}',
    [['if_expression', 1, 0, false], ['let_declaration', 1, 1, false], ['match_expression', 1, 1, false]]],
  ['rust', 'closure and nested function belong to the outer function', 'fn f(){if a {let g=||{if b {}}; fn h(){while c {}}}}',
    [['if_expression', 1, 0, false], ['if_expression', 1, 2, true], ['while_expression', 1, 2, true]]],
  ['rust', 'logical operators inside a closure', 'fn f(){let g=||{a&&b}; c&&d;}',
    [['&&', 1, 0, true], ['&&', 1, 0, false]]],
  ['rust', 'a closure that is an outer function is not nested', 'const F: fn() = || { if a {} };',
    [['if_expression', 1, 0, false]]],
  ['javascript', 'nesting grows with depth', 'function f(){if(a){if(b){}}else if(c){}else{}}',
    [['if_statement', 1, 0, false], ['if_statement', 1, 1, false], ['if_statement', 1, 0, false], ['else_clause', 1, 0, false]]],
  ['javascript', 'logical sequences count changes, never nesting', 'function f(){if(x){a && b || c;}}',
    [['if_statement', 1, 0, false], ['&&', 1, 0, false], ['||', 1, 0, false]]],
  ['javascript', 'labeled jumps are structural', 'function f(){o: for(;;){if(r){break o;}else{continue o;}}}',
    [['for_statement', 1, 0, false], ['if_statement', 1, 1, false], ['break_statement', 1, 0, false], ['else_clause', 1, 0, false], ['continue_statement', 1, 0, false]]],
  ['javascript', 'switch, catch and ternary', 'function f(){switch(x){case 1: try{}catch(e){} } return a?b:c;}',
    [['switch_statement', 1, 0, false], ['catch_clause', 1, 1, false], ['ternary_expression', 1, 0, false]]],
  ['javascript', 'closure and nested function belong to the outer function', 'function f(){if(a){const g=()=>{if(b){}}; function h(){while(c){}}}}',
    [['if_statement', 1, 0, false], ['if_statement', 1, 2, true], ['while_statement', 1, 2, true]]],
  ['javascript', 'logical operators inside a closure', 'function f(){const g=()=>{a&&b; c||d};}',
    [['&&', 1, 0, true], ['||', 1, 0, true]]],
  ['javascript', 'an arrow function that is an outer function is not nested', 'const f=()=>{if(a){const g=()=>{if(b){}}}}',
    [['if_statement', 1, 0, false], ['if_statement', 1, 2, true]]],
  ['javascript', 'a computed method name runs in the enclosing function', 'function f(){class A{[g(a&&b)](){if(x){}}}}',
    [['&&', 1, 0, false], ['if_statement', 1, 1, true]]],
];
for (const [language, name, source, expected] of splitCases) test(`increments ${language}: ${name}`, async () => {
  const p = assertIncrementSums(await analysis(language, source));
  assert.deepEqual(incrementsOf(p), expected);
  const owner = p.functions[0].id;
  assert.equal(sums(expected), [...p.ownerByNode].filter(([, id]) => id === owner).reduce((sum, [n]) => sum + n.score.cognitive, 0));
});

test('increments belong to the outer function of each node', async () => {
  const p = assertIncrementSums(await analysis('rust', 'fn f(){} fn g(){if a {}} fn h(){let c=||{if b {}};}'));
  assert.deepEqual(p.functions.map((f, i) => incrementsOf(p, i)), [[], [['if_expression', 1, 0, false]], [['if_expression', 1, 1, true]]]);
});

test('increments are empty when the function has no decisions', async () => {
  for (const [language, source] of [['rust', 'fn f(){a().b();}'], ['javascript', 'function f(){a().b();}']]) {
    const p = assertIncrementSums(await analysis(language, source));
    assert.deepEqual(p.cognitiveIncrements, []);
  }
});

function file(analysisResult, source, fileId = 'fixture') {
  return {fileId, source: {fileId, source}, analysis: analysisResult, diagnostics: []};
}

test('aggregated records carry increments that add up to the metric', async () => {
  for (const [language, source] of [
    ['rust', 'fn f(){if a {let g=||{if b {}};}} fn h(){a && b || c;}'],
    ['javascript', 'function f(){if(a){const g=()=>{if(b){}};}} function h(){a && b || c;}'],
  ]) {
    const result = aggregate([file(await analysis(language, source), source)]);
    assert.equal(result.diagnostics.length, 0);
    assert.equal(result.functions.length, 2);
    for (const record of result.functions) {
      assert.equal(record.cognitiveIncrements.reduce((sum, i) => sum + i.structural + i.nesting, 0), record.metrics.cognitive);
      assert.ok(record.cognitiveIncrements.every(i => typeof i.type === 'string' && Number.isSafeInteger(i.row) && i.row >= 1));
    }
    assert.deepEqual(result.functions[0].cognitiveIncrements.map(i => [i.structural, i.nesting, i.inNestedFunction]), [[1, 0, false], [1, 2, true]]);
    assert.deepEqual(result.functions[1].cognitiveIncrements.map(i => [i.structural, i.nesting, i.inNestedFunction]), [[1, 0, false], [1, 0, false]]);
  }
});

test('increments on rows masked by a diagnostic are filtered like the score', async () => {
  const source = 'fn f(){\n if a {}\n vec![load(); => count()]; if z {}\n if b {if c {}}\n}';
  const result = aggregate([file(await analysis('rust', source), source)]);
  assert.deepEqual(result.diagnostics.map(d => d.code), ['rust-unsupported-macro-arguments']);
  const [record] = result.functions;
  assert.equal(record.metrics.cognitive, 4);
  assert.deepEqual(record.cognitiveIncrements.map(i => [i.row, i.structural, i.nesting]), [[2, 1, 0], [4, 1, 0], [4, 1, 1]]);
  assert.equal(record.cognitiveIncrements.reduce((sum, i) => sum + i.structural + i.nesting, 0), record.metrics.cognitive);
});

test('the public report does not show the increments', async () => {
  const source = 'fn f(){if a {if b {}}}';
  const result = aggregate([file(await analysis('rust', source), source)]);
  const {report} = makeReport(result);
  assert.equal(report.functions[0].metrics.cognitive_complexity, 3);
  assert.doesNotMatch(JSON.stringify(report), /increment|structural|nesting/i);
});

async function rejected(mutate, language = 'rust', source = 'fn f(){if a {if b {}}}') {
  const analysisResult = await analysis(language, source);
  mutate(analysisResult);
  const result = aggregate([file(analysisResult, source)]);
  assert.equal(result.files[0].analyzed, false);
  assert.equal(result.functions.length, 0);
  assert.equal(result.diagnostics[0].category, 'internal');
}
for (const [label, mutate] of [
  ['missing list', a => delete a.cognitiveIncrements],
  ['not an array', a => { a.cognitiveIncrements = {}; }],
  ['sum differs from the score', a => { a.cognitiveIncrements[0].structural = 2; }],
  ['missing increment', a => { a.cognitiveIncrements.pop(); }],
  ['duplicated increment', a => { a.cognitiveIncrements.push(a.cognitiveIncrements[0]); }],
  ['fractional part', a => { a.cognitiveIncrements[1].nesting = 0.5; }],
  ['negative part', a => { a.cognitiveIncrements[1].structural = 2; a.cognitiveIncrements[1].nesting = -1; }],
  ['empty increment', a => { a.cognitiveIncrements.push({...a.cognitiveIncrements[0], structural: 0, nesting: 0}); }],
  ['non-boolean nested flag', a => { a.cognitiveIncrements[0].inNestedFunction = 'false'; }],
  ['node outside the tree', a => { a.cognitiveIncrements[0].node = {...a.cognitiveIncrements[0].node}; }],
  ['null entry', a => { a.cognitiveIncrements.push(null); }],
]) test(`the analysis contract rejects increments: ${label}`, () => rejected(mutate));
