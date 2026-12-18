'use strict';
// Executes only PIKA-generated, deterministic skill templates. Never evals downloaded repository code.
const fs=require('fs-extra');
const path=require('path');
const {inspectSource}=require('./repo_learning_loop');
const DATA=process.env.PIKA_DATA_DIR||path.join(__dirname,'../data');
const GENERATED=path.join(DATA,'generated_skills');
async function listSkills(){
 const registry=await fs.readJson(path.join(DATA,'skills_registry.json')).catch(()=>({skills:[]}));
 const skills=registry.skills||[];
 return Promise.all(skills.map(async skill=>({...skill,compiled:await fs.pathExists(path.join(GENERATED,skill.id+'.js'))})));
}
async function executeSkill(name,input={}){
 if(!/^[a-z0-9_]+$/i.test(String(name||'')))return{success:false,error:'Invalid skill identifier'};
 const skills=await listSkills(),skill=skills.find(item=>item.id===name||item.name===name);
 if(!skill)return{success:false,error:'Skill not found'};
 const modulePath=path.join(GENERATED,skill.id+'.js');
 if(await fs.pathExists(modulePath)){
  try{
   const normalized={...input};
   if(normalized.file&&!normalized.source){
    const file=path.resolve(String(normalized.file));
    if(!/\.(js|cjs|mjs|ts|py)$/.test(file))return{success:false,error:'Only supported source files (.js/.ts/.py) can be read by this skill'};
    normalized.source=await fs.readFile(file,'utf8');
   }
   if(name==='research_repository_research'&&!normalized.sources){
    const registry=await fs.readJson(path.join(DATA,'skills_registry.json')).catch(()=>({sources:[]}));
    normalized.sources=registry.sources||[];
   }
   delete require.cache[require.resolve(modulePath)];
   const compiled=require(modulePath);
   if(typeof compiled.run!=='function')return{success:false,error:'Generated skill has no run() handler'};
   const result=await compiled.run(normalized);
   const usage={at:new Date().toISOString(),repo:'local-chat',file:normalized.file||null,skill:skill.id,success:!!result?.success,summary:result?.result?JSON.stringify(result.result).slice(0,500):null,error:result?.error||null};
   await fs.appendFile(path.join(DATA,'skill_usage.jsonl'),JSON.stringify(usage)+'\\n');
   const registryPath=path.join(DATA,'skills_registry.json'),registry=await fs.readJson(registryPath).catch(()=>({skills:[]}));
   const entry=(registry.skills||[]).find(item=>item.id===skill.id);
   if(entry){entry.uses=(Number(entry.uses)||0)+1;entry.last_used_at=usage.at;entry.last_result=usage.success?'success':'failed';await fs.writeJson(registryPath,registry,{spaces:2});}
   console.log('[PIKA SKILL USE] '+skill.id+' | '+(usage.success?'SUCCESS':'FAILED')+' | '+(usage.summary||usage.error||'no result'));
   return result;
  }catch(error){return{success:false,error:'Skill execution failed: '+error.message};}
 }
 switch(name){
  case 'ast-analysis':
  case 'research_ast_analysis':{
   if(!input.file||!path.isAbsolute(input.file))return{success:false,error:'Provide an absolute local file path'};
   const source=await fs.readFile(input.file,'utf8');return{success:true,result:inspectSource(path.basename(input.file),source)};
  }
  case 'repo-learning':
  case 'research_repo_learning':{
   const {runLearningCycle}=require('./repo_learning_loop');return{success:true,result:await runLearningCycle()};
  }
  default:return{success:false,error:'Skill is indexed but has not yet been compiled',skill};
 }
}
module.exports={listSkills,executeSkill};
