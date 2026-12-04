import { readFileSync } from 'node:fs';
import { languageFor } from './input-files.mjs';
import { compare } from './compare.mjs';

// The numbers of every rule. references/situations.md lists the same keys and values.
export const thresholds = JSON.parse(readFileSync(new URL('./triage-thresholds.json', import.meta.url), 'utf8'));
const T = thresholds;

// The verdicts, from the weakest. A function with an error has none (null).
export const verdictRank = verdict => ({ OK: 1, Inspect: 2, Act: 3 })[verdict] ?? 0;
const strongest = verdicts => verdicts.reduce((best, verdict) => verdictRank(verdict) > verdictRank(best) ? verdict : best, 'OK');
const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;
// The share of the population with a strictly lower value, in percent.
const percentile = (values, value) => Math.round(1000 * values.filter(other => other < value).length / values.length) / 10;
// A distribution point by nearest rank; null for an empty population.
const nearestRank = (values, p) => values.length === 0 ? null : values.toSorted((a, b) => a - b)[Math.max(0, Math.ceil(p / 100 * values.length) - 1)];
const sum = (values, key) => values.reduce((total, value) => total + value[key], 0);
const points = increment => increment.structural + increment.nesting;

// ---- signals of one function -------------------------------------------------------------

// The points of the largest value-position conditional, with the tokens inside it.
function largestExpression({ expressions }, occurrences) {
  let best = null;
  for (const expression of expressions) if (best === null || expression.points > best.points) best = expression;
  if (best === null) return { expressionPoints: 0, expressionTokens: 0 };
  const inside = occurrences.filter(({ range }) => range.startIndex >= best.startIndex && range.endIndex <= best.endIndex);
  return { expressionPoints: best.points, expressionTokens: inside.length };
}

function rowTokensOf(occurrences) {
  const byRow = new Map();
  for (const { range } of occurrences) byRow.set(range.startPosition.row, (byRow.get(range.startPosition.row) ?? 0) + 1);
  return Math.max(0, ...byRow.values());
}

function signalsOf(record, lines) {
  const { cognitiveIncrements: increments, halsteadOccurrences: occurrences, treeFacts: facts } = record;
  const cognitive = record.metrics.cognitive, counts = record.halstead;
  const own = increments.filter(increment => !increment.inNestedFunction);
  const ownNesting = own.reduce((total, increment) => total + increment.nesting, 0);
  const { expressionPoints, expressionTokens } = largestExpression(facts, occurrences);
  return {
    cognitive, halstead: counts.volume, counts, lines,
    scoredRows: new Set(increments.map(increment => increment.row)).size,
    deepConstructs: own.filter(increment => increment.nesting >= T.deep_nesting_level).length,
    ownNestingShare: cognitive > 0 ? ownNesting / cognitive : 0,
    nestedFunctionPoints: increments.filter(increment => increment.inNestedFunction).reduce((total, increment) => total + points(increment), 0),
    functionDepth: facts.functionDepth, conditionOperators: facts.conditionOperators,
    expressionPoints, expressionTokens, rowTokens: rowTokensOf(occurrences),
    repetition: (counts.n1 + counts.n2) / Math.max(1, counts.eta1 + counts.eta2),
  };
}

// ---- rules ---------------------------------------------------------------------------------

const functionSituations = ['deep-nesting', 'flat-sequence', 'do-everything', 'hotspot', 'nested-functions', 'repetition'];
const moduleSituations = ['overloaded-module', 'shallow-module'];

