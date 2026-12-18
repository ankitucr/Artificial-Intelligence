'use strict';

const PROVIDERS=['github','gitlab','huggingface','codeberg'];
const HF_TYPES=['models','spaces','datasets'];
const PROVIDER_TERMS={
 gitlab:['agent','python','automation','testing','machine learning','code analysis','workflow','parser'],
 huggingface:['agent','python','code','llm','transformers','embedding','reinforcement learning','vision'],
 codeberg:['agent','python','automation','testing','workflow','parser','learning','code'],
 github:['autonomous code evolution','static analysis javascript','continual learning software agents','program synthesis testing','repository mining code intelligence']
};
function chooseProviderTerm(provider,state={}){
 const terms=PROVIDER_TERMS[provider]||PROVIDER_TERMS.github;
 const cursors=state.provider_topic_cursors||{};
 const index=Math.max(0,Number(cursors[provider])||0)%terms.length;
 // Skill-guided discovery: a term derived from PIKA's own skill gaps overrides the rotation once,
 // without advancing the rotation cursor so the built-in term cycle is not skipped.
 const guided=typeof state.guided_query==='string'?state.guided_query.trim().slice(0,60):'';
 if(guided)return{query:guided,nextCursor:index,index,total:terms.length,guided:true};
 return{query:terms[index],nextCursor:(index+1)%terms.length,index,total:terms.length};
}
// Hugging Face list responses often carry no commit sha, so source_revision can be a timestamp.
// Only a real 40-hex commit id is a valid git revision; anything else falls back to the branch.
function fetchRef(repo){
 const rev=String(repo&&repo.source_revision||'');
 return/^[0-9a-f]{40}$/i.test(rev)?rev:String(repo&&repo.default_branch||'main');
}
const CODE_EXTENSIONS=/\.(?:js|cjs|mjs|py|md|json|toml|ya?ml)$/i;
const INTERESTING_PATH=/(evol|learn|mutat|skill|agent|patch|test|ast|parser|memory|plan|search|train|model|research|orchestrat|workflow|pipeline|engine|router|autom|graph|tool|prompt|reason|cognit|api|route|service|task|planner|executor|scheduler|config|app|main|index|server|core|worker|trainer|client|util|readme|model[-_]?card|package|pyproject|requirements|manifest)/i;
const DENIED_PATH=/(?:^|\/)(?:\.git|node_modules|vendor|dist|build|coverage)(?:\/|$)|\.env|secret|token|credential|private|key\.pem|id_rsa/i;

