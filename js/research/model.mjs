import {pdfStructure,projectContentBlocks,reviewablePdfStructure,hasBrokenPdfGlyph} from './pdf-content.mjs';
export {normalizeContentBlocks,normalizeOptionBlocks,projectContentBlocks} from './pdf-content.mjs';

export const verification = {
  unanswered:'Chưa có đáp án', reference:'Có đáp án tham khảo', pending:'Chờ xác minh',
  verified:'Đã xác minh', incorrect:'Phát hiện sai sót',
};
export const solvingLabels = {
  unsolved:'Chưa có đáp án',solving:'Đang giải đề',solved:'AI đã giải',verifying:'Đang kiểm chứng',
  verified:'Đã kiểm chứng bằng AI',disputed:'Đáp án chưa thống nhất',needs_review:'Cần kiểm duyệt',failed:'Xử lý thất bại',
};
export const splits = {research:'Research', validation:'Validation', holdout:'Holdout'};
export const sourceTypes = {official:'Chính thức', reconstructed:'Tái hiện', mock:'Thi thử', authored:'Tự biên soạn'};
export const questionTypes = {choice:'Trắc nghiệm một đáp án',multi_choice:'Trắc nghiệm nhiều đáp án',true_false:'Đúng hoặc sai',fill:'Điền đáp án'};
export const levels = {easy:'Dễ', medium:'Trung bình', hard:'Khó'};
export const taxonomy = {subject:'Môn học', topic:'Chủ đề', subtopic:'Chuyên đề', question_pattern:'Dạng bài'};
export const filters = {
  ...taxonomy, source_name:'Nguồn đề', exam_year:'Năm thi', difficulty:'Độ khó',
  verification_status:'Xác minh', research_status:'Tập dữ liệu', media:'Hình ảnh', duplicate_status:'Trùng lặp',
};
export const duplicates = {exact:'Trùng nội dung', similar:'Cùng cấu trúc', dismissed:'Đã rà soát'};
export const limits = {questions:1000, transactionQuestions:80, pdf:100*1024*1024, image:1024*1024, json:22*1024*1024};

function object(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Cần một đối tượng JSON.');
  return value;
}
export function text(value, max = 160) {
  if (value == null) return '';
  if (typeof value !== 'string' || value.trim().length > max) throw Error('Sai định dạng hoặc văn bản quá dài.');
  return value.trim();
}
function numberLabel(value, max) {
  return text(typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : value, max);
}
function fields(source, names, max) {
  return Object.fromEntries(Object.keys(names).map(key => [key, text(source[key], max)]));
}
function pick(value, choices) {
  const key = text(value);
  if (key && !Object.hasOwn(choices, key)) throw Error('Giá trị phân loại không hợp lệ.');
  return key;
}
function url(value) {
  const raw = text(value, 1200);
  if (!raw) return '';
  try { if (['http:', 'https:'].includes(new URL(raw).protocol)) return raw; } catch {}
  throw Error('Đường dẫn nguồn phải là URL HTTP hoặc HTTPS.');
}
export function id(value) {
  const key = text(value, 100);
  if (key && (!/^[\w-]+$/.test(key) || /^__.*__$/.test(key))) throw Error('Mã bản ghi không hợp lệ.');
  return key;
}
function list(value, validate, max = 25) {
  if (value == null) return [];
  if (!Array.isArray(value) || value.length > max) throw Error('Danh sách không hợp lệ hoặc quá dài.');
  return [...new Set(value.map(validate).filter(Boolean))];
}
export const digest = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
  byte => byte.toString(16).padStart(2, '0')).join('');
export const hash = value => digest(new TextEncoder().encode(value));

export function exam(value) {
  const d = object(value);
  const title = text(d.title);
  if (!title) throw Error('Nhập tên bộ đề.');
  return {
    title, ...(typeof d.practice_published==='boolean' && {practice_published:d.practice_published}), exam_type:text(d.exam_type), exam_year:numberLabel(d.exam_year, 12), session:text(d.session),
    source_name:text(d.source_name), source_url:url(d.source_url), source_type:pick(d.source_type, sourceTypes),
    notes:text(d.notes, 12000), attachments:list(d.attachments, id), archived:d.archived === true,
  };
}

export function group(value) {
  const d = object(value);
  const title = text(d.title);
  if (!title) throw Error('Nhập tên nhóm dữ kiện.');
  const structured = pdfStructure(d);
  return {
    ...structured,
    title, shared_context:text(structured.extraction_version===3 ? projectContentBlocks(structured.content_blocks) : d.shared_context,30000),
    question_latex:structured.extraction_version===3 ? '' : text(d.question_latex,6000),
    table_text:text(d.table_text, 18000), attachments:list(d.attachments,id,structured.extraction_version===3 ? 128 : 25),
  };
}

