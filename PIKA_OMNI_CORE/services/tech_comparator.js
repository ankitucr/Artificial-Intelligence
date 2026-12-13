'use strict';
const fs=require('fs-extra');
const path=require('path');
async function compareTech(query){
 const file=path.join(__dirname,'../data/tech_knowledge.json');
 const db=await fs.readJson(file).catch(()=>({comparisons:{}}));
 const q=String(query||'').toLowerCase().trim();
 const match=Object.keys(db.comparisons||{}).find(k=>k.toLowerCase().includes(q)||q.includes(k.toLowerCase()));
 if(match)return db.comparisons[match];
 return {title:'Comparison not yet learned',description:'No verified local comparison exists for: '+query,options:[],verdict:'PIKA will add this topic to its learning queue and retrieve public documentation. No model-generated facts were substituted.'};
}
module.exports={compareTech};
