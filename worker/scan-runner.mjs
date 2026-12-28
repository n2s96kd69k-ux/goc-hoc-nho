import {firestore, scanWorkerEnvironment} from './transport.mjs';
import {hash as bankSolveHash,digest as bankSolveDigest} from '../js/research/model.mjs';
import {hasBrokenPdfGlyph} from '../js/research/pdf-content.mjs';
import {runBankScanJobStage} from './research-bank-ai.mjs';
import {runBankScanSolveStage,compareBankScanAnswers,bankSolveRawLatex} from './bank-solver.mjs';
import {scanJobRoot,scanJobIdle,scanJobPaths,scanJobLog,scanJobSchedule} from './scan-jobs.mjs';

const scanRunLeaseMs = 240000;
const scanRunFinished = new Set(['done','review','failed']);
const scanRunRepairable = ['solve','answer_verify','classify'];
const scanRunPause = new Set(['bank-ai-key','bank-ai-credits','bank-ai-disabled','bank-ai-model','bank-ai-limit',
  'bank-ai-provider-changed','bank-ai-verifier-changed','bank-solve-provider-changed','bank-solve-provider','bank-solve-verifier',
  'ai-config-key','configuration-error','service-auth-failed','bank-ai-region']);
const scanRunTemporary = new Set(['bank-ai-timeout','bank-ai-quota','bank-ai-connect','bank-ai-provider','bank-ai-incomplete',
  'bank-ai-response-format','bank-ai-worker-timeout','bank-ai-client-timeout','bank-ai-upstream-timeout',
  'bank-ai-overloaded','bank-ai-output-limit','bank-ai-truncated','bank-ai-malformed-json','bank-solve-timeout','bank-solve-unavailable','bank-solve-format','database-error']);
const scanRunStatusRetry = new Set([408,429,500,502,503,504]);
const scanRunEmpty = () => ({questions:[],groups:[],answer_key:[],warnings:[],verification_provider:null});
const scanRunRead = async (tx,path) => (await tx.get(path)).data() || null;
const scanRunPayload = snapshot => snapshot?.payload ? JSON.parse(snapshot.payload) : scanRunEmpty();
const scanRunKey = row => row.source_page+'/'+String(row.question_number).trim();
const scanRunUnknownTokenReserve = 32000;
const scanRunRemaining = job=>Math.max(0,job.maxTokens-job.tokens-(job.unknownTokenReserve || 0));
const scanRunPaid = stage => !['audit','retry-questions'].includes(stage);

function scanRunPut(tx,path,data) {
  const payload = JSON.stringify(data);
  if (new TextEncoder().encode(payload).length>850000) throw Error('scan-job-result-too-large');
  tx.set(path,{payload});
}

const scanRunPhases = ['extract','verify','solve','answer_verify','classify','audit'];
const scanRunPhase = task => task.stage==='questions' ? task.nextQuestionStage || 'solve' :
  task.stage==='retry-questions' ? 'solve' : task.stage;

function scanRunTask(job, now) {
  return job.tasks.filter(task=>task.uploaded && !scanRunFinished.has(task.stage) && (task.due || 0)<=now)
    .sort((a,b)=>Number(b.retryReason==='bank-ai-limit')-Number(a.retryReason==='bank-ai-limit') ||
      (a.lastServedAt || 0)-(b.lastServedAt || 0) ||
      scanRunPhases.indexOf(scanRunPhase(a))-scanRunPhases.indexOf(scanRunPhase(b)) ||
      (b.priority || 0)-(a.priority || 0) || a.page-b.page)[0];
}

function scanRunScopeId(mode,index) {
  return mode+':'+index;
}

function scanRunScopePlan(task,manifest,checkpoint,now) {
  const legacyTargets = manifest.preferTargets===undefined && (task.attempts>0 || task.batch || task.lost) &&
    manifest.targets.length>0 && manifest.targets.length<12 && new Set(manifest.targets.map(item=>item.question_number)).size===manifest.targets.length;
  const mode = task.mode || ((manifest.preferTargets || legacyTargets) && manifest.targets.length ? 'targets' :
    manifest.keyPage ? 'keys' : manifest.preferTargets===false && manifest.regions.length ? 'layout' : 'page');
  const repaired = task.repairRequested===true;
  let scopes = checkpoint.scopes || {};
  if (repaired && (mode==='regions' || mode==='targets')) {
    // Successful crops are kept in the draft. Only failed or unvisited crops become eligible again.
    scopes = Object.fromEntries(Object.entries(scopes).map(([id,value])=>[id,
      value.status==='done' ? value : {...value,status:'retry',due:0,attempts:0}]));
  }
  const choices = mode==='targets' ? manifest.targets : mode==='regions' ?
    (checkpoint.regionIndexes?.length ? checkpoint.regionIndexes : manifest.regions.map((_,i)=>i)).map(i=>manifest.regions[i]) : [];
  const labels = task.targetLabels || null;
  const list = choices.map((slice,i)=>({slice,index:i,id:scanRunScopeId(mode,i),prior:scopes[scanRunScopeId(mode,i)]}))
    .filter(item=>(mode!=='targets' || !labels || labels.includes(item.slice.question_number)) &&
      (item.index>=(task.part || 0) || item.prior || repaired));
  const pending = list.filter(item=>!['done','failed'].includes(item.prior?.status));
  const eligible = pending.filter(item=>(item.prior?.due || 0)<=now);
  eligible.sort((a,b)=>(a.prior?.attempts || 0)-(b.prior?.attempts || 0) || a.index-b.index);
  return {mode,scopes,choices,pending,item:eligible[0]};
}

