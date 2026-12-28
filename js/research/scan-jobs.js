import {getCurrentUser} from '../cloud.js';
import {escapeHtml as esc} from '../utils.js';
import {button,dialog,status} from './ui.js?v=research-bank-management';

const scanJobsApi = 'https://dark-tooth-7030.n2s96kd69k.workers.dev/api/research/scan-jobs';
const expectedScanWorkerVersion = 3;
const statusLabels = {
  uploading:'Đang tải tài liệu', queued:'Chờ xử lý', running:'Đang xử lý', paused:'Đã tạm dừng',
  canceled:'Đã hủy', review:'Cần kiểm duyệt', completed:'Đã hoàn thành', failed:'Gặp lỗi',
};
const stageLabels = {
  upload:'Tải tài liệu', uploading:'Tải tài liệu', render:'Kết xuất trang',
  extract:'Trích xuất câu hỏi', validate:'Đối chiếu với đề gốc', review:'Đối chiếu với đề gốc',
  solve:'Giải câu hỏi', verify:'Đối chiếu với đề gốc', answer_verify:'Kiểm chứng đáp án', classify:'Phân loại câu hỏi',
  waiting_source:'Chờ đối chiếu dữ kiện ở trang trước', questions:'Xử lý từng câu hỏi', 'retry-questions':'Thử lại các câu còn lỗi',
  audit:'Kiểm tra tính đầy đủ', finalize:'Lưu kết quả', layout:'Nhận diện câu hỏi trên trang',
  shared:'Trích xuất dữ kiện chung', answer_key:'Trích xuất đáp án chính thức',
};
const logLabels = {configuration_change:'Đã chuyển các bước kiểm chứng còn lại sang GPT TeamSoclo',
  resume:'Đã yêu cầu tiếp tục tác vụ'};
