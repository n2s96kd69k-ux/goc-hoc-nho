import {hasBrokenPdfGlyph} from './pdf-content.mjs?v=research-bank-management';
import {requireAdmin} from '../cloud.js';
import {currentRoute, navigate} from '../router.js';
import {escapeHtml as esc} from '../utils.js';
import {duplicates, filters, levels, solvingLabels, splits, taxonomy, verification} from './model.mjs?v=research-scan-jobs';
import {researchStore} from './store.js?v=research-durable-pdf-v2';
import {editExam, editGroup, editCategory, editQuestion, viewQuestion, versionHistory, showAssets} from './editors.js?v=research-bank-management';
import {jsonImport, pdfImport} from './import-ui.js?v=research-bank-management';
import {bankAiPdf,bankAiSearch,openBankScanJobs,resumePendingBankScanUploads} from './bank-ai.js?v=research-durable-pdf-v2';
import {confirmBankPurge} from './bank-purge.js?v=research-durable-pdf-v2';
import {block, button, dialog, field, renderMixedMath, saveButton, saveJson, status, submit, values} from './ui.js?v=research-bank-management';
import {renderQuestionContent} from './content-render.js?v=pdf-rebuild';
import {researchIcon,researchMetrics} from './layouts.js';
import {hasBankSolverCheckpoint,openBankSolver} from './solver-ui.js?v=research-bank-solver';

const researchSteps = [
  {id:'bank', step:'Bước 1', label:'Kho dữ liệu đề thi', icon:'book'},
  {id:'research', step:'Bước 2', label:'Nghiên cứu AI', icon:'idea'},
  {id:'lab', step:'Bước 3', label:'Phòng thực nghiệm', icon:'flask'},
  {id:'validation', step:'Bước 4', label:'Trung tâm kiểm định', icon:'shield'},
];
const statsLabels = {
  exams:'Bộ đề', questions:'Câu hỏi', withAnswer:'Có đáp án', verified:'Đã xác minh',
  unverified:'Chưa xác minh', duplicates:'Trùng lặp', unclassified:'Chưa phân loại', withMedia:'Có ảnh hoặc bảng',
};
const filterOptions = {difficulty:levels, verification_status:verification, research_status:splits, media:{yes:'Có',no:'Không'},duplicate_status:duplicates};
const mainStats = ['exams','questions','withAnswer','verified'];
const amount = new Intl.NumberFormat('vi-VN');
const eligibleSource = row => !row.deleted && !row.deleted_at && row.scan_review !== 'pending' && row.math_validated !== false &&
  (!row.extraction_version || row.scan_review === 'approved') && (!row.extraction_status || row.extraction_status === 'extracted') &&
  ![row.question_text,row.question_latex,row.shared_context,row.table_text,...Object.values(row.options || {})].some(hasBrokenPdfGlyph);
const needsAnswer = row => eligibleSource(row) && !row.correct_answer && !row.official_answer &&
  !['solved','verified','disputed','needs_review'].includes(row.solving_status);
const actions = (...children) => '<div class="research-actions">' + children.join('') + '</div>';
const attribute = key => ' data-id="' + esc(key) + '"';
function retry(target, message, action) {
  target.innerHTML = '<p></p>' + button('Thử lại',action);
  status(target.querySelector('p'),message,true);
}
const pagination = (prefix, index, next) => !index && !next ? '' : '<div class="research-pagination">' + actions(
  button('Trang trước',prefix+'-prev',index ? '' : 'disabled'),
  '<span>Trang ' + (index+1) + '</span>',
  button('Trang sau',prefix+'-next',next ? '' : 'disabled'),
) + '</div>';
const pager = () => ({cursor:[null], index:0, next:null});
function turn(state, forward) {
  state.index += forward ? 1 : -1;
  if (forward) state.cursor[state.index] = state.next;
}

let generation = 0;
let active;
let stopScanUploads;
export function disposeResearch() {
  generation++;
  stopScanUploads?.();
  stopScanUploads = null;
  active?.querySelectorAll('dialog[open]').forEach(node => node.close());
  active = null;
}
export async function renderResearch(root) {
  disposeResearch();
  const run = generation;
  root.innerHTML = '<p role="status">Đang kiểm tra quyền quản trị…</p>';
  const admin = await requireAdmin();
  if (run !== generation || currentRoute()?.path !== '/research') return;
  if (!admin) { root.replaceChildren(); navigate('/'); return; }
  mountResearch(root, () => run === generation && currentRoute()?.path === '/research', true);
}

