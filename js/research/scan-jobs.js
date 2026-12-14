import {getCurrentUser} from '../cloud.js';
import {escapeHtml as esc} from '../utils.js';
import {button,dialog,status} from './ui.js?v=research-bank-management';

const scanJobsApi = 'https://dark-tooth-7030.n2s96kd69k.workers.dev/api/research/scan-jobs';
const statusLabels = {
  uploading:'Đang tải tài liệu', queued:'Chờ xử lý', running:'Đang xử lý', paused:'Đã tạm dừng',
  canceled:'Đã hủy', review:'Cần kiểm duyệt', completed:'Đã hoàn thành', failed:'Gặp lỗi',
};
const stageLabels = {
  upload:'Tải tài liệu', uploading:'Tải tài liệu', render:'Kết xuất trang',
  extract:'Trích xuất câu hỏi', validate:'Đối chiếu với đề gốc', review:'Đối chiếu với đề gốc',
  solve:'Giải câu hỏi', verify:'Đối chiếu với đề gốc', answer_verify:'Kiểm chứng đáp án', classify:'Phân loại câu hỏi',
  questions:'Xử lý từng câu hỏi', 'retry-questions':'Thử lại các câu còn lỗi',
  audit:'Kiểm tra tính đầy đủ', finalize:'Lưu kết quả',
};
const errorLabels = {
  'not-found':'Không tìm thấy tác vụ hoặc Worker chưa có tính năng quét nền.',
  'scan-job-not-found':'Không tìm thấy tác vụ quét.',
  'scan-job-conflict':'Trạng thái tác vụ vừa thay đổi. Hãy tải lại trước khi tiếp tục.',
  'scan-job-state':'Trạng thái tác vụ vừa thay đổi. Hãy tải lại trước khi tiếp tục.',
  'scan-job-disabled':'Xử lý tác vụ quét đang tắt trên Worker.',
  'scan-job-input':'Tài liệu, bộ đề hoặc ảnh trang lưu trên máy chủ chưa hợp lệ.',
  'scan-job-paused':'Đã tạm dừng tác vụ.',
  'scan-job-budget':'Tác vụ đã chạm hạn mức API.',
  'scan-job-budget-exhausted':'Tác vụ đã chạm hạn mức API.',
  'bank-ai-limit':'Đã dùng hết lượt GPT hôm nay.',
  'scan-job-duplicate':'Có câu trùng bản chép giữa hai trang. Cần đối chiếu đề gốc.',
  'scan-job-interrupted':'Lượt xử lý trước bị gián đoạn. Đã giữ các bước có kết quả.',
  'bank-ai-provider-changed':'Nhà cung cấp trích xuất đã thay đổi. Kiểm tra cấu hình API AI.',
  'bank-ai-verifier-changed':'Nhà cung cấp đối chiếu nguồn đã thay đổi. Kiểm tra cấu hình API AI.',
  'bank-solve-review':'Câu hỏi hoặc dữ kiện chung cần được kiểm duyệt trước khi giải.',
  'bank-ai-timeout':'Nhà cung cấp AI phản hồi quá thời gian.',
  'bank-ai-quota':'Nhà cung cấp đang giới hạn lượt gọi.',
  'bank-ai-key':'Nhà cung cấp từ chối khóa hoặc quyền dùng mô hình.',
  'bank-ai-credits':'Tài khoản API đã hết số dư hoặc chạm hạn mức chi tiêu.',
  'bank-ai-disabled':'Chưa cấu hình khóa API cho tác vụ.',
  'bank-ai-connect':'Worker chưa kết nối được với nhà cung cấp AI.',
  'configuration-error':'Worker thiếu cấu hình máy chủ.',
  'database-error':'Worker chưa đọc hoặc cập nhật được dữ liệu của tác vụ.',
  'unauthenticated':'Phiên đăng nhập đã hết hạn.',
  'admin-required':'Cần quyền quản trị viên.',
  'invalid-request':'Dữ liệu tác vụ chưa hợp lệ.',
};
const numberFormat = new Intl.NumberFormat('vi-VN');
const dateFormat = new Intl.DateTimeFormat('vi-VN',{dateStyle:'short',timeStyle:'medium'});
const getLabel = (labels,value) => Object.hasOwn(labels,value) ? labels[value] : value;

