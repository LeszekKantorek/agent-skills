import ts from '../../../vendor/tree-sitter/tree-sitter.js';

const prefix = 'fn __fragment(){ __capture(\n';
const suffix = '\n); }';

// Definitions and nested invocation contents have their own handling.
export function hasMetavariable(n, parent = null) {
  if (n.type === 'macro_definition' || (n.type === 'token_tree' && parent?.type === 'macro_invocation')) return false;
  return n.type === 'metavariable' || n.children.some(child => hasMetavariable(child, n));
}

const hasSyntaxError = n => n.type === 'ERROR' || n.isMissing || n.children.some(hasSyntaxError);

// Parse a synthetic probe and pass its root to read() while the tree is alive.
// A probe with an ERROR or missing node gives null without calling read().
export function readProbe(language, text, read) {
  const parser = new ts.Parser();
  let tree;
  try {
    parser.setLanguage(language);
    tree = parser.parse(text);
    return hasSyntaxError(tree.rootNode) ? null : read(tree.rootNode);
  } finally {
    tree?.delete();
    parser.delete();
  }
}

// The argument list of `__capture(…)` when the wrapper parsed as written.
function captureArguments(root, contentLength) {
  const end = prefix.length + contentLength;
  if (root.namedChildCount !== 1 || root.startIndex !== 0 || root.endIndex !== end + suffix.length) return null;
  const fn = root.namedChild(0), body = fn.childForFieldName('body');
  const bodyNodes = body?.namedChildren.filter(n => !n.type.endsWith('_comment'));
  if (fn.startIndex !== 0 || fn.endIndex !== root.endIndex || fn.type !== 'function_item' || fn.childForFieldName('name')?.text !== '__fragment' || !body || bodyNodes.length !== 1) return null;
  const statement = bodyNodes[0], call = statement.namedChildren[0];
  if (statement.type !== 'expression_statement' || statement.namedChildCount !== 1 || call?.type !== 'call_expression' || call.childForFieldName('function')?.text !== '__capture') return null;
  const args = call.childForFieldName('arguments');
  if (!args || args.startIndex !== prefix.length - 2 || args.endIndex !== end + 2 || statement.endIndex !== end + 3 || body.endIndex !== end + suffix.length) return null;
  return args;
}

// Comma-separated expressions; comments and attributes are kept without a field.
function selectArguments(elements, start, end, single) {
  let expectExpression = true;
  let pendingAttribute = false;
  const selected = [];
  for (const element of elements) {
    if (element.startIndex < start || element.endIndex > end) return null;
    if (element.type.endsWith('_comment')) { selected.push([element, null]); continue; }
    if (expectExpression) {
      if (hasMetavariable(element)) return null;
      if (element.type === 'attribute_item') {
        selected.push([element, null]);
        pendingAttribute = true;
        continue;
      }
      if (!element.isNamed) return null;
      selected.push([element, 'argument']);
      pendingAttribute = false;
      expectExpression = false;
    } else {
      if (single || element.type !== ',') return null;
      expectExpression = true;
    }
  }
  return pendingAttribute ? null : selected;
}

// Parse the entire wrapper, not merely a valid prefix of its argument list.
export function parseMacroArguments(language, content, contentStart, copy, {single = false} = {}) {
  return readProbe(language, prefix + content + suffix, root => {
    const args = captureArguments(root, content.length);
    const start = prefix.length;
    const selected = args && selectArguments(args.children.slice(1, -1), start, start + content.length, single);
    return selected && selected.map(([element, field]) => copy(element, field, contentStart - start));
  });
}
