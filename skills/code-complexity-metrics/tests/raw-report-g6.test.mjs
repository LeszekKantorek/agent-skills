import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
const run = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], {cwd, encoding: 'utf8'});
const control = new RegExp('[\\x00-\\x08\\x0b-\\x1f\\x7f-\\x9f\\u2028\\u2029]');

// RFC 4180 records of a CSV text; a quoted field may hold commas, quotes and line breaks.
function csvRecords(text) {
  const records = []; let record = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { value += '"'; i++; }
      else if (ch === '"') quoted = false;
      else value += ch;
    } else if (ch === '"' && value === '') quoted = true;
    else if (ch === ',') { record.push(value); value = ''; }
    else if (ch === '\n') { record.push(value); records.push(record); record = []; value = ''; }
    else value += ch;
  }
  assert.equal(quoted, false);
  assert.equal(value, '');
  return records;
}
async function withDir(files, body) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics-g6-'));
  try {
    for (const [file, source] of Object.entries(files)) await writeFile(path.join(dir, file), source);
    await body(dir);
  } finally { await rm(dir, {recursive: true, force: true}); }
}

test('JSON carries raw paths and messages: single backslashes after JSON.parse', () => withDir({'a.js': 'function f() {}'}, dir => {
  const file = path.join(dir, 'a.js');
  const result = run(dir, '--path', file);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  // A file entry holds the path as a location does, relative to the working directory and raw.
  assert.deepEqual(report.files, [{path: path.relative(dir, file).replaceAll('\\', '/'), analyzed: true, function_discovery_complete: true}]);
  assert.ok(result.stdout.includes(`"path": ${JSON.stringify(report.files[0].path)}`));
  // A message that quotes an absolute path keeps its single backslashes as well.
  const missing = path.join(dir, 'missing.js');
  const failed = run(dir, '--path', file, '--path', missing);
  const diagnostic = JSON.parse(failed.stdout).diagnostics.find(d => d.code === 'read-error');
  assert.ok(diagnostic.message.includes(path.resolve(missing)), diagnostic.message);
  assert.equal(diagnostic.name, null);
  assert.equal(diagnostic.end_line, null);
  assert.equal(diagnostic.location, path.relative(dir, missing).replaceAll('\\', '/'));
}));

test('a function location is file:line:column and end_line is its last line, in JavaScript and Rust', () => withDir({
  'a.js': 'function one() {}\nfunction many(x) {\n  if (x) {\n    return 1;\n  }\n  return 2;\n}\nconst arrow = () => {\n  return 3;\n};',
  'b.rs': 'fn one() {}\nfn many(x: bool) -> i32 {\n    if x {\n        return 1;\n    }\n    2\n}\n',
  'c.js': 'function crlf() {\r\n  return 1;\r\n}\r\nfunction after() {}\r\n',
}, dir => {
  const result = run(dir, '--path', 'a.js', '--path', 'b.rs', '--path', 'c.js');
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.functions.map(f => [f.name, f.location, f.end_line]), [
    ['one', 'a.js:1:1', 1], ['many', 'a.js:2:1', 7], ['arrow', 'a.js:8:15', 10],
    ['b::one', 'b.rs:1:1', 1], ['b::many', 'b.rs:2:1', 7],
    ['crlf', 'c.js:1:1', 3], ['after', 'c.js:4:1', 4],
  ]);
  // The key order puts end_line right after location; every record has the same shape.
  for (const f of report.functions) assert.deepEqual(Object.keys(f), ['name', 'location', 'end_line', 'metrics', 'halstead_counts', 'error']);
  // Markdown shows the location only.
  const table = run(dir, '--path', 'a.js', '--format', 'markdown').stdout;
  assert.match(table, /^\| many \| a\.js:2:1 \| /m);
  assert.doesNotMatch(table, /End Line|end_line/);
  assert.doesNotMatch(run(dir, '--path', 'a.js', '--explain').stdout, /End Line|end_line/);
}));

test('a diagnostic is located at its error with the error end_line, and at the path alone without a position', () => withDir({
  'a.js': 'function good() {}\nfunction bad() {\n  return <X>\n  </X>;\n}\n',
  'b.xyz': 'data',
}, dir => {
  const result = run(dir, '--path', 'a.js', '--path', 'b.xyz');
  assert.equal(result.status, 1);
  const report = JSON.parse(result.stdout);
  const element = report.diagnostics.find(d => d.message.includes('jsx_element'));
  // The element spans two lines: it starts where the error starts and ends on the last line of the error.
  assert.deepEqual([element.name, element.location, element.end_line], ['bad', 'a.js:3:10', 4]);
  const closing = report.diagnostics.find(d => d.message.includes('jsx_closing_element'));
  assert.deepEqual([closing.location, closing.end_line], ['a.js:4:3', 4]);
  assert.deepEqual(report.diagnostics.find(d => d.name === null), {code: 'unsupported-language', message: 'Unsupported language', name: null, location: 'b.xyz', end_line: null});
  // stderr uses the same locations.
  assert.ok(result.stderr.split('\n').includes('b.xyz: unsupported-language: Unsupported language'), result.stderr);
  assert.match(result.stderr, /^a\.js:3:10: javascript-unsupported-syntax/m);
}));

