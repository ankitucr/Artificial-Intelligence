'use strict';
// Offline diagnostics only. This script never contacts an LLM provider.
const {tokens,similarity}=require('../core/offline_cognition');
const {inspectSource}=require('./repo_learning_loop');
const checks=[
 ['tokenizer',()=>tokens('PIKA Termux code').includes('termux')],
 ['similarity',()=>similarity('AST parser','parser AST')>0.5],
 ['AST parser',()=>inspectSource('probe.js','function probe(){}').parseable===true]
];
let failed=0;
for(const [name,run] of checks){try{if(!run())throw new Error('assertion failed');console.log('[PASS]',name);}catch(e){failed++;console.error('[FAIL]',name,e.message);}}
process.exitCode=failed?1:0;
