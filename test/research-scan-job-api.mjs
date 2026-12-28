import test from 'node:test';
import assert from 'node:assert/strict';
import {scanJobPaths,scanJobSummary,transactScanJob} from '../worker/scan-jobs.mjs';
import {hash} from '../js/research/model.mjs';

const now = 1700000000000;
const asset = value=>value.toString(16).padStart(64,'0');
const owner = 'scan-admin';
const image = {mime:'image/png',size:50,chunks:1};

function scanJobFixture() {
  const records = new Map();
  const reads = [];
  const snapshot = path=>({data:()=>structuredClone(records.get(path))});
  const db = {
    doc:path=>path,
    async runTransaction(fn) {
      const writes = [];
      const result = await fn({
        get:async path=>snapshot(path),
        getAll:async (...paths)=>{
          reads.push(paths);
          return paths.map(snapshot);
        },
        set:(path,value)=>writes.push([path,structuredClone(value)]),
      });
      for (const [path,value] of writes) records.set(path,value);
      return result;
    },
  };
  return {db,records,reads};
}

test('scan job summary classifies each page once and preserves historical errors',()=>{
  const work = Array.from({length:17},(_,index)=>({page:index+6,stage:'extract',uploaded:true,lastServedAt:0}));
  Object.assign(work[0],{attempts:1,retryReason:'bank-ai-timeout',due:now+30000,lastError:'bank-ai-timeout'});
  Object.assign(work[1],{stage:'questions',extracted:5,sourceVerified:5,solved:4,verified:3,classified:2,extractionDone:true});
  Object.assign(work[2],{stage:'done',extractionDone:true});
  Object.assign(work[3],{stage:'review',resumeStage:'verify',extractionDone:true});
  Object.assign(work[4],{stage:'failed',resumeStage:'extract'});
  const job = {tasks:work,schemaVersion:2,status:'running',activePage:7,lease:'live',leaseStarted:now-5000,
    leaseExpires:now+10000,activeStage:'answer_verify',activeQuestion:'4',activeProvider:'grok',activeAttempt:2,
    options:{solve:true,verify:true,classify:true},stageProviders:{answer_verify:{provider:'grok',model:'grok-4.20-0309-non-reasoning'}},
    createdAt:now-40000,updatedAt:now,lastError:'bank-ai-incomplete',unknownTokenCalls:2,
    logs:[{page:6,code:'bank-ai-timeout',at:'2023-11-14T22:13:10.000Z',
      diagnostics:{provider:'teamsoclo',model:'gpt-6.2-sol',httpStatus:504,upstreamErrorParam:'input[0]',
        requestId:'req_good',durationMs:2000,incompleteReason:'timeout',failureScope:'unknown',credential:'secret',
        upstreamBody:'private PDF and credential'}},
    {page:8,code:'bank-ai-incomplete',at:'2023-11-14T22:13:15.000Z'}]};
  const state = scanJobSummary(job,now);
  assert.deepEqual(['pending','active','retry','completed','review','failed'].map(name=>state[name+'_pages']),[12,1,1,1,1,1]);
  assert.equal(state.total_pages,17);
  assert.deepEqual([state.active_page,state.active_stage,state.active_question,state.active_provider,state.active_attempt],
    [7,'answer_verify','4','grok',2]);
  assert.equal(state.active_since,new Date(now-5000).toISOString());
  assert.equal(state.next_retry_at,new Date(now+30000).toISOString());
  assert.equal(state.retry_reason,'bank-ai-timeout');
  assert.equal(state.last_error,'bank-ai-timeout');
  assert.equal(state.logs.length,2);
  assert.equal(state.extracted_pages,3);
  assert.equal(state.extraction_percent,17);
  assert.deepEqual([state.extracted_questions,state.source_verified_questions,state.solved_questions,
    state.answer_verified_questions,state.classified_questions,state.unknown_usage_calls],[5,5,4,3,2,2]);
  assert.deepEqual(state.stage_progress.classify,{completed:2,total:5,percent:40});
  assert.equal(state.stage_progress.verify.percent,99);
  assert.equal(state.percent,5);
  assert.deepEqual(state.stageProviders,job.stageProviders);
  assert.deepEqual(state.logs.map(log=>[log.page,log.current]),[[8,false],[6,true]]);
  assert.deepEqual(state.logs[1].diagnostics,{provider:'teamsoclo',model:'gpt-6.2-sol',httpStatus:504,
    upstreamErrorParam:'input[0]',requestId:'req_good',durationMs:2000,incompleteReason:'timeout',failureScope:'unknown'});
  assert.equal(scanJobSummary(job,now+10001).active_pages,0);

  Object.assign(work[0],{stage:'done',lastError:'',retryReason:'',due:0});
  const recovered = scanJobSummary(job,now);
  assert.equal(recovered.last_error,'');
  assert.equal(recovered.logs.length,2);
  assert.equal(recovered.next_retry_at,null);
  Object.assign(work[3],{lastError:'scan-job-needs-review',retryReason:'scan-job-needs-review'});
  assert.equal(scanJobSummary(job,now).last_error,'');
});

