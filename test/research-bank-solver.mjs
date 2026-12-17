import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import worker from '../worker/index.mjs';
import {compareBankScanAnswers,runBankScanSolveStage,transactBankSolve} from '../worker/bank-solver.mjs';
import {decode,encode} from '../worker/transport.mjs';
import {digest,hash} from '../js/research/model.mjs';

const root = 'research/phase1/';
const solver = {provider:'openai',model:'gpt-4.1-mini'};
const verifier = {provider:'claude',model:'claude-sonnet-4-6'};
const connections = {solver,verifier,dailyCallLimit:30};
const base64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qS0AAAAASUVORK5CYII=';
const bytes = Uint8Array.from(atob(base64),char=>char.charCodeAt(0));
const image = await digest(bytes);
const sourceBox = {page:1,x:0,y:0,w:1,h:1,asset_id:image};
const reading = (answer='B',extra={})=>JSON.stringify({status:'solved',answer,notes:'Tự giải từ đề.',...extra});
const solution = (answer='B',extra={})=>JSON.stringify({status:'solved',answer,explanation:'Ta có \\(2+3=5\\).',
  quick_solution:'Cộng trực tiếp.',subject:'Toán',topic:'Cộng hai số',difficulty:'easy',notes:'',...extra});
const seedRow = (id,changes={})=>({question_id:id,exam_id:'exam',version:1,deleted_at:null,
  question_type:'choice',question_text:'Tính \\(2+3\\).',question_latex:'',
  options:{A:'4',B:'5',C:'6',D:'7'},shared_context:'',table_text:'',attachments:[],question_group_id:'',
  correct_answer:'',verification_status:'unanswered',solving_status:'unsolved',subject:'',topic:'',difficulty:'',
  classification_status:'unclassified',family_hash:'family',source_hash:'source-050',verification_notes:'Ghi chú biên tập.',
  ...changes});
const sourceRow = (id,changes={})=>seedRow(id,{extraction_version:3,extraction_status:'extracted',
  extraction_verification:{status:'verified',provider:'claude'},scan_review:'approved',math_validated:true,
  source_bbox:[sourceBox],source_image:image,attachments:[image],
  content_blocks:[{type:'text',text:'Tính '},{type:'math',latex:'2+3'},{type:'image',asset_id:image}],
  option_blocks:Object.fromEntries(['A','B','C','D'].map((key,index)=>[key,[{type:'text',text:String(index+4)}]])),
  ...changes});
const request = (questionId,fields={})=>({action:'solve',examId:'exam',questionId,expectedVersion:1,
  operationId:'op-'+questionId,authorized:true,options:{},...fields});

const scanSolveEnv = {VACT_OPENAI_API_KEY:'scan-solver',RESEARCH_CLAUDE_KEY:'scan-verifier'};
const reserveScanCall = async()=>({dailyCalls:1,dailyLimit:100});
const scanSolveBox = {page:2,x:.1,y:.4,w:.5,h:.2};
const teamModel = 'gpt-5.6-luna';
const teamMode = 'teamsoclo_crosscheck';
const teamTestKey = 'test-teamsoclo-key';
const teamConfigPath = 'vactAi/config';
const teamCompleted = text=>Response.json({status:'completed',usage:{input_tokens:22,output_tokens:11},
  output:[{type:'message',content:[{type:'output_text',text}]}]});
async function teamConfiguration() {
  const keyBytes = new Uint8Array(32).fill(9);
  const iv = new Uint8Array(12).fill(7);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw',keyBytes,'AES-GCM',false,['encrypt']);
  const encrypted = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('vact-ai:teamsoclo')},
    key,encoder.encode(JSON.stringify([teamTestKey,teamModel])));
  const b64 = data=>btoa(String.fromCharCode(...data));
  const env = {VACT_AI_CONFIG_KEY:b64(keyBytes)};
  const config = {scanProvider:'teamsoclo',tutorProvider:null,phase2Provider:null,
    keys:{teamsoclo:{source:'secret',iv:b64(iv),ciphertext:b64(new Uint8Array(encrypted))}}};
  return {env,config};
}
function assertTeamRequest(url,opts) {
  assert.equal(url,'https://gpt.teamsoclo.site/v1/responses');
  assert.equal(opts.headers.Authorization,'Bearer '+teamTestKey);
  assert.equal(opts.redirect,'manual');
  const body = JSON.parse(opts.body);
  assert.deepEqual(Object.keys(body).sort(),['input','instructions','max_output_tokens','model','store']);
  assert.equal(body.model,teamModel);
  assert.equal(body.store,false);
  assert.doesNotMatch(opts.body,/OFFICIAL_ANSWER|PRINTED_ANSWER|PREVIOUS_AI_ANSWER|DOCUMENT_REVIEW_NOTE|EARLIER_SOLUTION/u);
  return body;
}
const scanSolveRow = fields=>({question_number:'18',question_type:'choice',source_page:2,source_bbox:[scanSolveBox],
  extraction_status:'extracted',verification:{status:'verified',issues:[]},
  question_text:'Tính số hạng.',content_blocks:[{type:'text',text:'Tính số hạng.'},{type:'math',latex:'\\sum_{n=0}^3 n^2'}],
  option_blocks:Object.fromEntries(['A','B','C','D'].map((key,index)=>[key,[{type:'text',text:String(index+13)}]])),
  correct_answer:'OFFICIAL_ANSWER',official_answer:'PRINTED_ANSWER',ai_answer:'PREVIOUS_AI_ANSWER',
  review_note:'DOCUMENT_REVIEW_NOTE',...fields});

