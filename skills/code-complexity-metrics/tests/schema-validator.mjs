import { readFile } from 'node:fs/promises';

// A small JSON Schema checker for references/report-schema.json: it covers the keywords the schema uses.
export const schema = JSON.parse(await readFile(new URL('../references/report-schema.json', import.meta.url), 'utf8'));
const schemaTypeChecks = new Map([
  ['null', value => value === null],
  ['array', Array.isArray],
  ['object', value => value !== null && typeof value === 'object' && !Array.isArray(value)],
  ['integer', Number.isInteger],
  ['number', Number.isFinite],
]);
export function schemaAt(fragment) {
  return fragment.$ref ? schema.$defs[fragment.$ref.slice('#/$defs/'.length)] : fragment;
}

export function valid(fragment, v) {
  const s = schemaAt(fragment);
  if (s.anyOf && !s.anyOf.some(branch => valid(branch, v))) return false;
  if (Object.hasOwn(s, 'const') && s.const !== v) return false;
  if (s.enum && !s.enum.includes(v)) return false;
  const types = Array.isArray(s.type) ? s.type : [s.type];
  if (s.type && !types.some(type => schemaTypeChecks.has(type) ? schemaTypeChecks.get(type)(v) : typeof v === type)) return false;
  if (typeof v === 'string' && ((s.pattern && !new RegExp(s.pattern).test(v)) || (s.minLength !== undefined && [...v].length < s.minLength))) return false;
  if (typeof v === 'number' && s.minimum !== undefined && v < s.minimum) return false;
  if (typeof v === 'number' && s.maximum !== undefined && v > s.maximum) return false;
  if (Array.isArray(v)) return (!s.uniqueItems || new Set(v).size === v.length) && (!s.items || v.every(x => valid(s.items, x)));
  if (v !== null && typeof v === 'object') {
    if ((s.required ?? []).some(k => !Object.hasOwn(v, k))) return false;
    if (s.additionalProperties === false && Object.keys(v).some(k => !Object.hasOwn(s.properties, k))) return false;
    return Object.entries(s.properties ?? {}).every(([k, sub]) => !Object.hasOwn(v, k) || valid(sub, v[k]));
  }
  return true;
}
