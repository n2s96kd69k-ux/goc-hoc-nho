import {
  category, duplicates, levels, normalizeContentBlocks, normalizeOptionBlocks, projectContentBlocks,
  question, questionTypes, solvingLabels, sourceTypes, splits, taxonomy, verification,
} from './model.mjs?v=research-bank-management';
import {assetBlob, fileAsset} from './store-core.mjs?v=research-bank-management';
import {block, button, dialog, download, field, renderMath, renderMixedMath, saveButton, saveJson, status, submit} from './ui.js?v=research-bank-management';
import {
  optionLetters, originalImageIds, renderExtractionReview, renderQuestionContent, usesSourceImage, validateQuestionMath,
} from './content-render.js?v=pdf-rebuild';
import {hasBrokenPdfGlyph} from './pdf-content.mjs';
import {escapeHtml as esc} from '../utils.js';

import {tutorRequest} from '../vact/tutor-api.js?v=bank-layout';
import {renderTutorResult} from '../vact/tutor-result.js';

const area = (key,label,value,max) => field(key,label,value,{type:'textarea',wide:true,max});
const links = (label,key) => '<section class="research-wide"><strong>' + esc(label) +
  '</strong><div data-assets="' + key + '" class="research-attachments"></div></section>';
const form = content => '<form class="research-form">' + content + '</form>';
const hiddenId = row => row ? ' <small>' + esc(row.id) + '</small>' : '';

export async function showAssets(store, target, ids, access = 'download') {
  if (!target) return;
  target.replaceChildren();
  if (!ids.length) return;
  target.textContent = 'Đang tải tệp…';
  try {
    const files = await Promise.all(ids.map(async key=>{
      const metadata = await store.get('attachments',key);
      return access === 'inline' && metadata?.mime?.startsWith('image/') ? store.loadAsset(key) : metadata;
    }));
    if (!target.isConnected) return;
    target.replaceChildren();
    for (const file of files) {
      if (!file) continue;
      const blob = file.base64 ? assetBlob(file) : null;
      if (access === 'inline' && file.mime.startsWith('image/')) {
        const url = URL.createObjectURL(blob);
        const image = Object.assign(document.createElement('img'), {alt:file.name,className:'research-source-page'});
        image.onload = image.onerror = () => URL.revokeObjectURL(url);
        image.src = url;
        target.append(image);
      }
      const link = Object.assign(document.createElement('button'), {type:'button',className:'btn btn-soft btn-sm',textContent:file.name});
      link.onclick = async () => {
        link.disabled = true;
        try { download(blob || assetBlob(await store.loadAsset(file.id)),file.name); }
        catch (error) { link.after(document.createTextNode(' ' + error.message)); }
        finally { link.disabled = false; }
      };
      target.append(link);
    }
  } catch (error) { target.textContent = error.message; }
}

async function chosenAssets(form, initial = []) {
  const files = Array.from(form.elements.files?.files || []);
  if (files.length > 10) throw Error('Mỗi lần chọn tối đa 10 ảnh.');
  return [...initial, ...await Promise.all(files.map(file => fileAsset(file,'image')))];
}
function fileField() {
  return '<label class="research-wide"><span>Thêm ảnh hoặc ảnh bảng biểu</span><input name="files" type="file" multiple accept="image/png,image/jpeg,image/webp"></label>';
}
function detachField(current) {
  if (!current?.attachments?.length) return '';
  return '<label class="research-check research-wide"><input type="checkbox" name="detach"> Bỏ các tệp hiện gắn (bản cũ vẫn nằm trong lịch sử)</label>';
}
function editMath(node) {
  const form = node.querySelector('form');
  const latex = form.elements.question_latex;
  const preview = node.querySelector('[data-math]');
  const paint = () => { preview.replaceChildren(); void renderMath(preview, latex.value.trim()); };
  latex.addEventListener('input', paint);
  paint();
}

