import {hasMetavariable, readProbe} from './macro-arguments.mjs';

const hasMarker = (comment, type) => comment.namedChildren.some(child => child.type === type);
const isComment = node => node.type.endsWith('_comment');

// A complete `static` or `const` item with a type and an initializer.
const isDeclaration = node => ['static_item', 'const_item'].includes(node.type) && node.childForFieldName('name') &&
  node.childForFieldName('type') && node.childForFieldName('value') && node.lastChild?.type === ';';

// Direct doc comments are attributes, not arbitrary trivia. Only the
// initializer's attribute boundary can occur inside a declaration.
function hasMisplacedDoc(node) {
  const value = node.childForFieldName('value');
  const equals = node.children.find(child => child.type === '=');
  return node.children.filter(isComment).some(comment => hasMarker(comment, 'inner_doc_comment_marker') ||
    (hasMarker(comment, 'outer_doc_comment_marker') &&
      (!equals || comment.startIndex < equals.endIndex || comment.endIndex > value.startIndex)));
}

// Declarations with their comments and attributes; null when anything else appears.
function selectDeclarations(nodes) {
  const selected = []; let pendingAttribute = false, declarations = 0;
  for (const node of nodes) {
    if (isComment(node)) {
      if (hasMarker(node, 'inner_doc_comment_marker')) return null;
      if (hasMarker(node, 'outer_doc_comment_marker')) pendingAttribute = true;
      selected.push([node, null]); continue;
    }
    if (hasMetavariable(node)) return null;
    if (node.type === 'attribute_item') { selected.push([node, null]); pendingAttribute = true; continue; }
    if (!isDeclaration(node) || hasMisplacedDoc(node)) return null;
    selected.push([node, 'declaration']); declarations++; pendingAttribute = false;
  }
  return declarations && !pendingAttribute ? selected : null;
}

// Parse the entire input as source items. The probe introduces no scored nodes.
export function parseMacroDeclarations(language, tokenTree, source, offset, copy) {
  const start = tokenTree.startIndex + offset + 1, end = tokenTree.endIndex + offset - 1;
  const content = source.slice(start, end);
  return readProbe(language, content, root => {
    if (content.slice(0, root.startIndex).trim() !== '' || content.slice(root.endIndex).trim() !== '') return null;
    const selected = selectDeclarations(root.namedChildren);
    return selected && selected.map(([node, field]) => copy(node, field, start));
  });
}
