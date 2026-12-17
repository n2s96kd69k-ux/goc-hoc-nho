import {getCurrentUser} from '../cloud.js';
import {escapeHtml as esc} from '../utils.js';
import {solvingLabels} from './model.mjs?v=research-bank-management';
import {button,dialog,status} from './ui.js?v=research-bank-management';

const solveApi = 'https://dark-tooth-7030.n2s96kd69k.workers.dev/api/research/solve';
const modeLabels = {solve:'AI giải câu hỏi',verify:'Kiểm chứng lại đáp án',regenerate:'Tạo lại lời giải'};
const providerLabels = {openai:'OpenAI',teamsoclo:'TeamSoclo / GPT',claude:'Claude',grok:'Grok',gemini:'Gemini'};
const optionLabels = {
  detailed:'Tạo lời giải chi tiết cho từng câu hỏi.',
  verify:'Kiểm chứng đáp án bằng lượt AI riêng.',
  classify:'Phân loại câu hỏi theo môn học và chuyên đề.',
  difficulty:'Tự động xác định độ khó của câu hỏi.',
};
const errors = {
  unauthenticated:'Phiên đăng nhập đã hết hạn.',
  'admin-required':'Cần quyền quản trị viên.',
  'not-found':'Cập nhật Cloudflare Worker để dùng chức năng AI giải đề.',
  'invalid-request':'Yêu cầu xử lý câu hỏi chưa hợp lệ.',
  'request-too-large':'Dữ liệu câu hỏi vượt giới hạn xử lý.',
  'bank-solve-disabled':'Chưa có khóa API cho nhà cung cấp giải đề.',
  'bank-solve-not-found':'Câu hỏi hoặc bộ đề không còn khả dụng.',
  'bank-solve-version':'Câu hỏi vừa thay đổi. Thử lại với bản hiện tại.',
  'bank-solve-review':'Cần đối chiếu đề gốc và duyệt nội dung trước khi gửi AI.',
  'bank-solve-busy':'AI đang xử lý tác vụ khác. Hãy thử lại.',
  'bank-solve-budget':'Đã dùng hết hạn mức AI. Hãy thử lại sau.',
  'bank-solve-provider':'Nhà cung cấp AI chưa trả được kết quả.',
  'bank-solve-provider-changed':'Cấu hình nhà cung cấp đã thay đổi. Kiểm tra và xác nhận lại.',
  'bank-solve-unavailable':'Nhà cung cấp AI tạm thời không khả dụng.',
  'bank-solve-format':'Nhà cung cấp AI trả kết quả thiếu hoặc sai định dạng.',
  'bank-solve-timeout':'Nhà cung cấp AI phản hồi quá lâu.',
  'bank-solve-interrupted':'Lượt xử lý trước bị gián đoạn. Hãy thử lại câu này.',
  'bank-solve-verifier':'Cấu hình AI hiện tại chưa hỗ trợ phương thức kiểm chứng đã chọn.',
  'bank-ai-capability':'Mô hình AI đã chọn chưa hỗ trợ tính năng cần cho lượt kiểm chứng.',
  'bank-solve-images':'Cần kiểm tra lại hình minh họa và dữ kiện đính kèm.',
  'bank-solve-operation':'Mã lượt xử lý không khớp. Thử lại với lượt mới.',
  'bank-solve-network':'Mất kết nối khi xử lý câu hỏi. Có thể thử lại từ tiến trình đã lưu.',
  'bank-solve-pending':'AI vẫn đang xử lý câu hỏi. Thử lại để xem kết quả của lượt hiện tại.',
  'database-error':'Chưa đọc hoặc lưu được dữ liệu xử lý.',
  'service-auth-failed':'Máy chủ AI chưa kết nối được Firebase.',
  'configuration-error':'Máy chủ AI thiếu cấu hình.',
};
const activeJobs = new Set();
const idPattern = /^[\w-]{1,100}$/u;
const inFlight = new Set(['solving','verifying']);
const queueStates = ['pending','solved','verified','review','failed','skipped'];
const unresolved = new Set(['bank-solve-busy','bank-solve-budget','bank-solve-network','bank-solve-pending','database-error']);
const stopOn = new Set([...unresolved,'unauthenticated','admin-required','not-found','bank-solve-disabled',
  'bank-solve-verifier','bank-solve-provider-changed','service-auth-failed','configuration-error']);

