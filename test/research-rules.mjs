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

test('bulk trash operations cover later pages, enforce the original scope and restore without duplicating metrics', async () => {
  const before = await store.stats();
  const pdf = await makeAsset('de-xoa-hang-loat.pdf','application/pdf',new TextEncoder().encode('%PDF-1.4\n'));
  const first = await store.saveRecord('exam_sets',{title:'Đề thao tác hàng loạt',attachments:[pdf.id]},null,[pdf]);
  const second = await store.saveRecord('exam_sets',{title:'Đề thao tác độc lập'});
  const [otherId] = await store.saveQuestions([{value:{exam_id:second,question_text:'Câu hỏi từ bộ khác',subject:'Vật lý'}}]);
  await store.saveQuestions(Array.from({length:30},(_,index)=>({
    value:{exam_id:first,question_text:'Câu tự luận theo trang ' + (index+1),correct_answer:'2',subject:'Vật lý'},
  })));
  const firstPage = await store.listQuestions({exam_id:first},null,false);
  assert.equal(firstPage.rows.length,25);
  assert.equal((await store.listQuestions({exam_id:first},firstPage.cursor,false)).rows.length,5);
  assert.equal((await store.listQuestions({exam_id:first,search:'khác'},null,false)).rows.length,0);
  assert.equal(await store.countExamQuestions(first),30);
  const all = await store.listExamQuestions(first);
  const other = await store.get('questions',otherId);
  await assert.rejects(store.changeQuestionTrash(first,[all[0],other],true),/sai bộ đề/);
  await assert.rejects(store.saveQuestions([{id:other.id,version:other.version,deleted:true}],{
    expectedExamId:first,expectedDeleted:false,
  }),/không thuộc bộ đề/);

  const one = all[0];
  await store.saveQuestions([{id:one.id,version:one.version,value:{...one,tags:['cập nhật đồng thời']}}]);
  await assert.rejects(store.changeQuestionTrash(first,[one],true),/đã thay đổi/);
  const updated = await store.get('questions',one.id);
  await store.changeQuestionTrash(first,[updated],true);
  assert.equal(await store.countExamQuestions(first),29);
  const remaining = await store.listExamQuestions(first), progress = [];
  const operationId = 'exam-trash-receipt-fixture';
  assert.equal(await store.changeQuestionTrash(first,remaining,true,{operationId,onProgress:(saved,total)=>progress.push([saved,total])}),29);
  assert.deepEqual(progress,[[20,29],[29,29]]);
  assert.equal(await store.changeQuestionTrash(first,remaining,true,{operationId}),29);
  assert.equal(await store.countExamQuestions(first),0);
  assert.equal(await store.countExamQuestions(second),1);
  assert.equal((await store.stats()).questions,before.questions+1);
  assert.deepEqual((await store.get('exam_sets',first)).attachments,[pdf.id]);
  assert.equal((await store.loadAsset(pdf.id)).base64,pdf.base64);

  const deleted = await store.listExamQuestions(first,true);
  assert.equal(deleted.length,30);
  await store.changeQuestionTrash(first,deleted.slice(0,2),false);
  await store.changeQuestionTrash(first,[deleted[2]],false);
  assert.equal(await store.countExamQuestions(first),3);
  assert.equal((await store.listExamQuestions(first,true)).length,27);
  assert.equal((await store.stats()).questions,before.questions+4);
  assert.equal((await store.stats()).withAnswer,before.withAnswer+3);
});

