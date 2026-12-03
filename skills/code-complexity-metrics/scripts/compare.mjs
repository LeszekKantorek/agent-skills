// Three-way comparison of two texts or numbers by code unit order, as `sort`
// expects. A null sorts before any value.
export const compare = (a, b) => a === b ? 0 : a === null ? -1 : b === null ? 1 : a < b ? -1 : 1;
