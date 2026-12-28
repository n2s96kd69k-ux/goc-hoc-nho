import {verifiedUid,firestore,readDocument} from './transport.mjs';
import {OWNER_UID} from './economy.mjs';
import {researchBody} from './research.mjs';
import {aiConfigPath,aiResearchCredential} from './vact-ai.mjs';
import {hash as bankSolveHash} from '../js/research/model.mjs';

export const scanJobRoot = 'research/phase1/scanJobs';
export const scanJobIdle = Number.MAX_SAFE_INTEGER;
const scanJobSchemaVersion = 2;
export const scanJobEngineVersion = 3;
const scanJobBodyLimit = 600000;
const scanJobLegacyLeaseMs = 240000;
const scanJobKey = /^(?!__.*__$)[A-Za-z0-9_-]{1,100}$/u;
const scanJobAsset = /^[a-f0-9]{64}$/u;
const scanJobTypes = new Set(['image/png','image/jpeg','image/webp']);
const scanJobDocuments = new Set(['application/pdf','application/vnd.openxmlformats-officedocument.wordprocessingml.document']);
const scanJobTerminal = new Set(['done','review','failed']);
const scanJobRepairStages = new Set(['extract','verify','questions','retry-questions','audit']);
const scanJobQuestionStages = new Set(['solve','answer_verify','classify']);
const scanJobProviderNames = ['openai','teamsoclo','claude','grok'];
const scanJobStageNames = ['extract','verify','solve','answer_verify','classify'];
const scanJobCrosscheck = 'teamsoclo_crosscheck';
const scanJobStatuses = {unauthenticated:401,'admin-required':403,'invalid-request':400,
  'request-too-large':413,'scan-job-not-found':404,'scan-job-disabled':503,'scan-job-input':409,
  'scan-job-state':409,'scan-job-budget':409,'configuration-error':503,'database-error':503,
  'service-auth-failed':503};

const scanJobInt = (value,min,max) => Number.isSafeInteger(value) && value>=min && value<=max;
const scanJobValue = (value,max) => typeof value==='string' ? value.trim().slice(0,max) : '';
const scanJobFail = code => {throw Error(code);};
export const scanJobPaths = (db,id) => ({job:db.doc(scanJobRoot+'/'+id),
  input:page=>db.doc(scanJobRoot+'/'+id+'/inputs/'+page),
  checkpoint:page=>db.doc(scanJobRoot+'/'+id+'/checkpoints/'+page),
  extracted:page=>db.doc(scanJobRoot+'/'+id+'/extracted/'+page),
  result:page=>db.doc(scanJobRoot+'/'+id+'/results/'+page),
  identity:key=>db.doc(scanJobRoot+'/'+id+'/identities/'+key),
  solved:key=>db.doc(scanJobRoot+'/'+id+'/solved/'+key),
  asset:id=>db.doc('research/phase1/attachments/'+id),
  part:(id,part)=>db.doc('research/phase1/attachments/'+id+'/parts/'+part),
  lease:db.doc('research/phase1/scanJobRuntime/runner')});
const scanJobGet = async (tx,path) => (await tx.get(path)).data() || null;

export function scanJobLog(job, entry) {
  const log = {...entry,at:new Date().toISOString()};
  if (log.diagnostics) log.diagnostics = scanJobDiagnostics(log.diagnostics);
  job.logs = [...(job.logs || []),log].slice(-40);
  if (entry.code) job.lastError = entry.code;
}

const scanJobBudgetExhausted = job => job.calls>=job.maxCalls ||
  job.tokens+(job.unknownTokenReserve || 0)+(job.requiredTokens || 1)>job.maxTokens;
const scanJobLegacyTask = (job,task) => (job.schemaVersion || 1)<scanJobSchemaVersion ||
  (task.lastAttemptAt===undefined && task.lastServedAt===undefined);
const scanJobLeaseEnd = job => job.leaseExpires || (job.leaseStarted ? job.leaseStarted+scanJobLegacyLeaseMs : 0);
const scanJobTime = time => time>0 && time<scanJobIdle ? new Date(time).toISOString() : null;
const scanJobStageName = task => task?.stage==='questions' ? task.nextQuestionStage || 'questions' : task?.stage;
const scanJobWaitingForSource = task => scanJobStageName(task)==='waiting_source';
const scanJobRetryable = job => ['review','paused','queued'].includes(job.status);
const scanJobLiveLease = (job,now) => job.lease && (!scanJobLeaseEnd(job) || scanJobLeaseEnd(job)>now);
const scanJobCanReconfigure = (job,now) => (scanJobRetryable(job) || job.status==='running') && !scanJobLiveLease(job,now) &&
  job.options?.verificationMode!==scanJobCrosscheck;