async function scanRunClaim(db, now) {
  const token = crypto.randomUUID();
  return db.runTransaction(async tx=>{
    const global = scanJobPaths(db,'_').lease;
    const lock = await scanRunRead(tx,global);
    if (lock?.expires>now) return null;
    const [candidate] = await tx.list(db.doc(scanJobRoot),{field:'nextRun',operator:'LESS_THAN_OR_EQUAL',
      value:now,orderField:'nextRun',limit:1});
    if (!candidate) return null;
    const job = candidate.data;
    job.schemaVersion = 2;
    const paths = scanJobPaths(db,job.id);
    if (job.lease) {
      const interrupted = job.tasks.find(task=>task.page===job.activePage);
      scanJobLog(job,{page:job.activePage,stage:interrupted?.stage,code:'scan-job-interrupted'});
      job.retryCount++;
      if (job.activePaid!==false) {
        job.unknownTokenCalls = (job.unknownTokenCalls || 0)+1;
        job.unknownTokenReserve = (job.unknownTokenReserve || 0)+Math.min(scanRunUnknownTokenReserve,scanRunRemaining(job));
      }
      job.lease = null;
      if (!job.options.autoResume && !job.resumeRequested) {
        job.status = 'paused';
        job.nextRun = scanJobIdle;
        tx.set(paths.job,job);
        return null;
      }
      if (interrupted) {
        interrupted.lost = (interrupted.lost || 0)+1;
        if (interrupted.lost>=3) {
          interrupted.resumeStage = interrupted.stage;
          interrupted.stage = 'failed';
        }
      }
    }
    const task = scanRunTask(job,now);
    if (!task) {
      scanJobSchedule(job,now);
      tx.set(paths.job,job);
      return null;
    }
    let manifest, checkpoint = {}, plan;
    const [inputDoc,checkpointDoc,draftDoc,resultDoc] = await tx.getAll(paths.input(task.page),paths.checkpoint(task.page),
      ...(task.stage==='extract' ? [] : [paths.extracted(task.page),paths.result(task.page)]));
    manifest = inputDoc.data();
    checkpoint = checkpointDoc.data() || {};
    const draft = scanRunPayload(draftDoc?.data()), result = scanRunPayload(resultDoc?.data());
    if (task.stage==='verify' && task.verifyIndividual && task.repairRequested) {
      const verified = scanRunVerifyItems(draft).filter(item=>scanRunVerifiedItem(item,result)).map(item=>item.key);
      checkpoint.verification = Object.fromEntries(Object.entries(checkpoint.verification || {})
        .filter(([key,state])=>state.status==='done' && verified.includes(key)));
      tx.set(paths.checkpoint(task.page),checkpoint);
      task.repairRequested = false;
    }
    if (task.stage==='extract' && manifest) {
      if (task.part && !checkpoint.scopes && ['regions','targets'].includes(task.mode)) {
        const source = task.mode==='regions' ? manifest.regions : manifest.targets;
        const scopeIds = source.map((item,i)=>({item,i})).filter(({item})=>
          task.mode!=='targets' || !task.targetLabels || task.targetLabels.includes(item.question_number));
        if (!task.coverageIssue) checkpoint.scopes = Object.fromEntries(scopeIds.slice(0,task.part).map(({item,i})=>
          [scanRunScopeId(task.mode,i),{status:'done',attempts:1,assetId:item.assetId,question:item.question_number || '',strategy:task.mode}]));
        task.part = 0;
      }
      plan = scanRunScopePlan(task,manifest,checkpoint,now);
      // A page-sized image already failed or missed the deadline. Do not spend another
      // full call on the remaining full-width bands when a narrower crop is uploaded.
      if (scanRunMoveOn.has(task.retryReason) && plan.mode==='regions' &&
          scanRunSkipWideRegions(checkpoint,manifest,task.retryReason)) {
        plan = scanRunScopePlan(task,manifest,checkpoint,now);
      }
      task.mode = plan.mode;
    }
    const verifyItem = task.stage==='verify' && task.verifyIndividual ? scanRunNextVerify(checkpoint,draft,result) : null;
    const nextQuestion = task.stage==='questions' ? scanRunQuestion(job,result) : null;
    const paid = scanRunPaid(task.stage) && !(plan && ['regions','targets'].includes(plan.mode) && !plan.item) &&
      !(task.stage==='verify' && task.verifyIndividual && !verifyItem) && !(task.stage==='questions' && (!nextQuestion || nextQuestion.stage==='waiting_source'));
    if (paid && (job.calls>=job.maxCalls || !scanRunRemaining(job))) {
      job.status = 'paused';
      job.nextRun = scanJobIdle;
      scanJobLog(job,{page:task.page,stage:task.stage,code:'scan-job-budget'});
      tx.set(paths.job,job);
      return null;
    }
    const expires = now+scanRunLeaseMs;
    job.resumeRequested = false;
    job.lease = token;
    job.leaseStarted = now;
    job.leaseExpires = expires;
    job.activePage = task.page;
    job.activePaid = paid;
    job.activeStage = plan?.mode==='layout' ? 'layout' : plan?.mode==='keys' ? 'answer_key' : plan?.mode==='shared' ? 'shared' : nextQuestion?.stage || scanRunPhase(task);
    job.activeQuestion = plan?.item?.slice.question_number || verifyItem?.question || task.nextQuestion || '';
    job.activeProvider = task.stage==='verify' ? job.options.verifier :
      job.activeStage==='answer_verify' ? job.options.solverVerifierProvider :
      task.stage==='questions' ? job.options.solverProvider : task.stage==='extract' ? job.options.provider : null;
    const role = ['layout','shared','answer_key'].includes(job.activeStage) ? 'extract' : job.activeStage;
    const lastProvider = job.stageProviders?.[role];
    job.activeModel = lastProvider?.provider===job.activeProvider ? lastProvider?.model || null : null;
    job.activeAttempt = (plan?.item?.prior?.attempts || task.attempts || 0)+1;
    task.lastAttemptAt = task.lastServedAt = Math.max(now,(job.lastServedAt || 0)+1);
    job.lastServedAt = task.lastServedAt;
    job.updatedAt = now;
    job.nextRun = expires;
    job.status = 'running';
    if (paid) job.calls++;
    tx.set(paths.job,job);
    tx.set(global,{id:job.id,token,expires});
    return {job,task,token,paid,manifest,plan,draft,result,verifyItem,nextQuestion,layout:checkpoint.layout};
  });
}

function scanRunRowQuality(row) {
  const blocks = [row.content_blocks,...Object.values(row.option_blocks || {})].flat().filter(Boolean);
  const mathValid = blocks.every(block=>{
    if (block.type!=='math') return !hasBrokenPdfGlyph(block.text);
    try { bankSolveRawLatex(block.latex); return true; } catch { return false; }
  });
  const choices = Object.values(row.option_blocks || {}).filter(items=>items.some(block=>block?.type!=='line_break')).length;
  const needsChoices = ['choice','multi_choice','true_false'].includes(row.question_type);
  const imagesValid = blocks.filter(block=>block.type==='image').every(block=>block.region);
  const complete = mathValid && imagesValid && row.content_blocks?.length>0 && row.source_bbox?.length>0 &&
    (!needsChoices || choices>=4) && ![row.question_text,row.question_latex,...Object.values(row.options || {})].some(hasBrokenPdfGlyph);
  return [Number(Boolean(complete)),Number(scanRunApproved(row)),Number(row.extraction_status==='extracted'),
    Number(mathValid),Number(imagesValid),choices,-(row.verification?.issues?.length || 0),-(row.warnings?.length || 0)];
}

function scanRunSignature(row) {
  return JSON.stringify([row.question_type,row.content_blocks,row.option_blocks,row.shared_group,row.shared_context,row.source_bbox]);
}

function scanRunMerge(left,right,replaceWarnings=false) {
  const rows = new Map(left.questions.map(row=>[scanRunKey(row),row]));
  const incoming = right.questions || [];
  const warnings = new Set([...(replaceWarnings ? [] : left.warnings),...(right.warnings || [])]);
  if (new Set(incoming.map(scanRunKey)).size<incoming.length) warnings.add('Có nhiều bản chép cùng số câu và trang nguồn. Đối chiếu đề gốc.');
  for (const row of incoming) {
    const key = scanRunKey(row), old = rows.get(key);
    if (!old) { rows.set(key,row); continue; }
    const previousQuality = scanRunRowQuality(old), currentQuality = scanRunRowQuality(row);
    const firstDifference = currentQuality.findIndex((score,i)=>score!==previousQuality[i]);
    const changed = scanRunSignature(old)!==scanRunSignature(row);
    if (firstDifference>=0 && currentQuality[firstDifference]<previousQuality[firstDifference]) continue;
    // Keep the canonical crop for the chosen transcription. Combining boxes from overlapping regions
    // can cause one question to inherit the adjacent question's source or context.
    rows.set(key,changed ? {...row,scan_data_version:(old.scan_data_version || 1)+1} : {...old,...row});
  }
  const groups = new Map(left.groups.map(group=>[`${group.source_page}/${group.from}/${group.to}`,group]));
  for (const group of right.groups || []) {
    const id = `${group.source_page}/${group.from}/${group.to}`, previous = groups.get(id);
    if (!previous || (group.verification?.status==='verified' && !group.warnings?.length) ||
      (previous.verification?.status!=='verified' && (group.warnings?.length || 0)<=(previous.warnings?.length || 0))) groups.set(id,group);
  }
  const keys = new Map([...left.answer_key,...(right.answer_key || [])].map(key=>
    [`${key.question_number}/${key.answer}/${key.region.page}`,key]));
  return {questions:[...rows.values()].sort((a,b)=>String(a.question_number).localeCompare(String(b.question_number),'vi',{numeric:true})),
    groups:[...groups.values()],answer_key:[...keys.values()],warnings:[...warnings].slice(0,80),
    verification_provider:right.verification_provider ?? left.verification_provider ?? null,
    ...(right.verification_mode || left.verification_mode ? {verification_mode:right.verification_mode || left.verification_mode} : {})};
}

function scanRunPartition(raw,page,context=[],target='') {
  return {...scanRunEmpty(),questions:(raw.questions || []).filter(row=>row.source_page===page).map(row=>
    ({...row,scan_question_id:scanRunKey(row)})),groups:(raw.groups || []).filter(group=>group.source_page===page ||
    (Number(target)>=group.from && Number(target)<=group.to &&
      context.some(item=>item.kind==='shared' && item.page===group.source_page))),
    answer_key:(raw.answer_key || []).filter(key=>key.region?.page===page),warnings:raw.warnings || []};
}

