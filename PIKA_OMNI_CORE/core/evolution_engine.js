'use strict';
// Model-free semantic and capability evolution. Core source is not overwritten automatically.
const fs=require('fs-extra');
const path=require('path');
const {trackAction}=require('../services/tracker');
const {runLearningCycle}=require('../services/repo_learning_loop');
const DATA=path.join(__dirname,'../data');
async function evolve(){
 await fs.ensureDir(DATA);
 const pendingPath=path.join(DATA,'pending_learning.json');
 const configPath=path.join(DATA,'semantic_config.json');
 const pending=await fs.readJson(pendingPath).catch(()=>[]);
 const config=await fs.readJson(configPath).catch(()=>({tech_core:{},action:{},weights:{default:1,learning_rate:0.05},synapses:0}));
 const unique=[...new Set((Array.isArray(pending)?pending:[]).filter(x=>typeof x==='string').map(x=>x.toLowerCase().trim()).filter(Boolean))];
 let learned=0;
 for(const phrase of unique){
  for(const word of phrase.split(/[^\p{L}\p{N}_+#.-]+/u).filter(w=>w.length>2)){
   const target=/^(karo|karna|banao|likho|search|fix|solve|update|run|build|create|learn|study)$/i.test(word)?config.action:config.tech_core;
   if(!target[word]){target[word]={confidence:0.1,first_seen:Date.now(),observations:1};learned++;}
   else{target[word].confidence=Math.min(1,(target[word].confidence||0)+0.05);target[word].observations=(target[word].observations||1)+1;}
  }
 }
 config.synapses=Object.keys(config.tech_core).length+Object.keys(config.action).length;
 await fs.writeJson(configPath,config,{spaces:2});
 await fs.writeJson(pendingPath,[],{spaces:2});
 const repo=await runLearningCycle().catch(e=>({error:e.message,files:0,skills:0,repositories:0}));
 const result={semantic_terms:learned,repo_learning:repo,source_mutation:'disabled'};
 trackAction('OFFLINE_EVOLUTION','evolution_engine.js',JSON.stringify(result));
 return result;
}
async function runEvolutionCycle(){return evolve();}
module.exports={evolve,runEvolutionCycle,acquireMutationLock:async()=>true,releaseMutationLock:async()=>true};
