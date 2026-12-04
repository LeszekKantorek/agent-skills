import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import os from 'node:os';
import {valid, schema} from './schema-validator.mjs';

const skillDir = fileURLToPath(new URL('..', import.meta.url));
const fixtures = path.join(skillDir, 'tests', 'fixtures', 'triage');
const cli = path.join(skillDir, 'scripts', 'measure.mjs');
const run = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], {cwd, encoding: 'utf8', maxBuffer: 1 << 26});
const json = (cwd, ...args) => {
  const result = run(cwd, ...args);
  assert.ok(result.stdout, result.stderr);
  return JSON.parse(result.stdout);
};
const fixturePaths = ['--path', 'rust/**/*.rs', '--path', 'javascript/**/*.js'];

// ---- the thresholds -------------------------------------------------------------------------

// The `## Thresholds` table of the catalogue as {key: value}.
function thresholdTable(text) {
  const section = text.split(/\r?\n/).slice(text.split(/\r?\n/).findIndex(line => line === '## Thresholds') + 1);
  const end = section.findIndex(line => line.startsWith('## '));
  const rows = (end < 0 ? section : section.slice(0, end)).filter(line => line.startsWith('|'));
  assert.deepEqual(rows.slice(0, 2).map(row => row.split('|').slice(1, -1).map(cell => cell.trim())), [['Key', 'Value', 'Meaning'], ['---', '---:', '---']]);
  const keys = [], table = {};
  for (const row of rows.slice(2)) {
    const [key, value, meaning] = row.split('|').slice(1, -1).map(cell => cell.trim());
    assert.match(key, /^`[a-z_]+`$/, row);
    assert.match(value, /^-?[0-9]+(?:\.[0-9]+)?$/, row);
    assert.ok(meaning, row);
    keys.push(key.slice(1, -1));
    table[key.slice(1, -1)] = Number(value);
  }
  assert.equal(new Set(keys).size, keys.length, 'a key is listed once');
  return table;
}

test('the Thresholds table of the catalogue has exactly the keys and values of the thresholds file', async () => {
  const thresholds = JSON.parse(await readFile(path.join(skillDir, 'scripts', 'triage-thresholds.json'), 'utf8'));
  const table = thresholdTable(await readFile(path.join(skillDir, 'references', 'situations.md'), 'utf8'));
  assert.ok(Object.keys(thresholds).length >= 40);
  assert.deepEqual(table, thresholds);
  assert.deepEqual(Object.keys(table).sort(), Object.keys(thresholds).sort());
});

test('the table reader finds a changed value, a missing key and an extra key', () => {
  const rows = ['| Key | Value | Meaning |', '| --- | ---: | --- |', '| `a_b` | 1 | one |', '| `c` | 0.5 | half |'];
  const text = ['# T', '', '## Thresholds', '', ...rows, '', '## Next', '', '| `z` | 9 | other table |'].join('\r\n');
  assert.deepEqual(thresholdTable(text), {a_b: 1, c: 0.5});
  assert.notDeepEqual(thresholdTable(text.replace('| 0.5 |', '| 0.6 |')), {a_b: 1, c: 0.5});
  assert.notDeepEqual(thresholdTable(text.replace('| `c` | 0.5 | half |\r\n', '')), {a_b: 1, c: 0.5});
  assert.notDeepEqual(thresholdTable(text.replace('| `c` |', '| `d` |')), {a_b: 1, c: 0.5});
});

// ---- the fixtures ---------------------------------------------------------------------------