// The situations a function shows, each with its verdict.
function foundSituations(f, on, weightPercentile, rowTokensPercentile) {
  const { lines, halstead: h, cognitive: c } = f;
  const excess = f.repetition - (T.repetition_baseline_intercept + T.repetition_baseline_slope * Math.log10(Math.max(h, 1)));
  const density = f.expressionTokens > 0 ? f.expressionPoints / f.expressionTokens : 0;
  const nestedShare = c > 0 ? f.nestedFunctionPoints / c : 0;
  const found = new Map();

  if (f.deepConstructs >= T.deep_nesting_act_constructs && f.ownNestingShare >= T.deep_nesting_act_nesting_share) found.set('deep-nesting', 'Act');
  else if (f.deepConstructs >= T.deep_nesting_inspect_constructs) found.set('deep-nesting', 'Inspect');

  if (lines >= T.flat_sequence_min_lines && h >= T.flat_sequence_min_halstead && c <= T.flat_sequence_max_cognitive && f.scoredRows <= T.flat_sequence_max_scored_rows) {
    found.set('flat-sequence', f.counts.eta1 <= T.flat_sequence_table_max_operators ? 'Inspect' : 'OK');
  }

  if (lines >= T.do_everything_min_lines && c >= T.do_everything_min_cognitive && h >= T.do_everything_min_halstead
      && nestedShare < T.do_everything_max_nested_share && (!on || weightPercentile >= T.do_everything_min_weight_percentile)) {
    found.set('do-everything', 'Inspect');
  }

  if (f.expressionPoints >= T.hotspot_act_points && density >= T.hotspot_act_density) found.set('hotspot', 'Act');
  else if ((f.expressionPoints >= T.hotspot_inspect_points && density >= T.hotspot_inspect_density) || f.conditionOperators >= T.hotspot_condition_operators
      || (c >= T.hotspot_dense_row_min_cognitive && f.rowTokens >= T.hotspot_dense_row_tokens && (!on || rowTokensPercentile >= T.hotspot_dense_row_percentile))) {
    found.set('hotspot', 'Inspect');
  }

  if (f.functionDepth >= T.nested_functions_act_depth && f.nestedFunctionPoints >= T.nested_functions_act_points) found.set('nested-functions', 'Act');
  else if (f.nestedFunctionPoints >= T.nested_functions_inspect_points) found.set('nested-functions', 'Inspect');

  if (h >= T.repetition_min_halstead && c >= T.repetition_min_cognitive) {
    if (excess >= T.repetition_act_excess && f.scoredRows >= T.repetition_act_rows && c >= T.repetition_act_min_cognitive) found.set('repetition', 'Act');
    else if (excess >= T.repetition_inspect_excess
        || (excess >= T.repetition_inspect_excess_with_rows && f.scoredRows >= T.repetition_inspect_rows && h >= T.repetition_inspect_rows_min_halstead
            && nestedShare < T.repetition_inspect_rows_max_nested_share)) found.set('repetition', 'Inspect');
  }

  // In a large population an Act needs a function that is also among the heaviest.
  if (on && weightPercentile < T.act_min_percentile) {
    for (const [id, verdict] of found) if (verdict === 'Act') found.set(id, 'Inspect');
  }
  return { found, excess, density };
}

function judgeFunction(f, population) {
  const on = population.percentilesOn;
  const cognitivePercentile = on ? percentile(population.cognitive, f.cognitive) : null;
  const halsteadPercentile = on ? percentile(population.halstead, f.halstead) : null;
  const weightPercentile = on ? Math.max(cognitivePercentile, halsteadPercentile) : null;
  const rowTokensPercentile = on ? percentile(population.rowTokens, f.rowTokens) : null;
  const { found, excess, density } = foundSituations(f, on, weightPercentile, rowTokensPercentile);
  const situations = functionSituations.filter(id => found.has(id));
  return {
    lines: f.lines, cognitive_percentile: cognitivePercentile, halstead_percentile: halsteadPercentile, weight_percentile: weightPercentile,
    deep_constructs: f.deepConstructs, own_nesting_share: round(f.ownNestingShare), nested_function_points: f.nestedFunctionPoints,
    function_depth: f.functionDepth, scored_rows: f.scoredRows, repetition: round(f.repetition), repetition_excess: round(excess),
    expression_points: f.expressionPoints, expression_density: round(density), condition_operators: f.conditionOperators,
    operators_distinct: f.counts.eta1, row_tokens: f.rowTokens, row_tokens_percentile: rowTokensPercentile,
    situations, verdict: strongest(situations.map(id => found.get(id))),
  };
}

// The triage of a function with an error: its metrics, and so its signals, are unknown.
const unknownTriage = () => ({
  lines: null, cognitive_percentile: null, halstead_percentile: null, weight_percentile: null, deep_constructs: null, own_nesting_share: null,
  nested_function_points: null, function_depth: null, scored_rows: null, repetition: null, repetition_excess: null, expression_points: null,
  expression_density: null, condition_operators: null, operators_distinct: null, row_tokens: null, row_tokens_percentile: null,
  situations: [], verdict: null,
});

