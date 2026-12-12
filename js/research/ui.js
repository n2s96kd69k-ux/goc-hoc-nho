import {escapeHtml as esc} from '../utils.js';
export {renderMath,renderMixedMath} from './content-render.js?v=pdf-rebuild';

export const field = (key, label, value = '', {type = 'text', options, wide = false, required = false, max = 160} = {}) => {
  const name = ' name="' + esc(key) + '"' + (required ? ' required' : '');
  const content = options ? '<select' + name + '><option value="">—</option>' +
    Object.entries(options).map(([id, title]) => '<option value="' + esc(id) + '"' + (id === value ? ' selected' : '') + '>' + esc(title) + '</option>').join('') + '</select>'
    : type === 'textarea' ? '<textarea' + name + ' maxlength="' + max + '" rows="4">' + esc(value) + '</textarea>'
    : '<input type="' + type + '"' + name + ' maxlength="' + max + '" value="' + esc(value) + '">';
  return '<label' + (wide ? ' class="research-wide"' : '') + '><span>' + esc(label) + '</span>' + content + '</label>';
};
export const button = (title, action, extra = '', tone = 'soft') => '<button type="button" class="btn btn-sm btn-' + esc(tone) + '" data-action="' +
  esc(action) + '" ' + extra + '>' + esc(title) + '</button>';
export const saveButton = title => '<button type="submit" class="btn btn-primary">' + esc(title) + '</button>';
export const values = form => Object.fromEntries(new FormData(form));
export const block = (name, value) => value ? '<section><h4>' + esc(name) + '</h4><p class="research-text">' + esc(value) + '</p></section>' : '';
export function tableBlock(value) {
  if (!value?.includes('\t')) return block('Bảng biểu',value);
  const rows = value.split(/\r?\n/g).filter(Boolean);
  return '<section><h4>Bảng biểu</h4><div class="research-table"><table><tbody>' +
    rows.map(row => '<tr>' + row.split('\t').map(cell => '<td>' + esc(cell) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div></section>';
}
export function status(element, message, error = false) {
  element.textContent = message;
  element.classList.toggle('research-error', error);
  element.setAttribute('role', error ? 'alert' : 'status');
}
export function saveJson(value, name) {
  download(new Blob([JSON.stringify(value, null, 2)], {type:'application/json'}), name + '.json');
}
export function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const link = Object.assign(document.createElement('a'), {href:url, download:name});
  link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
}
export function dialog(root, title, body, onClose = () => {}) {
  const node = document.createElement('dialog');
  node.className = 'research-dialog';
  const titleId = 'research-' + crypto.randomUUID();
  node.setAttribute('aria-labelledby',titleId);
  node.innerHTML = '<header><h2 id="' + titleId + '">' + esc(title) + '</h2>' + button('Đóng','close','aria-label="Đóng"') +
    '</header><div class="research-dialog-body">' + body + '</div><p class="research-status" role="status"></p>';
  root.append(node);
  node.querySelector('[data-action="close"]').onclick = () => node.close();
  node.addEventListener('close', () => { node.remove(); onClose(); }, {once:true});
  node.showModal();
  return node;
}
export function submit(node, handler) {
  const form = node.querySelector('form');
  const notice = node.querySelector('.research-status');
  form.onsubmit = async event => {
    event.preventDefault();
    const data = values(form);
    const buttons = [...form.querySelectorAll('[type="submit"]')];
    buttons.forEach(button => { button.disabled = true; });
    status(notice, 'Đang lưu…');
    try { await handler(data, form); }
    catch (error) { status(notice, error.message || 'Chưa lưu được dữ liệu.', true); }
    finally { buttons.forEach(button => { button.disabled = false; }); }
  };
}
