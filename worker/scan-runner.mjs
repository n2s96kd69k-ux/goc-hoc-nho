import {firestore} from './transport.mjs';
import {hash as bankSolveHash,digest as bankSolveDigest} from '../js/research/model.mjs';
import {hasBrokenPdfGlyph} from '../js/research/pdf-content.mjs';
import {runBankScanJobStage} from './research-bank-ai.mjs';
import {runBankScanSolveStage,compareBankScanAnswers} from './bank-solver.mjs';
import {scanJobRoot,scanJobIdle,scanJobPaths,scanJobLog,scanJobSchedule} from './scan-jobs.mjs';

const scanRunLeaseMs = 240000;
const scanRunFinished = new Set(['done','review','failed']);
const scanRunRepairable = ['solve','answer_verify','classify'];
const scanRunPause = new Set(['bank-ai-key','bank-ai-credits','bank-ai-disabled','bank-ai-model','bank-ai-limit',
  'bank-ai-provider-changed','bank-ai-verifier-changed','bank-solve-provider-changed','bank-solve-provider','bank-solve-verifier',
  'ai-config-key','configuration-error','service-auth-failed','bank-ai-region']);
const scanRunTemporary = new Set(['bank-ai-timeout','bank-ai-quota','bank-ai-connect','bank-ai-provider','bank-ai-incomplete',
  'bank-ai-response-format','bank-solve-timeout','bank-solve-unavailable','bank-solve-format','database-error']);
const scanRunStatusRetry = new Set([408,429,500,502,503,504]);
const scanRunEmpty = () => ({questions:[],groups:[],answer_key:[],warnings:[],verification_provider:null});
const scanRunRead = async (tx,path) => (await tx.get(path)).data() || null;
const scanRunPayload = snapshot => snapshot?.payload ? JSON.parse(snapshot.payload) : scanRunEmpty();
const scanRunKey = row => row.source_page+'/'+String(row.question_number).trim();
const scanRunPaid = stage => !['audit','retry-questions'].includes(stage);

function scanRunPut(tx,path,data) {
  const payload = JSON.stringify(data);
  if (new TextEncoder().encode(payload).length>850000) throw Error('scan-job-result-too-large');
  tx.set(path,{payload});
}

function scanRunTask(job, now) {
  return job.tasks.find(task=>!scanRunFinished.has(task.stage) && task.due<=now);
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
    const paths = scanJobPaths(db,job.id);
    if (job.lease) {
      const interrupted = job.tasks.find(task=>task.page===job.activePage);
      scanJobLog(job,{page:job.activePage,stage:interrupted?.stage,code:'scan-job-interrupted'});
      job.retryCount++;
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
    const paid = scanRunPaid(task.stage);
    if (paid && (job.calls>=job.maxCalls || job.tokens>=job.maxTokens)) {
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
    job.activePage = task.page;
    job.updatedAt = now;
    job.nextRun = expires;
    job.status = 'running';
    if (paid) job.calls++;
    tx.set(paths.job,job);
    tx.set(global,{id:job.id,token,expires});
    return {job,task,token,paid};
  });
}

function scanRunMerge(left,right) {
  const rows = new Map(left.questions.map(row=>[scanRunKey(row),row]));
  const questions = right.questions || [];
  const warnings = new Set([...left.warnings,...(right.warnings || [])]);
  if (new Set(questions.map(scanRunKey)).size<questions.length) warnings.add('Có nhiều bản chép cùng số câu và trang nguồn. Đối chiếu đề gốc.');
  for (const row of questions) {
    const key = scanRunKey(row);
    const old = rows.get(key);
    if (!old) rows.set(key,row);
    else {
      const boxes = [...new Map([...(old.source_bbox || []),...(row.source_bbox || [])].map(box=>[JSON.stringify(box),box])).values()];
      const oldCoverage = (old.content_blocks?.length || 0) + Object.values(old.option_blocks || {}).flat().length;
      const newCoverage = (row.content_blocks?.length || 0) + Object.values(row.option_blocks || {}).flat().length;
      const best = old.verification?.status==='verified' || oldCoverage>=newCoverage ? old : row;
      rows.set(key,{...best,source_bbox:boxes});
    }
  }
  const groups = new Map([...left.groups,...(right.groups || [])].map(group=>[`${group.source_page}/${group.from}/${group.to}`,group]));
  const keys = new Map([...left.answer_key,...(right.answer_key || [])].map(key=>[`${key.question_number}/${key.answer}/${key.region.page}`,key]));
  return {questions:[...rows.values()],groups:[...groups.values()],answer_key:[...keys.values()],warnings:[...warnings].slice(0,80),
    verification_provider:right.verification_provider ?? left.verification_provider ?? null};
}

