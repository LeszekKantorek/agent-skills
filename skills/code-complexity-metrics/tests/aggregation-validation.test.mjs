import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {aggregate} from '../scripts/aggregation.mjs';
import {parse} from '../scripts/parser.mjs';
import {analyzerFor} from '../scripts/analyzers/registry.mjs';
import {outerId} from '../scripts/analyzers/contracts.mjs';
import {noTreeFacts} from './tree-facts.mjs';

const score=(cognitive=0)=>({cognitive});
async function file(source='function f(){}', lang='javascript', id='C:/f.js') {const p=await parse(source,lang);try{return {fileId:id,source:{fileId:id,source},analysis:analyzerFor(lang).analyze(p.tree,source,id),diagnostics:[]}}finally{p.dispose()}}
const diag=(id,owner,discovery=false)=>({code:'X',category:'parse',message:'problem',fileId:id,range:{startIndex:0,endIndex:1,startPosition:{row:0,column:0},endPosition:{row:0,column:1}},owner,affectedMetrics:['cognitive'],affectsFunctionDiscovery:discovery});
const reorder=o=>Object.fromEntries(Object.entries(o).reverse().map(([k,v])=>[k,v && !Array.isArray(v) && typeof v==='object' ? reorder(v) : v]));
test('R06-01 semantic merge retains multiplicity and distinct owners',async()=>{
 const f=await file('function f(){} function g(){}'), [a,b]=f.analysis.functions.map(f=>f.id), d=diag(f.fileId,a), other=diag(f.fileId,b);f.diagnostics=[d];f.analysis.diagnostics=[reorder(d),reorder(d),other];const r=aggregate([f]);assert.equal(r.diagnostics.length,3);assert.equal(r.diagnostics.filter(x=>x.owner===a).length,2);assert.equal(r.functions[0].metrics.cognitive,0);assert.equal(r.functions[1].metrics.cognitive,0);assert.equal(r.functionDiscoveryComplete,true);
});
test('R06-02 malformed diagnostics reject only their file',async()=>{
 for(const mutate of [f=>delete f.analysis.diagnostics[0].affectedMetrics,f=>f.analysis.diagnostics={},f=>f.analysis.diagnostics[0].owner='missing',f=>f.analysis.diagnostics[0].fileId='C:/other.js']) {
  const f=await file(), ok=await file('function good(){a();}','javascript','C:/ok.js');f.diagnostics=[diag(f.fileId,null)];f.analysis.diagnostics=[diag(f.fileId,f.analysis.functions[0].id)];mutate(f);const r=aggregate([f,ok]);assert.equal(r.files[0].analyzed,false);assert.equal(r.functions.length,1);assert.equal(r.functions[0].name,'good');assert.deepEqual(r.functions[0].metrics,score());assert.ok(r.diagnostics.some(d=>d.code==='invalid-analysis-contract'));assert.ok(r.diagnostics.some(d=>d.code==='X' && d.owner===null));
 }
 const f=await file();f.analysis=null;const r=aggregate([f]);assert.equal(r.files[0].analyzed,false);assert.equal(r.diagnostics[0].category,'internal');
});
test('R06-03 and R06-04 reject invalid ID, range, source and presentation atomically',async()=>{
 const mutations=[f=>{const a=f.analysis.functions[0], old=a.id; a.id=outerId('C:/other.js',0);for(const [n,v] of f.analysis.ownerByNode) if(v===old)f.analysis.ownerByNode.set(n,a.id)},f=>f.analysis.functions[0].root.startPosition={row:2,column:0},f=>f.analysis.functions[0].root.endIndex++,f=>delete f.analysis.presentation,f=>f.analysis.presentation={comments:[],unsafeCommentRanges:[],lineAnnotations:[]},f=>f.source=null,f=>f.source.fileId='C:/other.js',f=>f.source.source='',f=>f.analysis.ownerByNode.delete([...f.analysis.ownerByNode.keys()].at(-1))];
 for(const mutate of mutations){const f=await file(), ok=await file('function good(){}','javascript','C:/ok.js');mutate(f);const r=aggregate([f,ok]);assert.equal(r.files[0].analyzed,false);assert.equal(r.files[0].functionDiscoveryComplete,false);assert.equal(r.functions.length,1);assert.equal(r.functions[0].name,'good');assert.ok(r.diagnostics.some(d=>d.category==='internal'));}
 const f=await file();assert.equal(aggregate([f]).files[0].analyzed,true);
});
test('global discovery and empty functions retain presentation',async()=>{
 for(const discovery of [false,true]) {const d={...diag(null,null,discovery),category:'input',range:null};for(const inputs of [[],[await file()]]){const r=aggregate(inputs,[d]);assert.equal(r.functionDiscoveryComplete,!discovery);assert.equal(r.hasErrors,true);}}
 const f=await file('let a=1;');f.analysis.diagnostics.push(diag(f.fileId,null));const r=aggregate([f]);assert.equal(r.functions.length,0);assert.equal(r.sources.get(f.fileId),f.source);assert.equal(r.presentation.get(f.fileId),f.analysis.presentation);assert.equal(r.diagnostics.length,1);
});
test('R06-05 Rust recovered outer receives parse diagnostic; sibling remains complete',async()=>{
 const f=await file('(fn a(){} fn b(){x();});\nfn good(){a();}','rust','C:/f.rs'), r=aggregate([f]);const b=r.functions.find(x=>x.name==='f::b'), good=r.functions.find(x=>x.name==='f::good');assert.ok(b);assert.deepEqual(b.knownScore,score());assert.deepEqual(b.metrics,{cognitive:0});assert.equal(b.byRow.has(1),false);assert.deepEqual(good.metrics,score());assert.equal(good.byRow.has(2),false);assert.ok(r.diagnostics.some(d=>d.owner===b.id && d.range.startIndex===1 && d.range.endIndex===22));assert.ok(r.diagnostics.some(d=>d.owner===null));assert.equal(r.functionDiscoveryComplete,false);
 const independent=aggregate([await file('(x; fn good(){a();}','rust','C:/x.rs')]);assert.deepEqual(independent.functions.find(x=>x.name==='x::good').metrics,score());
});
test('R06-06 bounded JS token error keeps discovery; recovered arrows do not',async()=>{
 const f=await file('function f(){let x = = 1;} function good(){}'), r=aggregate([f]);assert.equal(r.functionDiscoveryComplete,true);assert.deepEqual(r.functions[0].knownScore,score());assert.deepEqual(r.functions[0].metrics,{cognitive:0});assert.deepEqual(r.functions[1].metrics,score());assert.equal(r.diagnostics[0].affectsFunctionDiscovery,false);
 const arrows=aggregate([await file('(a=()=>x(),b=()=>y()};\nfunction good(){a();}')]);assert.equal(arrows.functionDiscoveryComplete,false);assert.equal(arrows.functions.filter(x=>x.error!==null).length,2);
});
test('R06-R1 preserves valid parse independently of rejected presentation',async()=>{
 for(const duplicate of [false,true]) {
  const f=await file('function f(){\nlet x = = 1;\n}'), id=f.analysis.functions[0].id, original=f.analysis.diagnostics[0];
  assert.deepEqual(original.range,{startIndex:20,endIndex:21,startPosition:{row:1,column:6},endPosition:{row:1,column:7}});
  f.analysis.presentation.lineAnnotations.length=1;if(duplicate) f.diagnostics.push(reorder(original));
  const ok=await file('function good(){a();}','javascript','C:/ok.js'), r=aggregate([f,ok]);
  assert.equal(r.files[0].analyzed,false);assert.equal(r.functions.length,1);assert.deepEqual(r.functions[0].metrics,score());assert.equal(r.sources.get(f.fileId),f.source);assert.equal(r.diagnostics.length,2);const parse=r.diagnostics.find(d=>d.category==='parse');assert.equal(parse.owner,id);assert.deepEqual(parse.range,original.range);assert.equal(r.diagnostics.filter(d=>d.category==='internal').length,1);
 }
 const f=await file('function f(){\nlet x = = 1;\n}');f.analysis.presentation.lineAnnotations.length=1;f.analysis.diagnostics[0].range.startPosition.row=999;const r=aggregate([f]);assert.equal(r.diagnostics.length,1);assert.equal(r.diagnostics[0].category,'internal');
});
test('R06-R2 annotation offsets are real line ends or null',async()=>{
 for(const end of [-1,0,13]) {const f=await file();f.analysis.presentation.lineAnnotations[0].endIndex=end;const r=aggregate([f]);assert.equal(r.files[0].analyzed,false);assert.equal(r.functions.length,0);assert.equal(r.diagnostics[0].category,'internal');}
 for(const [lang,source,id] of [['javascript','\nfunction f(){const s=`a\r\nb\rc\nd\u2028e\u2029f`;a();}\n','C:/s.js'],['rust','\r\nfn f(){let x = r#"😀\r\ntext"#; a();}\r\n','C:/s.rs']]) {
  const f=await file(source,lang,id), r=aggregate([f]);assert.equal(r.files[0].analyzed,true);assert.equal(r.sources.get(id),f.source);assert.equal(r.presentation.get(id),f.analysis.presentation);assert.equal(f.analysis.presentation.lineAnnotations[0].endIndex,0);assert.equal(f.analysis.presentation.lineAnnotations.at(-1).endIndex,source.length);assert.ok(f.analysis.presentation.lineAnnotations.some(x=>x.endIndex===null));
 }
 const f=await file('\r\nfunction f(){}');f.analysis.presentation.lineAnnotations[0].endIndex=1;assert.equal(aggregate([f]).files[0].analyzed,false);
});
test('R06-R3 structural delimiter breaks local error witness',async()=>{
 const f=await file('function f(){let x = } function b(){x()}; } function good(){a()}'), r=aggregate([f]), bad=r.functions.find(x=>x.name==='f'), good=r.functions.find(x=>x.name==='good');assert.deepEqual(bad.knownScore,score());assert.deepEqual(bad.metrics,{cognitive:0});assert.equal(bad.byRow.has(1),false);assert.deepEqual(good.metrics,score());assert.equal(r.functionDiscoveryComplete,false);assert.equal(r.files[0].functionDiscoveryComplete,false);assert.ok(r.diagnostics.some(d=>d.owner===bad.id && d.range.startIndex===21 && d.range.endIndex===22 && d.affectsFunctionDiscovery));assert.ok(!r.functions.some(x=>x.name==='f::b'));
 const local=aggregate([await file('function f(){let x = = 1;} function good(){}')]);assert.equal(local.functionDiscoveryComplete,true);
});
test('R06-R2 CRLF is one line break and known ends increase across null',async()=>{
 const crlf=await file('function f(){}\r\n');assert.equal(crlf.analysis.presentation.lineAnnotations.length,2);crlf.analysis.presentation.lineAnnotations.push({row:2,contentEndIndex:crlf.source.source.length,endIndex:null});let r=aggregate([crlf]);assert.equal(r.files[0].analyzed,false);assert.equal(r.functions.length,0);assert.equal(r.diagnostics[0].category,'internal');
 const cr=await file('\rfunction f(){}');assert.equal(cr.analysis.presentation.lineAnnotations.length,2);cr.analysis.presentation.lineAnnotations[0].endIndex=cr.source.source.length;r=aggregate([cr]);assert.equal(r.files[0].analyzed,false);assert.equal(r.functions.length,0);assert.equal(r.diagnostics[0].category,'internal');
 const valid=await file('\r\n\nfunction f(){const s=`x\ny`; }\n');r=aggregate([valid]);assert.equal(r.files[0].analyzed,true);assert.deepEqual(valid.analysis.presentation.lineAnnotations.slice(0,2).map(x=>x.endIndex),[0,2]);assert.ok(valid.analysis.presentation.lineAnnotations.some(x=>x.endIndex===null));
 const repeated=await file('\rfunction f(){const s=`x\ny`; }\n');const annotations=repeated.analysis.presentation.lineAnnotations;assert.ok(annotations.some(x=>x.endIndex===null));annotations[0].endIndex=annotations.at(-1).endIndex;r=aggregate([repeated]);assert.equal(r.files[0].analyzed,false);
});
test('R06-R2 separators cannot be reused across null anchors; Rust trailing CR is content',async()=>{
 const f=await file('\r\rfunction f(){}');assert.equal(f.analysis.presentation.lineAnnotations.length,3);f.analysis.presentation.lineAnnotations=[{row:0,contentEndIndex:1,endIndex:1},{row:1,contentEndIndex:1,endIndex:null},{row:2,contentEndIndex:16,endIndex:16}];const r=aggregate([f]);assert.equal(r.files[0].analyzed,false);assert.equal(r.functions.length,0);assert.equal(r.diagnostics.at(-1).category,'internal');
 const rust=await file('fn f(){}\r','rust','C:/trailing.rs');assert.equal(rust.analysis.presentation.lineAnnotations.length,1);assert.equal(rust.analysis.presentation.lineAnnotations[0].endIndex,rust.source.source.length);const rr=aggregate([rust]);assert.equal(rr.files[0].analyzed,true);assert.deepEqual(rr.functions[0].metrics,score());
 const good=await file('\r\rfunction f(){}');good.analysis.presentation.lineAnnotations[1].endIndex=null;assert.equal(aggregate([good]).files[0].analyzed,true);
});
for(const source of ['\rfn f(){}','\rfn f(){}\n']) {
 test(`R06-R4 known optional terminator consumes a boundary: ${JSON.stringify(source)}`,async()=>{
  const f=await file(source,'rust','C:/anchor.rs');assert.equal(aggregate([f]).files[0].analyzed,true);f.analysis.presentation.lineAnnotations[0].endIndex=0;f.analysis.presentation.lineAnnotations[0].contentEndIndex=0;
  const r=aggregate([f]);assert.equal(r.files[0].analyzed,false);assert.equal(r.functions.length,0);assert.equal(r.diagnostics.at(-1).category,'internal');
 });
}
test('R06-R4 valid multiline JS and Rust retain null annotations',async()=>{
 for(const [lang,source,id] of [['javascript','\rfunction f(){const s=`x\ny`;a();}\u2028','C:/anchor.js'],['rust','\r\nfn f(){let s = r#"x\ny"#; a();}\n','C:/anchor.rs']]) {
  const f=await file(source,lang,id);assert.ok(f.analysis.presentation.lineAnnotations.some(x=>x.endIndex===null));const r=aggregate([f]);assert.equal(r.files[0].analyzed,true);assert.equal(r.presentation.get(id),f.analysis.presentation);assert.deepEqual(r.functions[0].metrics,score());
 }
});

