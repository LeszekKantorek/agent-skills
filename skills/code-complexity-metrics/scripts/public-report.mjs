import path from 'node:path';
import { readFileSync, realpathSync } from 'node:fs';
import { compare } from './compare.mjs';
import { triage, verdictRank } from './triage.mjs';

const applicationVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

// The report holds raw values. Each renderer encodes only what its own format
// needs: JSON.stringify escapes JSON, csvCell quotes CSV and cell() escapes
// Markdown. Text written to a terminal or as one line of source is passed
// through escapeControls.
const controlCharacters = /[\x00-\x1f\x7f-\x9f\u2028\u2029]/g;

/**
 * Replace control characters, line and paragraph separators by `\n`, `\t` or
 * `\uXXXX` so that the text stays on one line and cannot drive a terminal.
 * Backslashes stay as they are: this is for people to read, not to decode.
 */
export const escapeControls = value => value.replace(controlCharacters, char => {
  if (char === '\r') return '\\r';
  if (char === '\n') return '\\n';
  if (char === '\t') return '\\t';
  return `\\u${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}`;
});

function displayPath(fileId) {
  if (!path.isAbsolute(fileId)) return fileId;
  // Only strip namespace prefixes whose ordinary Windows equivalents are known.
  function ordinaryWindowsPath(value) {
    return value.replace(/^\\\\\?\\UNC\\([^\\]+)\\([^\\]+)(?=\\|$)/i, '\\\\$1\\$2')
      .replace(/^\\\\\?\\([a-z]:\\)/i, '$1');
  }
  // A file that does not exist (a read error) is resolved through its nearest existing
  // ancestor, with the remaining segments appended.
  function realLocation(value) {
    const rest = [];
    for (let current = value; ; current = path.dirname(current)) {
      try { return path.join(realpathSync(current), ...rest); } catch { /* try the parent */ }
      if (path.dirname(current) === current) throw Error('no existing ancestor');
      rest.unshift(path.basename(current));
    }
  }
  // The path of `fileId` relative to `cwd`. When it leaves the working directory only
  // because the two are spelled through different links (macOS `/var` -> `/private/var`,
  // a symlinked directory, a Windows junction), the relative path of their real
  // locations is used instead; if that cannot be found, or also leaves, the plain one stays.
  function relativeToDirectory(cwd, fileId) {
    const plain = path.relative(cwd, fileId);
    const leaves = value => value === '..' || value.startsWith(`..${path.sep}`) || path.isAbsolute(value);
    if (!leaves(plain)) return plain;
    try {
      const real = path.relative(realpathSync(cwd), realLocation(fileId));
      return leaves(real) ? plain : real;
    } catch { return plain; }
  }
  let cwd = process.cwd();
  if (path.sep === '\\') {
    fileId = ordinaryWindowsPath(fileId);
    cwd = ordinaryWindowsPath(cwd);
    if (/^\\\\[?.]\\/.test(fileId) || /^\\\\[?.]\\/.test(cwd)) return fileId.replaceAll('\\', '/');
  }
  const differentWindowsRoot = path.sep === '\\'
    && path.parse(cwd).root.replace(/\\+$/, '').toLowerCase() !== path.parse(fileId).root.replace(/\\+$/, '').toLowerCase();
  // The working directory itself (`--path .`) is shown as `.`, not as an empty path.
  const displayed = differentWindowsRoot ? fileId : relativeToDirectory(cwd, fileId) || '.';
  return path.sep === '\\' ? displayed.replaceAll('\\', '/') : displayed;
}
// A public diagnostic, and the error of a function record, is {code, message}. Text
// for people (Markdown, CSV, standard error) joins them as `code: message`.
const errorText = diagnostic => [diagnostic.code, diagnostic.message].filter(Boolean).join(': ');
export const globalDiagnosticText = diagnostic => escapeControls(errorText(diagnostic));
// Order of the diagnostics of a report: by location, then by what they say.
function compareReportDiagnostics(a, b) {
  return compare(a.path, b.path) || a.row - b.row || a.column - b.column
    || (a.end_line === null ? b.end_line === null ? 0 : 1 : b.end_line === null ? -1 : a.end_line - b.end_line)
    || compare(a.code, b.code) || compare(a.message, b.message) || compare(a.name, b.name);
}

