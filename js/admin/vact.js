import { doc, runTransaction, serverTimestamp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import { firebaseDb, requireAdmin } from '../cloud.js';
import { sections, kinds, contentFields, validateContent } from '../vact/catalog.js';
import { adminError } from './service.js';
import { bindVactFormat, formatToolbar, formatPreview } from './vact-format.js';
import { plainContent } from '../vact/format.js';
import { bindTextMenu } from './text-menu.js?v=vact-menu-2';

async function publishContent(id, content) {
  if (!await requireAdmin()) throw new Error('Bạn không có quyền quản trị.');
  const db = firebaseDb();
  if (!db) throw new Error('Chưa kết nối được Firestore. Hãy thử lại.');
  const ref = doc(db, 'vactMethods', id);
  await runTransaction(db, async transaction => {
    const existing = await transaction.get(ref);
    if (existing.exists()) {
      const data = existing.data();
      if (Object.entries(content).every(([name, value]) => data[name] === value)) return;
      throw new Error('Mã nội dung đã được dùng. Hãy mở lại biểu mẫu.');
    }
    transaction.set(ref, {...content, createdAt: serverTimestamp()});
  });
}

export function renderVactAdmin(view, alive) {
  const sectionOptions = Object.entries(sections).map(([key, {label}]) => `<option value="${key}">${label}</option>`).join('');
  const kindOptions = Object.entries(kinds).map(([key, label]) => `<option value="${key}">${label}</option>`).join('');
  view.innerHTML = `
    <div class="vact-editor-layout">
    <section class="admin-panel">
      <div class="admin-panel-head">
        <h2>Thêm vào ngân hàng V-ACT</h2>
        <a class="admin-button secondary" href="#/practice">Mở ngân hàng</a>
      </div>
      <form class="admin-form" id="admin-vact-form" spellcheck="false">
        <fieldset class="admin-form field">
          ${formatToolbar}
          <div class="field-row">
            <label>Phần thi<select name="section">${sectionOptions}</select></label>
            <label>Loại nội dung<select name="kind">${kindOptions}</select></label>
          </div>
          ${contentFields.map(({name,label,max,rows,placeholder}) => `
            <label>${label}
              ${rows
                ? `<textarea spellcheck="false" autocorrect="off" data-vact-format-field name="${name}" rows="${rows}" maxlength="${max}" ${placeholder ? `placeholder="${placeholder}"` : ''} required></textarea>`
                : `<input spellcheck="false" autocorrect="off" ${name === 'type' ? '' : 'data-vact-format-field'} name="${name}" maxlength="${max}" required>`}
            </label>`).join('')}
        </fieldset>
        <p class="admin-error" role="alert"></p>
        <p id="admin-vact-status" class="admin-caption" role="status" hidden></p>
        <button type="submit" class="admin-button">Đăng nội dung</button>
        <div class="admin-text-menu" popover="auto" role="group" aria-label="Thao tác văn bản">
          <button type="button" data-text-action="cut">Cắt</button>
          <button type="button" data-text-action="copy">Sao chép</button>
          <button type="button" data-text-action="paste">Dán</button>
          <button type="button" data-text-action="select">Chọn tất cả</button>
        </div>
      </form>
    </section>
    ${formatPreview}
    </div>`;

  const form = view.querySelector('form');
  bindTextMenu(form);
  bindVactFormat(form, view.querySelector('.vact-preview'));
  const fields = form.querySelector('fieldset');
  const error = form.querySelector('[role="alert"]');
  const status = form.querySelector('[role="status"]');
  const button = form.querySelector('button[type="submit"]');
  let pending = null;

  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (button.disabled) return;
    error.textContent = '';
    status.hidden = true;

    let content;
    try { content = validateContent(Object.fromEntries(new FormData(form))); }
    catch (err) { error.textContent = err.message; return; }
    const signature = JSON.stringify(content);
    if (pending?.signature !== signature) pending = {id: crypto.randomUUID(), signature};

    fields.disabled = button.disabled = true;
    button.textContent = 'Đang đăng…';
    try {
      await publishContent(pending.id, content);
      if (!alive()) return;
      pending = null;
      form.reset();
      status.textContent = `Đã đăng “${plainContent(content.title)}” vào danh mục V-ACT.`;
      status.hidden = false;
    } catch (err) {
      if (alive()) error.textContent = adminError(err);
    } finally {
      if (alive()) {
        fields.disabled = button.disabled = false;
        button.textContent = pending ? 'Thử đăng lại' : 'Đăng nội dung';
        if (!pending) form.elements.title.focus();
      }
    }
  });
}