test('CSV rows align with the header and agree with JSON, including a failed function', () => withDir({
  'a.js': 'function ok() { if (a) b(); }\nconst o = { \'x,"y"\'() {} };\nfunction broken() {\n  return 1 +;\n}\n',
}, dir => {
  const json = JSON.parse(run(dir, '--path', 'a.js').stdout);
  const csv = run(dir, '--path', 'a.js', '--format', 'csv');
  assert.equal(csv.status, 1);
  const records = csvRecords(csv.stdout);
  assert.deepEqual(records.slice(0, 4).map(record => record.length), [1, 1, 1, 1]);
  const [header, ...rows] = records.slice(4);
  assert.deepEqual(header, ['Name', 'Location', 'End Line', 'Cognitive', 'Halstead Volume', 'Error']);
  assert.equal(rows.length, json.functions.length);
  for (const [index, row] of rows.entries()) {
    const f = json.functions[index];
    assert.equal(row.length, header.length, row.join('|'));
    assert.deepEqual(row, [f.name, f.location, String(f.end_line),
      f.error ? '' : String(f.metrics.cognitive_complexity), f.error ? '' : f.metrics.halstead_volume.toFixed(2), f.error ? `${f.error.code}: ${f.error.message}` : 'None']);
  }
  assert.ok(rows.some(row => row[0] === `o.['x,"y"']`));
  const failed = rows.find(row => row[0] === 'broken');
  assert.deepEqual(failed.slice(3, 5), ['', '']);
  assert.match(failed[5], /^javascript-parse-error/);
}));

test('names with delimiters and control characters are safe in every format, and selectable from each', () => withDir({
  'a.js': String.raw`const o = { 'a|b,"c"'() {}, 'two\nlines'() {}, 'esc\x1b[31m'() {}, 'tab\there'() {} };`,
}, dir => {
  const jsonResult = run(dir, '--path', 'a.js');
  assert.equal(jsonResult.status, 0, jsonResult.stderr);
  assert.doesNotMatch(jsonResult.stdout.replaceAll('\n', ''), control, 'JSON text escapes every control character');
  const json = JSON.parse(jsonResult.stdout).functions.map(f => f.name);
  assert.deepEqual(json, [`o.['a|b,"c"']`, "o.['two\nlines']", "o.['esc\x1b[31m']", "o.['tab\there']"]);
  // CSV: quoted per RFC 4180 and equal to the raw name once parsed.
  const csv = run(dir, '--path', 'a.js', '--format', 'csv').stdout;
  const records = csvRecords(csv).slice(5);
  assert.deepEqual(records.map(record => record[0]), json);
  assert.ok(records.every(record => record.length === 6));
  // Markdown: one line per function, a pipe cannot end its cell, and no control character is left.
  const markdown = run(dir, '--path', 'a.js', '--format', 'markdown').stdout;
  assert.doesNotMatch(markdown.replaceAll('\n', ''), control);
  const rows = markdown.split('\n').filter(line => line.startsWith('| o.'));
  assert.equal(rows.length, 4);
  assert.ok(rows[0].startsWith('| o.\\[\'a\\|b,"c"\'\\] | '), rows[0]);
  assert.ok(rows[1].startsWith('| o.\\[\'two&#10;lines\'\\] | '), rows[1]);
  assert.ok(rows[2].startsWith('| o.\\[\'esc&#27;\\[31m\'\\] | '), rows[2]);
  // Every copy of a name selects exactly that function.
  const copies = [json, records.map(record => record[0]), rows.map(row => row.slice(2, row.indexOf(' | ')))];
  for (const names of copies) {
    for (const [index, name] of names.entries()) {
      const selected = run(dir, '--path', 'a.js', '--filter', name);
      assert.equal(selected.status, 0, selected.stderr);
      assert.deepEqual(JSON.parse(selected.stdout).functions.map(f => f.name), [json[index]], name);
    }
  }
  assert.doesNotMatch(run(dir, '--path', 'a.js', '--explain').stdout.replaceAll('\n', ''), control);
}));

test('standard error never carries control characters', () => withDir({'a.js': 'function f() {}'}, dir => {
  const hostile = 'x\x1b\u0085y.js';
  const missing = run(dir, '--path', 'a.js', '--path', hostile);
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /read-error/);
  assert.doesNotMatch(missing.stderr.replaceAll('\n', ''), control);
  assert.ok(missing.stderr.includes('x\\u001B\\u0085y.js'), missing.stderr);
  const usage = run(dir, '--bogus\x1b[31m');
  assert.equal(usage.status, 1);
  assert.doesNotMatch(usage.stderr.replaceAll('\n', ''), control);
  assert.ok(usage.stderr.startsWith('Unknown option --bogus\\u001B[31m'), usage.stderr);
}));