// The last line of a range, counted from 1. A range that ends at the very start
// of a line (it includes the line break before) ends on the line before.
const endLineOf = ({startPosition, endPosition, startIndex, endIndex}) =>
  endPosition.column === 0 && endPosition.row > startPosition.row && endIndex > startIndex ? endPosition.row : endPosition.row + 1;

// End index of the `[...]` group opening at `start`. A quote directly after `[`
// opens a quoted JavaScript key whose text is opaque, so ['p(q'] or ['a]b'] stays
// one group; other quotes, such as Rust lifetimes in [&'a str], are ordinary.
function bracketEnd(text, start) {
  const quote = text[start + 1];
  let i = start + 1;
  if (quote === '"' || quote === "'") {
    for (i = start + 2; i < text.length && text[i] !== quote; i++) if (text[i] === '\\') i++;
    i++;
  }
  for (let depth = 1; i < text.length; i++) {
    if (text[i] === '[') depth++;
    else if (text[i] === ']' && --depth === 0) return i;
  }
  return text.length - 1;
}

// Split a qualified name or pattern at `::` and `.` outside brackets, so that
// `<Heading as Display>`, `(anonymous@15:16)` and `['a.b']` each stay one segment.
function nameSegments(name) {
  const segments = [];
  let depth = 0, current = '';
  for (let i = 0; i < name.length; i++) {
    const char = name[i];
    if (char === '[') {
      const end = bracketEnd(name, i);
      current += name.slice(i, end + 1);
      i = end;
      continue;
    }
    if (char === '<' || char === '(') depth++;
    else if ((char === '>' && name[i - 1] !== '-') || char === ')') depth = Math.max(0, depth - 1);
    const separator = depth === 0 ? (char === '.' ? 1 : name.startsWith('::', i) ? 2 : 0) : 0;
    if (separator) { segments.push(current); current = ''; i += separator - 1; }
    else current += char;
  }
  segments.push(current);
  return segments;
}

// Split a filter at `|` outside `[...]` groups; `\|` copied from Markdown is literal.
function filterAlternatives(filter) {
  const alternatives = [];
  let current = '';
  for (let i = 0; i < filter.length; i++) {
    const char = filter[i];
    if (char === '\\' && i + 1 < filter.length) { current += char + filter[++i]; continue; }
    if (char === '[') { const end = bracketEnd(filter, i); current += filter.slice(i, end + 1); i = end; continue; }
    if (char === '|') { alternatives.push(current); current = ''; }
    else current += char;
  }
  alternatives.push(current);
  return alternatives;
}

