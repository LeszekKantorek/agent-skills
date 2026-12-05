import { readFile, open, stat, lstat, realpath, readlink, rename, unlink } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { inputFiles, languageFor } from './input-files.mjs';
import { parse } from './parser.mjs';
import { analyzerFor } from './analyzers/registry.mjs';
import { aggregate } from './aggregation.mjs';
import { makeReport, markdown, csv, json, diagnosticText, globalDiagnosticText, sortMetrics, escapeControls } from './public-report.mjs';
import { checkPattern } from './name-patterns.mjs';

const usage = `Usage:
  node measure.mjs [options]
  node measure.mjs --help

Measure Cognitive Complexity and Halstead Volume of Rust (.rs) and
JavaScript (.js, .mjs) functions. Every option takes one value except
--triage, --explain, --help and -h. Only --path may be repeated (--triage
and --explain may be repeated harmlessly); any other option given twice is
an error.

Options:
  --path <file-or-glob>  Files to report. Repeat for several; quote globs.
                         With no --path the report is empty. A value must not
                         be empty.
  --format <format>      json (default), markdown or csv.
  --filter <pattern>     Present only functions whose qualified name matches.
  --exclude <pattern>    Then remove functions whose qualified name matches.
  --sort <metric>        Order functions by cognitive or halstead, largest
                         first; triage (only with --triage) puts Act before
                         Inspect before OK, then larger Cognitive first.
                         Ties keep file order; functions with an error (no
                         metric, no verdict) come last. Default: file order.
  --top <n>              Present only the first n functions (a positive
                         integer) after --filter, --exclude and --sort.
                         Without --sort these are the first n in file order.
  --triage               Add a verdict (Act, Inspect or OK) and the situations
                         behind it to every function, and a verdict to every
                         file (module). Percentiles are taken over the
                         functions left by --path and --exclude, per language,
                         whatever --filter and --top present.
  --explain              Markdown with annotated source and score columns per
                         function; overrides --format.
  --output <file>        Write the report to a file instead of standard output.
  --help, -h             Print this help to standard output and exit 0, even
                         when other arguments are present.

Skipped directories:
  A ** does not descend into node_modules or .git, into target next to a
  Cargo.toml, or into dist or build next to a package.json. A literal or
  star segment and a plain path still reach them: node_modules/a/**/*.js
  and node_modules/a/b.js work.

Patterns (--filter, --exclude):
  A name splits into segments at :: and . (not inside <...>, (...) or [...]).
  A pattern matches when its segments equal a contiguous run of the name's
  segments, compared whole and case-sensitively: new matches a::new, not
  new_state; S::new matches that method; tests matches everything in module
  tests. Separate alternatives with |; \\| is a literal |. Blank patterns,
  alternatives and segments are errors.

Output formats:
  json      Full report: summary, files, functions with Halstead counts, and
            diagnostics, all keys in snake_case. Raw values; a location is
            file:line:column and end_line is the last line of the function.
            A diagnostic is {code, message, name, location, end_line}.
  markdown  Summary and a table of functions.
  csv       Metadata lines starting with #, then one row per function with
            its End Line.
  Markdown, csv and --explain begin with the same summary line (files,
  functions presented of found, function discovery, analysis errors).
  With --triage, json adds population, modules and a triage object per
  function; markdown, csv and --explain add a Population line, and markdown
  a table of modules.
  Every format shows the version. Functions are in file
  order unless --sort is given; --sort and --top apply to every format and to
  --explain. Diagnostics are not affected by --filter, --exclude, --sort or
  --top.

Exit codes:
  0  Success, or --help.
  1  Invalid arguments (nothing is written), or an error occurred. A partial
     report is still written when a reliable input result is available.
`;

class UsageError extends Error {}
const usageError = message => new UsageError(message);

