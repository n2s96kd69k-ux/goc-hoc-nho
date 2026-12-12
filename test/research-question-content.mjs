import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {readFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import test from 'node:test';
import {chromium} from 'playwright';
import {validateQuestionMath} from '../js/research/content-render.js';

const fixtureRow = {
  id:'question-1',question_number:'7',question_type:'choice',extraction_version:3,extraction_status:'extracted',
  content_blocks:[
    {type:'text',text:'Tính '}, {type:'math',latex:String.raw`\frac{1}{2}+\frac{1}{2}`}, {type:'line_break'},
    {type:'image',asset_id:'diagram'},
    {type:'table',rows:[{cells:['Giá trị',String.raw`\(x^2\)`]}]},
    {type:'text',text:'<img src=x onerror="window.xss=1">'},
  ],
  option_blocks:{A:[{type:'math',latex:'1'}], B:[{type:'text',text:'2'}], C:[{type:'text',text:'3'}], D:[{type:'text',text:'4'}]},
  source_image:'source-crop',source_bbox:[{asset_id:'source-crop',page:1}],attachments:['source-crop','diagram'],
  group:{title:'Dãy số',shared_context:'Dữ kiện chung của bài.',content_blocks:[]},
};

test('Approval uses KaTeX to parse inline, block, option, table and solution formulas',async ()=>{
  await validateQuestionMath({...fixtureRow,reference_solution:String.raw`Do đó \(x=1\).`},fixtureRow.group);
  await validateQuestionMath({content_blocks:[
    String.raw`\sin(2x)+\cos x+\tan x\geq0`,
    String.raw`\frac{\frac{a}{b}}{\sqrt[n]{x^{2}+a_{n}}}`,
    String.raw`\lim_{x\to0}\frac{\sin x}{x}=1,\quad\int_{a}^{b}f'(x)\,dx=f(b)-f(a)`,
    String.raw`\begin{cases}x+y=5\\x-y=1\end{cases},\quad\begin{pmatrix}1&2\\3&4\end{pmatrix}`,
    String.raw`a_n\in\mathbb{N},\;x\notin\mathbb{Z},\;\mathbb{Q}\subset\mathbb{R},\;(-\infty,\pi]`,
    String.raw`\vec{AB}\perp(SCD),\quad \mathbb{P}(A)=\frac{\binom{5}{2}}{\binom{8}{2}},\quad\log_a x`,
  ].map(latex=>({type:'math',latex}))});
  await validateQuestionMath({question_latex:String.raw`\begin{array}{c}1\\[1ex]2\end{array}`});
  await assert.rejects(validateQuestionMath({options:{D:String.raw`\(\frac{2}{\)`}}),/Phương án D.*KaTeX parse error/u);
  await assert.rejects(validateQuestionMath({question_text:String.raw`Tính \frac{x}{2}`}),/khối toán/u);
  await assert.rejects(validateQuestionMath({question_text:String.raw`Tính \(x+2`}),/Cặp dấu/u);
  await assert.rejects(validateQuestionMath({question_text:'Tính \uE000 hay \u25A0'}),/ký hiệu lỗi/u);
  for (const latex of [String.raw`\href{javascript:alert(1)}{x}`,String.raw`\includegraphics{https://example.com/x.png}`]) {
    await assert.rejects(validateQuestionMath({question_latex:latex}),/quyền truy cập/u);
  }
});

const browserPath = [process.env.CHROMIUM_PATH,'/usr/bin/chromium',chromium.executablePath()].find(path=>path && existsSync(path));
const root = new URL('../',import.meta.url);
const harness = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/css/research.css"><main><button id="bank">Luyện đề V-ACT</button><div id="preview"></div></main>
<script type="module">
  import {bindBankPractice} from '/js/vact/practice-bank.js';
  bindBankPractice(document.querySelector('#bank'),document.querySelector('main'),new AbortController().signal);
</script>`;
const tinyPng = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9sAAAAASUVORK5CYII=';

test('One renderer preserves question order and serves the original crop across review, practice and mock results',{
  skip:!browserPath && 'No Chromium executable',timeout:35000,
},async t=>{
  const server = createServer(async (req,res)=>{
    const path = new URL(req.url,'http://localhost').pathname;
    if (path==='/') return res.writeHead(200,{'Content-Type':'text/html'}).end(harness);
    if (path==='/js/cloud.js') return res.writeHead(200,{'Content-Type':'text/javascript'}).end(
      'const user={getIdToken:async()=>"test-token"}; export const getCurrentUser=()=>user;');
    const url = new URL('.'+path,root);
    if (!url.href.startsWith(root.href)) return res.writeHead(403).end();
    try {
      const bytes = await readFile(url);
      const mime = /\.m?js$/u.test(path) ? 'text/javascript' : path.endsWith('.css') ? 'text/css' : 'font/woff2';
      return res.writeHead(200,{'Content-Type':mime}).end(bytes);
    } catch { return res.writeHead(404).end(); }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  let browser;
  t.after(async ()=>{
    await browser?.close();
    await new Promise(resolve=>server.close(resolve));
  });
  browser = await chromium.launch({executablePath:browserPath,args:['--no-sandbox']});
  const page = await browser.newPage({viewport:{width:360,height:760}});
  const errors = [];
  const grades = [];
  page.on('pageerror',error=>errors.push(error.message));
  const exam = {id:'exam-7',title:'Bộ đề kiểm thử',questions:[fixtureRow,{
    id:'question-2',question_number:'8',question_type:'fill',content_blocks:[{type:'text',text:'Nhập đáp án còn thiếu.'}],
  }]};
  await page.route('**/api/research/practice',async route=>{
    assert.equal(route.request().headers().authorization,'Bearer test-token');
    const input = route.request().postDataJSON();
    let result;
    switch (input.action) {
      case 'catalog': result = [{id:exam.id,title:exam.title,exam_year:'2026'}]; break;
      case 'exam': result = exam; break;
      case 'asset':
        assert.equal(input.questionId,'question-1');
        result = {id:input.assetId,mime:'image/png',base64:tinyPng};
        break;
      case 'grade': {
        grades.push(input);
        const items = [{questionId:'question-1',correct:input.answers['question-1']==='A',correct_answer:'A',
          reference_solution:String.raw`Hai nửa bằng \(1\).`}];
        if (!input.questionId) items.push({questionId:'question-2',correct:null,correct_answer:null,reference_solution:''});
        result = {total:1,correct:Number(items[0].correct),items};
        break;
      }
      default: throw Error('Unknown practice action ' + input.action);
    }
    return route.fulfill({json:{ok:true,result}});
  });

  await page.goto('http://127.0.0.1:' + server.address().port);
  const output = await page.evaluate(async ({row,base64})=>{
    const renderer = await import('/js/research/content-render.js');
    const target = document.querySelector('#preview');
    const loadAsset = id=>({id,name:id,mime:'image/png',base64});
    await renderer.renderQuestionContent(target,row,{shared:row.group,loadAsset});
    const body = target.querySelector('.question-body .question-content-blocks');
    const order = [...body.childNodes].map(node=>node.nodeName);
    const rendered = {
      order,math:body.querySelectorAll('.katex').length,images:body.querySelectorAll('img').length,
      imageWidth:body.querySelector('img')?.naturalWidth,markup:body.textContent,
    };
    await renderer.renderQuestionContent(target,{...row,content_blocks:[{type:'text',text:'Lỗi \uE000'}]},{loadAsset});
    const corrupt = {text:target.textContent,image:target.querySelector('img')?.alt};
    await renderer.renderQuestionContent(target,{...row,extraction_status:'needs_review'},{loadAsset});
    return {rendered,corrupt,fallback:target.textContent,formulaCount:target.querySelectorAll('.katex').length};
  },{row:fixtureRow,base64:tinyPng});
  assert.deepEqual(output.rendered.order,['#text','SPAN','BR','SPAN','DIV','#text']);
  assert.equal(output.rendered.math,2);
  assert.equal(output.rendered.images,1);
  assert.equal(output.rendered.imageWidth,1);
  assert.match(output.rendered.markup,/<img src=x onerror=/u);
  assert.equal(output.corrupt.image,'source-crop');
  assert.doesNotMatch(output.corrupt.text,/\uE000|Lỗi/u);
  assert.equal(output.formulaCount,0);
  assert.match(output.fallback,/Đối chiếu ảnh/u);

  const dialog = page.getByRole('dialog',{name:'Luyện đề V-ACT'});
  await page.locator('#bank').click();
  await dialog.getByRole('button',{name:'Luyện từng câu'}).click();
  await dialog.getByText('Dữ kiện chung của bài.').waitFor();
  await dialog.locator('.question-body img').waitFor();
  assert.equal(await dialog.locator('[data-bank-solution]').textContent(),'');
  await dialog.getByRole('radio',{name:'A.'}).check();
  await dialog.getByRole('button',{name:'Kiểm tra câu này'}).click();
  await dialog.getByText('Trả lời đúng.').waitFor();
  await dialog.locator('[data-bank-solution] .katex').waitFor();
  assert.deepEqual(grades[0].answers,{'question-1':'A'});
  assert.equal(grades[0].questionId,'question-1');

  await dialog.getByRole('button',{name:'Bộ đề',exact:true}).click();
  await dialog.getByRole('button',{name:'Thi thử',exact:true}).click();
  await dialog.getByRole('radio',{name:'A.'}).check();
  await dialog.getByRole('button',{name:'Câu sau',exact:true}).click();
  await dialog.getByRole('textbox',{name:'Câu trả lời của bạn'}).fill('Tự luận');
  await dialog.getByRole('button',{name:'Nộp bài',exact:true}).click();
  await dialog.getByText('Trả lời đúng 1/1 câu có đáp án.').waitFor();
  await dialog.getByRole('button',{name:'Câu 7',exact:true}).click();
  await dialog.locator('[data-bank-solution] .katex').waitFor();
  assert.equal(await dialog.getByRole('radio',{name:'A.'}).isDisabled(),true);
  assert.deepEqual(grades[1].answers,{'question-1':'A','question-2':'Tự luận'});
  assert.equal(grades[1].questionId,undefined);
  assert.deepEqual(errors,[]);
});