// Patterns copied from a Markdown table or heading lose its escapes and entities:
// `\(anonymous@9:3\)` is `(anonymous@9:3)` and `&lt;T as U&gt;` is `<T as U>`.
// A numeric entity above U+10FFFF is no character and stays as written.
const markdownText = pattern => pattern
  .replace(/\\([\\`*_[\]()|!~#])/g, '$1')
  .replace(/&#(\d+);/g, (entity, code) => Number(code) <= 0x10FFFF ? String.fromCodePoint(Number(code)) : entity)
  .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

// A pattern segment equals a name segment, or names the property of a JavaScript accessor.
const segmentMatches = (pattern, segment) => pattern === segment || /^[gs]et /.test(segment) && segment.slice(4) === pattern;

const unique = values => [...new Set(values)];

// Does a run of whole name segments equal the pattern's segments?
const containsRun = (pattern, segments) => {
  for (let start = 0; start + pattern.length <= segments.length; start++) {
    if (pattern.every((part, offset) => segmentMatches(part, segments[start + offset]))) return true;
  }
  return false;
};

/**
 * The names selected by a --filter or --exclude pattern. Each `|` alternative
 * matches a contiguous run of whole name segments of the raw names, which is
 * what JSON shows. A name copied from CSV is raw too. A name copied from
 * Markdown has escapes and entities, so an alternative that selects no name as
 * written is read once more with them decoded. An alternative that is itself a
 * name therefore wins over its Markdown reading.
 */
export function matchingNames(filter, names) {
  const candidates = unique(names).map(name => [name, nameSegments(name)]);
  const matched = new Set();
  for (const alternative of filterAlternatives(filter)) {
    for (const form of unique([alternative, markdownText(alternative)])) {
      const pattern = nameSegments(form);
      const hits = candidates.filter(([, segments]) => containsRun(pattern, segments));
      for (const [name] of hits) matched.add(name);
      if (hits.length) break;
    }
  }
  return matched;
}

/**
 * Check a --filter or --exclude pattern and trim the whitespace around each
 * `|` alternative. Returns `{pattern}`, or `{error}` for a pattern that could
 * never match: a blank pattern or alternative, an alternative that is blank
 * once its Markdown escapes and entities are decoded, or one with a blank
 * segment (`a.`, `.a`, `a::::b`).
 */
export function checkPattern(pattern) {
  if (pattern.trim() === '') return {error: 'empty pattern'};
  const alternatives = filterAlternatives(pattern).map(alternative => alternative.trim());
  for (const alternative of alternatives) {
    if (alternative === '') return {error: 'empty alternative'};
    const decoded = markdownText(alternative);
    if (decoded.trim() === '') return {error: `blank alternative ${JSON.stringify(alternative)}`};
    if ([alternative, decoded].some(form => nameSegments(form).some(segment => segment.trim() === ''))) {
      return {error: `empty segment in ${JSON.stringify(alternative)}`};
    }
  }
  return {pattern: alternatives.join('|')};
}

export const sortMetrics = ['cognitive', 'halstead', 'triage'];

// The sort key of a function; null when its metrics are unknown (it has an error).
const sortKey = (record, metric) => record.error ? null : metric === 'cognitive' ? record.metrics.cognitive : record.halstead.volume;

/**
 * Order functions by a metric, largest first. Ties keep their input (file)
 * order, and functions without a metric come last.
 */
function sortedBy(records, metric) {
  if (metric === undefined || metric === 'triage') return records;
  const keys = new Map(records.map(record => [record, sortKey(record, metric)]));
  return records.toSorted((a, b) => {
    const left = keys.get(a), right = keys.get(b);
    return left === right ? 0 : left === null ? 1 : right === null ? -1 : right - left;
  });
}

// --sort triage: the strongest verdict first (Act, Inspect, OK, then a function with
// an error), then the larger Cognitive, then file order. `triages` has one entry per record.
function sortedByTriage(records, triages) {
  const verdict = record => verdictRank(triages.get(record.id).verdict);
  // The Cognitive of a function with an error is unknown, whatever partial score it keeps inside.
  const cognitive = record => record.error ? 0 : record.metrics.cognitive;
  return records.toSorted((a, b) => verdict(b) - verdict(a) || cognitive(b) - cognitive(a));
}

// --exclude removes the matching functions; what is left is the population of the
// triage. --filter keeps the matching ones of those, --sort orders them (file order
// by default) and --top keeps the first n. The triage looks at the population only.
export function makeReport(aggregate, filter, exclude, {sort, top, triage: withTriage = false} = {}) {
  // Files and functions are in the order of their displayed path, then position.
  const shown = new Map([...aggregate.files.map(file => file.fileId), ...aggregate.functions.map(record => record.fileId)]
    .map(fileId => [fileId, displayPath(fileId)]));
  const ordered = [...aggregate.functions].sort((a, b) =>
    compare(shown.get(a.fileId), shown.get(b.fileId)) || compare(a.fileId, b.fileId) || a.rootRange.startIndex - b.rootRange.startIndex || compare(a.id, b.id));
  const locations = new Map(ordered.map(record => {
    const path = shown.get(record.fileId);
    const range = record.rootRange;
    const row = range.startPosition.row + 1;
    const column = range.startPosition.column + 1;
    return [record.id, { path, row, column, name: record.name, location: `${path}:${row}:${column}`, end_line: endLineOf(range) }];
  }));
  // Filter and exclude each look at every function name, so that neither
  // depends on the other when they read a pattern as written or as Markdown.
  const names = ordered.map(record => record.name);
  const matches = filter === undefined ? null : matchingNames(filter, names);
  const excluded = exclude === undefined ? null : matchingNames(exclude, names);
  const remaining = ordered.filter(record => !excluded?.has(record.name));
  const matching = remaining.filter(record => !matches || matches.has(record.name));
  const triaged = withTriage ? triage(remaining, aggregate.functionDiscoveryComplete, record => {
    const {path, row, end_line} = locations.get(record.id);
    return {path, lines: end_line - row + 1};
  }) : null;
  const presented = (sort === 'triage' ? sortedByTriage(matching, triaged.byId) : sortedBy(matching, sort)).slice(0, top);
  // A diagnostic names its owning function, if any, but is located at the error
  // itself. Without a range it falls back to the function, or to the whole file,
  // which is located by its path alone and has no end_line.
  const diagnostics = aggregate.diagnostics.map(diagnostic => {
    const {code, message} = diagnostic;
    if (diagnostic.fileId === null) return { path: null, row: 0, column: 0, end_line: null, location: null, name: null, code, message };
    const outer = locations.get(diagnostic.owner);
    const path = outer?.path ?? displayPath(diagnostic.fileId);
    const name = outer?.name ?? null;
    const {range} = diagnostic;
    if (range) {
      const row = range.startPosition.row + 1, column = range.startPosition.column + 1;
      return { path, row, column, end_line: endLineOf(range), location: `${path}:${row}:${column}`, name, code, message };
    }
    if (outer) return { ...outer, code, message };
    return { path, row: 0, column: 0, end_line: null, location: path, name, code, message };
  }).sort(compareReportDiagnostics);
  const publicDiagnostics = diagnostics.filter(d => d.location !== null)
    .map(({ code, message, name, location, end_line }) => ({ code, message, name, location, end_line }));
  const functions = presented.map(record => {
    const {volume, ...counts} = record.halstead;
    // The metrics of a function with an error are unknown, not zero.
    const failed = Boolean(record.error);
    const {name, location, end_line} = locations.get(record.id);
    return {
      name, location, end_line,
      metrics: {cognitive_complexity: failed ? null : record.metrics.cognitive, halstead_volume: failed ? null : volume},
      halstead_counts: failed ? null : counts,
      error: failed ? {code: record.error.code, message: record.error.message} : null,
      ...triaged && {triage: triaged.byId.get(record.id)},
    };
  });
  // A module is listed when one of its functions is presented; its numbers are those of the population.
  const shownPaths = new Set(presented.map(record => locations.get(record.id).path));
  return {
    report: {
      version: applicationVersion,
      summary: {
        files: aggregate.files.length,
        functions_found: ordered.length,
        functions_selected: matching.length,
        functions_presented: presented.length,
        function_discovery_complete: aggregate.functionDiscoveryComplete,
        has_errors: aggregate.hasErrors,
      },
      ...triaged && {population: triaged.population},
      files: [...aggregate.files].sort((a, b) => compare(shown.get(a.fileId), shown.get(b.fileId)) || compare(a.fileId, b.fileId)).map(file => ({
        path: shown.get(file.fileId),
        analyzed: file.analyzed,
        function_discovery_complete: file.functionDiscoveryComplete,
      })),
      ...triaged && {modules: triaged.modules.filter(module => shownPaths.has(module.path))},
      functions,
      diagnostics: publicDiagnostics,
    },
    presented,
  };
}
// An unknown metric is an em dash in Markdown and an empty field in CSV.
const label = (value, missing = '—') => value === null ? missing : String(value);
const volumeLabel = (value, missing = '—') => value === null ? missing : value.toFixed(2);
// Markdown text: punctuation is backslash-escaped and control characters, which
// would break a table row or heading, become numeric character references
// (`&#10;`) after the other escapes, so that decoding restores the raw text.
const cell = value => String(value)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replace(/[\\`*_\[\]()|!~#]/g, '\\$&')
  .replace(controlCharacters, char => `&#${char.charCodeAt(0)};`)
  .replace(/^\s+|\s+$/gu, whitespace => [...whitespace].map(char => `&#${char.codePointAt(0)};`).join(''));
function functionNameCell(value) {
  // Underscores between letters or digits cannot delimit Markdown emphasis.
  return cell(value).replace(/(?<=[\p{L}\p{N}])(?:\\_)+(?=[\p{L}\p{N}])/gu,
    underscores => underscores.replaceAll('\\', ''));
}
const headerCell = (value, encode = cell) => encode(value).replaceAll('—', '&#8212;');
// A diagnostic is itself a list item; protect its first text from becoming a
// nested list marker when a relative file path begins with Markdown syntax.
const diagnosticLocation = value => cell(value).replace(/^([-+])/, '\\$1').replace(/^(\d+)\./, '$1\\.');
// RFC 4180: a field with a comma, a double quote or a line break is quoted and
// its quotes are doubled. Nothing else is encoded, so a name copied from the
// CSV is the raw name; a quoted line break stays inside its field.
function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
// The one summary of a report, used by the Markdown table, --explain and the CSV
// metadata lines: files, functions (presented of found, with the selected count
// when a filter and --top both left functions out), discovery and errors.
function summaryLine({summary}) {
  const {files, functions_found: found, functions_selected: selected, functions_presented: shown} = summary;
  let functions = shown === found ? String(found) : `${shown} of ${found}`;
  if (selected !== found && selected !== shown) functions += ` (${selected} selected)`;
  return [`Files: ${files}`, `Functions: ${functions}`,
    `Function discovery: ${summary.function_discovery_complete ? 'complete' : 'incomplete'}`,
    `Analysis errors: ${summary.has_errors ? 'yes' : 'no'}`].join(' · ');
}

// The population of a triage report: per language its functions by the first segment of
// their path and its Cognitive distribution points, or why the percentiles are off.
function populationLine({population}, encode) {
  const parts = population.languages.map(language => {
    const count = `${language.functions} function${language.functions === 1 ? '' : 's'}`;
    const segments = language.segments.map(({segment, functions}) => `${encode(segment)} ${functions}`).join(', ');
    const spread = language.percentiles_on
      ? `Cognitive p50 ${language.cognitive_p50}, p90 ${language.cognitive_p90}, p95 ${language.cognitive_p95}`
      : `percentiles: off (${language.functions} < ${population.min_population})`;
    return `${language.language} ${count} (${segments}), ${spread}`;
  });
  return `Population: ${parts.length ? parts.join(' · ') : 'none'}`;
}

// The summary line, the version line and, with --triage, the population line: the header of every text format.
const summaryLines = (report, encode = String) =>
  [summaryLine(report), `Version: ${encode(report.version)}`, ...report.population ? [populationLine(report, encode)] : []];
export function diagnosticText(report) {
  return report.diagnostics.map(diagnostic => escapeControls(
    `${diagnostic.location}: ${errorText(diagnostic)}${diagnostic.name === null ? '' : ` (${diagnostic.name})`}`)).join('\n');
}

const metricColumns = ['Name', 'Location', 'Cognitive', 'Halstead Volume'];
const triageColumns = ['Cognitive Percentile', 'Halstead Percentile', 'Situations', 'Verdict'];
// The columns that hold text and not a number.
const textColumns = new Set(['Name', 'Location', 'Situations', 'Verdict', 'Error']);

// The situations of a function: `None` when it has none, `missing` for a function with an error.
const situationsLabel = (triage, separator, missing) => triage.verdict === null ? missing : triage.situations.join(separator) || 'None';

// The table of functions in Markdown and CSV. Only CSV has the End Line column;
// a triage report has the triage columns before Error. The situations are
// separated by a comma and a space in Markdown and by a space in CSV.
function summaryTable(report, encodeText = String, encodeName = encodeText, missing = '—', endLine = false) {
  const withTriage = Boolean(report.population);
  const columns = [...endLine ? ['Name', 'Location', 'End Line', 'Cognitive', 'Halstead Volume'] : metricColumns,
    ...withTriage ? triageColumns : [], 'Error'];
  const rows = report.functions.map(record => {
    const {cognitive_complexity: cognitive, halstead_volume: volume} = record.metrics;
    const triage = withTriage ? [label(record.triage.cognitive_percentile, missing), label(record.triage.halstead_percentile, missing),
      encodeText(situationsLabel(record.triage, endLine ? ' ' : ', ', missing)), encodeText(label(record.triage.verdict, missing))] : [];
    return [encodeName(record.name), encodeText(record.location), ...endLine ? [record.end_line] : [],
      label(cognitive, missing), volumeLabel(volume, missing), ...triage, encodeText(record.error ? errorText(record.error) : 'None')];
  });
  return {columns, rows};
}

const moduleColumns = ['Module', 'Functions', 'Cognitive Sum', 'Halstead Sum', 'Hard Functions', 'Thin Functions', 'Situations', 'Verdict'];

// The table of modules of a triage report in Markdown.
function modulesTable(report) {
  const rows = report.modules.map(module => [cell(module.path), module.functions, module.cognitive_sum, module.halstead_sum.toFixed(2),
    module.hard_functions, module.thin_functions, cell(module.situations.join(', ') || 'None'), module.verdict]);
  const alignment = moduleColumns.map(column => column === 'Module' || textColumns.has(column) ? '---' : '---:');
  return [`| ${moduleColumns.join(' | ')} |`, `| ${alignment.join(' | ')} |`, ...rows.map(values => `| ${values.join(' | ')} |`)].join('\n');
}

// JSON.stringify escapes quotes, backslashes and the controls below U+0020; the
// rest of the control range is escaped too, so the text is safe on a terminal.
export const json = report => JSON.stringify(report, null, 2).replace(/[\x7f-\x9f\u2028\u2029]/g,
  char => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`) + '\n';

export function csv(report) {
  const {columns, rows} = summaryTable(report, String, String, '', true);
  const lines = ['# Code Complexity Metrics', ...summaryLines(report, escapeControls).map(line => `# ${line}`), columns.join(',')];
  for (const values of rows) lines.push(values.map(csvCell).join(','));
  return lines.join('\n') + '\n';
}

function halsteadDeltasByRow(occurrences) {
  const rows = new Map();
  const operators = new Set(), operands = new Set();
  // Credit distinct items to their first retained source row.
  const ordered = occurrences.toSorted((left, right) => left.range.startIndex - right.range.startIndex);
  for (const {category, kind, key, range} of ordered) {
    const row = range.startPosition.row + 1;
    if (!rows.has(row)) rows.set(row, {n1: 0, n2: 0, eta1: 0, eta2: 0});
    const delta = rows.get(row);
    if (category === 'operator') {
      delta.n1++;
      if (!operators.has(key)) delta.eta1++;
      operators.add(key);
    } else {
      delta.n2++;
      const operand = JSON.stringify([kind, key]);
      if (!operands.has(operand)) delta.eta2++;
      operands.add(operand);
    }
  }
  return rows;
}

const explainColumns = ['Cognitive', 'Halstead N1', 'Halstead N2', 'Halstead Eta1', 'Halstead Eta2'];
const deltaText = value => value > 0 ? `+${value}` : '0';

function fragmentWidth(text) {
  let width = 0;
  for (let i = 0; i < text.length; i++) width += text[i] === '\t' ? 8 - width % 8 : 1;
  return width;
}

function renderExplainTable(entries, columns) {
  const label = 'Fragment';
  let width = label.length;
  for (const {fragment, values} of entries) {
    if (values) width = Math.max(width, Math.min(fragmentWidth(fragment), 120));
  }
  function format(fragment, values) {
    const padded = fragment + ' '.repeat(Math.max(0, width - fragmentWidth(fragment)));
    return padded + ' | ' + values.map((value, index) => value.padStart(columns[index].length)).join(' | ');
  }
  const header = format(label, columns);
  const body = entries.map(({fragment, values, error, separator}) =>
    (values ? format(fragment, values) + error : fragment) + separator).join('');
  return header + '\n' + body;
}

// The lines of a file with their comments blanked, and the separator after each
// line. A file is split once for all of its functions.
function sourceLines(fileId, aggregate) {
  const source = aggregate.sources.get(fileId).source;
  const presentation = aggregate.presentation.get(fileId);
  const chars = source.split('');
  for (const comment of presentation.comments) {
    for (let index = comment.startIndex; index < comment.endIndex; index++) {
      if (!'\r\n\u2028\u2029'.includes(chars[index])) chars[index] = ' ';
    }
  }
  // Boundaries are supplied by the analyzer; keep original separators verbatim.
  let start = 0;
  const lines = [], separators = [];
  for (const line of presentation.lineAnnotations) {
    lines.push(chars.slice(start, line.contentEndIndex).join(''));
    const end = line.contentEndIndex;
    const next = end + (source[end] === '\r' && source[end + 1] === '\n' ? 2 : end < source.length ? 1 : 0);
    separators.push(source.slice(end, next));
    start = next;
  }
  return {lines, separators};
}

function renderExplain(record, aggregate, layouts) {
  const presentation = aggregate.presentation.get(record.fileId);
  const halsteadRows = halsteadDeltasByRow(record.halsteadOccurrences);
  if (!layouts.has(record.fileId)) layouts.set(record.fileId, sourceLines(record.fileId, aggregate));
  const {lines, separators} = layouts.get(record.fileId);
  const rows = new Set();
  for (let row = record.rootRange.startPosition.row + 1; row <= record.rootRange.endPosition.row + 1; row++) rows.add(row);
  for (const row of record.byRow.keys()) rows.add(row);
  for (const row of halsteadRows.keys()) rows.add(row);
  for (const row of record.errorRows?.keys() ?? []) rows.add(row);
  const groups = [];
  for (const row of [...rows].sort((a, b) => a - b)) {
    const last = groups.at(-1);
    if (last && row === last.at(-1) + 1) last.push(row);
    else groups.push([row]);
  }
  // Rows under a diagnostic have no computed contribution; other rows keep theirs.
  function rowValues(row) {
    const masked = record.errorRows?.has(row) ?? false;
    const text = value => value > 0 ? deltaText(value) : masked ? '—' : deltaText(value);
    const points = record.byRow.get(row)?.cognitive ?? 0;
    const delta = halsteadRows.get(row);
    return [text(points), ...['n1', 'n2', 'eta1', 'eta2'].map(key => text(delta?.[key] ?? 0))];
  }
  // Only a function with an error, or a row inside a multi-line string or comment,
  // cannot take a table row. A parse error elsewhere in the file nulls every
  // line annotation, but a function without an error is still annotated.
  const unsafeRanges = presentation.unsafeCommentRanges;
  function annotatable(row) {
    const line = presentation.lineAnnotations[row - 1];
    if (line.endIndex !== null) return true;
    return !record.error && !unsafeRanges.some(unsafe => unsafe.startIndex < line.contentEndIndex && unsafe.endIndex > line.contentEndIndex);
  }
  function rowError(row) {
    const errors = record.errorRows?.get(row);
    return errors ? ` // error: ${[...new Set(errors.map(d => escapeControls(errorText(d))))].join('; ')}` : '';
  }
  let output = '';
  for (const group of groups) {
    const entries = group.map((row, index) => ({
      fragment: lines[row - 1],
      values: annotatable(row) ? rowValues(row) : null,
      error: rowError(row),
      separator: index < group.length - 1 ? separators[row - 1] : '',
    }));
    const content = renderExplainTable(entries, explainColumns);
    let longest = 0;
    for (const match of content.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
    const fence = '`'.repeat(Math.max(3, longest + 1));
    const language = record.fileId.endsWith('.rs') ? 'rust' : 'javascript';
    output += `${fence}${language}\n${content}\n${fence}\n\n`;
    for (const [index, row] of group.entries()) {
      const {values, error} = entries[index];
      if (!values) {
        const cells = rowValues(row).map((value, column) => `${explainColumns[column]}: ${value}`);
        output += `Line ${row}: ${cells.join(' | ')}${error}\n\n`;
      }
    }
  }
  return output;
}

export function markdown(report, presented, aggregate, explain = false) {
  let output = `# Code Complexity Metrics\n\n${summaryLines(report, cell).join('\n\n')}\n\n`;
  if (!explain) {
    const {columns, rows} = summaryTable(report, cell, functionNameCell);
    const alignment = columns.map(column => textColumns.has(column) ? '---' : '---:');
    output += `| ${columns.join(' | ')} |\n| ${alignment.join(' | ')} |\n`;
    for (const values of rows) output += `| ${values.join(' | ')} |\n`;
    if (report.modules?.length) output += `\n## Modules\n\n${modulesTable(report)}\n`;
    return output + '\n';
  }

  const layouts = new Map();
  for (let index = 0; index < presented.length; index++) {
    const record = report.functions[index];
    const sourceRecord = presented[index];
    const counts = record.halstead_counts;
    output += `## ${headerCell(record.name, functionNameCell)} — ${headerCell(record.location)}\n`;
    output += `Cognitive: ${label(record.metrics.cognitive_complexity)}\n`;
    output += `Halstead Volume: ${volumeLabel(record.metrics.halstead_volume)}`;
    output += counts === null ? '\n' : ` (N1 = ${counts.n1}, N2 = ${counts.n2}, Eta1 = ${counts.eta1}, Eta2 = ${counts.eta2})\n`;
    if (record.triage) output += `Situations: ${cell(situationsLabel(record.triage, ', ', '—'))}\nVerdict: ${label(record.triage.verdict)}\n`;
    output += '\n';
    output += renderExplain(sourceRecord, aggregate, layouts);
  }
  if (report.diagnostics.length) {
    output += `## Diagnostics\n\n${report.diagnostics.map(diagnostic =>
      `- ${diagnosticLocation(diagnostic.location)}: ${cell(errorText(diagnostic))}${diagnostic.name === null ? '' : ` (${functionNameCell(diagnostic.name)})`}`).join('\n')}\n`;
  }
  return output;
}
