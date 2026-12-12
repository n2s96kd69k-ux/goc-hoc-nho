import {publishedPdfQuestion,pdfBlockAssets} from '../js/research/pdf-content.mjs';
import {verifiedUid,firestore} from './transport.mjs';
import {OWNER_UID} from './economy.mjs';
import {researchBody} from './research.mjs';
import {aiConfigPath,aiResearchCredential,aiResearchRoutes,aiTextRequest} from './vact-ai.mjs';
import {validationKnowledgeReader} from './validation.mjs';
import {tutorQuestion,tutorSolve,tutorPrompt,tutorReadResult,tutorModes,tutorPromptVersion} from './tutor-model.mjs';

const tutorControl='tutor/control';
const tutorRegistry='research/phase4/';
const tutorKeyPattern=/^[A-Za-z0-9_-]{1,120}$/;
const tutorFeedbackTypes=['WRONG_ANSWER','WRONG_TYPE','WRONG_METHOD','WRONG_CONDITION','SOURCE_ISSUE','REASONING','OCR','VERIFIER','OTHER'];
const tutorConfigDefault={version:1,connected:false,model:'',limit:5,maxTokens:1000,timeoutMs:18000,
  dailyCalls:10,dailyMicros:0,inputRate:0,outputRate:0,promptNote:''};
function tutorRoute(settings,env,config) {
  const {tutorProvider,tutorConfigured}=aiResearchRoutes(settings,env);
  const legacyProvider=env.VACT_OPENAI_API_KEY?.trim()?'openai':settings?.active;
  const modelProvider=config.provider??legacyProvider;
  return {provider:tutorProvider,ready:tutorConfigured && tutorProvider===modelProvider};
}

function tutorFail(code,status=400) {
  throw Object.assign(Error(code),{tutorHttp:status});
}
function tutorKey(value) {
  if(typeof value!=='string'||!tutorKeyPattern.test(value))tutorFail('tutor-invalid-id');
  return value;
}
function tutorCommandText(value,max) {
  if(typeof value!=='string'||new TextEncoder().encode(value).length>max)tutorFail('tutor-invalid-text');
  return value.trim();
}
function tutorInt(value,min,max) {
  if(!Number.isSafeInteger(value)||value<min||value>max)tutorFail('tutor-invalid-config');
  return value;
}
function tutorPrice(value) {
  if(typeof value!=='number'||!Number.isFinite(value)||value<0||value>1000)tutorFail('tutor-invalid-config');
  return value;
}
function tutorMode(value) {
  const mode=value??'STANDARD';
  if(!tutorModes.includes(mode))tutorFail('tutor-invalid-mode');
  return mode;
}
async function tutorDigest(value) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(value)));
  return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,'0')).join('');
}
function tutorRow(row) {
  return Object.fromEntries(Object.entries(row).filter(([,value])=>value!==undefined));
}
function tutorApprovedProjection(row) {
  const {id,methodId,methodVersion,title,topicId,problemTypeId,problemTypeLabel,status,content,quality,dependencies}=row;
  return tutorRow({id,methodId,methodVersion,title,topicId,problemTypeId,problemTypeLabel,status,content,quality,dependencies,
    releaseStamp:tutorReleaseStamp(row),provenance:{evidenceIds:row.provenance?.evidenceIds||[]}});
}
const tutorReleaseStamp=row=>JSON.stringify([row.methodContentHash??null,row.approvedAt??null,row.updatedAt??null]);
const tutorReferencedIds=result=>[...new Set([...(result.knowledgeVersionIds||[]),
  ...[result.availableMethods,result.relatedKnowledge,result.applicabilityChecks].flatMap(rows=>(rows||[]).map(row=>row.id).filter(Boolean))])];
