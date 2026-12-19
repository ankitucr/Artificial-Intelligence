'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('fs-extra');
const path=require('path');
// Isolate every test from the live data folder: tests must never touch real skills, registry or queue.
const os=require('os');
const TEST_DATA=fs.mkdtempSync(path.join(os.tmpdir(),'pika-test-data-'));
process.env.PIKA_DATA_DIR=TEST_DATA;
// Generated skill modules live in the temp folder but still need the project's dependencies (acorn).
process.env.NODE_PATH=[path.join(__dirname,'../node_modules'),process.env.NODE_PATH].filter(Boolean).join(path.delimiter);
require('module').Module._initPaths();
process.on('exit',()=>{try{fs.removeSync(TEST_DATA);}catch(_){}});
const {tokens,similarity}=require('../core/offline_cognition');
const {inspectSource,inspectPythonSource,inspectStructuredSource,accountRepositoryResult,mergeCandidates,revisionOf,useLearnedSkills,loadMaintenanceFindings,nextSchedulerDelay,recordSkillOutcomes,summarizeSkillMetrics,formatLearningLog,learningLogColor,applyProviderCooldown,clearProviderCooldown}=require('../services/repo_learning_loop');
const {compileSkillModules}=require('../services/skill_compiler');
const publicSources=require('../services/public_code_sources');
const {synthesizeSkills,useSynthesizedSkills,RECIPES}=require('../services/skill_synthesizer');
const {runSkillHealthSweep}=require('../services/skill_orchestrator');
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

test('ES modules with imports and top-level await are inspected as modules',()=>{
 const source='import { readFile } from "node:fs/promises";\nawait Promise.resolve();\nexport async function load(){ await Promise.resolve(1); }';
 const result=inspectSource('src/worker.mjs',source);
 assert.equal(result.parseable,true);
 assert.ok(result.functions.some(fn=>fn.name==='load'));
});

test('synthesized skill matching never dispatches Python skills to JavaScript files',()=>{
 const python={file:'src/api.py',functions:[{name:'load'}],classes:[{name:'Worker'}],_source:'def load():\n pass'};
 const javascript={file:'tests/agent.test.mjs',functions:[],classes:[],_source:'test("works",()=>assert.ok(true));'};
 assert.equal(RECIPES.research_python_api_surface.matches(python),true);
 assert.equal(RECIPES.research_python_api_surface.matches(javascript),false);
 assert.equal(RECIPES.research_js_async_flow.matches(javascript),false);
 assert.equal(RECIPES.research_test_surface.matches(javascript),true);
 const commented={file:'src/no-async.mjs',_source:'// async await are only comments\nexport function plain(){ return 1; }'};
 const realAsync={file:'src/async.mjs',_source:'import {x} from "x"; await Promise.resolve(x);'};
 assert.equal(RECIPES.research_js_async_flow.matches(commented),false);
 assert.equal(RECIPES.research_js_async_flow.matches(realAsync),true);
});

test('per-skill metrics report pass, failure, invalid-source and average duration',()=>{
 const metrics=summarizeSkillMetrics([
  {skill:'research_ast_analysis',success:true,duration_ms:12},
  {skill:'research_ast_analysis',success:false,duration_ms:3,error:'parse failed'},
  {skill:'research_validation',success:true,validation_valid:false,duration_ms:7}
 ]);
 const ast=metrics.find(item=>item.skill==='research_ast_analysis');
 const validation=metrics.find(item=>item.skill==='research_validation');
 assert.equal(ast.runs,2);assert.equal(ast.succeeded,1);assert.equal(ast.failed,1);
 assert.equal(ast.avg_ms,7.5);assert.equal(ast.execution_success_rate,50);
 assert.equal(validation.invalid_sources,1);assert.equal(validation.failed,0);
 assert.equal(validation.execution_success_rate,100);
});

test('learning log categories use distinct terminal colours while plain logs stay clean',()=>{
 assert.notEqual(learningLogColor('SKILL-USE','SUCCESS'),learningLogColor('SKILL-USE','FAILED'));
 assert.notEqual(learningLogColor('REPO','repo opened'),learningLogColor('FILE','file scanned'));
 const plain=formatLearningLog('FILE','sample.py scanned',false);
 assert.equal(plain.includes('\x1b['),false);
 assert.match(plain,/\[FILE\] sample\.py scanned/);
});

