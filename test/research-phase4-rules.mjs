import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import {doc,setDoc,getDocFromServer} from 'firebase/firestore';
import {createPackage,envelope,REPORT,sha} from '../js/research/phase3/protocol.mjs';
import {settings,reportFor} from './research-phase3-fixture.mjs';
import {weightsDefault} from '../js/research/phase4/model.mjs';
import worker from '../worker/worker.js';

const projectId='demo-goc-hoc-nho';
const [host,port]=process.env.FIRESTORE_EMULATOR_HOST.split(':');
let env;
const realFetch=globalThis.fetch;
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const workerEnv={FIREBASE_PROJECT_ID:projectId,FIREBASE_WEB_API_KEY:'test-web',
  FIREBASE_SERVICE_ACCOUNT:JSON.stringify({project_id:projectId,client_email:'phase4@fixture.test',
    private_key:privateKey.export({type:'pkcs8',format:'pem'})})};
const gateChecks=Object.fromEntries(['formula','reasoning','domain','completeness','extraneous','generalization','counterexamples'].map(key=>[key,true]));
const assessment={
  applicabilityConditions:'Hệ số thực và mẫu khác không.',excludedConditions:'Mẫu triệt tiêu.',
  prerequisites:'Biết phép nhân phân phối.',specialCases:'Hệ số bằng 0.',misclassificationSignals:'Có điều kiện chia bị vi phạm.',
  alternatives:'Giải theo định nghĩa.',recognition:'Xác định hệ số cần khai triển.',formula:'x+x',explanation:'Khai triển hệ số.',
  examples:'Với x bằng 1 thì kết quả bằng 2.',commonMistakes:'Bỏ sót hạng tử thứ hai.',outsideExample:'Cần cách khác khi đề có căn.',
  mathematicalJustification:'Theo định nghĩa nhân với 2, hai số hạng bằng nhau gộp thành 2x.',
  knownLimitations:'Đang đánh giá trên số thực.',manualReason:'Kiểm định trực tiếp bằng định nghĩa.',
  experimentAssessment:'Đã kiểm tra các bước và trường hợp biên.',claimType:'GENERAL',computeMode:'MANUAL',
  mathematicalChecks:gateChecks, independent:{source:'HUMAN',reviewer:'Người phản biện thử nghiệm',
    findings:'Đã đối chiếu điều kiện và kết quả.',missingEvidence:'',verdict:'PASS'},
  pedagogy:{foundation:'Dùng hai nhóm có cùng số phần tử.',standard:'Gộp hai số hạng x.',quick:'',assessment:'Đủ ví dụ đơn giản.'},
  efficiency:{steps:1,calculations:1,transformations:1,memory:'Một định nghĩa',recognition:'Cùng hạng tử',
    risk:'Thấp nếu điều kiện phù hợp',prerequisites:'Phép cộng',notes:'Thời gian chưa đo.'},
  qualityScores:weightsDefault,evidence:[{type:'MATHEMATICALLY_PROVEN',title:'Chứng minh',scope:'Số thực',
    reference:'Phiếu đối chiếu 1',notes:'Đã đối chiếu phép cộng.'}],
};
const holdouts=[
  {id:'v4-hold-a',version:1,recognized:true,applicable:true,variantHandled:true,noFalseMatch:true,answer:'A',explanation:'Đúng điều kiện của phương pháp.'},
  {id:'v4-hold-b',version:1,recognized:true,applicable:false,variantHandled:true,noFalseMatch:true,answer:'B',explanation:'Dùng cách thay thế do sai miền.'},
];
const methodFixture=(id,version=1)=>({id,version,title:'Phương pháp '+id,problemTypeId:'v4-group',relatedQuestionIds:['v4-source'],
  researchRunIds:['v4-run'],verificationStatus:'PROPOSED',archived:false});
