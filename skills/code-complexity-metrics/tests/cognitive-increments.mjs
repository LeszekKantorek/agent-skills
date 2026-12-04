import assert from 'node:assert/strict';

const walk = n => [n, ...n.children.flatMap(walk)];
// The points of every function equal the sum of its increments, and each increment adds up with its node.
export function assertIncrementSums(p) {
  assert.ok(Array.isArray(p.cognitiveIncrements));
  for (const {node, structural, nesting, inNestedFunction} of p.cognitiveIncrements) {
    assert.ok(p.ownerByNode.has(node));
    assert.ok(Number.isSafeInteger(structural) && Number.isSafeInteger(nesting) && structural + nesting > 0 && typeof inNestedFunction === 'boolean');
  }
  const nodes = walk(p.tree);
  for (const node of nodes) assert.equal(p.cognitiveIncrements.filter(i => i.node === node).reduce((sum, i) => sum + i.structural + i.nesting, 0), node.score.cognitive, node.type);
  for (const f of p.functions) {
    const score = nodes.filter(n => p.ownerByNode.get(n) === f.id).reduce((sum, n) => sum + n.score.cognitive, 0);
    const points = p.cognitiveIncrements.filter(i => p.ownerByNode.get(i.node) === f.id).reduce((sum, i) => sum + i.structural + i.nesting, 0);
    assert.equal(points, score, f.name);
  }
  return p;
}
// The increments of one function as [node type, structural, nesting, inNestedFunction], in the order they were recorded.
export const incrementsOf = (p, index = 0) => p.cognitiveIncrements
  .filter(i => p.ownerByNode.get(i.node) === p.functions[index].id)
  .map(i => [i.node.type, i.structural, i.nesting, i.inNestedFunction]);
