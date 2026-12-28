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

async function scanFixture(t,{restoreAiConfig=false}={}) {
  const projectId = 'demo-goc-hoc-nho';
  const env = await initializeTestEnvironment({projectId,firestore:{rules:await readFile('firestore.rules','utf8')}});
  const previousFetch = globalThis.fetch;
  let initialConfig;
  if (restoreAiConfig) await env.withSecurityRulesDisabled(async ctx=>{
    initialConfig = (await sdk.getDoc(sdk.doc(ctx.firestore(),'vactAi','config'))).data();
  });
  t.after(async ()=>{
    globalThis.fetch = previousFetch;
    try {
      if (restoreAiConfig) await env.withSecurityRulesDisabled(async ctx=>{
        const config = sdk.doc(ctx.firestore(),'vactAi','config');
        if (initialConfig) await sdk.setDoc(config,initialConfig);
        else await sdk.deleteDoc(config);
      });
    } finally { await env.cleanup(); }
  });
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
  return {db,workerEnv,uid,browserDb,store,pdf,image};
}

test('22-page durable scan survives leases, 504, region and target retry, quota and Grok failures', async t=>{
  const {db,workerEnv,uid,browserDb,store,pdf,image} = await scanFixture(t);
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
        if (covered.includes(11) && (!scope?.region || !target)) throw retryError('bank-ai-timeout',504);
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
  assert.equal(state.review_pages,1);
  assert.equal(state.failed_pages,0);
  assert.equal(state.extracted_questions,22);
  assert.equal(state.solved_questions,22);
  assert.equal(state.verified_questions,22);
  assert.ok(state.percent<100 && state.retry_count>4);
  assert.ok(page6 && grokOverload && quotaHit && solveTimeout && individual);
  assert.ok(calls.findIndex(([stage,pages])=>stage==='extract' && pages[0]===7)<
    calls.findLastIndex(([stage,pages])=>stage==='extract' && pages[0]===6));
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

  now += 24*3600000;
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


test('v1 job resumes question-first with safe retries, disjoint counts, and source/answer checkpoints', async t=>{
  const {db,workerEnv,uid,pdf,image} = await scanFixture(t);
  let now = 1700000000000;
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const {id} = await control('create',{name:pdf.name,title:'Trang 6–22',documentId:pdf.id,start:6,end:22,
    options:{provider:'teamsoclo',verifier:'grok'},maxCalls:200});
  const paths = scanJobPaths(db,id);
  for (let page=6;page<=22;page++) {
    const target = {x:0.1,y:0.12,w:0.8,h:0.5,question_number:String(page),assetId:image.id};
    const regions = page===6 ? [{x:0,y:0,w:0.65,h:0.7,assetId:image.id},{x:0.35,y:0,w:0.65,h:0.7,assetId:image.id}] : [];
    await control('stage',{id,page,assetId:image.id,preferTargets:page<=8,targets:page<=8 ? [
      {...target,...(page===8 && {context:[{assetId:image.id,page:7,x:0,y:0.7,w:1,h:0.3,kind:'shared'}]})},
    ] : [],regions});
  }
  await control('start',{id});
  await db.runTransaction(async tx=>{
    const data = (await tx.get(paths.job)).data();
    delete data.schemaVersion;
    for (const task of data.tasks) {
      delete task.lastAttemptAt;
      delete task.lastServedAt;
      delete task.priority;
    }
    data.calls=5;
    data.tokens=6394;
    tx.set(paths.job,data);
  });
  const events = [];
  let repair = false;
  const group = {from:8,to:8,source_page:8,text:'Dữ kiện chung',content_blocks:[{type:'math',latex:math}],
    source_bbox:[{page:8,x:0,y:0.1,w:0.9,h:0.15}],warnings:[]};
  const official = {question_number:'8',answer:'A',region:{page:9,x:0.1,y:0.2,w:0.3,h:0.2}};
  const verified = row=>({...row,verification:{status:'verified',issues:[]}});
  const providers = {
    async vision(_env,{stage,pages,contextPages,through,extraction,scope,target}) {
      events.push({stage,page:through,mode:scope.mode,target:target?.question_number,images:pages.length,context:contextPages?.length || 0,
        output:scope.outputTokens || 0,regionX:scope.region?.x});
      if (events.length===1) {
        const active = await control('get',{id});
        assert.equal(active.active_pages,1);
        assert.equal(active.pending_pages,16);
        assert.equal(active.active_page,6);
        assert.equal(active.active_question,'6');
        assert.equal(active.active_provider,'teamsoclo');
      }
      if (stage==='extract' && through===6 && target && !scope.outputTokens) {
        throw Object.assign(retryError('bank-ai-output-limit',502),{incompleteReason:'max_output_tokens',
          diagnostics:{incompleteReason:'max_output_tokens',maxOutputTokens:3000}});
      }
      if (stage==='extract' && through===6 && target) {
        throw Object.assign(retryError('bank-ai-truncated',502),{usage:{calls:1,tokens:0,unknownTokenCalls:1}});
      }
      if (stage==='extract' && through===6 && scope.region.x===0 && !repair) throw retryError('bank-ai-upstream-timeout',504);
      if (stage==='verify' && through===9 && scope.mode==='page') throw retryError('bank-ai-output-limit',502);
      if (stage==='verify') return {result:{...extraction,questions:extraction.questions.map(verified),verification_provider:'grok'},usage};
      return {result:{questions:[rowFor(through)],groups:through===8 ? [group] : [],answer_key:through===9 ? [official] : [],warnings:[]},usage};
    },
    solve:assert.fail,compare:(a,b)=>a===b,
  };
  const run = ()=>runNextScanJob(db,workerEnv,{clock:()=>now,random:()=>0.5,providers});
  assert.equal(await run(),true);
  assert.equal((await control('result',{id,page:6})).questions.length,0);
  // Page 7 can now run even though page 6 is eligible again.
  now+=30000;
  assert.equal(await run(),true);
  assert.equal(events[1].page,7);
  assert.equal(events[1].images,1);
  assert.equal(events[1].context,0);
  let state;
  for (let i=0;i<160;i++) {
    if (!await run()) now+=60000;
    state = await control('get',{id});
    if (['review','completed','paused'].includes(state.status)) break;
  }
  assert.equal(state.id,id);
  assert.equal(state.documentId,pdf.id);
  assert.equal(state.status,'review',JSON.stringify(state));
  assert.equal(state.extracted_questions,17);
  assert.equal(state.source_verified_questions,17);
  assert.equal(state.review_pages,1);
  assert.equal(state.extraction_percent,94);
  assert.ok(state.percent<100);
  assert.equal(state.unknown_usage_calls,1);
  assert.ok(state.calls>5 && state.tokens>6394);
  assert.ok(events.some(event=>event.page===6 && event.target==='6' && event.output>3000));
  assert.ok(events.some(event=>event.page===8 && event.target==='8' && event.images===1 && event.context===1));
  assert.ok(events.some(event=>event.page===9 && event.stage==='verify' && event.mode==='individual'));
  const page6 = await control('result',{id,page:6});
  assert.equal(page6.questions.length,1);
  assert.equal(page6.questions[0].question_latex,math);
  assert.equal((await control('result',{id,page:8})).groups[0].text,group.text);
  assert.deepEqual((await control('result',{id,page:9})).answer_key,[official]);
  const raw = await db.runTransaction(tx=>tx.get(paths.job));
  assert.equal(raw.data().schemaVersion,2);
  assert.ok(raw.data().logs.some(log=>log.diagnostics?.incompleteReason==='max_output_tokens'));
  const successfulRegionCalls = events.filter(event=>event.page===6 && event.regionX===0.35).length;
  repair = true;
  await control('retry',{id});
  for (let i=0;i<12;i++) {
    if (!await run()) now+=60000;
    state = await control('get',{id});
    if (state.status==='completed') break;
  }
  assert.equal(state.status,'completed',JSON.stringify(state));
  assert.equal(state.last_error,'');
  assert.equal(events.filter(event=>event.page===6 && event.regionX===0.35).length,successfulRegionCalls);
  assert.deepEqual((await control('result',{id,page:9})).answer_key,[official]);
});


test('expired lease cannot settle over a newer worker, and verified corrections replace equal-size drafts', async t=>{
  const {db,workerEnv,uid,pdf,image} = await scanFixture(t);
  let now = 1700000000000;
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const {id} = await control('create',{name:pdf.name,title:'Checkpoint',documentId:pdf.id,start:2,end:2,
    options:{provider:'teamsoclo',verifier:'grok'}});
  const paths = scanJobPaths(db,id);
  await control('stage',{id,page:2,assetId:image.id});
  await control('start',{id});
  const value = rowFor(2);
  const payload = row=>({questions:[row],groups:[],answer_key:[],warnings:[]});
  let promote, received;
  const wait = new Promise(resolve=>{promote=resolve;});
  const claimed = new Promise(resolve=>{received=resolve;});
  const run = vision=>runNextScanJob(db,workerEnv,{clock:()=>now,random:()=>0.5,
    providers:{vision,solve:assert.fail,compare:assert.fail}});
  const stale = run(async()=>{
    received();
    await wait;
    return {result:payload({...value,question_text:'Kết quả worker cũ'}),usage};
  });
  await Promise.race([claimed,stale.then(()=>assert.fail('The first worker should hold the claim'))]);
  now+=241000;
  try {
    assert.equal(await run(async()=>({result:payload(value),usage})),true);
  } finally { promote(); }
  await stale;
  assert.equal((await control('result',{id,page:2})).questions[0].question_text,value.question_text);
  const old = {...value,question_latex:'x+1',content_blocks:[{type:'math',latex:'x+1'}],
    verification:{status:'needs_review',issues:[{message:'Sai dấu'}]},solver:{answer:'cũ',status:'verified'},scan_steps:{solve:'done'}};
  await db.runTransaction(async tx=>{
    tx.set(paths.result(2),{payload:JSON.stringify({...payload(old),warnings:['Cảnh báo đã sửa']})});
    tx.set(paths.checkpoint(2),{verification:{'verify:0':{status:'done',warnings:['Cảnh báo đã sửa']}}});
  });
  const migrated = await transactScanJob(db,uid,{action:'reconfigureVerification',id,confirmation:true,
    verificationMode:'teamsoclo_crosscheck'},now,{checkTeamSoclo:()=>true});
  assert.equal(migrated.id,id);
  let verifiedAgain = false;
  await run(async(_env,{stage,options,extraction})=>{
    assert.equal(stage,'verify');
    assert.equal(options.verifier,'teamsoclo');
    verifiedAgain = true;
    return {result:{...extraction,verification_provider:'teamsoclo',questions:extraction.questions.map(
      row=>({...row,verification:{status:'verified',issues:[]}}))},usage};
  });
  assert.equal(verifiedAgain,true);
  await run(assert.fail);
  await run(assert.fail);
  const final = await control('result',{id,page:2});
  assert.equal(final.questions[0].question_latex,math);
  assert.equal(final.questions[0].verification.status,'verified');
  assert.equal(final.questions[0].solver,undefined);
  assert.equal(final.warnings.length,0);
  const summary = await control('get',{id});
  assert.equal(summary.status,'completed');
  assert.equal(summary.unknown_usage_calls,1);
});

test('daily quota defers all paid pages until the next Vietnam day without losing drafts', async t=>{
  const {db,workerEnv,uid,pdf,image} = await scanFixture(t);
  let now = Date.parse('2026-12-01T23:55:00+07:00');
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const {id} = await control('create',{name:pdf.name,title:'Hạn mức theo ngày',documentId:pdf.id,start:3,end:4,
    options:{provider:'teamsoclo',verifier:'grok',autoResume:true}});
  for (const page of [3,4]) await control('stage',{id,page,assetId:image.id});
  await control('start',{id});
  const until = Date.parse('2026-12-02T00:00:00+07:00');
  const pages = [];
  const providers = {vision(_env,{through}) {
    pages.push(through);
    if (through===4 && now<until) throw Object.assign(Error('bank-ai-limit'),{status:429,
      retryAfterMs:until-now,usage:{calls:0,tokens:0},diagnostics:{dailyCalls:100,dailyLimit:100}});
    return {result:{questions:[rowFor(through)],groups:[],answer_key:[],warnings:[]},usage};
  },solve:assert.fail,compare:assert.fail};
  const run = ()=>runNextScanJob(db,workerEnv,{clock:()=>now,random:()=>0.5,providers});
  await run();
  await run();
  const waiting = await control('get',{id});
  assert.equal(waiting.calls,1);
  assert.equal(waiting.retry_reason,'bank-ai-limit');
  assert.equal(waiting.next_retry_at,new Date(until).toISOString());
  assert.equal(waiting.daily_call_limit,100);
  assert.equal((await control('result',{id,page:3})).questions.length,1);
  assert.equal(await run(),false);
  now=until;
  assert.equal(await run(),true);
  assert.deepEqual(pages,[3,4,4]);
  assert.equal((await control('get',{id})).extracted_questions,2);
});

test('saved TeamSoclo key drives the actual durable adapters and disputed answers require review',async t=>{
  const {db,workerEnv,uid,pdf,image,store} = await scanFixture(t,{restoreAiConfig:true});
  const model = 'gpt-6.2-sol', secret = 'fixture-only-key';
  const keyBytes = new Uint8Array(32).fill(9);
  const iv = new Uint8Array(12).fill(7);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw',keyBytes,'AES-GCM',false,['encrypt']);
  const ciphertext = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('vact-ai:teamsoclo')},
    key,encoder.encode(JSON.stringify([secret,model])));
  workerEnv.VACT_AI_CONFIG_KEY = Buffer.from(keyBytes).toString('base64');
  await db.runTransaction(async tx=>tx.set(db.doc('vactAi/config'),{
    scanProvider:'teamsoclo',tutorProvider:null,phase2Provider:null,
    keys:{teamsoclo:{source:'secret',iv:Buffer.from(iv).toString('base64'),ciphertext:Buffer.from(ciphertext).toString('base64')}},
  }));
  let now = Date.parse('2026-12-02T08:00:00+07:00');
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const {id} = await control('create',{name:pdf.name,title:'Đề TeamSoclo',documentId:pdf.id,start:18,end:19,
    options:{provider:'teamsoclo',verifier:'teamsoclo',solverProvider:'teamsoclo',solverVerifierProvider:'teamsoclo',
      verificationMode:'teamsoclo_crosscheck',verify:true,solve:true,classify:true,detailed:true}});
  for (const page of [18,19]) await control('stage',{id,page,assetId:image.id});
  await control('start',{id});

  const stages = [];
  const otherFetch = globalThis.fetch;
  const nextPage = {extract:18,verify:18};
  globalThis.fetch = async (url,init)=>{
    const address = new URL(url);
    if (['oauth2.googleapis.com','firestore.googleapis.com'].includes(address.hostname)) return otherFetch(url,init);
    assert.equal(String(url),'https://gpt.teamsoclo.site/v1/responses');
    assert.equal(init.headers.Authorization,'Bearer '+secret);
    const body = JSON.parse(init.body);
    assert.deepEqual(Object.keys(body).sort(),['input','instructions','max_output_tokens','model','store']);
    assert.equal(body.model,model);
    assert.equal(body.store,false);
    const content = typeof body.input==='string' ? [] : body.input[0].content;
    const inputText = typeof body.input==='string' ? body.input : content[0].text;
    const answerCheck = body.instructions.includes('Tự giải lại');
    const classify = body.instructions.includes('Phân loại câu hỏi');
    const sourceCheck = body.instructions.includes('mỗi index');
    const solverPacket = !sourceCheck && inputText.startsWith('{') ? JSON.parse(inputText) : null;
    let result;
    if (solverPacket) {
      const page = Number(solverPacket.question_number);
      const stage = answerCheck ? 'answer_verify' : classify ? 'classify' : 'solve';
      stages.push([stage,page]);
      assert.match(inputText,/sqrt/);
      assert.doesNotMatch(inputText,/FIXTURE_PRIOR_REASONING|OFFICIAL_ONLY/);
      const answer = page===19 && answerCheck ? '2' : '1';
      result = classify ? {status:'classified',subject:'Toán',topic:'Tích phân',difficulty:'medium',notes:''}
        : answerCheck ? {status:'solved',answer,notes:'Đọc lại đề'}
        : {status:'solved',answer,explanation:'FIXTURE_PRIOR_REASONING',quick_solution:'Đổi biến',notes:'',
          subject:'',topic:'',difficulty:''};
    } else {
      assert.ok(content.some(part=>part.type==='input_image'));
      const page = sourceCheck ? nextPage.verify++ : nextPage.extract++;
      stages.push([sourceCheck ? 'verify' : 'extract',page]);
      const question = {...rowFor(page),shared_context:'',review_note:'',table_text:'',correct_answer:'OFFICIAL_ONLY',
        content_blocks:[{type:'text',text:'Tính tích phân',latex:'',region:null,rows:[]},
          {type:'math',text:'',latex:math,region:null,rows:[]}],
        option_blocks:{A:[],B:[],C:[],D:[]}};
      result = sourceCheck ? {questions:[{index:0,status:'verified',issues:[]}],groups:[],answer_key:[],issues:[]}
        : {questions:[question],groups:[],answer_key:[],warnings:[]};
    }
    return Response.json({status:'completed',usage:{total_tokens:48},output_text:JSON.stringify(result)});
  };
  let job;
  for (let attempt=0;attempt<40;attempt++) {
    await runNextScanJob(db,workerEnv,{clock:()=>now});
    job = await control('get',{id});
    if (['completed','review','paused'].includes(job.status)) break;
    now+=20000;
  }
  assert.equal(job.status,'review',JSON.stringify({job,stages}));
  assert.equal(job.source_verified_questions,2,JSON.stringify({job,stages}));
  assert.equal(job.verified_questions,1,JSON.stringify({job,stages}));
  assert.equal(job.classified_questions,2);
  assert.equal(job.unknown_usage_calls,0);
  assert.ok(!JSON.stringify(job).includes(secret));
  for (const page of [18,19]) {
    const result = await control('result',{id,page});
    const [row] = result.questions;
    assert.equal(row.question_latex,math);
    assert.equal(row.verification.method,'teamsoclo_crosscheck');
    assert.equal(row.solver.status,page===18 ? 'verified' : 'needs_review');
    assert.equal(row.solver.verificationMethod,'same_model');
    assert.deepEqual(stages.filter(([,n])=>n===page).map(([stage])=>stage),
      page===18 ? ['extract','verify','solve','answer_verify','classify']
        : ['extract','verify','solve','answer_verify','answer_verify','classify']);
  }
  const [verified] = (await control('result',{id,page:18})).questions;
  const payload = {exam_sets:[{id:'team-draft',title:'Đề TeamSoclo',attachments:[pdf.id]}],questions:[{
    ...verified,exam_id:'team-draft',_scanQuestionId:verified.scan_question_id,attachments:[image.id],
    extraction_version:3,extraction_verification:{...verified.verification,provider:'teamsoclo'},source_image:image.id,
    source_bbox:verified.source_bbox.map(box=>({...box,asset_id:image.id})),
  }]};
  const prepared = await store.prepareImport(payload,null,false,[],{scanJobId:id});
  const [questionId] = await store.commitImport(prepared);
  const saved = await store.get('questions',questionId);
  assert.equal(saved.content_blocks[1].latex,math);
  assert.equal(saved.extraction_verification.method,'teamsoclo_crosscheck');
  assert.equal(saved.source_image,image.id);
  assert.equal((await store.prepareImport(payload,null,false,[],{scanJobId:id})).rows.length,0);
});

