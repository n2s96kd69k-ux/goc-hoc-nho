import test from 'node:test';
import assert from 'node:assert/strict';
import { question, fingerprints, facets, adjustFamilies, validateImport } from '../js/research/model.mjs';

test('normalizes exact duplicates and separates numeric variants', async () => {
  const one = question({question_text:'Tính  2 + 3.', options:{A:'5', B:'6'}});
  const exact = question({question_text:'tính 2+3.', options:{B:'6', A:'5'}});
  const variant = question({question_text:'Tính  4 + 7.', options:{A:'11', B:'12'}});
  assert.deepEqual(await fingerprints(one), await fingerprints(exact));
  assert.notEqual((await fingerprints(one)).exact, (await fingerprints(variant)).exact);
  assert.equal((await fingerprints(one)).family, (await fingerprints(variant)).family);
});
test('requires verified answers and keeps variants in one split', () => {
  assert.throws(() => question({question_text:'Tính 2 + 2', research_status:'holdout'}), /xác minh/);
  const families = new Map([['similar', {research:1}]]);
  assert.throws(() => adjustFamilies(families, [], [{family_hash:'similar', research_status:'holdout'}]), /cùng họ/);
});
test('indexes Vietnamese search and filter facets', () => {
  const q = question({question_text:'Đạo hàm', exam_id:'exam-1', subject:'Toán', tags:['Hàm số']});
  assert.ok(facets(q).includes('w:dao'));
  assert.ok(facets(q).includes('subject:toan'));
  assert.ok(facets(q).includes('exam_id:exam-1'));
});
test('imports valid and invalid rows with their source positions', () => {
  const result = validateImport({questions:[{question_text:'Câu mẫu'}, {question_text:8}, {question_text:'  '}]});
  assert.equal(result.valid.length, 1);
  assert.deepEqual(result.invalid.map(row => row.line), [2, 3]);
});

test('PDF drafts keep the passage for questions 75–76 separate from preceding question text', async () => {
  const {readPdfLayout} = await import('../js/research/pdf-drafts.js');
  const text = [
    'TOÁN HỌC', 'Câu 74. Tính lợi nhuận.', 'Dựa vào thông tin dưới đây để trả lời các câu từ 75 đến 76',
    'Cho cấp số cộng.', 'Câu 75. Tính công sai.', 'Câu 76. Tính số hạng.',
  ].join('\n');
  const result = await readPdfLayout({text:async()=>text},1,1,new AbortController().signal,()=>{});
  assert.deepEqual(result.groups,[{from:75,to:76,source_page:1,text:'Cho cấp số cộng.'}]);
  assert.deepEqual(result.questions.map(row=>[row.question_number,row.question_text]),[
    ['74','Tính lợi nhuận.'],['75','Tính công sai.'],['76','Tính số hạng.'],
  ]);
});

test('structured PDF blocks round-trip formula escapes and store tables without nested arrays', async () => {
  const {publishedPdfQuestion} = await import('../js/research/pdf-content.mjs');
  const source_image = 'a'.repeat(64);
  const blocks = [{type:'text',text:'Tính '},{type:'math',latex:String.raw`\int_{0}^{1}\frac{x^{2}}{\sqrt[3]{x}}\,dx`},
    {type:'line_break'},{type:'table',rows:[['x','0'],["f'(x)",'+']]},{type:'image',asset_id:source_image}];
  const draft = {question_type:'fill',source_page:'5',extraction_version:3,extraction_status:'needs_review',
    source_bbox:[{page:5,x:.1,y:.15,w:.6,h:.55,asset_id:source_image}],source_image,attachments:[source_image],
    content_blocks:blocks,option_blocks:{},scan_review:'pending'};
  const saved = question(JSON.parse(JSON.stringify(draft)));
  assert.equal(saved.content_blocks[1].latex,blocks[1].latex);
  assert.deepEqual(saved.content_blocks[3].rows,[{cells:['x','0']},{cells:["f'(x)",'+']}]);
  assert.equal(saved.correct_answer,null);
  assert.equal(publishedPdfQuestion(saved),false);
  assert.throws(()=>question({...draft,scan_review:'approved',math_validated:true}),/đối chiếu/);
  assert.throws(()=>question({...draft,content_blocks:[{type:'text',text:'\ufffd'}]}),/ký hiệu lỗi/);
  assert.throws(()=>question({...draft,attachments:['b'.repeat(64)]}),/tệp đính kèm/);
  const approved = question({...draft,extraction_status:'extracted',scan_review:'approved',math_validated:true});
  assert.equal(publishedPdfQuestion(approved),true);
});

test('official and AI answers keep separate provenance across normalization and serialization', () => {
  const draft = {
    question_text:'Tính giá trị của biểu thức.',official_answer:'A',ai_answer:'B',
    correct_answer:'B',answer_source:'OFFICIAL',solving_status:'disputed',verification_status:'reference',
    explanation:String.raw`Từ \(x^2\) suy ra đáp án B.`,quick_solution:String.raw`Thử \(x=0\).`,
    verification_notes:'Ghi chú quản trị',ai_verification_notes:'Hai đáp án khác nhau.',
  };
  const saved = question(JSON.parse(JSON.stringify(draft)));
  assert.equal(saved.correct_answer,'A');
  for (const key of ['official_answer','ai_answer','answer_source','explanation','quick_solution','verification_notes','ai_verification_notes','solving_status']) {
    assert.equal(saved[key],draft[key]);
  }
  assert.equal(Object.hasOwn(question({question_text:'Đề cũ'}),'ai_answer'),false);
});
