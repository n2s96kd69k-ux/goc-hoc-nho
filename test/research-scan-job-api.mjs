import test from 'node:test';
import assert from 'node:assert/strict';
import {scanJobPaths,scanJobSummary,transactScanJob} from '../worker/scan-jobs.mjs';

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
  Object.assign(work[1],{stage:'questions',extracted:5,sourceVerified:5,solved:4,verified:3,extractionDone:true});
  Object.assign(work[2],{stage:'done',extractionDone:true});
  Object.assign(work[3],{stage:'review',resumeStage:'verify',extractionDone:true});
  Object.assign(work[4],{stage:'failed',resumeStage:'extract'});
  const job = {tasks:work,schemaVersion:2,status:'running',activePage:7,lease:'live',leaseStarted:now-5000,
    leaseExpires:now+10000,activeStage:'answer_verify',activeQuestion:'4',activeProvider:'grok',activeAttempt:2,
    createdAt:now-40000,updatedAt:now,lastError:'bank-ai-incomplete',unknownTokenCalls:2,
    logs:[{page:6,code:'bank-ai-timeout'},{page:8,code:'bank-ai-incomplete'}]};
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
    state.answer_verified_questions,state.unknown_usage_calls],[5,5,4,3,2]);
  assert.equal(scanJobSummary(job,now+10001).active_pages,0);

  Object.assign(work[0],{stage:'done',lastError:'',retryReason:'',due:0});
  const recovered = scanJobSummary(job,now);
  assert.equal(recovered.last_error,'');
  assert.equal(recovered.logs.length,2);
  assert.equal(recovered.next_retry_at,null);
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
  assert.equal((await request('pause')).status,'paused');
  assert.equal((await request('resume')).status,'running');
  assert.equal(records.get(paths.job).lease,'claim');
  assert.equal(records.get(paths.job).nextRun,job.leaseExpires);
});
