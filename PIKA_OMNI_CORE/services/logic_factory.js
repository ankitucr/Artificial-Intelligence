'use strict';
const fs=require('fs-extra');
const path=require('path');
const vm=require('vm');
const crypto=require('crypto');
const C={RESET:'\x1b[0m',GREEN:'\x1b[32m',YELLOW:'\x1b[33m',RED:'\x1b[31m',CYAN:'\x1b[36m',BOLD:'\x1b[1m'};
const CONFIG={MODE:'NATIVE_ONLY',LLM_ENABLED:false,SELF_EVOLUTION:{ENABLED:false},CACHE_ENABLED:true};
const cognitiveCache=new Map();
const taskQueue=[];
function banner(message){process.stdout.write('[PIKA NATIVE] '+message+'\n');}
function engineLog(message){process.stdout.write('[PIKA NATIVE] '+message+'\n');}
function extractCode(value){return String(value||'').replace(/^\s*\x60{3}[^\n]*\n?/,'').replace(/\x60{3}\s*$/,'').trim();}
function parseJSON(value){const text=String(value||'');const start=text.indexOf('{');const end=text.lastIndexOf('}');if(start<0||end<start)throw new Error('No JSON object');return JSON.parse(text.slice(start,end+1));}
function parseFunctions(source){
 const result=new Map();const re=/(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/g;let m;
 while((m=re.exec(String(source||'')))!==null){const start=re.lastIndex;let depth=1,i=start;for(;i<source.length&&depth;i++){if(source[i]==='{')depth++;else if(source[i]==='}')depth--;}result.set(m[1],{name:m[1],body:source.slice(start,i-1),start:m.index,end:i});}
 return result;
}
function scoreSelfSource(source){
 const text=String(source||'');const functions=(text.match(/\bfunction\s+[A-Za-z_$][\w$]*\s*\(/g)||[]).length;
 const comments=(text.match(/\/\/|\/\*/g)||[]).length;
 const unsafe=(text.match(/\beval\s*\(|new Function\s*\(|child_process\.exec\s*\(/g)||[]).length;
 return Math.max(0,Math.min(100,35+Math.min(functions,15)*2+Math.min(comments,20)-unsafe*25+(text.includes("'use strict'")?5:0)));
}
async function validateToolInSandbox(source){
 try{new vm.Script(String(source||''),{timeout:1000});return {success:true,layer:'syntax',securityScore:scoreSelfSource(source)};}
 catch(error){return {success:false,layer:'syntax',error:error.message};}
}
async function backupFile(filePath){
 try{const dir=path.join(__dirname,'../backups');await fs.ensureDir(dir);const target=path.join(dir,path.basename(filePath)+'.native-'+Date.now()+'.bak');await fs.copy(filePath,target);return {success:true,backupPath:target};}
 catch(error){return {success:false,error:error.message};}
}
function disabled(name){return async()=>{throw new Error(name+' disabled: PIKA runs without local or cloud LLMs');};}
const cognitiveFallback=disabled('cognitiveFallback');
const askOllama=disabled('askOllama');
const askGroq=disabled('askGroq');
const mutateOneFunction=disabled('mutateOneFunction');
const generateTool=async()=>({success:false,reason:'LLM-free native mode does not synthesize arbitrary source files'});
const selfEvolve=async()=>({success:false,reason:'arbitrary source mutation disabled; use native skill learning'});
const cognitiveEngine=cognitiveFallback;
async function internetSearch(query){return 'Use native public research via core/router.searchPublicWeb for: '+String(query||'');}
async function searchDDG(query){return internetSearch(query);}
async function searchSearx(query){return internetSearch(query);}
async function backupSource(filePath){return backupFile(filePath);}
function printStatus(){banner('LLM_ENABLED=false | MODE=NATIVE_ONLY');}
module.exports={CONFIG,C,banner,engineLog,cognitiveCache,taskQueue,cognitiveEngine,cognitiveFallback,askOllama,askGroq,generateTool,selfEvolve,mutateOneFunction,parseFunctions,scoreSelfSource,validateToolInSandbox,backupFile,backupSource,extractCode,parseJSON,internetSearch,searchDDG,searchSearx,printStatus,applyMutation:()=>null,readSelfSource:async p=>fs.readFile(p,'utf8'),saveEvolutionLog:async()=>({success:false,reason:'disabled'})};
