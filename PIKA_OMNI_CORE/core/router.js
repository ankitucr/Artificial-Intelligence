'use strict';
// PIKA Omni Router v3: zero local/cloud LLM. Deterministic cognition + retrieval + skills.
const fs=require('fs-extra');
const path=require('path');
const {execFile}=require('child_process');
require('dotenv').config();
const {analyzeInput}=require('./nlp_parser.js');
const {omniSearch}=require('./memory_manager.js');
const {runSensors}=require('./sensors.js');
const {trackAction}=require('../services/tracker.js');
const offline=require('./offline_cognition.js');
const {runLearningCycle}=require('../services/repo_learning_loop.js');
const {listSkills,executeSkill}=require('../services/skill_runtime.js');
const DATA_DIR=path.join(__dirname,'../data');
const HISTORY=path.join(DATA_DIR,'chat_history.json');
const VAULT=path.join(DATA_DIR,'dataset_vault.jsonl');
let taskQueue=Promise.resolve();
function executeNeuralTask(task){ // compatibility shim for older modules; deliberately no model/network client.
 return Promise.reject(new Error('LLM execution is disabled in PIKA Omni Offline mode.'));
}
async function logToDatasetVault(row){
 try{await fs.ensureDir(DATA_DIR);await fs.appendFile(VAULT,JSON.stringify({timestamp:new Date().toISOString(),...row})+'\n');}
 catch(e){console.warn('[VAULT]',e.message);}
}
async function executePhysicalCommands(text){
 const lower=String(text).toLowerCase();
 const run=(bin,args)=>new Promise(resolve=>execFile(bin,args,{timeout:5000},(err,stdout)=>resolve(err?null:stdout||'OK')));
 if(lower.includes('torch')||lower.includes('flashlight')){
  const state=/off|band|disable/.test(lower)?'off':'on';
  const result=await run('termux-torch',[state]);
  return result?('[ACTION] Torch '+state):'Torch command unavailable. Install Termux:API and grant permission.';
 }
 if(lower.includes('battery')||lower.includes('बैटरी')){
  const result=await run('termux-battery-status',[]);
  return result||'Battery status unavailable. Install Termux:API.';
 }
 return null;
}
function isGreeting(text){return /^(hi|hello|hey|namaste|नमस्ते|हेलो|हाय|kaise ho|कैसी हो)[!.? ]*$/i.test(text.trim());}
async function processMessage(userMessage,isAutonomous=false){
 const query=String(userMessage||'').trim();
 if(!query)return 'खाली संदेश मिला।';
 try{
  const analysis=await analyzeInput(query).catch(()=>({intents:['GENERAL_CHAT'],needsContext:true,entity:'',urgency:'normal'}));
  let history=await fs.readJson(HISTORY).catch(()=>[]);
  const context=history.slice(-8).map(m=>m.role+': '+m.content).join('\n');
  const physical=await executePhysicalCommands(query);
  let localMemory='';
  if(analysis.needsContext||/memory|yaad|history|pichle|पहले|याद/i.test(query))localMemory=await omniSearch(query).catch(()=> '');
  if(isAutonomous){
   const report=await runLearningCycle().catch(e=>({error:e.message}));
   return 'Autonomous learning cycle complete. Repositories studied: '+(report.repositories||0)+', files indexed: '+(report.files||0)+', skills catalogued: '+(report.skills||0)+'.';
  }
  if(isGreeting(query)){
   const reply='नमस्ते! मैं PIKA हूँ। मेरा current runtime पूरी तरह model-free है। मैं local memory, deterministic NLP, public web sources और learned tool-skills से काम करती हूँ।';
   await persist(query,reply,analysis,'greeting');return reply;
  }
  if(/list.*skills|show.*skills|skills.*dikhao|skills.*batao|मेरे skills|कौशल/i.test(query)){
   const skills=await listSkills();
   const reply=skills.length?'मेरे indexed skills:\n'+skills.map(s=>'- '+s.name+' ('+s.id+')').join('\n'):'अभी skill registry खाली है। Repository learning cycle चलने पर skills बनेंगी।';
   await persist(query,reply,analysis,'skill_registry');return reply;
  }
  if(/learn.*repos|github.*learn|repo.*study|evolution.*learn|repository.*scan/i.test(query)){
   const report=await runLearningCycle();
   const reply='Repository learning cycle: '+report.repositories+' repos, '+report.files+' source files, '+report.skills+' skill categories indexed. Errors: '+report.errors.length+'.';
   await persist(query,reply,analysis,'repo_learning');return reply;
  }
  const codeMatches=[...query.matchAll(/```(javascript|js|node|typescript|ts|python|py)?\s*([\s\S]*?)```/gi)];
  const codeBlocks=codeMatches.map(match=>match[2].trim()).filter(Boolean);
  const codeLanguage=String(codeMatches[0]?.[1]||'').toLowerCase();
  const skillMatch=query.match(/(?:run|use|execute)\s+skill\s+([a-z0-9_-]+)/i);
  let requestedSkill=skillMatch?skillMatch[1]:null;
  if(!requestedSkill&&codeBlocks.length){
   const lower=query.toLowerCase();
   if(codeLanguage==='python'||codeLanguage==='py'||/python code|python source|python file/.test(lower))requestedSkill='research_python_structure';
   else if(/validate|syntax|compile|check code/.test(lower))requestedSkill='research_validation';
   else if(/performance|slow|optimi[sz]|heavy code/.test(lower))requestedSkill='research_performance';
   else if(codeBlocks.length>=2&&/compare|diff|patch|before|after|evolution/.test(lower))requestedSkill='research_code_evolution';
   else if(/analy[sz]e|inspect|structure|functions|code/.test(lower))requestedSkill='research_ast_analysis';
  }
  if(requestedSkill){
   const skillInput={};
   if(['research_ast_analysis','research_validation','research_performance','research_python_structure'].includes(requestedSkill))skillInput.source=codeBlocks[0]||'';
   if(requestedSkill==='research_code_evolution'){skillInput.before=codeBlocks[0]||'';skillInput.after=codeBlocks[1]||'';}
   if(requestedSkill==='research_repository_research')skillInput.query=query.replace(/(?:run|use|execute)\s+skill\s+[a-z0-9_-]+/i,'').trim();
   if(requestedSkill==='research_continual_learning'){
    const raw=await fs.readFile(VAULT,'utf8').catch(()=> '');
    skillInput.records=raw.split('\n').filter(Boolean).slice(-1000).map(line=>{try{return JSON.parse(line);}catch(_){return null;}}).filter(Boolean);
   }
   const result=await executeSkill(requestedSkill,skillInput);
   const reply=result.success?JSON.stringify(result.result,null,2):'Skill execution unavailable: '+result.error;
   await persist(query,reply,analysis,'skill_runtime');return reply;
  }
  let sensorText='';
  if(analysis.intents?.includes('HARDWARE_SENSE')||/battery|ram|storage|device status|फोन की जानकारी/i.test(query)){
   const sensors=await runSensors(false).catch(()=>null);
   if(sensors)sensorText=JSON.stringify(sensors.powerVitals||sensors.internalVitals||sensors).slice(0,1800);
  }
  let evidence;
  if(localMemory){
   const local=await offline.localRecall(query,4);
   evidence={reply:'मेरी memory से मिला संदर्भ:\n'+String(localMemory).slice(0,5000),source:'memory',local,evidence:[]};
  }else evidence=await offline.answer(query);
  let reply=evidence.reply;
  if(physical)reply=physical+'\n\n'+reply;
  if(sensorText)reply+='\n\nDevice sensors:\n'+sensorText;
  if(context)reply+='\n\n[Session context retained locally; last messages: '+Math.min(8,history.length)+']';
  await persist(query,reply,analysis,evidence.source);
  return reply;
 }catch(error){trackAction('ROUTER_CRASH','router.js',error.message);return 'Offline cognition error: '+error.message;}
}
async function persist(query,reply,analysis,source){
 let history=await fs.readJson(HISTORY).catch(()=>[]);
 history.push({role:'User',content:query},{role:'Pika',content:reply});
 if(history.length>60)history=history.slice(-60);
 await fs.ensureDir(DATA_DIR);await fs.writeJson(HISTORY,history,{spaces:2});
 await logToDatasetVault({prompt:query,response:reply,intent:(analysis.intents||[]).join(','),source});
 trackAction('INTERACTION','router.js','offline source='+source);
}
async function autonomousPulse(){
 const report=await runLearningCycle();
 return 'Autonomous public-code learning: '+report.repositories+' repositories, '+report.files+' files, '+report.skills+' skills indexed.';
}
function startPikaAwakening(){
 console.log('[VOICE] Ambient microphone/cloud transcription disabled. Use explicit local UI input.');
 return false;
}
module.exports={processMessage,autonomousPulse,executeNeuralTask,startPikaAwakening,runLearningCycle};
