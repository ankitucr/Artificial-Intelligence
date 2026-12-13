'use strict';

// Offline self-test for the PIKA skill and code-analysis pipeline.
const fs = require('fs');
const path = require('path');
const logic = require('./logic_factory');
const skills = require('./skill_runtime');
const learner = require('./code_learning_loop');

function runOfflineTests() {
  const results = [];
  const check = (name, fn) => {
    try {
      const value = fn();
      results.push({ name, passed: !!value, detail: value ? 'ok' : 'assertion failed' });
    } catch (error) {
      results.push({ name, passed: false, detail: error.message });
    }
  };
  check('syntax parser accepts valid JavaScript', () => logic.checkSyntax('function safe(x) { return x + 1; }').valid);
  check('syntax parser rejects malformed JavaScript', () => !logic.checkSyntax('function broken( {').valid);
  check('untrusted dynamic evaluation is flagged', () => skills.reviewMutationSafety('eval("1+1")').tests.dynamicEvaluation);
  check('source symbols are extracted', () => skills.analyzeSource('class Brain {} function learn() {}').functions.includes('learn'));
  check('UI audit identifies blur and infinite animations', () => {
    const report = skills.auditUiPerformance('.x{filter:blur(90px);animation: drift 3s infinite}');
    return report.metrics.blurFilters > 0 && report.metrics.infiniteAnimations > 0;
  });
  check('skill registry is readable', () => Array.isArray(skills.getSkills()));
  check('learning loop API is available', () => typeof learner.runLearningCycle === 'function');
  return { mode: 'offline', total: results.length, passed: results.filter(x => x.passed).length, failed: results.filter(x => !x.passed).length, results };
}

module.exports = { runOfflineTests };
if (require.main === module) {
  const report = runOfflineTests();
  console.log(JSON.stringify(report, null, 2));
  process.exitCode = report.failed ? 1 : 0;
}
