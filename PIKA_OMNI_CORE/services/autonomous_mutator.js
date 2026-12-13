'use strict';

// Compatibility facade for the existing server boot sequence.
// This loop continuously ingests public code, learns semantics and builds skills.
const engine = require('../core/evolution_engine');
let intervalHandle = null;
let inFlight = false;
let lastCycle = null;

async function runAutoEvolution() {
  if (inFlight) return { status: 'busy', lastCycle };
  inFlight = true;
  try {
    lastCycle = await engine.runEvolutionCycle();
    return lastCycle;
  } finally {
    inFlight = false;
  }
}

function startAutoEvolutionLoop(intervalMinutes) {
  if (intervalHandle) return intervalHandle;
  const minutes = Math.max(5, Math.min(240, Number(intervalMinutes) || 15));
  runAutoEvolution().catch(error => console.error('[PIKA EVOLUTION]', error.message));
  intervalHandle = setInterval(() => {
    runAutoEvolution().catch(error => console.error('[PIKA EVOLUTION]', error.message));
  }, minutes * 60 * 1000);
  if (typeof intervalHandle.unref === 'function') intervalHandle.unref();
  console.log('[PIKA EVOLUTION] LLM-free semantic + public-code learning loop active every ' + minutes + ' minutes.');
  return intervalHandle;
}

function stopAutoEvolutionLoop() {
  if (intervalHandle) clearInterval(intervalHandle);
  intervalHandle = null;
}

function getEvolutionMetrics() {
  return {
    mode: 'offline-semantic-and-code-learning',
    loopStarted: !!intervalHandle,
    inFlight,
    lastCycle,
    status: engine.runEvolutionCycle ? 'ready' : 'unavailable'
  };
}

module.exports = {
  startAutoEvolutionLoop,
  stopAutoEvolutionLoop,
  runAutoEvolution,
  getEvolutionMetrics,
  getMutationLevel: () => 1,
  MUTATION_STRATEGIES: Object.freeze({
    1: { name: 'OFFLINE_LEARNING', description: 'Semantic learning, public repository study and skill synthesis', weight: 1, focus: 'local retrieval, code patterns, test plans' }
  })
};