function jsonBlocks(row, options = false) {
  const content = JSON.stringify(row.content_blocks || [],null,2);
  const outputs = options ? area('option_blocks','Các khối phương án A–D (JSON)',
    JSON.stringify(row.option_blocks || Object.fromEntries(optionLetters.map(key=>[key,[]])),null,2),330000) : '';
  return '<fieldset class="research-wide research-form"><legend>Khối nội dung theo thứ tự đề gốc</legend>' +
    '<p class="research-wide">Mỗi khối dùng type là text, math, image, table hoặc line_break. Điền công thức vào latex, ' +
    'mã ảnh vào asset_id và các ô của bảng vào rows.</p>' +
    area('content_blocks','Các khối nội dung (JSON)',content,115000) + outputs +
    (row.source_image ? '<div class="research-wide">' + button('Chèn ảnh vùng đề gốc','use-source') + '</div>' : '') +
    '<div class="research-wide" data-structured-preview></div></fieldset>';
}

function readStructured(data) {
  let content,options;
  try {
    content = JSON.parse(data.content_blocks);
    if (Object.hasOwn(data,'option_blocks')) options = JSON.parse(data.option_blocks);
  } catch { throw Error('Kiểm tra cú pháp JSON của các khối nội dung và phương án.'); }
  return {content_blocks:normalizeContentBlocks(content),
    ...(options !== undefined && {option_blocks:normalizeOptionBlocks(options)})};
}

function attachmentLoader(store, initialAssets = []) {
  const files = new Map(initialAssets.map(asset=>[asset.id,asset]));
  return id=>files.get(id) || store.loadAsset(id);
}

function bindStructuredPreview(node,row,loadAsset,group = false) {
  const formNode = node.querySelector('form');
  const target = node.querySelector('[data-structured-preview]');
  const source = formNode.elements.content_blocks;
  const paint = ()=>{
    try {
      const draft = {...row,...readStructured(Object.fromEntries(new FormData(formNode))),
        extraction_status:'extracted'};
      void renderQuestionContent(target,group ? {} : draft,{shared:group ? draft : undefined,loadAsset});
    } catch (error) { target.textContent = error.message; }
  };
  source.addEventListener('input',paint);
  formNode.elements.option_blocks?.addEventListener('input',paint);
  const useSource = node.querySelector('[data-action="use-source"]');
  if (useSource) useSource.onclick = ()=>{
    let blocks;
    try { blocks = readStructured(Object.fromEntries(new FormData(formNode))).content_blocks; }
    catch {
      status(node.querySelector('.research-status'),'Sửa cú pháp JSON để chèn ảnh vào danh sách khối.',true);
      return;
    }
    if (blocks.some(block=>block.type==='image' && block.asset_id===row.source_image)) return;
    source.value = JSON.stringify([{type:'image',asset_id:row.source_image},...blocks],null,2);
    source.dispatchEvent(new Event('input',{bubbles:true}));
  };
  paint();
}

export function editExam(root, store, current, after, seed = {}) {
  const row = current || seed;
  const node = dialog(root, current ? 'Sửa bộ đề' : 'Tạo bộ đề', form(
    field('title','Tên bộ đề',row.title,{required:true,max:160}) + field('exam_type','Loại kỳ thi',row.exam_type) +
    field('exam_year','Năm thi',row.exam_year,{max:12}) + field('session','Đợt thi',row.session) +
    field('source_name','Nguồn tài liệu',row.source_name) + field('source_url','Đường dẫn nguồn',row.source_url,{type:'url',max:1200}) +
    field('source_type','Loại nguồn',row.source_type,{options:sourceTypes}) + area('notes','Ghi chú',row.notes,12000) +
    links('Tài liệu gốc','exam') + '<p class="research-wide">Chỉ lưu tài liệu bạn được phép sử dụng. Bạn có thể tải PDF sau khi lưu thông tin bộ đề.</p>' +
    '<label class="research-check research-wide"><input type="checkbox" name="practice_published"' +
    (row.practice_published ? ' checked' : '') + '> Mở bộ đề trong Luyện đề V-ACT. Tôi có quyền chia sẻ câu hỏi, hình và lời giải của bộ đề.</label>' +
    '<div class="research-wide">' + saveButton('Lưu bộ đề') + '</div>'));
  showAssets(store,node.querySelector('[data-assets]'),row.attachments || []);
  submit(node, async data => {
    const key = await store.saveRecord('exam_sets',{...row,...data,practice_published:Boolean(data.practice_published)}, current);
    node.close();
    await after(key,'Đã lưu bộ đề.');
  });
}