function scanRunRelated(result,row) {
  const number = Number(row.question_number), reference = row.shared_group;
  return result.groups.find(group=>reference ?
    group.from===reference.from && group.to===reference.to && group.source_page===reference.source_page :
    number>=group.from && number<=group.to && group.source_page<=row.source_page);
}

async function scanRunQuestionGroup(db,paths,job,task,result,row) {
  const local = scanRunRelated(result,row);
  if (local) {
    if (local.verification?.status==='needs_review' || local.warnings?.length || !result.verification_provider) throw Error('bank-solve-review');
    return local;
  }
  const number = Number(row.question_number);
  const referencePage = row.shared_group?.source_page;
  const previous = job.tasks.findLast(item=>item.page<task.page && (referencePage ? item.page===referencePage :
    item.groupRanges?.some(range=>number>=(range.from ?? range[0]) && number<=(range.to ?? range[1]))));
  if (!previous) {
    if (row.shared_group || row.shared_context || row.question_type==='shared') throw Error('bank-solve-review');
    return null;
  }
  const source = await db.runTransaction(tx=>scanRunRead(tx,paths.result(previous.page)));
  const data = scanRunPayload(source);
  const group = scanRunRelated(data,row);
  if (!group || !data.verification_provider || data.warnings.length || group.warnings?.length || group.verification?.status==='needs_review') throw Error('bank-solve-review');
  return group;
}

const scanRunApproved = row=>row.extraction_status==='extracted' && row.verification?.status==='verified' &&
  !(row.verification.issues || []).length;

function scanRunQuestion(job,data) {
  const eligible = data.questions.map((row,index)=>({row,index})).filter(({row})=>scanRunApproved(row) && scanRunRowQuality(row)[0]);
  const stages = [['solve',job.options.solve,()=>true],
    ['answer_verify',job.options.solve && job.options.verify,state=>state.solve==='done'],
    ['classify',job.options.classify || job.options.difficulty,()=>true]];
  let waiting;
  for (const [stage,enabled,ready] of stages) {
    if (!enabled) continue;
    for (const {row,index} of eligible) {
      if (row.scan_steps?.[stage] || !ready(row.scan_steps || {})) continue;
      const page = row.shared_group?.source_page;
      const dependency = Number.isInteger(page) && page<row.source_page ? job.tasks[page-job.start] : null;
      if (dependency && ['extract','verify'].includes(dependency.stage) && !scanRunRelated(data,row)) {
        waiting ??= {index,stage:'waiting_source'};
        continue;
      }
      return {index,stage};
    }
  }
  return waiting || null;
}

async function scanRunReadInput(db,paths,numbers) {
  return db.runTransaction(async tx=>{
    const snapshots = await tx.getAll(...numbers.map(paths.input));
    return snapshots.map(item=>item.data());
  });
}

async function scanRunReadImages(db, paths, imageRefs) {
  const refs = [...new Set(imageRefs.map(ref=>ref.assetId))];
  const assets = await db.runTransaction(async tx=>{
    const documents = await tx.getAll(...refs.map(paths.asset));
    const records = documents.map(doc=>doc.data());
    if (records.some(asset=>!asset || !Number.isInteger(asset.chunks) || asset.chunks<1 || asset.chunks>4 ||
        !Number.isInteger(asset.size) || asset.size<1 || asset.size>1048576 || !['image/png','image/jpeg','image/webp'].includes(asset.mime))) {
      throw Error('scan-job-input');
    }
    const parts = await tx.getAll(...records.flatMap((asset,index)=>Array.from({length:asset.chunks},(_,part)=>paths.part(refs[index],part))));
    let offset = 0;
    return records.map(asset=>{
      const base64 = parts.slice(offset,offset+asset.chunks).map(part=>part.data()?.base64 || '').join('');
      offset += asset.chunks;
      return {base64,mime:asset.mime,size:asset.size};
    });
  });
  const byId = new Map();
  for (const [index,asset] of assets.entries()) {
    if (asset.base64.length!==4*Math.ceil(asset.size/3) || !/^[A-Za-z0-9+/]+={0,2}$/u.test(asset.base64)) throw Error('scan-job-input');
    const decoded = atob(asset.base64), bytes = new Uint8Array(decoded.length);
    for (let byte=0; byte<decoded.length; byte++) bytes[byte] = decoded.charCodeAt(byte);
    if (bytes.length!==asset.size || await bankSolveDigest(bytes)!==refs[index]) throw Error('scan-job-input');
    byId.set(refs[index],{mime:asset.mime,base64:asset.base64});
  }
  return imageRefs.map(({assetId,...ref})=>({...ref,...byId.get(assetId)}));
}

function scanRunPageRange(job,task,raw) {
  const numbers = new Set([task.page]);
  for (const row of [...raw.questions,...raw.groups]) {
    const sharedPage = row.shared_group?.source_page;
    if (Number.isInteger(sharedPage) && sharedPage>=job.start && sharedPage<=job.end) numbers.add(sharedPage);
    for (const box of row.source_bbox || []) if (Number.isInteger(box.page) && box.page>=job.start && box.page<=job.end) numbers.add(box.page);
  }
  return [...numbers].sort((a,b)=>a-b).slice(0,3);
}

const scanRunOverlaps = (a,b)=>a.x<b.x+b.w && a.x+a.w>b.x && a.y<b.y+b.h && a.y+a.h>b.y;

async function scanRunDetectedContinuation(db,paths,job,task,checkpoint,slice) {
  if (!slice || task.page>=job.end) return [];
  const continuation = checkpoint.layout?.find(item=>item.kind==='question' && item.continues && scanRunOverlaps(item.region,slice));
  if (!continuation) return [];
  const [next] = await scanRunReadInput(db,paths,[task.page+1]);
  if (!next) return [];
  const top = next.regions.filter(box=>box.y<0.2 && box.x<slice.x+slice.w && box.x+box.w>slice.x)
    .sort((a,b)=>a.y-b.y || Math.abs(a.x-slice.x)-Math.abs(b.x-slice.x)).slice(0,2);
  return (top.length ? top : [{assetId:next.assetId,x:0,y:0,w:1,h:1}])
    .map(box=>({...box,page:next.number,kind:'continuation'}));
}

function scanRunContextImages(manifest,extraction) {
  const labels = new Set(extraction.questions.map(row=>String(row.question_number)));
  const matchesGroup = (target,group)=>Number(target.question_number)>=group.from && Number(target.question_number)<=group.to;
  const contexts = (manifest?.targets || []).filter(target=>labels.has(target.question_number) ||
    extraction.groups.some(group=>matchesGroup(target,group))).flatMap(target=>target.context || []);
  return [...new Map(contexts.map(({page,assetId,x,y,w,h,kind})=>
    [page+'/'+assetId,{number:page,assetId,kind,region:{page,x,y,w,h}}])).values()].slice(0,4);
}

function scanRunVerifyItems(draft) {
  return [
    ...draft.groups.map((item,index)=>({key:'group:'+index,question:'',extraction:{...scanRunEmpty(),groups:[item]}})),
    ...draft.questions.map((item,index)=>({key:'verify:'+index,question:item.question_number,
      extraction:{...scanRunEmpty(),questions:[item],groups:[scanRunRelated(draft,item)].filter(Boolean)}})),
    ...Array.from({length:Math.ceil(draft.answer_key.length/20)},(_,index)=>({key:'answer-key:'+index,question:'',
      extraction:{...scanRunEmpty(),answer_key:draft.answer_key.slice(index*20,(index+1)*20)}})),
  ];
}

function scanRunVerifiedItem(item,result) {
  const {questions,groups,answer_key} = item.extraction;
  return questions.every(wanted=>result.questions.some(row=>scanRunKey(row)===scanRunKey(wanted) &&
      scanRunApproved(row) && scanRunSignature(row)===scanRunSignature(wanted))) &&
    groups.every(wanted=>result.groups.some(group=>group.source_page===wanted.source_page &&
      group.from===wanted.from && group.to===wanted.to && group.verification?.status==='verified' &&
      scanRunSignature(group)===scanRunSignature(wanted))) &&
    answer_key.every(wanted=>result.answer_key.some(key=>key.question_number===wanted.question_number &&
      key.answer===wanted.answer && JSON.stringify(key.region)===JSON.stringify(wanted.region)));
}

