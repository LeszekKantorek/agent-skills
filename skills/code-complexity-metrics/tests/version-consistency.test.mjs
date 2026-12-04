import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {readFile, readdir} from 'node:fs/promises';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

const skillDir = fileURLToPath(new URL('..', import.meta.url));
const repoDir = path.resolve(skillDir, '..', '..');
const cli = path.join(skillDir, 'scripts', 'measure.mjs');

// A JSON file holds the version at a path of keys; a text file matches a pattern whose group 1 is the version.
const jsonAt = (file, keys) => ({file, where: `${file} ${keys.join('.')}`,
  get: text => keys.reduce((node, key) => node?.[key], JSON.parse(text)),
  set: (text, version) => { const doc = JSON.parse(text); keys.slice(0, -1).reduce((node, key) => node[key], doc)[keys.at(-1)] = version; return JSON.stringify(doc, null, 2); }});
const textAt = (file, pattern) => ({file, where: `${file} ${pattern}`,
  get: text => pattern.exec(text)?.[1],
  set: (text, version) => text.replace(pattern, (whole, current) => whole.replace(current, version))});

async function locations() {
  const skills = (await readdir(path.join(repoDir, 'skills'), {withFileTypes: true})).filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  return [
    jsonAt('skills/code-complexity-metrics/package.json', ['version']),
    jsonAt('skills/code-complexity-metrics/package-lock.json', ['version']),
    jsonAt('skills/code-complexity-metrics/package-lock.json', ['packages', '', 'version']),
    jsonAt('skills/code-complexity-metrics/references/report-schema.json', ['properties', 'version', 'const']),
    jsonAt('plugin.json', ['version']),
    jsonAt('.claude-plugin/marketplace.json', ['plugins', '0', 'version']),
    jsonAt('.agents/plugins/marketplace.json', ['version']),
    jsonAt('.agents/plugins/marketplace.json', ['plugins', '0', 'version']),
    // A checkout may have CRLF line endings (core.autocrlf on Windows): every pattern accepts both.
    textAt('README.md', /^Version: ([^\s]+)\r?$/m),
    ...skills.map(name => textAt(`skills/${name}/SKILL.md`, /^metadata:\r?\n  version: "([^"\r\n]+)"\r?$/m)),
  ];
}
const sources = async list => new Map(await Promise.all([...new Set(list.map(l => l.file))].map(async file => [file, await readFile(path.join(repoDir, file), 'utf8')])));
// The locations whose version differs from the expected one.
const mismatches = (list, texts, expected) => list.filter(l => l.get(texts.get(l.file)) !== expected).map(l => l.where);

test('every file that states the version states the version of package.json', async () => {
  const list = await locations(), texts = await sources(list);
  const expected = JSON.parse(texts.get('skills/code-complexity-metrics/package.json')).version;
  assert.match(expected, /^\d+\.\d+\.\d+$/);
  assert.deepEqual(mismatches(list, texts, expected), []);
  assert.ok(list.length >= 11, 'README, plugin, marketplaces, package files, schema and SKILL.md files are all covered');
  assert.ok(list.some(l => l.file === 'skills/procedural-skill-creator/SKILL.md'));
  assert.ok(list.some(l => l.file === 'skills/code-complexity-metrics/SKILL.md'));
});
test('the report states the version of package.json', async () => {
  const result = spawnSync(process.execPath, [cli], {encoding: 'utf8'});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).version, JSON.parse(await readFile(path.join(skillDir, 'package.json'), 'utf8')).version);
});
test('a version that differs in any one of the files is detected', async () => {
  const list = await locations(), texts = await sources(list);
  const expected = JSON.parse(texts.get('skills/code-complexity-metrics/package.json')).version;
  for (const [index, l] of list.entries()) {
    assert.equal(l.get(texts.get(l.file)), expected, l.where);
    const changed = new Map(texts); changed.set(l.file, l.set(texts.get(l.file), '9.9.9'));
    // Only this location changes: the same file may hold another one, which keeps its version.
    assert.deepEqual(mismatches(list, changed, expected), [l.where], `${index}: ${l.where}`);
  }
});
test('the versions are found, and one changed, in files with CRLF line endings', async () => {
  const list = await locations(), texts = await sources(list);
  const expected = JSON.parse(texts.get('skills/code-complexity-metrics/package.json')).version;
  const crlf = new Map([...texts].map(([file, text]) => [file, text.replace(/\r?\n/g, '\r\n')]));
  assert.ok([...crlf.values()].some(text => text.includes('\r\n')));
  assert.deepEqual(mismatches(list, crlf, expected), []);
  for (const l of list) {
    const changed = new Map(crlf); changed.set(l.file, l.set(crlf.get(l.file), '9.9.9'));
    assert.deepEqual(mismatches(list, changed, expected), [l.where], l.where);
  }
});
