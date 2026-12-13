'use strict';
const fs=require('fs-extra');
const path=require('path');
const crypto=require('crypto');
const {registerSkill}=require('./native_skill_registry');
const DATA_DIR=path.join(__dirname,'../data');
const STATE_FILE=path.join(DATA_DIR,'public_learning_state.json');
const API='https://api.github.com';
const TOPICS=['autonomous code evolution javascript','continual learning software engineering','plugin architecture skill registry javascript','static analysis code intelligence javascript','incremental parser knowledge graph'];
const INTEREST=/evolut|learn|skill|plugin|planner|parser|memory|knowledge|workflow|sandbox|test|refactor/i;
const BLOCKED=/(^|\/)(node_modules|vendor|dist|build|\.git|coverage)(\/|$)/i;
const EXT=/\.(js|mjs|cjs|ts|py|md|json)$/i;
let running=false;
async function github(pathname){
 const response=await fetch(API+pathname,{headers:{'Accept':'application/vnd.github+json','User-Agent':'PIKA-Omni-Native-Learner','X-GitHub-Api-Version':'2022-11-28'},signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw new Error('GitHub HTTP '+response.status);
 return response.json();
}
function words(value){return [...new Set(String(value||'').toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g)||[])].slice(0,100);}
function makeRecipe(repo,file,content){
 const lines=content.split(/\r?\n/);
 const headings=lines.filter(x=>/^\s*(?:#{1,4}\s|(?:async\s+)?function\s|class\s|export\s)/.test(x)).slice(0,12);
 const triggers=words(repo.name+' '+repo.description+' '+file.path).filter(w=>INTEREST.test(w)||['code','javascript','python','test','memory','plugin','skill'].includes(w)).slice(0,12);
 if(!triggers.length)return null;
 const digest=crypto.createHash('sha256').update(content).digest('hex');
 const id='gh-'+repo.owner.login+'-'+repo.name+'-'+digest.slice(0,12);
 const start=lines.findIndex(x=>/^\s*(?:export\s+)?(?:async\s+)?function\s|^\s*class\s|^\s*export\s+/.test(x));
 const codePattern=lines.slice(start>=0?start:0,(start>=0?start:0)+45).join('\n').slice(0,2200);
 return {
  id,name:(repo.name+' / '+path.basename(file.path)).slice(0,150),
  description:String(repo.description||'Public source-code pattern studied by PIKA').slice(0,500),
  triggers,steps:headings.length?headings:['Study the referenced implementation','Adapt the design to PIKA interfaces','Add deterministic tests before adoption'],
  source:repo.html_url+'/blob/'+repo.default_branch+'/'+file.path,sourceHash:digest,
  language:path.extname(file.path).slice(1),codePattern
 };
}
async function learnFromRepository(repo){
 const branch=repo.default_branch||'main';
 const tree=await github('/repos/'+repo.full_name+'/git/trees/'+encodeURIComponent(branch)+'?recursive=1');
 if(tree.truncated)throw new Error('repository tree truncated: '+repo.full_name);
 const candidates=(tree.tree||[]).filter(f=>f.type==='blob'&&f.size>300&&f.size<=120000&&EXT.test(f.path)&&!BLOCKED.test(f.path)&&INTEREST.test(f.path)).slice(0,12);
 let learned=0;
 for(const file of candidates){
  try{
   const url='https://raw.githubusercontent.com/'+repo.full_name+'/'+branch+'/'+file.path;
   const res=await fetch(url,{headers:{'User-Agent':'PIKA-Omni-Native-Learner'},signal:AbortSignal.timeout(10000)});
   if(!res.ok)continue;
   const body=(await res.text()).slice(0,120000);
   if(/process\.env\.[A-Z0-9_]*(?:KEY|TOKEN|SECRET)|-----BEGIN [A-Z ]+PRIVATE KEY-----/i.test(body))continue;
   const recipe=makeRecipe(repo,file,body);
   if(recipe){await registerSkill(recipe);learned++;}
  }catch(_){}
 }
 return {repository:repo.full_name,files:candidates.length,skills:learned};
}
async function runLearningCycle(){
 if(running)return {skipped:true,reason:'cycle_already_running'};
 running=true;
 const summary={startedAt:new Date().toISOString(),repositories:0,files:0,skills:0,errors:[]};
 try{
  await fs.ensureDir(DATA_DIR);
  const state=await fs.readJson(STATE_FILE).catch(()=>({seen:[]}));
  const seen=new Map((state.seen||[]).map(x=>Array.isArray(x)?x:[x,0]));
  for(const topic of TOPICS){
   try{
    const result=await github('/search/repositories?q='+encodeURIComponent(topic+' in:name,description')+'&sort=updated&per_page=5');
    for(const repo of result.items||[]){
     if(repo.private||repo.archived||repo.disabled||(Date.now()-(seen.get(repo.full_name)||0)<7*24*60*60*1000))continue;
     try{
      const learned=await learnFromRepository(repo);
      summary.repositories++;summary.files+=learned.files;summary.skills+=learned.skills;seen.set(repo.full_name,Date.now());
     }catch(error){summary.errors.push(repo.full_name+': '+error.message);}
     if(summary.repositories>=8)break;
    }
   }catch(error){summary.errors.push(topic+': '+error.message);}
   if(summary.repositories>=8)break;
  }
  await fs.writeJson(STATE_FILE,{seen:[...seen.entries()].slice(-1500),lastRun:new Date().toISOString(),lastSummary:summary},{spaces:2});
  return summary;
 }finally{running=false;}
}
function startPublicLearningLoop(intervalMinutes=30){
 const interval=Math.max(10,Number(intervalMinutes)||30)*60*1000;
 const timer=setInterval(()=>runLearningCycle().catch(()=>{}),interval);
 if(timer.unref)timer.unref();
 setTimeout(()=>runLearningCycle().catch(()=>{}),5000);
 return timer;
}
module.exports={runLearningCycle,startPublicLearningLoop,learnFromRepository};