test('configuration rejection pauses shared work and resumes verification from the saved draft',async t=>{
  const {db,workerEnv,uid,pdf,image} = await scanFixture(t);
  let now = Date.parse('2026-12-03T08:00:00+07:00');
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const {id} = await control('create',{name:pdf.name,title:'Khôi phục kiểm định',documentId:pdf.id,start:20,end:22,
    options:{provider:'teamsoclo',verifier:'teamsoclo',verificationMode:'teamsoclo_crosscheck'}});
  for (const page of [20,21,22]) await control('stage',{id,page,assetId:image.id});
  await control('start',{id});
  const seen = [];
  let rejected = true;
  const providers = {
    vision(_env,{stage,through,extraction}) {
      seen.push([stage,through]);
      if (stage==='verify' && rejected) throw Object.assign(retryError('bank-ai-upstream-request',502),{diagnostics:{
        provider:'teamsoclo',model:'gpt-6.2-sol',endpoint:'responses',httpStatus:400,
        upstreamErrorCode:'unsupported_parameter',upstreamErrorParam:'max_output_tokens',failureScope:'configuration',
        rawBody:'FIXTURE_RAW_SECRET',
      }});
      return {result:stage==='extract' ? {questions:[rowFor(through)],groups:[],answer_key:[],warnings:[]} :
        {...extraction,verification_provider:'teamsoclo',verification_mode:'teamsoclo_crosscheck',
          questions:extraction.questions.map(row=>({...row,verification:{status:'verified',issues:[]}}))},usage};
    },solve:assert.fail,compare:assert.fail,
  };
  const run = async()=>{now+=1000;return runNextScanJob(db,workerEnv,{clock:()=>now,providers});};
  for (let cycle=0;cycle<8 && (await control('get',{id})).status!=='paused';cycle++) await run();
  const paused = await control('get',{id});
  assert.equal(paused.status,'paused');
  assert.equal(paused.pause_reason,'scan-job-upstream-config');
  assert.equal(seen.filter(([stage])=>stage==='verify').length,1);
  assert.equal(await run(),false);
  assert.partialDeepStrictEqual(paused.logs.find(log=>log.code==='bank-ai-upstream-request').diagnostics,
    {httpStatus:400,upstreamErrorCode:'unsupported_parameter',upstreamErrorParam:'max_output_tokens',failureScope:'configuration'});
  assert.doesNotMatch(JSON.stringify(paused),/FIXTURE_RAW_SECRET/);
  const stored = await db.runTransaction(async tx=>(await tx.get(scanJobPaths(db,id).job)).data());
  assert.doesNotMatch(JSON.stringify(stored.logs),/FIXTURE_RAW_SECRET/);
  assert.equal((await control('result',{id,page:20})).questions[0].question_latex,math);

  rejected = false;
  await control('resume',{id});
  for (let cycle=0;cycle<12 && (await control('get',{id})).status!=='completed';cycle++) await run();
  const completed = await control('get',{id});
  assert.equal(completed.status,'completed');
  assert.equal(completed.source_verified_questions,3);
  assert.equal(completed.pause_reason,'');
  assert.deepEqual(seen.filter(([stage])=>stage==='extract').map(([,page])=>page),[20,21,22]);
});