test('skill failures are visible in cycle-level reporting',()=>{
 const report={skill_failures:[]};
 recordSkillOutcomes(report,[{success:true,skill:'ok'},{success:false,repo:'example/repo',file:'src/a.mjs',skill:'research_ast_analysis',error:'Unexpected token'}]);
 assert.equal(report.skill_failures.length,1);
 assert.equal(report.skill_failures[0].skill,'research_ast_analysis');
 assert.match(report.skill_failures[0].error,/Unexpected token/);
 const count=recordSkillOutcomes(report,[{success:true,skill:'research_validation',validation_valid:false,repo:'example/repo',file:'src/broken.mjs',error:'Unexpected token'}]);
 assert.equal(count,2);
 assert.equal(report.validation_issues.length,1);
 assert.equal(report.validation_issues[0].file,'src/broken.mjs');
});
test('discovery rotates broad public-provider terms instead of exact long phrases',()=>{
 const gitlab0=publicSources.searchRequest('gitlab','self improving software',{provider_topic_cursors:{gitlab:0}});
 const gitlab1=publicSources.searchRequest('gitlab','self improving software',{provider_topic_cursors:{gitlab:1}});
 const hf=publicSources.searchRequest('huggingface','static analysis javascript',{provider_topic_cursors:{huggingface:0},hf_type_cursor:0});
 assert.equal(new URL(gitlab0.url).searchParams.get('search'),'agent');
 assert.equal(gitlab0.nextProviderTopicCursor,1);
 assert.notEqual(new URL(gitlab1.url).searchParams.get('search'),'self improving software');
 assert.equal(new URL(hf.url).searchParams.get('search'),'agent');
 assert.equal(hf.repoType,'models');
});

test('idle scheduler wakes at discovery cadence and pending queue polls faster',()=>{
 assert.equal(nextSchedulerDelay(0,900000,300000),300000);
 assert.equal(nextSchedulerDelay(4,900000,300000),30000);
});

test('maintenance replay rotates through stored public source snapshots',async()=>{
 const file=path.join(TEST_DATA,'source_snapshots.json');
 const existed=await fs.pathExists(file);
 const previous=existed?await fs.readJson(file):null;
 try{
  await fs.writeJson(file,{items:{
   'github:org/repo/src/a.py':{repo:'github:org/repo',file:'src/a.py',provider:'github',hash:'a',source:'def load():\n    return 1\nclass Worker:\n    pass',tags:['continual-learning']},
   'gitlab:group/project/src/b.js':{repo:'gitlab:group/project',file:'src/b.js',provider:'gitlab',hash:'b',source:'function run(){ return 1; }',tags:['ast-analysis']}
  }});
  const state={maintenance_cursor:0};
  const first=await loadMaintenanceFindings(state);
  assert.equal(first.length,2);
  assert.ok(first.some(item=>item.repo==='github:org/repo'&&item.file==='src/a.py'));
  assert.ok(first.some(item=>item.repo==='gitlab:group/project'&&item.file==='src/b.js'));
  assert.equal(state.maintenance_cursor,0);
 }finally{
  if(existed)await fs.writeJson(file,previous);
  else await fs.remove(file);
 }
});

test('Markdown and structured manifests are inspected as metadata without exposing values',()=>{
 const markdown=inspectStructuredSource('README.md',['# PIKA','','## Install','See [guide](https://example.invalid/guide).','','~~~js','run();','~~~'].join('\n'));
 assert.equal(markdown.parser,'markdown-structure-v1');
 assert.equal(markdown.headings.length,2);
 assert.equal(markdown.links.length,1);
 assert.equal(markdown.codeBlocks.length,1);
 const manifest=inspectStructuredSource('package.json','{"name":"pika","dependencies":{"express":"1"},"scripts":{"test":"node --test"}}');
 assert.equal(manifest.parser,'json-structure-v1');
 assert.equal(manifest.parseable,true);
 assert.ok(manifest.topLevelKeys.includes('dependencies'));
 assert.equal(Object.prototype.hasOwnProperty.call(manifest,'dependencies'),false);
 const config=inspectStructuredSource('config.yaml',['mode: offline','workers: 4','secret: hidden'].join('\n'));
 assert.equal(config.parser,'config-key-indexer-v1');
 assert.ok(config.keys.some(item=>item.name==='workers'));
 assert.ok(!Object.values(config).includes('hidden'));
});

test('source tree ranking retains code docs and structured manifests',()=>{
 const items=publicSources.normalizeTreeItems({provider:'github'},{tree:[
  {type:'blob',path:'README.md',size:1200},
  {type:'blob',path:'package.json',size:500},
  {type:'blob',path:'src/agent.py',size:900},
  {type:'blob',path:'docs/unrelated.png',size:200}
 ]});
 assert.deepEqual(items.map(item=>item.path).sort(),['README.md','package.json','src/agent.py'].sort());
 const ranked=publicSources.rankRelevantFiles(items);
 assert.ok(ranked.some(item=>item.path==='src/agent.py'));
 assert.ok(ranked.some(item=>item.path==='README.md'));
});

test('provider rate limits back off independently and can recover',()=>{
 const state={provider_cooldowns:{},provider_backoff_attempts:{}};
 const gh1=applyProviderCooldown(state,'github',0);
 const gh2=applyProviderCooldown(state,'github',0);
 const hf1=applyProviderCooldown(state,'huggingface',0);
 assert.equal(gh1.attempt,1);assert.equal(gh2.attempt,2);
 assert.ok(gh2.backoffMs>gh1.backoffMs);
 assert.equal(hf1.attempt,1);
 assert.ok(state.provider_cooldowns.github>0&&state.provider_cooldowns.huggingface>0);
 clearProviderCooldown(state,'github');
 assert.equal(state.provider_cooldowns.github,0);
 assert.equal(state.provider_backoff_attempts.github,0);
 assert.ok(state.provider_cooldowns.huggingface>0);
});

