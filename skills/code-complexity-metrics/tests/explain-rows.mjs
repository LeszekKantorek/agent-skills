export function explainRow(line) {
  const match = /^([^\r\n]*?) +\| +(\+?\d+|—) +\| +(\+?\d+|—) +\| +(\+?\d+|—) +\| +(\+?\d+|—) +\| +(\+?\d+|—)(?: \/\/ error: (.*))?$/u.exec(line);
  if (!match) return null;
  const [, fragment, cognitive, n1, n2, eta1, eta2, error] = match;
  const value = text => text === '—' ? null : Number(text);
  return {fragment, cognitive: value(cognitive), halstead: [n1, n2, eta1, eta2].map(value), error};
}