test('a question waits for verified shared data from a delayed prior page while unrelated work proceeds',async t=>{
  const {db,workerEnv,uid,pdf,image} = await scanFixture(t);
  let now = Date.parse('2026-12-04T08:00:00+07:00');
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const {id} = await control('create',{name:pdf.name,title:'Dữ kiện nối trang',documentId:pdf.id,start:1,end:3,
    options:{provider:'teamsoclo',verifier:'grok',solverProvider:'teamsoclo',solve:true}});
  for (const page of [1,2,3]) await control('stage',{id,page,assetId:image.id});
  await control('start',{id});
  const group = {source_page:1,from:2,to:2,text:'Dữ kiện chung',source_bbox:[{page:1,x:.2,y:.2,w:.5,h:.3}],
    content_blocks:[{type:'math',latex:math}],warnings:[]};
  const seen = [];
  const providers = {
    vision(_env,{stage,through,extraction}) {
      if (stage==='extract') {
        const row = rowFor(through);
        if (through===2) row.shared_group = {source_page:1,from:2,to:2};
        return {result:{questions:[row],groups:through===1 ? [group] : [],answer_key:[],warnings:[]},usage};
      }
      if (through===1 && !seen.includes('deferred')) {
        seen.push('deferred');
        throw retryError('bank-ai-overloaded',503,45000);
      }
      seen.push('verified:'+through);
      const verification = {status:'verified',issues:[]};
      return {result:{...extraction,verification_provider:'grok',groups:extraction.groups.map(item=>({...item,verification})),
        questions:extraction.questions.map(row=>({...row,verification}))},usage};
    },
    solve(_env,{row,group}) {
      seen.push('solved:'+row.source_page);
      if (row.source_page===2) assert.equal(group.content_blocks[0].latex,math);
      return {result:{status:'solved',answer:'1',provider:'teamsoclo'},usage};
    },compare:assert.fail,
  };
  for (let cycle=0;cycle<35;cycle++) {
    const ran = await runNextScanJob(db,workerEnv,{clock:()=>now,random:()=>0.5,providers});
    const state = await control('get',{id});
    if (state.status==='completed' || state.status==='review') break;
    now+=ran ? 1000 : 15000;
  }
  assert.equal((await control('get',{id})).status,'completed',JSON.stringify(seen));
  assert.ok(seen.indexOf('solved:3')<seen.indexOf('verified:1'),JSON.stringify(seen));
  assert.ok(seen.indexOf('verified:1')<seen.indexOf('solved:2'),JSON.stringify(seen));
});

