import test from 'node:test';
import assert from 'node:assert/strict';
import { eligible, promptFor, validateResult, transition, estimate, splitBatches } from '../js/research/phase2/model.mjs';
test('research uses explicitly authorized questions and excludes holdout', () => {
  assert.ok(eligible({research_status:'research'}));
  assert.equal(eligible({research_status:'holdout'}), false);
  assert.equal(eligible({research_status:'validation'}), false);
});
test('independent solver never receives the researcher output or the reference answer', () => {
  const questions=[{id:'q1',question_text:'x+1=2',correct_answer:'1',options:{},version:1}];
  const prompt=promptFor('independent',questions,{researcher:{secret:'DO NOT SHARE'}});
  assert.doesNotMatch(prompt.text,/DO NOT SHARE|correct_answer/);
  assert.throws(()=>promptFor('critic',questions,{}),/độc lập/);
});
test('validation, budget and state reject invalid actions', () => {
  assert.throws(()=>validateResult('critic',{verified:true}),/schema/i);
  assert.throws(()=>transition('CANCELLED','RESEARCHING'),/trạng thái/);
  assert.ok(estimate('hello',500,{inputRate:3,outputRate:15}).cost > 0);
  assert.deepEqual(splitBatches([{id:'q1'},{id:'q2'}],1).map(x=>x.length),[1,1]);
});

import {executeResearch, mockResearchProvider, claudeResearchProvider, researchConfig, researchTextProvider} from '../worker/research.mjs';
import {promptVersion} from '../js/research/phase2/model.mjs';