function scanRunNextVerify(checkpoint,draft,result) {
  return scanRunVerifyItems(draft).find(item=>!checkpoint.verification?.[item.key] && !scanRunVerifiedItem(item,result));
}

function scanRunVerificationOutcome(extraction,result,item) {
  const count = (rows,confirmed)=>({input:rows.length,accepted:confirmed,needsReview:rows.length-confirmed});
  const scope = !item ? 'page' : item.question ? 'question' : item.key.startsWith('group:') ? 'group' : 'answer_key';
  const questions = extraction.questions.filter(wanted=>result.questions.some(row=>
    scanRunKey(row)===scanRunKey(wanted) && scanRunApproved(row))).length;
  const groups = extraction.groups.filter(wanted=>result.groups.some(group=>
    group.source_page===wanted.source_page && group.from===wanted.from && group.to===wanted.to &&
    group.verification?.status==='verified' && !group.verification.issues?.length && !group.warnings?.length)).length;
  const answerKey = extraction.answer_key.filter(wanted=>result.answer_key.some(key=>
    key.question_number===wanted.question_number && key.answer===wanted.answer &&
    JSON.stringify(key.region)===JSON.stringify(wanted.region))).length;
  return {scope,questions:count(extraction.questions,questions),groups:count(extraction.groups,groups),
    answerKey:count(extraction.answer_key,answerKey)};
}

async function scanRunWork(db,env,claim,providers,signal) {
  const {job,task,manifest,plan,draft,result} = claim, paths=scanJobPaths(db,job.id);
  const stage = task.stage;
  const remainingTokens = scanRunRemaining(job);
  const scopeInfo = {attempt:job.activeAttempt,mode:task.mode,batchSize:1};
  if (stage==='extract') {
    if (!manifest || !plan) throw Error('scan-job-input');
    const scoped = ['regions','targets'].includes(plan.mode);
    if (scoped && !plan.item) return {idleScope:true,usage:{calls:0,tokens:0}};
    const slice = plan.item?.slice;
    const region = slice ? {page:task.page,x:slice.x,y:slice.y,w:slice.w,h:slice.h} : null;
    const target = slice?.question_number ? {source_page:task.page,question_number:slice.question_number,source_bbox:[region]} : null;
    const context = (slice?.context || []).filter(item=>item.page>=1 && item.page<=job.end);
    if (!context.some(item=>item.kind==='continuation') && plan.mode==='regions') {
      context.push(...await scanRunDetectedContinuation(db,paths,job,task,{layout:claim.layout},slice));
    }
    const refs = [{number:task.page,assetId:slice?.assetId || manifest.assetId},...context.map(({page,assetId,x,y,w,h,kind})=>
      ({number:page,assetId,kind,region:{page,x,y,w,h}}))];
    const [page,...contextPages] = await scanRunReadImages(db,paths,refs);
    const visionStage = plan.mode==='layout' ? 'layout' : plan.mode==='keys' ? 'answer_key' : plan.mode==='shared' ? 'shared' : stage;
    const upstream = await providers.vision(env,{stage:visionStage,options:job.options,pages:[page],contextPages,through:task.page,target,
      remainingTokens,signal,scope:{...scopeInfo,...(region && {region}),outputTokens:plan.item?.prior?.outputTokens || task.outputTokens || undefined}});
    if (target && !upstream.result.questions?.some(row=>scanRunKey(row)===scanRunKey(target))) {
      throw Object.assign(Error('scan-job-target-missing'),{usage:upstream.usage,diagnostics:upstream.diagnostics});
    }
    return {data:upstream.result,usage:upstream.usage,diagnostics:upstream.diagnostics};
  }
  if (stage==='verify') {
    const item = claim.verifyItem;
    if (task.verifyIndividual && !item) return {data:result,individualFinished:true,usage:{calls:0,tokens:0}};
    const extraction = item?.extraction || draft;
    const numbers = scanRunPageRange(job,task,extraction);
    const contextual = scanRunContextImages(manifest,extraction);
    const refs = await scanRunReadInput(db,paths,numbers);
    const images = await scanRunReadImages(db,paths,[...refs,...contextual]);
    const pages = images.slice(0,refs.length), contextPages = images.slice(refs.length);
    const row = item?.question && extraction.questions[0];
    const target = row ? {source_page:task.page,question_number:row.question_number,source_bbox:row.source_bbox || []} : null;
    try {
      const upstream = await providers.vision(env,{stage,options:job.options,pages,contextPages,through:task.page,extraction,target,signal,remainingTokens,
        scope:{...scopeInfo,mode:task.verifyIndividual ? 'individual' : 'page',batchSize:extraction.questions.length,outputTokens:task.outputTokens || undefined}});
      return {data:upstream.result,usage:upstream.usage,diagnostics:upstream.diagnostics,verifyItem:item,
        individualFinished:!task.verifyIndividual,verificationOutcome:scanRunVerificationOutcome(extraction,upstream.result,item)};
    } catch (error) { throw Object.assign(error,{verifyItem:item}); }
  }
  if (stage==='questions') {
    const next = claim.nextQuestion;
    if (!next || next.stage==='waiting_source') return {data:result,usage:{calls:0,tokens:0}};
    const row = result.questions[next.index];
    try {
      const group = await scanRunQuestionGroup(db,paths,job,task,result,row);
      const plan = job.options;
      const key = await bankSolveHash(JSON.stringify([3,next.stage,plan.verificationMode || 'independent',
        next.stage==='answer_verify' ? plan.solverVerifierProvider : plan.solverProvider,plan.detailed,plan.classify,plan.difficulty,
        row.scan_question_id || scanRunKey(row),
        row.content_blocks,row.option_blocks,row.shared_group,row.shared_context,group?.content_blocks,
        next.stage==='answer_verify' ? [row.solver?.provider,row.solver?.answer,row.scan_verify_epoch || 0,row.scan_verify_rounds || 0] : null]));
      const cache = paths.solved(key);
      const cached = await db.runTransaction(tx=>scanRunRead(tx,cache));
      if (cached) return {data:result,update:cached.result,step:next,usage:{calls:0,tokens:0}};
      const numbers = scanRunPageRange(job,task,{questions:[row],groups:group ? [group] : []});
      const pages = await scanRunReadImages(db,paths,await scanRunReadInput(db,paths,numbers));
      const upstream = await providers.solve(env,{stage:next.stage,options:job.options,row,group,pages,solution:row.solver,signal,remainingTokens,scope:{attempt:job.activeAttempt,mode:'individual',batchSize:1}});
      if (['solved','classified'].includes(upstream.result.status)) {
        await db.runTransaction(async tx=>tx.set(cache,{result:upstream.result})).catch(()=>{});
      }
      return {data:result,update:upstream.result,step:next,usage:upstream.usage,diagnostics:upstream.diagnostics};
    } catch (error) { throw Object.assign(error,{scanStep:next}); }
  }

  const present = new Set(result.questions.filter(row=>row.extraction_status==='extracted').map(row=>String(row.question_number).trim()));
  const expected = (manifest?.targets || []).map(target=>target.question_number);
  const missingLabels = [...new Set(expected.filter(label=>!present.has(label)))];
  const identities = stage==='audit' ? await Promise.all(result.questions.filter(row=>(row.question_text || row.question_latex) &&
    ![row.content_blocks,...Object.values(row.option_blocks || {})].flat().some(block=>block?.type==='image'))
    .map(row=>bankSolveHash(JSON.stringify([row.question_number,row.question_text,row.question_latex,
      row.shared_context,row.options,scanRunRelated(result,row)?.text || ''])))) : [];
  return {data:result,missingLabels,identities:[...new Set(identities)],usage:{calls:0,tokens:0}};
}

