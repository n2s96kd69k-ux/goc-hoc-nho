import {getAccountAccess,getCurrentUser} from '../cloud.js';
import {escapeHtml as esc} from '../utils.js';
import {requestVactAi} from '../vact-ai-api.js';
import {duplicates} from './model.mjs';
import {openPdf,captureRegion} from './pdf.js';
import {button,dialog,field,saveButton,status,submit} from './ui.js';

const bankApi = 'https://dark-tooth-7030.n2s96kd69k.workers.dev/api/research/bank-ai';
const errors = {
  'not-found':'Cập nhật Cloudflare Worker để sử dụng GPT ở Bước 1.',
  'bank-ai-disabled':'Chưa có khóa OpenAI. Mở Cấu hình GPT để kết nối.',
  'ai-config-key':'Worker chưa mở được khóa OpenAI đã lưu.',
  'bank-ai-key':'OpenAI từ chối khóa hoặc quyền dùng mô hình.',
  'bank-ai-quota':'OpenAI đang giới hạn lượt gọi hoặc khóa đã hết số dư.',
  'bank-ai-limit':'Đã dùng hết lượt GPT hôm nay. Hạn mức làm mới lúc 0 giờ Việt Nam.',
  'bank-ai-incomplete':'GPT chưa trả đủ nội dung. Hãy thử lại với ít trang hoặc từ khóa cụ thể hơn.',
  'bank-ai-timeout':'GPT phản hồi quá lâu. Hãy thử lại với ít trang hơn.',
  'invalid-request':'Dữ liệu tìm kiếm hoặc các trang PDF chưa hợp lệ.',
  'admin-required':'Cần quyền quản trị viên.',
};

async function bankRequest(action='', payload, signal) {
  const user = getCurrentUser();
  if (!user) throw Error('Phiên đăng nhập đã hết hạn.');
  const token = await user.getIdToken();
  if (getCurrentUser() !== user) throw Error('Tài khoản đã thay đổi.');
  let response;
  try {
    response = await fetch(bankApi + (action ? '/' + action : ''),{
      method:payload ? 'POST' : 'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:payload ? JSON.stringify(payload) : undefined,
      signal:AbortSignal.any([signal,AbortSignal.timeout(95000)]),cache:'no-store',
    });
  } catch { throw Error('Chưa kết nối được máy chủ GPT.'); }
  const data = await response.json().catch(()=>null);
  if (getCurrentUser() !== user) throw Error('Tài khoản đã thay đổi.');
  if (!response.ok || !data?.ok) {
    throw Error(errors[data?.error] || errors[response.status === 404 ? 'not-found' : ''] || 'GPT chưa xử lý được yêu cầu.');
  }
  return data.result;
}

export function bankAiSettings(root) {
  const request = new AbortController();
  const owner = getAccountAccess()?.owner;
  const node = dialog(root,'Cấu hình GPT','<p data-summary></p>' +
    (owner ? '<form class="research-form" autocomplete="off" hidden>' +
      '<label><span>Khóa OpenAI API</span><input type="password" name="apiKey" maxlength="512" autocomplete="new-password" required></label>' +
      '<div>' + saveButton('Lưu khóa OpenAI') + '</div></form>' : '<p>Chủ hệ thống quản lý khóa OpenAI.</p>'),
    ()=>request.abort());
  const summary = node.querySelector('[data-summary]'), notice = node.querySelector('.research-status');
  async function show() {
    status(notice,'Đang tải cấu hình…');
    const config = await bankRequest('',undefined,request.signal);
    if (!node.open) return;
    summary.textContent = (config.configured ? 'Đã có khóa OpenAI.' : 'Chưa có khóa OpenAI.') +
      ' Tìm đề và quét PDF dùng chung ' + config.limit + ' lượt GPT mỗi ngày.';
    if (config.managedByWorker) summary.textContent += ' Khóa do Cloudflare Worker quản lý.';
    else if (owner) summary.textContent += ' Khóa này dùng chung với Quản lý → AI nhận dạng chữ.';
    if (owner) node.querySelector('form').hidden = config.managedByWorker;
    status(notice,'');
  }
  if (owner) submit(node,async ({apiKey},form)=>{
    form.elements.apiKey.value = '';
    await requestVactAi('ai-settings',{type:'application/json',signal:request.signal,
      body:JSON.stringify({action:'save-key',provider:'openai',apiKey:apiKey.trim()})});
    await show();
    if (node.open) status(notice,'Đã lưu khóa OpenAI.');
  });
  void show().catch(error=>{ if (node.open) status(notice,error.message,true); });
}

