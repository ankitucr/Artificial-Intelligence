'use strict';
const fs=require('fs-extra');
const path=require('path');
const {trackAction}=require('../services/tracker');
const DATA=path.join(__dirname,'../data');
const PENDING=path.join(DATA,'pending_learning.json');
const CONFIG=path.join(DATA,'semantic_config.json');
const VAULT=path.join(DATA,'dataset_vault.jsonl');
function terms(text){return (String(text||'').toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g)||[]).slice(0,80);}
async function evolve(){
 await fs.ensureDir(DATA);
 const pending=await fs.readJson(PENDING).catch(()=>[]);
 const config=await fs.readJson(CONFIG).catch(()=>({tech_core:{},action:{},weights:{default:1,learning_rate:0.05},synapses:0}));
 if(!Array.isArray(pending)||!pending.length)return {learned:0,reason:'no_pending_concepts'};
 const backup=path.join(DATA,'semantic_config.backup.'+Date.now()+'.json');
 await fs.writeJson(backup,config,{spaces:2});
 let learned=0;
 for(const phrase of pending){
  for(const token of terms(phrase)){
   const bucket=/^(build|create|make|fix|update|learn|search|analy|test|write|read|run)/.test(token)?'action':'tech_core';
   const prior=config[bucket][token];
   config[bucket][token]={confidence:Math.min(1,(prior?.confidence||0)+config.weights.learning_rate),first_seen:prior?.first_seen||Date.now(),last_seen:Date.now(),observations:(prior?.observations||0)+1};
   learned++;
  }
 }
 config.synapses=Object.keys(config.tech_core).length+Object.keys(config.action).length;
 await fs.writeJson(CONFIG,config,{spaces:2});
 await fs.writeFile(PENDING,'[]');
 await fs.appendFile(VAULT,JSON.stringify({timestamp:new Date().toISOString(),type:'NATIVE_SEMANTIC_LEARNING',concepts:learned,backup:path.basename(backup)})+'\n');
 try{trackAction('NATIVE_EVOLUTION','semantic_config.json','learned='+learned);}catch(_){}
 return {learned,synapses:config.synapses,backup};
}
module.exports={evolve,runEvolutionCycle:evolve};