const scanJobModel = value => typeof value==='string' && /^(?:gpt|claude|grok)-[a-z0-9.-]{1,76}$/iu.test(value) ? value : null;
const scanJobErrorCode = value => typeof value==='string' && /^(?:bank-(?:ai|solve)|scan-job|ai-config|configuration|service-auth|database)-[a-z0-9-]{1,70}$/u.test(value) ? value : '';
const scanJobDiagnosticsTag = value => typeof value==='string' && /^[A-Za-z0-9_.\[\]-]{1,100}$/u.test(value) &&
  !/^(?:sk|bearer|key|token)[_-]/iu.test(value) ? value : '';

function scanJobDiagnostics(value) {
  const diagnostics = {};
  for (const key of ['httpStatus','upstreamStatus','durationMs','attempt','batchSize','imageCount','imageBytes','inputTokens',
    'outputTokens','reasoningTokens','totalTokens','maxOutputTokens','estimatedTokenCeiling','dailyCalls','dailyLimit']) {
    if (scanJobInt(value[key],0,Number.MAX_SAFE_INTEGER)) diagnostics[key] = value[key];
  }
  for (const key of ['upstreamErrorCode','upstreamErrorType','upstreamErrorParam','requestId','responseId','responseStatus',
    'incompleteReason','stage','regionMode','endpoint','network','failureScope']) {
    const tag = scanJobDiagnosticsTag(value[key]);
    if (tag) diagnostics[key] = tag;
  }
  if ([
    'Provider rejected the model, connection, or request settings.',
    'Provider rejected the input for this request.',
    'Provider rejected this request. The error did not identify a configuration or input issue.',
    'Provider returned an error for this request.',
  ].includes(value.safeErrorMessage)) diagnostics.safeErrorMessage = value.safeErrorMessage;
  const verification = value.verification;
  if (['page','question','group','answer_key'].includes(verification?.scope)) {
    const counts = {};
    for (const kind of ['questions','groups','answerKey']) {
      const {input,accepted,needsReview} = verification[kind] || {};
      if ([input,accepted,needsReview].every(count=>scanJobInt(count,0,10000)) && accepted+needsReview===input) {
        counts[kind] = {input,accepted,needsReview};
      }
    }
    if (Object.keys(counts).length===3) diagnostics.verification = {scope:verification.scope,...counts};
  }
  const provider = scanJobProvider(value.provider,scanJobProviderNames), model = scanJobModel(value.model);
  if (provider) diagnostics.provider = provider;
  if (model) diagnostics.model = model;
  return diagnostics;
}

function scanJobProvenance(job,logs) {
  const provenance = {};
  for (const stage of scanJobStageNames) {
    const observed = job.stageProviders?.[stage] || logs.findLast(entry=>entry.diagnostics?.provider &&
      (entry.stage===stage || (stage==='extract' && ['layout','shared','answer_key'].includes(entry.stage))))?.diagnostics;
    const provider = scanJobProvider(observed?.provider,scanJobProviderNames);
    if (provider) provenance[stage] = {provider,model:scanJobModel(observed.model)};
  }
  return provenance;
}