test('public source adapters normalize GitHub GitLab Hugging Face and Codeberg repos',async()=>{
 const fixtures={
  github:{items:[{id:1,full_name:'gh/team',default_branch:'main',pushed_at:'2026-12-01T00:00:00Z',html_url:'https://github.com/gh/team'}]},
  gitlab:[{id:2,path_with_namespace:'gl/team',default_branch:'main',last_activity_at:'2026-12-02T00:00:00Z',web_url:'https://gitlab.com/gl/team'}],
  huggingface:[{id:'hf/team',sha:'abcdef123456',lastModified:'2026-12-03T00:00:00Z'}],
  codeberg:{data:[{id:4,full_name:'cb/team',default_branch:'main',updated_at:'2026-12-04T00:00:00Z',html_url:'https://codeberg.org/cb/team'}]}
 };
 for(const provider of publicSources.PROVIDERS){
  const result=await publicSources.discoverPublicRepositories(provider,'continual learning',{hf_type_cursor:0},async url=>{
   assert.ok(url.startsWith('https://'));
   return fixtures[provider];
  });
  assert.equal(result.repos.length,1);
  assert.equal(result.repos[0].provider,provider);
  assert.ok(result.repos[0].full_name);
 }
 const hf=await publicSources.discoverPublicRepositories('huggingface','agent memory',{hf_type_cursor:1},async url=>{
  assert.ok(url.includes('/api/spaces'));
  return[{id:'org/space',sha:'revision1'}];
 });
 assert.equal(hf.repoType,'spaces');
 assert.equal(hf.nextHfTypeCursor,2);
});

test('public source adapters build provider-specific tree and raw file URLs',()=>{
 const cases=[
  [{provider:'github',full_name:'org/repo',default_branch:'main'},'https://api.github.com/repos/org/repo/git/trees/main?recursive=1','https://raw.githubusercontent.com/org/repo/main/src/agent.py'],
  [{provider:'gitlab',provider_id:42,full_name:'org/repo',default_branch:'main'},'https://gitlab.com/api/v4/projects/42/repository/tree?ref=main&recursive=true&per_page=100&page=1','https://gitlab.com/api/v4/projects/42/repository/files/src%2Fagent.py/raw?ref=main'],
  [{provider:'huggingface',repo_type:'spaces',full_name:'org/repo',default_branch:'main',source_revision:'abc123abc123abc123abc123abc123abc123abc1'},'https://huggingface.co/api/spaces/org/repo/tree/abc123abc123abc123abc123abc123abc123abc1?recursive=true&expand=false','https://huggingface.co/spaces/org/repo/resolve/abc123abc123abc123abc123abc123abc123abc1/src/agent.py'],
  [{provider:'codeberg',full_name:'org/repo',default_branch:'main'},'https://codeberg.org/api/v1/repos/org/repo/git/trees/main?recursive=true','https://codeberg.org/api/v1/repos/org/repo/raw/src/agent.py?ref=main']
 ];
 for(const [repo,treeUrl,rawUrl] of cases){
  assert.equal(publicSources.repositoryTreeUrl(repo),treeUrl);
  assert.equal(publicSources.sourceRequest(repo,'src/agent.py').url,rawUrl);
 }
 assert.equal(publicSources.providerForUrl('https://huggingface.co/api/models'),'huggingface');
 assert.equal(publicSources.providerForUrl('https://gitlab.com/api/v4/projects'),'gitlab');
 assert.equal(publicSources.providerForUrl('https://codeberg.org/api/v1/repos'),'codeberg');
});

test('public source tree normalizer rejects binaries, secrets and unrelated files',()=>{
 const repo={provider:'huggingface'};
 const items=publicSources.normalizeTreeItems(repo,[
  {type:'file',path:'src/agent.py',size:1200},
  {type:'file',path:'app.py',size:500},
  {type:'file',path:'weights/model.bin',size:900000},
  {type:'file',path:'.env',size:20},
  {type:'file',path:'src/logo.png',size:200},
  {type:'folder',path:'src/agents',size:0}
 ]);
 assert.deepEqual(items.map(item=>item.path),['src/agent.py','app.py']);
});

test('public provider queues do not collide when repositories share a name',()=>{
 const gh=publicSources.normalizeRepository('github',{full_name:'same/project',default_branch:'main',pushed_at:'rev-a'});
 const gl=publicSources.normalizeRepository('gitlab',{path_with_namespace:'same/project',id:9,default_branch:'main',last_activity_at:'rev-a'});
 const hf=publicSources.normalizeRepository('huggingface',{id:'same/project',sha:'rev-a'},{repoType:'models'});
 const queue=mergeCandidates([],[gh,gl,hf],new Set());
 assert.equal(queue.length,3);
 assert.equal(new Set(queue.map(item=>item.revision)).size,3);
 assert.ok(queue.every(item=>item.provider));
});