const providerLabels = {openai:'OpenAI',teamsoclo:'TeamSoclo / GPT',claude:'Claude',grok:'Grok',gemini:'Gemini'};
const progressLabels = {
  extract:'Tiến độ trích xuất',verify:'Tiến độ kiểm định nguồn',solve:'Tiến độ giải đề',
  answer_verify:'Tiến độ kiểm chứng đáp án',classify:'Tiến độ phân loại',overall:'Tiến độ toàn bộ tác vụ',
};
const errorLabels = {
  'not-found':'Không tìm thấy tác vụ hoặc Worker chưa có tính năng quét nền.',
  'scan-job-not-found':'Không tìm thấy tác vụ quét.',
  'scan-job-conflict':'Trạng thái tác vụ vừa thay đổi. Hãy tải lại trước khi tiếp tục.',
  'scan-job-state':'Trạng thái tác vụ vừa thay đổi. Hãy tải lại trước khi tiếp tục.',
  'scan-job-disabled':'Xử lý tác vụ quét đang tắt trên Worker.',
  'scan-job-input':'Tài liệu, bộ đề hoặc ảnh trang lưu trên máy chủ chưa hợp lệ.',
  'scan-job-paused':'Đã tạm dừng tác vụ.',
  'scan-job-needs-review':'Trang đã xử lý xong và đang chờ kiểm duyệt.',
  'scan-job-budget':'Tác vụ đã chạm hạn mức API.',
  'scan-job-upstream-config':'Tác vụ tạm dừng vì nhà cung cấp từ chối cấu hình. Xem mã lỗi và tham số bên dưới.',
  'bank-ai-job-budget':'Ngân sách token còn lại chưa đủ cho lượt AI này.',
  'scan-job-budget-exhausted':'Tác vụ đã chạm hạn mức API.',
  'bank-ai-limit':'Đã dùng hết lượt GPT hôm nay.',
  'scan-job-duplicate':'Có câu trùng bản chép giữa hai trang. Cần đối chiếu đề gốc.',
  'scan-job-interrupted':'Lượt xử lý trước bị gián đoạn. Đã giữ các bước có kết quả.',
  'scan-job-reconfigure-confirmation':'Cần xác nhận chuyển phương thức kiểm chứng.',
  'scan-job-target-missing':'Chưa tìm thấy câu hỏi trong vùng ảnh đã chọn.',
  'bank-ai-provider-changed':'Nhà cung cấp trích xuất đã thay đổi. Kiểm tra cấu hình API AI.',
  'bank-ai-verifier-changed':'Nhà cung cấp đối chiếu nguồn đã thay đổi. Kiểm tra cấu hình API AI.',
  'bank-solve-review':'Câu hỏi hoặc dữ kiện chung cần được kiểm duyệt trước khi giải.',
  'bank-ai-timeout':'Nhà cung cấp AI phản hồi quá thời gian.',
  'bank-ai-client-timeout':'Yêu cầu đã hết thời gian chờ phía máy khách.',
  'bank-ai-worker-timeout':'Worker đã đạt thời gian chờ phản hồi của nhà cung cấp.',
  'bank-ai-upstream-timeout':'Nhà cung cấp báo hết thời gian xử lý.',
  'bank-ai-overloaded':'Nhà cung cấp đang quá tải.',
  'bank-ai-quota':'Nhà cung cấp đang giới hạn lượt gọi.',
  'bank-ai-key':'Nhà cung cấp từ chối khóa hoặc quyền dùng mô hình.',
  'bank-ai-capability':'Mô hình đã chọn chưa hỗ trợ tính năng cần cho bước này.',
  'bank-ai-model':'Nhà cung cấp từ chối mô hình hoặc tính năng cần cho bước này.',
  'bank-ai-upstream-request':'Nhà cung cấp từ chối yêu cầu.',
  'bank-ai-credits':'Tài khoản API đã hết số dư hoặc chạm hạn mức chi tiêu.',
  'bank-ai-disabled':'Chưa cấu hình khóa API cho tác vụ.',
  'bank-ai-connect':'Worker chưa kết nối được với nhà cung cấp AI.',
  'bank-ai-provider':'Nhà cung cấp trả lỗi chung.',
  'bank-ai-incomplete':'Nhà cung cấp trả kết quả chưa đầy đủ.',
  'bank-ai-output-limit':'Kết quả đã chạm giới hạn token đầu ra hoặc ngữ cảnh của mô hình.',
  'bank-ai-malformed-json':'Nhà cung cấp trả dữ liệu JSON không hợp lệ.',
  'bank-ai-truncated':'Phản hồi bị cắt trước khi có kết quả đầy đủ.',
  'bank-ai-response-format':'Nhà cung cấp trả định dạng phản hồi không được hỗ trợ.',
  'bank-ai-content-filter':'Nhà cung cấp đã lọc nội dung phản hồi.',
  'configuration-error':'Worker thiếu cấu hình máy chủ.',
  'database-error':'Worker chưa đọc hoặc cập nhật được dữ liệu của tác vụ.',
  'unauthenticated':'Phiên đăng nhập đã hết hạn.',
  'admin-required':'Cần quyền quản trị viên.',
  'invalid-request':'Dữ liệu tác vụ chưa hợp lệ.',
};
const numberFormat = new Intl.NumberFormat('vi-VN');
const dateFormat = new Intl.DateTimeFormat('vi-VN',{dateStyle:'short',timeStyle:'medium'});
const getLabel = (labels,value) => Object.hasOwn(labels,value) ? labels[value] : value;

export function scanWorkerWarning(version) {
  if (String(version)===String(expectedScanWorkerVersion)) return '';
  const found = /^\d{1,6}$/u.test(String(version)) ? 'Worker đang chạy phiên bản ' + version : 'Chưa xác định được phiên bản Worker';
  return found + '. Giao diện này cần phiên bản ' + expectedScanWorkerVersion + ' để hỗ trợ đầy đủ tác vụ quét và kiểm tra chéo.';
}

export async function requestScanJob(action,payload = {},signal,onVersion) {
  const user = getCurrentUser();
  if (!user) throw Object.assign(Error(errorLabels.unauthenticated),{code:'unauthenticated'});
  const token = await user.getIdToken();
  signal?.throwIfAborted();
  if (getCurrentUser() !== user) throw Error('Tài khoản đã thay đổi.');
  const deadline = AbortSignal.timeout(60_000);
  let response, data;
  try {
    response = await fetch(scanJobsApi,{
      method:'POST',cache:'no-store',
      headers:{Authorization:'Bearer ' + token,'Content-Type':'application/json'},
      body:JSON.stringify({...payload,action}),
      signal:signal ? AbortSignal.any([signal,deadline]) : deadline,
    });
    data = await response.json().catch(()=>null);
  } catch {
    signal?.throwIfAborted();
    if (deadline.aborted) throw Error('Máy chủ tác vụ chưa phản hồi trong thời gian chờ.');
    throw Error('Chưa kết nối được máy chủ tác vụ.');
  }
  signal?.throwIfAborted();
  if (deadline.aborted) throw Error('Máy chủ tác vụ chưa phản hồi trong thời gian chờ.');
  if (getCurrentUser() !== user) throw Error('Tài khoản đã thay đổi.');
  const version = response.headers.get('X-Research-Scan-Version') ??
    (Array.isArray(data?.result) ? data.result[0]?.engineVersion : data?.result?.engineVersion);
  onVersion?.(version);
  if (!response.ok || !data?.ok) {
    const code = typeof data?.error === 'string' ? data.error
      : ({401:'unauthenticated',403:'admin-required',404:'not-found'})[response.status] || 'scan-jobs-error';
    const label = Object.hasOwn(errorLabels,code) ? errorLabels[code] : 'Máy chủ chưa hoàn tất yêu cầu tác vụ.';
    throw Object.assign(Error(label + ' (Worker ' + response.status + ' · ' + code + ')'),{code,status:response.status});
  }
  return data.result;
}