test('scan solve and independent answer checks isolate official and previously proposed answers',async()=>{
  const row = scanSolveRow();
  const calls = [];
  const adapters = {readConfig:async()=>({}),reserve:reserveScanCall,fetcher:async(url,opts)=>{
    const {hostname} = new URL(url);
    const outgoing = JSON.parse(opts.body);
    calls.push({hostname,outgoing});
    assert.equal(opts.redirect,'manual');
    assert.doesNotMatch(JSON.stringify(outgoing),/OFFICIAL_ANSWER|PRINTED_ANSWER|PREVIOUS_AI_ANSWER|DOCUMENT_REVIEW_NOTE|EARLIER_SOLUTION/u);
    if (hostname==='api.openai.com') return Response.json({usage:{total_tokens:23},choices:[{message:{content:solution('B')}}]});
    return Response.json({usage:{input_tokens:26,output_tokens:7},content:[{type:'text',text:reading('D')}]});
  }};
  const solve = await runBankScanSolveStage(scanSolveEnv,{stage:'solve',options:{detailed:true,classify:true,difficulty:true},row},adapters);
  assert.deepEqual(solve.usage,{calls:1,tokens:23});
  assert.equal(solve.result.answer,'B');
  assert.equal(solve.result.subject,'');
  assert.match(solve.result.explanation,/2\+3/u);
  assert.equal(calls[0].outgoing.max_completion_tokens,3600);
  assert.match(calls[0].outgoing.messages[1].content,/sum_/u);

  const verify = await runBankScanSolveStage(scanSolveEnv,{stage:'answer_verify',options:{solverVerifierProvider:'claude'},row,
    solution:{...solve.result,notes:'EARLIER_SOLUTION'}},adapters);
  assert.deepEqual(verify.usage,{calls:1,tokens:33});
  assert.equal(verify.result.provider,'claude');
  assert.equal(verify.result.answer,'D');
  assert.equal(compareBankScanAnswers(solve.result.answer,verify.result.answer,row.question_type),false);
  assert.equal(compareBankScanAnswers('00,500','0.5','fill'),true);
  assert.equal(compareBankScanAnswers('B,A','AB','multi_choice'),true);
  await assert.rejects(runBankScanSolveStage(scanSolveEnv,{stage:'answer_verify',options:{solverVerifierProvider:'claude'},row,
    solution:{provider:'claude'}},adapters),{code:'bank-ai-disabled'});
  assert.equal(calls.length,2);
});

