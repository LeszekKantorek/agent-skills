// Facts about the syntax tree of each outer function that the triage needs and
// that the Cognitive increments alone do not tell: how deep functions nest,
// how long a boolean expression is, and which value-producing conditional
// holds how many Cognitive points. Computed once per file, in the analyzer pass,
// because the aggregation drops the nodes.

// A conditional whose parent is one of these is a statement or an else-if link, not a value.
const statementParents = new Set(['expression_statement', 'block', 'source_file', 'declaration_list', 'statement_block', 'program', 'else_clause']);

const isLogical = node => (node.type === 'binary_expression' && node.children.some(child => child.field === 'operator' && (child.type === '&&' || child.type === '||')))
  || node.type === 'let_chain';

// The deepest function definition inside the outer function; the outer itself is 0.
function functionDepthOf(root, isFunction) {
  let deepest = 0;
  (function walk(node, depth) {
    const here = node !== root && isFunction(node) ? depth + 1 : depth;
    if (here > deepest) deepest = here;
    for (const child of node.children) walk(child, here);
  })(root, 0);
  return deepest;
}

// The number of && and || operators of one maximal logical chain; parentheses do not break it.
function operatorsOf(chain) {
  if (isLogical(chain)) {
    let operators = 0;
    for (const child of chain.children) {
      if (child.field === 'operator' || (chain.type === 'let_chain' && child.type === '&&')) operators++;
      else operators += operatorsOf(child);
    }
    return operators;
  }
  return chain.type === 'parenthesized_expression' ? chain.children.reduce((sum, child) => sum + operatorsOf(child), 0) : 0;
}

// The most operators in one maximal boolean expression of the function.
function conditionOperatorsOf(root) {
  let most = 0;
  (function walk(node, inChain) {
    const logical = isLogical(node);
    if (logical && !inChain) most = Math.max(most, operatorsOf(node));
    const inside = logical || (inChain && node.type === 'parenthesized_expression');
    for (const child of node.children) walk(child, inside);
  })(root, false);
  return most;
}

/**
 * Tree facts of every outer function of a prepared analysis, by function ID:
 * {functionDepth, conditionOperators, expressions}. `expressions` lists, in the
 * order of the function's first increment, the outermost value-position
 * conditional of each increment with its range and the Cognitive points of
 * all increments below it.
 *
 * @param {import('./contracts.mjs').Prepared} prepared
 * @param {{functions: Set<string>, conditionals: Set<string>}} types the node types of function
 *   definitions and of conditionals (`if`, `match`, `?:`) of the language
 */
export function treeFacts(prepared, {functions, conditionals}) {
  const isFunction = node => functions.has(node.type);
  const parent = new Map();
  (function walk(node, up) { parent.set(node, up); for (const child of node.children) walk(child, node); })(prepared.tree, null);

  // The outermost conditional in value position above a node, inside its function.
  function expressionRoot(node) {
    let top = null;
    for (let at = node; at; at = parent.get(at)) {
      if (at !== node && isFunction(at)) break;
      if (conditionals.has(at.type)) {
        const up = parent.get(at);
        if (up && !statementParents.has(up.type)) top = at;
      }
    }
    return top;
  }

  const expressions = new Map(prepared.functions.map(f => [f.id, new Map()]));
  for (const {node, structural, nesting} of prepared.cognitiveIncrements) {
    const own = expressions.get(prepared.ownerByNode.get(node));
    const top = own && expressionRoot(node);
    if (top) own.set(top, (own.get(top) ?? 0) + structural + nesting);
  }
  return new Map(prepared.functions.map(f => [f.id, {
    functionDepth: functionDepthOf(f.root, isFunction),
    conditionOperators: conditionOperatorsOf(f.root),
    expressions: [...expressions.get(f.id)].map(([node, points]) => ({startIndex: node.startIndex, endIndex: node.endIndex, points})),
  }]));
}
