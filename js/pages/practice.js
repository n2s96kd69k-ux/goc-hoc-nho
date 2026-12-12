import { escapeHtml } from '../utils.js';
import { methods } from '../vact/methods.js';
import { sections, kinds } from '../vact/catalog.js';
import { itemDetail } from '../vact/detail.js?v=vact-workbench';
import { bindWorkbench, workbench } from '../vact/workbench.js?v=vact-tutor-5';
import { plainContent } from '../vact/format.js?v=vact-format-2';
import { listPublishedContent } from '../vact/firestore.js';
import { bindBankPractice } from '../vact/practice-bank.js?v=research-bank-management';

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
  ].map(plainContent).join(' '));
}

let catalogEvents;

export function disposePractice() {
  catalogEvents?.abort();
  catalogEvents = null;
}

export function renderPractice(root) {
  disposePractice();
  catalogEvents = new AbortController();
  const catalogMarkup = `
        <button type="button" class="vact-shortcut" data-vact-bank>Luyện đề V-ACT</button>
        <div class="vact-catalog-anchor">
          <button class="vact-catalog-toggle" id="vact-catalog-toggle" type="button" aria-controls="vact-catalog" aria-expanded="false">
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M8 9h8m-8 3h8m-8 3h5"/></svg>
            <span>Danh mục V-ACT</span>
            <svg class="vact-catalog-chevron" aria-hidden="true" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="m4 6 4 4 4-4"/></svg>
          </button>
          <section class="paper vact-catalog" id="vact-catalog" aria-labelledby="vact-catalog-title" inert>
            <div class="vact-catalog-head">
              <h2 id="vact-catalog-title">Danh mục V-ACT</h2>
              <button class="vact-catalog-close" type="button" aria-label="Đóng danh mục">×</button>
            </div>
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
        </div>`;
  root.innerHTML = `
    <section class="page vact-page" aria-label="Luyện thi V-ACT">
      ${workbench(catalogMarkup)}
      <p class="muted small vact-sources">ĐHQG-HCM · <a href="${structureSource}">Cấu trúc đề 2026</a> · <a href="${latestAnnouncement}">Thông báo kỳ thi 2027</a></p>
    </section>`;

  const search = root.querySelector('#vact-search');
  const section = root.querySelector('#vact-section');
  const type = root.querySelector('#vact-type');
  const kindOptions = root.querySelectorAll('[name="vact-kind"]');
  const status = root.querySelector('#vact-status');
  const detail = root.querySelector('#vact-detail');
  const bench = root.querySelector('#vact-workbench');
  const benchTitle = root.querySelector('#vact-workbench-title');
  const boardStage = bench.querySelector('.vact-board-stage');
  bindWorkbench(bench, catalogEvents.signal);
  bindBankPractice(bench.querySelector('[data-vact-bank]'),root,catalogEvents.signal);
  const list = root.querySelector('#vact-results');
  const loadStatus = root.querySelector('#vact-load-status');
  const items = [];
  const searchIndex = [];
  const entries = [];
  const catalog = root.querySelector('#vact-catalog');
  const toggle = root.querySelector('#vact-catalog-toggle');
  let kind = 'tip';
  let selected = null;

  const closeCatalog = catalog.querySelector('.vact-catalog-close');

  bench.addEventListener('vact:open-panel', event => {
    if (event.detail !== 'catalog' && !catalog.inert) setCatalog(false);
  });

  function setCatalog(open, focusTarget) {
    if (open) bench.dispatchEvent(new CustomEvent('vact:open-panel', {detail:'catalog'}));
    catalog.inert = !open;
    toggle.setAttribute('aria-expanded', String(open));
    focusTarget?.focus({preventScroll: true});
  }

  toggle.onclick = event => setCatalog(catalog.inert, catalog.inert ? (event.detail ? closeCatalog : search) : toggle);
  closeCatalog.onclick = () => setCatalog(false, toggle);
  const eventOptions = {signal: catalogEvents.signal};
  document.addEventListener('pointerdown', event => {
    if (!catalog.inert && !catalog.contains(event.target) && !toggle.contains(event.target)) setCatalog(false);
  }, eventOptions);
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !catalog.inert && !event.defaultPrevented) {
      event.preventDefault();
      setCatalog(false, toggle);
    }
  }, eventOptions);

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
    detail.hidden = index === null;
    boardStage.hidden = index !== null;
    bench.toggleAttribute('data-reading',index !== null);
    if (index === null) {
      detail.replaceChildren();
      return;
    }

    const entry = entries[index];
    entry.setAttribute('aria-current', 'true');
    detail.innerHTML = itemDetail(items[index]);
    const heading = detail.querySelector('#vact-detail-title');
    setCatalog(false);
    heading.focus({preventScroll: true});
    heading.scrollIntoView({block: 'start'});
    detail.querySelector('.vact-back').onclick = showWorkbench;
  }

  function showWorkbench() {
    showItem(null);
    benchTitle.focus({preventScroll:true});
    benchTitle.scrollIntoView({block:'start'});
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
          <strong>${escapeHtml(plainContent(item.title))}</strong>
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