function input(fileId) {
 const id=JSON.stringify([fileId,0]),position=(column)=>({row:0,column});
 const child={type:'identifier',field:'name',isNamed:true,startIndex:0,endIndex:1,startPosition:position(0),endPosition:position(1),children:[],score:{cognitive:0}};
 const root={type:'function_declaration',field:null,isNamed:true,startIndex:0,endIndex:2,startPosition:position(0),endPosition:position(2),children:[child],score:{cognitive:1}};
 const diagnostic={code:'KNOWN',category:'parse',message:'known',fileId,range:{startIndex:0,endIndex:1,startPosition:position(0),endPosition:position(1)},owner:id,affectedMetrics:['cognitive'],affectsFunctionDiscovery:false};
 return {fileId,source:{fileId,source:'ab'},diagnostics:[],analysis:{tree:root,functions:[{id,name:'f',root}],ownerByNode:new Map([[root,id],[child,id]]),halsteadOccurrences:[],treeFacts:noTreeFacts(id),cognitiveIncrements:[{node:root,structural:1,nesting:0,inNestedFunction:false}],diagnostics:[diagnostic],presentation:{comments:[],unsafeCommentRanges:[],lineAnnotations:[{row:0,contentEndIndex:2,endIndex:2}]}}};
}
for(const [label,mutate] of [
 ['missing type',n=>delete n.type],['non-string type',n=>n.type=0],
 ['missing field',n=>delete n.field],['invalid field',n=>n.field=0],
 ['missing isNamed',n=>delete n.isNamed],['non-boolean isNamed',n=>n.isNamed='true'],
 ...['subtreeScore','analyzed','ownScore','sourceRange'].map(key=>[`forbidden ${key}`,n=>n[key]=0]),
]) test(`R09 invalid node ${label} rejects only its file`,()=>{
 const bad=input('C:/bad.js'),good=input('C:/good.js');good.analysis.diagnostics=[];
 const original=bad.analysis.diagnostics[0];mutate(bad.analysis.tree.children[0]);
 const result=aggregate([bad,good]);
 assert.deepEqual(result.files,[{fileId:bad.fileId,analyzed:false,functionDiscoveryComplete:false},{fileId:good.fileId,analyzed:true,functionDiscoveryComplete:true}]);
 assert.equal(result.functionDiscoveryComplete,false);assert.equal(result.hasErrors,true);
 assert.equal(result.functions.length,1);assert.equal(result.functions[0].fileId,good.fileId);assert.deepEqual(result.functions[0].metrics,{cognitive:1});
 assert.equal(result.diagnostics.length,2);assert.deepEqual(result.diagnostics.find(d=>d.code==='KNOWN'),original);
 assert.deepEqual(result.diagnostics.find(d=>d.code==='invalid-analysis-contract'),{code:'invalid-analysis-contract',category:'internal',message:'Invalid node shape',fileId:bad.fileId,range:null,owner:null,affectedMetrics:[],affectsFunctionDiscovery:true});
});

