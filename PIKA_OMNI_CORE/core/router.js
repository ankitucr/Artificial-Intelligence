'use strict';
const fs = require('fs-extra');
const path = require('path');
const { exec } = require('child_process');
const wikipedia = require('wikipedia');
const { analyzeInput } = require('./nlp_parser.js');
const { omniSearch } = require('./memory_manager.js');
const { runSensors } = require('./sensors.js');
const { trackAction } = require('../services/tracker.js');
const { reason } = require('./native_reasoner.js');
const { runLearningCycle } = require('../services/public_code_learner.js');

const DATA_DIR=path.join(__dirname,'../data');
const CHAT_HISTORY_FILE=path.join(DATA_DIR,'chat_history.json');
const DATASET_VAULT=path.join(DATA_DIR,'dataset_vault.jsonl');
const PENDING_FILE=path.join(DATA_DIR,'pending_learning.json');
const C={GREEN:'\x1b[32m',YELLOW:'\x1b[33m',CYAN:'\x1b[36m',RESET:'\x1b[0m'};
const execPromise=cmd=>new Promise((resolve,reject)=>exec(cmd,{timeout:8000,maxBuffer:1024*1024},(err,out)=>err?reject(err):resolve(out||'')));
let taskQueue=Promise.resolve();

async function executeNeuralTask(task){return task();}
async function logToDatasetVault(data){
 try{await fs.ensureDir(DATA_DIR);await fs.appendFile(DATASET_VAULT,JSON.stringify({timestamp:new Date().toISOString(),...data})+'\n','utf8');}catch(_){}
}
async function queueLearning(text){
 try{
  const list=await fs.readJson(PENDING_FILE).catch(()=>[]);
  const values=Array.isArray(list)?list:[];
  const clean=String(text||'').trim().slice(0,4000);
  if(clean&&!values.includes(clean)){values.push(clean);await fs.writeJson(PENDING_FILE,values.slice(-1000),{spaces:2});}
 }catch(_){}
}
async function searchPublicWeb(query){
 const docs=[];
 try{
  const found=await wikipedia.search(query);
  for(const item of (found.results||[]).slice(0,3)){
   try{
    const page=await wikipedia.page(item.title);
    const summary=await page.summary();
    if(summary && summary.extract) docs.push({title:summary.title||item.title,text:summary.extract.slice(0,5000),source:summary.content_urls?.desktop?.page||('https://en.wikipedia.org/wiki/'+encodeURIComponent(item.title.replace(/ /g,'_')))});
   }catch(_){}
  }
 }catch(_){}
 try{
  const response=await fetch('https://html.duckduckgo.com/html/?q='+encodeURIComponent(query),{headers:{'User-Agent':'Mozilla/5.0 PIKA-Native-Research'},signal:AbortSignal.timeout(9000)});
  if(response.ok){
   const html=await response.text();
   const blocks=html.match(/<div class="result[^>]*>[\s\S]*?<\/div>\s*<\/div>/g)||[];
   for(const block of blocks.slice(0,4)){
    const link=block.match(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    const snippet=block.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/i);
    if(link){
     const clean=x=>String(x||'').replace(/<[^>]+>/g,' ').replace(/&amp;/g,'&').replace(/&quot;/g,'"').replace(/&#x27;/g,"'").replace(/\s+/g,' ').trim();
     docs.push({title:clean(link[2]),text:clean(snippet?.[1]||''),source:link[1]});
    }
   }
  }
 }catch(_){}
 return docs;
}
async function executePhysicalCommands(text){
 const lower=String(text||'').toLowerCase();
 if(lower.includes('wifi')&&(lower.includes('on')||lower.includes('chalu'))){
  try{await execPromise('termux-wifi-enable true');return '[ACTION] Wi-Fi enabled.';}catch(_){}
 }
 if(lower.includes('wifi')&&(lower.includes('off')||lower.includes('band'))){
  try{await execPromise('termux-wifi-enable false');return '[ACTION] Wi-Fi disabled.';}catch(_){}
 }
 if(lower.includes('torch')||lower.includes('flashlight')){
  const state=lower.includes('off')||lower.includes('band')?'off':'on';
  try{await execPromise('termux-torch '+state);return '[ACTION] Flashlight '+state+'.';}catch(_){}
 }
 return null;
}
async function processMessage(userMessage,isAutonomous=false){
 const input=String(userMessage||'').trim();
 if(!input)return 'Kuchh likhiye, tab main process kar paunga.';
 try{
  await fs.ensureDir(DATA_DIR);
  let analysis={intents:[],entity:null,urgency:0,needsContext:true};
  try{analysis=await analyzeInput(input)||analysis;}catch(_){}
  const history=await fs.readJson(CHAT_HISTORY_FILE).catch(()=>[]);
  const physical=await executePhysicalCommands(input);
  const sources=[];
  const memory=await omniSearch(input).catch(()=>null);
  if(memory)sources.push({title:'PIKA local memory',text:String(memory),source:'local-memory'});
  if(analysis.intents?.includes('HARDWARE_SENSE')||/battery|ram|cpu|device|hardware/i.test(input)){
   const sensor=await runSensors(false).catch(()=>null);
   if(sensor)sources.push({title:'Live device sensors',text:JSON.stringify(sensor).slice(0,3000),source:'device-sensors'});
  }
  const webDocs=await searchPublicWeb(input);
  sources.push(...webDocs);
  const result=await reason(input,sources);
  let reply=result.answer;
  if(physical)reply=physical+'\n\n'+reply;
  if(isAutonomous){
   const learning=await runLearningCycle().catch(e=>({error:e.message}));
   return 'Native maintenance cycle complete. Public repositories inspected: '+(learning.repositories||0)+', reusable skills learned: '+(learning.skills||0)+'.';
  }
  await queueLearning(input);
  await logToDatasetVault({type:'INTERACTION',prompt:input,response:reply,category:result.category,sources:result.evidence.map(x=>x.source).filter(Boolean)});
  history.push({role:'User',content:input},{role:'Pika',content:reply});
  await fs.writeJson(CHAT_HISTORY_FILE,history.slice(-100),{spaces:2});
  trackAction('INTERACTION','native_router.js','category='+result.category+' sources='+result.evidence.length);
  const speech=reply.replace(/https?:\/\/\S+/g,'').replace(/[^a-zA-Z0-9.,?! ]/g,' ').slice(0,260);
  if(process.env.PIKA_LOCAL_TTS==='1')execPromise('termux-tts-speak '+JSON.stringify(speech)).catch(()=>{});
  return reply;
 }catch(error){
  try{trackAction('ROUTER_CRASH','router.js',error.message);}catch(_){}
  return 'Native core error: '+error.message;
 }
}
async function autonomousPulse(){return processMessage('Run native maintenance and public code learning cycle',true);}
async function startPikaAwakening(){
 console.log(C.YELLOW+'[VOICE] Cloud microphone transcription removed. Use local Termux speech-to-text input from the client.'+C.RESET);
 return {enabled:false,reason:'cloud-free privacy mode; no ambient recording'};
}
async function cloudEvolutionInfer(_systemPrompt,userMessage){return processMessage(userMessage||'native reasoning');}
module.exports={processMessage,autonomousPulse,executeNeuralTask,startPikaAwakening,cloudEvolutionInfer,searchPublicWeb};
