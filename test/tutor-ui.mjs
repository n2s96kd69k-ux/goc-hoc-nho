import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {test} from 'node:test';
import {chromium} from 'playwright';

const root = new URL('../', import.meta.url);
const contentTypes = {'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.wasm':'application/wasm'};
const harness = `<!doctype html><html lang="vi"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="/css/style.css"><link rel="stylesheet" href="/css/whiteboard.css">
  <link rel="stylesheet" href="/css/vact-tutor.css">
  <main></main>
  <script type="module">
    import {workbench, bindWorkbench} from '/js/vact/workbench.js';
    const main = document.querySelector('main');
    main.innerHTML = workbench('');
    bindWorkbench(main.firstElementChild, new AbortController().signal);
  </script>`;
const cloud = `
  const callbacks = new Set();
  let user = {uid:'student-a', getIdToken:async()=> 'test-token'};
  export const getCurrentUser = () => user;
  export function onCloudAuthChange(callback) {
    callbacks.add(callback); callback(user); return () => callbacks.delete(callback);
  }
  window.testTutorSignOut = () => { user = null; for (const callback of callbacks) callback(null); };
`;
const result = {
  responseId:'answer-a', questionId:'question-a', solutionMode:'STANDARD', source:'DETERMINISTIC',
  knowledgeStatus:'MATCH', requiredKnowledge:['Đạo hàm hàm hợp', 'Điều kiện căn bậc hai'],
  solutionSteps:[
    {text:'Đặt biểu thức trong căn và tính đạo hàm của nó.',latex:String.raw`u=3x+1,\quad u'=3`},
    {text:'Dùng quy tắc dây chuyền và nhân hệ số bên ngoài căn.',latex:String.raw`y'=\frac{3}{\sqrt{3x+1}}`},
  ],
  verification:{status:'VERIFIED_RESULT',reason:'Đã đối chiếu với câu hỏi gốc.'},
  finalAnswer:'3/sqrt(3*x+1)', answerLatex:String.raw`\frac{3}{\sqrt{3x+1}}`,
  verificationPayload:{type:'radical-derivative',claimedDomain:'x>-1/3'},
  availableMethods:[
    {id:'release-v1',title:'Quy tắc dây chuyền',status:'APPLICABLE'},
    {id:'unknown-v1',title:'Điều kiện chưa rõ',status:'UNKNOWN'},
  ],
  sourceReferences:[{id:'release-v1',title:'Quy tắc dây chuyền',version:1}],
  applicabilityChecks:[{title:'Miền xác định',status:'APPLICABLE',reason:'Dưới căn dương.'}],
  limitations:['Chỉ áp dụng trên miền đã xác định.'],
  unresolvedIssues:[],
};

