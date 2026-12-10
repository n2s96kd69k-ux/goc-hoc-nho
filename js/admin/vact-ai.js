import {confirmDialog} from '../components/modal.js';
import {requestVactAi} from '../vact-ai-api.js?v=central-ai';

const teamModels = ['gpt-5.6-luna', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-6-astra', 'gpt-6-luna', 'gpt-6-sol', 'gpt-6.1-sol', 'gpt-6.2-astra', 'gpt-6.2-luna', 'gpt-6.2-sol'];
const providers = {openai: 'ChatGPT / OpenAI', claude: 'Claude / Anthropic', grok: 'Grok / xAI', myscript: 'MyScript / Nét bút', teamsoclo: 'TeamSoclo / GPT'};
const options = Object.entries(providers).map(([id, label]) => `<option value="${id}">${label}</option>`).join('');

export function renderVactAiAdmin(view, alive) {
  view.innerHTML = `
    <section class="admin-panel admin-form-panel">
      <h2>Nhà cung cấp AI</h2>
      <p class="admin-caption">Chọn nhà cung cấp cho bảng nháp V-ACT và tìm đề web trong Nghiên Cứu.</p>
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
      <form class="admin-form" data-ai-scan hidden>
        <label><span id="ai-scan-provider-label">Nhà cung cấp quét PDF</span><select name="provider" aria-labelledby="ai-scan-provider-label"><option value="openai">ChatGPT / OpenAI</option><option value="teamsoclo">TeamSoclo / GPT</option></select></label>
        <button class="admin-button" type="submit">Lưu nhà cung cấp quét PDF</button>
      </form>
    </section>
    <p class="admin-caption" role="status" data-ai-status>Đang tải cấu hình AI…</p>`;
  const activeForm = view.querySelector('[data-ai-active]');
  const keyForm = view.querySelector('[data-ai-key]');
  const scanForm = view.querySelector('[data-ai-scan]');
  const scanSelector = scanForm.elements.provider;
  const teamCheck = view.querySelector('[data-ai-team-check]');
  const remove = view.querySelector('[data-ai-remove]');
  const status = view.querySelector('[data-ai-status]');
  const selector = activeForm.elements.provider;
  let state, pending = true;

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
      scanForm.hidden = !research;
      const researchStatus = view.querySelector('[data-ai-research]');
      if (research) {
        const searchStatus = !Object.hasOwn(research,'searchProvider')
          ? 'Cập nhật Worker để mục Tìm đề web dùng nhà cung cấp ở AI đang dùng.'
          : research.searchSupported
            ? 'Tìm đề web dùng ' + providers[research.searchProvider] + (research.searchConfigured ? '.' : ' (chưa có khóa).')
            : 'Áp dụng TeamSoclo / GPT hoặc ChatGPT / OpenAI ở AI đang dùng để tìm đề web.';
        researchStatus.textContent = searchStatus + ' Nhiệm vụ Claude ở Bước 2 dùng khóa Claude (' +
          (research.claudeConfigured ? 'đã có khóa' : 'chưa có khóa') + ').';
        const credentials = {openai:state.configured.openai || state.recognitionManagedByWorker,teamsoclo:state.configured.teamsoclo};
        for (const option of scanSelector.options) option.disabled = !credentials[option.value];
        for (const control of scanForm.elements) control.disabled = disabled || !Object.values(credentials).some(Boolean);
        scanSelector.value = research.scanProvider;
      } else {
        researchStatus.textContent = 'Lưu khóa OpenAI hoặc Claude ở trên. Cập nhật Worker để chọn nhà cung cấp quét PDF và xem trạng thái kết nối nghiên cứu.';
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
  scanForm.onsubmit = event => {
    event.preventDefault();
    const provider = scanSelector.value;
    update({action:'research-scan-provider',provider},'Đã chọn ' + providers[provider] + ' để quét PDF.');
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
