import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from '../scripts/parser.mjs';
import {analyze} from '../scripts/analyzers/rust/analyze.mjs';
import {aggregate} from '../scripts/aggregation.mjs';
import {makeReport, markdown} from '../scripts/public-report.mjs';
const walk = node => [node, ...node.children.flatMap(walk)];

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
  const macro = walk(analysis.tree).find(node => node.type === 'macro_invocation');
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
