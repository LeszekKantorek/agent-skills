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
