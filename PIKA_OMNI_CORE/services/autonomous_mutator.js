'use strict';
const { startPublicLearningLoop, runLearningCycle } = require('./public_code_learner');
let timer=null;
function startAutoEvolutionLoop(intervalMinutes=30){
 if(timer)return timer;
 console.log('[PIKA NATIVE EVOLUTION] Public-source skill learning loop online; no LLM clients.');
 timer=startPublicLearningLoop(intervalMinutes);
 return timer;
}
module.exports={startAutoEvolutionLoop,runAutoEvolution:runLearningCycle,runLearningCycle};
