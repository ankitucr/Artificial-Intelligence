'use strict';

// Semantic and structural evolution in Offline Edition.
// This engine learns concepts and reusable skills. It does not rewrite live source files.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const learner = require('../services/code_learning_loop');
const { trackAction } = require('../services/tracker');

const DATA_DIR = path.join(__dirname, '../data');
const PENDING_FILE = path.join(DATA_DIR, 'pending_learning.json');
const CONFIG_FILE = path.join(DATA_DIR, 'semantic_config.json');
const BACKUP_DIR = path.join(__dirname, '../backups');
const LOCK_FILE = path.join(DATA_DIR, 'mutation_lock.json');

const TECH_TERMS = new Set([
  'javascript','typescript','python','node','nodejs','api','server','database',
  'json','termux','flutter','dart','git','github','socket','network','security',
  'algorithm','compiler','parser','memory','learning','evolution','skill','agent',
  'planner','workflow','sandbox','testing','validation','rollback','mutation',
  'html','css','performance','async','promise','module','function','class'
]);
const ACTION_TERMS = new Set([
  'build','create','fix','read','write','search','learn','analyze','test','validate',
  'improve','optimize','debug','compare','review','fetch','parse','store','route',
  'execute','plan','evolve','deploy','render','reduce','cache','index'
]);

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}
function atomicWrite(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp-' + process.pid;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(temp, file);
}
function normalizeTokens(text) {
  return String(text || '').toLowerCase().match(/[a-z][a-z0-9_+#.-]{2,}/g) || [];
}
async function acquireMutationLock(owner) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    const fd = fs.openSync(LOCK_FILE, 'wx');
    fs.writeFileSync(fd, JSON.stringify({ owner: owner || 'offline_evolution', timestamp: Date.now(), pid: process.pid }));
    fs.closeSync(fd);
    return true;
  } catch (error) {
    if (error.code === 'EEXIST') {
      const lock = readJson(LOCK_FILE, null);
      if (lock && Date.now() - Number(lock.timestamp || 0) > 15 * 60 * 1000) {
        try { fs.unlinkSync(LOCK_FILE); } catch (_) {}
        return acquireMutationLock(owner);
      }
    }
    return false;
  }
}
async function releaseMutationLock() {
  try {
    const lock = readJson(LOCK_FILE, null);
    if (lock && lock.pid === process.pid) fs.unlinkSync(LOCK_FILE);
  } catch (_) {}
}
async function evolve() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const pending = readJson(PENDING_FILE, []);
  const phrases = Array.isArray(pending) ? pending : [];
  const config = readJson(CONFIG_FILE, {
    tech_core: {}, action: {}, weights: { default: 1, learning_rate: 0.05 }, synapses: 0
  });
  config.tech_core = config.tech_core || {};
  config.action = config.action || {};
  config.weights = config.weights || { default: 1, learning_rate: 0.05 };
  const rate = Math.max(0.005, Math.min(0.1, Number(config.weights.learning_rate) || 0.05));
  const techFound = new Set();
  const actionFound = new Set();

  for (const phrase of phrases) {
    for (const token of normalizeTokens(phrase)) {
      if (TECH_TERMS.has(token)) techFound.add(token);
      if (ACTION_TERMS.has(token)) actionFound.add(token);
    }
  }

  const update = (bucket, words) => {
    for (const word of words) {
      const prior = bucket[word] || { confidence: 0.1, observations: 0 };
      prior.observations = (Number(prior.observations) || 0) + 1;
      prior.confidence = Math.min(1, (Number(prior.confidence) || 0.1) + rate);
      prior.lastSeen = new Date().toISOString();
      bucket[word] = prior;
    }
  };
  update(config.tech_core, techFound);
  update(config.action, actionFound);
  config.synapses = Object.keys(config.tech_core).length + Object.keys(config.action).length;
  config.updatedAt = new Date().toISOString();

  if (fs.existsSync(CONFIG_FILE)) {
    const old = fs.readFileSync(CONFIG_FILE);
    const backup = path.join(BACKUP_DIR, 'semantic_config.' + Date.now() + '.bak');
    fs.writeFileSync(backup, old);
    const backups = fs.readdirSync(BACKUP_DIR)
      .filter(name => /^semantic_config\.\d+\.bak$/.test(name))
      .sort().reverse();
    for (const stale of backups.slice(30)) {
      try { fs.unlinkSync(path.join(BACKUP_DIR, stale)); } catch (_) {}
    }
  }
  atomicWrite(CONFIG_FILE, config);

  const remaining = phrases.filter(phrase => !normalizeTokens(phrase).some(token => TECH_TERMS.has(token) || ACTION_TERMS.has(token))).slice(-1000);
  atomicWrite(PENDING_FILE, remaining);
  const summary = {
    conceptsObserved: techFound.size + actionFound.size,
    technologyTerms: [...techFound],
    actionTerms: [...actionFound],
    pendingConsumed: phrases.length,
    synapses: config.synapses,
    updatedAt: config.updatedAt
  };
  try { trackAction('COGNITIVE_EVOLUTION', 'semantic_config.json', JSON.stringify(summary)); } catch (_) {}
  return summary;
}
async function runEvolutionCycle() {
  const semantic = await evolve();
  const structural = await learner.runLearningCycle();
  return { semantic, structural, mode: 'offline-declarative-evolution' };
}

if (require.main === module) {
  runEvolutionCycle()
    .then(result => console.log(JSON.stringify(result, null, 2)))
    .catch(error => { console.error('[PIKA EVOLUTION]', error); process.exitCode = 1; });
}

module.exports = { evolve, runEvolutionCycle, acquireMutationLock, releaseMutationLock };
