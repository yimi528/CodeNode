'use strict';
const {app}=require('electron');
app.whenReady().then(async()=>{
  if(!process.env.CODENODE_PACKAGED_ASAR) throw Error('CODENODE_PACKAGED_ASAR is required');
  await require('../core/read-pipeline-test.cjs').runTest();
  console.log('PACKAGED READ PIPELINE: PASS');
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