function scanJobPublicLogs(logs,unresolved,pausedCode) {
  const shownErrors = new Set();
  return [...logs].reverse().sort((left,right)=>String(right.at || '').localeCompare(String(left.at || ''))).map(entry=>{
    const code = scanJobErrorCode(entry.code);
    const task = unresolved.get(entry.page);
    const current = Boolean(code && !shownErrors.has(entry.page) &&
      ((task && (task.lastError===undefined || task.lastError===code)) || (code===pausedCode && entry.page==null)));
    if (current) shownErrors.add(entry.page);
    const log = {current};
    if (code) log.code = code;
    if (scanJobInt(entry.page,1,10000)) log.page = entry.page;
    if (scanJobInt(entry.attempt,1,5000)) log.attempt = entry.attempt;
    if (typeof entry.question==='string' && /^[\p{L}\p{N} ._()-]{1,40}$/u.test(entry.question)) log.question = entry.question;
    if (scanJobDiagnosticsTag(entry.stage)) log.stage = entry.stage;
    if (typeof entry.at==='string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(entry.at)) log.at = entry.at;
    if (['request','configuration_change','resume'].includes(entry.event)) log.event = entry.event;
    if (entry.diagnostics && typeof entry.diagnostics==='object') log.diagnostics = scanJobDiagnostics(entry.diagnostics);
    if (scanJobDiagnosticsTag(entry.incompleteReason)) log.incompleteReason = entry.incompleteReason;
    if (entry.event==='configuration_change') {
      log.from = scanJobVerificationConfig(entry.from);
      log.to = scanJobVerificationConfig(entry.to);
    }
    return log;
  });
}

const scanJobProgress = (completed,total,waiting=false) => ({completed,total,
  percent:total ? Math.min(waiting ? 99 : 100,Math.floor(completed/total*100)) : 0});

function scanJobRepairStage(job,task) {
  if (!task.uploaded || !['review','failed'].includes(task.stage)) return null;
  const legacy = scanJobLegacyTask(job,task);
  if (legacy && task.coverageIssue && task.mode && (!task.resumeStage || task.resumeStage==='verify')) return 'extract';
  if (scanJobRepairStages.has(task.resumeStage)) return task.resumeStage;
  if (scanJobQuestionStages.has(task.resumeStage)) return 'retry-questions';
  if (!legacy) return null;
  if (scanJobRepairStages.has(task.currentStage)) return task.currentStage;
  if (scanJobQuestionStages.has(task.currentStage)) return 'retry-questions';
  if (task.coverageIssue) return task.extracted ? 'verify' : 'extract';
  if (task.stage==='failed') return task.extracted ? 'verify' : 'extract';
  return null;
}

function scanJobEstimatedCalls(job,work) {
  const options = job.options || {};
  const perQuestion = Number(Boolean(options.solve)) + Number(Boolean(options.solve && options.verify)) +
    Number(Boolean(options.classify || options.difficulty));
  const estimate = work.reduce((total,task)=>{
    const questions = Math.max(task.targetCount || 0,task.extracted || 0);
    const extraction = task.preferTargets ? task.targetCount || 1 : 1;
    return total+extraction+1+questions*perQuestion;
  },0);
  return Math.max(job.calls || 0,estimate);
}

export function scanJobSummary(job, now = Date.now(), legacyTargets = new Map()) {
  const work = job.tasks || [];
  const options = job.options || {};
  const current = scanJobLiveLease(job,now)
    ? work.find(task=>task.page===job.activePage && !scanJobTerminal.has(task.stage)) : null;
  const pages = {pending:0,active:0,retry:0,done:0,review:0,failed:0};
  const retries = [];
  const unresolved = new Map();
  let extractedPages = 0;
  for (const task of work) {
    let state = 'pending';
    if (scanJobTerminal.has(task.stage)) state = task.stage;
    else if (task===current) state = 'active';
    else if (task.repairRequested || task.retryReason || task.attempts>0 || (task.due>now && !scanJobWaitingForSource(task))) {
      state = 'retry';
      retries.push(task);
    }
    pages[state]++;
    const legacyExtracted = ['verify','questions','retry-questions','audit','done'].includes(task.stage) ||
      (['review','failed'].includes(task.stage) && task.resumeStage!=='extract' && task.extracted>0);
    if (task.extractionDone ?? legacyExtracted) extractedPages++;
    if (['retry','review','failed'].includes(state)) unresolved.set(task.page,task);
  }
  retries.sort((left,right)=>(left.due || scanJobIdle)-(right.due || scanJobIdle));
  const retry = retries[0];
  const logs = job.logs || [];
  const lastError = scanJobErrorCode(logs.findLast(entry=>{
    const task = unresolved.get(entry.page);
    return task && entry.code && entry.code!=='scan-job-needs-review' &&
      (task.lastError===entry.code || (scanJobLegacyTask(job,task) && task.lastError===undefined));
  })?.code || [...unresolved.values()].find(task=>task.lastError && task.lastError!=='scan-job-needs-review')?.lastError);
  const pausedCode = job.status==='paused' ? scanJobErrorCode(job.lastError) : '';
  const pauseReason = job.status==='paused' ? scanJobErrorCode(job.pauseReason) || pausedCode : '';
  const canRetry = scanJobRetryable(job) && (legacyTargets.size>0 || work.some(task=>scanJobRepairStage(job,task)));
  const count = key=>work.reduce((total,task)=>total+(task[key] || 0),0);
  const activeStage = current ? job.activeStage || scanJobStageName(current) : null;
  const activeProvider = current ? job.activeProvider ??
    (['extract','layout','shared','answer_key'].includes(activeStage) ? options.provider : activeStage==='verify' ? options.verifier :
      ['solve','classify'].includes(activeStage) ? options.solverProvider :
        activeStage==='answer_verify' ? options.solverVerifierProvider : null) : null;
  const stageProviders = scanJobProvenance(job,logs);
  const extracted = count('extracted');
  const sourceVerified = work.reduce((total,task)=>total+(task.sourceVerified ??
    (task.stage==='done' ? task.extracted || 0 : 0)),0);
  const solved = count('solved');
  const answerVerified = count('verified');
  const classify = options.classify || options.difficulty;
  const classified = work.reduce((total,task)=>total+(task.classified ??
    (classify && task.stage==='done' ? task.extracted || 0 : 0)),0);
  const needed = stage=>work.some(task=>[scanJobStageName(task),task.resumeStage].includes(stage));
  const waiting = extractedPages<work.length;
  const progress = {
    extract:scanJobProgress(extractedPages,work.length),
    verify:scanJobProgress(sourceVerified,extracted,waiting || needed('verify')),
    solve:options.solve ? scanJobProgress(solved,extracted,waiting || needed('solve')) : null,
    answer_verify:options.solve && options.verify ? scanJobProgress(answerVerified,extracted,waiting || needed('answer_verify')) : null,
    classify:classify ? scanJobProgress(classified,extracted,waiting || needed('classify')) : null,
    overall:scanJobProgress(pages.done,work.length),
  };
  const verificationMode = options.verificationMode===scanJobCrosscheck ? scanJobCrosscheck : 'independent';
  const waitingForSource = job.status==='queued' && work.some(scanJobWaitingForSource) &&
    work.every(task=>scanJobTerminal.has(task.stage) || scanJobWaitingForSource(task));
  return {id:job.id,documentId:job.documentId,examId:job.examId,name:job.name,title:job.title,
    schemaVersion:job.schemaVersion || 1,engineVersion:scanJobEngineVersion,
    start:job.start,end:job.end,status:job.status,options:{...options,verificationMode,maxCalls:job.maxCalls,maxTokens:job.maxTokens},
    maxCalls:job.maxCalls,maxTokens:job.maxTokens,missingPages:work.filter(task=>!task.uploaded).map(task=>task.page),
    total_pages:work.length,completed_pages:pages.done,pending_pages:pages.pending,retry_pages:pages.retry,
    active_pages:pages.active,review_pages:pages.review,failed_pages:pages.failed,
    active_page:current?.page ?? null,active_stage:activeStage,active_question:current ? job.activeQuestion || null : null,
    active_provider:scanJobProvider(activeProvider,scanJobProviderNames),active_since:current ? scanJobTime(job.leaseStarted) : null,
    active_model:current ? scanJobModel(job.activeModel) : null,
    active_attempt:current ? job.activeAttempt || (current.attempts || 0)+1 : null,
    next_retry_at:scanJobTime(Math.max(retry?.due || 0,job.dailyRetryAt || 0)),retry_reason:scanJobErrorCode(retry?.retryReason || retry?.lastError ||
      (retry && !retry.repairRequested && scanJobLegacyTask(job,retry) ?
        logs.findLast(entry=>entry.code && entry.page===retry.page)?.code : '')),
    can_retry:canRetry,retry_requires_budget:canRetry && scanJobBudgetExhausted(job),
    can_reconfigure_verification:scanJobCanReconfigure(job,now),verification_mode:verificationMode,
    stageProviders,stage_progress:progress,pause_reason:pauseReason,
    extracted_pages:extractedPages,extraction_percent:progress.extract.percent,
    extracted_questions:extracted,source_verified_questions:sourceVerified,solved_questions:solved,
    answer_verified_questions:answerVerified,verified_questions:answerVerified,classified_questions:classified,
    current_stage:activeStage || (job.status==='uploading' ? 'render' : job.status==='completed' ? 'done' :
      waitingForSource ? 'waiting_source' : job.status),
    retry_count:job.retryCount,calls:job.calls,tokens:job.tokens,unknown_usage_calls:job.unknownTokenCalls || 0,
    reserved_unknown_tokens:job.unknownTokenReserve || 0,daily_calls:job.dailyCalls ?? null,daily_call_limit:job.dailyCallLimit ?? null,estimated_calls:scanJobEstimatedCalls(job,work),
    elapsed_ms:job.processingMs || 0,
    last_error:pausedCode || lastError,logs:scanJobPublicLogs(logs,unresolved,pausedCode),
    created_at:new Date(job.createdAt).toISOString(),updated_at:new Date(job.updatedAt).toISOString(),
    percent:progress.overall.percent};
}

const scanJobProvider = (value,allowed) => allowed.includes(value) ? value : null;

function scanJobVerificationConfig(options) {
  return {
    verificationMode:options?.verificationMode===scanJobCrosscheck ? scanJobCrosscheck : 'independent',
    verifier:scanJobProvider(options?.verifier,scanJobProviderNames),
    solverProvider:scanJobProvider(options?.solverProvider,scanJobProviderNames),
    solverVerifierProvider:scanJobProvider(options?.solverVerifierProvider,scanJobProviderNames),
  };
}

function scanJobOptions(value = {}) {
  const mode = value.verificationMode ?? 'independent';
  if (!['independent',scanJobCrosscheck].includes(mode)) scanJobFail('invalid-request');
  const crosscheck = mode===scanJobCrosscheck;
  const verifiers = crosscheck ? ['teamsoclo'] : ['claude','grok'];
  const options = {retry:value.retry!==false,autoResume:value.autoResume!==false,solve:value.solve===true,
    detailed:value.detailed===true,verify:value.verify===true,classify:value.classify===true,difficulty:value.difficulty===true,
    provider:scanJobProvider(value.provider,['openai','teamsoclo']),
    verifier:scanJobProvider(value.verifier,verifiers),
    solverProvider:scanJobProvider(value.solverProvider,scanJobProviderNames),
    solverVerifierProvider:scanJobProvider(value.solverVerifierProvider,verifiers)};
  const needsSolver = options.solve || options.classify || options.difficulty;
  const needsAnswerVerifier = options.solve && options.verify;
  if (!options.provider || (needsSolver && !options.solverProvider) ||
      (needsAnswerVerifier && (!options.solverVerifierProvider || (!crosscheck && options.solverVerifierProvider===options.solverProvider))) ||
      (crosscheck && (options.provider!=='teamsoclo' || !options.verifier || (needsSolver && options.solverProvider!=='teamsoclo'))) ||
      (!crosscheck && (value.verifier==='teamsoclo' || value.solverVerifierProvider==='teamsoclo'))) {
    scanJobFail('invalid-request');
  }
  return {...options,verificationMode:mode};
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
  const {verificationMode,...legacyOptions} = options;
  const id = await bankSolveHash(JSON.stringify([uid,documentId,examId,start,end,
    verificationMode===scanJobCrosscheck ? options : legacyOptions]));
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
      return scanJobSummary(existing,now);
    }
    const asset = await scanJobGet(tx,paths.asset(documentId));
    if (!asset || !scanJobDocuments.has(asset.mime) || !scanJobInt(asset.size,1,104857600)) scanJobFail('scan-job-input');
    if (examId) {
      const exam = await scanJobGet(tx,db.doc('research/phase1/exam_sets/'+examId));
      if (!exam || exam.deleted || exam.deleted_at || exam.purging) scanJobFail('scan-job-input');
    }
    const job = {id,owner:uid,documentId,examId,start,end,title,name,options,schemaVersion:scanJobSchemaVersion,
      ...scanJobBudgets(input),
      createdAt:now,updatedAt:now,nextRun:scanJobIdle,status:'uploading',activePage:0,lease:null,
      tasks:Array.from({length:end-start+1},(_,index)=>({page:start+index,uploaded:false,stage:'extract',attempts:0,due:0,
        priority:0,lastServedAt:0,lastAttemptAt:0})),
      calls:0,tokens:0,retryCount:0,lastError:'',logs:[]};
    tx.set(paths.job,job);
    return scanJobSummary(job,now);
  });
}