const count = value => Array.isArray(value) ? value.length : Math.max(0,Number(value) || 0);
const formatCount = value => numberFormat.format(count(value));
const jobName = job => job.name || job.title || job.id;
const timeOf = value => typeof value === 'number' ? value : Date.parse(value);
const formatDate = value => {
  const time = timeOf(value);
  return Number.isFinite(time) ? dateFormat.format(time) : '';
};
const jobIsActive = job => ['uploading','queued','running'].includes(job.status);
const canRetry = job => job.can_retry ?? (['review','paused','queued'].includes(job.status) && count(job.failed_pages) > 0);
const canView = job => Boolean(count(job.completed_pages) || count(job.extracted_pages) || count(job.extracted_questions) ||
  ['review','completed'].includes(job.status));

function formatDuration(elapsed) {
  if (!Number.isFinite(elapsed)) return '—';
  const seconds = Math.max(0,Math.floor(elapsed/1000));
  return [Math.floor(seconds/3600) && Math.floor(seconds/3600) + ' giờ',
    Math.floor(seconds/60)%60 && Math.floor(seconds/60)%60 + ' phút',seconds%60 + ' giây'].filter(Boolean).join(' ');
}

function elapsedTime(job) {
  const ended = jobIsActive(job) ? Date.now() : timeOf(job.updated_at);
  return formatDuration(Number(job.elapsed_ms ?? (ended - timeOf(job.started_at ?? job.created_at))));
}

function displayError(error) {
  const code = diagnosticId(typeof error === 'string' ? error : error?.code ?? error?.error);
  const message = Object.hasOwn(errorLabels,code) ? errorLabels[code] : '';
  return message ? message + ' (' + code + ')' : code;
}

const diagnosticId = value => typeof value==='string' && /^[\w.:[\]()/+-]{1,120}$/u.test(value) &&
  !/^(?:sk[-_]|bearer[-_]|AIza|eyJ)/u.test(value) ? value : '';
const httpStatus = value => Number.isInteger(value) && value >= 100 && value <= 599 ? value : null;
const readLogTime = entry => entry?.at ?? entry?.time ?? entry?.timestamp;

function describeLog(entry) {
  const details = entry?.diagnostics;
  const provider = diagnosticId(details?.provider);
  const model = diagnosticId(details?.model);
  const upstreamCode = diagnosticId(details?.upstreamErrorCode);
  const upstreamType = diagnosticId(details?.upstreamErrorType);
  const upstreamParam = diagnosticId(details?.upstreamErrorParam);
  const requestId = diagnosticId(details?.requestId);
  const question = diagnosticId(String(details?.targetQuestion ?? entry?.question ?? ''));
  const attempt = details?.attempt || entry?.attempt;
  return [entry?.current ? 'Lỗi đang tồn tại' : '', formatDate(readLogTime(entry)),
    entry?.page ? 'Trang ' + entry.page : '',
    question ? 'Câu ' + question : '',
    getLabel(stageLabels,diagnosticId(entry?.stage ?? details?.stage)),
    Object.hasOwn(logLabels,entry?.event) ? logLabels[entry.event] : '',
    getLabel(providerLabels,provider),model,displayError(entry),
    httpStatus(details?.httpStatus) ? 'HTTP ' + details.httpStatus : '',
    httpStatus(details?.upstreamStatus) && details.upstreamStatus !== details.httpStatus ? 'Upstream ' + details.upstreamStatus : '',
    diagnosticId(details?.incompleteReason ?? entry?.incompleteReason),upstreamCode && 'Mã upstream ' + upstreamCode,
    upstreamType && 'Loại lỗi ' + upstreamType,upstreamParam && 'Tham số lỗi ' + upstreamParam,
    requestId && 'Request ID ' + requestId,
    Number.isFinite(details?.durationMs) ? formatDuration(details.durationMs) : '',
    attempt ? 'Lần thử ' + formatCount(attempt) : '',
  ].filter(Boolean).join(' · ');
}

