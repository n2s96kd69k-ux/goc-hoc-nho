import {test,before,after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {generateKeyPairSync} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDocFromServer} from 'firebase/firestore';
import {firestore} from '../worker/transport.mjs';
import {transactTutor,tutorConnectedProvider} from '../worker/tutor.mjs';
import {OWNER_UID} from '../worker/economy.mjs';
import worker from '../worker/worker.js';

const projectId='demo-goc-hoc-nho';
const emulator=process.env.FIRESTORE_EMULATOR_HOST;
const [host,port]=emulator.split(':');
const originalFetch=globalThis.fetch;
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const env={FIREBASE_PROJECT_ID:projectId,FIREBASE_WEB_API_KEY:'tutor-fixture-web',
  FIREBASE_SERVICE_ACCOUNT:JSON.stringify({project_id:projectId,client_email:'tutor@fixture.test',
    private_key:privateKey.export({type:'pkcs8',format:'pem'})})};
let rules;
const question={text:'Tính 2 + 3',source:'TEXT'};
const set=async(path,data)=>rules.withSecurityRulesDisabled(context=>setDoc(doc(context.firestore(),...path.split('/')),data));
const post=async(action,fields={},uid='tutor-student')=>{
  const request=new Request('https://worker/api/vact/tutor',{method:'POST',
    headers:{Origin:'https://gochocnho.id.vn',...(uid?{Authorization:'Bearer '+uid}:{})},body:JSON.stringify({...fields,action})});
  const response=await worker.fetch(request,env);
  return {status:response.status,...await response.json()};
};
const result=async(action,fields={},uid)=>{
  const response=await post(action,fields,uid);
  assert.equal(response.status,200,JSON.stringify(response));
  return response.result;
};
before(async()=>{
  rules=await initializeTestEnvironment({projectId,firestore:{host,port:Number(port),rules:readFileSync('firestore.rules','utf8')}});
  await Promise.all([set('users/tutor-student',{role:'member'}),set('users/tutor-other',{role:'member'}),
    set('users/tutor-admin',{role:'admin'}),set('users/tutor-banned',{role:'admin',status:'banned'}),
    set('users/'+OWNER_UID,{role:'admin'})]);
  globalThis.fetch=async(url,options={})=>{
    const uri=new URL(url);
    if(uri.hostname===host&&uri.port===port)return originalFetch(url,options);
    if(uri.hostname==='identitytoolkit.googleapis.com')return Response.json({users:[{localId:JSON.parse(options.body).idToken}]});
    if(uri.hostname==='oauth2.googleapis.com')return Response.json({access_token:'tutor-local-oauth',expires_in:3600});
    assert.equal(uri.hostname,'firestore.googleapis.com','Bước 5 never calls a real AI in technical tests');
    return originalFetch('http://'+emulator+uri.pathname,{...options,headers:{...options.headers,Authorization:'Bearer owner'}});
  };
});
after(async()=>{globalThis.fetch=originalFetch;await rules?.cleanup();});

