import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtemp, mkdir, writeFile, rm, readdir} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkPattern} from '../scripts/public-report.mjs';

const hint = 'Run with --help for usage.\n';
const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
const run = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], {cwd, encoding: 'utf8'});
const ok = (cwd, ...args) => {
  const result = run(cwd, ...args);
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
};
const json = (cwd, ...args) => JSON.parse(ok(cwd, ...args));
const names = (cwd, ...args) => json(cwd, ...args).functions.map(f => f.name);
const markdownNames = text => text.split('\n')
  .filter(line => line.startsWith('| ') && !line.startsWith('| Name |') && !line.startsWith('| ---'))
  .map(line => line.split(' | ')[0].slice(2));
const csvNames = text => text.split('\n').filter(line => line && !line.startsWith('#')).slice(1).map(line => line.split(',')[0]);
const explainNames = text => [...text.matchAll(/^## (.+) — /gm)].map(match => match[1]);

const rust = `pub fn new() {}
pub struct S;
impl S { pub fn new() -> S { S } pub fn run(&self) {} }
#[cfg(test)]
mod tests {
    #[test]
    fn new_works() { let _ = super::S::new(); }
    #[test]
    fn run_works() {}
}
`;
const js = `export class Worker {
  run() {}
  stop() {}
}
export function helper() {}
export function stopAll() {}
`;

async function project() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics-exclude-'));
  const files = {'Cargo.toml': '[package]\n', 'src/lib.rs': rust, 'tests/heading.rs': 'fn new() {}\n', 'a.js': js};
  for (const [file, source] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), {recursive: true});
    await writeFile(path.join(dir, file), source);
  }
  return dir;
}