test('empty source files are skipped instead of counted as failed skill runs',async()=>{
 const events=await useLearnedSkills([{repo:'example/repo',file:'src/__init__.py',_source:'  \n\t'}],{skills:[]});
 assert.deepEqual(events,[]);
});

test('public source adapters normalize GitHub GitLab Hugging Face and Codeberg repos',async()=>{
 const fixtures={
  github:{items:[{id:1,full_name:'gh/team',default_branch:'main',pushed_at:'2026-12-01T00:00:00Z',html_url:'https://github.com/gh/team'}]},
  gitlab:[{id:2,path_with_namespace:'gl/team',default_branch:'main',last_activity_at:'2026-12-02T00:00:00Z',web_url:'https://gitlab.com/gl/team'}],
  huggingface:[{id:'hf/team',sha:'abcdef123456',lastModified:'2026-12-03T00:00:00Z'}],
  codeberg:{data:[{id:4,full_name:'cb/team',default_branch:'main',updated_at:'2026-12-04T00:00:00Z',html_url:'https://codeberg.org/cb/team'}]}
 };
 for(const provider of publicSources.PROVIDERS){
  const result=await publicSources.discoverPublicRepositories(provider,'continual learning',{hf_type_cursor:0},async url=>{
   assert.ok(url.startsWith('https://'));
   return fixtures[provider];
  });
  assert.equal(result.repos.length,1);
  assert.equal(result.repos[0].provider,provider);
  assert.ok(result.repos[0].full_name);
 }
 const hf=await publicSources.discoverPublicRepositories('huggingface','agent memory',{hf_type_cursor:1},async url=>{
  assert.match(url,/api\/spaces/);
  return[{id:'org/space',sha:'revision1'}];
 });
 assert.equal(hf.repoType,'spaces');
 assert.equal(hf.nextHfTypeCursor,2);
});

test('public source adapters build provider-specific tree and raw file URLs',()=>{
 const cases=[
  [{provider:'github',full_name:'org/repo',default_branch:'main'},'https://api.github.com/repos/org/repo/git/trees/main?recursive=1','https://raw.githubusercontent.com/org/repo/main/src/agent.py'],
  [{provider:'gitlab',provider_id:42,full_name:'org/repo',default_branch:'main'},'https://gitlab.com/api/v4/projects/42/repository/tree?ref=main&recursive=true&per_page=100&page=1','https://gitlab.com/api/v4/projects/42/repository/files/src%2Fagent.py/raw?ref=main'],
  [{provider:'huggingface',repo_type:'spaces',full_name:'org/repo',default_branch:'main',source_revision:'abc123abc123abc123abc123abc123abc123abc1'},'https://huggingface.co/api/spaces/org/repo/tree/abc123abc123abc123abc123abc123abc123abc1?recursive=true&expand=false','https://huggingface.co/spaces/org/repo/resolve/abc123abc123abc123abc123abc123abc123abc1/src/agent.py'],
  [{provider:'codeberg',full_name:'org/repo',default_branch:'main'},'https://codeberg.org/api/v1/repos/org/repo/git/trees/main?recursive=true','https://codeberg.org/api/v1/repos/org/repo/raw/src/agent.py?ref=main']
 ];
 for(const [repo,treeUrl,rawUrl] of cases){
  assert.equal(publicSources.repositoryTreeUrl(repo),treeUrl);
  assert.equal(publicSources.sourceRequest(repo,'src/agent.py').url,rawUrl);
 }
 assert.equal(publicSources.providerForUrl('https://huggingface.co/api/models'),'huggingface');
 assert.equal(publicSources.providerForUrl('https://gitlab.com/api/v4/projects'),'gitlab');
 assert.equal(publicSources.providerForUrl('https://codeberg.org/api/v1/repos'),'codeberg');
});

test('public source tree normalizer rejects binaries, secrets and unrelated files',()=>{
 const repo={provider:'huggingface'};
 const items=publicSources.normalizeTreeItems(repo,[
  {type:'file',path:'src/agent.py',size:1200},
  {type:'file',path:'weights/model.bin',size:900000},
  {type:'file',path:'.env',size:20},
  {type:'file',path:'src/logo.png',size:200},
  {type:'folder',path:'src/agents',size:0}
 ]);
 assert.deepEqual(items.map(item=>item.path),['src/agent.py']);
});

test('public provider queues do not collide when repositories share a name',()=>{
 const gh=publicSources.normalizeRepository('github',{full_name:'same/project',default_branch:'main',pushed_at:'rev-a'});
 const gl=publicSources.normalizeRepository('gitlab',{path_with_namespace:'same/project',id:9,default_branch:'main',last_activity_at:'rev-a'});
 const hf=publicSources.normalizeRepository('huggingface',{id:'same/project',sha:'rev-a'},{repoType:'models'});
 const queue=mergeCandidates([],[gh,gl,hf],new Set());
 assert.equal(queue.length,3);
 assert.equal(new Set(queue.map(item=>item.revision)).size,3);
 assert.ok(queue.every(item=>item.provider));
});

