'use strict';
// Evidence-only technology comparison. It does not invent pros/cons or call an LLM.
const {publicResearch}=require('../core/offline_cognition');
async function compareTech(input){
 const query=Array.isArray(input)?input.join(' vs '):String(input||'').trim();
 if(!query)return 'Please provide the technologies to compare.';
 const evidence=await publicResearch(query);
 if(!evidence.length)return 'No reliable public comparison source was found. No unsupported verdict generated.';
 return evidence.map((x,i)=>(i+1)+'. '+(x.title||x.source)+'\n'+x.text+'\n'+(x.url||'')).join('\n\n');
}
module.exports={compareTech};
