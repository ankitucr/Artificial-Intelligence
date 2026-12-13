'use strict';
// Backward-compatible offline facade. Never calls a local or cloud language model.
const factory=require('./logic_factory');
module.exports={generateTool:factory.generateTool,validateToolInSandbox:factory.validateToolInSandbox,scoreSelfSource:factory.scoreSelfSource,selfEvolve:factory.selfEvolve,internetSearch:factory.internetSearch};