// [file, function, situations that must be listed, allowed verdicts]; every other function is OK.
const functionCases = [
  ['rust/nested_functions.rs', 'nested_functions::reconcile', ['nested-functions'], ['Act']],
  ['rust/deep_nesting.rs', 'deep_nesting::count_matches', ['deep-nesting'], ['Act']],
  ['rust/hotspot.rs', 'hotspot::shipping_cost', ['hotspot'], ['Act']],
  ['rust/repetition.rs', 'repetition::validate', ['repetition'], ['Act']],
  ['rust/mapping_table.rs', 'mapping_table::http_status_table', ['flat-sequence'], ['Inspect']],
  ['rust/event_dispatch.rs', 'event_dispatch::dispatch', ['flat-sequence'], ['OK', 'Inspect']],
  ['rust/simple.rs', 'simple::average', [], ['OK']],
  ['javascript/nested_functions.js', 'reconcile', ['nested-functions'], ['Act']],
  ['javascript/deep_nesting.js', 'countMatches', ['deep-nesting'], ['Act']],
  ['javascript/hotspot.js', 'shippingCost', ['hotspot'], ['Act']],
  ['javascript/repetition.js', 'validate', ['repetition'], ['Act']],
  ['javascript/mapping_table.js', 'httpStatusTable', ['flat-sequence'], ['Inspect']],
  ['javascript/event_dispatch.js', 'dispatch', ['flat-sequence'], ['OK', 'Inspect']],
  ['javascript/simple.js', 'average', [], ['OK']],
];
// [file, situation, verdict]; every other file is OK.
const moduleCases = [
  ['rust/overloaded_module.rs', 'overloaded-module', 'Act'], ['javascript/overloaded_module.js', 'overloaded-module', 'Act'],
  ['rust/shallow_module.rs', 'shallow-module', 'Inspect'], ['javascript/shallow_module.js', 'shallow-module', 'Inspect'],
];
const fileOf = location => location.replace(/:[0-9]+:[0-9]+$/, '');

test('the fixtures get the verdicts of the catalogue, one population per language, in under 5 s', () => {
  const started = performance.now();
  const report = json(fixtures, '--triage', ...fixturePaths);
  assert.ok(performance.now() - started < 5000, 'the run takes under 5 s');
  assert.equal(report.functions.length, 50);
  assert.deepEqual(report.population.languages.map(l => [l.language, l.functions, l.percentiles_on]), [['javascript', 23, false], ['rust', 27, false]]);
  const named = new Set();
  for (const [file, name, situations, allowed] of functionCases) {
    const found = report.functions.filter(f => fileOf(f.location) === file && f.name === name);
    assert.equal(found.length, 1, `${file} ${name}`);
    const {triage} = found[0];
    assert.ok(allowed.includes(triage.verdict), `${name} is ${triage.verdict}`);
    for (const situation of situations) assert.ok(triage.situations.includes(situation), `${name} lists ${situation}`);
    named.add(found[0]);
  }
  for (const f of report.functions.filter(f => !named.has(f))) assert.equal(f.triage.verdict, 'OK', f.name);
  assert.equal(report.modules.length, 18);
  for (const module of report.modules) {
    const [, situation, verdict] = moduleCases.find(([file]) => file === module.path) ?? [];
    assert.deepEqual(module.situations, situation ? [situation] : [], module.path);
    assert.equal(module.verdict, verdict ?? 'OK', module.path);
  }
});

test('the verdicts do not depend on the order of the files', async () => {
  const listed = await Promise.all(['rust', 'javascript'].map(async dir => (await import('node:fs/promises')).readdir(path.join(fixtures, dir))));
  const files = [...listed[0].map(f => `rust/${f}`), ...listed[1].map(f => `javascript/${f}`)];
  const expected = json(fixtures, '--triage', ...fixturePaths);
  for (const order of [files, [...files].reverse(), [...files.slice(7), ...files.slice(0, 7)]]) {
    assert.deepEqual(json(fixtures, '--triage', ...order.flatMap(file => ['--path', file])), expected);
  }
  assert.deepEqual(json(fixtures, '--triage', ...fixturePaths), expected, 'two runs are identical');
});

test('a language is a population of its own, wherever its files are', () => {
  const rust = json(fixtures, '--triage', '--path', 'rust/**/*.rs');
  const both = json(fixtures, '--triage', ...fixturePaths);
  assert.deepEqual(both.functions.filter(f => f.location.startsWith('rust/')), rust.functions);
  assert.deepEqual(both.population.languages[1], rust.population.languages[0]);
});

// ---- the report ----------------------------------------------------------------------------

test('without --triage the report has no triage fields in any format', () => {
  const report = json(fixtures, ...fixturePaths);
  assert.deepEqual(Object.keys(report), ['version', 'summary', 'files', 'functions', 'diagnostics']);
  for (const f of report.functions) assert.deepEqual(Object.keys(f), ['name', 'location', 'end_line', 'metrics', 'halstead_counts', 'error']);
  const markdown = run(fixtures, ...fixturePaths, '--format', 'markdown').stdout;
  const csv = run(fixtures, ...fixturePaths, '--format', 'csv').stdout;
  const explain = run(fixtures, ...fixturePaths, '--explain').stdout;
  for (const text of [markdown, csv, explain]) assert.doesNotMatch(text, /Population|Verdict|Situations|Modules|Percentile/);
  assert.equal(csv.split('\n').filter(line => line.startsWith('#')).length, 3);
  assert.deepEqual(markdown.split('\n').find(line => line.startsWith('| Name')).split(' | ').length, 5);
});