export function mountResearch(root, alive, standalone = false) {
  active?.querySelectorAll('dialog[open]').forEach(node => node.close());
  stopScanUploads?.();
  stopScanUploads = null;
  active = root;
  const store = researchStore();
  root.innerHTML = '<section class="research-shell" aria-label="Kho dữ liệu nghiên cứu">' +
    (standalone ? '<header class="research-heading"><h1>Nghiên Cứu</h1>' +
      '<p>Kho đề, phương pháp và kiểm định tri thức V-ACT</p></header>' : '') +
    '<nav class="research-step-nav" aria-label="Các bước nghiên cứu">'+researchSteps.map(({id,step,label,icon})=>
      '<button type="button" data-section="'+id+'" aria-label="'+step+' — '+label+'" aria-current="'+(id==='bank'?'step':'false')+'">' +
      '<span class="research-step-icon">'+researchIcon(icon)+'</span><span class="research-step-label"><small>'+
      step+'</small><strong>'+label+'</strong></span></button>').join('')+
    '</nav><p class="research-status research-workspace-status" role="status"></p>' +
    '<div class="research-workspace" data-workspace></div><div data-dialogs></div></section>';

  const content = root.querySelector('[data-workspace]');
  const dialogs = root.querySelector('[data-dialogs]');
  const notice = root.querySelector('.research-status');
  let section = 'bank', sectionTicket = 0, exam = null, examPage = pager(), questionPage = pager(), deletedExams = false, deletedQuestions = false;
  let examRows = [], questionRows = [], filter = {};
  let examKey = '', examError = '', examCount = null, scopeCount = null;
  let examTicket = 0, questionTicket = 0, statsTicket = 0, chooseTicket = 0, countTicket = 0, selectionTicket = 0;
  let selectionBusy = false, allSelected = false;
  const selected = new Map();
  const examFilters = new Map();
  const pendingCopies = new Map();
  const valid = () => alive() && root.isConnected && root.contains(content);
  const rendered = () => valid() && section === 'bank';
  const show = (message, error) => { if (valid()) status(notice,message,error); };

  function workspace() {
    stopScanUploads ||= resumePendingBankScanUploads(content,store);
    content.innerHTML = '<div class="research-bank-head"><h2>Kho đề thi</h2>' +
      actions(button('Tạo bộ đề','new-exam','','primary'),
        button('Tìm đề bằng GPT','gpt-search'),button('Quét PDF / Word bằng GPT','gpt-pdf'),
        button('Theo dõi tác vụ AI','scan-jobs')) + '</div>' +
      '<div data-stats aria-live="polite"></div>' +
      '<details class="research-breakdown"><summary>Thống kê chi tiết</summary><div data-extra-stats></div>' +
      '<h3>Thống kê theo môn, chuyên đề và nguồn</h3><div data-breakdown></div></details>' +
      '<div class="research-bank-grid">' +
      '<section class="research-panel research-bank-exams"><header class="research-bank-section"><h2>' +
        researchIcon('book') + 'Bộ đề thi</h2></header><div data-exams aria-live="polite"></div>' +
        '<footer class="research-bank-tools">' + actions(button('Nhập JSON','json'),button('Chuyên đề','categories'),
          button('Thùng rác bộ đề','exam-trash','aria-pressed="false"')) + '</footer></section>' +
      '<section class="research-panel research-bank-questions"><header class="research-bank-section"><h2>' +
        researchIcon('layers') + 'Câu hỏi</h2>' + button('Thùng rác câu hỏi','question-trash','aria-pressed="false"') +
      '</header><div data-exam-details aria-live="polite"></div><div data-question-work>' +
      '<form class="research-filters"><div class="research-search-row">' +
        field('search','Tìm theo từ khóa',filter.search,{type:'search',max:160}) +
        saveButton('Tìm và lọc') + button('Xóa bộ lọc','reset') + '</div>' +
      '<details><summary>Bộ lọc</summary><div class="research-form">' +
      Object.entries(filters).map(([key,label]) => field(key,label,filter[key],{options:filterOptions[key]})).join('') +
      '</div></details></form>' +
      '<div class="research-selection" data-selection role="group" aria-label="Quản lý câu hỏi">' +
        '<div class="research-actions"><label class="research-check"><input type="checkbox" data-pick-all>' +
          '<span>Chọn tất cả</span></label><label class="research-check"><input type="checkbox" data-pick-page>' +
          '<span>Chọn tất cả câu trên trang này</span></label>' +
        '</div><div class="research-selection-counts" role="status" aria-atomic="true">' +
          '<p data-scope-count></p><p data-picked></p></div>' +
        actions(button('Bỏ chọn tất cả','clear-picked'),button('Xóa các câu đã chọn','delete-picked','','danger'),
          button('Xóa tất cả câu hỏi','delete-all','','danger'),button('Khôi phục các câu đã chọn','restore-picked'),
          button('Xóa vĩnh viễn các câu đã chọn','purge-picked','hidden','danger'),
          button('AI giải các câu đã chọn','solve-picked'),button('AI giải toàn bộ câu chưa có đáp án','solve-all')) +
        '<div data-active-selection>' + actions(button('Nghiên cứu các câu đã chọn','research-selected'),
          button('Xuất câu đã chọn','export'),button('Phân loại câu đã chọn','bulk')) + '</div></div>' +
      '<div data-questions aria-live="polite"></div></div></section></div>';
    const form = content.querySelector('form');
    form.onsubmit = event => {
      event.preventDefault();
      filter = values(form);
      questionPage = pager();
      void questions();
    };
    const breakdown = content.querySelector('.research-breakdown');
    breakdown.ontoggle = () => { if (breakdown.open && !breakdown.dataset.loaded) { breakdown.dataset.loaded = 'true'; void paintBreakdowns(); } };
    paintExam();
    paintSelected();
    if (examKey && !exam && !examError) void choose(examKey);
    else void refresh();
  }

  async function dashboard() {
    const target = content.querySelector('[data-stats]');
    const request = ++statsTicket;
    target.innerHTML = researchMetrics(mainStats.map(key=>[statsLabels[key],'—']),'data-bank-metrics aria-busy="true"');
    try {
      const stats = await store.stats();
      if (!rendered() || request !== statsTicket) return;
      const metrics = Object.keys(statsLabels).map(key=>[statsLabels[key],amount.format(stats?.[key] || 0)]);
      target.innerHTML = researchMetrics(metrics.slice(0,mainStats.length),'data-bank-metrics');
      content.querySelector('[data-extra-stats]').innerHTML = researchMetrics(metrics.slice(mainStats.length));
    } catch (error) { if (rendered() && request === statsTicket) status(target,error.message,true); }
  }
  async function paintBreakdowns() {
    const target = content.querySelector('[data-breakdown]');
    if (!target) return;
    target.replaceChildren();
    for (const [key,label] of [['subject','Môn học'],['subtopic','Chuyên đề'],['source_name','Nguồn']]) {
      const section = document.createElement('section');
      section.innerHTML = '<h3>' + esc(label) + '</h3><ul></ul>' + button('Tải thêm','more');
      const list = section.querySelector('ul'), more = section.querySelector('button');
      let cursor = null;
      more.onclick = async () => {
        more.disabled = true;
        try {
          const result = await store.statsBreakdown(key,cursor);
          cursor = result.cursor;
          for (const row of result.rows.filter(value => value.count > 0)) {
            const item = document.createElement('li');
            item.textContent = row.label + ' · ' + amount.format(row.count);
            list.append(item);
          }
          more.hidden = !cursor;
          if (!list.children.length && !cursor) list.innerHTML = '<li>Chưa có dữ liệu.</li>';
        } catch (error) { show(error.message,true); }
        finally { more.disabled = false; }
      };
      target.append(section);
      more.click();
    }
  }

  async function exams() {
    const target = content.querySelector('[data-exams]');
    const tab = examPage, request = ++examTicket;
    target.textContent = 'Đang tải bộ đề…';
    try {
      const result = await store.listExams(tab.cursor[tab.index],deletedExams);
      if (!rendered() || request !== examTicket) return;
      examRows = result.rows;
      tab.next = result.cursor;
      target.innerHTML = (examRows.length ? '<ul class="research-list">' + examRows.map(row =>
        '<li' + (row.id===examKey ? ' class="research-exam-current"' : '') + '><div><strong>' + esc(row.title) + '</strong><small>' +
        esc([row.exam_type,row.exam_year,row.source_name,row.archived && 'Đã lưu trữ',row.purging && 'Đang xóa vĩnh viễn'].filter(Boolean).join(' · ')) +
        '</small></div>' + (deletedExams ? actions(
          row.purging ? '' : button('Khôi phục bộ đề','restore-exam',attribute(row.id)),
          button(row.purging ? 'Tiếp tục xóa vĩnh viễn' : 'Xóa vĩnh viễn','purge-exam',attribute(row.id),'danger'))
          : actions(button('Mở bộ đề','pick-exam',attribute(row.id) + (row.id===examKey ? ' aria-current="true"' : '')),
            button('Xóa bộ đề','delete-exam',attribute(row.id),'danger'))) + '</li>').join('') + '</ul>'
        : '<p class="research-empty">' + (deletedExams ? 'Thùng rác bộ đề đang trống.' : 'Chưa có bộ đề.') + '</p>') +
        pagination('exam',tab.index,tab.next);
      content.querySelector('[data-action="exam-trash"]').setAttribute('aria-pressed',String(deletedExams));
    } catch (error) {
      if (rendered() && request === examTicket) retry(target,error.message || 'Không tải được danh sách bộ đề.','retry-exams');
    }
  }
  function markExam() {
    content.querySelectorAll('[data-action="pick-exam"]').forEach(control => {
      const current = control.dataset.id === examKey;
      control.closest('li').classList.toggle('research-exam-current',current);
      if (current) control.setAttribute('aria-current','true');
      else control.removeAttribute('aria-current');
    });
  }
  function paintExam() {
    const node = content.querySelector('[data-exam-details]');
    if (!node) return;
    const waiting = Boolean(examKey && !exam);
    for (const control of content.querySelector('.research-filters').elements) control.disabled = waiting;
    content.querySelector('[data-action="question-trash"]').disabled = waiting;
    node.setAttribute('aria-busy',String(waiting && !examError));
    if (waiting) {
      if (examError) {
        retry(node,examError,'retry-open');
        node.insertAdjacentHTML('beforeend',button('Xem mọi bộ đề','all-exams','','quiet'));
      } else node.textContent = 'Đang mở bộ đề…';
      return;
    }
    const attached = Array.isArray(exam?.attachments) ? exam.attachments : [];
    const sourceUrl = /^https?:[/][/]/i.test(exam?.source_url || '') ? exam.source_url : '';
    node.innerHTML = exam ? '<div class="research-exam"><div class="research-exam-heading"><h3>' + esc(exam.title) + '</h3>' +
      button('Xem mọi bộ đề','all-exams','','quiet') + '</div>' +
      '<div data-exam-count aria-live="polite">' + (examCount === null ? 'Đang đếm câu hỏi…' : amount.format(examCount) + ' câu hỏi') + '</div>' +
      (exam.notes ? '<p class="research-text">' + esc(exam.notes) + '</p>' : '') +
      (attached.length || sourceUrl ? '<div><strong>Tài liệu nguồn</strong>' +
        (sourceUrl ? ' <a href="' + esc(sourceUrl) + '" target="_blank" rel="noopener noreferrer">Mở liên kết nguồn</a>' : '') +
        '<div data-original class="research-attachments"></div></div>' : '<p>Chưa có tệp PDF nguồn.</p>') +
      actions(button('Thêm câu hỏi','add-question','','primary'),button('Nhập PDF','pdf'),button('Nhóm dữ kiện','groups'),
        button('Tiếp tục giải đề bằng AI','solve-resume',hasBankSolverCheckpoint(exam.id) ? '' : 'hidden')) +
      '<details class="research-exam-options"><summary>Quản lý bộ đề</summary>' +
      actions(button('Sửa bộ đề','edit-exam'),button('Sao chép bộ đề','copy'),button('Xuất bộ đề','export-exam'),
        button(exam.archived?'Bỏ lưu trữ':'Lưu trữ','archive'),button('Lịch sử bộ đề','exam-history'),
        button('Xóa bộ đề','delete-exam','','danger')) + '</details></div>'
      : '';
    if (attached.length) void showAssets(store,node.querySelector('[data-original]'),attached);
  }
  async function countQuestions() {
    if (!rendered() || examKey && !exam) return;
    const target = content.querySelector('[data-exam-count]');
    const total = content.querySelector('[data-scope-count]');
    const key = examKey, trash = deletedQuestions, request = ++countTicket;
    const current = () => rendered() && total.isConnected && request === countTicket && examKey === key && deletedQuestions === trash;
    if (target && examCount === null) target.textContent = 'Đang đếm câu hỏi…';
    try {
      const counts = key && trash ? [store.countQuestionScope(key,true),store.countExamQuestions(key)] : [store.countQuestionScope(key,trash)];
      const [count,activeCount = count] = await Promise.all(counts);
      if (!current()) return;
      scopeCount = count;
      if (target) {
        examCount = activeCount;
        target.textContent = amount.format(activeCount) + ' câu hỏi';
      }
      paintSelected();
    } catch (error) {
      if (current()) {
        if (target && examCount === null) retry(target,error.message || 'Không đếm được câu hỏi.','retry-count');
        total.textContent = 'Tổng số câu hỏi: chưa tải được.';
        show(error.message || 'Không đếm được câu hỏi.',true);
      }
    }
  }

  function bindQuestionDetails(target, rows) {
    const groups = new Map();
    for (const [index,details] of target.querySelectorAll('[data-inline-question]').entries()) {
      const row = rows[index];
      const body = details.querySelector('div');
      details.ontoggle = async () => {
        if (!details.open || details.dataset.loaded) return;
        details.dataset.loaded = 'true';
        status(body,'Đang tải nội dung câu hỏi…');
        try {
          const groupId = row.question_group_id;
          if (groupId && !groups.has(groupId)) groups.set(groupId,store.get('question_groups',groupId));
          const shared = groupId ? await groups.get(groupId) : null;
          if (!body.isConnected) return;
          body.removeAttribute('role');
          body.innerHTML = '<div data-content></div>' + block('Đáp án',row.correct_answer) +
            block('Lời giải',row.explanation || row.reference_solution) + block('Giải nhanh',row.quick_solution);
          await Promise.all([
            renderQuestionContent(body.querySelector('[data-content]'),row,{shared,loadAsset:key => store.loadAsset(key)}),
            ...Array.from(body.querySelectorAll('.research-text'),node=>renderMixedMath(node)),
          ]);
        } catch (error) {
          groups.delete(row.question_group_id);
          delete details.dataset.loaded;
          status(body,error.message || 'Không tải được nội dung câu hỏi.',true);
        }
      };
    }
  }

  async function questions() {
    if (examKey && !exam) return;
    const target = content.querySelector('[data-questions]');
    const tab = questionPage, request = ++questionTicket;
    questionRows = [];
    paintSelected();
    target.setAttribute('aria-busy','true');
    target.textContent = 'Đang tải câu hỏi…';
    content.querySelector('[data-action="question-trash"]').setAttribute('aria-pressed',String(deletedQuestions));
    try {
      const result = await store.listQuestions({...filter,exam_id:exam?.id},tab.cursor[tab.index],deletedQuestions);
      if (!rendered() || request !== questionTicket) return;
      questionRows = result.rows;
      tab.next = result.cursor;
      target.innerHTML = (questionRows.length ? '<ul class="research-list research-question-list">' + questionRows.map(row => {
        const lead = row.content_blocks?.find(block=>block.type==='text')?.text ?? row.question_text;
        const preview = !hasBrokenPdfGlyph(lead) ? String(lead || '').split(/\\(?:[([]|[a-zA-Z])|\$\$/u)[0].trim() : '';
        const title = esc((row.question_number ? 'Câu '+row.question_number+' · ' : '') +
          (preview || 'Xem nội dung câu hỏi').slice(0,180));
        const aiStatus = row.scan_review === 'pending' ? 'Cần kiểm duyệt' : solvingLabels[row.solving_status];
        const meta = [...new Set([row.subject,row.subtopic,row.extraction_status === 'extracted' && 'Đã trích xuất',
          row.official_answer && 'Có đáp án chính thức',row.purging && 'Đang xóa vĩnh viễn',aiStatus,verification[row.verification_status],
          duplicates[row.duplicate_status],splits[row.research_status]].filter(Boolean))];
        return '<li><div class="research-question-main"><label class="research-check"><input type="checkbox" data-pick="' + esc(row.id) + '"' +
          (selected.has(row.id) ? ' checked' : '') + '><strong>' + title + '</strong></label>' +
          (meta.length ? '<div class="research-tags">' + meta.map(label=>'<small>'+esc(label)+'</small>').join('') + '</div>' : '') +
          '<details data-inline-question><summary>Nội dung và đáp án</summary><div></div></details>' +
          '</div>' + actions(button('Xem câu','view',attribute(row.id)),button('Lịch sử','history',attribute(row.id),'quiet'),
          ...(deletedQuestions ? [row.purging ? '' : button('Khôi phục','restore',attribute(row.id)),
            button(row.purging ? 'Tiếp tục xóa vĩnh viễn' : 'Xóa vĩnh viễn','purge-question',attribute(row.id),'danger')] : [
            needsAnswer(row) ? button('AI giải câu này','solve-one',attribute(row.id)) : '',
            eligibleSource(row) && (row.ai_answer || row.correct_answer || row.solving_status === 'disputed') ?
              button('Kiểm chứng lại đáp án','solve-verify',attribute(row.id)) : '',
            eligibleSource(row) && (row.ai_answer || row.correct_answer) ?
              button('Tạo lại lời giải','solve-regenerate',attribute(row.id)) : '',
            button('Sửa','edit',attribute(row.id),'quiet'),button('Xóa','delete',attribute(row.id),'danger'),
          ])) + '</li>';
      }).join('') + '</ul>' :
        '<p class="research-empty">' + (tab.next ? 'Không có kết quả khớp trên trang này. Xem trang sau để tiếp tục.' :
          deletedQuestions ? 'Thùng rác câu hỏi đang trống.' : 'Không có câu hỏi phù hợp.') + '</p>') +
        pagination('question',tab.index,tab.next);
      bindQuestionDetails(target,questionRows);
      paintSelected();
    } catch (error) {
      if (rendered() && request === questionTicket) retry(target,error.message || 'Không tải được danh sách câu hỏi.','retry-questions');
    } finally {
      if (rendered() && request === questionTicket) target.setAttribute('aria-busy','false');
    }
  }
  function paintSelected() {
    const bar = content.querySelector('[data-selection]');
    if (!bar) return;
    const hasExam = Boolean(exam), hasSelection = selected.size > 0;
    const ready = !examKey || hasExam;
    const hasQuestions = scopeCount !== 0;
    bar.setAttribute('aria-busy',String(selectionBusy));
    bar.querySelector('[data-scope-count]').textContent = 'Tổng số câu hỏi: ' + (scopeCount === null ? '—' : amount.format(scopeCount));
    bar.querySelector('[data-picked]').textContent = selectionBusy ? 'Đang chọn câu hỏi…' : 'Đã chọn ' + amount.format(selected.size) + ' câu.';
    const selectAll = bar.querySelector('[data-pick-all]');
    selectAll.disabled = !ready || selectionBusy || !hasQuestions;
    selectAll.checked = selectionBusy || hasSelection && (allSelected || selected.size === scopeCount);
    selectAll.indeterminate = hasSelection && !selectAll.checked;
    const pickPage = bar.querySelector('[data-pick-page]');
    const pickedOnPage = questionRows.filter(row => selected.has(row.id)).length;
    pickPage.disabled = !ready || selectionBusy || !questionRows.length;
    pickPage.checked = questionRows.length > 0 && pickedOnPage === questionRows.length;
    pickPage.indeterminate = pickedOnPage > 0 && !pickPage.checked;
    bar.querySelector('[data-active-selection]').hidden = deletedQuestions || !hasSelection;
    for (const [action,visible,enabled] of [
      ['clear-picked',true,hasSelection],
      ['delete-picked',!deletedQuestions,hasSelection],
      ['delete-all',!deletedQuestions,hasQuestions],
      ['restore-picked',deletedQuestions,hasSelection && ![...selected.values()].some(row=>row.purging)],
      ['purge-picked',deletedQuestions,hasSelection],
      ['solve-picked',hasExam && !deletedQuestions,hasSelection],
      ['solve-all',hasExam && !deletedQuestions,hasQuestions],
    ]) {
      const control = bar.querySelector('[data-action="' + action + '"]');
      control.hidden = !visible;
      control.disabled = !ready || selectionBusy || !enabled || control.hasAttribute('data-running');
    }
    content.querySelectorAll('[data-pick]').forEach(control => {
      control.checked = selected.has(control.dataset.pick);
      control.disabled = selectionBusy;
    });
  }
  function clearSelection() {
    selectionTicket++;
    selectionBusy = false;
    allSelected = false;
    selected.clear();
    paintSelected();
  }
  async function selectScopeQuestions(checked) {
    if (!checked) return clearSelection();
    const request = ++selectionTicket;
    selectionBusy = true;
    paintSelected();
    try {
      const rows = await store.listQuestionScope(examKey,deletedQuestions);
      if (!rendered() || request !== selectionTicket) return;
      selected.clear();
      for (const row of rows) selected.set(row.id,row);
      allSelected = rows.length > 0;
      scopeCount = rows.length;
    } catch (error) {
      if (rendered() && request === selectionTicket) show(error.message,true);
    } finally {
      if (request === selectionTicket) {
        selectionBusy = false;
        paintSelected();
      }
    }
  }
  async function refresh(message) {
    if (!rendered()) return;
    if (message) show(message);
    await Promise.all([dashboard(),exams(),questions(),countQuestions()]);
    if (content.querySelector('.research-breakdown[open]')) await paintBreakdowns();
  }
  async function choose(key = '', message, opening = false) {
    if (!rendered()) return;
    key ||= '';
    const request = ++chooseTicket;
    questionTicket++;
    if (key !== examKey) {
      examFilters.set(examKey,filter);
      filter = examFilters.get(key) || {};
      for (const input of content.querySelector('.research-filters').elements) {
        if (input.name) input.value = filter[input.name] || '';
      }
      deletedQuestions = false;
      clearSelection();
    } else if (opening && deletedQuestions) {
      deletedQuestions = false;
      clearSelection();
    }
    examKey = key;
    exam = null;
    examError = '';
    examCount = null;
    scopeCount = null;
    questionRows = [];
    content.querySelector('[data-questions]').replaceChildren();
    questionPage = pager();
    markExam();
    paintExam();
    paintSelected();
    if (opening) show('');
    if (key) {
      try {
        const next = await store.get('exam_sets',key);
        if (!rendered() || request !== chooseTicket) return;
        if (!next || next.deleted || next.deleted_at) throw Error('Bộ đề không còn trong kho đang hoạt động.');
        exam = next;
      } catch (error) {
        if (!rendered() || request !== chooseTicket) return;
        examError = error.message || 'Không mở được bộ đề.';
      }
      paintExam();
      paintSelected();
      if (examError) return;
    }
    if (opening) {
      if (key && content.clientWidth < 760) content.querySelector('[data-exam-details]').scrollIntoView({block:'start'});
      await Promise.all([questions(),countQuestions()]);
    } else await refresh(message);
  }
  async function update(message) {
    clearSelection();
    await choose(examKey,message);
  }
  function confirm(title, message, handler) {
    const modal = dialog(dialogs,title,'<p>' + esc(message) + '</p><form>' + saveButton('Xác nhận') + '</form>');
    submit(modal,async () => { await handler(); modal.close(); });
  }

  async function parentExam(row) {
    const parent = exam?.id === row.exam_id ? exam : await store.get('exam_sets',row.exam_id);
    if (!parent || parent.deleted_at || parent.deleted) throw Error('Hãy khôi phục bộ đề trước khi thao tác với câu hỏi.');
    return parent;
  }
  async function refreshTrash(message) {
    clearSelection();
    questionPage = pager();
    await refresh(message);
  }
  function confirmTrash(parent, rows, deleted, all = false) {
    if (!rows.length) throw Error(deleted ? 'Không có câu hỏi để xóa.' : 'Chọn câu hỏi cần khôi phục.');
    const total = amount.format(rows.length);
    const title = deleted ? 'Xóa câu hỏi' : 'Khôi phục câu hỏi';
    const scope = parent ? 'bộ đề “' + parent.title + '”' : all ? 'mọi bộ đề đang hoạt động' :
      amount.format(new Set(rows.map(row => row.exam_id)).size) + ' bộ đề được chọn';
    const message = deleted ? 'Chuyển ' + (all ? 'toàn bộ ' : '') + total + ' câu hỏi thuộc ' + scope + ' vào thùng rác?' :
      'Khôi phục ' + total + ' câu hỏi thuộc ' + scope + '?';
    const modal = dialog(dialogs,title,'<p>' + esc(message) + '</p>' +
      (all ? '<p>Phạm vi bao gồm mọi trang và cả những câu ngoài bộ lọc hiện tại.</p>' : '') +
      '<p data-trash-progress role="status"></p><form>' +
      (all && !parent ? '<label class="research-check"><input type="checkbox" required> Xác nhận xóa câu hỏi trong mọi bộ đề đang hoạt động</label>' : '') +
      '<button type="submit" class="btn ' + (deleted ? 'btn-danger' : 'btn-primary') + '">Xác nhận</button></form>');
    const operationId = crypto.randomUUID();
    const close = modal.querySelector('[data-action="close"]');
    const progress = modal.querySelector('[data-trash-progress]');
    modal.addEventListener('cancel',event => { if (close.disabled) event.preventDefault(); });
    submit(modal,async () => {
      let confirmed = 0;
      close.disabled = true;
      try {
        await store.changeQuestionScopeTrash(parent?.id,rows,deleted,{operationId,onProgress:(saved,count)=>{
          confirmed = saved;
          progress.textContent = 'Đã xử lý ' + amount.format(saved) + '/' + amount.format(count) + ' câu.';
        }});
        modal.close();
        await refreshTrash(deleted ? 'Đã chuyển ' + total + ' câu hỏi vào thùng rác.' : 'Đã khôi phục ' + total + ' câu hỏi.');
      } catch (error) {
        if (confirmed) await refreshTrash();
        throw error;
      } finally { close.disabled = false; }
    });
  }
  function purgeQuestions(rows) {
    if (!deletedQuestions || !rows.length) return;
    confirmBankPurge(dialogs,'question',rows,{
      description:'Xóa khỏi kho ' + amount.format(rows.length) + ' câu hỏi đã chọn trong thùng rác cùng lịch sử chỉnh sửa.',
      onChange:refreshTrash,
    });
  }
  async function purgeExam(row) {
    if (!row || !deletedExams) return;
    const [active,trash] = await Promise.all([store.countExamQuestions(row.id),store.countExamQuestions(row.id,true)]);
    if (!rendered() || !deletedExams) return;
    confirmBankPurge(dialogs,'exam',[row],{
      description:'Xóa bộ đề “' + row.title + '” cùng ' + amount.format(active+trash) +
        ' câu hỏi, các nhóm dữ kiện và lịch sử chỉnh sửa. Các tệp PDF và ảnh dùng chung được giữ trong kho tệp.',
      onChange:message=>{
        examPage = pager();
        return refreshTrash(message);
      },
    });
  }
  const refreshSolver = (examId,message) => {
    if (rendered() && (!examKey || examKey === examId)) {
      const resume = content.querySelector('[data-action="solve-resume"]');
      if (resume) resume.hidden = !hasBankSolverCheckpoint(examId);
      return refresh(message);
    }
  };
  function launchSolver(parent, rows, mode) {
    if (!rendered() || !parent) return;
    let questionIds;
    if (rows) {
      questionIds = rows.filter(row => row.exam_id === parent.id && (mode === 'solve' ? needsAnswer(row) : eligibleSource(row))).map(row => row.id);
      if (!questionIds.length) throw Error('Không có câu hỏi đủ điều kiện cho thao tác AI này.');
    }
    return openBankSolver(dialogs,{
      examId:parent.id,title:parent.title,questionIds,mode,
      getQuestion:key => store.get('questions',key),after:message => refreshSolver(parent.id,message),
    });
  }

  function collectionDialog(kind) {
    const groups = kind === 'groups';
    const activeExam = exam;
    const node = dialog(dialogs,groups?'Nhóm dữ kiện chung':'Phân loại chuyên đề',
      actions(button(groups?'Tạo nhóm':'Thêm chuyên đề','add')) + '<ul class="research-list"></ul>' + button('Tải thêm','more'));
    const list = node.querySelector('ul'), more = node.querySelector('[data-action="more"]');
    let cursor;
    async function load(reset = false) {
      more.disabled = true;
      if (reset) { cursor = null; list.replaceChildren(); }
      try {
        const result = groups ? {rows:await store.listGroups(activeExam.id)} : await store.listCategories(cursor);
        cursor = result.cursor;
        if (!node.isConnected) return;
        for (const row of result.rows) {
          const item = document.createElement('li');
          item.innerHTML = '<span>' + esc(groups ? row.title : Object.keys(taxonomy).map(key => row[key]).filter(Boolean).join(' › ')) +
            '</span>' + actions(button('Sửa','edit'),button('Lịch sử','version'));
          item.querySelector('[data-action="edit"]').onclick = () => open(row);
          item.querySelector('[data-action="version"]').onclick = () =>
            versionHistory(dialogs,store,groups?'question_groups':'categories',row);
          list.append(item);
        }
        if (!list.children.length) list.innerHTML = '<li>Chưa có dữ liệu.</li>';
        more.hidden = !cursor;
      } catch (error) { status(node.querySelector('.research-status'),error.message,true); }
      finally { more.disabled = false; }
    }
    const saved = async message => {
      status(node.querySelector('.research-status'),message);
      await load(true);
      await refresh();
    };
    const open = row => groups ? editGroup(dialogs,store,row,activeExam.id,saved) : editCategory(dialogs,store,row,saved);
    more.onclick = () => load();
    node.querySelector('[data-action="add"]').onclick = () => open(null);
    void load();
  }

  async function bulk() {
    const rows = [...selected.values()];
    if (!rows.length) throw Error('Chọn câu hỏi cần phân loại.');
    const first = await store.listCategories();
    if (!rendered()) return;
    const node = dialog(dialogs,'Phân loại ' + rows.length + ' câu','<form class="research-form">' +
      field('category','Chuyên đề có sẵn','',{wide:true, options:Object.fromEntries(first.rows.map(value =>
        [value.id,Object.keys(taxonomy).map(key => value[key]).filter(Boolean).join(' › ')]))}) +
      Object.entries(taxonomy).map(([key,label]) => field(key,label)).join('') +
      field('tags','Thêm nhãn (phân cách bằng dấu phẩy)','',{wide:true,max:1600}) +
      '<div class="research-wide">' + saveButton('Áp dụng phân loại') + '</div></form>');
    let preset;
    const input = node.querySelector('select');
    input.onchange = () => {
      preset = first.rows.find(value => value.id === input.value);
      if (preset) for (const key of Object.keys(taxonomy)) node.querySelector('[name="'+key+'"]').value = preset[key] || '';
    };
    submit(node,async data => {
      const fields = Object.fromEntries(Object.keys(taxonomy).filter(key => data[key] || preset).map(key => [key,data[key]]));
      const tags = data.tags.split(',').map(value => value.trim()).filter(Boolean);
      if (!Object.keys(fields).length && !tags.length) throw Error('Nhập ít nhất một chuyên đề hoặc nhãn.');
      await store.saveQuestions(rows.map(row => ({id:row.id,version:row.version,value:{...row,...fields,tags:[...new Set([...row.tags,...tags])]}})));
      node.close();
      await update('Đã phân loại ' + rows.length + ' câu.');
    });
  }

  const handlers = {
    'new-exam':() => editExam(dialogs,store,null,choose),
    'edit-exam':() => editExam(dialogs,store,exam,choose),
    'pick-exam':(_,key) => choose(key,undefined,true),
    'all-exams':() => choose('',undefined,true),
    'retry-open':() => choose(examKey,undefined,true),
    'retry-exams':exams,
    'retry-questions':questions,
    'retry-count':countQuestions,
    'exam-trash':() => { deletedExams = !deletedExams; examPage = pager(); return exams(); },
    'question-trash':() => {
      deletedQuestions = !deletedQuestions;
      scopeCount = null;
      clearSelection();
      questionPage = pager();
      return Promise.all([questions(),countQuestions()]);
    },
    'exam-prev':() => { turn(examPage,false); return exams(); },
    'exam-next':() => { turn(examPage,true); return exams(); },
    'question-prev':() => { turn(questionPage,false); return questions(); },
    'question-next':() => { turn(questionPage,true); return questions(); },
    'reset':() => { filter = {}; examPage = pager(); questionPage = pager(); workspace(); },
    'categories':() => collectionDialog('categories'),
    'groups':() => collectionDialog('groups'),
    'json':() => jsonImport(dialogs,store,exam,choose),
    'gpt-search':() => bankAiSearch(dialogs,source=>editExam(dialogs,store,null,choose,source)),
    'gpt-pdf':() => bankAiPdf(dialogs,store,exam,choose,refreshSolver),
    'scan-jobs':() => openBankScanJobs(dialogs,store,choose,refreshSolver),
    'pdf':() => pdfImport(dialogs,store,exam,update),
    'add-question':() => editQuestion(dialogs,store,exam,null,update),
    'view':row => viewQuestion(dialogs,store,row),
    'edit':async row => {
      const parent = await store.get('exam_sets',row.exam_id);
      if (!rendered()) return;
      if (!parent || parent.deleted_at) throw Error('Hãy khôi phục bộ đề trước khi chỉnh câu.');
      await editQuestion(dialogs,store,parent,row,update);
    },
    'history':row => versionHistory(dialogs,store,'questions',row),
    'exam-history':() => versionHistory(dialogs,store,'exam_sets',exam),
    'clear-picked':clearSelection,
    'delete':async row => {
      const parent = await parentExam(row);
      if (rendered()) confirmTrash(parent,[row],true);
    },
    'delete-picked':() => confirmTrash(exam,[...selected.values()],true),
    'delete-all':async () => {
      const parent = exam, ticket = chooseTicket, scope = selectionTicket;
      const rows = await store.listQuestionScope(examKey);
      if (rendered() && ticket === chooseTicket && scope === selectionTicket && !deletedQuestions) confirmTrash(parent,rows,true,true);
    },
    'restore-picked':() => confirmTrash(exam,[...selected.values()],false),
    'restore':async row => {
      await store.changeQuestionTrash(row.exam_id,[row],false);
      await refreshTrash('Đã khôi phục câu hỏi.');
    },
    'purge-question':row => { if (row) purgeQuestions([row]); },
    'purge-picked':() => purgeQuestions([...selected.values()]),
    'solve-one':async row => launchSolver(await parentExam(row),[row],'solve'),
    'solve-verify':async row => launchSolver(await parentExam(row),[row],'verify'),
    'solve-regenerate':async row => launchSolver(await parentExam(row),[row],'regenerate'),
    'solve-picked':() => launchSolver(exam,[...selected.values()],'solve'),
    'solve-all':async () => {
      const parent = exam;
      const rows = await store.listExamQuestions(parent.id);
      if (rendered() && exam?.id === parent.id && !deletedQuestions) return launchSolver(parent,rows,'solve');
    },
    'solve-resume':() => launchSolver(exam),
    'delete-exam':(_,key) => {
      const row = key ? examRows.find(item=>item.id===key) : exam;
      if (!row || row.deleted || row.deleted_at) return;
      confirm('Xóa bộ đề','Chuyển bộ đề “' + row.title + '” vào thùng rác? Các câu hỏi sẽ đi kèm bộ đề khi khôi phục.',async () => {
        await store.saveRecord('exam_sets',row,row,[],true);
        const message = 'Đã chuyển bộ đề vào thùng rác.';
        examPage = pager();
        if (examKey===row.id) await choose('',message);
        else await refreshTrash(message);
      });
    },
    'purge-exam':(_,key) => purgeExam(examRows.find(row=>row.id===key)),
    'restore-exam':async (_,key) => {
      const row = examRows.find(item => item.id === key);
      await store.saveRecord('exam_sets',row,row);
      deletedExams = false;
      examPage = pager();
      await choose(key,'Đã khôi phục bộ đề.');
    },
    'archive':async () => {
      await store.saveRecord('exam_sets',{...exam,archived:!exam.archived},exam);
      await choose(exam.id,exam.archived ? 'Đã bỏ lưu trữ.' : 'Đã lưu trữ bộ đề.');
    },
    'copy':async () => {
      const current = exam;
      let prepared = pendingCopies.get(current.id);
      if (!prepared) {
        show('Đang chuẩn bị bản sao…');
        const payload = await store.exportExam(current,false);
        payload.exam_sets = payload.exam_sets.map(row => ({...row,archived:false,title:(row.title.slice(0,145)+' (bản sao)')}));
        payload.questions = payload.questions.map(row => ({...row,research_status:''}));
        prepared = await store.prepareImport(payload,null,false);
        if (prepared.invalid.length) throw Error('Bản sao có dữ liệu không hợp lệ: ' + prepared.invalid[0].message);
        prepared.operationId = crypto.randomUUID();
        pendingCopies.set(current.id,prepared);
      }
      await store.commitImport(prepared,(saved,total) => show('Đã sao chép ' + saved + '/' + total + ' câu…'));
      pendingCopies.delete(current.id);
      await choose(prepared.exams[0].id,'Đã sao chép bộ đề.');
    },
    'export-exam':async () => {
      const payload = await store.exportExam(exam);
      if (valid()) saveJson(payload,'bo-de-'+exam.id);
    },
    'export':async () => {
      if (!selected.size) throw Error('Chọn ít nhất một câu hỏi để xuất.');
      const rows = await Promise.all([...selected.keys()].map(key => store.get('questions',key)));
      if (rows.some(row => !row || row.deleted_at)) throw Error('Một câu đã bị xóa. Hãy bỏ chọn và thử lại.');
      const payload = await store.exportRows(rows);
      if (valid()) saveJson(payload,'cau-hoi-nghien-cuu');
    },
    'bulk':bulk,
    'research-selected':()=>{if(!selected.size)throw Error('Chọn ít nhất một câu trong tập Research.'); return switchSection('tasks');},
  };
  content.onchange = event => {
    if (!rendered()) return;
    if (event.target.matches('[data-pick-all]')) return void selectScopeQuestions(event.target.checked);
    if (event.target.matches('[data-pick-page]')) {
      for (const row of questionRows) {
        if (event.target.checked) selected.set(row.id,row);
        else selected.delete(row.id);
      }
      if (!event.target.checked) allSelected = false;
      paintSelected();
      return;
    }
    if (!event.target.dataset.pick) return;
    const row = questionRows.find(row => row.id === event.target.dataset.pick);
    if (!row) return;
    if (event.target.checked) selected.set(row.id,row);
    else {
      selected.delete(row.id);
      allSelected = false;
    }
    paintSelected();
  };
  content.onclick = async event => {
    if (!rendered()) return;
    const control = event.target.closest('[data-action]');
    const handler = control && handlers[control.dataset.action];
    if (!handler || control.disabled) return;
    control.disabled = true;
    control.dataset.running = '';
    try { await handler(questionRows.find(row => row.id === control.dataset.id),control.dataset.id); }
    catch (error) { show(error.message || 'Không thể thực hiện thao tác.',true); }
    finally {
      delete control.dataset.running;
      control.disabled = false;
      if (rendered() && control.closest('[data-selection]')) paintSelected();
    }
  };

  async function switchSection(next, panel) {
    if (section === next) return;
    section = next;
    chooseTicket++;
    selectionTicket++;
    selectionBusy = false;
    const ticket = ++sectionTicket;
    const step = researchSteps.some(item=>item.id===next) ? next : 'research';
    const isCurrent = () => valid() && ticket===sectionTicket;
    root.querySelectorAll('[data-section]').forEach(control=>control.setAttribute('aria-current',control.dataset.section===step?'step':'false'));
    dialogs.querySelectorAll('dialog[open]').forEach(node=>node.close());
    show('');
    if(next==='bank') {workspace();return;}
    stopScanUploads?.();
    stopScanUploads = null;
    content.innerHTML='<p role="status">Đang tải phần nghiên cứu…</p>';
    try {
      if(next==='lab') {
        const {mountLab}=await import('./phase3/page.js?v=research-studio');
        if(isCurrent())mountLab(content,dialogs,{alive:isCurrent,go:switchSection,initialTab:panel});
      } else if(next==='validation') {
        const {mountValidation}=await import('./phase4/page.js?v=research-studio');
        if(isCurrent())mountValidation(content,dialogs,{alive:isCurrent,go:switchSection,initialTab:panel});
      } else {
        const {mountPhase2}=await import('./phase2/page.js?v=research-bank-management');
        if(isCurrent())mountPhase2(content,dialogs,next,{alive:isCurrent,preselected:[...selected.values()],go:switchSection});
      }
    } catch(error) {
      if(isCurrent())show(error.message,true);
    }
  }
  root.querySelector('.research-step-nav').onclick = event => {
    const control=event.target.closest('[data-section]');
    if(control)void switchSection(control.dataset.section);
  };
  workspace();
}
