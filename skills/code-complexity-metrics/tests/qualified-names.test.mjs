import test from 'node:test';
import assert from 'node:assert/strict';
import {rm, mkdtemp, mkdir, writeFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import os from 'node:os';
import {matchingNames} from '../scripts/public-report.mjs';
import {rustModulePath} from '../scripts/analyzers/rust/module-path.mjs';

const cli = fileURLToPath(new URL('../scripts/measure.mjs', import.meta.url));
const run = (cwd, ...args) => spawnSync(process.execPath, [cli, ...args], {cwd, encoding: 'utf8'});
const names = (cwd, ...args) => {
  const result = run(cwd, ...args);
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout).functions.map(f => f.name);
};
async function project(files) {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'metrics-names-'));
  for (const [file, source] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, file)), {recursive: true});
    await writeFile(path.join(dir, file), source);
  }
  return dir;
}
test('Rust module path comes from the file path below the nearest Cargo.toml', async () => {
  const dir = await project({'Cargo.toml': '[package]\n', 'crates/demo/Cargo.toml': '[package]\n'});
  try {
    const cases = {
      'src/lib.rs': [], 'src/main.rs': [], 'src/telemetry.rs': ['telemetry'],
      'src/providers/simconnect/event.rs': ['providers', 'simconnect', 'event'],
      'src/a/mod.rs': ['a'], 'src/a/lib.rs': ['a', 'lib'], 'src/a/main.rs': ['a', 'main'], 'src/a/b/mod.rs': ['a', 'b'],
      'src/bin/main.rs': ['main'], 'src/bin/cli.rs': ['cli'], 'src/bin/cli/main.rs': ['cli'], 'src/bin/cli/args.rs': ['cli', 'args'],
      'tests/heading.rs': ['heading'], 'tests/support/demo.rs': ['support', 'demo'], 'tests/support/mod.rs': ['support'],
      'examples/demo.rs': ['demo'], 'benches/speed.rs': ['speed'], 'build.rs': ['build'],
      'crates/demo/src/scenario.rs': ['scenario'], 'crates/demo/tests/dll_client.rs': ['dll_client'],
    };
    for (const [file, expected] of Object.entries(cases)) assert.deepEqual(rustModulePath(path.join(dir, file)), expected, file);
  } finally { await rm(dir, {recursive: true, force: true}); }
  const loose = await mkdtemp(path.join(os.tmpdir(), 'metrics-loose-'));
  try {
    assert.deepEqual(rustModulePath(path.join(loose, 'src', 'lib.rs')), ['lib']);
    assert.deepEqual(rustModulePath('relative.rs'), ['relative']);
  } finally { await rm(loose, {recursive: true, force: true}); }
});
const rustSource = `use std::fmt;
pub struct SelectedHeading;
impl SelectedHeading { pub fn new() -> Self { Self } }
struct Heading;
impl fmt::Display for Heading { fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result { Ok(()) } }
impl<T: Clone> Wrapper<T> { fn new() -> Self { todo!() } }
impl From<std::io::Error> for Failure { fn from(_e: std::io::Error) -> Self { Failure } }
trait Sample { fn sample(&self) -> u8 { 1 } fn required(&self); }
static HANDLER: fn() = || {};
const VALUE: Lazy = Lazy::new(|| 3);
fn top() { fn nested() {} let local = || 1; }
mod tests {
    fn new_fields_share_state() {}
    mod inner { fn new() {} }
}
`;
test('Rust qualified names cover impl, impl Trait for, traits, inline modules and closures', async () => {
  const dir = await project({'Cargo.toml': '[package]\n', 'src/telemetry.rs': rustSource, 'src/lib.rs': 'fn root() {}\n', 'tests/heading.rs': 'fn new() {}\n'});
  try {
    assert.deepEqual(names(dir, '--path', 'src/telemetry.rs'), [
      'telemetry::SelectedHeading::new',
      'telemetry::<Heading as Display>::fmt',
      'telemetry::Wrapper::new',
      'telemetry::<Failure as From<std::io::Error>>::from',
      'telemetry::Sample::sample',
      'telemetry::HANDLER',
      'telemetry::(anonymous@10:31)',
      'telemetry::top',
      'telemetry::tests::new_fields_share_state',
      'telemetry::tests::inner::new',
    ]);
    assert.deepEqual(names(dir, '--path', 'src/lib.rs', '--path', 'tests/heading.rs'), ['root', 'heading::new']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
test('Rust --filter matches whole contiguous segments', async () => {
  const dir = await project({'Cargo.toml': '[package]\n', 'src/telemetry.rs': rustSource, 'tests/heading.rs': 'fn new() {}\n'});
  try {
    const select = filter => names(dir, '--path', '**/*.rs', '--filter', filter);
    assert.deepEqual(select('new'), ['telemetry::SelectedHeading::new', 'telemetry::Wrapper::new', 'telemetry::tests::inner::new', 'heading::new']);
    assert.deepEqual(select('SelectedHeading::new'), ['telemetry::SelectedHeading::new']);
    assert.deepEqual(select('telemetry::SelectedHeading::new'), ['telemetry::SelectedHeading::new']);
    assert.deepEqual(select('tests'), ['telemetry::tests::new_fields_share_state', 'telemetry::tests::inner::new']);
    assert.deepEqual(select('<Heading as Display>'), ['telemetry::<Heading as Display>::fmt']);
    assert.deepEqual(select('<Heading as Display>::fmt'), ['telemetry::<Heading as Display>::fmt']);
    assert.deepEqual(select('(anonymous@10:31)'), ['telemetry::(anonymous@10:31)']);
    assert.deepEqual(select('Heading|Display|new_fields|Selected'), []);
    assert.deepEqual(select('top|HANDLER'), ['telemetry::HANDLER', 'telemetry::top']);
    assert.deepEqual(select('crate::telemetry::top'), []);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
const shapes = `export class Worker {
  constructor(n) { this.n = n; }
  run(x) { if (x) { return helper(x); } return 0; }
  static create() { return new Worker(1); }
  get size() { return this.n; }
  set size(v) { this.n = v; }
  #secret() { return 1; }
  async *stream() { yield 1; }
  ['computed' + 1]() { return 2; }
  handler = () => { this.run(1); };
}
class Other {
  run() { return Worker.create(); }
}
export default function () { return 1; }
export const arrow = (a) => a ? 1 : 2;
const obj = {
  method() { return helper(1); },
  prop: function () { return 2; },
  named: function inner() { return 3; },
  arrowProp: () => helper(2),
  nested: { deep() {}, 'quoted key'() {} },
};
[1, 2].map(x => x * 2);
[1, 2].forEach(function (x) { helper(x); });
(function iife() { helper(3); })();
(() => helper(4))();
function helper(v) { return v; }
function outer() {
  const a = () => helper(1);
  a();
}
const Named = class { m() {} };
exports.api = { call() {} };
Worker.prototype.extra = function () {};
use({ option() {} });
`;
test('JavaScript qualified names cover classes, accessors, objects, callbacks and IIFEs', async () => {
  const dir = await project({'shapes.js': shapes});
  try {
    assert.deepEqual(names(dir, '--path', 'shapes.js'), [
      'Worker.constructor', 'Worker.run', 'Worker.create', 'Worker.get size', 'Worker.set size',
      'Worker.#secret', 'Worker.stream', 'Worker.(anonymous@9:3)', 'Worker.handler', 'Other.run',
      '(anonymous@15:16)', 'arrow', 'obj.method', 'obj.prop', 'obj.inner', 'obj.arrowProp',
      'obj.nested.deep', "obj.nested.['quoted key']",
      '(anonymous@24:12)', '(anonymous@25:16)', 'iife', '(anonymous@27:2)', 'helper', 'outer',
      'Named.m', 'exports.api.call', 'Worker.prototype.extra', 'option',
    ]);
    const select = filter => names(dir, '--path', 'shapes.js', '--filter', filter);
    assert.deepEqual(select('size'), ['Worker.get size', 'Worker.set size']);
    assert.deepEqual(select('get size'), ['Worker.get size']);
    assert.deepEqual(select('Worker.run'), ['Worker.run']);
    assert.deepEqual(select('run'), ['Worker.run', 'Other.run']);
    assert.deepEqual(select('(anonymous@15:16)'), ['(anonymous@15:16)']);
    assert.deepEqual(select('Worker.(anonymous@9:3)'), ['Worker.(anonymous@9:3)']);
    assert.deepEqual(select('#secret|obj.nested'), ['Worker.#secret', 'obj.nested.deep', "obj.nested.['quoted key']"]);
    assert.deepEqual(select('Work|(anonymous)|anonymous'), []);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
test('anonymous names use one convention in Markdown, CSV, explain and diagnostics', async () => {
  const source = '[1].map(x => x);\nuse(() => { return <X/>; });\n';
  const dir = await project({'a.js': source});
  try {
    const markdown = run(dir, '--path', 'a.js', '--format', 'markdown').stdout;
    assert.match(markdown, /^\| \\\(anonymous@1:9\\\) \| a\.js:1:9 \|/m);
    const csv = run(dir, '--path', 'a.js', '--format', 'csv').stdout;
    assert.match(csv, /^\(anonymous@1:9\),a\.js:1:9,1,/m);
    const explain = run(dir, '--path', 'a.js', '--explain', '--filter', '(anonymous@1:9)').stdout;
    assert.match(explain, /^## \\\(anonymous@1:9\\\) — a\.js:1:9$/m);
    const json = run(dir, '--path', 'a.js');
    assert.match(json.stderr, /a\.js:2:20: javascript-unsupported-syntax: .* \(\(anonymous@2:5\)\)/);
    const report = JSON.parse(json.stdout);
    assert.ok(report.functions.every(f => typeof f.name === 'string'));
    assert.equal(report.diagnostics[0].name, '(anonymous@2:5)');
    assert.doesNotMatch(markdown + csv + explain + json.stderr, /\(anonymous\)|\\\(anonymous\\\)/);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
test('name matcher splits outside brackets and matches accessor properties', () => {
  const matches = (filter, name) => matchingNames(filter, [name]).has(name);
  assert.ok(matches('fmt', 'telemetry::<Heading as Display>::fmt'));
  assert.ok(!matches('Display', 'telemetry::<Heading as Display>::fmt'));
  assert.ok(matches('<Failure as From<std::io::Error>>', 'm::<Failure as From<std::io::Error>>::from'));
  assert.ok(!matches('io', 'm::<Failure as From<std::io::Error>>::from'));
  assert.ok(matches('a.b', 'x::a::b::c'));
  assert.ok(matches('size', 'Worker.set size'));
  assert.ok(!matches('et size', 'Worker.set size'));
  assert.ok(!matches('Worker', 'Worker2.run'));
  assert.ok(!matches('new', 'new_fields_share_state'));
});
test('Rust impl of a type that is not a path is bracketed as one segment', async () => {
  const source = [
    'impl dyn a::Trait + Send { fn d(&self) {} }',
    "impl<'a> &'a Foo { fn r() {} }",
    'impl [u8] { fn s() {} }',
    'impl (u8, u16) { fn u() {} }',
    'impl <Foo as Bar>::Assoc { fn v() {} }',
    'impl Tr for &Foo { fn t() {} }',
    'impl Tr for <Foo as Bar>::Assoc { fn w() {} }',
    'impl a::b::Foo<T> { fn x() {} }',
    'impl Tr for a::Foo<T> { fn y() {} }',
  ].join('\n');
  const dir = await project({'Cargo.toml': '[package]\n', 'src/lib.rs': source});
  try {
    assert.deepEqual(names(dir, '--path', 'src/lib.rs'), [
      '<dyn a::Trait + Send>::d', "<&'a Foo>::r", '<[u8]>::s', '<(u8, u16)>::u', '<<Foo as Bar>::Assoc>::v',
      '<&Foo as Tr>::t', '<<Foo as Bar>::Assoc as Tr>::w', 'Foo::x', '<Foo as Tr>::y',
    ]);
    const select = filter => names(dir, '--path', 'src/lib.rs', '--filter', filter);
    assert.deepEqual(select('<dyn a::Trait + Send>::d'), ['<dyn a::Trait + Send>::d']);
    assert.deepEqual(select('Trait|a|Send'), []);
    assert.deepEqual(select('<[u8]>'), ['<[u8]>::s']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
test('JavaScript bindings: this, parentheses, logical assignment and bracketed keys', async () => {
  const source = [
    'class Outer { static { this.x = () => 1; } }',
    'this.t = () => 1;',
    'const w = (() => 1);',
    'const p = ((function () {}));',
    'x ||= () => 2;',
    'y ??= () => 2;',
    'z &&= () => 2;',
    'q += () => 2;',
    `const o = { 'a.b'() {}, 1.5() {}, "x::y": () => 1, 'p(q'() {}, "it's"() {}, 'ok'() {}, 7() {}, 'a]b|c'() {} };`,
  ].join('\n');
  const dir = await project({'a.js': source});
  try {
    assert.deepEqual(names(dir, '--path', 'a.js'), [
      'Outer.x', 't', 'w', 'p', 'x', 'y', 'z', '(anonymous@8:6)',
      "o.['a.b']", 'o.[1.5]', "o.['x::y']", "o.['p(q']", 'o.["it\'s"]', 'o.ok', 'o.7', "o.['a]b|c']",
    ]);
    const select = filter => names(dir, '--path', 'a.js', '--filter', filter);
    assert.deepEqual(select("['a.b']"), ["o.['a.b']"]);
    assert.deepEqual(select('a|b|x|y'), ['Outer.x', 'x', 'y']);
    assert.deepEqual(select("o.['p(q']|7"), ["o.['p(q']", 'o.7']);
    assert.deepEqual(select("['a]b|c']"), ["o.['a]b|c']"]);
    assert.deepEqual(select('[1.5]'), ['o.[1.5]']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
test('Rust lifetimes inside brackets do not open quoted text, in names or patterns', async () => {
  const source = [
    "impl<'a> Lt for [&'a str] { fn lt() {} }",
    "impl [&'static str] { fn lt2() {} }",
    'impl dyn Tr<A> + Send { fn d() {} }',
    'impl dyn Tr < A , B >+Send { fn e() {} }',
    'fn after() {}',
  ].join('\n');
  const dir = await project({'Cargo.toml': '[package]\n', 'src/lib.rs': source});
  try {
    const all = names(dir, '--path', 'src/lib.rs');
    assert.deepEqual(all, ["<[&'a str] as Lt>::lt", "<[&'static str]>::lt2", '<dyn Tr<A> + Send>::d', '<dyn Tr<A, B> + Send>::e', 'after']);
    const select = filter => names(dir, '--path', 'src/lib.rs', '--filter', filter);
    assert.deepEqual(select('lt'), ["<[&'a str] as Lt>::lt"]);
    assert.deepEqual(select('lt2|after'), ["<[&'static str]>::lt2", 'after']);
    assert.deepEqual(select("<[&'static str]>"), ["<[&'static str]>::lt2"]);
    assert.deepEqual(select("<[&'a str] as Lt>::lt"), ["<[&'a str] as Lt>::lt"]);
    for (const name of all) assert.deepEqual(select(name), [name], name);
  } finally { await rm(dir, {recursive: true, force: true}); }
  assert.ok(matchingNames("[&'a str]|x", ['x']).has('x'));
  assert.ok(matchingNames("[&'a str]|x", ["m::[&'a str]"]).has("m::[&'a str]"));
});
// Every function name in each output format of one file, as a reader copies it.
async function copiedNames(dir) {
  const json = names(dir, '--path', 'a.js');
  const csv = run(dir, '--path', 'a.js', '--format', 'csv').stdout.trimEnd().split('\n').slice(4)
    .map(line => line.startsWith('"') ? line.slice(1, line.indexOf('",')).replaceAll('""', '"') : line.split(',')[0]);
  const markdown = run(dir, '--path', 'a.js', '--format', 'markdown').stdout.split('\n')
    .filter(line => line.startsWith('| o.')).map(line => line.split(' | ')[0].slice(2));
  const explain = [...run(dir, '--path', 'a.js', '--explain').stdout.matchAll(/^## (.*?) — /gm)].map(match => match[1]);
  return {json, csv, markdown, explain};
}
test('names copied from JSON, CSV and Markdown each select exactly their own backslash key', async () => {
  // The key values are a\b and a\\b; a name quotes a key and doubles each backslash again.
  const source = String.raw`const o = { 'a\\b'() {}, 'a\\\\b'() {}, other() {} };`;
  const dir = await project({'a.js': source});
  try {
    const {json, csv, markdown, explain} = await copiedNames(dir);
    assert.deepEqual(json, [String.raw`o.["a\\b"]`, String.raw`o.["a\\\\b"]`, 'o.other']);
    // JSON and CSV hold the raw name; Markdown escapes every backslash and bracket once more.
    assert.deepEqual(csv, json);
    assert.deepEqual(markdown, [String.raw`o.\["a\\\\b"\]`, String.raw`o.\["a\\\\\\\\b"\]`, 'o.other']);
    assert.deepEqual(explain, markdown);
    for (const copies of [json, csv, markdown, explain]) {
      for (const [index, copied] of copies.entries()) {
        assert.deepEqual(names(dir, '--path', 'a.js', '--filter', copied), [json[index]], copied);
        assert.deepEqual(names(dir, '--path', 'a.js', '--exclude', copied), json.filter((_, other) => other !== index), copied);
      }
    }
    // JSON text with its own escapes is not a name, so it selects nothing.
    assert.deepEqual(names(dir, '--path', 'a.js', '--filter', JSON.stringify(json[0]).slice(1, -1)), []);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
test('names copied from JSON, CSV and Markdown each select exactly their own entity key', async () => {
  const source = String.raw`const o = { '<'() {}, '&lt;'() {}, '&amp;'() {}, '&'() {}, other() {} };`;
  const dir = await project({'a.js': source});
  try {
    const {json, csv, markdown, explain} = await copiedNames(dir);
    assert.deepEqual(json, ["o.['<']", "o.['&lt;']", "o.['&amp;']", "o.['&']", 'o.other']);
    assert.deepEqual(csv, json);
    assert.deepEqual(markdown, [String.raw`o.\['&lt;'\]`, String.raw`o.\['&amp;lt;'\]`, String.raw`o.\['&amp;amp;'\]`, String.raw`o.\['&amp;'\]`, 'o.other']);
    assert.deepEqual(explain, markdown);
    for (const copies of [json, csv, markdown, explain]) {
      for (const [index, copied] of copies.entries()) {
        assert.deepEqual(names(dir, '--path', 'a.js', '--filter', copied), [json[index]], copied);
      }
    }
  } finally { await rm(dir, {recursive: true, force: true}); }
});
test('a pattern is read as written first, and as Markdown only if it selects nothing', () => {
  const select = (filter, candidates) => [...matchingNames(filter, candidates)];
  // As written: a name equal to the pattern wins over the Markdown reading of the same text.
  assert.deepEqual(select('&lt;', ['<', '&lt;']), ['&lt;']);
  assert.deepEqual(select('&lt;', ['<', 'x']), ['<']);
  assert.deepEqual(select('<', ['<', '&lt;']), ['<']);
  assert.deepEqual(select(String.raw`a\\b`, [String.raw`a\b`, String.raw`a\\b`]), [String.raw`a\\b`]);
  assert.deepEqual(select(String.raw`a\\b`, [String.raw`a\b`, 'c']), [String.raw`a\b`]);
  assert.deepEqual(select(String.raw`a\b`, [String.raw`a\b`, String.raw`a\\b`]), [String.raw`a\b`]);
  // Each alternative is tiered on its own, against all the names.
  assert.deepEqual(select('&lt;|x', ['<', 'x', '&lt;']), ['&lt;', 'x']);
  assert.deepEqual(select('&lt;|x', ['<', 'x']), ['<', 'x']);
  assert.deepEqual(select('&lt;|&gt;|x', ['<', '&gt;', 'x']), ['<', '&gt;', 'x']);
  // Duplicate candidates are one name, and nothing selects nothing.
  assert.deepEqual(select('x', ['x', 'x']), ['x']);
  assert.deepEqual(select('y', ['x']), []);
});
test('JavaScript names decode octal string escapes and identifier Unicode escapes', async () => {
  const source = String.raw`const o = { 'oct\101'() {}, 'z\0'() {}, 'n\8'() {}, abc() {}, 'abc2'() {}, x\u{62}() {} };
class C { priv = () => 1; #q() {} }
function foo() {}
const bar = () => 1;
obj.prop = () => 1;
class D { m() {} }`;
  const dir = await project({'a.js': source});
  try {
    assert.deepEqual(names(dir, '--path', 'a.js'), [
      // \0 is the NUL character, kept raw in the name (JSON text escapes it as \u0000).
      'o.octA', "o.['z\x00']", 'o.n8', 'o.abc', 'o.abc2', 'o.xb', 'C.priv', 'C.#q', 'foo', 'bar', 'obj.prop', 'D.m',
    ]);
    assert.deepEqual(names(dir, '--path', 'a.js', '--filter', 'abc|foo|octA'), ['o.octA', 'o.abc', 'foo']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});
test('filter patterns copied from Markdown lose Markdown escapes and entities', async () => {
  const dir = await project({'Cargo.toml': '[package]\n', 'src/lib.rs': 'struct H;\nimpl std::fmt::Display for H { fn fmt(&self) {} }\nfn top_level() {}\n', 'a.js': shapes});
  try {
    const markdown = run(dir, '--path', 'src/lib.rs', '--path', 'a.js', '--format', 'markdown').stdout;
    const cells = markdown.split('\n').filter(line => line.startsWith('| ') && !line.startsWith('| Name |') && !line.startsWith('| ---')).map(line => line.split(' | ')[0].slice(2));
    assert.ok(cells.includes('&lt;H as Display&gt;::fmt'), cells.join(','));
    assert.ok(cells.includes('Worker.\\#secret') && cells.includes('Worker.\\(anonymous@9:3\\)'), cells.join(','));
    const raw = names(dir, '--path', 'src/lib.rs', '--path', 'a.js');
    for (const [index, cell] of cells.entries()) {
      assert.deepEqual(names(dir, '--path', 'src/lib.rs', '--path', 'a.js', '--filter', cell), raw.filter(name => name === raw[index]), cell);
    }
    assert.deepEqual(names(dir, '--path', 'a.js', '--filter', 'Worker.\\(anonymous@9:3\\)\\|helper'), []);
    assert.deepEqual(names(dir, '--path', 'a.js', '--filter', 'Worker.\\(anonymous@9:3\\)|helper'), ['Worker.(anonymous@9:3)', 'helper']);
  } finally { await rm(dir, {recursive: true, force: true}); }
});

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