const outputs={
  researcher:{analysis:'Phân tích phương trình',knowledge:[],methods:[]},
  independent:{solution:'Chuyển 1 sang vế phải'},
  critic:{assessment:'Hợp lệ trên số thực',decision:'experiment'},
};
const cfg={model:'test-model',maxTokens:1000,timeout:100,inputRate:3,outputRate:15,baseURL:'https://api.anthropic.com/v1/messages'};
const taskId='a'.repeat(64);
const taskPath='research/phase2/tasks/'+taskId;
function memory(status='RESEARCHING',budget=1) {
  const q='research/phase1/questions/q1';
  const data=new Map([
    [q,{question_text:'x+1=2',version:1,research_status:'research',exam_id:'e1'}],
    ['research/phase1/exam_sets/e1',{}],
    [taskPath,{status,budget,model:'test-model',version:1,maxTokens:1000,mode:'claude',promptVersion,
      sources:[{id:'q1',version:1,groupId:'',groupVersion:0}],result:{},objective:'V-ACT'}],
  ]);
  return {data,doc:name=>name,runTransaction:async fn=>{
    const edits=new Map();
    const result=await fn({
      get:async name=>({exists:data.has(name),data:()=>structuredClone(data.get(name))}),
      set:(name,value)=>edits.set(name,structuredClone(value)),
      create:(name,value)=>{if(data.has(name)||edits.has(name))throw Error('existing');edits.set(name,structuredClone(value));},
    });
    edits.forEach((value,key)=>data.set(key,value));
    return result;
  }};
}
test('mock runs in three isolated stages and stores versioned usage',async()=>{
  const db=memory(), provider=mockResearchProvider(outputs), seen=[];
  const run=(role,prompt,limit)=>{
    seen.push({role,prompt});return provider(role,prompt,limit);
  };
  for(const next of ['INDEPENDENT_SOLVING','REVIEWING','READY_FOR_EXPERIMENT']){
    const task=db.data.get(taskPath);
    assert.equal((await executeResearch(db,'admin',taskId,task.version,cfg,run)).status,next);
  }
  assert.doesNotMatch(seen[1].prompt.text,/Phân tích phương trình/);
  assert.match(seen[2].prompt.text,/Phân tích phương trình/);
  assert.equal(db.data.get(taskPath).usage.critic.output,80);
  assert.ok(db.data.has(taskPath+'/versions/1'));
  await assert.rejects(executeResearch(db,'admin',taskId,1,cfg,run),/invalid-stage/);
});
test('worker fails closed on budget, holdout, provider errors and stale retry',async()=>{
  let db=memory('RESEARCHING',0.000001), calls=0;
  const run=async()=>{calls++;throw Object.assign(Error('timeout'),{code:'provider-timeout'});};
  await assert.rejects(executeResearch(db,'admin',taskId,1,cfg,run),/budget-exceeded/);
  assert.equal(calls,0);
  db=memory();
  db.data.get('research/phase1/questions/q1').research_status='holdout';
  await assert.rejects(executeResearch(db,'admin',taskId,1,cfg,run),/invalid-sources/);
  assert.equal(calls,0);
  db=memory();
  assert.equal((await executeResearch(db,'admin',taskId,1,cfg,run)).status,'FAILED');
  assert.equal(db.data.get(taskPath).lastError,'provider-timeout');
  assert.equal(db.data.get(taskPath).lastUsage.cost,null);
  await assert.rejects(executeResearch(db,'admin',taskId,1,cfg,run),/invalid-stage/);
  assert.equal(calls,1);
});
test('cancelling a pending provider call discards its result',async()=>{
  const db=memory();
  const provider=async()=>{
    db.data.get(taskPath).status='CANCELLED';
    return {value:outputs.researcher,input:10,output:20};
  };
  assert.equal((await executeResearch(db,'admin',taskId,1,cfg,provider)).status,'CANCELLED');
  assert.equal(db.data.get(taskPath).result.researcher,undefined);
});
test('Claude adapter restricts origin and handles timeout and HTTP errors',async()=>{
  assert.equal(researchConfig({RESEARCH_CLAUDE_BASE_URL:'http://localhost',RESEARCH_CLAUDE_KEY:'test'}).configured,false);
  assert.throws(()=>claudeResearchProvider({...cfg,baseURL:'http://localhost'},'test'),/configuration/);
  const prompt={system:'Test',text:'Test'};
  const http=claudeResearchProvider(cfg,'test',async()=>new Response('{}',{status:429}));
  await assert.rejects(http('researcher',prompt,256),/provider-error/);
  const wait=claudeResearchProvider({...cfg,timeout:10},'test',async(_,opts)=>new Promise((resolve,reject)=>
    opts.signal.addEventListener('abort',()=>reject(opts.signal.reason),{once:true})));
  await assert.rejects(wait('researcher',prompt,256),/provider-timeout/);
});
test('OpenAI research uses its own request format and maps the provider usage into the shared budget',async()=>{
  const config=researchConfig({},{provider:'openai',model:'gpt-4.1-mini',key:'test-only'});
  assert.equal(config.configured,true);
  assert.equal(config.taskModel,'openai/gpt-4.1-mini');
  const provider=researchTextProvider(config,'test-only',async(url,request)=>{
    assert.equal(url,'https://api.openai.com/v1/chat/completions');
    assert.equal(request.headers.Authorization,'Bearer test-only');
    const body=JSON.parse(request.body);
    assert.equal(body.model,'gpt-4.1-mini');
    assert.equal(body.max_completion_tokens,256);
    return Response.json({choices:[{message:{content:JSON.stringify(outputs.researcher)}}],
      usage:{prompt_tokens:100,completion_tokens:40}});
  });
  assert.deepEqual(await provider('researcher',{system:'Test',text:'Input'},256),
    {value:{...outputs.researcher,classifications:''},input:100,output:40});
  assert.equal(researchConfig({},{provider:'teamsoclo',model:'gpt-6-luna',key:'test-only'},'teamsoclo',
    {model:'gpt-5.6-luna',inputRate:2,outputRate:6}).reason,'provider-pricing');
});
test('cache avoids a duplicate paid request for the same prompt and model',async()=>{
  const db=memory(), run=mockResearchProvider(outputs);
  await executeResearch(db,'admin',taskId,1,cfg,run);
  const otherId='b'.repeat(64);
  const original=db.data.get(taskPath+'/versions/1');
  db.data.set('research/phase2/tasks/'+otherId,{...original,budget:0});
  const result=await executeResearch(db,'admin',otherId,1,cfg,()=>{throw Error('unexpected provider call');});
  assert.equal(result.status,'INDEPENDENT_SOLVING');
  assert.equal(db.data.get('research/phase2/tasks/'+otherId).usage.researcher.cacheHit,true);
});

test('configured provider can finish independent branch first and register reviewed methods',async()=>{
  const db=memory();
  db.data.get(taskPath).attempt=1;
  const run=mockResearchProvider({...outputs,researcher:{...outputs.researcher,methods:[{title:'Phương pháp mới'}]}});
  const request=role=>executeResearch(db,'admin',taskId,db.data.get(taskPath).version,cfg,run,Date.now,role);
  await assert.rejects(request('critic'),/invalid-stage/);
  assert.equal((await request('independent')).status,'RESEARCHING');
  assert.equal((await request('researcher')).status,'REVIEWING');
  assert.equal((await request('critic')).status,'READY_FOR_EXPERIMENT');
  const queue=db.data.get('research/phase2/experiments/'+taskId+'-1-1');
  assert.equal(queue.status,'WAITING');
  assert.ok(queue.configurationRequired);
});
