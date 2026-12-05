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

// The rows shown for a function in runs of consecutive rows: the rows of the
// function and every row with a contribution or an error.
function rowGroups(record, halsteadRows) {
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
  return groups;
}

// A Markdown code block, fenced by more backticks than the longest run in `content`.
function codeBlock(content, language) {
  let longest = 0;
  for (const match of content.matchAll(/`+/g)) longest = Math.max(longest, match[0].length);
  const fence = '`'.repeat(Math.max(3, longest + 1));
  return `${fence}${language}\n${content}\n${fence}\n\n`;
}

// `diagnosticLabel` gives the one-line text of a diagnostic; markdown() passes globalDiagnosticText.
export function renderExplain(record, aggregate, layouts, diagnosticLabel) {
  const presentation = aggregate.presentation.get(record.fileId);
  const halsteadRows = halsteadDeltasByRow(record.halsteadOccurrences);
  if (!layouts.has(record.fileId)) layouts.set(record.fileId, sourceLines(record.fileId, aggregate));
  const {lines, separators} = layouts.get(record.fileId);
  const language = record.fileId.endsWith('.rs') ? 'rust' : 'javascript';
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
    return errors ? ` // error: ${[...new Set(errors.map(diagnosticLabel))].join('; ')}` : '';
  }
  let output = '';
  for (const group of rowGroups(record, halsteadRows)) {
    const entries = group.map((row, index) => ({
      fragment: lines[row - 1],
      values: annotatable(row) ? rowValues(row) : null,
      error: rowError(row),
      separator: index < group.length - 1 ? separators[row - 1] : '',
    }));
    output += codeBlock(renderExplainTable(entries, explainColumns), language);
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
