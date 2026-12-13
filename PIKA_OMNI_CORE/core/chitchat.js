'use strict';
// Legacy module retained for compatibility; model-backed debate loop removed.
const {answer}=require('./offline_cognition');
async function startDebate(){console.log('[PIKA] Legacy debate disabled: no LLM runtime is configured.');return false;}
async function respond(text){const result=await answer(text);return result.reply;}
module.exports={startDebate,respond};
