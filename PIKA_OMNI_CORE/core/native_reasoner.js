'use strict';
const { skillContext } = require('../services/native_skill_registry');
const STOP = new Set(['the','and','for','with','that','this','what','how','why','when','where','who','can','you','please','kya','kaise','hai','hain','kar','karo','mujhe','batao','about','from','into','your','are','was','were','will','have','has','not','but','use']);
function tokens(value){return (String(value||'').toLowerCase().match(/[a-z0-9_+#.-]+/g)||[]).filter(x=>x.length>1&&!STOP.has(x));}
function score(query, document){
 const q=tokens(query), d=new Set(tokens(document));
 if(!q.length||!d.size)return 0;
 let hit=0; for(const t of q) if(d.has(t)) hit++;
 return hit/Math.sqrt(q.length*Math.min(d.size,40));
}
function rankDocuments(query, documents, limit=5){
 return (documents||[]).map(doc=>({doc,score:score(query,[doc.title,doc.text,doc.content,doc.source].join(' '))}))
  .filter(x=>x.score>0.05).sort((a,b)=>b.score-a.score).slice(0,limit);
}
function classify(text){
 const s=String(text||'').toLowerCase();
 const has=(...xs)=>xs.some(x=>s.includes(x));
 if(has('error','bug','crash','fix','debug','issue')) return 'debug';
 if(has('code','function','implement','build','create','script')) return 'coding';
 if(has('learn','skill','evolution','evolve','improve','github','repo')) return 'learning';
 if(has('battery','ram','cpu','device','sensor','hardware')) return 'hardware';
 if(has('hello','hi ','namaste','hii')) return 'greeting';
 return 'research';
}
async function reason(text, sources=[]){
 const category=classify(text);
 const skills=await skillContext(text).catch(()=>({skills:[],text:''}));
 const ranked=rankDocuments(text,sources);
 const evidence=ranked.map(x=>({title:x.doc.title||x.doc.source||'Knowledge',text:String(x.doc.text||x.doc.content||'').slice(0,1800),source:x.doc.source||null,score:Number(x.score.toFixed(3))}));
 return {category,skills:skills.skills,evidence,answer:compose(text,category,skills.skills,evidence)};
}
function compose(query,category,skills,evidence){
 const lines=[];
 if(category==='greeting') lines.push('Namaste! Main PIKA ka native reasoning core hoon. Main local memory, learned skills aur public knowledge sources se kaam kar raha hoon.');
 else lines.push('Maine aapke request ko "'+category+'" task ke roop mein classify kiya hai.');
 if(skills.length){lines.push('\nRelevant reusable skills:');for(const s of skills.slice(0,3)){lines.push('- '+s.name+': '+(s.steps||[]).slice(0,4).join('; '));if(s.codePattern)lines.push('  Reusable source pattern (reference only, not executed):\\n  '+s.codePattern.slice(0,900).replace(/\\n/g,'\\n  '));}}
 if(evidence.length){lines.push('\nRetrieved evidence:');for(const e of evidence.slice(0,4))lines.push('- '+e.title+'\n  '+e.text.slice(0,700)+(e.source?'\n  Source: '+e.source:''));}
 if(!evidence.length&&!skills.length) lines.push('\nMere paas is query ke liye abhi verified evidence kam hai. Main ise learning queue mein rakhunga; bina evidence ke facts invent nahi karunga.');
 return lines.join('\n');
}
module.exports={tokens,score,rankDocuments,classify,reason};
