'use strict';
// Offline deterministic code factory. No LLM, Ollama, Groq or remote code generation.
const fs=require('fs-extra'),path=require('path'),vm=require('vm');
const ROOT=path.resolve(__dirname,'..'),BACKUPS=path.join(ROOT,'backups');
function scoreSelfSource(source){return Math.min(100,Math.round((String(source).match(/function|=>|class/g)||[]).length*2+String(source).length/500));}
async function validateToolInSandbox(source){try{new vm.Script(String(source));return {success:true,score:scoreSelfSource(source)};}catch(e){return {success:false,error:e.message};}}
async function generateTool(actionName,description,targetFile=null){
 return {success:false,error:'Autonomous arbitrary code generation is disabled without a code model. Use the public-repository skill learner and deterministic templates.'};
}
async function selfEvolve(){const {runLearningCycle}=require('./repo_learning_loop');return {success:true,mode:'offline-research',report:await runLearningCycle()};}
async function internetSearch(query){const {publicResearch}=require('../core/offline_cognition');return publicResearch(query);}
module.exports={generateTool,validateToolInSandbox,scoreSelfSource,selfEvolve,internetSearch};
