import { escapeHtml } from '../utils.js';
import { toCatalogItem } from '../vact/catalog.js';
import { itemDetail } from '../vact/detail.js?v=vact-format-2';

const theme = ['ffffff', '000000', 'e7e6e6', '44546a', '4472c4', 'ed7d31', 'a5a5a5', 'ffc000', '5b9bd5', '70ad47'];
const standard = ['c00000', 'ff0000', 'ffc000', 'ffff00', '92d050', '00b050', '00b0f0', '0070c0', '002060', '7030a0'];
const shades = [0.8, 0.6, 0.4, -0.25, -0.5];
function shade(hex, amount) {
  const target = amount > 0 ? 255 : 0;
  return hex.match(/../g).map(pair => {
    const value = parseInt(pair, 16);
    return Math.round(value + (target - value) * Math.abs(amount)).toString(16).padStart(2, '0');
  }).join('');
}

function palette(label, command) {
  const swatches = values => values.map(color =>
    `<button type="button" class="vact-swatch" data-command="${command}" data-color="#${color}" style="--swatch:#${color}" aria-label="${label} #${color.toUpperCase()}" title="#${color.toUpperCase()}"></button>`).join('');
  return `<details class="vact-palette">
    <summary>${label}</summary>
    <div class="vact-palette-panel">
      <p>Màu chủ đề</p><div class="vact-swatches">${swatches(theme)}</div>
      <div class="vact-swatches vact-shades">${swatches(shades.flatMap(amount => theme.map(hex => shade(hex, amount))))}</div>
      <p>Màu chuẩn</p><div class="vact-swatches">${swatches(standard)}</div>
      <div class="vact-custom-color">
        <label>Màu tùy ý<input type="color" value="#4472c4"></label>
        <button type="button" class="admin-button secondary" data-command="${command}">Áp dụng</button>
      </div>
    </div>
  </details>`;
}

export const formatToolbar = `
  <div class="vact-format-tools" role="group" aria-label="Định dạng chữ">
    <button type="button" class="admin-button secondary" data-command="bold"><strong>Đậm</strong></button>
    <button type="button" class="admin-button secondary" data-command="italic"><em>Nghiêng</em></button>
    ${palette('Màu chữ','foreColor')}
    ${palette('Tô nền','hiliteColor')}
    <button type="button" class="admin-button secondary" data-command="removeFormat">Xóa định dạng</button>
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

export function richField({name,label,rows,placeholder}) {
  return `<div class="vact-editor-field">
    <span class="vact-field-label" id="vact-label-${name}">${label}</span>
    <div class="vact-editor" role="textbox" contenteditable="true" spellcheck="false" autocorrect="off"
      aria-labelledby="vact-label-${name}" aria-required="true" aria-multiline="${Boolean(rows)}"
      data-vact-editor="${name}" data-placeholder="${escapeHtml(placeholder || '')}" style="--editor-rows:${rows || 1}"></div>
    <input type="hidden" name="${name}">
  </div>`;
}

function rgbHex(value) {
  const match = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(value);
  if (!match || match.slice(1).some(channel => Number(channel) > 255)) return '';
  return match.slice(1).map(channel => Number(channel).toString(16).padStart(2, '0')).join('');
}

function editorContent(editor) {
  let content = '';
  function read(node, styles) {
    if (node.nodeType === Node.TEXT_NODE) {
      content += node.data.replaceAll('\u00a0', ' ').split('\n').map(text => {
        if (!text) return '';
        return styles.reduceRight((part, tag) => `[${tag}]${part}[/${tag}]`, text);
      }).join('\n');
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    if (node.tagName === 'BR') { content += '\n'; return; }
    if (node.matches('div,p') && content && !content.endsWith('\n')) content += '\n';
    const tags = [...styles];
    if (node.matches('b,strong') || /^(bold|[6-9]00)$/.test(node.style.fontWeight)) tags.push('b');
    if (node.matches('i,em') || node.style.fontStyle === 'italic') tags.push('i');
    for (const [name, color] of [
      ['color', rgbHex(node.style.color || (node.matches('font[color]') ? getComputedStyle(node).color : ''))],
      ['mark', rgbHex(node.style.backgroundColor)],
    ]) {
      if (color) tags.push(`${name}-${color}`);
    }
    node.childNodes.forEach(child => read(child, [...new Set(tags)]));
  }
  editor.childNodes.forEach(node => read(node, []));
  return content.trim();
}

export function bindVactFormat(form, preview) {
  const toolbar = form.querySelector('.vact-format-tools');
  const status = form.querySelector('#vact-format-status');
  const previewTheme = preview.querySelector('select');
  const body = preview.querySelector('#vact-preview-body');
  const editors = [...form.querySelectorAll('[data-vact-editor]')];
  let field;
  let range;

  function paint() {
    const draft = Object.fromEntries(new FormData(form));
    editors.forEach(editor => {
      const name = editor.dataset.vactEditor;
      const value = editorContent(editor);
      form.elements.namedItem(name).value = value;
      draft[name] = value || '…';
    });
    if (!draft.type?.trim()) draft.type = 'Dạng câu';
    try { body.innerHTML = itemDetail(toCatalogItem(draft), {preview:true}); }
    catch (error) { body.textContent = error.message; }
  }

  function saveSelection() {
    const selection = getSelection();
    if (field && selection.rangeCount && field.contains(selection.anchorNode) && field.contains(selection.focusNode)) {
      range = selection.getRangeAt(0).cloneRange();
    }
  }

  for (const editor of editors) {
    editor.addEventListener('focus', () => {
      if (field !== editor) { field = editor; range = null; }
    });
    editor.addEventListener('blur', saveSelection);
    editor.addEventListener('pointerup', saveSelection);
    editor.addEventListener('keyup', saveSelection);
    editor.addEventListener('paste', event => {
      event.preventDefault();
      let text = event.clipboardData.getData('text/plain');
      if (editor.getAttribute('aria-multiline') === 'false') text = text.replace(/[\r\n]+/g, ' ');
      document.execCommand('insertText', false, text);
      paint();
    });
    editor.addEventListener('drop', event => event.preventDefault());
    editor.addEventListener('keydown', event => {
      if (event.key === 'Enter' && editor.getAttribute('aria-multiline') === 'false') event.preventDefault();
    });
  }

  toolbar.addEventListener('pointerdown', saveSelection);
  toolbar.addEventListener('click', event => {
    const button = event.target.closest('[data-command]');
    if (!button) return;
    if (!field?.isContentEditable || !range || range.collapsed || !field.contains(range.commonAncestorContainer)) {
      status.textContent = 'Bôi đen đoạn chữ cần định dạng trong ô nội dung.';
      return;
    }

    const palette = button.closest('details');
    const color = button.dataset.color || palette?.querySelector('input[type=color]').value;
    field.focus({preventScroll:true});
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    document.execCommand(button.dataset.command, false, color || null);
    if (palette) palette.open = false;
    saveSelection();
    paint();
    status.textContent = 'Đã áp dụng định dạng.';
  });

  previewTheme.value = document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
  preview.dataset.theme = previewTheme.value;
  previewTheme.onchange = () => { preview.dataset.theme = previewTheme.value; };
  form.addEventListener('input', paint);
  form.addEventListener('change', paint);
  form.addEventListener('submit', paint, {capture:true});
  form.addEventListener('reset', () => {
    editors.forEach(editor => { editor.textContent = ''; });
    range = null;
    queueMicrotask(paint);
  });
  paint();
}