const solverError = code => Object.assign(Error(errors[code] || 'Chưa xử lý được câu hỏi.'),{code});
const configSignature = config => JSON.stringify([config.solverProvider,config.solverModel,config.verifierProvider,
  config.verifierModel,config.verifierOptions]);
export const teamCrosscheck = 'teamsoclo_crosscheck';
export const teamCrosscheckLabel = 'Kiểm tra chéo bằng GPT TeamSoclo';
const readOptions = options => ({
  ...Object.fromEntries(Object.keys(optionLabels).map(key=>[key,options?.[key]===true])),
  ...(options?.verificationMode===teamCrosscheck && {verificationMode:teamCrosscheck}),
});

const verificationSelect = '<label class="research-wide" data-solver-method hidden><span>Phương thức kiểm chứng</span>' +
  '<select name="solver_verification_mode" disabled></select></label>';

export const solverOptionsHtml = (options, keys = Object.keys(optionLabels)) => keys.map(key=>
  '<label class="research-check research-wide"><input type="checkbox" name="solver_' + key + '"' +
    (options?.[key] ? ' checked' : '') + '> ' + optionLabels[key] + '</label>').join('') +
  verificationSelect;

export const solverFormOptions = form => readOptions({
  ...Object.fromEntries(Object.keys(optionLabels).map(key=>[key,form.elements['solver_'+key]?.checked===true])),
  verificationMode:form.elements.solver_verification_mode?.value,
});

const providerModel = (provider,model) =>
  [(Object.hasOwn(providerLabels,provider) && providerLabels[provider]) || 'API đã cấu hình',model].filter(Boolean).join(' / ');

export function solverVerifier(config,options) {
  if (options?.verificationMode===teamCrosscheck) {
    return config?.verifierOptions?.find(item=>item.provider==='teamsoclo' && item.verificationMode===teamCrosscheck) ||
      (config?.verifierProvider==='teamsoclo' && config.verifierConfigured
        ? {provider:'teamsoclo',model:config.verifierModel,verificationMode:teamCrosscheck} : null);
  }
  return config?.verifierConfigured ? {provider:config.verifierProvider,model:config.verifierModel,
    verificationMode:config.verificationMode} : null;
}

export function syncSolverVerification(form,config,{enabled,locked = false,selectedMode} = {}) {
  const select = form.elements.solver_verification_mode;
  if (!select) return;
  const defaultVerifier = solverVerifier(config);
  const options = new Map();
  if (defaultVerifier && defaultVerifier.provider!=='teamsoclo') {
    options.set('', 'Đối chiếu bằng ' + providerModel(defaultVerifier.provider,defaultVerifier.model));
  }
  const team = solverVerifier(config,{verificationMode:teamCrosscheck});
  if (team) options.set(teamCrosscheck,teamCrosscheckLabel);
  const value = selectedMode ?? (options.has(select.value) ? select.value : options.keys().next().value);
  const markup = [...options].map(([key,label])=>'<option value="' + key + '">' + esc(label) + '</option>').join('');
  if (select.innerHTML!==markup) select.innerHTML = markup;
  if (options.has(value)) select.value = value;
  select.parentElement.hidden = !enabled || !options.size;
  select.disabled = locked || select.parentElement.hidden;
}

export function solverCapabilityError(config, mode, options) {
  if (mode!=='verify' && !config?.solverConfigured) return errors['bank-solve-disabled'];
  if ((mode==='verify' || options?.verify) && !solverVerifier(config,options)) return errors['bank-solve-verifier'];
  return '';
}

