'use strict';
const {runLearningCycle}=require('./public_code_learner');
async function startFeeder(){return runLearningCycle();}
module.exports={startFeeder};
