import test from 'node:test';
import assert from 'node:assert/strict';
import {parse} from '../scripts/parser.mjs';
import {analyze} from '../scripts/analyzers/javascript/analyze.mjs';
import {prepare} from '../scripts/analyzers/javascript/analyze-ast.mjs';
import {aggregate} from '../scripts/aggregation.mjs';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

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
      assert.deepEqual(Object.keys(report.functions[0]), ['name', 'location', 'metrics', 'halstead_counts', 'error']);
      assert.equal(report.functions[0].location, `input.js:1:${start + 1}:${fragment.length}`);
      assert.equal(report.functions[0].name, expectedName);
      assert.equal(report.functions[0].metrics.cognitive_complexity, 0);
      assert.equal(filtered.functions.length, 1);
      assert.equal(filtered.functions[0].location, `input.js:1:${start + 1}:${fragment.length}`);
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
