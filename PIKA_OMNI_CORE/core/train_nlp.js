'use strict';

// Deterministic local intent training. No local or cloud language model is used.
const natural = require('natural');
const fs = require('fs-extra');
const path = require('path');
const { trackAction } = require('../services/tracker.js');

const DATA_DIR = path.join(__dirname, '../data');
const DATA_FILE = path.join(DATA_DIR, 'training_data.json');
const CONFIG_PATH = path.join(DATA_DIR, 'semantic_config.json');
const DATASET_VAULT = path.join(DATA_DIR, 'dataset_vault.jsonl');
const BAYES_MODEL = path.join(DATA_DIR, 'pika_brain_bayes.json');
const LOGISTIC_MODEL = path.join(DATA_DIR, 'pika_brain_logistic.json');

let bayesCache = null;
let logisticCache = null;
let modelLoadPromise = null;

const BASIC_DATA = [
  { text: 'hello how are you', intent: 'GENERAL_CHAT' },
  { text: 'kya haal hai', intent: 'GENERAL_CHAT' },
  { text: 'namaste pika', intent: 'GENERAL_CHAT' },
  { text: 'code likho', intent: 'CORE_MUTATION' },
  { text: 'code review karo', intent: 'CODE_REVIEW' },
  { text: 'build a function', intent: 'CORE_MUTATION' },
  { text: 'fix this bug', intent: 'SYSTEM_DIAGNOSTIC' },
  { text: 'battery check karo', intent: 'HARDWARE_SENSE' },
  { text: 'search karo internet par', intent: 'WEB_INTEL' },
  { text: 'github repository scan karo', intent: 'CODE_LEARNING' },
  { text: 'evolution aur skills sikho', intent: 'CODE_LEARNING' },
  { text: 'ui smooth karo', intent: 'UI_OPTIMIZATION' }
];