export function solverProviderNotice(config, mode, options) {
  if (!config) return '';
  const checking = mode==='verify' || options?.verify;
  const verifier = checking ? solverVerifier(config,options) : null;
  const sendTo = [...new Set([config.solverConfigured && providerModel(config.solverProvider,config.solverModel),
    verifier && providerModel(verifier.provider,verifier.model)].filter(Boolean))].join(' và ');
  let method = '';
  if (verifier?.provider==='teamsoclo') {
    method = teamCrosscheckLabel + ' qua các lượt riêng' +
      (config.solverProvider==='teamsoclo' && config.solverModel===verifier.model
        ? ' dùng cùng nhà cung cấp và mô hình.' : '.');
  } else if (verifier) {
    method = verifier.provider!==config.solverProvider
      ? 'Kiểm chứng bằng nhà cung cấp riêng ' + providerModel(verifier.provider,verifier.model) + '.'
      : 'Kiểm chứng bằng lượt riêng của ' + providerModel(verifier.provider,verifier.model) + '.';
  }
  return [method,'Dữ liệu gửi đến ' + sendTo +
    ' có thể gồm nội dung câu hỏi, hình và dữ kiện liên quan. Các lượt gọi API có thể tính phí.'].filter(Boolean).join(' ');
}

async function solverRequest(user, input, signal, timeout = 175000) {
  if (getCurrentUser()!==user || !user) throw solverError('unauthenticated');
  const token = await user.getIdToken().catch(()=>{throw solverError('unauthenticated');});
  if (getCurrentUser()!==user) throw solverError('unauthenticated');
  let response;
  const deadline = AbortSignal.timeout(timeout);
  try {
    response = await fetch(solveApi,{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(input),signal:signal ? AbortSignal.any([signal,deadline]) : deadline,cache:'no-store',
    });
  } catch { throw solverError('bank-solve-network'); }
  const data = await response.json().catch(()=>null);
  if (getCurrentUser()!==user) throw solverError('unauthenticated');
  if (!response.ok || !data?.ok) {
    throw solverError(Object.hasOwn(errors,data?.error) ? data.error
      : response.status===404 ? 'not-found' : response.status===401 ? 'unauthenticated' : 'bank-solve-network');
  }
  return data.result;
}

export const loadBankSolverCapabilities = signal => solverRequest(getCurrentUser(),{action:'capabilities'},signal,15000);

const storageKey = (user,examId) => 'research-solver-v1:' + user?.uid + ':' + examId;

function readCheckpoint(key) {
  try {
    const data = JSON.parse(localStorage.getItem(key));
    if (typeof data?.id!=='string' || !idPattern.test(data.id) || !Object.hasOwn(modeLabels,data.mode) ||
        !Array.isArray(data.items) || !data.items.length || !data.items.every(item=>
          typeof item.questionId==='string' && idPattern.test(item.questionId) &&
          typeof item.operationId==='string' && idPattern.test(item.operationId) && queueStates.includes(item.state))) return null;
    return {...data,options:readOptions(data.options)};
  } catch { return null; }
}

export const hasBankSolverCheckpoint = examId => Boolean(readCheckpoint(storageKey(getCurrentUser(),examId)));

function saveCheckpoint(key, queue) {
  try {
    if (queue.items.some(({state})=>state==='pending' || state==='failed')) {
      localStorage.setItem(key,JSON.stringify(queue));
    } else if (readCheckpoint(key)?.id===queue.id) {
      localStorage.removeItem(key);
    }
  } catch {}
}

function queueSummary(items) {
  const counts = Object.fromEntries(queueStates.map(key=>[key,0]));
  for (const {state} of items) counts[state]++;
  return {
    counts, done:items.length-counts.pending,
    text:'Đã xử lý ' + (items.length-counts.pending) + '/' + items.length +
      ' câu · AI đã giải ' + counts.solved + ' · Đã kiểm chứng bằng AI ' + counts.verified +
      ' · Cần kiểm duyệt ' + counts.review + ' · Lỗi ' + counts.failed + ' · Bỏ qua ' + counts.skipped,
  };
}

function waitForPoll(signal) {
  return new Promise(resolve=>{
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort',finish);
      resolve();
    };
    const timer = setTimeout(finish,2000);
    signal.addEventListener('abort',finish,{once:true});
    if (signal.aborted) finish();
  });
}

