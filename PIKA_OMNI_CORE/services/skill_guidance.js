'use strict';
// Skill-guided discovery: PIKA's own skill registry decides what to search for next.
// Pure and deterministic. No model, no network. Output is a short ordered list of search terms.
const fs=require('fs-extra');
const path=require('path');

// Short, provider-friendly search terms per capability. Providers match short terms best.
const CAPABILITY_HINTS={
 research_python_api_surface:['python library','python package'],
 research_js_async_flow:['async javascript','promise queue'],
 research_test_surface:['testing framework','test runner'],
 research_api_contract:['rest api','express router'],
 research_security_surface:['security scanner','static analysis security'],
 research_dependency_surface:['dependency graph','package manager'],
 research_config_surface:['configuration loader','env config'],
 research_documentation_surface:['documentation generator','model card'],
 research_manifest_surface:['package manifest','model config'],
 research_ast_analysis:['ast parser','code parser'],
 research_validation:['syntax validator','linter'],
 research_performance:['performance profiler','benchmark'],
 research_python_structure:['python parser','python ast'],
 research_code_evolution:['code diff','refactoring tool'],
 research_continual_learning:['continual learning','incremental learning'],
 research_repository_research:['repository mining','code search'],
 composite_code_risk_profile:['security scanner','dependency audit'],
 composite_service_blueprint:['web service','api framework']
};
const NOISE=new Set(['with','from','that','this','have','been','will','your','their','code','data','file','files','source','into','using','used','repo','repository','function','functions','class','classes','import','imports','return','const','true','false','null','undefined','frequency']);
const RECENT_LIMIT=24;

function uniquePush(list,seen,item){
 const key=item.term.toLowerCase();
 if(seen.has(key))return;
 seen.add(key);list.push(item);
}

function successRates(usageRows){
 const stats=new Map();
 for(const row of usageRows||[]){
  if(!row||!row.skill||row.replay)continue; // replayed snapshots are not independent evidence
  const s=stats.get(row.skill)||{runs:0,ok:0};
  s.runs++;if(row.success)s.ok++;
  stats.set(row.skill,s);
 }
 return stats;
}

function topConcepts(patterns,limit=6){
 const counts=new Map();
 for(const item of (patterns&&patterns.items)||[]){
  if(!item||!Array.isArray(item.tags)||!item.tags.includes('continual-learning'))continue;
  const m=String(item.summary||'').match(/^([\p{L}][\p{L}\p{N}_-]{3,24})\s+frequency=(\d+)/u);
  if(!m)continue;
  const term=m[1].toLowerCase();
  if(NOISE.has(term))continue;
  counts.set(term,(counts.get(term)||0)+Number(m[2]));
 }
 return[...counts.entries()].sort((a,b)=>b[1]-a[1]).slice(0,limit).map(([term])=>term);
}

// registry: skills_registry.json content. recipeIds: ids of skills PIKA knows how to synthesize.
function buildGuidance({registry,patterns,usageRows,recipeIds=[],composites=[]}){
 const skills=Array.isArray(registry&&registry.skills)?registry.skills:[];
 const byId=new Map(skills.map(s=>[s.id,s]));
 const rates=successRates(usageRows);
 const out=[],seen=new Set();
 // 1) Capability gaps: skills PIKA can synthesize but has no evidence for yet.
 for(const id of [...recipeIds,...composites]){
  if(byId.has(id))continue;
  for(const term of CAPABILITY_HINTS[id]||[])uniquePush(out,seen,{term,reason:'missing_skill:'+id});
 }
 // 2) Weak skills: enough runs, low success. More varied examples help expose the cause.
 for(const skill of skills){
  const s=rates.get(skill.id);
  if(s&&s.runs>=5&&s.ok/s.runs<0.8)for(const term of CAPABILITY_HINTS[skill.id]||[])uniquePush(out,seen,{term,reason:'weak_skill:'+skill.id+' '+s.ok+'/'+s.runs});
 }
 // 3) Under-used skills: least-used first, so every skill keeps getting fresh evidence.
 const underused=skills.filter(s=>CAPABILITY_HINTS[s.id]).sort((a,b)=>(Number(a.uses)||0)-(Number(b.uses)||0)).slice(0,4);
 for(const skill of underused)for(const term of CAPABILITY_HINTS[skill.id])uniquePush(out,seen,{term,reason:'underused_skill:'+skill.id});
 // 4) Concepts PIKA has already seen often in what it studied.
 for(const term of topConcepts(patterns))uniquePush(out,seen,{term,reason:'learned_concept'});
 return out;
}

// Alternate: odd discovery runs follow skill guidance, even runs keep the built-in rotation.
function shouldUseGuided(state={}){
 return(Number(state.discovery_count)||0)%2===1;
}

function pickGuidedTerm(guidance,state={}){
 const recent=new Set((state.guided_recent||[]).map(t=>String(t).toLowerCase()));
 return(guidance||[]).find(item=>!recent.has(item.term.toLowerCase()))||null;
}

function recordGuided(state,picked){
 if(!picked)return;
 state.guided_recent=[...(state.guided_recent||[]),picked.term].slice(-RECENT_LIMIT);
 state.last_guided={term:picked.term,reason:picked.reason,at:new Date().toISOString()};
}

async function tailJsonl(file,maxBytes=512*1024){
 try{
  const stat=await fs.stat(file);
  const fd=await fs.open(file,'r');
  const size=Math.min(stat.size,maxBytes),buf=Buffer.alloc(size);
  await fs.read(fd,buf,0,size,Math.max(0,stat.size-size));
  await fs.close(fd);
  return buf.toString('utf8').split('\n').filter(Boolean).map(line=>{try{return JSON.parse(line);}catch(_){return null;}}).filter(Boolean);
 }catch(_){return[];}
}

async function loadGuidance(dataDir,{recipeIds=[],composites=[]}={}){
 const registry=await fs.readJson(path.join(dataDir,'skills_registry.json')).catch(()=>({skills:[]}));
 const patterns=await fs.readJson(path.join(dataDir,'learned_patterns.json')).catch(()=>({items:[]}));
 const usageRows=await tailJsonl(path.join(dataDir,'skill_usage.jsonl'));
 return buildGuidance({registry,patterns,usageRows,recipeIds,composites});
}

module.exports={CAPABILITY_HINTS,buildGuidance,shouldUseGuided,pickGuidedTerm,recordGuided,loadGuidance,topConcepts};
