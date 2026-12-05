import {parseMacroArguments, hasMetavariable, readProbe} from './macro-arguments.mjs';

const prefix = 'type __Fragment = (\n', suffix = '\n);';

// The tuple type of `type __Fragment = (…);` when the alias parsed as written.
function probeTuple(root, contentLength) {
  const item = root.namedChild(0), tuple = item?.childForFieldName('type');
  const end = prefix.length + contentLength;
  const isAlias = root.namedChildCount === 1 && root.startIndex === 0 && root.endIndex === end + suffix.length &&
    item?.type === 'type_item' && item.startIndex === 0 && item.endIndex === root.endIndex && item.childForFieldName('name')?.text === '__Fragment';
  const isTuple = tuple?.type === 'tuple_type' && tuple.startIndex === prefix.length - 2 && tuple.endIndex === end + 2 &&
    tuple.firstChild?.type === '(' && tuple.lastChild?.type === ')';
  return isAlias && isTuple ? tuple : null;
}

// Comma-separated types inside the tuple; comments are skipped.
function tupleTypes(tuple, contentLength) {
  const types = []; let expectType = true;
  for (const node of tuple.children.slice(1, -1)) {
    if (node.startIndex < prefix.length || node.endIndex > prefix.length + contentLength) return null;
    if (node.type.endsWith('_comment')) continue;
    if (expectType) {
      if (!node.isNamed || hasMetavariable(node)) return null;
      types.push(node); expectType = false;
    } else {
      if (node.type !== ',') return null;
      expectType = true;
    }
  }
  return types.length ? types : null;
}

// A type list is chosen only when some element cannot be read as one expression.
function hasNonExpression(language, source, types, shift) {
  return types.some(node => {
    const a = shift + node.startIndex, b = shift + node.endIndex;
    const expr = parseMacroArguments(language, source.slice(a, b), a, (_n, field) => field, {single: true});
    return !expr || expr.filter(x => x === 'argument').length !== 1;
  });
}

// Parse the complete list once; the tuple and alias exist only in this probe.
export function parseMacroTypes(language, tokenTree, source, offset, copy) {
  const start = tokenTree.startIndex + offset + 1, end = tokenTree.endIndex + offset - 1;
  const content = source.slice(start, end), shift = start - prefix.length;
  return readProbe(language, prefix + content + suffix, root => {
    const tuple = probeTuple(root, content.length);
    const types = tuple && tupleTypes(tuple, content.length);
    if (!types || !hasNonExpression(language, source, types, shift)) return null;
    return types.map(node => copy(node, 'type', shift));
  });
}
