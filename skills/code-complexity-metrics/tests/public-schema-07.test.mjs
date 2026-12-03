import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, cp, mkdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import { schema, schemaAt, valid } from './schema-validator.mjs';
import {rulesVersion} from '../scripts/rules-version.mjs';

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