test('unparseable JavaScript only runs its validator and not AST/performance analyzers',async()=>{
 const compiler=require('../services/skill_compiler');
 const registry=compiler.ensureBaseSkills({skills:[],sources:[]});
 await compiler.compileSkillModules(registry);
 const events=await useLearnedSkills([{repo:'example/repo',file:'src/broken.mjs',hash:'broken',parseable:false,_source:'export { broken'}],registry);
 const fileEvents=events.filter(event=>event.file);
 assert.equal(fileEvents.length,1);
 assert.equal(fileEvents[0].skill,'research_validation');
 assert.equal(fileEvents[0].validation_valid,false);
 assert.ok(!fileEvents.some(event=>['research_ast_analysis','research_performance'].includes(event.skill)));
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
 const registry=await fs.readJson(path.join(TEST_DATA,'skills_registry.json'));
 assert.ok(registry.skills.find(skill=>skill.id==='research_ast_analysis').uses>=1);
});

test('synthesized skills ignore whitespace-only source files',async()=>{
 const registry={skills:[],sources:[]};
 const findings=[
  {repo:'example/empty',file:'src/empty.py',hash:'empty',_source:' \n\t'},
  {repo:'example/python',file:'src/api.py',hash:'valid',_source:'def load():\n return 1\nclass Worker:\n pass',functions:[{name:'load'}],classes:[{name:'Worker'}]}
 ];
 const synthesis=await synthesizeSkills(findings,registry);
 assert.ok(synthesis.created.some(skill=>skill.id==='research_python_api_surface'));
 const usage=await useSynthesizedSkills(findings,registry);
 assert.ok(usage.every(event=>event.file!=='src/empty.py'));
});

test('autonomous synthesizer creates, self-tests and immediately uses evidence-matched skills',async()=>{
 const registry={skills:[],sources:[]};
 const findings=[
  {repo:'example/python',file:'src/api.py',url:'https://github.com/example/python/blob/main/src/api.py',hash:'py-api',functions:[{name:'load'},{name:'health'}],classes:[{name:'Worker'}],_source:"import os\nfrom flask import Flask\napp=Flask(__name__)\n@app.get('/health')\ndef health(): return os.getenv('APP_MODE')\nclass Worker: pass"},
  {repo:'example/js',file:'src/async.mjs',url:'https://github.com/example/js/blob/main/src/async.mjs',hash:'js-async',_source:'import { readFile } from "node:fs/promises";\nawait Promise.resolve();\nconst router = require("express").Router(); router.post("/run", run);\nconst key=process.env.API_KEY;\nexport async function load(){ await Promise.resolve(1); }'},
  {repo:'example/tests',file:'tests/agent.test.js',url:'https://github.com/example/tests/blob/main/tests/agent.test.js',hash:'js-test',_source:'const test=require("node:test"); test("works",()=>{ assert.ok(true); });'},
  {repo:'example/security',file:'src/runner.py',url:'https://github.com/example/security/blob/main/src/runner.py',hash:'py-security',_source:'import subprocess\nsubprocess.run(command, shell=True)\nvalue = eval(user_input)'},
  {repo:'example/docs',file:'README.md',url:'https://github.com/example/docs/blob/main/README.md',hash:'docs-card',_source:['# Model Card','','## Usage','Read the [guide](https://example.invalid/guide).','','~~~python','run();','~~~'].join('\n')},
  {repo:'example/manifest',file:'package.json',url:'https://github.com/example/manifest/blob/main/package.json',hash:'manifest',_source:'{"name":"fixture","dependencies":{"acorn":"1"},"scripts":{"test":"node --test"}}'}
 ];
 const synthesis=await synthesizeSkills(findings,registry);
 const created=synthesis.created;
 assert.equal(created.length,9);
 assert.equal(synthesis.updated.length,0);
 assert.ok(created.every(skill=>skill.self_test==='passed'&&skill.created_by==='pika-autonomous-skill-synthesizer'&&skill.recipe_version===4));
 const usage=await useSynthesizedSkills(findings,registry);
 assert.equal(usage.length,14);
 assert.ok(usage.every(event=>event.success));
 assert.ok(usage[0].summary.includes('symbolCount'));
 assert.ok(registry.skills.every(skill=>skill.uses>=1));
});

