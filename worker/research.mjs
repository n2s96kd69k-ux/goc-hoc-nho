import {verifiedUid,firestore,readDocument} from './transport.mjs';
import {OWNER_UID} from './economy.mjs';
import {aiConfigPath,aiResearchCredential,aiResearchRoutes,aiTextRequest} from './vact-ai.mjs';
import {roles,pendingResearchRoles,completeResearchRole,reviewedExperimentRecords,eligible,questionSnapshot,promptFor,promptVersion,estimate,validateResult,requestKey,maxProviderCalls} from '../js/research/phase2/model.mjs';

const researchPath='research/phase2/';
const bankPath='research/phase1/';
const researchError=code=>Object.assign(new Error(code),{code});
const nativeEndpoint='https://api.anthropic.com/v1/messages';
export function researchConfig(env,credential,provider=credential?.provider ?? 'claude',phase2Rates) {
  const hasKey=credential===undefined ? Boolean(env.RESEARCH_CLAUDE_KEY?.trim()) : Boolean(credential?.key);
  const claude=provider==='claude';
  const model=claude ? env.RESEARCH_CLAUDE_MODEL||credential?.model||'claude-sonnet-4-6' : credential?.model ?? '';
  const taskModel=claude ? model : provider+'/'+model;
  const supportedRates=provider==='openai' && model==='gpt-4.1-mini' ? {inputRate:0.4,outputRate:1.6}
    : provider==='teamsoclo' && phase2Rates?.model===model ? phase2Rates : null;
  const validClaudeURL=!claude || !env.RESEARCH_CLAUDE_BASE_URL || env.RESEARCH_CLAUDE_BASE_URL===nativeEndpoint;
  const defaultClaude=model==='claude-sonnet-4-6';
  const config={
    provider,model,taskModel,
    inputRate:Number(claude ? env.RESEARCH_INPUT_USD_PER_MTOK??(defaultClaude?3:NaN) : supportedRates?.inputRate),
    outputRate:Number(claude ? env.RESEARCH_OUTPUT_USD_PER_MTOK??(defaultClaude?15:NaN) : supportedRates?.outputRate),
    maxTokens:Math.min(4000,Math.max(256,Number(env.RESEARCH_MAX_TOKENS)||1800)),
    timeout:Math.min(25000,Math.max(2000,Number(env.RESEARCH_TIMEOUT_MS)||18000)),
    maxConcurrent:1,retry:0,
  };
  if(!hasKey || !validClaudeURL || !/^[A-Za-z0-9._-]{1,100}$/.test(model) || taskModel.length>100) return {configured:false,provider};
  if(![config.inputRate,config.outputRate].every(rate=>Number.isFinite(rate) && rate>0)) {
    return {configured:false,provider,model,reason:'provider-pricing'};
  }
  return {configured:true,...config};
}
export const mockResearchProvider=outputs=>async role=>{
  const result=outputs[role];
  if(result instanceof Error)throw result;
  return {value:validateResult(role,result),input:100,output:80};
};
export function claudeResearchProvider(config,key,fetcher=fetch) {
  if(config.baseURL && config.baseURL!==nativeEndpoint) throw researchError('provider-configuration');
  return researchTextProvider({...config,provider:'claude'},key,fetcher);
}