function scanRunPartition(raw,page) {
  return {...scanRunEmpty(),questions:(raw.questions || []).filter(row=>row.source_page===page).map(row=>
    ({...row,scan_question_id:scanRunKey(row)})),groups:(raw.groups || []).filter(group=>group.source_page===page),
    answer_key:(raw.answer_key || []).filter(key=>key.region?.page===page),warnings:raw.warnings || []};
}

function scanRunRelated(result,row) {
  const number = Number(row.question_number);
  return result.groups.find(group=>number>=group.from && number<=group.to && group.source_page<=row.source_page);
}

async function scanRunQuestionGroup(db,paths,job,task,result,row) {
  const local = scanRunRelated(result,row);
  if (local) return local;
  const number = Number(row.question_number);
  const previous = job.tasks.findLast(item=>item.page<task.page && item.groupRanges?.some(([from,to])=>number>=from && number<=to));
  if (!previous) return null;
  const source = await db.runTransaction(tx=>scanRunRead(tx,paths.result(previous.page)));
  const data = scanRunPayload(source);
  const group = scanRunRelated(data,row);
  if (!group || !data.verification_provider || data.warnings.length || group.warnings?.length) throw Error('bank-solve-review');
  return group;
}

const scanRunApproved = row=>row.extraction_status==='extracted' && row.verification?.status==='verified' &&
  !(row.verification.issues || []).length;

function scanRunQuestion(job,data) {
  for (const [index,row] of data.questions.entries()) {
    if (!scanRunApproved(row)) continue;
    const state = row.scan_steps || {};
    if (job.options.solve && !state.solve) return {index,stage:'solve'};
    if (job.options.solve && job.options.verify && state.solve==='done' && !state.answer_verify) return {index,stage:'answer_verify'};
    if ((job.options.classify || job.options.difficulty) && !state.classify) return {index,stage:'classify'};
  }
  return null;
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
  return imageRefs.map(({number,assetId})=>({number,...byId.get(assetId)}));
}

function scanRunPageRange(job,task,raw,lookahead = false) {
  const numbers = new Set([task.page]);
  for (const row of [...raw.questions,...raw.groups]) {
    for (const box of row.source_bbox || []) if (Number.isInteger(box.page) && box.page>=job.start && box.page<=job.end) numbers.add(box.page);
  }
  if (lookahead && numbers.size<3 && task.page<job.end) numbers.add(task.page+1);
  return [...numbers].sort((a,b)=>a-b).slice(0,3);
}

async function scanRunStored(db,paths,page) {
  return db.runTransaction(async tx=>{
    const [draft,result] = await tx.getAll(paths.extracted(page),paths.result(page));
    return {draft:scanRunPayload(draft.data()),result:scanRunPayload(result.data())};
  });
}

function scanRunExtractionSelection(job,task,now) {
  if (task.mode==='regions' || task.mode==='targets') return [task.page];
  const range = [task.page];
  for (let page=task.page+1; page<=job.end && range.length<(task.batch || 3); page++) {
    // Include a page as look-ahead even if it already has a checkpoint.
    range.push(page);
    const next = job.tasks[page-job.start];
    if (next.stage!=='extract' || next.mode || next.due>now || next.attempts || next.lost) break;
  }
  return range;
}

