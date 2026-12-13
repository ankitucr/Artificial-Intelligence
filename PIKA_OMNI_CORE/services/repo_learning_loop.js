'use strict';
// Continuous public-repository study loop for Termux. It learns patterns, not untrusted executable code.
const fs=require('fs-extra');
const path=require('path');
const crypto=require('crypto');
const acorn=require('acorn');
const DATA=path.join(__dirname,'../data');
const REGISTRY=path.join(DATA,'skills_registry.json');
const STATE=path.join(DATA,'repo_learning_state.json');
const LOG=path.join(DATA,'repo_learning.jsonl');
const TOPICS=['autonomous code evolution','self improving software','static analysis javascript','repository mining code intelligence','continual learning software agents'];
const DENY=/\.env|secret|token|credential|private|key\.pem|id_rsa/i;
let busy=false;
const headers={'User-Agent':'PIKA-Omni-Core/3.0','Accept':'application/vnd.github+json'};
async function getJson(url){
  const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),10000);
  try{const r=await fetch(url,{headers,signal:controller.signal});if(!r.ok)throw new Error('GitHub HTTP '+r.status);return await r.json();}
  finally{clearTimeout(timer);}
}
async function getText(url){
  const controller=new AbortController(); const timer=setTimeout(()=>controller.abort(),10000);
  try{const r=await fetch(url,{headers:{'User-Agent':'PIKA-Omni-Core/3.0'},signal:controller.signal});if(!r.ok)throw new Error('HTTP '+r.status);return (await r.text()).slice(0,180000);}
  finally{clearTimeout(timer);}
}
function classify(name,source){
 const s=(name+' '+source.slice(0,12000)).toLowerCase();
 const tags=[];
 if(/evolv|mutat|self.?improv|patch/.test(s))tags.push('code-evolution');
 if(/learn|train|feedback|continual|dataset/.test(s))tags.push('continual-learning');
 if(/ast|parser|acorn|babel|syntax/.test(s))tags.push('ast-analysis');
 if(/test|assert|coverage|regression/.test(s))tags.push('validation');
 if(/search|crawl|github|repository|index/.test(s))tags.push('repository-research');
 if(/cache|queue|worker|async|stream/.test(s))tags.push('performance');
 return [...new Set(tags)];
}
function inspectSource(file,source){
 let ast;try{ast=acorn.parse(source,{ecmaVersion:'latest',sourceType:'unambiguous',allowHashBang:true});}catch(e){return {file,parseable:false,error:e.message,tags:classify(file,source)};}
 const functions=[];
 function walk(node){
  if(!node||typeof node!=='object')return;
  if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(node.type)){
   const name=node.id?.name||'anonymous';
   functions.push({name,kind:node.type,async:!!node.async,start:node.start,end:node.end,lines:source.slice(0,node.start).split('\n').length});
  }
  for(const [k,v] of Object.entries(node)){if(k==='start'||k==='end'||k==='loc')continue;if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==='object')walk(v);}
 }
 walk(ast);
 return {file,parseable:true,functions:functions.slice(0,120),tags:classify(file,source),hash:crypto.createHash('sha256').update(source).digest('hex')};
}
async function readRegistry(){return await fs.readJson(REGISTRY).catch(()=>({version:1,skills:[],sources:[]}));}
async function studyRepository(repo){
 const full=repo.full_name;
 const tree=await getJson('https://api.github.com/repos/'+full+'/git/trees/'+encodeURIComponent(repo.default_branch)+'?recursive=1');
 const candidates=(tree.tree||[]).filter(x=>x.type==='blob'&&/\.(js|cjs|mjs|py|ts)$/.test(x.path)&&/(evol|learn|mutat|skill|agent|patch|test|ast|parser|memory)/i.test(x.path)&&!DENY.test(x.path)).slice(0,12);
 const findings=[];
 for(const file of candidates){
  try{
   const raw=await getText('https://raw.githubusercontent.com/'+full+'/'+repo.default_branch+'/'+file.path);
   const inspected=file.path.endsWith('.js')||file.path.endsWith('.cjs')||file.path.endsWith('.mjs')?inspectSource(file.path,raw):{file:file.path,parseable:null,functions:[],tags:classify(file.path,raw),hash:crypto.createHash('sha256').update(raw).digest('hex')};
   findings.push({repo:full,url:'https://github.com/'+full+'/blob/'+repo.default_branch+'/'+file.path,...inspected,summary:'Source structure and engineering patterns indexed; third-party code is not executed or copied.'});
  }catch(e){findings.push({repo:full,file:file.path,error:e.message});}
 }
 return findings;
}
function compileSkills(findings,registry){
 const map=new Map(registry.skills.map(s=>[s.id,s]));
 for(const f of findings){
  if(!f.tags||!f.tags.length)continue;
  for(const tag of f.tags){
   const id='research_'+tag.replace(/[^a-z0-9]+/g,'_');
   const old=map.get(id)||{id,name:tag.replace(/-/g,' '),uses:0,examples:[]};
   old.uses++;old.updated_at=new Date().toISOString();
   old.examples=[...old.examples.filter(x=>x.hash!==f.hash),{repo:f.repo,file:f.file,url:f.url,hash:f.hash,functions:(f.functions||[]).slice(0,15).map(x=>x.name)}].slice(-20);
   old.capability=tag==='ast-analysis'?'Parse JavaScript and index function structure':tag==='validation'?'Identify test and regression-validation patterns':tag==='code-evolution'?'Study versioned patch and rollback architectures':tag==='continual-learning'?'Study feedback, dataset and incremental-learning patterns':tag==='performance'?'Study caching, queues and non-blocking execution':'Discover and index public source repositories';
   map.set(id,old);
  }
 }
 registry.skills=[...map.values()];registry.sources=[...(registry.sources||[]),...findings.filter(f=>f.url).map(f=>({repo:f.repo,file:f.file,url:f.url,hash:f.hash,studied_at:new Date().toISOString()}))].slice(-500);
 return registry;
}
async function runLearningCycle(){
 if(busy)return {skipped:true,reason:'cycle_busy'};busy=true;
 const report={started_at:new Date().toISOString(),repositories:0,files:0,skills:0,errors:[]};
 try{
  await fs.ensureDir(DATA);
  const state=await fs.readJson(STATE).catch(()=>({seen:[],cycle:0}));
  const seen=new Set(state.seen||[]);const findings=[];
  for(const topic of TOPICS){
   try{
    const result=await getJson('https://api.github.com/search/repositories?q='+encodeURIComponent(topic+' in:name,description')+'&sort=updated&per_page=5');
    for(const repo of result.items||[]){
     const revision=repo.full_name+'@'+(repo.updated_at||repo.pushed_at||repo.default_branch);
     if(seen.has(revision))continue;
     seen.add(revision);report.repositories++;
     try{findings.push(...await studyRepository(repo));}catch(e){report.errors.push(repo.full_name+': '+e.message);}
     if(report.repositories>=8)break;
    }
   }catch(e){report.errors.push(topic+': '+e.message);}
   if(report.repositories>=8)break;
  }
  const registry=compileSkills(findings,await readRegistry());
  report.files=findings.length;report.skills=registry.skills.length;report.cycle=(state.cycle||0)+1;
  await fs.writeJson(REGISTRY,registry,{spaces:2});
  await fs.writeJson(STATE,{cycle:report.cycle,seen:[...seen].slice(-1000),last_run:new Date().toISOString(),last_report:report},{spaces:2});
  await fs.appendFile(LOG,JSON.stringify(report)+'\n');
  console.log('[PIKA REPO LEARNER] cycle='+report.cycle+' repos='+report.repositories+' files='+report.files+' skills='+report.skills);
  return report;
 }finally{busy=false;}
}
function startRepoLearningLoop(options={}){
 const interval=Math.max(30,Number(options.intervalMinutes||360))*60*1000;
 if(global.__pikaRepoLearningTimer)return global.__pikaRepoLearningTimer;
 const timer=setInterval(()=>runLearningCycle().catch(e=>console.error('[REPO LEARNER]',e.message)),interval);
 if(timer.unref)timer.unref();global.__pikaRepoLearningTimer=timer;
 setTimeout(()=>runLearningCycle().catch(e=>console.error('[REPO LEARNER]',e.message)),15000);
 return timer;
}
module.exports={runLearningCycle,startRepoLearningLoop,inspectSource};
if(require.main===module)runLearningCycle().then(report=>console.log(JSON.stringify(report,null,2))).catch(error=>{console.error(error);process.exitCode=1;});
