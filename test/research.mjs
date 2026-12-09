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