function scanJobRegion(region) {
  if (!region || !scanJobAsset.test(region.assetId) || !['x','y','w','h'].every(key=>Number.isFinite(region[key])) ||
      region.x<0 || region.x>=1 || region.y<0 || region.y>=1 || region.w<=0 || region.h<=0 ||
      region.x+region.w>1.00001 || region.y+region.h>1.00001) {
    scanJobFail('invalid-request');
  }
  const {assetId,x,y,w,h} = region;
  return {assetId,x,y,w:Math.min(w,1-x),h:Math.min(h,1-y)};
}

function scanJobTarget(target,sourcePage,end) {
  const region = scanJobRegion(target);
  const question_number = scanJobValue(target.question_number,40);
  const {context = []} = target;
  if (!question_number || !Array.isArray(context) || context.length>4) scanJobFail('invalid-request');
  return {...region,question_number,...(context.length && {context:context.map(item=>{
    const box = scanJobRegion(item);
    const {page,kind} = item;
    const allowed = kind==='shared' ? scanJobInt(page,1,sourcePage) :
      kind==='continuation' && scanJobInt(page,sourcePage,Math.min(sourcePage+1,end));
    if (!allowed) scanJobFail('invalid-request');
    return {...box,page,kind};
  })})};
}

async function scanJobStage(tx, paths, job, input) {
  const task = job.tasks.find(item=>item.page===input.page);
  if (!task) scanJobFail('invalid-request');
  if (task.uploaded) return false;
  if (job.status!=='uploading') scanJobFail('scan-job-state');
  const {assetId,preferTargets,keyPage} = input;
  const regions = input.regions ?? [], targets = input.targets ?? [];
  if (!scanJobAsset.test(assetId) || !Array.isArray(regions) || regions.length>8 || !Array.isArray(targets) || targets.length>400 ||
      (preferTargets!==undefined && typeof preferTargets!=='boolean') || (keyPage!==undefined && typeof keyPage!=='boolean')) {
    scanJobFail('invalid-request');
  }
  const staged = {number:task.page,assetId,regions:regions.map(scanJobRegion),
    targets:targets.map(item=>scanJobTarget(item,task.page,job.end)),
    ...(preferTargets!==undefined && {preferTargets}),...(keyPage!==undefined && {keyPage})};
  const refs = [assetId,...staged.regions.map(region=>region.assetId),...staged.targets.flatMap(target=>
    [target.assetId,...(target.context || []).map(item=>item.assetId)])];
  const images = await tx.getAll(...[...new Set(refs)].map(paths.asset));
  if (images.some(image=>{
    const value = image.data();
    return !value || !scanJobTypes.has(value.mime) || !scanJobInt(value.size,1,1048576) || !scanJobInt(value.chunks,1,4);
  })) scanJobFail('scan-job-input');
  tx.set(paths.input(task.page),staged);
  task.uploaded = true;
  task.targetCount = new Set(staged.targets.map(target=>target.question_number)).size;
  task.preferTargets = preferTargets===true;
  task.keyPage = keyPage===true;
  return true;
}

