import { escapeHtml } from '../utils.js';
import { methods } from '../vact/methods.js';
import { sections, kinds } from '../vact/catalog.js';
import { listPublishedContent } from '../vact/firestore.js';

const structureSource = 'https://cetqa.vnuhcm.edu.vn/tin-tuc/cau-truc-de-thi-dgnl-nam-2026-nhu-the-nao-p-43.html';
const latestAnnouncement = 'https://cetqa.vnuhcm.edu.vn/tin-tuc/ky-thi-danh-gia-nang-luc-dhqghcm-nam-2027-tiep-tuc-to-chuc-02-dot-truoc-ky-thi-tot-nghiep-thpt-p-407.html';
const typeOrder = new Intl.Collator('vi');

function normalizeSearch(text) {
  return text.toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd');
}

function searchText(item) {
  return normalizeSearch([
    sections[item.section].label, item.type, item.title, item.recognition,
    ...item.steps, item.conditions, item.mistakes,
    item.example.question, ...item.example.steps, item.example.answer,
  ].join(' '));
}

function numberedSteps(steps) {
  return `<ol>${steps.map(step => `<li>${escapeHtml(step)}</li>`).join('')}</ol>`;
}

function itemDetail(item) {
  const {label, tone} = sections[item.section];
  const {example} = item;
  return `
    <header class="vact-detail-heading tone-${tone}">
      <p class="vact-method-meta">${kinds[item.kind]} · ${label} · ${escapeHtml(item.type)}</p>
      <h2 id="vact-detail-title" tabindex="-1">${escapeHtml(item.title)}</h2>
      <button type="button" class="btn btn-soft btn-sm vact-back">↑ Về danh mục</button>
    </header>
    <div class="vact-method-body">
      <h3>Dấu hiệu nhận biết</h3>
      <p>${escapeHtml(item.recognition)}</p>
      <h3>Cách làm nhanh</h3>
      ${numberedSteps(item.steps)}
      <h3>Điều kiện áp dụng</h3>
      <p>${escapeHtml(item.conditions)}</p>
      <h3>Lỗi dễ gặp</h3>
      <p>${escapeHtml(item.mistakes)}</p>
      <div class="vact-example">
        <h3>Ví dụ</h3>
        <p>${escapeHtml(example.question)}</p>
        ${numberedSteps(example.steps)}
        <p><strong>Đáp án</strong> ${escapeHtml(example.answer)}</p>
      </div>
    </div>`;
}

