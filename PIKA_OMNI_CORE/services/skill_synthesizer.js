'use strict';
// Model-free skill synthesis. Repository source is evidence only; executable code comes
// exclusively from the reviewed recipe catalogue below and is tested before registration.
const fs=require('fs-extra');
const path=require('path');
const crypto=require('crypto');
const DATA=process.env.PIKA_DATA_DIR||path.join(__dirname,'../data');
const GENERATED=path.join(DATA,'generated_skills');
const USAGE=path.join(DATA,'skill_usage.jsonl');
const RECIPE_VERSION=4;
const TERM={
 RESET:'\x1b[0m',GREEN:'\x1b[38;5;82m',CYAN:'\x1b[38;5;51m',
 RED:'\x1b[38;5;196m',YELLOW:'\x1b[38;5;226m'
};
function synthLog(kind,message){
 const color=kind==='REJECTED'||kind==='ERROR'||kind==='FAILED'?TERM.RED:kind==='UPDATED'?TERM.CYAN:kind==='INVALID'?TERM.YELLOW:TERM.GREEN;
 const line='[PIKA LEARN][SKILL-SYNTH]['+kind+'] '+message;
 console.log(process.env.NO_COLOR!==undefined?line:color+line+TERM.RESET);
 fs.ensureDir(DATA).then(()=>fs.appendFile(path.join(DATA,'repo_learning.log'),line+'\n')).catch(()=>{});
}
const RECIPES={
 research_python_api_surface:{
  name:'Python API Surface Mapper',
  capability:'Map Python public functions, classes and imported modules from studied source.',
  matches:f=>/\.py$/i.test(f.file)&&((f.functions||[]).length+(f.classes||[]).length>=2),
  source:`'use strict';
function run(input={}) {
 const source=String(input.source||'');
 if(!source) return {success:false,error:'input.source is required'};
 const lines=source.split(/\\r?\\n/), symbols=[], imports=[];
 for(let i=0;i<lines.length;i++){
  const line=lines[i], t=line.trim();
  const im=t.match(/^(?:from\\s+([.\\w]+)\\s+import|import\\s+([.\\w]+))/);
  if(im) imports.push({module:im[1]||im[2],line:i+1});
  const m=line.match(/^\\s*(?:async\\s+)?def\\s+([A-Za-z_]\\w*)|^\\s*class\\s+([A-Za-z_]\\w*)/);
  if(m) symbols.push({name:m[1]||m[2],kind:m[2]?'class':'function',line:i+1,public:!String(m[1]||m[2]).startsWith('_')});
 }
 return {success:true,result:{language:'python',symbolCount:symbols.length,publicSymbols:symbols.filter(x=>x.public).length,importCount:imports.length,symbols,imports}};
}
module.exports={run};`
 },
 research_js_async_flow:{
  name:'JavaScript Async Flow Mapper',
  capability:'Map async functions, await sites and promise-related control flow.',
  matches:f=>{
   if(!/\.(js|cjs|mjs)$/i.test(String(f.file||'')))return false;
   const source=String(f._source||'');if(!source)return false;
   try{
    const ast=require('acorn').parse(source,{ecmaVersion:'latest',sourceType:/\.mjs$/i.test(f.file)?'module':'unambiguous',allowHashBang:true});
    let found=false;
    (function walk(node){if(!node||typeof node!=='object'||found)return;if(node.type==='AwaitExpression'||(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(node.type)&&node.async)){found=true;return;}for(const [key,value] of Object.entries(node)){if(['start','end','loc'].includes(key))continue;if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')walk(value);}})(ast);
    return found;
   }catch(_){return false;}
  },
  source:`'use strict';
const acorn=require('acorn');
function run(input={}) {
 const source=String(input.source||'');
 if(!source) return {success:false,error:'input.source is required'};
 const sourceType=/\.mjs$/i.test(String(input.file||''))?'module':'unambiguous';
 let ast; try { ast=acorn.parse(source,{ecmaVersion:'latest',sourceType,allowHashBang:true}); }
 catch(e) { return {success:false,error:e.message}; }
 const functions=[], awaits=[];
 function walk(n,parent=null) {
  if(!n||typeof n!=='object') return;
  if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(n.type) && n.async)
   functions.push({name:n.id?.name||'anonymous',start:n.start,end:n.end});
  if(n.type==='AwaitExpression') awaits.push({start:n.start,end:n.end});
  for(const [k,v] of Object.entries(n)){ if(['start','end','loc'].includes(k)) continue; if(Array.isArray(v)) v.forEach(x=>walk(x,n)); else if(v&&typeof v==='object') walk(v,n); }
 }
 walk(ast);
 return {success:true,result:{asyncFunctionCount:functions.length,awaitCount:awaits.length,asyncFunctions:functions,awaitSites:awaits}};
}
module.exports={run};`
 },
 research_test_surface:{
  name:'Test Surface Mapper',
  capability:'Identify test cases, assertions and test-framework signals without running repository tests.',
   matches:f=>/(test|spec)/i.test(f.file)&&/(assert|expect|describe|\bit\s*\(|\btest\s*\()/i.test(f._source||''),
  source:`'use strict';
function run(input={}) {
 const source=String(input.source||'');
 if(!source) return {success:false,error:'input.source is required'};
 const lines=source.split(/\\r?\\n/), count=(re)=>[...source.matchAll(re)].length;
 const tests=count(/\\b(?:test|it)\\s*\\(/g)+count(/\\bdef\\s+test_[A-Za-z0-9_]+/g);
 const suites=count(/\\bdescribe\\s*\\(/g)+count(/\\bclass\\s+Test[A-Za-z0-9_]*/g);
 const assertions=count(/\\b(?:assert[A-Za-z_]*|expect)\\s*\\(/g);
 return {success:true,result:{lineCount:lines.length,testCaseSignals:tests,suiteSignals:suites,assertionSignals:assertions,frameworks:[...( /\\bpytest\\b|\\bdef\\s+test_/.test(source)?['pytest']:[]),...(/\\bdescribe\\s*\\(|\\bit\\s*\\(/.test(source)?['jest-or-mocha']:[]),...(/\\bnode:test\\b/.test(source)?['node:test']:[])]}};
}
module.exports={run};`
 },

 research_api_contract:{
  name:'API Contract Mapper',
  capability:'Extract route methods and literal route paths from common JavaScript and Python web frameworks.',
  matches:f=>/\.(js|cjs|mjs|py)$/i.test(f.file)&&/(?:\b(?:app|router|bp|api)\s*\.\s*(?:get|post|put|patch|delete|route)\s*\(|@(?:app|router|bp)\s*\.\s*(?:get|post|put|patch|delete)\s*\()/i.test(f._source||''),
  source:"'use strict';\nfunction run(input={}) {\n const source=String(input.source||'');if(!source)return{success:false,error:'input.source is required'};\n const routes=[],patterns=[\n  {regex:/\\b(?:app|router|bp|api)\\s*\\.\\s*(get|post|put|patch|delete|route)\\s*\\(\\s*(['\"])([^'\"]+)\\2/gi,framework:'javascript-router'},\n  {regex:/@(?:app|router|bp)\\s*\\.\\s*(get|post|put|patch|delete)\\s*\\(\\s*(['\"])([^'\"]+)\\2/gi,framework:'python-decorator'}\n ];\n for(const item of patterns){let match;while((match=item.regex.exec(source)))routes.push({method:match[1].toUpperCase(),path:match[3],framework:item.framework,line:source.slice(0,match.index).split(/\\r?\\n/).length});}\n return{success:true,result:{routeCount:routes.length,routes}};\n}\nmodule.exports={run};"
 },
 research_security_surface:{
  name:'Static Security Surface Scanner',
  capability:'Flag heuristic dynamic execution, shell and deserialization call sites without executing source.',
  matches:f=>/\.(js|cjs|mjs|py)$/i.test(f.file)&&/(?:\beval\s*\(|\bexec\s*\(|child_process|subprocess\s*\.|os\.system\s*\(|shell\s*=\s*true|pickle\.loads\s*\(|yaml\.load\s*\()/i.test(f._source||''),
  source:"'use strict';\nfunction run(input={}) {\n const source=String(input.source||'');if(!source)return{success:false,error:'input.source is required'};\n const rules=[\n  ['dynamic-code-execution',/\\b(?:eval|exec)\\s*\\(/i],\n  ['child-process',/\\b(?:child_process|subprocess)\\b/i],\n  ['shell-execution',/\\b(?:os\\.system|shell\\s*=\\s*true)\\b/i],\n  ['unsafe-deserialization',/\\b(?:pickle\\.loads|yaml\\.load)\\s*\\(/i]\n ];\n const findings=[],lines=source.split(/\\r?\\n/);\n for(let i=0;i<lines.length;i++){\n  const line=lines[i].replace(/\\/\\/.*$|#.*$/,'');\n  for(const [category,regex] of rules)if(regex.test(line))findings.push({category,line:i+1,signal:line.trim().slice(0,180)});\n }\n return{success:true,result:{heuristic:true,securitySignals:findings.length,findings,warning:'Static heuristic only; review context and data flow before deciding severity.'}};\n}\nmodule.exports={run};"
 },
 research_dependency_surface:{
  name:'Dependency and Import Mapper',
  capability:'Map source imports and module dependencies without installing or executing them.',
  matches:f=>/\.(js|cjs|mjs|py)$/i.test(f.file)&&/(?:^\s*import\s|^\s*from\s+[.\w]+\s+import|require\s*\(|import\s*\()/m.test(f._source||''),
  source:"'use strict';\nfunction run(input={}) {\n const source=String(input.source||'');if(!source)return{success:false,error:'input.source is required'};\n const dependencies=[],lines=source.split(/\\r?\\n/);\n for(let i=0;i<lines.length;i++){\n  const line=lines[i],matches=[\n   line.match(/\\bimport\\s+(?:[^'\"]+?\\s+from\\s+)?(['\"])([^'\"]+)\\1/),\n   line.match(/\\brequire\\s*\\(\\s*(['\"])([^'\"]+)\\1\\s*\\)/),\n   line.match(/^\\s*from\\s+([.\\w]+)\\s+import/),\n   line.match(/^\\s*import\\s+([.\\w]+)/)\n  ].filter(Boolean);\n  for(const m of matches){const name=m[2]||m[1];if(name&&!dependencies.some(x=>x.name===name))dependencies.push({name,line:i+1,relative:name.startsWith('.')});}\n }\n return{success:true,result:{dependencyCount:dependencies.length,dependencies}};\n}\nmodule.exports={run};"
 },
 research_config_surface:{
  name:'Configuration Access Mapper',
  capability:'List environment-variable names referenced by source without collecting or printing values.',
  matches:f=>/\.(js|cjs|mjs|py)$/i.test(f.file)&&/(?:process\.env\s*\.|process\.env\s*\[|os\.environ|getenv\s*\()/i.test(f._source||''),
  source:"'use strict';\nfunction run(input={}) {\n const source=String(input.source||'');if(!source)return{success:false,error:'input.source is required'};\n const names=new Set();\n for(const regex of [/\\bprocess\\.env\\.([A-Z][A-Z0-9_]*)/g,/\\bprocess\\.env\\[['\"]([A-Z][A-Z0-9_]*)['\"]\\]/g,/\\bos\\.environ\\[['\"]([A-Z][A-Z0-9_]*)['\"]\\]/g,/\\b(?:os\\.)?getenv\\s*\\(\\s*['\"]([A-Z][A-Z0-9_]*)['\"]/g]){\n  let match;while((match=regex.exec(source)))names.add(match[1]);\n }\n return{success:true,result:{environmentVariableCount:names.size,names:[...names].sort(),valuesCollected:false}};\n}\nmodule.exports={run};"
 },
 research_documentation_surface:{
  name:'Documentation and Model Card Mapper',
  capability:'Extract headings, links, code examples and documentation size from public Markdown without executing examples.',
  matches:f=>/\.md$/i.test(f.file)&&(/^\s{0,3}#{1,6}\s+/m.test(f._source||'')||/readme|model[-_]?card/i.test(f.file)),
  source:"'use strict';\nfunction run(input={}) {\n const source=String(input.source||'');if(!source)return{success:false,error:'input.source is required'};\n const lines=source.split(/\\r?\\n/),headings=[],links=[],fences=[];let opened=null;\n for(let i=0;i<lines.length;i++){\n  const line=lines[i],heading=line.match(/^\\s{0,3}(#{1,6})\\s+(.+?)\\s*#*\\s*$/);\n  if(heading)headings.push({level:heading[1].length,title:heading[2].slice(0,180),line:i+1});\n  for(const match of line.matchAll(/!?\\[([^\\]]{1,100})\\]\\((https?:\\/\\/[^)\\s]+)\\)/g))links.push({label:match[1],url:match[2]});\n  const trimmed=line.trimStart();if(trimmed.startsWith(String.fromCharCode(96).repeat(3))||trimmed.startsWith('~~~')){if(opened===null)opened=i+1;else{fences.push({startLine:opened,endLine:i+1});opened=null;}}\n }\n return{success:true,result:{headingCount:headings.length,headings:headings.slice(0,100),linkCount:links.length,links:links.slice(0,100),codeFenceCount:fences.length,wordCount:(source.match(/\\b[\\w-]+\\b/g)||[]).length}};\n}\nmodule.exports={run};"
 },
 research_manifest_surface:{
  name:'Project and Model Manifest Mapper',
  capability:'Inspect JSON package and model manifests without exposing configuration values.',
  matches:f=>/\.json$/i.test(f.file)&&/(dependencies|architectures|model_type|pipeline_tag|scripts|dataset_info)/i.test(f._source||''),
  source:"'use strict';\nfunction run(input={}) {\n const source=String(input.source||'');if(!source)return{success:false,error:'input.source is required'};\n let data;try{data=JSON.parse(source);}catch(error){return{success:false,error:'Invalid JSON manifest: '+error.message};}\n const root=data&&typeof data==='object'&&!Array.isArray(data)?data:{},sections=[];\n for(const key of ['dependencies','devDependencies','optionalDependencies','peerDependencies','scripts','architectures','model_type','pipeline_tag','datasets']){\n  if(Object.prototype.hasOwnProperty.call(root,key)){const value=root[key];sections.push({name:key,kind:Array.isArray(value)?'array':typeof value,count:value&&typeof value==='object'?Object.keys(value).length:null});}\n }\n return{success:true,result:{validJson:true,topLevelKeys:Object.keys(root).slice(0,100),sectionCount:sections.length,sections,valuesExposed:false}};\n}\nmodule.exports={run};"
 }
};

function safeId(id){return /^[a-z0-9_]{3,80}$/.test(id);}
async function synthesizeSkills(findings,registry){
 await fs.ensureDir(GENERATED);
 registry.skills=Array.isArray(registry.skills)?registry.skills:[];
 const known=new Map(registry.skills.map(skill=>[skill.id,skill]));
 const created=[],updated=[];
 for(const [id,recipe] of Object.entries(RECIPES)){
  const current=known.get(id);
  const modulePath=path.join(GENERATED,id+'.js');
  const moduleExists=await fs.pathExists(modulePath);
  const needsRefresh=!current||Number(current.recipe_version||0)<RECIPE_VERSION||!moduleExists;
  if(!needsRefresh)continue;
  const evidence=(findings||[]).filter(recipe.matches).slice(0,12);
  if(!current&&!evidence.length)continue;
  const fixtureInput=id==='research_python_api_surface'
   ?{file:'fixture.py',source:'import os\ndef load_data():\n    return os.getcwd()\nclass Worker:\n    pass'}
   :id==='research_js_async_flow'
    ?{file:'fixture.mjs',source:'import { promisify } from "node:util";\nawait Promise.resolve();\nexport async function load(){ await Promise.resolve(1); }'}
    :id==='research_documentation_surface'?{file:'README.md',source:['# PIKA Agent','','## Usage','See [guide](https://example.invalid/guide).','','~~~js','run();','~~~'].join('\n')}
    :id==='research_manifest_surface'?{file:'package.json',source:'{"name":"fixture","dependencies":{"acorn":"1"},"scripts":{"test":"node --test"}}'}
     :{file:'fixture.test.js',source:'const test = require("node:test"); test("works",()=>{ assert(true); });'};
  if(id==='research_api_contract')Object.assign(fixtureInput,{file:'routes.js',source:"const router=require('express').Router(); router.get('/health',handler);"});
  if(id==='research_security_surface')Object.assign(fixtureInput,{file:'unsafe.py',source:'import subprocess\nsubprocess.run(command, shell=True)\nvalue = eval(user_input)'});
  if(id==='research_dependency_surface')Object.assign(fixtureInput,{file:'imports.py',source:'import os\nfrom pathlib import Path\nimport requests'});
  if(id==='research_config_surface')Object.assign(fixtureInput,{file:'config.js',source:"const key=process.env.API_KEY; const region=process.env['AWS_REGION'];"});
  const tempPath=path.join(GENERATED,'.'+id+'.selftest.js'),temp=modulePath+'.tmp';
  try{
   if(!safeId(id))throw new Error('unsafe skill id');
   await fs.writeFile(tempPath,recipe.source,'utf8');
   delete require.cache[require.resolve(tempPath)];
   const candidate=require(tempPath);
   const checked=candidate.run(fixtureInput);
   await fs.remove(tempPath);
   if(!checked||checked.success!==true||!checked.result)throw new Error('candidate self-test failed');
   if(id==='research_python_api_surface'&&Number(checked.result.symbolCount)<2)throw new Error('Python API self-test did not discover functions/classes');
   if(id==='research_js_async_flow'&&(Number(checked.result.asyncFunctionCount)<1||Number(checked.result.awaitCount)<2))throw new Error('JavaScript async self-test did not discover module and function awaits');
   if(id==='research_test_surface'&&(Number(checked.result.testCaseSignals)<1||Number(checked.result.assertionSignals)<1))throw new Error('Test surface self-test did not discover tests and assertions');
   if(id==='research_api_contract'&&Number(checked.result.routeCount)<1)throw new Error('API contract self-test did not discover a route');
   if(id==='research_security_surface'&&Number(checked.result.securitySignals)<1)throw new Error('Security self-test did not discover a static risk signal');
   if(id==='research_dependency_surface'&&Number(checked.result.dependencyCount)<2)throw new Error('Dependency self-test did not discover imports');
   if(id==='research_config_surface'&&Number(checked.result.environmentVariableCount)<2)throw new Error('Config self-test did not discover environment names');
   if(id==='research_documentation_surface'&&(Number(checked.result.headingCount)<2||Number(checked.result.codeFenceCount)<1))throw new Error('Documentation self-test did not discover headings and code fences');
   if(id==='research_manifest_surface'&&(checked.result.validJson!==true||Number(checked.result.sectionCount)<2||checked.result.valuesExposed!==false))throw new Error('Manifest self-test did not discover sections safely');
   await fs.writeFile(temp,recipe.source,'utf8');
   if(moduleExists)delete require.cache[require.resolve(modulePath)];
   await fs.rename(temp,modulePath);
   if(!current){
    const entry={id,name:recipe.name,capability:recipe.capability,uses:0,examples:evidence.map(item=>({repo:item.repo,file:item.file,url:item.url,hash:item.hash})),created_by:'pika-autonomous-skill-synthesizer',created_at:new Date().toISOString(),updated_at:new Date().toISOString(),version:1,recipe_version:RECIPE_VERSION,self_test:'passed',last_self_test_at:new Date().toISOString(),recipe_id:id};
    registry.skills.push(entry);known.set(id,entry);created.push(entry);
    synthLog('CREATED',id+' | evidence='+evidence.length+' | self_test=PASS | recipe_version='+RECIPE_VERSION);
   }else{
    current.name=recipe.name;current.capability=recipe.capability;
    current.version=(Number(current.version)||1)+1;current.recipe_version=RECIPE_VERSION;
    current.updated_at=new Date().toISOString();current.self_test='passed';current.last_self_test_at=current.updated_at;
    const examples=Array.isArray(current.examples)?current.examples:[];
    const byHash=new Map(examples.map(item=>[item.hash,item]));
    for(const item of evidence)byHash.set(item.hash,{repo:item.repo,file:item.file,url:item.url,hash:item.hash});
    current.examples=[...byHash.values()].slice(-30);
    updated.push(current);
    synthLog('UPDATED',id+' | version='+current.version+' | recipe_version='+RECIPE_VERSION+' | evidence_added='+evidence.length+' | self_test=PASS');
   }
  }catch(error){
   await fs.remove(tempPathSafe(GENERATED,id));
   await fs.remove(temp).catch(()=>{});
   synthLog('REJECTED',id+' | '+error.message);
  }
 }
 if(created.length||updated.length){
  const manifestPath=path.join(GENERATED,'manifest.json');
  const manifest=await fs.readJson(manifestPath).catch(()=>({version:1,modules:[]}));
  const modules=new Map((manifest.modules||[]).map(item=>[item.id,item]));
  for(const skill of [...created,...updated])modules.set(skill.id,{id:skill.id,file:path.join(GENERATED,skill.id+'.js'),template_version:skill.version||1,recipe_version:RECIPE_VERSION,created_by:skill.created_by});
  manifest.modules=[...modules.values()];manifest.updated_at=new Date().toISOString();
  await fs.writeJson(manifestPath,manifest,{spaces:2});
 }
 return{created,updated};
}
function tempPathSafe(dir,id){return path.join(dir,'.'+id+'.selftest.js');}
async function useSynthesizedSkills(findings,registry){
 const events=[];
 for(const skill of (registry.skills||[]).filter(s=>s.created_by==='pika-autonomous-skill-synthesizer')){
  const recipe=RECIPES[skill.id]; if(!recipe) continue;
  const matches=findings.filter(finding=>String(finding._source||'').trim()&&recipe.matches(finding));
  for(const finding of matches){
   if(!String(finding._source||'').trim())continue;
   try{
    const file=path.join(GENERATED,skill.id+'.js');
    delete require.cache[require.resolve(file)];
    const started=Date.now();
    const result=require(file).run({source:finding._source||'',file:finding.file});
    const event={at:new Date().toISOString(),repo:finding.repo,file:finding.file,skill:skill.id,success:!!result?.success,duration_ms:Date.now()-started,summary:JSON.stringify(result?.result||{}).slice(0,500),error:result?.error||(!result?.success?'Skill returned success=false':null),generated_skill:true,replay:!!finding.maintenance_replay};
    await fs.appendFile(USAGE,JSON.stringify(event)+'\n');events.push(event);
    skill.uses=(Number(skill.uses)||0)+1;skill.last_used_at=event.at;skill.last_result=event.success?'success':'failed';
    synthLog(event.success?'USE-SUCCESS':'FAILED',skill.id+' | '+finding.repo+'/'+finding.file+(event.error?' | error='+event.error:''));
   }catch(error){
    const event={at:new Date().toISOString(),repo:finding.repo,file:finding.file,skill:skill.id,success:false,duration_ms:0,summary:null,error:error.message,generated_skill:true,replay:!!finding.maintenance_replay};
    await fs.appendFile(USAGE,JSON.stringify(event)+'\n');events.push(event);
    skill.uses=(Number(skill.uses)||0)+1;skill.last_used_at=event.at;skill.last_result='failed';
    synthLog('ERROR',skill.id+' | '+finding.repo+'/'+finding.file+' | '+error.message);
   }
  }
 }
 return events;
}
module.exports={synthesizeSkills,useSynthesizedSkills,RECIPES};