async function scanJobLegacyTargets(tx,paths,job) {
  const repairs = new Map();
  if (!scanJobRetryable(job)) return repairs;
  const pages = job.tasks.filter(task=>task.uploaded && task.stage==='review' && scanJobLegacyTask(job,task) &&
    !scanJobRepairStage(job,task));
  if (!pages.length) return repairs;
  const docs = await tx.getAll(...pages.flatMap(task=>[paths.input(task.page),paths.result(task.page)]));
  for (const [index,task] of pages.entries()) {
    const targets = docs[2*index].data()?.targets || [];
    const payload = docs[2*index+1].data()?.payload;
    if (!targets.length || !payload) continue;
    const recorded = new Set((JSON.parse(payload).questions || []).map(row=>String(row.question_number).trim()));
    const missing = [...new Set(targets.map(target=>target.question_number).filter(label=>!recorded.has(label)))];
    if (missing.length) repairs.set(task.page,missing);
  }
  return repairs;
}

export function scanJobSchedule(job, now) {
  if (['paused','canceled','uploading'].includes(job.status)) {
    job.nextRun = scanJobIdle;
    return;
  }
  if (job.lease && scanJobLeaseEnd(job)>now) {
    job.nextRun = scanJobLeaseEnd(job);
    job.status = 'running';
    return;
  }
  const pending = job.tasks.filter(task=>task.uploaded && !scanJobTerminal.has(task.stage));
  job.nextRun = pending.length ? Math.max(now,job.dailyRetryAt || 0,Math.min(...pending.map(task=>task.due || 0))) : scanJobIdle;
  job.status = pending.length ? 'queued' : job.tasks.every(task=>task.stage==='done') ? 'completed' : 'review';
}

