'use strict';
const fs=require('fs-extra');
const path=require('path');
const DATA=process.env.PIKA_DATA_DIR||path.join(__dirname,'../data');
const GENERATED=path.join(DATA,'generated_skills');
const HEALTH_LOG=path.join(DATA,'skill_health.jsonl');

const FIXTURES={
 research_ast_analysis:{file:'health.js',source:'function ready(){ return true; } const run=async()=>await Promise.resolve(1);'},
 research_validation:{file:'health.mjs',source:'import { readFile } from "node:fs/promises"; await Promise.resolve(); export const ok=true;'},
 research_code_evolution:{file:'health.js',before:'function ready(){ return false; }',after:'function ready(){ return true; }'},
 research_continual_learning:{records:[{text:'incremental learning memory skill orchestration'},{text:'learning skill memory evaluation feedback'}]},
 research_repository_research:{sources:[{repo:'health/example',file:'src/agent.py',url:'https://example.invalid/agent.py',tags:['agent','learning']}],query:'health'},
 research_performance:{file:'health.js',source:'const fs=require("fs"); async function read(){ for(let i=0;i<2;i++){ await Promise.resolve(i); fs.readFileSync("x"); } }'},
 research_python_structure:{file:'health.py',source:'import os\ndef load():\n    return os.getcwd()\nclass Worker:\n    pass'},
 research_python_api_surface:{file:'health.py',source:'import os\ndef load():\n    return os.getcwd()\nclass Worker:\n    pass'},
 research_js_async_flow:{file:'health.mjs',source:'import {readFile} from "node:fs/promises"; await readFile("x"); export async function load(){ await Promise.resolve(1); }'},
 research_test_surface:{file:'health.test.js',source:'const test=require("node:test"); test("works",()=>{ assert(true); });'},
 research_api_contract:{file:'routes.js',source:"const router=require('express').Router(); router.get('/health',handler);"},
 research_security_surface:{file:'unsafe.py',source:'import subprocess\nsubprocess.run(command, shell=True)\nvalue = eval(user_input)'},
 research_dependency_surface:{file:'imports.py',source:'import os\nfrom pathlib import Path\nimport requests'},
 research_config_surface:{file:'config.js',source:"const key=process.env.API_KEY; const region=process.env['AWS_REGION'];"},
 research_documentation_surface:{file:'README.md',source:['# PIKA Agent','','## Usage','See [guide](https://example.invalid/guide).','','~~~js','run();','~~~'].join('\n')},
 research_manifest_surface:{file:'package.json',source:'{"name":"fixture","dependencies":{"acorn":"1"},"scripts":{"test":"node --test"}}'},
 composite_code_risk_profile:{file:'service.js',source:"const express=require('express');\nconst key=process.env.API_KEY;\nconst out=eval(userCode);\nconst cp=require('child_process');"},
 composite_service_blueprint:{file:'server.js',source:"const express=require('express');\nconst router=express.Router();\nrouter.get('/health',handler);\nconst port=process.env.PORT;"}
};
function validateHealthResult(id,result){
 if(!result||result.success!==true||!result.result)return{passed:false,reason:result?.error||'Skill did not return a successful structured result'};
 const value=result.result;
 const minimums={
  research_ast_analysis:Number(value.functionCount)>=1,
  research_validation:value.valid===true,
  research_code_evolution:value.candidateSyntaxValid===true&&value.sourceMutationApplied===false,
  research_continual_learning:Number(value.records)>=2&&Array.isArray(value.concepts)&&value.concepts.length>0,
  research_repository_research:Number(value.indexedSources)>=1&&Number(value.matched)>=1,
  research_performance:Number(value.functions)>=1&&Number(value.loops)>=1&&Number(value.awaits)>=1,
  research_python_structure:Number(value.functionCount)>=1&&Number(value.classCount)>=1,
  research_python_api_surface:Number(value.symbolCount)>=2,
  research_js_async_flow:Number(value.asyncFunctionCount)>=1&&Number(value.awaitCount)>=2,
  research_test_surface:Number(value.testCaseSignals)>=1&&Number(value.assertionSignals)>=1,
  research_api_contract:Number(value.routeCount)>=1,
  research_security_surface:Number(value.securitySignals)>=1,
  research_dependency_surface:Number(value.dependencyCount)>=2,
  research_config_surface:Number(value.environmentVariableCount)>=2,
  research_documentation_surface:Number(value.headingCount)>=2&&Number(value.codeFenceCount)>=1,
  research_manifest_surface:value.validJson===true&&Number(value.sectionCount)>=2&&value.valuesExposed===false,
  composite_code_risk_profile:value.riskLevel!=='low'&&Number(value.securitySignals)>=1&&Number(value.externalDependencies)>=1&&Number(value.environmentVariables)>=1&&Array.isArray(value.constituentsUsed)&&value.constituentsUsed.length===3,
  composite_service_blueprint:value.kind==='service'&&Number(value.routeCount)>=1&&Number(value.dependencyCount)>=1&&Array.isArray(value.constituentsUsed)&&value.constituentsUsed.length>=2
 };
 if(Object.prototype.hasOwnProperty.call(minimums,id)&&!minimums[id])return{passed:false,reason:'Capability-specific output assertion failed'};
 return{passed:true,reason:null};
}
async function runSkillHealthSweep(registry,options={}){
 const skills=Array.isArray(registry?.skills)?registry.skills:[];
 const events=[],startedAt=new Date().toISOString();
 await fs.ensureDir(DATA);
 for(const skill of skills){
  const modulePath=path.join(GENERATED,skill.id+'.js');
  if(!await fs.pathExists(modulePath)){
   const event={at:new Date().toISOString(),skill:skill.id,passed:false,skipped:true,duration_ms:0,reason:'compiled module is missing'};
   events.push(event);
   console.log('[PIKA LEARN][SKILL-HEALTH][MISSING] '+skill.id+' | '+event.reason);
   continue;
  }
  const input=FIXTURES[skill.id];
  if(!input){
   const event={at:new Date().toISOString(),skill:skill.id,passed:false,skipped:true,duration_ms:0,reason:'no health fixture registered for this skill'};
   events.push(event);
   console.log('[PIKA LEARN][SKILL-HEALTH][NO-FIXTURE] '+skill.id);
   continue;
  }
  const started=Date.now();
  try{
   delete require.cache[require.resolve(modulePath)];
   const result=await require(modulePath).run({...input});
   const checked=validateHealthResult(skill.id,result);
   const event={at:new Date().toISOString(),skill:skill.id,passed:checked.passed,skipped:false,duration_ms:Date.now()-started,summary:JSON.stringify(result?.result||{}).slice(0,400),reason:checked.reason};
   events.push(event);
   skill.last_health_check_at=event.at;
   skill.last_health_result=event.passed?'passed':'failed';
   const colour=event.passed?'\x1b[38;5;82m':'\x1b[38;5;196m';
   const line='[PIKA LEARN][SKILL-HEALTH]['+(event.passed?'PASS':'FAIL')+'] '+skill.id+' | '+event.duration_ms+'ms'+(event.reason?' | '+event.reason:'');
   console.log(process.env.NO_COLOR!==undefined?line:colour+line+'\x1b[0m');
   await fs.appendFile(HEALTH_LOG,JSON.stringify(event)+'\n');
  }catch(error){
   const event={at:new Date().toISOString(),skill:skill.id,passed:false,skipped:false,duration_ms:Date.now()-started,reason:error.message};
   events.push(event);
   skill.last_health_check_at=event.at;
   skill.last_health_result='failed';
   const line='[PIKA LEARN][SKILL-HEALTH][FAIL] '+skill.id+' | '+error.message;
   console.log(process.env.NO_COLOR!==undefined?line:'\x1b[38;5;196m'+line+'\x1b[0m');
   await fs.appendFile(HEALTH_LOG,JSON.stringify(event)+'\n');
  }
 }
 return{started_at:startedAt,checked:events.filter(item=>!item.skipped).length,passed:events.filter(item=>item.passed).length,failed:events.filter(item=>!item.skipped&&!item.passed).length,skipped:events.filter(item=>item.skipped).length,events};
}
module.exports={runSkillHealthSweep,validateHealthResult,FIXTURES};