function argumentsOf(args) {
  // --help wins over every other argument, valid or not.
  if (args.includes('--help') || args.includes('-h')) return { help: true };
  const options = { paths: [], format: 'json', explain: false, triage: false };
  const given = new Set();
  const valueOptions = ['--path', '--format', '--output', '--filter', '--exclude', '--sort', '--top'];
  for (let i = 0; i < args.length; i++) {
    const key = args[i];
    if (key === '--explain') { options.explain = true; continue; }
    if (key === '--triage') { options.triage = true; continue; }
    if (!valueOptions.includes(key)) {
      throw usageError(key.startsWith('-') ? `Unknown option ${key}` : `Unexpected argument ${key}`);
    }
    if (i + 1 === args.length || args[i + 1].startsWith('--')) throw usageError(`${key} needs a value`);
    const value = args[++i];
    if (key === '--path') {
      if (value === '') throw usageError('--path needs a non-empty value');
      options.paths.push(value);
      continue;
    }
    const name = key.slice(2);
    // Every other option takes one value.
    if (given.has(key)) throw usageError(`${key} given more than once`);
    given.add(key);
    if (key === '--filter' || key === '--exclude') {
      // One pattern per option; `|` combines alternatives.
      const {pattern, error} = checkPattern(value);
      if (error) throw usageError(`Invalid ${key}: ${error}`);
      options[name] = pattern;
    } else if (key === '--format') {
      if (!['json', 'markdown', 'csv'].includes(value)) throw usageError(`--format must be json, markdown or csv (got ${value})`);
      options.format = value;
    } else if (key === '--sort') {
      if (!sortMetrics.includes(value)) throw usageError(`--sort must be cognitive, halstead or triage (got ${value})`);
      options.sort = value;
    } else if (key === '--top') {
      if (!/^[1-9][0-9]*$/.test(value) || !Number.isSafeInteger(Number(value))) throw usageError(`--top must be a positive integer (got ${value})`);
      options.top = Number(value);
    } else options[name] = value;
  }
  if (options.sort === 'triage' && !options.triage) throw usageError('--sort triage needs --triage');
  return options;
}
const diagnostic = (code, category, message, fileId = null) => ({ code, category, message: String(message), fileId, range: null, owner: null, affectedMetrics: [], affectsFunctionDiscovery: true });
const normalized = file => {
  const absolute = path.resolve(file);
  return process.platform === 'win32' ? absolute.toLowerCase() : absolute;
};

// Resolve each existing component, including dangling symbolic links, before
// comparing paths that may not exist yet. Keep link targets' dot segments until
// their preceding components have been followed.
async function prospectivePath(file) {
  const absolute = path.resolve(file);
  const split = value => process.platform === 'win32' ? value.split(/[\\/]+/) : value.split(/\/+/);
  let root = path.parse(absolute).root;
  let current = root, parts = split(absolute.slice(root.length)), links = 0;
  while (parts.length) {
    const part = parts.shift();
    if (!part || part === '.') continue;
    if (part === '..') { current = path.dirname(current); continue; }
    const candidate = path.join(current, part);
    let info;
    try { info = await lstat(candidate); }
    catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error; }
    if (!info?.isSymbolicLink()) { current = candidate; continue; }
    if (++links > 40) throw Error('Too many symbolic links in input path');
    const link = await readlink(candidate);
    if (path.isAbsolute(link)) { root = path.parse(link).root; current = root; parts.unshift(...split(link.slice(root.length))); }
    else parts.unshift(...split(link));
  }
  return normalized(await realSpelling(current));
}

// The path as the file system spells it, with 8.3 short names and subst drives
// expanded as realpath does for the output: the real path of the nearest existing
// directory with the missing rest appended.
async function realSpelling(file) {
  const rest = [];
  for (let dir = file; ; dir = path.dirname(dir)) {
    try { return path.join(await realpath(dir), ...rest); }
    catch { if (dir === path.dirname(dir)) return file; }
    rest.unshift(path.basename(dir));
  }
}