async function scanJobReconfigureVerification(job,input,now,checkTeamSoclo) {
  if (input.confirmation!==true || input.verificationMode!==scanJobCrosscheck) scanJobFail('invalid-request');
  if (job.options?.verificationMode===scanJobCrosscheck) return false;
  if (!scanJobCanReconfigure(job,now)) scanJobFail('scan-job-state');
  if (!(await checkTeamSoclo())) scanJobFail('configuration-error');
  const options = job.options || {};
  const answerVerification = options.solve && options.verify;
  const needsSolver = options.solve || options.classify || options.difficulty;
  job.options = {...options,verificationMode:scanJobCrosscheck,verifier:'teamsoclo',
    ...(needsSolver && {solverProvider:'teamsoclo'}),...(answerVerification && {solverVerifierProvider:'teamsoclo'})};
  job.verificationChange = {event:'configuration_change',at:new Date(now).toISOString(),
    from:scanJobVerificationConfig(options),to:scanJobVerificationConfig(job.options)};
  scanJobLog(job,job.verificationChange);
  job.pauseReason = '';
  let hasRepairs = false;
  for (const task of job.tasks) {
    if (!task.uploaded || ['done','extract'].includes(task.stage)) continue;
    const repair = scanJobRepairStage(job,task);
    const legacy = scanJobLegacyTask(job,task);
    const source = repair!=='extract' && (task.stage==='verify' || repair==='verify' ||
      (task.stage==='review' && task.extracted>0 && (!options.verifier || task.sourceVerified<task.extracted ||
        (legacy && task.sourceVerified===undefined))));
    const answer = answerVerification && (task.nextQuestionStage==='answer_verify' || task.resumeStage==='answer_verify' ||
      (legacy && (task.currentStage==='answer_verify' || (repair==='retry-questions' && task.solved===undefined))) ||
      task.solved>(task.verified || 0));
    if (!source && !answer) continue;
    if (source) Object.assign(task,{stage:'verify',verifyIndividual:true,outputTokens:0});
    else task.stage = 'retry-questions';
    if (answer) task.verificationRepair = true;
    if (repair && repair!=='extract') task.resumeStage = '';
    Object.assign(task,{attempts:0,lost:0,due:now,repairRequested:true,retryReason:'',lastError:''});
    hasRepairs = true;
  }
  if (hasRepairs) {
    job.resumeRequested = true;
    job.lastError = scanJobBudgetExhausted(job) ? 'scan-job-budget' : '';
    job.pauseReason = job.lastError;
    job.status = job.lastError ? 'paused' : 'queued';
  }
  return true;
}