test('Tutor uses the real workbench UI with a simulated Worker and local image OCR', {timeout:90000}, async () => {
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (path === '/') return response.writeHead(200, {'Content-Type':'text/html'}).end(harness);
    if (path === '/js/cloud.js') return response.writeHead(200, {'Content-Type':'text/javascript'}).end(cloud);
    const file = new URL('.' + path, root);
    if (!file.href.startsWith(root.href)) return response.writeHead(403).end();
    const extension = file.pathname.slice(file.pathname.lastIndexOf('.'));
    try {
      const body = await readFile(fileURLToPath(file));
      return response.writeHead(200, {'Content-Type':contentTypes[extension] || 'application/octet-stream'}).end(body);
    } catch {
      return response.writeHead(404).end();
    }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch({executablePath:process.env.CHROMIUM_PATH, args:['--no-sandbox']});
    const page = await browser.newPage({viewport:{width:1280,height:980}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    const actions = [];
    let record, simulateError = false, pagedHistory = false;
    await page.route('**/api/vact/tutor', async route => {
      assert.equal(route.request().headers().authorization, 'Bearer test-token');
      const command = route.request().postDataJSON();
      actions.push(command);
      let data;
      switch (command.action) {
        case 'capabilities': data = {admin:true,connected:true}; break;
        case 'solve': {
          if (simulateError) return route.fulfill({status:simulateError,json:{ok:false,error:simulateError === 503 ? 'tutor-unavailable' : 'tutor-rate'}});
          const response = {...result,solutionMode:command.mode};
          if (command.mode === 'HINT') {
            Object.assign(response,{finalAnswer:'',answerLatex:'',verificationPayload:null,
              solutionSteps:[{text:'Tìm biểu thức bên trong căn.',latex:''}]});
          }
          if (command.mode === 'CHECK') {
            response.workAssessment = {status:'MISMATCH',reason:'So sánh kết quả đã nhập với đáp án.',
              observations:[{line:1,status:'NOT_EQUAL',reason:'Hai vế khác nhau.'}]};
          }
          record = {id:result.responseId,question:command.question,result:response,attempt:2,afterGuidance:true,
            favorite:false,note:'Ghi chú riêng',mistake:{resolutionStatus:'OPEN',explanation:'Kiểm tra phép biến đổi.'}};
          data = response;
          break;
        }
        case 'edit':
          Object.assign(record,{favorite:command.favorite,note:command.note});
          if (command.mistakeStatus) record.mistake.resolutionStatus = command.mistakeStatus;
          data = {id:command.id};
          break;
        case 'history':
          data = pagedHistory && !command.before ? Array.from({length:50}, (_,index) => ({...record,id:'page-' + (index+1)}))
            : record ? [record] : [];
          break;
        case 'feedback': data = {id:command.id}; break;
        case 'delete': record = null; data = {id:command.id}; break;
        case 'packet': data = {prompt:'First test prompt',schema:'ghn-tutor-prompt/1'}; break;
        case 'import': data = {...result,solutionMode:command.mode,source:'MANUAL_AI',verification:{status:'UNVERIFIED'}}; break;
        case 'verify': data = {id:command.id, verification:{status:'UNVERIFIED',local:{status:'VERIFIED_RESULT',source:'LOCAL_PYTHON',assurance:'UNVERIFIED'}}}; break;
        default: throw Error('Unexpected Tutor action ' + command.action);
      }
      return route.fulfill({json:{ok:true,result:data}});
    });

    await page.goto('http://127.0.0.1:' + server.address().port);
    const tutor = page.locator('#vact-tutor');
    const toggle = page.locator('[data-tool=tutor]');
    const mode = name => tutor.getByRole('button',{name,exact:true});
    const question = tutor.locator('textarea[name=text]');
    const submit = tutor.locator('button[type=submit].vact-tutor-submit');
    const report = tutor.locator('[data-tutor-message]');
    await toggle.click();
    await question.fill('Tính đạo hàm của hàm số f.');
    await tutor.locator('[name=latex]').fill(String.raw`f(x)=2\sqrt{3x+1}`);
    await submit.click();
    await tutor.getByText('Đã đối chiếu kết quả').waitFor();
    assert.equal(actions.at(-1).engine, 'KNOWLEDGE');
    assert.equal(actions.at(-1).allowPaid, undefined);
    assert.equal(await tutor.locator('[name=methodId] option').count(), 2);
    await tutor.locator('.vact-tutor-answer .katex').waitFor();
    assert.equal(await tutor.evaluate(node => node.scrollTop), 0);
    if (process.env.TUTOR_SCREENSHOT) {
      await page.evaluate(() => document.fonts.ready);
      await tutor.screenshot({path:process.env.TUTOR_SCREENSHOT});
    }
    await tutor.locator('[name=methodId]').selectOption('release-v1');
    await submit.click();
    await tutor.locator('.vact-tutor-answer').waitFor();
    assert.equal(actions.at(-1).methodId, 'release-v1');
    await tutor.getByRole('button',{name:'Sửa đề',exact:true}).click();
    await question.fill('Tính đạo hàm của hàm số f. <b>V-ACT</b>');
    await tutor.getByText('Dữ kiện chung và phương án trắc nghiệm',{exact:true}).click();
    await tutor.locator('[name=sharedContext]').fill('Dùng cùng hàm số với câu kế tiếp.');
    await tutor.locator('[name=A]').fill('Đáp án A');
    await submit.click();
    await tutor.locator('.vact-tutor-answer').waitFor();
    assert.equal(await tutor.locator('[data-tutor-question] b').count(), 0);
    assert.equal(actions.at(-1).question.options.A, 'Đáp án A');

    await tutor.locator('[data-tutor-favorite]').click();
    await report.getByText('Đã đánh dấu câu cần luyện lại.').waitFor();
    await tutor.getByText('Báo cáo lời giải',{exact:true}).click();
    await tutor.locator('[name=category]').selectOption('WRONG_CONDITION');
    await tutor.locator('[name=comment]').fill('Cần diễn giải điều kiện.');
    await tutor.getByRole('button',{name:'Gửi báo cáo'}).click();
    await report.getByText('Đã gửi phản hồi để xem xét.').waitFor();
    assert.equal(actions.at(-1).category, 'WRONG_CONDITION');

    await tutor.locator('[data-tutor-history]').click();
    await tutor.getByText(/Lần làm 2.*Làm lại sau khi xem hướng dẫn/).waitFor();
    await tutor.getByRole('textbox',{name:'Ghi chú riêng cho câu hỏi'}).fill('Tập lại công thức.');
    await tutor.getByRole('button',{name:'Lưu ghi chú',exact:true}).click();
    await report.getByText('Đã lưu ghi chú.').waitFor();
    assert.equal(actions.at(-1).favorite, true);
    await tutor.getByRole('button',{name:'Đánh dấu đã xem lại',exact:true}).click();
    await tutor.getByText('Đã xem lại lỗi · Kiểm tra phép biến đổi.').waitFor();
    await tutor.getByRole('button',{name:'Mở lời giải',exact:true}).click();
    await tutor.getByRole('button',{name:'Về bản nháp',exact:true}).click();
    assert.equal(await tutor.locator('[name=sharedContext]').inputValue(),'Dùng cùng hàm số với câu kế tiếp.');
    await tutor.locator('[data-tutor-history]').click();
    await tutor.getByRole('button',{name:'Mở lời giải',exact:true}).click();
    await tutor.locator('[data-tutor-use]').click();
    await mode('Gợi ý').click();
    await tutor.locator('[name=hintLevel]').selectOption('2');
    await submit.click();
    await tutor.getByText('Tìm biểu thức bên trong căn.').waitFor();
    assert.equal(await tutor.locator('.vact-tutor-answer').count(), 0);
    assert.equal(actions.at(-1).revisitId, 'answer-a');
    assert.equal(actions.at(-1).hintLevel, 2);

    await mode('Kiểm tra').click();
    await tutor.locator('[name=work]').fill('2 + 3 = 6');
    await submit.click();
    await tutor.getByText('Đáp án của bạn chưa khớp').waitFor();
    await tutor.getByText('Hai vế khác nhau.').waitFor();
    assert.equal(actions.at(-1).question.work, '2 + 3 = 6');
    await mode('Giải nhanh').click();
    simulateError = 503;
    await submit.click();
    await tutor.getByText(/Chưa kết nối kho tri thức/).waitFor();
    assert.equal(await tutor.locator('[data-tutor-result-actions]').isVisible(),false);
    simulateError = 429;
    await submit.click();
    await tutor.locator('[data-tutor-message][data-error]').waitFor();
    simulateError = false;
    await mode('Kiểm tra').click();
    assert.equal(await tutor.locator('[name=work]').inputValue(), '2 + 3 = 6');

    // The OCR fixture is an image generated in the browser, never a fixture API response.
    const encoded = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = 650;
      canvas.height = 130;
      const context = canvas.getContext('2d');
      context.fillStyle = 'white';
      context.fillRect(0,0,650,130);
      context.fillStyle = 'black';
      context.font = '46px monospace';
      context.fillText('TINH 2 + 3',20,75);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    await tutor.getByText('Nhập hoặc sửa câu hỏi',{exact:true}).click();
    await question.fill('');
    await tutor.locator('[data-tutor-file=question]').setInputFiles({
      name:'cau-hoi.png', mimeType:'image/png', buffer:Buffer.from(encoded,'base64'),
    });
    const attachment = tutor.locator('[data-tutor-attachment=question]');
    assert.match(await attachment.locator('img').getAttribute('src'),/^blob:/);
    const solveCount = actions.filter(action => action.action === 'solve').length;
    await attachment.getByRole('button',{name:'Đọc chữ trên thiết bị'}).click();
    await attachment.getByText('Bản nhận dạng gốc').waitFor({timeout:30000});
    assert.match(await question.inputValue(),/2/);
    assert.equal(actions.filter(action => action.action === 'solve').length, solveCount);
    await submit.click();
    await report.getByText('Chép nội dung đề từ ảnh rồi xác nhận bản chép.').waitFor();
    await question.fill('Tính 2 + 3');
    await attachment.getByRole('checkbox').check();
    await mode('Giáo viên').click();
    await submit.click();
    await tutor.locator('.vact-tutor-answer').waitFor();
    assert.equal(actions.at(-1).question.text,'Tính 2 + 3');
    assert.match(actions.at(-1).question.recognizedText,/2/);
    assert.equal(actions.at(-1).question.source,'IMAGE');
    assert.equal(actions.at(-1).question.confirmed,true);

    await tutor.getByText('AI thủ công · Quản trị viên',{exact:true}).click();
    const download = page.waitForEvent('download');
    await tutor.locator('[data-tutor-packet]').click();
    assert.equal((await download).suggestedFilename(),'tutor-goi-ngu-canh.json');
    await tutor.locator('[data-tutor-import]').fill('{}');
    await tutor.locator('[data-tutor-import-button]').click();
    await tutor.getByText('Lời giải AI nhập thủ công').waitFor();
    await tutor.getByText('Đối chiếu bằng Python',{exact:true}).click();
    await tutor.locator('[data-tutor-report]').setInputFiles({
      name:'ket-qua.json', mimeType:'application/json', buffer:Buffer.from('{}'),
    });
    await tutor.getByText(/Bằng chứng do người dùng cung cấp/).waitFor();
    assert.equal(await tutor.locator('[data-verification=VERIFIED_RESULT]').count(),0);

    await tutor.getByText('Chế độ kết nối AI',{exact:true}).click();
    await tutor.locator('[name=engine]').selectOption('CONNECTED');
    await submit.click();
    await report.getByText('Xác nhận dùng ngân sách cho yêu cầu kết nối này.').waitFor();
    await tutor.locator('[name=allowPaid]').check();
    await submit.click();
    await tutor.locator('[data-verification=VERIFIED_RESULT]').waitFor();
    assert.equal(actions.at(-1).allowPaid,true);
    assert.equal(await tutor.locator('[name=allowPaid]').isChecked(),false);

    await toggle.click();
    const canvas = page.locator('.vact-board-canvas');
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x+60,box.y+60);
    await page.mouse.down();
    await page.mouse.move(box.x+130,box.y+115,{steps:4});
    await page.mouse.up();
    const boardState = () => page.evaluate(() => localStorage.getItem('goc-hoc-nho.vact-board.v1'));
    const before = await boardState();
    assert.ok(before?.includes('pen'));
    await page.locator('[data-draw=ink]').click();
    await page.mouse.move(box.x+35,box.y+35);
    await page.mouse.down();
    await page.mouse.move(box.x+180,box.y+145,{steps:4});
    await page.mouse.up();
    await page.mouse.click(box.x+67,box.y+67,{button:'right'});
    await page.locator('[data-ink-action=solve]').waitFor();
    await page.locator('[data-ink-action=check]').waitFor();
    await page.locator('[data-ink-action=tutor-work]').click();
    await tutor.locator('[data-tutor-attachment=work]').waitFor();
    assert.equal(await mode('Kiểm tra').getAttribute('aria-pressed'),'true');
    assert.equal(await boardState(),before);
    assert.equal(await tutor.locator('[name=work]').inputValue(),'2 + 3 = 6');

    const pdfPage = await browser.newPage();
    await pdfPage.setContent('<h1>V-ACT · 2 + 3</h1>');
    const pdf = await pdfPage.pdf({format:'A4'});
    await pdfPage.close();
    await toggle.click();
    await page.locator('[data-doc-file]').setInputFiles({name:'cau-hoi.pdf',mimeType:'application/pdf',buffer:pdf});
    await page.locator('.vact-workbench[data-document-open]').waitFor();
    await page.locator('[data-draw=ink]').click();
    const pdfBox = await canvas.boundingBox();
    const pdfCenter = pdfBox.x+pdfBox.width/2;
    await page.mouse.move(pdfCenter-100,pdfBox.y+28);
    await page.mouse.down();
    await page.mouse.move(pdfCenter+100,pdfBox.y+195,{steps:4});
    await page.mouse.up();
    await page.mouse.click(pdfCenter,pdfBox.y+65,{button:'right'});
    await page.locator('[data-ink-action=tutor-question]').click();
    await attachment.getByText('cau-hoi.pdf').waitFor();
    await mode('Giải chuẩn').click();
    await question.fill('Tính 2 + 3');
    await attachment.getByRole('checkbox').check();
    await tutor.locator('[name=engine]').selectOption('KNOWLEDGE');
    await submit.click();
    await tutor.locator('.vact-tutor-answer').waitFor();
    assert.equal(actions.at(-1).question.source,'PDF');
    assert.equal(await boardState(),before);

    await page.setViewportSize({width:390,height:844});
    assert.ok(await tutor.evaluate(node=>node.scrollWidth <= node.clientWidth + 1));
    pagedHistory = true;
    await tutor.locator('[data-tutor-history]').click();
    await tutor.getByRole('button',{name:'Xem mục cũ hơn',exact:true}).click();
    await tutor.getByRole('button',{name:'Xóa khỏi lịch sử',exact:true}).waitFor();
    assert.equal(actions.at(-1).before,'page-50');
    page.once('dialog', dialog=>dialog.accept());
    await tutor.getByRole('button',{name:'Xóa khỏi lịch sử',exact:true}).click();
    await tutor.getByText('Trang này không còn câu hỏi.').waitFor();
    pagedHistory = false;
    await tutor.getByRole('button',{name:'Làm mới',exact:true}).click();
    await tutor.getByText('Bạn chưa có câu hỏi nào trong lịch sử.').waitFor();
    await page.evaluate(()=>window.testTutorSignOut());
    assert.equal(await question.inputValue(),'');
    assert.equal(await tutor.locator('[data-tutor-manual]').isVisible(),false);
    await question.fill('Tính giá trị 2+3');
    await submit.click();
    await tutor.getByText(/Chưa kết nối kho tri thức/).waitFor();
    assert.match(await tutor.locator('.vact-tutor-answer').textContent(),/5/);
    assert.equal(await tutor.locator('[data-tutor-result-actions]').isVisible(),false);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    await new Promise(resolve => server.close(resolve));
  }
});
