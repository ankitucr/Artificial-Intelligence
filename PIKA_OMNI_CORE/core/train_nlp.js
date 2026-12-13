'use strict';
// Deterministic local intent classifier training. No synthetic LLM generation.
const natural=require('natural');
const fs=require('fs-extra');
const path=require('path');
const DATA=path.join(__dirname,'../data');
const BACKUPS=path.join(__dirname,'../backups');
const TRAINING=path.join(DATA,'training_data.json');
const CONFIG=path.join(DATA,'semantic_config.json');
const VAULT=path.join(DATA,'dataset_vault.jsonl');
const BAYES=path.join(DATA,'pika_brain_bayes.json');
const LOGISTIC=path.join(DATA,'pika_brain_logistic.json');
function boost(text,config){
 let out=String(text||'');for(const word of out.toLowerCase().split(/\s+/)){
  if(config.tech_core?.[word]?.confidence>=0.5)out+=' '+word+' '+word;
  if(config.action?.[word]?.confidence>=0.5)out+=' '+word;
 }return out;
}
async function trainOmniBrain(){
 await fs.ensureDir(DATA);await fs.ensureDir(BACKUPS);
 const rows=await fs.readJson(TRAINING).catch(()=>[]);
 const config=await fs.readJson(CONFIG).catch(()=>({tech_core:{},action:{}}));
 const seen=new Set(rows.map(x=>String(x.text||'').toLowerCase()+'|'+x.intent));
 if(await fs.pathExists(VAULT)){
  const raw=await fs.readFile(VAULT,'utf8');for(const line of raw.split('\n').slice(-5000)){
   try{const r=JSON.parse(line);const text=r.prompt||r.concept||r.raw_input;const intent=r.intent||'GENERAL_CHAT';if(typeof text==='string'&&text.length<240){const key=text.toLowerCase()+'|'+intent;if(!seen.has(key)){rows.push({text:text.toLowerCase(),intent});seen.add(key);}}}catch(_){}
  }
 }
 const bayes=new natural.BayesClassifier(),logistic=new natural.LogisticRegressionClassifier();
 for(const row of rows){if(row.text&&row.intent){bayes.addDocument(boost(row.text,config),row.intent);logistic.addDocument(boost(row.text,config),row.intent);}}
 bayes.train();logistic.train();
 await new Promise(resolve=>bayes.save(BAYES,()=>resolve()));
 await new Promise(resolve=>logistic.save(LOGISTIC,()=>resolve()));
 await fs.writeJson(TRAINING,rows.slice(-20000),{spaces:2});
 return {examples:rows.length,trained:true,models:['Bayes','Logistic']};
}
async function addKnowledgeAndRetrain(text,intent='GENERAL_CHAT'){
 const rows=await fs.readJson(TRAINING).catch(()=>[]);
 const key=String(text).toLowerCase()+'|'+intent;
 if(!rows.some(x=>String(x.text).toLowerCase()+'|'+x.intent===key)){rows.push({text:String(text).toLowerCase(),intent,learned_at:new Date().toISOString()});await fs.writeJson(TRAINING,rows,{spaces:2});}
 return trainOmniBrain();
}
if(require.main===module)trainOmniBrain().then(x=>console.log('[LOCAL TRAINING]',x)).catch(e=>{console.error(e);process.exitCode=1;});
module.exports={trainOmniBrain,addKnowledgeAndRetrain};
