import assert from 'node:assert/strict';
import {generateKeyPairSync} from 'node:crypto';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {execFileSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import {fileURLToPath} from 'node:url';
import {resolve, extname} from 'node:path';
import {chromium} from 'playwright';
import {initializeTestEnvironment} from '@firebase/rules-unit-testing';
import * as firestore from 'firebase/firestore';
import {setDoc, doc, getDoc, getDocs, collection} from 'firebase/firestore';
import {createPackage, envelope, REPORT} from '../js/research/phase3/protocol.mjs';
import {createStore, makeAsset} from '../js/research/store-core.mjs';
import {settings, reportFor} from './research-phase3-fixture.mjs';
import worker from '../worker/worker.js';
import {OWNER_UID} from '../worker/economy.mjs';
import {studyDate} from '../worker/study-rewards.mjs';

const root = resolve(fileURLToPath(new URL('..',import.meta.url)));
const projectId = 'demo-goc-hoc-nho';
const [host,port] = (process.env.FIRESTORE_EMULATOR_HOST || '').split(':');
if (!host || !port) throw Error('Run with the Firestore emulator.');
const env = await initializeTestEnvironment({projectId,firestore:{rules:await readFile(resolve(root,'firestore.rules'),'utf8')}});
const {privateKey}=generateKeyPairSync('rsa',{modulusLength:2048});
const workerEnv={FIREBASE_PROJECT_ID:projectId,FIREBASE_WEB_API_KEY:'ui-test-web',
  FIREBASE_SERVICE_ACCOUNT:JSON.stringify({project_id:projectId,client_email:'research-ui@fixture.test',
    private_key:privateKey.export({type:'pkcs8',format:'pem'})})};
const bankKey='test-openai-key-for-ui';
const teamKey='test-teamsoclo-key-for-ui';
const claudeKey='test-claude-key-for-ui';
let structuredScan = false, officialKeyScan = false;
let interruptScan = false, failEveryScan = false;
const bankCalls=[], bankRecoveryCalls=[], claudeCalls=[], phase2TeamCalls=[], visionChecks=[], solveCalls=[];
const answerKeyScans=[];
const originalFetch=globalThis.fetch;
globalThis.fetch=async (url,options={})=>{
  const uri=new URL(url);
  if(uri.hostname===host&&uri.port===port)return originalFetch(url,options);
  if(uri.hostname==='identitytoolkit.googleapis.com')return Response.json({users:[{localId:JSON.parse(options.body).idToken}]});
  if(uri.hostname==='oauth2.googleapis.com')return Response.json({access_token:'test-oauth',expires_in:3600});
  if(uri.pathname==='/v1/models') {
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'manual');
    if(uri.hostname==='gpt.teamsoclo.site') {
      assert.equal(options.headers.Authorization,'Bearer '+teamKey);
      return Response.json({data:[{id:'gpt-5.6-luna'}]});
    }
    if(uri.hostname==='api.anthropic.com') {
      assert.equal(options.headers['x-api-key'],claudeKey);
      return Response.json({data:[{id:'claude-sonnet-4-6'}]});
    }
    assert.equal(uri.hostname,'api.openai.com');
    assert.equal(options.headers.Authorization,'Bearer '+bankKey);
    throw new TypeError('Simulated TLS issue');
  }
  if (uri.href==='https://api.anthropic.com/v1/messages') {
    assert.equal(options.headers['x-api-key'],claudeKey);
    const input=JSON.parse(options.body);
    assert.equal(input.model,'claude-sonnet-4-6');
    if (Array.isArray(input.messages?.[0]?.content)) {
      visionChecks.push(input);
      assert.ok(input.messages[0].content.some(block=>block.type==='image' && block.source.type==='base64'));
      const extraction = JSON.parse(input.messages[0].content[0].text.split('\nBản chép để đối chiếu:\n')[1]);
      const verdicts = rows => rows.map((_,index)=>({index,status:'verified',issues:[]}));
      return Response.json({role:'assistant',stop_reason:'end_turn',content:[{type:'text',
        text:JSON.stringify({questions:verdicts(extraction.questions),answer_key:verdicts(extraction.answer_key ?? []),issues:[]})}]});
    }
    claudeCalls.push(input);
    return Response.json({content:[{type:'text',text:JSON.stringify({analysis:'Phân tích trả về từ Claude',knowledge:[],methods:[]})}],
      usage:{input_tokens:100,output_tokens:60}});
  }
  if (uri.href==='https://api.openai.com/v1/chat/completions') {
    const input=JSON.parse(options.body);
    assert.equal(options.headers.Authorization,'Bearer '+bankKey);
    assert.equal(input.model,'gpt-5-search-api');
    assert.deepEqual(input.web_search_options,{});
    assert.match(input.messages[0].content,/đề thi thử 2027$/);
    bankRecoveryCalls.push(input);
    return Response.json({choices:[{finish_reason:'stop',message:{role:'assistant',content:'Đề V-ACT mẫu',annotations:[
      {type:'url_citation',url_citation:{url:'https://exam.example/de-vact.pdf',title:'Đề V-ACT mẫu'}},
      {type:'url_citation',url_citation:{url:'https://exam.example/de-vact.pdf',title:'Bản trùng'}},
    ]}}]});
  }
  if (['https://api.openai.com/v1/responses','https://gpt.teamsoclo.site/v1/responses'].includes(uri.href)) {
    const input=JSON.parse(options.body), team=uri.hostname==='gpt.teamsoclo.site';
    assert.equal(options.headers.Authorization,'Bearer '+(team?teamKey:bankKey));
    assert.equal(input.store,false);
    assert.equal(input.model,team?'gpt-5.6-luna':'gpt-4.1-mini');
    if (team && input.tools) {
      assert.deepEqual(input.tools,[{type:'web_search'}]);
      assert.equal(input.tool_choice,'required');
      if (input.input==='đề thi thử lỗi HTTPS') throw new TypeError('Simulated TLS handshake error');
      assert.equal(input.input,'đề thi thử TeamSoclo');
      bankCalls.push({...input,team});
      return Response.json({status:'completed',output_text:'Đề từ TeamSoclo',output:[{type:'message',role:'assistant',content:[{
        type:'output_text',text:'Đề từ TeamSoclo',annotations:[
          {type:'url_citation',url:'https://exam.example/team-vact.pdf',title:'Đề từ TeamSoclo'},
        ],
      }]}]});
    }
    if (team && typeof input.input === 'string') {
      phase2TeamCalls.push(input);
      return Response.json({status:'completed',output_text:JSON.stringify({analysis:'Phân tích từ TeamSoclo',knowledge:[],methods:[]}),
        usage:{input_tokens:100,output_tokens:60}});
    }
    if (input.input==='đề thi thử lỗi cấu hình') {
      return Response.json({error:{code:'invalid_value',param:'input',message:'Private provider diagnostic'}},
        {status:400,headers:{'x-request-id':'req_research_2027'}});
    }
    bankCalls.push({...input,team});
    if (input.input==='đề thi thử 2027') throw new TypeError('Simulated OpenAI Responses connection failure');
    const pages=Array.isArray(input.input) ? input.input[0].content
      .filter(item=>item.text?.startsWith('Trang PDF ')).map(item=>Number(item.text.split(' ').at(-1))) : [];
    const firstPage=pages[0];
    if (failEveryScan && firstPage===6) {
      return Response.json({status:'completed',output_text:JSON.stringify({questions:[{
        source_page:6,question_number:'91',question_type:'fill',question_text:'Kết quả đọc hình trên trang sau.',
        question_latex:'\\frac{1}{2}',options:{A:'',B:'',C:'',D:''},figures:[],review_note:'',
      }],warnings:[]})});
    }
    if ((failEveryScan && pages.length) || (interruptScan && firstPage === 1 && pages.length > 1)) {
      return Response.json({status:'incomplete'});
    }
    if (interruptScan && firstPage === 3) return Response.json({error:{code:'insufficient_quota'}},{status:429});
    if (structuredScan && pages.length) {
      if (officialKeyScan && firstPage===3) {
        return Response.json({status:'completed',output_text:JSON.stringify({questions:[],groups:[],warnings:[],
          answer_key:[{question_number:'76',answer:'12',region:{page:4,x:0.1,y:0.2,w:0.2,h:0.1}}]})});
      }
      const source_bbox = [{page:firstPage,x:0.05,y:0.05,w:0.85,h:0.65}];
      const base = {text:'',latex:'',region:null,rows:[]};
      return Response.json({status:'completed',output_text:JSON.stringify({questions:[{
        source_page:firstPage,question_number:officialKeyScan?'76':'75',question_type:'fill',question_text:'Tính đạo hàm',question_latex:'',
        shared_context:'',table_text:'',options:{A:'',B:'',C:'',D:''},correct_answer:'',review_note:'',
        extraction_confidence:0.97,extraction_status:'extracted',source_bbox,warnings:[],
        content_blocks:[{...base,type:'text',text:'Tính đạo hàm của '},{...base,type:'math',latex:'\\frac{x^{2}}{\\sqrt{x}}'},
          {...base,type:'image',region:{page:firstPage,x:0.12,y:0.68,w:0.25,h:0.27}}],
        option_blocks:{A:[],B:[],C:[],D:[]},
      }],groups:[],warnings:[]})});
    }
    const payload=input.tools ? {
      text:'Nguồn đề thật trong fixture',
      annotations:[{type:'url_citation',url:'https://exam.example/de-vact.pdf',title:'Đề V-ACT mẫu'},
        {type:'url_citation',url:'https://exam.example/de-vact.pdf',title:'Bản trùng'}],
    } : {text:JSON.stringify({questions:[
      ...(firstPage===1 ? [{
        source_page:1,question_number:'8',question_type:'choice',question_text:'GPT chép câu hỏi từ trang một',
        question_latex:'\\frac{2}{3}+3',shared_context:'',table_text:'',options:{A:'4',B:'5',C:'',D:''},
        figures:[{page:1,x:100,y:200,w:350,h:400}],
        correct_answer:'B',review_note:'',
      },{
        source_page:1,question_number:'9',question_type:'fill',question_text:'Câu có hình mờ',
        question_latex:'',shared_context:'',table_text:'',options:{A:'',B:'',C:'',D:''},
        correct_answer:'',review_note:'Cần kiểm tra hình gốc.',figures:[],
      }] : []),
      ...(pages.includes(3) ? [{source_page:3,question_number:'10',question_type:'fill',question_text:'Câu bắt đầu ở trang chồng lấn',
        question_latex:'',shared_context:'',table_text:'',options:{A:'',B:'',C:'',D:''},correct_answer:'',review_note:'',figures:[]}] : []),
    ],groups:firstPage===1 ? [{from:8,to:9,source_page:1,text:'Dữ kiện gồm \\(u_1=5\\).',
      latex:'u_n=u_1+(n-1)d',table_text:'',figures:[{page:1,x:450,y:200,w:200,h:300}]}] : [],warnings:[]})};
    if (team) return Response.json({status:'completed',output_text:payload.text});
    return Response.json({status:'completed',output:[{type:'message',role:'assistant',content:[{type:'output_text',...payload}]}]});
  }
  assert.equal(uri.hostname,'firestore.googleapis.com','Unexpected upstream');
  return originalFetch('http://'+host+':'+port+uri.pathname,{...options,headers:{...options.headers,Authorization:'Bearer owner'}});
};
await env.clearFirestore();
await env.withSecurityRulesDisabled(async ctx => {
  await setDoc(doc(ctx.firestore(),'users','research-ui-admin'),{role:'admin'});
  await setDoc(doc(ctx.firestore(),'users','research-ui-member'),{role:'member'});
  await setDoc(doc(ctx.firestore(),'users',OWNER_UID),{role:'admin'});
});
const mime = {'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.html':'text/html','.wasm':'application/wasm','.svg':'image/svg+xml'};
const server = createServer(async (request,response) => {
  const pathname = new URL(request.url,'http://localhost').pathname;
  const file = resolve(root,'.'+(pathname==='/'?'/index.html':decodeURIComponent(pathname)));
  if (!file.startsWith(root+'/')) return response.writeHead(403).end();
  try {
    const data = await readFile(file);
    response.writeHead(200,{'content-type':mime[extname(file)] || 'application/octet-stream'}).end(data);
  } catch { response.writeHead(404).end(); }
});
const quote = JSON.stringify;
const testUid = role=>role==='owner'?OWNER_UID:'research-ui-'+role;
function fixture(role) {
  const uid = testUid(role);
  return [
    "import {initializeApp} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';",
    "import {getFirestore,connectFirestoreEmulator,getDocFromServer,doc} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';",
    'const uid='+quote(uid)+';',
    'const app=initializeApp({projectId:'+quote(projectId)+',apiKey:"test-key",appId:"test-app"});',
    'const db=getFirestore(app);',
    'connectFirestoreEmulator(db,'+quote(host)+','+Number(port)+',{mockUserToken:{sub:uid,user_id:uid}});',
    'export const OWNER_UID='+quote(OWNER_UID)+', OWNER_ID="GHN-776J9W";',
    'const user={uid,email:uid+"@example.test",getIdToken:async()=> "test-id-token"};',
    'const access={uid,role:'+quote(role==='owner'?'admin':role)+',status:"active",ready:true,owner:'+(role==='owner')+',adminCredits:0};',
    'export const firebaseDb=()=>db, firebaseApp=()=>app, getCurrentUser=()=>user, accountId=()=> "GHN-RESEARCH";',
    'export const isCurrentAdmin=()=>access.role==="admin", getAccountAccess=()=>access;',
    'export const requireAdmin=async()=> (await getDocFromServer(doc(db,"users",uid))).data()?.role==="admin" ? user : null;',
    'export function onAccountAccessChange(){return ()=>{};} export function onCloudAuthChange(){return ()=>{};}',
    'export const loadCloudState=async()=>null,saveCloudState=async()=>true;',
    'export const loginWithGoogle=async()=>user,loginWithEmail=async()=>user,registerWithEmail=async()=>user,logoutCloud=async()=>{};',
    'export const friendlyAuthError=error=>error.message;',
  ].join('\n');
}
function pdfFixture(count=1,padding=0, pageStreams=[]) {
  const stream='BT /F1 18 Tf 40 270 Td (Tinh 2 + 3) Tj ET'+' '.repeat(padding);
  const kids=Array.from({length:count},(_,index)=>(index+5)+' 0 R');
  const objects=[
    '<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids ['+kids.join(' ')+'] /Count '+count+' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+stream.length+' >>\nstream\n'+stream+'\nendstream',
    ...kids.map((_,i)=> '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 320] /Resources << /Font << /F1 3 0 R >> >> /Contents ' +
      (pageStreams.length ? 5+count+i : 4) + ' 0 R >>'),
    ...pageStreams.map(content=>'<< /Length '+content.length+' >>\nstream\n'+content+'\nendstream'),
  ];
  let source='%PDF-1.4\n';
  const offsets=objects.map((body,index)=>{
    const offset=source.length;
    source+=(index+1)+' 0 obj\n'+body+'\nendobj\n';
    return offset;
  });
  const size=objects.length+1;
  return Buffer.from(source+'xref\n0 '+size+'\n0000000000 65535 f \n'+offsets.map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('')+
    'trailer\n<< /Size '+size+' /Root 1 0 R >>\nstartxref\n'+source.length+'\n%%EOF\n');
}
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
const address = 'http://127.0.0.1:'+server.address().port;
const browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH,headless:true,args:['--no-sandbox']});
async function open(role) {
  const context=await browser.newContext({ignoreHTTPSErrors:true,viewport:{width:1280,height:900}});
  const page=await context.newPage();
  page.setDefaultTimeout(15000);
  await page.route('**/js/cloud.js',route=>route.fulfill({contentType:'text/javascript',body:fixture(role)}));
  await page.route('**/js/studyPresence.js',route=>route.fulfill({contentType:'text/javascript',body:'export const startStudyPresence=()=>()=>{};'}));
  await page.route(/\/api\/(?:research\/(?:validation|bank-ai(?:\/(?:scan|search))?|practice|config|run|solve|trash\/purge)|vact\/(?:ai-settings|research-check))$/,async route=>{
    const headers={'Access-Control-Allow-Origin':address,'Access-Control-Allow-Headers':'Authorization, Content-Type',
      'Access-Control-Allow-Methods':'GET, POST, OPTIONS'};
    const method=route.request().method();
    if(method==='OPTIONS')return route.fulfill({status:204,headers});
    if (route.request().url().endsWith('/bank-ai/search') && route.request().postDataJSON()?.query==='Đề thi thử với Worker cũ') {
      return route.fulfill({status:502,contentType:'application/json',headers,
        body:JSON.stringify({ok:false,error:'bank-ai-provider'})});
    }

    if (route.request().url().endsWith('/api/research/solve')) {
      const payload = route.request().postDataJSON();
      if (payload?.action==='capabilities') return route.fulfill({status:200,contentType:'application/json',headers,
        body:JSON.stringify({ok:true,result:{solverConfigured:true,solverProvider:'teamsoclo',
          verifierConfigured:true,verifierProvider:'claude'}})});
      if (payload?.action==='status') return route.fulfill({status:200,contentType:'application/json',headers,
        body:JSON.stringify({ok:true,result:{status:'solving'}})});
      solveCalls.push(payload);
      let row;
      await env.withSecurityRulesDisabled(async ctx=>{
        const ref = doc(ctx.firestore(),'research','phase1','questions',payload.questionId);
        row = (await getDoc(ref)).data();
      });
      assert.ok(row,'Solver receives an already persisted question ID');
      assert.equal(payload.authorized,true);
      assert.equal(row.exam_id,payload.examId);
      assert.equal(row.version,payload.expectedVersion);
      assert.equal(row.scan_review,'approved');
      assert.equal(row.math_validated,true);
      return route.fulfill({status:200,contentType:'application/json',headers,
        body:JSON.stringify({ok:true,result:{status:'verified',examId:payload.examId,questionId:payload.questionId,version:row.version+1}})});
    }
    const response=await worker.fetch(new Request(route.request().url(),{
      method,headers:{Authorization:'Bearer '+testUid(role),Origin:'https://gochocnho.id.vn','Content-Type':'application/json'},
      body:route.request().postData() || undefined,
    }),workerEnv);
    if (method==='GET' && route.request().url().endsWith('/bank-ai') && !structuredScan) {
      const body = await response.json();
      if (body.result) body.result.scanLayout = 2;
      return route.fulfill({status:response.status,contentType:'application/json',headers,body:JSON.stringify(body)});
    }
    if (officialKeyScan && route.request().url().endsWith('/bank-ai/scan')) {
      const body = await response.clone().json();
      answerKeyScans.push({status:response.status,error:body.error,answerKey:body.result?.answer_key,warnings:body.result?.warnings});
    }
    return route.fulfill({status:response.status,contentType:'application/json',headers,body:await response.text()});
  });
  page.on('pageerror',error=>console.error('Browser:',error.message));
  page.on('requestfailed',request=>{
    if (!request.url().includes('channel') && request.failure()?.errorText !== 'net::ERR_ABORTED') console.error('Request failed:',request.url(),request.failure()?.errorText);
  });
  await page.goto(address+'/#/research');
  return page;
}

