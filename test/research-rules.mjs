import test, {after, before} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {assertFails, initializeTestEnvironment} from '@firebase/rules-unit-testing';
import * as firestore from 'firebase/firestore';
import {createStore, makeAsset} from '../js/research/store-core.mjs';

let env, adminDb, store;
before(async () => {
  env = await initializeTestEnvironment({projectId:'demo-goc-hoc-nho',firestore:{rules:readFileSync('firestore.rules','utf8')}});
  await env.withSecurityRulesDisabled(ctx => firestore.setDoc(firestore.doc(ctx.firestore(),'users','r-admin'),{role:'admin'}));
  adminDb = env.authenticatedContext('r-admin').firestore();
  store = createStore(firestore,adminDb,()=> 'r-admin');
});
after(async () => { await env?.cleanup(); });

test('real Firestore: round trips PDF, questions, formulas, groups, duplicates, versions and recovery', async () => {
  const original = await makeAsset('de.pdf','application/pdf',new TextEncoder().encode('%PDF-1.4\n'));
  const examId = await store.saveRecord('exam_sets',{title:'Đề kiểm thử',attachments:[original.id],source_name:'Đề thi thử'},null,[original]);
  const groupId = await store.saveRecord('question_groups',{exam_id:examId,title:'Dữ kiện mẫu',shared_context:'Dãy số dùng chung',table_text:'x\ty\n1\t2'});
  const question = {
    exam_id:examId,question_group_id:groupId,question_number:'1',question_text:'Tính đạo hàm của hàm số 2x.',
    question_latex:'f(x)=2x',correct_answer:'2',answer_source:'Đáp án gốc',
    subject:'Toán',subtopic:'Đạo hàm',verification_status:'verified',research_status:'research',
  };
  const [first, duplicate] = await store.saveQuestions([{value:question}, {value:question}]);
  let saved = await store.get('questions',first);
  assert.equal(saved.verified_by,'r-admin');
  assert.equal((await store.get('questions',duplicate)).duplicate_status,'exact');
  assert.equal((await store.stats()).withMedia,2);
  assert.equal((await store.stats()).exams,1);
  const oldGroup = await store.get('question_groups',groupId);
  await store.saveRecord('question_groups',{...oldGroup,table_text:''},oldGroup);
  assert.equal((await store.stats()).withMedia,0);
  const stripped = await store.get('question_groups',groupId);
  await store.saveRecord('question_groups',{...stripped,table_text:'x\\ty\\n1\\t2'},stripped);
  assert.equal((await store.stats()).withMedia,2);
  await assert.rejects(store.saveQuestions([{value:{...question,research_status:'holdout'}}]),/cùng họ/);
  assert.equal((await store.stats()).questions,2);
  const match = await store.listQuestions({search:'đạo hàm',subject:'Toán',exam_id:examId},null,false);
  assert.equal(match.rows.length,2);
  saved = await store.get('questions',first);
  await store.saveQuestions([{id:first,version:saved.version,value:{...saved,verification_notes:'Đã đối chiếu'}}]);
  await assert.rejects(store.saveQuestions([{id:first,version:saved.version,value:saved}]),/đã thay đổi/);
  const edited = await store.get('questions',first);
  assert.equal(edited.version,saved.version+1);
  assert.equal((await store.history('questions',first)).rows[0].version,saved.version);
  await store.saveQuestions([{id:first,version:edited.version,value:edited,deleted:true}]);
  const trash = await store.listQuestions({exam_id:examId},null,true);
  assert.equal(trash.rows.length,1);
  await store.saveQuestions([{id:first,version:trash.rows[0].version,value:trash.rows[0]}]);

  const out = await store.exportExam(await store.get('exam_sets',examId));
  assert.equal(out.question_groups[0].shared_context,'Dãy số dùng chung');
  assert.equal(out.attachments[0].base64,original.base64);
  const preparation = await store.prepareImport(JSON.parse(JSON.stringify(out)));
  assert.equal(preparation.invalid.length,0);
  assert.ok(preparation.rows.every(entry=>entry.match==='exact'));
  const entries = preparation.rows.map(entry=>({value:entry.value}));
  const settings = {...preparation,operationId:'json-emulator-retry'};
  const firstCommit = await store.saveQuestions(entries,settings);
  assert.deepEqual(await store.saveQuestions(entries,settings),firstCommit);
  assert.equal((await store.stats()).questions,4);
  const imported = await store.exportExam(await store.get('exam_sets',preparation.exams[0].id));
  assert.equal(imported.questions.length,2);
  assert.notEqual(imported.exam_sets[0].id,examId);
  assert.equal(imported.questions[0].question_latex,'f(x)=2x');
  assert.equal(imported.question_groups[0].shared_context,out.question_groups[0].shared_context);
  assert.equal(imported.attachments[0].id,original.id);
});