test('health observer checks all seven base and nine generated skills sequentially',async()=>{
 const compiler=require('../services/skill_compiler');
 const registry=compiler.ensureBaseSkills({skills:[],sources:[]});
 await compiler.compileSkillModules(registry);
 const findings=[
  {repo:'example/python',file:'src/api.py',url:'https://github.com/example/python/blob/main/src/api.py',hash:'py-health',functions:[{name:'load'},{name:'health'}],classes:[{name:'Worker'}],_source:"import os\nfrom flask import Flask\napp=Flask(__name__)\n@app.get('/health')\ndef health(): return os.getenv('APP_MODE')\nclass Worker: pass"},
  {repo:'example/js',file:'src/async.mjs',url:'https://github.com/example/js/blob/main/src/async.mjs',hash:'js-health',_source:'import {readFile} from "node:fs/promises"; await readFile("x"); export async function load(){ await Promise.resolve(1); }'},
  {repo:'example/tests',file:'tests/agent.test.js',url:'https://github.com/example/tests/blob/main/tests/agent.test.js',hash:'test-health',_source:'const test=require("node:test"); test("works",()=>{ assert(true); });'},
  {repo:'example/security',file:'src/runner.py',url:'https://github.com/example/security/blob/main/src/runner.py',hash:'security-health',_source:'import subprocess\nsubprocess.run(command, shell=True)\nvalue = eval(user_input)'},
  {repo:'example/docs',file:'README.md',url:'https://github.com/example/docs/blob/main/README.md',hash:'docs-health',_source:['# Model Card','','## Usage','See [guide](https://example.invalid/guide).','','~~~python','run();','~~~'].join('\n')},
  {repo:'example/manifest',file:'package.json',url:'https://github.com/example/manifest/blob/main/package.json',hash:'manifest-health',_source:'{"name":"fixture","dependencies":{"acorn":"1"},"scripts":{"test":"node --test"}}'}
 ];
 await synthesizeSkills(findings,registry);
 await compiler.compileSkillModules(registry);
 const result=await runSkillHealthSweep(registry);
 assert.equal(result.checked,16);
 assert.equal(result.failed,0);
 assert.equal(result.skipped,0);
 assert.equal(result.passed,16);
});

test('existing synthesized skills upgrade their recipe without resetting learned usage',async()=>{
 const dir=path.join(TEST_DATA,'generated_skills');
 await fs.ensureDir(dir);
 const modulePath=path.join(dir,'research_js_async_flow.js');
 await fs.writeFile(modulePath,"module.exports={run(){return {success:true,result:{old:true}}}};",'utf8');
 const registry={skills:[{id:'research_js_async_flow',name:'Old async skill',capability:'old',uses:17,version:1,recipe_version:1,created_by:'pika-autonomous-skill-synthesizer',examples:[{hash:'old-example'}]}],sources:[]};
 const result=await synthesizeSkills([],registry);
 assert.equal(result.created.length,0);
 assert.equal(result.updated.length,1);
 assert.equal(registry.skills[0].uses,17);
 assert.equal(registry.skills[0].version,2);
 assert.equal(registry.skills[0].recipe_version,4);
 assert.ok(registry.skills[0].examples.some(item=>item.hash==='old-example'));
 delete require.cache[require.resolve(modulePath)];
 const esm='import { readFile } from "node:fs/promises";\nawait Promise.resolve();\nexport async function load(){ await Promise.resolve(1); }';
 const refreshed=require(modulePath).run({source:esm,file:'sample.mjs'});
 assert.equal(refreshed.success,true);
 assert.equal(refreshed.result.awaitCount,2);
});

test('compiler generates runnable deterministic local skill modules',async()=>{
 const skills=['research_ast_analysis','research_validation','research_code_evolution','research_continual_learning','research_repository_research','research_performance','research_python_structure'].map(id=>({id,name:id,examples:[]}));
 const result=await compileSkillModules({skills});
 assert.equal(result.count,7);
 assert.equal(result.total_count,7);
 assert.equal(result.base_modules,7);
 assert.equal(result.synthesized_modules,0);
 const dir=path.join(TEST_DATA,'generated_skills');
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
 const esm='import { readFile } from "node:fs/promises";\nawait Promise.resolve();\nexport async function load(){ await Promise.resolve(1); }';
 const esmAst=require(astPath).run({source:esm,file:'sample.mjs'});
 assert.equal(esmAst.success,true);
 assert.equal(esmAst.result.functionCount,1);
 const esmValid=require(validatePath).run({source:esm,file:'sample.mjs'});
 assert.equal(esmValid.result.valid,true);
 const performancePath=path.join(dir,'research_performance.js');
 const performance=require(performancePath).run({source:esm,file:'sample.mjs'});
 assert.equal(performance.success,true);
 assert.equal(performance.result.awaits,2);
});

test('Hugging Face uses a branch, not a timestamp, as git revision',()=>{
 const stamped={provider:'huggingface',repo_type:'models',full_name:'example/model',default_branch:'main',source_revision:'2026-12-18T01:44:09.000Z'};
 assert.equal(publicSources.fetchRef(stamped),'main');
 assert.match(publicSources.repositoryTreeUrl(stamped),/\/tree\/main\?/);
 assert.match(publicSources.sourceRequest(stamped,'README.md').url,/\/resolve\/main\/README\.md$/);
 const sha='a'.repeat(40);
 const pinned={...stamped,source_revision:sha};
 assert.equal(publicSources.fetchRef(pinned),sha);
 assert.ok(publicSources.repositoryTreeUrl(pinned).includes('/tree/'+sha));
});

