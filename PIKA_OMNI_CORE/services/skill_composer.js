'use strict';
// Skill composition: PIKA builds new skills out of skills it already made and already proved.
// A composite never contains repository code. It only calls reviewed sibling skill modules and
// merges their structured output. It is registered only after a capability-specific self-test.
const fs=require('fs-extra');
const path=require('path');
// PIKA_DATA_DIR lets tests (and nothing else) redirect all file output away from the live data folder.
const DATA_DIR=()=>process.env.PIKA_DATA_DIR||path.join(__dirname,'../data');
const GEN=()=>path.join(DATA_DIR(),'generated_skills');
const USE=()=>path.join(DATA_DIR(),'skill_usage.jsonl');
const COMPOSER_VERSION=1;
const CREATED_BY='pika-skill-composer';
const MIN_PROVEN_USES=2; // each constituent must have run at least this many times, last result success
const TERM={RESET:'\x1b[0m',GREEN:'\x1b[38;5;82m',CYAN:'\x1b[38;5;51m',RED:'\x1b[38;5;196m'};

function composeLog(kind,message){
 const color=kind==='REJECTED'||kind==='ERROR'||kind==='FAILED'?TERM.RED:kind==='SKIPPED'?TERM.CYAN:TERM.GREEN;
 const line='[PIKA LEARN][SKILL-COMPOSE]['+kind+'] '+message;
 console.log(process.env.NO_COLOR!==undefined?line:color+line+TERM.RESET);
 fs.ensureDir(DATA_DIR()).then(()=>fs.appendFile(path.join(DATA_DIR(),'repo_learning.log'),line+'\n')).catch(()=>{});
}

// Shared runner: loads constituent modules from the same generated_skills directory.
function runnerSource(requires,body){
 return[
  "'use strict';",
  "const path=require('path');",
  'const REQUIRES='+JSON.stringify(requires)+';',
  "function runParts(input){const parts={},failed=[];for(const id of REQUIRES){try{const r=require(path.join(__dirname,id+'.js')).run(input);if(r&&r.success&&r.result)parts[id]=r.result;else failed.push(id);}catch(_){failed.push(id);}}return{parts,failed};}",
  'function run(input={}){',
  " const source=String(input.source||'');if(!source)return{success:false,error:'input.source is required'};",
  ' const {parts,failed}=runParts(input);',
  " if(Object.keys(parts).length<2)return{success:false,error:'fewer than two constituent skills produced output: '+failed.join(', ')};",
  body,
  '}',
  'module.exports={run};'
 ].join('\n');
}

const COMPOSITES={
 composite_code_risk_profile:{
  name:'Code Risk Profile',
  capability:'Combine security-surface, dependency and configuration skills into one static risk profile per source file.',
  requires:['research_security_surface','research_dependency_surface','research_config_surface'],
  source:runnerSource(['research_security_surface','research_dependency_surface','research_config_surface'],
   [
    " const sec=parts.research_security_surface||{},dep=parts.research_dependency_surface||{},cfg=parts.research_config_surface||{};",
    " const external=(dep.dependencies||[]).filter(d=>!d.relative).length;",
    " const signals=Number(sec.securitySignals)||0;",
    " const level=signals>=3?'high-review':signals>=1?'review':'low';",
    " return{success:true,result:{heuristic:true,riskLevel:level,securitySignals:signals,securityCategories:[...new Set((sec.findings||[]).map(f=>f.category))],externalDependencies:external,environmentVariables:Number(cfg.environmentVariableCount)||0,environmentNames:(cfg.names||[]).slice(0,30),constituentsUsed:Object.keys(parts),constituentsFailed:failed,warning:'Static heuristic composed from earlier skills; not proof of safety or danger.'}};"
   ].join('\n')),
  matchesNeeded:2,
  fixture:{file:'service.js',source:"const express=require('express');\nconst key=process.env.API_KEY;\nconst out=eval(userCode);\nconst cp=require('child_process');"},
  assert:r=>r&&r.riskLevel!=='low'&&Number(r.securitySignals)>=1&&Number(r.externalDependencies)>=1&&Number(r.environmentVariables)>=1&&Array.isArray(r.constituentsUsed)&&r.constituentsUsed.length===3
 },
 composite_service_blueprint:{
  name:'Service Blueprint',
  capability:'Combine API-contract, dependency and configuration skills to describe how a service is wired.',
  requires:['research_api_contract','research_dependency_surface','research_config_surface'],
  source:runnerSource(['research_api_contract','research_dependency_surface','research_config_surface'],
   [
    " const api=parts.research_api_contract||{},dep=parts.research_dependency_surface||{},cfg=parts.research_config_surface||{};",
    " const routes=(api.routes||[]).slice(0,40);",
    " return{success:true,result:{kind:routes.length?'service':'library',routeCount:Number(api.routeCount)||0,routes,dependencyCount:Number(dep.dependencyCount)||0,dependencies:(dep.dependencies||[]).slice(0,40).map(d=>d.name),environmentNames:(cfg.names||[]).slice(0,30),constituentsUsed:Object.keys(parts),constituentsFailed:failed}};"
   ].join('\n')),
  matchesNeeded:2,
  fixture:{file:'server.js',source:"const express=require('express');\nconst router=express.Router();\nrouter.get('/health',handler);\nconst port=process.env.PORT;"},
  assert:r=>r&&r.kind==='service'&&Number(r.routeCount)>=1&&Number(r.dependencyCount)>=1&&Number(r.constituentsUsed&&r.constituentsUsed.length)>=2
 }
};