test('a scan-only TeamSoclo configuration solves, cross-checks and classifies in separate Responses requests',async()=>{
  const {env,config} = await teamConfiguration();
  const calls = [];
  const row = scanSolveRow({content_blocks:[{type:'image',region:scanSolveBox}]});
  const pages = [{number:2,mime:'image/png',base64}];
  const options = {solverVerifierProvider:'teamsoclo',detailed:true,classify:true,difficulty:true};
  const adapters = {readConfig:async()=>config,reserve:reserveScanCall,fetcher:async(url,opts)=>{
    const body = assertTeamRequest(url,opts);
    calls.push(body);
    assert.equal(body.input[0].content[1].type,'input_image');
    const packet = JSON.parse(body.input[0].content[0].text);
    assert.equal(packet.question_number,'18');
    if (body.instructions.includes('Tự giải lại')) return teamCompleted(reading('B'));
    if (body.instructions.includes('Phân loại câu hỏi')) {
      return teamCompleted(JSON.stringify({status:'classified',subject:'Toán',topic:'Dãy số',difficulty:'hard',notes:''}));
    }
    return teamCompleted(solution('B',{explanation:'EARLIER_SOLUTION',notes:'EARLIER_SOLUTION'}));
  }};
  const solve = await runBankScanSolveStage(env,{stage:'solve',options,row,pages},adapters);
  assert.equal(solve.result.provider,'teamsoclo');
  assert.equal(solve.result.model,teamModel);
  assert.equal(solve.result.answer,'B');
  assert.equal(solve.result.subject,'');
  assert.deepEqual(solve.usage,{calls:1,tokens:33});
  const check = {stage:'answer_verify',options,row,pages,solution:solve.result};
  await assert.rejects(runBankScanSolveStage(env,check,adapters),{code:'bank-ai-disabled'});
  assert.equal(calls.length,1);
  check.options = {...options,verificationMode:teamMode};
  const verified = await runBankScanSolveStage(env,check,adapters);
  assert.deepEqual({...verified.result,notes:''},{status:'solved',answer:'B',notes:'',provider:'teamsoclo',model:teamModel,
    verificationMode:teamMode,verificationMethod:'same_model'});
  assert.equal(verified.diagnostics.endpoint,'responses');
  const differentModel = await runBankScanSolveStage(env,{...check,solution:{...solve.result,model:'gpt-5.6-sol'}},adapters);
  assert.equal(differentModel.result.verificationMethod,'different_model');
  const migrated = await runBankScanSolveStage(env,{...check,solution:{...solve.result,...solver}},adapters);
  assert.equal(migrated.result.verificationMode,teamMode);
  assert.equal(migrated.result.verificationMethod,'independent_provider');
  const classified = await runBankScanSolveStage(env,{stage:'classify',options,row,pages,solution:solve.result},adapters);
  assert.equal(classified.result.subject,'Toán');
  assert.equal(classified.result.model,teamModel);
  assert.equal(calls.length,5);
  assert.deepEqual(calls[1].input,calls[0].input);
  assert.notEqual(calls[1].instructions,calls[0].instructions);
});

test('scan classification runs independently and sends only original pages containing figures',async()=>{
  const row = scanSolveRow({content_blocks:[{type:'image',region:scanSolveBox}]});
  const groupBox = {...scanSolveBox,page:1};
  const group = {source_page:1,source_bbox:[groupBox],warnings:[],
    content_blocks:[{type:'table',rows:[['Thứ tự','\\(x_n\\)'],['1','2']]}]};
  const pages = [1,2,3].map(number=>({number,mime:'image/png',base64}));
  const classified = await runBankScanSolveStage(scanSolveEnv,{stage:'classify',options:{difficulty:true},row,group,pages},
    {readConfig:async()=>null,reserve:reserveScanCall,fetcher:async(url,opts)=>{
      const text = JSON.parse(opts.body).messages[1].content;
      assert.equal(text.length,2);
      const packet = JSON.parse(text[0].text);
      assert.deepEqual(packet.image_order,[{image:1,source_page:2}]);
      assert.equal(packet.shared.content_blocks[0].rows[0].cells[1],'\\(x_n\\)');
      const content = JSON.stringify({status:'classified',subject:'Toán',topic:'Dãy số',difficulty:'hard',notes:''});
      return Response.json({choices:[{message:{content}}]});
    }});
  assert.equal(classified.result.status,'classified');
  assert.equal(classified.result.difficulty,'hard');
  assert.equal(classified.result.subject,'');
  assert.equal(classified.result.topic,'');
});

test('scan completion rejects unverified or unsafe math before a paid call and retains paid error usage',async()=>{
  const row = scanSolveRow();
  const rejected = {stage:'solve',row:{...row,verification:{status:'needs_review'}}};
  const unsafe = {stage:'solve',row:{...row,content_blocks:[{type:'math',latex:'\\href{https://example.test}{x}'}]}};
  const adapters = {readConfig:async()=>assert.fail('source review must happen before provider setup')};
  await assert.rejects(runBankScanSolveStage(scanSolveEnv,rejected,adapters),{code:'bank-solve-review'});
  await assert.rejects(runBankScanSolveStage(scanSolveEnv,unsafe,adapters),{code:'bank-solve-review'});

  const input = {stage:'solve',row};
  const respond = response=>({readConfig:async()=>({}),reserve:reserveScanCall,fetcher:async()=>response});
  const rateLimit = Response.json({error:{type:'rate_limit_error'}},{status:429,headers:{'Retry-After':'10'}});
  await assert.rejects(runBankScanSolveStage(scanSolveEnv,input,respond(rateLimit)),{
    code:'bank-ai-quota',retryAfterMs:10000,usage:{calls:1,tokens:0,unknownTokenCalls:1},
  });
  const credits = Response.json({error:{code:'insufficient_quota'}},{status:429});
  await assert.rejects(runBankScanSolveStage(scanSolveEnv,input,respond(credits)),{
    code:'bank-ai-credits',usage:{calls:1,tokens:0,unknownTokenCalls:1},
  });
  const truncated = Response.json({choices:[{finish_reason:'length'}],usage:{prompt_tokens:18,completion_tokens:15}});
  await assert.rejects(runBankScanSolveStage(scanSolveEnv,input,respond(truncated)),{
    code:'bank-ai-output-limit',incompleteReason:'max_output_tokens',usage:{calls:1,tokens:33},
  });
});

