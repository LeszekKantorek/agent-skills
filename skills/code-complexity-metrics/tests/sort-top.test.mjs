import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, mkdir, writeFile, readFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {rulesVersion} from '../scripts/rules-version.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const cli = path.join(root, 'scripts', 'measure.mjs');
const run = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], {cwd, encoding: 'utf8'});
// The project has a function with an error, so the exit code is 1; the report is still complete.
const output = (cwd, ...args) => { const result = run(cwd, ...args); assert.ok(result.stdout, result.stderr); return result.stdout; };
const json = (cwd, ...args) => JSON.parse(output(cwd, ...args));
const names = (cwd, ...args) => json(cwd, ...args).functions.map(f => f.name);
const markdownNames = text => text.split('\n')
  .filter(line => line.startsWith('| ') && !line.startsWith('| Name |') && !line.startsWith('| ---'))
  .map(line => line.split(' | ')[0].slice(2));
const csvNames = text => text.split('\n').filter(line => line && !line.startsWith('#')).slice(1).map(line => line.split(',')[0]);
const explainNames = text => [...text.matchAll(/^## (.+) — /gm)].map(match => match[1]);
// Every way to list the presented functions, in order.
const everyFormat = (dir, ...args) => ({
  json: names(dir, ...args),
  markdown: markdownNames(output(dir, ...args, '--format', 'markdown')),
  csv: csvNames(output(dir, ...args, '--format', 'csv')),
  explain: explainNames(output(dir, ...args, '--explain')),
});
const agree = (dir, expected, ...args) => {
  for (const [format, actual] of Object.entries(everyFormat(dir, ...args))) {
    assert.deepEqual(actual, expected, `${format}: ${args.join(' ')}`);
  }
};

// File order: alsoOk (an error, so no metrics), low, high, mid, mid2, big, tail.
//   cognitive: -, 0, 6, 1, 1, 1, 0       halstead: -, 0, 7, 3, 3, 79.57, 0
const files = {
  '0bad.js': 'function broken( {\nfunction alsoOk() {}\n',
  'a.js': [
    'function low() {}',
    'function high(a) { if (a) { if (a) { if (a) {} } } }',
    'function mid(a) { if (a) {} }',
    'function mid2(a) { if (a) {} }',
    'function big(a, b) { if (a) { return a + b * 2 - b / a; } return [a, b, a + b, 1, 2, 3]; }',
    'function tail() {}',
  ].join('\n') + '\n',
  'src/lib.rs': 'pub fn run() {}\nmod tests {\n    fn t1() { if true {} }\n    fn t2() { if true { if true {} } }\n}\n',
};
const all = ['alsoOk', 'low', 'high', 'mid', 'mid2', 'big', 'tail'];
const byCognitive = ['high', 'mid', 'mid2', 'big', 'low', 'tail', 'alsoOk'];
const byHalstead = ['big', 'high', 'mid', 'mid2', 'low', 'tail', 'alsoOk'];

async function project() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics-sort-'));
  for (const [file, source] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), {recursive: true});
    await writeFile(path.join(dir, file), source);
  }
  return dir;
}
const withProject = body => async () => {
  const dir = await project();
  try { await body(dir); } finally { await rm(dir, {recursive: true, force: true}); }
};
const js = ['--path', '0bad.js', '--path', 'a.js'];

test('without --sort the order is the file order', withProject(dir => {
  agree(dir, all, ...js);
  agree(dir, all.slice(0, 3), ...js, '--top', '3');
}));

test('--sort cognitive and --sort halstead order descending in every format, ties in file order, nulls last', withProject(dir => {
  agree(dir, byCognitive, ...js, '--sort', 'cognitive');
  agree(dir, byHalstead, ...js, '--sort', 'halstead');
  const report = json(dir, ...js, '--sort', 'halstead');
  const volumes = report.functions.map(f => f.metrics.halstead_volume);
  assert.deepEqual(volumes.slice(-1), [null]);
  assert.deepEqual(volumes.slice(0, -1), [...volumes.slice(0, -1)].sort((a, b) => b - a));
  assert.equal(report.functions.at(-1).error !== null, true);
}));

