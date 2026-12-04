import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from '../scripts/parser.mjs';
import {analyzerFor} from '../scripts/analyzers/registry.mjs';
import {aggregate} from '../scripts/aggregation.mjs';

async function analysis(language, source, fileId = 'fixture') {
  const parsed = await parse(source, language);
  try {
    assert.equal(parsed.tree.rootNode.hasError, false, source);
    return analyzerFor(language).analyze(parsed.tree, source, fileId);
  } finally { parsed.dispose(); }
}
const file = (analysisResult, source, fileId = 'fixture') => ({fileId, source: {fileId, source}, analysis: analysisResult, diagnostics: []});
// The facts of the first function of a source, with the expressions as [text, points].
async function factsOf(language, source) {
  const p = await analysis(language, source);
  const {functionDepth, conditionOperators, expressions} = p.treeFacts.get(p.functions[0].id);
  return {functionDepth, conditionOperators, expressions: expressions.map(e => [source.slice(e.startIndex, e.endIndex), e.points])};
}

// [language, label, source, function depth, condition operators, expressions]
const cases = [
  ['rust', 'a plain function', 'fn f(){ let x = 1; }', 0, 0, []],
  ['rust', 'a closure in a closure', 'fn f(){ let a = |x| { let b = |y| y; b(x) }; }', 2, 0, []],
  ['rust', 'a nested fn item counts as a function', 'fn f(){ fn g(){ fn h(){} } }', 2, 0, []],
  ['rust', 'a chain counts every operator', 'fn f(a: bool){ if a && a || a && a {} }', 0, 3, []],
  ['rust', 'parentheses do not break a chain', 'fn f(a: bool){ let _ = a && (a || a) && a; }', 0, 3, []],
  ['rust', 'the largest of separate chains', 'fn f(a: bool){ let _ = a && a; let _ = a || a || a; }', 0, 2, []],
  ['rust', 'a statement if is not an expression', 'fn f(a: bool){ if a { if a {} } }', 0, 0, []],
  ['rust', 'a value if with a nested value match', 'fn f(a: i32){ let _ = if a > 1 { match a { _ => 1 } } else { 2 }; }', 0, 0,
    [['if a > 1 { match a { _ => 1 } } else { 2 }', 4]]],
  ['rust', 'an expression stops at its closure', 'fn f(a: bool){ let _ = || if a { 1 } else { 2 }; }', 1, 0, [['if a { 1 } else { 2 }', 3]]],
  ['javascript', 'a plain function', 'function f(){ return 1; }', 0, 0, []],
  ['javascript', 'a callback in a callback', 'function f(){ a(() => { b(function () { c(() => 1); }); }); }', 3, 0, []],
  ['javascript', 'a method counts as a function', 'function f(){ return { m() { return () => 1; } }; }', 2, 0, []],
  ['javascript', 'a chain counts every operator', 'function f(a){ return a && a || a && a; }', 0, 3, []],
  ['javascript', 'a nested ternary is one expression', 'function f(a){ return a ? (a ? 1 : 2) : 3; }', 0, 0, [['a ? (a ? 1 : 2) : 3', 3]]],
  ['javascript', 'two ternaries in a row are two expressions', 'function f(a){ const x = a ? 1 : 2; const y = a ? 3 : 4; }', 0, 0,
    [['a ? 1 : 2', 1], ['a ? 3 : 4', 1]]],
  ['javascript', 'an if statement is not an expression', 'function f(a){ if (a) { return a ? 1 : 2; } }', 0, 0, [['a ? 1 : 2', 2]]],
];
for (const [language, label, source, functionDepth, conditionOperators, expressions] of cases) {
  test(`tree facts ${language}: ${label}`, async () => {
    assert.deepEqual(await factsOf(language, source), {functionDepth, conditionOperators, expressions});
  });
}

test('every outer function has tree facts, and the public report does not show them', async () => {
  const source = 'function a(){ if (x) {} }\nfunction b(){}\n';
  const p = await analysis('javascript', source);
  assert.deepEqual([...p.treeFacts.keys()], p.functions.map(f => f.id));
  const result = aggregate([file(p, source)]);
  assert.deepEqual(result.functions[0].treeFacts, {functionDepth: 0, conditionOperators: 0, expressions: []});
});

async function rejected(mutate, language = 'javascript', source = 'function f(a){ return a ? 1 : 2; }') {
  const analysisResult = await analysis(language, source);
  mutate(analysisResult);
  const result = aggregate([file(analysisResult, source)]);
  assert.equal(result.files[0].analyzed, false);
  assert.equal(result.functions.length, 0);
  assert.equal(result.diagnostics[0].category, 'internal');
}
const only = a => a.treeFacts.get(a.functions[0].id);
for (const [label, mutate] of [
  ['missing', a => delete a.treeFacts],
  ['not a map', a => { a.treeFacts = {}; }],
  ['a function without facts', a => a.treeFacts.clear()],
  ['facts of an unknown function', a => a.treeFacts.set('unknown', only(a))],
  ['null facts', a => a.treeFacts.set(a.functions[0].id, null)],
  ['a negative depth', a => { only(a).functionDepth = -1; }],
  ['a fractional operator count', a => { only(a).conditionOperators = 0.5; }],
  ['expressions that are not a list', a => { only(a).expressions = {}; }],
  ['an expression without points', a => { only(a).expressions[0].points = 0; }],
  ['an expression that ends before it starts', a => { Object.assign(only(a).expressions[0], {startIndex: 5, endIndex: 4}); }],
  ['an expression beyond the source', a => { only(a).expressions[0].endIndex = 10000; }],
  ['a null expression', a => { only(a).expressions.push(null); }],
]) test(`the analysis contract rejects tree facts: ${label}`, () => rejected(mutate));