async function scanJobControl(job, input, now, legacyTargets, checkTeamSoclo) {
  switch (input.action) {
    case 'start':
      if (job.status!=='uploading') return false;
      if (job.tasks.some(task=>!task.uploaded)) scanJobFail('scan-job-input');
      job.status = 'queued';
      break;
    case 'pause':
      if (!['queued','running'].includes(job.status)) return false;
      job.status = 'paused';
      job.pauseReason = 'scan-job-paused';
      scanJobLog(job,{code:'scan-job-paused'});
      break;
    case 'cancel':
      if (['completed','canceled'].includes(job.status)) return false;
      job.status = 'canceled';
      break;
    case 'resume':
      if (job.status!=='paused') return false;
      Object.assign(job,scanJobBudgets(input,job));
      if (scanJobBudgetExhausted(job)) scanJobFail('scan-job-budget');
      job.resumeRequested = true;
      job.lastError = '';
      job.pauseReason = '';
      job.status = 'queued';
      scanJobLog(job,{event:'resume'});
      break;
    case 'retry': {
      if (!scanJobRetryable(job)) return false;
      const repairs = job.tasks.map(task=>[task,legacyTargets.has(task.page) ? 'extract' : scanJobRepairStage(job,task)])
        .filter(([,stage])=>stage);
      if (!repairs.length) return false;
      Object.assign(job,scanJobBudgets(input,job));
      if (scanJobBudgetExhausted(job)) scanJobFail('scan-job-budget');
      for (const [task,stage] of repairs) {
        if (scanJobLegacyTask(job,task) && stage==='extract') task.part = 0;
        if (scanJobLegacyTask(job,task) && stage==='verify') task.verifyIndex = 0;
        if (legacyTargets.has(task.page)) Object.assign(task,{mode:'targets',targetLabels:legacyTargets.get(task.page)});
        if (stage==='extract') {
          task.extractionDone = false;
          if (task.repairMode) task.mode = task.repairMode;
        }
        Object.assign(task,{stage,attempts:0,lost:0,due:now,resumeStage:'',repairRequested:true,retryReason:'',lastError:''});
      }
      job.resumeRequested = true;
      job.lastError = '';
      job.pauseReason = '';
      job.status = 'queued';
      break;
    }
    case 'reconfigureVerification':
      if (!(await scanJobReconfigureVerification(job,input,now,checkTeamSoclo))) return false;
      break;
    default: scanJobFail('invalid-request');
  }
  scanJobSchedule(job,now);
  return true;
}

function scanJobDraftRows(reviewed,draft,key) {
  const rows = [...reviewed], seen = new Set(reviewed.map(key));
  for (const row of draft) {
    const id = key(row);
    if (seen.has(id)) continue;
    seen.add(id);
    rows.push({...row,verification:{status:'needs_review',issues:[]}});
  }
  return rows;
}

