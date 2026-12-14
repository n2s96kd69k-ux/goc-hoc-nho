import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {initializeTestEnvironment,assertFails} from '@firebase/rules-unit-testing';
import * as sdk from 'firebase/firestore';
import {createStore,makeAsset} from '../js/research/store-core.mjs';
import {firestore} from '../worker/transport.mjs';
import {transactScanJob,scanJobPaths} from '../worker/scan-jobs.mjs';
import {runNextScanJob} from '../worker/scan-runner.mjs';

function documentFixture(pages) {
  const body = ['<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages} /Kids [${Array.from({length:pages},(_,i)=>`${i+3} 0 R`).join(' ')}] >>`,
    ...Array.from({length:pages},()=> '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 400] >>')];
  let pdf = '%PDF-1.4\n';
  const offsets = body.map((object,index)=>{
    const offset = pdf.length;
    pdf += `${index+1} 0 obj\n${object}\nendobj\n`;
    return String(offset).padStart(10,'0');
  });
  return Buffer.from(pdf+`xref\n0 ${body.length+1}\n0000000000 65535 f \n`+offsets.map(offset=>`${offset} 00000 n \n`).join('')+
    `trailer\n<< /Root 1 0 R /Size ${body.length+1} >>\nstartxref\n${pdf.length}\n%%EOF\n`);
}

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=','base64');
const retryError = (message,status,retryAfterMs=0)=>Object.assign(Error(message),{status,retryAfterMs,usage:{calls:1,tokens:0}});
const usage = {calls:1,tokens:37};
const math = String.raw`\int_{0}^{1}\frac{x^2}{\sqrt{1+x^4}}\,dx`;
const rowFor = source_page=>({source_page,question_number:String(source_page),question_type:'fill',
  question_text:'Tính tích phân',question_latex:math,options:{},option_blocks:{},
  source_bbox:[{page:source_page,x:0.1,y:0.1,w:0.9,h:0.5}],
  content_blocks:[{type:'math',latex:math}],extraction_status:'extracted',extraction_confidence:0.99,warnings:[]});