async function sourceFile(source, lang='javascript', id='C:/f.js') {const p=await parse(source,lang);try{return {fileId:id,source:{fileId:id,source},analysis:analyzerFor(lang).analyze(p.tree,source,id),diagnostics:[]}}finally{p.dispose()}}
const all=n=>[n,...n.children.flatMap(all)];
test('R16-01 unsupported nested syntax does not imply missing outer',async()=>{
 for(const source of ['function f(){return <X/>;} function good(){ok();}','function f(){return <X render={() => work()}/>;} function good(){ok();}']) {
  const f=await sourceFile(source), r=aggregate([f]), [bad,good]=r.functions;assert.equal(r.functions.length,2);assert.equal(r.files[0].functionDiscoveryComplete,true);assert.equal(r.functionDiscoveryComplete,true);assert.equal(r.hasErrors,true);assert.ok(r.diagnostics.length);assert.ok(r.diagnostics.every(d=>d.category==='unsupported' && d.owner===bad.id && !d.affectsFunctionDiscovery));for(const d of r.diagnostics)assert.deepEqual(d.affectedMetrics,['cognitive','halstead']);assert.deepEqual(bad.metrics,{cognitive:0});assert.deepEqual(good.metrics,score());assert.equal(good.byRow.has(1),false);assert.equal(f.analysis.ownerByNode.get(all(f.analysis.tree).find(n=>n.type==='jsx_self_closing_element')),bad.id);
  if(source.includes('<X/>')) {assert.deepEqual(bad.knownScore,score());assert.equal(bad.byRow.has(1),false);assert.deepEqual(r.diagnostics[0].range,{startIndex:20,endIndex:24,startPosition:{row:0,column:20},endPosition:{row:0,column:24}});}
 }
 const module=aggregate([await sourceFile('const x=<X/>; function good(){ok();}')]);assert.equal(module.functionDiscoveryComplete,false);assert.ok(module.diagnostics.some(d=>d.owner===null && d.affectsFunctionDiscovery));assert.deepEqual(module.functions[0].metrics,score());
 const broken=aggregate([await sourceFile('function f(){let x = } function b(){x()}; } function good(){a()}')]);assert.equal(broken.functionDiscoveryComplete,false);
});
test('R16-02 reject wrong row or UTF-16 column atomically, including diagnostic ranges',async()=>{
 const source='function f(){\r\n work();\r\n}', ok=await sourceFile('function good(){a();}','javascript','C:/good.js');
 for(const mutate of [n=>{n.startPosition.row=0;n.endPosition.row=0},n=>{n.startPosition.column++;n.endPosition.column++}]) {
  const f=await sourceFile(source), call=all(f.analysis.tree).find(n=>n.type==='call_expression');assert.deepEqual(call.startPosition,{row:1,column:1});mutate(call);const r=aggregate([f,ok]);assert.equal(r.files[0].analyzed,false);assert.equal(r.presentation.has(f.fileId),false);assert.equal(r.functions.length,1);assert.deepEqual(r.functions[0].metrics,score());assert.ok(r.diagnostics.some(d=>d.code==='invalid-analysis-contract'));
 }
 const f=await sourceFile(source), r=aggregate([f]);assert.equal(r.functions[0].byRow.size,0);
 const d=await sourceFile('function f(){\r\n let x = = 1;\r\n}');d.analysis.diagnostics[0].range.startPosition.column++;assert.equal(aggregate([d,ok]).files[0].analyzed,false);
});
test('R16-03 physical ends survive nulls and retain UTF-16 original slices',async()=>{
 for(const [lang,source,id,ends] of [['javascript','function f(){return `a\r${g()}\u2028b`;}','C:/f.js',[22,29,34]],['rust','fn f(){let s = r#"a\r\nb\u2028c\nd"#; g();}','C:/f.rs',[19,24,35]]]) {
  const f=await sourceFile(source,lang,id), p=f.analysis.presentation,r=aggregate([f]);assert.deepEqual(p.lineAnnotations.map(x=>x.contentEndIndex),ends);assert.deepEqual(p.lineAnnotations.map(x=>x.endIndex),[null,null,source.length]);assert.equal(r.presentation.get(id),p);assert.equal(r.sources.get(id).source,source);assert.deepEqual(r.functions[0].metrics,score());assert.equal(r.functions[0].byRow.has(1),false);assert.equal(r.functions[0].byRow.has(lang==='rust'?3:2),false);
  assert.equal(source.slice(source.indexOf(lang==='rust'?'r#"':'`'),source.indexOf(lang==='rust'?'"#':'`',source.indexOf(lang==='rust'?'r#"':'`')+1)+(lang==='rust'?2:1)),lang==='rust'?'r#"a\r\nb\u2028c\nd"#':'`a\r${g()}\u2028b`');
 }
});
test('R16-02 CRLF interior and emoji preserve source coordinates',async()=>{
 const source='fn f(){\r\n // 😀 note\r\n a();\r\n}', f=await sourceFile(source,'rust','C:/f.rs'), p=f.analysis.presentation, comment=p.comments[0], r=aggregate([f]);assert.equal(r.files[0].analyzed,true);assert.equal(source[comment.endIndex-1],'\r');assert.equal(source[comment.endIndex],'\n');assert.equal(comment.endPosition.row,1);assert.equal(comment.endPosition.column,source.slice(source.indexOf('//'),comment.endIndex).length+1);assert.equal(r.functions[0].byRow.has(3),false);
 for(const mutate of [x=>delete x.analysis.presentation.lineAnnotations[1].contentEndIndex,x=>x.analysis.presentation.lineAnnotations[1].contentEndIndex--]) {const bad=await sourceFile(source,'rust','C:/bad.rs');mutate(bad);assert.equal(aggregate([bad]).files[0].analyzed,false);}
 const emoji=await sourceFile('function f(){\n "😀"; work();\n}');const call=all(emoji.analysis.tree).find(n=>n.type==='call_expression');assert.equal(call.startPosition.column,7);assert.equal(aggregate([emoji]).files[0].analyzed,true);
});
test('R16-R1 rejected presentation retains only jointly plausible diagnostic coordinates',async()=>{
 const source='function f(){\n let x = = 1;\n}';
 for(const duplicate of [false,true]) {
  const f=await sourceFile(source), original=f.analysis.diagnostics[0];delete f.analysis.presentation.lineAnnotations[0].contentEndIndex;if(duplicate) f.diagnostics.push(structuredClone(original));
  const r=aggregate([f]);assert.equal(r.files[0].analyzed,false);assert.equal(r.diagnostics.filter(d=>d.category==='parse').length,1);assert.deepEqual(r.diagnostics.find(d=>d.category==='parse').range,original.range);assert.equal(r.diagnostics.filter(d=>d.category==='internal').length,1);
 }
 const bad=await sourceFile(source);delete bad.analysis.presentation.lineAnnotations[0].contentEndIndex;const d=bad.analysis.diagnostics[0];d.range.startPosition={row:0,column:d.range.startIndex};d.range.endPosition={row:0,column:d.range.endIndex};const rejected=aggregate([bad]);assert.deepEqual(rejected.diagnostics.map(x=>x.category),['internal']);
 bad.diagnostics.push(structuredClone(d));assert.deepEqual(aggregate([bad]).diagnostics.map(x=>x.category),['internal']);
 const second=await sourceFile('\n\nfunction f(){let x = = 1;}');delete second.analysis.presentation.lineAnnotations[0].contentEndIndex;const q=second.analysis.diagnostics[0];q.range.startPosition={row:0,column:q.range.startIndex};q.range.endPosition={row:0,column:q.range.endIndex};assert.deepEqual(aggregate([second]).diagnostics.map(x=>x.category),['internal']);
 const optional=await sourceFile('\r\rfunction f(){let x = = 1;}');delete optional.analysis.presentation.lineAnnotations[0].contentEndIndex;const o=optional.analysis.diagnostics[0];o.range={startIndex:2,endIndex:3,startPosition:{row:1,column:0},endPosition:{row:2,column:1}};assert.deepEqual(aggregate([optional]).diagnostics.map(x=>x.category),['internal']);
});
test('R16-R1 mandatory second LF cannot remain inside declared row',async()=>{
 const f=await sourceFile('\n\nfunction f(){let x = = 1;}');delete f.analysis.presentation.lineAnnotations[0].contentEndIndex;const d=f.analysis.diagnostics[0];d.range.startPosition={row:0,column:d.range.startIndex};d.range.endPosition={row:0,column:d.range.endIndex};assert.deepEqual(aggregate([f]).diagnostics.map(x=>x.category),['internal']);
});
test('R16-R1 same line-start cannot denote two rows with optional CR',async()=>{
 const f=await sourceFile('\r\rfunction f(){let x = = 1;}');delete f.analysis.presentation.lineAnnotations[0].contentEndIndex;f.analysis.diagnostics[0].range={startIndex:2,endIndex:3,startPosition:{row:1,column:0},endPosition:{row:2,column:1}};assert.deepEqual(aggregate([f]).diagnostics.map(x=>x.category),['internal']);
});
test('R16-R1 optional CR boundaries cannot cross the first position',async()=>{
 const f=await sourceFile('function f(){\r\r let x = = 1;\r}');delete f.analysis.presentation.lineAnnotations[0].contentEndIndex;const d=f.analysis.diagnostics[0];d.range={startIndex:22,endIndex:23,startPosition:{row:0,column:22},endPosition:{row:2,column:8}};assert.deepEqual(aggregate([f]).diagnostics.map(x=>x.category),['internal']);
 d.range={startIndex:22,endIndex:23,startPosition:{row:2,column:7},endPosition:{row:2,column:8}};const valid=aggregate([f]);assert.equal(valid.diagnostics.filter(x=>x.category==='parse').length,1);
 const across=await sourceFile('\r\rfunction f(){let x = = 1;}');delete across.analysis.presentation.lineAnnotations[0].contentEndIndex;across.analysis.diagnostics[0].range={startIndex:0,endIndex:2,startPosition:{row:0,column:0},endPosition:{row:2,column:0}};assert.equal(aggregate([across]).diagnostics.filter(x=>x.category==='parse').length,1);
});