test('new jobs require explicit TeamSoclo cross-check and keep the legacy independent duplicate key',async()=>{
  const {db,records} = scanJobFixture();
  const documentId = asset(199);
  const input = {action:'create',documentId,start:1,end:1,name:'fixture.pdf',title:'Scan'};
  const initial = {retry:true,autoResume:true,solve:true,detailed:false,verify:true,classify:false,difficulty:false,
    provider:'teamsoclo',verifier:'grok',solverProvider:'teamsoclo',solverVerifierProvider:'grok'};
  const legacyId = await hash(JSON.stringify([owner,documentId,null,1,1,initial]));
  records.set(scanJobPaths(db,'').asset(documentId),{mime:'application/pdf',size:500});
  const legacy = await transactScanJob(db,owner,{...input,options:initial},now);
  assert.equal(legacy.id,legacyId);
  assert.equal(legacy.options.verificationMode,'independent');
  assert.equal(legacy.engineVersion,3);
  assert.equal(legacy.schemaVersion,2);
  const explicit = await transactScanJob(db,owner,{...input,options:{...initial,verificationMode:'independent'}},now);
  assert.equal(explicit.id,legacyId);
  const crosscheck = {...initial,verifier:'teamsoclo',solverVerifierProvider:'teamsoclo'};
  await assert.rejects(transactScanJob(db,owner,{...input,options:crosscheck},now),/invalid-request/);
  await assert.rejects(transactScanJob(db,owner,{...input,options:{...initial,solverProvider:'grok'}},now),/invalid-request/);
  const accepted = await transactScanJob(db,owner,{...input,options:{...crosscheck,verificationMode:'teamsoclo_crosscheck'}},now);
  assert.notEqual(accepted.id,legacyId);
  assert.equal(accepted.options.verificationMode,'teamsoclo_crosscheck');
});

