const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
test('worker health exposes configuration flags only and rejects unauthenticated writes',async()=>{const {default:worker}=await import('../worker/index.mjs');const env={FIREBASE_PROJECT_ID:'project',FIREBASE_SERVICE_ACCOUNT:'secret-json',FIREBASE_WEB_API_KEY:'public-key'};const r=await worker.fetch(new Request('https://worker/health'),env);const text=await r.text();assert.ok(!text.includes('secret-json'));assert.equal(JSON.parse(text).configured,true);assert.equal((await worker.fetch(new Request('https://worker/api/economy',{method:'POST',body:'{}'}),env)).status,401);assert.equal((await worker.fetch(new Request('https://worker/health',{headers:{Origin:'https://evil.example'}}),env)).status,403);});
test('Firestore REST values round trip and reject unsupported values',async()=>{const {encode,decode}=await import('../worker/transport.mjs');const data={balance:50,active:true,items:['a',null],nested:{quantity:2}};assert.deepEqual(decode(encode(data)),data);assert.throws(()=>encode(undefined));});
test('Firebase authentication uses token lookup, rejects disabled users',async()=>{const {verifiedUid}=await import('../worker/transport.mjs');const original=global.fetch;try{global.fetch=async(url,opts)=>{assert.ok(url.startsWith('https://identitytoolkit.googleapis.com/'));assert.equal(JSON.parse(opts.body).idToken,'test-token');return Response.json({users:[{localId:'a'}]});};assert.equal(await verifiedUid(new Request('https://worker',{headers:{Authorization:'Bearer test-token'}}),{FIREBASE_WEB_API_KEY:'key'}),'a');global.fetch=async()=>Response.json({users:[{localId:'a',disabled:true}]});await assert.rejects(verifiedUid(new Request('https://worker',{headers:{Authorization:'Bearer test-token'}}),{FIREBASE_WEB_API_KEY:'key'}),/unauthenticated/);}finally{global.fetch=original;}});
test('single-file dashboard bundle is current',()=>{const before=fs.readFileSync(__dirname+'/../worker/worker.js','utf8');require('../worker/build.cjs');assert.equal(fs.readFileSync(__dirname+'/../worker/worker.js','utf8'),before);});
test('dashboard Worker passes Cloudflare type checks outside vendored KaTeX',()=>{
 const ts=require('typescript');
 const file=require.resolve('../worker/worker.js');
 const source=fs.readFileSync(file,'utf8');
 const vendorStart=source.indexOf('const bankSolveKatex=');
 const vendorEnd=source.indexOf('const bankSolvePath =',vendorStart);
 assert.ok(vendorStart>0 && vendorEnd>vendorStart);

 const options={allowJs:true,checkJs:true,noEmit:true,target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,
  lib:['lib.es2022.d.ts'],types:[],skipLibCheck:true};
 const host=ts.createCompilerHost(options);
 const read=host.readFile.bind(host);
 // Enable semantic checking for the dashboard copy and preserve all diagnostic offsets.
 host.readFile=name=>name===file ? source.replace(/^\/\/ @ts-nocheck/m,comment=>' '.repeat(comment.length)) : read(name);
 const program=ts.createProgram([file,require.resolve('@cloudflare/workers-types/index.d.ts')],options,host);
 const semantic=program.getSemanticDiagnostics().filter(error=>error.file?.fileName!==file ||
  error.start<vendorStart || error.start>=vendorEnd);
 const diagnostics=[...program.getOptionsDiagnostics(),...program.getGlobalDiagnostics(),...program.getSyntacticDiagnostics(),...semantic];
 assert.equal(diagnostics.length,0,ts.formatDiagnostics(diagnostics,{
  getCanonicalFileName:name=>name,getCurrentDirectory:()=>process.cwd(),getNewLine:()=>'\n',
 }));
});
test('authenticated admin diagnostic reads Firestore without creating a wallet; members are rejected',async()=>{
 const {default:worker}=await import('../worker/index.mjs');
 const {privateKey}=require('node:crypto').generateKeyPairSync('rsa',{modulusLength:2048});
 const env={FIREBASE_PROJECT_ID:'project',FIREBASE_WEB_API_KEY:'key',FIREBASE_SERVICE_ACCOUNT:JSON.stringify({project_id:'project',client_email:'worker@test',private_key:privateKey.export({type:'pkcs8',format:'pem'})})};
 const original=global.fetch;let role='admin', reads=0;
 try{
  global.fetch=async(url,opts={})=>{
   if(String(url).includes('identitytoolkit'))return Response.json({users:[{localId:'admin'}]});
   if(String(url).includes('oauth2.googleapis.com'))return Response.json({access_token:'fake-service-token',expires_in:3600});
   assert.equal(opts.method,undefined);assert.equal(opts.headers.Authorization,'Bearer fake-service-token');reads++;
   if(String(url).endsWith('/economy/wallet'))return Response.json({error:{}},{status:404});
   return Response.json({fields:{role:{stringValue:role}}});
  };
  const req=()=>new Request('https://worker/api/status',{headers:{Authorization:'Bearer id-token',Origin:'https://gochocnho.id.vn'}});
  const response=await worker.fetch(req(),env),data=await response.json();assert.equal(response.status,200);assert.equal(data.firestoreConnected,true);assert.equal(data.canonicalWalletExists,false);assert.equal(reads,2);
  role='member';assert.equal((await worker.fetch(req(),env)).status,403);
  assert.equal((await worker.fetch(new Request('https://worker/api/status'),env)).status,401);
 }finally{global.fetch=original;}
});

