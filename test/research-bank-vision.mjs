import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import worker from '../worker/index.mjs';
import {OWNER_UID} from '../worker/economy.mjs';
import {runBankScanJobStage} from '../worker/research-bank-ai.mjs';
import {decode,encode} from '../worker/transport.mjs';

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
      assert.equal(opts.headers.Authorization,'Bearer scanner');
      assert.equal(body.store,false);
      assert.equal(body.input[0].content[2].type,'input_image');
      assert.equal(body.input[0].content[2].image_url,(legacy ? 'data:image/jpeg;base64,/9j/test' : 'data:image/png;base64,'+image));
      if (timedOut) return Response.json({error:{}},{status:504,headers:{'Retry-After':'2'}});
      const result=legacy
        ? {questions:[{...row,question_type:'choice',figures:[{page:1,x:10,y:20,w:10,h:20}]}],groups:[],warnings:[]}
        : invalidGeometry ? {...v3,questions:[{...row,source_bbox:[{...area,w:1}]}]}
        : durable ? {...v3,answer_key:[{question_number:'3',answer:'A',region:area}]} : v3;
      return Response.json({status:'completed',usage:{total_tokens:78},output:[{type:'message',role:'assistant',
        content:[{type:'output_text',text:JSON.stringify(result)}]}]});
    }
    if (hostname==='api.anthropic.com') {
      verifies++;
      assert.equal(opts.headers['x-api-key'],'verifier');
      assert.equal(body.messages[0].content[1].source.data,image);
      assert.equal(body.messages[0].content[1].source.media_type,'image/png');
      assert.ok(body.messages[0].content[0].text.includes('"question_number":"3"'));
      if (brokenVerifier) return Response.json({error:{type:'overloaded_error'}},{status:529,headers:{'Retry-After':'4'}});
      return Response.json({role:'assistant',stop_reason:'end_turn',usage:{input_tokens:61,output_tokens:18},
        content:[{type:'text',text:JSON.stringify(verdict)}]});
    }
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
    assert.equal(accepted.questions[0].extraction_status,'extracted');
    assert.deepEqual(accepted.questions[0].source_bbox,[area,nextArea]);
    assert.equal(accepted.questions[0].content_blocks[2].type,'math');
    assert.deepEqual(accepted.questions[0].content_blocks[4].rows,[['x','2'],['y','4']]);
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
      await assert.rejects(extract(),{code:'bank-ai-timeout',status:504,retryAfterMs:2000,usage:{calls:1,tokens:0}});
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
      await assert.rejects(verify(),{code:'bank-ai-provider',status:529,retryAfterMs:4000,usage:{calls:1,tokens:0}});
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
  } finally { globalThis.fetch=initialFetch; }
});