// Modules use absolute numbers only: there is no file-level percentile.
function judgeModule(path, functions) {
  const n = functions.length;
  const hard = functions.filter(f => f.cognitive >= T.overloaded_module_hard_cognitive).length;
  const cognitiveSum = sum(functions, 'cognitive');
  const topShare = cognitiveSum > 0 ? Math.max(...functions.map(f => f.cognitive)) / cognitiveSum : 0;
  const thin = functions.filter(f => f.cognitive === 0 && f.halstead < T.shallow_module_thin_max_halstead).length;
  const found = new Map();
  if (hard >= T.overloaded_module_inspect_functions && topShare <= T.overloaded_module_max_top_share) {
    found.set('overloaded-module', hard >= T.overloaded_module_act_functions && hard / n >= T.overloaded_module_act_share ? 'Act' : 'Inspect');
  }
  if (n >= T.shallow_module_min_functions && thin / n >= T.shallow_module_min_share && cognitiveSum <= T.shallow_module_max_cognitive_sum) found.set('shallow-module', 'Inspect');
  const situations = moduleSituations.filter(id => found.has(id));
  return {
    path, functions: n, cognitive_sum: cognitiveSum, halstead_sum: round(sum(functions, 'halstead')), hard_functions: hard, hard_share: round(hard / n),
    top_function_share: round(topShare), thin_functions: thin, thin_share: round(thin / n),
    situations, verdict: strongest(situations.map(id => found.get(id))),
  };
}

// ---- population ----------------------------------------------------------------------------

// The first segment of a displayed path: `.` for a file in the working directory, `..` outside it.
function firstSegment(path) {
  if (/^(?:\.\.(?:\/|$)|\/|[A-Za-z]:\/)/.test(path)) return '..';
  const slash = path.indexOf('/');
  return slash < 0 ? '.' : path.slice(0, slash);
}

function describePopulation(language, members, percentilesOn) {
  const cognitive = members.map(member => member.cognitive);
  const segments = new Map();
  for (const { segment } of members) segments.set(segment, (segments.get(segment) ?? 0) + 1);
  return {
    language, functions: members.length, percentiles_on: percentilesOn,
    cognitive_p50: percentilesOn ? nearestRank(cognitive, 50) : null,
    cognitive_p90: percentilesOn ? nearestRank(cognitive, 90) : null,
    cognitive_p95: percentilesOn ? nearestRank(cognitive, 95) : null,
    segments: [...segments].sort(([a], [b]) => compare(a, b)).map(([segment, functions]) => ({ segment, functions })),
  };
}

/**
 * The triage of a population: the functions that are left after `--path` and
 * `--exclude` (`records`, in report order), each language on its own.
 * `where(record)` gives {path, lines} of a record. Returns the triage of each
 * function by ID (the functions with an error get a null verdict), the modules
 * (one per file with a function in the population) and the description of the
 * population.
 */
export function triage(records, discoveryComplete, where) {
  const members = records.filter(record => !record.error).map(record => {
    const { path, lines } = where(record);
    return { record, language: languageFor(record.fileId), path, segment: firstSegment(path), ...signalsOf(record, lines) };
  });
  const byLanguage = Map.groupBy(members, member => member.language);
  const populations = [...byLanguage].sort(([a], [b]) => compare(a, b)).map(([language, list]) => {
    const on = list.length >= T.min_population;
    return { language, list, on, description: describePopulation(language, list, on) };
  });
  const byId = new Map(records.map(record => [record.id, unknownTriage()]));
  for (const { list, on } of populations) {
    const population = { percentilesOn: on, cognitive: list.map(f => f.cognitive), halstead: list.map(f => f.halstead), rowTokens: list.map(f => f.rowTokens) };
    for (const member of list) byId.set(member.record.id, judgeFunction(member, population));
  }
  const byPath = Map.groupBy(members, member => member.path);
  const modules = [...byPath].map(([path, list]) => judgeModule(path, list));
  return {
    byId, modules,
    population: { complete: discoveryComplete, min_population: T.min_population, languages: populations.map(({ description }) => description) },
  };
}