export function editGroup(root, store, current, examId, after, seed = {}, initialAssets = []) {
  const row = {...seed,...current};
  const structured = row.extraction_version === 3;
  const node = dialog(root,current ? 'Sửa dữ kiện chung' : 'Tạo nhóm dữ kiện',form(
    field('title','Tên nhóm',row.title,{required:true,wide:true}) + (structured ? jsonBlocks(row) :
      area('shared_context','Dữ kiện chung',row.shared_context,30000) +
      area('question_latex','Công thức LaTeX',row.question_latex,6000) + '<div class="research-wide research-math" data-math></div>' +
      area('table_text','Bảng biểu (TSV hoặc văn bản)',row.table_text,18000)) + links('Tệp đang gắn','group') +
    detachField(row) + fileField() + '<div class="research-wide">' + saveButton('Lưu nhóm') + '</div>'));
  if (structured) bindStructuredPreview(node,row,attachmentLoader(store,initialAssets),true);
  else editMath(node);
  showAssets(store,node.querySelector('[data-assets]'),row.attachments || [], 'inline');
  submit(node, async (data, fields) => {
    const assets = await chosenAssets(fields,initialAssets);
    const attachments = [...(data.detach ? [] : row.attachments || []), ...assets.map(asset => asset.id)];
    const value = {...row,...data,exam_id:examId,attachments};
    if (structured) {
      Object.assign(value,readStructured(data));
      value.shared_context = projectContentBlocks(value.content_blocks);
      value.question_latex = '';
      value.table_text = '';
      await validateQuestionMath({},value);
      if (value.content_blocks.some(block=>block.type !== 'line_break')) value.extraction_status = 'extracted';
    }
    await store.saveRecord('question_groups',value,current,assets);
    node.close();
    await after('Đã lưu dữ kiện chung.');
  });
}

export function editCategory(root, store, current, after) {
  const node = dialog(root,current ? 'Sửa chuyên đề' : 'Thêm chuyên đề',form(
    Object.entries(taxonomy).map(([key,label]) => field(key,label,current?.[key],{required:key==='subject'})).join('') +
    '<div class="research-wide">' + saveButton('Lưu chuyên đề') + '</div>'));
  submit(node, async data => {
    await store.saveRecord('categories',category(data),current);
    node.close();
    await after('Đã lưu chuyên đề.');
  });
}

