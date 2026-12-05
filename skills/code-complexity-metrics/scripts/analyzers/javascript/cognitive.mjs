import {addCognitive} from '../contracts.mjs';
export const functions = new Set(['function_expression', 'function_declaration', 'generator_function', 'generator_function_declaration', 'arrow_function', 'method_definition']);
const loops = new Set(['for_statement', 'for_in_statement', 'while_statement', 'do_statement']);
const nestingStructures = new Set([...loops, 'switch_statement', 'catch_clause', 'ternary_expression']);
const jumps = new Set(['break_statement', 'continue_statement']);
// Children one nesting level deeper than their parent, as `parent type:field`.
const nestedBodies = new Set([
  'if_statement:consequence',
  'for_statement:body', 'for_in_statement:body', 'while_statement:body', 'do_statement:body',
  'switch_case:body', 'switch_default:body', 'catch_clause:body',
  'ternary_expression:consequence', 'ternary_expression:alternative',
]);
const operator = node => node.children.find(child => child.field === 'operator');
const isLogical = node => node.type === 'binary_expression' && ['&&', '||'].includes(operator(node)?.type);
const isNestedBody = (node, child) => nestedBodies.has(`${node.type}:${child.field}`) ||
  (node.type === 'else_clause' && child.type !== 'if_statement' && child.isNamed);
// A computed method name and decorators belong to the enclosing function.
const isMethodPrefix = (node, child) => node.type === 'method_definition' &&
  ((child.field === 'name' && child.type === 'computed_property_name') || child.field === 'decorator');

function addStructural(add, node, depth, elseIf) {
  if (node.type === 'if_statement') add(node, 1, elseIf ? 0 : depth);
  if (nestingStructures.has(node.type)) add(node, 1, depth);
  if (node.type === 'else_clause' && !node.children.some(child => child.type === 'if_statement')) add(node, 1, 0);
  if (jumps.has(node.type) && node.children.some(child => child.type === 'statement_identifier')) add(node, 1, 0);
}

// One increment for each run of equal operators in a logical sequence.
function addOperator(add, operator, state) {
  if (state.last !== operator.type) add(operator, 1, 0);
  state.last = operator.type;
}

function visit(context, node, depth, sequence, elseIf, inside) {
  const isFunction = functions.has(node.type), isRoot = context.roots.has(node);
  const localDepth = isFunction ? (isRoot ? 0 : depth + 1) : depth;
  const nested = inside || (isFunction && !isRoot);
  const add = (target, structural, nesting) => addCognitive(context.prepared, target, structural, nesting, nested);
  addStructural(add, node, localDepth, elseIf);
  if (isLogical(node)) {
    const state = sequence || {last: null};
    for (const child of node.children) {
      if (child === operator(node)) addOperator(add, child, state);
      else visit(context, child, localDepth, state, false, nested);
    }
    return;
  }
  if (node.type === 'parenthesized_expression' && sequence) {
    for (const child of node.children) visit(context, child, localDepth, sequence, false, nested);
    return;
  }
  for (const child of node.children) {
    const prefix = isMethodPrefix(node, child);
    const childDepth = (prefix ? depth : localDepth) + (isNestedBody(node, child) ? 1 : 0);
    const childIsElseIf = node.type === 'else_clause' && child.type === 'if_statement';
    visit(context, child, childDepth, null, childIsElseIf, prefix ? inside : nested);
  }
}

export function cognitive(prepared) {
  visit({prepared, roots: new Set(prepared.functions.map(fn => fn.root))}, prepared.tree, 0, null, false, false);
}
