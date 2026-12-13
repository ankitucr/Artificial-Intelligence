'use strict';

// Deterministic offline conversation/debate utility. No Groq or other LLM.
const fs = require('fs');
const path = require('path');
const { searchLearnedCode } = require('../services/skill_runtime');

const DATA_DIR = path.join(__dirname, '../data');
const HISTORY_FILE = path.join(DATA_DIR, 'offline_debate_history.json');

const TOPICS = [
  'reliable software evolution',
  'memory and retrieval design',
  'safe autonomous learning',
  'mobile interface performance',
  'testing and system reliability'
];

function loadHistory() {
  try { return JSON.parse(fs.readFileSync(HISTORY_FILE, 'utf8')); } catch (_) { return []; }
}
function saveHistory(history) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const temp = HISTORY_FILE + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(history.slice(-100), null, 2));
  fs.renameSync(temp, HISTORY_FILE);
}
function localTurn(topic, previous) {
  const evidence = searchLearnedCode(topic, 4);
  const evidenceText = evidence.map(item => item.repository + '/' + item.path).join(', ');
  if (previous) {
    return 'Counterpoint: the design must be judged by tests, operational cost and rollback behavior, not by the number of modules. Evidence to inspect: ' +
      (evidenceText || 'no matching public-code patterns indexed yet.');
  }
  return 'Position: ' + topic + ' should be improved incrementally, with measurable tests and reusable skills. Related indexed source: ' +
    (evidenceText || 'no matching public-code patterns indexed yet.');
}
async function startDebate(topic) {
  const history = loadHistory();
  const selected = String(topic || TOPICS[history.length % TOPICS.length]);
  const first = localTurn(selected, false);
  const second = localTurn(selected, true);
  const record = { topic: selected, timestamp: new Date().toISOString(), positions: [first, second], mode: 'deterministic-offline' };
  history.push(record);
  saveHistory(history);
  console.log('[PIKA OFFLINE DEBATE] ' + selected);
  console.log('[PIKA POSITION] ' + first);
  console.log('[PIKA COUNTERPOINT] ' + second);
  return record;
}

if (require.main === module) {
  startDebate(process.argv.slice(2).join(' ') || undefined)
    .catch(error => { console.error('[PIKA DEBATE]', error.message); process.exitCode = 1; });
}
module.exports = { startDebate, localTurn };