async function scanRunWork(db,env,claim,providers,now) {
  const {job,task} = claim, paths=scanJobPaths(db,job.id);
  const stage = task.stage;
  if (stage==='extract') {
    const numbers = task.mode==='targets' && task.page<job.end ? [task.page,task.page+1] : scanRunExtractionSelection(job,task,now);
    const manifests = await scanRunReadInput(db,paths,numbers);
    const primary = manifests[0];
    if (!primary) throw Error('scan-job-input');
    const slices = task.mode==='regions' ? primary.regions : task.mode==='targets' ?
      primary.targets.filter(target=>!task.targetLabels || task.targetLabels.includes(target.question_number)) : [];
    const slice = slices[task.part || 0];
    if (task.mode && !slice) return {data:scanRunEmpty(),scopeFinished:true,noScope:true,usage:{calls:0,tokens:0}};
    const pages = await scanRunReadImages(db,paths,manifests.map((item,index)=>
      ({number:item.number,assetId:index===0 && slice ? slice.assetId : item.assetId})));
    const through = numbers.length>1 && numbers.at(-1)!==job.end ? numbers.at(-2) : numbers.at(-1);
    const last = job.tasks[through-job.start];
    const safeThrough = !task.mode && last.stage==='extract' && !last.mode && last.due<=now ? through : task.page;
    const region = slice ? {page:task.page,x:slice.x,y:slice.y,w:slice.w,h:slice.h} : null;
    const target = slice?.question_number ? {source_page:task.page,question_number:slice.question_number,source_bbox:[region]} : null;
    try {
      const upstream = await providers.vision(env,{stage,options:job.options,pages,through:safeThrough,target,
        ...(region && {scope:{region}})});
      return {data:upstream.result,usage:upstream.usage,through:safeThrough,scoped:Boolean(slice),
        scopeFinished:Boolean(slice && (task.part || 0)+1===slices.length)};
    } catch (error) { throw Object.assign(error,{scanSize:numbers.length}); }
  }
  const {draft,result} = await scanRunStored(db,paths,task.page);
  if (stage==='verify') {
    let extraction = draft;
    const index = task.verifyIndex || 0;
    if (task.verifyIndividual) {
      const row = draft.questions[index];
      if (!row) return {data:result,individualFinished:true,usage:{calls:0,tokens:0}};
      extraction = {...draft,questions:[row],groups:[scanRunRelated(draft,row)].filter(Boolean),answer_key:[]};
    }
    const numbers = scanRunPageRange(job,task,extraction,true);
    const pages = await scanRunReadImages(db,paths,await scanRunReadInput(db,paths,numbers));
    const target = task.verifyIndividual ? {source_page:task.page,question_number:extraction.questions[0].question_number,
      source_bbox:extraction.questions[0].source_bbox || []} : null;
    const upstream = await providers.vision(env,{stage,options:job.options,pages,through:task.page,extraction,target});
    return {data:upstream.result,usage:upstream.usage,individualFinished:!task.verifyIndividual || index+1>=draft.questions.length};
  }
  if (stage==='questions') {
    const next = scanRunQuestion(job,result);
    if (!next) return {data:result,usage:{calls:0,tokens:0}};
    const row = result.questions[next.index];
    try {
      const group = await scanRunQuestionGroup(db,paths,job,task,result,row);
      const key = await bankSolveHash(JSON.stringify([1,next.stage,row.scan_question_id || scanRunKey(row),
        row.content_blocks,row.option_blocks,row.shared_context,group?.content_blocks,
        next.stage==='answer_verify' ? [row.solver?.provider,row.scan_verify_epoch || 0,row.scan_verify_rounds || 0] : null]));
      const cache = paths.solved(key);
      const cached = await db.runTransaction(tx=>scanRunRead(tx,cache));
      if (cached) return {data:result,update:cached.result,step:next,usage:{calls:0,tokens:0}};
      const numbers = scanRunPageRange(job,task,{questions:[row],groups:group ? [group] : []});
      const pages = await scanRunReadImages(db,paths,await scanRunReadInput(db,paths,numbers));
      const upstream = await providers.solve(env,{stage:next.stage,options:job.options,row,group,pages,solution:row.solver});
      if (['solved','classified'].includes(upstream.result.status)) {
        await db.runTransaction(async tx=>tx.set(cache,{result:upstream.result})).catch(()=>{});
      }
      return {data:result,update:upstream.result,step:next,usage:upstream.usage};
    } catch (error) { throw Object.assign(error,{scanStep:next}); }
  }
  const [manifest] = stage==='audit' ? await scanRunReadInput(db,paths,[task.page]) : [];
  const present = new Set(result.questions.map(row=>String(row.question_number).trim()));
  const missingLabels = [...new Set((manifest?.targets || []).map(target=>target.question_number).filter(label=>!present.has(label)))];
  const identities = stage==='audit' ? await Promise.all(result.questions.filter(row=>(row.question_text || row.question_latex) &&
    ![row.content_blocks,...Object.values(row.option_blocks || {})].flat().some(block=>block?.type==='image'))
    .map(row=>bankSolveHash(JSON.stringify([row.question_number,row.question_text,row.question_latex,
      row.shared_context,row.options,scanRunRelated(result,row)?.text || ''])))) : [];
  return {data:result,missingLabels,identities:[...new Set(identities)],usage:{calls:0,tokens:0}};
}

function scanRunSummary(task,data) {
  task.extracted = data.questions.length;
  task.solved = data.questions.filter(row=>row.scan_steps?.solve==='done').length;
  task.verified = data.questions.filter(row=>row.solver?.status==='verified').length;
  task.groupRanges = data.groups.slice(0,20).map(group=>[group.from,group.to]);
}

