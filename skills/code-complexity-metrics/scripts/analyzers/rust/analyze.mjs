import {prepare} from './analyze-ast.mjs';
import {cognitive, functions} from './cognitive.mjs';
import {treeFacts} from '../tree-facts.mjs';
import {halstead} from './halstead.mjs';

const conditionals = new Set(['if_expression', 'match_expression']);

export function analyze(parsedTree, source, fileId) {
  const prepared = prepare(parsedTree, source, fileId);
  cognitive(prepared);
  prepared.halsteadOccurrences = halstead(prepared, source);
  prepared.treeFacts = treeFacts(prepared, {functions, conditionals});
  return prepared;
}
export const rustAnalyzer = Object.freeze({analyze});