function scanRunCountExtracted(task,draft) {
  task.extracted = draft.questions.filter(row=>row.extraction_status==='extracted').length;
}

function scanRunSaveDraft(tx,paths,task,draft) {
  scanRunPut(tx,paths.extracted(task.page),draft);
  scanRunCountExtracted(task,draft);
}

function scanRunSummary(task,data) {
  task.sourceVerified = data.questions.filter(scanRunApproved).length;
  task.solved = data.questions.filter(row=>row.scan_steps?.solve==='done').length;
  task.verified = data.questions.filter(row=>row.solver?.status==='verified').length;
  task.classified = data.questions.filter(row=>row.scan_steps?.classify==='done').length;
  task.groupRanges = data.groups.slice(0,20).map(({from,to})=>({from,to}));
}

function scanRunAdvanceQuestionStage(job,task,data,now) {
  if (task.verificationRepair && task.stage==='verify') {
    task.stage = 'retry-questions';
    return;
  }
  const next = scanRunQuestion(job,data);
  task.stage = next ? 'questions' : 'audit';
  task.nextQuestionStage = next?.stage || '';
  task.nextQuestion = next ? data.questions[next.index].question_number : '';
  if (next?.stage==='waiting_source') task.due = now+15000;
}

function scanRunAudit(job,task,data) {
  const issues = [];
  if (task.coverageIssue) issues.push('Một phần của trang chưa được đối chiếu đầy đủ.');
  if (!data.verification_provider || data.warnings.length) issues.push('Trang còn cảnh báo trích xuất hoặc kiểm định nguồn.');
  const labels = new Set();
  for (const row of data.questions) {
    const label = scanRunKey(row), where = 'Câu '+row.question_number;
    const values = [row.question_text,row.question_latex,...Object.values(row.options || {})];
    const missingChoices = ['choice','multi_choice','true_false'].includes(row.question_type) &&
      Object.values(row.option_blocks || {}).filter(items=>items.some(item=>item.type!=='line_break')).length<4;
    const missingImage = [row.content_blocks,...Object.values(row.option_blocks || {})].flat().some(item=>item?.type==='image' && !item.region);
    if (labels.has(label) || !scanRunApproved(row) || !(row.content_blocks || []).length || !(row.source_bbox || []).length ||
        missingChoices || missingImage || !scanRunRowQuality(row)[0] || values.some(hasBrokenPdfGlyph)) issues.push(where+' cần kiểm duyệt nội dung trên ảnh gốc.');
    if (job.options.solve && row.scan_steps?.solve!=='done') issues.push(where+' chưa giải thành công.');
    if (job.options.solve && job.options.verify && row.solver?.status!=='verified') issues.push(where+' chưa được kiểm chứng đáp án.');
    if ((job.options.classify || job.options.difficulty) && row.scan_steps?.classify!=='done') issues.push(where+' chưa phân loại xong.');
    labels.add(label);
  }
  return [...new Set(issues)].slice(0,80);
}

function scanRunApplyAnswer(job,data,step,update,compare) {
  const row = data.questions[step.index];
  row.scan_steps ||= {};
  if (step.stage==='classify') {
    row.scan_steps.classify = update.status==='classified' ? 'done' : 'failed';
    row.solver = {...row.solver,subject:update.subject || '',topic:update.topic || '',difficulty:update.difficulty || ''};
    return;
  }
  if (step.stage==='solve') {
    row.scan_steps.solve = update.status==='solved' ? 'done' : 'failed';
    row.solver = {...row.solver,...update};
    return;
  }
  const matched = Boolean(update.answer && compare(row.solver?.answer,update.answer,row.question_type));
  row.scan_verify_rounds = (row.scan_verify_rounds || 0)+1;
  if (matched) row.scan_steps.answer_verify = 'done';
  else if (!job.options.retry || row.scan_verify_rounds>=2) row.scan_steps.answer_verify = 'failed';
  row.solver = {...row.solver,status:matched ? 'verified' : 'needs_review',
    notes:matched ? update.notes || '' : 'Hai lượt giải chưa thống nhất. '+(update.notes || ''),
    ...(update.provider && {verifierProvider:update.provider}),...(update.model && {verifierModel:update.model}),
    ...(update.verificationMode && {verificationMode:update.verificationMode}),
    ...(update.verificationMethod && {verificationMethod:update.verificationMethod})};
}

function scanRunRecordScope(checkpoint,claim,state) {
  const {plan} = claim;
  checkpoint.scopes = plan.scopes;
  if (!plan.item) return;
  const {item} = plan;
  checkpoint.scopes[item.id] = {...state,assetId:item.slice.assetId,question:item.slice.question_number || '',
    attempts:(item.prior?.attempts || 0)+1,strategy:plan.mode};
}

function scanRunContinueExtraction(task,claim,checkpoint,draft,now) {
  const {manifest,plan} = claim;
  if (plan.mode==='regions' || plan.mode==='targets') {
    task.part = 0;
    // The current checkpoint already reset failed entries for a manual retry.
    task.repairRequested = false;
    const next = scanRunScopePlan(task,manifest,checkpoint,now);
    if (next.pending.length) {
      task.due = next.item ? 0 : Math.min(...next.pending.map(item=>item.prior.due));
      if (!next.item) task.retryReason = task.lastError = next.pending[0]?.prior?.code || 'scan-job-retry';
      return;
    }
    const failed = Object.entries(checkpoint.scopes || {}).filter(([,item])=>item.status==='failed');
    const recovered = new Set(draft.questions.filter(row=>row.extraction_status==='extracted').map(row=>String(row.question_number)));
    const failedTargets = failed.filter(([,item])=>item.strategy==='targets' && !recovered.has(item.question));
    const failedRegions = failed.some(([,item])=>item.strategy==='regions');
    if (failedTargets.length && plan.mode==='targets' && manifest.regions.length && !checkpoint.usedRegions) {
      checkpoint.usedRegions = true;
      task.mode = 'regions';
      task.targetLabels = null;
      return;
    }
    if (failedRegions && plan.mode==='regions' && manifest.targets.length && !checkpoint.usedTargets && !checkpoint.usedRegions) {
      checkpoint.usedTargets = true;
      task.mode = 'targets';
      task.targetLabels = manifest.targets.map(target=>target.question_number).filter(label=>!recovered.has(label));
      // Even with no missing labels, keep a region's coverage warning until its own recovery.
      return;
    }
    if (failedRegions || failedTargets.length) {
      task.coverageIssue = true;
      task.repairMode = failedRegions ? 'regions' : 'targets';
    } else if (!task.legacyCoverageUnknown) {
      task.coverageIssue = false;
      task.repairMode = '';
    }
  }
  task.extractionDone = !task.coverageIssue;
  task.stage = 'verify';
  task.verifyIndividual = false;
  checkpoint.verification = {};
  task.due = 0;
}

function scanRunVerifiedData(result,incoming,individual) {
  const old = individual ? result : {...result,answer_key:[]};
  const merged = scanRunMerge(old,incoming,!individual);
  const fresh = new Map(incoming.questions.map(row=>[scanRunKey(row),row]));
  merged.questions = merged.questions.map(row=>{
    const checked = fresh.get(scanRunKey(row));
    if (!checked || scanRunApproved(checked) || !scanRunApproved(row)) return row;
    // A newer independent check found a mismatch. Keep the original source linkage and
    // withhold the older answer until the text is confirmed again.
    const {solver,scan_steps,scan_verify_rounds,scan_verify_epoch,...unsafe} = row;
    return {...unsafe,verification:checked.verification || {status:'needs_review',issues:[]}};
  });
  return merged;
}