function tutorVerifierReport(input,row) {
  if(!input||typeof input!=='object'||input.schema!=='ghn-tutor-verification/1'||input.responseId!==row.result.responseId||
    input.questionId!==row.result.questionId||input.source!=='LOCAL_PYTHON'||input.assurance!=='UNVERIFIED'||
    !['VERIFIED_RESULT','PARTIALLY_VERIFIED','UNVERIFIED','MISMATCH','INCONCLUSIVE','UNSUPPORTED'].includes(input.status)) {
    tutorFail('tutor-invalid-verification');
  }
  return {status:input.status,source:'LOCAL_PYTHON',assurance:'UNVERIFIED',
    expectedAnswer:tutorCommandText(input.expectedAnswer??'',2000),expectedDomain:tutorCommandText(input.expectedDomain??'',1200),
    reason:tutorCommandText(input.reason??'',1600)};
}
function tutorVerificationPackage(row) {
  return {schema:'ghn-tutor-question/1',responseId:row.result.responseId,questionId:row.result.questionId,
    originalText:row.question.text||row.question.recognizedText||'',originalLatex:row.question.latex||'',
    claimedAnswer:row.result.verificationPayload?.candidate||row.result.finalAnswer||row.result.answerLatex,
    claimedDomain:row.result.verificationPayload?.claimedDomain||'',
    sharedContext:row.question.sharedContext||'',confirmed:row.question.confirmed===true||row.question.source==='TEXT',
    hasStructuredFacts:Object.keys(row.question.factInputs||{}).length>0};
}
function tutorEraseAnswer(result) {
  return {...result,finalAnswer:'',answerLatex:'',answerChoice:'',answerUnit:'',verificationPayload:null};
}

/** Adapter for the provider assigned to Tutor. */
export async function tutorConnectedProvider(connection,packet) {
  const {provider,key,config}=connection;
  const {model,maxTokens,timeoutMs}=config;
  const prompt=String(packet.context??packet.prompt);
  const {url,headers,body}=aiTextRequest(provider,key,model,maxTokens,packet.system,prompt,packet.images);
  let data;
  try {
    const response=await fetch(url,{method:'POST',headers,body,
      redirect:'manual',signal:AbortSignal.timeout(timeoutMs)});
    if(!response.ok)tutorFail('tutor-provider-unavailable',503);
    data=await response.json();
  } catch {
    tutorFail('tutor-provider-unavailable',503);
  }
  if(data.stop_reason==='max_tokens'||data.status==='incomplete'||data.choices?.[0]?.finish_reason==='length') {
    tutorFail('tutor-invalid-result',502);
  }
  const output=provider==='claude'?data.content?.find(block=>block.type==='text')?.text
    :provider==='teamsoclo'?data.output_text??data.output?.flatMap(item=>item.content||[]).find(item=>item.type==='output_text')?.text
      :data.choices?.[0]?.message?.content;
  if(typeof output!=='string'||output.length>24000)tutorFail('tutor-invalid-result',502);
  const usage=data.usage||{};
  return {output,inputTokens:usage.input_tokens??usage.prompt_tokens??null,
    outputTokens:usage.output_tokens??usage.completion_tokens??null};
}

