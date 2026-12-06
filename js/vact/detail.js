import { escapeHtml } from '../utils.js';
import { sections, kinds } from './catalog.js';
import { formatContent } from './format.js?v=vact-format-2';

function numberedSteps(steps) {
  return `<ol>${steps.map(step => `<li>${formatContent(step)}</li>`).join('')}</ol>`;
}

export function itemDetail(item, {preview = false} = {}) {
  const {label, tone} = sections[item.section];
  const {example} = item;
  return `
    <header class="vact-detail-heading tone-${tone}">
      <p class="vact-method-meta">${kinds[item.kind]} · ${label} · ${escapeHtml(item.type)}</p>
      <h2 ${preview ? '' : 'id="vact-detail-title" tabindex="-1"'}>${formatContent(item.title)}</h2>
      ${preview ? '' : '<button type="button" class="btn btn-soft btn-sm vact-back">↑ Về danh mục</button>'}
    </header>
    <div class="vact-method-body">
      <h3>Dấu hiệu nhận biết</h3>
      <p>${formatContent(item.recognition)}</p>
      <h3>Cách làm nhanh</h3>
      ${numberedSteps(item.steps)}
      <h3>Điều kiện áp dụng</h3>
      <p>${formatContent(item.conditions)}</p>
      <h3>Lỗi dễ gặp</h3>
      <p>${formatContent(item.mistakes)}</p>
      <div class="vact-example">
        <h3>Ví dụ</h3>
        <p>${formatContent(example.question)}</p>
        ${numberedSteps(example.steps)}
        <p><strong>Đáp án</strong> ${formatContent(example.answer)}</p>
      </div>
    </div>`;
}
