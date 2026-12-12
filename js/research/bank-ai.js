import {getCurrentUser} from '../cloud.js';
import {escapeHtml as esc} from '../utils.js';
import {limits, questionTypes} from './model.mjs?v=research-bank-management';
import {hasBrokenPdfGlyph,reviewablePdfStructure} from './pdf-content.mjs?v=research-bank-management';
import {openPdf,captureRegion,captureSourcePage} from './pdf.js?v=research-scan-review';
import {collectPdfRegions,buildPdfRecord} from './pdf-import-content.js?v=research-bank-management';
import {validateQuestionMath} from './content-render.js?v=research-bank-management';
import {readPdfLayout} from './pdf-drafts.js?v=research-bank-management';
import {renderScanReview} from './scan-review.js?v=research-bank-management';
import {fileAsset} from './store-core.mjs?v=research-bank-management';
import {openWord} from '../vact/document-render.js?v=research-documents';
import {
  loadBankSolverCapabilities,openBankSolver,solverCapabilityError,solverFormOptions,solverOptionsHtml,solverProviderNotice,
} from './solver-ui.js?v=research-bank-solver';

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
import {button,dialog,field,saveButton,status,submit} from './ui.js?v=research-bank-management';

const bankApi = 'https://dark-tooth-7030.n2s96kd69k.workers.dev/api/research/bank-ai';
const searchProviderLabels = {openai:'ChatGPT / OpenAI',teamsoclo:'TeamSoclo / GPT'};
const networkDetails = {dns:'lỗi DNS',tls:'lỗi HTTPS',header:'định dạng khóa',reset:'kết nối bị ngắt',unreachable:'máy chủ không tới được'};
const errors = {
  'not-found':'Cập nhật Cloudflare Worker để sử dụng GPT ở Bước 1.',
  'bank-ai-disabled':'Chưa có khóa cho tác vụ này. Chủ hệ thống có thể thêm ở Quản lý → API AI.',
  'bank-ai-verifier-changed':'Nhà cung cấp kiểm định vừa thay đổi. Mở lại hộp quét để xác nhận.',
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
      signal:AbortSignal.any([signal,AbortSignal.timeout(payload?.layout===3 ? 185000 : 95000)]),cache:'no-store',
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
    if (data?.error === 'bank-ai-provider' && !['v2','v3','v4','v5','v6','v7','v8'].includes(data.diagnostics)) details.push('chưa có chẩn đoán v2');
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

export function bankAiPdf(root,store,exam,after,afterSolve = () => {}) {
  const request = new AbortController();
  let prepared, opened, currentFile, originalUrl, scanProvider, providerLabel, scanLayout, verifier, disposePreview, locked = false, committing = false;
  let solverConfig, solverError, solverLoading = false;
  const node = dialog(root,'Quét PDF / Word bằng GPT',
    '<form class="research-form">' +
    (!exam ? field('title','Tên bộ đề mới','',{required:true,wide:true}) : '<p class="research-wide">Bộ đề ' + esc(exam.title) + '</p>') +
    '<label class="research-wide"><span>Tệp PDF hoặc Word (.docx), tối đa 100 MB</span><input type="file" accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required></label>' +
    '<label><span>Từ trang</span><input name="start" type="number" min="1" value="1" required></label>' +
    '<label><span>Đến trang</span><input name="end" type="number" min="1" placeholder="Đến hết tệp"></label>' +
    '<label class="research-check research-wide"><input name="rights" type="checkbox" required disabled><span data-scan-consent>Đang xác định nhà cung cấp quét tài liệu…</span></label>' +
    '<label class="research-check research-wide"><input name="restart" type="checkbox"> Quét lại từ đầu</label>' +
    '<label class="research-check research-wide"><input name="auto_solve" type="checkbox"> AI tự động giải đề và điền đáp án.</label>' +
    '<fieldset class="research-wide" data-import-solver hidden><legend>Tùy chọn giải đề</legend>' + solverOptionsHtml() +
    '<p data-import-solver-provider></p><label class="research-check"><input name="solver_paid" type="checkbox" disabled>' +
    ' Đồng ý dùng API AI có thể tính phí.</label></fieldset>' +
    '<div class="research-wide"><p>Để trống ô Đến trang để quét đến hết tệp. GPT đọc tối đa 3 trang mỗi lượt và tự thử nhóm nhỏ hơn khi kết quả bị thiếu. Bản dựng lưu từ ảnh gốc. Vùng chưa đọc được sẽ được đánh dấu để duyệt.</p>' +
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
  const solverControls = node.querySelector('[data-import-solver]'), solverProvider = node.querySelector('[data-import-solver-provider]');
  const autoSolve = form.elements.auto_solve, paid = form.elements.solver_paid;
  scan.disabled = true;
  void bankRequest('',undefined,request.signal).then(config=>{
    if (!node.open) return;
    if (config.scanProvider === null) throw Error('Chọn nhà cung cấp quét tài liệu trong Quản lý → API AI → API dùng trong Nghiên Cứu.');
    const provider = config.scanProvider || 'openai';
    providerLabel = provider === 'teamsoclo' ? 'TeamSoclo / GPT' : 'OpenAI';
    if (!(config.scanConfigured ?? config.configured)) throw Error('Chưa có khóa ' + providerLabel + ' để quét tài liệu. Thêm khóa trong Quản lý → API AI.');
    scanProvider = provider;
    scanLayout = [2,3].includes(config.scanLayout) ? config.scanLayout : null;
    verifier = scanLayout===3 && ['claude','grok'].includes(config.scanVerifierProvider) ? config.scanVerifierProvider : null;
    const verificationLabel = verifier === 'claude' ? 'Claude' : verifier === 'grok' ? 'Grok' : '';
    consent.textContent = 'Tôi có quyền dùng tài liệu và đồng ý gửi ảnh các trang đã chọn đến ' + providerLabel +
      (verificationLabel ? ' để trích xuất và ' + verificationLabel + ' để kiểm định độc lập.' : '.');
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
  function paintSolverImport() {
    solverControls.hidden = !autoSolve.checked;
    const options = solverFormOptions(form);
    const problem = solverError || (solverConfig && solverCapabilityError(solverConfig,'solve',options));
    solverProvider.textContent = problem || (solverConfig ? solverProviderNotice(solverConfig,'solve',options)
      : 'Đang kiểm tra cấu hình API AI…');
    paid.disabled = locked || committing || !solverConfig || Boolean(problem);
    const review = preview.querySelector('[data-scan-solver-review]');
    if (!review) return;
    review.hidden = !autoSolve.checked;
    const approval = review.querySelector('input');
    const eligible = [...preview.querySelectorAll('[data-scan-pick]:checked')]
      .filter(control=>prepared?.solverEligible.has(Number(control.value))).length;
    approval.disabled = locked || committing || !autoSolve.checked || !eligible;
    review.querySelector('[data-eligible-count]').textContent = eligible + ' câu đã chọn đủ điều kiện đối chiếu để giải bằng AI.';
  }
  function checkSolverConfig() {
    if (!autoSolve.checked || solverConfig || solverLoading) return;
    solverError = '';
    solverLoading = true;
    void loadBankSolverCapabilities(request.signal).then(config=>{ solverConfig = config; },error=>{ solverError = error.message; })
      .finally(()=>{
        solverLoading = false;
        if (node.open) paintSolverImport();
      });
  }
  preview.addEventListener('change',({target})=>{
    if (!target.matches('[data-scan-pick],[data-scan-all]')) return;
    const approval = preview.querySelector('[data-scan-solver-review] input');
    if (approval) approval.checked = false;
    queueMicrotask(paintSolverImport);
  });
  form.oninput = event=>{
    if (locked) return;
    if (event.target === autoSolve || event.target.name.startsWith('solver_')) {
      if (event.target!==paid) paid.checked = false;
      if (event.target===autoSolve) {
        const approval = preview.querySelector('[data-scan-solver-review] input');
        if (approval) approval.checked = false;
        checkSolverConfig();
      }
      paintSolverImport();
      return;
    }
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
    paintSolverImport();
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
      const canvas = document.createElement('canvas'), warnings = [], questions = [], sharedGroups = [], officialKeys = [];
      const rendered = new Map();
      const structured = scanLayout===3 && Boolean(opened.capture);
      const progressKey = 'research-pdf-scan-v3:' + getCurrentUser()?.uid;
      const fingerprint = [2,opened.original.id,start,end,scanProvider,verifier].join(':');
      let batchSize = 3, resumePage, interruption, layout, textDraftCount = 0, cursor, passedVerifier;
      const checkpoint = next=>{
        if (!structured) return;
        try {
          const serialized = JSON.stringify({fingerprint,next,questions,sharedGroups,officialKeys,warnings,textDraftCount,batchSize,passedVerifier});
          if (serialized.length<900000) localStorage.setItem(progressKey,serialized);
        } catch {}
      };
      if (structured) {
        try {
          const saved = JSON.parse(data.restart ? 'null' : localStorage.getItem(progressKey));
          if (saved?.fingerprint===fingerprint && saved.next>=start && saved.next<=end+1 &&
              Array.isArray(saved.questions) && saved.questions.length<=limits.questions) {
            questions.push(...saved.questions);
            sharedGroups.push(...saved.sharedGroups);
            officialKeys.push(...saved.officialKeys);
            warnings.push(...saved.warnings);
            textDraftCount = saved.textDraftCount || 0;
            batchSize = saved.batchSize || 3;
            passedVerifier = saved.passedVerifier;
            cursor = saved.next;
          }
          if (data.restart) localStorage.removeItem(progressKey);
        } catch {}
      }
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
        questions.push(...candidates.map(row=>structured || [row.question_text,...Object.values(row.options || {})].some(hasBrokenPdfGlyph) ? {
          question_number:row.question_number,source_page:row.source_page,lastPage:row.lastPage,firstPage:row.firstPage,
          source_bbox:row.source_bbox,subject:row.subject,correct_answer:'',question_type:row.question_type,
          extraction_status:'needs_review',review_note:'Chưa đọc được bằng Vision. Xem ảnh đề gốc.',
        } : row));
        textDraftCount += candidates.length;
        return true;
      };
      // Start at the first detected question when a leading page has readable text and no question.
      const firstQuestion = layout?.questions[0]?.source_page;
      const firstImageOnly = layout?.unreadable[0];
      const firstScan = !structured && firstQuestion ? Math.min(firstQuestion,firstImageOnly ?? firstQuestion) : start;
      for (let first=cursor ?? firstScan; first<=end;) {
        const last = Math.min(first+batchSize-1,end);
        const through = last < end && last > first ? last-1 : last;
        try {
          const pages = [];
          for (let number=first; number<=last; number++) {
            if (!rendered.has(number)) {
              if (structured) {
                const {mime,base64} = await opened.capture(number,{dpi:220,maxDimension:2800,signal:request.signal});
                rendered.set(number,{number,mime,base64});
              } else {
                await opened.render(number,canvas,{maxDimension:2000,readText:false});
                if (!node.open) return;
                const {base64:jpeg} = await captureSourcePage(canvas,number,{mime:'image/jpeg'});
                rendered.set(number,{number,jpeg});
              }
            }
            pages.push(rendered.get(number));
          }
          status(notice,'GPT đang đọc trang ' + first + '–' + last + ' / ' + end + '…');
          const result = await bankRequest('scan',{pages,through,authorized:true,provider:scanProvider,...(structured ? {layout:3,verifier} : scanLayout ? {layout:2} : {})},request.signal);
          if (!node.open) return;
          if (questions.length + result.questions.length > limits.questions) {
            throw Error('Đã chạm giới hạn ' + limits.questions + ' câu cho một lần duyệt.');
          }
          if (!result.questions.length && layout?.questions.some(row=>row.source_page>=first && row.source_page<=through)) {
            throw Object.assign(Error('GPT trả danh sách rỗng trên trang có câu hỏi.'),{code:'bank-ai-incomplete'});
          }
          warnings.push(...result.warnings);
          passedVerifier = result.verification_provider ?? passedVerifier;
          const ordered = [...result.questions];
          if (ordered.every(row=>/^\d+$/u.test(row.question_number))) {
            ordered.sort((left,right)=>left.source_page-right.source_page || Number(left.question_number)-Number(right.question_number));
          }
          const batchRows = ordered.map((row,index,rows)=>{
            const nextPage = rows[index+1]?.source_page;
            const lastVisualPage = Math.max(row.source_page,...(row.source_bbox || []).map(box=>box.page));
            return {...row,lastPage:Math.max(lastVisualPage,nextPage >= row.source_page ? nextPage : last),firstPage:first};
          });
          questions.push(...batchRows);
          sharedGroups.push(...(result.groups || []));
          officialKeys.push(...(result.answer_key || []));
          checkpoint(through+1);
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
            checkpoint(first);
            continue;
          }
          if (opened.text && ['bank-ai-limit','bank-ai-quota','bank-ai-credits'].includes(error.code) && addTextDrafts(first,end)) {
            warnings.push(error.message + (structured ? ' Các câu còn lại cần dựng từ vùng ảnh gốc.' : ' Các câu còn lại là bản nháp từ lớp chữ PDF.'));
            break;
          }
          if (!questions.length) throw Error('Dừng ở trang ' + first + '. ' + error.message);
          resumePage = first;
          interruption = error.message;
          break;
        }
      }
      const regionAssets = new Map(), pageAssets = new Map();
      const paintPreview = async ()=>{
        const previousSelection = prepared ? new Set([...preview.querySelectorAll('[data-scan-pick]:checked')].map(input=>{
          const row = prepared.rows.find(item=>item.line===Number(input.value))?.value;
          return row ? row.source_page+'/'+row.question_number : '';
        })) : null;
        const previousFilter = preview.querySelector('[data-scan-filter]')?.value;

        const original = opened.original, draftId = 'gpt-pdf-import', title = data.title?.trim();
        const crops = new Map();
        const grouped = new Map();
        const groups = [];
        questions.forEach(row=>{delete row.groupId;});
        for (const group of [...sharedGroups,...(layout?.groups || [])]) {
          const key = [group.source_page,group.from,group.to].join('-');
          if (grouped.has(key)) continue;
          const id = 'pdf-group-' + key;
          const members = questions.filter(row=>!row.groupId && row.source_page>=group.source_page &&
            Number(row.question_number)>=group.from && Number(row.question_number)<=group.to);
          if (!members.length || !(group.text || group.latex || group.table_text || group.figures?.length || group.content_blocks?.length || group.source_bbox?.length)) continue;
          grouped.set(key,id);
          members.forEach(row=>{row.groupId=id;});
          const groupVerified = structured && group.content_blocks?.length && !group.warnings?.length &&
            members.every(row=>row.verification?.status==='verified');
          groups.push({...group,id,...(groupVerified && {extraction_status:'extracted',verification:{status:'verified'}})});
        }
        const figures = new Map();
        for (const row of [...questions,...groups]) {
          for (const area of structured ? [] : row.figures || []) {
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
            if (structured && !row.source_bbox?.length) {
              const match = layout?.questions.find(candidate=>candidate.source_page===row.source_page && candidate.question_number===row.question_number);
              if (match?.source_bbox?.length) {
                row.source_bbox = match.source_bbox;
                row.extraction_status = 'needs_review';
                row.warnings = [...(row.warnings || []),{message:'Vị trí câu lấy từ bố cục PDF. Hãy đối chiếu ảnh.'}];
              }
            }
            row.subject ??= page?.questions.get(String(Number(row.question_number))) || page?.subject || '';
            return row.sourcePages;
          }));
          for (const group of groups) {
            if (group.source_page>=start && group.source_page<=end) needed.add(group.source_page);
          }
          for (const number of figures.keys()) needed.add(number);
          for (const number of needed) {
            status(notice,'Đang lưu ảnh đề gốc · trang ' + number + '…');
            if (!pageAssets.has(number)) {
              if (structured) {
                pageAssets.set(number,await opened.capture(number,{signal:request.signal}));
              } else {
                await opened.render(number,canvas,{maxDimension:2400,readText:false});
                if (!node.open) return;
                pageAssets.set(number,await captureSourcePage(canvas,number,{mime:'image/jpeg'}));
              }
            }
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
        if (structured) {
          await collectPdfRegions(opened,[...questions,...groups],start,end,regionAssets,request.signal,number=>
            status(notice,'Đang cắt vùng câu hỏi và hình · trang ' + number + '…'));
          if (!node.open) return;
        }
        const attachedFigures = list => (list || []).map(area=>crops.get([area.page,area.x,area.y,area.w,area.h].join('-'))?.id).filter(Boolean);
        const sourceName = original.name.slice(0,160);
        const answerNumbers = new Map(), numberCounts = new Map(), answerConflicts = new Set();
        const questionNumber = label => /^\d{1,4}$/.test(label) ? Number(label) : null;
        for (const row of questions) {
          const number = questionNumber(row.question_number);
          numberCounts.set(number,(numberCounts.get(number) || 0)+1);
        }
        for (const entry of officialKeys) {
          const number = questionNumber(entry.question_number);
          if (number===null || !numberCounts.has(number) || hasBrokenPdfGlyph(entry.answer)) continue;
          const pending = answerNumbers.get(number) || new Map();
          pending.set(entry.answer,entry.region.page);
          answerNumbers.set(number,pending);
        }
        const payload = {
          ...(exam ? {} : {exam_sets:[{id:draftId,title,source_name:sourceName,attachments:[original.id]}]}),
          question_groups:groups.map(group=>{
            const rebuilt = structured ? buildPdfRecord(group,regionAssets,pageAssets,passedVerifier,true) : {};
            const {foreground=[],...content} = rebuilt;
            return {id:group.id,exam_id:draftId,title:'Dữ kiện chung · Câu ' + group.from + '–' + group.to,
              shared_context:structured ? '' : group.text,question_latex:structured ? '' : group.latex,table_text:structured ? '' : group.table_text,
              ...content,attachments:[...new Set([...foreground,...attachedFigures(group.figures),pageAssets.get(group.source_page)?.id].filter(Boolean))]};
          }),
          questions:questions.map((row,index)=>{
            const {review_note,sourcePages,groupId,question_number,question_type,source_page,subject} = row;
            const rebuilt = structured ? buildPdfRecord(row,regionAssets,pageAssets,passedVerifier) : {
              question_text:row.question_text,question_latex:row.question_latex,options:row.options,
              table_text:row.table_text,shared_context:row.shared_context,scan_review:'pending',
            };
            const {foreground=[],...content} = rebuilt;
            const number = questionNumber(question_number);
            const fromKey = answerNumbers.get(number);
            const direct = typeof row.correct_answer==='string' && (!structured || row.verification?.status==='verified') &&
              !hasBrokenPdfGlyph(row.correct_answer) ? row.correct_answer.trim() : '';
            const [answerFromKey,answerPage] = fromKey?.entries().next().value || [];
            const conflict = fromKey && (numberCounts.get(number)!==1 || fromKey.size!==1 || (direct && direct!==answerFromKey));
            if (conflict) answerConflicts.add(index+1);
            const correct_answer = conflict ? '' : direct || answerFromKey || '';
            const answerNote = conflict ? 'Số câu hoặc đáp án trong bảng đáp án PDF không khớp. Cần đối chiếu thủ công.' : '';
            return {...content,exam_id:draftId,source_name:sourceName,question_group_id:groupId,question_number,question_type,source_page,subject,
              source_url:exam?.source_url || '',attachments:[...new Set([
                ...foreground,...attachedFigures(row.figures),...(sourcePages || []).map(number=>pageAssets.get(number).id),
              ])].slice(0,structured ? 127 : 24).concat(original.id),
              correct_answer:correct_answer || null,official_answer:correct_answer || null,
              answer_source:correct_answer ? providerLabel + ' chép từ ' + original.name + (answerPage ? ' · trang '+answerPage : '') : '',
              verification_status:correct_answer ? 'reference' : 'unanswered',verification_notes:[review_note,answerNote].filter(Boolean).join(' '),
              research_status:'research'};
          }),
        };
        const visuals = [...pageAssets.values(),...crops.values(),...[...regionAssets.values()].filter(Boolean)];
        const resultRows = await store.prepareImport(payload,exam?.id,true,[original,...visuals]);
        const solverEligible = new Set();
        if (structured) {
          const groupsById = new Map(resultRows.groups.map(group=>[group.id,group]));
          for (const {line,value} of resultRows.rows) {
            if (value.extraction_status!=='extracted' || answerConflicts.has(line) || !Object.hasOwn(questionTypes,value.question_type)) continue;
            const shared = groupsById.get(value.question_group_id);
            try {
              await validateQuestionMath(value,shared);
              const sharedVerified = !shared || (shared.extraction_status==='extracted' &&
                shared.extraction_verification?.status==='verified' && shared.content_blocks?.some(block=>block.type!=='line_break') &&
                !shared.warnings?.length);
              if (sharedVerified && value.extraction_verification?.status==='verified' && !value.warnings?.length &&
                  !value.official_answer && !value.correct_answer && reviewablePdfStructure(value)) solverEligible.add(line);
            }
            catch {
              value.extraction_status = 'needs_review';
              value.verification_notes = 'Công thức chưa qua kiểm tra KaTeX.';
              value.warnings = [{message:value.verification_notes,region:value.source_bbox[0]},...value.warnings].slice(0,20);
            }
          }
        }
        if (!node.open) return;
        disposePreview?.();
        prepared = {...resultRows,resumePage,solverEligible,operationId:crypto.randomUUID(),progressKey:structured ? progressKey : null};
        const retryQuestion = structured ? async line=>{
          if (locked) return;
          const value = prepared.rows.find(row=>row.line===line)?.value;
          const target = questions.find(row=>String(row.source_page)===value?.source_page && row.question_number===value.question_number);
          if (!target) return;
          setLocked(true);
          try {
            const first = target.source_page;
            const last = Math.min(first+2,end,target.lastPage || first+1);
            const pages = [];
            for (let number=first;number<=last;number++) {
              status(notice,'Đang đọc lại câu ' + target.question_number + ' từ ảnh trang ' + number + '…');
              const {mime,base64} = await opened.capture(number,{dpi:300,maxDimension:3400,signal:request.signal});
              pages.push({number,mime,base64});
            }
            const source_bbox = (target.source_bbox || []).filter(box=>box.page>=first && box.page<=last);
            const region = target.verification?.issues?.map(issue=>issue.region).find(box=>box?.page===first) || source_bbox[0];
            let crop;
            if (region) {
              if (!source_bbox.includes(region)) source_bbox.push(region);
              const image = await opened.capture(region.page,{region,dpi:420,maxDimension:3400,signal:request.signal});
              if (pages.reduce((bytes,page)=>bytes+page.base64.length,0)+image.base64.length<4100000) {
                crop = {region,mime:image.mime,base64:image.base64};
              }
            }
            const result = await bankRequest('scan',{pages,through:first,authorized:true,provider:scanProvider,layout:3,verifier,
              target:{question_number:target.question_number,source_page:first,source_bbox,...(crop && {crop})}},request.signal);
            const rebuilt = result.questions.find(row=>row.question_number===target.question_number && row.source_page===first);
            if (!rebuilt) throw Error('Vision chưa đọc được vùng đã chọn. Cần đối chiếu ảnh gốc.');
            Object.assign(target,rebuilt);
            passedVerifier = result.verification_provider ?? passedVerifier;
            sharedGroups.push(...(result.groups || []));
            await paintPreview();
          } catch (error) {
            if (node.open) status(notice,error.message,true);
          } finally { setLocked(false); }
        } : undefined;
        disposePreview = renderScanReview(preview,prepared.rows,prepared.groups,visuals,
          [...new Set(warnings),...[...answerConflicts].map(line=>'Câu ' + questions[line-1].question_number + ' · Cần đối chiếu bảng đáp án trong PDF.'),
            ...prepared.invalid.map(row=>'Câu ' + row.line + ' · ' + row.message)],confirm,retryQuestion);
        preview.querySelector('h3').insertAdjacentHTML('afterend','<section data-scan-solver-review hidden>' +
          '<p data-eligible-count></p><label class="research-check"><input type="checkbox"> ' +
          'Tôi đã đối chiếu nội dung, phương án, công thức và hình của các câu đủ điều kiện đã chọn với đề gốc.</label></section>');
        if (previousSelection) {
          for (const control of preview.querySelectorAll('[data-scan-pick]')) {
            const row = prepared.rows.find(item=>item.line===Number(control.value))?.value;
            control.checked = row ? previousSelection.has(row.source_page+'/'+row.question_number) : false;
          }
          const filter = preview.querySelector('[data-scan-filter]');
          if (filter && previousFilter && [...filter.options].some(option=>option.value===previousFilter)) {
            filter.value = previousFilter;
            filter.dispatchEvent(new Event('change',{bubbles:true}));
          }
        }
        paintSolverImport();
        const verified = prepared.rows.filter(({value})=>value.extraction_verification?.status==='verified' && value.extraction_status==='extracted').length;
        const remaining = prepared.rows.filter(({value})=>value.extraction_status==='needs_review').length;
        const reviewMessage = structured && prepared.rows.length
          ? 'Đã dựng ' + prepared.rows.length + ' câu · AI đã đối chiếu ' + verified + ' · Cần sửa hoặc duyệt thêm ' + remaining + '.'
          : textDraftCount
            ? 'Đã tạo bản nháp từ lớp chữ PDF cho ' + textDraftCount + ' câu GPT chưa đọc được. Đối chiếu ảnh gốc trước khi dùng.'
            : prepared.rows.length ? 'Chọn những câu đã kiểm tra để nhập.' : 'Chưa có câu hỏi hợp lệ trong các trang đã quét.';
        status(notice,resumePage ? 'Đã đọc đến trang ' + (resumePage-1) + '. ' + interruption +
          ' ' + reviewMessage + ' Quét tiếp từ trang ' + resumePage + '.' : reviewMessage,Boolean(resumePage));
      };
      await paintPreview();
    } finally {
      setLocked(false);
    }
  });
  confirm.onclick = async ()=>{
    if (locked || !prepared) return;
    const picked = new Set([...preview.querySelectorAll('[data-scan-pick]:checked')].map(control=>Number(control.value)));
    const solverOptions = solverFormOptions(form);
    const approved = Boolean(autoSolve.checked && paid.checked && solverConfig && !solverCapabilityError(solverConfig,'solve',solverOptions) &&
      preview.querySelector('[data-scan-solver-review] input')?.checked);
    const rows = prepared.rows.filter(row=>picked.has(row.line)).map(row=>approved && prepared.solverEligible.has(row.line)
      ? {...row,value:{...row.value,scan_review:'approved',math_validated:true}} : row);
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
      const savedIds = await store.commitImport({...prepared,rows,groups:prepared.groups.filter(group=>groupIds.has(group.id)),...(exam ? {assets:prepared.assets.filter(asset=>asset.id!==original.id)} : {})},(count,total)=>{
        status(notice,'Đã lưu ' + count + '/' + total + ' câu…');
      });
      if (prepared.progressKey) {
        try { localStorage.removeItem(prepared.progressKey); } catch {}
      }
      const startSolver = node.open;
      node.close();
      const examId = exam?.id || prepared.exams[0].id;
      const solverIds = savedIds.filter((_,index)=>rows[index].value.scan_review==='approved');
      try {
        await after(examId,'Đã nhập ' + rows.length + ' câu từ ' + (/\.docx$/i.test(original.name) ? 'Word.' : 'PDF.') +
          (autoSolve.checked && !solverIds.length ? ' AI giải đề yêu cầu câu chưa có đáp án, bản dựng đã duyệt và đồng ý chi phí.' : '') +
          (prepared.resumePage ? ' Mở lại quét tài liệu trong bộ đề này và bắt đầu từ trang ' + prepared.resumePage + '.' : ''));
      } finally {
        if (startSolver && solverIds.length && root.isConnected) {
          openBankSolver(root,{examId,title:exam?.title || prepared.exams[0].title,questionIds:solverIds,
            options:solverOptions,authorized:true,confirmedConfig:solverConfig,getQuestion:id=>store.get('questions',id),
            after:message=>afterSolve(examId,message)});
        }
      }
    } catch (error) { status(notice,error.message,true); }
    finally { setLocked(false); }
  };
}