export async function editQuestion(root, store, exam, current, after, seed = {}, initialAssets = []) {
  const groups = await store.listGroups(exam.id);
  if (!root.isConnected) return;
  const row = {...seed,...current};
  const official = Boolean(row.official_answer);
  const structured = row.extraction_version === 3;
  const loadAsset = attachmentLoader(store,initialAssets);
  const node = dialog(root,current ? 'Sửa câu hỏi' : 'Thêm câu hỏi',form(
    field('question_number','Số thứ tự',row.question_number,{max:40}) +
    field('question_type','Loại câu hỏi',row.question_type,{options:questionTypes}) +
    field('question_group_id','Nhóm dữ kiện chung',row.question_group_id,{options:Object.fromEntries(groups.map(g => [g.id,g.title])),wide:true}) +
    '<div class="research-wide" data-shared></div>' +
    (structured ? jsonBlocks(row,true) : area('question_text','Nội dung câu hỏi',row.question_text,30000) +
      area('question_latex','Công thức LaTeX',row.question_latex,6000) +
      '<div class="research-wide research-math" data-math></div>') +
    area('shared_context','Dữ kiện riêng',row.shared_context,30000) +
    (structured ? '' : area('table_text','Bảng biểu (TSV hoặc văn bản)',row.table_text,18000)) +
    links('Tệp đang gắn','question') + (initialAssets.length ? '<p class="research-wide">Vùng đã khoanh sẽ được lưu kèm ảnh gốc.</p>' : '') +
    detachField(row) + fileField() +
    '<fieldset class="research-wide research-form"><legend>Phương án và đáp án</legend>' +
    (structured ? '' : optionLetters.map(key => field('option_' + key,'Phương án ' + key,row.options?.[key],{max:6000})).join('')) +
    (official ? field('official_answer','Đáp án chính thức',row.official_answer,{max:6000})
      : field('correct_answer','Đáp án',row.correct_answer,{max:6000})) + field('answer_source','Nguồn đáp án',row.answer_source,{max:1200}) +
    area('reference_solution','Lời giải tham khảo',row.reference_solution,30000) + '</fieldset>' +
    '<fieldset class="research-wide research-form"><legend>Phân loại</legend>' +
    Object.entries(taxonomy).map(([key,label]) => field(key,label,row[key])).join('') +
    field('difficulty','Độ khó',row.difficulty,{options:levels}) + field('tags','Nhãn (phân cách bằng dấu phẩy)',row.tags?.join(', '),{max:1600}) +
    area('required_knowledge','Kiến thức cần có',row.required_knowledge,6000) + '</fieldset>' +
    '<fieldset class="research-wide research-form"><legend>Nguồn và kiểm định</legend>' +
    field('source_name','Nguồn tài liệu',row.source_name || exam.source_name) + field('source_url','Đường dẫn nguồn',row.source_url || exam.source_url,{type:'url',max:1200}) +
    field('source_type','Loại nguồn',row.source_type || exam.source_type,{options:sourceTypes}) +
    field('source_page','Trang nguồn',row.source_page,{max:40}) + field('exam_year','Năm thi',row.exam_year || exam.exam_year,{max:12}) +
    field('verification_status','Trạng thái xác minh',row.verification_status,{options:verification}) +
    field('research_status','Tập dữ liệu',row.research_status,{options:splits}) +
    area('verification_notes','Ghi chú xác minh',row.verification_notes,6000) +
    (structured ? '<div class="research-wide" data-extraction-review></div>' : '') +
    (structured || row.scan_review || row.verification_notes?.startsWith('Bản chữ trích từ PDF.') ?
      '<label class="research-check research-wide"><input name="scan_approved" type="checkbox"' +
      (row.scan_review === 'approved' ? ' checked' : '') + '> Đã đối chiếu công thức, hình và dữ kiện với đề gốc</label>' : '') +
    (current ? '<label class="research-check research-wide"><input type="checkbox" name="dismiss" '+(row.duplicate_status==='dismissed'?'checked':'')+'> Đánh dấu đã rà soát trùng lặp</label>' : '') +
    '</fieldset><div class="research-wide research-actions">' + saveButton('Lưu câu hỏi') + button('Dò câu trùng','check') +
    '</div><div data-matches class="research-wide"></div>'));
  if (structured) {
    bindStructuredPreview(node,row,loadAsset);
    renderExtractionReview(node.querySelector('[data-extraction-review]'),row);
  } else editMath(node);
  showAssets(store,node.querySelector('[data-assets="question"]'),row.attachments || [],'inline');
  const formNode = node.querySelector('form');
  const sharedTarget = node.querySelector('[data-shared]');
  function previewGroup() {
    const shared = groups.find(group => group.id === formNode.elements.question_group_id.value);
    if (shared) void renderQuestionContent(sharedTarget,{}, {shared,loadAsset});
    else sharedTarget.replaceChildren();
  }
  formNode.elements.question_group_id.onchange = previewGroup;
  previewGroup();
  const approved = formNode.elements.scan_approved;
  const reviewFields = new Set(['question_type','question_group_id','content_blocks','option_blocks','question_text','question_latex',
    'shared_context','table_text','correct_answer','official_answer','reference_solution','files','detach',...optionLetters.map(key=>'option_'+key)]);
  formNode.addEventListener('input',event=>{
    if (approved && reviewFields.has(event.target.name)) approved.checked = false;
  });
  async function normalize(data, attachments, allowApproval = true) {
    const shared = groups.find(group=>group.id===data.question_group_id);
    const approving = Boolean(allowApproval && data.scan_approved);
    const value = {...row,...data,exam_id:exam.id,attachments,tags:(data.tags || '').split(','),
      scan_review:approved ? approving ? 'approved' : 'pending' : undefined,
      duplicate_status:data.dismiss ? 'dismissed' : '',
      options:Object.fromEntries(optionLetters.map(key => [key,data['option_'+key]])),
    };
    if (official) value.correct_answer = data.official_answer;
    if (!official && data.correct_answer?.trim() !== (row.correct_answer || '') &&
        data.answer_source === row.answer_source && ['AI_SOLVER','AI_VERIFIED'].includes(row.answer_source)) {
      value.answer_source = data.correct_answer?.trim() ? 'MANUAL' : '';
      if (value.verification_status === row.verification_status) {
        value.verification_status = data.correct_answer?.trim() ? 'reference' : 'unanswered';
      }
    }
    if (structured) {
      Object.assign(value,readStructured(data));
      if (approving) {
        const hasContent = blocks=>Boolean(blocks.some(block=>block.type==='image') || projectContentBlocks(blocks));
        if (!hasContent(value.content_blocks) || (['choice','multi_choice','true_false'].includes(value.question_type) &&
            optionLetters.some(key=>!hasContent(value.option_blocks[key])))) throw Error('Bổ sung nội dung và đầy đủ phương án trước khi duyệt.');
        if (usesSourceImage(shared)) throw Error('Cần đối chiếu và cập nhật nhóm dữ kiện chung trước khi duyệt.');
        value.extraction_status = 'extracted';
        value.math_validated = true;
      }
    }
    if (approving) await validateQuestionMath(value,shared);
    return question(value);
  }
  node.querySelector('[data-action="check"]').onclick = async () => {
    const target = node.querySelector('[data-matches]');
    status(target,'Đang dò câu trùng…');
    try {
      const assets = await chosenAssets(formNode,initialAssets);
      const attachments = [...(formNode.elements.detach?.checked ? [] : row.attachments || []), ...assets.map(asset => asset.id)];
      const matches = await store.duplicateMatches(await normalize(Object.fromEntries(new FormData(formNode)),attachments,false));
      const others = matches.filter(value => value.id !== current?.id);
      target.innerHTML = others.length ? '<ul>' + others.map(value => {
        const snippet = usesSourceImage(value) || hasBrokenPdfGlyph(value.question_text) ? '' : value.question_text?.slice(0,180);
        const classification = value.match === 'similar' && value.same_source ? 'Cùng vị trí nguồn' : duplicates[value.match];
        return '<li><strong>' + esc(classification) + '</strong>' + (snippet ? ' · ' + esc(snippet) : '') +
          ' · ' + esc(value.source_name || value.exam_id) + ' ' + esc(value.source_page) + '</li>';
      }).join('') + '</ul>'
        : '<p>Chưa thấy câu trùng hoặc cùng cấu trúc trong kết quả dò.</p>';
    } catch (error) { status(target,error.message,true); }
  };
  const operationId = crypto.randomUUID();
  submit(node, async (data, fields) => {
    const assets = await chosenAssets(fields,initialAssets);
    const attachments = [...(data.detach ? [] : row.attachments || []), ...assets.map(asset => asset.id)];
    const value = await normalize(data,attachments);
    await store.saveQuestions([{id:current?.id,version:current?.version,value}],{assets,operationId});
    node.close();
    await after('Đã lưu câu hỏi.');
  });
}