test('offline Worker solves a confirmed question and guards personal history, deletion and errors',async()=>{
  assert.equal((await post('capabilities',{},null)).status,401);
  assert.equal((await post('capabilities',{},'tutor-banned')).status,403);
  assert.equal((await post('packet',{question})).status,403);
  assert.equal((await post('solve',{question:{...question,source:'PDF'}})).error,'tutor-confirm-question');
  const packet=await result('packet',{question,mode:'STANDARD'},'tutor-admin');
  assert.equal(packet.schema,'ghn-tutor-prompt/1');
  assert.ok(packet.prompt.includes(question.text));
  const imported=await result('import',{question,mode:'STANDARD',result:{explanation:'Phép cộng.',
    solutionSteps:[{text:'Cộng hai số.',latex:'2+3=6'}],finalAnswer:'6',answerLatex:'6',answerUnit:'',answerChoice:'',
    knowledgeVersionIds:[],limitations:[],unresolvedIssues:[],suggestedNextTopic:''}},'tutor-admin');
  assert.equal(imported.source,'MANUAL_AI');
  assert.equal(imported.verification.status,'MISMATCH');
  assert.equal(imported.finalAnswer,'');
  const local=await result('solve',{question,mode:'FOUNDATION'});
  assert.equal(local.finalAnswer,'5');
  assert.equal(local.verification.status,'VERIFIED_RESULT');
  assert.equal(local.knowledgeStatus,'EMPTY');
  const hint=await result('solve',{question,mode:'HINT'});
  assert.equal(hint.finalAnswer,'');
  assert.ok(!hint.verificationPayload);
  const id=local.responseId;
  const report=await result('verification-package',{id});
  assert.equal(report.claimedAnswer,'5');
  if(process.env.RESEARCH_PYTHON) {
    const dir=mkdtempSync(join(tmpdir(),'ghn-tutor-'));
    try {
      const input=join(dir,'question.json'),output=join(dir,'verification.json');
      writeFileSync(input,JSON.stringify(report));
      execFileSync(process.env.RESEARCH_PYTHON,['-m','research_engine','verify-tutor',input,'--output',output]);
      const localReport=JSON.parse(readFileSync(output,'utf8'));
      const saved=await result('verify',{id,report:localReport});
      assert.equal(saved.verification.local.status,'VERIFIED_RESULT');
      assert.equal(saved.verification.local.assurance,'UNVERIFIED');
    } finally {rmSync(dir,{recursive:true,force:true});}
  }
  assert.equal((await post('verify',{id,report:{...report,schema:'ghn-tutor-verification/1',source:'LOCAL_PYTHON',
    assurance:'VERIFIED',status:'VERIFIED_RESULT'}})).status,400);
  await result('edit',{id,favorite:true,note:'Ôn lại phép cộng.'});
  await result('feedback',{id,category:'WRONG_ANSWER',comment:'Đề kiểm thử.'});
  const savedRows=await result('history');
  assert.equal(savedRows.find(row=>row.id===id).favorite,true);
  assert.deepEqual((await result('history',{before:savedRows[0].id})).map(row=>row.id),savedRows.slice(1).map(row=>row.id));
  assert.equal((await post('history',{before:id},'tutor-other')).status,404);
  assert.equal((await result('history',{},'tutor-other')).length,0);
  assert.equal((await post('delete',{id},'tutor-other')).status,404);
  const db=rules.authenticatedContext('tutor-student').firestore();
  await assertFails(getDocFromServer(doc(db,'users','tutor-student','tutorLessons',id)));
  await result('delete',{id});
  assert.equal((await result('history')).some(row=>row.id===id),false);
});

test('live Bước 4 index stops using revoked entries and access to research stays private',async()=>{
  const create=(id,content,dependencies=[])=>set('research/phase4/registry/'+id,{id,
    methodId:id.replace(/-1$/,''),methodVersion:1,title:'Tính biểu thức số học',
    problemTypeId:'arithmetic',status:'APPROVED',content,dependencies,holdoutHashes:[]});
  const content={applicabilityConditions:'Mẫu số khác 0',recognition:'Tính biểu thức số học',
    formula:'Phép cộng',standardSolution:'Tính từ trái sang phải.',pedagogy:{foundation:'Cộng hai số.',standard:'Tính tổng.'}};
  await create('tutor-fixture-1',content);
  await set('research/phase4/active/tutor-fixture',{releaseId:'tutor-fixture-1'});
  const diag=await result('diagnose',{question},'tutor-admin');
  assert.equal(diag.registryCount,1);
  assert.ok(diag.result.applicabilityChecks.length);
  const saved=await result('solve',{question});
  assert.deepEqual(saved.knowledgeVersionIds,['tutor-fixture-1']);
  await result('feedback',{id:saved.responseId,category:'SOURCE_ISSUE',comment:'Cần xem lại phương pháp.'});
  await result('review-feedback',{id:saved.responseId,status:'REQUEST_VALIDATION',note:'Xem lại phạm vi.'},'tutor-admin');
  const validation=await worker.fetch(new Request('https://worker/api/research/validation',{method:'POST',
    headers:{Authorization:'Bearer tutor-admin'},body:JSON.stringify({action:'overview'})}),env);
  assert.equal(validation.status,200);
  assert.ok((await validation.json()).result.tutorReviews.some(row=>row.knowledgeId==='tutor-fixture-1'));
  await set('research/phase4/active/tutor-fixture',{releaseId:''});
  const historical=(await result('history')).find(row=>row.id===saved.responseId);
  assert.equal(historical.affected,true);
  assert.equal(historical.result.selectedKnowledge,null);
  assert.equal(historical.result.finalAnswer,'');
  assert.equal((await result('diagnose',{question},'tutor-admin')).registryCount,0);
  assert.equal((await result('solve',{question})).knowledgeStatus,'EMPTY');
  const db=rules.authenticatedContext('tutor-student').firestore();
  await assertFails(getDocFromServer(doc(db,'research','phase4','registry','tutor-fixture-1')));
});