const range={startIndex:0,endIndex:1,startPosition:{row:0,column:0},endPosition:{row:0,column:1}};
function diagnosticInput(fileId) {
 const id=JSON.stringify([fileId,0]),root={type:'function_declaration',field:null,isNamed:true,...range,children:[],score:{cognitive:1}};
 const valid={code:'KNOWN',category:'parse',message:'known',fileId,range,owner:id,affectedMetrics:[],affectsFunctionDiscovery:false};
 return {fileId,source:{fileId,source:'f'},diagnostics:[],analysis:{tree:root,functions:[{id,name:'f',root}],ownerByNode:new Map([[root,id]]),halsteadOccurrences:[],treeFacts:noTreeFacts(id),cognitiveIncrements:[{node:root,structural:1,nesting:0,inNestedFunction:false}],diagnostics:[valid],presentation:{comments:[],unsafeCommentRanges:[],lineAnnotations:[{row:0,contentEndIndex:1,endIndex:1}]}}};
}
for(const category of ['parse','unsupported']) for(const producer of ['analysis','file']) test(`R09 diagnostic ${category} ${producer} requires source range`,()=>{
 for(const [suppliedRange,validRange] of [[null,false],[range,true],[{...range,endIndex:2},false]]) {
  const bad=diagnosticInput('C:/bad.js'),good=diagnosticInput('C:/good.js');good.analysis.diagnostics=[];
  const existing=bad.analysis.diagnostics[0], d={...existing,code:'TEST',category,range:suppliedRange,affectedMetrics:['cognitive']};
  (producer==='file'?bad:bad.analysis).diagnostics.push(d);
  const r=aggregate([bad,good]);
  assert.equal(r.files[0].analyzed,validRange);assert.equal(r.files[0].functionDiscoveryComplete,validRange);
  assert.equal(r.files[1].analyzed,true);assert.equal(r.files[1].functionDiscoveryComplete,true);
  assert.deepEqual(r.functions.map(f=>f.fileId),validRange?[bad.fileId,good.fileId]:[good.fileId]);
  assert.deepEqual(r.functions.at(-1).metrics,{cognitive:1});
  assert.deepEqual(r.diagnostics.find(x=>x.code==='KNOWN'),existing);
  assert.equal(r.diagnostics.some(x=>x.code==='TEST'),validRange);
  assert.equal(r.diagnostics.some(x=>x.code==='invalid-analysis-contract'),!validRange);
  if(validRange) assert.deepEqual(r.functions[0].metrics,{cognitive:0});
 }
});
test('R09 unsupported extension retains input diagnostic without source range',()=>{
 const dir=mkdtempSync(path.join(tmpdir(),'metrics09-unsupported-'));
 try {const file=path.join(dir,'input.xyz');writeFileSync(file,'data');const cli=fileURLToPath(new URL('../scripts/measure.mjs',import.meta.url));const r=spawnSync(process.execPath,[cli,'--path',file],{encoding:'utf8'});assert.equal(r.status,1);assert.match(r.stderr,/unsupported-language/);const report=JSON.parse(r.stdout);assert.deepEqual(report.diagnostics.map(d=>[d.code,d.name,d.location]),[['unsupported-language',null,path.relative(process.cwd(),file).replaceAll('\\','/')]]);assert.equal(report.diagnostics[0].end_line,null);assert.equal(report.files[0].analyzed,false);assert.equal(report.summary.function_discovery_complete,false)} finally {rmSync(dir,{recursive:true,force:true})}
});
test('R09 malformed global diagnostics preserve valid global and independent file',()=>{
 const valid={code:'GLOBAL',category:'input',message:'global',fileId:null,range:null,owner:null,affectedMetrics:[],affectsFunctionDiscovery:false};
 const invalid=[null,{...valid,fileId:'x'},{...valid,owner:'x'},{...valid,range},{...valid,category:'parse'},{...valid,affectedMetrics:['unknown']}];
 for(const bad of invalid){const good=diagnosticInput('C:/good.js');good.analysis.diagnostics=[];const r=aggregate([good],[valid,bad]);assert.deepEqual(r.files,[{fileId:good.fileId,analyzed:true,functionDiscoveryComplete:true}]);assert.deepEqual(r.functions[0].metrics,{cognitive:1});assert.deepEqual(r.diagnostics[0],valid);assert.deepEqual(r.diagnostics[1],{code:'invalid-analysis-contract',category:'internal',message:'Invalid global diagnostic',fileId:null,range:null,owner:null,affectedMetrics:[],affectsFunctionDiscovery:true});assert.equal(r.functionDiscoveryComplete,false);assert.equal(r.hasErrors,true)}
 const good=diagnosticInput('C:/good.js');good.analysis.diagnostics=[];
 const wrongContainer=aggregate([good],valid);
 assert.deepEqual(wrongContainer.functions[0].metrics,{cognitive:1});
 assert.deepEqual(wrongContainer.diagnostics,[{code:'invalid-analysis-contract',category:'internal',message:'Invalid global diagnostic',fileId:null,range:null,owner:null,affectedMetrics:[],affectsFunctionDiscovery:true}]);
 assert.equal(wrongContainer.functionDiscoveryComplete,false);
});
test('presentation content cannot end between CR and LF', async () => {
  const source = 'function f(){}\r\nlet a;';
  assert.equal(aggregate([await sourceFile(source)]).files[0].analyzed, true);
  const f = await sourceFile(source), first = f.analysis.presentation.lineAnnotations[0];
  assert.equal(first.contentEndIndex, 14);
  first.contentEndIndex = 15; first.endIndex = null;
  assert.equal(aggregate([f]).files[0].analyzed, false);
});