test('--triage only adds fields: everything else of the report stays', () => {
  const plain = json(fixtures, ...fixturePaths), triaged = json(fixtures, '--triage', ...fixturePaths);
  assert.deepEqual(Object.keys(triaged), ['version', 'summary', 'population', 'files', 'modules', 'functions', 'diagnostics']);
  for (const f of triaged.functions) assert.deepEqual(Object.keys(f).slice(-1), ['triage']);
  delete triaged.population; delete triaged.modules;
  for (const f of triaged.functions) delete f.triage;
  assert.deepEqual(triaged, plain);
});

test('a --triage JSON report is valid against the schema', async () => {
  assert.ok(valid(schema, json(fixtures, '--triage', ...fixturePaths)));
  assert.ok(valid(schema, json(fixtures, '--triage', ...fixturePaths, '--filter', 'reconcile|average', '--top', '1')));
  assert.ok(valid(schema, json(fixtures, '--triage', '--path', 'rust/nothing/**/*.rs')));
  const dir = await mkdtemp(path.join(os.tmpdir(), 'triage-schema-'));
  try {
    await writeFile(path.join(dir, 'bad.js'), 'function broken( {\nfunction alsoOk() {}\n');
    await writeFile(path.join(dir, 'good.js'), 'function f(a) { return a ? 1 : 2; }\n');
    const report = json(dir, '--triage', '--path', '*.js');
    assert.ok(report.functions.some(f => f.error), 'the project has a function with an error');
    assert.ok(valid(schema, report));
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('the schema rejects a triage that does not fit its function', () => {
  const report = json(fixtures, '--triage', '--path', 'rust/simple.rs');
  assert.ok(valid(schema, report));
  const mutations = [
    ['a verdict of null without an error', r => { r.functions[0].triage.verdict = null; }],
    ['an unknown verdict', r => { r.functions[0].triage.verdict = 'Maybe'; }],
    ['an unknown situation', r => { r.functions[0].triage.situations = ['bad-code']; }],
    ['a repeated situation', r => { r.functions[0].triage.situations = ['hotspot', 'hotspot']; }],
    ['a module situation on a function', r => { r.functions[0].triage.situations = ['shallow-module']; }],
    ['a missing signal', r => { delete r.functions[0].triage.scored_rows; }],
    ['an extra signal', r => { r.functions[0].triage.extra = 1; }],
    ['a percentile above 100', r => { r.functions[0].triage.cognitive_percentile = 100.5; }],
    ['a share above 1', r => { r.functions[0].triage.own_nesting_share = 1.5; }],
    ['a missing triage', r => { delete r.functions[0].triage; r.functions[0].extra = 1; }],
    ['an unknown language', r => { r.population.languages[0].language = 'ruby'; }],
    ['a missing population field', r => { delete r.population.complete; }],
    ['an extra population field', r => { r.population.extra = 1; }],
    ['an empty segment', r => { r.population.languages[0].segments[0].segment = ''; }],
    ['a module with a function situation', r => { r.modules[0].situations = ['hotspot']; }],
    ['a module without a verdict', r => { delete r.modules[0].verdict; }],
    ['a module with a null verdict', r => { r.modules[0].verdict = null; }],
    ['a module with an extra key', r => { r.modules[0].extra = 1; }],
  ];
  for (const [label, mutate] of mutations) {
    const copy = structuredClone(report);
    mutate(copy);
    assert.equal(valid(schema, copy), false, label);
  }
  // A function with an error has a verdict of null and nothing else.
  const failed = structuredClone(report);
  Object.assign(failed.functions[0], {error: {code: 'x', message: 'x'}, metrics: {cognitive_complexity: null, halstead_volume: null}, halstead_counts: null});
  assert.equal(valid(schema, failed), false, 'an error with a verdict');
  failed.functions[0].triage = {...failed.functions[0].triage, verdict: null};
  assert.ok(valid(schema, failed));
});

// ---- the population and the percentiles ---------------------------------------------------

// A project of 46 JavaScript functions with Cognitive 0, 1, ..., 44 and 1, and 2 Rust functions.
const cognitives = [...Array(45).keys(), 1];
const percentileOf = (values, value) => Math.round(1000 * values.filter(v => v < value).length / values.length) / 10;
const nearestRank = (values, p) => values.toSorted((a, b) => a - b)[Math.ceil(p / 100 * values.length) - 1];
async function project() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'triage-'));
  for (const dir of ['proj/lib', 'proj/src', 'other']) await mkdir(path.join(root, dir), {recursive: true});
  const many = [...Array(45).keys()].map(i => `function f${i}(a) {${' if (a) {}'.repeat(i)} }`).join('\n') + '\n';
  await writeFile(path.join(root, 'proj/lib/many.js'), many);
  await writeFile(path.join(root, 'proj/top.js'), 'function t(a) { if (a) {} }\n');
  await writeFile(path.join(root, 'proj/src/lib.rs'), 'fn r1() {}\nfn r2(a: bool) { if a {} }\n');
  await writeFile(path.join(root, 'other/b.js'), 'function outside() {}\n');
  return {root, dir: path.join(root, 'proj')};
}
const projectPaths = ['--path', 'lib/**/*.js', '--path', 'top.js', '--path', 'src/**/*.rs'];

