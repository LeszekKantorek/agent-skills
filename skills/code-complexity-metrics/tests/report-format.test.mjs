import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdir, mkdtemp, writeFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {schema, valid} from './schema-validator.mjs';
import {rulesVersion} from '../scripts/rules-version.mjs';
import {readFileSync} from 'node:fs';

const {version} = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

// One style and one shape for the report: snake_case keys, public file entries,
// one summary header in every text format, and {code, message} diagnostics.
const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
const run = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], {cwd, encoding: 'utf8'});
const snakeCase = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

const sources = {
  'good.js': 'export function good(a) {\n  if (a) return 1;\n  return 2;\n}\n',
  'broken.js': 'export function ok(a) { if (a) return 1; return 2; }\nfunction bad(a) {\n  if (a) {\n    return 1 +;\n  }\n  return 2;\n}\n',
  'lib.rs': 'fn first(a: u32) -> u32 { if a > 1 { a } else { 0 } }\nmod m { pub fn second() {} }\n',
  'macro.rs': 'fn f(){unknown!(a; => b);}\n',
  'data.xyz': 'data',
};

async function withDir(body) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics-format-'));
  try {
    for (const [file, source] of Object.entries(sources)) await writeFile(path.join(dir, file), source);
    await body(dir);
  } finally { await rm(dir, {recursive: true, force: true}); }
}

// Every key of every object in a parsed report, with its path.
function keysOf(value, trail = '$') {
  if (Array.isArray(value)) return value.flatMap((item, index) => keysOf(item, `${trail}[${index}]`));
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, item]) => [[key, `${trail}.${key}`], ...keysOf(item, `${trail}.${key}`)]);
}

const cases = {
  empty: [],
  javascript: ['--path', 'good.js'],
  rust: ['--path', 'lib.rs'],
  'parse error': ['--path', 'broken.js'],
  'unsupported macro': ['--path', 'macro.rs'],
  'unsupported language': ['--path', 'data.xyz'],
  mixed: ['--path', '*.js', '--path', '*.rs', '--path', '*.xyz'],
  'filter, exclude and top': ['--path', '*.js', '--path', '*.rs', '--filter', 'good|first|ok', '--exclude', 'first', '--sort', 'cognitive', '--top', '1'],
};

test('every real report is snake_case throughout and valid against the schema', () => withDir(dir => {
  for (const [name, args] of Object.entries(cases)) {
    const result = run(dir, ...args);
    const report = JSON.parse(result.stdout);
    assert.ok(valid(schema, report), name);
    for (const [key, trail] of keysOf(report)) assert.match(key, snakeCase, `${name}: ${trail}`);
    assert.deepEqual(Object.keys(report), ['version', 'rules_version', 'summary', 'files', 'functions', 'diagnostics'], name);
  }
}));

test('files[] holds the path of a location and the two file flags, and no internal field', () => withDir(dir => {
  const report = JSON.parse(run(dir, '--path', '*.js', '--path', 'data.xyz', '--path', path.join(dir, 'lib.rs')).stdout);
  assert.deepEqual(report.files, [
    {path: 'broken.js', analyzed: true, function_discovery_complete: false},
    {path: 'data.xyz', analyzed: false, function_discovery_complete: false},
    {path: 'good.js', analyzed: true, function_discovery_complete: true},
    {path: 'lib.rs', analyzed: true, function_discovery_complete: true},
  ]);
  assert.equal(report.summary.files, report.files.length);
  // The same form as the path of a function location, so that the two can be joined.
  for (const fn of report.functions) assert.ok(report.files.some(file => fn.location.startsWith(`${file.path}:`)), fn.location);
  assert.ok(!JSON.stringify(report).includes('fileId'));
  assert.ok(!JSON.stringify(report).includes(dir.replaceAll('\\', '\\\\')), 'no absolute path leaks into the report');
}));

test('Markdown, --explain and CSV share one summary header, equal to the JSON summary', () => withDir(dir => {
  for (const [name, args] of Object.entries(cases)) {
    const {summary} = JSON.parse(run(dir, ...args).stdout);
    const {files, functions_found: found, functions_selected: selected, functions_presented: shown} = summary;
    let functions = shown === found ? `${found}` : `${shown} of ${found}`;
    if (selected !== found && selected !== shown) functions += ` (${selected} selected)`;
    const expected = `Files: ${files} · Functions: ${functions} · Function discovery: ${summary.function_discovery_complete ? 'complete' : 'incomplete'} · Analysis errors: ${summary.has_errors ? 'yes' : 'no'}`;
    const table = run(dir, ...args, '--format', 'markdown').stdout.split('\n');
    const explain = run(dir, ...args, '--explain').stdout.split('\n');
    const csv = run(dir, ...args, '--format', 'csv').stdout.split('\n');
    assert.equal(table[2], expected, name);
    assert.equal(explain[2], expected, name);
    assert.equal(csv[1], `# ${expected}`, name);
    // The version lines follow the summary in the same order in all three.
    assert.deepEqual(table.slice(3, 8).filter(Boolean), [`Version: ${version}`, `Rules version: ${rulesVersion}`], name);
    assert.deepEqual(explain.slice(3, 8).filter(Boolean), [`Version: ${version}`, `Rules version: ${rulesVersion}`], name);
    assert.deepEqual(csv.slice(2, 4), [`# Version: ${version}`, `# Rules version: ${rulesVersion}`], name);
  }
  const spelled = run(dir, ...cases['filter, exclude and top'], '--explain').stdout;
  assert.doesNotMatch(spelled, /functions found|functions selected|has errors:/);
}));

