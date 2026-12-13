'use strict';

// Offline compatibility adapter. LLM-backed code generation and source mutation are disabled.
const vm = require('vm');
const fs = require('fs');
const path = require('path');
const skillRuntime = require('./skill_runtime');

const CONFIG = Object.freeze({
  MODE: 'OFFLINE',
  LLM_ENABLED: false,
  SOURCE_MUTATION_ENABLED: false,
  SANDBOX_TIMEOUT: 100
});
const EVOLUTION_STATE = {
  mode: 'offline-learning',
  totalMutations: 0,
  successfulMutations: 0,
  failedMutations: 0,
  note: 'Code patterns are learned as declarative skills. Downloaded source is never executed.'
};
const cognitiveCache = new Map();

function checkSyntax(code) {
  try {
    new vm.Script(String(code), { filename: 'pika-offline-validation.js' });
    return { valid: true, message: 'Syntax check passed.' };
  } catch (error) {
    return { valid: false, message: error.message };
  }
}
function securityScan(code) {
  const review = skillRuntime.reviewMutationSafety(code);
  return {
    safe: review.level === 'low',
    riskScore: review.riskScore,
    level: review.level,
    findings: Object.keys(review.tests).filter(key => review.tests[key] === true),
    recommendation: review.recommendation
  };
}
function staticAnalysis(code) {
  const source = String(code || '');
  const structure = skillRuntime.analyzeSource(source);
  const security = securityScan(source);
  return {
    valid: checkSyntax(source).valid,
    functionCount: structure.functionCount || structure.functions.length,
    classCount: structure.classes.length,
    importCount: structure.imports.length,
    security
  };
}
function validateToolInSandbox(code) {
  const syntax = checkSyntax(code);
  const analysis = staticAnalysis(code);
  const valid = syntax.valid && analysis.security.level !== 'high';
  return Promise.resolve({
    valid,
    message: valid ? 'Static validation passed. No downloaded code was executed.' : 'Static validation rejected this source.',
    syntax,
    analysis,
    execution: 'not_performed'
  });
}
function testRuntime() {
  return {
    passed: false,
    skipped: true,
    reason: 'Runtime execution of generated or third-party code is disabled in Offline Edition.'
  };
}
function parseFunctions(source) {
  const text = String(source || '');
  const pattern = /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g;
  const items = [];
  let match;
  while ((match = pattern.exec(text)) !== null && items.length < 100) {
    items.push({ funcName: match[1], index: match.index, body: '' });
  }
  return items;
}
function extractCode(raw) {
  const marker = String.fromCharCode(96).repeat(3);
  const text = String(raw || '');
  const start = text.indexOf(marker);
  if (start < 0) return text.trim();
  const firstLine = text.indexOf('\n', start + marker.length);
  const end = text.indexOf(marker, firstLine < 0 ? start + marker.length : firstLine + 1);
  return end < 0 ? text.trim() : text.slice(firstLine + 1, end).trim();
}
function parseJSON(text, fallback) {
  try { return JSON.parse(text); } catch (_) { return fallback === undefined ? null : fallback; }
}
function scoreSelfSource(source) {
  const analysis = staticAnalysis(source);
  return (analysis.valid ? 30 : 0) +
    Math.min(30, analysis.functionCount * 2) +
    Math.min(20, analysis.classCount * 4) +
    (analysis.security.level === 'low' ? 20 : analysis.security.level === 'medium' ? 10 : 0);
}
function readSelfSource() {
  return fs.readFileSync(path.join(__dirname, 'logic_factory.js'), 'utf8');
}
function disabled(operation) {
  return Promise.resolve({
    success: false,
    disabled: true,
    error: operation + ' is disabled. PIKA now learns verified patterns and declarative skills without an LLM.'
  });
}
function generateTool() { return disabled('LLM code generation'); }
function generateCodeInChunks() { return disabled('LLM code generation'); }
function generateExecutionPlan() { return disabled('LLM planning'); }
function generateCodeChunks() { return disabled('LLM code generation'); }
function selfHealCode() { return disabled('LLM code repair'); }
function smartMergeUpgrade() { return disabled('automatic source mutation'); }
function cognitiveFallback() { return disabled('LLM inference'); }
function askOllama() { return disabled('local LLM inference'); }
function askGroq() { return disabled('cloud LLM inference'); }
function internetSearch(query) { return skillRuntime.searchLearnedCode(query, 10); }
function searchDDG(query) { return internetSearch(query); }
function searchSearx(query) { return internetSearch(query); }
function selfEvolve() { return disabled('LLM source mutation'); }
function mutateOneFunction() { return disabled('LLM function mutation'); }
function applyMutation(source) { return source; }
function saveEvolutionLog(entry) {
  const file = path.join(__dirname, '../data/offline_evolution_history.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify({ timestamp: new Date().toISOString(), entry }) + '\n');
  return true;
}
async function backupFile(filePath) {
  const target = path.resolve(filePath);
  const root = path.resolve(__dirname, '..');
  if (!target.startsWith(root + path.sep)) throw new Error('Backup target must be inside PIKA_OMNI_CORE.');
  if (!fs.existsSync(target)) throw new Error('Backup source does not exist.');
  const dir = path.join(root, 'backups', 'offline');
  fs.mkdirSync(dir, { recursive: true });
  const destination = path.join(dir, path.basename(target) + '.' + Date.now() + '.bak');
  fs.copyFileSync(target, destination);
  return destination;
}
function fetchWithTimeout() {
  return Promise.reject(new Error('Network model inference is disabled in PIKA Offline Edition.'));
}
function mergeSourceFiles(existing) { return String(existing || ''); }

module.exports = {
  generateTool,
  generateCodeInChunks,
  generateExecutionPlan,
  generateCodeChunks,
  validateToolInSandbox,
  selfHealCode,
  smartMergeUpgrade,
  cognitiveFallback,
  askOllama,
  askGroq,
  internetSearch,
  searchDDG,
  searchSearx,
  selfEvolve,
  scoreSelfSource,
  readSelfSource,
  mutateOneFunction,
  applyMutation,
  saveEvolutionLog,
  backupFile,
  checkSyntax,
  staticAnalysis,
  testRuntime,
  mergeSourceFiles,
  parseFunctions,
  extractCode,
  parseJSON,
  fetchWithTimeout,
  securityScan,
  CONFIG,
  EVOLUTION_STATE,
  cognitiveCache
};
