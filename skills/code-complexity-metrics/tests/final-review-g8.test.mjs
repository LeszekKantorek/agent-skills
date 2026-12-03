import test from 'node:test';
import assert from 'node:assert/strict';
import {spawn, spawnSync} from 'node:child_process';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkPattern} from '../scripts/public-report.mjs';

const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
const run = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], {cwd, encoding: 'utf8'});
const withDirectory = body => async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'g8-'));
  try { await body(dir); } finally { await rm(dir, {recursive: true, force: true}); }
};
// The report of a run; a run with diagnostics exits with 1 and still writes it.
const measure = (dir, ...args) => {
  const result = run(dir, ...args);
  assert.ok(result.stdout, result.stderr);
  return JSON.parse(result.stdout);
};

test('a code point escape above U+10FFFF in a key or identifier keeps its escape', withDirectory(async dir => {
  await writeFile(path.join(dir, 'a.mjs'), String.raw`const o = { '\u{110000}'() {}, \u{110000}x() {}, '\u{D800}'() {}, '\uD83D\uDE00'() {}, '\u{1F600}'() {} };
`);
  const report = measure(dir, '--path', 'a.mjs');
  assert.equal(report.summary.has_errors, false);
  assert.deepEqual(report.diagnostics, []);
  assert.deepEqual(report.functions.map(f => f.name), [
    'o.["\\\\u{110000}"]',
    'o.["\\\\u{110000}x"]',
    "o.['\ud800']",
    'o.[\'😀\']',
    'o.[\'😀\']',
  ]);
  // A lone surrogate is written as a JSON escape and as U+FFFD in UTF-8 text.
  assert.match(run(dir, '--path', 'a.mjs').stdout, /"o\.\['\\ud800'\]"/);
  assert.match(run(dir, '--path', 'a.mjs', '--format', 'csv').stdout, /^o\.\['\uFFFD'\],/m);
}));

test('a numeric entity above U+10FFFF in a pattern stays undecoded', () => {
  for (const pattern of ['&#1114112;', '&#99999999999;', 'a|&#99999999999999999999999;']) {
    assert.deepEqual(checkPattern(pattern), {pattern});
  }
  assert.equal(checkPattern('&#1114111;').pattern, '&#1114111;');
});

test('--filter and --exclude accept an entity above U+10FFFF and select by its text', withDirectory(async dir => {
  await writeFile(path.join(dir, 'a.js'), 'function f() {}\nfunction g() {}\n');
  for (const option of ['--filter', '--exclude']) {
    for (const entity of ['&#1114112;', '&#99999999999;']) {
      const result = run(dir, '--path', 'a.js', option, entity);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stderr, '');
      assert.equal(JSON.parse(result.stdout).summary.functions_selected, option === '--filter' ? 0 : 2);
    }
  }
}));

test('--path needs a non-empty value', withDirectory(async dir => {
  const result = run(dir, '--path', '');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '--path needs a non-empty value\nRun with --help for usage.\n');
  assert.equal(run(dir, '--path', 'a.js', '--path', '').status, 1);
}));

test('a read error names the file by its location only', withDirectory(async dir => {
  for (const file of ['missing.js', 'missing.txt']) {
    const result = run(dir, '--path', file);
    assert.equal(result.status, 1);
    assert.equal(result.stderr, `${file}: read-error: ENOENT: no such file or directory\n`);
  }
}));

test('a reader that closes the pipe early ends the CLI quietly', withDirectory(async dir => {
  let source = '';
  for (let i = 0; i < 3000; i++) source += `function f${i}(a) {\n  if (a) { return ${i}; }\n  return 0;\n}\n`;
  await writeFile(path.join(dir, 'big.js'), source);
  const child = spawn(process.execPath, [cli, '--path', 'big.js', '--explain'], {cwd: dir, stdio: ['ignore', 'pipe', 'pipe']});
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  child.stdout.once('data', () => child.stdout.destroy());
  const [code] = await new Promise(resolve => child.once('close', (...args) => resolve(args)));
  assert.equal(stderr, '');
  assert.equal(code, 0);
}));