const phase=(phase,...path)=>['research',phase,...path];
const seed=async(entries)=>env.withSecurityRulesDisabled(async context=>{
  const db=context.firestore();
  await Promise.all(entries.map(([path,data])=>setDoc(doc(db,...path),data)));
});
async function req(action,fields={},uid='v4-admin') {
  return worker.fetch(new Request('https://worker/api/research/validation',{method:'POST',
    headers:{Origin:'https://gochocnho.id.vn',...(uid?{Authorization:'Bearer '+uid}:{})},
    body:JSON.stringify({action,...fields})}),workerEnv);
}
async function call(action,fields={},status=200,uid='v4-admin') {
  const response=await req(action,fields,uid), body=await response.json();
  assert.equal(response.status,status,body.error);
  return status===200?body.result:body.error;
}
const decision=(record,status,http=200)=>call('decision',{id:record.id,revision:record.revision,status,reason:'Đã đọc hồ sơ kiểm thử.'},http);
const save=(record,values=assessment)=>call('save',{id:record.id,revision:record.revision,assessment:values});
const hold=(record,results=holdouts,http=200)=>call('holdout',{id:record.id,revision:record.revision,results},http);
async function approved(methodId,values=assessment,version=1) {
  let record=await call('create',{methodId,methodVersion:version});
  record=await save(record,values);
  record=await hold(record);
  record=await decision(record,'READY_FOR_APPROVAL');
  return decision(record,'APPROVED');
}
async function seedReport(method,jobId,{overrides={},receiptPatch={},settingsPatch={}}={}) {
  const spec={...settings,candidateExpression:'x+x',referenceExpression:'2*x',testStrategies:['boundary','special','random'],...settingsPatch};
  const pack=await createPackage(jobId,method,spec);
  const payload=JSON.parse(pack.payload);
  const job={id:jobId,methodId:method.id,methodVersion:method.version,methodContentHash:payload.methodContentHash,referenceSolverVersion:'1',
    packageChecksum:pack.sha256,package:pack,sampleCount:spec.sampleCount,minEvaluated:spec.acceptanceCriteria.minEvaluated,
    minPassRate:spec.acceptanceCriteria.minPassRate,variables:spec.variables,testStrategies:spec.testStrategies,randomSeed:spec.randomSeed,
    status:'COMPLETED',outcome:overrides.outcome||'PASSED'};
  const report=await envelope(REPORT,reportFor(job,{coverage:{boundary:4,special:1,random:5},...overrides}));
  const receipt={jobId,methodId:method.id,methodVersion:method.version,methodContentHash:payload.methodContentHash,
    packageChecksum:pack.sha256,checksum:report.sha256,payload:report.payload,outcome:job.outcome,source:'LOCAL',assurance:'UNVERIFIED',...receiptPatch};
  await seed([
    [phase('phase2','methods',method.id),method], [phase('phase3','jobs',jobId),{...job,reportChecksum:report.sha256}],
    [phase('phase3','reports',jobId),receipt], [phase('phase3','reviews',jobId),{jobId,methodId:method.id,
      methodVersion:method.version,status:'WAITING',reportChecksum:report.sha256,assurance:'UNVERIFIED'}],
  ]);
  return report.sha256;
}

before(async()=>{
  env=await initializeTestEnvironment({projectId,firestore:{host,port:Number(port),rules:readFileSync('firestore.rules','utf8')}});
  const questions=await Promise.all(['v4-source','v4-hold-a','v4-hold-b','v4-hold-c'].map(async(id,index)=>[
    phase('phase1','questions',id),{question_id:id,exam_id:'v4-exam',version:1,deleted_at:null,
      research_status:index?'holdout':'research',verification_status:'verified',correct_answer:index===2?'B':'A',
      options:{A:'1',B:'2'},question_text:'Nội dung riêng '+id,content_hash:await sha(id),family_hash:await sha(id+'-family')},
  ]));
  await seed([
    [['users','v4-admin'],{role:'admin'}],[['users','v4-banned'],{role:'admin',status:'banned'}],
    [phase('phase1','exam_sets','v4-exam'),{title:'Nguồn riêng kiểm định',deleted_at:null}],
    [phase('phase2','groups','v4-group'),{title:'Cộng và nhân',archived:false}],
    [phase('phase2','tasks','v4-run'),{sources:[{id:'v4-source',version:1}],
      result:{researcher:{},independent:{},critic:{decision:'experiment'}}}],
    ...questions,
  ]);
  globalThis.fetch=async (url,options={})=>{
    const uri=new URL(url);
    if(uri.hostname==='identitytoolkit.googleapis.com')return Response.json({users:[{localId:JSON.parse(options.body).idToken}]});
    if(uri.hostname==='oauth2.googleapis.com')return Response.json({access_token:'phase4-local-token',expires_in:3600});
    assert.equal(uri.hostname,'firestore.googleapis.com','Worker must not call an AI provider');
    return realFetch('http://'+host+':'+port+uri.pathname,{...options,headers:{...options.headers,Authorization:'Bearer owner'}});
  };
});
after(async()=>{globalThis.fetch=realFetch;await env?.cleanup();});