test('scan answer verification surfaces a temporary Grok failure and retries using its saved key',async()=>{
  const keyBytes = new Uint8Array(32).fill(17);
  const iv = new Uint8Array(12).fill(27);
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw',keyBytes,'AES-GCM',false,['encrypt']);
  const bytes = await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode('vact-ai:grok')},key,
    encoder.encode('saved-verifier'));
  const b64 = data=>btoa(String.fromCharCode(...data));
  const env = {...scanSolveEnv,VACT_AI_CONFIG_KEY:b64(keyBytes)};
  const keys = {grok:{source:'secret',iv:b64(iv),ciphertext:b64(new Uint8Array(bytes))}};
  let attempts = 0;
  const adapters = {readConfig:async()=>({keys}),reserve:reserveScanCall,fetcher:async(url,opts)=>{
    assert.equal(new URL(url).hostname,'api.x.ai');
    assert.equal(opts.headers.Authorization,'Bearer saved-verifier');
    if (++attempts===1) return Response.json({error:{type:'overloaded_error'}},{status:503,headers:{'Retry-After':'7'}});
    return Response.json({choices:[{message:{content:reading('B')}}],usage:{total_tokens:25}});
  }};
  const input = {stage:'answer_verify',options:{solverVerifierProvider:'grok'},row:scanSolveRow(),
    solution:{provider:'openai',answer:'B'}};
  await assert.rejects(runBankScanSolveStage(env,input,adapters),{code:'bank-ai-overloaded',status:503,retryAfterMs:7000});
  const retried = await runBankScanSolveStage(env,input,adapters);
  assert.equal(retried.result.provider,'grok');
  assert.equal(retried.result.answer,'B');
  assert.equal(retried.usage.tokens,25);
});

function solveMemory(rows) {
  const docs = new Map([
    [root+'exam_sets/exam',{exam_id:'exam',version:1}],
    [root+'exam_sets/other',{exam_id:'other',version:1}],
    [root+'statistics/totals',{questions:rows.length,withAnswer:rows.filter(row=>row.correct_answer).length,
      verified:rows.filter(row=>row.verification_status==='verified').length,
      unverified:rows.filter(row=>row.verification_status!=='verified').length,unclassified:rows.length}],
    [root+'attachments/'+image,{name:'source.png',mime:'image/png',chunks:1,size:bytes.length}],
    [root+'attachments/'+image+'/parts/0',{base64}],
    ...rows.map(row=>[root+'questions/'+row.question_id,row]),
  ]);
  let tail = Promise.resolve();
  const db = {doc:path=>path,runTransaction(work) {
    const run = tail.then(async()=>{
      const changes = new Map();
      const get = async path=>{
        assert.equal(changes.size,0,'Firestore reads happen before writes');
        return {data:()=>docs.has(path) ? structuredClone(docs.get(path)) : undefined};
      };
      const result = await work({
        get,getAll:(...paths)=>Promise.all(paths.map(get)),
        set:(path,data)=>changes.set(path,structuredClone(data)),
      });
      for (const [path,data] of changes) docs.set(path,data);
      return result;
    });
    tail = run.catch(()=>{});
    return run;
  }};
  const doc = path=>docs.has(path) ? structuredClone(docs.get(path)) : null;
  return {docs,db,doc,
    row:id=>doc(root+'questions/'+id),
    run:(command,provider,settings=connections)=>transactBankSolve(db,'admin',command,settings,{provider})};
}