function renderMetrics(node,metrics) {
  node.innerHTML = metrics.map(([label,value])=>
    '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>').join('');
}

function syncProgress(node,name,stage) {
  const progress = node.querySelector('[data-job-progress="' + name + '"]');
  const percent = typeof stage === 'number' ? stage : stage?.percent;
  if (Number.isFinite(percent)) progress.value = Math.min(100,Math.max(0,percent));
  else progress.removeAttribute('value');
  progress.hidden = !Number.isFinite(percent);
  progress.nextElementSibling.textContent = stage===null ? 'Đã tắt'
    : Number.isFinite(percent) ? formatCount(progress.value) + '%' : '—';
  if (Number.isFinite(stage?.completed) && Number.isFinite(stage?.total)) {
    progress.setAttribute('aria-valuetext',formatCount(stage.completed) + ' / ' + formatCount(stage.total));
  } else progress.removeAttribute('aria-valuetext');
}

function syncProviders(node,job) {
  const options = job.options || {};
  const providers = [
    ['extract','Trích xuất',options.provider,options.model],
    ['verify','Kiểm định nguồn',options.verifier,options.verifierModel],
    ['solve','Giải đề',options.solverProvider,options.solverModel],
    ['answer_verify','Kiểm chứng đáp án',options.solverVerifierProvider,options.solverVerifierModel],
    ['classify','Phân loại',options.solverProvider,options.solverModel],
  ];
  const metrics = providers.filter(([stage])=>job.stage_progress?.[stage]!==null)
    .map(([stage,label,configuredProvider,configuredModel])=>{
      const {provider = configuredProvider,model = configuredModel} = job.stageProviders?.[stage] || {};
      return [label,[getLabel(providerLabels,diagnosticId(provider)),diagnosticId(model)].filter(Boolean).join(' / ') || '—'];
    });
  const mode = job.verification_mode ?? options.verificationMode;
  if (mode==='teamsoclo_crosscheck' || (!mode && options.verifier==='teamsoclo')) {
    metrics.push(['Phương thức kiểm chứng','Kiểm tra chéo bằng GPT TeamSoclo qua các lượt riêng']);
  } else if (options.verifier) {
    metrics.push(['Phương thức kiểm chứng','Đối chiếu với đề gốc bằng ' + getLabel(providerLabels,diagnosticId(options.verifier))]);
  }
  renderMetrics(node.querySelector('[data-job-providers]'),metrics);
}

function syncActiveRequest(node,job) {
  const active = node.querySelector('[data-job-active]');
  active.hidden = job.status !== 'running' || !job.active_page;
  if (active.hidden) return;
  const question = job.active_question?.question_number ?? job.active_question;
  const metrics = [
    ['Trang đang xử lý',formatCount(job.active_page)],
    ['Câu đang xử lý',typeof question === 'number' || typeof question === 'string' && question ? question : '—'],
    ['Giai đoạn',getLabel(stageLabels,job.active_stage || job.current_stage) || '—'],
    ['Nhà cung cấp',getLabel(providerLabels,job.active_provider) || '—'],
    ['Mô hình',diagnosticId(job.active_model || job.stageProviders?.[job.active_stage]?.model) || '—'],
    ['Thời gian yêu cầu',formatDuration(Date.now() - timeOf(job.active_since))],
    ['Lần thử',job.active_attempt ? formatCount(job.active_attempt) : '—'],
  ];
  renderMetrics(active,metrics);
}

