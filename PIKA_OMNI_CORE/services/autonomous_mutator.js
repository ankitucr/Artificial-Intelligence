'use strict';
// Compatibility facade: automatic public-code learning only. No model-driven source mutation.
const {startRepoLearningLoop,runLearningCycle}=require('./repo_learning_loop');
function startAutoEvolutionLoop(intervalMinutes=360){
 console.log('[PIKA EVOLUTION] Model-free repository learning loop enabled.');
 return startRepoLearningLoop({intervalMinutes});
}
async function runAutoEvolution(){return runLearningCycle();}
module.exports={startAutoEvolutionLoop,runAutoEvolution,getMutationLevel:()=>1,getMetrics:()=>({mode:'offline-learning',sourceMutation:'disabled'}),MUTATION_STRATEGIES:{1:{name:'RESEARCH_AND_SKILL_LEARNING'}}};
