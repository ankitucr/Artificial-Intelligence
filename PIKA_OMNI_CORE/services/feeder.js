'use strict';

// Offline feeder: local parsing and skill extraction only. No API/LLM calls.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const learner = require('./code_learning_loop');
const skillRuntime = require('./skill_runtime');
const { trackAction } = require('./tracker');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const MASS_TRAIN_FILE = path.join(DATA_DIR, 'mass_train.txt');
const CODE_VAULT_FILE = path.join(DATA_DIR, 'code_vault.json');
let running = false;

function hash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}
function splitBlocks(rawText) {
  const marker = String.fromCharCode(96).repeat(3);
  const blocks = [];
  let cursor = 0;
  while (cursor < rawText.length) {
    const start = rawText.indexOf(marker, cursor);
    if (start < 0) break;
    const languageEnd = rawText.indexOf('\n', start + marker.length);
    if (languageEnd < 0) break;
    const end = rawText.indexOf(marker, languageEnd + 1);
    if (end < 0) break;
    const language = rawText.slice(start + marker.length, languageEnd).trim() || 'text';
    const code = rawText.slice(languageEnd + 1, end).trim();
    if (code.length > 10) blocks.push({ language, code });
    cursor = end + marker.length;
  }
  if (!blocks.length && rawText.trim().length > 10) blocks.push({ language: 'text', code: rawText.trim() });
  return blocks;
}
async function startFeeder() {
  if (running) return { status: 'busy', learned: 0, skills: 0 };
  running = true;
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    if (!fs.existsSync(MASS_TRAIN_FILE)) return { status: 'idle', learned: 0, skills: 0 };
    const rawText = fs.readFileSync(MASS_TRAIN_FILE, 'utf8');
    if (!rawText.trim()) return { status: 'idle', learned: 0, skills: 0 };

    const blocks = splitBlocks(rawText);
    const vault = (() => {
      try { return JSON.parse(fs.readFileSync(CODE_VAULT_FILE, 'utf8')); } catch (_) { return {}; }
    })();
    const seen = new Set();
    const metrics = { status: 'running', sourcesRead: 0, filesRead: 0, skillsCreated: 0, skipped: 0, errors: [] };
    let learned = 0;

    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      const symbols = skillRuntime.analyzeSource(block.code);
      const digest = hash(block.code);
      const relativePath = 'mass_train.txt#block-' + (i + 1) + '.' + block.language.replace(/[^a-z0-9_-]/gi, '');
      await learner.ingestSource({
        repository: 'USER_SUPPLIED_CODE',
        path: relativePath,
        url: null,
        blobSha: digest,
        text: block.code,
        symbols
      }, seen, metrics);

      const key = digest.slice(0, 20);
      vault[key] = {
        language: block.language,
        digest,
        path: relativePath,
        symbols,
        receivedAt: new Date().toISOString(),
        code: block.code.slice(0, 50000),
        executed: false
      };
      learned++;
    }

    const boundedVault = Object.fromEntries(Object.entries(vault).slice(-500));
    const temp = CODE_VAULT_FILE + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(boundedVault, null, 2));
    fs.renameSync(temp, CODE_VAULT_FILE);
    fs.writeFileSync(MASS_TRAIN_FILE, '', 'utf8');
    try { trackAction('FEEDER_SUCCESS', 'mass_train.txt', 'Locally indexed ' + learned + ' code/text blocks; skills=' + metrics.skillsCreated); } catch (_) {}
    console.log('[PIKA FEEDER] Offline blocks learned=' + learned + ', skills=' + metrics.skillsCreated);
    return { status: 'completed', learned, skills: metrics.skillsCreated, errors: metrics.errors };
  } catch (error) {
    try { trackAction('FEEDER_ERROR', 'mass_train.txt', error.message); } catch (_) {}
    console.error('[PIKA FEEDER] Offline ingest failed:', error.message);
    return { status: 'failed', error: error.message };
  } finally {
    running = false;
  }
}
module.exports = { startFeeder, splitBlocks };
