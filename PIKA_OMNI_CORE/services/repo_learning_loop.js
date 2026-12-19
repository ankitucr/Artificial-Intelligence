'use strict';
const fs=require('fs-extra'),path=require('path'),crypto=require('crypto'),acorn=require('acorn');
const {compileSkillModules}=require('./skill_compiler');
const publicSources=require('./public_code_sources');
const governor=require('./learning_governor');
const {runSkillHealthSweep}=require('./skill_orchestrator');
require('dotenv').config({path:path.join(__dirname,'../.env')});
const DATA=process.env.PIKA_DATA_DIR||path.join(__dirname,'../data'),REGISTRY=path.join(DATA,'skills_registry.json'),STATE=path.join(DATA,'repo_learning_state.json'),QUEUE=path.join(DATA,'repo_learning_queue.json'),LOG=path.join(DATA,'repo_learning.jsonl'),TEXT_LOG=path.join(DATA,'repo_learning.log'),USAGE_LOG=path.join(DATA,'skill_usage.jsonl'),PATTERNS=path.join(DATA,'learned_patterns.json'),SNAPSHOTS=path.join(DATA,'source_snapshots.json');
const TOPICS=['autonomous code evolution','self improving software','static analysis javascript','repository mining code intelligence','continual learning software agents','program synthesis testing','software agent memory planning','incremental learning algorithms'];
const DENY=/\.env|secret|token|credential|private|key\.pem|id_rsa/i,VERBOSE=process.env.PIKA_LEARNING_VERBOSE!=='0';
const MAX_REPOS=Math.max(1,Math.min(4,Number(process.env.PIKA_LEARNING_REPOS_PER_CYCLE||2))),MAX_FILES=Math.max(1,Math.min(8,Number(process.env.PIKA_LEARNING_FILES_PER_REPO||6))),INTERVAL_MINUTES=Math.max(5,Number(process.env.PIKA_LEARNING_INTERVAL_MINUTES||15)),TOKEN=(process.env.GITHUB_TOKEN||'').trim();
const QUEUE_POLL_MS=TOKEN?10000:30000;
const ENABLED_PROVIDERS=publicSources.parseList(process.env.PIKA_PUBLIC_CODE_SOURCES||'github,gitlab,huggingface,codeberg');
const PROVIDER_DISCOVERY_MINUTES=Math.max(3,Number(process.env.PIKA_PROVIDER_DISCOVERY_MINUTES||5));
let busy=false;
let runtimeStatus={status:'idle',phase:'idle',started_at:null,updated_at:new Date().toISOString(),topic:null,repository:null,files_done:0,files_total:0,repositories_done:0,queue_pending:0,blocked_until:null,message:'Waiting for first cycle'};
class GitHubRateLimitError extends Error{constructor(message,retryAt,details={}){super(message);this.name='GitHubRateLimitError';this.retryAt=retryAt;this.details=details;}}
class SourceTooLargeError extends Error{constructor(message){super(message);this.name='SourceTooLargeError';}}
const LOG_COLORS={
 RESET:'\x1b[0m',BOLD:'\x1b[1m',CYAN:'\x1b[38;5;51m',BLUE:'\x1b[38;5;39m',
 MAGENTA:'\x1b[38;5;213m',GRAY:'\x1b[38;5;244m',GREEN:'\x1b[38;5;82m',
 RED:'\x1b[38;5;196m',YELLOW:'\x1b[38;5;226m',ORANGE:'\x1b[38;5;208m',
 PURPLE:'\x1b[38;5;141m',WHITE:'\x1b[38;5;231m'
};
function learningLogColor(level,message=''){
 const text=String(message).toUpperCase();
 if(level==='SKILL-USE')return /FAILED|ERROR/.test(text)?LOG_COLORS.RED:LOG_COLORS.GREEN;
 if(level==='SOURCE-SEARCH')return LOG_COLORS.BLUE;
 if(level==='SKILL-SYNTH')return /REJECTED/.test(text)?LOG_COLORS.RED:/UPDATED/.test(text)?LOG_COLORS.CYAN:LOG_COLORS.GREEN;
 if(['SKILL-FAILURE','SKILL-ERROR','CYCLE-FAIL','TIMER-ERROR','DROP'].includes(level))return LOG_COLORS.RED;
 if(level==='FILE-WARN')return LOG_COLORS.YELLOW;
 if(['SKILL-INVALID','VALIDATION-ISSUE'].includes(level))return LOG_COLORS.ORANGE;
 if(['RATE-LIMIT','RETRY','SEARCH-ERROR','DISCOVERY-PAUSE','SOURCE-COOLDOWN','STALL'].includes(level))return LOG_COLORS.YELLOW;
 if(['SOURCE-SEARCH','SEARCH','SEARCH-RESULT','DISCOVERY'].includes(level))return LOG_COLORS.BLUE;
 
 if(['QUEUE','REPO','TREE','REPO-DONE'].includes(level))return LOG_COLORS.MAGENTA;
 if(['FILE','FILE-SKIP'].includes(level))return LOG_COLORS.GRAY;
 if(['CHECKPOINT','MEMORY','PATTERN'].includes(level))return LOG_COLORS.PURPLE;
 if(level==='CYCLE-DONE')return /SKILL_FAILURES=[1-9]|VALIDATION_ISSUES=[1-9]|ERRORS=[1-9]/.test(text)?LOG_COLORS.YELLOW:LOG_COLORS.GREEN;
 if(['CYCLE-START','SCHEDULER','LOOP-NEXT','SLEEP','BOOT','LEGEND'].includes(level))return LOG_COLORS.CYAN;
 if(['SKILLS-READY','SKILLS-UPGRADED','SKILL-METRICS'].includes(level))return LOG_COLORS.WHITE;
 return LOG_COLORS.WHITE;
}
function formatLearningLog(level,message,withColor=true){
 const line='[PIKA LEARN]['+new Date().toISOString().slice(11,19)+']['+level+'] '+message;
 if(!withColor||process.env.NO_COLOR!==undefined)return line;
 return learningLogColor(level,message)+line+LOG_COLORS.RESET;
}
function log(level,message){
 const plain=formatLearningLog(level,message,false);
 const colored=process.env.NO_COLOR!==undefined?plain:learningLogColor(level,message)+plain+LOG_COLORS.RESET;
 console.log(colored);
 fs.ensureDir(DATA).then(()=>fs.appendFile(TEXT_LOG,plain+'\n')).catch(()=>{});
}
function setStatus(patch){runtimeStatus={...runtimeStatus,...patch,updated_at:new Date().toISOString()};}
function retryAtFromHeaders(response,now=Date.now()){const retry=Number(response.headers.get('retry-after')||0),remaining=response.headers.get('x-ratelimit-remaining'),reset=Number(response.headers.get('x-ratelimit-reset')||0);if(retry>0)return now+retry*1000+1500;if(remaining==='0'&&reset>0)return Math.max(now+60000,reset*1000+2000);return now+60000;}
async function getJson(url){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
 try{
  const provider=publicSources.providerForUrl(url);
  const requestHeaders={'User-Agent':'PIKA-Omni-Core/4.0','Accept':'application/json'};
  // Never forward the GitHub credential to another provider.
  if(provider==='github'){
   requestHeaders.Accept='application/vnd.github+json';
   if(TOKEN&&new URL(url).hostname==='api.github.com')requestHeaders.Authorization='Bearer '+TOKEN;
  }
  const response=await fetch(url,{headers:requestHeaders,signal:controller.signal});
  if(!response.ok){
   const body=await response.text().catch(()=>''),message=(()=>{try{return JSON.parse(body).message||body;}catch(_){return body;}})();
   const isRate=[403,429].includes(response.status)&&(/rate limit|secondary rate|abuse|temporarily blocked|too many requests/i.test(message)||response.headers.get('x-ratelimit-remaining')==='0'||response.status===429);
   if(isRate)throw new GitHubRateLimitError(provider+' HTTP '+response.status+' rate limit: '+String(message).slice(0,240),retryAtFromHeaders(response),{provider,status:response.status,remaining:response.headers.get('x-ratelimit-remaining'),reset:response.headers.get('x-ratelimit-reset'),retryAfter:response.headers.get('retry-after'),resource:response.headers.get('x-ratelimit-resource')});
   throw new Error(provider+' HTTP '+response.status+': '+String(message).slice(0,240));
  }
  return await response.json();
 }finally{clearTimeout(timer);}
}
async function getText(url){
 const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),12000);
 try{
  const provider=publicSources.providerForUrl(url);
  const response=await fetch(url,{headers:{'User-Agent':'PIKA-Omni-Core/4.0'},signal:controller.signal});
  if(!response.ok){
   const body=await response.text().catch(()=>'');
   const isRate=[403,429].includes(response.status)&&(/rate limit|secondary rate|abuse|temporarily blocked|too many requests/i.test(body)||response.headers.get('x-ratelimit-remaining')==='0'||response.status===429);
   if(isRate)throw new GitHubRateLimitError(provider+' source '+response.status+' rate limit: '+String(body).slice(0,180),retryAtFromHeaders(response),{provider,status:response.status,remaining:response.headers.get('x-ratelimit-remaining'),reset:response.headers.get('x-ratelimit-reset'),retryAfter:response.headers.get('retry-after'),resource:response.headers.get('x-ratelimit-resource')});
   throw new Error('Source HTTP '+response.status);
  }
  const declaredBytes=Number(response.headers.get('content-length')||0);if(declaredBytes>180000)throw new SourceTooLargeError('Source exceeds 180KB inspection limit');const text=await response.text();if(Buffer.byteLength(text,'utf8')>180000)throw new SourceTooLargeError('Source exceeds 180KB inspection limit');return text;
 }finally{clearTimeout(timer);}
}
function classify(name,source){const value=(name+' '+source.slice(0,16000)).toLowerCase(),tags=[];if(/evolv|mutat|self.?improv|patch|rollback/.test(value))tags.push('code-evolution');if(/learn|train|feedback|continual|dataset|incremental/.test(value))tags.push('continual-learning');if(/ast|parser|acorn|babel|syntax/.test(value))tags.push('ast-analysis');if(/test|assert|coverage|regression|validation/.test(value))tags.push('validation');if(/search|crawl|github|repository|index/.test(value))tags.push('repository-research');if(/cache|queue|worker|async|stream|performance/.test(value))tags.push('performance');return [...new Set(tags)];}
function inspectSource(file,source){let ast;const sourceType=/\.mjs$/i.test(file)?'module':'unambiguous';try{ast=acorn.parse(source,{ecmaVersion:'latest',sourceType,allowHashBang:true});}catch(error){return{file,parseable:false,error:error.message,tags:classify(file,source)};}const functions=[];function walk(node){if(!node||typeof node!=='object')return;if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(node.type))functions.push({name:node.id?.name||'anonymous',kind:node.type,async:!!node.async,start:node.start,end:node.end,lines:source.slice(0,node.start).split('\n').length});for(const[key,value]of Object.entries(node)){if(key==='start'||key==='end'||key==='loc')continue;if(Array.isArray(value))value.forEach(walk);else if(value&&typeof value==='object')walk(value);}}walk(ast);return{file,parseable:true,functions:functions.slice(0,120),tags:classify(file,source),hash:crypto.createHash('sha256').update(source).digest('hex')};}
function inspectPythonSource(file,source){
 const lines=String(source).split(/\r?\n/),functions=[],classes=[],imports=[];
 const hash=crypto.createHash('sha256').update(String(source)).digest('hex');
 function indentOf(line){return (line.match(/^\s*/)||[''])[0].replace(/\t/g,'    ').length;}
 for(let index=0;index<lines.length;index++){
  const line=lines[index],trimmed=line.trim();
  if(!trimmed||trimmed.startsWith('#'))continue;
  const importMatch=trimmed.match(/^(?:from\s+([.\w]+)\s+import|import\s+([.\w]+))/);
  if(importMatch)imports.push({module:importMatch[1]||importMatch[2],line:index+1});
  const defMatch=line.match(/^(\s*)(async\s+def|def)\s+([A-Za-z_]\w*)\b/);
  const classMatch=line.match(/^(\s*)class\s+([A-Za-z_]\w*)\b/);
  if(!defMatch&&!classMatch)continue;
  const baseIndent=indentOf(line);let endLine=lines.length;
  for(let next=index+1;next<lines.length;next++){
   if(!lines[next].trim()||lines[next].trim().startsWith('#'))continue;
   if(indentOf(lines[next])<=baseIndent){endLine=next;break;}
  }
  if(defMatch)functions.push({name:defMatch[3],kind:defMatch[2].trim()==='async def'?'async-function':'function',async:defMatch[2].trim()==='async def',line:index+1,endLine,indent:baseIndent});
  if(classMatch)classes.push({name:classMatch[2],line:index+1,endLine,indent:baseIndent});
 }
 return {file,parser:'python-indentation-structure-v1',parseable:null,functions:functions.slice(0,200),classes:classes.slice(0,100),imports:imports.slice(0,100),lineCount:lines.length,tags:classify(file,source),hash};
}
function inspectStructuredSource(file,source){
 const text=String(source||''),hash=crypto.createHash('sha256').update(text).digest('hex');
 const ext=path.extname(file).toLowerCase(),lines=text.split(/\r?\n/);
 if(ext==='.json'){
  try{
   const parsed=JSON.parse(text),keys=parsed&&typeof parsed==='object'&&!Array.isArray(parsed)?Object.keys(parsed):[];
   return{file,parser:'json-structure-v1',parseable:true,topLevelKeys:keys.slice(0,100),keyCount:keys.length,arrayLength:Array.isArray(parsed)?parsed.length:null,tags:classify(file,text),hash};
  }catch(error){return{file,parser:'json-structure-v1',parseable:false,error:error.message,topLevelKeys:[],keyCount:0,tags:classify(file,text),hash};}
 }
 if(ext==='.md'){
  const headings=[],links=[],codeBlocks=[];
  let inFence=false,blockStart=null;
  for(let i=0;i<lines.length;i++){
   const line=lines[i],heading=line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
   if(heading)headings.push({level:heading[1].length,title:heading[2].slice(0,180),line:i+1});
   for(const match of line.matchAll(/!?\[([^\]]{1,100})\]\((https?:\/\/[^)\s]+)\)/g))links.push({label:match[1],url:match[2]});
   const trimmed=line.trimStart();
   if(trimmed.startsWith(String.fromCharCode(96).repeat(3))||trimmed.startsWith('~~~')){
    if(!inFence){inFence=true;blockStart=i+1;}
    else{codeBlocks.push({startLine:blockStart,endLine:i+1});inFence=false;blockStart=null;}
   }
  }
  return{file,parser:'markdown-structure-v1',parseable:null,headings:headings.slice(0,100),links:links.slice(0,100),codeBlocks:codeBlocks.slice(0,50),lineCount:lines.length,wordCount:(text.match(/\b[\w-]+\b/g)||[]).length,tags:classify(file,text),hash};
 }
 const keys=[];
 for(let i=0;i<lines.length;i++){
  const line=lines[i],match=line.match(/^\s*([A-Za-z_][\w.-]*)\s*[:=]/);
  if(match)keys.push({name:match[1],line:i+1});
 }
 return{file,parser:'config-key-indexer-v1',parseable:null,keys:keys.slice(0,150),keyCount:keys.length,lineCount:lines.length,tags:classify(file,text),hash};
}
function accountRepositoryResult(report,findings){
 report.repositories_scanned=(report.repositories_scanned||0)+1;
 if(findings&&findings.length)report.repositories=(report.repositories||0)+1;
 else report.empty_repositories=(report.empty_repositories||0)+1;
 return report;
}
function revisionOf(repo){
 const provider=repo.provider||'github',sourceRevision=repo.source_revision||repo.pushed_at||repo.updated_at||repo.default_branch;
 return provider==='github'?repo.full_name+'@'+sourceRevision:provider+':'+(repo.repo_type||'')+':'+repo.full_name+'@'+sourceRevision;
}
function mergeCandidates(queue,repos,seen){
 const map=new Map((queue||[]).filter(item=>!seen.has(item.revision)).map(item=>[item.revision,item]));
 for(const repo of repos||[]){
  if(!repo.full_name||!repo.default_branch)continue;
  const normalized={...repo,provider:repo.provider||'github'},revision=revisionOf(normalized);
  if(seen.has(revision)||map.has(revision))continue;
  map.set(revision,{...normalized,revision,html_url:normalized.html_url||'https://github.com/'+normalized.full_name,pushed_at:normalized.pushed_at||normalized.updated_at||null,queued_at:new Date().toISOString(),attempts:0});
 }
 return[...map.values()];
}
function providerCooldownUntil(state,provider){
 const value=Number(state?.provider_cooldowns?.[provider]||0);
 return Number.isFinite(value)?value:0;
}
function providerIsAvailable(repo,state,now=Date.now()){
 return providerCooldownUntil(state,repo.provider||'github')<=now;
}
function applyProviderCooldown(state,provider,retryAt){
 state.provider_cooldowns=state.provider_cooldowns||{};
 state.provider_backoff_attempts=state.provider_backoff_attempts||{};
 const attempt=(Number(state.provider_backoff_attempts[provider])||0)+1;
 state.provider_backoff_attempts[provider]=attempt;
 const backoffMs=Math.min(60*60*1000,60000*Math.pow(2,Math.min(attempt-1,6)));
 const until=Math.max(Number(retryAt)||0,Date.now()+backoffMs);
 state.provider_cooldowns[provider]=until;
 setStatus({provider_cooldowns:{...(runtimeStatus.provider_cooldowns||{}),[provider]:until}});
 return{attempt,until,backoffMs};
}
function clearProviderCooldown(state,provider){
 state.provider_cooldowns=state.provider_cooldowns||{};
 state.provider_backoff_attempts=state.provider_backoff_attempts||{};
 state.provider_cooldowns[provider]=0;
 state.provider_backoff_attempts[provider]=0;
 setStatus({provider_cooldowns:{...(runtimeStatus.provider_cooldowns||{}),[provider]:0}});
}
async function loadQueue(){return await fs.readJson(QUEUE).catch(()=>({pending:[],updated_at:null}));}
async function saveQueue(queue){await fs.writeJson(QUEUE,{pending:queue,updated_at:new Date().toISOString()},{spaces:2});setStatus({queue_pending:queue.length});}
async function loadState(){return await fs.readJson(STATE).catch(()=>({seen:[],cycle:0,topic_cursor:0,topic_pages:{},blocked_until:null}));}
async function saveState(state){state.updated_at=new Date().toISOString();await fs.writeJson(STATE,state,{spaces:2});}
async function readRegistry(){return await fs.readJson(REGISTRY).catch(()=>({version:1,skills:[],sources:[]}));}
async function studyRepository(repo,report){
 const full=repo.full_name,provider=repo.provider||'github';
 setStatus({phase:'repository_tree',repository:full,files_done:0,files_total:0,message:'Reading '+provider+' repository tree: '+full});
 log('REPO','Opening '+provider+':'+full+' | branch='+repo.default_branch);
 const tree=await getJson(publicSources.repositoryTreeUrl(repo));
 const relevantFiles=publicSources.normalizeTreeItems(repo,tree).filter(item=>!DENY.test(item.path));
 const candidates=publicSources.rankRelevantFiles(relevantFiles).slice(0,MAX_FILES);
 setStatus({phase:'reading_source',repository:full,files_total:candidates.length,files_done:0,message:'Found '+candidates.length+' relevant source files'});
 log('TREE',provider+':'+full+' | eligible='+relevantFiles.length+' selected='+candidates.length+' | truncated='+(!!tree.truncated));
 const findings=[];
 for(let index=0;index<candidates.length;index++){
  const file=candidates[index],request=publicSources.sourceRequest(repo,file.path);
  setStatus({phase:'reading_source',repository:full,files_done:index+1,files_total:candidates.length,message:'Reading '+file.path});
  try{
   const source=await getText(request.url);
   if(!String(source||'').trim()){
    report.empty_source_files=(report.empty_source_files||0)+1;
    log('FILE-SKIP',provider+':'+full+'/'+file.path+' | reason=empty_source');
    continue;
   }
   const ext=path.extname(file.path).toLowerCase();const details=['.js','.cjs','.mjs'].includes(ext)?inspectSource(file.path,source):ext==='.py'?inspectPythonSource(file.path,source):inspectStructuredSource(file.path,source);
   findings.push({provider,repo:provider+':'+full,repository_revision:repo.source_revision||repo.pushed_at||repo.default_branch,license:repo.license||null,url:request.evidenceUrl,source_url:request.url,_source:source,...details,summary:'Source structure and engineering patterns indexed as untrusted data; third-party code is never executed or copied.'});
   report.files++;
   if(/\.py$/i.test(file.path))report.python_files=(report.python_files||0)+1;
   if(/\.md$/i.test(file.path))report.documentation_files=(report.documentation_files||0)+1;
   if(/\.(json|toml|ya?ml)$/i.test(file.path))report.manifest_files=(report.manifest_files||0)+1;
   if(VERBOSE)log('FILE',(index+1)+'/'+candidates.length+' '+provider+':'+full+'/'+file.path+' | parser='+(details.parser||'acorn')+' | tags='+(details.tags||[]).join(',')+' | functions='+(details.functions||[]).length+' | classes='+(details.classes||[]).length);
  }catch(error){
   if(error instanceof GitHubRateLimitError)throw error;
   if(error instanceof SourceTooLargeError){report.skipped_large_files=(report.skipped_large_files||0)+1;log('FILE-SKIP',provider+':'+full+'/'+file.path+' | reason=source_over_180KB');}
   else{report.errors.push(provider+':'+full+'/'+file.path+': '+error.message);log('FILE-WARN',provider+':'+full+'/'+file.path+' | '+error.message);}
  }
  await new Promise(resolve=>setTimeout(resolve,150));
 }
 log('REPO-DONE',provider+':'+full+' | files='+candidates.length+' | findings='+findings.length);
 return findings;
}
function compileSkills(findings,registry){const map=new Map((registry.skills||[]).map(skill=>[skill.id,skill]));for(const finding of findings){if(!finding.tags||!finding.tags.length)continue;for(const tag of finding.tags){const id='research_'+tag.replace(/[^a-z0-9]+/g,'_'),current=map.get(id)||{id,name:tag.replace(/-/g,' '),uses:0,examples:[]},exists=(current.examples||[]).some(item=>item.hash===finding.hash);if(!exists)current.learned_examples=(Number(current.learned_examples)||0)+1;current.updated_at=new Date().toISOString();current.examples=[...(current.examples||[]).filter(item=>item.hash!==finding.hash),{provider:finding.provider||'github',repo:finding.repo,file:finding.file,url:finding.url,source_url:finding.source_url||null,repository_revision:finding.repository_revision||null,license:finding.license||null,hash:finding.hash,functions:(finding.functions||[]).slice(0,15).map(fn=>fn.name)}].slice(-30);current.capability=tag==='ast-analysis'?'Parse JavaScript and index function structure':tag==='validation'?'Identify test and regression-validation patterns':tag==='code-evolution'?'Study versioned patch and rollback architectures':tag==='continual-learning'?'Study feedback, dataset and incremental-learning patterns':tag==='performance'?'Study caching, queues and non-blocking execution':'Discover and index public source repositories';map.set(id,current);}}registry.skills=[...map.values()];const byHash=new Map((registry.sources||[]).map(source=>[source.hash,source]));for(const finding of findings)if(finding.url)byHash.set(finding.hash,{provider:finding.provider||'github',repo:finding.repo,file:finding.file,url:finding.url,source_url:finding.source_url||null,license:finding.license||null,hash:finding.hash,tags:finding.tags||[],studied_at:new Date().toISOString()});registry.sources=[...byHash.values()].slice(-1000);return registry;}
async function useLearnedSkills(findings,registry){
 const usage=[],patterns=await fs.readJson(PATTERNS).catch(()=>({version:1,items:[]}));
 const items=Array.isArray(patterns.items)?patterns.items:[];
 for(const finding of findings){
  if(!String(finding._source||'').trim()){log('SKILL-SKIP',(finding.repo||'unknown')+'/'+finding.file+' | reason=empty_source');continue;}
  const ids=[];
  if(/\.py$/i.test(finding.file))ids.push('research_python_structure');
  else if(/\.(js|cjs|mjs)$/i.test(finding.file)){
   if(finding.parseable===false)ids.push('research_validation');
   else ids.push('research_ast_analysis','research_validation','research_performance');
  }
  for(const id of ids){
   const skill=(registry.skills||[]).find(item=>item.id===id),modulePath=path.join(DATA,'generated_skills',id+'.js');
   if(!skill||!await fs.pathExists(modulePath))continue;
   const started=Date.now();
   try{
    delete require.cache[require.resolve(modulePath)];
    const result=require(modulePath).run({source:finding._source||'',file:finding.file});
    const success=!!result?.success;
    const validationInvalid=id==='research_validation'&&result?.success===true&&result?.result?.valid===false;
    const summary=!success?'error='+String(result?.error||'skill returned success=false') : id==='research_python_structure'
      ? 'functions='+String(result?.result?.functionCount??0)+', classes='+String(result?.result?.classCount??0)+', imports='+String(result?.result?.importCount??0)
      : id==='research_ast_analysis'
       ? 'functions='+String(result?.result?.functionCount??0)+', statements='+String(result?.result?.statements??0)
       : id==='research_validation'
        ? 'valid='+String(result?.result?.valid??false)+', language='+String(result?.result?.language||'javascript')
        : 'functions='+String(result?.result?.functions??0)+', loops='+String(result?.result?.loops??0)+', awaits='+String(result?.result?.awaits??0)+', sync_file_calls='+String(result?.result?.synchronousFileCalls??0);
    const event={at:new Date().toISOString(),repo:finding.repo,file:finding.file,skill:id,replay:!!finding.maintenance_replay,success,duration_ms:Date.now()-started,summary,error:result?.error||(validationInvalid?result?.result?.error||'Source syntax is invalid':null),validation_valid:id==='research_validation'?(result?.result?.valid??null):null};
    usage.push(event);await fs.appendFile(USAGE_LOG,JSON.stringify(event)+'\n');
    skill.uses=(Number(skill.uses)||0)+1;skill.last_used_at=event.at;skill.last_result=success?'success':'failed';
    const pattern={repo:finding.repo,file:finding.file,skill:id,tags:finding.tags||[],summary,observed_at:event.at,source_hash:finding.hash};
    items.push(pattern);
    log(validationInvalid?'SKILL-INVALID':'SKILL-USE',finding.repo+'/'+finding.file+' -> '+id+' | '+(validationInvalid?'INVALID':success?'SUCCESS':'FAILED')+' | '+summary+(event.error?' | error='+event.error:''));
   }catch(error){
    const event={at:new Date().toISOString(),repo:finding.repo,file:finding.file,skill:id,replay:!!finding.maintenance_replay,success:false,duration_ms:Date.now()-started,error:error.message};
    usage.push(event);await fs.appendFile(USAGE_LOG,JSON.stringify(event)+'\n');
    skill.uses=(Number(skill.uses)||0)+1;skill.last_used_at=event.at;skill.last_result='failed';
    log('SKILL-ERROR',finding.repo+'/'+finding.file+' -> '+id+' | '+error.message);
   }
  }
 }
 // Aggregate skills learn from the repository batch and search the growing local source index.
 for(const id of ['research_continual_learning','research_repository_research']){
  const skill=(registry.skills||[]).find(item=>item.id===id),modulePath=path.join(DATA,'generated_skills',id+'.js');
  if(!skill||!await fs.pathExists(modulePath))continue;
  const started=Date.now();
  try{
   delete require.cache[require.resolve(modulePath)];
   const input=id==='research_continual_learning'
    ?{records:findings.map(item=>({repo:item.repo,file:item.file,provider:item.provider||'github',tags:item.tags||[],text:[item.repo,item.file,(item.tags||[]).join(' '),(item.functions||[]).map(fn=>fn.name).join(' '),(item.classes||[]).map(cls=>cls.name).join(' '),(item.headings||[]).map(heading=>heading.title).join(' '),(item.topLevelKeys||[]).join(' '),(item.keys||[]).map(key=>key.name).join(' '),String(item._source||'').slice(0,12000)].join(' ')}))}
    :{sources:registry.sources||[],query:findings[0]?.repo||''};
   const result=require(modulePath).run(input),event={at:new Date().toISOString(),repo:findings[0]?.repo||'learning-batch',file:null,skill:id,success:!!result?.success,duration_ms:Date.now()-started,summary:id==='research_continual_learning'?'records='+String(result?.result?.records||0)+', concepts='+(result?.result?.concepts||[]).length:'indexed='+String(result?.result?.indexedSources||0)+', matched='+String(result?.result?.matched||0),error:result?.error||null};
   usage.push(event);await fs.appendFile(USAGE_LOG,JSON.stringify(event)+'\n');skill.uses=(Number(skill.uses)||0)+1;skill.last_used_at=event.at;skill.last_result=event.success?'success':'failed';log('SKILL-USE',id+' | '+event.summary);
   if(id==='research_continual_learning'&&result?.result?.concepts?.length){for(const concept of result.result.concepts.slice(0,30))items.push({repo:event.repo,file:null,skill:id,tags:['continual-learning'],summary:concept.term+' frequency='+concept.count,observed_at:event.at,source_hash:'concept:'+concept.term});}
  }catch(error){const event={at:new Date().toISOString(),repo:findings[0]?.repo||'learning-batch',file:null,skill:id,success:false,duration_ms:Date.now()-started,error:error.message};usage.push(event);await fs.appendFile(USAGE_LOG,JSON.stringify(event)+'\n');skill.uses=(Number(skill.uses)||0)+1;skill.last_used_at=event.at;skill.last_result='failed';log('SKILL-ERROR',id+' | '+error.message);}
 }
 // Code evolution review runs when the same public source file changes between indexed revisions.
 const snapshots=await fs.readJson(SNAPSHOTS).catch(()=>({items:{}})),snapshotMap=snapshots.items||{};
 for(const finding of findings){
  const key=finding.repo+'/'+finding.file,previous=snapshotMap[key];
  if(previous&&previous.hash!==finding.hash){
   const id='research_code_evolution',skill=(registry.skills||[]).find(item=>item.id===id),modulePath=path.join(DATA,'generated_skills',id+'.js');
   if(skill&&await fs.pathExists(modulePath)){
    try{
     delete require.cache[require.resolve(modulePath)];
     const result=require(modulePath).run({before:previous.source||'',after:finding._source||'',file:finding.file});
     const event={at:new Date().toISOString(),repo:finding.repo,file:finding.file,skill:id,replay:!!finding.maintenance_replay,success:!!result?.success,duration_ms:0,summary:result?.result?'syntax_valid='+result.result.candidateSyntaxValid+', added_lines='+result.result.estimatedAdded+', removed_lines='+result.result.estimatedRemoved:null,error:result?.error||null};
     usage.push(event);await fs.appendFile(USAGE_LOG,JSON.stringify(event)+'\n');skill.uses=(Number(skill.uses)||0)+1;skill.last_used_at=event.at;skill.last_result=event.success?'success':'failed';log('SKILL-USE',finding.repo+'/'+finding.file+' -> '+id+' | '+(event.summary||event.error||'completed'));
    }catch(error){log('SKILL-ERROR',finding.repo+'/'+finding.file+' -> '+id+' | '+error.message);}
   }
  }
  snapshotMap[key]={repo:finding.repo,file:finding.file,provider:finding.provider||'github',url:finding.url||null,source_url:finding.source_url||null,repository_revision:finding.repository_revision||null,license:finding.license||null,tags:finding.tags||[],hash:finding.hash,source:String(finding._source||'').slice(0,20000),updated_at:new Date().toISOString()};
 }
 const snapshotEntries=Object.entries(snapshotMap).slice(-100);snapshots.items=Object.fromEntries(snapshotEntries);snapshots.updated_at=new Date().toISOString();await fs.writeJson(SNAPSHOTS,snapshots,{spaces:2});
 const compact=new Map();for(const item of items)compact.set(item.source_hash+'|'+item.skill,item);
 patterns.items=[...compact.values()].slice(-3000);patterns.updated_at=new Date().toISOString();
 await fs.writeJson(PATTERNS,patterns,{spaces:2});
 await fs.writeJson(REGISTRY,registry,{spaces:2});
 return usage;
}
async function loadMaintenanceFindings(state,excludeHashes=new Set(),gate=null){
 const snapshots=await fs.readJson(SNAPSHOTS).catch(()=>({items:{}}));
 const entries=Object.entries(snapshots.items||{}).filter(([key,item])=>item&&String(item.source||'').trim()&&!excludeHashes.has(item.hash));
 if(!entries.length)return[];
 // Replay is a regression check: one full pass per skill-code fingerprint, then stop until skills change.
 if(gate&&gate.fingerprint){
  if(!state.replay_pass||state.replay_pass.fingerprint!==gate.fingerprint)state.replay_pass={fingerprint:gate.fingerprint,replayed:0,started_at:new Date().toISOString()};
  if(state.replay_pass.replayed>=entries.length)return[];
 }
 const limit=Math.max(1,Math.min(16,Number(process.env.PIKA_MAINTENANCE_FILES_PER_CYCLE||6)));
 const start=Math.max(0,Number(state.maintenance_cursor)||0)%entries.length;
 const selected=[];
 for(let offset=0;offset<Math.min(limit,entries.length);offset++){
  const entry=entries[(start+offset)%entries.length];
  const key=entry[0],snapshot=entry[1],separator=key.lastIndexOf('/');
  const repo=snapshot.repo||(separator>0?key.slice(0,separator):'local-snapshot');
  const file=snapshot.file||(separator>=0?key.slice(separator+1):key);
  const source=String(snapshot.source||'');
  const ext=path.extname(file).toLowerCase();const details=['.js','.cjs','.mjs'].includes(ext)?inspectSource(file,source):ext==='.py'?inspectPythonSource(file,source):inspectStructuredSource(file,source);
  selected.push({repo,file,provider:snapshot.provider||'github',url:snapshot.url||null,source_url:snapshot.source_url||null,repository_revision:snapshot.repository_revision||null,license:snapshot.license||null,_source:source,hash:snapshot.hash||details.hash,tags:snapshot.tags||details.tags||[],...details,maintenance_replay:true});
 }
 state.maintenance_cursor=(start+selected.length)%entries.length;
 if(gate&&gate.fingerprint&&state.replay_pass)state.replay_pass.replayed+=selected.length;
 return selected;
}
function summarizeSkillMetrics(events){
 const bySkill=new Map();
 for(const event of events||[]){
  const id=event?.skill||'unknown';
  const row=bySkill.get(id)||{skill:id,runs:0,succeeded:0,failed:0,invalid_sources:0,total_ms:0,avg_ms:0,execution_success_rate:0};
  row.runs++;
  if(event?.success===false)row.failed++;
  else row.succeeded++;
  if(event?.validation_valid===false)row.invalid_sources++;
  row.total_ms+=Math.max(0,Number(event?.duration_ms)||0);
  bySkill.set(id,row);
 }
 return [...bySkill.values()].map(row=>{
  row.avg_ms=Number((row.total_ms/Math.max(1,row.runs)).toFixed(2));
  row.execution_success_rate=Number((row.succeeded/Math.max(1,row.runs)*100).toFixed(1));
  delete row.total_ms;
  return row;
 }).sort((a,b)=>b.runs-a.runs||a.skill.localeCompare(b.skill));
}
function logSkillMetrics(metrics){
 if(!metrics?.length){log('SKILL-METRICS','No skill executions in this cycle.');return;}
 for(const item of metrics){
  log('SKILL-METRICS',item.skill+' | runs='+item.runs+' passed='+item.succeeded+' failed='+item.failed+' invalid_sources='+item.invalid_sources+' execution_success_rate='+item.execution_success_rate+'% avg='+item.avg_ms+'ms');
 }
}
function recordSkillOutcomes(report,events){
 report.skill_failures=Array.isArray(report.skill_failures)?report.skill_failures:[];
 report.validation_issues=Array.isArray(report.validation_issues)?report.validation_issues:[];
 for(const event of events||[]){
  if(event?.skill==='research_validation'&&event.validation_valid===false){report.validation_issues.push({repo:event.repo||null,file:event.file||null,error:event.error||event.summary||'Invalid source syntax'});log('VALIDATION-ISSUE',(event.repo||'')+'/'+(event.file||'')+' | '+(event.error||event.summary||'Invalid source syntax'));continue;}
  if(event?.success!==false)continue;
  const failure={repo:event.repo||null,file:event.file||null,skill:event.skill||'unknown',error:event.error||event.summary||'Skill execution failed'};
  report.skill_failures.push(failure);
  log('SKILL-FAILURE',(failure.repo||'batch')+'/'+(failure.file||'')+' -> '+failure.skill+' | '+failure.error);
 }
 return report.skill_failures.length+report.validation_issues.length;
}
async function pauseForRateLimit(error,queue,state,report){const until=Math.max(Date.now()+60000,error.retryAt||0);state.blocked_until=until;state.blocked_reason=error.message;report.paused=true;report.blocked_until=new Date(until).toISOString();await saveQueue(queue);await saveState(state);setStatus({status:'paused_rate_limit',phase:'waiting_for_github',blocked_until:report.blocked_until,message:'GitHub rate limit reached; queue saved and learning will resume automatically'});log('RATE-LIMIT','Requests paused until '+report.blocked_until+'; pending repositories='+queue.length+'. No queued work discarded.');}
async function runLearningCycle(){if(busy){log('SKIP','Another learning cycle is already running.');return{skipped:true,reason:'cycle_busy'};}busy=true;const started=Date.now(),report={started_at:new Date().toISOString(),repositories:0,repositories_scanned:0,empty_repositories:0,repositories_found:0,already_indexed:0,files:0,empty_source_files:0,skipped_large_files:0,python_files:0,documentation_files:0,manifest_files:0,skills:0,skill_modules:0,skills_used:0,skills_created:0,skills_updated:0,skill_runs:0,provider_discovery:[],providers_studied:[],provider_cooldowns:[],skill_failures:[],validation_issues:[],errors:[]};let state,queue=[],cycleSkillEvents=[];try{await fs.ensureDir(DATA);state=await loadState();if(state.blocked_until&&Number(state.blocked_until)>Date.now()){const until=new Date(Number(state.blocked_until)).toISOString(),saved=await loadQueue();setStatus({status:'paused_rate_limit',phase:'waiting_for_github',blocked_until:until,queue_pending:saved.pending.length,message:'Waiting for GitHub rate limit reset'});log('RATE-LIMIT','Still paused until '+until+'. Work queue remains saved.');return{paused:true,blocked_until:until};}state.blocked_until=null;state.blocked_reason=null;const queueFile=await loadQueue();queue=Array.isArray(queueFile.pending)?queueFile.pending:[];const seen=new Set(state.seen||[]);setStatus({status:'running',phase:'initializing',started_at:report.started_at,topic:null,repository:null,files_done:0,files_total:0,queue_pending:queue.length,repositories_done:0,message:'Starting resumable learning cycle'});log('CYCLE-START','Queue='+queue.length+' | GitHub token='+(TOKEN?'configured':'not configured; public source adapters need no token')+' | public sources='+ENABLED_PROVIDERS.join(',')+' | repo batch='+MAX_REPOS);
const discoveryDue=!state.last_discovery_at||Date.now()-Date.parse(state.last_discovery_at)>=PROVIDER_DISCOVERY_MINUTES*60000;
const hasRunnableQueuedRepositories=queue.some(item=>providerIsAvailable(item,state));
const shouldDiscover=queue.length<3||!hasRunnableQueuedRepositories;
if(shouldDiscover&&discoveryDue){
 state.provider_cooldowns=state.provider_cooldowns||{};
 const now=Date.now(),providerCount=ENABLED_PROVIDERS.length,cursor=Math.max(0,Number(state.provider_cursor)||0);
 let selected=null;
 for(let offset=0;offset<providerCount;offset++){
  const index=(cursor+offset)%providerCount,provider=ENABLED_PROVIDERS[index];
  if(providerCooldownUntil(state,provider)<=now){selected={provider,index};break;}
 }
 if(!selected){
  const cooldowns=ENABLED_PROVIDERS.map(provider=>provider+':'+new Date(providerCooldownUntil(state,provider)).toISOString()).join(' | ');
  report.provider_cooldowns.push(...ENABLED_PROVIDERS);
  log('SOURCE-COOLDOWN','All public sources are cooling down. '+cooldowns);
 }else{
  const provider=selected.provider,topicIndex=(Number(state.topic_cursor)||0)%TOPICS.length,topic=TOPICS[topicIndex],before=queue.length;
  setStatus({phase:'source_discovery',topic,repository:null,message:'Searching '+provider+' for '+topic});
  // Skill-guided discovery: every second discovery run searches for what PIKA's own skills need
  // (missing capabilities, weak or under-used skills, concepts it keeps seeing). Others keep the rotation.
  let guidedPick=null;
  try{
   const guidance=require('./skill_guidance');
   if(guidance.shouldUseGuided(state)){
    const list=await guidance.loadGuidance(DATA,{recipeIds:Object.keys(require('./skill_synthesizer').RECIPES),composites:Object.keys(require('./skill_composer').COMPOSITES)});
    guidedPick=guidance.pickGuidedTerm(list,state);
   }
  }catch(_){guidedPick=null;}
  state.guided_query=guidedPick?guidedPick.term:null;
  state.discovery_count=(Number(state.discovery_count)||0)+1;
  const searchTopic=guidedPick?guidedPick.term:topic;
  if(guidedPick)log('SKILL-GUIDED','Search term chosen from skill needs: "'+guidedPick.term+'" | reason='+guidedPick.reason);
  log('SOURCE-SEARCH','Provider='+provider+' topic='+searchTopic+' rotation='+selected.index+'/'+providerCount+(guidedPick?' guided=true':''));
  try{
   const discovered=await publicSources.discoverPublicRepositories(provider,searchTopic,state,getJson),repos=discovered.repos||[];
   state.guided_query=null;
   if(guidedPick)require('./skill_guidance').recordGuided(state,guidedPick);
   report.repositories_found=repos.length;
   queue=mergeCandidates(queue,repos,seen);
   const added=queue.length-before,already=Math.max(0,repos.length-added);
   report.already_indexed+=already;
   report.provider_discovery.push({provider,repo_type:discovered.repoType||null,found:repos.length,queued:added,already_seen:already});
   if(discovered.nextHfTypeCursor!==undefined)state.hf_type_cursor=discovered.nextHfTypeCursor;
   state.provider_topic_cursors=state.provider_topic_cursors||{};state.provider_topic_cursors[provider]=discovered.nextProviderTopicCursor??state.provider_topic_cursors[provider]??0;
   clearProviderCooldown(state,provider);
   state.provider_cursor=(selected.index+1)%providerCount;
   if(!guidedPick)state.topic_cursor=(topicIndex+1)%TOPICS.length;
   state.last_discovery_at=new Date().toISOString();
   await saveQueue(queue);await saveState(state);
   log('SEARCH-RESULT','provider='+provider+' query='+(discovered.query||topic)+' repo_type='+(discovered.repoType||'repository')+' candidates='+repos.length+' new_queue='+added+' already_seen='+already+' next_provider='+ENABLED_PROVIDERS[state.provider_cursor]);
  }catch(error){
   if(error instanceof GitHubRateLimitError){
    const cooldown=applyProviderCooldown(state,provider,error.retryAt),until=cooldown.until;
    state.provider_cursor=(selected.index+1)%providerCount;
    state.last_discovery_at=new Date().toISOString();
    report.provider_cooldowns.push(provider);
    log('SOURCE-COOLDOWN',provider+' rate-limited until '+new Date(until).toISOString()+' | backoff_attempt='+cooldown.attempt+' | backoff_seconds='+Math.round(cooldown.backoffMs/1000)+'; other public providers remain available.');
   }else{
    report.errors.push(provider+' discovery '+topic+': '+error.message);
    state.provider_cursor=(selected.index+1)%providerCount;
    state.last_discovery_at=new Date().toISOString();
    log('SEARCH-ERROR',provider+' | '+error.message);
   }
   await saveState(state);
  }
 }
}else if(queue.length>=3&&hasRunnableQueuedRepositories)log('DISCOVERY','Queue has '+queue.length+' runnable repositories; discovery deferred until queue falls below 3.');
else log('DISCOVERY-PAUSE','Multi-provider discovery interval '+PROVIDER_DISCOVERY_MINUTES+'m has not elapsed or all configured providers are cooling down; saved queue work remains available.');
let registry=await readRegistry();const precompiled=await compileSkillModules(registry);report.skill_modules=precompiled.total_count||precompiled.count;const synthesizer=require('./skill_synthesizer');const bootstrapSynthesis=await synthesizer.synthesizeSkills([],registry);report.skills_updated+=bootstrapSynthesis.updated.length;if(bootstrapSynthesis.updated.length){await fs.writeJson(REGISTRY,registry,{spaces:2});log('SKILLS-UPGRADED','Updated '+bootstrapSynthesis.updated.length+' existing synthesized skill module(s) before repository processing.');}if(precompiled.count)log('SKILLS-READY','Loaded '+(precompiled.total_count||precompiled.count)+' deterministic local skill modules ('+precompiled.count+' reviewed base).');let processedRepositories=0,attemptedRepositories=0;const cycleFindings=[];
while(processedRepositories<MAX_REPOS&&attemptedRepositories<MAX_REPOS&&queue.length){
 const repoIndex=queue.findIndex(item=>providerIsAvailable(item,state));
 if(repoIndex<0){
  const waiting=ENABLED_PROVIDERS.filter(provider=>providerCooldownUntil(state,provider)>Date.now());
  log('SOURCE-COOLDOWN','No queued repository belongs to an available provider; waiting providers='+waiting.join(','));
  break;
 }
 const repo=queue.splice(repoIndex,1)[0],provider=repo.provider||'github';
 processedRepositories++;attemptedRepositories++;
 if(!report.providers_studied.includes(provider))report.providers_studied.push(provider);
 setStatus({phase:'studying_repository',repository:provider+':'+repo.full_name,repositories_done:report.repositories,queue_pending:queue.length,message:'Studying '+provider+':'+repo.full_name});
 log('QUEUE','Processing '+provider+':'+repo.full_name+' | remaining queue='+queue.length);
 try{
  const findings=await studyRepository(repo,report);
  cycleFindings.push(...findings);
  clearProviderCooldown(state,provider);
  accountRepositoryResult(report,findings);
  registry=compileSkills(findings,registry);
  const generated=await compileSkillModules(registry);
  const skillUsage=await useLearnedSkills(findings,registry);
  const createdSkills=await synthesizer.synthesizeSkills(findings,registry);
  const generatedUsage=await synthesizer.useSynthesizedSkills(findings,registry);
  // Composition: build new skills out of earlier skills that already proved themselves, then use them.
  const composer=require('./skill_composer');
  const composedSkills=await composer.composeSkills(findings,registry);
  const composedUsage=await composer.useComposedSkills(findings,registry);
  createdSkills.created.push(...composedSkills.created);createdSkills.updated.push(...composedSkills.updated);
  const postSynthesisCompile=await compileSkillModules(registry);
  const allSkillUsage=skillUsage.concat(generatedUsage,composedUsage);
  cycleSkillEvents.push(...allSkillUsage);
  recordSkillOutcomes(report,allSkillUsage);
  report.skills_created=(report.skills_created||0)+createdSkills.created.length;
  report.skills_updated=(report.skills_updated||0)+createdSkills.updated.length;
  report.skill_runs+=allSkillUsage.length;
  report.skills_used+=new Set(allSkillUsage.filter(item=>item.success).map(item=>item.skill)).size;
  report.skills=registry.skills.length;
  report.skill_modules=postSynthesisCompile.total_count||generated.total_count||generated.count;
  seen.add(repo.revision);
  state.seen=[...seen].slice(-2000);
  await fs.writeJson(REGISTRY,registry,{spaces:2});
  await saveQueue(queue);await saveState(state);
  log('CHECKPOINT','Saved '+provider+':'+repo.full_name+' | files='+findings.length+' | relevant='+(findings.length>0)+' | skill modules='+report.skill_modules+' | synthesized='+createdSkills.created.length+' | updated='+createdSkills.updated.length+' | skill runs='+allSkillUsage.length+' | queue='+queue.length);
 }catch(error){
  if(error instanceof GitHubRateLimitError){
   const limitedProvider=error.details?.provider||provider,cooldown=applyProviderCooldown(state,limitedProvider,error.retryAt),until=cooldown.until;
   queue.unshift(repo);
   report.provider_cooldowns.push(limitedProvider);
   await saveQueue(queue);await saveState(state);
   log('SOURCE-COOLDOWN',limitedProvider+' rate-limited until '+new Date(until).toISOString()+' | backoff_attempt='+cooldown.attempt+' | backoff_seconds='+Math.round(cooldown.backoffMs/1000)+'; queued work for other providers will continue.');
   continue;
  }
  repo.attempts=(repo.attempts||0)+1;
  report.errors.push(provider+':'+repo.full_name+': '+error.message);
  const permanentError=governor.isPermanentSourceError(error.message);
  if(repo.attempts<3&&!permanentError){queue.push(repo);log('RETRY',provider+':'+repo.full_name+' attempt='+repo.attempts+' reason='+error.message);}
  else log('DROP','Skipping inaccessible '+provider+' repository after '+repo.attempts+' attempt(s)'+(permanentError?' (permanent error, not retried)':'')+': '+repo.full_name+' | '+error.message);
  await saveQueue(queue);
 }
}

{
 const currentHashes=new Set(cycleFindings.map(item=>item.hash).filter(Boolean));
 const maintenanceFindings=await loadMaintenanceFindings(state,currentHashes,{fingerprint:governor.replayFingerprint(registry)});
 report.maintenance_files=maintenanceFindings.length;
 if(maintenanceFindings.length){
  const liveCounters=governor.snapshotCounters(registry);
  log('SKILL-MAINTENANCE','Replaying '+maintenanceFindings.length+' older source snapshots through applicable skills; new files excluded='+cycleFindings.length+' | cursor='+state.maintenance_cursor);
  const maintenanceBase=await useLearnedSkills(maintenanceFindings,registry);
  const maintenanceGenerated=await synthesizer.useSynthesizedSkills(maintenanceFindings,registry);
  const maintenanceComposer=require('./skill_composer');
  const maintenanceComposed=await maintenanceComposer.composeSkills(maintenanceFindings,registry);
  const maintenanceComposedUsage=await maintenanceComposer.useComposedSkills(maintenanceFindings,registry);
  report.skills_created=(report.skills_created||0)+maintenanceComposed.created.length;
  report.skills_updated=(report.skills_updated||0)+maintenanceComposed.updated.length;
  const maintenanceUsage=maintenanceBase.concat(maintenanceGenerated,maintenanceComposedUsage);
  governor.restoreLiveCounters(registry,liveCounters);
  cycleSkillEvents.push(...maintenanceUsage);
  recordSkillOutcomes(report,maintenanceUsage);
  report.skill_runs+=maintenanceUsage.length;
  report.skills_used+=new Set(maintenanceUsage.filter(item=>item.success).map(item=>item.skill)).size;
  report.maintenance_skill_runs=maintenanceUsage.length;
  report.skills=registry.skills.length;
  await fs.writeJson(REGISTRY,registry,{spaces:2});
  log('SKILL-MAINTENANCE','Replay complete | snapshots='+maintenanceFindings.length+' | runs='+maintenanceUsage.length+' | success='+(maintenanceUsage.filter(item=>item.success!==false).length)+' | failures='+maintenanceUsage.filter(item=>item.success===false).length);
 }else{
  report.maintenance_files=0;report.maintenance_skill_runs=0;
  log('SKILL-MAINTENANCE','No replay needed: full pass already done for the current skill versions, or no stored snapshots; new files='+cycleFindings.length);
 }
}


const health=await runSkillHealthSweep(registry);
report.skill_health={checked:health.checked,passed:health.passed,failed:health.failed,skipped:health.skipped};
report.skill_health_failures=health.events.filter(item=>!item.skipped&&!item.passed).map(item=>({skill:item.skill,error:item.reason||'health check failed'}));
await fs.writeJson(REGISTRY,registry,{spaces:2});
log('SKILL-HEALTH-SUMMARY','checked='+health.checked+' passed='+health.passed+' failed='+health.failed+' skipped='+health.skipped);

const generated=await compileSkillModules(registry);report.skill_modules=generated.total_count||generated.count;report.skills=registry.skills.length;report.queue_remaining=queue.length;report.cycle=(Number(state.cycle)||0)+1;state.cycle=report.cycle;report.duration_ms=Date.now()-started;report.skill_metrics=summarizeSkillMetrics(cycleSkillEvents);report.skill_successes=cycleSkillEvents.filter(item=>item.success!==false).length;report.skill_failed=cycleSkillEvents.filter(item=>item.success===false).length;report.provider_cooldowns=[...new Set(report.provider_cooldowns)];report.providers_used=[...new Set([...(report.providers_studied||[]),...report.provider_discovery.map(item=>item.provider)])];logSkillMetrics(report.skill_metrics);state.no_progress_cycles=governor.cycleProgressed(report)?0:(Number(state.no_progress_cycles)||0)+1;report.no_progress_cycles=state.no_progress_cycles;state.seen=[...seen].slice(-2000);state.last_run=new Date().toISOString();state.last_report=report;state.blocked_until=null;await saveQueue(queue);await saveState(state);await fs.appendFile(LOG,JSON.stringify(report)+'\n');const status=(report.errors.length||report.skill_failures.length||report.validation_issues.length||(report.skill_health?.failed||0))?'completed_with_warnings':'completed';setStatus({status,phase:'idle',last_run:new Date().toISOString(),last_report:report,repository:null,queue_pending:queue.length,blocked_until:null,message:'Cycle '+report.cycle+' completed; queued work='+queue.length});log('CYCLE-DONE','cycle='+report.cycle+' studied_with_sources='+report.repositories+' scanned='+report.repositories_scanned+' empty='+report.empty_repositories+' candidates='+report.repositories_found+' already_indexed='+report.already_indexed+' files='+report.files+' python_files='+report.python_files+' documentation_files='+report.documentation_files+' manifest_files='+report.manifest_files+' maintenance_files='+(report.maintenance_files||0)+' maintenance_skill_runs='+(report.maintenance_skill_runs||0)+' empty_source_files='+report.empty_source_files+' skipped_large_files='+report.skipped_large_files+' providers='+(report.providers_used||[]).join(',')+' skills='+report.skills+' skill_modules='+report.skill_modules+' skills_created='+report.skills_created+' skills_updated='+report.skills_updated+' skills_used='+report.skills_used+' skill_runs='+report.skill_runs+' skill_health='+(report.skill_health?.passed||0)+'/'+(report.skill_health?.checked||0)+' queue='+queue.length+' skill_failures='+report.skill_failures.length+' validation_issues='+report.validation_issues.length+' errors='+report.errors.length+' duration='+report.duration_ms+'ms');return report;
}catch(error){report.errors.push(error.message);report.duration_ms=Date.now()-started;setStatus({status:'failed',phase:'error',last_error:error.message,message:'Cycle failed: '+error.message});log('CYCLE-FAIL',error.stack||error.message);throw error;}finally{busy=false;}}
function startRepoLearningLoop(options={}){const idleInterval=Math.max(5,Number(options.intervalMinutes||INTERVAL_MINUTES))*60000;if(global.__pikaRepoLearningTimer){log('SCHEDULER','Already registered.');return global.__pikaRepoLearningTimer;}log('SCHEDULER','Continuous learn-use loop registered. Sources='+ENABLED_PROVIDERS.join(',')+'; queue poll='+Math.round(QUEUE_POLL_MS/1000)+'s; discovery interval='+PROVIDER_DISCOVERY_MINUTES+'m; idle interval='+Math.round(idleInterval/60000)+'m.');log('LEGEND','CYAN=cycle/scheduler | BLUE=public-source discovery | MAGENTA=repository/queue | GRAY=file scan | GREEN=skill success/create | RED=skill failure | ORANGE=validation issue | PURPLE=checkpoint/memory | WHITE=skill metrics.');let stopped=false,timer=null;const schedule=delay=>{if(stopped)return;timer=setTimeout(async()=>{try{const report=await runLearningCycle();const q=await loadQueue();const pending=(q.pending||[]).length;const baseWait=nextSchedulerDelay(pending,idleInterval,PROVIDER_DISCOVERY_MINUTES*60000);const wait=governor.backoffDelay(baseWait,report.no_progress_cycles);if(wait>baseWait)log('STALL',report.no_progress_cycles+' cycles in a row studied no new files; backing off to '+Math.round(wait/1000)+'s. Check provider errors above.');log('LOOP-NEXT','Next cycle in '+Math.round(wait/1000)+'s | pending='+pending+' | discovery cadence='+PROVIDER_DISCOVERY_MINUTES+'m | skills used='+Number(report.skills_used||0)+' | skill runs='+Number(report.skill_runs||0));schedule(wait);}catch(error){log('TIMER-ERROR',error.message);schedule(Math.min(idleInterval,60000));}},delay);if(timer.unref)timer.unref();};schedule(3000);const handle={stop(){stopped=true;if(timer)clearTimeout(timer);},get active(){return !stopped;}};global.__pikaRepoLearningTimer=handle;return handle;}
function nextSchedulerDelay(pendingCount,idleInterval,discoveryInterval){return Number(pendingCount)>0?QUEUE_POLL_MS:Math.min(Number(idleInterval)||0,Number(discoveryInterval)||0);}
function getLearningStatus(){return{...runtimeStatus,running:busy,interval_minutes:INTERVAL_MINUTES,queue_poll_seconds:Math.round(QUEUE_POLL_MS/1000),discovery_interval_minutes:PROVIDER_DISCOVERY_MINUTES,public_sources:ENABLED_PROVIDERS,github_token_configured:!!TOKEN,scheduler_active:!!global.__pikaRepoLearningTimer?.active};}
module.exports={runLearningCycle,startRepoLearningLoop,inspectSource,inspectPythonSource,inspectStructuredSource,accountRepositoryResult,mergeCandidates,revisionOf,getLearningStatus,useLearnedSkills,loadMaintenanceFindings,nextSchedulerDelay,recordSkillOutcomes,GitHubRateLimitError,SourceTooLargeError,summarizeSkillMetrics,formatLearningLog,learningLogColor,applyProviderCooldown,clearProviderCooldown};
if(require.main===module)runLearningCycle().then(report=>console.log(JSON.stringify(report,null,2))).catch(error=>{console.error(error);process.exitCode=1;});
