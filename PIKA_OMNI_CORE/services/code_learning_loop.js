'use strict';

/**
 * PIKA Offline Code Learning Loop
 * Reads public GitHub source and PIKA's own evolution modules.
 * It never executes downloaded code. It turns observed structures into
 * versioned, declarative skill manifests that the local skill runtime can use.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const SKILLS_DIR = path.join(ROOT, 'skills', 'learned');
const INDEX_FILE = path.join(DATA_DIR, 'public_code_index.jsonl');
const STATE_FILE = path.join(DATA_DIR, 'code_learning_state.json');
const SOURCES_FILE = path.join(DATA_DIR, 'public_repo_sources.json');
const LOCK_FILE = path.join(DATA_DIR, 'code_learning.lock');

const DEFAULT_SOURCES = {
  repositories: [
    'microsoft/autogen',
    'langchain-ai/langgraph',
    'Significant-Gravitas/AutoGPT',
    'All-Hands-AI/OpenHands',
    'crewAIInc/crewAI',
    'microsoft/semantic-kernel'
  ],
  search_queries: [
    'self improving coding agent',
    'autonomous code evolution engine',
    'agent skills memory planner',
    'safe code mutation sandbox'
  ]
};

const LIMITS = Object.freeze({
  reposPerCycle: 2,
  filesPerRepo: 7,
  maxFileBytes: 110000,
  maxTreeEntries: 18000,
  maxFetchesPerCycle: 18,
  timeoutMs: 12000,
  maxSkills: 5000,
  maxIndexLines: 12000
});

const RELEVANT_PATH = /(evolut|mutat|self.?improv|learn|skill|agent|planner|workflow|patch|sandbox|memory|optimizer|tool|code.?review|test)/i;
const ALLOWED_EXT = /\.(js|cjs|mjs|ts|tsx|py|go|rs|java|md|ya?ml)$/i;
const LOCAL_STUDY_FILES = [
  'core/evolution_engine.js',
  'services/autonomous_mutator.js',
  'services/mutation_service.js',
  'services/logic_factory.js',
  'core/learning_algorithm.js',
  'core/learning_framework.js',
  'core/agile_learning.js'
];

let running = false;
let intervalHandle = null;
let lastMetrics = { status: 'not_started', sourcesRead: 0, filesRead: 0, skillsCreated: 0, skipped: 0 };
let statusSnapshot = null;
let statusSnapshotAt = 0;

function sha(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function safeJson(file, fallback) {
  try {
    const value = JSON.parse(fs.readFileSync(file, 'utf8'));
    return value == null ? fallback : value;
  } catch (_) {
    return fallback;
  }
}

function atomicJsonWrite(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temp = file + '.tmp-' + process.pid;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  fs.renameSync(temp, file);
}

function ensureFiles() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(SKILLS_DIR, { recursive: true });
  if (!fs.existsSync(SOURCES_FILE)) atomicJsonWrite(SOURCES_FILE, DEFAULT_SOURCES);
  if (!fs.existsSync(STATE_FILE)) atomicJsonWrite(STATE_FILE, {
    cycle: 0, cursor: 0, discoveryCursor: 0, seen: {}, updatedAt: null
  });
}

async function fetchText(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LIMITS.timeoutMs);
  try {
    const headers = {
      'User-Agent': 'PIKA-Offline-Code-Learner/1.0',
      'Accept': options.accept || 'application/vnd.github+json, application/json, text/plain;q=0.9',
      ...(options.token ? { Authorization: 'Bearer ' + options.token } : {}),
      ...(options.headers || {})
    };
    const response = await fetch(url, { method: 'GET', headers, signal: controller.signal });
    const body = await response.text();
    if (!response.ok) {
      const error = new Error('HTTP ' + response.status + ' for ' + url);
      error.status = response.status;
      error.rateLimitReset = response.headers.get('x-ratelimit-reset');
      throw error;
    }
    if (body.length > (options.maxChars || 8000000)) throw new Error('Response too large: ' + url);
    return body;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, options = {}) {
  const body = await fetchText(url, options);
  return JSON.parse(body);
}

function discoverCategory(filePath, sourceText) {
  const text = String(sourceText || '').toLowerCase();
  const p = String(filePath || '').toLowerCase();
  const has = pattern => pattern.test(text + '\n' + p);
  const found = [];

  if (has(/mutation|mutator|evolution|patch.?pipeline|rollback|backup/)) {
    found.push({
      category: 'mutation-validation',
      action: 'review_mutation_safety',
      triggers: ['mutation', 'evolution', 'patch', 'rollback', 'code change'],
      steps: ['acquire a single-writer lock', 'hash and back up the baseline', 'validate the proposed change before promotion', 'run syntax and deterministic tests', 'restore the baseline on any regression']
    });
  }
  if (has(/learn|training|dataset|experience|memory|feedback|retriev/)) {
    found.push({
      category: 'continuous-learning',
      action: 'inspect_learning_pipeline',
      triggers: ['learn', 'memory', 'training', 'feedback', 'knowledge', 'experience'],
      steps: ['ingest new observations incrementally', 'deduplicate by content hash', 'extract symbols and relationships', 'score patterns by evidence and reuse', 'persist versioned knowledge for later retrieval']
    });
  }
  if (has(/sandbox|vm\.script|isolat|permission|allow.?list/)) {
    found.push({
      category: 'sandbox-isolation',
      action: 'review_sandbox_policy',
      triggers: ['sandbox', 'isolation', 'permission', 'untrusted code', 'security'],
      steps: ['treat fetched source as untrusted data', 'allow only registered operations', 'deny dynamic evaluation and arbitrary imports', 'apply resource and time limits', 'keep external code outside the live runtime']
    });
  }
  if (has(/github|git\/trees|raw\.githubusercontent|repository|repo.?ingest/)) {
    found.push({
      category: 'public-repository-ingestion',
      action: 'inspect_repository_ingestion',
      triggers: ['github', 'public repository', 'repository scan', 'source code search'],
      steps: ['resolve repository metadata and default branch', 'enumerate the recursive Git tree', 'filter evolution, learning and skill-related source files', 'cache by blob SHA and respect API limits', 'record source links and reusable structural patterns']
    });
  }
  if (has(/prefers-reduced-motion|backdrop-filter|requestanimationframe|will-change|layout thrash|reflow|animation/)) {
    found.push({
      category: 'ui-performance',
      action: 'audit_ui_performance',
      triggers: ['ui', 'smooth', 'animation', 'performance', 'lag', 'render'],
      steps: ['prefer transform and opacity for motion', 'avoid continuous blur and large animated filters', 'respect prefers-reduced-motion', 'batch layout reads and writes', 'reduce polling and unnecessary DOM work']
    });
  }
  if (has(/test|assert|jest|vitest|pytest|node --test|regression/)) {
    found.push({
      category: 'regression-testing',
      action: 'build_regression_plan',
      triggers: ['test', 'regression', 'validation', 'quality', 'verify'],
      steps: ['derive tests from changed behavior', 'include edge and failure cases', 'run deterministic offline tests', 'record pass and failure evidence', 'block promotion when required tests fail']
    });
  }
  return found;
}

function extractSymbols(source) {
  const text = String(source || '');
  const functions = new Set();
  const classes = new Set();
  const imports = new Set();
  let match;

  const fnPattern = /(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g;
  while ((match = fnPattern.exec(text)) !== null) functions.add(match[1]);
  const arrowPattern = /(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?\([^)]*\)\s*=>/g;
  while ((match = arrowPattern.exec(text)) !== null) functions.add(match[1]);
  const classPattern = /\bclass\s+([A-Za-z_$][\w$]*)/g;
  while ((match = classPattern.exec(text)) !== null) classes.add(match[1]);
  const requirePattern = /require\(['"]([^'"]+)['"]\)/g;
  while ((match = requirePattern.exec(text)) !== null) imports.add(match[1]);

  return {
    functions: [...functions].slice(0, 80),
    classes: [...classes].slice(0, 40),
    imports: [...imports].slice(0, 60),
    lineCount: text.split(/\r?\n/).length
  };
}

function makeSkill(source, manifest) {
  const body = [
    manifest.category,
    manifest.action,
    manifest.triggers.join(' '),
    manifest.steps.join(' '),
    source.repo || 'local',
    source.path
  ].join('|');
  const id = manifest.category + '-' + sha(body).slice(0, 12);
  return {
    schemaVersion: 1,
    id,
    name: manifest.category.replace(/-/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
    description: 'Pattern learned from source structure. Declarative workflow only; no downloaded code is executed.',
    runtimeAction: manifest.action,
    triggers: manifest.triggers,
    workflow: manifest.steps,
    evidence: [{
      repository: source.repo || 'PIKA_OMNI_CORE',
      path: source.path,
      url: source.url || null,
      blobSha: source.blobSha || null,
      observedAt: new Date().toISOString(),
      symbols: source.symbols
    }],
    confidence: Math.min(0.96, 0.52 + (source.symbols.functions.length * 0.008) + (source.symbols.classes.length * 0.015)),
    safety: {
      executable: false,
      networkAllowed: false,
      filesystemWriteAllowed: false,
      requiresOwnerApproval: false,
      promotion: 'automatic_manifest_only'
    }
  };
}

function storeSkill(skill) {
  const file = path.join(SKILLS_DIR, skill.id + '.json');
  const current = safeJson(file, null);
  if (current) {
    const seen = new Set((current.evidence || []).map(item => item.repository + ':' + item.path + ':' + item.blobSha));
    for (const evidence of skill.evidence) {
      const key = evidence.repository + ':' + evidence.path + ':' + evidence.blobSha;
      if (!seen.has(key)) current.evidence.push(evidence);
    }
    current.confidence = Math.max(Number(current.confidence) || 0, skill.confidence);
    current.updatedAt = new Date().toISOString();
    atomicJsonWrite(file, current);
    return true;
  } else {
    const count = fs.readdirSync(SKILLS_DIR).filter(name => name.endsWith('.json')).length;
    if (count >= LIMITS.maxSkills) return false;
    skill.createdAt = new Date().toISOString();
    atomicJsonWrite(file, skill);
    return true;
  }
}

function appendIndex(record, seen) {
  const key = record.repository + ':' + record.path + ':' + record.blobSha;
  if (seen.has(key)) return false;
  const line = JSON.stringify({ ...record, indexedAt: new Date().toISOString() }) + '\n';
  fs.appendFileSync(INDEX_FILE, line, 'utf8');
  seen.add(key);
  if (seen.size > LIMITS.maxIndexLines) {
    const rows = fs.readFileSync(INDEX_FILE, 'utf8').split('\n').filter(Boolean);
    if (rows.length > LIMITS.maxIndexLines) {
      const temp = INDEX_FILE + '.tmp';
      const retained = rows.slice(-LIMITS.maxIndexLines);
      fs.writeFileSync(temp, retained.join('\n') + '\n', 'utf8');
      fs.renameSync(temp, INDEX_FILE);
      seen.clear();
      for (const row of retained) {
        try { const item = JSON.parse(row); seen.add(item.repository + ':' + item.path + ':' + item.blobSha); } catch (_) {}
      }
    }
  }
  return true;
}

function loadSeen() {
  const set = new Set();
  if (!fs.existsSync(INDEX_FILE)) return set;
  const lines = fs.readFileSync(INDEX_FILE, 'utf8').split('\n').filter(Boolean).slice(-LIMITS.maxIndexLines);
  for (const line of lines) {
    try {
      const item = JSON.parse(line);
      set.add(item.repository + ':' + item.path + ':' + item.blobSha);
    } catch (_) {}
  }
  return set;
}

function sourceCandidates(tree) {
  return (tree || [])
    .filter(node => node.type === 'blob' && typeof node.path === 'string')
    .filter(node => ALLOWED_EXT.test(node.path) && RELEVANT_PATH.test(node.path))
    .filter(node => !/(^|\/)(node_modules|vendor|dist|build|\.git|coverage)(\/|$)/i.test(node.path))
    .filter(node => !/\.(min|bundle)\./i.test(node.path))
    .filter(node => Number(node.size || 0) > 0 && Number(node.size || 0) <= LIMITS.maxFileBytes)
    .sort((a, b) => {
      const score = node => (/(evolut|mutat|self.?improv|skill|learn|sandbox)/i.test(node.path) ? 10 : 0) + (/\.(js|ts|py)$/.test(node.path) ? 3 : 0);
      return score(b) - score(a);
    })
    .slice(0, LIMITS.filesPerRepo);
}

async function ingestSource(source, seen, metrics) {
  const key = source.repository + ':' + source.path + ':' + source.blobSha;
  if (seen.has(key)) { metrics.skipped++; return; }
  const symbols = source.symbols;
  const manifests = discoverCategory(source.path, source.text);
  const record = {
    repository: source.repository,
    path: source.path,
    url: source.url || null,
    blobSha: source.blobSha,
    language: path.extname(source.path).slice(1),
    lineCount: symbols.lineCount,
    symbols: { functions: symbols.functions, classes: symbols.classes, imports: symbols.imports },
    detectedCategories: manifests.map(x => x.category)
  };
  if (!appendIndex(record, seen)) { metrics.skipped++; return; }
  metrics.filesRead++;
  for (const manifest of manifests) {
    if (storeSkill(makeSkill({ ...source, symbols }, manifest))) metrics.skillsCreated++;
    else metrics.skipped++;
  }
}

async function scanLocalCode(seen, metrics) {
  for (const relative of LOCAL_STUDY_FILES) {
    const file = path.join(ROOT, relative);
    if (!fs.existsSync(file)) continue;
    try {
      const text = fs.readFileSync(file, 'utf8');
      const symbols = extractSymbols(text);
      await ingestSource({
        repository: 'PIKA_OMNI_CORE',
        path: relative,
        url: null,
        blobSha: sha(text),
        text,
        symbols
      }, seen, metrics);
    } catch (error) {
      metrics.errors.push('local:' + relative + ':' + error.message);
    }
  }
}

async function discoverRepositories(config, state) {
  const repositories = [...new Set((config.repositories || []).filter(x => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(x)))];
  const queries = Array.isArray(config.search_queries) ? config.search_queries.filter(Boolean) : [];
  if (queries.length && state.cycle % 2 === 0) {
    const query = queries[state.discoveryCursor % queries.length];
    state.discoveryCursor = (state.discoveryCursor + 1) % queries.length;
    try {
      const url = 'https://api.github.com/search/repositories?q=' + encodeURIComponent(query) + '&sort=updated&order=desc&per_page=5';
      const result = await fetchJson(url, { token: process.env.GITHUB_TOKEN });
      for (const item of (result.items || [])) {
        if (item.full_name && !repositories.includes(item.full_name)) repositories.push(item.full_name);
      }
    } catch (error) {
      console.warn('[CODE LEARNER] Repository discovery skipped:', error.message);
    }
  }
  if (!repositories.length) return [];
  const start = state.cursor % repositories.length;
  const ordered = repositories.slice(start).concat(repositories.slice(0, start));
  state.cursor = (start + LIMITS.reposPerCycle) % repositories.length;
  return ordered.slice(0, LIMITS.reposPerCycle);
}

async function scanPublicRepository(fullName, seen, metrics) {
  const [owner, repo] = fullName.split('/');
  const token = process.env.GITHUB_TOKEN;
  try {
    const metadata = await fetchJson('https://api.github.com/repos/' + owner + '/' + repo, { token });
    if (metadata.private || metadata.archived) return;
    const branch = metadata.default_branch || 'main';
    const treeData = await fetchJson('https://api.github.com/repos/' + owner + '/' + repo + '/git/trees/' + encodeURIComponent(branch) + '?recursive=1', { token });
    const nodes = (treeData.tree || []).slice(0, LIMITS.maxTreeEntries);
    const candidates = sourceCandidates(nodes);
    metrics.sourcesRead++;
    let fetched = 0;

    for (const node of candidates) {
      if (fetched >= LIMITS.filesPerRepo) break;
      const key = fullName + ':' + node.path + ':' + node.sha;
      if (seen.has(key)) { metrics.skipped++; continue; }
      const rawUrl = 'https://raw.githubusercontent.com/' + owner + '/' + repo + '/' +
        encodeURIComponent(branch).replace(/%2F/g, '/') + '/' +
        node.path.split('/').map(encodeURIComponent).join('/');
      try {
        const text = await fetchText(rawUrl, { token, accept: 'text/plain', maxChars: LIMITS.maxFileBytes + 1000 });
        // External code remains inert data. Never eval, require, import or spawn it.
        if (/\b(process\.env\.[A-Z0-9_]*(?:KEY|TOKEN|SECRET)|-----BEGIN [A-Z ]*PRIVATE KEY-----)\b/i.test(text)) {
          metrics.skipped++;
          continue;
        }
        const symbols = extractSymbols(text);
        await ingestSource({
          repository: fullName,
          path: node.path,
          url: 'https://github.com/' + fullName + '/blob/' + branch + '/' + node.path,
          blobSha: node.sha,
          text,
          symbols
        }, seen, metrics);
        fetched++;
      } catch (error) {
        metrics.errors.push(fullName + ':' + node.path + ':' + error.message);
      }
    }
  } catch (error) {
    metrics.errors.push(fullName + ':' + error.message);
  }
}

async function runLearningCycle() {
  if (running) return { status: 'busy', ...lastMetrics };
  ensureFiles();
  running = true;
  let lockFd = null;
  const metrics = { status: 'running', sourcesRead: 0, filesRead: 0, skillsCreated: 0, skipped: 0, errors: [] };

  try {
    lockFd = fs.openSync(LOCK_FILE, 'wx');
    fs.writeFileSync(lockFd, JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() }));
    const state = safeJson(STATE_FILE, { cycle: 0, cursor: 0, discoveryCursor: 0, seen: {} });
    const seen = loadSeen();

    await scanLocalCode(seen, metrics);
    const config = safeJson(SOURCES_FILE, DEFAULT_SOURCES);
    const repos = await discoverRepositories(config, state);
    for (const fullName of repos) {
      await scanPublicRepository(fullName, seen, metrics);
    }

    state.cycle = (Number(state.cycle) || 0) + 1;
    state.updatedAt = new Date().toISOString();
    state.lastMetrics = { ...metrics, errors: metrics.errors.slice(0, 20) };
    atomicJsonWrite(STATE_FILE, state);
    metrics.status = 'completed';
    lastMetrics = { ...metrics, errors: metrics.errors.slice(0, 20) };
    statusSnapshotAt = 0;
    console.log('[CODE LEARNER] cycle=' + state.cycle + ' repos=' + metrics.sourcesRead + ' files=' + metrics.filesRead + ' skills=' + metrics.skillsCreated);
    return lastMetrics;
  } catch (error) {
    metrics.status = 'failed';
    metrics.errors.push(error.message);
    lastMetrics = metrics;
    if (error.code !== 'EEXIST') console.error('[CODE LEARNER] Cycle failed:', error.message);
    return lastMetrics;
  } finally {
    if (lockFd !== null) {
      try { fs.closeSync(lockFd); } catch (_) {}
      try { fs.unlinkSync(LOCK_FILE); } catch (_) {}
    }
    running = false;
  }
}

function startCodeLearningLoop(intervalMinutes = 15) {
  if (intervalHandle) return intervalHandle;
  ensureFiles();
  const minutes = Math.max(5, Math.min(240, Number(intervalMinutes) || 15));
  runLearningCycle().catch(error => console.error('[CODE LEARNER]', error.message));
  intervalHandle = setInterval(() => {
    runLearningCycle().catch(error => console.error('[CODE LEARNER]', error.message));
  }, minutes * 60 * 1000);
  if (typeof intervalHandle.unref === 'function') intervalHandle.unref();
  console.log('[CODE LEARNER] autonomous learning loop active; interval=' + minutes + 'm');
  return intervalHandle;
}

function stopCodeLearningLoop() {
  if (intervalHandle) clearInterval(intervalHandle);
  intervalHandle = null;
}

function getLearningStatus() {
  if (statusSnapshot && Date.now() - statusSnapshotAt < 300000) return { ...statusSnapshot, lastMetrics };
  ensureFiles();
  const state = safeJson(STATE_FILE, {});
  let skillCount = 0;
  try { skillCount = fs.readdirSync(SKILLS_DIR).filter(name => name.endsWith('.json')).length; } catch (_) {}
  let indexedFiles = 0;
  try { indexedFiles = fs.readFileSync(INDEX_FILE, 'utf8').split('\n').filter(Boolean).length; } catch (_) {}
  statusSnapshot = {
    loopActive: !!intervalHandle,
    cycle: state.cycle || 0,
    updatedAt: state.updatedAt || null,
    indexedFiles,
    skillCount
  };
  statusSnapshotAt = Date.now();
  return { ...statusSnapshot, lastMetrics };
}

module.exports = {
  runLearningCycle,
  startCodeLearningLoop,
  stopCodeLearningLoop,
  getLearningStatus,
  extractSymbols,
  discoverCategory,
  ingestSource
};