test('individual source checks preserve the full extraction count and record the actual HTTP 200 verdict',async t=>{
  const {db,workerEnv,uid,pdf,image} = await scanFixture(t);
  let now = Date.parse('2026-12-18T08:00:00+07:00');
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const {id} = await control('create',{name:pdf.name,title:'Đối chiếu từng câu trang 20',documentId:pdf.id,start:20,end:20,
    options:{provider:'teamsoclo',verifier:'teamsoclo',verificationMode:'teamsoclo_crosscheck'}});
  await control('stage',{id,page:20,assetId:image.id});
  await control('start',{id});
  const paths = scanJobPaths(db,id);
  const snapshot = path=>db.runTransaction(async tx=>JSON.parse((await tx.get(path)).data().payload));
  const area = {page:20,x:.1,y:.1,w:.8,h:.4};
  const group = {source_page:20,from:1,to:1,source_bbox:[area],content_blocks:[{type:'text',text:'Dữ kiện chung'}],warnings:[]};
  const answerKey = ['1','2'].map(question_number=>({question_number,answer:'1',region:area}));
  const extracted = {
    questions:Array.from({length:8},(_,i)=>({...rowFor(20),question_number:String(i+1)})),
    groups:[group],answer_key:answerKey,warnings:[],
  };
  const review = {status:'needs_review',issues:[{message:'Không khớp với ảnh gốc.',region:area}]};
  const accepted = {status:'verified',issues:[]};
  let checkedWholePage = false;
  const providers = {
    vision(_env,{stage,extraction}) {
      if (stage==='extract') return {result:extracted,usage};
      if (!checkedWholePage) {
        checkedWholePage = true;
        throw Object.assign(retryError('bank-ai-output-limit',502),{incompleteReason:'max_output_tokens'});
      }
      return {usage,diagnostics:{httpStatus:200,provider:'teamsoclo',model:'gpt-5.6-luna',stage:'verify'},
        result:{...extraction,verification_provider:'teamsoclo',
          questions:extraction.questions.map(row=>({...row,verification:row.question_number==='1' ? review : accepted})),
          groups:extraction.groups.map(item=>({...item,verification:review})),
          answer_key:extraction.answer_key.slice(0,1)}};
    },
    solve:assert.fail,compare:assert.fail,
  };
  const run = async()=>{now+=20000;assert.equal(await runNextScanJob(db,workerEnv,{clock:()=>now,providers}),true);};
  const get = ()=>control('get',{id});
  const progress = async(extracted,accepted)=>{
    const job = await get();
    assert.equal(job.extracted_questions,extracted);
    assert.equal(job.source_verified_questions,accepted);
    assert.equal(job.solved_questions,0);
    assert.equal(job.stage_progress.verify.total,extracted);
    return job;
  };
  const counts = (input,accepted,needsReview)=>({input,accepted,needsReview});

  await run();
  const original = await snapshot(paths.extracted(20));
  await progress(8,0);
  await run(); // Whole-page output limit causes individual checks.
  await run(); // The first HTTP 200 is for shared data and contains zero question verdicts.
  const afterGroup = await progress(8,0);
  assert.deepEqual((await snapshot(paths.result(20))).questions,[]);
  assert.deepEqual(afterGroup.logs.find(row=>row.diagnostics?.httpStatus===200).diagnostics.verification,{
    scope:'group',questions:counts(0,0,0),groups:counts(1,0,1),answerKey:counts(0,0,0),
  });
  // Simulate a count left behind by the older Worker while its extraction checkpoint is intact.
  await db.runTransaction(async tx=>{
    const job = (await tx.get(paths.job)).data();
    job.tasks[0].extracted = 0;
    tx.set(paths.job,job);
  });
  await run(); // HTTP 200 with an explicit needs_review verdict for question 1.
  const afterRejected = await progress(8,0);
  assert.deepEqual(afterRejected.logs.find(row=>row.question==='1').diagnostics.verification,{
    scope:'question',questions:counts(1,0,1),groups:counts(1,0,1),answerKey:counts(0,0,0),
  });
  assert.equal((await snapshot(paths.result(20))).questions[0].verification.status,'needs_review');
  await run(); // An accepted verdict advances only the source verification count.
  await progress(8,1);
  for (let i=0;i<7;i++) await run();
  const afterKey = await progress(8,7);
  assert.deepEqual(afterKey.logs.find(row=>row.diagnostics?.verification?.scope==='answer_key').diagnostics.verification,{
    scope:'answer_key',questions:counts(0,0,0),groups:counts(0,0,0),answerKey:counts(2,1,1),
  });
  const persisted = await db.runTransaction(async tx=>(await tx.get(paths.checkpoint(20))).data());
  assert.deepEqual(persisted.verification['verify:0'].outcome.questions,counts(1,0,1));
  assert.deepEqual(await snapshot(paths.extracted(20)),original);
  assert.equal((await control('result',{id,page:20})).questions.length,8);
});

