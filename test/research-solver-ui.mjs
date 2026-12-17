import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import test from 'node:test';
import {chromium} from 'playwright';

const browserPath = [process.env.CHROMIUM_PATH,'/usr/bin/chromium',chromium.executablePath()].find(path=>path && existsSync(path));
const root = new URL('../',import.meta.url);
const harness = [
  '<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/css/research.css"><main></main>',
  '<script type="module">',
  'import {hasBankSolverCheckpoint,openBankSolver} from "/js/research/solver-ui.js";',
  'import {editQuestion,viewQuestion} from "/js/research/editors.js";',
  'import {bankAiPdf} from "/js/research/bank-ai.js";',
  'window.versions = {}; window.reports = [];',
  'window.openSolver = (questionIds,mode) => openBankSolver(document.querySelector("main"),{',
  '  examId:"fixture-exam",title:"Bộ đề toán",questionIds,mode,getQuestion:questionId=>({',
  '    exam_id:"fixture-exam",question_number:questionId,version:versions[questionId] || 3,',
  '    ...(questionId==="pending" && {scan_review:"pending"}),',
  '  }),after:message=>reports.push(message),',
  '});',
  'window.hasCheckpoint = () => hasBankSolverCheckpoint("fixture-exam");',
  'window.openView = row => viewQuestion(document.querySelector("main"),{get:async()=>null},row);',
  'window.openEdit = row => editQuestion(document.querySelector("main"),{listGroups:async()=>[],',
  '  saveQuestions:async entries=>{window.savedQuestion=entries[0].value;}},{id:"fixture-exam"},row,()=>{});',
  'window.openImport = () => bankAiPdf(document.querySelector("main"),{saveScanAsset:async()=>{}},null,()=>{});',
  '</script>',
].join('\n');
const config = {solverConfigured:true,solverProvider:'openai',verifierConfigured:true,verifierProvider:'claude',
  dailyCallLimit:120,maxConcurrent:2};
const respond = (route,result)=>route.fulfill({json:{ok:true,result}});
const testOptions = {skip:!browserPath && 'No Chromium executable',timeout:45000};

