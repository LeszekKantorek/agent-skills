import {explainRow} from './explain-rows.mjs';
import {rulesVersion} from '../scripts/rules-version.mjs';
import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,writeFile,rm,readFile} from 'node:fs/promises';import {spawnSync} from 'node:child_process';import path from 'node:path';import os from 'node:os';import {fileURLToPath} from 'node:url';
const {version}=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'));
const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url));const run=(cwd,...args)=>spawnSync(process.execPath,[cli,...args],{cwd,encoding:'utf8'});

test('empty explain prints only the report header and metadata', () => {
  const result = run(os.tmpdir(), '--explain');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, [
    '# Code Complexity Metrics',
    '',
    'Files: 0 · Functions: 0 · Function discovery: complete · Analysis errors: no',
    '',
    `Version: ${version}`,
    '',
    `Rules version: ${rulesVersion}`,
    '',
    '',
  ].join('\n'));
});

test('explain preserves original indentation and annotates each outer independently', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics7-explain-'));
  try {
    await writeFile(path.join(dir, 'a.js'),
      'function longName(){ // original comment\n\tif (ready) work();\n}\nfunction f(){}');
    const result = run(dir, '--path', 'a.js', '--explain');
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /^\| Name \| Location \||original comment/m);
    const blocks = [...result.stdout.matchAll(/```javascript\n([\s\S]*?)\n```/g)].map(match => match[1]);
    assert.equal(blocks.length, 2);
    assert.match(blocks[0], /^Fragment +\| Cognitive \| Halstead N1 \| Halstead N2 \| Halstead Eta1 \| Halstead Eta2\n/);
    const [long, empty] = blocks.map(block => block.split('\n').slice(1).map(explainRow));
    assert.deepEqual(long.map(row => [row.fragment, row.cognitive, row.halstead]), [
      ['function longName(){', 0, [0, 0, 0, 0]],
      ['\tif (ready) work();', 1, [2, 2, 2, 2]],
      ['}', 0, [0, 0, 0, 0]],
    ]);
    assert.deepEqual(empty.map(row => [row.fragment, row.cognitive]), [['function f(){}', 0]]);
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});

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
test('JSON, CSV, Markdown and explain agree on metrics for Rust and JavaScript', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics-release-'));
  try {
    await writeFile(path.join(dir, 'package.json'), '{}');
    await writeFile(path.join(dir, 'example.mjs'), [
      'function target(flag) {',
      '  if (flag) helper();',
      '  second();',
      '}',
      'function helper() {}',
      'function second() {}',
      'function caller() { target(true); }',
      'function idle() {}',
      'function partial(cb) { cb(); }',
    ].join('\n'));
    await writeFile(path.join(dir, 'lib.rs'), [
      'fn target(flag: bool) {',
      '    if flag { helper(); }',
      '    second();',
      '}',
      'fn helper() {}',
      'fn second() {}',
      'fn caller() { target(true); }',
      'fn idle() {}',
      'fn partial(cb: fn()) { cb(); }',
    ].join('\n'));
    const args = ['--path', 'example.mjs', '--path', 'lib.rs', '--filter', 'target|idle|partial'];
    const json = run(dir, ...args);
    const csv = run(dir, ...args, '--format', 'csv');
    const md = run(dir, ...args, '--format', 'markdown');
    const explain = run(dir, ...args, '--explain');
    for (const result of [json, csv, md, explain]) assert.equal(result.status, 0, result.stderr);

    const report = JSON.parse(json.stdout);
    const columns = ['Name', 'Location', 'Cognitive', 'Halstead Volume', 'Error'];
    const csvColumns = ['Name', 'Location', 'End Line', 'Cognitive', 'Halstead Volume', 'Error'];
    const csvLines = csv.stdout.trimEnd().split('\n');
    const mdLines = md.stdout.split('\n').filter(line => line.startsWith('| '));
    const mdCells = line => line.split('|').slice(1, -1).map(cell => cell.trim());
    assert.deepEqual(csvLines[4].split(','), csvColumns);
    assert.deepEqual(mdCells(mdLines[0]), columns);
    const summary = 'Files: 2 · Functions: 6 of 12 · Function discovery: complete · Analysis errors: no';
    assert.equal(md.stdout.split('\n')[2], summary);
    assert.equal(csvLines[1], '# ' + summary);
    const sections = explain.stdout.split(/^## /m).slice(1);
    assert.equal(report.functions.length, 6);
    assert.equal(csvLines.length - 5, report.functions.length);
    assert.equal(mdLines.length - 2, report.functions.length);
    assert.equal(sections.length, report.functions.length);
    assert.doesNotMatch(explain.stdout, /Fan-In|Fan-Out|Instability|Call graph/);

    for (const [index, f] of report.functions.entries()) {
      assert.deepEqual(Object.keys(f.metrics), ['cognitive_complexity', 'halstead_volume']);
      const {cognitive_complexity: cognitive, halstead_volume: volume} = f.metrics;
      const {n1, n2, eta1, eta2} = f.halstead_counts;
      const values = [f.name, f.location, cognitive, volume.toFixed(2), 'None'].map(String);
      assert.deepEqual(mdCells(mdLines[index + 2]), values);
      assert.deepEqual(csvLines[index + 5].split(','), [values[0], values[1], String(f.end_line), ...values.slice(2)]);
      assert.deepEqual(sections[index].split('\n').slice(0, 4), [
        `${f.name} — ${f.location}`,
        `Cognitive: ${cognitive}`,
        `Halstead Volume: ${volume.toFixed(2)} (N1 = ${n1}, N2 = ${n2}, Eta1 = ${eta1}, Eta2 = ${eta2})`,
        '',
      ]);
      if (f.name === 'target') {
        // Operators: if, call (twice). Operands: flag (parameter and condition),
        // helper and second; the Rust parameter also has the type operand bool.
        const rust = f.location.startsWith('lib.rs');
        assert.deepEqual([cognitive, volume, n1, n2, eta1, eta2],
          rust ? [1, 8 * Math.log2(6), 3, 5, 2, 4] : [1, 7 * Math.log2(5), 3, 4, 2, 3]);
        const rows = sections[index].split('\n').map(explainRow).filter(Boolean);
        assert.deepEqual(rows.map(row => [row.cognitive, ...row.halstead]),
          [[0, 0, rust ? 2 : 1, 0, rust ? 2 : 1], [1, 2, 2, 2, 1], [0, 1, 1, 0, 1], [0, 0, 0, 0, 0]]);
      }
    }
  } finally {
    await rm(dir, {recursive: true, force: true});
  }
});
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
test('input order does not change public report or diagnostics',async()=>{const dir=await mkdtemp(path.join(os.tmpdir(),'metrics7-'));try{await writeFile(path.join(dir,'a.rs'),'fn bad(){unknown!(a; => b);}');await writeFile(path.join(dir,'b.js'),'function f(){work();}');const a=run(dir,'--path','a.rs','--path','b.js'),b=run(dir,'--path','b.js','--path','a.rs');assert.equal(a.status,1);assert.equal(b.status,1);assert.equal(a.stdout,b.stdout)}finally{await rm(dir,{recursive:true,force:true})}});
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

