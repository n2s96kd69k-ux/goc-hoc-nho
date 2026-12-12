import {
  category, duplicates, levels, question, questionTypes, sourceTypes, splits, taxonomy, verification,
} from './model.mjs?v=research-bank-layout';
import {assetBlob, fileAsset} from './store-core.mjs?v=research-bank-layout';
import {block, button, dialog, download, field, renderMath, renderMixedMath, saveButton, saveJson, status, submit, tableBlock} from './ui.js?v=research-bank-layout';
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

export function editExam(root, store, current, after, seed = {}) {
  const row = current || seed;
  const node = dialog(root, current ? 'Sửa bộ đề' : 'Tạo bộ đề', form(
    field('title','Tên bộ đề',row.title,{required:true,max:160}) + field('exam_type','Loại kỳ thi',row.exam_type) +
    field('exam_year','Năm thi',row.exam_year,{max:12}) + field('session','Đợt thi',row.session) +
    field('source_name','Nguồn tài liệu',row.source_name) + field('source_url','Đường dẫn nguồn',row.source_url,{type:'url',max:1200}) +
    field('source_type','Loại nguồn',row.source_type,{options:sourceTypes}) + area('notes','Ghi chú',row.notes,12000) +
    links('Tài liệu gốc','exam') + '<p class="research-wide">Chỉ lưu tài liệu bạn được phép sử dụng. Bạn có thể tải PDF sau khi lưu thông tin bộ đề.</p>' +
    '<div class="research-wide">' + saveButton('Lưu bộ đề') + '</div>'));
  showAssets(store,node.querySelector('[data-assets]'),row.attachments || []);
  submit(node, async data => {
    const key = await store.saveRecord('exam_sets',{...row,...data}, current);
    node.close();
    await after(key,'Đã lưu bộ đề.');
  });
}