export function bankAiSearch(root, openExam) {
  const request = new AbortController();
  const node = dialog(root,'Tìm đề bằng GPT','<form class="research-form">' +
    field('query','Kỳ thi, năm hoặc chủ đề','',{type:'search',required:true,max:300}) +
    '<div>' + saveButton('Tìm nguồn đề') + '</div></form>' +
    '<p>Tìm nguồn công khai bằng OpenAI. Mở nguồn để kiểm tra hoặc lưu link vào một bộ đề mới.</p>' +
    '<ul class="research-list" data-sources></ul>',()=>request.abort());
  const list = node.querySelector('[data-sources]'), notice = node.querySelector('.research-status');
  submit(node,async ({query})=>{
    list.replaceChildren();
    status(notice,'GPT đang tìm nguồn đề…');
    const {sources} = await bankRequest('search',{query},request.signal);
    if (!node.open) return;
    sources.forEach((source,index)=>{
      const row = document.createElement('li');
      row.innerHTML = '<div><strong>' + esc(source.title) + '</strong><small>' + esc(source.host) +
        '</small></div><div class="research-actions"><a class="btn btn-soft btn-sm" href="' + esc(source.url) +
        '" target="_blank" rel="noopener noreferrer">Mở nguồn</a>' +
        button('Tạo bộ đề từ nguồn này','use-source','data-source="' + index + '"') + '</div>';
      list.append(row);
    });
    status(notice,sources.length ? 'Tìm thấy ' + sources.length + ' nguồn có trích dẫn.' : 'Chưa tìm thấy nguồn đề phù hợp.');
    list.onclick = ({target})=>{
      const control = target.closest('[data-source]');
      if (!control) return;
      const chosen = sources[Number(control.dataset.source)];
      node.close();
      openExam({title:chosen.title,source_name:chosen.host,source_url:chosen.url});
    };
  });
}

