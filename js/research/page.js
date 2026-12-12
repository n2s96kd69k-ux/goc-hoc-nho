import {hasBrokenPdfGlyph} from './pdf-content.mjs?v=research-pdf-engine';
import {requireAdmin} from '../cloud.js';
import {currentRoute, navigate} from '../router.js';
import {escapeHtml as esc} from '../utils.js';
import {duplicates, filters, levels, splits, taxonomy, verification} from './model.mjs?v=research-pdf-engine';
import {researchStore} from './store.js?v=research-pdf-engine';
import {editExam, editGroup, editCategory, editQuestion, viewQuestion, versionHistory, showAssets} from './editors.js?v=research-pdf-engine';
import {jsonImport, pdfImport} from './import-ui.js?v=research-pdf-engine';
import {bankAiPdf,bankAiSearch} from './bank-ai.js?v=research-pdf-engine';
import {button, dialog, field, saveButton, saveJson, status, submit, values} from './ui.js?v=research-pdf-engine';
import {researchIcon,researchMetrics} from './layouts.js';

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
const actions = (...children) => '<div class="research-actions">' + children.join('') + '</div>';
const attribute = key => ' data-id="' + esc(key) + '"';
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
export function disposeResearch() {
  generation++;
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
  let examTicket = 0, questionTicket = 0, statsTicket = 0, chooseTicket = 0;
  const selected = new Map();
  const pendingCopies = new Map();
  const valid = () => alive() && root.isConnected && root.contains(content);
  const rendered = () => valid() && section === 'bank';
  const show = (message, error) => { if (valid()) status(notice,message,error); };

  function workspace() {
    content.innerHTML = '<div class="research-bank-head"><h2>Kho đề thi</h2>' +
      actions(button('Tạo bộ đề','new-exam','','primary'),
        button('Tìm đề bằng GPT','gpt-search'),button('Quét PDF / Word bằng GPT','gpt-pdf')) + '</div>' +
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
      '</header><div data-exam-details></div>' +
      '<form class="research-filters"><div class="research-search-row">' +
        field('search','Tìm theo từ khóa',filter.search,{type:'search',max:160}) +
        saveButton('Tìm và lọc') + button('Xóa bộ lọc','reset') + '</div>' +
      '<details><summary>Bộ lọc</summary><div class="research-form">' +
      Object.entries(filters).map(([key,label]) => field(key,label,filter[key],{options:filterOptions[key]})).join('') +
      '</div></details></form>' +
      '<div class="research-selection" data-selection hidden><p data-picked role="status" aria-atomic="true"></p>' +
        actions(button('Nghiên cứu các câu đã chọn','research-selected'),button('Xuất câu đã chọn','export'),
          button('Phân loại câu đã chọn','bulk')) + '</div>' +
      '<div data-questions aria-live="polite"></div></section></div>';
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
    void refresh();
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
        '<li' + (row.id===exam?.id ? ' class="research-exam-current"' : '') + '><div><strong>' + esc(row.title) + '</strong><small>' +
        esc([row.exam_type,row.exam_year,row.source_name,row.archived && 'Đã lưu trữ'].filter(Boolean).join(' · ')) +
        '</small></div>' + (deletedExams ? button('Khôi phục bộ đề','restore-exam',attribute(row.id))
          : button('Mở bộ đề','pick-exam',attribute(row.id) + (row.id===exam?.id ? ' aria-current="true"' : ''))) + '</li>').join('') + '</ul>'
        : '<p class="research-empty">' + (deletedExams ? 'Thùng rác bộ đề đang trống.' : 'Chưa có bộ đề.') + '</p>') +
        pagination('exam',tab.index,tab.next);
      content.querySelector('[data-action="exam-trash"]').setAttribute('aria-pressed',String(deletedExams));
    } catch (error) { if (rendered() && request === examTicket) status(target,error.message,true); }
  }
  function paintExam() {
    const node = content.querySelector('[data-exam-details]');
    if (!node) return;
    node.innerHTML = exam ? '<div class="research-exam"><div class="research-exam-heading"><h3>' + esc(exam.title) + '</h3>' +
      button('Xem mọi bộ đề','all-exams','','quiet') + '</div>' +
      (exam.notes ? '<p class="research-text">' + esc(exam.notes) + '</p>' : '') +
      '<div data-original class="research-attachments"></div>' +
      actions(button('Thêm câu hỏi','add-question','','primary'),button('Nhập PDF','pdf'),button('Nhóm dữ kiện','groups')) +
      '<details class="research-exam-options"><summary>Quản lý bộ đề</summary>' +
      actions(button('Sửa bộ đề','edit-exam'),button('Sao chép bộ đề','copy'),button('Xuất bộ đề','export-exam'),
        button(exam.archived?'Bỏ lưu trữ':'Lưu trữ','archive'),button('Lịch sử bộ đề','exam-history'),
        button('Xóa bộ đề','delete-exam','','danger')) + '</details></div>'
      : '';
    if (exam?.attachments.length) showAssets(store,node.querySelector('[data-original]'),exam.attachments);
  }

  async function questions() {
    const target = content.querySelector('[data-questions]');
    const tab = questionPage, request = ++questionTicket;
    target.textContent = 'Đang tải câu hỏi…';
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
        const meta = [row.subject,row.subtopic,verification[row.verification_status],duplicates[row.duplicate_status],splits[row.research_status]].filter(Boolean);
        return '<li><div class="research-question-main">' + (deletedQuestions ? '<strong>' + title + '</strong>' :
          '<label class="research-check"><input type="checkbox" data-pick="' + esc(row.id) + '"' +
          (selected.has(row.id) ? ' checked' : '') + '><strong>' + title + '</strong></label>') +
          (meta.length ? '<div class="research-tags">' + meta.map(label=>'<small>'+esc(label)+'</small>').join('') + '</div>' : '') +
          '</div>' + actions(button('Xem câu','view',attribute(row.id)),button('Lịch sử','history',attribute(row.id),'quiet'),
          ...(deletedQuestions ? [button('Khôi phục','restore',attribute(row.id))] : [
            button('Sửa','edit',attribute(row.id),'quiet'),button('Xóa','delete',attribute(row.id),'danger'),
          ])) + '</li>';
      }).join('') + '</ul>' :
        '<p class="research-empty">' + (tab.next ? 'Không có kết quả khớp trên trang này. Xem trang sau để tiếp tục.' :
          deletedQuestions ? 'Thùng rác câu hỏi đang trống.' : 'Không có câu hỏi phù hợp.') + '</p>') +
        pagination('question',tab.index,tab.next);
      content.querySelector('[data-action="question-trash"]').setAttribute('aria-pressed',String(deletedQuestions));
    } catch (error) { if (rendered() && request === questionTicket) status(target,error.message,true); }
  }
  function paintSelected() {
    const bar = content.querySelector('[data-selection]');
    if (!bar) return;
    bar.hidden = selected.size === 0;
    bar.querySelector('[data-picked]').textContent = 'Đã chọn ' + selected.size + ' câu.';
  }
  async function refresh(message) {
    if (!rendered()) return;
    if (message) show(message);
    await Promise.all([dashboard(),exams(),questions()]);
    if (content.querySelector('.research-breakdown[open]')) await paintBreakdowns();
  }
  async function choose(key, message) {
    const ticket = ++chooseTicket;
    const next = key ? await store.get('exam_sets',key) : null;
    if (!rendered() || ticket !== chooseTicket) return;
    exam = next?.deleted_at ? null : next;
    questionPage = pager();
    paintExam();
    await refresh(message);
  }
  async function update(message) {
    selected.clear();
    paintSelected();
    await choose(exam?.id,message);
  }
  function confirm(title, message, handler) {
    const modal = dialog(dialogs,title,'<p>' + esc(message) + '</p><form>' + saveButton('Xác nhận') + '</form>');
    submit(modal,async () => { await handler(); modal.close(); });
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
    'pick-exam':(_,key) => choose(key),
    'all-exams':() => choose(null),
    'exam-trash':() => { deletedExams = !deletedExams; examPage = pager(); return exams(); },
    'question-trash':() => { deletedQuestions = !deletedQuestions; questionPage = pager(); return questions(); },
    'exam-prev':() => { turn(examPage,false); return exams(); },
    'exam-next':() => { turn(examPage,true); return exams(); },
    'question-prev':() => { turn(questionPage,false); return questions(); },
    'question-next':() => { turn(questionPage,true); return questions(); },
    'reset':() => { filter = {}; examPage = pager(); questionPage = pager(); workspace(); },
    'categories':() => collectionDialog('categories'),
    'groups':() => collectionDialog('groups'),
    'json':() => jsonImport(dialogs,store,exam,choose),
    'gpt-search':() => bankAiSearch(dialogs,source=>editExam(dialogs,store,null,choose,source)),
    'gpt-pdf':() => bankAiPdf(dialogs,store,exam,choose),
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
    'delete':row => confirm('Xóa câu hỏi','Bạn có thể khôi phục câu hỏi từ thùng rác.',async () => {
      await store.saveQuestions([{id:row.id,version:row.version,value:row,deleted:true}]);
      await update('Đã chuyển câu hỏi vào thùng rác.');
    }),
    'restore':async row => {
      await store.saveQuestions([{id:row.id,version:row.version,value:row}]);
      await update('Đã khôi phục câu hỏi.');
    },
    'delete-exam':() => confirm('Xóa bộ đề','Bộ đề sẽ chuyển vào thùng rác. Các câu hỏi liên quan vẫn được lưu trong kho.',async () => {
      await store.saveRecord('exam_sets',exam,exam,[],true);
      await choose(null,'Đã chuyển bộ đề vào thùng rác.');
    }),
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
    if (!event.target.dataset.pick) return;
    const row = questionRows.find(row => row.id === event.target.dataset.pick);
    if (event.target.checked) selected.set(row.id,row);
    else selected.delete(row.id);
    paintSelected();
  };
  content.onclick = async event => {
    const control = event.target.closest('[data-action]');
    const handler = control && handlers[control.dataset.action];
    if (!handler || control.disabled) return;
    control.disabled = true;
    try { await handler(questionRows.find(row => row.id === control.dataset.id),control.dataset.id); }
    catch (error) { show(error.message || 'Không thể thực hiện thao tác.',true); }
    finally { control.disabled = false; }
  };

  async function switchSection(next, panel) {
    if (section === next) return;
    section = next;
    const ticket = ++sectionTicket;
    const step = researchSteps.some(item=>item.id===next) ? next : 'research';
    const isCurrent = () => valid() && ticket===sectionTicket;
    root.querySelectorAll('[data-section]').forEach(control=>control.setAttribute('aria-current',control.dataset.section===step?'step':'false'));
    dialogs.querySelectorAll('dialog[open]').forEach(node=>node.close());
    show('');
    if(next==='bank') {workspace();return;}
    content.innerHTML='<p role="status">Đang tải phần nghiên cứu…</p>';
    try {
      if(next==='lab') {
        const {mountLab}=await import('./phase3/page.js?v=research-studio');
        if(isCurrent())mountLab(content,dialogs,{alive:isCurrent,go:switchSection,initialTab:panel});
      } else if(next==='validation') {
        const {mountValidation}=await import('./phase4/page.js?v=research-studio');
        if(isCurrent())mountValidation(content,dialogs,{alive:isCurrent,go:switchSection,initialTab:panel});
      } else {
        const {mountPhase2}=await import('./phase2/page.js?v=research-pdf-engine');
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
