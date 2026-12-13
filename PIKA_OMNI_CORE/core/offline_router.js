'use strict';
const fs=require('fs');
const path=require('path');
const {execFile}=require('child_process');
const {promisify}=require('util');
const cheerio=require('cheerio');
require('dotenv').config();
const execFileAsync=promisify(execFile);
const DATA_DIR=path.join(__dirname,'../data');
const CHAT_HISTORY_FILE=path.join(DATA_DIR,'chat_history.json');
const DATASET_VAULT=path.join(DATA_DIR,'dataset_vault.jsonl');
const PENDING_FILE=path.join(DATA_DIR,'pending_learning.json');
const TRAINING_DATA_FILE=path.join(DATA_DIR,'training_data.json');
const TRAINING_QUEUE_FILE=path.join(DATA_DIR,'local_training_queue.json');
const {analyzeInput}=require('./nlp_parser.js');
const {omniSearch}=require('./memory_manager.js');
const {runSensors}=require('./sensors.js');
const {trackAction}=require('../services/tracker.js');
const {resolveWithSelfKnowledge}=require('./self_knowledge_engine.js');
const codeLearning=require('../services/code_learning_loop.js');
const skills=require('../services/skill_runtime.js');
const localTrainer=require('./train_nlp.js');
fs.mkdirSync(DATA_DIR,{recursive:true});

