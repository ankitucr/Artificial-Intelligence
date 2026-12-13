'use strict';
// Small deterministic skill executor. Skills are learned as capability recipes and source references.
const fs=require('fs-extra');
const path=require('path');
const {inspectSource}=require('./repo_learning_loop');
const DATA=path.join(__dirname,'../data');
async function listSkills(){
 const registry=await fs.readJson(path.join(DATA,'skills_registry.json')).catch(()=>({skills:[]}));
 return registry.skills||[];
}
async function executeSkill(name,input={}){
 const skills=await listSkills();
 const skill=skills.find(s=>s.id===name||s.name===name);
 if(!skill)return {success:false,error:'Skill not found'};
 switch(name){
  case 'ast-analysis':
  case 'research_ast_analysis':{
   const file=String(input.file||'');if(!file||!path.isAbsolute(file))return {success:false,error:'Provide an absolute local file path'};
   const source=await fs.readFile(file,'utf8');return {success:true,result:inspectSource(path.basename(file),source)};
  }
  case 'validation':
  case 'research_validation':{
   const file=String(input.file||'');if(!file||!path.isAbsolute(file))return {success:false,error:'Provide an absolute local file path'};
   const source=await fs.readFile(file,'utf8');const ext=path.extname(file);
   if(ext==='.js'||ext==='.cjs'||ext==='.mjs'){new Function(source);return {success:true,result:'JavaScript syntax parsed successfully'};}
   return {success:false,error:'Only JavaScript syntax validation is currently supported'};
  }
  case 'repo-learning':
  case 'research_repo_learning': {
   const {runLearningCycle}=require('./repo_learning_loop');return {success:true,result:await runLearningCycle()};
  }
  case 'repository-research':
  case 'research_repository_research':
  case 'code-evolution':
  case 'research_code_evolution':
  case 'continual-learning':
  case 'research_continual_learning':
  case 'performance':
  case 'research_performance':
   return {success:true,result:skill,source_links:skill.examples||[]};
  default:return {success:false,error:'Skill is indexed for research; no safe local executor is registered yet',skill};
 }
}
module.exports={listSkills,executeSkill};