test('equal metrics keep file order (mid, mid2, big tie on Cognitive; mid, mid2 and low, tail on Halstead)', withProject(dir => {
  assert.deepEqual(names(dir, '--path', 'a.js', '--sort', 'cognitive'), ['high', 'mid', 'mid2', 'big', 'low', 'tail']);
  assert.deepEqual(names(dir, '--path', 'a.js', '--sort', 'halstead').slice(2), ['mid', 'mid2', 'low', 'tail']);
}));

test('--top keeps the first n after --sort, and the first n in file order without it', withProject(dir => {
  agree(dir, byCognitive.slice(0, 2), ...js, '--sort', 'cognitive', '--top', '2');
  agree(dir, byHalstead.slice(0, 1), ...js, '--sort', 'halstead', '--top', '1');
  // A null metric is last, so it appears only when --top reaches it.
  agree(dir, byCognitive, ...js, '--sort', 'cognitive', '--top', '7');
  agree(dir, byCognitive.slice(0, 6), ...js, '--sort', 'cognitive', '--top', '6');
  agree(dir, all.slice(0, 1), ...js, '--top', '1');
}));

test('--top larger than the function count presents everything', withProject(dir => {
  for (const top of ['7', '8', '1000']) {
    agree(dir, byCognitive, ...js, '--sort', 'cognitive', '--top', top);
    agree(dir, all, ...js, '--top', top);
  }
  const report = json(dir, ...js, '--top', '1000');
  assert.equal(report.summary.functions_found, 7);
  assert.equal(report.summary.functions_selected, 7);
  assert.equal(report.summary.functions_presented, 7);
}));

test('--top and --sort apply after --filter and --exclude', withProject(dir => {
  const base = [...js, '--path', 'src/lib.rs'];
  agree(dir, ['high', 'mid'], ...base, '--filter', 'high|mid|mid2|low|big', '--sort', 'cognitive', '--top', '2');
  agree(dir, ['big', 'high'], ...base, '--exclude', 'mid|mid2|low|tail|alsoOk|run|tests', '--sort', 'halstead', '--top', '2');
  agree(dir, ['lib::tests::t2', 'lib::tests::t1'], ...base, '--filter', 'tests', '--sort', 'cognitive', '--top', '5');
  agree(dir, ['lib::tests::t1'], ...base, '--filter', 'tests', '--exclude', 't2', '--sort', 'halstead', '--top', '3');
  // Without --sort, --top takes the first matches in file order.
  agree(dir, ['mid', 'mid2'], ...base, '--filter', 'high|mid|mid2', '--exclude', 'high', '--top', '2');
  agree(dir, ['mid'], ...base, '--filter', 'high|mid|mid2', '--exclude', 'high', '--top', '1');
}));

test('summary counts: found, selected after filter/exclude, presented after --top', withProject(dir => {
  const summary = (...args) => json(dir, ...js, '--path', 'src/lib.rs', ...args).summary;
  const counts = ({functions_found: found, functions_selected: selected, functions_presented: presented}) => [found, selected, presented];
  assert.deepEqual(counts(summary()), [10, 10, 10]);
  assert.deepEqual(counts(summary('--top', '4')), [10, 10, 4]);
  assert.deepEqual(counts(summary('--filter', 'tests')), [10, 2, 2]);
  assert.deepEqual(counts(summary('--exclude', 'tests')), [10, 8, 8]);
  assert.deepEqual(counts(summary('--exclude', 'tests', '--top', '3', '--sort', 'cognitive')), [10, 8, 3]);
  assert.deepEqual(counts(summary('--filter', 'tests', '--top', '5')), [10, 2, 2]);
  assert.deepEqual(counts(summary('--filter', 'missing', '--top', '5')), [10, 0, 0]);
  assert.deepEqual(Object.keys(summary()), ['files', 'functions_found', 'functions_selected', 'functions_presented', 'function_discovery_complete', 'has_errors']);
}));

