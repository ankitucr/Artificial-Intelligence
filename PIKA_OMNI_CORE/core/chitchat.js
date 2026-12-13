'use strict';
const fs=require('fs-extra');
const path=require('path');
const {reason}=require('./native_reasoner');
async function startDebate(){
 const file=path.join(__dirname,'../data/chat_history.json');
 const history=await fs.readJson(file).catch(()=>[]);
 const prompts=['Explain one useful programming concept','Review one known architecture pattern','Suggest a deterministic regression test'];
 const prompt=prompts[(history.length||0)%prompts.length];
 return reason(prompt,history.slice(-10).map(x=>({title:x.role,text:x.content,source:'local-chat-history'})));
}
module.exports={startDebate};