test('Worker solve endpoint checks scope and offers explicit TeamSoclo cross-check using its scan credential', async()=>{
  const {privateKey} = generateKeyPairSync('rsa',{modulusLength:2048});
  const env = {FIREBASE_PROJECT_ID:'bank-solver-test',FIREBASE_WEB_API_KEY:'fake',VACT_OPENAI_API_KEY:'solver',
    RESEARCH_CLAUDE_KEY:'verifier',
    FIREBASE_SERVICE_ACCOUNT:JSON.stringify({project_id:'bank-solver-test',client_email:'solver@test.example',
      private_key:privateKey.export({type:'pkcs8',format:'pem'})})};
  const team = await teamConfiguration();
  const memory = solveMemory([seedRow('scoped'),seedRow('team',{ai_answer:'PREVIOUS_AI_ANSWER',
    explanation:'EARLIER_SOLUTION',verification_notes:'DOCUMENT_REVIEW_NOTE'}),
    seedRow('team-official',{correct_answer:'B',official_answer:'B',answer_source:'OFFICIAL_PDF'})]);
  for (const [uid,value] of [['admin',{role:'admin'}],['member',{role:'member'}],['banned',{role:'admin',status:'banned'}]]) {
    memory.docs.set('users/'+uid,value);
  }
  const prefix = 'projects/bank-solver-test/databases/(default)/documents/';
  const initial = globalThis.fetch;
  let paidCalls = 0;
  const teamCalls = [];
  globalThis.fetch = async(url,opts={})=>{
    const {hostname,pathname} = new URL(url);
    const body = typeof opts.body==='string' ? JSON.parse(opts.body) : null;
    if (hostname==='identitytoolkit.googleapis.com') return Response.json({users:[{localId:body.idToken}]});
    if (hostname==='oauth2.googleapis.com') return Response.json({access_token:'fake',expires_in:3600});
    if (hostname==='api.openai.com') {
      paidCalls++;
      assert.equal(body.messages[1].role,'user');
      assert.match(body.messages[1].content,/2\+3/u);
      assert.equal(opts.redirect,'manual');
      return Response.json({choices:[{message:{content:solution()}}]});
    }
    if (hostname==='gpt.teamsoclo.site') {
      const outgoing = assertTeamRequest(url,opts);
      assert.match(outgoing.input,/2\+3/u);
      teamCalls.push(outgoing);
      return teamCompleted(outgoing.instructions.includes('Tự giải lại') ? reading() : solution());
    }
    assert.equal(hostname,'firestore.googleapis.com');
    if (pathname.endsWith(':beginTransaction')) return Response.json({transaction:'tx'});
    if (pathname.endsWith(':batchGet')) return Response.json(body.documents.map(name=>{
      const value = memory.doc(name.slice(prefix.length));
      return value ? {found:{name,fields:encode(value).mapValue.fields}} : {missing:name};
    }));
    if (pathname.endsWith(':commit')) {
      for (const {update} of body.writes) memory.docs.set(update.name.slice(prefix.length),decode({mapValue:{fields:update.fields}}));
      return Response.json({});
    }
    if (pathname.endsWith(':rollback')) return Response.json({});
    const doc = memory.doc(decodeURIComponent(pathname.slice(4+prefix.length)));
    return doc ? Response.json({fields:encode(doc).mapValue.fields}) : new Response(null,{status:404});
  };
  const callSolver = async (uid,input,workerEnv=env)=>{
    const http = await worker.fetch(new Request('https://worker/api/research/solve',{method:input ? 'POST' : 'GET',
      headers:uid ? {Authorization:'Bearer '+uid} : {},body:JSON.stringify(input)}),workerEnv);
    return {http:http.status,...await http.json()};
  };
  try {
    assert.equal((await callSolver('',{action:'capabilities'})).http,401);
    assert.equal((await callSolver('member',{action:'capabilities'})).http,403);
    assert.equal((await callSolver('banned',{action:'capabilities'})).http,403);
    assert.deepEqual((await callSolver('admin',{action:'capabilities'})).result,{solverConfigured:true,solverProvider:'openai',
      solverModel:solver.model,verifierConfigured:true,verifierProvider:'claude',verifierModel:verifier.model,
      verificationMode:'independent_provider',
      verifierOptions:[{...verifier,verificationMode:'independent_provider'}],dailyCallLimit:120,maxConcurrent:2});
    assert.equal((await callSolver('admin',request('scoped',{authorized:false}))).http,400);
    assert.equal((await callSolver('admin',request('scoped',{examId:'other'}))).error,'bank-solve-not-found');
    assert.equal((await callSolver('admin',request('scoped',{expectedVersion:2}))).error,'bank-solve-version');
    assert.equal((await callSolver('admin',request('scoped',{solverProvider:'claude'}))).error,'bank-solve-provider-changed');
    assert.equal(paidCalls,0);
    assert.equal((await callSolver('admin',request('scoped'))).result.status,'solved');
    assert.equal((await callSolver('admin',request('scoped'))).result.status,'solved');
    assert.equal(paidCalls,1);
    assert.equal(memory.row('scoped').answer_source,'AI_SOLVER');
    assert.equal(memory.row('scoped').correct_answer,'B');

    const teamEnv = {...env,...team.env,VACT_OPENAI_API_KEY:undefined,RESEARCH_CLAUDE_KEY:undefined};
    const capabilities = {action:'capabilities'};
    memory.docs.set(teamConfigPath,team.config);
    const teamDescriptor = {provider:'teamsoclo',model:teamModel,verificationMode:teamMode};
    assert.deepEqual((await callSolver('admin',capabilities,teamEnv)).result,{solverConfigured:true,solverProvider:'teamsoclo',
      solverModel:teamModel,verifierConfigured:true,verifierProvider:'teamsoclo',verifierModel:teamModel,
      verificationMode:teamMode,verifierOptions:[teamDescriptor],dailyCallLimit:120,maxConcurrent:2});
    assert.deepEqual(await callSolver('admin',undefined,teamEnv),await callSolver('admin',capabilities,teamEnv));
    assert.equal((await callSolver('member',undefined,teamEnv)).http,403);
    assert.deepEqual((await callSolver('admin',capabilities,{...teamEnv,RESEARCH_CLAUDE_KEY:'verifier'})).result.verifierOptions,
      [{...verifier,verificationMode:'independent_provider'},teamDescriptor]);
    assert.equal((await callSolver('admin',request('team',{options:{verify:true},verifierProvider:'teamsoclo'}),teamEnv)).error,
      'bank-solve-verifier');
    assert.equal(teamCalls.length,0);
    const options = {verify:true,verificationMode:teamMode};
    const teamRequest = request('team',{options,solverProvider:'teamsoclo',verifierProvider:'teamsoclo'});
    const checked = await callSolver('admin',teamRequest,teamEnv);
    assert.deepEqual(checked.result,{examId:'exam',questionId:'team',version:2,status:'verified',
      verificationMode:teamMode,verificationMethod:'same_model',verifierProvider:'teamsoclo',verifierModel:teamModel});
    assert.deepEqual((await callSolver('admin',teamRequest,teamEnv)).result,checked.result);
    assert.equal(teamCalls.length,2);
    assert.equal(teamCalls[0].input,teamCalls[1].input);
    assert.notEqual(teamCalls[0].instructions,teamCalls[1].instructions);
    assert.equal(memory.row('team').ai_verification_mode,teamMode);
    assert.match(memory.row('team').ai_verification_notes,/cùng model/u);
    assert.doesNotMatch(memory.row('team').ai_verification_notes,/độc lập/u);
    const official = await callSolver('admin',request('team-official',{action:'verify',options}),teamEnv);
    assert.equal(official.result.verificationMethod,'reference_answer');
    assert.equal(memory.row('team-official').official_answer,'B');
    assert.equal(teamCalls.length,3);
  } finally { globalThis.fetch = initial; }
});

