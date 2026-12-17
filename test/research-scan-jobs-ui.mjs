import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import test from 'node:test';
import {chromium} from 'playwright';

const browserPath = [process.env.CHROMIUM_PATH,'/usr/bin/chromium',chromium.executablePath()]
  .find(path=>path && existsSync(path));
const root = new URL('../',import.meta.url);
const harness = `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/css/research.css">
  <main></main><script type="module">
  import {openScanJobs} from '/js/research/scan-jobs.js';
  window.openJobs = initialId => openScanJobs(document.querySelector('main'), {
    initialId,
    onResult: job => { window.viewed = job.id; },
    upload: job => { window.uploaded = job.id; },
  });
  </script>`;

test('Scan job center polls checkpoints, reopens after reload, and sends explicit controls',
  {skip:!browserPath && 'No Chromium executable',timeout:30_000},async t=>{
    const server = createServer(async (request,response)=>{
      const path = new URL(request.url,'http://localhost').pathname;
      if (path === '/') return response.writeHead(200,{'Content-Type':'text/html'}).end(harness);
      if (path === '/js/cloud.js') return response.writeHead(200,{'Content-Type':'text/javascript'}).end(
        'const user={getIdToken:async()=>"fixture-token"}; export const getCurrentUser=()=>user;');
      const url = new URL('.'+path,root);
      if (!url.href.startsWith(root.href)) return response.writeHead(403).end();
      try {
        const body = await readFile(url);
        return response.writeHead(200,{'Content-Type':path.endsWith('.css') ? 'text/css' : 'text/javascript'}).end(body);
      } catch { return response.writeHead(404).end(); }
    });
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    t.after(()=>new Promise(resolve=>server.close(resolve)));
    const browser = await chromium.launch({executablePath:browserPath,args:['--no-sandbox']});
    t.after(()=>browser.close());
    const page = await browser.newPage({viewport:{width:375,height:760}});
    const errors = [];
    page.on('pageerror',error=>errors.push(error.message));
    const now = new Date().toISOString();
    const job = {
      id:'math-scan',name:'Đề toán 22 trang.pdf',status:'running',current_stage:'extract',engineVersion:2,
      total_pages:22,completed_pages:5,pending_pages:16,active_pages:0,retry_pages:1,failed_pages:1,
      extracted_questions:12,solved_questions:10,verified_questions:9,percent:23,retry_count:1,calls:10,tokens:32400,
      created_at:now,updated_at:now,last_error:'bank-ai-timeout',logs:[{at:now,page:6,stage:'extract',error:'bank-ai-timeout'}],
    };
    const upload = {id:'uploading-scan',name:'Tài liệu Word.docx',status:'uploading',total_pages:5};
    const calls = [];
    await page.route('**/api/research/scan-jobs',async route=>{
      assert.equal(route.request().headers().authorization,'Bearer fixture-token');
      const call = route.request().postDataJSON();
      calls.push(call);
      let result = call.id === upload.id ? upload : job;
      if (call.action === 'list') result = [job,upload];
      if (call.action === 'pause') Object.assign(job,{status:'paused',can_reconfigure_verification:true,pause_reason:'scan-job-paused'});
      if (call.action === 'reconfigureVerification') {
        job.can_reconfigure_verification = false;
        job.logs.unshift({at:new Date().toISOString(),event:'configuration_change'});
      }
      if (call.action === 'resume') Object.assign(job,{status:'queued',retry_requires_budget:true});
      if (call.action === 'retry') Object.assign(job,{failed_pages:0,can_retry:false,retry_requires_budget:false});
      if (call.action === 'cancel') result.status = 'canceled';
      return route.fulfill({json:{ok:true,result},headers:{
        'Content-Type':'application/json','Access-Control-Expose-Headers':'X-Research-Scan-Version',
        'X-Research-Scan-Version':String(job.engineVersion),
      }});
    });

    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.evaluate(()=>{ window.openJobs('math-scan'); });
    const center = page.getByRole('dialog',{name:'Theo dõi tác vụ AI'});
    const extractionProgress = center.getByRole('progressbar',{name:'Tiến độ trích xuất'});
    const overallProgress = center.getByRole('progressbar',{name:'Tiến độ toàn bộ tác vụ'});
    const metric = label => center.locator('dl > div').filter({has:page.getByText(label,{exact:true})}).locator('dd');
    const currentError = center.locator('[data-job-error]');
    await center.getByRole('heading',{name:job.name}).waitFor();
    assert.equal(await overallProgress.getAttribute('value'),'23');
    assert.equal(await extractionProgress.getAttribute('value'),'22');
    await center.getByText(/Worker đang chạy phiên bản 2/).waitFor();
    assert.equal(await metric('Trang chờ xử lý').textContent(),'15');
    await center.getByText('Nhật ký lỗi và xử lý').click();
    const history = center.getByText(/Trang 6.*bank-ai-timeout/);
    await history.waitFor();
    Object.assign(job,{
      completed_pages:6,pending_pages:12,active_pages:1,retry_pages:1,review_pages:1,failed_pages:1,
      active_page:7,active_stage:'extract',active_question:'12b',active_provider:'teamsoclo',active_model:'gpt-fixture',active_since:now,active_attempt:2,
      extracted_pages:10,extraction_percent:45,source_verified_questions:11,answer_verified_questions:8,
      next_retry_at:new Date(Date.now()+60_000).toISOString(),retry_reason:'bank-ai-quota',
      daily_calls:34,daily_call_limit:100,estimated_calls:88,unknown_usage_calls:1,percent:27,can_retry:true,
      engineVersion:3,verification_mode:'teamsoclo_crosscheck',stageProviders:{
        extract:{provider:'teamsoclo',model:'gpt-fixture'},verify:{provider:'teamsoclo',model:'gpt-fixture'},
        solve:{provider:'teamsoclo',model:'gpt-fixture'},answer_verify:{provider:'teamsoclo',model:'gpt-fixture'},
      },
      stage_progress:{extract:{completed:10,total:22,percent:45},verify:{completed:9,total:22,percent:40},
        solve:{completed:10,total:12,percent:83},answer_verify:{completed:8,total:12,percent:66},classify:null,
        overall:{completed:6,total:22,percent:27}},
    });
    job.logs.unshift({at:now,page:8,stage:'extract',code:'bank-ai-output-limit',message:'Bearer fixture-token',
      diagnostics:{provider:'teamsoclo',model:'gpt-fixture',targetQuestion:'13',httpStatus:200,incompleteReason:'max_output_tokens',
        upstreamErrorCode:'invalid_parameter',upstreamErrorType:'invalid_request_error',upstreamErrorParam:'input[0].image_url',
        requestId:'req_fixture',durationMs:17600,attempt:1}});
    await center.getByText('12b',{exact:true}).waitFor();
    assert.equal(await overallProgress.getAttribute('value'),'27');
    assert.equal(await extractionProgress.getAttribute('value'),'45');
    assert.equal(await center.getByRole('progressbar',{name:'Tiến độ kiểm định nguồn'}).getAttribute('value'),'40');
    assert.equal(await center.getByRole('progressbar',{name:'Tiến độ giải đề'}).getAttribute('value'),'83');
    assert.equal(await center.getByRole('progressbar',{name:'Tiến độ kiểm chứng đáp án'}).getAttribute('value'),'66');
    assert.equal(await center.getByText('Đã tắt').count(),1);
    assert.equal(await center.locator('[data-job-worker-warning]').isVisible(),false);
    assert.deepEqual(await Promise.all(['Trang chờ xử lý','Trang đang chạy','Trang chờ thử lại','Trang đã hoàn thành',
      'Trang cần kiểm duyệt','Trang thất bại'].map(label=>metric(label).textContent())),['12','1','1','6','1','1']);
    assert.equal(await metric('Trang đang xử lý').textContent(),'7');
    assert.equal(await metric('Giai đoạn').textContent(),'Trích xuất câu hỏi');
    assert.equal(await metric('Nhà cung cấp').textContent(),'TeamSoclo / GPT');
    assert.equal(await metric('Mô hình').textContent(),'gpt-fixture');
    assert.match(await metric('Phương thức kiểm chứng').textContent(),/GPT TeamSoclo qua các lượt riêng/);
    assert.match(await metric('Thời gian yêu cầu').textContent(),/giây/);
    assert.equal(await metric('Lần thử').textContent(),'2');
    assert.equal(await metric('Câu đã kiểm định').textContent(),'11');
    assert.equal(await metric('Câu đã kiểm chứng').textContent(),'8');
    assert.equal(await metric('Lượt gọi AI hôm nay').textContent(),'34/100');
    assert.equal(await metric('Ước tính lượt gọi').textContent(),'88');
    assert.equal(await metric('Token chưa xác định').textContent(),'1 lượt gọi');
    assert.match(await metric('Lý do thử lại').textContent(),/bank-ai-quota/);
    assert.equal(await metric('Dự kiến thử lại lúc').textContent(),new Intl.DateTimeFormat('vi-VN',{
      dateStyle:'short',timeStyle:'medium',
    }).format(new Date(job.next_retry_at)));
    assert.match(await currentError.textContent(),/bank-ai-timeout/);
    await center.getByText(/Trang 8 · Câu 13.*TeamSoclo \/ GPT · gpt-fixture.*HTTP 200 · max_output_tokens.*input\[0\]\.image_url · Request ID req_fixture · 17 giây · Lần thử 1/).waitFor();
    assert.match(await center.locator('[data-job-logs] > li').first().textContent(),/Trang 8/);
    assert.equal(await center.getByText('Bearer fixture-token').count(),0);
    Object.assign(job,{active_page:null,active_pages:0,pending_pages:14,retry_pages:0,last_error:'',retry_reason:null,next_retry_at:null});
    await currentError.waitFor({state:'hidden'});
    assert.equal(await history.isVisible(),true);
    assert.equal(await center.locator('[data-job-active]').isVisible(),false);
    assert.equal(await center.locator('[data-job-retry]').isVisible(),false);

    await center.getByRole('button',{name:'Đóng',exact:true}).click();
    await center.waitFor({state:'detached'});
    assert.deepEqual(calls.filter(call=>!['get','list'].includes(call.action)),[]);
    await page.reload();
    await page.evaluate(()=>{ window.openJobs(); });
    await center.getByRole('heading',{name:job.name}).waitFor();
    assert.equal(await overallProgress.getAttribute('value'),'27');
    await center.getByRole('button',{name:'Tạm dừng',exact:true}).click();
    await center.getByText(/Đã tạm dừng ·/).waitFor();
    assert.match(await metric('Lý do tạm dừng').textContent(),/scan-job-paused/);
    await center.getByRole('button',{name:'Chuyển kiểm chứng sang GPT TeamSoclo'}).click();
    assert.equal(calls.some(call=>call.action==='reconfigureVerification'),false);
    await center.getByRole('button',{name:'Xác nhận chuyển'}).click();
    await center.getByRole('button',{name:'Chuyển kiểm chứng sang GPT TeamSoclo'}).waitFor({state:'hidden'});
    await center.getByText('Hạn mức API khi tiếp tục').click();
    await center.getByLabel('Tổng số lượt gọi').fill('200');
    await center.getByLabel('Tổng số token').fill('100000');
    await center.getByRole('button',{name:'Tiếp tục',exact:true}).click();
    await center.getByText(/Chờ xử lý ·/).waitFor();
    await center.getByText('Cần cấp thêm hạn mức API để thử lại các phần bị lỗi.').waitFor();
    await center.getByRole('button',{name:'Thử lại các phần bị lỗi'}).click();
    assert.equal(calls.some(call=>call.action === 'retry'),false);
    await center.getByLabel('Tổng số lượt gọi').fill('250');
    await center.getByLabel('Tổng số token').fill('120000');
    await center.getByRole('button',{name:'Thử lại các phần bị lỗi'}).click();
    await center.getByRole('button',{name:'Thử lại các phần bị lỗi'}).waitFor({state:'hidden'});
    await center.getByRole('button',{name:'Xem kết quả đã xử lý'}).click();
    assert.equal(await page.evaluate(()=>window.viewed),job.id);

    await page.evaluate(()=>{ window.openJobs(); });
    await center.getByLabel('Tác vụ quét PDF / Word').selectOption(upload.id);
    await center.getByRole('button',{name:'Tiếp tục tải tài liệu'}).click();
    assert.equal(await page.evaluate(()=>window.uploaded),upload.id);
    await page.evaluate(()=>{ window.openJobs('uploading-scan'); });
    await center.getByRole('button',{name:'Hủy tác vụ',exact:true}).click();
    assert.equal(calls.some(call=>call.action === 'cancel'),false);
    await center.getByRole('button',{name:'Xác nhận hủy'}).click();
    await center.getByText('Đã hủy',{exact:true}).waitFor();
    assert.deepEqual(calls.filter(call=>!['get','list'].includes(call.action)),[
      {action:'pause',id:job.id},
      {action:'reconfigureVerification',id:job.id,confirmation:true,verificationMode:'teamsoclo_crosscheck'},
      {action:'resume',id:job.id,maxCalls:200,maxTokens:100000},
      {action:'retry',id:job.id,maxCalls:250,maxTokens:120000},
      {action:'cancel',id:upload.id},
    ]);
    assert.deepEqual(errors,[]);
  });