export function category(value) {
  const d = fields(object(value), taxonomy);
  if (!d.subject) throw Error('Nhập môn học.');
  const path = Object.values(d);
  if (path.some((item, i) => item && path.slice(0, i).includes(''))) throw Error('Chọn đủ các cấp trên của chuyên đề.');
  return d;
}

export function question(value) {
  const d = object(value);
  const structured = pdfStructure(d);
  const modern = structured.extraction_version===3;
  const question_text = modern ? text(projectContentBlocks(structured.content_blocks),30000) : text(d.question_text,30000);
  const question_latex = modern ? '' : text(d.question_latex,6000);
  const attachments = list(d.attachments,id,modern ? 128 : 25);
  const table_text = text(d.table_text, 18000);
  if (!(question_text || question_latex || attachments.length || table_text)) throw Error('Câu hỏi thiếu nội dung.');
  const options = modern ? Object.fromEntries(['A','B','C','D'].map(key=>
    [key,text(projectContentBlocks(structured.option_blocks?.[key] || []),6000)]))
    : fields(object(d.options ?? {}), {A:0, B:0, C:0, D:0}, 6000);
  const official_answer = text(d.official_answer,6000);
  const correct_answer = official_answer || text(d.correct_answer,6000);
  const solving_status = pick(d.solving_status,solvingLabels);
  const verification_status = pick(d.verification_status, verification) || (correct_answer ? 'reference' : 'unanswered');
  const research_status = pick(d.research_status, splits);
  if (verification_status === 'verified' && !correct_answer) throw Error('Câu đã xác minh cần có đáp án.');
  if (['holdout', 'validation'].includes(research_status) && verification_status !== 'verified') {
    throw Error('Validation và Holdout chỉ nhận câu đã xác minh.');
  }
  if (modern && d.scan_review==='approved' && (!reviewablePdfStructure({...d,...structured}) || d.math_validated!==true ||
    [d.shared_context,d.table_text].some(hasBrokenPdfGlyph))) throw Error('Cần đối chiếu ảnh và kiểm tra công thức trước khi duyệt.');
  if (modern && ['holdout','validation'].includes(research_status) && d.scan_review!=='approved') {
    throw Error('Cần duyệt bản dựng PDF trước khi đưa vào kiểm định.');
  }
  return {
    ...structured,
    ...(modern ? {scan_review:d.scan_review==='approved' ? 'approved' : 'pending',math_validated:d.scan_review==='approved'}
      : d.scan_review === 'pending' || d.scan_review === 'approved' ? {scan_review:d.scan_review} : {}),
    exam_id:id(d.exam_id), question_number:numberLabel(d.question_number, 40),
    question_type:pick(d.question_type, questionTypes), question_group_id:id(d.question_group_id),
    question_text, question_latex, options, shared_context:text(d.shared_context, 30000), table_text, attachments,
    correct_answer:modern && !correct_answer ? null : correct_answer,
    ...(Object.hasOwn(d,'official_answer') && {official_answer:official_answer || null}),
    ...(Object.hasOwn(d,'ai_answer') && {ai_answer:text(d.ai_answer,6000) || null}),
    ...(Object.hasOwn(d,'explanation') && {explanation:text(d.explanation,30000)}),
    ...(Object.hasOwn(d,'quick_solution') && {quick_solution:text(d.quick_solution,12000)}),
    ...(Object.hasOwn(d,'ai_verification_notes') && {ai_verification_notes:text(d.ai_verification_notes,6000)}),
    ...(['teamsoclo_crosscheck','independent_provider'].includes(d.ai_verification_mode) &&
      {ai_verification_mode:d.ai_verification_mode}),
    ...(['same_model','different_model','independent_provider','same_provider_model_unknown','solver_provider_unknown','reference_answer'].includes(d.ai_verification_method) &&
      {ai_verification_method:d.ai_verification_method}),
    ...(['openai','teamsoclo','claude','grok'].includes(d.ai_verifier_provider) && {ai_verifier_provider:d.ai_verifier_provider}),
    ...(typeof d.ai_verifier_model==='string' && /^[a-z0-9][a-z0-9._:-]{0,79}$/iu.test(d.ai_verifier_model) &&
      {ai_verifier_model:d.ai_verifier_model}),
    ...(solving_status && {solving_status}),
    reference_solution:text(d.reference_solution,30000),
    ...fields(d, taxonomy), difficulty:pick(d.difficulty, levels), tags:list(d.tags, x => text(x, 60)),
    required_knowledge:text(d.required_knowledge, 6000),
    source_name:text(d.source_name), source_url:url(d.source_url), source_page:numberLabel(d.source_page, 40),
    source_type:pick(d.source_type, sourceTypes), exam_year:numberLabel(d.exam_year, 12),
    answer_source:text(d.answer_source, 1200), verification_status, research_status,
    verification_notes:text(d.verification_notes, 6000), duplicate_status:pick(d.duplicate_status, duplicates),
    classification_status:Object.keys(taxonomy).some(key => Boolean(d[key]?.trim())) ? 'classified' : 'unclassified',
  };
}