test('verified PDF solving uses original source blocks and images, excludes answer/notes, and updates versions and indices',async()=>{
  const fixture = solveMemory([sourceRow('scanned',{question_group_id:'group'}),sourceRow('clone',{question_group_id:'group'})]);
  fixture.docs.set(root+'question_groups/group',{group_id:'group',exam_id:'exam',version:1,
    shared_context:'Giả sử các số đều nguyên.',question_latex:'',table_text:'x\t2',attachments:[image]});
  const options = {verify:true,detailed:true,classify:true,difficulty:true};
  const calls = [];
  const provider = async (connection,packet)=>{
    calls.push({id:connection.provider,packet});
    return packet.role==='solver' ? solution('B',{notes:'Mã ứng viên chỉ có ở bộ giải.'}) : reading();
  };
  const response = await fixture.run(request('scanned',{options}),provider);
  assert.equal(response.status,'verified');
  assert.deepEqual(calls.map(call=>call.id),['openai','claude']);
  const [source,independent] = calls.map(call=>call.packet);
  assert.equal(independent.content,source.content);
  assert.match(source.content,/Giả sử các số đều nguyên/u);
  assert.match(source.content,/"latex":"2\+3"/u);
  assert.ok(!independent.content.includes('Mã ứng viên'));
  assert.ok(!independent.content.includes('Ghi chú biên tập'));
  assert.deepEqual(independent.images,[{mime:'image/png',base64}]);
  const row = fixture.row('scanned');
  assert.equal(row.scan_review,'approved');
  assert.equal(row.correct_answer,'B');
  assert.equal(row.ai_answer,'B');
  assert.equal(row.answer_source,'AI_VERIFIED');
  assert.equal(row.verification_status,'reference');
  assert.equal(row.verification_notes,'Ghi chú biên tập.');
  assert.match(row.ai_verification_notes,/độc lập/u);
  assert.equal(row.subject,'Toán');
  assert.equal(row.topic,'Cộng hai số');
  assert.equal(row.difficulty,'easy');
  assert.equal(row.explanation,'Ta có \\(2+3=5\\).');
  assert.equal(row.quick_solution,'Cộng trực tiếp.');
  assert.ok(row.facets.includes('active:subject:toan'));
  assert.ok(row.facets.includes('active:difficulty:easy'));
  assert.equal(fixture.doc(root+'questions/scanned/versions/1').correct_answer,'');
  assert.deepEqual(fixture.doc(root+'statistics/totals'),{questions:2,withAnswer:1,verified:0,unverified:2,unclassified:1});
  assert.deepEqual(fixture.doc(root+'breakdowns/'+await hash('subject:Toán')),{kind:'subject',label:'Toán',count:1});
  assert.equal((await fixture.run(request('clone',{options}),provider)).cached,true);
  assert.equal(calls.length,2);
  assert.equal(fixture.doc(root+'statistics/totals').withAnswer,2);
});