function scanJobResultPayload(task,reviewed,draft) {
  const document = reviewed || draft;
  if (!document?.payload) return {questions:[],groups:[],answer_key:[],warnings:[],missing:true};
  const result = JSON.parse(document.payload);
  if (!reviewed || !draft?.payload || task.stage==='done') return result;
  const extracted = JSON.parse(draft.payload);
  return {...result,
    questions:scanJobDraftRows(result.questions || [],extracted.questions || [],row=>row.source_page+'/'+String(row.question_number).trim()),
    groups:scanJobDraftRows(result.groups || [],extracted.groups || [],group=>group.source_page+'/'+group.from+'/'+group.to),
  };
}

/** @param {*} db
 * @param {string} uid
 * @param {*} input
 * @param {number} [now]
 * @param {{checkTeamSoclo?: () => boolean | Promise<boolean>}} [options]
 */
export async function transactScanJob(db, uid, input, now = Date.now(), {checkTeamSoclo=()=>false} = {}) {
  if (!input || !uid) scanJobFail('invalid-request');
  const {action,id} = input;
  if (action==='create') return scanJobCreate(db,uid,input,now);
  if (action==='list') return db.runTransaction(async tx=>(await tx.list(db.doc(scanJobRoot),
    {field:'owner',value:uid,limit:80})).sort((a,b)=>b.data.updatedAt-a.data.updatedAt).map(row=>scanJobSummary(row.data,now)));
  if (typeof id!=='string' || !scanJobAsset.test(id)) scanJobFail('invalid-request');
  const paths = scanJobPaths(db,id);
  return db.runTransaction(async tx=>{
    const job = await scanJobGet(tx,paths.job);
    if (!job || job.owner!==uid) scanJobFail('scan-job-not-found');
    const legacyTargets = ['get','retry'].includes(action) ? await scanJobLegacyTargets(tx,paths,job) : new Map();
    if (action==='get') return scanJobSummary(job,now,legacyTargets);
    if (action==='result') {
      if (!scanJobInt(input.page,job.start,job.end)) scanJobFail('invalid-request');
      const task = job.tasks[input.page-job.start];
      const [result,staged,draft] = await tx.getAll(paths.result(input.page),paths.input(input.page),paths.extracted(input.page));
      const reviewed = result.data(), manifest = staged.data();
      const payload = scanJobResultPayload(task,reviewed,draft.data());
      return {...payload,answer_key:reviewed ? payload.answer_key || [] : [],
        warnings:[...new Set([...(payload.warnings || []),...(payload.audit || []),
        ...(task.duplicatePage ? ['Có câu trùng bản chép ở trang '+task.duplicatePage+'. Đối chiếu PDF gốc.'] : [])])],
        sourceAssetId:manifest?.assetId ?? null,source_page:input.page,pageStatus:task.stage};
    }
    const changed = action==='stage' ? await scanJobStage(tx,paths,job,input) : await scanJobControl(job,input,now,legacyTargets,checkTeamSoclo);
    if (changed) {
      job.updatedAt = now;
      tx.set(paths.job,job);
    }
    return scanJobSummary(job,now);
  });
}

export async function handleScanJobs(request,env,reply) {
  if (request.method!=='POST') return reply({ok:false,error:'method-not-allowed'},405);
  try {
    const uid = await verifiedUid(request,env);
    const user = await readDocument(env,'users/'+uid);
    if (!user || user.status==='banned' || (uid!==OWNER_UID && user.role!=='admin')) scanJobFail('admin-required');
    const input = await researchBody(request,scanJobBodyLimit);
    if (env.RESEARCH_SCAN_JOBS!=='1' && !['list','get','result','pause','cancel'].includes(input?.action)) scanJobFail('scan-job-disabled');
    let teamSocloConfigured;
    const checkTeamSoclo = async () => {
      if (teamSocloConfigured!==undefined) return teamSocloConfigured;
      const config = await readDocument(env,aiConfigPath);
      teamSocloConfigured = Boolean(await aiResearchCredential(env,'teamsoclo',config).catch(()=>null));
      return teamSocloConfigured;
    };
    return reply({ok:true,result:await transactScanJob(firestore(env),uid,input,Date.now(),{checkTeamSoclo})});
  } catch (error) {
    const code = error.code || error.message;
    return reply({ok:false,error:Object.hasOwn(scanJobStatuses,code) ? code : 'database-error'},scanJobStatuses[code] || 503);
  }
}