function scanRunAdvanceQuestionStage(job,task,data) {
  const next = scanRunQuestion(job,data);
  task.stage = next ? 'questions' : 'audit';
  task.nextQuestionStage = next?.stage || '';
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
        missingChoices || missingImage || values.some(hasBrokenPdfGlyph)) issues.push(where+' cần kiểm duyệt nội dung trên ảnh gốc.');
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
    notes:matched ? update.notes || '' : 'Hai lượt giải chưa thống nhất. '+(update.notes || '')};
}

function scanRunAccept(tx,paths,job,task,work,dataContext,compare) {
  const stage = task.stage;
  const {draft,result} = dataContext;
  if (stage==='extract') {
    if (work.scoped || work.scopeFinished) {
      const merged = scanRunMerge(draft,scanRunPartition(work.data,task.page));
      scanRunPut(tx,paths.extracted(task.page),merged);
      scanRunSummary(task,merged);
      if (work.noScope && !task.part) task.coverageIssue = true;
      if (!work.scopeFinished) {
        task.part = (task.part || 0)+1;
      } else if (task.mode==='regions' && task.coverageIssue) {
        task.mode = 'targets';
        task.part = 0;
      } else {
        task.stage = 'verify';
      }
      return;
    }
    for (let page=task.page; page<=work.through; page++) {
      const next = job.tasks[page-job.start];
      if (next.stage!=='extract' || next.mode) continue;
      const data = scanRunPartition(work.data,page);
      scanRunPut(tx,paths.extracted(page),data);
      scanRunSummary(next,data);
      next.stage = 'verify';
      next.due = 0;
    }
    return;
  }
  if (stage==='verify') {
    const data = scanRunMerge(result,work.data);
    if (task.verifyIndividual) task.verifyIndex = (task.verifyIndex || 0)+1;
    if (work.individualFinished) scanRunAdvanceQuestionStage(job,task,data);
    scanRunPut(tx,paths.result(task.page),data);
    scanRunSummary(task,data);
    return;
  }
  if (stage==='questions' || stage==='retry-questions') {
    const data = work.data;
    if (work.step) scanRunApplyAnswer(job,data,work.step,work.update,compare);
    if (stage==='retry-questions') {
      for (const row of data.questions) for (const name of scanRunRepairable) {
        if (row.scan_steps?.[name]==='failed') {
          delete row.scan_steps[name];
          if (name==='answer_verify') {
            row.scan_verify_rounds = 0;
            row.scan_verify_epoch = (row.scan_verify_epoch || 0)+1;
          }
        }
      }
      data.audit = [];
    }
    scanRunAdvanceQuestionStage(job,task,data);
    scanRunPut(tx,paths.result(task.page),data);
    scanRunSummary(task,data);
    return;
  }
  const data = work.data;
  const issues = scanRunAudit(job,task,data);
  const missingLabels = work.missingLabels || [];
  if (missingLabels.length && job.options.retry && !task.auditRecovery) {
    task.auditRecovery = true;
    task.stage = 'extract';
    task.mode = 'targets';
    task.targetLabels = missingLabels;
    task.part = 0;
    return;
  }
  if (missingLabels.length) issues.push('Chưa có bản chép cho các câu ghi trên trang: '+missingLabels.join(', ')+'.');
  if (task.duplicatePage) issues.push('Cần đối chiếu câu trùng bản chép với trang '+task.duplicatePage+'.');
  data.audit = issues;
  task.stage = issues.length ? 'review' : 'done';
  task.resumeStage = data.questions.some(row=>Object.values(row.scan_steps || {}).includes('failed')) ? 'retry-questions' :
    (!data.verification_provider || data.questions.some(row=>!scanRunApproved(row))) ? 'verify' : '';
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

function scanRunWait(job,error,attempt,random) {
  const wait = Math.min(15*60000,(2**Math.min(attempt,8))*10000);
  return Math.max(wait*(0.75+random()*0.5),Number(error.retryAfterMs) || 0);
}

function scanRunFailure(tx,paths,job,task,error,context,now,random) {
  const code = typeof error.code==='string' ? error.code : error.message;
  const errorCode = /^[a-z][a-z0-9-]{2,70}$/u.test(code || '') ? code : 'scan-job-error';
  scanJobLog(job,{page:task.page,stage:error.scanStep?.stage || task.stage,code:errorCode});
  if (scanRunPause.has(code) || code==='bank-ai-redirect') {
    job.status = 'paused';
    return;
  }
  const temporary = scanRunTemporary.has(code) || scanRunStatusRetry.has(error.status ?? error.upstreamStatus);
  const retry = job.options.retry && temporary;
  task.attempts++;
  if (retry) job.retryCount++;
  const sizeFailure = ['bank-ai-timeout','bank-ai-incomplete','scan-job-result-too-large'].includes(code);
  if (job.options.retry && sizeFailure && task.stage==='extract' && !task.mode && (error.scanSize || task.batch || 3)>1) {
    task.batch = Math.max(1,(error.scanSize || task.batch || 3)-1);
    task.attempts = 0;
    task.due = now + scanRunWait(job,error,1,random);
    return;
  }
  if (retry && task.attempts<2) {
    task.due = now + scanRunWait(job,error,task.attempts,random);
    return;
  }
  task.attempts = 0;
  task.due = 0;
  if (job.options.retry && sizeFailure && task.stage==='extract' && !task.mode) {
    task.mode = 'regions';
    task.part = 0;
    return;
  }
  if (task.stage==='extract' && task.mode) {
    task.coverageIssue = true;
    task.part = (task.part || 0)+1;
    return;
  }
  if (task.stage==='verify' && job.options.retry && sizeFailure && !task.verifyIndividual && context.draft.questions.length) {
    task.verifyIndividual = true;
    task.verifyIndex = 0;
    task.coverageIssue ||= context.draft.answer_key.length>0;
    return;
  }
  if (task.stage==='verify' && task.verifyIndividual) {
    const failed = context.draft.questions[task.verifyIndex || 0];
    if (failed) {
      const pending = scanRunMerge(context.result,{questions:[{...failed,verification:{status:'needs_review',issues:[{message:'Chưa đối chiếu được câu trên ảnh gốc.'}]}}]});
      scanRunPut(tx,paths.result(task.page),pending);
    }
    task.verifyIndex++;
    return;
  }
  if (task.stage==='questions' && error.scanStep) {
    const row = context.result.questions[error.scanStep.index];
    row.scan_steps = {...row.scan_steps,[error.scanStep.stage]:'failed'};
    row.solver = {...row.solver,status:error.scanStep.stage==='classify' && row.solver?.status ? row.solver.status : 'needs_review',notes:errorCode};
    scanRunAdvanceQuestionStage(job,task,context.result);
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
    const snapshots = await tx.getAll(paths.job,paths.lease,paths.extracted(claim.task.page),paths.result(claim.task.page));
    const job = snapshots[0].data(), lease = snapshots[1].data();
    if (job?.lease!==claim.token || lease?.token!==claim.token) return;
    const task = job.tasks[claim.task.page-job.start];
    const usage = error?.usage ?? work?.usage;
    if (claim.paid && usage?.calls===0) job.calls--;
    if (Number.isSafeInteger(usage?.tokens) && usage.tokens>=0) job.tokens += usage.tokens;
    const context = {draft:scanRunPayload(snapshots[2].data()),result:scanRunPayload(snapshots[3].data())};
    const controlled = ['paused','canceled'].includes(job.status) ? job.status : null;
    if (error) scanRunFailure(tx,paths,job,task,error,context,now,random);
    else {
      await scanRunCheckDuplicates(tx,paths,job,task,work.identities);
      scanRunAccept(tx,paths,job,task,work,context,providers.compare);
      task.attempts = task.lost = 0;
      task.due = 0;
    }
    job.lease = null;
    job.processingMs = (job.processingMs || 0)+Math.max(0,now-(job.leaseStarted || now));
    job.leaseStarted = 0;
    if (controlled) job.status = controlled;
    job.updatedAt = now;
    scanJobSchedule(job,now);
    tx.set(paths.job,job);
    tx.delete(paths.lease);
  });
}

/** @param {{clock?: () => number, random?: () => number, providers?: {vision: typeof runBankScanJobStage, solve: typeof runBankScanSolveStage, compare: typeof compareBankScanAnswers}}} [options] */
export async function runNextScanJob(db,env,options={}) {
  const {clock=Date.now,random=Math.random,providers={vision:runBankScanJobStage,solve:runBankScanSolveStage,compare:compareBankScanAnswers}} = options;
  const claim = await scanRunClaim(db,clock());
  if (!claim) return false;
  let work, error;
  try { work = await scanRunWork(db,env,claim,providers,clock()); }
  catch (failure) { error = failure; }
  try { await scanRunSettle(db,claim,work,error,clock(),providers,random); }
  catch (failure) {
    if (failure.message!=='scan-job-result-too-large') throw failure;
    await scanRunSettle(db,claim,null,Object.assign(failure,{usage:work?.usage,scanSize:(claim.task.batch || 3)}),clock(),providers,random);
  }
  return true;
}

export async function runScheduledScanJobs(env) {
  if (env.RESEARCH_SCAN_JOBS!=='1') return;
  // Each Cron invocation handles one checkpoint to stay within Worker subrequest limits.
  await runNextScanJob(firestore(env),env);
}
