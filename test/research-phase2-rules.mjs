import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import * as sdk from 'firebase/firestore';
import {createPhase2Store} from '../js/research/phase2/store-core.mjs';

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
  const [created]=await study.createTasks(input);
  assert.deepEqual(await study.createTasks(input),[{id:created.id,existing:true}]);
  let task=await study.get('tasks',created.id);
  await assertFails(sdk.updateDoc(phase2(db,'tasks',task.id),{status:'READY_FOR_EXPERIMENT',version:2}));
  task=await study.mutate(task,'transition','QUEUED');
  task=await study.mutate(task,'pause');
  assert.equal(task.paused,true);
  task=await study.mutate(task,'resume');
  task=await study.mutate(task,'transition','RESEARCHING');
  await assert.rejects(study.mutate(task,'import',{verified:true}),/schema/);
  task=await study.mutate(task,'import',{analysis:'Phân tích',knowledge:[],methods:[]});
  task=await study.mutate(task,'import',{solution:'Giải độc lập'});
  task=await study.mutate(task,'import',{assessment:'Cần thực nghiệm thêm',decision:'experiment'});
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