async function openHarness(t) {
  const server = createServer(async (req,res)=>{
    const path = new URL(req.url,'http://localhost').pathname;
    if (path==='/') return res.writeHead(200,{'Content-Type':'text/html'}).end(harness);
    if (path==='/js/cloud.js') return res.writeHead(200,{'Content-Type':'text/javascript'}).end(
      'const user={uid:"solver-admin",getIdToken:async()=>"test-token"}; export const getCurrentUser=()=>user;');
    const url = new URL('.'+path,root);
    if (!url.href.startsWith(root.href)) return res.writeHead(403).end();
    try {
      const bytes = await readFile(url);
      const mime = /\.m?js$/u.test(path) ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'font/woff2';
      return res.writeHead(200,{'Content-Type':mime}).end(bytes);
    } catch { return res.writeHead(404).end(); }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const browser = await chromium.launch({executablePath:browserPath,args:['--no-sandbox']});
  t.after(async ()=>{
    await browser.close();
    await new Promise(resolve=>server.close(resolve));
  });
  const page = await browser.newPage({viewport:{width:375,height:760}});
  const errors = [];
  page.on('pageerror',error=>errors.push(error.message));
  t.after(()=>assert.deepEqual(errors,[]));
  await page.goto('http://127.0.0.1:' + server.address().port);
  await page.waitForFunction(()=>typeof window.openSolver==='function');
  return page;
}

test('Manual solver respects consent, pauses serial work, and retries only failed questions',testOptions,async t=>{
  const page = await openHarness(t);
  const calls = [];
  let releaseFirst;
  const firstCall = new Promise(resolve=>{releaseFirst = resolve;});
  await page.route('**/api/research/solve',async route=>{
    assert.equal(route.request().headers().authorization,'Bearer test-token');
    const input = route.request().postDataJSON();
    if (input.action==='capabilities') return respond(route,config);
    if (input.action==='status') return respond(route,{status:'verifying'});
    calls.push(input);
    if (input.questionId==='good') {
      await firstCall;
      return respond(route,{status:'verified'});
    }
    if (input.questionId==='retry' && calls.filter(item=>item.questionId==='retry').length===1) {
      return respond(route,{status:'failed',error:'bank-solve-timeout'});
    }
    if (input.questionId==='official') return respond(route,{status:'unsolved',skipReason:'official-answer'});
    return respond(route,{status:'verified'});
  });
  await page.evaluate(()=>{ window.openSolver(['good','retry','pending','official']); });
  const solver = page.getByRole('dialog',{name:'AI giải câu hỏi'});
  const start = solver.getByRole('button',{name:'Bắt đầu'});
  const consent = solver.getByLabel('Đồng ý dùng API AI có thể tính phí.');
  await solver.getByText(/Dữ liệu gửi đến OpenAI/).waitFor();
  assert.ok(await start.isDisabled());
  const toggles = solver.locator('fieldset input[type=checkbox]');
  assert.deepEqual(await toggles.evaluateAll(items=>items.map(item=>item.checked)),[false,false,false,false]);
  await solver.getByLabel('Kiểm chứng đáp án bằng lượt AI riêng.').check();
  await solver.getByText(/Dữ liệu gửi đến OpenAI và Claude/).waitFor();
  await consent.check();
  await solver.getByLabel('Tạo lời giải chi tiết cho từng câu hỏi.').check();
  assert.equal(await consent.isChecked(),false);
  await consent.check();
  assert.equal(calls.length,0);
  await start.click();
  await solver.getByText(/Đang kiểm chứng · Câu good/).waitFor();
  await solver.getByRole('button',{name:'Tạm dừng'}).click();
  assert.equal(calls.length,1);
  releaseFirst();
  await solver.getByText(/Đã tạm dừng.*1\/4 câu/).waitFor();
  assert.ok(await page.evaluate(()=>window.hasCheckpoint()));
  await solver.getByRole('button',{name:'Tiếp tục'}).click();
  await solver.getByText(/Đã xử lý 4\/4 câu.*Lỗi 1 · Bỏ qua 1/).first().waitFor();
  await solver.getByText(/Câu pending · Cần đối chiếu/).waitFor();
  await solver.getByText(/Câu retry · Nhà cung cấp AI phản hồi quá lâu/).waitFor();
  await page.evaluate(()=>{ window.versions.retry = 4; });
  await solver.getByRole('button',{name:'Thử lại các câu lỗi'}).click();
  await solver.getByText(/Đã xử lý 4\/4 câu.*Đã kiểm chứng bằng AI 2.*Lỗi 0 · Bỏ qua 1/).first().waitFor();
  assert.deepEqual(calls.map(item=>item.questionId),['good','retry','official','retry']);
  assert.equal(calls[1].expectedVersion,3);
  assert.equal(calls[3].expectedVersion,4);
  assert.notEqual(calls[1].operationId,calls[3].operationId);
  assert.deepEqual(calls[0].options,{detailed:true,verify:true,classify:false,difficulty:false});
  assert.equal(calls[0].solverProvider,'openai');
  assert.equal(calls[0].verifierProvider,'claude');
  assert.ok(calls.every(input=>input.authorized && input.examId==='fixture-exam'));
  assert.equal(await page.evaluate(()=>window.hasCheckpoint()),false);
});

test('Reloaded solver replays an unresolved operation with its original version',testOptions,async t=>{
  const page = await openHarness(t);
  const calls = [];
  await page.route('**/api/research/solve',async route=>{
    const input = route.request().postDataJSON();
    if (input.action==='capabilities') return respond(route,config);
    if (input.action==='status') return respond(route,null);
    calls.push(input);
    if (calls.length===1) return route.abort('internetdisconnected');
    return respond(route,{status:'verified'});
  });
  await page.evaluate(()=>{ window.openSolver(['connection','next'],'verify'); });
  let solver = page.getByRole('dialog',{name:'Kiểm chứng lại đáp án'});
  await solver.getByLabel('Đồng ý dùng API AI có thể tính phí.').check();
  await solver.getByRole('button',{name:'Bắt đầu'}).click();
  await solver.getByRole('alert').getByText(/Mất kết nối khi xử lý câu hỏi/).waitFor();
  assert.equal(calls.length,1);
  assert.ok(await page.evaluate(()=>window.hasCheckpoint()));
  await page.reload();
  await page.waitForFunction(()=>typeof window.openSolver==='function');
  await page.evaluate(()=>{ window.versions.connection = 19; window.openSolver(); });
  solver = page.getByRole('dialog',{name:'Kiểm chứng lại đáp án'});
  const resume = solver.getByRole('button',{name:'Tiếp tục'});
  await solver.getByText(/Kiểm chứng bằng nhà cung cấp riêng Claude.*Dữ liệu gửi đến OpenAI và Claude/).waitFor();
  assert.ok(await resume.isDisabled());
  await solver.getByLabel('Đồng ý dùng API AI có thể tính phí.').check();
  await resume.click();
  await solver.getByText(/Đã xử lý 2\/2 câu.*Đã kiểm chứng bằng AI 2/).first().waitFor();
  assert.deepEqual(calls[1],calls[0]);
  assert.equal(calls[2].questionId,'next');
  assert.equal(await page.evaluate(()=>window.hasCheckpoint()),false);
});

test('A TeamSoclo-only configuration can verify a manual solution and submit a durable scan',testOptions,async t=>{
  const page = await openHarness(t);
  const model = 'gpt-fixture', verificationMode = 'teamsoclo_crosscheck';
  const team = {provider:'teamsoclo',model,verificationMode};
  const teamConfig = {solverConfigured:true,solverProvider:team.provider,solverModel:model,
    verifierConfigured:true,verifierProvider:team.provider,verifierModel:model,verificationMode,verifierOptions:[team]};
  const calls = [], created = [];
  const job = {id:'fixture-job',name:'hai-trang.docx',status:'queued',engineVersion:3};
  await page.route('**/api/research/solve',route=>{
    const input = route.request().postDataJSON();
    if (input.action==='capabilities') return respond(route,teamConfig);
    if (input.action==='status') return respond(route,null);
    calls.push(input);
    return respond(route,{status:'verified'});
  });
  await page.route('**/api/research/bank-ai',route=>respond(route,{scanProvider:team.provider,scanModel:model,
    scanConfigured:true,scanLayout:3,scanVerifierProvider:team.provider,scanVerifierProviders:[team.provider],
    scanVerifierModel:model,scanVerificationMode:verificationMode,scanJobs:true,scanEngineVersion:3}));
  await page.route('**/api/research/scan-jobs',route=>{
    const input = route.request().postDataJSON();
    if (input.action==='create') created.push(input.options);
    return respond(route,input.action==='list' ? [job] : job);
  });
  await page.evaluate(()=>{ window.openSolver(['good']); });
  const solver = page.getByRole('dialog',{name:'AI giải câu hỏi'});
  await solver.getByLabel('Kiểm chứng đáp án bằng lượt AI riêng.').check();
  const method = solver.getByLabel('Phương thức kiểm chứng');
  await method.waitFor();
  assert.equal(await method.inputValue(),verificationMode);
  await solver.getByText(/Kiểm tra chéo bằng GPT TeamSoclo.*cùng nhà cung cấp và mô hình/).waitFor();
  await solver.getByLabel('Đồng ý dùng API AI có thể tính phí.').check();
  await solver.getByRole('button',{name:'Bắt đầu'}).click();
  await solver.getByText(/Đã xử lý 1\/1 câu.*Đã kiểm chứng bằng AI 1/).first().waitFor();
  assert.equal(calls[0].options.verificationMode,verificationMode);
  assert.equal(calls[0].verifierProvider,team.provider);
  await solver.getByRole('button',{name:'Đóng'}).click();

  await page.evaluate(()=>{ window.openImport(); });
  const scanner = page.getByRole('dialog',{name:'Quét PDF / Word bằng GPT'});
  const sourceMethod = scanner.getByLabel('Phương thức kiểm định nguồn');
  await sourceMethod.waitFor();
  assert.equal(await sourceMethod.inputValue(),team.provider);
  await scanner.getByLabel('Tệp PDF hoặc Word', {exact:false}).setInputFiles(
    new URL('./fixtures/vact/hai-trang.docx',import.meta.url).pathname);
  await scanner.getByLabel(/Tôi có quyền dùng tài liệu.*TeamSoclo/).check();
  await scanner.getByLabel('AI tự động giải đề và điền đáp án.').check();
  await scanner.getByLabel('Kiểm chứng đáp án bằng lượt AI riêng.').check();
  await scanner.getByLabel('Đồng ý dùng API AI có thể tính phí.').check();
  await scanner.getByRole('button',{name:'Quét các trang đã chọn'}).click();
  await page.getByRole('heading',{name:job.name}).waitFor();
  assert.deepEqual(created,[{retry:true,autoResume:true,solve:true,detailed:false,verify:true,classify:false,difficulty:false,
    provider:team.provider,verifier:team.provider,solverProvider:team.provider,solverVerifierProvider:team.provider,verificationMode}]);
});

test('PDF solver options stay off initially and answer details safely render LaTeX',testOptions,async t=>{
  const page = await openHarness(t);
  let configurations = 0;
  await page.route('**/api/research/bank-ai',route=>respond(route,{scanProvider:'openai',scanConfigured:true,scanLayout:3}));
  await page.route('**/api/research/solve',route=>{
    assert.deepEqual(route.request().postDataJSON(),{action:'capabilities'});
    configurations++;
    return respond(route,config);
  });
  await page.evaluate(()=>{ window.openImport(); });
  const scanner = page.getByRole('dialog',{name:'Quét PDF / Word bằng GPT'});
  const auto = scanner.getByLabel('AI tự động giải đề và điền đáp án.');
  assert.equal(await auto.isChecked(),false);
  assert.equal(await scanner.locator('[data-import-solver]').isVisible(),false);
  assert.equal(configurations,0);
  await auto.check();
  await scanner.getByText(/Dữ liệu gửi đến OpenAI/).waitFor();
  assert.equal(configurations,1);
  assert.deepEqual(await scanner.locator('[data-import-solver] input').evaluateAll(inputs=>inputs.map(input=>input.checked)),
    [false,false,false,false,false]);
  await scanner.getByRole('button',{name:'Đóng'}).click();
  await page.evaluate(row=>window.openView(row),{
    id:'fixture-question',version:2,question_number:'7',question_text:'Đề bài',correct_answer:'A',official_answer:'A',
    ai_answer:'B',answer_source:'AI_SOLVER',solving_status:'disputed',verification_status:'reference',
    explanation:'Do đó \\(x=\\frac{1}{2}\\). <img src=x onerror="window.xss=1">',
    quick_solution:'Thay \\(x=0\\).',
  });
  const view = page.getByRole('dialog',{name:'Câu hỏi 7'});
  await view.getByRole('heading',{name:'Đáp án chính thức'}).waitFor();
  await view.getByRole('heading',{name:'Đáp án AI'}).waitFor();
  await view.getByText('Đáp án chưa thống nhất').waitFor();
  await view.locator('.katex').first().waitFor();
  assert.equal(await view.locator('.katex').count(),2);
  assert.equal(await view.getByText(/<img src=x onerror=/).count(),1);
  assert.equal(await page.evaluate(()=>window.xss),undefined);
  await view.getByRole('button',{name:'Đóng'}).click();
  await page.evaluate(row=>window.openEdit(row),{
    id:'fixture-question',version:2,question_number:'7',question_text:'Đề bài',question_type:'fill',
    correct_answer:'A',ai_answer:'A',answer_source:'AI_SOLVER',solving_status:'solved',verification_status:'reference',
  });
  const editor = page.getByRole('dialog',{name:'Sửa câu hỏi'});
  await editor.getByLabel('Đáp án',{exact:true}).fill('B');
  await editor.getByRole('button',{name:'Lưu câu hỏi'}).click();
  await editor.waitFor({state:'hidden'});
  assert.deepEqual(await page.evaluate(()=>[window.savedQuestion.correct_answer,window.savedQuestion.answer_source]),['B','MANUAL']);
});
