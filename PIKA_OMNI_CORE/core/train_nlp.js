'use strict';
const natural=require('natural');
const fs=require('fs-extra');
const path=require('path');
const {trackAction}=require('../services/tracker');
const DATA=path.join(__dirname,'../data');
const TRAINING=path.join(DATA,'training_data.json');
const BAYES=path.join(DATA,'pika_brain_bayes.json');
const LOGISTIC=path.join(DATA,'pika_brain_logistic.json');
async function trainOmniBrain(){
 await fs.ensureDir(DATA);
 const rows=await fs.readJson(TRAINING).catch(()=>[]);
 const bayes=new natural.BayesClassifier();
 const logistic=new natural.LogisticRegressionClassifier();
 for(const row of rows||[]){
  if(!row||typeof row.text!=='string'||typeof row.intent!=='string')continue;
  bayes.addDocument(row.text,row.intent);logistic.addDocument(row.text,row.intent);
 }
 if(!rows.length)return {trained:0,reason:'empty_training_set'};
 bayes.train();logistic.train();
 await new Promise((resolve,reject)=>bayes.save(BAYES,e=>e?reject(e):resolve()));
 await new Promise((resolve,reject)=>logistic.save(LOGISTIC,e=>e?reject(e):resolve()));
 try{trackAction('NATIVE_TRAINING','training_data.json','rows='+rows.length);}catch(_){}
 return {trained:rows.length};
}
async function addKnowledgeAndRetrain(text,intent='general'){
 const rows=await fs.readJson(TRAINING).catch(()=>[]);
 const value=String(text||'').trim().toLowerCase();
 if(!value)return {added:false,reason:'empty_text'};
 if(!rows.some(x=>x.text===value&&x.intent===intent)){rows.push({text:value,intent});await fs.writeJson(TRAINING,rows.slice(-20000),{spaces:2});}
 return trainOmniBrain();
}
if(require.main===module)trainOmniBrain().catch(e=>{process.stderr.write(e.message+'\n');process.exitCode=1;});
module.exports={trainOmniBrain,addKnowledgeAndRetrain};
