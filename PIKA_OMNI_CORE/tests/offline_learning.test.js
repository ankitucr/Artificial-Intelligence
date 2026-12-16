'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('fs-extra');
const path=require('path');
const {tokens,similarity}=require('../core/offline_cognition');
const {inspectSource,inspectPythonSource,accountRepositoryResult,mergeCandidates,revisionOf,useLearnedSkills}=require('../services/repo_learning_loop');
const {compileSkillModules}=require('../services/skill_compiler');
const {synthesizeSkills,useSynthesizedSkills}=require('../services/skill_synthesizer');
test('tokenizer normalizes Hinglish and code tokens',()=>{
 const got=tokens('PIKA code सीखो with Termux');
 assert.ok(got.includes('pika'));assert.ok(got.includes('code'));assert.ok(got.includes('termux'));
});
test('similarity ranks shared concepts',()=>{
 assert.ok(similarity('javascript AST parser','AST parser javascript')>0.8);
 assert.equal(similarity('banana mango','python socket'),0);
});
test('AST inspection extracts functions without executing source',()=>{
 const result=inspectSource('sample.js','function learn(){ return 1; } const scan = async () => true;');
 assert.equal(result.parseable,true);
 assert.ok(result.functions.some(x=>x.name==='learn'));
 assert.ok(result.functions.some(x=>x.name==='anonymous'&&x.async));
});
test('Python structural inspection extracts functions, classes and imports',()=>{
 const source=['import os','from pathlib import Path','async def fetch_data():','    return Path(".")','class Worker:','    def run(self):','        return os.getcwd()'].join('\n');
 const result=inspectPythonSource('sample.py',source);
 assert.equal(result.parser,'python-indentation-structure-v1');
 assert.equal(result.parseable,null);
 assert.equal(result.functions.length,2);
 assert.equal(result.classes.length,1);
 assert.equal(result.imports.length,2);
});
test('empty repositories are reported separately from repositories with source findings',()=>{
 const report={repositories:0,repositories_scanned:0,empty_repositories:0};
 accountRepositoryResult(report,[]);
 accountRepositoryResult(report,[{file:'main.js'}]);
 assert.equal(report.repositories_scanned,2);
 assert.equal(report.repositories,1);
 assert.equal(report.empty_repositories,1);
});
test('invalid JavaScript is rejected by the source inspector',()=>{
 const result=inspectSource('broken.js','function ( {');
 assert.equal(result.parseable,false);
});
test('repository queue deduplicates revisions and preserves retry metadata',()=>{
 const first={full_name:'example/project',default_branch:'main',updated_at:'2026-12-13T00:00:00Z'};
 const revision=revisionOf(first);
 const queue=mergeCandidates([], [first], new Set());
 assert.equal(queue.length,1);
 assert.equal(queue[0].revision,revision);
 assert.equal(mergeCandidates(queue,[first],new Set()).length,1);
 assert.equal(mergeCandidates(queue,[first],new Set([revision])).length,0);
});
test('learning cycle runs local skills against studied JS and Python source',async()=>{
 const compiler=require('../services/skill_compiler');
 const skills=compiler.ensureBaseSkills({skills:[],sources:[]});
 await compiler.compileSkillModules(skills);
 const findings=[
  {repo:'example/js',file:'src/agent.js',url:'https://github.com/example/js/blob/main/src/agent.js',hash:'js-hash',tags:['ast-analysis','validation','performance'],_source:'function run(){ return 1; }'},
  {repo:'example/py',file:'src/agent.py',url:'https://github.com/example/py/blob/main/src/agent.py',hash:'py-hash',tags:['continual-learning'],_source:['async def run():','    return 1','class Agent:','    pass'].join('\n')}
 ];
 const events=await useLearnedSkills(findings,skills);
 assert.equal(events.length,6);
 assert.ok(events.every(event=>event.success));
 assert.ok(events.some(event=>event.skill==='research_python_structure'));
 assert.ok(events.some(event=>event.skill==='research_ast_analysis'));
 assert.ok(events.some(event=>event.skill==='research_continual_learning'));
 assert.ok(events.some(event=>event.skill==='research_repository_research'));
 const registry=await fs.readJson(path.join(__dirname,'../data/skills_registry.json'));
 assert.ok(registry.skills.find(skill=>skill.id==='research_ast_analysis').uses>=1);
});

test('autonomous synthesizer creates, self-tests and immediately uses evidence-matched skills',async()=>{
 const registry={skills:[],sources:[]};
 const findings=[
  {repo:'example/python',file:'src/api.py',url:'https://github.com/example/python/blob/main/src/api.py',hash:'py-api',functions:[{name:'load'},{name:'save'}],classes:[{name:'Worker'}],_source:'import os\ndef load():\n return os.getcwd()\nclass Worker:\n pass'},
  {repo:'example/js',file:'src/async.js',url:'https://github.com/example/js/blob/main/src/async.js',hash:'js-async',_source:'async function load(){ await Promise.resolve(1); }'},
  {repo:'example/tests',file:'tests/agent.test.js',url:'https://github.com/example/tests/blob/main/tests/agent.test.js',hash:'js-test',_source:'const test=require("node:test"); test("works",()=>{ assert.ok(true); });'}
 ];
 const created=await synthesizeSkills(findings,registry);
 assert.equal(created.length,3);
 assert.ok(created.every(skill=>skill.self_test==='passed'&&skill.created_by==='pika-autonomous-skill-synthesizer'));
 const usage=await useSynthesizedSkills(findings,registry);
 assert.equal(usage.length,3);
 assert.ok(usage.every(event=>event.success));
 assert.ok(usage[0].summary.includes('symbolCount'));
 assert.ok(registry.skills.every(skill=>skill.uses===1));
});

test('compiler generates runnable deterministic local skill modules',async()=>{
 const skills=['research_ast_analysis','research_validation','research_code_evolution','research_continual_learning','research_repository_research','research_performance','research_python_structure'].map(id=>({id,name:id,examples:[]}));
 const result=await compileSkillModules({skills});
 assert.equal(result.count,7);
 const dir=path.join(__dirname,'../data/generated_skills');
 const astPath=path.join(dir,'research_ast_analysis.js');
 const validatePath=path.join(dir,'research_validation.js');
 assert.ok(await fs.pathExists(astPath));
 delete require.cache[require.resolve(astPath)];
 const ast=require(astPath).run({source:'function learn(){return 1;} const run=async()=>true;'});
 assert.equal(ast.success,true);assert.equal(ast.result.functionCount,2);
 delete require.cache[require.resolve(validatePath)];
 const valid=require(validatePath).run({source:'function valid(){ return true; }'});
 const invalid=require(validatePath).run({source:'function ( {'});
 assert.equal(valid.result.valid,true);assert.equal(invalid.result.valid,false);
 const pythonPath=path.join(dir,'research_python_structure.js');
 assert.ok(await fs.pathExists(pythonPath));
 delete require.cache[require.resolve(pythonPath)];
 const pythonSource=['async def load():','    return 1','class Agent:','    pass'].join('\n');
 const python=require(pythonPath).run({source:pythonSource});
 assert.equal(python.success,true);assert.equal(python.result.functionCount,1);assert.equal(python.result.classCount,1);
});