function safeId(id){return /^[a-z0-9_]{3,80}$/.test(id);}

// A constituent is "proven" when it exists in the registry, its module exists, it has run
// enough times, and its latest run succeeded.
async function provenConstituents(registry,requires){
 const byId=new Map((registry.skills||[]).map(s=>[s.id,s]));
 const missing=[];
 for(const id of requires){
  const skill=byId.get(id);
  const moduleOk=skill&&await fs.pathExists(path.join(GEN(),id+'.js'));
  if(!skill||!moduleOk||(Number(skill.uses)||0)<MIN_PROVEN_USES||skill.last_result!=='success')missing.push(id);
 }
 return missing;
}

function evidenceFor(def,findings,recipes){
 return(findings||[]).filter(f=>{
  if(!String(f&&f._source||'').trim())return false;
  if(!/\.(js|cjs|mjs|py)$/i.test(String(f.file||'')))return false;
  let hits=0;
  for(const id of def.requires){const r=recipes[id];if(r&&r.matches(f))hits++;}
  return hits>=def.matchesNeeded;
 });
}

async function composeSkills(findings,registry){
 const recipes=require('./skill_synthesizer').RECIPES;
 await fs.ensureDir(GEN());
 registry.skills=Array.isArray(registry.skills)?registry.skills:[];
 const known=new Map(registry.skills.map(s=>[s.id,s]));
 const created=[],updated=[];
 for(const [id,def] of Object.entries(COMPOSITES)){
  const current=known.get(id),modulePath=path.join(GEN(),id+'.js');
  const moduleExists=await fs.pathExists(modulePath);
  const needsRefresh=!current||Number(current.recipe_version||0)<COMPOSER_VERSION||!moduleExists;
  if(!needsRefresh)continue;
  const evidence=evidenceFor(def,findings,recipes).slice(0,12);
  if(!current&&!evidence.length)continue;
  const missing=await provenConstituents(registry,def.requires);
  if(missing.length){
   if(!current&&evidence.length)composeLog('SKIPPED',id+' | waiting for proven constituents: '+missing.join(', '));
   continue;
  }
  const tempPath=path.join(GEN(),'.'+id+'.selftest.js'),temp=modulePath+'.tmp';
  try{
   if(!safeId(id))throw new Error('unsafe skill id');
   await fs.writeFile(tempPath,def.source,'utf8');
   delete require.cache[require.resolve(tempPath)];
   const checked=require(tempPath).run(def.fixture);
   await fs.remove(tempPath);
   if(!checked||checked.success!==true||!checked.result||!def.assert(checked.result))throw new Error('composite self-test failed');
   await fs.writeFile(temp,def.source,'utf8');
   if(moduleExists)delete require.cache[require.resolve(modulePath)];
   await fs.rename(temp,modulePath);
   const now=new Date().toISOString();
   if(!current){
    const entry={id,name:def.name,capability:def.capability,uses:0,examples:evidence.map(i=>({repo:i.repo,file:i.file,url:i.url,hash:i.hash})),created_by:CREATED_BY,composed_from:def.requires.slice(),created_at:now,updated_at:now,version:1,recipe_version:COMPOSER_VERSION,self_test:'passed',last_self_test_at:now};
    registry.skills.push(entry);known.set(id,entry);created.push(entry);
    composeLog('CREATED',id+' | composed_from='+def.requires.join('+')+' | evidence='+evidence.length+' | self_test=PASS');
   }else{
    current.name=def.name;current.capability=def.capability;current.composed_from=def.requires.slice();
    current.version=(Number(current.version)||1)+1;current.recipe_version=COMPOSER_VERSION;current.updated_at=now;current.self_test='passed';current.last_self_test_at=now;
    updated.push(current);
    composeLog('UPDATED',id+' | version='+current.version+' | self_test=PASS');
   }
  }catch(error){
   await fs.remove(tempPath).catch(()=>{});await fs.remove(temp).catch(()=>{});
   composeLog('REJECTED',id+' | '+error.message);
  }
 }
 if(created.length||updated.length){
  const manifestPath=path.join(GEN(),'manifest.json');
  const manifest=await fs.readJson(manifestPath).catch(()=>({version:1,modules:[]}));
  const modules=new Map((manifest.modules||[]).map(i=>[i.id,i]));
  for(const skill of [...created,...updated])modules.set(skill.id,{id:skill.id,file:path.join(GEN(),skill.id+'.js'),template_version:skill.version||1,recipe_version:COMPOSER_VERSION,created_by:CREATED_BY});
  manifest.modules=[...modules.values()];manifest.updated_at=new Date().toISOString();
  await fs.writeJson(manifestPath,manifest,{spaces:2});
 }
 return{created,updated};
}