function syncJobDetails(node,job) {
  const name = node.querySelector('[data-job-name]');
  const state = node.querySelector('[data-job-state]');
  const range = job.start && job.end ? ' · Trang ' + job.start + '–' + job.end : '';
  const stage = !job.active_page && Object.hasOwn(stageLabels,job.current_stage) ? stageLabels[job.current_stage] : '';
  const percent = job.status === 'completed' ? 100 : Math.min(99,count(job.stage_progress?.overall?.percent ?? job.percent));
  const total = count(job.total_pages);
  const completed = count(job.completed_pages);
  const extracted = count(job.extracted_pages ?? completed);
  const extractionPercent = Math.min(100,count(job.extraction_percent ?? (total ? Math.floor(extracted/total*100) : 0)));
  name.textContent = jobName(job);
  state.textContent = [getLabel(statusLabels,job.status),stage].filter(Boolean).join(' · ') + range;
  for (const name of Object.keys(progressLabels)) {
    const stage = job.stage_progress?.[name];
    const fallback = name==='extract' ? extractionPercent : name==='overall' ? percent : undefined;
    syncProgress(node,name,name==='overall' && stage ? {...stage,percent} : stage===undefined ? fallback : stage);
  }
  syncProviders(node,job);
  syncActiveRequest(node,job);

  const apiCalls = job.options?.maxCalls ?? job.maxCalls;
  const apiTokens = job.options?.maxTokens ?? job.maxTokens;
  const used = (value,limit) => formatCount(value) + (limit == null ? '' : '/' + formatCount(limit));
  const active = count(job.active_pages ?? job.processing_pages ?? (job.status === 'running' ? 1 : 0));
  const retry = count(job.retry_pages);
  const review = count(job.review_pages);
  const failed = count(job.failed_pages);
  const pending = job.review_pages == null && job.total_pages != null
    ? Math.max(0,total - completed - active - retry - failed) : count(job.pending_pages);
  const metrics = [
    ['Tổng số trang',formatCount(total)],['Trang chờ xử lý',formatCount(pending)],
    ['Trang đang chạy',formatCount(active)],['Trang chờ thử lại',formatCount(retry)],
    ['Trang đã hoàn thành',formatCount(completed)],['Trang cần kiểm duyệt',formatCount(review)],
    ['Trang thất bại',formatCount(failed)],['Câu đã trích xuất',formatCount(job.extracted_questions)],
    ['Câu đã kiểm định',job.source_verified_questions == null ? '—' : formatCount(job.source_verified_questions)],
    ['Câu đã giải',formatCount(job.solved_questions)],
    ['Câu đã kiểm chứng',formatCount(job.answer_verified_questions ?? job.verified_questions)],
    ...(job.classified_questions == null ? [] : [['Câu đã phân loại',formatCount(job.classified_questions)]]),
    ['Số lần thử lại',formatCount(job.retry_count)],['Lượt gọi AI của tác vụ',used(job.calls,apiCalls)],
    ['Token đã ghi nhận',used(job.tokens,apiTokens)],
    ...(job.reserved_unknown_tokens ? [['Token tạm giữ trong hạn mức',formatCount(job.reserved_unknown_tokens)]] : []),
  ];
  if (job.status === 'uploading' && Array.isArray(job.missingPages)) {
    metrics.splice(1,0,['Trang đã tải',formatCount(total-job.missingPages.length)]);
  }
  if (job.daily_call_limit != null) metrics.push(['Lượt gọi AI hôm nay',job.daily_calls == null
    ? 'Tối đa ' + formatCount(job.daily_call_limit) : used(job.daily_calls,job.daily_call_limit)]);
  if (job.estimated_calls != null) metrics.push(['Ước tính lượt gọi',formatCount(job.estimated_calls)]);
  if (count(job.unknown_usage_calls)) metrics.push(['Token chưa xác định',formatCount(job.unknown_usage_calls) + ' lượt gọi']);
  metrics.push(['Thời gian xử lý',elapsedTime(job)]);
  const updated = formatDate(job.updated_at);
  if (updated) metrics.push(['Cập nhật lúc',updated]);
  renderMetrics(node.querySelector('[data-job-metrics]'),metrics);

  const retryDetails = node.querySelector('[data-job-retry]');
  const retryAt = formatDate(job.next_retry_at);
  const retryReason = displayError(job.retry_reason);
  const pauseReason = job.status==='paused' ? displayError(job.pause_reason || job.last_error || 'scan-job-paused') : '';
  retryDetails.hidden = !(retryAt || retryReason || pauseReason);
  node.querySelector('[data-job-retry-time]').textContent = retryAt;
  node.querySelector('[data-job-retry-reason]').textContent = retryReason;
  node.querySelector('[data-job-retry-time]').parentElement.hidden = !retryAt;
  node.querySelector('[data-job-retry-reason]').parentElement.hidden = !retryReason;
  const pause = node.querySelector('[data-job-pause-reason]');
  pause.textContent = pauseReason;
  pause.parentElement.hidden = !pauseReason;

  const lastError = node.querySelector('[data-job-error]');
  const unresolved = job.review_pages != null || retry || ['paused','review','failed'].includes(job.status);
  const error = unresolved && !['completed','canceled'].includes(job.status) && job.last_error &&
    !['scan-job-paused','scan-job-needs-review'].includes(job.last_error)
    ? displayError(job.last_error) || 'Lỗi xử lý tác vụ.' : '';
  lastError.textContent = error && error!==retryReason && error!==pauseReason ? 'Lỗi đang tồn tại · ' + error : '';
  lastError.hidden = !lastError.textContent;
  const logs = node.querySelector('[data-job-logs]');
  const journal = node.querySelector('[data-job-journal]');
  const entries = Array.isArray(job.logs) ? [...job.logs] : [];
  if (Number(job.engineVersion || 0)<expectedScanWorkerVersion) entries.reverse();
  entries.sort((left,right)=>(timeOf(readLogTime(right)) || 0)-(timeOf(readLogTime(left)) || 0));
  journal.hidden = !entries.length;
  logs.innerHTML = entries.map(entry=>'<li>' + esc(describeLog(entry)) + '</li>').join('');
}

