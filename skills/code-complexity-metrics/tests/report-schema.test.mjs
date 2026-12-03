import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, cp, writeFile, rm, readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {rulesVersion} from '../scripts/rules-version.mjs';
import {valid, schema, schemaAt} from './schema-validator.mjs';

const pkg = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
const lock = JSON.parse(await readFile(new URL('../package-lock.json', import.meta.url), 'utf8'));
const complete = {
  version: pkg.version,
  rules_version: rulesVersion,
  summary: {files: 1, functions_found: 1, functions_selected: 1, functions_presented: 1, function_discovery_complete: true,
    has_errors: false},
  files: [{path: 'x.js', analyzed: true, function_discovery_complete: true}],
  functions: [{name: 'f', location: 'x.js:1:1', end_line: 1,
    metrics: {cognitive_complexity: 0, halstead_volume: 0},
    halstead_counts: {n1: 0, n2: 0, eta1: 0, eta2: 0}, error: null}],
  diagnostics: [{code: 'x', message: 'x', name: 'f', location: 'x.js:1:1', end_line: 1}],
};
test('schema closes all report objects and validates required fields and types', () => {
  const empty = structuredClone(complete); Object.assign(empty.summary, {files: 0, functions_found: 0, functions_selected: 0, functions_presented: 0}); empty.files = []; empty.functions = []; empty.diagnostics = [];
  const partial = structuredClone(complete); partial.functions[0].error = {code: 'x', message: 'x'}; partial.functions[0].metrics = {cognitive_complexity: null, halstead_volume: null}; partial.functions[0].halstead_counts = null; partial.functions[0].name = '(anonymous@1:1)'; partial.diagnostics[0] = { code: 'x', message: 'x', name: null, location: 'x.js', end_line: null }; partial.summary.has_errors = true;
  for (const report of [empty, complete, partial]) assert.ok(valid(schema, report));
  // Metrics are null exactly when the function has an error.
  for (const [error, metrics, counts] of [[{code: 'x', message: 'x'}, complete.functions[0].metrics, null], [{code: 'x', message: 'x'}, {cognitive_complexity: null, halstead_volume: 0}, null], [null, {cognitive_complexity: null, halstead_volume: null}, complete.functions[0].halstead_counts], [null, complete.functions[0].metrics, null], [{code: 'x', message: 'x'}, complete.functions[0].metrics, complete.functions[0].halstead_counts]]) {
    const r = structuredClone(complete); Object.assign(r.functions[0], {error, metrics, halstead_counts: counts}); assert.equal(valid(schema, r), false, JSON.stringify([error, metrics, counts]));
  }
  for (const name of [null, '']) { const r = structuredClone(complete); r.functions[0].name = name; assert.equal(valid(schema, r), false, String(name)); }
  let count = 0;
  function check(fragment, value, parts) {
    const s = schemaAt(fragment);
    if (s.type === 'array') { if (value.length) check(s.items, value[0], [...parts, 0]); return; }
    if (![s.type].flat().includes('object')) return;
    for (const key of s.required) {
      for (const mutation of ['missing', 'wrong']) {
        const copy = structuredClone(complete); let parent = copy; for (const part of parts) parent = parent[part];
        if (mutation === 'missing') delete parent[key]; else parent[key] = value[key] === null || typeof value[key] === 'string' ? 42 : 'wrong';
        assert.equal(valid(schema, copy), false, `${mutation} ${[...parts, key].join('.')}`);
      }
      count++; check(s.properties[key], value[key], [...parts, key]);
    }
    const copy = structuredClone(complete); let parent = copy; for (const part of parts) parent = parent[part]; parent.extra = true;
    assert.equal(valid(schema, copy), false, `extra ${parts.join('.')}`);
  }
  check(schema, complete, []); assert.equal(count, 32);
  // A function location is file:line:column; a path may hold colons, so the two numbers are read from the right.
  for (const location of [':1:1', 'x:0:1', 'x:1:0', 'x:1:-1', 'x:1:null', 'x', 'x:1', 'x:1:1\n', 'x:1:1\r', 'x:1:1\u2028', 'x:1:1\u2029']) { const r = structuredClone(complete); r.functions[0].location = location; assert.equal(valid(schema, r), false, location); }
  for (const location of ['x:1:1', 'C:/a:b.js:3:9', 'x\ny:1:1', String.raw`C:\a\b.js:1:1`]) { const r = structuredClone(complete); r.functions[0].location = location; assert.ok(valid(schema, r), location); }
  for (const end_line of [0, -1, 1.5, null, '1']) { const r = structuredClone(complete); r.functions[0].end_line = end_line; assert.equal(valid(schema, r), false, String(end_line)); }
  { const r = structuredClone(complete); delete r.functions[0].end_line; assert.equal(valid(schema, r), false, 'end_line is required'); }
  // A diagnostic owned by a function is positioned; one without an owner may be positioned or concern the whole file.
  for (const location of ['x:0:1', 'x:1:0', ':1:1', 'x.js', 'x:1:1\n']) { const r = structuredClone(complete); r.diagnostics[0].location = location; assert.equal(valid(schema, r), false, location); }
  for (const end_line of [null, 0, '1']) { const r = structuredClone(complete); r.diagnostics[0].end_line = end_line; assert.equal(valid(schema, r), false, String(end_line)); }
  for (const [location, end_line] of [['x.js', null], ['x.js:3:5', 3], ['x.js:3:5', 9], ['C:/a:b.js', null]]) { const r = structuredClone(complete); r.diagnostics[0] = { code: 'x', message: 'x', name: null, location, end_line }; assert.ok(valid(schema, r), location); r.diagnostics[0].name = 'f'; assert.equal(valid(schema, r), location === 'x.js:3:5', `${location} ${end_line} with a name`); }
  for (const [location, end_line] of [['', null], ['x.js', 0], ['x.js', '1']]) { const r = structuredClone(complete); r.diagnostics[0] = { code: 'x', message: 'x', name: null, location, end_line }; assert.equal(valid(schema, r), false, location); }
  for (const name of ['f', '(anonymous@1:2)']) { const r = structuredClone(complete); r.diagnostics[0] = { code: 'x', message: 'x', name, location: 'C:/a:b.js:1:2', end_line: 2 }; assert.ok(valid(schema, r)); }
  { const r = structuredClone(complete); r.diagnostics[0] = { code: 'x', message: 'x', name: '', location: 'C:/a:b.js:1:2', end_line: 2 }; assert.equal(valid(schema, r), false, 'empty name'); }
  // A file path has the form of the path in a location: relative to the cwd when possible, raw, any characters but not empty.
  for (const path of ['x.js', 'dir/x.js', '../x.js', '/x.js', 'C:/x.js', String.raw`C:\x.js`, '/x\ny', String.raw`/x\q`]) { const r = structuredClone(complete); r.files[0].path = path; assert.ok(valid(schema, r), path); }
  { const r = structuredClone(complete); r.files[0].path = ''; assert.equal(valid(schema, r), false, 'empty path'); }
  // A code is lowercase kebab-case, in a diagnostic and in a function error.
  for (const code of ['X', 'READ_ERROR', 'read_error', 'Read-error', '-a', 'a-', 'a--b', '']) {
    const r = structuredClone(complete); r.diagnostics[0].code = code; assert.equal(valid(schema, r), false, code);
    const f = structuredClone(complete); f.functions[0].error = {code, message: 'x'}; f.functions[0].metrics = {cognitive_complexity: null, halstead_volume: null}; f.functions[0].halstead_counts = null; assert.equal(valid(schema, f), false, code);
  }
  for (const code of ['x', 'read-error', 'javascript-parse-error', 'rust-unsupported-macro-arguments']) { const r = structuredClone(complete); r.diagnostics[0].code = code; assert.ok(valid(schema, r), code); }
  { const r = structuredClone(complete); r.files[0].fileId = '/x.js'; r.files[0].functionDiscoveryComplete = true; assert.equal(valid(schema, r), false, 'internal camelCase names are not part of the report'); }
  for (const mutate of [r => { r.version = ''; }, r => { r.rules_version = '3.3'; }, r => { delete r.rules_version; }, r => { delete r.summary.functions_selected; }, r => { r.summary.functions_selected = -1; }, r => { r.summary.files = -1; }, r => { r.functions[0].metrics.cognitive_complexity = -1; }, r => { r.functions[0].metrics.halstead_volume = -1; }, r => { r.functions[0].halstead_counts.n1 = 0.5; }, r => { r.functions[0].metrics.statement_count = 1; }, r => { r.functions[0].metrics.cyclomatic_complexity = 1; }, r => { r.functions[0].metrics.fan_in = 1; }, r => { r.functions[0].call_graph = {}; }]) { const r = structuredClone(complete); mutate(r); assert.equal(valid(schema, r), false); }
});
test('CLI uses module package version in all formats independently of cwd', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'schema7-'));
  try {
    await writeFile(path.join(dir, 'package.json'), JSON.stringify({ version: '9.8.7' }));
    await writeFile(path.join(dir, 'good.js'), 'function f(){if(x){work();}}');
    await writeFile(path.join(dir, 'partial.rs'), 'fn f(){unknown!(a; => b);}');
    const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
    assert.equal(pkg.version, schema.properties.version.const); assert.equal(lock.version, pkg.version); assert.equal(lock.packages[''].version, pkg.version);
    for (const args of [[], ['--path', 'good.js'], ['--path', 'partial.rs']]) {
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
      assert.ok(result.stdout, result.stderr); const report = JSON.parse(result.stdout); assert.ok(valid(schema, report), args.join(' ')); assert.equal(report.version, pkg.version);
    }
    for (const args of [['--path', 'good.js', '--format', 'markdown'], ['--path', 'good.js', '--format', 'csv'], ['--path', 'good.js', '--explain']]) {
      const result = spawnSync(process.execPath, [cli, ...args], { cwd: dir, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      const prefix = args.includes('csv') ? '# ' : '';
      const versionLine = `${prefix}Version: ${pkg.version}`;
      assert.deepEqual(result.stdout.split('\n').filter(line => /^(?:# )?Version: /.test(line)), [versionLine]);
      assert.deepEqual(result.stdout.split('\n').filter(line => /^(?:# )?Rules version: /.test(line)), [`${prefix}Rules version: ${rulesVersion}`]);
      assert.ok(!result.stdout.includes('9.8.7'));
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
test('all formats read a changed version from an isolated package', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'version-copy-'));
  try {
    const copy = path.join(dir, 'package'); const cwd = path.join(dir, 'cwd');
    await mkdir(copy); await mkdir(cwd);
    await cp(fileURLToPath(new URL('../scripts', import.meta.url)), path.join(copy, 'scripts'), { recursive: true });
    await cp(fileURLToPath(new URL('../vendor', import.meta.url)), path.join(copy, 'vendor'), { recursive: true });
    await writeFile(path.join(copy, 'package.json'), JSON.stringify({ ...pkg, version: '7.11.13' }));
    await writeFile(path.join(cwd, 'package.json'), JSON.stringify({ version: '9.8.7' }));
    await writeFile(path.join(cwd, 'good.js'), 'function f() {}');
    const cli = path.join(copy, 'scripts', 'measure.mjs');
    const run = args => { const result = spawnSync(process.execPath, [cli, '--path', 'good.js', ...args], { cwd, encoding: 'utf8' }); assert.equal(result.status, 0, result.stderr); return result.stdout; };
    const report = JSON.parse(run([])); assert.equal(valid(schema, report), false); assert.equal(report.version, '7.11.13');
    assert.deepEqual(Object.keys(report), ['version', 'rules_version', 'summary', 'files', 'functions', 'diagnostics']);
    const compact = 'Files: 1 · Functions: 1 · Function discovery: complete · Analysis errors: no';
    for (const args of [['--format', 'markdown'], ['--explain']]) {
      const lines = run(args).split('\n');
      const metadata = compact;
      assert.deepEqual(lines.slice(0, 8), ['# Code Complexity Metrics', '', metadata, '', 'Version: 7.11.13', '', `Rules version: ${rulesVersion}`, '']);
    }
    const lines = run(['--format', 'csv']).split('\n');
    assert.deepEqual(lines.slice(0, 5), ['# Code Complexity Metrics', `# ${compact}`, '# Version: 7.11.13', `# Rules version: ${rulesVersion}`, 'Name,Location,End Line,Cognitive,Halstead Volume,Error']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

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

const skillDir=fileURLToPath(new URL('../',import.meta.url));
const read=async p=>readFile(path.resolve(skillDir,p),'utf8');
test('R07-T1 report version matches package manifest',async()=>{const result=spawnSync(process.execPath,[cli],{encoding:'utf8'});assert.equal(result.status,0);const r=JSON.parse(result.stdout),pkg=JSON.parse(await read('package.json'));assert.equal(r.version,pkg.version);assert.deepEqual(Object.keys(r),['version','rules_version','summary','files','functions','diagnostics']);const files=['SKILL.md','references/generic-metric-rules.md','references/javascript-metric-rules.md','references/rust-metric-rules.md'];const versions=await Promise.all(files.map(async f=>{const match=(await read(f)).match(/Rules version: \*\*([^*]+)\*\*/);assert.ok(match,f);return match[1]}));assert.ok(versions.every(v=>v===versions[0]))});

const root = fileURLToPath(new URL('..', import.meta.url));
test('SKILL.md, the rules documents, the schema and the code state the same rules version', async () => {
  const read = file => readFile(path.join(root, file), 'utf8');
  for (const file of ['SKILL.md', 'references/generic-metric-rules.md', 'references/javascript-metric-rules.md', 'references/rust-metric-rules.md']) {
    const versions = [...(await read(file)).matchAll(/Rules version: \*\*([^*]+)\*\*/g)].map(match => match[1]);
    assert.deepEqual(versions, [rulesVersion], file);
  }
  const schema = JSON.parse(await read('references/report-schema.json'));
  assert.equal(schema.properties.rules_version.const, rulesVersion);
  assert.match(rulesVersion, /^\d+\.\d+$/);
});
