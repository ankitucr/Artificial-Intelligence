'use strict';
const fs=require('fs-extra');
const path=require('path');
const DIR=path.join(process.env.PIKA_DATA_DIR||path.join(__dirname,'../data'),'generated_skills');
// Only these reviewed templates may become executable modules. Repo contents remain data.
const TEMPLATES={
 research_ast_analysis:[
  "'use strict';",
  "const acorn=require('acorn');",
  "function run(input={}){",
  " const source=String(input.source||'');",
  " if(!source)return{success:false,error:'input.source is required'};",
  " try{",
  "  const sourceType=String(input.file||'').toLowerCase().endsWith('.mjs')?'module':'unambiguous';",
  "  const ast=acorn.parse(source,{ecmaVersion:'latest',sourceType,allowHashBang:true});",
  "  const functions=[];",
  "  function walk(n){if(!n||typeof n!=='object')return;if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(n.type))functions.push({name:n.id?.name||'anonymous',kind:n.type,async:!!n.async,start:n.start,end:n.end});for(const[k,v]of Object.entries(n)){if(k==='start'||k==='end'||k==='loc')continue;if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==='object')walk(v);}}",
  "  walk(ast);return{success:true,result:{statements:ast.body.length,functionCount:functions.length,functions:functions.slice(0,200)}};",
  " }catch(e){return{success:false,error:e.message};}",
  "}",
  "module.exports={id:'research_ast_analysis',name:'AST Analysis',run};"
 ].join('\n'),
 research_validation:[
  "'use strict';",
  "const acorn=require('acorn');",
  "function run(input={}){",
  " const source=String(input.source||'');if(!source)return{success:false,error:'input.source is required'};",
  " const language=String(input.language||'javascript').toLowerCase();if(!['javascript','js','mjs','cjs'].includes(language))return{success:false,error:'Current generated validator supports JavaScript only'};",
  " const sourceType=String(input.file||'').toLowerCase().endsWith('.mjs')?'module':'unambiguous';",
  " try{acorn.parse(source,{ecmaVersion:'latest',sourceType,allowHashBang:true});return{success:true,result:{valid:true,language:'javascript',characters:source.length}};}",
  " catch(e){return{success:true,result:{valid:false,line:e.loc?.line||null,column:e.loc?.column||null,error:e.message}};}",
  "}",
  "module.exports={id:'research_validation',name:'Syntax Validation',run};"
 ].join('\n'),
 research_code_evolution:[
  "'use strict';",
  "const crypto=require('crypto'),acorn=require('acorn');",
  "function hash(s){return crypto.createHash('sha256').update(s).digest('hex');}",
  "function run(input={}){",
  " const before=String(input.before||''),after=String(input.after||'');if(!before||!after)return{success:false,error:'input.before and input.after are required'};",
  " const sourceType=String(input.file||'').toLowerCase().endsWith('.mjs')?'module':'unambiguous';let valid=true,error=null;try{acorn.parse(after,{ecmaVersion:'latest',sourceType});}catch(e){valid=false;error=e.message;}",
  " const a=before.split(/\\r?\\n/),b=after.split(/\\r?\\n/);let common=0;const set=new Set(a);for(const line of b)if(set.has(line))common++;",
  " return{success:true,result:{candidateSyntaxValid:valid,syntaxError:error,beforeHash:hash(before),afterHash:hash(after),beforeLines:a.length,afterLines:b.length,estimatedAdded:Math.max(0,b.length-common),estimatedRemoved:Math.max(0,a.length-common),sourceMutationApplied:false}};",
  "}",
  "module.exports={id:'research_code_evolution',name:'Code Evolution Review',run};"
 ].join('\n'),
 research_continual_learning:[
  "'use strict';",
  "const STOP=new Set('the and for with from this that have into your their then when what where which a an is are was were to of in on by or be as at it'.split(' '));",
  "function run(input={}){",
  " const rows=Array.isArray(input.records)?input.records:[],counts={},unique=new Map();",
  " for(const row of rows){const text=String(typeof row==='string'?row:row?.text||row?.prompt||'').toLowerCase();if(!text)continue;unique.set(text,row);for(const word of text.replace(/[^\\p{L}\\p{N}_]+/gu,' ').split(/\\s+/)){if(word.length>2&&!STOP.has(word))counts[word]=(counts[word]||0)+1;}}",
  " const concepts=Object.entries(counts).sort((a,b)=>b[1]-a[1]).slice(0,50).map(([term,count])=>({term,count}));",
  " return{success:true,result:{records:rows.length,uniqueExamples:unique.size,concepts,updatesApplied:false}};",
  "}",
  "module.exports={id:'research_continual_learning',name:'Continual Learning Analysis',run};"
 ].join('\n'),
 research_repository_research:[
  "'use strict';",
  "function run(input={}){",
  " const sources=Array.isArray(input.sources)?input.sources:[],query=String(input.query||'').toLowerCase(),tags=Array.isArray(input.tags)?input.tags.map(x=>String(x).toLowerCase()):[];",
  " const selected=sources.filter(s=>!query||((s.repo+' '+s.file+' '+s.url).toLowerCase().includes(query))||tags.some(t=>(s.tags||[]).includes(t))).slice(0,100);",
  " return{success:true,result:{indexedSources:sources.length,matched:selected.length,sources:selected}};",
  "}",
  "module.exports={id:'research_repository_research',name:'Repository Research',run};"
 ].join('\n'),
 research_performance:[
  "'use strict';",
  "const acorn=require('acorn');",
  "function run(input={}){",
  " const source=String(input.source||'');if(!source)return{success:false,error:'input.source is required'};let ast;",
  " const sourceType=String(input.file||'').toLowerCase().endsWith('.mjs')?'module':'unambiguous';",
  " try{ast=acorn.parse(source,{ecmaVersion:'latest',sourceType});}catch(e){return{success:false,error:'Cannot inspect invalid JavaScript: '+e.message};}",
  " const metrics={functions:0,loops:0,awaits:0,synchronousFileCalls:0,nestedFunctionDepth:0};",
  " function walk(n,depth=0){if(!n||typeof n!=='object')return;let next=depth;if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(n.type)){metrics.functions++;next=depth+1;metrics.nestedFunctionDepth=Math.max(metrics.nestedFunctionDepth,next);}if(['ForStatement','ForInStatement','ForOfStatement','WhileStatement','DoWhileStatement'].includes(n.type))metrics.loops++;if(n.type==='AwaitExpression')metrics.awaits++;if(n.type==='CallExpression'&&n.callee?.object?.name==='fs'&&/readFileSync|readdirSync|statSync/.test(n.callee.property?.name||''))metrics.synchronousFileCalls++;for(const[k,v]of Object.entries(n)){if(k==='start'||k==='end'||k==='loc')continue;if(Array.isArray(v))v.forEach(x=>walk(x,next));else if(v&&typeof v==='object')walk(v,next);}}",
  " walk(ast);return{success:true,result:metrics};",
  "}",
  "module.exports={id:'research_performance',name:'Static Performance Review',run};"
 ].join('\n'),
 research_python_structure:[
  "'use strict';",
  "function run(input={}){",
  " const source=String(input.source||'');if(!source)return{success:false,error:'input.source is required'};",
  " const lines=source.split(/\\r?\\n/),functions=[],classes=[],imports=[];",
  " function indent(line){return(line.match(/^\\s*/)||[''])[0].replace(/\\t/g,'    ').length;}",
  " for(let i=0;i<lines.length;i++){",
  "  const line=lines[i],trim=line.trim();if(!trim||trim.startsWith('#'))continue;",
  "  let m=trim.match(/^(?:from\\s+([.\\w]+)\\s+import|import\\s+([.\\w]+))/);if(m)imports.push({module:m[1]||m[2],line:i+1});",
  "  const fn=line.match(/^(\\s*)(async\\s+def|def)\\s+([A-Za-z_]\\w*)\\b/),cl=line.match(/^(\\s*)class\\s+([A-Za-z_]\\w*)\\b/);if(!fn&&!cl)continue;",
  "  const level=indent(line);let endLine=lines.length;for(let j=i+1;j<lines.length;j++){if(!lines[j].trim()||lines[j].trim().startsWith('#'))continue;if(indent(lines[j])<=level){endLine=j;break;}}",
  "  if(fn)functions.push({name:fn[3],kind:fn[2].trim()==='async def'?'async-function':'function',async:fn[2].trim()==='async def',line:i+1,endLine});",
  "  if(cl)classes.push({name:cl[2],line:i+1,endLine});",
  " }",
  " return{success:true,result:{language:'python',parser:'indentation-structure-v1',lines:lines.length,functionCount:functions.length,classCount:classes.length,importCount:imports.length,functions:functions.slice(0,200),classes:classes.slice(0,100),imports:imports.slice(0,100)}};",
  "}",
  "module.exports={id:'research_python_structure',name:'Python Structure Analysis',run};"
 ].join('\n')

};
const DATA=process.env.PIKA_DATA_DIR||path.join(__dirname,'../data');
const BASE_SKILLS=[
 ['research_ast_analysis','AST Analysis','Extract JavaScript functions and syntax-tree structure.'],
 ['research_validation','Syntax Validation','Validate JavaScript syntax and report parse errors.'],
 ['research_code_evolution','Code Evolution Review','Compare source revisions and estimate safe change size.'],
 ['research_continual_learning','Continual Learning Analysis','Extract recurring concepts from local learning records.'],
 ['research_repository_research','Repository Research','Search indexed public repository source references.'],
 ['research_performance','Static Performance Review','Inspect JavaScript loops, awaits and synchronous file calls.'],
 ['research_python_structure','Python Structure Analysis','Extract Python functions, classes and imports without executing source.']
];
function ensureBaseSkills(registry){
 const map=new Map((registry.skills||[]).map(skill=>[skill.id,skill]));
 for(const [id,name,capability] of BASE_SKILLS){
  if(!map.has(id))map.set(id,{id,name,capability,uses:0,examples:[],created_by:'pika-reviewed-template'});
 }
 registry.skills=[...map.values()];
 registry.version=registry.version||1;
 registry.sources=Array.isArray(registry.sources)?registry.sources:[];
 return registry;
}
async function compileSkillModules(registry){
 registry=ensureBaseSkills(registry);
 await fs.ensureDir(DIR);
 const generated=[];
 for(const [id,source]of Object.entries(TEMPLATES)){
  const target=path.join(DIR,id+'.js'),temp=target+'.tmp';
  await fs.writeFile(temp,source,'utf8');
  await fs.rename(temp,target);
  generated.push({id,file:target,template_version:1});
 }
 const manifestModules=[...generated];
 for(const skill of registry.skills.filter(item=>item.created_by==='pika-autonomous-skill-synthesizer'||item.created_by==='pika-skill-composer')){
  const file=path.join(DIR,skill.id+'.js');
  if(await fs.pathExists(file)&&!manifestModules.some(item=>item.id===skill.id))manifestModules.push({id:skill.id,file,template_version:skill.version||1,created_by:skill.created_by});
 }
 const manifest={version:1,updated_at:new Date().toISOString(),modules:manifestModules};
 await fs.writeJson(path.join(DIR,'manifest.json'),manifest,{spaces:2});
 await fs.writeJson(path.join(DATA,'skills_registry.json'),registry,{spaces:2});
 return{count:generated.length,total_count:manifestModules.length,modules:manifestModules,base_modules:generated.length,synthesized_modules:manifestModules.length-generated.length,skills:registry.skills.length};
}
module.exports={compileSkillModules,TEMPLATES,BASE_SKILLS,ensureBaseSkills};