async function solveOperation(user,input,onStage) {
  const controller = new AbortController();
  const {examId,questionId,operationId} = input;
  const poll = async ()=>{
    const until = Date.now()+175000;
    while (!controller.signal.aborted && Date.now()<until) {
      await waitForPoll(controller.signal);
      if (controller.signal.aborted) break;
      const result = await solverRequest(user,{action:'status',examId,questionId,operationId},controller.signal,7000).catch(()=>null);
      if (!result?.status) continue;
      if (!inFlight.has(result.status)) return result;
      onStage(result.status);
    }
    return null;
  };
  const polling = poll();
  try {
    const result = await solverRequest(user,input,controller.signal);
    if (!inFlight.has(result?.status)) return result;
    const terminal = await polling;
    if (terminal) return terminal;
    throw solverError('bank-solve-pending');
  } finally { controller.abort(); }
}

function recordResult(item,result) {
  item.note = '';
  if (result?.skipReason) {
    item.state = 'skipped';
  } else if (['needs_review','disputed'].includes(result?.status)) {
    item.state = 'review';
    item.note = result.error ? solverError(result.error).message : solvingLabels[result.status];
  } else if (result?.status==='failed' || result?.error) {
    item.state = 'failed';
    item.note = solverError(result.error).message;
    item.retryFresh = true;
  } else if (['solved','verified'].includes(result?.status)) {
    item.state = result.status;
  } else {
    throw solverError('bank-solve-provider');
  }
}