test('stage validates and deduplicates assets in a 400-target manifest',async()=>{
  const {db,records,reads} = scanJobFixture();
  const documentId = asset(99999);
  records.set(scanJobPaths(db,'').asset(documentId),{mime:'application/pdf',size:500});
  const request = (action,input)=>transactScanJob(db,owner,{...input,action},now);
  const created = await request('create',{documentId,start:3,end:5,name:'fixture.pdf',title:'Scan',
    options:{provider:'openai',verifier:'grok',solverProvider:'openai',solverVerifierProvider:'grok',
      solve:true,verify:true,classify:true}});
  const {id} = created;
  const paths = scanJobPaths(db,id);
  assert.equal(created.schemaVersion,2);
  const box = {x:0,y:0,w:1,h:0.8};
  const makeBox = index=>({...box,assetId:asset(index)});
  const targets = Array.from({length:400},(_,index)=>({
    ...makeBox(10+index*5),question_number:String(index+1),context:[
      {...makeBox(11+index*5),page:2,kind:'shared'},
      {...makeBox(12+index*5),page:3,kind:'shared'},
      {...makeBox(13+index*5),page:3,kind:'continuation'},
      {...makeBox(14+index*5),page:4,kind:'continuation'},
    ],
  }));
  const regions = Array.from({length:8},(_,index)=>makeBox(index+1));
  for (let index=1;index<=2009;index++) records.set(paths.asset(asset(index)),image);
  const payload = {id,page:3,assetId:regions[0].assetId,preferTargets:true,keyPage:false,targets,regions};
  const absent = {...targets[0].context[0],assetId:asset(99998)};
  await assert.rejects(request('stage',{...payload,targets:[{...targets[0],context:[absent]}]}),/scan-job-input/);
  await assert.rejects(request('stage',{...payload,targets:[{...targets[0],context:[{...absent,page:5,kind:'continuation'}]}]}),
    /invalid-request/);
  await assert.rejects(request('stage',{...payload,targets:[...targets,targets[0]]}),/invalid-request/);
  const before = reads.length;
  const staged = await request('stage',payload);
  assert.deepEqual(staged.missingPages,[4,5]);
  assert.equal(staged.estimated_calls,1605);
  assert.equal(reads.length-before,1);
  assert.equal(reads.at(-1).length,2008);
  assert.deepEqual(records.get(paths.input(3)).targets.at(-1),targets.at(-1));
  assert.equal(records.get(paths.input(3)).preferTargets,true);
  assert.equal(records.get(paths.input(3)).keyPage,false);
  await request('stage',{...payload,assetId:absent.assetId});
  assert.equal(records.get(paths.input(3)).assetId,payload.assetId);
});

test('retry targets missing legacy questions and preserves uploaded results and usage',async()=>{
  const {db,records} = scanJobFixture();
  const id = asset(7);
  const paths = scanJobPaths(db,id);
  const page = {page:6,uploaded:true,stage:'review',extracted:1,resumeStage:'',attempts:0,due:0};
  const done = {page:7,uploaded:true,stage:'done',extracted:2,verified:2,lastServedAt:now-1};
  const manual = {page:8,uploaded:true,stage:'review',extracted:1,lastServedAt:now-1};
  const job = {id,owner,status:'review',schemaVersion:2,start:6,end:8,createdAt:now-3000,updatedAt:now-1000,
    maxCalls:10,maxTokens:100,calls:10,tokens:50,tasks:[page,done,manual],logs:[{page:6,code:'bank-ai-timeout'}]};
  const manifest = {assetId:asset(8),targets:[{question_number:'12'},{question_number:'13'}]};
  const result = {payload:JSON.stringify({questions:[{question_number:'12'}]})};
  records.set(paths.job,job);
  records.set(paths.input(6),manifest);
  records.set(paths.result(6),result);
  const request = (action,input)=>transactScanJob(db,owner,{...input,action,id},now);
  assert.equal((await request('get')).can_retry,true);
  assert.equal((await request('get')).retry_requires_budget,true);
  await assert.rejects(request('retry'),/scan-job-budget/);
  assert.deepEqual(records.get(paths.job),job);
  const summary = await request('retry',{maxCalls:12});
  assert.equal(summary.status,'queued');
  assert.deepEqual([summary.completed_pages,summary.review_pages,summary.retry_pages],[1,1,1]);
  assert.equal(summary.can_retry,false);
  const updated = records.get(paths.job);
  assert.deepEqual(updated.tasks[0].targetLabels,['13']);
  assert.equal(updated.tasks[0].repairRequested,true);
  assert.equal(updated.tasks[0].stage,'extract');
  assert.deepEqual(updated.tasks.slice(1),[done,manual]);
  assert.deepEqual([updated.calls,updated.tokens,updated.maxCalls,updated.maxTokens],[10,50,12,100]);
  assert.equal(updated.nextRun,now);
  assert.deepEqual(records.get(paths.input(6)),manifest);
  assert.deepEqual(records.get(paths.result(6)),result);
  assert.deepEqual(updated.logs,job.logs);
});