function scanRunAccept(tx,paths,job,task,work,context,compare,claim,now) {
  const stage = task.stage;
  const {draft,result,checkpoint} = context;
  if (stage==='extract') {
    const {plan} = claim;
    task.attempts = 0;
    task.due = 0;
    if (plan.mode==='layout') {
      const detected = work.data.regions || [];
      checkpoint.layout = detected;
      const questions = detected.filter(item=>item.kind==='question');
      const relevance = crop=>questions.filter(({region})=>scanRunOverlaps(region,crop)).length;
      // Visit likely question regions earlier, but still scan every prepared crop for missing
      // question numbers, figures and shared passages outside the reported boxes.
      checkpoint.regionIndexes = claim.manifest.regions.map((crop,index)=>({index,score:relevance(crop)}))
        .sort((a,b)=>b.score-a.score || a.index-b.index).map(item=>item.index);
      const meaningful = detected.filter(item=>item.kind!=='other');
      task.mode = meaningful.length && meaningful.every(item=>item.kind==='answer_key') ? 'keys' :
        meaningful.length && meaningful.every(item=>item.kind==='shared') ? 'shared' : 'regions';
      checkpoint.usedRegions = task.mode==='regions';
      return;
    }
    const merged = work.idleScope ? draft : scanRunMerge(draft,scanRunPartition(work.data,task.page,plan.item?.slice.context,plan.item?.slice.question_number),
      !['regions','targets'].includes(plan.mode));
    if (!work.idleScope) {
      scanRunRecordScope(checkpoint,claim,{status:'done',due:0,code:''});
      if (plan.item) {
        checkpoint.scopes[plan.item.id].warnings = work.data.warnings || [];
        merged.warnings = [...new Set(Object.values(checkpoint.scopes).flatMap(item=>item.warnings || []))].slice(0,80);
      }
      scanRunSaveDraft(tx,paths,task,merged);
    }
    scanRunContinueExtraction(task,claim,checkpoint,merged,now);
    return;
  }
  if (stage==='verify') {
    const data = work.individualFinished && task.verifyIndividual ? result : scanRunVerifiedData(result,work.data,task.verifyIndividual);
    task.outputTokens = 0;
    if (work.verifyItem) {
      checkpoint.verification ||= {};
      checkpoint.verification[work.verifyItem.key] = {status:'done',warnings:work.data.warnings || [],outcome:work.verificationOutcome};
      data.warnings = [...new Set(Object.values(checkpoint.verification).flatMap(item=>item.warnings || []))].slice(0,80);
    } else if (work.verificationOutcome) {
      checkpoint.pageVerification = work.verificationOutcome;
    }
    if (work.individualFinished) {
      task.repairRequested = false;
      scanRunAdvanceQuestionStage(job,task,data,now);
    }
    scanRunPut(tx,paths.result(task.page),data);
    scanRunSummary(task,data);
    return;
  }
  if (stage==='questions' || stage==='retry-questions') {
    const data = work.data;
    if (work.step) scanRunApplyAnswer(job,data,work.step,work.update,compare);
    if (stage==='retry-questions') {
      const stages = task.verificationRepair ? ['answer_verify'] : scanRunRepairable;
      for (const row of data.questions) for (const name of stages) {
        if (row.scan_steps?.[name]==='failed') {
          delete row.scan_steps[name];
          if (name==='answer_verify') {
            row.scan_verify_rounds = 0;
            row.scan_verify_epoch = (row.scan_verify_epoch || 0)+1;
          }
        }
      }
      task.verificationRepair = false;
      data.audit = [];
    }
    scanRunAdvanceQuestionStage(job,task,data,now);
    scanRunPut(tx,paths.result(task.page),data);
    scanRunSummary(task,data);
    return;
  }
  const data = work.data;
  const issues = scanRunAudit(job,task,data);
  const incompleteVerification = draft.answer_key.some(key=>!data.answer_key.some(item=>
    item.question_number===key.question_number && item.answer===key.answer && item.region.page===key.region.page)) ||
    draft.groups.some(group=>!data.groups.some(item=>item.from===group.from && item.to===group.to &&
      item.source_page===group.source_page && item.verification?.status!=='needs_review' && !item.warnings?.length)) ||
    Object.values(checkpoint.verification || {}).some(item=>item.status==='failed');
  if (incompleteVerification) issues.push('Bảng đáp án hoặc dữ kiện chung còn mục chưa được đối chiếu.');
  const missingLabels = work.missingLabels || [];
  const labels = new Set(data.questions.filter(row=>row.extraction_status==='extracted').map(row=>String(row.question_number)));
  const missingLayout = [...new Set((checkpoint.layout || []).filter(item=>item.kind==='question' && item.question_number &&
    !labels.has(String(item.question_number))).map(item=>String(item.question_number)))];
  if (missingLayout.length) {
    task.coverageIssue = true;
    task.repairMode = 'regions';
    issues.push('AI chưa chép đủ các số câu nhận diện trên bố cục: '+missingLayout.join(', ')+'.');
    const areas = checkpoint.layout.filter(item=>missingLayout.includes(String(item.question_number))).map(item=>item.region);
    const manifest = claim.manifest;
    const order = checkpoint.regionIndexes?.length ? checkpoint.regionIndexes : manifest?.regions.map((_,index)=>index) || [];
    for (const [index,regionIndex] of order.entries()) {
      const crop = manifest.regions[regionIndex];
      if (areas.some(area=>scanRunOverlaps(area,crop))) {
        const id = scanRunScopeId('regions',index);
        checkpoint.scopes ||= {};
        checkpoint.scopes[id] = {...checkpoint.scopes[id],status:'failed',code:'scan-job-target-missing',strategy:'regions',due:0};
      }
    }
  }
  if (missingLabels.length && job.options.retry && !task.auditRecovery) {
    task.auditRecovery = true;
    task.stage = 'extract';
    task.mode = 'targets';
    task.targetLabels = missingLabels;
    // Reset only missing labels once. Completed target drafts remain reusable.
    for (const [id,entry] of Object.entries(checkpoint.scopes || {})) {
      if (entry.strategy==='targets' && missingLabels.includes(entry.question)) delete checkpoint.scopes[id];
    }
    task.part = 0;
    return;
  }
  if (missingLabels.length) issues.push('Chưa có bản chép cho các câu ghi trên trang: '+missingLabels.join(', ')+'.');
  if (task.duplicatePage) issues.push('Cần đối chiếu câu trùng bản chép với trang '+task.duplicatePage+'.');
  data.audit = issues;
  task.stage = issues.length ? 'review' : 'done';
  task.resumeStage = missingLabels.length || task.coverageIssue ? 'extract' :
    (incompleteVerification || !data.verification_provider || data.warnings.length || data.questions.some(row=>!scanRunApproved(row))) ? 'verify' :
    data.questions.some(row=>Object.values(row.scan_steps || {}).includes('failed')) ? 'retry-questions' : '';
  if (task.stage==='done') task.lastError = '';
  else task.lastError ||= 'scan-job-needs-review';
  if (task.resumeStage==='extract' && missingLabels.length) {
    if (!task.repairMode) task.repairMode = 'targets';
    task.targetLabels = missingLabels;
  }
  scanRunPut(tx,paths.result(task.page),data);
  scanRunSummary(task,data);
}

async function scanRunCheckDuplicates(tx,paths,job,task,identities) {
  if (!identities?.length) return;
  const refs = identities.map(paths.identity);
  const matches = await tx.getAll(...refs);
  for (const [index,doc] of matches.entries()) {
    const match = doc.data();
    if (!match) {
      tx.set(refs[index],{page:task.page});
    } else if (match.page!==task.page) {
      const other = job.tasks[match.page-job.start];
      if (!other) continue;
      if (!task.duplicatePage) scanJobLog(job,{page:task.page,stage:'audit',code:'scan-job-duplicate'});
      task.duplicatePage = match.page;
      other.duplicatePage = task.page;
      if (other.stage==='done') other.stage = 'review';
    }
  }
}

function scanRunWait(error,attempt,random) {
  const wait = Math.min(15*60000,(2**Math.min(attempt,8))*10000);
  return Math.max(wait*(0.75+random()*0.5),Number(error.retryAfterMs) || 0);
}

const scanRunSized = new Set(['bank-ai-timeout','bank-ai-worker-timeout','bank-ai-upstream-timeout','bank-ai-incomplete',
  'bank-ai-output-limit','bank-ai-truncated','bank-ai-malformed-json','scan-job-result-too-large','scan-job-target-missing']);