test('actual Worker and Rules restrict direct access, including browser admins',async()=>{
  await call('overview',{},401,null);
  await call('overview',{},403,'v4-member');
  await call('overview',{},403,'v4-banned');
  const admin=env.authenticatedContext('v4-admin').firestore();
  const path=doc(admin,...phase('phase4','records','forged'));
  await assertFails(setDoc(path,{status:'APPROVED'}));
  await assertFails(getDocFromServer(path));
});

test('attaches immutable Python report; local approval requires reproduction and proof',async()=>{
  const method=methodFixture('v4-python');
  const checksum=await seedReport(method,'v4-py-run');
  assert.ok((await call('overview')).queue.some(row=>row.id==='v4-py-run'));
  let record=await call('create',{jobId:'v4-py-run'});
  assert.equal((await call('create',{jobId:'v4-py-run'})).id,record.id);
  assert.equal((await call('export',{methodId:method.id})).records.length,0);
  record=await save(record,{...assessment,computeMode:'PYTHON',evidence:[]});
  record=await hold(record);
  let detail=await call('detail',{id:record.id});
  assert.equal(detail.report.assurance,'UNVERIFIED');
  assert.equal(detail.gates.mathematics.passed,false);
  assert.equal(detail.gates.experiment.passed,false);
  await decision(record,'READY_FOR_APPROVAL',422);

  const sourceEvidence={type:'HUMAN_REVIEWED',title:'Tái lập gói Python',scope:'Gói đã chạy từ seed',reference:checksum,notes:'Đối chiếu báo cáo và miền.'};
  record=await save(record,{...assessment,computeMode:'PYTHON',formula:'x+1',evidence:[...assessment.evidence,sourceEvidence]});
  await decision(record,'READY_FOR_APPROVAL',422);
  record=await save(record,{...assessment,computeMode:'PYTHON',evidence:[...assessment.evidence,sourceEvidence]});
  detail=await call('detail',{id:record.id});
  assert.ok(Object.values(detail.gates).every(x=>x.passed));
  assert.ok(detail.systemEvidence.some(x=>x.type==='HOLDOUT_EVALUATED'));
  const packet=await call('packet',{id:record.id});
  assert.doesNotMatch(JSON.stringify(packet),/v4-hold-a|v4-hold-b|Nội dung riêng/);
  const samples=await call('sample',{id:record.id});
  assert.ok(samples.find(row=>row.id==='v4-hold-a'));
  assert.ok(samples.every(row=>!('correct_answer' in row)));
  record=await decision(record,'READY_FOR_APPROVAL');
  const results=await Promise.all([req('decision',{...record,status:'APPROVED',reason:'Phiếu 1'}),
    req('decision',{...record,status:'APPROVED',reason:'Phiếu 2'})]);
  assert.deepEqual(results.map(result=>result.status).sort(),[200,409]);
  const exported=await call('export',{methodId:method.id});
  assert.equal(exported.records.length,1);
  assert.equal(exported.records[0].methodVersion,1);
  assert.ok(exported.records[0].provenance.evidenceIds.length>=4);
  assert.doesNotMatch(JSON.stringify(exported),/v4-hold-/);
});

test('rejects altered versions, forged success, or valid counterexample even with high score',async()=>{
  await seedReport(methodFixture('v4-wrong'), 'v4-wrong-job',{receiptPatch:{methodVersion:2}});
  await call('create',{jobId:'v4-wrong-job'},400);
  await seedReport(methodFixture('v4-fake'), 'v4-fake-job',{receiptPatch:{payload:'fake'}});
  await call('create',{jobId:'v4-fake-job'},400);
  await seedReport(methodFixture('v4-fail'), 'v4-fail-job',{overrides:{outcome:'FAILED',
    counts:{generated:10000,unique:10000,valid:10000,outside:0,invalid:0,evaluated:10000,matches:9999,mismatches:1,inconclusive:0,timeouts:0},
    coverage:{boundary:4,special:1,random:9995},passRate:.9999,counterexamples:[{inputs:{x:'0'},strategy:'special',reason:'formula-difference',
      methodVersion:1,referenceSolverVersion:'1',detectedAt:new Date().toISOString(),randomSeed:12,candidateExpression:'x+x',
      referenceExpression:'2*x',applicabilityConditions:'',expected:'0',actual:'1',difference:'1'}]},
    settingsPatch:{sampleCount:10000}});
  await call('create',{jobId:'v4-fail-job'},400);
  let bypass=await call('create',{methodId:'v4-fail',methodVersion:1});
  bypass=await save(bypass);
  bypass=await hold(bypass);
  const detail=await call('detail',{id:bypass.id});
  assert.ok(detail.gates.experiment.issues.some(issue=>issue.includes('Còn phản ví dụ')));
  await decision(bypass,'READY_FOR_APPROVAL',422);
  const method=methodFixture('v4-score');
  await seed([[phase('phase2','methods',method.id),method]]);
  let record=await call('create',{methodId:method.id,methodVersion:1});
  await call('save',{...record,assessment:{...assessment,independent:{verdict:'PASS'}}},400);
  record=await save(record,{...assessment,blockers:['Chưa giải quyết phản ví dụ.']});
  record=await hold(record);
  assert.equal((await call('detail',{id:record.id})).quality.total,100);
  await decision(record,'READY_FOR_APPROVAL',422);
  record=await decision(record,'NEEDS_REVISION');
  assert.ok((await call('returns',{step:2,methodId:method.id})).some(row=>row.id===record.id));
  record=await decision(record,'NEEDS_RETEST');
  assert.ok((await call('returns',{step:3})).some(row=>row.id===record.id));
});