export function editGroup(root, store, current, examId, after, seed = {}, initialAssets = []) {
  const row = {...seed,...current};
  const node = dialog(root,current ? 'Sửa dữ kiện chung' : 'Tạo nhóm dữ kiện',form(
    field('title','Tên nhóm',row.title,{required:true,wide:true}) + area('shared_context','Dữ kiện chung',row.shared_context,30000) +
    area('question_latex','Công thức LaTeX',row.question_latex,6000) + '<div class="research-wide research-math" data-math></div>' +
    area('table_text','Bảng biểu (TSV hoặc văn bản)',row.table_text,18000) + links('Tệp đang gắn','group') +
    detachField(row) + fileField() + '<div class="research-wide">' + saveButton('Lưu nhóm') + '</div>'));
  editMath(node);
  showAssets(store,node.querySelector('[data-assets]'),row.attachments || [], 'inline');
  submit(node, async (data, fields) => {
    const assets = await chosenAssets(fields,initialAssets);
    const attachments = [...(data.detach ? [] : row.attachments || []), ...assets.map(asset => asset.id)];
    await store.saveRecord('question_groups',{...data,exam_id:examId,attachments},current,assets);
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
  const node = dialog(root,current ? 'Sửa câu hỏi' : 'Thêm câu hỏi',form(
    field('question_number','Số thứ tự',row.question_number,{max:40}) +
    field('question_type','Loại câu hỏi',row.question_type,{options:questionTypes}) +
    field('question_group_id','Nhóm dữ kiện chung',row.question_group_id,{options:Object.fromEntries(groups.map(g => [g.id,g.title])),wide:true}) +
    '<div class="research-wide" data-shared></div>' +
    area('question_text','Nội dung câu hỏi',row.question_text,30000) + area('question_latex','Công thức LaTeX',row.question_latex,6000) +
    '<div class="research-wide research-math" data-math></div>' +
    area('shared_context','Dữ kiện riêng',row.shared_context,30000) +
    area('table_text','Bảng biểu (TSV hoặc văn bản)',row.table_text,18000) +
    links('Tệp đang gắn','question') + (initialAssets.length ? '<p class="research-wide">Vùng đã khoanh sẽ được lưu kèm ảnh gốc.</p>' : '') +
    detachField(row) + fileField() +
    '<fieldset class="research-wide research-form"><legend>Phương án và đáp án</legend>' +
    ['A','B','C','D'].map(key => field('option_' + key,'Phương án ' + key,row.options?.[key],{max:6000})).join('') +
    field('correct_answer','Đáp án',row.correct_answer,{max:6000}) + field('answer_source','Nguồn đáp án',row.answer_source,{max:1200}) +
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
    (row.scan_review || row.verification_notes?.startsWith('Bản chữ trích từ PDF.') ?
      '<label class="research-check research-wide"><input name="scan_approved" type="checkbox"' +
      (row.scan_review === 'approved' ? ' checked' : '') + '> Đã đối chiếu công thức, hình và dữ kiện với đề gốc</label>' : '') +
    (current ? '<label class="research-check research-wide"><input type="checkbox" name="dismiss" '+(row.duplicate_status==='dismissed'?'checked':'')+'> Đánh dấu đã rà soát trùng lặp</label>' : '') +
    '</fieldset><div class="research-wide research-actions">' + saveButton('Lưu câu hỏi') + button('Dò câu trùng','check') +
    '</div><div data-matches class="research-wide"></div>'));
  editMath(node);
  showAssets(store,node.querySelector('[data-assets="question"]'),row.attachments || [],'inline');
  const formNode = node.querySelector('form');
  const sharedTarget = node.querySelector('[data-shared]');
  function previewGroup() {
    const shared = groups.find(group => group.id === formNode.elements.question_group_id.value);
    sharedTarget.innerHTML = shared ? '<h4>' + esc(shared.title) + '</h4>' + block('Dữ kiện chung',shared.shared_context) +
      tableBlock(shared.table_text) + '<div class="research-math" data-group-math></div><div data-group-assets></div>' : '';
    if (!shared) return;
    renderMath(sharedTarget.querySelector('[data-group-math]'),shared.question_latex);
    showAssets(store,sharedTarget.querySelector('[data-group-assets]'),shared.attachments,'inline');
  }
  formNode.elements.question_group_id.onchange = previewGroup;
  previewGroup();
  function normalize(data, attachments) {
    const shared = groups.find(group=>group.id===data.question_group_id);
    const fields = [data.question_text,data.question_latex,data.shared_context,data.table_text,
      shared?.shared_context,shared?.question_latex,shared?.table_text,
      ...['A','B','C','D'].map(key=>data['option_'+key])];
    if (data.scan_approved && fields.some(value=>/[\uFFFD\u25A1\p{Co}]/u.test(value || ''))) {
      throw Error('Còn ký hiệu lỗi trong bản chép. Đối chiếu ảnh và sửa ký hiệu trước khi duyệt.');
    }
    const scan_review = formNode.elements.scan_approved ? data.scan_approved ? 'approved' : 'pending' : undefined;
    return question({...data,scan_review,exam_id:exam.id,attachments,tags:(data.tags || '').split(','),
      options:Object.fromEntries(['A','B','C','D'].map(key => [key,data['option_'+key]])),
      duplicate_status:data.dismiss ? 'dismissed' : '',
    });
  }
  node.querySelector('[data-action="check"]').onclick = async () => {
    const target = node.querySelector('[data-matches]');
    status(target,'Đang dò câu trùng…');
    try {
      const assets = await chosenAssets(formNode,initialAssets);
      const attachments = [...(formNode.elements.detach?.checked ? [] : row.attachments || []), ...assets.map(asset => asset.id)];
      const matches = await store.duplicateMatches(normalize(Object.fromEntries(new FormData(formNode)),attachments));
      const others = matches.filter(value => value.id !== current?.id);
      target.innerHTML = others.length ? '<ul>' + others.map(value =>
        '<li><strong>' + esc(value.match === 'similar' && value.same_source ? 'Cùng vị trí nguồn' : duplicates[value.match]) + '</strong> · ' + esc(value.question_text.slice(0,180)) +
        ' · ' + esc(value.source_name || value.exam_id) + ' ' + esc(value.source_page) + '</li>').join('') + '</ul>'
        : '<p>Chưa thấy câu trùng hoặc cùng cấu trúc trong kết quả dò.</p>';
    } catch (error) { status(target,error.message,true); }
  };
  const operationId = crypto.randomUUID();
  submit(node, async (data, fields) => {
    const assets = await chosenAssets(fields,initialAssets);
    const attachments = [...(data.detach ? [] : row.attachments || []), ...assets.map(asset => asset.id)];
    const value = normalize(data,attachments);
    await store.saveQuestions([{id:current?.id,version:current?.version,value}],{assets,operationId});
    node.close();
    await after('Đã lưu câu hỏi.');
  });
}

export async function viewQuestion(root, store, row) {
  const shared = await store.get('question_groups',row.question_group_id);
  if (!root.isConnected) return;
  const node = dialog(root,'Câu hỏi ' + row.question_number,
    (shared ? '<section class="research-shared"><h3>' + esc(shared.title) + '</h3>' + block('Dữ kiện chung',shared.shared_context) +
      tableBlock(shared.table_text) + '<div class="research-math" data-group-math></div>' + links('Tệp dữ kiện','shared') + '</section>' : '') +
    links('Tệp câu hỏi','question') + block('Nội dung',row.question_text) + '<div class="research-math" data-math></div>' +
    block('Dữ kiện riêng',row.shared_context) + tableBlock(row.table_text) +
    Object.entries(row.options).map(([key,value]) => block(key,value)).join('') +
    block('Đáp án',row.correct_answer) + block('Lời giải tham khảo',row.reference_solution) +
    block('Nguồn', [row.source_name,row.source_page && 'Trang '+row.source_page].filter(Boolean).join(' · ')) +
    (/^https?:[/][/]/i.test(row.source_url) ? '<a target="_blank" rel="noopener noreferrer" href="' + esc(row.source_url) + '">Mở trang nguồn</a>' : '') +
    block('Nguồn đáp án',row.answer_source) + block('Xác minh',verification[row.verification_status]) +
    block('Người xác minh',row.verified_by) + block('Ghi chú',row.verification_notes) +
    (row.scan_review === 'pending' ? '<p>Bản dựng đang chờ đối chiếu. Mở Sửa và xác nhận sau khi duyệt.</p>' : '') +
    (row.scan_review === 'approved' ? '<form class="research-form"><label class="research-check research-wide">' +
      '<input type="checkbox" name="paid" required> Đồng ý gửi câu hỏi, hình và dữ kiện chung đến nhà cung cấp AI Tutor.</label>' +
      '<div>' + saveButton('Giải bằng AI Tutor') + '</div></form><div data-bank-tutor></div>' : '') +
    '<p>Phiên bản ' + row.version + hiddenId(row) + '</p>');
  renderMath(node.querySelector('[data-math]'),row.question_latex);
  renderMath(node.querySelector('[data-group-math]'),shared?.question_latex);
  showAssets(store,node.querySelector('[data-assets="shared"]'),shared?.attachments || [],'inline');
  showAssets(store,node.querySelector('[data-assets="question"]'),row.attachments,'inline');
  for (const element of node.querySelectorAll('.research-text,td')) renderMixedMath(element);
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