export function researchTextProvider(config,key,fetcher=fetch) {
  return async (role,prompt,maxTokens)=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),config.timeout);
    try {
      const {url,headers,body:payload}=aiTextRequest(config.provider,key,config.model,maxTokens,prompt.system,prompt.text);
      const response=await fetcher(url,{
        method:'POST',redirect:'manual',signal:controller.signal,headers,body:payload,
      });
      if(!response.ok)throw researchError('provider-error');
      const body=await researchBody(response,120000);
      const team=Array.isArray(body.output) ? body.output.filter(item=>item?.type==='message' && (!item.role || item.role==='assistant'))
        .flatMap(item=>Array.isArray(item.content)?item.content:[]).filter(part=>part?.type==='output_text').map(part=>part.text).join('') : '';
      const completion=config.provider==='claude' ? body.content?.filter?.(part=>part?.type==='text').map(part=>part.text).join('')
        : config.provider==='teamsoclo' ? team||body.output_text : body.choices?.[0]?.message?.content;
      const limited=body.status==='incomplete'||body.stop_reason==='max_tokens'||body.choices?.[0]?.finish_reason==='length';
      const input=body.usage?.input_tokens??body.usage?.prompt_tokens;
      const output=body.usage?.output_tokens??body.usage?.completion_tokens;
      const validUsage=Number.isSafeInteger(input)&&input>=0&&Number.isSafeInteger(output)&&output>=0;
      if(typeof completion!=='string'||limited||body.error) {
        throw Object.assign(researchError('invalid-provider-result'),validUsage?{input,output}:{});
      }
      if(!validUsage)throw researchError('missing-provider-usage');
      try {return {value:validateResult(role,JSON.parse(completion)),input,output};}
      catch {throw Object.assign(researchError('invalid-provider-result'),{input,output});}
    } catch(error) {
      if(controller.signal.aborted)throw researchError('provider-timeout');
      if(error.code)throw error;
      throw researchError('provider-error');
    } finally {clearTimeout(timer);}
  };
}
export async function researchBody(message,max) {
  const stream=message.body?.getReader();
  if(!stream)throw researchError('invalid-request');
  const decoder=new TextDecoder();
  let size=0, text='';
  try {
    while(true) {
      const {done,value}=await stream.read();
      if(done)break;
      size+=value.byteLength;
      if(size>max)throw researchError('request-too-large');
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  } catch(error) {
    await stream.cancel().catch(()=>{});
    throw error.code?error:researchError('invalid-request');
  } finally {stream.releaseLock();}
}

export async function executeResearch(db,uid,id,expectedVersion,config,provider,now=Date.now,requestedRole) {
  const taskRef=db.doc(researchPath+'tasks/'+id), gate=db.doc(researchPath+'service/claude');
  const lease=crypto.randomUUID();
  const getTask=async(tx,ref)=>{
    const snapshot=await tx.get(ref);
    return snapshot.exists?snapshot.data():null;
  };
  const log=(tx,operation,details)=>tx.create(db.doc(researchPath+'logs/'+crypto.randomUUID()),{
    operation,details,target:id,actor:uid,updatedAt:new Date(now()).toISOString(),
  });
  function save(tx,before,patch) {
    const task={...before,...patch,version:before.version+1,actor:uid,updatedAt:new Date(now()).toISOString()};
    tx.create(db.doc(researchPath+'tasks/'+id+'/versions/'+before.version),before);
    tx.set(taskRef,task);
    return task;
  }
  function complete(tx,task,role,value,usage,spent,cacheHit) {
    const next=completeResearchRole(task,role,value);
    const saved=save(tx,task,{...next,usage:{...(task.usage||{}),[role]:{...usage,cacheHit}},
      spent,reservation:null,lastError:''});
    if(next.status==='READY_FOR_EXPERIMENT') {
      for(const {method,experiment} of reviewedExperimentRecords({...saved,id},uid,saved.updatedAt)) {
        tx.create(db.doc(researchPath+'methods/'+method.id),method);
        tx.create(db.doc(researchPath+'experiments/'+experiment.id),experiment);
      }
    }
    return saved;
  }
  const held=await db.runTransaction(async tx=>{
    const task=await getTask(tx,taskRef), state=await getTask(tx,gate);
    const role=requestedRole||roles[task?.status];
    if(!task||task.version!==expectedVersion||!pendingResearchRoles(task).includes(role)||task.mode!=='claude'||task.model!==(config.taskModel??config.model)||
      task.promptVersion!==promptVersion)throw researchError('invalid-stage');
    if(state?.until>now())throw researchError('provider-busy');
    if(!Array.isArray(task.sources)||task.sources.length===0||task.sources.length>4)throw researchError('invalid-sources');
    const originals=await Promise.all(task.sources.map(async version=>{
      const row=await getTask(tx,db.doc(bankPath+'questions/'+version.id));
      if(!eligible(row)||row.version!==version.version)throw researchError('invalid-sources');
      const exam=await getTask(tx,db.doc(bankPath+'exam_sets/'+row.exam_id));
      if(!exam||exam.deleted_at)throw researchError('invalid-sources');
      const group=row.question_group_id&&await getTask(tx,db.doc(bankPath+'question_groups/'+row.question_group_id));
      if((row.question_group_id||'')!==version.groupId||(group?.version||0)!==version.groupVersion)throw researchError('invalid-sources');
      return questionSnapshot({...row,id:version.id},group?{...group,id:row.question_group_id}:null);
    }));
    const classification=new Map((task.classification||[]).map(item=>[item.id,item]));
    const sources=originals.map(row=>({...row,classification:classification.get(row.id)||row.classification}));
    const prompt=promptFor(role,sources,task.result,task.objective);
    const key=await requestKey({promptVersion,model:config.taskModel??config.model,role,prompt});
    const cacheRef=db.doc(researchPath+'provider_cache/'+key);
    const existing=await getTask(tx,cacheRef);
    if(existing) {
      const taskResult=complete(tx,task,role,existing.value,{input:0,output:0,cost:0},task.spent||0,true);
      log(tx,'Dùng bộ nhớ đệm',role);
      return {done:true,status:taskResult.status};
    }
    const maxTokens=Math.min(task.maxTokens,config.maxTokens);
    const projected=estimate(prompt,maxTokens,config);
    if((task.spent||0)+projected.cost>task.budget||(task.calls||0)>=maxProviderCalls)throw researchError('budget-exceeded');
    const until=now()+config.timeout+10000;
    const reserved=save(tx,task,{reservation:{lease,until,cost:projected.cost},calls:(task.calls||0)+1,
      spent:(task.spent||0)+projected.cost,estimate:projected});
    tx.set(gate,{lease,until});
    log(tx,'Giữ ngân sách',role+' '+projected.cost.toFixed(6)+' USD');
    return {role,prompt,maxTokens,cacheRef,task:reserved};
  });
  if(held.done)return held;
  let answer, failure;
  try {answer=await provider(held.role,held.prompt,held.maxTokens);}
  catch(error){failure=error;}
  return db.runTransaction(async tx=>{
    const task=await getTask(tx,taskRef), state=await getTask(tx,gate);
    const cached=await getTask(tx,held.cacheRef);
    if(state?.lease===lease)tx.set(gate,{lease:'',until:0});
    if(task?.reservation?.lease!==lease)return {status:task?.status||'FAILED'};
    const input=answer?.input??failure?.input,output=answer?.output??failure?.output;
    const actual=Number.isSafeInteger(input)&&Number.isSafeInteger(output)
      ? (input*config.inputRate+output*config.outputRate)/1e6:null;
    const spent=actual===null?task.spent:Math.max(0,task.spent-task.reservation.cost+actual);
    const usage={input:input??null,output:output??null,cost:actual,reserved:task.reservation.cost};
    if(task.status!==held.task.status || task.paused) {
      save(tx,task,{reservation:null,spent,lastUsage:usage});
      log(tx,'Dừng nhận kết quả',task.status);
      return {status:task.status};
    }
    if(failure) {
      save(tx,task,{reservation:null,spent,status:'FAILED',lastUsage:usage,lastError:failure.code||'provider-error'});
      log(tx,'Lỗi nhà cung cấp',failure.code||'provider-error');
      return {status:'FAILED',error:failure.code||'provider-error'};
    }
    if(!cached)tx.create(held.cacheRef,{value:answer.value,model:config.model,role:held.role});
    const next=complete(tx,task,held.role,answer.value,usage,spent,false);
    log(tx,'Lưu kết quả',held.role);
    return {status:next.status};
  });
}
export async function handleResearch(request,env,path,reply) {
  try {
    const uid=await verifiedUid(request,env);
    const account=await readDocument(env,'users/'+uid);
    if(!account||account.status==='banned'||(uid!==OWNER_UID&&account.role!=='admin'))throw researchError('admin-required');
    const diagnostics=path==='/api/research/config'&&request.method==='GET';
    if(!diagnostics&&(path!=='/api/research/run'||request.method!=='POST'))return reply({error:'not-found'},404);
    const settings=await readDocument(env,aiConfigPath);
    const route=aiResearchRoutes(settings,env);
    const credential=route.phase2Configured ? await aiResearchCredential(env,route.phase2Provider,settings,{preferSaved:true}) : null;
    const config=researchConfig(env,credential,route.phase2Provider,route.phase2Rates);
    if(diagnostics)return reply({ok:true,result:config});
    if(!config.configured)throw researchError(config.reason||'provider-configuration');
    const body=await researchBody(request,4096);
    if(!body?.allowPaid||!(/^[a-f0-9]{64}$/).test(body.id)||!Number.isSafeInteger(body.version))throw researchError('invalid-request');
    if(body.provider!==undefined&&body.provider!==config.provider)throw researchError('provider-changed');
    const result=await executeResearch(firestore(env),uid,body.id,body.version,config,researchTextProvider(config,credential.key),Date.now,body.role);
    return reply({ok:true,result});
  } catch(error) {
    const code=error.code||(['unauthenticated','configuration-error','database-error','ai-config-key','service-auth-failed'].includes(error.message)?error.message:'research-error');
    return reply({ok:false,error:code},code==='unauthenticated'?401:code==='admin-required'?403:
      code==='provider-changed'?409:
      ['provider-configuration','provider-pricing','configuration-error','database-error','ai-config-key','service-auth-failed'].includes(code)?503:400);
  }
}
