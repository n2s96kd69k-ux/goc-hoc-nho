import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import * as sdk from 'firebase/firestore';
import {createPhase2Store} from '../js/research/phase2/store-core.mjs';
import {createExperimentStore} from '../js/research/phase3/store-core.mjs';
import {REPORT,envelope} from '../js/research/phase3/protocol.mjs';
import {settings,reportFor} from './research-phase3-fixture.mjs';

let env,db,study;
const phase2=(store,...rest)=>sdk.doc(store,'research','phase2',...rest);
const source=(store,...rest)=>sdk.doc(store,'research','phase1',...rest);
before(async()=>{
  env=await initializeTestEnvironment({projectId:'demo-goc-hoc-nho',firestore:{rules:readFileSync('firestore.rules','utf8')}});
  await env.withSecurityRulesDisabled(async context=>{
    const writer=context.firestore();
    await Promise.all([
      sdk.setDoc(sdk.doc(writer,'users','r2-admin'),{role:'admin'}),
      sdk.setDoc(sdk.doc(writer,'users','r2-banned'),{role:'admin',status:'banned'}),
      sdk.setDoc(source(writer,'exam_sets','r2-exam'),{title:'Bộ đề kiểm thử',deleted_at:null}),
      ...['research','holdout'].map(split=>sdk.setDoc(source(writer,'questions','r2-'+split),{
        question_id:'r2-'+split,version:1,research_status:split,deleted_at:null,exam_id:'r2-exam',
        question_text:'Tính nghiệm phương trình',options:{A:'2'},correct_answer:'A',
      })),
    ]);
  });
  db=env.authenticatedContext('r2-admin').firestore();
  study=createPhase2Store(sdk,db,'r2-admin');
});
after(async()=>{await env?.cleanup();});
test('manual workflow reloads from Firestore, preserves versions and queues an experiment',async()=>{
  const group=await study.saveRecord('groups',{title:'Phương trình bậc nhất',subject:'Toán',topic:'Đại số',
    foundation:'Chuyển vế',variant:'Có phân số'},null,{relatedQuestionIds:['r2-research']});
  const input={ids:['r2-research'],title:'Phân tích phương trình',objective:'So sánh các phương pháp',groupId:group.id};
  await assert.rejects(study.createTasks({...input,groupId:''}),/gán dạng bài/);
  const [created]=await study.createTasks(input);
  assert.deepEqual(await study.createTasks(input),[{id:created.id,existing:true}]);
  let task=await study.get('tasks',created.id);
  assert.equal(task.classification[0].pattern,'Phương trình bậc nhất');
  await assertFails(sdk.updateDoc(phase2(db,'tasks',task.id),{status:'READY_FOR_EXPERIMENT',version:2}));
  task=await study.mutate(task,'transition','QUEUED');
  task=await study.mutate(task,'pause');
  assert.equal(task.paused,true);
  task=await study.mutate(task,'resume');
  task=await study.mutate(task,'transition','RESEARCHING');
  await assert.rejects(study.mutate(task,'import',{verified:true}),/schema/);
  await assert.rejects(study.mutate(task,'import',{assessment:'Còn thiếu',decision:'experiment'},'critic'),/chưa mở/);
  task=await study.mutate(task,'import',{solution:'Giải độc lập'},'independent');
  assert.equal(task.status,'RESEARCHING');
  await assert.rejects(study.mutate(task,'import',{solution:'Ghi đè'},'independent'),/đã có/);
  assert.equal((await study.page('experiments')).rows.length,0);
  const methods=Array.from({length:10},(_,index)=>({title:'Chuyển vế '+(index+1)}));
  task=await study.mutate(task,'import',{analysis:'Phân tích',knowledge:[],methods},'researcher');
  assert.equal(task.status,'REVIEWING');
  task=await study.mutate(task,'import',{assessment:'Cần thực nghiệm thêm',decision:'experiment'},'critic');
  const prepared=task.id+'-1-1';
  const appointed=await study.get('methods',prepared);
  assert.equal(appointed.verificationStatus,'PROPOSED');
  assert.equal((await study.get('experiments',prepared)).status,'WAITING');
  assert.equal((await study.get('experiments',task.id+'-1-10')).status,'WAITING');
  const lab=createExperimentStore(sdk,db,'r2-admin');
  await assert.rejects(lab.create(prepared,2,settings,{queueId:prepared}),/phiên bản/);
  let job=await lab.create(prepared,1,settings,{queueId:prepared});
  assert.equal((await study.get('experiments',prepared)).jobId,job.id);
  assert.equal((await lab.pending()).rows.some(item=>item.id===prepared),false);
  await assert.rejects(lab.create(prepared,1,settings,{queueId:prepared}),/đã được xử lý/);
  job=await lab.transition(job,'QUEUED');
  const result=await envelope(REPORT,reportFor(job));
  await lab.importReport(job,result);
  assert.equal((await study.get('experiments',prepared)).status,'COMPLETED');
  assert.equal((await lab.get('reviews',job.id)).assurance,'UNVERIFIED');
  assert.equal((await lab.get('reviews',job.id)).status,'WAITING');
  assert.equal((await createPhase2Store(sdk,db,'r2-admin').get('tasks',task.id)).status,'READY_FOR_EXPERIMENT');
  assert.equal((await study.history('tasks',task.id)).length,7);
  const method=await study.saveRecord('methods',{title:'Phương pháp chuyển vế'},null,{researchRunIds:[task.id]});
  assert.equal(method.verificationStatus,'PROPOSED');
  await assertFails(sdk.updateDoc(phase2(db,'methods',method.id),{verificationStatus:'VERIFIED'}));
  const revised=await study.saveRecord('methods',{title:'Chuyển vế và kiểm tra dấu'},method,{researchRunIds:[task.id]});
  assert.equal(revised.version,2);
  assert.equal((await study.history('methods',method.id))[0].title,method.title);
  const experiment=await study.saveRecord('experiments',{formula:'x=b/a',samples:'100',criteria:'Trùng đáp án đối chứng'},
    null,{methodId:method.id,methodVersion:revised.version});
  assert.equal(experiment.status,'WAITING');
  for(const actor of ['r2-member','r2-banned',null]) {
    const account=actor?env.authenticatedContext(actor):env.unauthenticatedContext();
    await assertFails(sdk.getDocFromServer(phase2(account.firestore(),'methods',method.id)));
  }
  await assert.rejects(study.createTasks({...input,ids:['r2-holdout']}),/Research/);
  const altered={...task,status:'DRAFT',paused:false,attempt:1,version:1,result:{},sources:[{id:'r2-holdout',version:1}]};
  delete altered.id;
  await assertFails(sdk.setDoc(phase2(db,'tasks','f'.repeat(64)),altered));
});
