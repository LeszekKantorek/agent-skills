import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, rm} from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {pathToFileURL, fileURLToPath} from 'node:url';
import {analyzerFor} from '../scripts/analyzers/registry.mjs';
import {rustAnalyzer} from '../scripts/analyzers/rust/analyze.mjs';
import {javascriptAnalyzer} from '../scripts/analyzers/javascript/analyze.mjs';
import {outerId, createAnalyzeNode} from '../scripts/analyzers/contracts.mjs';
import {parse} from '../scripts/parser.mjs';
import {prepare as prepareRust} from '../scripts/analyzers/rust/analyze-ast.mjs';
import {prepare as prepareJavaScript} from '../scripts/analyzers/javascript/analyze-ast.mjs';
import ts from '../vendor/tree-sitter/tree-sitter.js';

const node = overrides => createAnalyzeNode({type: 'identifier', isNamed: true, startPosition: {row: 0, column: 0}, endPosition: {row: 0, column: 1}, startIndex: 0, endIndex: 1, ...overrides});
test('contract: nodes own positions, ordered children and independent local scores', () => {
  const position = {row: 1, column: 2}, first = node({field: 'name'}), second = node({type: '=', isNamed: false});
  const end = {row: 1, column: 5}, children = [first, second];
  const parent = node({startPosition: position, endPosition: end, children});
  position.row = 7; end.column = 9; children.reverse();
  assert.deepEqual(parent.startPosition, {row: 1, column: 2});
  assert.deepEqual(parent.endPosition, {row: 1, column: 5});
  assert.equal(parent.children[0], first); assert.equal(parent.children[1], second);
  assert.deepEqual(parent.score, {cognitive: 0});
  Object.assign(first.score, {cognitive: 1});
  assert.deepEqual(parent.score, {cognitive: 0});
  assert.deepEqual(second.score, {cognitive: 0});
  assert.deepEqual(Object.keys(parent).sort(), ['children','endIndex','endPosition','field','isNamed','score','startIndex','startPosition','type'].sort());
  assert.equal(first.field, 'name'); assert.equal(second.isNamed, false);
});
test('contract: outer IDs encode the pair without collisions and compare by value', () => {
  assert.equal(outerId('C:\\a:1', 2), outerId('C:\\a:1', 2));
  assert.notEqual(outerId('C:\\a:1', 2), outerId('C:\\a', 12));
  assert.notEqual(outerId('C:\\a:1', 2), outerId('C:\\a:1', 3));
  assert.throws(() => outerId('f', -1), TypeError);
});
test('contract: registry chooses a language analyzer once and rejects unsupported languages', () => {
  assert.equal(analyzerFor('rust'), rustAnalyzer);
  assert.equal(analyzerFor('javascript'), javascriptAnalyzer);
  assert.throws(() => analyzerFor('unknown'), /Unsupported language/);
  for (const analyzer of [rustAnalyzer, javascriptAnalyzer]) {
    assert.deepEqual(Object.keys(analyzer), ['analyze']);
    assert.throws(() => analyzer.analyze({}, '', 'file'), /not implemented yet|Expected a parsed (Rust|JavaScript) tree/);
  }
});
test('parser exposes Q2 computed name separately from parameters and body in both environments', async () => {
  const {parse} = await import('../scripts/parser.mjs');
  for (const source of ['function outer(){ return { [key()]() {} }; }', 'const o = { [key()]() {} };']) {
    const parsed = await parse(source, 'javascript');
    try {
      const find = n => n.type === 'method_definition' ? n : n.namedChildren.map(find).find(Boolean);
      const method = find(parsed.tree.rootNode);
      assert.equal(method.childForFieldName('name').type, 'computed_property_name');
      assert.equal(method.childForFieldName('name').namedChildren[0].type, 'call_expression');
      assert.equal(method.childForFieldName('parameters').type, 'formal_parameters');
      assert.equal(method.childForFieldName('body').type, 'statement_block');
    } finally { parsed.dispose(); }
  }
});
test('parser positions use UTF-16 across a supplementary character and CRLF', async () => {
  const {parse} = await import('../scripts/parser.mjs');
  const source = '// 😀\r\n\t"😀"; function f(){ x("😀"); }';
  const parsed = await parse(source, 'javascript');
  try {
    const fn = parsed.tree.rootNode.namedChildren.find(n => n.type === 'function_declaration');
    const find = n => n.type === 'call_expression' ? n : n.namedChildren.map(find).find(Boolean);
    const call = find(fn);
    assert.equal(fn.startIndex, 14); assert.equal(fn.endIndex, 38);
    assert.deepEqual(fn.startPosition, {row: 1, column: 7});
    assert.deepEqual(fn.endPosition, {row: 1, column: 31});
    assert.equal(call.startIndex, 28); assert.equal(call.endIndex, 35);
    assert.deepEqual(call.startPosition, {row: 1, column: 21});
    assert.deepEqual(call.endPosition, {row: 1, column: 28});
  } finally { parsed.dispose(); }
});

