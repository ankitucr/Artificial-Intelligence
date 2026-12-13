'use strict';
// Continuous public-repository study loop for Termux.
// Public code is inspected as untrusted data; it is never executed or copied blindly.
const fs=require('fs-extra');
const path=require('path');
const crypto=require('crypto');
const acorn=require('acorn');
const DATA=path.join(__dirname,'../data');
const REGISTRY=path.join(DATA,'skills_registry.json');
const STATE=path.join(DATA,'repo_learning_state.json');
const LOG=path.join(DATA,'repo_learning.jsonl');
const TEXT_LOG=path.join(DATA,'repo_learning.log');
const TOPICS=['autonomous code evolution','self improving software','static analysis javascript','repository mining code intelligence','continual learning software agents'];
const DENY=/\.env|secret|token|credential|private|key\.pem|id_rsa/i;
const headers={'User-Agent':'PIKA-Omni-Core/3.1','Accept':'application/vnd.github+json'};
const VERBOSE=process.env.PIKA_LEARNING_VERBOSE!=='0';
let busy=false;
let runtimeStatus={status:'idle',phase:'idle',started_at:null,updated_at:new Date().toISOString(),topic:null,repository:null,files_done:0,files_total:0,repositories_done:0,message:'Waiting for first cycle'};
function log(level,message){
 const stamp=new Date().toISOString().slice(11,19);
 const line='[PIKA LEARN]['+stamp+']['+level+'] '+message;
 console.log(line);
 fs.ensureDir(DATA).then(()=>fs.appendFile(TEXT_LOG,line+'\n')).catch(()=>{});
}
function setStatus(patch){runtimeStatus={...runtimeStatus,...patch,updated_at:new Date().toISOString()};}
async function getJson(url){
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),10000);
 try{const r=await fetch(url,{headers,signal:controller.signal});if(!r.ok)throw new Error('GitHub HTTP '+r.status);return await r.json();}
 finally{clearTimeout(timer);}
}
async function getText(url){
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),10000);
 try{const r=await fetch(url,{headers:{'User-Agent':'PIKA-Omni-Core/3.1'},signal:controller.signal});if(!r.ok)throw new Error('HTTP '+r.status);return (await r.text()).slice(0,180000);}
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
 let ast;
 try{ast=acorn.parse(source,{ecmaVersion:'latest',sourceType:'unambiguous',allowHashBang:true});}
 catch(e){return {file,parseable:false,error:e.message,tags:classify(file,source)};}
 const functions=[];
 function walk(node){
  if(!node||typeof node!=='object')return;
  if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(node.type)){
   functions.push({name:node.id?.name||'anonymous',kind:node.type,async:!!node.async,start:node.start,end:node.end,lines:source.slice(0,node.start).split('\n').length});
  }
  for(const [k,v] of Object.entries(node)){if(k==='start'||k==='end'||k==='loc')continue;if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==='object')walk(v);}
 }
 walk(ast);
 return {file,parseable:true,functions:functions.slice(0,120),tags:classify(file,source),hash:crypto.createHash('sha256').update(source).digest('hex')};
}
async function readRegistry(){return await fs.readJson(REGISTRY).catch(()=>({version:1,skills:[],sources:[]}));}
async function studyRepository(repo,report){
 const full=repo.full_name;
 setStatus({phase:'repository_tree',repository:full,message:'Reading repository tree: '+full});
 log('REPO','Opening '+full+' | branch='+repo.default_branch);
 const tree=await getJson('https://api.github.com/repos/'+full+'/git/trees/'+encodeURIComponent(repo.default_branch)+'?recursive=1');
 const candidates=(tree.tree||[]).filter(x=>x.type==='blob'&&/\.(js|cjs|mjs|py|ts)$/.test(x.path)&&/(evol|learn|mutat|skill|agent|patch|test|ast|parser|memory)/i.test(x.path)&&!DENY.test(x.path)).slice(0,12);
 log('TREE',full+' | source candidates='+candidates.length+' | tree truncated='+(!!tree.truncated));
 const findings=[];
 let fileIndex=0;
 for(const file of candidates){
  fileIndex++;
  setStatus({phase:'reading_source',repository:full,files_done:fileIndex,files_total:candidates.length,message:'Reading '+file.path});
  try{
   const raw=await getText('https://raw.githubusercontent.com/'+full+'/'+repo.default_branch+'/'+file.path);
   const inspected=/\.(js|cjs|mjs)$/.test(file.path)?inspectSource(file.path,raw):{file:file.path,parseable:null,functions:[],tags:classify(file.path,raw),hash:crypto.createHash('sha256').update(raw).digest('hex')};
   findings.push({repo:full,url:'https://github.com/'+full+'/blob/'+repo.default_branch+'/'+file.path,...inspected,summary:'Source structure and engineering patterns indexed; third-party code is not executed or copied.'});
   report.files++;
   if(VERBOSE)log('FILE',fileIndex+'/'+candidates.length+' '+full+'/'+file.path+' | tags='+(inspected.tags||[]).join(',')+' | functions='+(inspected.functions||[]).length);
  }catch(e){
   report.errors.push(full+'/'+file.path+': '+e.message);
   log('FILE-WARN',full+'/'+file.path+' | '+e.message);
  }
 }
 log('REPO-DONE',full+' | parsed/indexed='+fileIndex+' | findings='+findings.length);
 return findings;
}
function compileSkills(findings,registry){
 const map=new Map((registry.skills||[]).map(s=>[s.id,s]));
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
 registry.skills=[...map.values()];
 registry.sources=[...(registry.sources||[]),...findings.filter(f=>f.url).map(f=>({repo:f.repo,file:f.file,url:f.url,hash:f.hash,studied_at:new Date().toISOString()}))].slice(-500);
 return registry;
}
async function runLearningCycle(){
 if(busy){log('SKIP','Learning cycle already running; duplicate trigger ignored.');return {skipped:true,reason:'cycle_busy'};}
 busy=true;
 const started=Date.now();
 const report={started_at:new Date().toISOString(),repositories:0,repositories_found:0,already_indexed:0,files:0,skills:0,errors:[]};
 setStatus({status:'running',phase:'initializing',started_at:report.started_at,topic:null,repository:null,files_done:0,files_total:0,repositories_done:0,message:'Preparing public repository search'});
 log('CYCLE-START','Starting public repository learning cycle.');
 try{
  await fs.ensureDir(DATA);
  const state=await fs.readJson(STATE).catch(()=>({seen:[],cycle:0}));
  const seen=new Set(state.seen||[]);
  const findings=[];
  for(let topicIndex=0;topicIndex<TOPICS.length;topicIndex++){
   const topic=TOPICS[topicIndex];
   setStatus({phase:'github_search',topic,repository:null,message:'Searching topic '+(topicIndex+1)+'/'+TOPICS.length+': '+topic});
   log('SEARCH','Topic '+(topicIndex+1)+'/'+TOPICS.length+': '+topic);
   try{
    const result=await getJson('https://api.github.com/search/repositories?q='+encodeURIComponent(topic+' in:name,description')+'&sort=updated&per_page=30');
    const repos=result.items||[];
    report.repositories_found+=repos.length;
    log('SEARCH-RESULT','GitHub returned '+repos.length+' candidates for: '+topic+' (up to 30; looking for unseen revisions)');
    for(const repo of repos){
     const revision=repo.full_name+'@'+(repo.updated_at||repo.pushed_at||repo.default_branch);
     if(seen.has(revision)){report.already_indexed++;if(VERBOSE)log('SKIP','Already indexed revision: '+revision);continue;}
     setStatus({phase:'studying_repository',repository:repo.full_name,repositories_done:report.repositories+1,message:'Studying '+repo.full_name});
     try{
      const repoFindings=await studyRepository(repo,report);
      findings.push(...repoFindings);
      seen.add(revision); // Mark only after the repository tree was read successfully.
      report.repositories++;
     }catch(e){report.errors.push(repo.full_name+': '+e.message);log('REPO-ERROR',repo.full_name+' | '+e.message+' | will retry on a later cycle');}
     if(report.repositories>=8)break;
    }
   }catch(e){report.errors.push(topic+': '+e.message);log('SEARCH-ERROR',topic+' | '+e.message);}
   if(report.repositories>=8)break;
  }
  setStatus({phase:'compiling_skills',repository:null,message:'Compiling skill registry from '+findings.length+' source findings'});
  log('SKILLS','Compiling skill categories from '+findings.length+' findings.');
  const registry=compileSkills(findings,await readRegistry());
  report.files=report.files;report.skills=registry.skills.length;report.cycle=(state.cycle||0)+1;report.duration_ms=Date.now()-started;
  await fs.writeJson(REGISTRY,registry,{spaces:2});
  await fs.writeJson(STATE,{cycle:report.cycle,seen:[...seen].slice(-1000),last_run:new Date().toISOString(),last_report:report},{spaces:2});
  await fs.appendFile(LOG,JSON.stringify(report)+'\n');
  const status=report.errors.length?'completed_with_warnings':'completed';
  setStatus({status,phase:'idle',last_run:new Date().toISOString(),last_report:report,repository:null,message:'Cycle '+report.cycle+' completed'});
  log('CYCLE-DONE','cycle='+report.cycle+' studied='+report.repositories+' candidates='+report.repositories_found+' already_indexed='+report.already_indexed+' files='+report.files+' skills='+report.skills+' errors='+report.errors.length+' duration='+report.duration_ms+'ms');
  return report;
 }catch(e){
  report.errors.push(e.message);report.duration_ms=Date.now()-started;
  setStatus({status:'failed',phase:'error',last_error:e.message,message:'Cycle failed: '+e.message});
  log('CYCLE-FAIL',e.stack||e.message);
  throw e;
 }finally{busy=false;}
}
function startRepoLearningLoop(options={}){
 const interval=Math.max(30,Number(options.intervalMinutes||360))*60*1000;
 if(global.__pikaRepoLearningTimer){log('SCHEDULER','Already registered.');return global.__pikaRepoLearningTimer;}
 log('SCHEDULER','Registered. First cycle in 3 seconds; repeat interval='+Math.round(interval/60000)+' minutes.');
 const timer=setInterval(()=>runLearningCycle().catch(e=>log('TIMER-ERROR',e.message)),interval);
 if(timer.unref)timer.unref();
 global.__pikaRepoLearningTimer=timer;
 setTimeout(()=>{log('SCHEDULER','Starting initial boot cycle now.');runLearningCycle().catch(e=>log('BOOT-ERROR',e.message));},3000);
 return timer;
}
function getLearningStatus(){return {...runtimeStatus,running:busy};}
module.exports={runLearningCycle,startRepoLearningLoop,inspectSource,getLearningStatus};
if(require.main===module)runLearningCycle().then(report=>console.log(JSON.stringify(report,null,2))).catch(error=>{console.error(error);process.exitCode=1;});