test('an explicit independent recheck protects official answers and a continued dispute withdraws an AI-only answer',async()=>{
  const fixture = solveMemory([seedRow('official',{official_answer:'B',correct_answer:'B',answer_source:'OFFICIAL_PDF'}),
    seedRow('answer')]);
  let calls = [];
  const bad = async (_,{role,round,content})=>{
    assert.ok(!content.includes('official_answer'));
    calls.push(role+round);
    return role==='solver' ? solution('B') : reading('C');
  };
  const skipped = await fixture.run(request('official'),bad);
  assert.equal(skipped.skipReason,'official-answer');
  assert.equal(calls.length,0);
  const official = await fixture.run(request('official',{action:'verify',operationId:'explicit'}),bad);
  assert.equal(official.status,'disputed');
  assert.deepEqual(calls,['verifier0','verifier1']);
  assert.equal(fixture.row('official').official_answer,'B');
  assert.equal(fixture.row('official').correct_answer,'B');
  assert.equal(fixture.row('official').ai_answer,'C');
  calls = [];
  assert.equal((await fixture.run(request('answer'),bad)).status,'solved');
  assert.equal(fixture.row('answer').correct_answer,'B');
  const recheck = await fixture.run(request('answer',{action:'verify',operationId:'second',expectedVersion:2}),bad);
  assert.equal(recheck.status,'disputed');
  assert.deepEqual(calls,['solver0','verifier0','solver1','verifier1']);
  assert.equal(fixture.row('answer').ai_answer,'B');
  assert.equal(fixture.row('answer').correct_answer,'');
  assert.equal(fixture.doc(root+'statistics/totals').withAnswer,1);
});

test('only disagreements retry, including a second round that resolves the disagreement',async()=>{
  const fixture = solveMemory([seedRow('different'),seedRow('unreadable'),seedRow('bad-latex')]);
  const calls = [];
  const provider = async (_,{role,round})=>{
    calls.push(role+round);
    return role==='solver' ? solution('B') : reading(round ? 'B' : 'A');
  };
  assert.equal((await fixture.run(request('different',{options:{verify:true}}),provider)).status,'verified');
  assert.deepEqual(calls,['solver0','verifier0','solver1','verifier1']);
  calls.length = 0;
  const unreadable = await fixture.run(request('unreadable',{action:'regenerate',options:{verify:true}}),async (_,{role})=>{
    calls.push(role);
    return solution('',{status:'needs_review',explanation:'',notes:'Thiếu dấu phép tính.'});
  });
  assert.equal(unreadable.status,'needs_review');
  assert.deepEqual(calls,['solver']);
  const invalid = await fixture.run(request('bad-latex',{action:'regenerate'}),async()=>solution('B',{explanation:'\\(\\frac{1}\\)'}));
  assert.equal(invalid.status,'failed');
  assert.equal(invalid.error,'bank-solve-format');
  assert.equal(fixture.row('bad-latex').correct_answer,'');
});

test('unapproved and incomplete questions, bad source math, foreign groups and invalid source images never call AI',async()=>{
  const fixture = solveMemory([sourceRow('pending',{scan_review:'pending',math_validated:false}),
    sourceRow('incomplete',{option_blocks:{A:[{type:'text',text:'4'}]}}),
    sourceRow('bad-math',{content_blocks:[{type:'math',latex:'\\frac{2}'}]}),
    seedRow('bad-group',{question_group_id:'foreign'}),sourceRow('lost-image')]);
  fixture.docs.set(root+'question_groups/foreign',{exam_id:'other',version:1,shared_context:'x'});
  fixture.docs.delete(root+'attachments/'+image+'/parts/0');
  const provider = async()=>{ throw Error('provider must stay unused'); };
  for (const id of ['pending','incomplete','bad-math','bad-group']) {
    await assert.rejects(fixture.run(request(id),provider),{message:'bank-solve-review'});
    assert.equal(fixture.row(id).version,1);
  }
  const missing = await fixture.run(request('lost-image'),provider);
  assert.equal(missing.status,'needs_review');
  assert.equal(missing.error,'bank-solve-images');
  assert.ok(![...fixture.docs].some(([path])=>path.includes('solveBudget/20')));
});

