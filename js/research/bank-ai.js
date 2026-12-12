import {getCurrentUser} from '../cloud.js';
import {escapeHtml as esc} from '../utils.js';
import {limits} from './model.mjs';
import {openPdf,captureRegion,captureSourcePage} from './pdf.js?v=research-scan-review';
import {readPdfLayout} from './pdf-drafts.js?v=research-bank-layout';
import {renderScanReview} from './scan-review.js?v=research-scan-filter';
import {fileAsset} from './store-core.mjs?v=research-bank-layout';
import {openWord} from '../vact/document-render.js?v=research-documents';

async function openScanDocument(file, signal) {
  if (/\.pdf$/i.test(file.name)) return openPdf(file);
  if (!/\.docx$/i.test(file.name)) throw Error('Chọn PDF hoặc Word (.docx). Với tệp .doc, hãy lưu thành .docx hoặc PDF trong Word.');
  const original = await fileAsset(file,'word');
  const doc = await openWord(await file.arrayBuffer(),signal,{maxExpandedBytes:200*1024*1024});
  return {
    original,pages:doc.pages,async close(){doc.close();},
    async render(number,canvas) {
      const {blob,width,height} = await doc.render(number);
      const image = await createImageBitmap(blob);
      try {
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(image,0,0);
      } finally {image.close();}
    },
  };
}
import {button,dialog,field,saveButton,status,submit} from './ui.js?v=research-bank-layout';

const bankApi = 'https://dark-tooth-7030.n2s96kd69k.workers.dev/api/research/bank-ai';
const searchProviderLabels = {openai:'ChatGPT / OpenAI',teamsoclo:'TeamSoclo / GPT'};
const networkDetails = {dns:'lỗi DNS',tls:'lỗi HTTPS',header:'định dạng khóa',reset:'kết nối bị ngắt',unreachable:'máy chủ không tới được'};
const errors = {
  'not-found':'Cập nhật Cloudflare Worker để sử dụng GPT ở Bước 1.',
  'bank-ai-disabled':'Chưa có khóa cho tác vụ này. Chủ hệ thống có thể thêm ở Quản lý → API AI.',
  'bank-ai-provider-changed':'Nhà cung cấp vừa đổi. Mở lại hộp quét PDF để kiểm tra và xác nhận nơi nhận ảnh.',
  'bank-ai-search-provider-changed':'Nhà cung cấp vừa đổi. Mở lại hộp tìm đề để xem cấu hình mới.',
  'bank-ai-search-inactive':'Chọn nhà cung cấp tìm đề trong Quản lý → API AI → API dùng trong Nghiên Cứu.',
  'bank-ai-search-unsupported':'Chọn TeamSoclo / GPT hoặc ChatGPT / OpenAI ở Quản lý → API AI để tìm đề web.',
  'ai-config-key':'Worker chưa mở được khóa API đã lưu.',
  'bank-ai-key':'Nhà cung cấp từ chối khóa hoặc quyền dùng mô hình.',
  'bank-ai-quota':'Nhà cung cấp đang giới hạn lượt gọi. Thử lại sau.',
  'bank-ai-credits':'Tài khoản API đã hết số dư hoặc chạm hạn mức chi tiêu. Kiểm tra Billing của nhà cung cấp.',
  'bank-ai-model':'Nhà cung cấp từ chối mô hình hoặc công cụ tìm kiếm web. Kiểm tra quyền truy cập của dự án API.',
  'bank-ai-region':'Nhà cung cấp không phục vụ khu vực mà Worker gửi yêu cầu.',
  'bank-ai-upstream-request':'Nhà cung cấp từ chối cấu hình yêu cầu. Mã bên dưới giúp đối chiếu trong nhật ký.',
  'bank-ai-provider':'Máy chủ GPT chưa trả được kết quả.',
  'bank-ai-connect':'Worker chưa kết nối được với nhà cung cấp AI.',
  'bank-ai-redirect':'Nhà cung cấp trả về chuyển hướng. Worker dừng yêu cầu để bảo vệ khóa API.',
  'bank-ai-response-format':'Nhà cung cấp AI trả dữ liệu sai định dạng.',
  'request-too-large':'Dữ liệu gửi để xử lý vượt quá giới hạn.',
  'database-error':'Worker gặp lỗi khi đọc hoặc cập nhật dữ liệu của tác vụ.',
  'service-auth-failed':'Worker chưa kết nối được với Firebase.',
  'configuration-error':'Worker thiếu cấu hình máy chủ.',
  'unauthenticated':'Phiên đăng nhập đã hết hạn.',
  'bank-ai-limit':'Đã dùng hết lượt GPT hôm nay. Hạn mức làm mới lúc 0 giờ Việt Nam.',
  'bank-ai-incomplete':'GPT trả kết quả thiếu hoặc sai định dạng.',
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
    const code = Object.hasOwn(errors,data?.error) ? data.error
      : response.status === 404 ? 'not-found' : 'bank-ai-provider';
    const details = [];
    if (Object.hasOwn(searchProviderLabels,data?.provider)) details.push(searchProviderLabels[data.provider]);
    if (['responses','chat-completions'].includes(data?.endpoint)) details.push(data.endpoint);
    if (Object.hasOwn(networkDetails,data?.network)) details.push(networkDetails[data.network]);
    if (Number.isSafeInteger(data?.upstreamStatus) && data.upstreamStatus >= 100 && data.upstreamStatus <= 599) {
      details.push('HTTP ' + data.upstreamStatus);
    }
    if (typeof data?.requestId === 'string' && /^[A-Za-z0-9_-]{6,100}$/.test(data.requestId)) details.push('Mã ' + data.requestId);
    details.push('Worker ' + response.status,code);
    if (data?.error === 'bank-ai-provider' && !['v2','v3','v4','v5','v6'].includes(data.diagnostics)) details.push('chưa có chẩn đoán v2');
    throw Object.assign(Error(errors[code] + ' (' + details.join(' · ') + ')'),{code});
  }
  return data.result;
}