export async function viewQuestion(root, store, row) {
  const shared = await store.get('question_groups',row.question_group_id);
  if (!root.isConnected) return;
  const node = dialog(root,'Câu hỏi ' + row.question_number,
    '<div data-question-content></div><div data-extraction-review></div>' +
    (row.source_image ? '<details data-question-original><summary>Xem ảnh đề gốc</summary><div></div></details>' : '') +
    (shared?.attachments?.length ? links('Tệp dữ kiện','shared') : '') +
    (row.attachments?.length ? links('Tệp câu hỏi','question') : '') +
    block('Đáp án đang dùng',row.correct_answer) + block('Đáp án chính thức',row.official_answer) +
    block('Đáp án AI',row.ai_answer) + block('Tiến trình AI',solvingLabels[row.solving_status]) +
    block('Lời giải AI',row.explanation) + block('Cách giải nhanh',row.quick_solution) +
    block('Lời giải tham khảo',row.reference_solution) +
    block('Nguồn', [row.source_name,row.source_page && 'Trang '+row.source_page].filter(Boolean).join(' · ')) +
    (/^https?:[/][/]/i.test(row.source_url) ? '<a target="_blank" rel="noopener noreferrer" href="' + esc(row.source_url) + '">Mở trang nguồn</a>' : '') +
    block('Nguồn đáp án',({AI_SOLVER:'AI Solver',AI_VERIFIED:'AI Solver và AI kiểm chứng',MANUAL:'Nhập thủ công',
      OFFICIAL:'Tài liệu gốc',OFFICIAL_PDF:'Tài liệu PDF gốc'})[row.answer_source] || row.answer_source) +
    block('Xác minh',verification[row.verification_status]) +
    block('Người xác minh',row.verified_by) + block('Ghi chú xác minh',row.verification_notes) +
    block('Ghi chú từ AI',row.ai_verification_notes === row.verification_notes ? '' : row.ai_verification_notes) +
    (row.scan_review === 'pending' ? '<p>Bản dựng đang chờ đối chiếu. Mở Sửa và xác nhận sau khi duyệt.</p>' : '') +
    (row.scan_review === 'approved' ? '<form class="research-form"><label class="research-check research-wide">' +
      '<input type="checkbox" name="paid" required> Đồng ý gửi câu hỏi, hình và dữ kiện chung đến nhà cung cấp AI Tutor.</label>' +
      '<div>' + saveButton('Giải bằng AI Tutor') + '</div></form><div data-bank-tutor></div>' : '') +
    '<p>Phiên bản ' + row.version + hiddenId(row) + '</p>');
  void renderQuestionContent(node.querySelector('[data-question-content]'),row,{shared,loadAsset:attachmentLoader(store)});
  renderExtractionReview(node.querySelector('[data-extraction-review]'),row);
  const original = node.querySelector('[data-question-original]');
  original?.addEventListener('toggle',()=>{
    if (original.open && !original.querySelector('div').hasChildNodes()) {
      void showAssets(store,original.querySelector('div'),originalImageIds(row),'inline');
    }
  });
  void showAssets(store,node.querySelector('[data-assets="shared"]'),shared?.attachments || []);
  void showAssets(store,node.querySelector('[data-assets="question"]'),row.attachments || [],
    row.extraction_version === 3 || usesSourceImage(row) ? 'download' : 'inline');
  for (const element of node.querySelectorAll('.research-text')) void renderMixedMath(element);
  if (row.scan_review === 'approved') {
    const controller = new AbortController();
    node.addEventListener('close',()=>controller.abort(),{once:true});
    submit(node,async data=>{
      if (!data.paid) return;
      const notice = node.querySelector('.research-status');
      status(notice,'AI Tutor đang đọc câu hỏi và hình gốc…');
      const result = await tutorRequest('solve',{bankQuestionId:row.id,engine:'CONNECTED',allowPaid:true,mode:'STANDARD'},controller.signal);
      if (!node.open) return;
      renderTutorResult(node.querySelector('[data-bank-tutor]'),result,{mode:'STANDARD'});
      status(notice,'Đã nhận lời giải.');
    });
  }
}

export function versionHistory(root, store, kind, row) {
  const node = dialog(root,'Lịch sử phiên bản','<ol class="research-list"></ol>' + button('Tải thêm','more'));
  const list = node.querySelector('ol'), more = node.querySelector('[data-action="more"]');
  let cursor;
  more.onclick = async () => {
    more.disabled = true;
    try {
      const result = await store.history(kind,row.id,cursor);
      cursor = result.cursor;
      for (const revision of result.rows) {
        const item = document.createElement('li');
        item.innerHTML = '<span>' + esc('Phiên bản '+revision.version+' · '+new Date(revision.saved_at).toLocaleString('vi-VN')) +
          '</span> ' + button('Tải bản ghi','download');
        item.querySelector('button').onclick = () => saveJson(revision,'phien-ban-'+revision.version);
        list.append(item);
      }
      if (!list.children.length) list.innerHTML = '<li>Chưa có bản trước.</li>';
      more.hidden = !cursor;
    } catch (error) { status(node.querySelector('.research-status'),error.message,true); }
    finally { more.disabled = false; }
  };
  more.click();
}