test('--exclude tests removes Rust functions in an inline mod tests', async () => {
  const dir = await project();
  try {
    assert.deepEqual(names(dir, '--path', 'src/lib.rs'), ['new', 'S::new', 'S::run', 'tests::new_works', 'tests::run_works']);
    const report = json(dir, '--path', 'src/lib.rs', '--exclude', 'tests');
    assert.deepEqual(report.functions.map(f => f.name), ['new', 'S::new', 'S::run']);
    assert.equal(report.summary.functions_found, 5);
    assert.equal(report.summary.functions_presented, 3);
    // Integration tests take their file stem as module, so `tests` does not match them.
    assert.deepEqual(names(dir, '--path', 'tests/heading.rs', '--exclude', 'tests'), ['heading::new']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('--exclude uses the --filter matcher: whole segments, alternatives and qualified names', async () => {
  const dir = await project();
  try {
    assert.deepEqual(names(dir, '--path', 'src/lib.rs', '--exclude', 'new'), ['S::run', 'tests::new_works', 'tests::run_works']);
    assert.deepEqual(names(dir, '--path', 'src/lib.rs', '--exclude', 'S::new|tests'), ['new', 'S::run']);
    assert.deepEqual(names(dir, '--path', 'src/lib.rs', '--exclude', 'missing'), ['new', 'S::new', 'S::run', 'tests::new_works', 'tests::run_works']);
    assert.deepEqual(names(dir, '--path', 'a.js', '--exclude', 'Worker'), ['helper', 'stopAll']);
    assert.deepEqual(names(dir, '--path', 'a.js', '--exclude', 'stop'), ['Worker.run', 'helper', 'stopAll']);
    assert.deepEqual(names(dir, '--path', 'a.js', '--exclude', 'Worker.stop|helper'), ['Worker.run', 'stopAll']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('--exclude applies after --filter in every format and in --explain', async () => {
  const dir = await project();
  try {
    const cases = [
      [['--path', 'src/lib.rs', '--filter', 'new', '--exclude', 'tests'], ['new', 'S::new'], 5],
      [['--path', 'src/lib.rs', '--exclude', 'tests', '--filter', 'new'], ['new', 'S::new'], 5],
      [['--path', 'src/lib.rs', '--filter', 'tests', '--exclude', 'run_works'], ['tests::new_works'], 5],
      [['--path', 'a.js', '--filter', 'Worker|helper', '--exclude', 'run'], ['Worker.stop', 'helper'], 4],
      [['--path', 'a.js', '--path', 'src/lib.rs', '--exclude', 'tests|Worker'], ['helper', 'stopAll', 'new', 'S::new', 'S::run'], 9],
    ];
    for (const [args, expected, found] of cases) {
      const report = json(dir, ...args);
      assert.deepEqual(report.functions.map(f => f.name), expected, args.join(' '));
      assert.deepEqual([report.summary.functions_found, report.summary.functions_presented], [found, expected.length], args.join(' '));
      const markdown = ok(dir, ...args, '--format', 'markdown');
      assert.deepEqual(markdownNames(markdown), expected, args.join(' '));
      assert.match(markdown, new RegExp(`Functions: ${expected.length} of ${found}`));
      const csv = ok(dir, ...args, '--format', 'csv');
      assert.deepEqual(csvNames(csv), expected, args.join(' '));
      assert.match(csv, new RegExp(`^# Files: \\d+ · Functions: ${expected.length} of ${found} · Function discovery: complete · Analysis errors: no$`, 'm'));
      const explain = ok(dir, ...args, '--explain');
      assert.deepEqual(explainNames(explain), expected, args.join(' '));
      assert.match(explain, new RegExp(`^Files: \\d+ · Functions: ${expected.length} of ${found} · Function discovery: complete · Analysis errors: no$`, 'm'));
    }
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('--exclude keeps diagnostics of excluded functions, as --filter does', async () => {
  const dir = await project();
  try {
    await writeFile(path.join(dir, 'src/lib.rs'), 'pub fn broken() { let x = ; }\npub fn fine() {}\n');
    const all = run(dir, '--path', 'src/lib.rs');
    for (const args of [['--exclude', 'broken'], ['--filter', 'fine']]) {
      const result = run(dir, '--path', 'src/lib.rs', ...args);
      assert.equal(result.status, 1);
      assert.equal(result.stderr, all.stderr);
      const report = JSON.parse(result.stdout);
      assert.deepEqual(report.functions.map(f => f.name), ['fine']);
      assert.deepEqual(report.diagnostics, JSON.parse(all.stdout).diagnostics);
      assert.equal(report.diagnostics[0].name, 'broken');
      assert.equal(report.summary.has_errors, true);
    }
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('empty --filter and --exclude patterns and alternatives are errors without a report', async () => {
  const dir = await project();
  try {
    const cases = {
      '': 'empty pattern', ' ': 'empty pattern', '\t': 'empty pattern',
      'new|': 'empty alternative', '|new': 'empty alternative', 'a||b': 'empty alternative',
      'a| |b': 'empty alternative', 'a|': 'empty alternative', '|': 'empty alternative',
    };
    for (const option of ['--filter', '--exclude']) {
      for (const [pattern, problem] of Object.entries(cases)) {
        for (const format of ['json', 'markdown', 'csv']) {
          const result = run(dir, '--path', 'src/lib.rs', option, pattern, '--format', format, '--output', 'out.txt');
          assert.equal(result.status, 1, `${option} ${JSON.stringify(pattern)}`);
          assert.equal(result.stderr, `Invalid ${option}: ${problem}\n${hint}`);
          assert.equal(result.stdout, '');
        }
      }
    }
    assert.ok(!(await readdir(dir)).includes('out.txt'));
    // A literal `\|` and a `|` inside brackets are not separators.
    assert.deepEqual(checkPattern(String.raw`a\|`), {pattern: String.raw`a\|`});
    assert.deepEqual(checkPattern('a::[|]'), {pattern: 'a::[|]'});
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('--filter and --exclude may each be given once', async () => {
  const dir = await project();
  try {
    for (const option of ['--filter', '--exclude']) {
      const result = run(dir, '--path', 'src/lib.rs', option, 'new', option, 'run');
      assert.equal(result.status, 1);
      assert.equal(result.stderr, `${option} given more than once\n${hint}`);
      assert.equal(result.stdout, '');
    }
    assert.equal(run(dir, '--path', 'src/lib.rs', '--exclude').stderr, `--exclude needs a value\n${hint}`);
    assert.equal(run(dir, '--path', 'src/lib.rs', '--exclude', '--explain').stderr, `--exclude needs a value\n${hint}`);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

test('patterns that could never match are errors; whitespace around alternatives is trimmed', async () => {
  const dir = await project();
  try {
    const cases = {
      '::': 'empty segment in "::"', '.': 'empty segment in "."', 'a.': 'empty segment in "a."',
      '.a': 'empty segment in ".a"', 'a::::b': 'empty segment in "a::::b"', 'S:: ::new': 'empty segment in "S:: ::new"',
      'new|S::': 'empty segment in "S::"', ' a. | b': 'empty segment in "a."', '&#46;': 'empty segment in "&#46;"',
      '&#32;': 'blank alternative "&#32;"', 'new|&#9;': 'blank alternative "&#9;"',
    };
    for (const option of ['--filter', '--exclude']) {
      for (const [pattern, problem] of Object.entries(cases)) {
        const result = run(dir, '--path', 'src/lib.rs', option, pattern);
        assert.equal(result.status, 1, `${option} ${JSON.stringify(pattern)}`);
        assert.equal(result.stderr, `Invalid ${option}: ${problem}\n${hint}`);
        assert.equal(result.stdout, '');
      }
    }
    assert.deepEqual(checkPattern(' Worker | helper '), {pattern: 'Worker|helper'});
    assert.deepEqual(checkPattern(String.raw`Worker.\(anonymous@9:3\) | &lt;T as U&gt;::m`),
      {pattern: String.raw`Worker.\(anonymous@9:3\)|&lt;T as U&gt;::m`});
    assert.deepEqual(names(dir, '--path', 'a.js', '--filter', 'Worker | helper'), ['Worker.run', 'Worker.stop', 'helper']);
    assert.deepEqual(names(dir, '--path', 'a.js', '--exclude', ' Worker.stop |helper '), ['Worker.run', 'stopAll']);
    assert.deepEqual(names(dir, '--path', 'src/lib.rs', '--exclude', ' tests '), ['new', 'S::new', 'S::run']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
