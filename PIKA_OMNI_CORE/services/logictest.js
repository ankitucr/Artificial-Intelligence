'use strict';
const native=require('./logic_factory');
module.exports={...native,printStatus:native.printStatus};
if(require.main===module){native.printStatus();process.stdout.write('LLM-backed logic tests are disabled in native-only mode.\n');}