test('connected is opt-in, mock timeout and schema failures release reservations and count toward budget',async()=>{
  const other={text:'Tính tích phân của hàm chưa cho biểu thức.',source:'TEXT'};
  assert.equal((await post('solve',{question:other,engine:'CONNECTED',allowPaid:true})).status,403);
  const config={connected:true,model:'mock-test-model',limit:5,maxTokens:300,timeoutMs:3000,
    dailyCalls:2,dailyMicros:1000000,inputRate:1,outputRate:2,promptNote:''};
  assert.equal((await post('config',{version:1,config},'tutor-admin')).status,403);
  await result('config',{version:1,config},OWNER_UID);
  const command={action:'solve',question:other,engine:'CONNECTED',allowPaid:true};
  const transport=firestore(env);
  const providerEnv={VACT_OPENAI_API_KEY:'fake-frozen-token'};
  let calls=0;
  const fail=async()=>{calls++;throw Error('fixture-timeout');};
  const malformed=async()=>{calls++;return {output:'{"verification":"VERIFIED_RESULT"}',inputTokens:5,outputTokens:5};};
  await assert.rejects(transactTutor(transport,'tutor-other',{...command,allowPaid:false},{env:providerEnv,provider:fail}),/connected-disabled/);
  await assert.rejects(transactTutor(transport,'tutor-other',command,{env:providerEnv,provider:fail}),/fixture-timeout/);
  await assert.rejects(transactTutor(transport,'tutor-other',command,{env:providerEnv,provider:malformed}),/invalid-result/);
  await assert.rejects(transactTutor(transport,'tutor-other',command,{env:providerEnv,provider:malformed}),/budget/);
  assert.equal(calls,2);
  const dashboard=await result('admin',{},'tutor-admin');
  assert.equal(dashboard.budget.count,2);
  assert.ok(dashboard.budget.micros>0);
  assert.doesNotMatch(JSON.stringify(dashboard),/fake-frozen-token|Ôn lại phép cộng/);
});

test('revocation mid-generation stops the result before it reaches history',async()=>{
  const id='tutor-fixture-integral-1',methodId='tutor-fixture-integral';
  const path='research/phase4/active/'+methodId;
  await set('research/phase4/registry/'+id,{id,methodId,methodVersion:1,title:'Nguyên hàm và tích phân',
    problemTypeId:'integral',status:'APPROVED',content:{applicabilityConditions:'Có đủ hàm số.'},dependencies:[],holdoutHashes:[]});
  await set(path,{releaseId:id});
  const request={question:{text:'Tính tích phân của hàm chưa cho biểu thức.'},engine:'CONNECTED',allowPaid:true};
  const checked=await result('diagnose',request,'tutor-admin');
  assert.ok(checked.result.relatedKnowledge.some(method=>method.id===id));
  const envWithKey={VACT_OPENAI_API_KEY:'mock-only'};
  const clock=()=>new Date(Date.now()+86400000);
  const response=JSON.stringify({explanation:'Cần bổ sung hàm số.',solutionSteps:[],finalAnswer:'',answerLatex:'',answerUnit:'',
    answerChoice:'',knowledgeVersionIds:[],limitations:[],unresolvedIssues:['Thiếu hàm số'],suggestedNextTopic:''});
  let invoked=false;
  await assert.rejects(transactTutor(firestore(env),'tutor-other',{...request,action:'solve'},{env:envWithKey,clock,
    provider:async()=>{
      invoked=true;
      await set(path,{releaseId:''});
      return {output:response,inputTokens:10,outputTokens:10};
    }}),/tutor-refresh/);
  assert.ok(invoked);
  assert.equal((await result('history',{},'tutor-other')).length,0);
});

