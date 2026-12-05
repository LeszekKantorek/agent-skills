import { readdir, stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import { compare } from './compare.mjs';

function segmentExpression(segment) {
  let source = '^';
  for (let i = 0; i < segment.length; i++) {
    const c = segment[i];
    if (c === '*') source += '.*';
    else if (c === '?') source += '.';
    else if (c === '[') {
      const end = segment.indexOf(']', i + 1);
      if (end < 0) source += '\\[';
      else { let group = segment.slice(i + 1, end); if (group.startsWith('!')) group = '^' + group.slice(1); source += '[' + group + ']'; i = end; }
    } else source += c.replace(/[\\^$+.()|{}]/g, '\\$&');
  }
  return new RegExp(source + '$');
}

function prepareGlob(pattern, cwd, recordError) {
  const patternBody = pattern.slice(path.parse(pattern).root.length);
  // Validate the expanded spelling before resolve removes segments followed by '..'.
  // On Windows both slash forms are path separators; POSIX backslashes are literal.
  try {
    const separators = path.sep === '\\' ? /[\\/]/ : /\//;
    for (const segment of patternBody.split(separators)) {
      if (segment !== '**' && /[?*\[]/.test(segment)) segmentExpression(segment);
    }
  } catch (error) { recordError(pattern, error); return null; }
  const absolute = path.resolve(cwd, pattern);
  const root = path.parse(absolute).root;
  const parts = absolute.slice(root.length).split(path.sep);
  // Mark wildcard characters originating in cwd before resolving. Resolving
  // both spellings applies the same lexical '..' operations to their segments.
  let marker = '__ccm_literal_cwd__';
  while (cwd.includes(marker) || pattern.includes(marker)) marker += '_';
  const markedCwd = cwd.replace(/[?*\[]/g, character => `${marker}${character.charCodeAt(0)}_`);
  const marked = path.resolve(markedCwd, pattern);
  const markedRoot = path.parse(marked).root;
  const syntaxParts = marked.slice(markedRoot.length).split(path.sep);
  let expressions;
  try { expressions = syntaxParts.map(part => part !== '**' && /[?*\[]/.test(part) ? segmentExpression(part) : null); }
  catch (error) { recordError(absolute, error); return null; }
  return {root, parts, syntaxParts, expressions, absolute};
}

// Directories that hold dependencies or build output, not the project's own code.
// A ** does not descend into them; `target`, `dist` and `build` only when the manifest of their
// ecosystem is next to them. A literal or star segment and a plain path still reach them.
const alwaysSkipped = new Set(['node_modules', '.git']);
const skippedNextTo = new Map([['target', 'Cargo.toml'], ['dist', 'package.json'], ['build', 'package.json']]);
const skippedByDoubleStar = (name, siblings) => alwaysSkipped.has(name) || (skippedNextTo.has(name) && siblings.some(entry => entry.name === skippedNextTo.get(name)));

async function traverseGlob(prepared, files, recordError) {
  const {root, parts, syntaxParts, expressions, absolute} = prepared;
  // A path that vanished or runs through a file matches nothing; other errors are recorded.
  const recordWalkError = (file, error) => {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') recordError(file, error);
  };
  const entriesOf = async dir => {
    try { return await readdir(dir, { withFileTypes: true }); } catch (e) { recordWalkError(dir, e); return null; }
  };
  // A ** matches no directory, then each directory below dir that it does not skip,
  // once per real directory on the way. As the last part it also matches files.
  async function walkDoubleStar(dir, index, ancestors) {
    await walk(dir, index + 1, ancestors);
    const entries = await entriesOf(dir);
    if (!entries) return;
    let identity;
    try { identity = await realpath(dir); } catch (e) { recordWalkError(dir, e); return; }
    if (ancestors.has(identity)) return;
    const next = new Set(ancestors); next.add(identity);
    for (const entry of entries) {
      const child = path.join(dir, entry.name);
      let directory = entry.isDirectory();
      if (entry.isSymbolicLink()) {
        try { directory = (await stat(child)).isDirectory(); } catch (e) { recordWalkError(child, e); continue; }
      }
      if (directory) { if (!skippedByDoubleStar(entry.name, entries)) await walk(child, index, next); }
      else if (index === parts.length - 1) await walk(child, index + 1, next);
    }
  }
  async function walk(dir, index, ancestors) {
    if (index === parts.length) {
      try { if ((await stat(dir)).isFile()) files.add(path.resolve(dir)); } catch (e) { recordWalkError(dir, e); }
      return;
    }
    if (syntaxParts[index] === '**') await walkDoubleStar(dir, index, ancestors);
    else if (expressions[index]) {
      const entries = await entriesOf(dir);
      if (!entries) return;
      const match = expressions[index];
      for (const entry of entries) if (match.test(entry.name)) await walk(path.join(dir, entry.name), index + 1, ancestors);
    } else await walk(path.join(dir, parts[index]), index + 1, ancestors);
  }
  try { await walk(root, 0, new Set()); } catch (error) { recordError(absolute, error); }
}

// Orders paths as if every separator were `/`, so Windows and POSIX sort alike.
const bySlashedPath = (a, b) => compare(a.replaceAll('\\', '/'), b.replaceAll('\\', '/'));

// Keeps one path per real file. Of the aliases of one file it keeps the one
// whose base name, or else extension, matches the real file.
async function deduplicateAliases(files) {
  const seen = new Map(), result = [];
  for (const file of [...files].sort(bySlashedPath)) {
    let real;
    try { real = await realpath(file); } catch { real = file; }
    const identity = process.platform === 'win32' ? real.toLowerCase() : real;
    if (!seen.has(identity)) { seen.set(identity, result.length); result.push(file); continue; }
    const rank = candidate => path.basename(candidate) === path.basename(real) ? 2 : path.extname(candidate) === path.extname(real) ? 1 : 0;
    const index = seen.get(identity);
    if (rank(file) > rank(result[index])) result[index] = file;
  }
  return result.sort(bySlashedPath);
}

export async function inputFiles(patterns, cwd = process.cwd(), errors = []) {
  const recordError = (file, error) => {
    if (!errors.some(e => e.file === file && e.code === error.code && e.message === error.message)) {
      errors.push({file, code: error.code, message: error.message});
    }
  };
  const files = new Set();
  patterns = patterns.flatMap(function expand(pattern) {
    const match = /\{([^{}]*,[^{}]*)\}/.exec(pattern);
    return match ? match[1].split(',').flatMap(part => expand(pattern.slice(0, match.index) + part + pattern.slice(match.index + match[0].length))) : [pattern];
  });
  for (const pattern of patterns) {
    const patternBody = pattern.slice(path.parse(pattern).root.length);
    if (!/[?*\[]/.test(patternBody)) { files.add(path.resolve(cwd, pattern)); continue; }
    const prepared = prepareGlob(pattern, cwd, recordError);
    if (prepared) await traverseGlob(prepared, files, recordError);
  }
  return deduplicateAliases(files);
}
export function languageFor(file) {
  return ({ '.rs': 'rust', '.js': 'javascript', '.mjs': 'javascript' })[path.extname(file)] ?? null;
}