export function bankAiPdf(root,store,exam,after) {
  const request = new AbortController();
  let prepared, opened, currentFile, originalUrl, locked = false, committing = false;
  const node = dialog(root,'Quét PDF bằng GPT',
    '<form class="research-form">' +
    (!exam ? field('title','Tên bộ đề mới','',{required:true,wide:true}) : '<p class="research-wide">Bộ đề ' + esc(exam.title) + '</p>') +
    '<label class="research-wide"><span>Tệp PDF (tối đa 5 MB)</span><input type="file" accept="application/pdf,.pdf" required></label>' +
    '<label><span>Từ trang</span><input name="start" type="number" min="1" value="1" required></label>' +
    '<label><span>Đến trang</span><input name="end" type="number" min="1" placeholder="Đến hết tệp"></label>' +
    '<label class="research-check research-wide"><input name="rights" type="checkbox" required> Tôi có quyền dùng tài liệu và đồng ý gửi ảnh các trang đã chọn đến OpenAI.</label>' +
    '<div class="research-wide"><p>Để trống ô Đến trang để quét đến hết tệp. Mỗi lần chọn tối đa 30 trang. OpenAI xử lý theo nhóm trang, mỗi nhóm dùng một lượt GPT.</p>' +
    '<div class="research-actions">' + saveButton('Quét các trang đã chọn') + button('Nhập các câu đã chọn','import','disabled') +
    '</div></div></form><p data-original></p><div data-preview></div>',()=>{
      request.abort();
      if (opened) void opened.close().catch(()=>{});
      if (originalUrl) URL.revokeObjectURL(originalUrl);
    });
  const form = node.querySelector('form'), file = form.querySelector('input[type=file]'), notice = node.querySelector('.research-status');
  const preview = node.querySelector('[data-preview]'), confirm = node.querySelector('[data-action=import]');
  const clear = ()=>{
    prepared = null;
    confirm.disabled = true;
    preview.replaceChildren();
  };
  form.oninput = event=>{
    if (locked) return;
    clear();
    if (event.target !== file) return;
    if (originalUrl) URL.revokeObjectURL(originalUrl);
    originalUrl = null;
    node.querySelector('[data-original]').replaceChildren();
    if (!exam && file.files[0]) {
      form.elements.title.value = file.files[0].name.replace(/\.pdf$/i,'').slice(0,160);
    }
  };
  function setLocked(value) {
    locked = value;
    for (const control of form.elements) control.disabled = value || committing;
    for (const control of preview.querySelectorAll('input')) control.disabled = value || committing;
    confirm.disabled = value || !prepared?.rows.length;
  }
  submit(node,async data=>{
    if (committing) return;
    clear();
    const selected = file.files[0], start = Number(data.start);
    if (!selected || !data.rights) throw Error('Chọn tệp và xác nhận quyền sử dụng.');
    setLocked(true);
    try {
      status(notice,'Đang mở PDF và chuẩn bị ảnh…');
      if (selected !== currentFile) {
        if (opened) await opened.close();
        opened = null;
        currentFile = null;
        const next = await openPdf(selected);
        if (!node.open) { await next.close(); return; }
        opened = next;
        currentFile = selected;
      }
      if (!originalUrl) {
        originalUrl = URL.createObjectURL(selected);
        const link = Object.assign(document.createElement('a'),{href:originalUrl,target:'_blank',
          rel:'noopener noreferrer',textContent:'Mở PDF gốc · ' + opened.pages + ' trang'});
        node.querySelector('[data-original]').append(link);
      }
      const end = data.end ? Number(data.end) : opened.pages;
      if (end > opened.pages || start > opened.pages) throw Error('PDF chỉ có ' + opened.pages + ' trang.');
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<1 || end<start || end-start>=30) {
        throw Error('Chọn tối đa 30 trang PDF liên tiếp.');
      }
      const canvas = document.createElement('canvas'), warnings = [], questions = [];
      let previousPage;
      for (let first=start; first<=end;) {
        const last = Math.min(first+2,end), through = last < end ? last-1 : last;
        const pages = previousPage ? [previousPage] : [];
        for (let number=first+pages.length; number<=last; number++) {
          await opened.render(number,canvas);
          if (!node.open) return;
          const {base64:jpeg} = await captureRegion(canvas,{x:0,y:0,width:canvas.width,height:canvas.height},number);
          pages.push({number,jpeg});
        }
        status(notice,'GPT đang đọc trang ' + first + '–' + last + ' / ' + end + '…');
        const result = await bankRequest('scan',{pages,through,authorized:true},request.signal);
        if (!node.open) return;
        warnings.push(...result.warnings);
        questions.push(...result.questions);
        if (last === end) break;
        previousPage = pages.at(-1);
        first = last;
      }
      const original = opened.original, draftId = 'gpt-pdf-import', title = data.title?.trim();
      const payload = {
        attachments:[original],
        ...(exam ? {} : {exam_sets:[{id:draftId,title,source_name:original.name,attachments:[original.id]}]}),
        questions:questions.map(({review_note,...row})=>({...row,exam_id:draftId,source_name:original.name,
          source_url:exam?.source_url || '',attachments:[original.id],
          correct_answer:row.correct_answer.trim(),answer_source:row.correct_answer.trim() ? 'GPT chép từ ' + original.name : '',
          verification_status:row.correct_answer.trim() ? 'reference' : 'unanswered',verification_notes:review_note,
          research_status:'research'})),
      };
      const resultRows = await store.prepareImport(payload,exam?.id);
      if (!node.open) return;
      prepared = {...resultRows,operationId:crypto.randomUUID()};
      preview.innerHTML = '<h3>' + prepared.rows.length + ' câu để duyệt</h3><div class="research-list">' +
        prepared.rows.map(({line,value,match})=>'<div><label class="research-check"><input type="checkbox" value="' + line +
          '"' + (match || value.verification_notes ? '' : ' checked') + '> <strong>Câu ' +
          esc(value.question_number || String(line)) + ' · Trang ' + esc(value.source_page) + '</strong></label>' +
          '<div class="research-text">' + esc([value.shared_context,value.question_text,value.question_latex,value.table_text,
            ...Object.entries(value.options).filter(([,text])=>text).map(([key,text])=>key + '. ' + text),
            value.correct_answer && 'Đáp án tham khảo: ' + value.correct_answer,
            value.verification_notes,duplicates[match]].filter(Boolean).join('\n')) + '</div></div>').join('') + '</div>' +
        '<ul>' + [...new Set(warnings),...prepared.invalid.map(row=>'Câu ' + row.line + ' · ' + row.message)]
          .map(warning=>'<li>'+esc(warning)+'</li>').join('') + '</ul>';
      status(notice,prepared.rows.length ? 'Chọn những câu đã kiểm tra để nhập.' : 'Chưa có câu hỏi hợp lệ trong các trang đã quét.');
    } finally {
      setLocked(false);
    }
  });
  confirm.onclick = async ()=>{
    if (locked || !prepared) return;
    const picked = new Set([...preview.querySelectorAll('input:checked')].map(control=>Number(control.value)));
    const rows = prepared.rows.filter(row=>picked.has(row.line));
    if (!rows.length) { status(notice,'Chọn ít nhất một câu để nhập.',true); return; }
    setLocked(true);
    status(notice,'Đang nhập các câu đã chọn…');
    try {
      const original = opened.original;
      if (exam) {
        const latest = await store.get('exam_sets',exam.id);
        if (!latest || latest.deleted_at) throw Error('Bộ đề đã bị xóa.');
        if (!latest.attachments.includes(original.id)) {
          await store.saveRecord('exam_sets',{...latest,attachments:[...latest.attachments,original.id]},latest,[original]);
        }
      }
      committing = true;
      await store.commitImport({...prepared,rows,...(exam ? {assets:[]} : {})},(count,total)=>{
        status(notice,'Đã lưu ' + count + '/' + total + ' câu…');
      });
      node.close();
      await after(exam?.id || prepared.exams[0].id,'Đã nhập ' + rows.length + ' câu từ PDF.');
    } catch (error) { status(notice,error.message,true); }
    finally { setLocked(false); }
  };
}
