import {verifiedUid,firestore,readDocument} from './transport.mjs';
import {OWNER_UID} from './economy.mjs';
import {researchBody} from './research.mjs';
import {hash as bankSolveHash} from '../js/research/model.mjs';

export const scanJobRoot = 'research/phase1/scanJobs';
export const scanJobIdle = Number.MAX_SAFE_INTEGER;
const scanJobKey = /^(?!__.*__$)[A-Za-z0-9_-]{1,100}$/u;
const scanJobAsset = /^[a-f0-9]{64}$/u;
const scanJobTypes = new Set(['image/png','image/jpeg','image/webp']);
const scanJobDocuments = new Set(['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
const scanJobStatuses = {unauthenticated:401,'admin-required':403,'invalid-request':400,
  'request-too-large':413,'scan-job-not-found':404,'scan-job-disabled':503,'scan-job-input':409,
  'scan-job-state':409,'scan-job-budget':409,'configuration-error':503,'database-error':503,
  'service-auth-failed':503};

const scanJobInt = (value,min,max) => Number.isSafeInteger(value) && value>=min && value<=max;
const scanJobValue = (value,max) => typeof value==='string' ? value.trim().slice(0,max) : '';
const scanJobFail = code => {throw Error(code);};
export const scanJobPaths = (db,id) => ({job:db.doc(scanJobRoot+'/'+id),
  input:page=>db.doc(scanJobRoot+'/'+id+'/inputs/'+page),
  extracted:page=>db.doc(scanJobRoot+'/'+id+'/extracted/'+page),
  result:page=>db.doc(scanJobRoot+'/'+id+'/results/'+page),
  identity:key=>db.doc(scanJobRoot+'/'+id+'/identities/'+key),
  solved:key=>db.doc(scanJobRoot+'/'+id+'/solved/'+key),
  asset:id=>db.doc('research/phase1/attachments/'+id),
  part:(id,part)=>db.doc('research/phase1/attachments/'+id+'/parts/'+part),
  lease:db.doc('research/phase1/scanJobRuntime/runner')});
const scanJobGet = async (tx,path) => (await tx.get(path)).data() || null;

export function scanJobLog(job, entry) {
  job.logs = [...(job.logs || []),{...entry,at:new Date().toISOString()}].slice(-40);
  if (entry.code) job.lastError = entry.code;
}

export function scanJobSummary(job) {
  const work = job.tasks || [];
  const missingPages = work.filter(task=>!task.uploaded).map(task=>task.page);
  const completed = work.filter(task=>task.stage==='done').length;
  const review = work.filter(task=>['review','failed'].includes(task.stage)).map(task=>task.page);
  const current = work.find(task=>task.page===job.activePage);
  const count = key=>work.reduce((total,task)=>total+(task[key] || 0),0);
  return {id:job.id,documentId:job.documentId,examId:job.examId,name:job.name,title:job.title,
    start:job.start,end:job.end,status:job.status,options:{...job.options,maxCalls:job.maxCalls,maxTokens:job.maxTokens},
    maxCalls:job.maxCalls,maxTokens:job.maxTokens,missingPages,total_pages:work.length,completed_pages:completed,
    pending_pages:work.length-completed-review.length,retry_pages:work.filter(task=>task.attempts>0 && !['done','review','failed'].includes(task.stage)).length,
    active_pages:job.status==='running' && job.lease ? 1 : 0,failed_pages:review.length,
    extracted_questions:count('extracted'),solved_questions:count('solved'),verified_questions:count('verified'),
    current_stage:job.status==='uploading' ? 'render' : current?.stage==='questions' ? current.nextQuestionStage || 'questions' :
      current?.stage || (job.status==='completed' ? 'done' : job.status),
    retry_count:job.retryCount,calls:job.calls,tokens:job.tokens,
    elapsed_ms:job.processingMs || 0,
    last_error:job.lastError,logs:job.logs,created_at:new Date(job.createdAt).toISOString(),updated_at:new Date(job.updatedAt).toISOString(),
    percent:work.length ? Math.floor(completed/work.length*100) : 0};
}

const scanJobProvider = (value,allowed) => allowed.includes(value) ? value : null;
function scanJobOptions(value = {}) {
  const options = {retry:value.retry!==false,autoResume:value.autoResume!==false,solve:value.solve===true,
    detailed:value.detailed===true,verify:value.verify===true,classify:value.classify===true,difficulty:value.difficulty===true,
    provider:scanJobProvider(value.provider,['openai','teamsoclo']),
    verifier:scanJobProvider(value.verifier,['claude','grok']),
    solverProvider:scanJobProvider(value.solverProvider,['openai','teamsoclo','claude','grok']),
    solverVerifierProvider:scanJobProvider(value.solverVerifierProvider,['claude','grok'])};
  if (!options.provider || ((options.solve || options.classify || options.difficulty) && !options.solverProvider) ||
      (options.solve && options.verify && (!options.solverVerifierProvider || options.solverVerifierProvider===options.solverProvider))) {
    scanJobFail('invalid-request');
  }
  return options;
}

function scanJobBudgets(input, previous) {
  const maxCalls = input.maxCalls ?? previous?.maxCalls ?? 300;
  const maxTokens = input.maxTokens ?? previous?.maxTokens ?? 2000000;
  if (!scanJobInt(maxCalls,1,5000) || !scanJobInt(maxTokens,1,100000000)) scanJobFail('invalid-request');
  return {maxCalls,maxTokens};
}

async function scanJobCreate(db, uid, input, now) {
  const name = scanJobValue(input.name,240), title = scanJobValue(input.title,160);
  const {documentId,start,end} = input, examId=input.examId || null;
  if (!name || !title || !scanJobAsset.test(documentId) || (examId && !scanJobKey.test(examId)) ||
      !scanJobInt(start,1,10000) || !scanJobInt(end,start,10000) || end-start>=1000) scanJobFail('invalid-request');
  const options = scanJobOptions(input.options || {});
  const id = await bankSolveHash(JSON.stringify([uid,documentId,examId,start,end,options]));
  const paths = scanJobPaths(db,id);
  return db.runTransaction(async tx => {
    const existing = await scanJobGet(tx,paths.job);
    if (existing) {
      if (existing.status==='canceled') {
        existing.status = existing.tasks.some(task=>!task.uploaded) ? 'uploading' : 'queued';
        existing.updatedAt = now;
        Object.assign(existing,scanJobBudgets(input,existing));
        scanJobSchedule(existing,now);
        tx.set(paths.job,existing);
      }
      return scanJobSummary(existing);
    }
    const asset = await scanJobGet(tx,paths.asset(documentId));
    if (!asset || !scanJobDocuments.has(asset.mime) || !scanJobInt(asset.size,1,104857600)) scanJobFail('scan-job-input');
    if (examId) {
      const exam = await scanJobGet(tx,db.doc('research/phase1/exam_sets/'+examId));
      if (!exam || exam.deleted || exam.deleted_at || exam.purging) scanJobFail('scan-job-input');
    }
    const job = {id,owner:uid,documentId,examId,start,end,title,name,options,...scanJobBudgets(input),
      createdAt:now,updatedAt:now,nextRun:scanJobIdle,status:'uploading',activePage:0,lease:null,
      tasks:Array.from({length:end-start+1},(_,index)=>({page:start+index,uploaded:false,stage:'extract',attempts:0,due:0})),
      calls:0,tokens:0,retryCount:0,lastError:'',logs:[]};
    tx.set(paths.job,job);
    return scanJobSummary(job);
  });
}

function scanJobRegion(region, targeted) {
  if (!region || !scanJobAsset.test(region.assetId) || !['x','y','w','h'].every(key=>Number.isFinite(region[key])) ||
      region.x<0 || region.y<0 || region.w<=0 || region.h<=0 || region.x+region.w>1.00001 || region.y+region.h>1.00001) {
    scanJobFail('invalid-request');
  }
  const {assetId,x,y,w,h} = region;
  const label = scanJobValue(region.question_number,40);
  if (targeted && !label) scanJobFail('invalid-request');
  return {assetId,x,y,w:Math.min(w,1-x),h:Math.min(h,1-y),...(targeted && {question_number:label})};
}

async function scanJobStage(tx, paths, job, input) {
  const task = job.tasks.find(item=>item.page===input.page);
  if (!task) scanJobFail('invalid-request');
  if (task.uploaded) return;
  if (job.status!=='uploading') scanJobFail('scan-job-state');
  const {assetId} = input;
  const regions = input.regions ?? [], targets = input.targets ?? [];
  if (!scanJobAsset.test(assetId) || !Array.isArray(regions) || regions.length>8 || !Array.isArray(targets) || targets.length>12) {
    scanJobFail('invalid-request');
  }
  const staged = {number:task.page,assetId,regions:regions.map(item=>scanJobRegion(item,false)),targets:targets.map(item=>scanJobRegion(item,true))};
  const refs = [assetId,...staged.regions.map(region=>region.assetId),...staged.targets.map(region=>region.assetId)];
  const images = await tx.getAll(...[...new Set(refs)].map(paths.asset));
  if (images.some(image=>{
    const value = image.data();
    return !value || !scanJobTypes.has(value.mime) || !scanJobInt(value.size,1,1048576) || !scanJobInt(value.chunks,1,4);
  })) scanJobFail('scan-job-input');
  tx.set(paths.input(task.page),staged);
  task.uploaded = true;
}

export function scanJobSchedule(job, now) {
  if (['paused','canceled','uploading'].includes(job.status)) {
    job.nextRun = scanJobIdle;
    return;
  }
  const pending = job.tasks.filter(task=>!['done','failed','review'].includes(task.stage));
  job.nextRun = pending.length ? Math.max(now,Math.min(...pending.map(task=>task.due))) : scanJobIdle;
  job.status = pending.length ? 'queued' : job.tasks.every(task=>task.stage==='done') ? 'completed' : 'review';
}

function scanJobControl(job, input, now) {
  switch (input.action) {
    case 'start':
      if (job.status!=='uploading') return;
      if (job.tasks.some(task=>!task.uploaded)) scanJobFail('scan-job-input');
      job.status = 'queued';
      break;
    case 'pause':
      if (!['queued','running'].includes(job.status)) return;
      job.status = 'paused';
      scanJobLog(job,{code:'scan-job-paused'});
      break;
    case 'cancel':
      if (['completed','canceled'].includes(job.status)) return;
      job.status = 'canceled';
      break;
    case 'resume':
      if (job.status!=='paused') return;
      Object.assign(job,scanJobBudgets(input,job));
      if (job.calls>=job.maxCalls || job.tokens>=job.maxTokens) scanJobFail('scan-job-budget');
      job.resumeRequested = true;
      job.lastError = '';
      job.status = 'queued';
      break;
    case 'retry':
      if (!['review','paused','queued'].includes(job.status)) return;
      for (const task of job.tasks) {
        if (task.resumeStage && ['failed','review'].includes(task.stage)) {
          task.stage = task.resumeStage;
          if (task.stage==='verify') {
            task.verifyIndividual = false;
            task.verifyIndex = 0;
          }
          task.attempts = 0;
          task.due = now;
          task.resumeStage = '';
        }
      }
      job.status = 'queued';
      break;
    default: scanJobFail('invalid-request');
  }
  scanJobSchedule(job,now);
}

export async function transactScanJob(db, uid, input, now = Date.now()) {
  if (!input || !uid) scanJobFail('invalid-request');
  const {action,id} = input;
  if (action==='create') return scanJobCreate(db,uid,input,now);
  if (action==='list') return db.runTransaction(async tx=>(await tx.list(db.doc(scanJobRoot),
    {field:'owner',value:uid,limit:80})).sort((a,b)=>b.data.updatedAt-a.data.updatedAt).map(row=>scanJobSummary(row.data)));
  if (typeof id!=='string' || !scanJobAsset.test(id)) scanJobFail('invalid-request');
  const paths = scanJobPaths(db,id);
  return db.runTransaction(async tx=>{
    const job = await scanJobGet(tx,paths.job);
    if (!job || job.owner!==uid) scanJobFail('scan-job-not-found');
    if (action==='get') return scanJobSummary(job);
    if (action==='result') {
      if (!scanJobInt(input.page,job.start,job.end)) scanJobFail('invalid-request');
      const task = job.tasks[input.page-job.start];
      const [result,staged,draft] = await tx.getAll(paths.result(input.page),paths.input(input.page),paths.extracted(input.page));
      const reviewed = result.data();
      const data = reviewed || draft.data(), manifest=staged.data();
      const payload = data ? JSON.parse(data.payload) : {questions:[],groups:[],answer_key:[],warnings:[],missing:true};
      return {...payload,answer_key:reviewed ? payload.answer_key || [] : [],
        warnings:[...new Set([...(payload.warnings || []),...(payload.audit || []),
        ...(task.duplicatePage ? ['Có câu trùng bản chép ở trang '+task.duplicatePage+'. Đối chiếu PDF gốc.'] : [])])],
        sourceAssetId:manifest?.assetId ?? null,source_page:input.page,pageStatus:task.stage};
    }
    if (action==='stage') await scanJobStage(tx,paths,job,input);
    else scanJobControl(job,input,now);
    job.updatedAt = now;
    tx.set(paths.job,job);
    return scanJobSummary(job);
  });
}

export async function handleScanJobs(request,env,reply) {
  if (request.method!=='POST') return reply({ok:false,error:'method-not-allowed'},405);
  try {
    const uid = await verifiedUid(request,env);
    const user = await readDocument(env,'users/'+uid);
    if (!user || user.status==='banned' || (uid!==OWNER_UID && user.role!=='admin')) scanJobFail('admin-required');
    const input = await researchBody(request,24000);
    if (env.RESEARCH_SCAN_JOBS!=='1' && !['list','get','result','pause','cancel'].includes(input?.action)) scanJobFail('scan-job-disabled');
    return reply({ok:true,result:await transactScanJob(firestore(env),uid,input)});
  } catch (error) {
    const code = error.code || error.message;
    return reply({ok:false,error:Object.hasOwn(scanJobStatuses,code) ? code : 'database-error'},scanJobStatuses[code] || 503);
  }
}
