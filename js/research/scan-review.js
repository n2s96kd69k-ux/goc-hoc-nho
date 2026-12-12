import {escapeHtml as esc} from '../utils.js';
import {scanSubjects} from './pdf-drafts.js?v=research-bank-management';
import {duplicates} from './model.mjs?v=research-bank-management';
import {assetBlob} from './store-core.mjs?v=research-bank-management';
import {hasBrokenPdfGlyph} from './pdf-content.mjs';
import {originalImageIds,renderExtractionReview,renderMixedMath,renderQuestionContent,usesSourceImage} from './content-render.js?v=pdf-rebuild';

export function renderScanReview(target, rows, sharedGroups, pageAssets, warnings, confirm, retryQuestion) {
  const subjects = [...scanSubjects,''];
  const label = subject => subject || 'Chưa phân loại';
  const pageById = new Map(pageAssets.map(asset=>[asset.id,asset]));
  const urls = new Map();
  const sharedById = new Map(sharedGroups.map(group=>[group.id,group]));
  const rowsByLine = new Map(rows.map(row=>[row.line,row]));
  const rowHtml = ({line,value,match})=>{
    const shared = sharedById.get(value.question_group_id);
    const sourceOnly = usesSourceImage(value);
    const shown = new Set(sourceOnly ? originalImageIds(value) : []);
    const photos = [...new Set([...(shared?.attachments || []),...value.attachments])]
      .filter(id=>!shown.has(id)).map(id=>pageById.get(id)).filter(Boolean);
    const page = Number(value.source_page);
    const retry = retryQuestion && value.extraction_version === 3 && Number.isSafeInteger(page) && page > 0 && value.question_number?.trim();
    const notes = [value.verification_notes,duplicates[match]].filter(note=>note && !hasBrokenPdfGlyph(note));
    return '<div data-scan-row="' + line + '">' +
      '<div class="research-actions"><label class="research-check"><input type="checkbox" data-scan-pick value="' + line +
      '"' + (match || value.verification_notes || usesSourceImage(value) ? '' : ' checked') + '> <strong>Câu ' +
      esc(value.question_number || String(line)) + ' · Trang ' + esc(value.source_page) +
      '</strong></label>' + (retry ? '<button type="button" class="btn btn-soft btn-sm" data-scan-retry>Đọc lại vùng câu hỏi</button>' : '') + '</div>' +
      (sourceOnly ?
        '<details data-scan-original><summary>Xem ảnh đề gốc</summary><div data-scan-content></div></details>' :
        '<div data-scan-content></div>') + '<div data-scan-extraction></div>' +
      (photos.length ? '<details data-scan-photos><summary>' +
        (sourceOnly ? 'Xem trang và hình liên quan' : 'Xem ảnh đề gốc') + '</summary>' +
        photos.map(asset=>'<img class="research-source-page" alt="' + esc(asset.name) +
          '" data-scan-page="' + esc(asset.id) + '" loading="lazy">').join('') + '</details>' : '') +
      (!usesSourceImage(value) && value.correct_answer && !hasBrokenPdfGlyph(value.correct_answer) ?
        '<div data-scan-answer>' + (value.official_answer ? 'Đáp án chính thức' : 'Đáp án tham khảo') +
        ' · ' + esc(value.correct_answer) + '</div>' : '') +
      (notes.length ? '<div class="research-text">' + esc(notes.join('\n')) + '</div>' : '') + '</div>';
  };
  const counts = subjects.map(subject=>rows.filter(({value})=>value.subject===subject).length);
  target.innerHTML = '<h3>' + rows.length + ' câu để duyệt</h3>' +
    '<div class="research-actions research-scan-controls"><label><span>Lọc theo phần thi</span>' +
      '<select data-scan-filter><option value="all">Tất cả phần thi</option>' +
      subjects.map((subject,i)=>'<option value="' + i + '">' + esc(label(subject)) + ' (' + counts[i] + ')</option>').join('') +
      '</select></label><label class="research-check"><input type="checkbox" data-scan-all> ' +
      '<span data-scan-all-label>Chọn tất cả</span></label><small data-scan-count role="status"></small></div>' +
    '<p data-scan-empty hidden>Phần thi này chưa có câu.</p>' +
    '<div class="research-list">' + rows.map(rowHtml).join('') + '</div>' +
    (warnings.length ? '<ul>' + warnings.map(warning=>'<li>'+esc(warning)+'</li>').join('') + '</ul>' : '');
  const all = target.querySelector('[data-scan-all]');
  const filter = target.querySelector('[data-scan-filter]');
  const items = [...target.querySelectorAll('[data-scan-row]')];
  const picks = target.querySelectorAll('[data-scan-pick]');
  const visiblePicks = ()=>items.filter(item=>!item.hidden).map(item=>item.querySelector('[data-scan-pick]'));
  function sync() {
    for (const item of items) {
      const subject = rowsByLine.get(Number(item.dataset.scanRow)).value.subject;
      item.hidden = filter.value!=='all' && subjects[Number(filter.value)]!==subject;
    }
    const visible = visiblePicks();
    const total = [...picks].filter(input=>input.checked).length;
    const selected = visible.filter(input=>input.checked).length;
    all.checked = selected>0 && selected===visible.length;
    all.indeterminate = selected>0 && selected<visible.length;
    all.disabled = !visible.length;
    target.querySelector('[data-scan-empty]').hidden = Boolean(visible.length);
    target.querySelector('[data-scan-all-label]').textContent = filter.value==='all' ? 'Chọn tất cả' : 'Chọn tất cả câu đang hiện';
    target.querySelector('[data-scan-count]').textContent = 'Hiện ' + visible.length + '/' + rows.length + ' câu · Đã chọn ' + total;
    confirm.disabled = !total;
  }
  target.onchange = ({target:control})=>{
    if (control===all) {
      for (const child of visiblePicks()) child.checked = all.checked;
    }
    sync();
  };
  for (const item of target.querySelectorAll('[data-scan-row]')) {
    const line = Number(item.dataset.scanRow);
    const {value} = rowsByLine.get(line);
    const render = ()=>renderQuestionContent(item.querySelector('[data-scan-content]'),value,{
      shared:sharedById.get(value.question_group_id),loadAsset:id=>pageById.get(id),
    });
    const original = item.querySelector('[data-scan-original]');
    if (original) {
      original.addEventListener('toggle',function open(){
        if (!original.open) return;
        original.removeEventListener('toggle',open);
        void render();
      });
    } else void render();
    renderExtractionReview(item.querySelector('[data-scan-extraction]'),value);
    void renderMixedMath(item.querySelector('[data-scan-answer]'));
    const retry = item.querySelector('[data-scan-retry]');
    if (retry) retry.onclick = async ()=>{
      retry.disabled = true;
      try { await retryQuestion(line); }
      finally { retry.disabled = false; }
    };
    const details = item.querySelector('[data-scan-photos]');
    details?.addEventListener('toggle',()=>{
      if (!details.open) return;
      for (const img of details.querySelectorAll('[data-scan-page]')) {
        const id = img.dataset.scanPage;
        if (!urls.has(id)) urls.set(id,URL.createObjectURL(assetBlob(pageById.get(id))));
        img.src = urls.get(id);
      }
    });
  }
  sync();
  return ()=>{
    target.onchange = null;
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
  };
}