async function useComposedSkills(findings,registry){
 const recipes=require('./skill_synthesizer').RECIPES,events=[];
 for(const skill of (registry.skills||[]).filter(s=>s.created_by===CREATED_BY)){
  const def=COMPOSITES[skill.id];if(!def)continue;
  for(const finding of evidenceFor(def,findings,recipes)){
   const base={at:new Date().toISOString(),repo:finding.repo,file:finding.file,skill:skill.id,generated_skill:true,composed:true,replay:!!finding.maintenance_replay};
   try{
    const file=path.join(GEN(),skill.id+'.js');
    delete require.cache[require.resolve(file)];
    const started=Date.now();
    const result=require(file).run({source:finding._source||'',file:finding.file});
    const event={...base,success:!!result?.success,duration_ms:Date.now()-started,summary:JSON.stringify(result?.result||{}).slice(0,500),error:result?.error||(!result?.success?'Skill returned success=false':null)};
    await fs.appendFile(USE(),JSON.stringify(event)+'\n');events.push(event);
    skill.uses=(Number(skill.uses)||0)+1;skill.last_used_at=event.at;skill.last_result=event.success?'success':'failed';
    composeLog(event.success?'USE-SUCCESS':'FAILED',skill.id+' | '+finding.repo+'/'+finding.file+(event.error?' | error='+event.error:''));
   }catch(error){
    const event={...base,success:false,duration_ms:0,summary:null,error:error.message};
    await fs.appendFile(USE(),JSON.stringify(event)+'\n');events.push(event);
    skill.uses=(Number(skill.uses)||0)+1;skill.last_used_at=event.at;skill.last_result='failed';
    composeLog('ERROR',skill.id+' | '+finding.repo+'/'+finding.file+' | '+error.message);
   }
  }
 }
 return events;
}

module.exports={COMPOSITES,CREATED_BY,COMPOSER_VERSION,MIN_PROVEN_USES,composeSkills,useComposedSkills,provenConstituents,evidenceFor};