test('22-page durable scan survives leases, 504, region and target retry, quota and Grok failures', async t=>{
  const projectId = 'demo-goc-hoc-nho';
  const env = await initializeTestEnvironment({projectId,firestore:{rules:await readFile('firestore.rules','utf8')}});
  const previousFetch = globalThis.fetch;
  t.after(async ()=>{globalThis.fetch=previousFetch;await env.cleanup();});
  await env.withSecurityRulesDisabled(ctx=>sdk.setDoc(sdk.doc(ctx.firestore(),'users','scan-owner'),{role:'admin'}));
  const {privateKey} = generateKeyPairSync('rsa',{modulusLength:2048});
  const workerEnv = {FIREBASE_PROJECT_ID:projectId,FIREBASE_SERVICE_ACCOUNT:JSON.stringify({project_id:projectId,
    client_email:'scan-engine@fixture.test',private_key:privateKey.export({type:'pkcs8',format:'pem'})})};
  globalThis.fetch = (url,params={})=>{
    const address = new URL(url);
    if (address.hostname==='oauth2.googleapis.com') return Promise.resolve(Response.json({access_token:'test',expires_in:3600}));
    if (address.hostname==='firestore.googleapis.com') return previousFetch('http://'+process.env.FIRESTORE_EMULATOR_HOST+address.pathname,
      {...params,headers:{...params.headers,Authorization:'Bearer owner'}});
    return previousFetch(url,params);
  };
  const db = firestore(workerEnv), uid = 'scan-owner';
  const browserDb = env.authenticatedContext(uid).firestore();
  const store = createStore(sdk,browserDb,()=>uid);
  const pdf = await makeAsset('thu-nghiem-22-trang.pdf','application/pdf',documentFixture(22));
  const image = await makeAsset('trang.png','image/png',png);
  await store.saveScanAsset(pdf);
  await store.saveScanAsset(image);
  let now = 1700000000000;
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const spec = {name:pdf.name,title:'Đề 22 trang',documentId:pdf.id,start:1,end:22,
    options:{provider:'teamsoclo',verifier:'grok',solve:true,verify:true,classify:true,detailed:true,difficulty:true,
      solverProvider:'teamsoclo',solverVerifierProvider:'grok'}};
  const job = await control('create',spec), id=job.id, paths=scanJobPaths(db,id);
  assert.equal((await control('create',spec)).id,id);
  await assert.rejects(control('start',{id}),/scan-job-input/);
  await assert.rejects(transactScanJob(db,'another-user',{action:'get',id},now),/scan-job-not-found/);
  await assertFails(sdk.getDocFromServer(sdk.doc(browserDb,'research','phase1','scanJobs',id)));
  for (let page=1;page<=22;page++) await control('stage',{id,page,assetId:image.id,
    regions:[{x:0,y:0,w:1,h:0.6,assetId:image.id},{x:0,y:0.4,w:1,h:0.6,assetId:image.id}],
    targets:[{x:0.1,y:0.1,w:0.9,h:0.5,question_number:String(page),assetId:image.id}]});
  await control('start',{id});
  let page6 = false, grokOverload = false, quotaHit = false, solveTimeout = false, individual = false;
  const calls = [];
  const providers = {
    vision(_env,{stage,pages,through,extraction,scope,target}) {
      calls.push([stage,pages.map(page=>page.number),scope?.region?.y,target?.question_number,now]);
      const covered = pages.filter(page=>page.number<=through).map(page=>page.number);
      if (stage==='extract') {
        if (covered.includes(6) && !page6) { page6=true; throw retryError('bank-ai-timeout',504); }
        if (covered.includes(11) && (!scope || (scope.region.y===0 && !target))) throw retryError('bank-ai-timeout',504);
        if (target?.question_number==='11') individual=true;
        return {result:{questions:covered.map(rowFor),groups:[],answer_key:[],warnings:[]},usage};
      }
      if (through===7 && !quotaHit) { quotaHit=true; throw retryError('bank-ai-quota',429,45000); }
      return {result:{...extraction,verification_provider:'grok',questions:extraction.questions.map(row=>
        ({...row,verification:{status:'verified',issues:[]}}))},usage};
    },
    solve(_env,{stage,row}) {
      calls.push([stage,[row.source_page],undefined,undefined,now]);
      if (row.source_page===9 && stage==='solve' && !solveTimeout) { solveTimeout=true; throw retryError('bank-ai-timeout',504); }
      if (row.source_page===8 && stage==='answer_verify' && !grokOverload) {
        grokOverload=true;
        throw retryError('bank-ai-provider',503,60000);
      }
      return {result:stage==='classify' ? {status:'classified',subject:'Toán học',difficulty:'hard'} :
        {status:'solved',provider:stage==='solve'?'teamsoclo':'grok',answer:'1',explanation:math},usage};
    },
    compare:(left,right)=>left===right,
  };
  const run = ()=>runNextScanJob(db,workerEnv,{clock:()=>now,random:()=>0.5,providers});
  assert.equal(await run(),true);
  const first = await control('result',{id,page:1});
  assert.equal(first.questions[0]?.question_latex,math,JSON.stringify({first,state:await control('get',{id}),calls}));
  // Emulate a fresh worker taking over a claim whose process stopped after a checkpoint.
  await db.runTransaction(async tx=>{
    const record = (await tx.get(paths.job)).data();
    tx.set(paths.job,{...record,lease:'dead-worker',activePage:3,nextRun:now,status:'running'});
    tx.set(paths.lease,{id,token:'dead-worker',expires:now-1});
  });
  assert.equal(await run(),true);
  await control('pause',{id});
  assert.equal(await run(),false);
  await control('resume',{id});
  let state;
  for (let index=0; index<260; index++) {
    if (!await run()) now+=120000;
    state = await control('get',{id});
    if (['completed','review','paused'].includes(state.status)) break;
  }
  assert.equal(state.status,'review');
  assert.equal(state.total_pages,22);
  assert.equal(state.completed_pages,21);
  assert.equal(state.failed_pages,1);
  assert.equal(state.extracted_questions,22);
  assert.equal(state.solved_questions,22);
  assert.equal(state.verified_questions,22);
  assert.ok(state.percent<100 && state.retry_count>4);
  assert.ok(page6 && grokOverload && quotaHit && solveTimeout && individual);
  assert.equal(calls.filter(([stage,pages])=>stage==='extract' && pages[0]===1).length,1);
  assert.equal(calls.filter(([stage,pages])=>stage==='solve' && pages[0]===8).length,1);
  assert.equal(calls.filter(([stage,pages])=>stage==='verify' && pages[0]===9).length,1);
  const page11 = await control('result',{id,page:11});
  assert.equal(page11.sourceAssetId,image.id);
  assert.ok(page11.warnings.some(text=>text.includes('đối chiếu')));
  assert.equal(page11.questions[0].solver.difficulty,'hard');
  assert.equal((await control('result',{id,page:22})).questions[0].question_latex,math);

  // Staged bank imports use the same document-based keys after the first batch was saved.
  const scanPayload = {exam_sets:[{id:'draft',title:spec.title,attachments:[pdf.id]}],questions:[{
    exam_id:'draft',question_text:'Tính tích phân',question_number:'1',source_page:1,_scanQuestionId:'1/1',
  }]};
  const prepared = await store.prepareImport(scanPayload,null,false,[],{scanJobId:id});
  await store.commitImport(prepared);
  const replay = await store.prepareImport(scanPayload,null,false,[],{scanJobId:id});
  assert.equal(replay.examId,prepared.examId);
  assert.equal(replay.rows.length,0);
  assert.equal(replay.exams.length,0);

  const budget = await control('create',{...spec,start:1,end:1,maxCalls:1,options:{provider:'teamsoclo',verifier:'grok'}});
  await control('stage',{id:budget.id,page:1,assetId:image.id});
  await control('start',{id:budget.id});
  assert.equal(await run(),true);
  assert.equal(await run(),false);
  assert.equal((await control('get',{id:budget.id})).last_error,'scan-job-budget');
  await assert.rejects(control('resume',{id:budget.id}),/scan-job-budget/);
  await control('resume',{id:budget.id,maxCalls:3});
  assert.equal(await run(),true);
  assert.equal(await run(),true);
  assert.equal((await control('get',{id:budget.id})).status,'completed');
});
