import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {mkdtemp, writeFile, rm} from 'node:fs/promises';
import os from 'node:os';
import {makeReport, markdown, diagnosticText, json, csv, escapeControls} from '../scripts/public-report.mjs';
import {explainRow} from './explain-rows.mjs';

// Decode the table syntax emitted by the renderer, including escaped pipes.
function mdCells(line) {
  const cells = []; let part = '';
  for (let i = 1; i < line.length; i++) {
    if (line[i] === '\\' && i + 1 < line.length) { part += line[i] + line[++i]; continue; }
    if (line[i] === '|') { cells.push(part.trim()); part = ''; } else part += line[i];
  }
  return cells.map(s => s.replace(/\\([\\`*_\[\]()|!~#+.\-])/g, '$1')
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));
}
// Every control character, line and paragraph separator; a terminal may still show a line feed.
const controlCharacters = new RegExp('[\\x00-\\x1f\\x7f-\\x9f\\u2028\\u2029]');
const terminalControls = new RegExp('[\\x00-\\x09\\x0b-\\x1f\\x7f-\\x9f\\u2028\\u2029]');
// RFC 4180 records of a whole CSV text; a quoted field may hold commas, quotes and line breaks.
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
  assert.equal(quoted, false); assert.equal(value, ''); assert.deepEqual(record, []);
  return records;
}
function fixture(name = '  a\n\\n\r\t\x00\x7f\x85\u2028\u2029|,"`<&amp;  ') {
  const fileId = path.join(process.cwd(), 'a\n\\n\t\x01|,`&.js');
  const source = 'function x(){\r\n  return 1;\r\n}';
  const record = { id: 'id', fileId, name, rootRange: { startIndex: 0, endIndex: source.length, startPosition: { row: 0, column: 0 }, endPosition: { row: 2, column: 1 } }, metrics: { cognitive: 2 }, byRow: new Map([[2, { cognitive: 2 }]]), halstead: {volume: 0, n1: 0, n2: 0, eta1: 0, eta2: 0}, halsteadOccurrences: [] };
  return { functions: [record], files: [{ fileId, analyzed: true, functionDiscoveryComplete: true }], diagnostics: [{ owner: 'id', fileId, code: 'E\n\\n', message: '"|`<&\t\x01', category: 'parse' }], sources: new Map([[fileId, { source }]]), presentation: new Map([[fileId, { comments: [], lineAnnotations: [{ contentEndIndex: 13, endIndex: 13 }, { contentEndIndex: 26, endIndex: 26 }, { contentEndIndex: source.length, endIndex: source.length }] }]]), hasErrors: true, functionDiscoveryComplete: true };
}
test('every format encodes the same raw values once for its own syntax', () => {
  const aggregate = fixture();
  const prepared = makeReport(aggregate);
  const json = JSON.parse(JSON.stringify(prepared.report));
  // JSON holds the raw values: JSON.stringify is the only escaping.
  const rawName = fixture().functions[0].name;
  const expectedName = rawName;
  assert.equal(json.functions[0].name, expectedName);
  assert.deepEqual(json.functions[0].metrics, { cognitive_complexity: 2, halstead_volume: 0 });
  assert.equal(json.functions[0].end_line, 3);
  assert.deepEqual([json.diagnostics[0].code, json.diagnostics[0].message], ['E\n\\n', '"|`<&\t\x01']);
  assert.equal(json.diagnostics[0].name, expectedName);
  // A file entry holds the path in the form of a location, and no internal field.
  assert.deepEqual(Object.keys(json.files[0]), ['path', 'analyzed', 'function_discovery_complete']);
  assert.ok(json.functions[0].location.startsWith(`${json.files[0].path}:`));
  // The name holds a backslash, which Windows reads as a separator and shows as a slash.
  assert.match(json.files[0].path, /^a\n[\\/]n\t\x01\|,`&\.js$/);
  const text = JSON.stringify(prepared.report);
  assert.match(text, /a\\n(?:\\\\|\/)n\\t\\u0001\|,`&\.js/, 'the path is escaped once, as JSON');
  const md = markdown(prepared.report, prepared.presented, aggregate);
  // A control character would break the row or heading: Markdown writes numeric references instead.
  assert.doesNotMatch(md.replace(/\n/g, ''), controlCharacters);
  const cells = mdCells(md.split('\n')[10]);
  assert.deepEqual(cells.slice(0, 2), [expectedName, json.functions[0].location]);
  const records = csvRecords(csv(prepared.report));
  assert.equal(records.length, 6);
  assert.deepEqual(records[4], ['Name', 'Location', 'End Line', 'Cognitive', 'Halstead Volume', 'Error']);
  // CSV is RFC 4180: the name has quotes, commas and line breaks and still parses back to itself.
  assert.deepEqual(records[5].slice(0, 3), [expectedName, json.functions[0].location, '3']);
  const explain = markdown(prepared.report, prepared.presented, aggregate, true);
  const header = explain.split('\n').find(line => line.startsWith('## '));
  const [name, location] = header.slice(3).split(' — ');
  assert.deepEqual(mdCells(`| ${name} | ${location} |`).slice(0, 2), [expectedName, json.functions[0].location]);
  const rows = explain.split(/\r?\n/u).map(explainRow).filter(Boolean);
  assert.deepEqual(rows.map(row => [row.fragment, row.cognitive]), [
    ['function x(){', 0], ['  return 1;', 2], ['}', 0],
  ]);
  assert.match(explain, /function x\(\)\{[^\r\n]+\r\n {2}return 1;[^\r\n]+\r\n\}/u);
  // A terminal gets one line per diagnostic: control characters are escaped, backslashes are not doubled.
  const lines = diagnosticText(prepared.report);
  assert.doesNotMatch(lines, terminalControls);
  assert.equal(lines, escapeControls(`${json.diagnostics[0].location}: ${json.diagnostics[0].code}: ${json.diagnostics[0].message} (${expectedName})`));
  assert.ok(lines.includes('E\\n\\n: "|`<&\\t\\u0001 (  a\\n\\n\\r\\t\\u0000\\u007F\\u0085\\u2028\\u2029|,"`<&amp;  )'));
  assert.equal(markdown(prepared.report, prepared.presented, aggregate), md);
  assert.deepEqual(csvRecords(csv(prepared.report)), records);
  // A pattern is compared with the raw name: JSON and CSV copies are raw, a Markdown copy is decoded.
  assert.equal(makeReport(fixture('  a\n.rest'), '  a\n').report.functions.length, 1);
  assert.equal(makeReport(fixture('  a\n.rest'), '&#32;&#32;a&#10;').report.functions.length, 1);
  assert.equal(makeReport(fixture('  a\n.rest'), String.raw`  a\n`).report.functions.length, 0, 'JSON text is not a name');
  assert.equal(makeReport(fixture('  a\n.rest'), '  a').report.functions.length, 0);
});
test('Markdown preserves empty, whitespace, literal entities, and backslashes next to pipes', () => {
  for (const name of ['', ' ', '  ', ' &#32; ', '\u00a0\u2002 a\u202fb \u2002\u202f', '\u00a0\u2002\u202f', String.raw`\|`, String.raw`\\|tail`, String.raw`a|\|b`]) {
    const aggregate = fixture(name); const result = makeReport(aggregate);
    const line = markdown(result.report, result.presented, aggregate).split('\n')[10];
    assert.equal(mdCells(line)[0], name);
  }
});
test('Markdown leaves underscores inside function names legible in raw output', () => {
  for (const [name, encoded] of [
    ['poll_shutdown', 'poll_shutdown'],
    ['foo__bar', 'foo__bar'],
    ['próba_żółć', 'próba_żółć'],
    ['_poll_shutdown_', '\\_poll_shutdown\\_'],
    ['__private__', '\\_\\_private\\_\\_'],
  ]) {
    const aggregate = fixture(name);
    const {report, presented} = makeReport(aggregate);
    const table = markdown(report, presented, aggregate);
    const explain = markdown(report, presented, aggregate, true);
    assert.ok(table.includes('| ' + encoded + ' |'));
    assert.ok(explain.includes('## ' + encoded + ' — '));
    assert.ok(explain.includes('(' + encoded + ')'));
  }
});
test('explain heading uses one raw delimiter even when either field contains it', () => {
  const aggregate = fixture('name — part & #8212;');
  const original = aggregate.functions[0];
  const fileId = 'path — part.js';
  original.fileId = fileId;
  aggregate.sources.set(fileId, aggregate.sources.values().next().value);
  aggregate.presentation.set(fileId, aggregate.presentation.values().next().value);
  const result = makeReport(aggregate);
  const heading = markdown(result.report, result.presented, aggregate, true).split('\n').find(line => line.startsWith('## '));
  const parts = heading.slice(3).split(' — ');
  assert.equal(parts.length, 2);
  assert.deepEqual(mdCells(`| ${parts[0]} | ${parts[1]} |`).slice(0, 2), [result.report.functions[0].name, result.report.functions[0].location]);
});
test('diagnostic paths cannot begin a nested Markdown block', () => {
  for (const fileId of ['- bad.js', '+ bad.js', '1. bad.js', '23) bad.js', '* bad.js', '> bad.js', '# bad.js', '` bad.js', '~ bad.js', '    bad.js']) {
    const aggregate = fixture();
    aggregate.diagnostics = [{ owner: null, fileId, code: 'E', message: 'problem', category: 'parse' }];
    const result = makeReport(aggregate);
    const line = markdown(result.report, result.presented, aggregate, true).split('\n').find(line => line.startsWith('- '));
    assert.equal(mdCells(`| ${line.slice(2)} |`)[0], `${result.report.diagnostics[0].location}: E: problem`);
    assert.doesNotMatch(line, /^- (?:[-+*] |\d+[.)] )/);
  }
});
test('diagnostics sort by path, raw code and message, name and retain duplicates', () => {
  const base = fixture('z');
  const diagnostics = ['\n', '\\n', '\n'].map(message => ({ owner: 'id', code: '', message, category: 'parse' }));
  const result = makeReport({ ...base, diagnostics });
  // Raw text sorts by code unit: a line feed sorts before a backslash.
  assert.deepEqual(result.report.diagnostics.map(d => d.message), ['\n', '\n', '\\n']);
  const first = { ...base.functions[0], id: 'first', name: '\n', fileId: 'x\n' };
  const second = { ...base.functions[0], id: 'second', name: '\\n', fileId: 'x\\n' };
  const ds = [first, second].map(f => ({ owner: f.id, code: 'same', message: '', category: 'parse' }));
  const out = makeReport({ ...base, functions: [first, second], diagnostics: ds });
  assert.deepEqual(out.report.diagnostics.map(d => d.name), ['\n', '\\n']);
});
test('control characters stay raw in JSON and CSV, become references in Markdown and escapes on a terminal', () => {
  const controls = Array.from({ length: 32 }, (_, i) => String.fromCharCode(i)).join('')
    + Array.from({ length: 33 }, (_, i) => String.fromCharCode(i + 0x7f)).join('') + String.fromCharCode(0x2028, 0x2029);
  const escaped = [...controls].map(c => ({ '\r': '\\r', '\n': '\\n', '\t': '\\t' })[c]
    ?? `\\u${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`).join('');
  const input = fixture(controls);
  input.diagnostics.push({ owner: 'id', code: 'fatal\n\\n', message: controls, category: 'internal' });
  const {report, presented} = makeReport(input);
  assert.equal(report.functions[0].name, controls);
  const d = report.diagnostics.find(d => d.code.startsWith('fatal'));
  assert.deepEqual([d.code, d.message], ['fatal\n\\n', controls]);
  assert.equal(d.name, controls);
  // JSON text escapes every control character itself.
  assert.doesNotMatch(json(report).replaceAll('\n', ''), controlCharacters);
  assert.deepEqual(JSON.parse(json(report)), JSON.parse(JSON.stringify(report)));
  // CSV: a quoted field keeps its line breaks, and the record parses back to the raw name.
  assert.equal(csvRecords(csv(report))[5][0], controls);
  // Markdown: no raw control character is left in a row or a list item.
  const md = markdown(report, presented, input);
  assert.doesNotMatch(md.replaceAll('\n', ''), controlCharacters);
  assert.equal(mdCells(md.split('\n')[10])[0], controls);
  const explain = markdown(report, presented, input, true);
  assert.doesNotMatch(explain.replace(/[\r\n]/g, ''), /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/);
  const item = explain.split('\n').find(line => line.startsWith('- ') && line.includes('fatal'));
  assert.equal(mdCells(`| ${item.slice(2)} |`)[0], `${d.location}: ${d.code}: ${d.message} (${controls})`);
  // A terminal: one line per diagnostic, backslashes untouched.
  const text = diagnosticText(report);
  assert.equal(text.split('\n').length, report.diagnostics.length);
  assert.ok(text.includes(`fatal\\n\\n: ${escaped} (${escaped})`));
  assert.doesNotMatch(text.replaceAll('\n', ''), terminalControls);
});
test('ownerless file diagnostics have the raw path as location and no end_line', () => {
  const input = fixture();
  const fileId = 'file\t\\literal\n.js';
  input.diagnostics = [{fileId, owner: null, code: 'E', message: 'bad', category: 'parse'}];
  input.sources.set(fileId, {source: '😺\r\n\t1'});
  const {report, presented} = makeReport(input, 'missing');
  assert.deepEqual(report.diagnostics, [{code: 'E', message: 'bad', name: null, location: fileId, end_line: null}]);
  assert.ok(markdown(report, presented, input, true).includes('- file&#9;\\\\literal&#10;.js: E: bad'));
  assert.equal(diagnosticText(report), 'file\\t\\literal\\n.js: E: bad');
});
test('Markdown and explain put the sole application version on its own line', () => {
  const input = fixture('simple');
  // A source literal mentioning a version is content, not report metadata.
  const source = input.sources.get(input.functions[0].fileId);
  const replacement = 'return \"Rules version: 2.0\";';
  source.source = source.source.replace('return 1;', replacement);
  const delta = replacement.length - 'return 1;'.length;
  input.functions[0].rootRange.endIndex += delta;
  const lines = input.presentation.get(input.functions[0].fileId).lineAnnotations;
  for (const line of lines.slice(1)) { line.contentEndIndex += delta; line.endIndex += delta; }
  const {report, presented} = makeReport(input);
  for (const explain of [false, true]) {
    const output = markdown(report, presented, input, explain);
    if (explain) assert.ok(output.includes('Rules version: 2.0'));
    const metadata = output.split(/\n(?=## |\| Name |### )/)[0];
    const versionLines = metadata.split('\n').filter(line => /version\s*:/i.test(line));
    assert.deepEqual(versionLines, [`Version: ${report.version}`, `Rules version: ${report.rules_version}`]);
  }
});

const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
const run = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], {cwd, encoding: 'utf8'});
const control = new RegExp('[\\x00-\\x08\\x0b-\\x1f\\x7f-\\x9f\\u2028\\u2029]');
// RFC 4180 records of a CSV text; a quoted field may hold commas, quotes and line breaks.
function rawCsvRecords(text) {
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
test('JSON carries raw paths: single backslashes after JSON.parse', () => withDir({'a.js': 'function f() {}'}, dir => {
  const file = path.join(dir, 'a.js');
  const result = run(dir, '--path', file);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  // A file entry holds the path as a location does, relative to the working directory and raw.
  assert.deepEqual(report.files, [{path: path.relative(dir, file).replaceAll('\\', '/'), analyzed: true, function_discovery_complete: true}]);
  assert.ok(result.stdout.includes(`"path": ${JSON.stringify(report.files[0].path)}`));
  // A read error does not quote the absolute path: the location names the file.
  const missing = path.join(dir, 'missing.js');
  const failed = run(dir, '--path', file, '--path', missing);
  const diagnostic = JSON.parse(failed.stdout).diagnostics.find(d => d.code === 'read-error');
  assert.equal(diagnostic.message, 'ENOENT: no such file or directory');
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
  const records = rawCsvRecords(csv.stdout);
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
  const records = rawCsvRecords(csv).slice(5);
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

test('CSV quotes name and location delimiters with the metric columns', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics7-csv-'));
  try {
    const source = 'const o = {"save,x"(){}};';
    await writeFile(path.join(dir, 'a,b.js'), source);
    const result = run(dir, '--path', 'a,b.js', '--format', 'csv');
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(result.stdout.split('\n').slice(4), [
      'Name,Location,End Line,Cognitive,Halstead Volume,Error',
      `"o.['save,x']","a,b.js:1:12",1,0,0.00,None`,
      '',
    ]);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

test('R07-04 location and diagnostics escape literal Markdown syntax',()=>{const r={version:'2.0.0-dev.2',summary:{files:1,functions_found:1,functions_presented:1,function_discovery_complete:false,has_errors:true},functions:[{name:'f',location:'a[*x*]<y>.js:1:1',metrics:{cognitive_complexity:0,halstead_volume:0},halstead_counts:{n1:0,n2:0,eta1:0,eta2:0}}],diagnostics:[{code:'ERR_*',message:'[click](x) <b>',name:null,location:'a[*x*]<y>.js'}]};const table=markdown(r,[],null);const details=markdown(r,[],null,true);assert.ok(table.includes('a\\[\\*x\\*\\]&lt;y&gt;.js:1:1 |'));assert.ok(details.includes('- a\\[\\*x\\*\\]&lt;y&gt;.js: ERR'));assert.ok(details.includes('ERR\\_\\*'));assert.ok(details.includes('\\[click\\]\\(x\\) &lt;b&gt;'))});

const scriptPath=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url)),base=fileURLToPath(new URL('../../../.local/code-complexity-metrics-evidence/',import.meta.url));
const runBuffered=(cwd,...args)=>spawnSync(process.execPath,[scriptPath,...args],{cwd,encoding:'utf8',maxBuffer:20_000_000});
test('R07-04 Markdown literal escaping applies to name in table and explain',async()=>{const d=await mkdtemp(path.join(base,'r07-md-'));try{await writeFile(path.join(d,'a.js'),'const x = {"*a*<b>[c](d),e|f"(){}};');const expected=JSON.parse(runBuffered(d,'--path','a.js').stdout).functions[0].name;const decode=x=>x.replace(/\\([\\`*_\[\]()|!~#])/g,'$1').replaceAll('&lt;','<').replaceAll('&gt;','>').replaceAll('&amp;','&');for(const args of [['--format','markdown'],['--explain']]){const r=runBuffered(d,'--path','a.js',...args);assert.equal(r.status,0);assert.match(r.stdout,/\\\*a\\\*&lt;b&gt;\\\[c\\\]\\\(d\\\),e\\\|f/);const encoded=args[0]==='--explain'?r.stdout.match(/^## (.*?) — /m)[1]:r.stdout.split('\n').filter(x=>x.startsWith('| ')&&!x.includes('---'))[1].match(/^\| (.*?) \|/)[1];assert.equal(decode(encoded),expected)}}finally{await rm(d,{recursive:true,force:true})}});
test('R07-07 many backticks use bounded fence scan',async()=>{const d=await mkdtemp(path.join(base,'r07-long-'));try{const literal='`x'.repeat(150000);await writeFile(path.join(d,'a.js'),`function f(){return "${literal}";}`);const r=runBuffered(d,'--path','a.js','--explain');assert.equal(r.status,0,r.stderr);assert.ok(r.stdout.includes(literal));assert.match(r.stdout,/```javascript\n/)}finally{await rm(d,{recursive:true,force:true})}});
