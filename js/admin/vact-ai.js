import {confirmDialog} from '../components/modal.js';
import {requestVactAi} from '../vact-ai-api.js';

const providers = {openai: 'ChatGPT / OpenAI', claude: 'Claude / Anthropic', grok: 'Grok / xAI'};
const options = Object.entries(providers).map(([id, label]) => `<option value="${id}">${label}</option>`).join('');

export function renderVactAiAdmin(view, alive) {
  view.innerHTML = `
    <section class="admin-panel admin-form-panel">
      <h2>Nhà cung cấp nhận dạng</h2>
      <p class="admin-caption">AI đọc ảnh nét bút từ bảng nháp và trả về chữ đánh máy.</p>
      <form class="admin-form" data-ai-active>
        <label>AI đang dùng<select name="provider"><option value="">Tắt nhận dạng AI</option>${options}</select></label>
        <button class="admin-button" type="submit">Áp dụng</button>
      </form>
      <p class="admin-caption" data-ai-limit></p>
    </section>
    <section class="admin-panel admin-form-panel">
      <h2>Khóa API</h2>
      <p class="admin-caption">Khóa được mã hóa trên máy chủ. Lưu khóa rồi chọn nhà cung cấp ở mục trên để bật nhận dạng. Lượt gọi dùng hạn mức hoặc số dư API của nhà cung cấp.</p>
      <form class="admin-form" data-ai-key autocomplete="off">
        <label>Nhà cung cấp<select name="provider">${options}</select></label>
        <label>Khóa API<input name="apiKey" type="password" autocomplete="new-password" spellcheck="false" maxlength="512" required></label>
        <div class="admin-toolbar">
          <button class="admin-button" type="submit">Lưu khóa</button>
          <button class="admin-button danger" type="button" data-ai-remove>Xóa khóa</button>
        </div>
      </form>
      <p class="admin-caption">Cursor cung cấp API cho Cloud Agents. Mục này cần API nhận ảnh và trả về văn bản.</p>
    </section>
    <p class="admin-caption" role="status" data-ai-status>Đang tải cấu hình AI…</p>`;
  const activeForm = view.querySelector('[data-ai-active]');
  const keyForm = view.querySelector('[data-ai-key]');
  const remove = view.querySelector('[data-ai-remove]');
  const status = view.querySelector('[data-ai-status]');
  const selector = activeForm.elements.provider;
  let state, pending = true;

  function paint() {
    const disabled = pending || !state?.ready;
    for (const element of [...activeForm.elements, ...keyForm.elements]) element.disabled = disabled;
    remove.disabled = disabled || !state?.configured[keyForm.elements.provider.value];
    for (const option of [...selector.options].slice(1)) {
      const saved = state?.configured[option.value];
      option.disabled = !saved;
      option.textContent = providers[option.value] + (saved ? ' · Đã lưu khóa' : ' · Chưa có khóa');
    }
    if (state) {
      selector.value = state.active || '';
      view.querySelector('[data-ai-limit]').textContent = `Tối đa ${state.limits.account} lượt mỗi tài khoản và ${state.limits.site} lượt toàn web mỗi ngày. Hạn mức làm mới lúc 0 giờ Việt Nam.`;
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
    update({action: 'activate', provider}, provider ? 'Đã bật nhận dạng bằng ' + providers[provider] + '.' : 'Đã tắt nhận dạng AI.');
  };
  keyForm.onsubmit = event => {
    event.preventDefault();
    const {apiKey, provider} = keyForm.elements;
    const key = apiKey.value.trim();
    apiKey.value = '';
    update({action: 'save-key', provider: provider.value, apiKey: key}, 'Đã lưu khóa API.');
  };
  keyForm.elements.provider.onchange = () => {
    keyForm.elements.apiKey.value = '';
    paint();
    if (state?.ready) report(state.configured[keyForm.elements.provider.value] ? 'Nhà cung cấp này đã có khóa.' : 'Nhà cung cấp này chưa có khóa.');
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
