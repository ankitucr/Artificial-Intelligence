'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {tokens,similarity}=require('../core/offline_cognition');
const {inspectSource}=require('../services/repo_learning_loop');
test('tokenizer normalizes Hinglish and code tokens',()=>{
 const got=tokens('PIKA code सीखो with Termux');
 assert.ok(got.includes('pika'));assert.ok(got.includes('code'));assert.ok(got.includes('termux'));
});
test('similarity ranks shared concepts',()=>{
 assert.ok(similarity('javascript AST parser','AST parser javascript')>0.8);
 assert.equal(similarity('banana mango','python socket'),0);
});
test('AST skill inspection extracts named functions without executing source',()=>{
 const result=inspectSource('sample.js','function learn(){ return 1; } const scan = async () => true;');
 assert.equal(result.parseable,true);
 assert.ok(result.functions.some(x=>x.name==='learn'));
 assert.ok(result.functions.some(x=>x.name==='anonymous'&&x.async));
});
test('invalid JavaScript is rejected by the source inspector',()=>{
 const result=inspectSource('broken.js','function ( {');
 assert.equal(result.parseable,false);
});
