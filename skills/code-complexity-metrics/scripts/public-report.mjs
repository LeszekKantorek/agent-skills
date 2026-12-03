import path from 'node:path';
import { readFileSync } from 'node:fs';
import { rulesVersion } from './rules-version.mjs';

const applicationVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;

const compare = (a, b) => a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1;

// Encode the original characters in one pass; renderers must not repeat it.
const publicText = value => value === null ? null : value.replace(/[\\\x00-\x1f\x7f-\x9f\u2028\u2029]/g, char => {
  if (char === '\\') return '\\\\';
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
  let cwd = process.cwd();
  if (path.sep === '\\') {
    fileId = ordinaryWindowsPath(fileId);
    cwd = ordinaryWindowsPath(cwd);
    if (/^\\\\[?.]\\/.test(fileId) || /^\\\\[?.]\\/.test(cwd)) return fileId.replaceAll('\\', '/');
  }
  const differentWindowsRoot = path.sep === '\\'
    && path.parse(cwd).root.replace(/\\+$/, '').toLowerCase() !== path.parse(fileId).root.replace(/\\+$/, '').toLowerCase();
  const displayed = differentWindowsRoot ? fileId : path.relative(cwd, fileId);
  return path.sep === '\\' ? displayed.replaceAll('\\', '/') : displayed;
}
const errorText = diagnostic => [diagnostic.code, diagnostic.message].filter(Boolean).join(': ');
const globalDiagnosticText = diagnostic => publicText(errorText(diagnostic));
function compareDiagnostics(a, b) {
  return compare(a.path, b.path) || a.row - b.row || a.column - b.column
    || (a.length === null ? b.length === null ? 0 : 1 : b.length === null ? -1 : a.length - b.length)
    || compare(a.error, b.error) || compare(a.name, b.name);
}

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
export function filterAlternatives(filter) {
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
const markdownText = pattern => pattern
  .replace(/\\([\\`*_[\]()|!~#])/g, '$1')
  .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
  .replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

// A pattern segment equals a name segment, or names the property of a JavaScript accessor.
const segmentMatches = (pattern, segment) => pattern === segment || /^[gs]et /.test(segment) && segment.slice(4) === pattern;

const unique = values => [...new Set(values)];

/**
 * Each `|` alternative matches a contiguous run of whole name segments. A name
 * copied from any output format selects it: the pattern is tried as written and
 * with Markdown escapes decoded, against both the raw name and its public
 * (JSON and CSV) text, whose backslashes and control characters are escaped.
 */
export function nameMatcher(filter) {
  const alternatives = filterAlternatives(filter).flatMap(pattern => unique([pattern, markdownText(pattern)])).map(nameSegments);
  return name => unique([name, publicText(name)]).map(nameSegments).some(segments =>
    alternatives.some(pattern => {
      for (let start = 0; start + pattern.length <= segments.length; start++) {
        if (pattern.every((part, offset) => segmentMatches(part, segments[start + offset]))) return true;
      }
      return false;
    }));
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

export const sortMetrics = ['cognitive', 'halstead'];

// The sort key of a function; null when its metrics are unknown (it has an error).
const sortKey = (record, metric) => record.error ? null : metric === 'cognitive' ? record.metrics.cognitive : record.halstead.volume;

/**
 * Order functions by a metric, largest first. Ties keep their input (file)
 * order, and functions without a metric come last.
 */
function sortedBy(records, metric) {
  if (metric === undefined) return records;
  const keys = new Map(records.map(record => [record, sortKey(record, metric)]));
  return records.toSorted((a, b) => {
    const left = keys.get(a), right = keys.get(b);
    return left === right ? 0 : left === null ? 1 : right === null ? -1 : right - left;
  });
}

// --filter keeps the matching functions, then --exclude removes the matching
// ones, --sort orders those left (file order by default) and --top keeps the first n.
export function makeReport(aggregate, filter, exclude, {sort, top} = {}) {
  const ordered = [...aggregate.functions].sort((a, b) =>
    compare(a.fileId, b.fileId) || a.rootRange.startIndex - b.rootRange.startIndex || compare(a.id, b.id));
  const locations = new Map(ordered.map(record => {
    const path = publicText(displayPath(record.fileId));
    const range = record.rootRange;
    const row = range.startPosition.row + 1;
    const column = range.startPosition.column + 1;
    const length = range.endIndex - range.startIndex;
    return [record.id, { path, row, column, length, name: publicText(record.name),
      location: `${path}:${row}:${column}:${length}` }];
  }));
  const functionLocationsById = new Map([...locations].map(([id, { name, location }]) => [id, { name, location }]));
  const matches = filter === undefined ? null : nameMatcher(filter);
  const excluded = exclude === undefined ? null : nameMatcher(exclude);
  const matching = ordered.filter(record => (!matches || matches(record.name)) && !(excluded && excluded(record.name)));
  const selected = sortedBy(matching, sort).slice(0, top);
  // A diagnostic names its owning function, if any, but is located at the error
  // itself. Without a range it falls back to the function, or to the whole file.
  const diagnostics = aggregate.diagnostics.map(diagnostic => {
    const error = publicText(errorText(diagnostic));
    if (diagnostic.fileId === null) return { path: null, row: 0, column: 0, length: null, location: null, name: null, error };
    const outer = locations.get(diagnostic.owner);
    const path = outer?.path ?? publicText(displayPath(diagnostic.fileId));
    const name = outer?.name ?? null;
    const {range} = diagnostic;
    if (range) {
      const row = range.startPosition.row + 1, column = range.startPosition.column + 1, length = range.endIndex - range.startIndex;
      return { path, row, column, length, location: `${path}:${row}:${column}:${length}`, name, error };
    }
    if (outer) return { ...outer, error };
    const length = aggregate.sources.get(diagnostic.fileId)?.source?.length ?? null;
    return { path, row: 0, column: 0, length, location: `${path}:0:0:${length}`, name, error };
  }).sort(compareDiagnostics);
  const publicDiagnostics = diagnostics.filter(d => d.location !== null).map(({ error, name, location }) => ({ error, name, location }));
  const functions = selected.map(record => {
    const {volume, ...counts} = record.halstead;
    // The metrics of a function with an error are unknown, not zero.
    const failed = Boolean(record.error);
    return {
      ...functionLocationsById.get(record.id),
      metrics: {cognitive_complexity: failed ? null : record.metrics.cognitive, halstead_volume: failed ? null : volume},
      halstead_counts: failed ? null : counts,
      error: failed ? publicText(errorText(record.error)) : null,
    };
  });
  return {
    report: {
      version: publicText(applicationVersion),
      rules_version: rulesVersion,
      summary: {
        files: aggregate.files.length,
        functions_found: ordered.length,
        functions_selected: matching.length,
        functions_presented: selected.length,
        function_discovery_complete: aggregate.functionDiscoveryComplete,
        has_errors: aggregate.hasErrors,
      },
      files: [...aggregate.files].sort((a, b) => compare(a.fileId, b.fileId))
        .map(file => ({ ...file, fileId: publicText(file.fileId) })),
      functions,
      diagnostics: publicDiagnostics,
    },
    selected,
    functionLocationsById,
  };
}
// An unknown metric is an em dash in Markdown and an empty field in CSV.
const label = (value, missing = '—') => value === null ? missing : String(value);
const volumeLabel = (value, missing = '—') => value === null ? missing : value.toFixed(2);
const cell = value => String(value)
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replace(/[\\`*_\[\]()|!~#]/g, '\\$&')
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
function csvCell(value) {
  const text = String(value ?? '');
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
function explainSummary({summary}) {
  return `Files: ${summary.files}; functions found: ${summary.functions_found}; functions selected: ${summary.functions_selected}; functions presented: ${summary.functions_presented}; function discovery complete: ${summary.function_discovery_complete}; has errors: ${summary.has_errors}`;
}

function compactSummary({summary}) {
  const {files, functions_found: found, functions_selected: selected, functions_presented: shown} = summary;
  // Presented of found; after both a filter and --top, also the count the filter left.
  let functions = shown === found ? String(found) : `${shown} of ${found}`;
  if (selected !== found && selected !== shown) functions += ` (${selected} selected)`;
  const parts = [`Files: ${files}`, `Functions: ${functions}`];
  if (!summary.function_discovery_complete) parts.push('Function discovery: incomplete');
  if (summary.has_errors) parts.push('Analysis errors');
  return parts.join(' · ');
}

const versionLines = report => [`Version: ${report.version}`, `Rules version: ${report.rules_version}`];
export function diagnosticText(report) {
  return report.diagnostics.map(diagnostic =>
    `${diagnostic.location}: ${diagnostic.error}${diagnostic.name === null ? '' : ` (${diagnostic.name})`}`).join('\n');
}

const metricColumns = ['Name', 'Location', 'Cognitive', 'Halstead Volume'];

function summaryTable(report, encodeText = String, encodeName = encodeText, missing = '—') {
  const columns = [...metricColumns, 'Error'];
  const rows = report.functions.map(record => {
    const {cognitive_complexity: cognitive, halstead_volume: volume} = record.metrics;
    return [encodeName(record.name), encodeText(record.location), label(cognitive, missing),
      volumeLabel(volume, missing), encodeText(record.error ?? 'None')];
  });
  return {columns, rows};
}

export function csv(report) {
  const {columns, rows} = summaryTable(report, String, String, '');
  const lines = ['# Code Complexity Metrics', `# ${compactSummary(report)}`, ...versionLines(report).map(line => `# ${line}`), columns.join(',')];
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

function renderExplain(record, aggregate) {
  const source = aggregate.sources.get(record.fileId).source;
  const presentation = aggregate.presentation.get(record.fileId);
  const halsteadRows = halsteadDeltasByRow(record.halsteadOccurrences);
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
    return errors ? ` // error: ${[...new Set(errors.map(d => publicText(errorText(d))))].join('; ')}` : '';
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

export function markdown(report, selected, aggregate, explain = false) {
  const summary = explain ? explainSummary(report) : compactSummary(report);
  let output = `# Code Complexity Metrics\n\n${summary}\n\n${versionLines(report).join('\n\n')}\n\n`;
  if (!explain) {
    const {columns, rows} = summaryTable(report, cell, functionNameCell);
    const alignment = columns.map((column, index) => index < 2 || column === 'Error' ? '---' : '---:');
    output += `| ${columns.join(' | ')} |\n| ${alignment.join(' | ')} |\n`;
    for (const values of rows) output += `| ${values.join(' | ')} |\n`;
    return output + '\n';
  }

  for (let index = 0; index < selected.length; index++) {
    const record = report.functions[index];
    const sourceRecord = selected[index];
    const counts = record.halstead_counts;
    output += `## ${headerCell(record.name, functionNameCell)} — ${headerCell(record.location)}\n`;
    output += `Cognitive: ${label(record.metrics.cognitive_complexity)}\n`;
    output += `Halstead Volume: ${volumeLabel(record.metrics.halstead_volume)}`;
    output += counts === null ? '\n\n' : ` (N1 = ${counts.n1}, N2 = ${counts.n2}, Eta1 = ${counts.eta1}, Eta2 = ${counts.eta2})\n\n`;
    output += renderExplain(sourceRecord, aggregate);
  }
  if (report.diagnostics.length) {
    output += `## Diagnostics\n\n${report.diagnostics.map(diagnostic =>
      `- ${diagnosticLocation(diagnostic.location)}: ${cell(diagnostic.error)}${diagnostic.name === null ? '' : ` (${functionNameCell(diagnostic.name)})`}`).join('\n')}\n`;
  }
  return output;
}

export { globalDiagnosticText };