test('skill guidance derives search terms from missing, weak and unused skills',()=>{
 const guidance=require('../services/skill_guidance');
 const registry={skills:[{id:'research_ast_analysis',uses:50},{id:'research_security_surface',uses:0}]};
 const usageRows=Array.from({length:6},(_,i)=>({skill:'research_ast_analysis',success:i<2}));
 const patterns={items:[{tags:['continual-learning'],summary:'orchestration frequency=9'},{tags:['continual-learning'],summary:'with frequency=20'}]};
 const list=guidance.buildGuidance({registry,patterns,usageRows,recipeIds:['research_api_contract'],composites:[]});
 const reasons=list.map(item=>item.reason);
 assert.equal(list[0].reason,'missing_skill:research_api_contract');
 assert.ok(reasons.some(reason=>reason.startsWith('weak_skill:research_ast_analysis')));
 assert.ok(reasons.includes('underused_skill:research_security_surface'));
 assert.ok(list.some(item=>item.term==='orchestration'&&item.reason==='learned_concept'));
 assert.ok(!list.some(item=>item.term==='with'));
});

test('guided discovery alternates with rotation without skipping rotation terms',()=>{
 const guidance=require('../services/skill_guidance');
 assert.equal(guidance.shouldUseGuided({}),false);
 assert.equal(guidance.shouldUseGuided({discovery_count:1}),true);
 assert.equal(guidance.shouldUseGuided({discovery_count:2}),false);
 const base={provider_topic_cursors:{gitlab:2}};
 const plain=publicSources.chooseProviderTerm('gitlab',base);
 const guided=publicSources.chooseProviderTerm('gitlab',{...base,guided_query:'security scanner'});
 assert.equal(plain.nextCursor,3);
 assert.equal(guided.query,'security scanner');
 assert.equal(guided.nextCursor,2);
 const state={guided_recent:['security scanner']};
 const picked=guidance.pickGuidedTerm([{term:'security scanner',reason:'a'},{term:'rest api',reason:'b'}],state);
 assert.equal(picked.term,'rest api');
 guidance.recordGuided(state,picked);
 assert.deepEqual(state.guided_recent,['security scanner','rest api']);
});

test('composed skills are built only from proven constituent skills and are self-tested',async()=>{
 const tmp=await fs.mkdtemp(path.join(os.tmpdir(),'pika-compose-'));
 process.env.PIKA_DATA_DIR=tmp;
 try{
  const composer=require('../services/skill_composer');
  const gen=path.join(tmp,'generated_skills');await fs.ensureDir(gen);
  const need=['research_security_surface','research_dependency_surface','research_config_surface','research_api_contract'];
  for(const id of need)await fs.writeFile(path.join(gen,id+'.js'),RECIPES[id].source,'utf8');
  const finding={repo:'example/svc',file:'server.js',hash:'h1',url:'https://example.invalid/server.js',_source:"const express=require('express');\nconst router=express.Router();\nrouter.get('/health',h);\nconst k=process.env.API_KEY;\neval(x);"};
  const registry={skills:need.map(id=>({id,uses:0,last_result:null,created_by:'pika-autonomous-skill-synthesizer'}))};
  let result=await composer.composeSkills([finding],registry);
  assert.equal(result.created.length,0,'unproven constituents must block composition');
  for(const skill of registry.skills){skill.uses=composer.MIN_PROVEN_USES;skill.last_result='success';}
  result=await composer.composeSkills([finding],registry);
  assert.deepEqual(result.created.map(skill=>skill.id).sort(),['composite_code_risk_profile','composite_service_blueprint']);
  const risk=registry.skills.find(skill=>skill.id==='composite_code_risk_profile');
  assert.equal(risk.created_by,'pika-skill-composer');
  assert.deepEqual(risk.composed_from,['research_security_surface','research_dependency_surface','research_config_surface']);
  const usage=await composer.useComposedSkills([finding],registry);
  assert.equal(usage.length,2);
  assert.ok(usage.every(event=>event.success&&event.composed));
  assert.match(usage.find(event=>event.skill==='composite_code_risk_profile').summary,/"riskLevel":"review"/);
  assert.match(usage.find(event=>event.skill==='composite_service_blueprint').summary,/"kind":"service"/);
  const again=await composer.composeSkills([finding],registry);
  assert.equal(again.created.length,0,'an existing composite is reused, not recreated');
  const {FIXTURES,validateHealthResult}=require('../services/skill_orchestrator');
  for(const id of ['composite_code_risk_profile','composite_service_blueprint']){
   const output=require(path.join(gen,id+'.js')).run({...FIXTURES[id]});
   assert.equal(validateHealthResult(id,output).passed,true,id+' health fixture');
  }
 }finally{
  process.env.PIKA_DATA_DIR=TEST_DATA;
  await fs.remove(tmp);
 }
});

test('governor backs off only after a real stall and caps the delay',()=>{
 const governor=require('../services/learning_governor');
 assert.equal(governor.backoffDelay(30000,0),30000);
 assert.equal(governor.backoffDelay(30000,governor.STALL_THRESHOLD-1),30000);
 assert.equal(governor.backoffDelay(30000,governor.STALL_THRESHOLD),60000);
 assert.equal(governor.backoffDelay(30000,governor.STALL_THRESHOLD+2),240000);
 assert.equal(governor.backoffDelay(30000,500),governor.MAX_BACKOFF_MS);
 assert.equal(governor.backoffDelay(30*60000,50),30*60000,'never shortens a longer base delay');
 assert.equal(governor.cycleProgressed({files:0,repositories:0,skills_created:0}),false);
 assert.equal(governor.cycleProgressed({files:3}),true);
 assert.equal(governor.cycleProgressed({repositories:1}),true);
});

