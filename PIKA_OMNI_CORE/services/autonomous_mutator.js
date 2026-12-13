'use strict';

// Compatibility facade: the continuous learner replaces LLM-backed code mutation.
// Learning, indexing and skill registration run without owner approval.
const learner = require('./code_learning_loop');

let started = false;
let lastCycle = null;

async function runAutoEvolution() {
  lastCycle = await learner.runLearningCycle();
  return lastCycle;
}

function startAutoEvolutionLoop(intervalMinutes) {
  if (started) return true;
  started = true;
  learner.startCodeLearningLoop(intervalMinutes || 15);
  console.log('[PIKA EVOLUTION] LLM-free code learning and skill synthesis enabled.');
  return true;
}

function stopAutoEvolutionLoop() {
  learner.stopCodeLearningLoop();
  started = false;
}

function getEvolutionMetrics() {
  return {
    mode: 'offline-code-learning',
    loopStarted: started,
    lastCycle,
    status: learner.getLearningStatus()
  };
}

module.exports = {
  startAutoEvolutionLoop,
  stopAutoEvolutionLoop,
  runAutoEvolution,
  getEvolutionMetrics,
  getMutationLevel: () => 1,
  MUTATION_STRATEGIES: Object.freeze({
    1: { name: 'OFFLINE_LEARNING', description: 'Repository study, code pattern extraction and declarative skill synthesis', weight: 1, focus: 'retrieval, validation, reusable skills' }
  })
};
