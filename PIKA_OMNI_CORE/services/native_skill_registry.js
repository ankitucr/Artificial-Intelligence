'use strict';
const fs = require('fs-extra');
const path = require('path');
const crypto = require('crypto');

const SKILL_FILE = path.join(__dirname, '../data/native_skills.json');
const BUILT_INS = [
  { id:'code-review', name:'Code review', triggers:['review','audit','bug','security'], steps:['Inspect inputs and side effects','Check error paths and resource limits','Verify tests and backward compatibility'], handler:'review' },
  { id:'test-design', name:'Test design', triggers:['test','testing','regression','pytest','jest'], steps:['Identify observable behavior','Cover success, failure and boundary cases','Run deterministic tests'], handler:'testing' },
  { id:'performance-audit', name:'Performance audit', triggers:['slow','performance','optimize','latency','memory'], steps:['Measure before changing code','Find repeated I/O and blocking work','Cache bounded immutable results','Re-measure after change'], handler:'performance' },
  { id:'safe-evolution', name:'Safe evolution', triggers:['evolve','mutation','self improve','upgrade'], steps:['Create isolated candidate','Run syntax, security and regression checks','Promote only on measured improvement','Keep rollback snapshot'], handler:'evolution' }
];

async function readAll() {
  await fs.ensureDir(path.dirname(SKILL_FILE));
  const stored = await fs.readJson(SKILL_FILE).catch(() => []);
  return [...BUILT_INS, ...(Array.isArray(stored) ? stored : [])];
}
async function registerSkill(skill) {
  if (!skill || !skill.id || !skill.name) throw new Error('invalid_skill');
  const current = await fs.readJson(SKILL_FILE).catch(() => []);
  const list = Array.isArray(current) ? current : [];
  const safe = {
    id: String(skill.id).slice(0,100), name: String(skill.name).slice(0,160),
    description: String(skill.description || '').slice(0,1000),
    triggers: [...new Set((skill.triggers || []).map(x => String(x).toLowerCase()).filter(Boolean))].slice(0,20),
    steps: (skill.steps || []).map(x => String(x).slice(0,300)).slice(0,12),
    source: String(skill.source || '').slice(0,500),
    sourceHash: String(skill.sourceHash || ''),\n    language: String(skill.language || '').slice(0,20),\n    codePattern: String(skill.codePattern || '').slice(0,2200),
    learnedAt: new Date().toISOString(), kind:'reference_recipe'
  };
  const index = list.findIndex(x => x.id === safe.id);
  if (index >= 0) list[index] = safe; else list.push(safe);
  await fs.writeJson(SKILL_FILE, list.slice(-1000), {spaces:2});
  return safe;
}
async function matchSkills(input, limit=4) {
  const text = String(input || '').toLowerCase();
  const skills = await readAll();
  return skills.map(skill => ({skill, score:(skill.triggers || []).reduce((n,t)=>n+(text.includes(t)?1:0),0)}))
    .filter(x=>x.score>0).sort((a,b)=>b.score-a.score).slice(0,limit).map(x=>x.skill);
}
async function skillContext(input) {
  const found = await matchSkills(input);
  return { skills:found, text:found.map(s=>s.name+': '+(s.steps || []).join('; ')+(s.codePattern ? '\\nReference pattern (study only, never eval):\\n'+s.codePattern : '')).join('\n') };
}
module.exports = { BUILT_INS, readAll, registerSkill, matchSkills, skillContext };
