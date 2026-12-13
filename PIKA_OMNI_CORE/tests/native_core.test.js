'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {classify,score,rankDocuments,tokens}=require('../core/native_reasoner');
const {matchSkills}=require('../services/native_skill_registry');

test('native classifier routes common task families',()=>{
 assert.equal(classify('Fix router bug and debug error'),'debug');
 assert.equal(classify('Build a parser function'),'coding');
 assert.equal(classify('Find GitHub learning skills'),'learning');
 assert.equal(classify('battery and RAM status'),'hardware');
});
test('native retrieval ranks relevant evidence',()=>{
 const docs=[
  {title:'Router performance guide',text:'Avoid repeated disk reads and reduce blocking calls'},
  {title:'Garden notes',text:'Water the plants every morning'}
 ];
 const ranked=rankDocuments('router performance blocking',docs);
 assert.equal(ranked[0].doc.title,'Router performance guide');
 assert.ok(ranked[0].score>0);
});
test('token scoring handles empty input safely',()=>{
 assert.equal(score('', 'some document'),0);
 assert.ok(tokens('PIKA code learning').includes('pika'));
});
test('built-in skills are discoverable without a model',async()=>{
 const skills=await matchSkills('please review this security bug');
 assert.ok(skills.some(s=>s.id==='code-review'));
});