test('page extract worker timeout skips full-width crops already proven too slow', async t=>{
  const {db,workerEnv,uid,pdf,image} = await scanFixture(t);
  let now = 1600000000000;
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const {id} = await control('create',{name:pdf.name,title:'Trang 7 timeout',documentId:pdf.id,start:7,end:7,
    options:{provider:'teamsoclo',verifier:'grok'}});
  await control('stage',{id,page:7,assetId:image.id,regions:[
    {x:0,y:0,w:1,h:0.92,assetId:image.id},
    {x:0,y:0.08,w:1,h:0.92,assetId:image.id},
    {x:0,y:0,w:0.58,h:0.7,assetId:image.id},
  ],targets:[{x:0.08,y:0.12,w:0.4,h:0.35,question_number:'12',assetId:image.id}]});
  await control('start',{id});
  const events = [];
  const providers = {
    vision(_env,{scope,target}) {
      events.push({regionW:scope.region?.w,question:target?.question_number || ''});
      if (!scope.region || scope.region.w>=0.9) {
        throw Object.assign(retryError('bank-ai-worker-timeout',504),{diagnostics:{durationMs:107000,
          provider:'teamsoclo',model:'gpt-5.6-luna',stage:'extract'}});
      }
      return {result:{questions:[rowFor(7)],groups:[],answer_key:[],warnings:[]},usage};
    },
    solve:assert.fail,compare:assert.fail,
  };
  const run = ()=>runNextScanJob(db,workerEnv,{clock:()=>now,random:()=>0.5,providers});
  assert.equal(await run(),true);
  const stalled = await control('get',{id});
  assert.equal(stalled.retry_pages,0,JSON.stringify(stalled));
  assert.equal(stalled.last_error,'');
  assert.equal(await run(),true);
  assert.equal(events.at(-1).regionW,0.58,JSON.stringify(events));
  assert.ok(events.every(event=>event.regionW===undefined || event.regionW<0.9),JSON.stringify(events));
  assert.equal((await control('result',{id,page:7})).questions[0].question_number,'7');
});

