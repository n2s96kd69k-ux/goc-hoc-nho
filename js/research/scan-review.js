import {escapeHtml as esc} from '../utils.js';
import {scanSubjects} from './pdf-drafts.js?v=research-bank-layout';
import {duplicates} from './model.mjs';
import {assetBlob} from './store-core.mjs?v=research-bank-layout';
import {renderMath,renderMixedMath,tableBlock} from './ui.js?v=research-bank-layout';

export function renderScanReview(target, rows, sharedGroups, pageAssets, warnings, confirm) {
  const subjects = [...scanSubjects,''];
  const label = subject => subject || 'Chưa phân loại';
  const pageById = new Map(pageAssets.map(asset=>[asset.id,asset]));
  const urls = new Map();
  const sharedById = new Map(sharedGroups.map(group=>[group.id,group]));
  const rowsByLine = new Map(rows.map(row=>[row.line,row]));
  const rowHtml = ({line,value,match})=>{
    const shared = sharedById.get(value.question_group_id);
    const photos = [...new Set([...(shared?.attachments || []),...value.attachments])].map(id=>pageById.get(id)).filter(Boolean);
    const text = [value.shared_context,value.question_text,...Object.entries(value.options)
      .filter(([,option])=>option).map(([key,option])=>key+'. '+option)].filter(Boolean).join('\n');
    const fromPdfText = value.verification_notes.startsWith('Bản chữ trích từ PDF.');
    const unreadableMath = /[\uFFFD\u25A1\p{Co}]/u.test([text,shared?.shared_context,value.question_latex].filter(Boolean).join(' '));
    return '<div data-scan-row="' + line + '">' +
      '<div class="research-actions"><label class="research-check"><input type="checkbox" data-scan-pick value="' + line +
      '"' + (match || value.verification_notes ? '' : ' checked') + '> <strong>Câu ' +
      esc(value.question_number || String(line)) + ' · Trang ' + esc(value.source_page) +
      '</strong></label></div>' +
      (photos.length ? '<details data-scan-photos><summary>Xem ảnh đề gốc</summary>' +
        photos.map(asset=>'<img class="research-source-page" alt="' + esc(asset.name) +
          '" data-scan-page="' + esc(asset.id) + '" loading="lazy">').join('') + '</details>' : '') +
      (unreadableMath ? '<p>Có ký hiệu chưa đọc được. Đối chiếu ảnh đề gốc trước khi dùng.</p>' : '') +
      (fromPdfText || unreadableMath ? '<details><summary>Bản chữ để đối chiếu</summary>' : '') +
      (shared ? '<h5>' + esc(shared.title) + '</h5><div class="research-text" data-scan-text>' + esc(shared.shared_context) +
        '</div><div class="research-math" data-scan-shared-math></div>' + tableBlock(shared.table_text) : '') +
      '<div class="research-text" data-scan-text>' + esc(text) + '</div>' +
      '<div class="research-math" data-scan-math></div>' + tableBlock(value.table_text) +
      '<div class="research-text">' + esc([value.correct_answer && 'Đáp án tham khảo: ' + value.correct_answer,
        value.verification_notes,duplicates[match]].filter(Boolean).join('\n')) + '</div>' +
      (fromPdfText || unreadableMath ? '</details>' : '') + '</div>';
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
    const value = rowsByLine.get(Number(item.dataset.scanRow)).value;
    void renderMath(item.querySelector('[data-scan-math]'),value.question_latex);
    void renderMath(item.querySelector('[data-scan-shared-math]'),sharedById.get(value.question_group_id)?.question_latex);
    for (const element of item.querySelectorAll('[data-scan-text],td')) renderMixedMath(element);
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
