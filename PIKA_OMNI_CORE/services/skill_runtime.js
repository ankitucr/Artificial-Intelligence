'use strict';

/**
 * Declarative skill runner. Downloaded code is never imported or executed.
 * A learned skill may only call one of these built-in, reviewed handlers.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SKILLS_DIR = path.join(ROOT, 'skills', 'learned');
const INDEX_FILE = path.join(ROOT, 'data', 'public_code_index.jsonl');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return null; }
}

function tokenize(value) {
  return String(value || '').toLowerCase().match(/[a-z0-9_+#.-]{2,}/g) || [];
}

function getSkills() {
  if (!fs.existsSync(SKILLS_DIR)) return [];
  return fs.readdirSync(SKILLS_DIR)
    .filter(file => file.endsWith('.json'))
    .map(file => readJson(path.join(SKILLS_DIR, file)))
    .filter(Boolean);
}

function findRelevantSkills(query, limit = 6) {
  const words = new Set(tokenize(query));
  return getSkills().map(skill => {
    const text = [skill.name, skill.description, ...(skill.triggers || []), ...(skill.workflow || [])].join(' ');
    const hits = tokenize(text).filter(word => words.has(word)).length;
    const confidence = Number(skill.confidence) || 0.5;
    return { skill, score: hits + confidence * 0.35 };
  }).filter(item => item.score > 0.35)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, limit))
    .map(item => item.skill);
}

function searchLearnedCode(query, limit = 8) {
  if (!fs.existsSync(INDEX_FILE)) return [];
  const words = new Set(tokenize(query));
  const lines = fs.readFileSync(INDEX_FILE, 'utf8').split('\n').filter(Boolean).slice(-12000);
  const ranked = [];
  for (const line of lines) {
    try {
      const item = JSON.parse(line);
      const text = [
        item.repository, item.path, item.language,
        ...(item.detectedCategories || []),
        ...(item.symbols?.functions || []),
        ...(item.symbols?.classes || []),
        ...(item.symbols?.imports || [])
      ].join(' ');
      const score = tokenize(text).filter(word => words.has(word)).length;
      if (score > 0) ranked.push({ item, score });
    } catch (_) {}
  }
  return ranked.sort((a, b) => b.score - a.score).slice(0, limit).map(x => x.item);
}

function analyzeSource(source) {
  const text = String(source || '');
  const lines = text.split(/\r?\n/);
  const functions = [...text.matchAll(/(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g)].map(m => m[1]);
  const classes = [...text.matchAll(/\bclass\s+([A-Za-z_$][\w$]*)/g)].map(m => m[1]);
  const imports = [...text.matchAll(/require\(['"]([^'"]+)['"]\)/g)].map(m => m[1]);
  return { lineCount: lines.length, functionCount: functions.length, functions: [...new Set(functions)].slice(0, 80), classes: [...new Set(classes)].slice(0, 40), imports: [...new Set(imports)].slice(0, 60) };
}

function reviewMutationSafety(source) {
  const text = String(source || '');
  const tests = {
    dynamicEvaluation: /\beval\s*\(|new\s+Function\s*\(/.test(text),
    childProcessAccess: /\b(child_process|execSync|spawnSync|exec\s*\(|spawn\s*\()/.test(text),
    unrestrictedImports: /require\s*\(\s*[^'"]/.test(text),
    networkAccess: /\b(fetch|axios\.(?:get|post)|https?\.request)\s*\(/.test(text),
    directFilesystemWrites: /\b(writeFile|appendFile|rename|unlink|rm)\s*(?:Sync)?\s*\(/.test(text),
    hasBackupOrRollback: /\b(backup|rollback|restore|atomicWrite)\b/i.test(text),
    hasLocking: /\b(acquireLock|lockFile|mutex|writeLock)\b/i.test(text),
    hasSyntaxValidation: /node\s+--check|new\s+vm\.Script|checkSyntax|parse\s*\(/.test(text),
    hasRegressionValidation: /\b(test|assert|regression|fitness)\b/i.test(text)
  };
  const risk = (tests.dynamicEvaluation ? 5 : 0) +
    (tests.childProcessAccess ? 3 : 0) +
    (tests.unrestrictedImports ? 3 : 0) +
    (tests.networkAccess ? 2 : 0) +
    (tests.directFilesystemWrites ? 2 : 0);
  return { tests, riskScore: risk, level: risk >= 8 ? 'high' : risk >= 4 ? 'medium' : 'low', recommendation: risk >= 8 ? 'Do not execute in-process. Isolate in a disposable OS-level sandbox.' : 'Keep the code inert until syntax, tests and integrity checks pass.' };
}

function auditUiPerformance(source) {
  const text = String(source || '');
  const count = pattern => (text.match(pattern) || []).length;
  const metrics = {
    blurFilters: count(/backdrop-filter\s*:/g) + count(/filter\s*:\s*blur\(/g),
    infiniteAnimations: count(/animation\s*:[^;]*infinite/gi),
    boxShadows: count(/box-shadow\s*:/g),
    transitions: count(/transition\s*:/g),
    layoutReads: count(/\.(?:offsetHeight|offsetWidth|scrollHeight|clientHeight|clientWidth)\b/g),
    animationFrames: count(/requestAnimationFrame\s*\(/g),
    reducedMotionSupport: /prefers-reduced-motion/.test(text),
    transformMotion: /transform\s*:|translate3d?\(/.test(text)
  };
  const recommendations = [];
  if (metrics.blurFilters > 2) recommendations.push('Reduce large-area blur and backdrop-filter effects, especially on mobile.');
  if (metrics.infiniteAnimations > 4) recommendations.push('Pause decorative infinite animations when the page is hidden or reduced motion is requested.');
  if (metrics.layoutReads > 4 && metrics.animationFrames > 0) recommendations.push('Batch layout reads before DOM writes to avoid forced reflow.');
  if (!metrics.reducedMotionSupport) recommendations.push('Add a prefers-reduced-motion rule.');
  if (!metrics.transformMotion) recommendations.push('Use transform and opacity for animated movement.');
  return { metrics, recommendations };
}

function inspectLearningPipeline(source) {
  const text = String(source || '');
  const checks = {
    incrementalIngestion: /appendFile|appendIndex|incremental|pending/i.test(text),
    contentDeduplication: /sha256|content.?hash|blobSha|dedup/i.test(text),
    persistentStorage: /writeFile|writeJson|appendFile|renameSync/i.test(text),
    sourceProvenance: /repository|sourceUrl|blobSha|source.*path/i.test(text),
    qualityGate: /test|validate|confidence|score|fitness/i.test(text),
    continuousScheduler: /setInterval|schedule|runLearningCycle/i.test(text)
  };
  return { checks, completed: Object.values(checks).filter(Boolean).length, total: Object.keys(checks).length };
}

function buildRegressionPlan(sourcePath, source = '') {
  const base = path.basename(String(sourcePath || 'module')).replace(/\.[^.]+$/, '');
  const text = String(source || '');
  const cases = [
    'baseline behavior remains unchanged for normal input',
    'empty, malformed and oversized input are handled safely',
    'failure paths leave persistent state consistent',
    'repeated runs are idempotent and do not create duplicate records'
  ];
  if (/mutation|evolut|patch/i.test(sourcePath + text)) cases.push('a rejected change is rolled back and the baseline hash is preserved');
  if (/socket|server|router/i.test(sourcePath + text)) cases.push('parallel requests do not share private session context');
  if (/learn|memory|skill/i.test(sourcePath + text)) cases.push('duplicate observations do not inflate skill or memory counts');
  if (/ui|html|css/i.test(sourcePath + text)) cases.push('mobile layout and prefers-reduced-motion behavior remain usable');
  return { target: base, suggestedTestFile: 'tests/' + base + '.test.js', cases };
}

const HANDLERS = Object.freeze({
  review_mutation_safety: input => reviewMutationSafety(input.source),
  audit_ui_performance: input => auditUiPerformance(input.source),
  inspect_learning_pipeline: input => inspectLearningPipeline(input.source),
  build_regression_plan: input => buildRegressionPlan(input.path, input.source),
  inspect_repository_ingestion: input => ({
    note: 'Repository ingestion uses GitHub REST metadata/tree endpoints and raw source URLs; fetched files are treated as inert data.',
    indexedMatches: searchLearnedCode(input.query || 'github repository ingestion', 10)
  }),
  review_code_structure: input => analyzeSource(input.source)
});

function executeSkill(skill, input = {}) {
  const action = skill && skill.runtimeAction;
  if (!Object.prototype.hasOwnProperty.call(HANDLERS, action)) {
    return { success: false, reason: 'No registered local handler for this skill.' };
  }
  try {
    return { success: true, skillId: skill.id, result: HANDLERS[action](input) };
  } catch (error) {
    return { success: false, skillId: skill.id, reason: error.message };
  }
}

function runRelevantSkills(query, source = '', filePath = '') {
  const skills = findRelevantSkills(query, 8);
  const sourceText = source || '';
  const results = skills.map(skill => ({
    id: skill.id,
    name: skill.name,
    description: skill.description,
    result: executeSkill(skill, { query, source: sourceText, path: filePath })
  }));
  const codeMatches = searchLearnedCode(query, 6);
  return { skills: results, codeMatches };
}

function formatSkillContext(result) {
  const out = [];
  for (const item of (result.skills || [])) {
    out.push('SKILL: ' + item.name + ' [' + item.id + ']');
    if (item.description) out.push(item.description);
    if (item.result?.success) out.push('LOCAL RESULT: ' + JSON.stringify(item.result.result).slice(0, 1800));
  }
  for (const match of (result.codeMatches || []).slice(0, 5)) {
    out.push('LEARNED SOURCE: ' + match.repository + '/' + match.path +
      ' | patterns=' + (match.detectedCategories || []).join(', ') +
      ' | symbols=' + (match.symbols?.functions || []).slice(0, 8).join(', '));
    if (match.url) out.push('SOURCE URL: ' + match.url);
  }
  return out.join('\n');
}

module.exports = {
  getSkills,
  findRelevantSkills,
  searchLearnedCode,
  executeSkill,
  runRelevantSkills,
  formatSkillContext,
  analyzeSource,
  reviewMutationSafety,
  auditUiPerformance,
  inspectLearningPipeline,
  buildRegressionPlan
};