const tutorBankRoot = 'research/phase1/';
async function tutorBankSource(read,id) {
  const row = await read(tutorBankRoot+'questions/'+tutorKey(id));
  if (!row || row.deleted_at || row.deleted) tutorFail('tutor-not-found',404);
  if (row.scan_review !== 'approved' || (row.extraction_version===3 && !publishedPdfQuestion(row))) tutorFail('tutor-bank-review',409);
  const group = row.question_group_id ? await read(tutorBankRoot+'question_groups/'+tutorKey(row.question_group_id)) : null;
  if (row.question_group_id && (!group || group.deleted_at || group.deleted || group.exam_id!==row.exam_id)) {
    tutorFail('tutor-bank-review',409);
  }
  const rebuilt = [row.question_text,row.question_latex,row.shared_context,row.table_text,
    ...Object.values(row.options || {}),group?.shared_context,group?.question_latex,group?.table_text];
  if (rebuilt.some(value=>/[\uFFFD\u25A1\p{Co}]/u.test(value || ''))) tutorFail('tutor-bank-review',409);
  const context = [group?.shared_context,group?.question_latex,group?.table_text,row.shared_context,row.table_text]
    .filter(Boolean).join('\n\n');
  const question = tutorQuestion({source:'PDF',confirmed:true,text:row.question_text || (row.extraction_version===3 ? 'Đọc câu hỏi trong ảnh đề gốc.' : ''),latex:row.question_latex,
    sharedContext:context,options:row.options});
  const assetIds = value=>value?.extraction_version===3 ? pdfBlockAssets(value) : value?.attachments || [];
  const ids = [...new Set([...assetIds(group),...assetIds(row)])];
  const imageMeta = [];
  for (const key of ids) {
    if (!/^[a-f0-9]{64}$/u.test(key)) tutorFail('tutor-bank-images',409);
    const path = tutorBankRoot+'attachments/'+key;
    const asset = await read(path);
    if (!asset) tutorFail('tutor-bank-images',409);
    if (['image/jpeg','image/png','image/webp'].includes(asset.mime)) imageMeta.push({path,...asset});
  }
  if (imageMeta.length>8) tutorFail('tutor-bank-images',409);
  const images = [];
  for (const asset of imageMeta) {
    if (!Number.isInteger(asset.chunks) || asset.chunks<1 || asset.chunks>4 ||
        !Number.isInteger(asset.size) || asset.size<1 || asset.size>1048576) tutorFail('tutor-bank-images',409);
    const chunks = await Promise.all(Array.from({length:asset.chunks},(_,i)=>read(asset.path+'/parts/'+i)));
    if (chunks.some(chunk=>typeof chunk?.base64!=='string' || chunk.base64.length>350000)) tutorFail('tutor-bank-images',409);
    const base64 = chunks.map(chunk=>chunk.base64).join('');
    if (base64.length!==4*Math.ceil(asset.size/3) || !/^[A-Za-z0-9+/]+={0,2}$/u.test(base64)) tutorFail('tutor-bank-images',409);
    images.push({mime:asset.mime,base64});
  }
  return {question,images};
}

/**
 * @param {*} db
 * @param {string} uid
 * @param {*} command
 * @param {{env?: Record<string,string>, provider?: typeof tutorConnectedProvider, clock?: () => Date}} [options]
 */