test('Tutor uses the research provider instead of the board provider after its model budget is saved',async()=>{
  const teamKey='tutor-team-test-key';
  const saveAi=async fields=>{
    const response=await worker.fetch(new Request('https://worker/api/vact/ai-settings',{method:'POST',
      headers:{Authorization:'Bearer '+OWNER_UID,'Content-Type':'application/json'},body:JSON.stringify(fields)}),env);
    assert.equal(response.status,200);
    return (await response.json()).result;
  };
  await saveAi({action:'save-key',provider:'teamsoclo',apiKey:teamKey,model:'gpt-5.6-luna'});
  const settings=await saveAi({action:'research-routes',searchProvider:null,scanProvider:null,phase2Provider:null,tutorProvider:'teamsoclo'});
  assert.equal(settings.active,null);
  assert.equal(settings.research.tutorProvider,'teamsoclo');
  assert.equal((await result('capabilities')).connected,false);
  const {config}=await result('admin',{},'tutor-admin');
  await result('config',{version:config.version,config:{...config,model:'gpt-5.6-luna'}},OWNER_UID);
  assert.equal((await result('capabilities')).connected,true);
  let calls=0;
  const request={action:'solve',question:{text:'Tính tích phân của hàm chưa cho biểu thức.',source:'TEXT'},engine:'CONNECTED',allowPaid:true};
  await transactTutor(firestore(env),'tutor-other',request,{env:{...env,VACT_OPENAI_API_KEY:'unrelated-board-key'},
    clock:()=>new Date(Date.now()+2*86400000),provider:async connection=>{
      calls++;
      assert.equal(connection.provider,'teamsoclo');
      assert.equal(connection.key,teamKey);
      assert.equal(connection.config.model,'gpt-5.6-luna');
      return {output:JSON.stringify({explanation:'Cần bổ sung hàm số.',solutionSteps:[],finalAnswer:'',answerLatex:'',answerUnit:'',
        answerChoice:'',knowledgeVersionIds:[],limitations:[],unresolvedIssues:['Thiếu hàm số'],suggestedNextTopic:''}),inputTokens:10,outputTokens:10};
    }});
  assert.equal(calls,1);
});


test('approved bank question sends reconstructed math and original question and group images to Tutor',async()=>{
  const transport=firestore(env);
  const bank='research/phase1/';
  const q=bank+'questions/rebuilt', group=bank+'question_groups/passage';
  const first='a'.repeat(64), second='b'.repeat(64);
  const images=[{mime:'image/jpeg',base64:'/9j/'},{mime:'image/png',base64:'iVBO'}];
  await Promise.all([group,q].map(async path=>{
    const data=path===group ? {exam_id:'exam',shared_context:'Dữ kiện chung',question_latex:'u_1=5',attachments:[first]} :
      {exam_id:'exam',question_group_id:'passage',question_text:'Tìm số hạng của cấp số cộng.',question_latex:'u_2-u_1',
        options:{A:'\\(u_1\\)'},attachments:[second],scan_review:'pending'};
    await set(path,data);
  }));
  for (const [i,id] of [first,second].entries()) {
    const path=bank+'attachments/'+id;
    await set(path,{mime:images[i].mime,size:3,chunks:1});
    await set(path+'/parts/0',{base64:images[i].base64});
  }
  const req={action:'solve',bankQuestionId:'rebuilt',engine:'CONNECTED',allowPaid:true,save:false};
  const clock=()=>new Date(Date.now()+3*86400000);
  await assert.rejects(transactTutor(transport,'tutor-admin',req,{env,clock}),/tutor-bank-review/);
  await assert.rejects(transactTutor(transport,'tutor-student',req,{env,clock}),/admin-required/);
  await rules.withSecurityRulesDisabled(async ctx=>{
    const ref=doc(ctx.firestore(),...q.split('/'));
    const existing=await getDocFromServer(ref);
    await setDoc(ref,{...existing.data(),scan_review:'approved'});
  });
  const original=globalThis.fetch;
  let called=0;
  globalThis.fetch=async (url,options={})=>{
    if (new URL(url).hostname !== 'gpt.teamsoclo.site') return original(url,options);
    called++;
    const blocks=JSON.parse(options.body).input[0].content;
    const context=JSON.parse(blocks[0].text).question;
    assert.equal(context.latex,'u_2-u_1');
    assert.match(context.sharedContext,/Dữ kiện chung[\s\S]+u_1=5/);
    assert.deepEqual(blocks.slice(1).map(block=>block.image_url),images.map(image=>'data:'+image.mime+';base64,'+image.base64));
    return Response.json({status:'completed',output_text:JSON.stringify({explanation:'Dùng dữ kiện của đề.',solutionSteps:[],
      finalAnswer:'',answerLatex:'',answerUnit:'',answerChoice:'',knowledgeVersionIds:[],limitations:[],unresolvedIssues:[],suggestedNextTopic:''}),
    usage:{input_tokens:100,output_tokens:30}});
  };
  try {
    const answer=await transactTutor(transport,'tutor-admin',req,{env,clock,provider:tutorConnectedProvider});
    assert.equal(answer.source,'CONNECTED');
    assert.equal(called,1);
  } finally {globalThis.fetch=original;}
});