test('presentation content of one row cannot hold an LF', () => {
  const fileId = 'C:/f.js', id = JSON.stringify([fileId, 0]), position = column => ({row: 0, column});
  const root = {type: 'function_declaration', field: null, isNamed: true, startIndex: 0, endIndex: 1, startPosition: position(0), endPosition: position(1), children: [], score: {cognitive: 1}};
  const input = lineAnnotations => ({fileId, source: {fileId, source: 'f\n\n'}, diagnostics: [], analysis: {tree: root, functions: [{id, name: 'f', root}], ownerByNode: new Map([[root, id]]), halsteadOccurrences: [], treeFacts: noTreeFacts(id), cognitiveIncrements: [{node: root, structural: 1, nesting: 0, inNestedFunction: false}], diagnostics: [], presentation: {comments: [], unsafeCommentRanges: [], lineAnnotations}}});
  assert.equal(aggregate([input([{row: 0, contentEndIndex: 1, endIndex: 1}, {row: 1, contentEndIndex: 2, endIndex: null}, {row: 2, contentEndIndex: 3, endIndex: 3}])]).files[0].analyzed, true);
  assert.equal(aggregate([input([{row: 0, contentEndIndex: 2, endIndex: null}, {row: 1, contentEndIndex: 3, endIndex: 3}])]).files[0].analyzed, false);
});