test('legacy PDF questions send only authorized image attachments and retain the source document',async()=>{
  const original = '0'.repeat(64);
  const fixture = solveMemory([seedRow('legacy',{scan_review:'approved',attachments:[original,image]}),
    seedRow('empty',{question_type:'fill',question_text:'',attachments:[original]})]);
  fixture.docs.set(root+'attachments/'+original,{name:'exam.pdf',mime:'application/pdf',chunks:200,size:50000000});
  let paid=0;
  const response = await fixture.run(request('legacy'),async (_,{content,images})=>{
    paid++;
    assert.ok(!content.includes(original));
    assert.deepEqual(images,[{mime:'image/png',base64}]);
    return solution();
  });
  assert.equal(response.status,'solved');
  assert.deepEqual(fixture.row('legacy').attachments,[original,image]);
  await assert.rejects(fixture.run(request('empty'),async()=>{paid++;return solution();}),{message:'bank-solve-review'});
  assert.equal(paid,1);
});

test('same operation is idempotent across reconnects; concurrent edits win over AI and release capacity',async()=>{
  const fixture = solveMemory([seedRow('concurrent')]);
  let entered, release;
  const gate = new Promise(resolve=>{release=resolve;});
  const begin = new Promise(resolve=>{entered=resolve;});
  let calls=0;
  const provider = async()=>{
    calls++;
    entered();
    await gate;
    return solution();
  };
  const first = request('concurrent',{options:{verify:true}});
  const pending = fixture.run(first,provider);
  await begin;
  assert.equal((await fixture.run(first,provider)).status,'solving');
  assert.equal((await fixture.run({...first,action:'status'},provider)).status,'solving');
  await assert.rejects(fixture.run({...first,options:{verify:false}},provider),{message:'bank-solve-operation'});
  fixture.docs.set(root+'questions/concurrent',{...fixture.row('concurrent'),version:2,question_text:'Câu đã sửa'});
  release();
  assert.equal((await pending).error,'bank-solve-version');
  assert.equal(fixture.row('concurrent').question_text,'Câu đã sửa');
  assert.equal(fixture.row('concurrent').correct_answer,'');
  assert.equal(calls,1);
  assert.deepEqual(fixture.doc(root+'solveBudget/active').leases,[]);
});

test('site concurrency caps calls and an expired in-flight receipt does not repeat a paid request',async()=>{
  const fixture = solveMemory([seedRow('first'),seedRow('second'),seedRow('third')]);
  let release, started;
  const gate = new Promise(resolve=>{release=resolve;});
  const ready = new Promise(resolve=>{started=resolve;});
  let now = Date.now(), calls=0;
  const provider = async()=>{
    calls++;
    if (calls===2) started();
    await gate;
    return solution();
  };
  const run = command=>transactBankSolve(fixture.db,'admin',command,connections,{provider,clock:()=>now});
  const first = run(request('first'));
  const second = run(request('second'));
  await ready;
  await assert.rejects(run(request('third')),{message:'bank-solve-busy'});
  now += 181000;
  const recovered = await run(request('first'));
  assert.equal(recovered.error,'bank-solve-interrupted');
  assert.equal(calls,2);
  release();
  await assert.rejects(first,{message:'bank-solve-interrupted'});
  await assert.rejects(second,{message:'bank-solve-interrupted'});
  assert.equal((await run(request('third'))).status,'solved');
});

test('dual call capacity is reserved before spending, and vendor failure can be explicitly retried',async()=>{
  const fixture = solveMemory([seedRow('quota'),seedRow('after')]);
  const limited = {...connections,dailyCallLimit:1};
  let calls=0;
  const bad = async()=>{ calls++; throw Error('network broken'); };
  await assert.rejects(fixture.run(request('quota',{options:{verify:true}}),bad,limited),{message:'bank-solve-budget'});
  assert.equal(calls,0);
  const failure = await fixture.run(request('quota'),bad,limited);
  assert.equal(failure.status,'failed');
  assert.equal(failure.error,'bank-solve-unavailable');
  assert.equal((await fixture.run(request('quota'),bad,limited)).status,'failed');
  await assert.rejects(fixture.run(request('after'),bad,limited),{message:'bank-solve-budget'});
  assert.equal(calls,1);
  const retry = await fixture.run(request('quota',{operationId:'retry',expectedVersion:2}),async()=>solution(),connections);
  assert.equal(retry.status,'solved');
  assert.equal(fixture.row('quota').correct_answer,'B');
});