export function openScanJobs(root,{onResult,upload,initialId} = {}) {
  const request = new AbortController();
  let selectedId = initialId || '';
  let jobs = [];
  let selected;
  let budgetId;
  let timer;
  let refreshing = false;
  let refreshQueued = false;
  let refreshFailed = false;
  let busy = false;
  let confirmCancel = false;
  let confirmVerification = false;

  const node = dialog(root,'Theo dõi tác vụ AI',
    '<div class="research-job-picker"><label><span>Tác vụ quét PDF / Word</span><select data-scan-jobs disabled>' +
    '<option value="">Đang tải tác vụ…</option></select></label>' +
    button('Cập nhật','refresh') + '</div><p data-job-empty hidden>Chưa có tác vụ quét tài liệu.</p>' +
    '<p data-job-worker-warning class="research-job-error" role="status" hidden></p>' +
    '<section data-job-detail hidden class="research-job-detail"><header><h3 data-job-name></h3><p data-job-state></p></header>' +
    Object.entries(progressLabels).map(([name,label])=>
      '<div class="research-job-progress"><label for="research-scan-' + name + '">' + label + '</label>' +
      '<progress id="research-scan-' + name + '" data-job-progress="' + name + '" max="100" value="0"></progress><strong></strong></div>').join('') +
    '<dl data-job-providers class="research-job-metrics" aria-label="Nhà cung cấp và mô hình"></dl>' +
    '<dl data-job-active class="research-job-metrics" aria-label="Yêu cầu đang xử lý" hidden></dl>' +
    '<dl data-job-retry class="research-job-metrics" aria-label="Lần thử lại tiếp theo" hidden>' +
    '<div><dt>Lý do thử lại</dt><dd data-job-retry-reason></dd></div><div><dt>Dự kiến thử lại lúc</dt><dd data-job-retry-time></dd></div>' +
    '<div><dt>Lý do tạm dừng</dt><dd data-job-pause-reason></dd></div></dl>' +
    '<dl data-job-metrics class="research-job-metrics" aria-label="Thống kê tác vụ"></dl>' +
    '<p data-job-error class="research-job-error" hidden></p>' +
    '<details data-job-journal hidden><summary>Nhật ký lỗi và xử lý</summary><ul data-job-logs></ul></details>' +
    '<details data-job-budget hidden><summary>Hạn mức API khi tiếp tục</summary>' +
    '<p data-job-budget-required hidden>Cần cấp thêm hạn mức API để thử lại các phần bị lỗi.</p>' +
    '<form class="research-form">' +
    '<label><span>Tổng số lượt gọi</span><input name="maxCalls" type="number" min="1" max="5000" step="1" placeholder="Giữ hạn mức hiện tại"></label>' +
    '<label><span>Tổng số token</span><input name="maxTokens" type="number" min="1" max="100000000" step="1" placeholder="Giữ hạn mức hiện tại"></label>' +
    '</form></details>' +
    '<div class="research-actions" data-job-actions>' +
      button('Xem kết quả đã xử lý','result','hidden','primary') +
      button('Tiếp tục tải tài liệu','upload','hidden','primary') +
      button('Tạm dừng','pause','hidden') + button('Tiếp tục','resume','hidden') +
      button('Chuyển kiểm chứng sang GPT TeamSoclo','reconfigure','hidden') +
      button('Thử lại các phần bị lỗi','retry','hidden') + button('Hủy tác vụ','cancel','hidden','danger') +
    '</div><div data-job-cancel hidden><p>Xác nhận hủy tác vụ này?</p><div class="research-actions">' +
      button('Giữ tác vụ','keep') + button('Xác nhận hủy','confirm-cancel','','danger') +
    '</div></div><div data-job-reconfigure hidden>' +
      '<p>Chuyển các bước kiểm chứng còn cần xử lý sang GPT TeamSoclo? Tác vụ sẽ tiếp tục từ dữ liệu đã lưu.</p><div class="research-actions">' +
      button('Giữ cấu hình','keep-verification') + button('Xác nhận chuyển','confirm-reconfigure','','primary') +
    '</div></div></section>',()=>{
      clearTimeout(timer);
      request.abort();
    });
  node.classList.add('research-scan-jobs');
  const control = action => node.querySelector('[data-action="' + action + '"]');
  const picker = node.querySelector('[data-scan-jobs]');
  const detail = node.querySelector('[data-job-detail]');
  const empty = node.querySelector('[data-job-empty]');
  const notice = node.querySelector('.research-status');
  const budget = node.querySelector('[data-job-budget]');
  const budgetRequired = node.querySelector('[data-job-budget-required]');
  const form = budget.querySelector('form');
  const cancelPanel = node.querySelector('[data-job-cancel]');
  const verificationPanel = node.querySelector('[data-job-reconfigure]');
  const warning = node.querySelector('[data-job-worker-warning]');

  function showVersion(version) {
    warning.textContent = scanWorkerWarning(version);
    warning.hidden = !warning.textContent;
  }

  function render() {
    const job = selected?.id === selectedId ? selected : null;
    let options = jobs;
    if (job) options = jobs.some(item=>item.id === job.id)
      ? jobs.map(item=>item.id === job.id ? job : item) : [job,...jobs];
    if (options.length) {
      const markup = options.map(item=>'<option value="' + esc(item.id) + '">' + esc(jobName(item) + ' · ' +
        (getLabel(statusLabels,item.status) || '')) + '</option>').join('');
      if (picker.innerHTML !== markup) picker.innerHTML = markup;
      picker.value = selectedId;
    } else picker.innerHTML = '<option value="">Chưa có tác vụ</option>';
    picker.disabled = busy || !options.length;
    empty.hidden = Boolean(options.length || selectedId);
    detail.hidden = !job;
    control('refresh').disabled = busy;
    if (!job) return;
    syncJobDetails(detail,job);
    const actions = {
      result:typeof onResult === 'function' && canView(job),
      upload:typeof upload === 'function' && job.status === 'uploading',
      pause:['queued','running'].includes(job.status),
      resume:job.status === 'paused',
      retry:canRetry(job),
      cancel:!['canceled','completed'].includes(job.status),
      reconfigure:Boolean(job.can_reconfigure_verification),
    };
    for (const [action,visible] of Object.entries(actions)) {
      control(action).hidden = !visible;
      control(action).disabled = busy;
    }
    budget.hidden = !actions.resume && !actions.retry;
    const changedBudget = budgetId !== job.id;
    if (changedBudget || budget.hidden) {
      budget.open = false;
      form.reset();
      budgetId = job.id;
    }
    if (job.retry_requires_budget && (changedBudget || budgetRequired.hidden)) budget.open = true;
    budgetRequired.hidden = !job.retry_requires_budget;
    cancelPanel.hidden = !confirmCancel || !actions.cancel;
    verificationPanel.hidden = !confirmVerification || !actions.reconfigure;
    control('confirm-cancel').disabled = busy;
    control('keep').disabled = busy;
    control('confirm-reconfigure').disabled = busy;
    control('keep-verification').disabled = busy;
    for (const input of form.elements) input.disabled = busy;
  }

  async function refresh() {
    clearTimeout(timer);
    if (!node.open) return;
    if (refreshing || busy) {
      refreshQueued = true;
      return;
    }
    refreshing = true;
    try {
      const list = await requestScanJob('list',{},request.signal,showVersion);
      if (!node.open || busy) return;
      jobs = list;
      if (!selectedId) selectedId = jobs[0]?.id || '';
      const id = selectedId;
      const job = id ? await requestScanJob('get',{id},request.signal,showVersion) : null;
      if (!node.open || busy || selectedId !== id) return;
      selected = job;
      if (refreshFailed || notice.getAttribute('role') !== 'alert') status(notice,'');
      refreshFailed = false;
      render();
    } catch (error) {
      if (!node.open || busy) return;
      if (selectedId && jobs.length && selectedId !== jobs[0].id && ['not-found','scan-job-not-found'].includes(error.code)) {
        selectedId = jobs[0].id;
        refreshQueued = true;
      }
      if (notice.getAttribute('role') !== 'alert' || refreshFailed) {
        status(notice,error.message,true);
        refreshFailed = true;
      }
      if (!selected) render();
    } finally {
      refreshing = false;
      if (node.open && !busy) {
        const active = jobs.some(jobIsActive) || (selected && jobIsActive(selected));
        const delay = refreshQueued ? 0 : active ? 3000 : 10_000;
        refreshQueued = false;
        timer = setTimeout(refresh,delay);
      }
    }
  }

  async function changeJob(action,extra = {}) {
    if (!selected || busy) return;
    busy = true;
    clearTimeout(timer);
    render();
    refreshFailed = false;
    status(notice,'Đang cập nhật tác vụ…');
    try {
      const job = await requestScanJob(action,{id:selected.id,...extra},request.signal,showVersion);
      if (!node.open) return;
      if (job?.id === selected.id && job.status) selected = job;
      if (action === 'resume' || action === 'retry') form.reset();
      confirmCancel = false;
      confirmVerification = false;
      status(notice,'');
    } catch (error) {
      if (node.open) status(notice,error.message,true);
    } finally {
      busy = false;
      if (node.open) {
        render();
        void refresh();
      }
    }
  }

  picker.addEventListener('change',()=>{
    selectedId = picker.value;
    confirmCancel = false;
    confirmVerification = false;
    detail.hidden = true;
    refreshFailed = false;
    status(notice,'Đang tải tiến độ…');
    void refresh();
  });
  control('refresh').onclick = ()=>{
    refreshFailed = false;
    status(notice,'Đang cập nhật tác vụ…');
    void refresh();
  };
  control('pause').onclick = ()=>void changeJob('pause');
  control('cancel').onclick = ()=>{
    confirmCancel = true;
    confirmVerification = false;
    render();
    control('keep').focus();
  };
  control('keep').onclick = ()=>{
    confirmCancel = false;
    render();
    control('cancel').focus();
  };
  control('confirm-cancel').onclick = ()=>void changeJob('cancel');
  control('reconfigure').onclick = ()=>{
    confirmCancel = false;
    confirmVerification = true;
    render();
    control('keep-verification').focus();
  };
  control('keep-verification').onclick = ()=>{
    confirmVerification = false;
    render();
    control('reconfigure').focus();
  };
  control('confirm-reconfigure').onclick = ()=>void changeJob('reconfigureVerification',
    {confirmation:true,verificationMode:'teamsoclo_crosscheck'});
  function continueJob(action) {
    if (!form.checkValidity()) {
      budget.open = true;
      form.reportValidity();
      return;
    }
    const caps = new FormData(form);
    const limits = {};
    for (const field of ['maxCalls','maxTokens']) {
      if (!caps.get(field)) continue;
      limits[field] = Number(caps.get(field));
    }
    if (action === 'retry' && selected?.retry_requires_budget && !Object.keys(limits).length) {
      budget.open = true;
      form.elements.namedItem('maxCalls').focus();
      return;
    }
    void changeJob(action,limits);
  }
  control('retry').onclick = ()=>continueJob('retry');
  control('resume').onclick = ()=>continueJob('resume');
  form.onsubmit = event=>{
    event.preventDefault();
    control(control('resume').hidden ? 'retry' : 'resume').click();
  };
  async function openJob(callback) {
    if (!selected || busy || typeof callback !== 'function') return;
    const job = selected;
    node.close();
    try { await callback(job); }
    catch (error) {
      if (!root.isConnected) return;
      const center = openScanJobs(root,{onResult,upload,initialId:job.id});
      status(center.querySelector('.research-status'),error.message,true);
    }
  }
  control('result').onclick = ()=>void openJob(onResult);
  control('upload').onclick = ()=>void openJob(upload);
  void refresh();
  return node;
}