test('finds only outer functions and preserves anonymous names', async () => {
  for (const [language, source, names] of [
    ['javascript', 'function outer(){function inner(){} const x = () => 1;} const save = () => {}; const load = function named() {}; export default () => {};', ['outer', 'save', 'named', '(anonymous@1:129)']],
    ['rust', 'fn outer(){fn inner(){} let a = || 1;} fn next(){}', ['fixture::outer', 'fixture::next']],
  ]) {
    const parsed = await parse(source, language);
    try {
      assert.equal(parsed.tree.rootNode.hasError, false);
      const prepare = language === 'rust' ? prepareRust : prepareJavaScript;
      const prepared = prepare(parsed.tree, source, 'fixture');
      assert.deepEqual(prepared.functions.map(fn => fn.name), names);
      assert.deepEqual(prepared.diagnostics, []);
    } finally { parsed.dispose(); }
  }
});
test('parser signals invalid source', async () => {
  const parsed = await parse('function good() {} function ( {', 'javascript');
  try { assert.equal(parsed.tree.rootNode.hasError, true); } finally { parsed.dispose(); }
});

const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url));
test('R07-03 parser disposes when language assignment or parse throws',async()=>{await parse('function warm(){}','javascript').then(p=>p.dispose());const proto=ts.Parser.prototype,oldSet=proto.setLanguage,oldParse=proto.parse,oldDelete=proto.delete;let deletes=0;try{proto.delete=function(){deletes++;return oldDelete.call(this)};proto.setLanguage=function(){throw Error('set failed')};await assert.rejects(parse('function f(){}','javascript'),/set failed/);assert.equal(deletes,1);proto.setLanguage=oldSet;proto.parse=function(){throw Error('parse failed')};await assert.rejects(parse('function f(){}','javascript'),/parse failed/);assert.equal(deletes,2)}finally{proto.setLanguage=oldSet;proto.parse=oldParse;proto.delete=oldDelete}});
test('R07-03 real CLI publishes a partial report and disposes every parser', async () => {
 const d=await mkdtemp(path.join(os.tmpdir(),'r07-hook-'));
 try {
  const project=path.join(d,'project');
  await mkdir(project);
  await writeFile(path.join(project,'package.json'),'{}');
  await writeFile(path.join(project,'a.js'),'function f(){}');
  await writeFile(path.join(project,'failed.js'),'function broken(){}');
  const vendor=new URL('../vendor/tree-sitter/tree-sitter.js',import.meta.url).href;
  const hook=path.join(d,'hook.mjs');
  await writeFile(hook,`
   import ts from ${JSON.stringify(vendor)};
   const p=ts.Parser.prototype, original=p.parse, del=p.delete;
   let count=0;
   p.parse=function(s,...rest){
    if(s.includes('broken')) throw Error('injected parse failure');
    return original.call(this,s,...rest);
   };
   p.delete=function(){count++;return del.call(this)};
   process.on('exit',()=>process.stderr.write('PARSER_DELETES='+count+'\\n'));
  `);
  const result=spawnSync(process.execPath,['--import',pathToFileURL(hook).href,cli,'--path','a.js','--path','failed.js'],{cwd:project,encoding:'utf8'});
  assert.equal(result.status,1);
  assert.match(result.stderr,/^PARSER_DELETES=2$/m);
  assert.equal(JSON.parse(result.stdout).functions.length,1);
  assert.match(result.stderr,/analysis-error/);
 } finally {await rm(d,{recursive:true,force:true});}
});