test('a page already stuck on a worker timeout resumes with the narrower crop', async t=>{
  const {db,workerEnv,uid,pdf,image} = await scanFixture(t);
  let now = 1500000000000;
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const {id} = await control('create',{name:pdf.name,title:'Trang 8 đang kẹt',documentId:pdf.id,start:8,end:8,
    options:{provider:'teamsoclo',verifier:'grok'}});
  const paths = scanJobPaths(db,id);
  await control('stage',{id,page:8,assetId:image.id,regions:[
    {x:0,y:0,w:1,h:0.92,assetId:image.id},
    {x:0,y:0,w:0.58,h:0.7,assetId:image.id},
  ],targets:[{x:0.08,y:0.12,w:0.4,h:0.35,question_number:'12',assetId:image.id}]});
  await control('start',{id});
  await db.runTransaction(async tx=>{
    const job = (await tx.get(paths.job)).data();
    Object.assign(job.tasks[0],{mode:'regions',retryReason:'bank-ai-worker-timeout',lastError:'bank-ai-worker-timeout'});
    tx.set(paths.job,job);
  });
  const events = [];
  const providers = {
    vision(_env,{scope}) {
      events.push(scope.region?.w);
      if (!scope.region || scope.region.w>=0.9) throw retryError('bank-ai-worker-timeout',504);
      return {result:{questions:[rowFor(8)],groups:[],answer_key:[],warnings:[]},usage};
    },
    solve:assert.fail,compare:assert.fail,
  };
  assert.equal(await runNextScanJob(db,workerEnv,{clock:()=>now,random:()=>0.5,providers}),true);
  assert.deepEqual(events,[0.58]);
  assert.equal((await control('get',{id})).last_error,'');
  assert.equal((await control('result',{id,page:8})).questions[0].question_number,'8');
});