test('manual approval, scoring versions, supersession and dependency revocation are transactional',async()=>{
  const method=methodFixture('v4-prerequisite'), dependent=methodFixture('v4-dependent');
  await seed([[phase('phase2','methods',method.id),method],[phase('phase2','methods',dependent.id),dependent]]);
  const base=await approved(method.id);
  const linked=await approved(dependent.id,{...assessment,dependencies:[base.id]});
  assert.equal((await call('export',{methodId:dependent.id})).records.length,1);
  await call('weights',{version:1,weights:{...weightsDefault,accuracy:29,scope:21}});
  const newMethod=methodFixture(method.id,2);
  await seed([[phase('phase2','methods',method.id,'versions','1'),method],[phase('phase2','methods',method.id),newMethod]]);
  assert.equal((await call('export',{methodId:method.id})).records[0].methodVersion,1);
  const next=await approved(method.id,{...assessment,qualityScores:{...weightsDefault,accuracy:29,scope:21}},2);
  const snapshot=await call('overview');
  assert.equal(snapshot.scores.version,2);
  assert.equal(snapshot.registry.find(row=>row.id===base.id).status,'SUPERSEDED');
  assert.equal(snapshot.registry.find(row=>row.id===linked.id).effectiveStatus,'SUSPENDED');
  assert.equal((await call('export',{methodId:dependent.id})).records.length,0);
  assert.equal((await call('export',{methodId:method.id})).records[0].methodVersion,2);
  assert.ok((await call('returns',{step:2,methodId:dependent.id})).length);
  const renewed=methodFixture(dependent.id,2);
  await seed([[phase('phase2','methods',dependent.id,'versions','1'),dependent],[phase('phase2','methods',dependent.id),renewed]]);
  const restored=await approved(dependent.id,{
    ...assessment,dependencies:[next.id],qualityScores:{...weightsDefault,accuracy:29,scope:21},
  },2);
  assert.equal((await call('export',{methodId:dependent.id})).records[0].methodVersion,2);
  await decision(next,'REVOKED');
  assert.equal((await call('export',{methodId:method.id})).records.length,0);
  assert.equal((await call('export',{methodId:dependent.id})).records.length,0);
  assert.equal((await call('detail',{id:restored.id})).record.status,'SUSPENDED');
});

test('method edit during readiness blocks approval and disclosed Holdout cannot be used again',async()=>{
  const method=methodFixture('v4-stale');
  await seed([[phase('phase2','methods',method.id),method]]);
  let record=await call('create',{methodId:method.id,methodVersion:1});
  record=await save(record,{...assessment,qualityScores:{...weightsDefault,accuracy:null}});
  record=await hold(record);
  assert.equal((await call('detail',{id:record.id})).quality.rank,null);
  record=await decision(record,'READY_FOR_APPROVAL');
  await seed([[phase('phase2','methods',method.id,'versions','1'),method],[phase('phase2','methods',method.id),methodFixture(method.id,2)]]);
  await decision(record,'APPROVED',409);
  await call('reveal',{id:record.id,revision:record.revision,questionId:holdouts[0].id,reason:'Ca dùng để giải thích lỗi.'});
  await hold(record,holdouts,400);
  assert.equal((await call('detail',{id:record.id})).gates.holdout.passed,false);
  assert.equal((await call('export',{methodId:'v4-python'})).records.length,0);
});
