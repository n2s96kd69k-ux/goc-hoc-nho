import { escapeHtml } from '../utils.js';
import { methods } from '../vact/methods.js';

const sections = {
  vi: { label: 'Tiếng Việt', tone: 'peach' },
  en: { label: 'Tiếng Anh', tone: 'sky' },
  math: { label: 'Toán học', tone: 'matcha' },
  science: { label: 'Tư duy khoa học', tone: 'lavender' },
};

const structureSource = 'https://cetqa.vnuhcm.edu.vn/tin-tuc/cau-truc-de-thi-dgnl-nam-2026-nhu-the-nao-p-43.html';
const latestAnnouncement = 'https://cetqa.vnuhcm.edu.vn/tin-tuc/ky-thi-danh-gia-nang-luc-dhqghcm-nam-2027-tiep-tuc-to-chuc-02-dot-truoc-ky-thi-tot-nghiep-thpt-p-407.html';
const typeOrder = new Intl.Collator('vi');

function normalizeSearch(text) {
  return text.toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
}

const searchIndex = methods.map(method => normalizeSearch([
  sections[method.section].label, method.type, method.title, method.recognition,
  ...method.steps, method.conditions, method.mistakes,
  method.example.question, ...method.example.steps, method.example.answer,
].join(' ')));

function numberedSteps(steps) {
  return `<ol>${steps.map(step => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`;
}

function renderMethod(method) {
  const {label, tone} = sections[method.section];
  const {example} = method;
  return `
    <details class="paper vact-method tone-${tone}">
      <summary class="vact-method-summary">
        <span class="vact-method-meta">${label} · ${escapeHtml(method.type)}</span>
        <strong class="vact-method-title">${escapeHtml(method.title)}</strong>
        <span class="vact-method-recognition">${escapeHtml(method.recognition)}</span>
        <span class="vact-disclosure" aria-hidden="true"></span>
      </summary>
      <div class="vact-method-body">
        <h3>Cách làm nhanh</h3>
        ${numberedSteps(method.steps)}
        <h3>Điều kiện áp dụng</h3>
        <p>${escapeHtml(method.conditions)}</p>
        <h3>Lỗi dễ gặp</h3>
        <p>${escapeHtml(method.mistakes)}</p>
        <div class="vact-example">
          <h3>Ví dụ</h3>
          <p>${escapeHtml(example.question)}</p>
          ${numberedSteps(example.steps)}
          <p><strong>Đáp án</strong> ${escapeHtml(example.answer)}</p>
        </div>
      </div>
    </details>`;
}

export function renderPractice(root) {
  root.innerHTML = `
    <section class="page vact-page" aria-labelledby="vact-title">
      <div class="page-head">
        <div>
          <h1 class="page-title" id="vact-title">V-ACT</h1>
          <h2 id="vact-bank-title">Ngân hàng mẹo và phương pháp giải nhanh</h2>
        </div>
      </div>

      <div class="paper vact-filters">
        <label class="field">
          <span>Tìm phương pháp</span>
          <input id="vact-search" type="search" placeholder="Ví dụ: phần trăm, động từ chính" autocomplete="off">
        </label>
        <label class="field">
          <span>Phần thi</span>
          <select id="vact-section">
            <option value="">Tất cả phần thi</option>
            ${Object.entries(sections).map(([value, {label}]) => `<option value="${value}">${label}</option>`).join('')}
          </select>
        </label>
        <label class="field">
          <span>Dạng câu</span>
          <select id="vact-type"><option value="">Tất cả dạng câu</option></select>
        </label>
      </div>

      <p class="muted small vact-status" id="vact-status" role="status"></p>
      <div class="vact-results" id="vact-results">
        ${methods.map(renderMethod).join('')}
      </div>

      <p class="muted small vact-sources">ĐHQG-HCM · <a href="${structureSource}">Cấu trúc đề 2026</a> · <a href="${latestAnnouncement}">Thông báo kỳ thi 2027</a></p>
    </section>`;

  const search = root.querySelector('#vact-search');
  const section = root.querySelector('#vact-section');
  const type = root.querySelector('#vact-type');
  const status = root.querySelector('#vact-status');
  const cards = root.querySelectorAll('#vact-results details');

  function updateTypes() {
    const previous = type.value;
    const types = [...new Set(methods
      .filter(method => !section.value || method.section === section.value)
      .map(method => method.type))].sort(typeOrder.compare);
    type.replaceChildren(new Option('Tất cả dạng câu', ''), ...types.map(label => new Option(label, label)));
    if (types.includes(previous)) type.value = previous;
  }

  function filterMethods() {
    const terms = normalizeSearch(search.value).trim().split(/\s+/).filter(Boolean);
    let count = 0;
    methods.forEach((method, index) => {
      const matches = (!section.value || method.section === section.value)
        && (!type.value || method.type === type.value)
        && terms.every(term => searchIndex[index].includes(term));
      cards[index].hidden = !matches;
      if (matches) count++;
    });
    status.textContent = count ? `${count} phương pháp` : 'Không tìm thấy phương pháp phù hợp.';
  }

  updateTypes();
  filterMethods();
  search.addEventListener('input', filterMethods);
  type.addEventListener('change', filterMethods);
  section.addEventListener('change', () => {
    updateTypes();
    filterMethods();
  });
}