test('page extract incomplete skips full-width crops and clears the sticky error', async t=>{
  const {db,workerEnv,uid,pdf,image} = await scanFixture(t);
  let now = 1400000000000;
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const {id} = await control('create',{name:pdf.name,title:'Trang 6 incomplete',documentId:pdf.id,start:6,end:6,
    options:{provider:'teamsoclo',verifier:'grok'}});
  await control('stage',{id,page:6,assetId:image.id,regions:[
    {x:0,y:0,w:1,h:0.92,assetId:image.id},
    {x:0,y:0.08,w:1,h:0.92,assetId:image.id},
    {x:0,y:0,w:0.58,h:0.7,assetId:image.id},
  ],targets:[{x:0.08,y:0.12,w:0.4,h:0.35,question_number:'12',assetId:image.id}]});
  await control('start',{id});
  const events = [];
  const providers = {
    vision(_env,{scope}) {
      events.push(scope.region?.w);
      if (!scope.region || scope.region.w>=0.9) {
        throw Object.assign(retryError('bank-ai-incomplete',502),{diagnostics:{httpStatus:200,durationMs:36000,
          provider:'teamsoclo',model:'gpt-5.6-luna',stage:'extract'}});
      }
      return {result:{questions:[rowFor(6)],groups:[],answer_key:[],warnings:[]},usage};
    },
    solve:assert.fail,compare:assert.fail,
  };
  const run = ()=>runNextScanJob(db,workerEnv,{clock:()=>now,random:()=>0.5,providers});
  assert.equal(await run(),true);
  const stalled = await control('get',{id});
  assert.equal(stalled.retry_pages,0,JSON.stringify(stalled));
  assert.equal(stalled.last_error,'');
  assert.equal(await run(),true);
  assert.equal(events.at(-1),0.58,JSON.stringify(events));
  assert.ok(events.every(width=>width===undefined || width<0.9),JSON.stringify(events));
  assert.equal((await control('result',{id,page:6})).questions[0].question_number,'6');
});

