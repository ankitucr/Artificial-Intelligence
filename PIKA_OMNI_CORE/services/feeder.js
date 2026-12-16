'use strict';
// Offline code feeder: parse supplied source files and extract structure, never model-generated summaries.
const fs=require('fs-extra'),path=require('path'),acorn=require('acorn');
const {trackAction}=require('./tracker');
const DATA=path.join(__dirname,'../data'),INPUT=path.join(DATA,'mass_train.txt'),VAULT=path.join(DATA,'dataset_vault.jsonl');
async function startFeeder(){
 if(!await fs.pathExists(INPUT))return {processed:0};
 const raw=await fs.readFile(INPUT,'utf8');const blocks=raw.split(/\n(?=\s*\x60\x60\x60)/);
 const results=[];
 for(const block of blocks){if(!block.trim())continue;try{const ast=acorn.parse(block,{ecmaVersion:'latest',sourceType:'unambiguous',allowHashBang:true});let funcs=0;const walk=n=>{if(!n||typeof n!=='object')return;if(/Function/.test(n.type))funcs++;for(const v of Object.values(n)){if(Array.isArray(v))v.forEach(walk);else if(v&&typeof v==='object')walk(v);}};walk(ast);results.push({type:'CODE_STRUCTURE_LEARNED',functions:funcs,chars:block.length,hash:require('crypto').createHash('sha256').update(block).digest('hex')});}catch(e){results.push({type:'CODE_PARSE_FAILURE',error:e.message,chars:block.length});}}
 await fs.ensureDir(DATA);for(const row of results)await fs.appendFile(VAULT,JSON.stringify({timestamp:new Date().toISOString(),...row})+'\n');
 await fs.writeFile(INPUT,'');trackAction('OFFLINE_FEEDER','mass_train.txt','Parsed '+results.length+' source blocks');
 return {processed:results.length};
}
module.exports={startFeeder};