export function fold(value) {
  return String(value ?? '').normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('đ', 'd').trim();
}
const words = value => fold(value).match(/[\p{L}\p{N}]+/gu) || [];
const normalize = value => String(value ?? '').normalize('NFKC').toLowerCase().trim()
  .replace(/\s+/gu, ' ').replace(/\s*([+−=*/^×÷<>])\s*/gu, '$1');

export async function fingerprints(row, context = {}) {
  const content = [row.question_text, row.question_latex, row.shared_context, row.table_text,
    context.shared_context, context.question_latex, context.table_text, ...Object.values(row.options)].map(normalize);
  const assets = [...row.attachments, ...(context.attachments || [])].sort();
  const exact = await hash(JSON.stringify([content, assets]));
  // Avoid grouping image-only questions or a number used solely as a label.
  const numeric = /(?<![\p{L}\p{N}_])\d+(?:[.,]\d+)?/gu;
  const basis = [content[0], content[1], content[2], content[3], content[4], content[5], content[6]].join(' ');
  const family = !basis.match(numeric) ? exact
    : await hash(JSON.stringify(content.map(value => value.replace(numeric, '#'))));
  return {exact, family};
}

export async function sourceFingerprint(row) {
  if (!row.source_page || !row.question_number) return '';
  const document = row.source_url || (row.source_name && row.exam_year && row.source_type
    ? [fold(row.source_name),row.exam_year,row.source_type].join(':') : '');
  return document ? 'source-' + await hash(JSON.stringify([document,row.source_page,row.question_number])) : '';
}

export function adjustFamilies(families, before, after) {
  for (const [rows, amount] of [[before, -1], [after, 1]]) {
    for (const row of rows) {
      if (!row || row.deleted_at || !row.family_hash || !row.research_status) continue;
      const stats = families.get(row.family_hash) || {};
      stats[row.research_status] = (stats[row.research_status] || 0) + amount;
      families.set(row.family_hash, stats);
    }
  }
  for (const data of families.values()) {
    if (Object.values(data).filter(value => value > 0).length > 1) {
      throw Error('Các câu trùng hoặc cùng họ chỉ được nằm trong một tập dữ liệu.');
    }
  }
}

export function bankMetrics(doc, direction) {
  if (!doc || doc.deleted_at) return {};
  if (!doc.question_id) return {exams:direction};
  return {
    questions:direction,
    [doc.verification_status === 'verified' ? 'verified' : 'unverified']:direction,
    ...(doc.correct_answer && {withAnswer:direction}),
    ...(['exact','similar'].includes(doc.duplicate_status) && {duplicates:direction}),
    ...(doc.classification_status === 'unclassified' && {unclassified:direction}),
    ...((doc.group_media || doc.attachments?.length || doc.table_text) && {withMedia:direction}),
  };
}

export function facets(row) {
  const media = row.attachments?.length || row.table_text || row.group_media;
  const filterRow = {...row, media:media ? 'yes' : 'no'};
  const values = ['exam_id', ...Object.keys(filters)]
    .filter(key => filterRow[key]).map(key => key + ':' + fold(filterRow[key]));
  const tokens = new Set(words([row.question_text, row.question_latex, row.shared_context,
    row.subject, row.topic, row.subtopic, row.question_pattern, row.source_name, ...(row.tags || [])].join(' ')));
  for (const token of [...tokens].slice(0, 420)) values.push('w:' + token.slice(0, 120));
  return values;
}

export function queryFacets(values) {
  const result = Object.keys(filters).concat('exam_id').filter(key => values[key])
    .map(key => key + ':' + fold(values[key]));
  return [...result, ...new Set(words(values.search).map(word => 'w:' + word.slice(0, 120)))];
}

export function validateImport(payload) {
  const input = Array.isArray(payload) ? {questions:payload} : object(payload);
  if (input.format && input.format !== 'gochocnho-research-v1') throw Error('Định dạng bản xuất chưa được hỗ trợ.');
  if (!Array.isArray(input.questions) || input.questions.length > limits.questions) {
    throw Error('Mỗi lượt nhập JSON hỗ trợ tối đa ' + limits.questions + ' câu.');
  }
  const valid = [], invalid = [];
  input.questions.forEach((row, i) => {
    try { valid.push({line:i+1, data:question(row)}); }
    catch (error) { invalid.push({line:i+1, message:error.message}); }
  });
  return {valid, invalid};
}
