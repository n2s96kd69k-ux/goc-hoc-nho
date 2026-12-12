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
  const selector = value=>'<select data-scan-subject aria-label="Phần thi của câu ' + esc(value.question_number) + '">' +
    subjects.map(subject=>'<option value="' + esc(subject) + '"' + (subject===value.subject ? ' selected' : '') + '>' +
      esc(label(subject)) + '</option>').join('') + '</select>';
  const rowHtml = ({line,value,match})=>{
    const shared = sharedById.get(value.question_group_id);
    const photos = [...new Set([...(shared?.attachments || []),...value.attachments])].map(id=>pageById.get(id)).filter(Boolean);
    const text = [value.shared_context,value.question_text,...Object.entries(value.options)
      .filter(([,option])=>option).map(([key,option])=>key+'. '+option)].filter(Boolean).join('\n');
    const fromPdfText = value.verification_notes.startsWith('Bản chữ trích từ PDF.');
    return '<div data-scan-row="' + line + '">' +
      '<div class="research-actions"><label class="research-check"><input type="checkbox" data-scan-pick value="' + line +
      '"' + (match || value.verification_notes ? '' : ' checked') + '> <strong>Câu ' +
      esc(value.question_number || String(line)) + ' · Trang ' + esc(value.source_page) +
      '</strong></label>' + selector(value) + '</div>' +
      (photos.length ? '<details data-scan-photos><summary>Xem ảnh đề gốc</summary>' +
        photos.map(asset=>'<img class="research-source-page" alt="' + esc(asset.name) +
          '" data-scan-page="' + esc(asset.id) + '" loading="lazy">').join('') + '</details>' : '') +
      (fromPdfText ? '<details><summary>Bản chữ để đối chiếu</summary>' : '') +
      (shared ? '<h5>' + esc(shared.title) + '</h5><div class="research-text" data-scan-text>' + esc(shared.shared_context) +
        '</div><div class="research-math" data-scan-shared-math></div>' + tableBlock(shared.table_text) : '') +
      '<div class="research-text" data-scan-text>' + esc(text) + '</div>' +
      '<div class="research-math" data-scan-math></div>' + tableBlock(value.table_text) +
      '<div class="research-text">' + esc([value.correct_answer && 'Đáp án tham khảo: ' + value.correct_answer,
        value.verification_notes,duplicates[match]].filter(Boolean).join('\n')) + '</div>' +
      (fromPdfText ? '</details>' : '') + '</div>';
  };
  target.innerHTML = '<h3>' + rows.length + ' câu để duyệt</h3>' +
    '<label class="research-check"><input type="checkbox" data-scan-all> Chọn tất cả</label>' +
    subjects.map((subject,i)=>'<section data-scan-section="' + i + '"><h4>' + esc(label(subject)) +
      '</h4><label class="research-check"><input type="checkbox" data-scan-group> Chọn phần ' + esc(label(subject)) +
      '</label><div class="research-list" data-scan-rows>' +
      rows.filter(({value})=>value.subject===subject).map(rowHtml).join('') + '</div></section>').join('') +
    '<ul>' + warnings.map(warning=>'<li>'+esc(warning)+'</li>').join('') + '</ul>';
  const all = target.querySelector('[data-scan-all]');
  const groups = [...target.querySelectorAll('[data-scan-section]')];
  const picks = element=>[...element.querySelectorAll('[data-scan-pick]')];
  const summary = (input, children)=>{
    const count = children.filter(child=>child.checked).length;
    input.checked = count>0 && count===children.length;
    input.indeterminate = count>0 && count<children.length;
    return count;
  };
  function sync() {
    for (const group of groups) {
      const children = picks(group);
      group.hidden = !children.length;
      summary(group.querySelector('[data-scan-group]'),children);
    }
    all.closest('label').hidden = !rows.length;
    confirm.disabled = !summary(all,picks(target));
  }
  target.onchange = ({target:control})=>{
    if (control.matches('[data-scan-all],[data-scan-group]')) {
      for (const child of picks(control.closest('[data-scan-section]') || target)) child.checked = control.checked;
    }
    if (control.matches('[data-scan-subject]')) {
      const item = control.closest('[data-scan-row]');
      rowsByLine.get(Number(item.dataset.scanRow)).value.subject = control.value;
      groups[subjects.indexOf(control.value)].querySelector('[data-scan-rows]').append(item);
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