function normalize(value) {
  return String(value || '').toLowerCase().replace(/\s+/g, ' ').trim();
}
function applySynapticWeights(text, config) {
  const words = normalize(text).split(' ');
  const output = [];
  for (const word of words) {
    if (!word) continue;
    output.push(word);
    const tech = config.tech_core && config.tech_core[word];
    const action = config.action && config.action[word];
    const confidence = Math.max(Number(tech && tech.confidence) || 0, Number(action && action.confidence) || 0);
    if (confidence >= 0.8) output.push(word);
  }
  return output.join(' ');
}
function deterministicVariations(text) {
  const swaps = [
    [/\bplease\b/gi, ''],
    [/\bkindly\b/gi, ''],
    [/\bmake\b/gi, 'create'],
    [/\bcreate\b/gi, 'build'],
    [/\bfix\b/gi, 'repair'],
    [/\bcheck\b/gi, 'inspect'],
    [/\bshow\b/gi, 'display'],
    [/\bsearch\b/gi, 'find'],
    [/\blearn\b/gi, 'study']
  ];
  const variants = new Set();
  variants.add(normalize(text));
  for (const pair of swaps) {
    const candidate = normalize(String(text).replace(pair[0], pair[1]));
    if (candidate && candidate !== normalize(text)) variants.add(candidate);
    if (variants.size >= 5) break;
  }
  return [...variants].slice(0, 5);
}
function mergeVault(trainingData) {
  if (!fs.existsSync(DATASET_VAULT)) return trainingData;
  const known = new Set(trainingData.map(item => normalize(item.text) + '|' + item.intent));
  const raw = fs.readFileSync(DATASET_VAULT, 'utf8');
  let additions = 0;
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      const text = record.prompt || record.concept || record.raw_input;
      const intent = record.intent || (record.type === 'ARCHIVED_COGNITION' ? 'KNOWLEDGE_EXTRACTION' : null);
      if (typeof text !== 'string' || text.length < 4 || text.length > 240 || !intent) continue;
      const key = normalize(text) + '|' + intent;
      if (known.has(key)) continue;
      trainingData.push({ text: normalize(text), intent });
      known.add(key);
      additions++;
    } catch (_) {}
  }
  console.log('[LOCAL TRAIN] Added vault records: ' + additions);
  return trainingData;
}
function saveClassifier(classifier, target) {
  return new Promise((resolve, reject) => {
    classifier.save(target, error => error ? reject(error) : resolve());
  });
}
async function trainOmniBrain(options = {}) {
  fs.ensureDirSync(DATA_DIR);
  let trainingData = await fs.readJson(DATA_FILE).catch(() => BASIC_DATA.slice());
  if (!Array.isArray(trainingData)) trainingData = BASIC_DATA.slice();
  const known = new Set(trainingData.map(item => normalize(item.text) + '|' + item.intent));
  for (const item of BASIC_DATA) {
    const key = normalize(item.text) + '|' + item.intent;
    if (!known.has(key)) {
      trainingData.push(item);
      known.add(key);
    }
  }
  const config = await fs.readJson(CONFIG_PATH).catch(() => ({ tech_core: {}, action: {} }));
  if (options.includeVault !== false) trainingData = mergeVault(trainingData);
  trainingData = trainingData.slice(-10000);
  const bayes = new natural.BayesClassifier();
  const logistic = new natural.LogisticRegressionClassifier();

  for (const item of trainingData) {
    if (!item || !item.text || !item.intent) continue;
    const text = applySynapticWeights(item.text, config);
    bayes.addDocument(text, item.intent);
    logistic.addDocument(text, item.intent);
  }

  const started = Date.now();
  bayes.train();
  logistic.train();
  await Promise.all([
    saveClassifier(bayes, BAYES_MODEL),
    saveClassifier(logistic, LOGISTIC_MODEL),
    fs.writeJson(DATA_FILE, trainingData, { spaces: 2 })
  ]);
  bayesCache = bayes;
  logisticCache = logistic;
  modelLoadPromise = null;
  const summary = { trainingRecords: trainingData.length, elapsedMs: Date.now() - started, localOnly: true };
  try { trackAction('MODEL_TRAINED', 'local-intent-classifiers', JSON.stringify(summary)); } catch (_) {}
  console.log('[LOCAL TRAIN] Intent classifiers trained: ' + summary.trainingRecords + ' records in ' + summary.elapsedMs + 'ms.');
  return summary;
}
async function loadBayes() {
  if (bayesCache) return bayesCache;
  if (!fs.existsSync(BAYES_MODEL)) return null;
  return new Promise(resolve => {
    natural.BayesClassifier.load(BAYES_MODEL, (error, classifier) => {
      if (error) return resolve(null);
      bayesCache = classifier;
      resolve(classifier);
    });
  });
}
async function classifyIntent(text) {
  const classifier = await loadBayes();
  if (!classifier) return null;
  try {
    const config = await fs.readJson(CONFIG_PATH).catch(() => ({ tech_core: {}, action: {} }));
    const normalized = applySynapticWeights(text, config);
    const classifications = classifier.getClassifications(normalized);
    return classifications && classifications.length
      ? { intent: classifications[0].label, confidence: classifications[0].value, alternatives: classifications.slice(0, 3) }
      : null;
  } catch (_) { return null; }
}
async function addKnowledgeAndRetrain(newText, intent) {
  const text = normalize(newText);
  if (!text || !intent) return { added: false, reason: 'text and intent are required' };
  const trainingData = await fs.readJson(DATA_FILE).catch(() => BASIC_DATA.slice());
  const known = new Set(trainingData.map(item => normalize(item.text) + '|' + item.intent));
  let added = 0;
  for (const variation of deterministicVariations(text)) {
    const key = variation + '|' + intent;
    if (known.has(key)) continue;
    trainingData.push({ text: variation, intent });
    known.add(key);
    added++;
  }
  if (!added) return { added: false, reason: 'already learned' };
  await fs.writeJson(DATA_FILE, trainingData, { spaces: 2 });
  const trained = await trainOmniBrain({ includeVault: false });
  try { trackAction('KNOWLEDGE_LEARNED', 'training_data.json', 'Added ' + added + ' deterministic variants for ' + intent); } catch (_) {}
  return { added: true, count: added, trained };
}
if (require.main === module) {
  trainOmniBrain().catch(error => { console.error('[LOCAL TRAIN]', error); process.exitCode = 1; });
}
module.exports = { trainOmniBrain, addKnowledgeAndRetrain, classifyIntent, deterministicVariations };