function parseList(value,fallback=PROVIDERS){
 const list=String(value||'').split(',').map(item=>item.trim().toLowerCase()).filter(item=>PROVIDERS.includes(item));
 return [...new Set(list)].length?[...new Set(list)]:fallback.slice();
}
function pathEncode(value){return String(value||'').split('/').map(encodeURIComponent).join('/');}
function normalizeRepository(provider,item,extra={}){
 if(!item)return null;
 if(provider==='github'){
  if(!item.full_name||!item.default_branch)return null;
  return{provider,provider_id:item.id,full_name:item.full_name,default_branch:item.default_branch,source_revision:item.pushed_at||item.updated_at||item.default_branch,html_url:item.html_url||'https://github.com/'+item.full_name,pushed_at:item.pushed_at||item.updated_at||null,language:item.language||null,license:item.license?.spdx_id||item.license?.key||item.license?.name||null};
 }
 if(provider==='gitlab'){
  const full=item.path_with_namespace||item.full_name;
  if(!full||!item.default_branch)return null;
  return{provider,provider_id:item.id,full_name:full,default_branch:item.default_branch,source_revision:item.last_activity_at||item.updated_at||item.default_branch,html_url:item.web_url||'https://gitlab.com/'+full,pushed_at:item.last_activity_at||item.updated_at||null,language:item.language||null,license:item.license?.name||null};
 }
 if(provider==='huggingface'){
  const full=item.id||item.modelId;
  if(!full)return null;
  const type=extra.repoType||'models';
  return{provider,repo_type:type,provider_id:full,full_name:full,default_branch:'main',source_revision:item.sha||item.lastModified||'main',html_url:'https://huggingface.co/'+(type==='models'?'':type+'/')+full,pushed_at:item.lastModified||null,language:(item.tags||[]).includes('python')?'Python':null,license:(item.tags||[]).find(tag=>String(tag).startsWith('license:'))?.slice(8)||item.cardData?.license||null};
 }
 if(provider==='codeberg'){
  const full=item.full_name||([item.owner?.login||item.owner?.username,item.name].filter(Boolean).join('/'));
  if(!full)return null;
  const branch=item.default_branch||'main';
  return{provider,provider_id:item.id,full_name:full,default_branch:branch,source_revision:item.updated_at||item.pushed_at||branch,html_url:item.html_url||'https://codeberg.org/'+full,pushed_at:item.updated_at||item.pushed_at||null,language:item.language||null,license:Array.isArray(item.licenses)?item.licenses.join(', '):null};
 }
 return null;
}
function searchRequest(provider,topic,state={}){
 const choice=chooseProviderTerm(provider,state),query=provider==='github'?topic:choice.query,q=encodeURIComponent(query);
 if(provider==='github')return{url:'https://api.github.com/search/repositories?q='+q+' in:name,description&sort=updated&per_page=30&page=1',repoType:null,query,nextProviderTopicCursor:choice.nextCursor};
 if(provider==='gitlab')return{url:'https://gitlab.com/api/v4/projects?search='+q+'&visibility=public&archived=false&simple=false&per_page=20&order_by=last_activity_at&sort=desc',repoType:null,query,nextProviderTopicCursor:choice.nextCursor};
 if(provider==='huggingface'){
  const cursor=Math.max(0,Number(state.hf_type_cursor)||0)%HF_TYPES.length,type=HF_TYPES[cursor],endpoint=type==='models'?'models':type;
  return{url:'https://huggingface.co/api/'+endpoint+'?search='+q+'&limit=20&sort=lastModified&direction=-1',repoType:type,query,nextHfTypeCursor:(cursor+1)%HF_TYPES.length,nextProviderTopicCursor:choice.nextCursor};
 }
 if(provider==='codeberg')return{url:'https://codeberg.org/api/v1/repos/search?q='+q+'&limit=20&page=1',repoType:null,query,nextProviderTopicCursor:choice.nextCursor};
 throw new Error('Unsupported public code provider: '+provider);
}
function extractSearchItems(provider,payload){
 if(provider==='github')return Array.isArray(payload?.items)?payload.items:[];
 if(provider==='gitlab')return Array.isArray(payload)?payload:[];
 if(provider==='huggingface')return Array.isArray(payload)?payload:[];
 if(provider==='codeberg')return Array.isArray(payload?.data)?payload.data:Array.isArray(payload)?payload:[];
 return[];
}
async function discoverPublicRepositories(provider,topic,state,getJson){
 const request=searchRequest(provider,topic,state);
 const payload=await getJson(request.url);
 const repos=extractSearchItems(provider,payload).map(item=>normalizeRepository(provider,item,{repoType:request.repoType})).filter(Boolean);
 return{repos,repoType:request.repoType,nextHfTypeCursor:request.nextHfTypeCursor,requestUrl:request.url};
}
function repositoryTreeUrl(repo){
 const provider=repo.provider||'github',branch=encodeURIComponent(repo.default_branch||'main');
 if(provider==='github')return'https://api.github.com/repos/'+repo.full_name+'/git/trees/'+branch+'?recursive=1';
 if(provider==='gitlab'){
  const id=encodeURIComponent(String(repo.provider_id||repo.full_name));
  return'https://gitlab.com/api/v4/projects/'+id+'/repository/tree?ref='+branch+'&recursive=true&per_page=100&page=1';
 }
 if(provider==='huggingface'){
  const type=repo.repo_type||'models';
  return'https://huggingface.co/api/'+type+'/'+repo.full_name+'/tree/'+encodeURIComponent(fetchRef(repo))+'?recursive=true&expand=false';
 }
 if(provider==='codeberg'){
  const parts=String(repo.full_name).split('/');
  if(parts.length!==2)throw new Error('Invalid Codeberg repository name');
  return'https://codeberg.org/api/v1/repos/'+parts.map(encodeURIComponent).join('/')+'/git/trees/'+branch+'?recursive=true';
 }
 throw new Error('Unsupported repository provider: '+provider);
}
function normalizeTreeItems(repo,payload){
 const provider=repo.provider||'github';
 const items=provider==='github'?payload?.tree:provider==='gitlab'?payload:provider==='huggingface'?payload:payload?.tree;
 return(Array.isArray(items)?items:[]).map(item=>{
  const type=item.type||(item.mode?'blob':null);
  return{path:item.path||item.name,type:type==='file'?'blob':type,size:Number(item.size)||0,sha:item.sha||item.oid||item.id||null};
 }).filter(item=>item.type==='blob'&&CODE_EXTENSIONS.test(item.path)&&INTERESTING_PATH.test(item.path)&&!DENIED_PATH.test(item.path)&&(!item.size||item.size<=180000));
}
function sourceRequest(repo,filePath){
 const provider=repo.provider||'github',branch=encodeURIComponent(repo.default_branch||'main'),file=pathEncode(filePath);
 if(provider==='github')return{url:'https://raw.githubusercontent.com/'+repo.full_name+'/'+branch+'/'+file,evidenceUrl:'https://github.com/'+repo.full_name+'/blob/'+branch+'/'+file};
 if(provider==='gitlab'){
  const id=encodeURIComponent(String(repo.provider_id||repo.full_name));
  return{url:'https://gitlab.com/api/v4/projects/'+id+'/repository/files/'+encodeURIComponent(filePath)+'/raw?ref='+branch,evidenceUrl:'https://gitlab.com/'+repo.full_name+'/-/blob/'+branch+'/'+file};
 }
 if(provider==='huggingface'){
  const prefix=repo.repo_type&&repo.repo_type!=='models'?repo.repo_type+'/':'';
  const revision=encodeURIComponent(fetchRef(repo));
  return{url:'https://huggingface.co/'+prefix+repo.full_name+'/resolve/'+revision+'/'+file,evidenceUrl:'https://huggingface.co/'+prefix+repo.full_name+'/blob/'+revision+'/'+file};
 }
 if(provider==='codeberg'){
  const parts=String(repo.full_name).split('/');
  if(parts.length!==2)throw new Error('Invalid Codeberg repository name');
  return{url:'https://codeberg.org/api/v1/repos/'+parts.map(encodeURIComponent).join('/')+'/raw/'+file+'?ref='+branch,evidenceUrl:'https://codeberg.org/'+repo.full_name+'/src/branch/'+branch+'/'+file};
 }
 throw new Error('Unsupported repository provider: '+provider);
}
function rankRelevantFiles(items){
 const score=item=>{
  const p=String(item.path||'').toLowerCase(),base=p.split('/').pop(),ext=(base.match(/\.[^.]+$/)||[''])[0];
  let value=0;
  if(/agent|skill|learn|train|model|orchestrat|workflow|engine|router|planner|executor|memory|evol|mutat/.test(p))value+=40;
  if(/api|route|test|spec|parser|ast|search|security|auth|config/.test(p))value+=25;
  if(/^(readme|model[-_]?card)\.md$/.test(base))value+=24;
  if(/^(package|pyproject|requirements|model_index|config|dataset_info|manifest)\.(json|toml|ya?ml|txt)$/.test(base))value+=22;
  if(['.js','.cjs','.mjs','.py'].includes(ext))value+=14;
  else if(['.md','.json','.toml','.yaml','.yml'].includes(ext))value+=8;
  value-=Math.min(10,String(item.path||'').split('/').length);
  return value;
 };
 return(items||[]).slice().sort((a,b)=>score(b)-score(a)||String(a.path).localeCompare(String(b.path)));
}
function providerForUrl(url){
 const host=new URL(url).hostname.toLowerCase();
 if(host==='api.github.com'||host.endsWith('.githubusercontent.com')||host==='github.com')return'github';
 if(host==='gitlab.com')return'gitlab';
 if(host==='huggingface.co')return'huggingface';
 if(host==='codeberg.org')return'codeberg';
 return'unknown';
}
function filterCandidatePaths(items,limit=6){
 return normalizeTreeItems({provider:'github'}, {tree:items}).slice(0,Math.max(1,Number(limit)||6));
}
module.exports={PROVIDERS,HF_TYPES,PROVIDER_TERMS,chooseProviderTerm,fetchRef,parseList,pathEncode,normalizeRepository,searchRequest,extractSearchItems,discoverPublicRepositories,repositoryTreeUrl,normalizeTreeItems,rankRelevantFiles,sourceRequest,providerForUrl,filterCandidatePaths};
