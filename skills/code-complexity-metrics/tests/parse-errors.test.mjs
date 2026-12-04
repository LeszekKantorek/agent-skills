import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, writeFile, rm, readFile} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
const polish = /Wiersz|niepe|[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/u;
// A function without an error and one with an error, in the same file.
const javascript = {
  file: 'broken.js',
  source: 'export function good(a) { if (a) return 1; return 2; }\n'
    + 'export function bad(a) {\n  if (a) { return 1 +; }\n  // comment\n  return 2;\n}\n',
  good: 'good', bad: 'bad', diagnostic: /^broken\.js:3:22: javascript-parse-error:/m, location: 'broken.js:3:22', end_line: 3,
  bad_location: /^broken\.js:2:8$/, bad_end_line: 6, goodRow: /return 2; \} +\| +\+1 +\| +\+3 +\|/,
};
const rustSyntax = {
  file: 'broken.rs',
  source: 'pub fn good(a: i32) -> i32 {\n    if a > 0 { 1 } else { 2 }\n}\n\n'
    + 'pub fn bad(a: i32) -> i32 {\n    let x = ;\n    // note\n    if a > 0 { 1 } else { 2 }\n}\n',
  good: 'broken::good', bad: 'broken::bad', diagnostic: /^broken\.rs:6:11: rust-parse-error:/m, location: 'broken.rs:6:11', end_line: 6,
  bad_location: /^broken\.rs:5:1$/, bad_end_line: 9, goodRow: /if a > 0 \{ 1 \} else \{ 2 \} +\| +\+2 +\| +\+3 +\|/,
};
const rustMacro = {
  file: 'macro.rs',
  source: 'pub fn good(a: i32) -> i32 {\n    if a > 0 { 1 } else { 2 }\n}\n\n'
    + 'pub fn bad(a: i32) -> i32 {\n    println!("{}", (a + 1);\n    if a > 0 { 1 } else { 2 }\n}\n',
  good: 'macro::good', bad: 'macro::bad', diagnostic: /^macro\.rs:6:5: rust-parse-error: Macro delimiters/m, location: 'macro.rs:6:5', end_line: 7,
  bad_location: /^macro\.rs:5:1$/, bad_end_line: 8, goodRow: /if a > 0 \{ 1 \} else \{ 2 \} +\| +\+2 +\| +\+3 +\|/,
};
async function withFile({file, source}, body) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics-g4-'));
  try {
    await writeFile(path.join(dir, file), source);
    await body((...args) => spawnSync(process.execPath, [cli, '--path', file, ...args], {cwd: dir, encoding: 'utf8'}));
  } finally { await rm(dir, {recursive: true, force: true}); }
}
for (const [label, sample] of [['JavaScript', javascript], ['Rust syntax error in a function', rustSyntax], ['Rust malformed macro token tree', rustMacro]]) {
  test(`${label}: the diagnostic points at the error and the function metrics are null`, () => withFile(sample, async run => {
    const json = run();
    assert.equal(json.status, 1);
    assert.match(json.stderr, sample.diagnostic);
    const report = JSON.parse(json.stdout);
    // One diagnostic for the one error, named after its function but located at the error.
    assert.equal(report.diagnostics.length, 1);
    assert.equal(report.diagnostics[0].name, sample.bad);
    assert.equal(report.diagnostics[0].location, sample.location);
    assert.equal(report.diagnostics[0].end_line, sample.end_line);
    const [good, bad] = report.functions;
    assert.equal(good.name, sample.good);
    assert.equal(good.error, null);
    assert.equal(typeof good.metrics.cognitive_complexity, 'number');
    assert.equal(typeof good.metrics.halstead_volume, 'number');
    assert.deepEqual(Object.keys(good.halstead_counts), ['n1', 'n2', 'eta1', 'eta2']);
    assert.equal(bad.name, sample.bad);
    assert.match(bad.location, sample.bad_location);
    assert.equal(bad.end_line, sample.bad_end_line);
    assert.notEqual(bad.location, report.diagnostics[0].location);
    assert.ok(bad.error);
    assert.deepEqual(bad.metrics, {cognitive_complexity: null, halstead_volume: null});
    assert.equal(bad.halstead_counts, null);

    const csv = run('--format', 'csv');
    const rows = csv.stdout.trimEnd().split('\n').slice(4).map(line => line.split(','));
    assert.deepEqual(rows.map(row => row.slice(3, 5)), [[String(good.metrics.cognitive_complexity), good.metrics.halstead_volume.toFixed(2)], ['', '']]);

    const table = run('--format', 'markdown').stdout;
    const cells = table.split('\n').find(line => line.startsWith(`| ${sample.bad.replaceAll('_', '\\_')} |`) || line.startsWith(`| ${sample.bad} |`)).split('|').map(cell => cell.trim());
    assert.deepEqual(cells.slice(3, 5), ['—', '—']);

    const outputs = [json.stdout, json.stderr, csv.stdout, table, run('--explain').stdout].join('\n');
    assert.doesNotMatch(outputs, polish);
  }));

  test(`${label}: --explain renders the table for the function without an error`, () => withFile(sample, async run => {
    const explain = run('--explain');
    assert.equal(explain.status, 1);
    const sections = explain.stdout.split(/^## /m);
    const good = sections.find(section => section.startsWith(`${sample.good.replace(/_/g, '\\_')} —`) || section.startsWith(`${sample.good} —`));
    const bad = sections.find(section => section.startsWith(`${sample.bad.replace(/_/g, '\\_')} —`) || section.startsWith(`${sample.bad} —`));
    // The function without an error keeps the table with a value in every column.
    assert.match(good, /^Cognitive: \d+$/m);
    assert.match(good, /^Halstead Volume: \d+\.\d\d \(N1 = /m);
    assert.match(good, /^Fragment +\| +Cognitive +\| +Halstead N1/m);
    assert.match(good, sample.goodRow);
    assert.doesNotMatch(good, /^Line \d+:/m);
    // The function with an error has unknown metrics; its rows outside the error keep their contributions.
    assert.match(bad, /^Cognitive: —$/m);
    assert.match(bad, /^Halstead Volume: —$/m);
    assert.doesNotMatch(bad, /N1 = /);
    assert.match(bad, /^Line \d+: Cognitive: \+?\d+ \| Halstead N1: .*$/m);
    assert.match(bad, /^Line \d+: Cognitive: — \| Halstead N1: — \| Halstead N2: — \| Halstead Eta1: — \| Halstead Eta2: — \/\/ error: /m);

    const filtered = run('--explain', '--filter', sample.good.split('::').at(-1));
    assert.match(filtered.stdout, /^Fragment +\| +Cognitive +\| +Halstead N1/m);
    assert.doesNotMatch(filtered.stdout, /^Line \d+:/m);
    assert.doesNotMatch(filtered.stdout + filtered.stderr, polish);
  }));
}
test('rows inside a multi-line literal of a function without an error stay outside the table', () => withFile({
  file: 'literal.js',
  source: 'function good(a) {\n  const text = `first\nsecond`;\n  return a;\n}\nfunction bad(a) { return 1 +; }\n',
}, async run => {
  const explain = run('--explain', '--filter', 'good');
  const good = explain.stdout.split(/^## /m).find(section => section.startsWith('good'));
  assert.match(good, /^Line 2: Cognitive: 0 /m);
  assert.match(good, /return a; +\| +0 +\|/);
  assert.doesNotMatch(explain.stdout, polish);
}));
test('--explain lists an identical message once per row when one error spans several functions', () => withFile({
  file: 'own.rs',
  source: 'fn a() { 1 }\nfn b() -> { 2 }\nfn c() { vec![1, 2; }\nfn d(x: i32) -> i32 { match x { 1 => 2, _ => } }\n',
}, async run => {
  const json = JSON.parse(run().stdout);
  // The same error is reported for several owners at one location.
  const locations = json.diagnostics.map(d => d.location);
  assert.ok(locations.length > new Set(locations).size);
  const explain = run('--explain').stdout;
  const suffixes = [...explain.matchAll(/ \/\/ error: (.*)$/gm)].map(match => match[1].split('; '));
  assert.ok(suffixes.length > 0);
  for (const messages of suffixes) assert.equal(new Set(messages).size, messages.length, messages.join('; '));
}));

test('physical error lines mask all owners and partial reports are published',async()=>{
 const dir=await mkdtemp(path.join(os.tmpdir(),'metric-lines-'));
 try {
  const run=(...args)=>spawnSync(process.execPath,[cli,'--path','input.rs',...args],{cwd:dir,encoding:'utf8'});
  await writeFile(path.join(dir,'input.rs'),'fn a() { good(); bad!(x; => y); } fn b() { good(); }\nfn c(){ good(); }');
  const j=run(); assert.equal(j.status,1); assert.match(j.stderr,/unsupported/);
  const report=JSON.parse(j.stdout); assert.deepEqual(report.functions.map(f=>f.metrics.cognitive_complexity),[null,null,0]);
  assert.ok(report.functions[0].error); assert.ok(report.functions[1].error); assert.equal(report.functions[2].error,null);
  for(const format of ['markdown','csv']) { const x=run('--format',format); assert.equal(x.status,1); assert.match(x.stderr,/unsupported/); assert.match(x.stdout,/Error/); }
  const explain=run('--explain'); assert.equal(explain.status,1); assert.match(explain.stdout,/(?: \| +—){5} \/\/ error:/);
  await writeFile(path.join(dir,'out.json'),'old'); const output=run('--output','out.json'); assert.equal(output.status,1); assert.equal(output.stdout,''); assert.equal(JSON.parse(await readFile(path.join(dir,'out.json'),'utf8')).functions.length,3);
  await writeFile(path.join(dir,'input.rs'),'unknown! { fn hidden() {} => custom }\nfn good(){a();}');
  const separated=JSON.parse(run().stdout); assert.equal(separated.functions[0].metrics.cognitive_complexity,0); assert.equal(separated.functions[0].error,null);
  await writeFile(path.join(dir,'unknown.xyz'),'x');
  const unsupported=spawnSync(process.execPath,[cli,'--path','unknown.xyz','--path','missing.rs'],{cwd:dir,encoding:'utf8'}); assert.equal(unsupported.status,1); assert.equal(JSON.parse(unsupported.stdout).diagnostics.length,2);
  const control=run('--path','[z-a]\r\n\x1b'); assert.equal(control.status,1); assert.equal(JSON.parse(control.stdout).functions.length,1); assert.match(control.stderr,/\\r\\n\\u001B/); assert.ok(!control.stderr.includes('\x1b')); assert.equal(control.stderr.trimEnd().split('\n').length,2);
  const missing=run('--path','missing.rs'); assert.equal(missing.status,1); assert.equal(JSON.parse(missing.stdout).functions.length,1); assert.match(missing.stderr,/read-error/);
 } finally { await rm(dir,{recursive:true,force:true}); }
});

const run=(cwd,...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});
test('Markdown and CSV always show Error and preserve diagnostics in JSON and stderr', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics7-'));
  try {
    await writeFile(path.join(dir, 'a.rs'), 'fn bad(){unknown!(a; => b);}\nfn good(){a();}');
    const args = ['--path', 'a.rs', '--filter', 'none'];
    const json = run(dir, ...args, '--format', 'json');
    assert.equal(json.status, 1);
    const report = JSON.parse(json.stdout);
    assert.equal(report.functions.length, 0);
    assert.equal(report.diagnostics[0].name, 'a::bad');
    assert.equal(report.diagnostics[0].location, 'a.rs:1:10');
    assert.equal(report.diagnostics[0].end_line, 1);

    for (const filter of ['bad', 'good', 'none']) {
      const md = run(dir, '--path', 'a.rs', '--filter', filter, '--format', 'markdown');
      const csv = run(dir, '--path', 'a.rs', '--filter', filter, '--format', 'csv');
      assert.equal(md.status, 1);
      assert.equal(csv.status, 1);
      assert.match(md.stdout, /^\| Name \| Location \| Cognitive \| Halstead Volume \| Error \|$/m);
      assert.match(csv.stdout, /^Name,Location,End Line,Cognitive,Halstead Volume,Error$/m);
      assert.match(md.stdout, /Analysis errors/);
      assert.match(csv.stdout, /Analysis errors/);
      assert.doesNotMatch(md.stdout, /## Diagnostics/);
      assert.match(md.stderr, /rust-unsupported-macro-arguments/);
      assert.equal(csv.stderr, md.stderr);
      if (filter === 'bad') {
        assert.match(md.stdout, /^\| a::bad \|.*rust-unsupported-macro-arguments/m);
        assert.match(csv.stdout, /^a::bad,.*rust-unsupported-macro-arguments/m);
      } else {
        assert.doesNotMatch(md.stdout, /rust-unsupported-macro-arguments/);
        assert.doesNotMatch(csv.stdout, /rust-unsupported-macro-arguments/);
      }
      if (filter === 'good') {
        assert.match(md.stdout, /^\| a::good \|.* \| None \|$/m);
        assert.match(csv.stdout, /^a::good,.*,None$/m);
      }
    }
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});
test('ownerless errors remain visible with no records in all formats', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics7-'));
  try {
    await writeFile(path.join(dir, 'input.xyz'), 'data');
    for (const format of ['json', 'markdown', 'csv']) {
      const result = run(dir, '--path', 'input.xyz', '--filter', 'none', '--format', format);
      assert.equal(result.status, 1);
      assert.match(result.stderr, /unsupported-language/);
      if (format === 'json') {
        const report = JSON.parse(result.stdout);
        assert.deepEqual(report.functions, []);
        assert.equal(report.diagnostics[0].name, null);
        assert.equal(report.diagnostics[0].location, 'input.xyz');
        assert.equal(report.diagnostics[0].end_line, null);
        assert.equal(report.summary.function_discovery_complete, false);
      } else {
        assert.match(result.stdout, /Function discovery: incomplete · Analysis errors/);
        assert.doesNotMatch(result.stdout, /UNSUPPORTED/);
      }
    }
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});
