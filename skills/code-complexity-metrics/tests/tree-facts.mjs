// The tree facts of hand-made analyses: functions with no nested function, no boolean expression and no conditional.
export const noTreeFacts = (...ids) => new Map(ids.map(id => [id, {functionDepth: 0, conditionOperators: 0, expressions: []}]));