test('a diagnostic is {code, message, name, location, end_line} and a function error is {code, message}', () => withDir(dir => {
  const result = run(dir, '--path', 'broken.js');
  const report = JSON.parse(result.stdout);
  assert.equal(report.diagnostics.length, 1);
  const [diagnostic] = report.diagnostics;
  assert.deepEqual(Object.keys(diagnostic), ['code', 'message', 'name', 'location', 'end_line']);
  assert.equal(diagnostic.code, 'javascript-parse-error');
  assert.equal(diagnostic.message, 'JavaScript syntax could not be parsed completely.');
  assert.deepEqual([diagnostic.name, diagnostic.location, diagnostic.end_line], ['bad', 'broken.js:4:15', 4]);
  const bad = report.functions.find(fn => fn.name === 'bad');
  assert.deepEqual(bad.error, {code: diagnostic.code, message: diagnostic.message});
  assert.deepEqual(bad.metrics, {cognitive_complexity: null, halstead_volume: null});
  assert.equal(report.functions.find(fn => fn.name === 'ok').error, null);
  // Text for people stays `location: code: message (name)`, and the Error column `code: message`.
  assert.equal(result.stderr, 'broken.js:4:15: javascript-parse-error: JavaScript syntax could not be parsed completely. (bad)\n');
  const row = run(dir, '--path', 'broken.js', '--format', 'csv').stdout.split('\n').find(line => line.startsWith('bad,'));
  assert.equal(row, 'bad,broken.js:2:1,7,,,javascript-parse-error: JavaScript syntax could not be parsed completely.');
  assert.match(run(dir, '--path', 'broken.js', '--format', 'markdown').stdout, /\| bad \| broken\.js:2:1 \| — \| — \| javascript-parse-error: JavaScript syntax could not be parsed completely\. \|/);
  // A diagnostic about a whole file has the path alone as its location.
  const unsupported = JSON.parse(run(dir, '--path', 'data.xyz').stdout).diagnostics;
  assert.deepEqual(unsupported, [{code: 'unsupported-language', message: 'Unsupported language', name: null, location: 'data.xyz', end_line: null}]);
}));

test('every code in the reports is lowercase kebab-case', () => withDir(dir => {
  const codes = new Set();
  const collect = args => {
    const result = run(dir, ...args);
    const report = JSON.parse(result.stdout);
    for (const d of report.diagnostics) codes.add(d.code);
    for (const f of report.functions) if (f.error) codes.add(f.error.code);
    // Global diagnostics (an invalid glob) are on standard error only: `code: message`.
    for (const line of result.stderr.split('\n').filter(Boolean)) codes.add(line.match(/^(?:.*?: )?([a-z]+(?:-[a-z0-9]+)*|[A-Za-z_-]+): /)?.[1]);
  };
  for (const args of Object.values(cases)) collect(args);
  collect(['--path', 'good.js', '--path', 'missing.js']);
  collect(['--path', '[']);
  collect(['--path', 'broken.js', '--path', 'macro.rs']);
  for (const code of ['javascript-parse-error', 'rust-unsupported-macro-arguments', 'unsupported-language', 'read-error']) assert.ok(codes.has(code), code);
  assert.ok(codes.size >= 4);
  for (const code of codes) assert.match(code, /^[a-z]+(-[a-z0-9]+)*$/, String(code));
}));

test('files and functions are sorted by the displayed path', () => withDir(async dir => {
  await mkdir(path.join(dir, 'sub'));
  await writeFile(path.join(dir, 'sub', 'a.js'), 'function s() {}\n');
  await writeFile(path.join(dir, 'Z.js'), 'function z() {}\n');
  const report = JSON.parse(run(dir, '--path', 'sub/a.js', '--path', 'good.js', '--path', 'Z.js', '--path', path.join(dir, 'lib.rs')).stdout);
  assert.deepEqual(report.files.map(file => file.path), ['Z.js', 'good.js', 'lib.rs', 'sub/a.js']);
  assert.deepEqual(report.functions.map(fn => fn.location.split(':')[0]), ['Z.js', 'good.js', 'lib.rs', 'lib.rs', 'sub/a.js']);
  // The summary counts files, whatever --filter, --exclude, --sort and --top present.
  const narrowed = JSON.parse(run(dir, '--path', 'sub/a.js', '--path', 'good.js', '--filter', 'good', '--exclude', 'nothing', '--sort', 'halstead', '--top', '1').stdout);
  assert.equal(narrowed.summary.files, 2);
  assert.equal(narrowed.files.length, 2);
}));