function clean(value,limit){return String(value||'').replace(/\u0000/g,'').trim().slice(0,limit||4000);}
function redact(value){return String(value||'').replace(/(gh[pousr]_[A-Za-z0-9_]{20,})/g,'[REDACTED_GITHUB_TOKEN]').replace(/(sk-[A-Za-z0-9_-]{16,})/g,'[REDACTED_API_KEY]').replace(/(password|passwd|token|secret)\s*[:=]\s*["']?[^"'\s,;]+/gi,'$1=[REDACTED]');}
function readJson(file,fallback){try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch(_){return fallback;}}
async function queueIntentExample(query,intents){
 const label=(intents||[]).find(Boolean);if(!label||!query)return;
 const queue=readJson(TRAINING_QUEUE_FILE,[]);const list=Array.isArray(queue)?queue:[];
 const normalized=clean(query,240).toLowerCase();
 if(!list.some(item=>item.text===normalized&&item.intent===label))list.push({text:normalized,intent:label});
 if(list.length>=20){
  const current=readJson(TRAINING_DATA_FILE,[]);const data=Array.isArray(current)?current:[];
  const seen=new Set(data.map(item=>String(item.text||'').toLowerCase()+'|'+item.intent));
  for(const item of list){const key=item.text+'|'+item.intent;if(!seen.has(key)){data.push(item);seen.add(key);}}
  fs.writeFileSync(TRAINING_DATA_FILE,JSON.stringify(data.slice(-10000),null,2));
  fs.writeFileSync(TRAINING_QUEUE_FILE,'[]');
  localTrainer.trainOmniBrain({includeVault:false}).catch(error=>console.warn('[LOCAL TRAIN]',error.message));
 }else{fs.writeFileSync(TRAINING_QUEUE_FILE,JSON.stringify(list.slice(-500),null,2));}
}
async function getText(url,timeout){
 const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),timeout||9000);
 try{const response=await fetch(url,{headers:{'User-Agent':'PIKA-Offline-Retrieval/1.0','Accept':'text/html,application/json'},signal:controller.signal});if(!response.ok)throw new Error('HTTP '+response.status);return await response.text();}
 finally{clearTimeout(timer);}
}
function unwrapUrl(value){try{const parsed=new URL(value,'https://duckduckgo.com');const target=parsed.searchParams.get('uddg');return target?decodeURIComponent(target):parsed.href;}catch(_){return value;}}
async function searchPublicWeb(query,limit){
 const url='https://html.duckduckgo.com/html/?q='+encodeURIComponent(query);const $=cheerio.load(await getText(url,9000));const results=[];
 $('.result').each((_,element)=>{if(results.length>=(limit||5))return;const node=$(element);const titleNode=node.find('.result__a').first();const title=clean(titleNode.text(),180);const href=unwrapUrl(titleNode.attr('href')||'');const snippet=clean(node.find('.result__snippet').first().text(),420);if(title&&/^https?:\/\//i.test(href))results.push({title,url:href,snippet});});
 return results;
}
async function searchWikipedia(query){
 try{const u='https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch='+encodeURIComponent(query)+'&format=json&utf8=1&origin=*';const data=JSON.parse(await getText(u,8000));const first=data.query&&data.query.search&&data.query.search[0];if(!first)return null;const slug=encodeURIComponent(first.title.replace(/ /g,'_'));const summary=JSON.parse(await getText('https://en.wikipedia.org/api/rest_v1/page/summary/'+slug,8000));return{title:summary.title||first.title,extract:clean(summary.extract,2300),url:summary.content_urls&&summary.content_urls.desktop?summary.content_urls.desktop.page:'https://en.wikipedia.org/wiki/'+slug};}catch(_){return null;}
}
function isGreeting(query){return /^(hi|hello|hey|namaste|नमस्ते|हेलो|hii|good morning|good evening|kaise ho|kya haal hai)[!.?\s]*$/i.test(query);}
function extractCode(query){const marker=String.fromCharCode(96).repeat(3);const start=String(query).indexOf(marker);if(start<0)return'';const openEnd=String(query).indexOf('\n',start+3);const end=String(query).indexOf(marker,openEnd<0?start+3:openEnd+1);return end>0?String(query).slice(openEnd<0?start+3:openEnd+1,end).trim():'';}
async function feedLearning(query){const value=redact(clean(query,360));if(value.length<4)return;const current=readJson(PENDING_FILE,[]);const list=Array.isArray(current)?current:[];if(!list.some(item=>String(item).toLowerCase()===value.toLowerCase())){list.push(value);fs.writeFileSync(PENDING_FILE,JSON.stringify(list.slice(-1000),null,2));}}
async function logToVault(record){try{const row=Object.assign({timestamp:new Date().toISOString()},record);if(row.prompt)row.prompt=redact(row.prompt).slice(0,1200);fs.appendFileSync(DATASET_VAULT,JSON.stringify(row)+'\n','utf8');}catch(error){console.warn('[PIKA VAULT]',error.message);}}
async function runDeviceCommand(query){
 const lower=query.toLowerCase();
 try{
  if(lower.includes('wifi')&&(lower.includes('on')||lower.includes('chalu'))){await execFileAsync('adb',['shell','svc','wifi','enable'],{timeout:5000});return'Wi-Fi enable command sent to the connected Android device.';}
  if(lower.includes('wifi')&&(lower.includes('off')||lower.includes('band'))){await execFileAsync('adb',['shell','svc','wifi','disable'],{timeout:5000});return'Wi-Fi disable command sent to the connected Android device.';}
  if(lower.includes('torch')||lower.includes('flashlight')){const state=lower.includes('off')||lower.includes('band')?'off':'on';await execFileAsync('termux-torch',[state],{timeout:5000});return'Flashlight command sent: '+state+'.';}
 }catch(error){return'Device command failed: '+error.message;}
 return null;
}
function analyzeCodeRequest(query,source){
 const structure=skills.analyzeSource(source);const safety=skills.reviewMutationSafety(source);const extras=skills.runRelevantSkills(query,source,'user-snippet.js');
 const parts=['Code structure: '+JSON.stringify(structure),'Safety review: '+JSON.stringify(safety)];
 if(/<style|backdrop-filter|animation\s*:/i.test(source))parts.push('UI performance: '+JSON.stringify(skills.auditUiPerformance(source)));
 const learned=skills.formatSkillContext(extras);if(learned)parts.push('Related learned skills:\n'+learned);return parts.join('\n\n');
}
async function processMessage(userMessage,isAutonomous){
 const query=clean(userMessage);if(!query)return'Kuchh likhiye, phir PIKA us par kaam kar payegi.';
 try{
  if(isAutonomous){const result=await codeLearning.runLearningCycle();return'Offline evolution '+result.status+'. Public repos: '+result.sourcesRead+', files learned: '+result.filesRead+', skills created/updated: '+result.skillsCreated+', skipped: '+result.skipped+'.';}
  const lower=query.toLowerCase();const code=extractCode(query);const analysis=await analyzeInput(query).catch(()=>({intents:[],needsContext:true}));const intents=Array.isArray(analysis.intents)?analysis.intents:[];let predicted=null;try{predicted=await localTrainer.classifyIntent(query);}catch(_){}if(!intents.length&&predicted&&predicted.confidence>0.45)intents.push(predicted.intent);let reply='';let source='offline_retrieval';
  if(isGreeting(query)){reply='Namaste! Main PIKA hoon. Ab mera active response path local knowledge, deterministic tools, public web retrieval aur learned skills par chalta hai. Koi local ya cloud LLM call nahi hoti.';source='local_rule';}
  else if(/(evolve|evolution|learning loop|skill (banao|build|list)|public repositor|github repositor)/i.test(query)){
   const result=await codeLearning.runLearningCycle();const status=codeLearning.getLearningStatus();
   reply='PIKA offline code-learning cycle: '+result.status+'\nRepositories read: '+result.sourcesRead+'\nSource files indexed: '+result.filesRead+'\nSkills created/updated: '+result.skillsCreated+'\nTotal indexed files: '+status.indexedFiles+'\nAvailable skills: '+skills.getSkills().length;source='code_learning_loop';
  }else if(lower.includes('battery')||intents.includes('HARDWARE_SENSE')){
   const sensors=await runSensors(false).catch(()=>null);const battery=sensors&&sensors.powerVitals&&sensors.powerVitals.battery;
   reply=battery&&battery.status==='SUCCESS'?'Battery: '+battery.data.percentage+'%. Free RAM: '+(sensors.internalVitals?sensors.internalVitals.freeMemoryMB:'unknown')+' MB.':'Hardware sensor data abhi available nahi hai. Termux:API aur device permissions check karein.';source='hardware_sensor';
  }else if(/wifi.*(on|off|chalu|band)|torch|flashlight/i.test(query)){reply=await runDeviceCommand(query)||'Is device command ko pehchaan nahi paayi.';source='device_tool';}
  else if(code||/(review|audit|analy[sz]e|check).*(code|file|module)|code.*(review|audit|check)/i.test(query)){reply='LLM-free code analysis:\n'+analyzeCodeRequest(query,code||query);source='local_skill_runtime';}
  else{
   let selfResult=null;try{selfResult=await resolveWithSelfKnowledge(query);}catch(_){}
   if(selfResult&&selfResult.source==='self'&&selfResult.reply){reply=selfResult.reply;source='self_knowledge';}
   else{
    const localMemory=await omniSearch(query).catch(()=>null);const webPromise=searchPublicWeb(query,5).catch(()=>[]);const wikiPromise=searchWikipedia(query);const results=await webPromise;const wiki=await wikiPromise;const sections=[];
    if(localMemory){sections.push('PIKA local memory:\n'+clean(localMemory,2000));source='local_memory';}
    if(wiki&&wiki.extract){sections.push('Wikipedia summary: '+wiki.extract+'\nSource: '+wiki.url);if(source==='offline_retrieval')source='wikipedia_retrieval';}
    if(results.length){sections.push('Public web results:\n'+results.map((item,index)=>(index+1)+'. '+item.title+'\n'+(item.snippet||'No snippet available.')+'\nSource: '+item.url).join('\n\n'));if(source==='offline_retrieval')source='public_web_retrieval';}
    const relevantSkills=skills.findRelevantSkills(query,4);
    if(relevantSkills.length){sections.push('PIKA learned skill workflows:\n'+relevantSkills.map(skill=>'- '+skill.name+': '+(skill.workflow||[]).join(' -> ')).join('\n'));}
    const learned=skills.searchLearnedCode(query,4);
    if(learned.length){sections.push('Related code patterns indexed by PIKA:\n'+learned.map(item=>'- '+item.repository+'/'+item.path+' ['+(item.detectedCategories||[]).join(', ')+']'+(item.url?'\n  '+item.url:'')).join('\n'));}
    reply=sections.length?sections.join('\n\n'):'Mere local knowledge base aur public retrieval sources se is sawal ka reliable material nahi mila. Main bina source ke jawab gadhne ke bajay ise unresolved mark kar rahi hoon.';
   }
  }
  if(reply){
   await feedLearning(query);await queueIntentExample(query,intents);await logToVault({prompt:query,response:clean(reply,5000),intent:intents.join(','),source});
   const history=readJson(CHAT_HISTORY_FILE,[]);const list=Array.isArray(history)?history:[];
   list.push({role:'User',content:redact(query).slice(0,1200)},{role:'Pika',content:clean(reply,5000)});
   fs.writeFileSync(CHAT_HISTORY_FILE,JSON.stringify(list.slice(-60),null,2));
   try{trackAction('INTERACTION','router.js','source='+source+' | intent='+intents.join(','));}catch(_){}
  }
  return reply;
 }catch(error){try{trackAction('ROUTER_CRASH','router.js',error.message);}catch(_){}return'PIKA offline pipeline error: '+error.message;}
}
async function autonomousPulse(){const engine=require('./evolution_engine');const result=await engine.runEvolutionCycle();const structural=result.structural||{};return'Offline evolution: '+structural.status+' | repos='+structural.sourcesRead+' | files='+structural.filesRead+' | skills='+structural.skillsCreated+' | semantic concepts='+((result.semantic&&result.semantic.conceptsObserved)||0);}
async function executeNeuralTask(task){if(typeof task!=='function')throw new TypeError('executeNeuralTask expects a function');return task();}
let localTrainingTimer=null;
async function startPikaAwakening(){
 console.log('[PIKA VOICE] Server microphone recording and cloud transcription disabled. Browser voice input remains available.');
 if(!localTrainingTimer){
  const initial=setTimeout(()=>localTrainer.trainOmniBrain().catch(error=>console.warn('[LOCAL TRAIN]',error.message)),10000);
  if(typeof initial.unref==='function')initial.unref();
  localTrainingTimer=setInterval(()=>localTrainer.trainOmniBrain().catch(error=>console.warn('[LOCAL TRAIN]',error.message)),60*60*1000);
  if(typeof localTrainingTimer.unref==='function')localTrainingTimer.unref();
 }
 return false;
}
async function cloudEvolutionInfer(){throw new Error('LLM engines are disabled. Use deterministic offline skills and repository learning.');}
module.exports={processMessage,autonomousPulse,executeNeuralTask,startPikaAwakening,cloudEvolutionInfer,searchPublicWeb,searchWikipedia,runDeviceCommand};
