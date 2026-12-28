import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import worker from '../worker/index.mjs';
import {OWNER_UID} from '../worker/economy.mjs';
import {bankAiProviderRequest,bankAiStageTimeoutMs,runBankScanJobStage} from '../worker/research-bank-ai.mjs';
import {decode,encode} from '../worker/transport.mjs';
import {aiConfigPath,aiMasterKey} from '../worker/vact-ai.mjs';

test('layout 3 uses explicit independent vision, page-hash cache and targeted re-extraction',async t=>{
  const {privateKey} = generateKeyPairSync('rsa',{modulusLength:2048});
  const env = {
    FIREBASE_PROJECT_ID:'layout-test',FIREBASE_WEB_API_KEY:'public',
    FIREBASE_SERVICE_ACCOUNT:JSON.stringify({project_id:'layout-test',client_email:'layout-test@example.com',
      private_key:privateKey.export({type:'pkcs8',format:'pem'})}),
    VACT_OPENAI_API_KEY:'scanner',RESEARCH_CLAUDE_KEY:'verifier',
    RESEARCH_SCAN_JOBS:'1',RESEARCH_SCAN_DAILY_CALLS:'4',
  };
  const document = name=>'projects/layout-test/databases/(default)/documents/'+name;
  const docs = new Map([[document('users/'+OWNER_UID),{role:'admin'}]]);
  const image = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/qS0AAAAASUVORK5CYII=';
  const area = {page:1,x:.2,y:.25,w:.6,h:.7};
  const nextArea = {...area,page:2,y:.08,h:.2};
  const block = (type,props={})=>({type,text:'',latex:'',region:null,rows:[],...props});
  const row = {source_page:1,question_number:'3',question_text:'Cho hàm số',question_latex:'x^2',shared_context:'',
    table_text:'x\t2', options:{A:'0',B:'1',C:'',D:''},correct_answer:'',review_note:'',question_type:'multi_choice',
    source_bbox:[nextArea,area],content_blocks:[block('text',{text:'Cho hàm số'}),block('line_break'),
      block('math',{latex:'x^2'}),block('image',{region:area}),block('table',{rows:[['x','2'],['y','4']]})],
    option_blocks:{A:[block('text',{text:'0'})],B:[block('text',{text:'1'})],C:[],D:[]},
    extraction_confidence:.98,extraction_status:'extracted',warnings:[],
  };
  const v3 = {questions:[row],groups:[],answer_key:[],warnings:[]};
  const issue = {message:'Chữ số trong ảnh không khớp.',region:area,suggestion:'Kiểm tra chữ số.'};
  let verdict = {questions:[{index:0,status:'verified',issues:[]}],issues:[]};
  let scans=0, verifies=0, brokenVerifier=false, invalidGeometry=false, legacy=false;
  let timedOut=false, durable=false;
  let scanReply,lastScanBody,lastVerificationBody,teamReply;
  const initialFetch=globalThis.fetch;
  globalThis.fetch=async(url,opts={})=>{
    const {hostname,pathname}=new URL(url);
    const body = opts.body && typeof opts.body==='string' ? JSON.parse(opts.body) : undefined;
    if (hostname==='identitytoolkit.googleapis.com') return Response.json({users:[{localId:OWNER_UID}]});
    if (hostname==='oauth2.googleapis.com') return Response.json({access_token:'service',expires_in:3600});
    if (hostname==='firestore.googleapis.com') {
      if (pathname.endsWith(':beginTransaction')) return Response.json({transaction:'tx'});
      if (pathname.endsWith(':batchGet')) return Response.json(body.documents.map(name=>docs.has(name)
        ? {found:{name,fields:encode(docs.get(name)).mapValue.fields}} : {missing:name}));
      if (pathname.endsWith(':commit')) {
        for (const {update} of body.writes) docs.set(update.name,decode({mapValue:{fields:update.fields}}));
        return Response.json({});
      }
      const value=docs.get(decodeURIComponent(pathname.slice(4)));
      return value ? Response.json({fields:encode(value).mapValue.fields}) : new Response(null,{status:404});
    }
    if (hostname==='api.openai.com') {
      scans++;
      lastScanBody = body;
      assert.equal(opts.headers.Authorization,'Bearer scanner');
      assert.equal(body.store,false);
      assert.equal(body.input[0].content[2].type,'input_image');
      assert.equal(body.input[0].content[2].image_url,(legacy ? 'data:image/jpeg;base64,/9j/test' : 'data:image/png;base64,'+image));
      if (timedOut) return Response.json({error:{}},{status:504,headers:{'Retry-After':'2'}});
      if (scanReply) return scanReply();
      const result=legacy
        ? {questions:[{...row,question_type:'choice',figures:[{page:1,x:10,y:20,w:10,h:20}]}],groups:[],warnings:[]}
        : invalidGeometry ? {...v3,questions:[{...row,source_bbox:[{...area,w:1}]}]}
        : durable ? {...v3,answer_key:[{question_number:'3',answer:'A',region:area}]} : v3;
      return Response.json({status:'completed',usage:{total_tokens:78},output:[{type:'message',role:'assistant',
        content:[{type:'output_text',text:JSON.stringify(result)}]}]});
    }
    if (hostname==='api.anthropic.com') {
      verifies++;
      lastVerificationBody = body;
      assert.equal(opts.headers['x-api-key'],'verifier');
      assert.equal(body.messages[0].content[1].source.data,image);
      assert.equal(body.messages[0].content[1].source.media_type,'image/png');
      assert.ok(body.messages[0].content[0].text.includes('"question_number":"3"') ||
        body.messages[0].content[0].text.includes('"from":2'));
      if (brokenVerifier) return Response.json({error:{type:'overloaded_error'}},{status:529,headers:{'Retry-After':'4'}});
      return Response.json({role:'assistant',stop_reason:'end_turn',usage:{input_tokens:61,output_tokens:18},
        content:[{type:'text',text:JSON.stringify(verdict)}]});
    }
    if (hostname==='gpt.teamsoclo.site' && teamReply) return teamReply(pathname,opts,body);
    throw Error('Unexpected host '+hostname);
  };
  const url='https://worker/api/research/bank-ai';
  const headers={Authorization:'Bearer id','Content-Type':'application/json'};
  const pages=[{number:1,mime:'image/png',base64:image},{number:2,mime:'image/png',base64:image}];
  const payload={pages,through:1,authorized:true,provider:'openai',layout:3};
  const scan=content=>worker.fetch(new Request(url+'/scan',{method:'POST',headers,body:JSON.stringify({...payload,...content})}),env);
  const usage=()=>[...docs.entries()].find(([name])=>name.includes('/gptUsage/'))?.[1].count;
  try {
    const settings=(await (await worker.fetch(new Request(url,{headers}),env)).json()).result;
    assert.equal(settings.scanLayout,3);
    assert.deepEqual(settings.scanVerifierProviders,['claude']);
    assert.equal(settings.scanVerificationMode,'independent');
    assert.equal(settings.scanJobs,true);
    assert.equal(settings.scanJobDailyLimit,4);

    const denied=await scan({verifier:'grok'});
    assert.equal(denied.status,409);
    assert.equal((await denied.json()).error,'bank-ai-verifier-changed');
    const unsafe=await scan({pages:[{...pages[0],mime:'image/jpeg'}]});
    assert.equal(unsafe.status,400);
    assert.equal(scans,0);

    const noSecondProvider=(await (await scan({})).json()).result;
    assert.equal(noSecondProvider.questions[0].verification.status,'needs_review');
    assert.equal(noSecondProvider.verification_provider,null);
    assert.equal(scans,1);
    assert.equal(verifies,0);
    assert.equal(usage(),1);

    const accepted=(await (await scan({verifier:'claude'})).json()).result;
    assert.equal(accepted.verification_provider,'claude');
    assert.equal(accepted.questions[0].verification.status,'verified');
    assert.equal(accepted.questions[0].verification.method,'independent');
    assert.equal(accepted.questions[0].extraction_status,'extracted');
    assert.deepEqual(accepted.questions[0].source_bbox,[area,nextArea]);
    assert.equal(accepted.questions[0].content_blocks[2].type,'math');
    assert.deepEqual(accepted.questions[0].content_blocks[4].rows,[['x','2'],['y','4']]);
    assert.equal(accepted.questions[0].table_text,'x\t2\ny\t4');
    assert.deepEqual(accepted.questions[0].figures,[{page:1,x:200,y:250,w:600,h:700}]);
    assert.equal(scans,1);
    assert.equal(verifies,1);
    assert.equal(usage(),2);
    assert.deepEqual((await (await scan({verifier:'claude'})).json()).result,accepted);
    assert.equal(usage(),2);

    verdict={questions:[{index:0,status:'needs_review',issues:[issue]}],issues:[]};
    const target={question_number:'3',source_page:1,source_bbox:[area]};
    const disputed=(await (await scan({verifier:'claude',target})).json()).result;
    assert.equal(disputed.questions[0].verification.status,'needs_review');
    assert.deepEqual(disputed.questions[0].verification.issues,[issue]);
    assert.equal(disputed.questions[0].question_latex,row.question_latex);
    assert.equal(usage(),4);

    brokenVerifier=true;
    const unavailable=(await (await scan({verifier:'claude',target})).json()).result;
    assert.equal(unavailable.verification_provider,null);
    assert.equal(unavailable.questions[0].verification.status,'needs_review');
    assert.equal(usage(),6);

    invalidGeometry=true;
    brokenVerifier=false;
    verdict={questions:[{index:0,status:'verified',issues:[]}],issues:[]};
    const invalid=(await (await scan({verifier:'claude',target})).json()).result;
    assert.equal(invalid.questions[0].verification.status,'needs_review');
    assert.equal(invalid.questions[0].extraction_status,'needs_review');
    assert.deepEqual(invalid.questions[0].source_bbox,[]);
    assert.equal(usage(),8);

    legacy=true;
    const old=(await (await scan({layout:2,pages:[{number:1,jpeg:'/9j/test'}]})).json()).result;
    assert.equal(old.layout,2);
    assert.deepEqual(old.questions[0].figures,[{page:1,x:10,y:20,w:10,h:20}]);
    assert.equal(usage(),9);

    await t.test('durable extraction and verification reuse only successful checkpoints',async()=>{
      legacy=false;
      invalidGeometry=false;
      durable=true;
      const scope={region:{page:1,x:.2,y:.25,w:.5,h:.5}};
      const mapped={page:1,x:.2+area.x*.5,y:.25+area.y*.5,w:area.w*.5,h:area.h*.5};
      const context={pages,through:1,options:{provider:'openai',verifier:'claude'},scope};
      const extract=extra=>runBankScanJobStage(env,{...context,stage:'extract',...extra});
      timedOut=true;
      await assert.rejects(extract(),error=>{
        const {code,status,retryAfterMs,usage,diagnostics:{httpStatus,upstreamStatus,dailyCalls,dailyLimit}} = error;
        assert.deepEqual({code,status,retryAfterMs,usage,httpStatus,upstreamStatus,dailyCalls,dailyLimit},
          {code:'bank-ai-upstream-timeout',status:504,retryAfterMs:2000,usage:{calls:1,tokens:0,unknownTokenCalls:1},
            httpStatus:504,upstreamStatus:504,dailyCalls:1,dailyLimit:4});
        return true;
      });
      timedOut=false;
      const {result:extraction,usage:extractUse}=await extract();
      assert.deepEqual(extractUse,{calls:1,tokens:78});
      assert.deepEqual(extraction.questions[0].source_bbox,[mapped,nextArea]);
      assert.deepEqual(extraction.questions[0].content_blocks[3].region,mapped);
      assert.deepEqual(extraction.answer_key[0].region,mapped);
      assert.deepEqual(await extract(),{result:extraction,usage:{calls:0,tokens:0}});

      const verify=extra=>runBankScanJobStage(env,{...context,stage:'verify',extraction,...extra});
      const unverified=await verify({options:{...context.options,verifier:null}});
      assert.equal(unverified.result.questions[0].verification.status,'needs_review');
      assert.deepEqual(unverified.result.answer_key,[]);
      assert.deepEqual(unverified.usage,{calls:0,tokens:0});
      brokenVerifier=true;
      await assert.rejects(verify(),{code:'bank-ai-overloaded',status:529,retryAfterMs:4000,
        usage:{calls:1,tokens:0,unknownTokenCalls:1}});
      assert.deepEqual((await extract()).result,extraction);
      brokenVerifier=false;
      verdict={questions:[{index:0,status:'needs_review',issues:[issue]}],answer_key:[{index:0,status:'verified',issues:[]}],issues:[]};
      const checked=await verify();
      assert.deepEqual(checked.result.questions[0].verification.issues,[{...issue,region:mapped}]);
      assert.deepEqual(checked.result.answer_key,extraction.answer_key);
      assert.deepEqual(checked.usage,{calls:1,tokens:79});
      assert.deepEqual(await verify(),{result:checked.result,usage:{calls:0,tokens:0}});
      await assert.rejects(extract({scope:undefined}),{code:'bank-ai-limit',status:429,usage:{calls:0,tokens:0}});
      assert.equal(usage(),9);
    });

    await t.test('canonical output, context geometry, and independent group and answer-key checks',async()=>{
      env.RESEARCH_SCAN_DAILY_CALLS = '30';
      const primary = {page:1,x:.15,y:.24,w:.5,h:.5};
      const sharedArea = {page:1,x:.1,y:.06,w:.8,h:.15};
      const contextPages = [{...pages[0],kind:'shared',region:sharedArea}];
      const group = {from:2,to:4,source_page:1,source_bbox:[sharedArea],warnings:[],
        content_blocks:[block('text',{text:'Dữ kiện nguồn'}),block('math',{latex:'x^2+1'}),block('image',{region:sharedArea})]};
      const target = {source_page:1,question_number:'3',source_bbox:[primary]};
      const context = {pages:[pages[0]],through:1,target,scope:{region:primary,attempt:2,mode:'targets',batchSize:1},contextPages,
        options:{provider:'openai',verifier:'claude'}};
      scanReply = ()=>Response.json({status:'completed',id:'resp_safe123',usage:{input_tokens:64,output_tokens:35,
        output_tokens_details:{reasoning_tokens:7}},output:[{type:'message',role:'assistant',
        content:[{type:'output_text',text:JSON.stringify({questions:[{...row,question_text:'Sai',
          source_bbox:[primary],shared_group:{from:2,to:4,source_page:1}}],groups:[group],warnings:[]})}]}]},
      {headers:{'x-request-id':'req_safe123'}});
      const initial = await runBankScanJobStage(env,{...context,stage:'extract'});
      assert.deepEqual(initial.result.questions[0].source_bbox,[primary]);
      assert.equal(initial.result.questions[0].question_text,'Cho hàm số');
      assert.deepEqual(initial.result.questions[0].shared_group,{from:2,to:4,source_page:1});
      assert.deepEqual(initial.result.groups[0].content_blocks[2].region,sharedArea);
      assert.equal(initial.diagnostics.requestId,'req_safe123');
      assert.equal(initial.diagnostics.responseId,'resp_safe123');
      assert.equal(initial.diagnostics.reasoningTokens,7);
      assert.equal(initial.diagnostics.targetQuestion,'3');
      assert.equal(initial.diagnostics.attempt,2);
      assert.equal(initial.diagnostics.imageCount,2);
      assert.equal(initial.diagnostics.imageBytes,2*Buffer.from(image,'base64').length);
      assert.equal(lastScanBody.text.format.name,'exam_target');
      assert.ok(lastScanBody.max_output_tokens<4800);
      assert.ok(lastScanBody.instructions.includes('x_trang=x_vùng'));
      assert.equal(lastScanBody.input[0].content.filter(item=>item.type==='input_image').length,2);
      assert.equal(lastScanBody.text.format.schema.properties.questions.items.properties.question_text,undefined);
      assert.equal(lastScanBody.text.format.schema.properties.questions.items.properties.option_blocks.type,'object');

      verdict={questions:[{index:0,status:'verified',issues:[]}],groups:[{index:0,status:'verified',issues:[]}],
        answer_key:[],issues:[]};
      const checked = await runBankScanJobStage(env,{...context,stage:'verify',extraction:initial.result});
      assert.equal(checked.result.groups[0].verification.status,'verified');
      assert.equal(checked.result.questions[0].verification.status,'verified');
      const answer_key = [{question_number:'3',answer:'A',region:area}];
      verdict={questions:[],groups:[],answer_key:[{index:0,status:'verified',issues:[]}],issues:[]};
      const key = await runBankScanJobStage(env,{...context,target:undefined,contextPages:[],scope:undefined,stage:'verify',
        extraction:{questions:[],groups:[],answer_key,warnings:[]}});
      assert.deepEqual(key.result.answer_key,answer_key);
      assert.match(lastVerificationBody.system,/Chỉ đối chiếu bảng đáp án/);
    });

    await t.test('incomplete, malformed and truncated output preserves usage and is never cached',async()=>{
      const context = {stage:'extract',pages:[pages[0]],through:1,options:{provider:'openai'},
        scope:{region:{page:1,x:.13,y:.1,w:.8,h:.8},attempt:1,mode:'region'}};
      const envelope = fields=>Response.json({id:'resp_diagnostics',usage:{total_tokens:311},...fields},
        {headers:{'x-request-id':'req_diagnostics'}});
      const output = text=>({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',text}]}]});
      scanReply = ()=>envelope({status:'incomplete',incomplete_details:{reason:'max_output_tokens'}});
      await assert.rejects(runBankScanJobStage(env,context),error=>{
        const {code,incompleteReason,usage,diagnostics:{responseStatus,responseId,requestId,totalTokens}} = error;
        assert.deepEqual({code,incompleteReason,usage,responseStatus,responseId,requestId,totalTokens},
          {code:'bank-ai-output-limit',incompleteReason:'max_output_tokens',usage:{calls:1,tokens:311},responseStatus:'incomplete',
            responseId:'resp_diagnostics',requestId:'req_diagnostics',totalTokens:311});
        return true;
      });
      scanReply = ()=>envelope(output('{"questions":[{"question_number":"3"},'));
      await assert.rejects(runBankScanJobStage(env,context),{code:'bank-ai-truncated',usage:{calls:1,tokens:311}});
      scanReply = ()=>envelope(output('{"questions":wrong}'));
      await assert.rejects(runBankScanJobStage(env,context),{code:'bank-ai-malformed-json'});
      scanReply = ()=>envelope({status:'incomplete',incomplete_details:{reason:'content_filter'}});
      await assert.rejects(runBankScanJobStage(env,context),{code:'bank-ai-content-filter',incompleteReason:'content_filter'});
      scanReply = ()=>Response.json({error:{code:'unsupported_response_format',message:'secret scanner'}},{status:400});
      await assert.rejects(runBankScanJobStage(env,context),error=>{
        assert.equal(error.code,'bank-ai-response-format');
        assert.doesNotMatch(JSON.stringify(error),/secret scanner/);
        return true;
      });
      scanReply = ()=>envelope(output(JSON.stringify({...v3,answer_key:[]})));
      assert.equal((await runBankScanJobStage(env,context)).result.questions.length,1);
      assert.equal((await runBankScanJobStage(env,context)).usage.calls,0);
      const before = scans;
      await assert.rejects(runBankScanJobStage(env,{...context,stage:'layout',remainingTokens:500}),
        {code:'bank-ai-job-budget',usage:{calls:0,tokens:0}});
      assert.equal(scans,before);
      scanReply = ()=>envelope(output(JSON.stringify({regions:[{kind:'question',question_number:'',region:area,continues:false}],warnings:[]})));
      const layout = await runBankScanJobStage(env,{...context,stage:'layout',scope:undefined});
      assert.deepEqual(layout.result.regions,[{kind:'question',question_number:'',region:area,continues:false}]);
      assert.equal(lastScanBody.text.format.name,'exam_layout');
    });

    await t.test('numeric question labels and string page numbers are still extracted',async()=>{
      const shared = {page:1,x:.1,y:.06,w:.8,h:.15};
      const loose = {questions:[{...row,source_page:'1',question_number:3,source_bbox:[{...area,page:'1'}],
        content_blocks:[block('text',{text:'Tính nhanh'})],
        option_blocks:{A:[block('text',{text:'1'})],B:[block('text',{text:'2'})],C:[],D:[]},
        shared_group:{from:'3',to:4,source_page:'1'}}],groups:[{from:'2',to:'4',source_page:'1',source_bbox:[shared],
        content_blocks:[block('text',{text:'Dữ kiện'})],warnings:[]}],
        answer_key:[{question_number:3,answer:'A',region:area}],warnings:[]};
      scanReply = ()=>Response.json({status:'completed',usage:{total_tokens:40},output:[{type:'message',role:'assistant',
        content:[{type:'output_text',text:JSON.stringify(loose)}]}]});
      const extracted = await runBankScanJobStage(env,{stage:'extract',pages:[pages[0]],through:1,options:{provider:'openai'}});
      assert.equal(extracted.result.questions.length,1);
      assert.equal(extracted.result.questions[0].question_number,'3');
      assert.equal(extracted.result.questions[0].source_page,1);
      assert.equal(extracted.result.questions[0].source_bbox[0].page,1);
      assert.deepEqual(extracted.result.questions[0].shared_group,{from:3,to:4,source_page:1});
      assert.equal(extracted.result.groups[0].from,2);
      assert.equal(extracted.result.answer_key[0].question_number,'3');
    });

    await t.test('a page numbered by the model as page 1 is kept on the PDF page',async()=>{
      const box = {page:1,x:.2,y:.3,w:.4,h:.2};
      const loose = {questions:[{source_page:1,question_number:'Câu 10',question_type:'choice',
        source_bbox:[box],content_blocks:[block('text',{text:'Tính nhanh'})],
        option_blocks:{A:[block('text',{text:'1'})],B:[block('text',{text:'2'})],C:[],D:[]},
        shared_group:null,correct_answer:'',warnings:[]},
        {question_number:'',question_type:'fill',source_bbox:[box],
          content_blocks:[block('text',{text:'Câu 12. Tính đạo hàm'})],
          option_blocks:{A:[],B:[],C:[],D:[]},shared_group:null,correct_answer:'',warnings:[]}],
        groups:[],answer_key:[],warnings:[]};
      scanReply = ()=>Response.json({status:'completed',usage:{total_tokens:40},output:[{type:'message',role:'assistant',
        content:[{type:'output_text',text:JSON.stringify(loose)}]}]});
      const extracted = await runBankScanJobStage(env,{stage:'extract',pages:[{...pages[0],number:6}],through:6,
        options:{provider:'openai'}});
      assert.deepEqual(extracted.result.questions.map(item=>[item.question_number,item.source_page,item.source_bbox[0].page]),
        [['10',6,6],['12',6,6]]);
      assert.match(extracted.result.warnings.join('\n'),/trang 6/);
    });

    await t.test('a long Câu label is kept instead of being reported incomplete',async()=>{
      const stem = 'Câu 10. '+Array.from({length:12},()=>'Cho hàm số').join(' ');
      const loose = {questions:[{source_page:1,question_number:stem,question_type:'choice',options:{A:'1',B:'2',C:'',D:''},
        warnings:[{message:'Công thức mờ',region:null}]}],
        groups:[],answer_key:[],warnings:[{message:'Có chỗ mờ trên trang'}]};
      scanReply = ()=>Response.json({status:'completed',usage:{total_tokens:40},output:[{type:'message',role:'assistant',
        content:[{type:'output_text',text:JSON.stringify(loose)}]}]});
      const extracted = await runBankScanJobStage(env,{stage:'extract',pages:[{...pages[0],number:6}],through:6,
        scope:{region:{page:6,x:.1,y:.2,w:.5,h:.3},mode:'region',attempt:1},options:{provider:'openai'}});
      const question = extracted.result.questions[0];
      assert.equal(extracted.result.questions.length,1);
      assert.equal(question.question_number,'10');
      assert.equal(question.source_page,6);
      assert.match(question.question_text,/Cho hàm số/);
      assert.equal(question.options.A,'1');
      assert.match(extracted.result.warnings.join('\n'),/Có chỗ mờ/);
    });

    await t.test('a Cloudflare 524 page is an upstream timeout',async()=>{
      scanReply = ()=>new Response('<html>error code: 524</html>',{status:524,headers:{'content-type':'text/html'}});
      await assert.rejects(runBankScanJobStage(env,{stage:'extract',pages:[pages[0]],through:1,
        scope:{region:{page:1,x:.05,y:.05,w:.3,h:.3},attempt:1,mode:'region'},
        options:{provider:'openai'}}),error=>{
        assert.equal(error.code,'bank-ai-upstream-timeout');
        assert.equal(error.status,524);
        assert.equal(error.diagnostics.httpStatus,524);
        assert.equal(error.diagnostics.upstreamStatus,524);
        assert.equal(error.diagnostics.requestId,undefined);
        return true;
      });
    });

    await t.test('TeamSoclo-only scans make separate Responses requests for extraction and source cross-check',async()=>{
      delete env.VACT_OPENAI_API_KEY;
      delete env.RESEARCH_CLAUDE_KEY;
      const key = 'test-teamsoclo-key', model = 'gpt-6.2-luna';
      const master = await aiMasterKey(env);
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ciphertext = await crypto.subtle.encrypt({
        name:'AES-GCM',iv,additionalData:new TextEncoder().encode('vact-ai:teamsoclo'),
      },master.fallback,new TextEncoder().encode(JSON.stringify([key,model])));
      docs.set(document(aiConfigPath),{keys:{teamsoclo:{source:'service-account',iv:Buffer.from(iv).toString('base64'),
        ciphertext:Buffer.from(ciphertext).toString('base64')}}});
      const teamRequests = [];
      const latex = String.raw`\lim_{x\to0}\frac{\sin x}{x}+\int_0^1 \sqrt{t^2+1}\,dt`;
      const question = {...row,content_blocks:[...row.content_blocks.slice(0,2),block('math',{latex}),...row.content_blocks.slice(3)],
        option_blocks:{...row.option_blocks,C:[block('text',{text:'Hai'})],D:[block('text',{text:'Ba'})]}};
      const printed = [{question_number:'3',answer:'B',region:area}];
      const proof = {questions:[{index:0,status:'verified',issues:[]}],groups:[],
        answer_key:[{index:0,status:'verified',issues:[]}],issues:[]};
      let breakCheck = false;
      teamReply = (pathname,opts,body)=>{
        teamRequests.push(body);
        assert.equal(pathname,'/v1/responses');
        assert.equal(opts.headers.Authorization,'Bearer '+key);
        assert.deepEqual(Object.keys(body).sort(),['input','instructions','max_output_tokens','model','store']);
        assert.equal(body.model,model);
        assert.equal(body.store,false);
        assert.ok(Number.isSafeInteger(body.max_output_tokens));
        assert.equal(body.input[0].content[0].type,'input_text');
        const images = body.input[0].content.filter(part=>part.type==='input_image');
        assert.ok(images.length>=1);
        assert.ok(images.every(part=>part.image_url==='data:image/png;base64,'+image));
        const verification = body.instructions.includes('mỗi index');
        if (verification) {
          if (breakCheck) return Response.json({status:'incomplete',incomplete_details:{reason:'max_output_tokens'}});
          assert.match(body.input[0].content[0].text,/Bản chép để đối chiếu/);
          return Response.json({status:'completed',usage:{total_tokens:95},output:[{type:'message',role:'assistant',
            content:[{type:'output_text',text:JSON.stringify(proof)}]}]});
        }
        return Response.json({status:'completed',usage:{total_tokens:100},
          output_text:JSON.stringify({questions:[question],groups:[],answer_key:printed,warnings:[]})});
      };
      const settings = await (await worker.fetch(new Request(url,{headers}),env)).json();
      assert.equal(settings.result.scanProvider,'teamsoclo');
      assert.equal(settings.result.scanModel,model);
      assert.equal(settings.result.scanVerificationMode,'teamsoclo_crosscheck');
      assert.equal(settings.result.scanEngineVersion,3);
      assert.deepEqual(settings.result.scanVerifierProviders,['teamsoclo']);
      assert.doesNotMatch(JSON.stringify(settings),new RegExp(key));

      const direct = (await (await scan({provider:undefined})).json()).result;
      assert.equal(direct.verification_provider,'teamsoclo');
      assert.equal(direct.verification_mode,'teamsoclo_crosscheck');
      assert.equal(direct.questions[0].verification.method,'teamsoclo_crosscheck');
      assert.equal(direct.questions[0].question_latex,latex);
      assert.equal(direct.questions[0].question_text,'Cho hàm số');
      assert.deepEqual(direct.questions[0].source_bbox,[area,nextArea]);
      assert.deepEqual(direct.questions[0].content_blocks[4].rows,[['x','2'],['y','4']]);
      assert.deepEqual(direct.questions[0].figures,[{page:1,x:200,y:250,w:600,h:700}]);
      assert.deepEqual(direct.questions[0].options,{A:'0',B:'1',C:'Hai',D:'Ba'});
      assert.deepEqual(direct.answer_key,printed);
      assert.equal(teamRequests.length,2);
      const manual = (await (await scan({provider:'teamsoclo',verifier:null})).json()).result;
      assert.equal(manual.verification_mode,'manual');
      assert.equal(teamRequests.length,2);

      env.RESEARCH_CLAUDE_KEY='verifier';
      const multi = (await (await worker.fetch(new Request(url,{headers}),env)).json()).result;
      assert.deepEqual(multi.scanVerifierProviders,['claude','teamsoclo']);
      assert.equal(multi.scanVerificationMode,'independent');
      assert.equal((await scan({provider:'teamsoclo',verifier:'teamsoclo'})).status,409);
      assert.equal((await scan({provider:'teamsoclo',verifier:'teamsoclo',verificationMode:'teamsoclo_crosscheck'})).status,200);

      const context = {pages,through:1,options:{provider:'teamsoclo',verifier:'teamsoclo',verificationMode:'teamsoclo_crosscheck'}};
      const extracted = await runBankScanJobStage(env,{...context,stage:'extract'});
      const verify = extra=>runBankScanJobStage(env,{...context,stage:'verify',extraction:extracted.result,...extra});
      const before = teamRequests.length;
      await assert.rejects(verify({options:{...context.options,verificationMode:'independent'}}),{code:'bank-ai-verifier-changed'});
      assert.equal(teamRequests.length,before);
      breakCheck = true;
      await assert.rejects(verify(),error=>{
        const {provider,endpoint,stage,responseStatus,incompleteReason} = error.diagnostics;
        assert.equal(error.code,'bank-ai-output-limit');
        assert.deepEqual({provider,endpoint,stage,responseStatus,incompleteReason},
          {provider:'teamsoclo',endpoint:'responses',stage:'verify',responseStatus:'incomplete',incompleteReason:'max_output_tokens'});
        return true;
      });
      assert.deepEqual((await runBankScanJobStage(env,{...context,stage:'extract'})).result,extracted.result);
      breakCheck = false;
      const checked = await verify();
      assert.equal(checked.result.questions[0].verification.status,'verified');
      assert.equal(checked.result.verification_mode,'teamsoclo_crosscheck');
      assert.equal(checked.diagnostics.endpoint,'responses');
      assert.equal(checked.diagnostics.totalTokens,95);
      const migrated = await verify({options:{...context.options,provider:'openai'}});
      assert.equal(migrated.result.verification_mode,'independent');
    });
  } finally { globalThis.fetch=initialFetch; }
});

test('duration settings and abort origins distinguish worker work from clients and local budget deferrals',async()=>{
  assert.equal(bankAiStageTimeoutMs({},'extract','teamsoclo'),145000);
  const env={RESEARCH_SCAN_EXTRACT_TIMEOUT_MS:'90000',RESEARCH_SCAN_EXTRACT_TIMEOUT_MS_OPENAI:'70000',
    RESEARCH_SCAN_VERIFY_TIMEOUT_MS:'999999'};
  assert.equal(bankAiStageTimeoutMs(env,'extract','openai'),70000);
  assert.equal(bankAiStageTimeoutMs(env,'extract','teamsoclo'),90000);
  assert.equal(bankAiStageTimeoutMs(env,'verify','claude'),75000);
  const usage={calls:0,tokens:0};
  const call = (signal,fetcher,context)=>bankAiProviderRequest('https://test.invalid',{},'{}',signal,usage,'responses',fetcher,context);
  const aborted=AbortSignal.abort();
  const unreachable=async()=>assert.fail('must not dispatch an aborted request');
  await assert.rejects(call(aborted,unreachable,{signal:aborted}),{code:'bank-ai-client-timeout'});
  await assert.rejects(call(aborted,unreachable,{signal:aborted,clientSignal:false}),{code:'bank-ai-worker-timeout'});
  await assert.rejects(call(new AbortController().signal,async()=>{throw Error('scan-job-runtime-budget');}),/scan-job-runtime-budget/);
  assert.deepEqual(usage,{calls:0,tokens:0});
});

test('request rejection diagnostics preserve safe metadata and distinguish configuration, input and unknown',async()=>{
  const key = 'req_very_sensitive_token';
  const imageData = 'this_is_base64_encoded_request_content';
  const contents = 'Nội dung đề không được ghi vào chẩn đoán';
  const cases = [
    {status:400,code:'unsupported_parameter',type:'invalid_request_error',param:'reasoning.effort',scope:'configuration'},
    {status:404,code:'model_not_found',type:'invalid_request_error',param:'model',scope:'configuration'},
    {status:422,code:'invalid_image',type:'validation_error',param:'input[0].content[1].image_url',scope:'input'},
    {status:404,code:'not_found_error',type:'invalid_request_error',scope:'unknown'},
  ];
  const request = (response,diagnostics)=>bankAiProviderRequest('https://gpt.teamsoclo.site/v1/responses',
    {Authorization:'Bearer '+key},JSON.stringify({input:[contents,imageData]}),new AbortController().signal,
    {calls:0,tokens:0},'responses',async()=>response,{diagnostics});
  for (const {status,code,type,param,scope} of cases) {
    const diagnostics = {provider:'teamsoclo',model:'gpt-6.2-luna',stage:'verify',imageCount:1,imageBytes:640,
      maxOutputTokens:1400,attempt:2};
    const response = Response.json({
      status:'failed',id:'resp_public_fixture',
      usage:{input_tokens:200,output_tokens:10,output_tokens_details:{reasoning_tokens:3}},
      error:{code,type,param,message:'Echo '+contents+' '+imageData+' '+key},
    },{status,headers:{'x-request-id':'req_public_fixture'}});
    await assert.rejects(request(response,diagnostics),error=>{
      assert.equal(error.status,status);
      assert.equal(error.diagnostics.httpStatus,status);
      assert.equal(error.diagnostics.upstreamStatus,status);
      assert.equal(error.diagnostics.endpoint,'responses');
      assert.equal(error.diagnostics.stage,'verify');
      assert.equal(error.diagnostics.upstreamErrorCode,code);
      assert.equal(error.diagnostics.upstreamErrorType,type);
      assert.equal(error.diagnostics.upstreamErrorParam,param);
      assert.equal(error.diagnostics.failureScope,scope);
      assert.equal(error.diagnostics.requestId,'req_public_fixture');
      assert.equal(error.diagnostics.responseId,'resp_public_fixture');
      assert.equal(error.diagnostics.responseStatus,'failed');
      assert.equal(error.diagnostics.reasoningTokens,3);
      assert.equal(error.diagnostics.totalTokens,210);
      assert.equal(error.diagnostics.attempt,2);
      assert.ok(Number.isSafeInteger(error.diagnostics.durationMs));
      assert.ok(error.diagnostics.safeErrorMessage);
      const json = JSON.stringify(error);
      for (const value of [key,imageData,contents]) assert.ok(!json.includes(value));
      return true;
    });
  }
  await assert.rejects(request(new Response('<html>'+key+contents+'</html>',{status:422}),{}),error=>{
    assert.equal(error.code,'bank-ai-upstream-request');
    assert.equal(error.diagnostics.httpStatus,422);
    assert.equal(error.diagnostics.failureScope,'unknown');
    assert.doesNotMatch(JSON.stringify(error),new RegExp(key));
    return true;
  });
  const embedded = Response.json({status:'failed',id:imageData,
    error:{code:'invalid_api_key',type:key,param:imageData,message:contents}},{headers:{'x-request-id':key}});
  await assert.rejects(request(embedded,{}),error=>{
    assert.equal(error.code,'bank-ai-key');
    assert.equal(error.diagnostics.httpStatus,200);
    assert.equal(error.diagnostics.upstreamStatus,401);
    assert.equal(error.diagnostics.failureScope,'configuration');
    const json = JSON.stringify(error);
    for (const value of [key,imageData,contents]) assert.ok(!json.includes(value));
    return true;
  });
});