const scanRunTimeout = new Set(['bank-ai-timeout','bank-ai-worker-timeout','bank-ai-upstream-timeout']);
const scanRunMoveOn = new Set([...scanRunTimeout,'bank-ai-incomplete','bank-ai-truncated','bank-ai-malformed-json']);
const scanRunWide = region => region.w>=0.9 && region.h>=0.85;

function scanRunRegionOrder(checkpoint,manifest) {
  return checkpoint.regionIndexes?.length ? checkpoint.regionIndexes.map(index=>manifest.regions[index]) : manifest.regions;
}

function scanRunSkipWideRegions(checkpoint,manifest,code) {
  const regions = scanRunRegionOrder(checkpoint,manifest);
  if (!regions.some(region=>region && scanRunWide(region)) || !regions.some(region=>region && !scanRunWide(region))) return false;
  checkpoint.scopes ||= {};
  for (const [index,region] of regions.entries()) {
    if (!region || !scanRunWide(region)) continue;
    const id = scanRunScopeId('regions',index);
    if (checkpoint.scopes[id]?.status==='done') continue;
    checkpoint.scopes[id] = {status:'failed',code,due:0,attempts:1,assetId:region.assetId,question:'',strategy:'regions'};
  }
  return true;
}

function scanRunReleaseTimeout(task,code,now) {
  if (!scanRunMoveOn.has(code) || task.stage!=='extract' || task.due>now) return;
  task.retryReason = '';
  task.lastError = '';
}

function scanRunUpstreamConfiguration(job,error,stage,page) {
  const detail = error.diagnostics;
  if (detail?.failureScope==='configuration') return true;
  if ((error.code || error.message)!=='bank-ai-upstream-request' || detail?.failureScope==='input') return false;
  const tuple = data=>[data?.provider,data?.model,data?.endpoint,data?.upstreamStatus || data?.httpStatus,
    data?.upstreamErrorCode,data?.upstreamErrorType,data?.upstreamErrorParam];
  if (!detail?.provider || !detail.model || !(detail.upstreamErrorCode || detail.upstreamErrorType || detail.upstreamErrorParam)) return false;
  const fingerprint = JSON.stringify(tuple(detail));
  const prior = (job.logs || []).findLast(entry=>entry.event==='resume' || entry.event==='configuration_change' ||
    (entry.stage===stage && (entry.event==='request' || entry.code==='bank-ai-upstream-request')));
  return prior?.code==='bank-ai-upstream-request' && prior.page!==page && prior.diagnostics?.failureScope!=='input' &&
    JSON.stringify(tuple(prior.diagnostics))===fingerprint;
}

function scanRunFailure(tx,paths,job,task,error,context,now,random,claim) {
  const code = typeof error.code==='string' ? error.code : error.message;
  const errorCode = /^[a-z][a-z0-9-]{2,70}$/u.test(code || '') ? code : 'scan-job-error';
  const stage = error.scanStep?.stage || job.activeStage || task.stage;
  const systemic = scanRunUpstreamConfiguration(job,error,stage,task.page);
  task.lastError = task.retryReason = errorCode;
  scanJobLog(job,{page:task.page,stage,code:errorCode,attempt:job.activeAttempt,question:job.activeQuestion,
    ...(error.diagnostics && {diagnostics:error.diagnostics}),...(error.incompleteReason && {incompleteReason:error.incompleteReason})});
  if (code==='scan-job-runtime-budget') {
    task.due = now+1000;
    return;
  }
  if (code==='bank-ai-limit') {
    const nextDay = Math.floor((now+7*3600000)/86400000)*86400000+86400000-7*3600000;
    const due = Math.max(now+Number(error.retryAfterMs || 0),nextDay);
    job.dailyRetryAt = due;
    task.due = due;
    job.retryCount++;
    if (!job.options.autoResume) job.status = 'paused';
    return;
  }
  if (systemic || scanRunPause.has(code) || ['bank-ai-redirect','scan-job-budget','bank-ai-job-budget','bank-solve-job-budget'].includes(code)) {
    if (systemic) job.pauseReason = 'scan-job-upstream-config';
    else job.pauseReason = errorCode;
    if (Number.isSafeInteger(error.requiredTokens)) job.requiredTokens = error.requiredTokens;
    job.status = 'paused';
    return;
  }
  const upstreamStatus = error.upstreamStatus ?? error.diagnostics?.upstreamStatus ?? error.diagnostics?.httpStatus ?? error.status;
  const rejected = [400,404,422].includes(upstreamStatus) || code==='bank-ai-upstream-request';
  const temporary = !rejected && (scanRunTemporary.has(code) || scanRunStatusRetry.has(upstreamStatus));
  const sized = scanRunSized.has(code) || (rejected && error.diagnostics?.failureScope==='input');
  const retry = job.options.retry && (temporary || sized);
  const attempt = (claim.plan?.item?.prior?.attempts || task.attempts || 0)+1;
  const due = now + scanRunWait(error,attempt,random);
  const {checkpoint,draft,result} = context;
  task.attempts = attempt;
  task.due = 0;
  if (retry) job.retryCount++;
  if (task.stage==='extract' && claim.plan) {
    const {plan,manifest} = claim;
    if (plan.item) {
      const outputLimited = code==='bank-ai-output-limit' || error.incompleteReason==='max_output_tokens' || error.diagnostics?.incompleteReason==='max_output_tokens';
      const tryAgain = retry && attempt<2 && (!sized || outputLimited);
      const base = Number(error.diagnostics?.maxOutputTokens) || 2600;
      scanRunRecordScope(checkpoint,claim,{status:tryAgain ? 'retry' : 'failed',code,due:tryAgain ? due : 0,
        ...(outputLimited && tryAgain && {outputTokens:Math.min(12000,Math.ceil(base*1.5))})});
      task.attempts = 0;
      let data = draft;
      const {slice} = plan.item;
      if (!tryAgain && slice.question_number && !draft.questions.some(row=>String(row.question_number)===slice.question_number)) {
        const {x,y,w,h} = slice;
        const region = {page:task.page,x,y,w,h};
        data = scanRunMerge(draft,{questions:[{source_page:task.page,question_number:slice.question_number,question_type:'unknown',
          scan_question_id:task.page+'/'+slice.question_number,question_text:'',question_latex:'',options:{},option_blocks:{},
          source_bbox:[region],content_blocks:[{type:'image',label:'Câu '+slice.question_number+' từ PDF gốc',region}],
          extraction_status:'needs_review',warnings:[{message:'Chưa đọc được câu từ ảnh gốc.',region}]}]});
        scanRunSaveDraft(tx,paths,task,data);
      }
      if (!tryAgain && plan.mode==='regions' && !slice.question_number && scanRunMoveOn.has(code) && scanRunWide(slice)) {
        scanRunSkipWideRegions(checkpoint,manifest,code);
      }
      scanRunContinueExtraction(task,claim,checkpoint,data,now);
      scanRunReleaseTimeout(task,code,now);
      return;
    }
    if (plan.mode==='layout' || (retry && sized && plan.mode==='page' && manifest.regions.length)) {
      const moveOn = plan.mode==='page' && scanRunMoveOn.has(code);
      task.mode = 'regions';
      task.part = task.attempts = 0;
      if (moveOn) {
        const skipped = scanRunSkipWideRegions(checkpoint,manifest,code);
        if (!skipped && manifest.targets.length && manifest.regions.every(scanRunWide)) {
          checkpoint.scopes ||= {};
          for (const [index,region] of manifest.regions.entries()) {
            checkpoint.scopes[scanRunScopeId('regions',index)] = {status:'failed',code,due:0,attempts:1,
              assetId:region.assetId,question:'',strategy:'regions'};
          }
          task.mode = 'targets';
          checkpoint.usedRegions = true;
        }
        scanRunReleaseTimeout(task,code,now);
      }
      if (error.retryAfterMs>0) task.due = due;
      return;
    }
    if (plan.mode==='page' && scanRunMoveOn.has(code) && retry && !manifest.regions.length && manifest.targets.length) {
      task.mode = 'targets';
      task.part = task.attempts = 0;
      scanRunReleaseTimeout(task,code,now);
      return;
    }
  }
  if (task.stage==='verify' && retry && sized && !task.verifyIndividual && scanRunVerifyItems(draft).length) {
    task.verifyIndividual = true;
    task.attempts = 0;
    checkpoint.verification ||= {};
    if (error.retryAfterMs>0) task.due = due;
    return;
  }
  if (retry && attempt<2) {
    if (task.stage==='verify' && code==='bank-ai-output-limit') {
      task.outputTokens = Math.min(12000,Math.ceil((error.diagnostics?.maxOutputTokens || 2600)*1.5));
    }
    task.due = due;
    return;
  }
  task.attempts = 0;
  if (task.stage==='verify' && error.verifyItem) {
    checkpoint.verification ||= {};
    checkpoint.verification[error.verifyItem.key] = {status:'failed',code:errorCode};
    const failed = error.verifyItem.extraction.questions[0];
    if (failed) {
      const pending = scanRunMerge(result,{questions:[{...failed,verification:{status:'needs_review',
        issues:[{message:'Chưa đối chiếu được câu trên ảnh gốc.'}]}}]});
      scanRunPut(tx,paths.result(task.page),pending);
      scanRunSummary(task,pending);
    }
    return;
  }
  if (task.stage==='questions' && error.scanStep) {
    const row = context.result.questions[error.scanStep.index];
    row.scan_steps = {...row.scan_steps,[error.scanStep.stage]:'failed'};
    row.solver = {...row.solver,status:error.scanStep.stage==='classify' && row.solver?.status ? row.solver.status : 'needs_review',notes:errorCode};
    scanRunAdvanceQuestionStage(job,task,context.result,now);
    scanRunPut(tx,paths.result(task.page),context.result);
    scanRunSummary(task,context.result);
    return;
  }
  task.resumeStage = task.stage;
  task.stage = 'failed';
}

