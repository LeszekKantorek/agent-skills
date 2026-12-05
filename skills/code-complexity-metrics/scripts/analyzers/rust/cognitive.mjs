import {addCognitive} from '../contracts.mjs';
export const functions = new Set(['function_item', 'closure_expression']);
const loops = new Set(['loop_expression', 'while_expression', 'for_expression']);
const nestingStructures = new Set([...loops, 'match_expression']);
const jumps = new Set(['break_expression', 'continue_expression']);
// Children one nesting level deeper than their parent, as `parent type:field`.
const nestedBodies = new Set([
  'if_expression:consequence',
  'loop_expression:body', 'while_expression:body', 'for_expression:body',
  'match_arm:value', 'let_declaration:alternative',
]);
const named = n => n.children.filter(c => c.isNamed && !['line_comment','block_comment'].includes(c.type));
const child = (n, field) => n.children.find(c => c.field === field);
const logical = n => n.type === 'binary_expression' && ['&&','||'].includes(child(n,'operator')?.type);
const isOperator = (n, c) => c.field === 'operator' || (n.type === 'let_chain' && c.type === '&&');
const isNestedBody = (n, c) => nestedBodies.has(`${n.type}:${c.field}`) || (n.type === 'else_clause' && c.type === 'block');

function addStructural(add, n, depth, elseIf) {
  if (n.type === 'if_expression') add(n, 1, elseIf ? 0 : depth);
  if (n.type === 'let_declaration' && child(n, 'alternative')) add(n, 1, depth);
  if (nestingStructures.has(n.type)) add(n, 1, depth);
  if (n.type === 'else_clause' && !named(n).some(c => c.type === 'if_expression')) add(n, 1, 0);
  if (jumps.has(n.type) && n.children.some(c => c.type === 'loop_label' || c.type === 'label')) add(n, 1, 0);
}

// One increment for each run of equal operators in a logical sequence.
function addOperator(add, operator, state) {
  if (state.last !== operator.type) add(operator, 1, 0);
  state.last = operator.type;
}

function visit(context, n, depth, sequence, elseIf, inside) {
  if (n.type === 'macro_definition') return;
  const isFunction = functions.has(n.type), isRoot = context.roots.has(n);
  const d = isRoot ? 0 : isFunction ? depth + 1 : depth;
  const nested = inside || (isFunction && !isRoot);
  const add = (node, structural, nesting) => addCognitive(context.prepared, node, structural, nesting, nested);
  addStructural(add, n, d, elseIf);
  if (logical(n) || n.type === 'let_chain') {
    const state = sequence || {last: null};
    for (const c of n.children) {
      if (isOperator(n, c)) addOperator(add, c, state);
      else visit(context, c, d, state, false, nested);
    }
    return;
  }
  if (n.type === 'parenthesized_expression' && sequence) {
    for (const c of n.children) visit(context, c, d, sequence, false, nested);
    return;
  }
  for (const c of n.children) {
    visit(context, c, d + (isNestedBody(n, c) ? 1 : 0), null, n.type === 'else_clause' && c.type === 'if_expression', nested);
  }
}

export function cognitive(p) {
  visit({prepared: p, roots: new Set(p.functions.map(f => f.root))}, p.tree, 0, null, false, false);
}