test('pausing and resuming a live job preserves its lease',async()=>{
  const {db,records} = scanJobFixture();
  const id = asset(9);
  const paths = scanJobPaths(db,id);
  const job = {id,owner,status:'running',schemaVersion:2,start:1,end:1,createdAt:now-3000,updatedAt:now-1000,
    calls:1,tokens:0,maxCalls:20,maxTokens:100,lease:'claim',leaseStarted:now-3000,leaseExpires:now+10000,
    nextRun:now+10000,activePage:1,tasks:[{page:1,uploaded:true,stage:'extract',due:0}]};
  records.set(paths.job,job);
  const request = action=>transactScanJob(db,owner,{action,id},now);
  const paused = await request('pause');
  assert.equal(paused.status,'paused');
  assert.equal(paused.pause_reason,'scan-job-paused');
  assert.equal((await request('resume')).status,'running');
  assert.equal(records.get(paths.job).lease,'claim');
  assert.equal(records.get(paths.job).nextRun,job.leaseExpires);
  assert.equal(records.get(paths.job).pauseReason,'');
});

test('a question waiting on source is pending and exposes no retry error',()=>{
  const task = {page:2,uploaded:true,stage:'questions',nextQuestionStage:'waiting_source',due:now+15000,
    extractionDone:true,extracted:1,sourceVerified:1,solved:0};
  const job = {status:'queued',createdAt:now,updatedAt:now,options:{solve:true},tasks:[task]};
  const state = scanJobSummary(job,now);
  assert.equal(state.pending_pages,1);
  assert.equal(state.retry_pages,0);
  assert.equal(state.current_stage,'waiting_source');
  assert.equal(state.next_retry_at,null);
  assert.equal(state.percent,0);
});

test('confirmed migration repairs old source and answer checks on the original job',async()=>{
  const {db,records} = scanJobFixture();
  const id = asset(10), paths = scanJobPaths(db,id);
  const tasks = [
    {page:1,uploaded:true,stage:'failed',extracted:2,sourceVerified:1,solved:1,resumeStage:'verify',attempts:2,lastError:'bank-ai-key'},
    {page:2,uploaded:true,stage:'review',extracted:2,sourceVerified:2,solved:2,verified:1,resumeStage:'retry-questions'},
    {page:3,uploaded:true,stage:'done',extracted:1,sourceVerified:1,solved:1,verified:1},
    {page:4,uploaded:true,stage:'review',extracted:1,sourceVerified:1,solved:0,verified:0,resumeStage:'retry-questions'},
    {page:5,uploaded:true,stage:'failed',resumeStage:'extract',extracted:1,coverageIssue:true},
  ];
  const job = {id,owner,documentId:asset(100),status:'paused',start:1,end:5,createdAt:now-9000,updatedAt:now-4000,
    options:{provider:'openai',verifier:'claude',solverProvider:'grok',solverVerifierProvider:'claude',
      solve:true,verify:true,classify:true,difficulty:true,retry:false,autoResume:false},
    calls:12,tokens:20000,unknownTokenCalls:2,unknownTokenReserve:10000,maxCalls:25,maxTokens:100000,retryCount:2,
    logs:[{page:1,code:'bank-ai-key'}],tasks,lastError:'bank-ai-key',pauseReason:'scan-job-upstream-config',dailyRetryAt:now+60000};
  const preserved = new Map([
    [paths.input(1),{assetId:asset(101),regions:[{assetId:asset(102)}]}],
    [paths.checkpoint(1),{scopes:{'target:0':{status:'done'},'target:1':{status:'done'}},
      verification:{'verify:0':{status:'done'},'verify:1':{status:'failed'}}}],
    [paths.extracted(1),{payload:'draft payload'}],
    [paths.result(1),{payload:'partial checked payload'}],
    [paths.result(3),{payload:'completed payload'}],
    [paths.identity('identity'),{page:3}],
    [paths.solved('solved-cache'),{result:{status:'solved',answer:'4'}}],
  ]);
  for (const [path,data] of preserved) records.set(path,data);
  records.set(paths.job,job);
  const request = {action:'reconfigureVerification',id,confirmation:true,verificationMode:'teamsoclo_crosscheck'};
  let credentialsChecked = 0;
  const configured = {checkTeamSoclo:()=>{credentialsChecked++; return true;}};
  await assert.rejects(transactScanJob(db,owner,{...request,confirmation:false},now,configured),/invalid-request/);
  await assert.rejects(transactScanJob(db,'other-admin',request,now,configured),/scan-job-not-found/);
  records.set(paths.job,{...job,lease:'live',leaseExpires:now+1000});
  await assert.rejects(transactScanJob(db,owner,request,now,configured),/scan-job-state/);
  assert.equal(credentialsChecked,0);
  records.set(paths.job,job);
  await assert.rejects(transactScanJob(db,owner,request,now),/configuration-error/);
  const summary = await transactScanJob(db,owner,request,now,configured);
  const migrated = records.get(paths.job);
  assert.deepEqual([summary.id,summary.documentId,summary.schemaVersion,summary.status,summary.engineVersion],
    [id,job.documentId,1,'queued',3]);
  assert.equal(summary.can_reconfigure_verification,false);
  assert.equal(summary.next_retry_at,new Date(job.dailyRetryAt).toISOString());
  assert.equal(migrated.nextRun,job.dailyRetryAt);
  assert.equal(migrated.pauseReason,'');
  assert.deepEqual(migrated.options,{...job.options,verificationMode:'teamsoclo_crosscheck',
    verifier:'teamsoclo',solverProvider:'teamsoclo',solverVerifierProvider:'teamsoclo'});
  assert.deepEqual(migrated.tasks.slice(2),tasks.slice(2));
  assert.deepEqual(migrated.tasks.slice(0,2).map(task=>[task.stage,task.repairRequested,task.verifyIndividual,task.verificationRepair]),
    [['verify',true,true,true],['retry-questions',true,undefined,true]]);
  for (const key of ['calls','tokens','unknownTokenCalls','unknownTokenReserve','maxCalls','maxTokens','retryCount']) {
    assert.deepEqual(migrated[key],job[key]);
  }
  assert.deepEqual(migrated.logs.slice(0,job.logs.length),job.logs);
  for (const [path,data] of preserved) assert.deepEqual(records.get(path),data);
  const change = summary.logs[0];
  assert.equal(change.event,'configuration_change');
  assert.equal(change.from.verifier,'claude');
  assert.equal(change.to.verifier,'teamsoclo');
  await transactScanJob(db,owner,request,now+500,configured);
  assert.equal(credentialsChecked,1);
  assert.deepEqual(records.get(paths.job),migrated);
});

