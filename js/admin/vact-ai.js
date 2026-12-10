import {confirmDialog} from '../components/modal.js';
import {requestVactAi} from '../vact-ai-api.js?v=research-routes';

const teamModels = ['gpt-5.6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-6-astra', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-6.2-astra', 'gpt-6.2-luna', 'gpt-6.2-sol'];
const providers = {openai: 'ChatGPT / OpenAI', claude: 'Claude / Anthropic', grok: 'Grok / xAI', myscript: 'MyScript / Nét bút', teamsoclo: 'TeamSoclo / GPT'};
const options = Object.entries(providers).map(([id, label]) => `<option value="${id}">${label}</option>`).join('');
const researchFields = {
  searchProvider:{label:'Tìm đề web · Bước 1',choices:['teamsoclo','openai']},
  scanProvider:{label:'Quét PDF · Bước 1',choices:['teamsoclo','openai']},
  phase2Provider:{label:'Nghiên cứu, giải và phản biện · Bước 2',choices:['teamsoclo','openai','claude']},
  tutorProvider:{label:'AI Tutor có kết nối · Bước 5',choices:['teamsoclo','openai','claude','grok']},
};
const researchCheckMessages = {
  disabled:'Đã tắt kết nối', unsupported:'Tác vụ này cần nhà cung cấp khác',
  'missing-key':'Chưa có khóa API', 'key-unreadable':'Worker chưa mở được khóa đã lưu',
  'key-denied':'Nhà cung cấp từ chối khóa hoặc quyền truy cập', 'rate-limit':'Nhà cung cấp đang giới hạn lượt gọi',
  dns:'Worker gặp lỗi phân giải tên miền', tls:'Worker gặp lỗi kết nối HTTPS', header:'Khóa có ký tự sai định dạng',
  reset:'Kết nối bị ngắt', unreachable:'Worker chưa tới được nhà cung cấp', connection:'Worker chưa kết nối được',
  timeout:'Hết thời gian chờ kết nối', redirect:'Nhà cung cấp trả về chuyển hướng',
  upstream:'Máy chủ nhà cung cấp trả lỗi', 'invalid-response':'Phản hồi danh sách model sai định dạng',
};

export function renderVactAiAdmin(view, alive) {
  view.innerHTML = `
    <section class="admin-panel admin-form-panel">
      <h2>Nhà cung cấp AI</h2>
      <p class="admin-caption">Chọn nhà cung cấp cho bảng nháp V-ACT.</p>
      <form class="admin-form" data-ai-active>
        <label>AI đang dùng<select name="provider"><option value="">Tắt AI</option>${options}</select></label>
        <button class="admin-button" type="submit">Áp dụng</button>
      </form>
      <p class="admin-caption" data-ai-limit></p>
    </section>
    <section class="admin-panel admin-form-panel">
      <h2>Khóa API</h2>
      <p class="admin-caption">Khóa được lưu mã hóa trên máy chủ và dùng chung cho các tác vụ hỗ trợ nhà cung cấp đó.</p>
      <form class="admin-form" data-ai-key autocomplete="off">
        <label><span id="ai-key-provider-label">Nhà cung cấp</span><select name="provider" aria-labelledby="ai-key-provider-label">${options}</select></label>
        <label>Khóa API<input name="apiKey" type="password" autocomplete="new-password" spellcheck="false" maxlength="512" required></label>
        <div data-ai-model hidden><label>Model TeamSoclo<select name="model">${teamModels.map(model => `<option value="${model}">${model}</option>`).join('')}</select></label></div>
        <div data-ai-hmac hidden><label>Khóa HMAC của MyScript<input name="hmacKey" type="password" autocomplete="new-password" spellcheck="false" maxlength="512"></label></div>
        <div class="admin-toolbar">
          <button class="admin-button" type="submit">Lưu khóa</button>
          <button class="admin-button secondary" type="button" data-ai-team-check hidden>Kiểm tra TeamSoclo</button>
          <button class="admin-button danger" type="button" data-ai-remove>Xóa khóa</button>
        </div>
      </form>
      <p class="admin-caption">MyScript đọc tọa độ nét bút tiếng Việt. Nhập Application Key vào ô Khóa API và HMAC Key vào ô hiện thêm.</p>
    </section>
    <section class="admin-panel admin-form-panel">
      <h2>API dùng trong Nghiên Cứu</h2>
      <p class="admin-caption" data-ai-research></p>
      <form class="admin-form" data-ai-routes hidden>
        ${Object.entries(researchFields).map(([id,{label,choices}])=>`
          <label><span id="ai-route-${id}">${label}</span><select name="${id}" aria-labelledby="ai-route-${id}"><option value="">Tắt kết nối</option>
            ${choices.map(provider=>`<option value="${provider}">${providers[provider]}</option>`).join('')}
          </select></label>`).join('')}
        <fieldset data-phase2-pricing hidden>
          <legend>Giá TeamSoclo cho Bước 2</legend>
          <p class="admin-caption" data-phase2-model></p>
          <label>Giá đầu vào (USD / triệu token)<input name="inputRate" type="number" min="0.000001" max="1000" step="any"></label>
          <label>Giá đầu ra (USD / triệu token)<input name="outputRate" type="number" min="0.000001" max="1000" step="any"></label>
        </fieldset>
        <p class="admin-caption">Cấu hình mô hình, ngân sách và quyền gọi AI ở <a href="#/admin?tab=tutor">AI Tutor</a>.</p>
        <div class="admin-toolbar">
          <button class="admin-button" type="submit">Lưu cấu hình Nghiên Cứu</button>
          <button class="admin-button secondary" type="button" data-check-research hidden>Kiểm tra kết nối đã lưu</button>
        </div>
        <div class="admin-caption" data-research-check-status role="status"></div>
        <ul class="admin-caption" data-research-check-results hidden></ul>
      </form>
    </section>
    <p class="admin-caption" role="status" data-ai-status>Đang tải cấu hình AI…</p>`;
  const activeForm = view.querySelector('[data-ai-active]');
  const keyForm = view.querySelector('[data-ai-key]');
  const researchForm = view.querySelector('[data-ai-routes]');
  const pricing = researchForm.querySelector('[data-phase2-pricing]');
  const researchCheck = researchForm.querySelector('[data-check-research]');
  const checkStatus = researchForm.querySelector('[data-research-check-status]');
  const checkResults = researchForm.querySelector('[data-research-check-results]');
  const teamCheck = view.querySelector('[data-ai-team-check]');
  const remove = view.querySelector('[data-ai-remove]');
  const status = view.querySelector('[data-ai-status]');
  const selector = activeForm.elements.provider;
  let state, pending = true;
  let checking = false, checkRun = 0;
  function clearResearchCheck() {
    checkRun++;
    checkStatus.textContent = '';
    checkResults.replaceChildren();
    checkResults.hidden = true;
  }
  function showResearchPricing() {
    const needsPrices = researchForm.elements.phase2Provider.value === 'teamsoclo';
    pricing.hidden = !needsPrices;
    for (const control of pricing.querySelectorAll('input')) control.disabled = !needsPrices || pending || !state?.ready;
  }

  function paint() {
    const disabled = pending || !state?.ready;
    for (const element of activeForm.elements) element.disabled = disabled || state?.recognitionManagedByWorker;
    for (const element of keyForm.elements) element.disabled = disabled;
    const isTeamSoclo = keyForm.elements.provider.value === 'teamsoclo';
    keyForm.querySelector('[data-ai-model]').hidden = !isTeamSoclo;
    keyForm.elements.model.disabled = disabled || !isTeamSoclo;
    teamCheck.hidden = !isTeamSoclo;
    teamCheck.disabled = disabled || !state?.configured.teamsoclo;
    const needsHmac = keyForm.elements.provider.value === 'myscript';
    keyForm.querySelector('[data-ai-hmac]').hidden = !needsHmac;
    keyForm.elements.hmacKey.required = needsHmac;
    keyForm.elements.hmacKey.disabled = disabled || !needsHmac;
    remove.disabled = disabled || !state?.configured[keyForm.elements.provider.value];
    for (const option of [...selector.options].slice(1)) {
      const cloud = state?.recognitionManagedByWorker && option.value === 'openai';
      const saved = state?.configured[option.value];
      option.disabled = !saved && !cloud;
      option.textContent = providers[option.value] + (cloud ? ' · Khóa Cloudflare' : saved ? ' · Đã lưu khóa' : ' · Chưa có khóa');
    }
    if (state) {
      const research = state.research;
      researchForm.hidden = research?.routingVersion !== 1;
      const researchStatus = view.querySelector('[data-ai-research]');
      if (!researchForm.hidden) {
        researchStatus.textContent = 'Mỗi tác vụ dùng khóa đã lưu của nhà cung cấp được chọn bên dưới.';
        const credentials = {...state.configured,openai:state.configured.openai || state.recognitionManagedByWorker,claude:research.claudeConfigured};
        for (const [id,{choices}] of Object.entries(researchFields)) {
          const select = researchForm.elements[id];
          select.value = choices.includes(research[id]) ? research[id] : '';
          for (const option of [...select.options].slice(1)) {
            option.textContent = providers[option.value] + (credentials[option.value] ? ' · Có khóa' : ' · Chưa có khóa');
          }
        }
        for (const control of researchForm.elements) control.disabled = disabled;
        researchCheck.hidden = !research.connectionCheck;
        researchCheck.disabled = pending || checking;
        const model = research.teamModel;
        const rates = model && research.phase2Rates?.model===model ? research.phase2Rates : null;
        researchForm.elements.inputRate.value = rates?.inputRate ?? '';
        researchForm.elements.outputRate.value = rates?.outputRate ?? '';
        researchForm.querySelector('[data-phase2-model]').textContent = model
          ? `Nhập giá của ${model} để Worker dự toán ngân sách trước khi gọi.` : 'Lưu khóa và model TeamSoclo để thiết lập giá.';
        showResearchPricing();
      } else {
        researchStatus.textContent = 'Cập nhật Cloudflare Worker để quản lý kết nối cho từng tác vụ Nghiên Cứu.';
      }
      selector.value = state.active || '';
      const {account, owner, site} = state.limits;
      const ownerLimit = owner ? ` Chủ hệ thống có tối đa ${owner} lượt, tính trong hạn mức toàn web.` : '';
      view.querySelector('[data-ai-limit]').textContent = `Tối đa ${account} lượt mỗi tài khoản và ${site} lượt toàn web mỗi ngày.${ownerLimit} Hạn mức làm mới lúc 0 giờ Việt Nam.`;
    }
  }

  function report(message, isError = false) {
    status.textContent = message;
    status.classList.toggle('admin-error', isError);
  }

  async function update(command, success) {
    if (pending || !state?.ready) return;
    clearResearchCheck();
    pending = true;
    paint();
    report('Đang lưu…');
    try {
      state = await requestVactAi('ai-settings', {body: JSON.stringify(command), type: 'application/json'});
      if (alive()) report(success);
    } catch (error) {
      if (alive()) report(error instanceof TypeError ? 'Chưa kết nối được máy chủ AI.' : error.message, true);
    } finally {
      pending = false;
      if (alive()) paint();
    }
  }

  activeForm.onsubmit = event => {
    event.preventDefault();
    const provider = selector.value || null;
    update({action: 'activate', provider}, provider ? 'Đã áp dụng ' + providers[provider] + '.' : 'Đã tắt AI.');
  };
  researchForm.elements.phase2Provider.onchange = showResearchPricing;
  researchForm.onsubmit = event => {
    event.preventDefault();
    const fields = new FormData(researchForm);
    const routes = Object.fromEntries(Object.keys(researchFields).map(id=>[id,fields.get(id)||null]));
    const input = fields.get('inputRate'), output = fields.get('outputRate');
    const rates = routes.phase2Provider === 'teamsoclo' && (input || output)
      ? {phase2Rates:{inputRate:Number(input),outputRate:Number(output)}} : {};
    update({action:'research-routes',...routes,...rates},'Đã lưu cấu hình Nghiên Cứu.');
  };
  researchCheck.onclick = async () => {
    if (checking || pending) return;
    clearResearchCheck();
    const run = checkRun;
    checking = researchCheck.disabled = true;
    checkStatus.textContent = 'Worker đang kiểm tra quyền đọc danh sách model…';
    try {
      const {checks} = await requestVactAi('research-check');
      if (!alive() || run!==checkRun) return;
      checkStatus.textContent = 'Kết quả kiểm tra danh sách model của cấu hình đã lưu.';
      for (const row of checks) {
        if (!Object.hasOwn(researchFields,row.route)) continue;
        const li = document.createElement('li');
        const label = researchFields[row.route].label;
        const provider = Object.hasOwn(providers,row.provider) ? ' · ' + providers[row.provider] : '';
        const message = row.status==='ok' ? (row.listed===false ? 'Đọc được danh sách nhưng thiếu model đã lưu' : 'Đọc được danh sách model')
          : researchCheckMessages[row.status] || 'Worker chưa xác định được kết quả';
        li.textContent = label + provider + ' · ' + message + (Number.isInteger(row.httpStatus) ? ' (HTTP ' + row.httpStatus + ')' : '');
        checkResults.append(li);
      }
      checkResults.hidden = false;
    } catch (error) {
      if (alive() && run===checkRun) checkStatus.textContent = error.message;
    } finally {
      checking = false;
      if (alive()) researchCheck.disabled = pending;
    }
  };
  keyForm.onsubmit = event => {
    event.preventDefault();
    const {apiKey, hmacKey, provider} = keyForm.elements;
    const key = apiKey.value.trim();
    const credentials = {apiKey: key};
    if (provider.value === 'teamsoclo') credentials.model = keyForm.elements.model.value;
    if (provider.value === 'myscript') credentials.hmacKey = hmacKey.value.trim();
    apiKey.value = hmacKey.value = '';
    update({action: 'save-key', provider: provider.value, ...credentials}, 'Đã lưu khóa API.');
  };
  keyForm.elements.provider.onchange = () => {
    keyForm.elements.apiKey.value = keyForm.elements.hmacKey.value = '';
    paint();
    if (state?.ready) report(state.configured[keyForm.elements.provider.value] ? 'Nhà cung cấp này đã có khóa.' : 'Nhà cung cấp này chưa có khóa.');
  };
  teamCheck.onclick = async () => {
    pending = true;
    paint();
    report('Đang kiểm tra kết nối và quyền gọi model…');
    try {
      const result = await requestVactAi('team-check');
      if (alive()) report(result.listed
        ? `TeamSoclo đã xác thực khóa và có model ${result.model}. Hãy thử nhận dạng trên bảng nháp.`
        : `TeamSoclo đã xác thực khóa nhưng danh sách trả về thiếu model ${result.model}.`, !result.listed);
    } catch (error) {
      if (alive()) report(error.message,true);
    } finally {
      pending = false;
      if (alive()) paint();
    }
  };
  remove.onclick = async () => {
    const provider = keyForm.elements.provider.value;
    const confirmed = await confirmDialog({
      title: 'Xóa khóa ' + providers[provider] + '?',
      message: state.active === provider ? 'Nhận dạng AI sẽ tắt sau khi xóa khóa đang dùng.' : 'Khóa đã lưu sẽ bị gỡ khỏi máy chủ.',
      okText: 'Xóa khóa', danger: true,
    });
    if (confirmed && alive()) update({action: 'remove-key', provider}, 'Đã xóa khóa API.');
  };

  paint();
  requestVactAi('ai-settings').then(result => {
    if (!alive()) return;
    state = result;
    const setupErrors = {
      missing: 'Bản Worker đang chạy chưa nhận được Secret VACT_AI_CONFIG_KEY. Kiểm tra bản Production trong Deployments.',
      invalid: 'Worker đã nhận VACT_AI_CONFIG_KEY nhưng giá trị sai định dạng. Ô Value phải chứa chuỗi Base64 giải mã thành đúng 32 byte.',
    };
    if (result.keyStatus === 'direct-openai') {
      report('ChatGPT / OpenAI đang dùng khóa lưu trong Cloudflare. Bạn có thể thử Chuyển thành chữ trên bảng nháp.');
      return;
    }
    report(result.ready ? '' : setupErrors[result.keyStatus] || 'Worker chưa xác nhận khóa mã hóa. Cần cập nhật mã Worker để xem nguyên nhân cụ thể.', !result.ready);
  }).catch(error => {
    if (alive()) report(error instanceof TypeError ? 'Chưa kết nối được máy chủ AI.' : error.message, true);
  }).finally(() => {
    pending = false;
    if (alive()) paint();
  });
}
