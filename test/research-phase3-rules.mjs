import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import * as sdk from 'firebase/firestore';
import {createExperimentStore} from '../js/research/phase3/store-core.mjs';
import {REPORT,envelope} from '../js/research/phase3/protocol.mjs';
import {settings,reportFor} from './research-phase3-fixture.mjs';

let env,db,lab;
const p3=(store,...rest)=>sdk.doc(store,'research','phase3',...rest);
before(async()=>{
  env=await initializeTestEnvironment({projectId:'demo-goc-hoc-nho',firestore:{rules:readFileSync('firestore.rules','utf8')}});
  await env.withSecurityRulesDisabled(async context=>{
    const db=context.firestore();
    await sdk.setDoc(sdk.doc(db,'users','lab-admin'),{role:'admin'});
    await sdk.setDoc(sdk.doc(db,'research','phase2','methods','method-fixture'),{title:'Bản nghiên cứu mẫu',id:'method-fixture',version:2});
    await sdk.setDoc(sdk.doc(db,'research','phase2','methods','method-fixture','versions','1'),{
      title:'Bản nghiên cứu mẫu v1',id:'method-fixture',version:1});
  });
  db=env.authenticatedContext('lab-admin').firestore();
  lab=createExperimentStore(sdk,db,'lab-admin');
});
after(async()=>await env?.cleanup());
test('backend protects immutable snapshots and report assurance; handoff is waiting',async()=>{
  let job=await lab.create('method-fixture',1,settings);
  assert.equal((await lab.packageData(job)).methodVersion,1);
  assert.equal((await lab.methodVersions(await lab.methodCurrent(job.methodId)))[1].version,1);
  await assertFails(sdk.updateDoc(p3(db,'jobs',job.id),{sampleCount:20}));
  await assertFails(sdk.updateDoc(p3(db,'jobs',job.id),{status:'COMPLETED',outcome:'PASSED'}));
  const member=env.authenticatedContext('lab-member').firestore();
  await assertFails(sdk.getDocFromServer(p3(member,'jobs',job.id)));
  const {id,...record}=job;
  await assertFails(sdk.setDoc(p3(member,'jobs','fake'),{...record,actor:'lab-member'}));
  job=await lab.transition(job,'QUEUED');
  job=await lab.transition(job,'RUNNING');
  job=await lab.transition(job,'PAUSED');
  job=await lab.transition(job,'RUNNING');
  const file=await envelope(REPORT,reportFor(job));
  await assertFails(sdk.setDoc(p3(db,'reports',job.id),{
    jobId:job.id,methodId:job.methodId,methodVersion:job.methodVersion,packageChecksum:job.packageChecksum,
    methodContentHash:job.methodContentHash,checksum:file.sha256,payload:file.payload,source:'WORKER',
    assurance:'VERIFIED',outcome:'PASSED',createdAt:new Date().toISOString(),actor:'lab-admin',
  }));
  const finished=await lab.importReport(job,file);
  assert.equal(finished.status,'COMPLETED');
  assert.equal((await lab.importReport(job,file)).reportChecksum,file.sha256);
  await assertFails(sdk.updateDoc(p3(db,'reports',job.id),{payload:'replaced'}));
  await assertFails(sdk.getDocFromServer(p3(member,'reports',job.id)));
  assert.equal((await lab.report(finished)).result.assurance,'UNVERIFIED');
  await lab.transfer(finished,'reviews','Chuyển để kiểm định độc lập');
  assert.equal((await lab.get('reviews',job.id)).status,'WAITING');
  assert.equal((await lab.counts()).passed,1);
});