test('permanent source errors are dropped at once while transient ones are retried',()=>{
 const governor=require('../services/learning_governor');
 assert.equal(governor.isPermanentSourceError('huggingface HTTP 404: {"error":"Invalid rev id"}'),true);
 assert.equal(governor.isPermanentSourceError('gitlab HTTP 410: gone'),true);
 assert.equal(governor.isPermanentSourceError('github HTTP 500: server error'),false);
 assert.equal(governor.isPermanentSourceError('request timed out'),false);
});

test('maintenance replay does one full pass per skill version and then stops',async()=>{
 const governor=require('../services/learning_governor');
 const file=path.join(TEST_DATA,'source_snapshots.json');
 await fs.writeJson(file,{items:{
  'github:org/repo/a.py':{repo:'github:org/repo',file:'a.py',provider:'github',hash:'a',source:'def a():\n    return 1'},
  'github:org/repo/b.py':{repo:'github:org/repo',file:'b.py',provider:'github',hash:'b',source:'def b():\n    return 2'},
  'github:org/repo/c.py':{repo:'github:org/repo',file:'c.py',provider:'github',hash:'c',source:'def c():\n    return 3'}
 }});
 const prior=process.env.PIKA_MAINTENANCE_FILES_PER_CYCLE;
 process.env.PIKA_MAINTENANCE_FILES_PER_CYCLE='2';
 try{
  const registry={skills:[{id:'research_validation',version:1,recipe_version:1}]};
  const gate=()=>({fingerprint:governor.replayFingerprint(registry)});
  const state={maintenance_cursor:0};
  const first=await loadMaintenanceFindings(state,new Set(),gate());
  const second=await loadMaintenanceFindings(state,new Set(),gate());
  assert.equal(first.length+second.length,3+1,'second call wraps to finish the third file plus one repeat of the window');
  const third=await loadMaintenanceFindings(state,new Set(),gate());
  assert.equal(third.length,0,'full pass done: no more replay');
  assert.equal((await loadMaintenanceFindings(state,new Set(),gate())).length,0);
  registry.skills[0].version=2;
  const afterUpgrade=await loadMaintenanceFindings(state,new Set(),gate());
  assert.ok(afterUpgrade.length>0,'a skill version change triggers a new regression pass');
  registry.skills.push({id:'composite_code_risk_profile',version:1,recipe_version:1});
  assert.notEqual(governor.replayFingerprint(registry),governor.replayFingerprint({skills:[registry.skills[0]]}),'a new skill triggers replay');
  const ungated=await loadMaintenanceFindings({maintenance_cursor:0});
  assert.ok(ungated.length>0,'calls without a gate keep the old behaviour');
 }finally{
  if(prior===undefined)delete process.env.PIKA_MAINTENANCE_FILES_PER_CYCLE;else process.env.PIKA_MAINTENANCE_FILES_PER_CYCLE=prior;
  await fs.remove(file);
 }
});

test('replay does not inflate live skill counters but keeps replay_runs and failures visible',()=>{
 const governor=require('../services/learning_governor');
 const registry={skills:[{id:'a',uses:5,last_used_at:'t0',last_result:'success'},{id:'base'}]};
 const before=governor.snapshotCounters(registry);
 registry.skills[0].uses=9;registry.skills[0].last_used_at='t1';registry.skills[0].last_result='failed';
 registry.skills[1].uses=2;registry.skills[1].last_used_at='t1';
 governor.restoreLiveCounters(registry,before);
 assert.equal(registry.skills[0].uses,5);
 assert.equal(registry.skills[0].last_used_at,'t0');
 assert.equal(registry.skills[0].replay_runs,4);
 assert.equal(registry.skills[0].last_result,'failed','a replay regression stays visible');
 assert.equal('uses' in registry.skills[1],false,'a skill that never tracked uses does not gain a counter');
 assert.equal(registry.skills[1].replay_runs,2);
});

test('skill guidance ignores replayed usage rows when judging weak skills',()=>{
 const guidance=require('../services/skill_guidance');
 const registry={skills:[{id:'research_ast_analysis',uses:50}]};
 const replayFailures=Array.from({length:10},()=>({skill:'research_ast_analysis',success:false,replay:true}));
 const list=guidance.buildGuidance({registry,patterns:{items:[]},usageRows:replayFailures,recipeIds:[],composites:[]});
 assert.ok(!list.some(item=>item.reason.startsWith('weak_skill:')),'replay failures alone must not mark a skill weak');
 const live=Array.from({length:6},()=>({skill:'research_ast_analysis',success:false}));
 const weak=guidance.buildGuidance({registry,patterns:{items:[]},usageRows:live,recipeIds:[],composites:[]});
 assert.ok(weak.some(item=>item.reason.startsWith('weak_skill:research_ast_analysis')));
});
