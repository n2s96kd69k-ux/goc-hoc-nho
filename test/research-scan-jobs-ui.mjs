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
      id:'math-scan',name:'Đề toán 22 trang.pdf',status:'running',current_stage:'extract',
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
      if (call.action === 'pause') job.status = 'paused';
      if (call.action === 'resume') job.status = 'queued';
      if (call.action === 'retry') job.failed_pages = 0;
      if (call.action === 'cancel') result.status = 'canceled';
      return route.fulfill({json:{ok:true,result}});
    });

    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.evaluate(()=>{ window.openJobs('math-scan'); });
    const center = page.getByRole('dialog',{name:'Theo dõi tác vụ AI'});
    await center.getByRole('heading',{name:job.name}).waitFor();
    assert.equal(await center.getByRole('progressbar').getAttribute('value'),'23');
    await center.getByText('Nhật ký lỗi và xử lý').click();
    await center.getByText(/Trang 6.*bank-ai-timeout/).waitFor();
    job.completed_pages = 6;
    job.percent = 27;
    await center.getByText('27%',{exact:true}).waitFor();

    await center.getByRole('button',{name:'Đóng',exact:true}).click();
    await center.waitFor({state:'detached'});
    assert.deepEqual(calls.filter(call=>!['get','list'].includes(call.action)),[]);
    await page.reload();
    await page.evaluate(()=>{ window.openJobs(); });
    await center.getByRole('heading',{name:job.name}).waitFor();
    assert.equal(await center.getByRole('progressbar').getAttribute('value'),'27');
    await center.getByRole('button',{name:'Tạm dừng',exact:true}).click();
    await center.getByText(/Đã tạm dừng ·/).waitFor();
    await center.getByText('Hạn mức API khi tiếp tục').click();
    await center.getByLabel('Tổng số lượt gọi').fill('200');
    await center.getByLabel('Tổng số token').fill('100000');
    await center.getByRole('button',{name:'Tiếp tục',exact:true}).click();
    await center.getByText(/Chờ xử lý ·/).waitFor();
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
      {action:'resume',id:job.id,maxCalls:200,maxTokens:100000},
      {action:'retry',id:job.id},
      {action:'cancel',id:upload.id},
    ]);
    assert.deepEqual(errors,[]);
  });
