'use strict';
// PIKA Offline Cognition: deterministic NLP + local retrieval + public factual sources.
// No local model, no hosted model, no API key is used.
const fs = require('fs-extra');
const path = require('path');
const DATA = path.join(__dirname, '../data');
const STOP = new Set(('the a an is are was were be been being to of and or in on for with from this that it i you we they he she kya ka ki ke ko se me hai hain ho tha thi karo karna batao banao please about what how why when where who which').split(' '));

function tokens(value) {
  return String(value || '').toLowerCase().normalize('NFKC')
    .replace(/[^\p{L}\p{N}_+#.-]+/gu, ' ').split(/\s+/)
    .filter(w => w.length > 1 && !STOP.has(w));
}
function similarity(a, b) {
  const aa = new Set(tokens(a)), bb = new Set(tokens(b));
  if (!aa.size || !bb.size) return 0;
  let hit = 0; for (const t of aa) if (bb.has(t)) hit++;
  return hit / Math.sqrt(aa.size * bb.size);
}
async function localRecall(query, limit = 5) {
  const files = ['deep_knowledge.json','semantic_config.json','training_data.json','skills_registry.json'];
  const docs = [];
  for (const name of files) {
    const fp = path.join(DATA, name);
    if (!(await fs.pathExists(fp))) continue;
    try {
      const raw = await fs.readFile(fp, 'utf8');
      const parsed = JSON.parse(raw);
      const rows = Array.isArray(parsed) ? parsed : Object.entries(parsed).map(([key,value]) => ({key,value}));
      for (const row of rows) {
        const text = typeof row === 'string' ? row : JSON.stringify(row);
        const score = similarity(query, text);
        if (score >= 0.12) docs.push({score, text:text.slice(0,900), source:name});
      }
    } catch (_) {}
  }
  try {
    const vault = path.join(DATA, 'dataset_vault.jsonl');
    if (await fs.pathExists(vault)) {
      const stat = await fs.stat(vault);
      const fd = await fs.open(vault, 'r');
      const size = Math.min(stat.size, 2 * 1024 * 1024);
      const buf = Buffer.alloc(size);
      await fs.read(fd, buf, 0, size, Math.max(0, stat.size-size));
      await fs.close(fd);
      for (const line of buf.toString('utf8').split('\n').slice(-2500)) {
        try { const row=JSON.parse(line); const text=[row.prompt,row.response,row.concept,row.raw_input].filter(Boolean).join(' | '); const score=similarity(query,text); if(score>=0.16) docs.push({score,text:text.slice(0,900),source:'dataset_vault'}); } catch (_) {}
      }
    }
  } catch (_) {}
  return docs.sort((a,b)=>b.score-a.score).slice(0,limit);
}
async function fetchJson(url, timeoutMs=9000) {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(), timeoutMs);
  try {
    const res = await fetch(url,{headers:{'User-Agent':'PIKA-Omni-Core/3.0','Accept':'application/json'},signal:controller.signal});
    if(!res.ok) throw new Error('HTTP_'+res.status);
    return await res.json();
  } finally { clearTimeout(timer); }
}
async function publicResearch(query) {
  const q=encodeURIComponent(String(query).slice(0,180));
  const out=[];
  try {
    const data=await fetchJson('https://api.duckduckgo.com/?q='+q+'&format=json&no_html=1&skip_disambig=1');
    if(data.AbstractText) out.push({source:data.AbstractSource||'DuckDuckGo',title:data.Heading||query,text:data.AbstractText,url:data.AbstractURL||''});
    for(const item of (data.RelatedTopics||[]).slice(0,4)) {
      if(item.Text) out.push({source:'DuckDuckGo related topic',title:item.FirstURL||'',text:item.Text,url:item.FirstURL||''});
      for(const sub of (item.Topics||[]).slice(0,2)) if(sub.Text) out.push({source:'DuckDuckGo',title:sub.FirstURL||'',text:sub.Text,url:sub.FirstURL||''});
    }
  } catch (_) {}
  if(out.length) return out.slice(0,5);
  // General web search fallback; only extract visible result titles/snippets.
  try {
    const html=await (await fetch('https://html.duckduckgo.com/html/?q='+q,{headers:{'User-Agent':'Mozilla/5.0 PIKA-Omni-Core'},signal:AbortSignal.timeout(9000)})).text();
    const cheerio=require('cheerio');const $=cheerio.load(html);
    $('.result').slice(0,5).each((_,el)=>{
      const title=$(el).find('.result__title').text().trim();
      const snippet=$(el).find('.result__snippet').text().trim();
      let url=$(el).find('.result__url').attr('href')||'';
      if(title&&snippet)out.push({source:'DuckDuckGo Web Search',title,text:snippet,url});
    });
  } catch (_) {}
  if(out.length) return out.slice(0,5);
  try {
    const data=await fetchJson('https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrsearch='+q+'&gsrlimit=4&prop=extracts&exintro=1&explaintext=1&format=json&origin=*');
    for(const page of Object.values(data.query?.pages||{})) out.push({source:'Wikipedia',title:page.title,text:(page.extract||'').slice(0,1800),url:'https://en.wikipedia.org/?curid='+page.pageid});
  } catch (_) {}
  return out.slice(0,5);
}
function answerFromEvidence(query, evidence, local) {
  const parts=[];
  if(local.length) parts.push('मेरी local memory में सबसे relevant जानकारी:\n'+local.map((x,i)=>(i+1)+'. '+x.text).join('\n'));
  if(evidence.length) parts.push('Public sources से मिली जानकारी:\n'+evidence.map((x,i)=>(i+1)+'. '+(x.title||x.source)+': '+x.text+'\nSource: '+(x.url||x.source)).join('\n\n'));
  if(!parts.length) return 'इस सवाल का भरोसेमंद उत्तर मेरी local memory या उपलब्ध public sources में नहीं मिला। मैं अनुमान लगाकर तथ्य नहीं बनाऊँगी। सवाल को थोड़ा स्पष्ट करके या जरूरी context देकर दोबारा पूछें।';
  return parts.join('\n\n')+'\n\nयह उत्तर retrieved evidence और stored knowledge पर आधारित है, किसी LLM से generate नहीं हुआ।';
}
async function answer(query) {
  const local=await localRecall(query);
  const needsWeb = local.length===0 || /latest|today|current|price|version|news|kaise|how|why|what|kya|kyu|kab|कब|कैसे|क्या|क्यों/i.test(query);
  const evidence=needsWeb ? await publicResearch(query) : [];
  return {reply:answerFromEvidence(query,evidence,local),source:evidence.length?'public_research':local.length?'local_memory':'no_evidence',local,evidence};
}
module.exports={tokens,similarity,localRecall,publicResearch,answer};