test('direct Firestore access is admin only and originals and history are immutable', async () => {
  const paths = [
    ['questions','row'],['exam_sets','row'],['question_groups','row'],['attachments','a'],
    ['attachments','a','parts','0'],['questions','row','versions','1'],['statistics','totals'],
  ];
  await env.withSecurityRulesDisabled(async ctx => {
    await firestore.setDoc(firestore.doc(ctx.firestore(),'users','r-banned'),{role:'admin',status:'banned'});
    await firestore.setDoc(firestore.doc(ctx.firestore(),'users','r-member'),{role:'member'});
    await Promise.all(paths.map(path => firestore.setDoc(firestore.doc(ctx.firestore(),'research','phase1',...path),{value:'original'})));
  });
  for (const identity of ['r-member','r-banned',null]) {
    const db = (identity ? env.authenticatedContext(identity) : env.unauthenticatedContext()).firestore();
    for (const path of paths) {
      const ref = firestore.doc(db,'research','phase1',...path);
      await assertFails(firestore.getDocFromServer(ref));
      await assertFails(firestore.setDoc(ref,{value:'edited'}));
    }
    await assertFails(firestore.getDocsFromServer(firestore.collection(db,'research','phase1','questions')));
  }
  const invalid = firestore.doc(adminDb,'research','phase1','attachments','bad-file');
  await assertFails(firestore.setDoc(invalid,{mime:'text/html',size:8,chunks:1}));
  for (const path of paths.slice(3,6)) await assertFails(firestore.updateDoc(firestore.doc(adminDb,'research','phase1',...path),{value:'edited'}));
});

test('linked passages distinguish generic questions and imports can exceed a transaction', async () => {
  const examId = await store.saveRecord('exam_sets',{title:'Đề dài'});
  const first = await store.saveRecord('question_groups',{exam_id:examId,title:'Nhóm A',shared_context:'Đoạn về sông'});
  const second = await store.saveRecord('question_groups',{exam_id:examId,title:'Nhóm B',shared_context:'Đoạn về núi'});
  const prompt = {exam_id:examId,question_text:'Chủ đề chính?',correct_answer:'A',verification_status:'verified'};
  const ids = await store.saveQuestions([
    {value:{...prompt,question_group_id:first,research_status:'research'}},
    {value:{...prompt,question_group_id:second,research_status:'holdout'}},
  ]);
  assert.notEqual((await store.get('questions',ids[0])).family_hash,(await store.get('questions',ids[1])).family_hash);
  const secondGroup = await store.get('question_groups',second);
  await assert.rejects(store.saveRecord('question_groups',{...secondGroup,shared_context:'Đoạn về sông'},secondGroup),/cùng họ/);
  assert.equal((await store.get('question_groups',second)).shared_context,'Đoạn về núi');

  const input = {questions:Array.from({length:120},(_,i)=>({question_number:i+1,question_text:'Tính 2 + '+i}))};
  const prepared = await store.prepareImport(input,examId,false);
  assert.equal(prepared.invalid.length,0);
  const settings = {...prepared,operationId:'long-exam-round-trip'};
  const stored = await store.commitImport(settings);
  assert.equal(stored.length,120);
  assert.deepEqual(await store.commitImport(settings),stored);
  const out = await store.exportExam(await store.get('exam_sets',examId),false);
  assert.equal(out.questions.length,122);
  assert.equal(out.question_groups.length,2);
});

test('PDF recognition cache remains private even for a signed-in administrator', async () => {
  await env.withSecurityRulesDisabled(ctx => {
    const ref = firestore.doc(ctx.firestore(),'research','phase1','scanCache','vision-fixture');
    return firestore.setDoc(ref,{payload:'cached exam text'});
  });
  const ref = firestore.doc(adminDb,'research','phase1','scanCache','vision-fixture');
  await assertFails(firestore.getDocFromServer(ref));
  await assertFails(firestore.setDoc(ref,{payload:'updated cache'}));
});