test('result includes extracted questions while a page is still being verified',async()=>{
  const {db,records} = scanJobFixture();
  const id = asset(11), paths = scanJobPaths(db,id);
  const first = {source_page:1,question_number:'1',question_latex:'\\sqrt{2}',verification:{status:'verified'}};
  const second = {source_page:1,question_number:'2',question_text:'Tính tích phân.',extraction_status:'extracted'};
  const group = {source_page:1,from:2,to:3,content_blocks:[{type:'text',text:'Dữ kiện chung'}]};
  const key = {question_number:'1',answer:'B',region:{page:1}};
  records.set(paths.job,{id,owner,start:1,end:1,tasks:[{page:1,uploaded:true,stage:'verify'}]});
  records.set(paths.input(1),{assetId:asset(120)});
  const reviewed = {payload:JSON.stringify({questions:[first],groups:[],answer_key:[key],verification_provider:'teamsoclo'})};
  records.set(paths.result(1),reviewed);
  records.set(paths.extracted(1),{payload:JSON.stringify({questions:[{...first,question_number:' 1 ',question_latex:'other'},second],
    groups:[group],answer_key:[key,{...key,question_number:'2'}]})});
  const result = await transactScanJob(db,owner,{action:'result',id,page:1},now);
  assert.deepEqual(result.questions,[first,{...second,verification:{status:'needs_review',issues:[]}}]);
  assert.deepEqual(result.groups,[{...group,verification:{status:'needs_review',issues:[]}}]);
  assert.deepEqual(result.answer_key,[key]);
  assert.equal(result.sourceAssetId,asset(120));
  assert.equal(result.pageStatus,'verify');
  assert.deepEqual(records.get(paths.result(1)),reviewed);
});
