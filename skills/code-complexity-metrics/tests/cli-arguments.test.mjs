import test from 'node:test';
import assert from 'node:assert/strict';
import {readdir, rm, mkdtemp, writeFile, readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import os from 'node:os';

const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
const run = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], {cwd, encoding: 'utf8'});
const hint = 'Run with --help for usage.\n';
async function project() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics-args-'));
  await writeFile(path.join(dir, 'a.js'), 'function f() {}\n');
  return dir;
}
test('--help and -h print the usage to stdout and exit 0, whatever else is given', async () => {
  const dir = await project();
  try {
    const first = run(dir, '--help');
    assert.equal(first.status, 0, first.stderr);
    assert.equal(first.stderr, '');
    for (const args of [['-h'], ['--path', 'a.js', '--help'], ['--help', '--format', 'xml'], ['--bogus', '-h'], ['foo', '--help', '--top', '0'],
      ['--path', '--help'], ['--help', '--output', 'out.txt'], ['--format', 'csv', '--format', 'csv', '-h']]) {
      const result = run(dir, ...args);
      assert.equal(result.status, 0, args.join(' '));
      assert.equal(result.stdout, first.stdout, args.join(' '));
      assert.equal(result.stderr, '', args.join(' '));
    }
    // Nothing is analyzed or written.
    assert.deepEqual(await readdir(dir), ['a.js']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
test('the help lists every option, the pattern syntax, the output formats and the exit codes', async () => {
  const dir = await project();
  try {
    const {stdout} = run(dir, '--help');
    assert.match(stdout, /^Usage:\n/);
    for (const option of ['--path <file-or-glob>', '--format <format>', '--filter <pattern>', '--exclude <pattern>', '--sort <metric>',
      '--top <n>', '--triage', '--explain', '--output <file>', '--help, -h']) {
      assert.ok(stdout.includes(option), option);
    }
    assert.match(stdout, /json \(default\), markdown or csv/);
    assert.match(stdout, /cognitive or halstead/);
    assert.match(stdout, /triage\s+\(only with --triage\)/);
    assert.match(stdout, /--triage\s+Add a verdict/);
    assert.match(stdout, /Act, Inspect or OK/);
    assert.match(stdout, /Default: file order/);
    assert.match(stdout, /positive\s+integer/);
    assert.match(stdout, /^Skipped directories:$/m);
    assert.match(stdout, /node_modules or \.git/);
    assert.match(stdout, /target next to a\s+Cargo\.toml/);
    assert.match(stdout, /dist or build next to a package\.json/);
    assert.doesNotMatch(stdout, /rules version/i);
    assert.match(stdout, /^Patterns \(--filter, --exclude\):$/m);
    assert.match(stdout, /Separate alternatives with \|/);
    assert.match(stdout, /^Output formats:$/m);
    assert.match(stdout, /^Exit codes:\n {2}0 {2}Success.*\n {2}1 {2}/m);
    for (const line of stdout.split('\n')) assert.ok(line.length <= 80, line);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
const errors = [
  [['--pathx', 'x'], 'Unknown option --pathx'],
  [['--pathx'], 'Unknown option --pathx'],
  [['-x'], 'Unknown option -x'],
  [['-'], 'Unknown option -'],
  [['--path', 'a.js', '--unknown'], 'Unknown option --unknown'],
  [['foo'], 'Unexpected argument foo'],
  [['--path', 'a.js', 'foo'], 'Unexpected argument foo'],
  [['--explain', 'a.js'], 'Unexpected argument a.js'],
  [[''], 'Unexpected argument '],
  [['--path'], '--path needs a value'],
  [['--path', '--format', 'json'], '--path needs a value'],
  [['--format'], '--format needs a value'],
  [['--output'], '--output needs a value'],
  [['--filter'], '--filter needs a value'],
  [['--exclude', '--explain'], '--exclude needs a value'],
  [['--sort'], '--sort needs a value'],
  [['--top'], '--top needs a value'],
  [['--top', '--sort', 'cognitive'], '--top needs a value'],
  [['--format', 'xml'], '--format must be json, markdown or csv (got xml)'],
  [['--format', 'JSON'], '--format must be json, markdown or csv (got JSON)'],
  [['--format', ''], '--format must be json, markdown or csv (got )'],
  [['--sort', 'x'], '--sort must be cognitive, halstead or triage (got x)'],
  [['--sort', 'Cognitive'], '--sort must be cognitive, halstead or triage (got Cognitive)'],
  [['--sort', 'volume'], '--sort must be cognitive, halstead or triage (got volume)'],
  [['--sort', 'triage'], '--sort triage needs --triage'],
  [['--sort', 'triage', '--explain'], '--sort triage needs --triage'],
  [['--triage', 'x'], 'Unexpected argument x'],
  [['--top', '0'], '--top must be a positive integer (got 0)'],
  [['--top', '-1'], '--top must be a positive integer (got -1)'],
  [['--top', '1.5'], '--top must be a positive integer (got 1.5)'],
  [['--top', '1e3'], '--top must be a positive integer (got 1e3)'],
  [['--top', '10x'], '--top must be a positive integer (got 10x)'],
  [['--top', '+5'], '--top must be a positive integer (got +5)'],
  [['--top', '007'], '--top must be a positive integer (got 007)'],
  [['--top', ''], '--top must be a positive integer (got )'],
  [['--top', '99999999999999999999'], '--top must be a positive integer (got 99999999999999999999)'],
  [['--format', 'json', '--format', 'csv'], '--format given more than once'],
  [['--format', 'json', '--format', 'xml'], '--format given more than once'],
  [['--output', 'one.txt', '--output', 'two.txt'], '--output given more than once'],
  [['--sort', 'cognitive', '--sort', 'halstead'], '--sort given more than once'],
  [['--top', '1', '--top', '2'], '--top given more than once'],
  [['--filter', 'a', '--filter', 'b'], '--filter given more than once'],
  [['--exclude', 'a', '--exclude', 'b'], '--exclude given more than once'],
  [['--filter', ''], 'Invalid --filter: empty pattern'],
  [['--exclude', 'a|'], 'Invalid --exclude: empty alternative'],
];
test('argument errors name the problem, exit 1 and write nothing to stdout or --output', async () => {
  const dir = await project();
  try {
    for (const [args, message] of errors) {
      for (const output of [[], ['--output', 'out.txt']]) {
        // A repeated --output is itself the case under test.
        if (output.length && args.includes('--output')) continue;
        const result = run(dir, '--path', 'a.js', ...args, ...output);
        const label = `${args.join(' ')} ${output.join(' ')}`.trim();
        assert.equal(result.status, 1, label);
        assert.equal(result.stdout, '', label);
        assert.equal(result.stderr, `${message}\n${hint}`, label);
      }
    }
    assert.deepEqual(await readdir(dir), ['a.js']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
test('errors are reported in command-line order', async () => {
  const dir = await project();
  try {
    assert.equal(run(dir, '--format', 'xml', '--top', '0').stderr, `--format must be json, markdown or csv (got xml)\n${hint}`);
    assert.equal(run(dir, '--top', '0', '--format', 'xml').stderr, `--top must be a positive integer (got 0)\n${hint}`);
    assert.equal(run(dir, '--sort', 'cognitive', 'foo', '--bogus').stderr, `Unexpected argument foo\n${hint}`);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
test('valid combinations are accepted; --path, --triage and --explain may repeat', async () => {
  const dir = await project();
  try {
    const result = run(dir, '--path', 'a.js', '--path', 'a.js', '--explain', '--explain', '--triage', '--triage', '--sort', 'halstead', '--top', '1', '--filter', 'f', '--exclude', 'g',
      '--format', 'csv', '--output', 'out.md');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, '');
    assert.deepEqual((await readdir(dir)).sort(), ['a.js', 'out.md']);
    const plain = run(dir, '--top', '1');
    assert.equal(plain.status, 0);
    assert.equal(JSON.parse(plain.stdout).summary.functions_presented, 0);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

const {version} = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8'));
test('empty input and malformed arguments use expected exit codes',()=>{
 const empty=run(os.tmpdir());assert.equal(empty.status,0);assert.deepEqual(JSON.parse(empty.stdout).summary,{files:0,functions_found:0,functions_selected:0,functions_presented:0,function_discovery_complete:true,has_errors:false});
 const csv=run(os.tmpdir(),'--format','csv');
 assert.equal(csv.status,0,csv.stderr);
 assert.deepEqual(csv.stdout.split('\n').slice(1),['# Files: 0 · Functions: 0 · Function discovery: complete · Analysis errors: no',`# Version: ${version}`,'Name,Location,End Line,Cognitive,Halstead Volume,Error','']);
 const md=run(os.tmpdir(),'--format','markdown');
 assert.equal(md.status,0,md.stderr);
 assert.match(md.stdout,/^Files: 0 · Functions: 0 · Function discovery: complete · Analysis errors: no$/m);
 assert.match(md.stdout,/^\| Name \| Location \| Cognitive \| Halstead Volume \| Error \|$/m);
});

const withDirectory = body => async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'g8-'));
  try { await body(dir); } finally { await rm(dir, {recursive: true, force: true}); }
};
test('--path needs a non-empty value', withDirectory(async dir => {
  const result = run(dir, '--path', '');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '');
  assert.equal(result.stderr, '--path needs a non-empty value\nRun with --help for usage.\n');
  assert.equal(run(dir, '--path', 'a.js', '--path', '').status, 1);
}));