test('a byte order mark takes no column in JavaScript', withDirectory(async dir => {
  const source = 'run(() => 2);\nfunction f() { return <b/>; }\nconst g = () => 1;\n';
  await writeFile(path.join(dir, 'plain.js'), source);
  await writeFile(path.join(dir, 'bom.js'), '\uFEFF' + source);
  const plain = measure(dir, '--path', 'plain.js');
  const bom = measure(dir, '--path', 'bom.js');
  assert.deepEqual(bom.functions.map(f => f.name), plain.functions.map(f => f.name));
  assert.deepEqual(bom.functions.map(f => f.location), ['bom.js:1:5', 'bom.js:2:1', 'bom.js:3:11']);
  assert.deepEqual(bom.functions.map(f => f.location.replace('bom', 'plain')), plain.functions.map(f => f.location));
  assert.ok(bom.functions.some(f => f.name === '(anonymous@1:5)'), JSON.stringify(bom.functions.map(f => f.name)));
  assert.deepEqual(bom.diagnostics.map(d => d.location.replace('bom', 'plain')), plain.diagnostics.map(d => d.location));
  assert.equal(bom.diagnostics[0].location, 'bom.js:2:23');
  // The explain output holds no mark and the same text and columns as without it.
  const explain = path => run(dir, '--path', path, '--explain').stdout.replaceAll(path.replace('.js', ''), 'x');
  assert.equal(explain('bom.js').includes('\uFEFF'), false);
  assert.equal(explain('bom.js'), explain('plain.js'));
}));

test('a byte order mark takes no column in Rust', withDirectory(async dir => {
  const source = 'fn f() { let c = |x| x; }\nfn g() { let y = ; }\n';
  await writeFile(path.join(dir, 'plain.rs'), source);
  await writeFile(path.join(dir, 'bom.rs'), '\uFEFF' + source);
  const plain = measure(dir, '--path', 'plain.rs');
  const bom = measure(dir, '--path', 'bom.rs');
  assert.deepEqual(bom.functions.map(f => f.name.replace('bom', 'plain')), plain.functions.map(f => f.name));
  assert.equal(bom.functions[0].location, 'bom.rs:1:1');
  assert.deepEqual(bom.functions.map(f => f.location.replace('bom', 'plain')), plain.functions.map(f => f.location));
  assert.ok(bom.diagnostics.length > 0);
  assert.deepEqual(bom.diagnostics.map(d => d.location.replace('bom', 'plain')), plain.diagnostics.map(d => d.location));
  const explain = path => run(dir, '--path', path, '--explain').stdout.replaceAll(path.replace('.rs', ''), 'x');
  assert.equal(explain('bom.rs').includes('\uFEFF'), false);
  assert.equal(explain('bom.rs'), explain('plain.rs'));
}));

test('--explain of a large file does not slow down with the number of functions', withDirectory(async dir => {
  // Splitting the whole file for every function took about a minute for 8000 functions.
  let source = '';
  for (let i = 0; i < 6000; i++) source += `function f${i}(a, b) {\n  if (a > b) { return a + ${i}; }\n  return b * 2;\n}\n`;
  await writeFile(path.join(dir, 'big.js'), source);
  const result = spawnSync(process.execPath, [cli, '--path', 'big.js', '--explain'], {cwd: dir, encoding: 'utf8', maxBuffer: 1 << 28, timeout: 25000});
  assert.equal(result.status, 0, result.error?.message ?? result.stderr);
  assert.match(result.stdout, /^## f5999 — big\.js:23997:1$/m);
}));

test('--path . names the working directory as . in its read error', withDirectory(async dir => {
  const result = run(dir, '--path', '.');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '.: read-error: Input is not a regular file\n');
}));