test('a page already stuck on incomplete resumes with the narrower crop', async t=>{
  const {db,workerEnv,uid,pdf,image} = await scanFixture(t);
  let now = 1300000000000;
  const control = (action,payload={})=>transactScanJob(db,uid,{action,...payload},now);
  const {id} = await control('create',{name:pdf.name,title:'Trang 9 đang kẹt',documentId:pdf.id,start:9,end:9,
    options:{provider:'teamsoclo',verifier:'grok'}});
  const paths = scanJobPaths(db,id);
  await control('stage',{id,page:9,assetId:image.id,regions:[
    {x:0,y:0,w:1,h:0.92,assetId:image.id},
    {x:0,y:0,w:0.58,h:0.7,assetId:image.id},
  ],targets:[{x:0.08,y:0.12,w:0.4,h:0.35,question_number:'12',assetId:image.id}]});
  await control('start',{id});
  await db.runTransaction(async tx=>{
    const job = (await tx.get(paths.job)).data();
    Object.assign(job.tasks[0],{mode:'regions',retryReason:'bank-ai-incomplete',lastError:'bank-ai-incomplete'});
    tx.set(paths.job,job);
  });
  const events = [];
  const providers = {
    vision(_env,{scope}) {
      events.push(scope.region?.w);
      if (!scope.region || scope.region.w>=0.9) throw retryError('bank-ai-incomplete',502);
      return {result:{questions:[rowFor(9)],groups:[],answer_key:[],warnings:[]},usage};
    },
    solve:assert.fail,compare:assert.fail,
  };
  assert.equal(await runNextScanJob(db,workerEnv,{clock:()=>now,random:()=>0.5,providers}),true);
  assert.deepEqual(events,[0.58]);
  assert.equal((await control('get',{id})).last_error,'');
  assert.equal((await control('result',{id,page:9})).questions[0].question_number,'9');
});