export async function requestScanJob(action,payload = {},signal) {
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
const jobIsActive = job => ['uploading','queued','running'].includes(job.status);
const canRetry = job => ['review','paused','queued'].includes(job.status) && count(job.failed_pages) > 0;
const canView = job => Boolean(count(job.completed_pages) || count(job.extracted_questions) ||
  ['review','completed'].includes(job.status));

function elapsedTime(job) {
  const updated = timeOf(job.updated_at);
  const started = timeOf(job.started_at ?? job.created_at);
  const elapsed = Number(job.elapsed_ms ?? (jobIsActive(job) ? Date.now() - started : updated - started));
  if (!Number.isFinite(elapsed)) return '—';
  const seconds = Math.max(0,Math.floor(elapsed/1000));
  return [Math.floor(seconds/3600) && Math.floor(seconds/3600) + ' giờ',
    Math.floor(seconds/60)%60 && Math.floor(seconds/60)%60 + ' phút',seconds%60 + ' giây'].filter(Boolean).join(' ');
}

function displayError(error) {
  const code = typeof error === 'string' ? error : error?.code ?? error?.error;
  const message = typeof code === 'string' ? getLabel(errorLabels,code) : '';
  return error?.message || (message && message !== code ? message + ' (' + code + ')' : message);
}

function syncJobDetails(node,job) {
  const name = node.querySelector('[data-job-name]');
  const state = node.querySelector('[data-job-state]');
  const progress = node.querySelector('progress');
  const range = job.start && job.end ? ' · Trang ' + job.start + '–' + job.end : '';
  const stage = Object.hasOwn(stageLabels,job.current_stage) ? stageLabels[job.current_stage] : '';
  const percent = job.status === 'completed' ? 100 : Math.min(99,count(job.percent));
  name.textContent = jobName(job);
  state.textContent = [getLabel(statusLabels,job.status),stage].filter(Boolean).join(' · ') + range;
  progress.value = percent;
  node.querySelector('[data-job-percent]').textContent = formatCount(percent) + '%';

  const apiCalls = job.options?.maxCalls ?? job.maxCalls;
  const apiTokens = job.options?.maxTokens ?? job.maxTokens;
  const used = (value,limit) => formatCount(value) + (limit == null ? '' : '/' + formatCount(limit));
  const metrics = [
    ['Tổng số trang',formatCount(job.total_pages)],['Đã xử lý',formatCount(job.completed_pages)],
    ['Đang xử lý',formatCount(job.active_pages ?? job.processing_pages ?? (job.status === 'running' ? 1 : 0))],
    ['Đang chờ',formatCount(job.pending_pages)],['Đang thử lại',formatCount(job.retry_pages)],
    ['Trang gặp lỗi',formatCount(job.failed_pages)],['Câu đã trích xuất',formatCount(job.extracted_questions)],
    ['Câu đã giải',formatCount(job.solved_questions)],['Câu đã kiểm chứng',formatCount(job.verified_questions)],
    ['Số lần thử lại',formatCount(job.retry_count)],['Lượt gọi AI',used(job.calls,apiCalls)],
    ['Token đã dùng',used(job.tokens,apiTokens)],['Thời gian xử lý',elapsedTime(job)],
  ];
  if (job.status === 'uploading' && Array.isArray(job.missingPages)) {
    metrics.splice(1,0,['Trang đã tải',formatCount(count(job.total_pages)-job.missingPages.length)]);
  }
  const updated = timeOf(job.updated_at);
  if (Number.isFinite(updated)) metrics.push(['Cập nhật lúc',dateFormat.format(updated)]);
  node.querySelector('[data-job-metrics]').innerHTML = metrics.map(([label,value])=>
    '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>').join('');

  const lastError = node.querySelector('[data-job-error]');
  lastError.textContent = job.last_error && job.last_error !== 'scan-job-paused'
    ? displayError(job.last_error) || 'Lỗi xử lý tác vụ.' : '';
  lastError.hidden = !lastError.textContent;
  const logs = node.querySelector('[data-job-logs]');
  const journal = node.querySelector('[data-job-journal]');
  const entries = Array.isArray(job.logs) ? job.logs : [];
  journal.hidden = !entries.length;
  logs.innerHTML = entries.map(entry=>{
    const time = timeOf(entry?.at ?? entry?.time ?? entry?.timestamp);
    const label = [Number.isFinite(time) ? dateFormat.format(time) : '',
      entry?.page ? 'Trang ' + entry.page : '',getLabel(stageLabels,entry?.stage),displayError(entry)].filter(Boolean);
    return '<li>' + esc(label.join(' · ')) + '</li>';
  }).join('');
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

  const node = dialog(root,'Theo dõi tác vụ AI',
    '<div class="research-job-picker"><label><span>Tác vụ quét PDF / Word</span><select data-scan-jobs disabled>' +
    '<option value="">Đang tải tác vụ…</option></select></label>' +
    button('Cập nhật','refresh') + '</div><p data-job-empty hidden>Chưa có tác vụ quét tài liệu.</p>' +
    '<section data-job-detail hidden class="research-job-detail"><header><h3 data-job-name></h3><p data-job-state></p></header>' +
    '<div class="research-job-progress"><progress max="100" value="0" aria-label="Tiến độ quét"></progress>' +
    '<strong data-job-percent aria-hidden="true"></strong></div><dl data-job-metrics class="research-job-metrics"></dl>' +
    '<p data-job-error class="research-job-error" hidden></p>' +
    '<details data-job-journal hidden><summary>Nhật ký lỗi và xử lý</summary><ul data-job-logs></ul></details>' +
    '<details data-job-budget hidden><summary>Hạn mức API khi tiếp tục</summary>' +
    '<form class="research-form">' +
    '<label><span>Tổng số lượt gọi</span><input name="maxCalls" type="number" min="1" max="5000" step="1" placeholder="Giữ hạn mức hiện tại"></label>' +
    '<label><span>Tổng số token</span><input name="maxTokens" type="number" min="1" max="100000000" step="1" placeholder="Giữ hạn mức hiện tại"></label>' +
    '</form></details>' +
    '<div class="research-actions" data-job-actions>' +
      button('Xem kết quả đã xử lý','result','hidden','primary') +
      button('Tiếp tục tải tài liệu','upload','hidden','primary') +
      button('Tạm dừng','pause','hidden') + button('Tiếp tục','resume','hidden') +
      button('Thử lại các phần bị lỗi','retry','hidden') + button('Hủy tác vụ','cancel','hidden','danger') +
    '</div><div data-job-cancel hidden><p>Xác nhận hủy tác vụ này?</p><div class="research-actions">' +
      button('Giữ tác vụ','keep') + button('Xác nhận hủy','confirm-cancel','','danger') +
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
  const form = budget.querySelector('form');
  const cancelPanel = node.querySelector('[data-job-cancel]');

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
    };
    for (const [action,visible] of Object.entries(actions)) {
      control(action).hidden = !visible;
      control(action).disabled = busy;
    }
    budget.hidden = !actions.resume;
    if (budgetId !== job.id || !actions.resume) {
      budget.open = false;
      form.reset();
      budgetId = job.id;
    }
    cancelPanel.hidden = !confirmCancel || !actions.cancel;
    control('confirm-cancel').disabled = busy;
    control('keep').disabled = busy;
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
      const list = await requestScanJob('list',{},request.signal);
      if (!node.open || busy) return;
      jobs = list;
      if (!selectedId) selectedId = jobs[0]?.id || '';
      const id = selectedId;
      const job = id ? await requestScanJob('get',{id},request.signal) : null;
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
      const job = await requestScanJob(action,{id:selected.id,...extra},request.signal);
      if (!node.open) return;
      if (job?.id === selected.id && job.status) selected = job;
      confirmCancel = false;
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
  control('retry').onclick = ()=>void changeJob('retry');
  control('cancel').onclick = ()=>{
    confirmCancel = true;
    render();
    control('keep').focus();
  };
  control('keep').onclick = ()=>{
    confirmCancel = false;
    render();
    control('cancel').focus();
  };
  control('confirm-cancel').onclick = ()=>void changeJob('cancel');
  control('resume').onclick = ()=>{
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
    void changeJob('resume',limits);
  };
  form.onsubmit = event=>{
    event.preventDefault();
    control('resume').click();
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