async function scanRunSettle(db,claim,work,error,now,providers,random) {
  const paths = scanJobPaths(db,claim.job.id);
  await db.runTransaction(async tx=>{
    const checkpointPath = paths.checkpoint(claim.task.page);
    const snapshots = await tx.getAll(paths.job,paths.lease,paths.extracted(claim.task.page),paths.result(claim.task.page),checkpointPath);
    const job = snapshots[0].data(), lease = snapshots[1].data();
    if (job?.lease!==claim.token || lease?.token!==claim.token || lease.expires<=now) return;
    const task = job.tasks[claim.task.page-job.start];
    const usage = error?.usage ?? work?.usage;
    if (claim.paid && usage?.calls===0) job.calls--;
    if (Number.isSafeInteger(usage?.tokens) && usage.tokens>=0) job.tokens += usage.tokens;
    const diagnostics = error?.diagnostics || work?.diagnostics;
    if (usage?.unknownTokenCalls) {
      job.unknownTokenCalls = (job.unknownTokenCalls || 0)+usage.unknownTokenCalls;
      const estimate = diagnostics?.estimatedTokenCeiling || scanRunUnknownTokenReserve;
      job.unknownTokenReserve = (job.unknownTokenReserve || 0)+Math.min(estimate*usage.unknownTokenCalls,scanRunRemaining(job));
    }
    if (Number.isSafeInteger(diagnostics?.dailyCalls)) job.dailyCalls = diagnostics.dailyCalls;
    if (Number.isSafeInteger(diagnostics?.dailyLimit)) job.dailyCallLimit = diagnostics.dailyLimit;
    if (diagnostics?.provider && diagnostics.model) {
      const stage = ['layout','shared','answer_key'].includes(job.activeStage) ? 'extract' : job.activeStage;
      job.stageProviders ||= {};
      job.stageProviders[stage] = {provider:diagnostics.provider,model:diagnostics.model};
    }
    const checkpoint = snapshots[4].data() || {};
    const draftDocument = snapshots[2].data();
    const context = {draft:scanRunPayload(draftDocument),result:scanRunPayload(snapshots[3].data()),checkpoint};
    // Recover counts written by older Workers from the existing draft on the next checkpoint.
    if (draftDocument?.payload) scanRunCountExtracted(task,context.draft);
    const controlled = ['paused','canceled'].includes(job.status) ? job.status : null;
    if (error) scanRunFailure(tx,paths,job,task,error,context,now,random,claim);
    else {
      await scanRunCheckDuplicates(tx,paths,job,task,work.identities);
      task.attempts = task.lost = 0;
      task.due = 0;
      task.lastError = task.retryReason = '';
      if (usage?.calls>0) job.requiredTokens = 0;
      scanRunAccept(tx,paths,job,task,work,context,providers.compare,claim,now);
      if (diagnostics) scanJobLog(job,{page:task.page,stage:job.activeStage,question:job.activeQuestion,event:'request',
        diagnostics:{...diagnostics,...(work.verificationOutcome && {verification:work.verificationOutcome})}});
    }
    if (Object.keys(checkpoint).length) tx.set(checkpointPath,checkpoint);
    job.lease = null;
    job.leaseExpires = 0;
    if (job.dailyRetryAt && job.dailyRetryAt<=now) job.dailyRetryAt = 0;
    job.processingMs = (job.processingMs || 0)+Math.max(0,now-(job.leaseStarted || now));
    job.leaseStarted = 0;
    if (controlled) job.status = controlled;
    job.updatedAt = now;
    scanJobSchedule(job,now);
    tx.set(paths.job,job);
    tx.delete(paths.lease);
  });
}

/** @param {{clock?: () => number, random?: () => number, signal?: AbortSignal, meter?: {settling: boolean, aiCalls?: number}, providers?: {vision: typeof runBankScanJobStage, solve: typeof runBankScanSolveStage, compare: typeof compareBankScanAnswers}}} [options] */
export async function runNextScanJob(db,env,options={}) {
  const {clock=Date.now,random=Math.random,providers={vision:runBankScanJobStage,solve:runBankScanSolveStage,compare:compareBankScanAnswers}} = options;
  const claim = await scanRunClaim(db,clock());
  if (!claim) return false;
  let work, error;
  try { work = await scanRunWork(db,env,claim,providers,options.signal); }
  catch (failure) { error = failure; }
  const meter = options.meter;
  if (meter) {
    meter.settling = true;
    const usage = error?.usage ?? work?.usage;
    meter.aiCalls += usage?.calls ?? Number(claim.paid);
  }
  try { await scanRunSettle(db,claim,work,error,clock(),providers,random); }
  catch (failure) {
    if (failure.message!=='scan-job-result-too-large') throw failure;
    await scanRunSettle(db,claim,null,Object.assign(failure,{usage:work?.usage,diagnostics:work?.diagnostics}),clock(),providers,random);
  } finally {
    if (meter) meter.settling = false;
  }
  return true;
}

function scanRunLimit(value,fallback,min,max) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed>=min && parsed<=max ? parsed : fallback;
}

export async function runScheduledScanJobs(env) {
  if (env.RESEARCH_SCAN_JOBS!=='1') return;
  const maxCheckpoints = scanRunLimit(env.RESEARCH_SCAN_CRON_CHECKPOINTS,2,1,10);
  const maxAiCalls = scanRunLimit(env.RESEARCH_SCAN_CRON_AI_CALLS,2,1,10);
  const limit = scanRunLimit(env.RESEARCH_SCAN_CRON_SUBREQUESTS,50,50,10000);
  const hardDeadline = Date.now()+165000;
  const meter = {limit,requests:0,aiCalls:0,settling:false,signal:AbortSignal.timeout(165000)};
  const scheduledEnv = scanWorkerEnvironment(env,meter);
  const db = firestore(scheduledEnv);
  for (let count=0;count<maxCheckpoints && meter.aiCalls<maxAiCalls;count++) {
    // Leave a reservation for one more paid checkpoint and its final fenced write.
    if (count && (limit-meter.requests<27 || Date.now()>hardDeadline-120000)) break;
    if (!await runNextScanJob(db,scheduledEnv,{signal:meter.signal,meter})) break;
  }
}