test('V-ACT AI settings use encrypted keys, and OCR enforces access and quotas before calling providers', async () => {
 const {default: worker} = await import('../worker/index.mjs');
 const {OWNER_UID} = await import('../worker/economy.mjs');
 const {encode,decode} = await import('../worker/transport.mjs');
 const {generateKeyPairSync,randomBytes,createHmac} = require('node:crypto');
 const {privateKey} = generateKeyPairSync('rsa',{modulusLength:2048});
 const env = {
  FIREBASE_PROJECT_ID: 'ai-test',
  FIREBASE_WEB_API_KEY: 'firebase-web',
  FIREBASE_SERVICE_ACCOUNT: JSON.stringify({project_id:'ai-test',client_email:'vact-worker@test',private_key:privateKey.export({type:'pkcs8',format:'pem'})}),
  VACT_AI_CONFIG_KEY: randomBytes(32).toString('base64'),
 };
 const document = path => 'projects/ai-test/databases/(default)/documents/' + path;
 const docs = new Map([
  [document('users/' + OWNER_UID), {status:'active'}],
  [document('users/member'), {status:'active'}],
  [document('users/delegate'), {role:'admin',owner:true,status:'active'}],
  [document('users/banned'), {status:'banned'}],
 ]);
 const keys = {openai:'openai-test-key-secret',claude:'claude-test-key-secret',grok:'grok-test-key-secret'};
 const appKey = 'application-key-test';
 const hmacKey = 'myscript-hmac-test';
 const providers = {'api.openai.com':'openai','api.anthropic.com':'claude','api.x.ai':'grok'};
 const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qS0AAAAASUVORK5CYII=', 'base64');
 let teamStatus = 200;
 let teamText = '{"readable":true,"text":"Tiếng Việt"}';
 let calls = 0, readable = true, providerFailure = false;
 const searchModels = [];
 const teamSearches = [];
 const modelChecks = [];
 let openAiChatCalls = 0;
 const recoverySignals = [];
 const original = global.fetch;
 global.fetch = async (url, options = {}) => {
  const {hostname,pathname} = new URL(url);
  const body = typeof options.body === 'string' ? JSON.parse(options.body) : null;
  if (hostname === 'identitytoolkit.googleapis.com') return Response.json({users:[{localId:body.idToken}]});
  if (hostname === 'oauth2.googleapis.com') return Response.json({access_token:'ai-firestore-token',expires_in:3600});
  if (hostname === 'firestore.googleapis.com') {
   assert.equal(options.headers.Authorization,'Bearer ai-firestore-token');
   if (pathname.endsWith(':beginTransaction')) return Response.json({transaction:'test-tx'});
   if (pathname.endsWith(':batchGet')) return Response.json(body.documents.map(name => docs.has(name) ? {found:{name,fields:encode(docs.get(name)).mapValue.fields}} : {missing:name}));
   if (pathname.endsWith(':commit')) {
    for (const {update} of body.writes) docs.set(update.name,decode({mapValue:{fields:update.fields}}));
    return Response.json({});
   }
   if (pathname.endsWith(':rollback')) return Response.json({});
   const stored = docs.get(decodeURIComponent(pathname.slice('/v1/'.length)));
   return stored ? Response.json({fields:encode(stored).mapValue.fields}) : new Response(null,{status:404});
  }
  if (hostname === 'api.openai.com' && pathname === '/v1/models') {
   assert.equal(options.method,'GET');
   assert.equal(options.headers.Authorization,'Bearer '+keys.openai);
   modelChecks.push(hostname);
   return Response.json({error:{message:'private upstream detail'}},{status:403});
  }
  if (hostname === 'api.openai.com' && pathname === '/v1/responses') {
   assert.equal(options.headers.Authorization,'Bearer '+keys.openai);
   assert.equal(body.tools[0].type,'web_search');
   assert.equal(body.tool_choice,'required');
   searchModels.push(body.model);
   const headers={'x-request-id':'req_abc123'};
   if (body.input === 'đề thi thử 2027' && body.model === 'gpt-4.1-mini') {
    return Response.json({error:{code:'model_not_found',param:'model',message:keys.openai}},{status:404,headers});
   }
   if (['kiểm tra phục hồi', 'kiểm tra kết nối'].includes(body.input)) {
    recoverySignals.push(options.signal);
    throw new TypeError('private network detail');
   }
   if (body.input === 'kiểm tra phản hồi') return new Response('private provider content',{status:200,headers});
   if (body.input === 'kiểm tra số dư') return Response.json({error:{code:'credit_balance_exhausted',message:keys.openai}},{status:429,headers});
   if (body.input === 'kiểm tra cấu hình') return Response.json({error:{code:'invalid_value',param:'input',message:keys.openai}},{status:400,headers});
   return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[
    {type:'output_text',annotations:[{type:'url_citation',url:'https://exam.example/exam.pdf',title:'Đề thi thử'}]},
   ]}]});
  }
  if (hostname === 'api.openai.com' && pathname === '/v1/chat/completions' && body.web_search_options) {
   openAiChatCalls++;
   assert.equal(options.headers.Authorization,'Bearer '+keys.openai);
   assert.equal(options.redirect,'manual');
   assert.equal(options.signal,recoverySignals.at(-1));
   assert.equal(body.model,'gpt-5-search-api');
   assert.equal(body.store,false);
   const prompt = body.messages.at(-1).content;
   if (prompt.endsWith('kiểm tra kết nối')) throw new TypeError('private chat network detail');
   assert.ok(prompt.endsWith('kiểm tra phục hồi'));
   const url = 'https://exam.example/recovered.pdf';
   return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',
    content:'https://should-not-be-imported.example',
    annotations:[{type:'url_citation',url_citation:{url,title:'Đề phục hồi'}},
     {type:'url_citation',url_citation:{url,title:'Trùng'}},
     {type:'url_citation',url_citation:{url:'javascript:alert(1)',title:'Sai giao thức'}}],
   }}]});
  }
  if (hostname === 'gpt.teamsoclo.site') {
   if (body?.tools) {
    assert.equal(pathname,'/v1/responses');
    assert.equal(options.headers.Authorization,'Bearer teamsoclo-test-key');
    assert.deepEqual(body.tools,[{type:'web_search'}]);
    assert.equal(body.tool_choice,'required');
    assert.equal(options.redirect,'manual','Use a redirect mode supported by older Workers compatibility dates');
    teamSearches.push(body.model);
    if (body.input === 'TeamSoclo mất kết nối') throw new TypeError('private team network detail');
    if (body.input === 'TeamSoclo DNS lỗi') throw new TypeError('private team DNS detail',{cause:{code:'EAI_AGAIN'}});
    if (body.input === 'TeamSoclo chuyển hướng') {
     return new Response(null,{status:307,headers:{Location:'https://unapproved.example/path'}});
    }
    return Response.json({status:'completed',output_text:'Nguồn đề',output:[{type:'message',role:'assistant',content:[
     {type:'output_text',text:'Nguồn đề',annotations:[{type:'url_citation',url:'https://exam.example/team.pdf',title:'Đề từ TeamSoclo'}]},
    ]}]});
   }
   assert.equal(options.redirect,'manual');
   if (pathname === '/v1/models') {
    assert.equal(options.headers.Authorization,'Bearer teamsoclo-test-key');
    modelChecks.push(hostname);
    return Response.json({data:[{id:'gpt-5.6-luna'}]});
   }
   calls++;
   if (teamStatus === 0) throw new TypeError('DNS lookup failed');
   assert.equal(pathname,'/v1/responses');
   assert.equal(options.headers.Authorization,'Bearer teamsoclo-test-key');
   assert.equal(body.model,'gpt-5.6-luna');
   assert.equal(body.store,false);
   if (body.max_output_tokens === 512) assert.match(body.input[0].content[0].text,/TRANSCRIPT:/);
   else assert.match(body.input[0].content[0].text,/giải từng câu|Đối chiếu đáp án/);
   assert.deepEqual(body.input[0].content[1],{type:'input_image',image_url:'data:image/png;base64,'+image.toString('base64')});
   if (teamStatus !== 200) return Response.json({error:{message:'test-only provider details'}},{status:teamStatus});
   return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text:teamText}]}]});
  }
  if (hostname === 'cloud.myscript.com') {
   calls++;
   assert.equal(pathname,'/api/v4.0/iink/recognize');
   assert.equal(options.headers.applicationKey,appKey);
   assert.equal(options.headers.hmac,createHmac('sha512',appKey+hmacKey).update(options.body).digest('hex'));
   assert.equal(body.configuration.lang,'vi_VN');
   assert.deepEqual(body.strokes,[{x:[4,7],y:[2,5]}]);
   return Response.json({label:'Góc Học Nhỏ'});
  }
  const provider = providers[hostname];
  assert.ok(provider);
  calls++;
  const claude = provider === 'claude';
  assert.equal(claude ? options.headers['x-api-key'] : options.headers.Authorization,claude ? keys.claude : 'Bearer '+keys[provider]);
  assert.equal(options.redirect,'manual');
  assert.ok(body.messages.at(-1).content.length === 1);
  const input = body.messages.at(-1).content[0];
  assert.equal(claude ? input.source.data : input.image_url.url,(claude ? '' : 'data:image/png;base64,') + image.toString('base64'));
  if (providerFailure) return Response.json({message:keys[provider]},{status:401});
  const output = JSON.stringify({readable,text:'Thử chữ tiếng Việt\n2 + 2 = 4'});
  return Response.json(claude ? {content:[{type:'text',text:output}]} : {choices:[{message:{content:output}}]});
 };
 const request = (route, uid, body, type, environment = env) => worker.fetch(new Request('https://worker/api/vact/' + route,{
  method:body === undefined ? 'GET' : 'POST',
  headers:{...(uid ? {Authorization:'Bearer '+uid} : {}),...(type ? {'Content-Type':type} : {})},body,
 }),environment);
 const settings = (command,uid = OWNER_UID) => request('ai-settings',uid,command && JSON.stringify(command),command && 'application/json');
 const recognize = (uid = 'member',bytes = image) => request('recognize',uid,bytes,'image/png');
 try {
  assert.equal((await recognize(null)).status,401);
  assert.equal((await settings(undefined,'delegate')).status,403);
  assert.equal((await settings({action:'save-key',provider:'openai',apiKey:keys.openai},'member')).status,403);
  const noMaster = await request('ai-settings',OWNER_UID,undefined,undefined,{...env,VACT_AI_CONFIG_KEY:''});
  assert.equal((await noMaster.json()).result.keyStatus,'ready');
  const invalidMaster = await request('ai-settings',OWNER_UID,undefined,undefined,{...env,VACT_AI_CONFIG_KEY:'not-base64!'});
  assert.equal((await invalidMaster.json()).result.keyStatus,'ready');
  assert.equal((await (await settings()).json()).result.keyStatus,'ready');
  assert.equal((await recognize()).status,503);
  assert.equal((await recognize('banned')).status,403);
  assert.equal((await recognize('member',Buffer.from('not PNG'))).status,415);
  assert.equal((await recognize('member',Buffer.alloc(1024 * 1024 + 1))).status,413);
  assert.equal(calls,0);
  for (const [provider,apiKey] of Object.entries(keys)) {
   const command = {action:'save-key',provider,apiKey};
   const save = provider === 'openai'
    ? await request('ai-settings',OWNER_UID,JSON.stringify(command),'application/json',{...env,VACT_AI_CONFIG_KEY:'not-base64!'})
    : await settings(command);
   assert.equal(save.status,200);
   const summary = await save.text();
   assert.ok(!summary.includes(apiKey));
   assert.equal(JSON.parse(summary).result.configured[provider],true);
   const config = docs.get(document('vactAi/config'));
   assert.equal(config.keys[provider].source,provider === 'openai' ? 'service-account' : 'secret');
   assert.ok(config.keys[provider].iv);
   assert.ok(config.keys[provider].ciphertext);
   assert.ok(!JSON.stringify(config).includes(apiKey));
   assert.equal((await settings({action:'activate',provider})).status,200);
   const response = await recognize();
   assert.equal(response.status,200);
   assert.equal((await response.json()).result.text,'Thử chữ tiếng Việt\n2 + 2 = 4');
  }
  const researchStatus = await worker.fetch(new Request('https://worker/api/research/config',{
   headers:{Authorization:'Bearer '+OWNER_UID},
  }),env);
  const researchBody = await researchStatus.text();
  assert.equal(researchStatus.status,200);
  assert.equal(JSON.parse(researchBody).result.configured,true,'Bước 2 uses Claude saved in API AI');
  assert.equal(JSON.parse(researchBody).result.model,'claude-sonnet-4-6');
  assert.ok(!researchBody.includes(keys.claude));
  const bankSearch = (query,provider,environment=env) => worker.fetch(new Request('https://worker/api/research/bank-ai/search',{
   method:'POST',headers:{Authorization:'Bearer '+OWNER_UID,'Content-Type':'application/json'},body:JSON.stringify({query,provider}),
  }),environment);
  const bankStatus = (environment=env) => worker.fetch(new Request('https://worker/api/research/bank-ai',{
   headers:{Authorization:'Bearer '+OWNER_UID},
  }),environment);
  assert.equal((await settings({action:'activate',provider:'openai'})).status,200);
  const compatibleSearch = await bankSearch('đề thi thử 2027');
  assert.equal(compatibleSearch.status,200,'Search retries a known model incompatibility');
  assert.equal((await compatibleSearch.json()).result.sources[0].url,'https://exam.example/exam.pdf');
  assert.deepEqual(searchModels,['gpt-4.1-mini','gpt-5.4-mini']);
  const bill = await bankSearch('kiểm tra số dư');
  assert.equal(bill.status,429);
  const billText = await bill.text();
  assert.partialDeepStrictEqual(JSON.parse(billText),{ok:false,error:'bank-ai-credits',diagnostics:'v8',provider:'openai',
   upstreamStatus:429,requestId:'req_abc123',details:{httpStatus:429,upstreamErrorCode:'credit_balance_exhausted'}});
  assert.ok(!billText.includes(keys.openai));
  const badParams = await bankSearch('kiểm tra cấu hình');
  assert.equal(badParams.status,502);
  assert.equal((await badParams.json()).error,'bank-ai-upstream-request');
  assert.equal(searchModels.length,4,'Do not retry billing errors or arbitrary request rejections');
  const usage = Array.from(docs).find(([path])=>path.includes('/research/phase1/gptUsage/'))[0];
  const usageBefore = docs.get(usage).count;
  const recovered = await bankSearch('kiểm tra phục hồi');
  assert.equal(recovered.status,200,'Search recovers through Chat Completions when Responses fetch rejects');
  assert.deepEqual((await recovered.json()).result.sources,[{
   url:'https://exam.example/recovered.pdf',title:'Đề phục hồi',host:'exam.example',
  }]);
  assert.equal(docs.get(usage).count,usageBefore+1,'Recovery consumes one application search slot');
  const unreachable = await bankSearch('kiểm tra kết nối');
  assert.equal(unreachable.status,502);
  assert.partialDeepStrictEqual(await unreachable.json(),{ok:false,error:'bank-ai-connect',diagnostics:'v8',provider:'openai',network:'connection',endpoint:'chat-completions'});
  const unreadable = await bankSearch('kiểm tra phản hồi');
  assert.equal(unreadable.status,502);
  assert.partialDeepStrictEqual(await unreadable.json(),{ok:false,error:'bank-ai-response-format',diagnostics:'v8',provider:'openai',
   upstreamStatus:200,requestId:'req_abc123'});
  assert.equal((await settings({action:'activate',provider:'grok'})).status,200);
  readable = false;
  assert.equal((await (await recognize()).json()).result.text,'');
  providerFailure = true;
  const failure = await recognize();
  assert.equal(failure.status,502);
  assert.deepEqual(await failure.json(),{ok:false,error:'ai-provider-key'});
  providerFailure = false;
  while (calls < 10) assert.equal((await recognize()).status,200);
  assert.equal((await (await recognize()).json()).error,'ai-account-limit');
  assert.equal(calls,10);
  const site = docs.get(document('vactAi/siteUsage'));
  docs.set(document('vactAi/siteUsage'),{...site,count:100});
  assert.equal((await (await recognize(OWNER_UID)).json()).error,'ai-site-limit');
  assert.equal(calls,10);
  const removed = await (await settings({action:'remove-key',provider:'grok'})).json();
  assert.equal(removed.result.active,null);
  assert.equal(removed.result.configured.grok,false);
  assert.equal((await recognize()).status,503);
  assert.equal(calls,10);
  const directEnv = {...env,VACT_AI_CONFIG_KEY:'invalid!',VACT_OPENAI_API_KEY:keys.openai};
  const directSettings = await request('ai-settings',OWNER_UID,undefined,undefined,directEnv);
  const directSummary = await directSettings.text();
  assert.ok(!directSummary.includes(keys.openai));
  assert.equal(JSON.parse(directSummary).result.keyStatus,'direct-openai');
  const runDirect = uid => request('recognize',uid,image,'image/png',directEnv);
  assert.equal((await runDirect('banned')).status,403);
  assert.equal((await runDirect('member')).status,429);
  docs.set(document('vactAi/siteUsage'),{...site,count:10});
  docs.set(document('vactAiUserUsage/' + OWNER_UID),{day:site.day,count:10});
  readable=true;
  assert.equal((await (await runDirect(OWNER_UID)).json()).result.text,'Thử chữ tiếng Việt\n2 + 2 = 4');
  assert.equal(calls,11);
  const saveInk = await settings({action:'save-key',provider:'myscript',apiKey:appKey,hmacKey});
  assert.equal(saveInk.status,200);
  assert.ok(!JSON.stringify(docs.get(document('vactAi/config'))).includes(hmacKey));
  assert.equal((await settings({action:'activate',provider:'myscript'})).status,200);
  assert.equal((await (await request('recognize',OWNER_UID)).json()).result.input,'strokes');
  assert.equal((await (await request('recognize?mode=solve',OWNER_UID)).json()).error,'ai-vision-required');
  assert.equal((await recognize(OWNER_UID)).status,409);
  const sendStrokes = strokes => request('recognize',OWNER_UID,JSON.stringify({strokes}),'application/json');
  assert.equal((await sendStrokes([[[1,'2']]])).status,400);
  assert.equal(calls,11);
  assert.equal((await (await sendStrokes([[[4,2],[7,5]]])).json()).result.text,'Góc Học Nhỏ');
  assert.equal(calls,12);
  const gateway = {action:'save-key',provider:'teamsoclo',apiKey:'teamsoclo-test-key'};
  assert.equal((await settings({...gateway,model:'gpt-image-2'})).status,400);
  assert.equal((await settings({action:'research-scan-provider',provider:'teamsoclo'})).status,400);
  const gatewaySave = await settings({...gateway,model:'gpt-5.6-luna'});
  const scanSelection = await settings({action:'research-scan-provider',provider:'teamsoclo'});
  assert.equal(scanSelection.status,200);
  assert.equal((await scanSelection.json()).result.research.scanProvider,'teamsoclo');
  assert.equal(docs.get(document('vactAi/config')).scanProvider,'teamsoclo');
  assert.equal(gatewaySave.status,200);
  assert.ok(!(await gatewaySave.text()).includes(gateway.apiKey));
  const unsupported = await bankSearch('đề thi thử 2027');
  assert.equal(unsupported.status,422,'MyScript cannot search the web');
  assert.equal((await unsupported.json()).error,'bank-ai-search-unsupported');
  const applyTeam = await settings({action:'activate',provider:'teamsoclo'});
  assert.equal(applyTeam.status,200);
  assert.equal((await applyTeam.json()).result.research.searchProvider,'teamsoclo');
  const beforeOpenAiSearches = searchModels.length;
  const beforeOpenAiChatCalls = openAiChatCalls;
  const competingOpenAiEnv = {...env,VACT_OPENAI_API_KEY:'unrelated-cloudflare-openai-key'};
  const bankSettings = (await (await bankStatus(competingOpenAiEnv)).json()).result;
  assert.equal(bankSettings.searchProvider,'teamsoclo','An applied selection wins over an unrelated Cloudflare OpenAI key');
  assert.equal(bankSettings.searchConfigured,true);
  const stale = await bankSearch('đề thi thử 2027','openai');
  assert.equal(stale.status,409);
  const fromTeam = await bankSearch('đề thi thử 2027','teamsoclo',competingOpenAiEnv);
  assert.equal(fromTeam.status,200);
  assert.deepEqual((await fromTeam.json()).result.sources,[{
   url:'https://exam.example/team.pdf',title:'Đề từ TeamSoclo',host:'exam.example',
  }]);
  assert.deepEqual(teamSearches,['gpt-5.6-luna']);
  const teamUnreachable = await bankSearch('TeamSoclo mất kết nối','teamsoclo');
  assert.equal((await teamUnreachable.json()).error,'bank-ai-connect');
  assert.deepEqual(teamSearches,['gpt-5.6-luna','gpt-5.6-luna']);
  assert.equal(searchModels.length,beforeOpenAiSearches,'TeamSoclo errors must not send the query to OpenAI');
  assert.equal(openAiChatCalls,beforeOpenAiChatCalls);
  const dns = await bankSearch('TeamSoclo DNS lỗi','teamsoclo');
  assert.equal(dns.status,502);
  assert.partialDeepStrictEqual(await dns.json(),{ok:false,error:'bank-ai-connect',diagnostics:'v8',network:'dns',provider:'teamsoclo',endpoint:'responses'});
  const redirect = await bankSearch('TeamSoclo chuyển hướng','teamsoclo');
  assert.equal(redirect.status,502);
  assert.partialDeepStrictEqual(await redirect.json(),{ok:false,error:'bank-ai-redirect',diagnostics:'v8',upstreamStatus:307,provider:'teamsoclo',endpoint:'responses'});
  assert.equal((await (await request('recognize',OWNER_UID)).json()).result.input,'image');
  assert.equal((await (await recognize(OWNER_UID)).json()).result.text,'Tiếng Việt');
  assert.equal(calls,13);
  teamText='TRANSCRIPT: Góc Học Nhỏ';
  assert.equal((await (await recognize(OWNER_UID)).json()).result.text,'Góc Học Nhỏ');
  teamText='UNREADABLE';
  assert.equal((await (await recognize(OWNER_UID)).json()).error,'ai-team-unreadable');
  teamText='Không có ảnh đính kèm.';
  assert.equal((await (await recognize(OWNER_UID)).json()).error,'ai-team-format');
  teamText='3 × 2 = 6';
  assert.equal((await (await recognize(OWNER_UID)).json()).result.text,'3 × 2 = 6');
  assert.equal((await request('team-check','member')).status,403);
  const teamCheck = await request('team-check',OWNER_UID);
  assert.deepEqual((await teamCheck.json()).result,{model:'gpt-5.6-luna',listed:true});
  teamStatus=307;
  assert.equal((await (await recognize(OWNER_UID)).json()).error,'ai-team-redirect');
  teamStatus=0;
  assert.equal((await (await recognize(OWNER_UID)).json()).error,'ai-team-dns');
  for (const [status, error] of [[402,'ai-team-credit'],[429,'ai-team-rate'],[502,'ai-team-gateway'],[504,'ai-team-timeout']]) {
   teamStatus = status;
   const failed = await recognize('delegate');
   assert.equal(failed.status,status);
   assert.deepEqual(await failed.json(),{ok:false,error});
  }
  teamStatus=200;
  for (const [mode,verdict] of [['solve','missing'],['check','correct']]) {
   const exercise={items:[{problem:'3 × 2 = 6',answer:'6',verdict,steps:['3 × 2 = 3 + 3 = 6']}]};
   const [item] = exercise.items;
   teamText=JSON.stringify({items:[{...item, subject:'other', form:'Đọc hiểu mã nguồn',
     topics:['Lập trình','Lập trình','Vòng lặp'], outsideVact:false}]});
   item.classification={subject:'other',form:'Đọc hiểu mã nguồn',topics:['Lập trình','Vòng lặp'],outsideVact:true};
   const route='recognize?mode='+mode;
   assert.deepEqual((await (await request(route,OWNER_UID)).json()).result,{input:'image',mode});
   const result = (await (await request(route,OWNER_UID,image,'image/png')).json()).result;
   assert.deepEqual(result,{exercise,mode,text:'3 × 2 = 6\nĐáp án: 6\n3 × 2 = 3 + 3 = 6'});
  }
  assert.equal((await request('recognize?mode=other',OWNER_UID,image,'image/png')).status,400);
  docs.set(document('vactAiUserUsage/' + OWNER_UID),{day:site.day,count:30});
  const callsBeforeLimit = calls;
  assert.equal((await (await recognize(OWNER_UID)).json()).error,'ai-account-limit');
  assert.equal(calls,callsBeforeLimit);
  assert.equal((await settings({action:'activate',provider:null})).status,200);
  const inactive = await bankSearch('đề thi thử 2027',undefined,competingOpenAiEnv);
  assert.equal(inactive.status,503);
  assert.equal((await inactive.json()).error,'bank-ai-search-inactive');
  const routeSelection = {action:'research-routes',searchProvider:'teamsoclo',scanProvider:'openai',
    phase2Provider:'teamsoclo',tutorProvider:'grok',phase2Rates:{inputRate:2,outputRate:6}};
  assert.equal((await settings({...routeSelection,searchProvider:'myscript'})).status,400);
  assert.equal((await settings({...routeSelection,phase2Rates:{inputRate:2,outputRate:-1}})).status,400);
  const savedRoutes = await settings(routeSelection);
  assert.equal(savedRoutes.status,200,'Research routes can be configured independently of the board');
  const summary = (await savedRoutes.json()).result;
  assert.equal(summary.active,null);
  assert.equal(summary.research.searchProvider,'teamsoclo');
  assert.equal(summary.research.scanProvider,'openai');
  assert.equal(summary.research.phase2Provider,'teamsoclo');
  assert.equal(summary.research.tutorProvider,'grok');
  assert.equal((await bankSearch('đề thi thử 2027','teamsoclo')).status,200);
  const phase2Status = await worker.fetch(new Request('https://worker/api/research/config',{
   headers:{Authorization:'Bearer '+OWNER_UID},
  }),env);
  const phase2 = (await phase2Status.json()).result;
  assert.equal(phase2.configured,true);
  assert.equal(phase2.provider,'teamsoclo');
  assert.equal(phase2.model,'gpt-5.6-luna');
  assert.equal(phase2.inputRate,2);
  assert.equal(phase2.outputRate,6);
  const checksBefore = modelChecks.length;
  assert.equal((await request('research-check','member')).status,403);
  const check = await request('research-check',OWNER_UID);
  assert.equal(check.status,200);
  const checkText = await check.text();
  assert.doesNotMatch(checkText,/teamsoclo-test-key|openai-test-key-secret|private upstream detail/);
  assert.deepEqual(JSON.parse(checkText).result.checks,[
   {route:'searchProvider',provider:'teamsoclo',status:'ok',httpStatus:200,listed:true},
   {route:'scanProvider',provider:'openai',status:'key-denied',httpStatus:403},
   {route:'phase2Provider',provider:'teamsoclo',status:'ok',httpStatus:200,listed:true},
   {route:'tutorProvider',provider:'grok',status:'missing-key'},
  ]);
  assert.deepEqual(modelChecks.slice(checksBefore).sort(),['api.openai.com','gpt.teamsoclo.site']);
 } finally {
  global.fetch = original;
 }
});