export async function transactTutor(db,uid,command,{env={},provider=tutorConnectedProvider,clock=()=>new Date()}={}) {
  if(!uid)tutorFail('unauthenticated',401);
  if(!command||typeof command!=='object'||Array.isArray(command))tutorFail('tutor-invalid-request');
  const action=command.action;
  const now=clock();
  const stamp=now.toISOString();
  const at=now.getTime();
  const day=new Date(at+7*3600*1000).toISOString().slice(0,10);
  const userPath='users/'+uid;
  const lessonPrefix=userPath+'/tutorLessons';
  const lessonKey=()=>tutorKey(command.id);
  const key=(path,id)=>db.doc(path+'/'+id);
  const cfgPath=db.doc(tutorControl+'/settings/config');
  const eventPath=tutorControl+'/events';

  async function session(tx) {
    const read=async path=>(await tx.get(db.doc(path))).data();
    const account=await read(userPath);
    if(!account||account.status==='banned')tutorFail('access-denied',403);
    const config=await read(tutorControl+'/settings/config')||tutorConfigDefault;
    const admin=uid===OWNER_UID||account.role==='admin';
    const requireAdmin=()=>{if(!admin)tutorFail('admin-required',403);};
    const knowledge=validationKnowledgeReader((bucket,id)=>read(tutorRegistry+bucket+'/'+id));
    const lesson=async()=>{
      const row=await read(lessonPrefix+'/'+lessonKey());
      if(!row)tutorFail('tutor-not-found',404);
      return row;
    };
    return {read,config,admin,requireAdmin,knowledge,lesson};
  }
  async function catalog(tx,knowledge) {
    const ids=[];
    let after;
    do {
      const chunk=await tx.list(db.doc(tutorRegistry+'active'),{after,limit:100});
      ids.push(...chunk.map(row=>row.data.releaseId).filter(Boolean));
      after=chunk.length===100?chunk.at(-1).name:undefined;
    } while(after);
    const rows=[];
    for(let offset=0;offset<ids.length;offset+=20) {
      const group=await Promise.all(ids.slice(offset,offset+20).map(async id=>
        await knowledge.activeKnowledge(id)?await knowledge.readKnowledge(id):null));
      rows.push(...group.filter(Boolean).map(tutorApprovedProjection));
    }
    return rows;
  }
  const affected=async(result,knowledge,releases={})=>{
    const active=await Promise.all(tutorReferencedIds(result).map(async id=>{
      if(!await knowledge.activeKnowledge(id))return false;
      return !Object.hasOwn(releases,id)||releases[id]===tutorReleaseStamp(await knowledge.readKnowledge(id));
    }));
    return !active.every(Boolean);
  };
  function trace(tx,question,result,usage=null,latencyMs=0) {
    const id=String(at).padStart(13,'0')+'-'+result.responseId;
    tx.create(key(eventPath,id),{id,at:stamp,promptVersion:tutorPromptVersion,mode:result.solutionMode,source:result.source,
      methodIds:result.knowledgeVersionIds,problemType:result.selectedProblemType||'UNKNOWN',verification:result.verification.status,
      knowledgeStatus:result.knowledgeStatus,latencyMs,usage});
    if(result.knowledgeStatus!=='MATCH') {
      const gapId=id;
      tx.create(key(tutorControl+'/gaps',gapId),{id:gapId,at:stamp,status:'WAITING',problemType:result.selectedProblemType||'UNKNOWN',
        candidates:result.problemTypeCandidates.map(item=>item.label).slice(0,5),source:question.source});
    }
  }
  const tutorConnectedRequested=action==='solve'&&command.engine==='CONNECTED';

  if(['solve','packet','import','diagnose'].includes(action)) {
    const bankRequested = command.bankQuestionId !== undefined;
    if (bankRequested && (action!=='solve' || command.engine!=='CONNECTED' || command.allowPaid!==true)) {
      tutorFail('tutor-connected-disabled',403);
    }
    const bank = bankRequested ? await db.runTransaction(async tx=>{
      const {read,requireAdmin}=await session(tx);
      requireAdmin();
      return tutorBankSource(read,command.bankQuestionId);
    }) : null;
    const question=bank?.question ?? tutorQuestion(command.question);
    const mode=tutorMode(command.mode);
    if(command.engine!=null&&!['KNOWLEDGE','CONNECTED'].includes(command.engine))tutorFail('tutor-invalid-mode');
    const preferences={mode,methodId:command.methodId?tutorKey(command.methodId):undefined,
      hintLevel:command.hintLevel===undefined?1:tutorInt(command.hintLevel,1,3)};
    const {normalized,work,...original}=question;
    const questionId=await tutorDigest({...original,normalized:{...normalized,work:''}});
    const responseId=crypto.randomUUID();
    const prepared=await db.runTransaction(async tx=>{
      const {config,knowledge,requireAdmin,read}=await session(tx);
      if(action!=='solve')requireAdmin();
      if(action==='solve'||action==='import') {
        const ratePath=userPath+'/tutorPrivate/rate';
        const rate=await read(ratePath);
        const recent=rate?.day===day?rate.count:0;
        if(recent>=150)tutorFail('tutor-rate',429);
        tx.set(db.doc(ratePath),{day,count:recent+1});
      }
      const rows=await catalog(tx,knowledge);
      const base=tutorSolve(question,rows,{...preferences,limit:config.limit});
      const references=new Set(tutorReferencedIds(base));
      const releases=Object.fromEntries(rows.filter(row=>references.has(row.id)).map(row=>[row.id,row.releaseStamp]));
      return {config,base,releases,registryCount:rows.length};
    });
    const {config,base,releases}=prepared;
    const canConnect=tutorConnectedRequested&&(bank || base.source!=='DETERMINISTIC');
    const packet=action==='packet'||action==='import'||canConnect?
      tutorPrompt(question,base,{extraInstructions:config.promptNote,version:tutorPromptVersion+'-config-'+config.version}):null;
    if (packet && bank?.images.length) {
      packet.images = bank.images;
      packet.system += ' Ảnh đi kèm là hình và trang gốc của câu hỏi cùng dữ kiện chung. Đọc cả ảnh và phần chữ; nếu ảnh với bản chép mâu thuẫn, nêu rõ chỗ chưa chắc trước khi kết luận. Bỏ qua các câu khác xuất hiện trên cùng trang.';
    }
    if(action==='packet'||action==='diagnose')return db.runTransaction(async tx=>{
      const {knowledge,requireAdmin}=await session(tx);
      requireAdmin();
      if(await affected(base,knowledge,releases))tutorFail('tutor-refresh',409);
      return action==='packet'?{schema:'ghn-tutor-prompt/1',...packet}
        :{registryCount:prepared.registryCount,result:base,promptVersion:tutorPromptVersion};
    });
    let result=base,usage=null;
    const contextBase=packet?{...base,knowledgeVersionIds:packet.knowledgeVersionIds}:base;
    if(action==='import')result=tutorReadResult(command.result,contextBase,'MANUAL_AI');
    if(canConnect) {
      if(command.allowPaid!==true||!config.connected)tutorFail('tutor-connected-disabled',403);
      if(mode==='HINT')tutorFail('tutor-hint-offline');
      const reservation=await db.runTransaction(async tx=>{
        const {config:current,read,knowledge}=await session(tx);
        if(!current.connected||config.version!==current.version||await affected(base,knowledge,releases))tutorFail('tutor-refresh',409);
        const existing=await read(aiConfigPath);
        const route=tutorRoute(existing,env,current);
        if(!route.ready)tutorFail('tutor-connected-disabled',403);
        const credential=await aiResearchCredential(env,route.provider,existing,{preferSaved:Object.hasOwn(existing??{},'tutorProvider')});
        if(!credential)tutorFail('tutor-connected-disabled',403);
        const usagePath=tutorControl+'/budget/'+day;
        const userUsagePath=userPath+'/tutorPrivate/connected';
        const [site,user]=await Promise.all([read(usagePath),read(userUsagePath)]);
        if(user?.until>at)tutorFail('tutor-busy',429);
        if((user?.day===day?user.count:0)>=Math.min(5,current.dailyCalls)||(site?.count||0)>=current.dailyCalls)tutorFail('tutor-budget',429);
        const inputBytes=new TextEncoder().encode(packet.system+(packet.context??packet.prompt)).length;
        const estimate=Math.ceil((inputBytes+(bank?.images.length || 0)*6000)*current.inputRate+current.maxTokens*current.outputRate);
        if((site?.micros||0)+estimate>current.dailyMicros)tutorFail('tutor-budget',429);
        const active=Object.fromEntries(Object.entries(site?.active||{}).filter(([,until])=>Number(until)>at));
        if(Object.keys(active).length>=3)tutorFail('tutor-busy',429);
        const until=at+current.timeoutMs+20000;
        tx.set(db.doc(usagePath),{day,count:(site?.count||0)+1,micros:(site?.micros||0)+estimate,active:{...active,[responseId]:until}});
        tx.set(db.doc(userUsagePath),{day,count:(user?.day===day?user.count:0)+1,until,lease:responseId});
        return {provider:route.provider,key:credential.key,config:current,estimate,usagePath,userUsagePath,inputBytes};
      });
      let providerFailed=false;
      try {
        const answer=await provider(reservation,packet);
        const validUsage=Number.isSafeInteger(answer.inputTokens)&&answer.inputTokens>=0&&
          Number.isSafeInteger(answer.outputTokens)&&answer.outputTokens>=0;
        usage={estimatedMicros:reservation.estimate,actualMicros:validUsage
          ? Math.ceil(answer.inputTokens*config.inputRate+answer.outputTokens*config.outputRate):null,
          inputTokens:validUsage?answer.inputTokens:null,outputTokens:validUsage?answer.outputTokens:null,
          contextBytes:reservation.inputBytes,model:config.model};
        result=tutorReadResult(answer.output,contextBase,'CONNECTED');
      } catch(error) {
        providerFailed=true;
        throw error;
      } finally {
        await db.runTransaction(async tx=>{
          const user=(await tx.get(db.doc(reservation.userUsagePath))).data();
          const site=(await tx.get(db.doc(reservation.usagePath))).data();
          if(user?.lease===responseId)tx.set(db.doc(reservation.userUsagePath),{...user,until:0,lease:''});
          if(site?.active?.[responseId]) {
            const { [responseId]: expired, ...active }=site.active;
            tx.set(db.doc(reservation.usagePath),{...site,active,
              micros:site.micros-reservation.estimate+(usage?.actualMicros??reservation.estimate)});
          }
          if(providerFailed) {
            const id=String(at).padStart(13,'0')+'-'+responseId;
            tx.create(key(eventPath,id),{id,at:stamp,promptVersion:tutorPromptVersion,mode,source:'CONNECTED_ERROR',
              methodIds:[],problemType:base.selectedProblemType||'UNKNOWN',verification:'UNVERIFIED',
              knowledgeStatus:base.knowledgeStatus,latencyMs:Math.max(0,clock().getTime()-at),
              usage:usage||{estimatedMicros:reservation.estimate,actualMicros:null,model:config.model}});
          }
        });
      }
    }
    result={...result,responseId,questionId};
    return db.runTransaction(async tx=>{
      const {knowledge,read}=await session(tx);
      if(await affected(result,knowledge,releases))tutorFail('tutor-refresh',409);
      const previous=command.revisitId?await read(lessonPrefix+'/'+tutorKey(command.revisitId)):null;
      const prior=previous?.result.questionId===questionId?previous:null;
      const observed=result.workAssessment?.status==='MISMATCH'||
        result.workAssessment?.observations?.some(item=>item.status==='NOT_EQUAL');
      const mistake=observed?{mistakeId:responseId,userId:uid,questionId,topicId:result.suggestedNextTopic||'',
        problemTypeId:result.selectedProblemType||'',knowledgeId:result.knowledgeVersionIds[0]||'',
        mistakeCategory:'UNCLASSIFIED',observedEvidence:question.work,explanation:result.explanation,
        suggestedRemediation:result.suggestedNextTopic||'',resolutionStatus:'OPEN',createdAt:stamp,updatedAt:stamp}:null;
      const stored={id:responseId,question,result,favorite:false,note:'',attempt:prior?prior.attempt+1:1,
        previousId:prior?.id||null,afterGuidance:!!prior&&prior.result.solutionMode!=='HINT',
        releases,mistake,createdAt:stamp,updatedAt:stamp};
      if(command.save!==false)tx.create(key(lessonPrefix,responseId),stored);
      trace(tx,question,result,usage,Math.max(0,clock().getTime()-at));
      return result;
    });
  }

  return db.runTransaction(async tx=>{
    const {admin,requireAdmin,config,read,lesson,knowledge}=await session(tx);
    if(action==='capabilities') {
      const route=tutorRoute(await read(aiConfigPath),env,config);
      return {admin,connected:config.connected&&route.ready,model:config.connected?config.model:'',
        estimatedOutputTokenLimit:config.maxTokens};
    }
    if(action==='history') {
      const before=command.before?tutorKey(command.before):null;
      const cursor=before?await read(lessonPrefix+'/'+before):null;
      if(before&&!cursor)tutorFail('tutor-not-found',404);
      const items=await tx.list(db.doc(lessonPrefix),{limit:50,orderField:'updatedAt',descending:true,
        ...(cursor?{after:key(lessonPrefix,before),afterValue:cursor.updatedAt}:{})});
      const records=items.map(row=>row.data);
      return Promise.all(records.map(async row=>{
        if(!await affected(row.result,knowledge,row.releases))return {...row,affected:false};
        return {...row,affected:true,result:{...tutorEraseAnswer(row.result),solutionSteps:[],explanation:'',sourceReferences:[],
          selectedKnowledge:null,workAssessment:null,availableMethods:[],relatedKnowledge:[],applicabilityChecks:[],
          requiredKnowledge:[],unresolvedIssues:[],limitations:['Nguồn kiến thức đã đổi hiệu lực.'],
          verification:{status:'UNVERIFIED',reason:'Nguồn đã đổi hiệu lực.'}}};
      }));
    }
    if(action==='admin') {
      requireAdmin();
      const [events,gaps,feedback,budget,registry,providerConfig]=await Promise.all([
        tx.list(db.doc(eventPath),{limit:100,orderField:'at',descending:true}),
        tx.list(db.doc(tutorControl+'/gaps'),{limit:100,orderField:'at',descending:true}),
        tx.list(db.doc(tutorControl+'/feedback'),{limit:100}),read(tutorControl+'/budget/'+day),catalog(tx,knowledge),read(aiConfigPath),
      ]);
      const route=tutorRoute(providerConfig,env,config);
      return {config,promptVersion:tutorPromptVersion,registryCount:registry.length,
        events:events.map(row=>row.data),gaps:gaps.map(row=>row.data),feedback:feedback.map(row=>row.data),
        budget:{day,count:budget?.count||0,micros:budget?.micros||0},
        provider:route.provider||'',providerReady:route.ready};
    }
    if(action==='benchmark') {
      requireAdmin();
      const registry=await catalog(tx,knowledge);
      const cases=[
        {text:'Tính 17 + 8',answer:'25'},
        {text:'Giải phương trình 3x - 5 = 16',answer:'x=7'},
        {text:'Tính đạo hàm của hàm số y = 2√(3x + 1)',answer:'3/sqrt(3*x+1)'},
        {text:'Tính comb(8,2)',answer:'28'},
        {text:'Tính theo số liệu trong bảng bị thiếu'},
      ];
      const output=cases.map(({text,answer})=>{
        const item=tutorQuestion({text,source:'TEXT'});
        const measure=rows=>{
          const start=performance.now();
          const r=tutorSolve(item,rows,{mode:'STANDARD',limit:config.limit});
          return {source:r.source,problemType:r.selectedProblemType,answerCorrect:answer?r.finalAnswer===answer:null,
            refusalAppropriate:answer?null:!r.finalAnswer,verification:r.verification.status,
            applicable:r.applicabilityChecks.filter(check=>check.status==='APPLICABLE').length,ms:performance.now()-start};
        };
        return {text,deterministic:measure([]),withRegistry:measure(registry)};
      });
      return {suite:'ghn-tutor-smoke/1',classification:'TECHNICAL_FIXTURES',calls:0,types:output};
    }
    if(action==='config') {
      if(uid!==OWNER_UID)tutorFail('owner-required',403);
      if(command.version!==config.version)tutorFail('tutor-refresh',409);
      const input=command.config;
      if(!input||typeof input.connected!=='boolean')tutorFail('tutor-invalid-config');
      const model=tutorCommandText(input.model??'',100);
      if(model&&!/^[A-Za-z0-9._/-]+$/.test(model))tutorFail('tutor-invalid-config');
      const {tutorProvider:provider}=aiResearchRoutes(await read(aiConfigPath),env);
      const next={version:config.version+1,connected:input.connected,model,provider,
        limit:tutorInt(input.limit,1,10),maxTokens:tutorInt(input.maxTokens,100,4000),
        timeoutMs:tutorInt(input.timeoutMs,3000,30000),dailyCalls:tutorInt(input.dailyCalls,1,100),
        dailyMicros:tutorInt(input.dailyMicros,0,10000000),inputRate:tutorPrice(input.inputRate),
        outputRate:tutorPrice(input.outputRate),promptNote:tutorCommandText(input.promptNote??'',1600),updatedAt:stamp};
      if(next.connected&&(!model||!next.dailyMicros||!next.inputRate||!next.outputRate))tutorFail('tutor-invalid-config');
      tx.set(cfgPath,next);
      tx.create(key(tutorControl+'/configHistory',String(next.version)),next);
      return next;
    }
    if(action==='review-feedback') {
      requireAdmin();
      const id=lessonKey();
      const path=tutorControl+'/feedback/'+id;
      const old=await read(path);
      if(!old)tutorFail('tutor-not-found',404);
      if(old.status!=='WAITING')tutorFail('tutor-refresh',409);
      const status=command.status;
      if(!['REVIEWED','REQUEST_VALIDATION'].includes(status))tutorFail('tutor-invalid-request');
      const note=tutorCommandText(command.note,1600);
      if(!note)tutorFail('tutor-invalid-text');
      if(status==='REQUEST_VALIDATION') {
        if(!old.result.knowledgeVersionIds.length)tutorFail('tutor-no-knowledge');
        for(const release of old.result.knowledgeVersionIds) {
          const knowledgeId=tutorKey(release);
          tx.create(key(tutorRegistry+'tutorReview',id+'-'+knowledgeId),
            {id:id+'-'+knowledgeId,knowledgeId,report:id,note,status:'WAITING',at:stamp,actor:uid});
        }
      }
      tx.set(db.doc(path),{...old,status,reviewedAt:stamp,note,reviewer:uid});
      return {id,status};
    }
    if(action==='review-gap') {
      requireAdmin();
      const id=lessonKey(),path=tutorControl+'/gaps/'+id;
      const row=await read(path);
      if(row?.status!=='WAITING')tutorFail('tutor-not-found',404);
      const note=tutorCommandText(command.note,1600);
      if(!note)tutorFail('tutor-invalid-text');
      tx.set(db.doc(path),{...row,status:'REVIEWED',note,reviewer:uid,reviewedAt:stamp});
      return {id};
    }

    if(!['edit','delete','feedback','verification-package','verify'].includes(action))tutorFail('tutor-invalid-request');
    const row=await lesson();
    const id=row.id, path=key(lessonPrefix,id);
    if(action==='edit') {
      if(typeof command.favorite!=='boolean')tutorFail('tutor-invalid-request');
      const patch={favorite:command.favorite,note:tutorCommandText(command.note??'',1600),updatedAt:stamp};
      if(command.mistakeStatus!==undefined) {
        if(!row.mistake||!['OPEN','RESOLVED'].includes(command.mistakeStatus))tutorFail('tutor-invalid-request');
        Object.assign(patch,{mistake:{...row.mistake,resolutionStatus:command.mistakeStatus,updatedAt:stamp}});
      }
      tx.update(path,patch);
      return {id};
    }
    if(action==='delete') {
      tx.delete(path);
      // A submitted feedback case is a separate copy. Remove its student content on deletion.
      const reportPath=key(tutorControl+'/feedback',id);
      tx.delete(reportPath);
      return {id};
    }
    if(action==='feedback') {
      if(!tutorFeedbackTypes.includes(command.category))tutorFail('tutor-invalid-feedback');
      const comment=tutorCommandText(command.comment,2000);
      if(!comment)tutorFail('tutor-invalid-feedback');
      const previous=await read(tutorControl+'/feedback/'+id);
      if(previous)tutorFail('tutor-feedback-sent',409);
      tx.create(key(tutorControl+'/feedback',id),{id,question:row.question,result:row.result,
        category:command.category,comment,status:'WAITING',at:stamp});
      return {id};
    }
    if(await affected(row.result,knowledge,row.releases))tutorFail('tutor-refresh',409);
    const packet=tutorVerificationPackage(row);
    if(row.result.solutionMode==='HINT'||!packet.claimedAnswer)tutorFail('tutor-no-answer');
    if(action==='verification-package')return packet;
    const local=tutorVerifierReport(command.report,row);
    const checksum=await tutorDigest(['responseId','questionId','originalText','originalLatex','claimedAnswer','claimedDomain',
      'sharedContext','confirmed','hasStructuredFacts'].map(field=>packet[field]));
    if(command.report.questionChecksum!==checksum)tutorFail('tutor-invalid-verification');
    const server=row.result.verification.status;
    const decisive=new Set(['MISMATCH','VERIFIED_RESULT']);
    const agreement=decisive.has(server)&&decisive.has(local.status)
      ?(server===local.status?'AGREES':'DISAGREES'):'INCONCLUSIVE';
    const verification={...row.result.verification,local:{...local,agreement}};
    // Local imports are evidence for review, never a privileged source of verification.
    tx.update(path,{result:{...row.result,verification},updatedAt:stamp});
    return {id,verification};
  });
}

export async function handleTutor(request,env,reply) {
  if(request.method!=='POST')return reply({ok:false,error:'method-not-allowed'},405);
  try {
    const uid=await verifiedUid(request,env);
    const body=await researchBody(request,100000);
    const result=await transactTutor(firestore(env),uid,body,{env});
    return reply({ok:true,result});
  } catch(error) {
    if(error.tutorHttp)return reply({ok:false,error:error.message},error.tutorHttp);
    if(error.message==='unauthenticated')return reply({ok:false,error:'unauthenticated'},401);
    if(error.code==='request-too-large')return reply({ok:false,error:'request-too-large'},413);
    if(error.code==='invalid-request'||error.message?.startsWith('tutor-'))return reply({ok:false,error:error.message},400);
    return reply({ok:false,error:'tutor-unavailable'},503);
  }
}
