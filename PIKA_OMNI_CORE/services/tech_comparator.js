'use strict';

// Offline comparator: cached facts first, then source-linked public retrieval.
// No model inference or fabricated verdicts.
const fs = require('fs-extra');
const path = require('path');
const { trackAction } = require('./tracker.js');
const { searchPublicWeb } = require('../core/offline_router');

const DATA_FILE = path.join(__dirname, '../data/tech_knowledge.json');

async function loadTechKnowledge() {
  return fs.readJson(DATA_FILE).catch(() => ({ comparisons: {} }));
}
async function saveTechKnowledge(data) {
  await fs.ensureDir(path.dirname(DATA_FILE));
  const temp = DATA_FILE + '.tmp';
  await fs.writeJson(temp, data, { spaces: 2 });
  await fs.rename(temp, DATA_FILE);
}
async function compareTech(inputParams) {
  if (!inputParams) return null;
  const query = Array.isArray(inputParams) ? inputParams.join(' ') : String(inputParams);
  const cleanQuery = query.toLowerCase().trim();
  if (!cleanQuery) return null;

  const db = await loadTechKnowledge();
  db.comparisons = db.comparisons || {};
  const existing = Object.keys(db.comparisons).find(key => key.includes(cleanQuery) || cleanQuery.includes(key));
  if (existing) {
    try { trackAction('TECH_COMPARISON', 'Local memory', 'Retrieved: ' + existing); } catch (_) {}
    return db.comparisons[existing];
  }

  const results = await searchPublicWeb(query, 6).catch(() => []);
  if (!results.length) {
    return 'PIKA ke offline comparison vault mein is topic par verified data nahi hai aur public search se bhi usable source nahi mila. Bina evidence ke verdict nahi diya gaya.';
  }
  const comparison = {
    title: 'Source-based results: ' + query,
    description: 'LLM-free retrieval. These are source snippets, not a generated technical verdict.',
    options: results.slice(0, 6).map(item => ({
      name: item.title,
      pros: item.snippet || 'Source snippet not available.',
      cons: 'Verify specifications, version and context on the linked source.',
      source: item.url
    })),
    verdict: 'PIKA ne sirf source-linked material retrieve kiya hai. Final comparison se pehle official documentation aur version numbers verify karein.',
    generatedBy: 'offline-public-retrieval'
  };
  db.comparisons[cleanQuery] = comparison;
  await saveTechKnowledge(db);
  try { trackAction('TECH_RETRIEVAL', 'Public web', 'Retrieved sources for ' + cleanQuery); } catch (_) {}
  return comparison;
}
module.exports = { compareTech, loadTechKnowledge, saveTechKnowledge };