export function renderPractice(root) {
  const emptyDetail = '<h2 class="vact-empty" id="vact-detail-title">Chọn một mục trong danh mục để xem cách làm.</h2>';
  root.innerHTML = `
    <section class="page vact-page" aria-labelledby="vact-title">
      <div class="page-head">
        <div>
          <h1 class="page-title" id="vact-title">V-ACT</h1>
          <h2 id="vact-bank-title">Ngân hàng mẹo và phương pháp giải nhanh</h2>
        </div>
      </div>

      <div class="vact-layout">
        <section class="paper vact-catalog" aria-labelledby="vact-catalog-title">
          <h2 id="vact-catalog-title">Danh mục V-ACT</h2>
          <div class="vact-filters">
            <label class="field">
              <span>Tìm trong danh mục</span>
              <input id="vact-search" type="search" placeholder="Phần trăm, động từ chính…" autocomplete="off">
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
            <fieldset class="field">
              <legend>Loại nội dung</legend>
              <div class="chip-group">
                ${Object.entries(kinds).map(([value, label]) => `
                  <label class="chip-radio">
                    <input type="radio" name="vact-kind" value="${value}" ${value === 'tip' ? 'checked' : ''}>
                    <span>${label}</span>
                  </label>`).join('')}
              </div>
            </fieldset>
          </div>
          <p class="muted small vact-status" id="vact-status" role="status"></p>
          <ul class="vact-results" id="vact-results"></ul>
          <p class="muted small" id="vact-load-status" role="status" hidden></p>
        </section>

        <article class="paper vact-detail" id="vact-detail" aria-labelledby="vact-detail-title" tabindex="0">
          ${emptyDetail}
        </article>
      </div>

      <p class="muted small vact-sources">ĐHQG-HCM · <a href="${structureSource}">Cấu trúc đề 2026</a> · <a href="${latestAnnouncement}">Thông báo kỳ thi 2027</a></p>
    </section>`;

  const search = root.querySelector('#vact-search');
  const section = root.querySelector('#vact-section');
  const type = root.querySelector('#vact-type');
  const kindOptions = root.querySelectorAll('[name="vact-kind"]');
  const status = root.querySelector('#vact-status');
  const detail = root.querySelector('#vact-detail');
  const list = root.querySelector('#vact-results');
  const loadStatus = root.querySelector('#vact-load-status');
  const items = [];
  const searchIndex = [];
  const entries = [];
  const stacked = matchMedia('(max-width: 850px)');
  let kind = 'tip';
  let selected = null;

  function updateTypes() {
    const previous = type.value;
    const types = [...new Set(items
      .filter(item => item.kind === kind && (!section.value || item.section === section.value))
      .map(item => item.type))].sort(typeOrder.compare);
    type.replaceChildren(new Option('Tất cả dạng câu', ''), ...types.map(label => new Option(label, label)));
    if (types.includes(previous)) type.value = previous;
  }

  function showItem(index) {
    if (selected !== null) entries[selected].removeAttribute('aria-current');
    selected = index;
    if (index === null) {
      detail.innerHTML = emptyDetail;
      return;
    }

    const entry = entries[index];
    entry.setAttribute('aria-current', 'true');
    detail.innerHTML = itemDetail(items[index]);
    const heading = detail.querySelector('#vact-detail-title');
    if (stacked.matches) {
      heading.focus({preventScroll: true});
      heading.scrollIntoView({block: 'start'});
    } else {
      heading.scrollIntoView({block: 'nearest'});
    }
    detail.querySelector('.vact-back').onclick = () => {
      entry.focus({preventScroll: true});
      entry.scrollIntoView({block: 'center'});
    };
  }

  function filterItems() {
    const terms = normalizeSearch(search.value).trim().split(/\s+/).filter(Boolean);
    let count = 0;
    items.forEach((item, index) => {
      const matches = item.kind === kind
        && (!section.value || item.section === section.value)
        && (!type.value || item.type === type.value)
        && terms.every(term => searchIndex[index].includes(term));
      entries[index].parentElement.hidden = !matches;
      if (matches) count++;
    });
    if (selected !== null && entries[selected].parentElement.hidden) showItem(null);
    status.textContent = count ? `${count} ${kinds[kind].toLocaleLowerCase('vi')}` : 'Không tìm thấy mục phù hợp.';
  }

  function appendItems(additions) {
    if (!additions.length) return;
    const start = items.length;
    items.push(...additions);
    searchIndex.push(...additions.map(searchText));
    const batch = document.createElement('template');
    batch.innerHTML = additions.map(item => `
      <li>
        <button type="button" class="vact-entry" aria-controls="vact-detail">
          <strong>${escapeHtml(item.title)}</strong>
          <small>${sections[item.section].label} · ${escapeHtml(item.type)}</small>
        </button>
      </li>`).join('');
    batch.content.querySelectorAll('.vact-entry').forEach((entry, index) => {
      entries.push(entry);
      entry.addEventListener('click', () => showItem(start + index));
    });
    list.append(batch.content);
    updateTypes();
    filterItems();
  }

  appendItems(methods);
  listPublishedContent().then(additions => {
    if (list.isConnected) appendItems(additions);
  }).catch(() => {
    if (list.isConnected) {
      loadStatus.textContent = 'Chưa tải được bài V-ACT đăng thêm. Hãy mở lại trang để thử lại.';
      loadStatus.hidden = false;
    }
  });
  search.addEventListener('input', filterItems);
  type.addEventListener('change', filterItems);
  section.addEventListener('change', () => {
    updateTypes();
    filterItems();
  });
  kindOptions.forEach(option => option.addEventListener('change', () => {
    kind = option.value;
    updateTypes();
    filterItems();
  }));
}