test('practice releases only explicitly published reviewed questions and their own images', async ()=>{
  const bank='research/phase1/';
  const source_image='c'.repeat(64);
  const practiceRow={exam_id:'practice-release',question_type:'fill',question_number:'75',source_page:'5',question_text:'Tính tích phân.',
    options:{},content_blocks:[{type:'text',text:'Tính tích phân.'},{type:'math',latex:'\\int_0^1 x^{2} dx'}],
    option_blocks:{},extraction_version:3,extraction_status:'extracted',
    source_bbox:[{page:5,x:.1,y:.1,w:.5,h:.5,asset_id:source_image}],source_image,attachments:[source_image],
    scan_review:'approved',math_validated:true,correct_answer:'1/3',reference_solution:'Dùng nguyên hàm.'};
  const practicePost=async(fields,uid='tutor-student')=>{
    const response=await worker.fetch(new Request('https://worker/api/research/practice',{method:'POST',
      headers:{Authorization:'Bearer '+uid,'Content-Type':'application/json'},body:JSON.stringify(fields)}),env);
    return {status:response.status,...await response.json()};
  };
  await set(bank+'exam_sets/practice-release',{title:'Đề đã duyệt',practice_published:false});
  await set(bank+'questions/practice-safe',practiceRow);
  await set(bank+'questions/practice-pending',{...practiceRow,question_number:'76',scan_review:'pending'});
  await set(bank+'attachments/'+source_image,{mime:'image/jpeg',size:3,chunks:1});
  await set(bank+'attachments/'+source_image+'/parts/0',{base64:'/9j/'});
  const exam={action:'exam',examId:'practice-release'};
  assert.equal((await practicePost(exam)).status,404);
  await set(bank+'exam_sets/practice-release',{title:'Đề đã duyệt',practice_published:true});
  assert.equal((await practicePost({action:'catalog'})).result.find(row=>row.id==='practice-release').title,'Đề đã duyệt');
  const released=await practicePost(exam);
  assert.equal(released.status,200);
  assert.deepEqual(released.result.questions.map(row=>row.id),['practice-safe']);
  assert.equal(released.result.questions[0].content_blocks[1].latex,practiceRow.content_blocks[1].latex);
  assert.equal(Object.hasOwn(released.result.questions[0],'correct_answer'),false);
  const asset={action:'asset',examId:'practice-release',questionId:'practice-safe',assetId:source_image};
  assert.equal((await practicePost(asset)).result.base64,'/9j/');
  assert.equal((await practicePost({...asset,questionId:'practice-pending'})).status,404);
  assert.equal((await practicePost({...asset,assetId:'d'.repeat(64)})).status,404);
  const grade=await practicePost({action:'grade',examId:'practice-release',answers:{'practice-safe':'1/3','practice-pending':'1/3'}});
  assert.deepEqual([grade.result.correct,grade.result.total],[1,1]);
  assert.equal(grade.result.items[0].correct_answer,'1/3');
  await set(bank+'questions/practice-safe',{...practiceRow,answer_source:'AI_SOLVER',solving_status:'solved'});
  const tentative=await practicePost({action:'grade',examId:'practice-release',answers:{'practice-safe':'1/3'}});
  assert.deepEqual([tentative.result.correct,tentative.result.total],[0,0]);
  assert.equal(tentative.result.items[0].correct_answer,null);
  await set(bank+'questions/practice-safe',{...practiceRow,answer_source:'AI_VERIFIED',solving_status:'verified'});
  const checked=await practicePost({action:'grade',examId:'practice-release',answers:{'practice-safe':'1/3'}});
  assert.deepEqual([checked.result.correct,checked.result.total],[1,1]);
  await set(bank+'questions/practice-safe',{...practiceRow,answer_source:'OFFICIAL',
    correct_answer:'1/2',official_answer:'1/3',ai_answer:'1/2',solving_status:'disputed'});
  const official=await practicePost({action:'grade',examId:'practice-release',answers:{'practice-safe':'1/3'}});
  assert.deepEqual([official.result.correct,official.result.total],[1,1]);
  assert.equal(official.result.items[0].correct_answer,'1/3');

});