test('question exam linkage is immutable and an owned exam can only enter or leave trash through its owner', async () => {
  const owned = await store.saveRecord('exam_sets',{title:'Đề có chủ sở hữu'});
  const different = await store.saveRecord('exam_sets',{title:'Đề khác'});
  const ownerUid = 'r-other-admin';
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await firestore.setDoc(firestore.doc(db,'users',ownerUid),{role:'admin'});
    await firestore.updateDoc(firestore.doc(db,'research','phase1','exam_sets',owned),{owner_uid:ownerUid});
  });
  const ownerStore = createStore(firestore,env.authenticatedContext(ownerUid).firestore(),()=>ownerUid);
  const oldExam = await ownerStore.get('exam_sets',owned);
  const examRef = firestore.doc(adminDb,'research','phase1','exam_sets',owned);
  await assertFails(firestore.updateDoc(examRef,{deleted:true,deleted_at:new Date().toISOString()}));
  await assertFails(firestore.updateDoc(examRef,{purging:true}));
  await assertFails(firestore.deleteDoc(examRef));
  await ownerStore.saveRecord('exam_sets',{...oldExam,notes:'Đã cập nhật'},oldExam);
  assert.equal((await ownerStore.get('exam_sets',owned)).owner_uid,ownerUid);
  const [key] = await ownerStore.saveQuestions([{value:{exam_id:owned,question_text:'Câu hỏi có chủ sở hữu'}}]);
  const [otherKey] = await store.saveQuestions([{value:{exam_id:different,question_text:'Câu hỏi thuộc bộ đề quản trị chung'}}]);
  const globalRows = await store.listQuestionScope('');
  const mixed = [globalRows.find(row=>row.id===otherKey),globalRows.find(row=>row.id===key)];
  await assert.rejects(store.changeQuestionScopeTrash('',mixed,true),/Bạn không có quyền/);
  assert.equal((await store.get('questions',otherKey)).deleted_at,null);
  assert.equal((await store.get('questions',key)).deleted_at,null);
  const qref = firestore.doc(adminDb,'research','phase1','questions',key);
  await assertFails(firestore.updateDoc(qref,{exam_id:different}));
  await assertFails(firestore.updateDoc(qref,{deleted_at:new Date().toISOString()}));
  await assertFails(store.changeQuestionTrash(owned,[await store.get('questions',key)],true));
  await ownerStore.changeQuestionTrash(owned,[await ownerStore.get('questions',key)],true);
  await assertFails(firestore.updateDoc(qref,{deleted_at:null}));
  await assertFails(store.changeQuestionTrash(owned,[await store.get('questions',key)],false));
  await ownerStore.changeQuestionTrash(owned,[await ownerStore.get('questions',key)],false);
  assert.equal((await ownerStore.get('questions',key)).deleted_at,null);
});

test('source edits invalidate AI results and keep official or manual answers', async () => {
  const examId = await store.saveRecord('exam_sets',{title:'Đề có lời giải AI'});
  const groupId = await store.saveRecord('question_groups',{exam_id:examId,title:'Dữ kiện số',shared_context:'Cho tổng bằng 7'});
  const base = {exam_id:examId,question_group_id:groupId,correct_answer:'A',ai_answer:'A',explanation:'Lời giải AI',
    quick_solution:'Giải nhanh',solving_status:'verified',ai_verification_notes:'AI thứ hai đồng ý'};
  const [aiId,officialId,manualId] = await store.saveQuestions([
    {value:{...base,question_text:'Câu có đáp án AI',answer_source:'AI_VERIFIED'}},
    {value:{...base,question_text:'Câu có đáp án chính thức',official_answer:'A',answer_source:'Đáp án gốc'}},
    {value:{...base,question_text:'Câu có đáp án nhập tay',correct_answer:'B',answer_source:'Quản trị viên'}},
  ]);
  const original = await store.get('questions',aiId);
  await store.saveQuestions([{id:aiId,version:original.version,value:{...original,subject:'Toán học'}}]);
  const classified = await store.get('questions',aiId);
  assert.equal(classified.ai_answer,'A');
  await store.saveQuestions([{id:aiId,version:classified.version,value:{...classified,question_text:'Nội dung đã sửa'}}]);
  const updated = await store.get('questions',aiId);
  assert.equal(updated.correct_answer,'');
  assert.equal(updated.answer_source,'');
  assert.equal(updated.solving_status,'unsolved');
  assert.equal(updated.ai_answer,null);

  const group = await store.get('question_groups',groupId);
  await store.saveRecord('question_groups',{...group,shared_context:'Cho tổng bằng 8'},group);
  for (const [key,answer,source] of [[officialId,'A','Đáp án gốc'],[manualId,'B','Quản trị viên']]) {
    const current = await store.get('questions',key);
    assert.equal(current.correct_answer,answer);
    assert.equal(current.answer_source,source);
    assert.equal(current.solving_status,'unsolved');
    assert.equal(current.ai_answer,null);
    assert.equal(current.explanation,'');
    assert.equal(current.quick_solution,'');
    assert.equal(current.ai_verification_notes,'');
  }
});