export function openBankSolver(root,{
  examId,title,questionIds,mode = 'solve',options,authorized = false,confirmedConfig,after = () => {},getQuestion,
}) {
  const user = getCurrentUser(), key = storageKey(user,examId);
  const checkpoint = readCheckpoint(key);
  const openingSaved = !questionIds;
  const originalMode = openingSaved && checkpoint ? checkpoint.mode : mode;
  let queue = openingSaved ? checkpoint : null;
  const items = [...new Set(questionIds || [])].filter(id=>typeof id==='string' && idPattern.test(id));
  const configRequest = new AbortController();
  let config, configError = '', running = false, pause = false;
  if (activeJobs.has(key)) {
    return dialog(root,modeLabels[originalMode],'<p>AI đang hoàn tất câu trong lượt hiện tại. Mở lại tiến trình sau khi câu đó được lưu.</p>');
  }
  const optionKeys = originalMode==='solve' ? Object.keys(optionLabels) : originalMode==='regenerate' ? ['verify'] : [];
  const node = dialog(root,modeLabels[originalMode],
    '<p><strong>' + esc(title) + '</strong> · ' + (queue?.items.length || items.length) + ' câu</p>' +
    '<p data-solver-provider></p><form class="research-form">' +
    (optionKeys.length ? '<fieldset class="research-wide"><legend>Tùy chọn</legend>' +
      solverOptionsHtml(queue?.options || options,optionKeys) + '</fieldset>' : verificationSelect) +
    '<label class="research-check research-wide"><input name="paid" type="checkbox"> Đồng ý dùng API AI có thể tính phí.</label>' +
    '</form><div class="research-actions">' +
    button(queue ? 'Tiếp tục' : 'Bắt đầu','solver-start','','primary') +
    button('Tạm dừng','solver-pause','hidden') + button('Thử lại các câu lỗi','solver-retry','hidden') +
    (checkpoint && !openingSaved ? button('Mở tiến trình đã lưu','solver-previous') : '') + '</div>' +
    '<progress data-solver-progress aria-label="Tiến độ xử lý câu hỏi" hidden></progress>' +
    '<p data-solver-count></p><ul data-solver-results class="research-list"></ul>',()=>{
      pause = true;
      configRequest.abort();
    });
  node.addEventListener('cancel',()=>{ pause = true; });
  node.querySelector('[data-action=close]').addEventListener('click',()=>{ pause = true; });
  const form = node.querySelector('form');
  const approval = form.elements.paid;
  const start = node.querySelector('[data-action=solver-start]');
  const pauseButton = node.querySelector('[data-action=solver-pause]');
  const retry = node.querySelector('[data-action=solver-retry]');
  const previous = node.querySelector('[data-action=solver-previous]');
  const notice = node.querySelector('.research-status');
  const provider = node.querySelector('[data-solver-provider]');
  const progress = node.querySelector('[data-solver-progress]');
  const count = node.querySelector('[data-solver-count]');
  const results = node.querySelector('[data-solver-results]');
  const visible = () => node.open && node.isConnected;
  const currentOptions = () => ({
    ...(queue?.options || solverFormOptions(form)),
    ...(originalMode==='regenerate' && {detailed:true}),
    ...(originalMode==='verify' && {verify:true}),
  });
  const eligible = () => config && approval.checked && !solverCapabilityError(config,originalMode,currentOptions());
  const announce = (message,error) => { if (visible()) status(notice,message,error); };
  let getRow = getQuestion;

  function paint() {
    if (!visible()) return;
    syncSolverVerification(form,config,{enabled:originalMode==='verify' || Boolean(currentOptions().verify),
      locked:Boolean(queue) || running,selectedMode:queue?.options.verificationMode});
    const setupProblem = config ? solverCapabilityError(config,originalMode,currentOptions()) : configError;
    provider.textContent = setupProblem || (config
      ? solverProviderNotice(config,originalMode,currentOptions()) : 'Đang kiểm tra cấu hình API AI…');
    const totals = queue ? queueSummary(queue.items) : null;
    const pending = totals ? totals.counts.pending : items.length;
    const finished = totals && !pending && !totals.counts.failed;
    approval.disabled = !config || Boolean(setupProblem) || running || Boolean(finished);
    for (const input of form.querySelectorAll('fieldset input')) input.disabled = Boolean(queue) || running;
    start.hidden = running || !pending;
    start.disabled = !eligible() || activeJobs.has(key);
    if (queue && !running) start.textContent = 'Tiếp tục';
    pauseButton.hidden = !running;
    pauseButton.disabled = pause;
    retry.hidden = running || pending>0 || !totals?.counts.failed;
    retry.disabled = start.disabled;
    if (previous) previous.hidden = Boolean(queue) || running;
    progress.hidden = !totals;
    if (!totals) return;
    progress.max = queue.items.length;
    progress.value = totals.done;
    count.textContent = totals.text;
  }

  function paintResults() {
    results.replaceChildren();
    for (const {label,questionId,note} of queue?.items || []) {
      if (!note) continue;
      const item = document.createElement('li');
      item.textContent = 'Câu ' + (label || questionId) + ' · ' + note;
      results.append(item);
    }
  }

  async function process(item) {
    if (!getRow) {
      const {researchStore} = await import('./store.js?v=research-bank-management');
      const store = researchStore();
      getRow = id=>store.get('questions',id);
    }
    if (!Number.isSafeInteger(item.expectedVersion)) {
      const row = await getRow(item.questionId);
      if (!row || row.deleted || row.deleted_at || row.exam_id!==examId) {
        item.state = 'skipped';
        return;
      }
      item.label = row.question_number;
      if (row.scan_review==='pending' || row.extraction_status==='needs_review') {
        item.state = 'review';
        item.note = errors['bank-solve-review'];
        return;
      }
      if (!Number.isSafeInteger(row.version)) throw solverError('bank-solve-version');
      item.expectedVersion = row.version;
      item.solverProvider = config.solverProvider || undefined;
      item.verifierProvider = queue.options.verify ? solverVerifier(config,queue.options)?.provider || undefined : undefined;
    }
    if (pause || !visible()) return;
    saveCheckpoint(key,queue);
    let stage;
    const describeStage = state=>{
      if (stage===state || pause) return;
      stage = state;
      announce((solvingLabels[state] || modeLabels[originalMode]) + ' · Câu ' +
        (item.label || item.questionId) + '. ' + queueSummary(queue.items).done + '/' + queue.items.length + ' câu đã xử lý.');
    };
    describeStage(originalMode==='verify' ? 'verifying' : 'solving');
    const result = await solveOperation(user,{action:queue.mode,examId,questionId:item.questionId,
      expectedVersion:item.expectedVersion,options:queue.options,authorized:true,operationId:item.operationId,
      solverProvider:item.solverProvider,verifierProvider:item.verifierProvider},describeStage);
    recordResult(item,result);
  }

  async function run(retryFailed = false) {
    if (!eligible() || running || !visible() || activeJobs.has(key) || getCurrentUser()!==user) return;
    if (!queue) {
      const options = currentOptions();
      if (!options.verify) delete options.verificationMode;
      queue = {id:crypto.randomUUID(),mode:originalMode,options,
        items:items.map(questionId=>({questionId,operationId:crypto.randomUUID(),state:'pending'}))};
    }
    if (retryFailed) {
      for (const item of queue.items) {
        if (item.state!=='failed') continue;
        if (item.retryFresh) {
          item.operationId = crypto.randomUUID();
          delete item.expectedVersion;
        }
        Object.assign(item,{state:'pending',note:'',retryFresh:false});
      }
    }
    running = true;
    pause = false;
    let problem = '';
    activeJobs.add(key);
    saveCheckpoint(key,queue);
    paint();
    try {
      for (const item of queue.items) {
        if (pause || !visible() || getCurrentUser()!==user) break;
        if (item.state!=='pending') continue;
        try { await process(item); }
        catch (error) {
          item.state = unresolved.has(error.code) ? 'pending' : 'failed';
          item.note = error.code ? error.message : 'Chưa đọc được câu hỏi. Hãy thử lại.';
          if (['bank-solve-review','bank-solve-images'].includes(error.code)) item.state = 'review';
          if (error.code==='bank-solve-not-found') item.state = 'skipped';
          item.retryFresh = ['bank-solve-version','bank-solve-operation','bank-solve-provider-changed'].includes(error.code);
          if (error.code==='bank-solve-provider-changed') {
            config = null;
            approval.checked = false;
            void loadConfig();
          }
          if (stopOn.has(error.code)) {
            problem = item.note;
            pause = true;
          }
        }
        saveCheckpoint(key,queue);
        paint();
      }
    } finally {
      running = false;
      activeJobs.delete(key);
      saveCheckpoint(key,queue);
      paint();
      if (visible()) paintResults();
      const summary = queueSummary(queue.items);
      const message = (summary.counts.pending ? 'Đã tạm dừng. ' : '') + summary.text + '.';
      announce(problem ? problem + ' ' + message : message,Boolean(problem));
      if (root.isConnected && getCurrentUser()===user) {
        try { await after(message); }
        catch { announce(message + ' Mở lại bộ đề để tải dữ liệu mới.',true); }
      }
    }
  }

  form.onsubmit = event=>event.preventDefault();
  form.onchange = event=>{
    if (event.target!==approval) approval.checked = false;
    paint();
  };
  start.onclick = () => void run();
  retry.onclick = () => void run(true);
  pauseButton.onclick = ()=>{
    pause = true;
    paint();
    announce('Đang lưu kết quả của câu hiện tại trước khi tạm dừng…');
  };
  if (previous) previous.onclick = ()=>{
    node.close();
    openBankSolver(root,{examId,title,getQuestion,after});
  };
  paint();
  paintResults();
  if (!items.length && !queue) {
    provider.textContent = openingSaved ? 'Chưa có tiến trình đã lưu cho bộ đề này.' : 'Chưa có câu hỏi để xử lý.';
    return node;
  }
  if (previous) announce('Bộ đề có tiến trình đã lưu. Bắt đầu lượt mới sẽ thay tiến trình đó.');
  async function loadConfig(autoStart = false) {
    configError = '';
    try {
      const loaded = await loadBankSolverCapabilities(configRequest.signal);
      if (!visible()) return;
      config = loaded;
      if (!queue) syncSolverVerification(form,config,{selectedMode:options?.verificationMode});
      if (autoStart && authorized && confirmedConfig && configSignature(config)===configSignature(confirmedConfig)) approval.checked = true;
      paint();
      if (autoStart && authorized && approval.checked && !checkpoint) void run();
    } catch (error) {
      configError = error.message;
      paint();
    }
  }
  void loadConfig(true);
  return node;
}
