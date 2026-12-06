import { colors, plainContent } from '../vact/format.js';
import { toCatalogItem } from '../vact/catalog.js';
import { itemDetail } from '../vact/detail.js';

const options = Object.entries(colors).map(([value, label]) => `<option value="${value}">${label}</option>`).join('');

export const formatToolbar = `
  <div class="vact-format-tools" role="group" aria-label="Định dạng chữ">
    <button type="button" class="admin-button secondary" data-format="b"><strong>Đậm</strong></button>
    <button type="button" class="admin-button secondary" data-format="i"><em>Nghiêng</em></button>
    <label>Màu chữ<select data-palette="color" aria-label="Màu chữ"><option value="">Chọn màu</option>${options}</select></label>
    <label>Tô nền<select data-palette="mark" aria-label="Tô nền"><option value="">Chọn màu</option>${options}</select></label>
    <button type="button" class="admin-button secondary" data-format="clear">Xóa định dạng</button>
    <p class="small muted" role="status" id="vact-format-status"></p>
  </div>`;

export const formatPreview = `
  <section class="admin-panel vact-preview">
    <div class="admin-panel-head">
      <h2>Xem trước</h2>
      <label>Giao diện <select id="vact-preview-theme"><option value="light">Sáng</option><option value="dark">Tối</option></select></label>
    </div>
    <div id="vact-preview-body"></div>
  </section>`;

export function bindVactFormat(form, preview) {
  const status = form.querySelector('#vact-format-status');
  const previewTheme = preview.querySelector('select');
  const body = preview.querySelector('#vact-preview-body');
  let field;

  function paint() {
    const draft = Object.fromEntries(new FormData(form));
    form.querySelectorAll('[data-vact-format-field]').forEach(input => {
      if (!draft[input.name]?.trim()) draft[input.name] = '…';
    });
    if (!draft.type?.trim()) draft.type = 'Dạng câu';
    body.innerHTML = itemDetail(toCatalogItem(draft), {preview:true});
  }

  function apply(token) {
    if (!field || field.matches(':disabled') || field.selectionStart === field.selectionEnd) {
      status.textContent = 'Bôi đen đoạn chữ cần định dạng trong ô nội dung.';
      return;
    }
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const selected = field.value.slice(start, end);
    const sameFormat = token.includes('-') ? token.split('-')[0] + '-[a-z]+' : token;
    const text = selected.replace(new RegExp(`\\[/?(?:${sameFormat})\\]`, 'g'), '');
    const replacement = token === 'clear'
      ? plainContent(selected)
      : text.split('\n').map(line => line.trim() ? `[${token}]${line}[/${token}]` : line).join('\n');
    if (field.value.length - selected.length + replacement.length > field.maxLength) {
      status.textContent = 'Ô này đã gần đầy. Hãy rút gọn nội dung rồi thử lại.';
      return;
    }
    field.focus({preventScroll:true});
    field.setRangeText(replacement, start, end, 'select');
    field.dispatchEvent(new Event('input', {bubbles:true}));
    status.textContent = token === 'clear' ? 'Đã xóa định dạng trong đoạn chọn.' : 'Đã định dạng. Xem kết quả ở khung bên cạnh.';
  }

  form.addEventListener('focusin', event => {
    if (event.target.matches('[data-vact-format-field]')) field = event.target;
  });
  form.querySelectorAll('[data-format]').forEach(button => {
    button.onclick = () => apply(button.dataset.format);
  });
  form.querySelectorAll('[data-palette]').forEach(select => {
    select.onchange = () => {
      if (select.value) apply(`${select.dataset.palette}-${select.value}`);
      select.value = '';
    };
  });
  previewTheme.value = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  preview.dataset.theme = previewTheme.value;
  previewTheme.onchange = () => { preview.dataset.theme = previewTheme.value; };
  form.addEventListener('input', paint);
  form.addEventListener('change', paint);
  form.addEventListener('reset', () => queueMicrotask(paint));
  paint();
}