// The file the report replaces: the real path of the directory and the last
// component followed through symbolic links, which may dangle. Unlike
// prospectivePath, which gives inputs a key for comparison, it leaves '..' to the
// file system, fails on a missing directory and keeps the real spelling.
async function resolveDestination(target) {
  // Keep '..' intact until the filesystem has followed preceding symlinks.
  const drive = process.platform === 'win32' && /^[a-z]:/i.test(target) && !path.isAbsolute(target) ? target.slice(0, 2) : '';
  let current = path.isAbsolute(target) ? target
    : `${drive ? path.resolve(drive) : process.cwd()}${path.sep}${target.slice(drive.length)}`;
  for (let depth = 0; depth < 40; depth++) {
    // A trailing separator requires a directory, which cannot be a report file.
    if ((process.platform === 'win32' ? /[\\/]$/ : /\/$/).test(current)) throw Error('Output is not a regular file');
    let info;
    try { info = await lstat(current); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const parent = await realpath(path.dirname(current));
    if (!info || !info.isSymbolicLink()) return path.join(parent, path.basename(current));
    const link = await readlink(current);
    current = path.isAbsolute(link) ? link : `${parent}${path.sep}${link}`;
  }
  throw Error('Too many output symbolic links');
}

async function destinationIdentity(target, files) {
  const destinationPath = await prospectivePath(target);
  let destination;
  try { destination = await stat(target, { bigint: true }); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (destination && !destination.isFile()) throw Error('Output is not a regular file');
  for (const file of files) {
    if (normalized(file) === normalized(target) || await prospectivePath(file) === destinationPath) {
      throw Error('Output aliases an input file');
    }
    let source;
    try { source = await stat(file, { bigint: true }); }
    catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue;
      throw Error(`Cannot establish input identity: ${error.message}`);
    }
    if (destination) {
      if (source.ino === 0n || destination.ino === 0n) throw Error('Cannot establish file identity');
      if (source.dev === destination.dev && source.ino === destination.ino) throw Error('Output aliases an input file');
    }
  }
  return destination;
}

async function writeSafely(target, files, content) {
  if (target === '') throw Error('Output path is empty');
  const destination = await resolveDestination(target);
  const initial = await destinationIdentity(destination, files);
  const temporary = path.join(path.dirname(destination), `.ccm-${randomUUID()}.tmp`);
  let handle, ownsTemporary = false;
  try {
    handle = await open(temporary, 'wx');
    ownsTemporary = true;
    if (initial) await handle.chmod(Number(initial.mode & 0o777n));
    await handle.writeFile(content);
    await handle.close();
    handle = undefined;
    if (await resolveDestination(target) !== destination) throw Error('Output changed during publication');
    const current = await destinationIdentity(destination, files);
    if (Boolean(initial) !== Boolean(current) || initial && (initial.dev !== current.dev || initial.ino !== current.ino)) {
      throw Error('Output changed during publication');
    }
    await rename(temporary, destination);
    ownsTemporary = false;
  } finally {
    try { if (handle) await handle.close(); }
    finally { if (ownsTemporary) await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  }
}

// The message of a file system error without the absolute path that Node adds,
// because the location of the diagnostic already names the file.
const messageWithoutPath = error => error.path === undefined ? error.message
  : error.message.replace(`, ${error.syscall} '${error.path}'`, '');

async function analyzeFile(file) {
  const fileId = path.resolve(file);
  const language = languageFor(file);
  if (!language) {
    try {
      const info = await stat(file);
      if (!info.isFile()) throw Error('Input is not a regular file');
      return { fileId, source: null, analysis: null, diagnostics: [diagnostic('unsupported-language', 'unsupported', 'Unsupported language', fileId)] };
    } catch (error) {
      return { fileId, source: null, analysis: null, diagnostics: [diagnostic('read-error', 'input', messageWithoutPath(error), fileId)] };
    }
  }
  let source, parsed;
  try {
    // A byte order mark is not part of the text: columns of the first line ignore it.
    source = (await readFile(file, 'utf8')).replace(/^\uFEFF/, '');
    parsed = await parse(source, language);
    const analysis = analyzerFor(language).analyze(parsed.tree, source, fileId);
    return { fileId, source: { fileId, source }, analysis, diagnostics: [] };
  } catch (error) {
    return { fileId, source: source === undefined ? null : { fileId, source }, analysis: null,
      diagnostics: [diagnostic(source === undefined ? 'read-error' : 'analysis-error', source === undefined ? 'input' : 'internal', source === undefined ? messageWithoutPath(error) : error.message, fileId)] };
  } finally { parsed?.dispose(); }
}

// A reader that stops early (`| head`) closes the pipe: stop without a stack trace.
process.stdout.on('error', error => {
  if (error.code === 'EPIPE') process.exit(process.exitCode ?? 0);
  process.stderr.write(`${escapeControls(error.message)}\n`);
  process.exit(1);
});

async function main() {
  const options = argumentsOf(process.argv.slice(2));
  if (options.help) { process.stdout.write(usage); return; }
  const cwd = process.cwd();
  const inputErrors = [];
  const files = await inputFiles(options.paths, cwd, inputErrors);
  const results = [];
  for (const file of files) results.push(await analyzeFile(file));
  const globals = inputErrors.map(error => diagnostic('input-glob-error', 'input', `${error.file}: ${error.message}`));
  const aggregateResult = aggregate(results, globals);
  const hasInputFailure = aggregateResult.diagnostics.some(d => d.category === 'input' || d.category === 'internal');
  const usableInput = aggregateResult.files.some(file => file.analyzed ||
    aggregateResult.diagnostics.some(d => d.fileId === file.fileId && d.code === 'unsupported-language'));
  const canPublish = !hasInputFailure || usableInput;
  const { report, presented } = makeReport(aggregateResult, options.filter, options.exclude, { sort: options.sort, top: options.top, triage: options.triage });
  const globalErrors = aggregateResult.diagnostics.filter(d => d.fileId === null).map(globalDiagnosticText);
  const messages = [diagnosticText(report), ...globalErrors].filter(Boolean).join('\n');
  if (messages) process.stderr.write(messages + '\n');
  if (!canPublish) {
    process.exitCode = 1;
    return;
  }
  const output = options.explain || options.format === 'markdown' ? markdown(report, presented, aggregateResult, options.explain)
    : options.format === 'csv' ? csv(report) : json(report);
  // The exit code is set first: a reader that closes the pipe early ends the process with it.
  if (report.summary.has_errors) process.exitCode = 1;
  if (options.output !== undefined) await writeSafely(options.output, files, output);
  else process.stdout.write(output);
}
main().catch(error => {
  process.stderr.write(`${escapeControls(error.message)}\n${error instanceof UsageError ? 'Run with --help for usage.\n' : ''}`);
  process.exitCode = 1;
});