let page;
try {
  page=await open('admin');
  const click = (name, scope=page) => scope.getByRole('button',{name,exact:true}).click();
  const notice = text => page.getByText(text,{exact:true}).last().waitFor();
  const activeDialogs = () => page.locator('dialog[open]');
  await page.getByRole('heading',{name:'Nghiên Cứu',exact:true}).waitFor();
  const bulk = page.locator('[data-selection]');
  await bulk.waitFor({timeout:4000});
  await bulk.getByRole('checkbox',{name:'Chọn tất cả',exact:true}).waitFor({timeout:4000});
  await bulk.getByRole('button',{name:'Xóa tất cả câu hỏi',exact:true}).waitFor({timeout:4000});
  await bulk.getByText('Tổng số câu hỏi: 0',{exact:true}).waitFor({timeout:4000});
  assert.equal(await bulk.evaluate(node=>getComputedStyle(node).position),'sticky');
  assert.equal(await page.getByRole('button',{name:'Cấu hình GPT',exact:true}).count(),0);
  for (const name of ['Tìm đề bằng GPT','Quét PDF / Word bằng GPT']) {
    await page.getByRole('button',{name,exact:true}).waitFor({timeout:4000});
  }
  await click('Tạo bộ đề');
  await activeDialogs().last().getByLabel('Tên bộ đề').fill('Đề nghiên cứu giao diện');
  await click('Lưu bộ đề',activeDialogs().last());
  await notice('Đã lưu bộ đề.');
  await click('Nhóm dữ kiện');
  await click('Tạo nhóm',activeDialogs().last());
  await activeDialogs().last().getByLabel('Tên nhóm').fill('Dữ kiện khảo sát');
  await activeDialogs().last().getByLabel('Dữ kiện chung').fill('Dãy số gồm 2 và 3.');
  await click('Lưu nhóm',activeDialogs().last());
  await notice('Đã lưu dữ kiện chung.');
  await click('Đóng',activeDialogs().last());

  await click('Nhập PDF');
  const pdf = page.getByRole('dialog',{name:'Nhập PDF'});
  await pdf.locator('input[type=file]').setInputFiles({name:'de-giao-dien.pdf',mimeType:'application/pdf',buffer:pdfFixture()});
  await pdf.getByRole('checkbox').check();
  await click('Mở PDF',pdf);
  await pdf.getByText('Kéo để chọn nội dung trên trang.').waitFor();
  await click('Lưu PDF gốc',pdf);
  await pdf.getByText('Đã lưu PDF gốc.',{exact:true}).waitFor();
  const canvas=pdf.locator('canvas');
  await canvas.scrollIntoViewIfNeeded();
  const box=await canvas.boundingBox();
  await page.mouse.move(box.x+box.width*.06,box.y+box.height*.05);
  await page.mouse.down();
  await page.mouse.move(box.x+box.width*.5,box.y+box.height*.22,{steps:8});
  await page.mouse.up();
  assert.match(await pdf.getByLabel('Văn bản vùng chọn').inputValue(),/Tinh 2 \+ 3/);
  await click('Tách thành câu hỏi',pdf);
  const editor=activeDialogs().last();
  await editor.getByLabel('Số thứ tự').fill('1');
  await editor.getByLabel('Nhóm dữ kiện chung').selectOption({label:'Dữ kiện khảo sát'});
  await editor.getByLabel('Nội dung câu hỏi').fill('Tính tổng 2 và 3');
  await editor.getByLabel('Công thức LaTeX').fill('2+3=5');
  await editor.locator('.katex').waitFor({timeout:20000});
  await editor.getByLabel('Đáp án',{exact:true}).fill('5');
  await click('Lưu câu hỏi',editor);
  await notice('Câu 1 · Tính tổng 2 và 3');
  await click('Đóng',pdf);
  await click('Xem câu');
  await activeDialogs().last().getByText('Dãy số gồm 2 và 3.',{exact:true}).waitFor();
  await activeDialogs().last().locator('img').waitFor();
  await click('Đóng',activeDialogs().last());
  await click('Sửa');
  await activeDialogs().last().getByLabel('Nội dung câu hỏi').fill('Tính tổng hai số 2 và 3');
  await click('Lưu câu hỏi',activeDialogs().last());
  await notice('Câu 1 · Tính tổng hai số 2 và 3');
  await click('Lịch sử');
  await activeDialogs().last().getByText(/Phiên bản 1/).waitFor();
  await click('Đóng',activeDialogs().last());

  await click('Nhập JSON');
  const json=activeDialogs().last();
  const payload={questions:[
    {question_text:'Tính tổng từ JSON',question_number:2},
    {question_text:'Tính tổng từ JSON',question_number:3},
    {question_text:5},
  ]};
  await json.locator('input[type=file]').setInputFiles({name:'de.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(payload))});
  await click('Xem trước',json);
  await json.getByText('Không hợp lệ (1)',{exact:true}).waitFor();
  await json.getByText('Trùng nội dung',{exact:true}).waitFor();
  await click('Nhập các câu đã chọn',json);
  await notice('Đã nhập 1 câu hỏi.');
  await page.getByLabel('Tìm theo từ khóa').fill('JSON');
  await click('Tìm và lọc');
  await notice('Câu 2 · Tính tổng từ JSON');
  assert.equal(await page.getByText('Câu 1 · Tính tổng hai số 2 và 3',{exact:true}).count(),0);
  await click('Xóa bộ lọc');
  await page.locator('[data-pick]').first().check();
  const received=page.waitForEvent('download');
  await click('Xuất câu đã chọn');
  const download=await received;
  const exported=JSON.parse(await readFile(await download.path(),'utf8'));
  assert.equal(exported.format,'gochocnho-research-v1');
  assert.equal(exported.questions.length,1);

  await page.reload();
  await notice('Đề nghiên cứu giao diện');
  await click('Mở bộ đề',page.locator('[data-exams] li').filter({hasText:'Đề nghiên cứu giao diện'}));
  await notice('Câu 1 · Tính tổng hai số 2 và 3');
  await page.goto(address+'/#/admin?tab=research');
  await page.getByRole('heading',{name:'Huấn luyện AI',exact:true}).waitFor();
  await notice('Đề nghiên cứu giao diện');
  await click('Bước 3 — Phòng thực nghiệm');
  await page.getByRole('heading',{name:'Phòng thực nghiệm V-ACT',exact:true}).waitFor();

  await page.goto(address+'/#/research');
  await notice('Đề nghiên cứu giao diện');
  await click('Mở bộ đề',page.locator('[data-exams] li').filter({hasText:'Đề nghiên cứu giao diện'}));
  const source=page.locator('[data-questions] li').filter({hasText:'Tính tổng hai số 2 và 3'});
  await click('Sửa',source);
  await activeDialogs().last().getByLabel('Tập dữ liệu').selectOption('research');
  await activeDialogs().last().getByLabel('Dạng bài',{exact:true}).fill('Phép cộng và rút gọn');
  await click('Lưu câu hỏi',activeDialogs().last());
  await notice('Đã lưu câu hỏi.');
  const otherQuestion=await page.locator('[data-questions] li').filter({hasText:'Tính tổng từ JSON'}).getByRole('checkbox').getAttribute('data-pick');
  const sourceId=await source.getByRole('checkbox').getAttribute('data-pick');
  await env.withSecurityRulesDisabled(async ctx=>{
    await setDoc(doc(ctx.firestore(),'research','phase2','groups','research-ui-source-group'),{
      title:'Nhóm phụ có câu khác',archived:false,version:1,relatedQuestionIds:[otherQuestion],
      updatedAt:'2026-01-01T00:00:00.000Z',
    });
  });
  await source.getByRole('checkbox').check();
  await click('Nghiên cứu các câu đã chọn');
  await click('Tạo nhiệm vụ');
  const create=activeDialogs().last();
  await create.getByLabel('Tên nhiệm vụ').fill('Nghiên cứu tổng hai số');
  await create.getByLabel('Mục tiêu').fill('So sánh hai cách giải');
  const sourceField=create.getByLabel('Mã câu từ một hoặc nhiều bộ đề');
  assert.equal(await sourceField.inputValue(),sourceId);
  await create.getByLabel('Nhóm dạng bài').selectOption({label:'Nhóm phụ có câu khác'});
  assert.equal(await sourceField.inputValue(),sourceId);
  await click('Dùng câu trong nhóm',create);
  assert.equal(await sourceField.inputValue(),otherQuestion);
  await sourceField.fill(sourceId);
  await click('Xem trước dữ liệu',create);
  await create.locator('[data-preview]').getByText(/Tính tổng hai số 2 và 3/).waitFor();
  await click('Tạo nhiệm vụ',create);
  await notice('Nghiên cứu tổng hai số');
  await click('Mở',page.locator('[data-phase2-rows] li').filter({hasText:'Nghiên cứu tổng hai số'}));
  const mission=page.getByRole('dialog',{name:'Nghiên cứu tổng hai số'});
  await click('Đưa vào hàng đợi',mission);
  await click('Bắt đầu nghiên cứu',mission);
  const independentFile=page.waitForEvent('download');
  await click('Xuất prompt giải độc lập',mission);
  assert.match(await readFile(await (await independentFile).path(),'utf8'),/Giải từ đề gốc/);
  for (const [label,answer] of [
    ['Claude giải độc lập',{solution:'Cộng từ trái sang phải'}],
    ['Claude nghiên cứu',{analysis:'Cộng theo thứ tự',knowledge:[],methods:[{title:'Phương pháp rút gọn Q3'}]}],
    ['Claude phản biện nghiên cứu',{assessment:'Đủ điều kiện đưa vào hàng đợi',decision:'experiment',experimentPlan:'Thử ca bằng 0'}],
  ]) {
    const role=mission.locator('section').filter({has:page.getByRole('heading',{name:label,exact:true})});
    await click('Nhập kết quả JSON',role);
    const stage=page.getByRole('dialog',{name:/^Nhập kết quả /});
    await stage.getByLabel('Kết quả JSON',{exact:true}).fill(JSON.stringify(answer));
    await click('Kiểm tra và lưu',stage);
    await stage.waitFor({state:'hidden'});
  }
  await mission.getByText('Sẵn sàng thực nghiệm',{exact:true}).waitFor();
  await click('Đóng',mission);
  await page.reload();
  await click('Bước 2 — Nghiên cứu AI');
  await page.getByRole('heading',{name:'Phòng nghiên cứu V-ACT',exact:true}).waitFor();
  const center=page.locator('[data-phase2-body]');
  await center.locator('[data-summary] dt').filter({hasText:'Đang phản biện'}).waitFor();
  assert.deepEqual(await center.locator('[data-summary] dt').allTextContents(),
    ['Dạng bài','Phương pháp','Đang phản biện','Chờ thực nghiệm']);
  assert.equal(await center.getByRole('heading',{name:'Quy trình nghiên cứu',exact:true}).count(),0);
  await click('Nhiệm vụ nghiên cứu');
  await notice('Nghiên cứu tổng hai số');
  await notice('Sẵn sàng thực nghiệm');
  console.log('PASS: phase 2 browser selects real phase 1 source, previews, imports 3 stages and reloads');
  await click('Bước 2 — Nghiên cứu AI');
  await click('Kho phương pháp giải');
  await notice('Phương pháp rút gọn Q3');
  await click('Bước 3 — Phòng thực nghiệm');
  await page.getByRole('heading',{name:'Phòng thực nghiệm V-ACT',exact:true}).waitFor();
  await page.getByText('Chưa có báo cáo thực nghiệm.',{exact:true}).waitFor();
  assert.equal(await page.getByRole('heading',{name:'Quy trình thực nghiệm',exact:true}).count(),0);
  assert.deepEqual(await page.locator('[data-lab-metrics] dd').allTextContents(),['—','—','—','—']);
  await click('Hàng đợi Bước 2');
  await click('Tạo từ đề nghị');
  const experiment=page.getByRole('dialog',{name:'Tạo thực nghiệm',exact:true});
  await experiment.getByText('Thử ca bằng 0',{exact:true}).waitFor();
  await experiment.getByLabel('Công thức cần kiểm tra').fill('x*x/x');
  await experiment.getByLabel('Biểu thức gốc hoặc đối chứng độc lập').fill('x');
  await experiment.getByRole('checkbox',{name:'special',exact:true}).check();
  await click('Lưu nháp',experiment);
  const job=page.getByRole('dialog',{name:'Phương pháp rút gọn Q3 · v1'});
  await click('Xếp lịch',job);
  const savedPackage=page.waitForEvent('download');
  await click('Tải gói JSON',job);
  const downloaded=await savedPackage;
  const tmp=await mkdtemp(resolve(tmpdir(),'ghn-phase3-'));
  try {
    const report=resolve(tmp,'bao-cao.json');
    execFileSync(process.env.RESEARCH_PYTHON||'python3',['-m','research_engine','run',await downloaded.path(),
      '--output',report],{cwd:root,timeout:40000});
    await click('Xem tiến độ từ checkpoint',job);
    const progress=page.getByRole('dialog',{name:'Tiến độ Python cục bộ'});
    await progress.getByLabel('Checkpoint cục bộ').setInputFiles(resolve(tmp,'bao-cao.checkpoint.json'));
    await progress.getByText('10 / 10',{exact:true}).waitFor();
    await click('Đóng',progress);
    await click('Nhập báo cáo',job);
    const reportForm=page.getByRole('dialog',{name:'Nhập báo cáo Python'});
    await reportForm.getByLabel('Tệp báo cáo JSON').setInputFiles(report);
    await click('Kiểm tra và lưu',reportForm);
    await job.getByText('Phản ví dụ 1', {exact:false}).waitFor();
    await click('Mở phản hồi Bước 2',job);
    const queued=page.locator('[data-lab-body] li').filter({hasText:'WAITING'});
    await queued.waitFor();
    await click('Tổng quan');
    const overview=page.locator('[data-lab-summary]');
    await overview.getByText('Chưa đạt tiêu chuẩn kiểm chứng',{exact:true}).waitFor();
    const result=JSON.parse(JSON.parse(await readFile(report,'utf8')).payload);
    assert.equal(await overview.locator('[data-lab-metrics] dd').first().textContent(),String(result.counts.evaluated));
    assert.equal(await overview.getByRole('progressbar').getAttribute('value'),String(result.counts.unique));
    const sampleRows=overview.locator('.research-sample-rows');
    assert.equal(await sampleRows.locator('li').count(),3);
    assert.match(await sampleRows.locator('li').last().innerText(),/Kiểm tra miền xác định.*1 lỗi/s);
    await click('Mở báo cáo',overview);
    await job.waitFor();
    await click('Đóng',job);
    await click('Nghiên cứu lại');
    const feedback=page.locator('[data-lab-body] li').filter({hasText:'WAITING'});
    await click('Mở',feedback);
    await click('Mở kho phương pháp Bước 2');
    await page.getByRole('heading',{name:'Kho phương pháp giải',exact:true}).waitFor();
  } finally {await rm(tmp,{recursive:true,force:true});}
  console.log('PASS: phase 3 browser exports real package, runs Python, imports a counterexample and requests revision');
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    const methods=await getDocs(collection(db,'research','phase2','methods'));
    const source=methods.docs.find(row=>row.data().title==='Phương pháp rút gọn Q3');
    assert.ok(source);
    const method={...source.data(),id:source.id}, jobId='research-ui-positive';
    const spec={...settings,candidateExpression:'x+x',referenceExpression:'2*x',testStrategies:['boundary','special','random']};
    const bundle=await createPackage(jobId,method,spec);
    const {methodContentHash}=JSON.parse(bundle.payload);
    const resultJob={id:jobId,methodId:method.id,methodVersion:method.version,methodContentHash,packageChecksum:bundle.sha256,
      referenceSolverVersion:'1',package:bundle,sampleCount:10,minEvaluated:10,minPassRate:1,variables:spec.variables,
      testStrategies:spec.testStrategies,randomSeed:12,status:'COMPLETED',outcome:'PASSED'};
    const result=await envelope(REPORT,reportFor(resultJob,{coverage:{boundary:4,special:1,random:5}}));
    const shared={jobId,methodId:method.id,methodVersion:method.version,source:'LOCAL',assurance:'UNVERIFIED'};
    await Promise.all([
      setDoc(doc(db,'research','phase3','jobs',jobId),{...resultJob,reportChecksum:result.sha256}),
      setDoc(doc(db,'research','phase3','reports',jobId),{...shared,methodContentHash,packageChecksum:bundle.sha256,
        payload:result.payload,checksum:result.sha256,outcome:'PASSED'}),
      setDoc(doc(db,'research','phase3','reviews',jobId),{...shared,status:'WAITING',reportChecksum:result.sha256}),
    ]);
  });
  await click('Bước 3 — Phòng thực nghiệm');
  await click('Chờ kiểm định Bước 4');
  await click('Mở',page.locator('[data-lab-body] li').filter({hasText:'WAITING'}));
  await click('Mở hồ sơ kiểm định');
  await page.getByRole('heading',{name:'Trung tâm kiểm định V-ACT',exact:true}).waitFor();
  await click('Tiếp nhận hồ sơ');
  const validation=activeDialogs().last();
  await validation.getByText('Báo cáo thực nghiệm và vấn đề còn tồn tại',{exact:true}).waitFor();
  assert.equal(await validation.getByRole('button',{name:'Phê duyệt',exact:true}).count(),0);
  await validation.locator('summary').filter({hasText:/^Phản biện độc lập$/}).click();
  const packetDownload=page.waitForEvent('download');
  await click('Xuất hồ sơ Claude',validation);
  const packetBody=JSON.parse(await readFile(await (await packetDownload).path(),'utf8'));
  assert.match(packetBody.prompt,/phản biện/i);
  assert.equal(packetBody.experiments[0].assurance,'UNVERIFIED');
  await click('Đóng',validation);
  await click('Tổng quan',page.locator('.research-validation'));
  await page.locator('.research-validation progress').first().waitFor();
  assert.equal(await page.locator('.research-validation progress').count(),6);
  assert.equal(await page.getByRole('heading',{name:'Quy trình kiểm định',exact:true}).count(),0);
  console.log('PASS: phase 3 opens the real Worker review queue, phase 4 validates its report and exports a manual review packet');
  await click('Bước 1 — Kho dữ liệu đề thi');
  await page.setViewportSize({width:320,height:740});
  await notice('Đề nghiên cứu giao diện');
  const firstStep=page.getByRole('button',{name:'Bước 1 — Kho dữ liệu đề thi',exact:true});
  assert.equal(await firstStep.getAttribute('aria-current'),'step');
  await page.getByRole('button',{name:'Bước 2 — Nghiên cứu AI',exact:true}).focus();
  await page.keyboard.press('Shift+Tab');
  assert.ok(await firstStep.evaluate(button=>button===document.activeElement && getComputedStyle(button).outlineStyle==='solid'));
  const bankPrimary=page.getByRole('button',{name:'Tạo bộ đề',exact:true});
  assert.ok((await bankPrimary.boundingBox()).height>=44);
  await page.evaluate(()=>document.documentElement.dataset.theme='dark');
  const shell=page.locator('.research-shell');
  assert.equal(await shell.evaluate(node=>getComputedStyle(node).getPropertyValue('--research-surface').trim()),'#192b35');
  assert.ok(await page.evaluate(()=> document.documentElement.scrollWidth<=innerWidth));
  await click('Bước 2 — Nghiên cứu AI');
  await page.getByRole('heading',{name:'Phòng nghiên cứu V-ACT',exact:true}).waitFor();
  assert.ok(await page.evaluate(()=> document.documentElement.scrollWidth<=innerWidth));
  await click('Bước 3 — Phòng thực nghiệm');
  await page.locator('[data-lab-metrics]').waitFor();
  const labPicker=page.getByRole('combobox',{name:'Mục thực nghiệm',exact:true});
  await labPicker.selectOption('jobs');
  await page.locator('[data-lab-metrics]').waitFor({state:'hidden'});
  await labPicker.selectOption('summary');
  await page.locator('[data-lab-metrics]').waitFor();
  assert.ok(await page.evaluate(()=> document.documentElement.scrollWidth<=innerWidth));
  await click('Bước 4 — Trung tâm kiểm định');
  await page.locator('.research-validation progress').first().waitFor();
  const validationPicker=page.getByRole('combobox',{name:'Mục kiểm định',exact:true});
  await validationPicker.selectOption('queue');
  await page.getByRole('heading',{name:'Phương pháp chờ xét duyệt',exact:true}).waitFor();
  await validationPicker.selectOption('summary');
  await page.locator('.research-validation progress').first().waitFor();
  assert.ok(await page.evaluate(()=> document.documentElement.scrollWidth<=innerWidth));
  for (const width of [375,768,1024]) {
    await page.setViewportSize({width,height:850});
    assert.ok(await page.evaluate(()=> document.documentElement.scrollWidth<=innerWidth),'Validation overflows at '+width);
  }
  await click('Bước 1 — Kho dữ liệu đề thi');
  await page.setViewportSize({width:1280,height:900});
  await page.evaluate(()=>document.documentElement.dataset.theme='light');
  const ownerPage=await open('owner');
  await ownerPage.goto(address+'/#/admin?tab=vact-ai');
  await ownerPage.getByRole('heading',{name:'API AI',exact:true}).waitFor();
  assert.equal(await ownerPage.getByRole('link',{name:'AI nhận dạng chữ',exact:true}).count(),0);
  const keyForm=ownerPage.locator('[data-ai-key]');
  for (const [provider,key] of [['openai',bankKey],['claude',claudeKey],['teamsoclo',teamKey]]) {
    await keyForm.getByRole('combobox',{name:'Nhà cung cấp',exact:true}).selectOption(provider);
    await keyForm.getByLabel('Khóa API',{exact:true}).fill(key);
    const save=ownerPage.waitForResponse(resp=>resp.url().endsWith('/api/vact/ai-settings') && resp.request().method()==='POST');
    await click('Lưu khóa',keyForm);
    const result=await save;
    assert.equal(result.status(),200);
    assert.ok(!(await result.text()).includes(key));
  }
  const activeForm=ownerPage.locator('[data-ai-active]');
  await activeForm.getByLabel('AI đang dùng').selectOption('openai');
  await click('Áp dụng',activeForm);
  await ownerPage.getByText('Đã áp dụng ChatGPT / OpenAI.',{exact:true}).waitFor();
  const routesForm=ownerPage.locator('[data-ai-routes]');
  await routesForm.getByLabel('Quét PDF · Bước 1',{exact:true}).selectOption('teamsoclo');
  await routesForm.getByLabel('Nghiên cứu, giải và phản biện · Bước 2',{exact:true}).selectOption('teamsoclo');
  await routesForm.getByLabel('AI Tutor có kết nối · Bước 5',{exact:true}).selectOption('claude');
  await routesForm.getByLabel('Giá đầu vào (USD / triệu token)',{exact:true}).fill('2');
  await routesForm.getByLabel('Giá đầu ra (USD / triệu token)',{exact:true}).fill('6');
  await click('Lưu cấu hình Nghiên Cứu',routesForm);
  await ownerPage.getByText('Đã lưu cấu hình Nghiên Cứu.',{exact:true}).waitFor();
  await click('Kiểm tra kết nối đã lưu',routesForm);
  await routesForm.getByText(/Tìm đề web · Bước 1 · ChatGPT \/ OpenAI · Worker gặp lỗi kết nối HTTPS/).waitFor();
  await routesForm.getByText(/Quét PDF · Bước 1 · TeamSoclo \/ GPT · Đọc được danh sách model \(HTTP 200\)/).waitFor();
  const staleConsent=await worker.fetch(new Request('https://worker/api/research/bank-ai/scan',{
    method:'POST',headers:{Authorization:'Bearer research-ui-admin','Content-Type':'application/json'},
    body:JSON.stringify({authorized:true,provider:'openai',pages:[{number:1,jpeg:'/9j/AA=='}],through:1}),
  }),workerEnv);
  assert.equal(staleConsent.status,409);
  assert.equal((await staleConsent.json()).error,'bank-ai-provider-changed');
  assert.equal(bankCalls.length,0);

  assert.equal(await page.getByRole('button',{name:'Cấu hình GPT',exact:true}).count(),0);

  await click('Tìm đề bằng GPT');
  const search=page.getByRole('dialog',{name:'Tìm đề bằng GPT'});
  await search.getByLabel('Kỳ thi, năm hoặc chủ đề').fill('Đề thi thử với Worker cũ');
  await click('Tìm nguồn đề',search);
  await search.getByText(/Worker 502 · bank-ai-provider · chưa có chẩn đoán v2/).waitFor();
  await search.getByLabel('Kỳ thi, năm hoặc chủ đề').fill('đề thi thử lỗi cấu hình');
  await click('Tìm nguồn đề',search);
  const google=search.getByRole('link',{name:'Tìm bằng Google',exact:true});
  await google.waitFor();
  assert.equal(new URL(await google.getAttribute('href')).searchParams.get('q'),'đề thi thử lỗi cấu hình');
  await search.getByText(/HTTP 400 · Mã req_research_2027 · Worker 502 · bank-ai-upstream-request/).waitFor();
  assert.equal(await search.getByText(/Private provider diagnostic/).count(),0);
  assert.equal(bankRecoveryCalls.length,0);
  await search.getByLabel('Kỳ thi, năm hoặc chủ đề').fill('đề thi thử 2027');
  await click('Tìm nguồn đề',search);
  const foundLink=search.getByRole('link',{name:'Mở nguồn'});
  await foundLink.waitFor();
  assert.equal(await foundLink.count(),1);
  assert.equal(await foundLink.getAttribute('href'),'https://exam.example/de-vact.pdf');
  assert.equal(bankCalls[0].tools[0].type,'web_search');
  assert.equal(bankRecoveryCalls.length,1);
  await click('Tạo bộ đề từ nguồn này',search);
  const found=page.getByRole('dialog',{name:'Tạo bộ đề'});
  assert.equal(await found.getByLabel('Đường dẫn nguồn').inputValue(),'https://exam.example/de-vact.pdf');
  await click('Đóng',found);

  await click('Tìm đề bằng GPT');
  await search.getByText(/Tìm nguồn công khai qua ChatGPT \/ OpenAI/).waitFor();
  await routesForm.getByLabel('Tìm đề web · Bước 1',{exact:true}).selectOption('teamsoclo');
  await click('Lưu cấu hình Nghiên Cứu',routesForm);
  await ownerPage.getByText('Đã lưu cấu hình Nghiên Cứu.',{exact:true}).waitFor();
  assert.equal(await activeForm.getByLabel('AI đang dùng').inputValue(),'openai');
  await search.getByLabel('Kỳ thi, năm hoặc chủ đề').fill('đề thi thử TeamSoclo');
  await click('Tìm nguồn đề',search);
  await search.getByText(/Worker 409 · bank-ai-search-provider-changed/).waitFor();
  assert.equal(bankCalls.length,1);
  await click('Đóng',search);

  await click('Tìm đề bằng GPT');
  await search.getByText(/Tìm nguồn công khai qua TeamSoclo \/ GPT/).waitFor();
  await search.getByLabel('Kỳ thi, năm hoặc chủ đề').fill('đề thi thử lỗi HTTPS');
  await click('Tìm nguồn đề',search);
  await search.getByText(/TeamSoclo \/ GPT · responses · lỗi HTTPS · Worker 502 · bank-ai-connect/).waitFor();
  await search.getByLabel('Kỳ thi, năm hoặc chủ đề').fill('đề thi thử TeamSoclo');
  await click('Tìm nguồn đề',search);
  await foundLink.waitFor();
  assert.equal(await foundLink.getAttribute('href'),'https://exam.example/team-vact.pdf');
  assert.equal(bankCalls[1].team,true);
  assert.equal(bankRecoveryCalls.length,1);
  await click('Đóng',search);

  const allExams=page.getByRole('button',{name:'Xem mọi bộ đề',exact:true});
  if(await allExams.count())await allExams.click();
  await click('Quét PDF / Word bằng GPT');
  const gpt=page.getByRole('dialog',{name:'Quét PDF / Word bằng GPT',exact:true});
  await gpt.locator('input[type=file]').setInputFiles({name:'de-gpt.pdf',mimeType:'application/pdf',buffer:pdfFixture(4,6*1024*1024)});
  await gpt.getByRole('checkbox',{name:/TeamSoclo/}).check();
  await click('Quét các trang đã chọn',gpt);
  await gpt.getByText('3 câu để duyệt',{exact:true}).waitFor();
  assert.equal(await gpt.getByRole('checkbox',{name:/Câu 10/}).count(),1);
  assert.equal(await gpt.getByRole('checkbox',{name:/Câu 9/}).isChecked(),false);
  const scans=bankCalls.filter(call=>!call.tools);
  assert.equal(scans.length,2);
  assert.ok(scans.every(call=>call.team));
  assert.match(scans[0].input[0].content[2].image_url,/^data:image\/jpeg;base64,/);
  assert.equal(scans[1].input[0].content[1].text,'Trang PDF 3');
  await env.withSecurityRulesDisabled(async ctx=>{
    const before=await getDocs(collection(ctx.firestore(),'research','phase1','questions'));
    assert.ok(!before.docs.some(row=>row.data().question_number==='8'));
  });
  await click('Nhập các câu đã chọn',gpt);
  await notice('Đã nhập 2 câu từ PDF.');
  await notice('Câu 8 · GPT chép câu hỏi từ trang một');
  await page.reload();
  await notice('de-gpt');
  await click('Mở bộ đề',page.locator('[data-exams] li').filter({hasText:'de-gpt'}));
  await notice('Câu 8 · GPT chép câu hỏi từ trang một');
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    const questions=await getDocs(collection(db,'research','phase1','questions'));
    const question=questions.docs.find(row=>row.data().question_number==='8').data();
    assert.equal(question.verification_status,'reference');
    assert.equal(question.scan_review,'pending');
    assert.equal(question.question_latex,'\\frac{2}{3}+3');
    const shared=await getDoc(doc(db,'research','phase1','question_groups',question.question_group_id));
    assert.equal(shared.data().question_latex,'u_n=u_1+(n-1)d');
    assert.equal(shared.data().attachments.length,2);
    assert.equal(question.source_page,'1');
    assert.match(question.answer_source,/TeamSoclo/);
    assert.ok(question.attachments.length > 1);
    assert.ok(!questions.docs.some(row=>row.data().question_number==='9'));
    const exams=await getDocs(collection(db,'research','phase1','exam_sets'));
    assert.deepEqual(exams.docs.find(row=>row.id===question.exam_id).data().attachments,[question.attachments.at(-1)]);
    const photo=await getDoc(doc(db,'research','phase1','attachments',question.attachments[0]));
    assert.match(photo.data().mime,/^image\/(?:jpeg|png)$/);
    assert.match(photo.data().name,/Vùng chọn trang 1/);
  });
  await click('Quét PDF / Word bằng GPT');
  const word=page.getByRole('dialog',{name:'Quét PDF / Word bằng GPT',exact:true});
  const fileInput=word.locator('input[type=file]');
  assert.match(await fileInput.getAttribute('accept'),/\.pdf,\.docx/);
  await fileInput.setInputFiles({
    name:'de-word.docx',mimeType:'application/octet-stream',
    buffer:await readFile(new URL('./fixtures/vact/hai-trang.docx',import.meta.url)),
  });
  await word.getByRole('checkbox',{name:/TeamSoclo/}).check();
  await click('Quét các trang đã chọn',word);
  await word.getByText(/câu để duyệt/).waitFor();
  await word.getByRole('link',{name:/Mở tệp gốc/}).waitFor();
  await click('Đóng',word);
  interruptScan = true;
  await click('Quét PDF / Word bằng GPT');
  const longScan=page.getByRole('dialog',{name:'Quét PDF / Word bằng GPT',exact:true});
  await longScan.locator('input[type=file]').setInputFiles({name:'de-dai.pdf',mimeType:'application/pdf',buffer:pdfFixture(31)});
  await longScan.getByRole('checkbox',{name:/TeamSoclo/}).check();
  const beforeLongScan = bankCalls.length;
  await click('Quét các trang đã chọn',longScan);
  await longScan.getByText('2 câu để duyệt',{exact:true}).waitFor();
  assert.deepEqual(bankCalls.slice(beforeLongScan).map(call=>call.input[0].content
    .filter(item=>item.text?.startsWith('Trang PDF ')).map(item=>item.text)),
  [['Trang PDF 1','Trang PDF 2','Trang PDF 3'],['Trang PDF 1','Trang PDF 2'],['Trang PDF 1'],['Trang PDF 2'],['Trang PDF 3']]);
  await longScan.getByText(/Quét tiếp từ trang 3/).waitFor();
  await click('Đóng',longScan);
  interruptScan = false;
  failEveryScan = true;
  await click('Quét PDF / Word bằng GPT');
  const textScan=page.getByRole('dialog',{name:'Quét PDF / Word bằng GPT',exact:true});
  await textScan.locator('input[type=file]').setInputFiles({name:'de-co-bia.pdf',mimeType:'application/pdf',
    buffer:pdfFixture(6,0,[
      'BT /F1 18 Tf 40 270 Td (Trang bia) Tj ET',
      'BT /F1 18 Tf 24 TL 40 270 Td (Phan 2. Toan hoc) Tj T* (Cau 42. Tinh 5 + 7) Tj T* (A. 10 B. 11 C. 12 D. 13) Tj ET',
      '30 50 m 240 50 l 120 210 l h S BT /F1 18 Tf 40 270 Td (Hinh minh hoa cua cau tren) Tj ET',
      'BT /F1 18 Tf 24 TL 40 270 Td (Tieng Viet) Tj T* (Cau 1. Chon tu dung) Tj ET',
      'BT /F1 18 Tf 24 TL 40 270 Td (Tieng Anh) Tj T* (Question 31. Choose the answer) Tj ET',
      'BT /F1 18 Tf 24 TL 40 270 Td (Tu duy khoa hoc) Tj T* (Cau 91. Doc so lieu) Tj ET',
    ])});
  await textScan.getByRole('checkbox',{name:/TeamSoclo/}).check();
  await click('Quét các trang đã chọn',textScan);
  await textScan.getByText(/Đã tạo bản nháp từ lớp chữ PDF/).waitFor();
  const draft = textScan.getByRole('checkbox',{name:/Câu 42 · Trang 2/});
  const selectAll = textScan.getByRole('checkbox',{name:'Chọn tất cả',exact:true});
  assert.equal(await draft.isChecked(),false);
  await selectAll.check();
  assert.equal(await textScan.locator('[data-scan-pick]:checked').count(),4);
  await selectAll.uncheck();
  const filter = textScan.getByLabel('Lọc theo phần thi');
  const science = await filter.getByRole('option',{name:'Tư duy khoa học (1)',exact:true}).getAttribute('value');
  await filter.selectOption(science);
  const visible = textScan.locator('[data-scan-row]:visible');
  assert.equal(await visible.count(),1);
  await visible.getByText(/Kết quả đọc hình trên trang sau/).waitFor();
  await textScan.getByRole('checkbox',{name:'Chọn tất cả câu đang hiện',exact:true}).check();
  assert.equal(await textScan.locator('[data-scan-pick]:checked').count(),1);
  const math = await filter.getByRole('option',{name:'Toán học (1)',exact:true}).getAttribute('value');
  await filter.selectOption(math);
  assert.equal(await visible.count(),1);
  assert.equal(await draft.isVisible(),true);
  assert.equal(await textScan.getByRole('combobox').count(),1);
  await draft.check();
  await filter.selectOption(science);
  await textScan.getByRole('checkbox',{name:'Chọn tất cả câu đang hiện',exact:true}).uncheck();
  await filter.selectOption('all');
  assert.equal(await visible.count(),4);
  assert.equal(await textScan.locator('[data-scan-pick]:checked').count(),1);
  assert.equal(await selectAll.evaluate(input=>input.indeterminate),true);
  const photoRow = textScan.locator('[data-scan-row]').filter({has:page.getByRole('checkbox',{name:/Câu 42 · Trang 2/})});
  await photoRow.getByText('Xem ảnh đề gốc',{exact:true}).click();
  const continuation = photoRow.getByRole('img',{name:'Trang đề gốc 3.jpg',exact:true});
  await continuation.waitFor();
  await page.waitForFunction(()=>document.querySelector('dialog[open] img[alt="Trang đề gốc 3.jpg"]')?.naturalWidth>1000);
  await click('Nhập các câu đã chọn',textScan);
  await notice('Đã nhập 1 câu từ PDF.');
  const question42 = page.locator('.research-question-list li').filter({hasText:'Câu 42 · Tinh 5 + 7'});
  await click('Xem câu',question42);
  const savedQuestion = page.getByRole('dialog',{name:'Câu hỏi 42',exact:true});
  await savedQuestion.getByRole('img',{name:'Trang đề gốc 3.jpg',exact:true}).waitFor();
  await savedQuestion.getByText(/Bản dựng đang chờ đối chiếu/).waitFor();
  await click('Đóng',savedQuestion);
  await click('Sửa',question42);
  const edit42 = page.locator('dialog[open]').last();
  await edit42.getByLabel('Công thức LaTeX').fill('5+7');
  await edit42.getByRole('checkbox',{name:'Đã đối chiếu công thức, hình và dữ kiện với đề gốc'}).check();
  await click('Lưu câu hỏi',edit42);
  await notice('Đã lưu câu hỏi.');
  await click('Xem câu',question42);
  await savedQuestion.getByRole('button',{name:'Giải bằng AI Tutor'}).waitFor();
  await click('Đóng',savedQuestion);
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    const saved=(await getDocs(collection(db,'research','phase1','questions'))).docs.find(row=>row.data().question_number==='42').data();
    assert.equal(saved.subject,'Toán học');
    assert.equal(saved.attachments.length,3);
    assert.equal(saved.options.C,'12');
    assert.equal(saved.scan_review,'approved');
  });
  failEveryScan = false;
  structuredScan = true;
  await click('Quét PDF / Word bằng GPT');
  const modern = page.getByRole('dialog',{name:'Quét PDF / Word bằng GPT',exact:true});
  await modern.locator('input[type=file]').setInputFiles({name:'de-vision.pdf',mimeType:'application/pdf',
    buffer:pdfFixture(1,0,['35 27 m 90 27 l 65 74 l h S BT /F1 15 Tf 25 270 Td (Cau 75. Tinh dao ham) Tj ET'])});
  await modern.getByRole('checkbox',{name:/TeamSoclo/}).check();
  assert.equal(await modern.getByRole('checkbox',{name:/AI tự động giải đề và điền đáp án/}).isChecked(),false);
  await click('Quét các trang đã chọn',modern);
  const modernPick = modern.getByRole('checkbox',{name:/Câu 75 · Trang 1/});
  await modernPick.waitFor();
  await modernPick.check();
  await click('Nhập các câu đã chọn',modern);
  await notice('Đã nhập 1 câu từ PDF.');
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    const saved=(await getDocs(collection(db,'research','phase1','questions'))).docs.find(row=>row.data().question_number==='75').data();
    assert.equal(saved.extraction_version,3);
    assert.equal(saved.extraction_status,'extracted');
    assert.equal(saved.scan_review,'pending');
    assert.deepEqual(saved.extraction_verification,{status:'verified',provider:'claude',method:'independent'});
    assert.equal(saved.correct_answer,null);
    assert.equal(saved.content_blocks[1].latex,'\\frac{x^{2}}{\\sqrt{x}}');
    assert.equal(saved.source_bbox[0].asset_id,saved.source_image);
    assert.ok(saved.attachments.includes(saved.content_blocks[2].asset_id));
    assert.ok(saved.attachments.includes(saved.source_image));
  });
  assert.equal(solveCalls.length,0,'Import defaults to extraction only');
  assert.equal(visionChecks.length,1);
  await click('Quét PDF / Word bằng GPT');
  const solveScan = page.getByRole('dialog',{name:'Quét PDF / Word bằng GPT',exact:true});
  await solveScan.locator('input[type=file]').setInputFiles({name:'de-vision-giai.pdf',mimeType:'application/pdf',
    buffer:pdfFixture(1,0,['25 27 m 88 27 l 67 77 l h S BT /F1 15 Tf 25 285 Td (Cau 75. Tinh dao ham de giai) Tj ET'])});
  await solveScan.getByRole('checkbox',{name:/TeamSoclo.*trích xuất|Tôi có quyền dùng tài liệu/}).check();
  await solveScan.getByRole('checkbox',{name:/AI tự động giải đề và điền đáp án/}).check();
  await solveScan.getByRole('checkbox',{name:/Kiểm chứng đáp án bằng lượt AI riêng/}).check();
  await solveScan.getByRole('checkbox',{name:/Đồng ý dùng API AI/}).check();
  await click('Quét các trang đã chọn',solveScan);
  await solveScan.getByRole('checkbox',{name:/Câu 75 · Trang 1/}).check();
  await solveScan.getByRole('checkbox',{name:/Tôi đã đối chiếu.*đề gốc/}).check();
  await click('Nhập các câu đã chọn',solveScan);
  await page.waitForFunction(()=>document.querySelector('[data-solver-count]')?.textContent.includes('Đã kiểm chứng bằng AI 1'));
  assert.equal(solveCalls.length,1);
  assert.equal(solveCalls[0].options.verify,true);
  await click('Đóng',page.locator('dialog[open]').last());

  await env.withSecurityRulesDisabled(ctx=>setDoc(doc(ctx.firestore(),'research','phase1','gptUsage',studyDate(Date.now())),{count:0}));
  officialKeyScan = true;
  await click('Quét PDF / Word bằng GPT');
  const answerScan = page.getByRole('dialog',{name:'Quét PDF / Word bằng GPT',exact:true});
  await answerScan.locator('input[type=file]').setInputFiles({name:'de-kem-dap-an.pdf',mimeType:'application/pdf',
    buffer:pdfFixture(4,0,['BT /F1 15 Tf 25 270 Td (Cau 76. Tinh dao ham) Tj ET','','','BT /F1 15 Tf 25 270 Td (DAP AN: 76 - 12) Tj ET'])});
  await answerScan.getByRole('checkbox',{name:/TeamSoclo/}).check();
  await click('Quét các trang đã chọn',answerScan);
  await answerScan.getByRole('checkbox',{name:/Câu 76 · Trang 1/}).check();
  assert.ok(answerKeyScans.some(scan=>scan.answerKey?.some(entry=>entry.answer==='12')),JSON.stringify(answerKeyScans));
  await click('Nhập các câu đã chọn',answerScan);
  await notice('Đã nhập 1 câu từ PDF.');
  await env.withSecurityRulesDisabled(async ctx=>{
    const all = await getDocs(collection(ctx.firestore(),'research','phase1','questions'));
    const saved = all.docs.find(row=>row.data().question_number==='76').data();
    assert.equal(saved.official_answer,'12');
    assert.equal(saved.correct_answer,'12');
    assert.match(saved.answer_source,/trang 4/);
  });
  assert.equal(solveCalls.length,1,'Importing an official answer never runs the Solver by default');
  officialKeyScan = false;
  await click('Mở bộ đề',page.locator('[data-exams] li').filter({hasText:'de-gpt'}));
  await page.locator('[data-exam-details]').getByRole('heading',{name:'de-gpt',exact:true}).waitFor();
  const questionsPane = page.locator('[data-questions]');
  await questionsPane.getByText(/Câu 8 ·/).waitFor();
  await bulk.getByRole('checkbox',{name:'Chọn tất cả',exact:true}).click();
  await bulk.getByText('Đã chọn 6 câu.',{exact:true}).waitFor();
  await questionsPane.getByRole('checkbox',{name:/Câu 8 ·/}).uncheck();
  await click('Xóa các câu đã chọn',bulk);
  const deletePicked = page.locator('dialog[open]').last();
  await deletePicked.getByText(/de-gpt/).waitFor();
  await click('Xác nhận',deletePicked);
  await page.locator('[data-exam-count]').getByText('1 câu hỏi',{exact:true}).waitFor();
  await questionsPane.getByText(/Câu 8 ·/).waitFor();
  assert.equal(await questionsPane.getByText(/Câu 10 ·/).count(),0);
  await click('Thùng rác câu hỏi');
  await questionsPane.getByRole('checkbox',{name:/Câu 10 ·/}).check();
  await click('Khôi phục các câu đã chọn',bulk);
  await click('Xác nhận',page.locator('dialog[open]').last());
  await page.locator('[data-exam-count]').getByText('2 câu hỏi',{exact:true}).waitFor();
  await click('Thùng rác câu hỏi');
  await click('Xóa tất cả câu hỏi',bulk);
  await click('Xác nhận',page.locator('dialog[open]').last());
  await page.locator('[data-exam-count]').getByText('0 câu hỏi',{exact:true}).waitFor();
  await env.withSecurityRulesDisabled(async ctx=>{
    const db=ctx.firestore();
    const all=(await getDocs(collection(db,'research','phase1','questions'))).docs.map(row=>row.data());
    const exams = await getDocs(collection(db,'research','phase1','exam_sets'));
    const unrelated = exams.docs.find(row=>row.data().title==='Đề nghiên cứu giao diện');
    assert.ok(all.some(row=>row.exam_id===unrelated.id && !row.deleted_at));
    assert.ok(all.some(row=>row.question_number==='8' && row.deleted_at));
  });
  structuredScan = false;
  const blocked=await worker.fetch(new Request('https://worker/api/research/bank-ai',{headers:{
    Authorization:'Bearer research-ui-member',
  }}),workerEnv);
  assert.equal(blocked.status,403);
  console.log('PASS: independent research routes switch web search and scan PDF with the keys saved in API AI');

  await click('Bước 2 — Nghiên cứu AI');
  await click('Nhiệm vụ nghiên cứu');
  await click('Tạo nhiệm vụ');
  const apiTask=page.getByRole('dialog',{name:'Tạo nhiệm vụ nghiên cứu'});
  await apiTask.getByLabel('Tên nhiệm vụ').fill('Ca TeamSoclo từ API AI');
  await apiTask.getByLabel('Mã câu từ một hoặc nhiều bộ đề').fill(sourceId);
  await apiTask.getByLabel('Mục tiêu').fill('Xác nhận kết nối qua kho khóa chung');
  await apiTask.getByLabel('Cách chạy').selectOption('claude');
  await apiTask.getByLabel('Tổng ngân sách USD').fill('0.5');
  await click('Xem trước dữ liệu',apiTask);
  await apiTask.locator('[data-preview]').getByText(/Ước tính riêng vai trò đầu/).waitFor();
  assert.equal(await apiTask.getByLabel('Mô hình từ API AI').inputValue(),'teamsoclo/gpt-5.6-luna');
  await click('Tạo nhiệm vụ',apiTask);
  await click('Mở',page.locator('[data-phase2-rows] li').filter({hasText:'Ca TeamSoclo từ API AI'}));
  const apiMission=page.getByRole('dialog',{name:'Ca TeamSoclo từ API AI'});
  await click('Đưa vào hàng đợi',apiMission);
  await click('Bắt đầu nghiên cứu',apiMission);
  page.once('dialog',dialog=>dialog.accept());
  await click('Chạy AI nghiên cứu',apiMission);
  await apiMission.locator('summary').filter({hasText:'AI nghiên cứu'}).waitFor();
  assert.equal(phase2TeamCalls.length,1);
  assert.equal(claudeCalls.length,0);
  await click('Đóng',apiMission);
  console.log('PASS: phase 2 uses the assigned TeamSoclo key, model, and pricing from API AI');

  const bank = createStore(firestore,env.authenticatedContext(testUid('admin')).firestore(),()=>testUid('admin'));
  const largeExam = await bank.saveRecord('exam_sets',{title:'Đề kiểm tra qua hai trang'});
  const secondExam = await bank.saveRecord('exam_sets',{title:'Đề kiểm tra xóa toàn kho'});
  const largeIds = await bank.saveQuestions(Array.from({length:26},(_,index)=>({value:{
    exam_id:largeExam,question_number:String(index+1),question_text:'Phân trang câu '+(index+1),
  }})));
  const [secondId] = await bank.saveQuestions([{value:{exam_id:secondExam,question_text:'Câu ở bộ đề khác'}}]);
  await click('Bước 1 — Kho dữ liệu đề thi');
  await click('Mở bộ đề',page.locator('[data-exams] li').filter({hasText:'Đề kiểm tra qua hai trang'}));
  await bulk.getByText('Tổng số câu hỏi: 26',{exact:true}).waitFor();
  await bulk.getByRole('checkbox',{name:'Chọn tất cả',exact:true}).click();
  await bulk.getByText('Đã chọn 26 câu.',{exact:true}).waitFor();
  await click('Trang sau',questionsPane);
  await questionsPane.getByText('Trang 2',{exact:true}).waitFor();
  assert.equal(await questionsPane.getByRole('checkbox').count(),1);
  const lastPick = questionsPane.getByRole('checkbox');
  assert.equal(await lastPick.isChecked(),true);
  const lastId = await lastPick.getAttribute('data-pick');
  await lastPick.uncheck();
  await click('Xóa các câu đã chọn',bulk);
  const selectedDialog = activeDialogs().last();
  await selectedDialog.getByText(/Chuyển 25 câu hỏi thuộc bộ đề/).waitFor();
  await click('Xác nhận',selectedDialog);
  await bulk.getByText('Tổng số câu hỏi: 1',{exact:true}).waitFor();
  assert.equal((await bank.get('questions',lastId)).deleted_at,null);
  assert.equal((await bank.get('questions',secondId)).deleted_at,null);
  assert.equal((await bank.listExamQuestions(largeExam,true)).length,25);

  await click('Xem mọi bộ đề');
  const globalCount = await bank.countQuestionScope('');
  await bulk.getByText('Tổng số câu hỏi: ' + globalCount,{exact:true}).waitFor();
  await bulk.getByRole('checkbox',{name:'Chọn tất cả',exact:true}).click();
  await bulk.getByText('Đã chọn ' + globalCount + ' câu.',{exact:true}).waitFor();
  await click('Bỏ chọn tất cả',bulk);
  await bulk.getByText('Đã chọn 0 câu.',{exact:true}).waitFor();
  await click('Xóa tất cả câu hỏi',bulk);
  const globalDialog = activeDialogs().last();
  await globalDialog.getByText(/toàn bộ .* mọi bộ đề đang hoạt động/).waitFor();
  const consent = globalDialog.getByRole('checkbox',{name:/Xác nhận xóa câu hỏi/});
  await click('Xác nhận',globalDialog);
  assert.equal(await globalDialog.isVisible(),true);
  assert.equal((await bank.get('questions',secondId)).deleted_at,null);
  await consent.check();
  await click('Xác nhận',globalDialog);
  await bulk.getByText('Tổng số câu hỏi: 0',{exact:true}).waitFor();
  assert.equal((await bank.listExamQuestions(largeExam,true)).length,largeIds.length);
  assert.ok((await bank.get('questions',secondId)).deleted_at);
  assert.equal((await bank.get('exam_sets',secondExam)).deleted,false);
  console.log('PASS: persistent toolbar selects across pages and confirms global bulk trash with zero selection');

  await click('Mở bộ đề',page.locator('[data-exams] li').filter({hasText:'Đề kiểm tra xóa toàn kho'}));
  await click('Thùng rác câu hỏi');
  const questionBinRow = questionsPane.getByRole('listitem').filter({hasText:'Câu ở bộ đề khác'});
  await click('Xóa vĩnh viễn',questionBinRow);
  const questionPurge = page.getByRole('dialog',{name:'Xóa vĩnh viễn câu hỏi'});
  await click('Xóa vĩnh viễn câu hỏi',questionPurge);
  assert.ok(await questionPurge.isVisible());
  assert.ok((await bank.get('questions',secondId)).deleted_at);
  await questionPurge.getByRole('checkbox').check();
  await click('Xóa vĩnh viễn câu hỏi',questionPurge);
  await notice('Đã xóa vĩnh viễn 1 câu hỏi.');
  assert.equal(await bank.get('questions',secondId),null);
  assert.ok(await bank.get('exam_sets',secondExam));

  const purgePdf = await makeAsset('ban-goc.pdf','application/pdf',pdfFixture());
  const purgeExam = await bank.saveRecord('exam_sets',{title:'Đề cũ cần xóa vĩnh viễn',attachments:[purgePdf.id]},null,[purgePdf]);
  const purgeGroup = await bank.saveRecord('question_groups',{exam_id:purgeExam,title:'Nhóm cần xóa',shared_context:'Dữ kiện câu cũ'});
  const [keptUntilPurge,trashedBeforePurge] = await bank.saveQuestions(['Câu đang lưu trong đề cũ','Câu đã bỏ vào thùng rác'].map(question_text=>({
    value:{exam_id:purgeExam,question_group_id:purgeGroup,question_text,subject:'Vật lý'},
  })));
  await bank.changeQuestionTrash(purgeExam,[await bank.get('questions',trashedBeforePurge)],true);
  const groupBefore = await bank.get('question_groups',purgeGroup);
  await bank.saveRecord('question_groups',{...groupBefore,title:'Đã sửa nhóm dữ kiện'},groupBefore);
  const purgeRequest = (kind,key,version,uid=testUid('admin')) => worker.fetch(new Request('https://worker/api/research/trash/purge',{
    method:'POST',headers:{Authorization:'Bearer '+uid,'Content-Type':'application/json'},
    body:JSON.stringify({kind,id:key,version,confirmed:true}),
  }),workerEnv);
  const originalExam = await bank.get('exam_sets',purgeExam);
  assert.equal((await purgeRequest('exam',purgeExam,originalExam.version)).status,409);
  assert.equal((await purgeRequest('exam',purgeExam,originalExam.version,testUid('member'))).status,403);
  await click('Bước 2 — Nghiên cứu AI');
  await click('Bước 1 — Kho dữ liệu đề thi');
  const examList = page.locator('[data-exams]');
  const oldExamRow = examList.getByRole('listitem').filter({hasText:'Đề cũ cần xóa vĩnh viễn'});
  await click('Xóa bộ đề',oldExamRow);
  await click('Xác nhận',activeDialogs().last());
  await notice('Đã chuyển bộ đề vào thùng rác.');
  assert.ok(await bank.get('questions',keptUntilPurge));
  const beforePurge = await bank.stats();
  const trashedExam = await bank.get('exam_sets',purgeExam);
  assert.equal((await purgeRequest('exam',purgeExam,originalExam.version)).status,409);
  const beginPurge = await purgeRequest('exam',purgeExam,trashedExam.version);
  assert.equal(beginPurge.status,200);
  assert.equal((await beginPurge.json()).result.done,false);
  assert.equal((await bank.get('exam_sets',purgeExam)).purging,true);
  await assert.rejects(firestore.updateDoc(doc(env.authenticatedContext(testUid('admin')).firestore(),'research','phase1','exam_sets',purgeExam),
    {deleted:false,deleted_at:null}),{code:'permission-denied'});
  await click('Thùng rác bộ đề');
  await click('Tiếp tục xóa vĩnh viễn',oldExamRow);
  const examPurge = page.getByRole('dialog',{name:'Xóa vĩnh viễn bộ đề'});
  await examPurge.getByText(/Đề cũ cần xóa vĩnh viễn.*2 câu hỏi/).waitFor();
  await examPurge.getByRole('checkbox').check();
  await click('Xóa vĩnh viễn bộ đề',examPurge);
  await notice('Đã xóa vĩnh viễn bộ đề.');
  for (const [bucket,key] of [['exam_sets',purgeExam],['questions',keptUntilPurge],['questions',trashedBeforePurge],['question_groups',purgeGroup]]) {
    assert.equal(await bank.get(bucket,key),null);
    assert.equal((await bank.history(bucket,key)).rows.length,0);
  }
  assert.equal((await bank.stats()).questions,beforePurge.questions-1);
  assert.equal((await bank.stats()).exams,beforePurge.exams);
  assert.equal((await bank.loadAsset(purgePdf.id)).base64,purgePdf.base64);
  assert.ok(await bank.get('exam_sets',largeExam));
  console.log('PASS: exam soft-delete shortcut, confirmed question purge, and resumed exam purge with history and counter cleanup');
  const member=await open('member');
  await member.waitForURL(address+'/#/');
  assert.equal(await member.locator('.research-shell').count(),0);
  await member.goto(address+'/#/admin?tab=research');
  await member.waitForURL(address+'/#/');
  console.log('PASS: PDF crop, original file, LaTeX, shared assets, edit history, JSON validation and duplicates, search, export, reload, mobile and both routes');
} catch (error) {
  if (page) console.error(await page.locator('main').innerText({timeout:5000}).catch(()=>''));
  throw error;
} finally { globalThis.fetch=originalFetch; await browser.close(); await new Promise(resolve=>server.close(resolve)); await env.cleanup(); }