test('quoted method and anonymous callback use one location across formats and filters', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics7-names-'));
  try {
    const source = 'const o = {"foo:bar"(){}}; use(()=>{});';
    await writeFile(path.join(dir, 'a.js'), source);
    const json = run(dir, '--path', 'a.js');
    const md = run(dir, '--path', 'a.js', '--format', 'markdown');
    const csv = run(dir, '--path', 'a.js', '--format', 'csv');
    const explain = run(dir, '--path', 'a.js', '--explain');
    for (const result of [json, md, csv, explain]) assert.equal(result.status, 0, result.stderr);
    const functions = JSON.parse(json.stdout).functions;
    const expected = [
      ["o.['foo:bar']", `a.js:1:${source.indexOf('"foo:bar"') + 1}`],
      [`(anonymous@1:${source.indexOf('()=>{}') + 1})`, `a.js:1:${source.indexOf('()=>{}') + 1}`],
    ];
    assert.deepEqual(functions.map(({name, location}) => [name, location]), expected);
    const decode = text => text.replace(/\\([\\`*_\[\]()|!~#])/g, '$1').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
    const rows = md.stdout.split('\n').filter(line => line.startsWith('| ') && !line.includes('---')).slice(1).map(line => line.split('|').slice(1,3).map(cell => decode(cell.trim())));
    assert.deepEqual(rows, expected);
    const csvRows = csv.stdout.trimEnd().split('\n').slice(5);
    const scores = '0,0.00,None';
    assert.deepEqual(csvRows, expected.map(([name, location]) => `${name},${location},1,${scores}`));
    const headings = [...explain.stdout.matchAll(/^## (.*?) — (.*?)$/gm)].map(match => match.slice(1).map(decode));
    assert.deepEqual(headings, expected);
    assert.deepEqual(JSON.parse(run(dir, '--path', 'a.js', '--filter', '(anonymous)').stdout).functions, []);
    const filtered = run(dir, '--path', 'a.js', '--filter', expected[1][0]);
    assert.equal(filtered.status, 0, filtered.stderr);
    assert.deepEqual(JSON.parse(filtered.stdout).functions.map(({name, location}) => [name, location]), [expected[1]]);
  } finally { await rm(dir, {recursive:true, force:true}); }
});

test('filtering a nested name keeps diagnostics on its outer function', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics7-nested-'));
  try {
    const source = 'function outer(){ function nested(){ return <X/>; } }';
    await writeFile(path.join(dir, 'nested.js'), source);
    const result = run(dir, '--path', 'nested.js', '--filter', 'nested');
    assert.equal(result.status, 1);
    const report = JSON.parse(result.stdout);
    assert.deepEqual(report.functions, []);
    assert.equal(report.diagnostics.length, 1);
    assert.equal(report.diagnostics[0].name, 'outer');
    assert.equal(report.diagnostics[0].location, 'nested.js:1:45');
    assert.equal(report.diagnostics[0].end_line, 1);
    assert.equal(report.diagnostics[0].code, 'javascript-unsupported-syntax');
  } finally { await rm(dir, {recursive:true, force:true}); }
});
