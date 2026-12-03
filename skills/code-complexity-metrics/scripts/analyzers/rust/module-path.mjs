import {existsSync} from 'node:fs';
import path from 'node:path';

// Nearest ancestor directory containing Cargo.toml, cached per directory so
// each directory is checked at most once per process.
const crateRoots = new Map();
function crateRoot(directory) {
  const visited = [];
  let current = directory, root = null;
  for (;;) {
    if (crateRoots.has(current)) { root = crateRoots.get(current); break; }
    visited.push(current);
    if (existsSync(path.join(current, 'Cargo.toml'))) { root = current; break; }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  for (const dir of visited) crateRoots.set(dir, root);
  return root;
}

const stem = file => path.basename(file, path.extname(file));

/**
 * Module segments of a Rust file, derived from its path without reading
 * `mod` declarations or `#[path]` attributes.
 *
 * - `<crate>/src/**`: directories below src plus the file stem; a final `mod`
 *   is dropped, and so is `lib` or `main` directly in src (the crate root):
 *   src/lib.rs gives none, src/a/mod.rs gives `a`, src/a/lib.rs `a::lib`.
 * - `<crate>/src/bin/**`, `<crate>/tests/**`, `examples/**`, `benches/**` and
 *   any other directory: the path below that first directory plus the stem;
 *   a final `main` or `mod` is dropped unless it is the only segment. Thus
 *   src/bin/cli.rs and src/bin/cli/main.rs give `cli`, src/bin/main.rs gives
 *   `main`, tests/support/mod.rs gives `support`. A file directly in the
 *   crate directory (build.rs) gives its stem.
 * - Without Cargo.toml in any ancestor directory: the file stem.
 */
export function rustModulePath(fileId) {
  if (typeof fileId !== 'string' || !path.isAbsolute(fileId)) return [stem(String(fileId))];
  const root = crateRoot(path.dirname(fileId));
  if (root === null) return [stem(fileId)];
  const relative = path.relative(root, fileId).split(/[\\/]+/);
  const parts = [...relative.slice(0, -1), stem(fileId)];
  const isBinary = parts[0] === 'src' && parts[1] === 'bin' && parts.length > 2;
  if (parts[0] === 'src' && !isBinary && parts.length > 1) {
    const segments = parts.slice(1);
    const isCrateRoot = segments.length === 1 && ['lib', 'main'].includes(segments[0]);
    if (isCrateRoot || segments.at(-1) === 'mod') segments.pop();
    return segments;
  }
  const segments = isBinary ? parts.slice(2) : parts.length > 1 ? parts.slice(1) : parts;
  if (segments.length > 1 && ['main', 'mod'].includes(segments.at(-1))) segments.pop();
  return segments;
}