test('a diagnostic row cannot start between CR and LF', async () => {
  const source = 'function f(){\r\nlet x = = 1;}';
  const f = await sourceFile(source);
  delete f.analysis.presentation.lineAnnotations[0].contentEndIndex;
  f.analysis.diagnostics[0].range = {startIndex: 14, endIndex: 14, startPosition: {row: 1, column: 0}, endPosition: {row: 1, column: 0}};
  assert.deepEqual(aggregate([f]).diagnostics.map(d => d.category), ['internal']);
  const g = await sourceFile(source);
  delete g.analysis.presentation.lineAnnotations[0].contentEndIndex;
  g.analysis.diagnostics[0].range = {startIndex: 15, endIndex: 16, startPosition: {row: 1, column: 0}, endPosition: {row: 1, column: 1}};
  assert.deepEqual(aggregate([g]).diagnostics.map(d => d.category).sort(), ['internal', 'parse']);
});

test('a diagnostic range cannot end past the source when presentation is rejected', async () => {
  const source = 'function f(){let x = = 1;}';
  const f = await sourceFile(source);
  delete f.analysis.presentation.lineAnnotations[0].contentEndIndex;
  const end = source.length + 5;
  f.analysis.diagnostics[0].range = {startIndex: 0, endIndex: end, startPosition: {row: 0, column: 0}, endPosition: {row: 0, column: end}};
  assert.deepEqual(aggregate([f]).diagnostics.map(d => d.category), ['internal']);
});

test('only input, internal and unsupported-language without source may lack a range', async () => {
  const unlocated = {code: 'unsupported-language', category: 'unsupported', message: 'Unsupported language', range: null, owner: null, affectedMetrics: [], affectsFunctionDiscovery: true};
  const f = await sourceFile('function f(){}');
  f.diagnostics.push({...unlocated, fileId: f.fileId});
  assert.equal(aggregate([f]).diagnostics.filter(d => d.code === 'unsupported-language').length, 0);
  const g = {fileId: 'C:/g.xyz', source: null, analysis: null, diagnostics: [{...unlocated, fileId: 'C:/g.xyz'}]};
  assert.equal(aggregate([g]).diagnostics.filter(d => d.code === 'unsupported-language').length, 1);
});

test('a diagnostic with an unknown category is rejected', async () => {
  const f = await sourceFile('function f(){let x = = 1;}');
  f.analysis.diagnostics[0].category = 'style';
  const r = aggregate([f]);
  assert.equal(r.files[0].analyzed, false);
  assert.equal(r.diagnostics.some(d => d.category === 'style'), false);
});