test('percentiles are the share with a strictly lower value, and are on from 40 functions', async () => {
  const {root, dir} = await project();
  try {
    const report = json(dir, '--triage', ...projectPaths);
    const [javascript, rust] = report.population.languages;
    assert.deepEqual({...javascript, segments: undefined}, {language: 'javascript', functions: 46, percentiles_on: true,
      cognitive_p50: nearestRank(cognitives, 50), cognitive_p90: nearestRank(cognitives, 90), cognitive_p95: nearestRank(cognitives, 95), segments: undefined});
    assert.deepEqual(javascript.segments, [{segment: '.', functions: 1}, {segment: 'lib', functions: 45}]);
    assert.deepEqual(rust, {language: 'rust', functions: 2, percentiles_on: false, cognitive_p50: null, cognitive_p90: null, cognitive_p95: null, segments: [{segment: 'src', functions: 2}]});
    assert.equal(report.population.min_population, 40);
    assert.equal(report.population.complete, true);
    const f10 = report.functions.find(f => f.name === 'f10').triage;
    assert.equal(f10.cognitive_percentile, percentileOf(cognitives, 10));
    assert.equal(f10.halstead_percentile, percentileOf(cognitives, 10), 'Halstead Volume grows with every added if');
    assert.equal(f10.weight_percentile, f10.cognitive_percentile);
    const f0 = report.functions.find(f => f.name === 'f0').triage;
    assert.equal(f0.cognitive_percentile, 0);
    const r2 = report.functions.find(f => f.name === 'lib::r2').triage;
    assert.deepEqual([r2.cognitive_percentile, r2.halstead_percentile, r2.weight_percentile, r2.row_tokens_percentile], [null, null, null, null]);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('--filter and --top do not change the population, --path and --exclude do', async () => {
  const {root, dir} = await project();
  try {
    const whole = json(dir, '--triage', ...projectPaths);
    const narrowed = json(dir, '--triage', ...projectPaths, '--filter', 'f10', '--top', '1');
    assert.equal(narrowed.functions.length, 1);
    assert.deepEqual(narrowed.population, whole.population);
    assert.deepEqual(narrowed.functions[0], whole.functions.find(f => f.name === 'f10'));
    assert.deepEqual(narrowed.modules, whole.modules.filter(m => m.path === 'lib/many.js'));
    const excluded = json(dir, '--triage', ...projectPaths, '--exclude', 'f0|f1|f2|f3|f4|f5|f6');
    assert.equal(excluded.population.languages[0].functions, 39);
    assert.equal(excluded.population.languages[0].percentiles_on, false);
    assert.equal(excluded.functions.find(f => f.name === 'f10').triage.cognitive_percentile, null);
    assert.equal(excluded.modules.find(m => m.path === 'lib/many.js').functions, 38);
    const fewer = json(dir, '--triage', '--path', 'lib/**/*.js');
    assert.equal(fewer.population.languages[0].functions, 45);
    assert.deepEqual(fewer.population.languages[0].segments, [{segment: 'lib', functions: 45}]);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('a path outside the working directory counts as .., and the paths of the populations are the displayed ones', async () => {
  const {root, dir} = await project();
  try {
    const report = json(dir, '--triage', '--path', '../other/b.js', '--path', 'top.js');
    assert.deepEqual(report.population.languages[0].segments, [{segment: '.', functions: 1}, {segment: '..', functions: 1}]);
    assert.deepEqual(report.modules.map(m => m.path), ['../other/b.js', 'top.js']);
    assert.deepEqual(report.files.map(f => f.path), ['../other/b.js', 'top.js']);
  } finally { await rm(root, {recursive: true, force: true}); }
});

test('a function with an error has no verdict and is not in the population', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'triage-error-'));
  try {
    await writeFile(path.join(dir, 'a.js'), 'function broken( {\nfunction alsoOk() {}\n');
    await writeFile(path.join(dir, 'b.js'), 'function good(a) { if (a) {} }\n');
    const result = run(dir, '--triage', '--path', '*.js');
    assert.equal(result.status, 1);
    const report = JSON.parse(result.stdout);
    const failed = report.functions.filter(f => f.error);
    assert.ok(failed.length > 0);
    for (const f of failed) {
      assert.equal(f.triage.verdict, null);
      assert.deepEqual(f.triage.situations, []);
      assert.ok(Object.values(f.triage).every(value => value === null || (Array.isArray(value) && value.length === 0)), f.name);
    }
    assert.equal(report.population.languages[0].functions, report.functions.length - failed.length);
    assert.equal(report.population.complete, false);
    assert.deepEqual(report.modules.map(m => m.path), ['b.js']);
    const text = run(dir, '--triage', '--path', '*.js', '--format', 'markdown').stdout;
    assert.match(text, /\| alsoOk \| a\.js:2:10 \| — \| — \| — \| — \| — \| — \| javascript-parse-error/);
    const csv = run(dir, '--triage', '--path', '*.js', '--format', 'csv').stdout;
    assert.match(csv, /\nalsoOk,a\.js:2:10,2,,,,,,,javascript-parse-error/);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('a population without functions is described as none', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'triage-empty-'));
  try {
    const report = json(dir, '--triage');
    assert.deepEqual(report.population, {complete: true, min_population: 40, languages: []});
    assert.deepEqual(report.modules, []);
    assert.match(run(dir, '--triage', '--format', 'markdown').stdout, /\nPopulation: none\n/);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

// ---- the order -------------------------------------------------------------------------------

test('--sort triage puts Act before Inspect before OK, then the larger Cognitive, then file order', () => {
  const report = json(fixtures, '--triage', ...fixturePaths, '--sort', 'triage');
  const rank = {Act: 3, Inspect: 2, OK: 1};
  const order = new Map(json(fixtures, '--triage', ...fixturePaths).functions.map((f, index) => [f.location, index]));
  assert.equal(report.functions.length, 50);
  for (let i = 1; i < report.functions.length; i++) {
    const [a, b] = [report.functions[i - 1], report.functions[i]];
    const keys = f => [rank[f.triage.verdict], f.metrics.cognitive_complexity];
    const [ka, kb] = [keys(a), keys(b)];
    assert.ok(ka[0] > kb[0] || (ka[0] === kb[0] && (ka[1] > kb[1] || (ka[1] === kb[1] && order.get(a.location) < order.get(b.location)))), `${a.name} before ${b.name}`);
  }
  assert.deepEqual(report.functions.slice(0, 8).map(f => f.triage.verdict), Array(8).fill('Act'));
  assert.equal(report.functions[0].metrics.cognitive_complexity, 68);
  const top = json(fixtures, '--triage', ...fixturePaths, '--sort', 'triage', '--top', '3');
  assert.deepEqual(top.functions, report.functions.slice(0, 3));
});

test('--sort triage puts the functions with an error last, in file order', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'triage-order-'));
  try {
    await writeFile(path.join(dir, 'a.js'), 'function broken( {\nfunction alsoOk() {}\n');
    await writeFile(path.join(dir, 'b.js'), 'function low(a) { if (a) {} }\nfunction high(a) { if (a) { if (a) {} } }\n');
    const names = json(dir, '--triage', '--path', '*.js', '--sort', 'triage').functions.map(f => f.name);
    assert.equal(names.at(-1), 'alsoOk');
    assert.deepEqual(names.slice(0, 2), ['high', 'low']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('--sort triage keeps the file order of functions with an error, whatever partial score they hide', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'triage-errors-'));
  try {
    const broken = name => `function ${name}(a) {\n  let x = (;\n}\n`;
    const nested = 'function e2(a) {\n  let x = (;\n  if (a) {\n    if (a) {\n      if (a) {}\n    }\n  }\n}\n';
    await writeFile(path.join(dir, 'b.js'), broken('e1') + nested + broken('e3'));
    const report = sort => json(dir, '--triage', '--path', 'b.js', '--sort', sort);
    assert.deepEqual(report('cognitive').functions.map(f => f.name), ['e1', 'e2', 'e3']);
    assert.deepEqual(report('triage').functions.map(f => f.name), ['e1', 'e2', 'e3']);
    assert.deepEqual(report('triage').functions.map(f => f.metrics.cognitive_complexity), [null, null, null]);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

// ---- the text formats ------------------------------------------------------------------------

test('Markdown shows the population, the triage columns and the modules', () => {
  const text = run(fixtures, '--triage', ...fixturePaths, '--format', 'markdown').stdout;
  assert.match(text, /\nPopulation: javascript 23 functions \(javascript 23\), percentiles: off \(23 < 40\) · rust 27 functions \(rust 27\), percentiles: off \(27 < 40\)\n/);
  assert.match(text, /\| Name \| Location \| Cognitive \| Halstead Volume \| Cognitive Percentile \| Halstead Percentile \| Situations \| Verdict \| Error \|\n\| --- \| --- \| ---: \| ---: \| ---: \| ---: \| --- \| --- \| --- \|\n/);
  assert.match(text, /\| countMatches \| javascript\/deep\\_nesting\.js:2:1 \| 68 \| 388\.42 \| — \| — \| deep-nesting \| Act \| None \|\n/);
  assert.match(text, /\n## Modules\n\n\| Module \| Functions \| Cognitive Sum \| Halstead Sum \| Hard Functions \| Thin Functions \| Situations \| Verdict \|\n/);
  assert.match(text, /\| javascript\/overloaded\\_module\.js \| 6 \| 86 \| [0-9.]+ \| 6 \| 0 \| overloaded-module \| Act \|\n/);
  assert.match(text, /\| rust\/shallow\\_module\.rs \| 14 \| 0 \| [0-9.]+ \| 0 \| 14 \| shallow-module \| Inspect \|\n/);
  const filtered = run(fixtures, '--triage', ...fixturePaths, '--filter', 'average', '--format', 'markdown').stdout;
  const rows = filtered.split('\n## Modules\n')[1].split('\n').filter(line => line.startsWith('| ')).slice(2);
  assert.deepEqual(rows.map(row => row.split(' | ')[0]), ['| javascript/simple.js', '| rust/simple.rs'], 'only the modules of the presented functions');
  assert.doesNotMatch(run(fixtures, '--triage', '--path', 'nothing/**/*.rs', '--format', 'markdown').stdout, /## Modules/);
});

test('CSV has a fourth # line with the population and the triage columns', () => {
  const lines = run(fixtures, '--triage', ...fixturePaths, '--format', 'csv').stdout.split('\n');
  assert.deepEqual(lines.filter(line => line.startsWith('#')).map(line => line.split(':')[0]), ['# Code Complexity Metrics', '# Files', '# Version', '# Population']);
  const header = lines[4].split(',');
  assert.deepEqual(header, ['Name', 'Location', 'End Line', 'Cognitive', 'Halstead Volume', 'Cognitive Percentile', 'Halstead Percentile', 'Situations', 'Verdict', 'Error']);
  const rows = lines.slice(5).filter(Boolean).map(line => line.split(','));
  assert.equal(rows.length, 50);
  assert.ok(rows.every(row => row.length === header.length));
  const row = rows.find(r => r[0] === 'repetition::validate');
  assert.deepEqual([row[7], row[8], row[9]], ['do-everything repetition', 'Act', 'None']);
});

test('--explain names the situations and the verdict of each function', () => {
  const text = run(fixtures, '--triage', '--path', 'javascript/hotspot.js', '--path', 'javascript/simple.js', '--explain').stdout;
  assert.match(text, /\nPopulation: javascript 2 functions \(javascript 2\), percentiles: off \(2 < 40\)\n/);
  assert.match(text, /## shippingCost — javascript\/hotspot\.js:2:1\nCognitive: 48\nHalstead Volume: 513\.83 \(N1 = \d+, N2 = \d+, Eta1 = \d+, Eta2 = \d+\)\nSituations: deep-nesting, hotspot\nVerdict: Act\n\n/);
  assert.match(text, /## average — javascript\/simple\.js:2:1\nCognitive: 1\n.*\nSituations: None\nVerdict: OK\n\n/);
});