test('Markdown, CSV and --explain state found, selected and presented', withProject(dir => {
  const args = [...js, '--path', 'src/lib.rs', '--exclude', 'tests', '--sort', 'cognitive', '--top', '3'];
  assert.match(output(dir, ...args, '--format', 'markdown'), /^Files: 3 · Functions: 3 of 10 \(8 selected\) · /m);
  assert.match(output(dir, ...args, '--format', 'csv'), /^# Files: 3 · Functions: 3 of 10 \(8 selected\) · /m);
  assert.match(output(dir, ...args, '--explain'), /^Files: 3; functions found: 10; functions selected: 8; functions presented: 3; /m);
  // Only one limiting step: no parenthesis.
  assert.match(output(dir, ...js, '--top', '3', '--format', 'markdown'), /^Files: 2 · Functions: 3 of 7 · /m);
  assert.match(output(dir, ...js, '--filter', 'high|mid', '--format', 'markdown'), /^Files: 2 · Functions: 2 of 7 · /m);
  assert.match(output(dir, ...js, '--filter', 'high|mid', '--top', '2', '--format', 'markdown'), /^Files: 2 · Functions: 2 of 7 · /m);
}));

test('diagnostics do not depend on --sort and --top', withProject(dir => {
  const plain = run(dir, ...js, '--filter', 'high');
  const limited = run(dir, ...js, '--filter', 'high', '--sort', 'halstead', '--top', '1');
  assert.equal(limited.stderr, plain.stderr);
  assert.deepEqual(JSON.parse(limited.stdout).diagnostics, JSON.parse(plain.stdout).diagnostics);
  assert.ok(JSON.parse(limited.stdout).diagnostics.length > 0);
}));

test('--sort and --top apply to --output files and to --explain sections', withProject(async dir => {
  const args = [...js, '--sort', 'cognitive', '--top', '2'];
  const written = run(dir, ...args, '--format', 'csv', '--output', 'out.csv');
  assert.equal(written.stdout, '');
  assert.deepEqual(csvNames(await readFile(path.join(dir, 'out.csv'), 'utf8')), ['high', 'mid']);
  const explain = output(dir, ...args, '--explain');
  assert.deepEqual(explainNames(explain), ['high', 'mid']);
  // Each section carries its own totals.
  assert.match(explain, /## high — [^\n]+\nCognitive: 6\n/);
  assert.match(explain, /## mid — [^\n]+\nCognitive: 1\n/);
}));

test('every format states the version and the rules version of the code', withProject(dir => {
  assert.equal(json(dir, ...js).rules_version, rulesVersion);
  assert.deepEqual(Object.keys(json(dir, ...js)).slice(0, 3), ['version', 'rules_version', 'summary']);
  assert.match(output(dir, ...js, '--format', 'markdown'), new RegExp(`^Rules version: ${rulesVersion.replaceAll('.', '\\.')}$`, 'm'));
  assert.match(output(dir, ...js, '--format', 'csv'), new RegExp(`^# Rules version: ${rulesVersion.replaceAll('.', '\\.')}$`, 'm'));
  assert.match(output(dir, ...js, '--explain'), new RegExp(`^Rules version: ${rulesVersion.replaceAll('.', '\\.')}$`, 'm'));
  assert.match(output(dir, ...js, '--explain'), /^Version: \S+\n\nRules version: /m);
}));

test('SKILL.md, the rules documents, the schema and the code state the same rules version', async () => {
  const read = file => readFile(path.join(root, file), 'utf8');
  for (const file of ['SKILL.md', 'scripts/rules/generic-metric-rules.md', 'scripts/rules/javascript-metric-rules.md', 'scripts/rules/rust-metric-rules.md']) {
    const versions = [...(await read(file)).matchAll(/Rules version: \*\*([^*]+)\*\*/g)].map(match => match[1]);
    assert.deepEqual(versions, [rulesVersion], file);
  }
  const schema = JSON.parse(await read('references/report-schema.json'));
  assert.equal(schema.properties.rules_version.const, rulesVersion);
  assert.match(rulesVersion, /^\d+\.\d+$/);
});