export function bankAiSearch(root, openExam) {
  const request = new AbortController();
  let provider;
  const node = dialog(root,'Tìm đề bằng GPT','<form class="research-form">' +
    field('query','Kỳ thi, năm hoặc chủ đề','',{type:'search',required:true,max:300}) +
    '<div>' + saveButton('Tìm nguồn đề') + '</div></form>' +
    '<p data-search-provider>Đang tải nhà cung cấp từ Quản lý → API AI…</p>' +
    '<div class="research-actions" data-web-fallback hidden>' +
      '<a class="btn btn-soft btn-sm" target="_blank" rel="noopener noreferrer">Tìm bằng Google</a></div>' +
    '<ul class="research-list" data-sources></ul>',()=>request.abort());
  const list = node.querySelector('[data-sources]'), notice = node.querySelector('.research-status');
  const fallback = node.querySelector('[data-web-fallback]');
  const queryField = node.querySelector('[name="query"]');
  const searchButton = node.querySelector('[type="submit"]');
  const providerNotice = node.querySelector('[data-search-provider]');
  searchButton.disabled = true;
  void bankRequest('',undefined,request.signal).then(config=>{
    if (!node.open) return;
    if (!Object.hasOwn(config,'searchProvider')) throw Error('Cập nhật Cloudflare Worker để tìm đề bằng cấu hình API AI.');
    if (!config.searchProvider) throw Error(errors['bank-ai-search-inactive']);
    if (!Object.hasOwn(searchProviderLabels,config.searchProvider)) throw Error(errors['bank-ai-search-unsupported']);
    if (!config.searchConfigured) throw Error(errors['bank-ai-disabled']);
    provider = config.searchProvider;
    providerNotice.textContent = 'Tìm nguồn công khai qua ' + searchProviderLabels[provider] + '. Mở nguồn để kiểm tra hoặc tạo bộ đề.';
    fallback.hidden = true;
    searchButton.disabled = false;
  }).catch(error=>{
    if (!node.open) return;
    providerNotice.textContent = error.message;
    if (queryField.value.trim()) showFallback(queryField.value);
  });
  queryField.addEventListener('input',()=>{
    if (!provider && queryField.value.trim()) showFallback(queryField.value);
    else fallback.hidden = true;
    status(notice,'');
  });
  const sameQuery = query => node.open && queryField.value === query;
  function showFallback(query) {
    const url = new URL('https://www.google.com/search');
    url.searchParams.set('q',query.trim());
    fallback.querySelector('a').href = url.href;
    fallback.hidden = false;
  }
  submit(node,async ({query})=>{
    if (!provider) return;
    list.replaceChildren();
    fallback.hidden = true;
    status(notice,'GPT đang tìm nguồn đề…');
    let sources;
    try {
      ({sources} = await bankRequest('search',{query,provider},request.signal));
    } catch (error) {
      if (!sameQuery(query)) return;
      showFallback(query);
      throw error;
    }
    if (!sameQuery(query)) return;
    sources.forEach((source,index)=>{
      const row = document.createElement('li');
      row.innerHTML = '<div><strong>' + esc(source.title) + '</strong><small>' + esc(source.host) +
        '</small></div><div class="research-actions"><a class="btn btn-soft btn-sm" href="' + esc(source.url) +
        '" target="_blank" rel="noopener noreferrer">Mở nguồn</a>' +
        button('Tạo bộ đề từ nguồn này','use-source','data-source="' + index + '"') + '</div>';
      list.append(row);
    });
    if (!sources.length) showFallback(query);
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
  let prepared, opened, currentFile, originalUrl, scanProvider, providerLabel, scanLayout, disposePreview, locked = false, committing = false;
  const node = dialog(root,'Quét PDF / Word bằng GPT',
    '<form class="research-form">' +
    (!exam ? field('title','Tên bộ đề mới','',{required:true,wide:true}) : '<p class="research-wide">Bộ đề ' + esc(exam.title) + '</p>') +
    '<label class="research-wide"><span>Tệp PDF hoặc Word (.docx), tối đa 100 MB</span><input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required></label>' +
    '<label><span>Từ trang</span><input name="start" type="number" min="1" value="1" required></label>' +
    '<label><span>Đến trang</span><input name="end" type="number" min="1" placeholder="Đến hết tệp"></label>' +
    '<label class="research-check research-wide"><input name="rights" type="checkbox" required disabled><span data-scan-consent>Đang xác định nhà cung cấp quét tài liệu…</span></label>' +
    '<div class="research-wide"><p>Để trống ô Đến trang để quét đến hết tệp. GPT đọc tối đa 3 trang mỗi lượt và tự thử nhóm nhỏ hơn khi kết quả bị thiếu. Trang lỗi có bản nháp từ lớp chữ nếu đọc được. Web tiếp tục quét các trang sau từ ảnh.</p>' +
    '<div class="research-actions">' + saveButton('Quét các trang đã chọn') + button('Nhập các câu đã chọn','import','disabled') +
    '</div></div></form><p data-original></p><div data-preview></div>',()=>{
      request.abort();
      disposePreview?.();
      if (opened) void opened.close().catch(()=>{});
      if (originalUrl) URL.revokeObjectURL(originalUrl);
    });
  const form = node.querySelector('form'), file = form.querySelector('input[type=file]'), notice = node.querySelector('.research-status');
  const preview = node.querySelector('[data-preview]'), confirm = node.querySelector('[data-action=import]');
  const scan = form.querySelector('[type=submit]'), rights = form.elements.rights;
  const consent = node.querySelector('[data-scan-consent]');
  scan.disabled = true;
  void bankRequest('',undefined,request.signal).then(config=>{
    if (!node.open) return;
    if (config.scanProvider === null) throw Error('Chọn nhà cung cấp quét tài liệu trong Quản lý → API AI → API dùng trong Nghiên Cứu.');
    const provider = config.scanProvider || 'openai';
    providerLabel = provider === 'teamsoclo' ? 'TeamSoclo / GPT' : 'OpenAI';
    if (!(config.scanConfigured ?? config.configured)) throw Error('Chưa có khóa ' + providerLabel + ' để quét tài liệu. Thêm khóa trong Quản lý → API AI.');
    scanProvider = provider;
    scanLayout = config.scanLayout===2;
    consent.textContent = 'Tôi có quyền dùng tài liệu và đồng ý gửi ảnh các trang đã chọn đến ' + providerLabel + '.';
    rights.disabled = scan.disabled = false;
    if (!scanLayout) status(notice,'Worker hiện tại hỗ trợ quét cơ bản. Cập nhật Worker để dựng công thức, nhóm dữ kiện và cắt hình.');

  }).catch(error=>{
    if (!node.open) return;
    consent.textContent = 'Cần kết nối API AI để quét tài liệu.';
    status(notice,error.message,true);
  });

  const clear = ()=>{
    disposePreview?.();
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
      form.elements.title.value = file.files[0].name.replace(/\.(pdf|docx)$/i,'').slice(0,160);
    }
  };
  function setLocked(value) {
    locked = value;
    for (const control of form.elements) control.disabled = value || committing;
    for (const control of preview.querySelectorAll('input,select')) control.disabled = value || committing;
    confirm.disabled = value || !preview.querySelector('[data-scan-pick]:checked');
  }
  submit(node,async data=>{
    if (committing || !scanProvider) return;
    clear();
    const selected = file.files[0], start = Number(data.start);
    if (!selected || !data.rights) throw Error('Chọn tệp và xác nhận quyền sử dụng.');
    setLocked(true);
    try {
      status(notice,'Đang mở tài liệu và chuẩn bị ảnh…');
      if (selected !== currentFile) {
        if (opened) await opened.close();
        opened = null;
        currentFile = null;
        const next = await openScanDocument(selected,request.signal);
        if (!node.open) { await next.close(); return; }
        opened = next;
        currentFile = selected;
      }
      if (!originalUrl) {
        originalUrl = URL.createObjectURL(selected);
        const link = Object.assign(document.createElement('a'),{href:originalUrl,target:'_blank',
          rel:'noopener noreferrer',textContent:'Mở tệp gốc · ' + opened.pages + ' trang'});
        node.querySelector('[data-original]').append(link);
      }
      const end = data.end ? Number(data.end) : opened.pages;
      if (end > opened.pages || start > opened.pages) throw Error('Tài liệu chỉ có ' + opened.pages + ' trang.');
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start<1 || end<start) {
        throw Error('Nhập khoảng trang hợp lệ.');
      }
      const canvas = document.createElement('canvas'), warnings = [], questions = [], sharedGroups = [];
      const rendered = new Map();
      let batchSize = 3, resumePage, interruption, layout, textDraftCount = 0;
      if (opened.text) {
        try {
          layout = await readPdfLayout(opened,start,end,request.signal,number=>
            status(notice,'Đang dò câu và phần thi · trang ' + number + ' / ' + end + '…'));
        } catch {
          if (!node.open) return;
          warnings.push('Chưa đọc được lớp chữ PDF. Đang thử đọc ảnh đề.');
        }
      }
      const addTextDrafts = (from,to)=>{
        const candidates = layout?.questions.filter(row=>row.source_page>=from && row.source_page<=to) || [];
        if (!candidates.length || questions.length+candidates.length>limits.questions) return false;
        questions.push(...candidates);
        textDraftCount += candidates.length;
        return true;
      };
      // Start at the first detected question when a leading page has readable text and no question.
      const firstQuestion = layout?.questions[0]?.source_page;
      const firstImageOnly = layout?.unreadable[0];
      const firstScan = firstQuestion ? Math.min(firstQuestion,firstImageOnly ?? firstQuestion) : start;
      for (let first=firstScan; first<=end;) {
        const last = Math.min(first+batchSize-1,end);
        const through = last < end && last > first ? last-1 : last;
        try {
          const pages = [];
          for (let number=first; number<=last; number++) {
            if (!rendered.has(number)) {
              await opened.render(number,canvas,{maxDimension:2000,readText:false});
              if (!node.open) return;
              const {base64:jpeg} = await captureSourcePage(canvas,number);
              rendered.set(number,{number,jpeg});
            }
            pages.push(rendered.get(number));
          }
          status(notice,'GPT đang đọc trang ' + first + '–' + last + ' / ' + end + '…');
          const result = await bankRequest('scan',{pages,through,authorized:true,provider:scanProvider,...(scanLayout ? {layout:2} : {})},request.signal);
          if (!node.open) return;
          if (questions.length + result.questions.length > limits.questions) {
            throw Error('Đã chạm giới hạn ' + limits.questions + ' câu cho một lần duyệt.');
          }
          if (!result.questions.length && layout?.questions.some(row=>row.source_page>=first && row.source_page<=through)) {
            throw Object.assign(Error('GPT trả danh sách rỗng trên trang có câu hỏi.'),{code:'bank-ai-incomplete'});
          }
          warnings.push(...result.warnings);
          const batchRows = result.questions.map((row,index,rows)=>{
            const nextPage = rows[index+1]?.source_page;
            return {...row,lastPage:nextPage >= row.source_page ? nextPage : last,firstPage:first};
          });
          questions.push(...batchRows);
          sharedGroups.push(...(result.groups || []));
          if (last === end) break;
          for (const number of rendered.keys()) {
            if (number <= through) rendered.delete(number);
          }
          first = through+1;
        } catch (error) {
          if (!node.open) return;
          if (error.code === 'bank-ai-incomplete' && last > first) {
            batchSize = last-first;
            continue;
          }
          if (error.code === 'bank-ai-incomplete' && opened.text) {
            const saved = addTextDrafts(first,first);
            warnings.push('Trang ' + first + (saved
              ? ' cần đối chiếu ký hiệu vì GPT chưa đọc được.'
              : ' chưa đọc được câu. Hãy đối chiếu PDF gốc.'));
            rendered.delete(first);
            first++;
            continue;
          }
          if (opened.text && ['bank-ai-limit','bank-ai-quota','bank-ai-credits'].includes(error.code) && addTextDrafts(first,end)) {
            warnings.push(error.message + ' Các câu còn lại là bản nháp từ lớp chữ PDF.');
            break;
          }
          if (!questions.length) throw Error('Dừng ở trang ' + first + '. ' + error.message);
          resumePage = first;
          interruption = error.message;
          break;
        }
      }
      const original = opened.original, draftId = 'gpt-pdf-import', title = data.title?.trim();
      const pageAssets = new Map(), crops = new Map();
      const grouped = new Map();
      const groups = [];
      for (const group of [...sharedGroups,...(layout?.groups || [])]) {
        const key = [group.source_page,group.from,group.to].join('-');
        if (grouped.has(key)) continue;
        const id = 'pdf-group-' + key;
        const members = questions.filter(row=>!row.groupId && row.source_page>=group.source_page &&
          Number(row.question_number)>=group.from && Number(row.question_number)<=group.to);
        if (!members.length || !(group.text || group.latex || group.table_text || group.figures?.length)) continue;
        grouped.set(key,id);
        members.forEach(row=>{row.groupId=id;});
        groups.push({...group,id});
      }
      const figures = new Map();
      for (const row of [...questions,...groups]) {
        for (const area of row.figures || []) {
          if (!figures.has(area.page)) figures.set(area.page,[]);
          figures.get(area.page).push(area);
        }
      }
      if (opened.text && questions.length) {
        const needed = new Set(questions.flatMap(row=>{
          const contextStart = row.shared_context || row.subject ? row.firstPage : row.source_page;
          const first = Math.max(start,Math.min(row.source_page,contextStart ?? row.source_page));
          // The original PDF remains available when a passage spans more than 24 image attachments.
          row.sourcePages = Array.from({length:Math.min(24,row.lastPage-first+1)},(_,i)=>first+i);
          const page = layout?.pages.get(row.source_page);
          row.subject ??= page?.questions.get(String(Number(row.question_number))) || page?.subject || '';
          return row.sourcePages;
        }));
        for (const group of groups) {
          if (group.source_page>=start && group.source_page<=end) needed.add(group.source_page);
        }
        for (const number of figures.keys()) needed.add(number);
        for (const number of needed) {
          status(notice,'Đang lưu ảnh đề gốc · trang ' + number + '…');
          await opened.render(number,canvas,{maxDimension:2400,readText:false});
          if (!node.open) return;
          pageAssets.set(number,await captureSourcePage(canvas,number));
          for (const area of figures.get(number) || []) {
            const key = [area.page,area.x,area.y,area.w,area.h].join('-');
            if (crops.has(key)) continue;
            const x = Math.floor(area.x*canvas.width/1000), y = Math.floor(area.y*canvas.height/1000);
            const width = Math.max(1,Math.floor(area.w*canvas.width/1000));
            const height = Math.max(1,Math.floor(area.h*canvas.height/1000));
            try { crops.set(key,await captureRegion(canvas,{x,y,width,height},number)); }
            catch { warnings.push('Không lưu được vùng hình ở trang ' + number + '. Dùng ảnh trang gốc để đối chiếu.'); }
          }
        }
      }
      const attachedFigures = list => (list || []).map(area=>crops.get([area.page,area.x,area.y,area.w,area.h].join('-'))?.id).filter(Boolean);
      const sourceName = original.name.slice(0,160);
      const payload = {
        ...(exam ? {} : {exam_sets:[{id:draftId,title,source_name:sourceName,attachments:[original.id]}]}),
        question_groups:groups.map(group=>({id:group.id,exam_id:draftId,title:'Dữ kiện chung · Câu ' + group.from + '–' + group.to,
          shared_context:group.text,question_latex:group.latex,table_text:group.table_text,
          attachments:[...new Set([...attachedFigures(group.figures),pageAssets.get(group.source_page)?.id].filter(Boolean))]})),
        questions:questions.map(({review_note,lastPage,firstPage,sourcePages,groupId,figures,...row})=>({...row,exam_id:draftId,source_name:sourceName,
          scan_review:'pending',question_group_id:groupId,
          source_url:exam?.source_url || '',attachments:[...new Set([
            ...attachedFigures(figures),...(sourcePages || []).map(number=>pageAssets.get(number).id),
          ])].slice(0,24).concat(original.id),
          correct_answer:row.correct_answer.trim(),answer_source:row.correct_answer.trim() ? providerLabel + ' chép từ ' + original.name : '',
          verification_status:row.correct_answer.trim() ? 'reference' : 'unanswered',verification_notes:review_note,
          research_status:'research'})),
      };
      const visuals = [...pageAssets.values(),...crops.values()];
      const resultRows = await store.prepareImport(payload,exam?.id,true,[original,...visuals]);
      if (!node.open) return;
      prepared = {...resultRows,resumePage,operationId:crypto.randomUUID()};
      disposePreview = renderScanReview(preview,prepared.rows,prepared.groups,visuals,
        [...new Set(warnings),...prepared.invalid.map(row=>'Câu ' + row.line + ' · ' + row.message)],confirm);
      const reviewMessage = textDraftCount
        ? 'Đã tạo bản nháp từ lớp chữ PDF cho ' + textDraftCount + ' câu GPT chưa đọc được. Đối chiếu ảnh gốc trước khi dùng.'
        : prepared.rows.length ? 'Chọn những câu đã kiểm tra để nhập.' : 'Chưa có câu hỏi hợp lệ trong các trang đã quét.';
      status(notice,resumePage ? 'Đã đọc đến trang ' + (resumePage-1) + '. ' + interruption +
        ' ' + reviewMessage + ' Quét tiếp từ trang ' + resumePage + '.' : reviewMessage,Boolean(resumePage));
    } finally {
      setLocked(false);
    }
  });
  confirm.onclick = async ()=>{
    if (locked || !prepared) return;
    const picked = new Set([...preview.querySelectorAll('[data-scan-pick]:checked')].map(control=>Number(control.value)));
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
      const groupIds = new Set(rows.map(({value})=>value.question_group_id));
      await store.commitImport({...prepared,rows,groups:prepared.groups.filter(group=>groupIds.has(group.id)),...(exam ? {assets:prepared.assets.filter(asset=>asset.id!==original.id)} : {})},(count,total)=>{
        status(notice,'Đã lưu ' + count + '/' + total + ' câu…');
      });
      node.close();
      await after(exam?.id || prepared.exams[0].id,'Đã nhập ' + rows.length + ' câu từ ' + (/\.docx$/i.test(original.name) ? 'Word.' : 'PDF.') +
        (prepared.resumePage ? ' Mở lại quét tài liệu trong bộ đề này và bắt đầu từ trang ' + prepared.resumePage + '.' : ''));
    } catch (error) { status(notice,error.message,true); }
    finally { setLocked(false); }
  };
}
