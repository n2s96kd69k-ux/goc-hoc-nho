import {escapeHtml as esc} from '../../utils.js';
import {formatNumber, formatPercent, researchIcon, researchMetrics, researchSectionPicker} from '../layouts.js?v=research-studio';
import {block, button, dialog, field, renderMath, saveButton, saveJson, status, submit, tableBlock} from '../ui.js';
import {researchStore} from '../store.js';
import {assetBlob} from '../store-core.mjs';
import {experimentStore} from '../phase3/store.js?v=runtime';
import {cleanAssessment, evidenceTypes, gateLabels, systemEvidenceTypes, weightsDefault} from './model.mjs';
import {validationRequest as api} from './client.js?v=phase4';

const tabs = {
  summary:'Tổng quan', queue:'Hàng đợi xét duyệt', records:'Hồ sơ', evidence:'Kho bằng chứng',
  independent:'Phản biện độc lập', holdout:'Đánh giá holdout', compare:'So sánh phương pháp',
  registry:'Kho kiến thức chuẩn', revocation:'Quản lý thu hồi', audit:'Nhật ký phê duyệt',
};
const counts = {pending:'Chờ kiểm định', approved:'Đã phê duyệt', revision:'Cần nghiên cứu lại', rejected:'Bị từ chối'};
const states = {
  PENDING_VALIDATION:'Chờ kiểm định', VALIDATING:'Đang kiểm định', NEEDS_EVIDENCE:'Thiếu bằng chứng',
  NEEDS_REVISION:'Cần nghiên cứu lại', NEEDS_RETEST:'Cần thực nghiệm lại', READY_FOR_APPROVAL:'Đủ điều kiện xét duyệt',
  APPROVED:'Đã phê duyệt', REJECTED:'Bị từ chối', SUSPENDED:'Tạm đình chỉ', REVOKED:'Đã thu hồi',
  SUPERSEDED:'Đã có phiên bản thay thế', ARCHIVED:'Đã lưu trữ',
};
const decisionLabels = {
  VALIDATING:'Bắt đầu kiểm định', NEEDS_EVIDENCE:'Yêu cầu bổ sung bằng chứng', NEEDS_REVISION:'Chuyển về Bước 2',
  NEEDS_RETEST:'Chuyển về Bước 3', READY_FOR_APPROVAL:'Chuyển sang xét duyệt', APPROVED:'Phê duyệt',
  REJECTED:'Từ chối', SUSPENDED:'Tạm đình chỉ', REVOKED:'Thu hồi', ARCHIVED:'Lưu trữ',
};
const weightsLabels = {
  accuracy:'Tính chính xác', scope:'Phạm vi áp dụng', evidence:'Bằng chứng kiểm chứng',
  efficiency:'Tốc độ giải bài', pedagogy:'Mức độ dễ hiểu', vact:'Phù hợp V-ACT',
};
const evidenceLabels = {
  AI_PROPOSED:'AI đề xuất', SOURCE_REFERENCED:'Có tài liệu tham chiếu', HUMAN_REVIEWED:'Con người đã kiểm định',
  NUMERICALLY_TESTED:'Đã thực nghiệm số', EXHAUSTIVELY_TESTED:'Đã kiểm tra toàn miền hữu hạn',
  SYMBOLICALLY_CHECKED:'Đã kiểm tra ký hiệu', MATHEMATICALLY_PROVEN:'Có chứng minh toán học',
  HOLDOUT_EVALUATED:'Đã đánh giá trên tập độc lập',
};
const scopeLabels = {
  applicabilityConditions:'Điều kiện áp dụng', excludedConditions:'Điều kiện không áp dụng',
  prerequisites:'Kiến thức tiên quyết', specialCases:'Trường hợp đặc biệt', recognition:'Dấu hiệu nhận diện dạng bài',
  misclassificationSignals:'Dấu hiệu dễ nhận nhầm dạng bài', alternatives:'Phương pháp thay thế',
  outsideExample:'Phản ví dụ ngoài phạm vi', knownLimitations:'Giới hạn đã xác định',
};
const mathematicsLabels = {
  formula:'Công thức', mathematicalJustification:'Căn cứ và chứng minh toán học',
};
const mathChecks = {
  formula:'Công thức đúng', reasoning:'Lập luận và phép biến đổi hợp lệ', domain:'Đủ điều kiện xác định',
  completeness:'Đủ nghiệm', extraneous:'Đã loại nghiệm ngoại lai', generalization:'Khái quát đúng phạm vi',
  counterexamples:'Đã giải quyết phản ví dụ hợp lệ',
};
const pedagogyLabels = {
  foundation:'Học từ nền tảng', standard:'Giải bài tiêu chuẩn', quick:'Cách giải nhanh (nếu có)', assessment:'Nhận xét sư phạm',
};
const lessonLabels = {explanation:'Giải thích bản chất', examples:'Ví dụ từ cơ bản', commonMistakes:'Lỗi thường gặp'};
const efficiencyNumbers = {
  steps:'Số bước giải', calculations:'Số phép tính', transformations:'Số lần biến đổi',
  calculatorOperations:'Số thao tác máy tính', estimatedSeconds:'Thời gian ước tính (giây)',
  measuredSeconds:'Thời gian đo trên người học (giây)', participants:'Số người học đã đo',
};
const efficiencyText = {
  memory:'Độ phức tạp ghi nhớ', recognition:'Độ dễ nhận diện dạng bài', risk:'Nguy cơ nhầm lẫn',
  prerequisites:'Kiến thức cần có để giải nhanh', calculatorModel:'Dòng máy tính cầm tay',
  examRuleSource:'Nguồn quy chế thi đã xác minh', notes:'Thao tác máy tính và cách đo thời gian',
};
const independentSources = {CLAUDE_MANUAL:'Claude · phản biện bên ngoài', HUMAN:'Người phản biện'};
const verdicts = {PASS:'Đạt', ISSUES:'Còn vấn đề'};
const holdoutChecks = {
  recognized:'Nhận diện đúng dạng bài', applicable:'Câu này thuộc phạm vi áp dụng',
  variantHandled:'Xử lý được biến thể', noFalseMatch:'Tránh áp dụng sai với dạng bài tương tự',
};
const reportCounts = {
  evaluated:'Ca đã đánh giá', valid:'Mẫu hợp lệ', unique:'Mẫu duy nhất', matches:'Kết quả đúng', mismatches:'Kết quả sai',
};
const auditLabels = {
  CREATE:'Tạo hồ sơ', SAVE:'Lưu đánh giá', DECISION:'Quyết định', APPROVED:'Phê duyệt', SUSPENDED:'Tạm đình chỉ',
  REVOKED:'Thu hồi', SUPERSEDED:'Thay thế phiên bản', HOLDOUT:'Ghi nhận đánh giá holdout', REVEAL:'Tiết lộ câu holdout',
  SCORE_WEIGHTS:'Cập nhật trọng số', DEPENDENCY:'Kiểm định lại do phụ thuộc', HOLDOUT_REVEAL:'Tiết lộ câu holdout',
  ATTACH_EXPERIMENT:'Tiếp nhận báo cáo thực nghiệm lại', EXPORT_REVIEW_PACKET:'Xuất hồ sơ phản biện',
};
const activeStates = ['PENDING_VALIDATION','VALIDATING','NEEDS_EVIDENCE','NEEDS_REVISION','NEEDS_RETEST','READY_FOR_APPROVAL'];
const actions = (...items) => items.some(Boolean) ? '<div class="research-actions">' + items.join('') + '</div>' : '';
const form = content => '<form class="research-form">' + content + '</form>';
const full = content => '<div class="research-wide">' + content + '</div>';
const fieldset = (title, content) => '<fieldset class="research-wide"><legend>' + esc(title) + '</legend>' + content + '</fieldset>';
const datum = (key, value) => 'data-' + key + '="' + esc(value) + '"';
const blank = text => '<p class="research-muted">' + esc(text) + '</p>';
const check = (key, label, checked) => '<label class="research-check"><input type="checkbox" name="' + esc(key) + '"' +
  (checked ? ' checked' : '') + '>' + esc(label) + '</label>';
const num = (key, label, value, {min = 0, max, required = false} = {}) => '<label><span>' + esc(label) + '</span>' +
  '<input type="number" inputmode="numeric" step="1" name="' + esc(key) + '" min="' + min + '"' +
  (max == null ? '' : ' max="' + max + '"') + (required ? ' required' : '') + ' value="' + esc(value ?? '') + '"></label>';
const textarea = (key, label, value = '', max = 2000, required = false) =>
  field(key, label, value, {type:'textarea', wide:true, max, required});
const textInputs = (labels, values, prefix = '') => Object.entries(labels).map(([key,label]) =>
  textarea(prefix + key, label, values?.[key])).join('');
const readText = (data, labels, prefix = '') =>
  Object.fromEntries(Object.keys(labels).map(key => [key, (data[prefix + key] || '').trim()]));
const textBlocks = (labels, values) => Object.entries(labels).map(([key,label]) => block(label, valueText(values?.[key]))).join('');
const lines = value => String(value || '').split(/\r?\n/).map(item => item.trim()).filter(Boolean);
const isNumber = Number.isFinite;
const scoreText = quality => quality?.complete && isNumber(quality.total) ? formatNumber(quality.total) + ' / 100' : 'Chưa đủ điểm';
const matchesText = (row, search) => [row.title,row.methodId,row.id,row.problemTypeId,row.problemTypeLabel].some(value =>
  String(value || '').toLocaleLowerCase('vi').includes(search));
const safeJson = value => '<pre class="research-text validation-json">' + esc(JSON.stringify(value, null, 2)) + '</pre>';
const details = (title, content, open = false) => '<details class="validation-disclosure"' + (open ? ' open' : '') +
  '><summary>' + esc(title) + '</summary><div>' + content + '</div></details>';

function valueText(value) {
  if (Array.isArray(value)) return value.map(valueText).filter(Boolean).join('\n');
  if (typeof value === 'number' || typeof value === 'string') return String(value);
  return '';
}
function dateLabel(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : new Intl.DateTimeFormat('vi-VN', {dateStyle:'short',timeStyle:'short'}).format(date);
}
function pill(label, tone = 'neutral') {
  return '<span class="validation-pill is-' + tone + '">' + esc(label) + '</span>';
}
function statePill(value) {
  const tone = value === 'APPROVED' || value === 'READY_FOR_APPROVAL' ? 'good' :
    ['REVOKED','REJECTED'].includes(value) ? 'bad' : ['NEEDS_REVISION','NEEDS_EVIDENCE','NEEDS_RETEST','SUSPENDED'].includes(value) ? 'attention' : 'neutral';
  return pill(states[value] || 'Chưa có hồ sơ', tone);
}
function validationDialog(root, title, content, close) {
  const node = dialog(root, title, content, close);
  node.classList.add('research-validation-dialog');
  return node;
}
function integrityReady(gates) {
  return Object.keys(gateLabels).every(key => gates?.[key]?.passed === true);
}
function gatePanel(gates) {
  return '<ul class="validation-gates">' + Object.entries(gateLabels).map(([key, label]) => {
    const gate = gates?.[key];
    return '<li><div><strong>' + esc(label) + '</strong>' +
      pill(!gate ? 'Chưa kiểm tra' : gate.passed ? 'Đạt' : 'Chưa đạt', !gate ? 'neutral' : gate.passed ? 'good' : 'bad') + '</div>' +
      (gate?.issues?.length ? '<ul>' + gate.issues.map(issue => '<li>' + esc(issue) + '</li>').join('') + '</ul>' : '') + '</li>';
  }).join('') + '</ul>';
}
function scorePanel(quality, state, fallbackWeights) {
  const weights = quality?.weights || fallbackWeights || weightsDefault;
  return '<div class="validation-scores">' + Object.entries(weightsLabels).map(([key,label]) => {
    const score = quality?.scores?.[key];
    const max = weights[key];
    const rated = isNumber(score);
    return '<div class="validation-score"><div><strong>' + esc(label) + ' <span>(' + max + ')</span></strong><span>' +
      (rated ? formatNumber(score) + ' / ' + max : 'Chưa đánh giá') + '</span></div>' +
      '<progress aria-label="' + esc(label) + '" aria-valuetext="' + (rated ? score + ' trên ' + max : 'Chưa đánh giá') +
      '" value="' + (rated ? score : 0) + '" max="' + (max || 1) + '"></progress></div>';
  }).join('') + '</div><div class="validation-result"><div><small>Tổng điểm chất lượng</small><strong>' + esc(scoreText(quality)) +
    (quality?.complete && quality.rank ? '<span> · Hạng ' + esc(quality.rank) + '</span>' : '') + '</strong></div>' + statePill(state) + '</div>';
}
function assessmentEvidence(rows = []) {
  if (!rows.length) return blank('Hồ sơ chưa có bằng chứng được ghi nhận.');
  return '<ul class="validation-evidence">' + rows.map(row => '<li><strong>' + esc(row.title) + '</strong>' +
    pill(evidenceLabels[row.type] || row.type) + block('Phạm vi', row.scope) + block('Tài liệu hoặc checksum', row.reference) +
    block('Ghi chú', row.notes) + '</li>').join('') + '</ul>';
}
function independentReview(review) {
  return review ? block('Nguồn phản biện', independentSources[review.source] || review.source) +
    block('Người nộp hoặc người phản biện', review.reviewer) + block('Kết luận', verdicts[review.verdict] || review.verdict) +
    block('Phát hiện', review.findings) + block('Bằng chứng còn thiếu', review.missingEvidence) : blank('Chưa có kết quả phản biện độc lập.');
}
export function mountValidation(root, dialogs, {alive, go, initialTab = 'summary'}) {
  const aliases = {overview:'summary', reviews:'queue', approvals:'queue', knowledge:'registry', logs:'audit'};
  const focusedJob = typeof initialTab === 'object' ? initialTab?.jobId : null;
  let active = focusedJob ? 'queue' : aliases[initialTab] || initialTab;
  if (!Object.hasOwn(tabs,active)) active = 'summary';
  let overview, load = 0, recordFilter = '', recordSearch = '', compareType = '', registrySearch = '', featuredId = '';
  root.innerHTML = '<section class="research-panel research-validation" aria-label="Kiểm định V-ACT">' +
    '<header class="research-panel-heading"><h2><span class="research-panel-icon">' + researchIcon('shield') + '</span>Trung tâm kiểm định V-ACT</h2></header>' +
    '<nav class="research-nav validation-nav" aria-label="Các mục kiểm định">' +
    Object.entries(tabs).map(([key,label]) => button(label, 'validation-tab', datum('key', key))).join('') +
    '</nav>' + researchSectionPicker(tabs,'Mục kiểm định','data-validation-picker') +
    '<div data-validation-summary></div><div data-validation-body></div><p class="research-status" data-validation-status role="status"></p></section>';
  const summary = root.querySelector('[data-validation-summary]');
  const body = root.querySelector('[data-validation-body]');
  const notice = root.querySelector('[data-validation-status]');
  const current = () => alive() && root.contains(body);
  const notify = (message, error = false) => { if (current()) status(notice,message,error); };
  const getWeights = () => overview?.scores?.weights || weightsDefault;
  const records = () => overview?.records || [];
  const queue = () => overview?.queue || [];
  const registry = () => overview?.registry || [];
  const find = id => records().find(record => record.id === id);
  const findJob = (id, row) => records().find(record => record.jobId === id || record.experimentRunIds?.includes(id) ||
    row && record.methodId === row.methodId && record.methodVersion === row.methodVersion);

  function bind(node, handlers, output = notice) {
    node.addEventListener('click', async event => {
      const trigger = event.target.closest('button[data-action]');
      if (!trigger || !Object.hasOwn(handlers,trigger.dataset.action) || trigger.disabled || !current()) return;
      const handler = handlers[trigger.dataset.action];
      trigger.disabled = true;
      try { await handler(trigger); }
      catch (error) { if (output.isConnected && current()) status(output,error.message,true); }
      finally { trigger.disabled = false; }
    });
  }

  async function refresh(message, page=overview?.pagination?.page || 1) {
    const ticket = ++load;
    notify(message || 'Đang tải dữ liệu kiểm định…');
    try {
      const next = await api('overview',{page,...(focusedJob ? {jobId:focusedJob} : {})});
      if (!current() || ticket !== load) return;
      overview = next;
      paint();
      notify(message || '');
    } catch (error) {
      if (current() && ticket === load) { paint(); notify(error.message,true); }
    }
  }

  function rows(items, action = 'open-record', empty = 'Chưa có hồ sơ phù hợp.') {
    return items.length ? '<ul class="research-list validation-rows">' + items.map(row => '<li><div><strong>' +
      esc(row.title || row.methodId || row.id) + '</strong><small>' + esc([
        row.methodVersion && 'Phiên bản ' + row.methodVersion, row.problemTypeLabel || row.problemTypeId,
        row.quality?.complete && scoreText(row.quality),
        action === 'evidence-record' && row.evidenceCount > 0 && row.evidenceCount + ' nguồn bằng chứng',
      ].filter(Boolean).join(' · ')) + '</small></div>' + actions(statePill(row.status),
        button('Mở hồ sơ',action,datum('id',row.validationId || row.id))) + '</li>').join('') + '</ul>' : blank(empty);
  }

  function paint() {
    root.querySelector('[data-validation-picker]').value=active;
    root.querySelectorAll('[data-action="validation-tab"]').forEach(item =>
      item.setAttribute('aria-current',item.dataset.key === active ? 'page' : 'false'));
    const featured = find(featuredId) || records()[0];
    summary.innerHTML = active === 'summary'
      ? researchMetrics(Object.entries(counts).map(([key,label]) => [label,formatNumber(overview?.counts?.[key])]), 'data-validation-counts') +
        '<section class="validation-summary"><div class="validation-section-bar"><h3>Hồ sơ kiểm định phương pháp</h3>' +
        (featured ? '<label class="validation-select"><span class="validation-sr-only">Chọn hồ sơ kiểm định</span><select data-featured>' +
          records().map(row => '<option value="' + esc(row.id) + '"' + (row.id === featured.id ? ' selected' : '') + '>' +
            esc((row.title || row.methodId) + ' · v' + row.methodVersion) + '</option>').join('') + '</select></label>' : '') + '</div>' +
        scorePanel(featured?.quality, featured?.status, getWeights()) +
        (featured ? actions(button('Mở hồ sơ','open-record',datum('id',featured.id))) :
          overview ? blank('Chưa có hồ sơ kiểm định phương pháp.') : '') + '</section>' : '';
    if (!overview) {
      body.innerHTML = actions(button('Tải lại dữ liệu','refresh'));
      return;
    }
    const render = {
      summary:() => actions(button('Tạo hồ sơ thủ công','create-manual'), button('Cấu hình trọng số','weights'),button('Tải lại','refresh')),
      queue:paintQueue,
      records:paintRecords,
      evidence:paintEvidence,
      independent:paintIndependent,
      holdout:paintHoldout,
      compare:paintCompare,
      registry:paintRegistry,
      revocation:paintRevocation,
      audit:paintAudit,
    };
    const pagination = overview.pagination;
    body.innerHTML = render[active]() + (pagination && (pagination.page>1 || pagination.more)
      ? actions(button('Trang trước','prev-page',pagination.page>1?'':'disabled'),
        '<span>Trang '+formatNumber(pagination.page)+'</span>',button('Trang sau','next-page',pagination.more?'':'disabled')) : '');
    if (active === 'records' || active === 'registry') paintFilteredRows();
  }

  function paintQueue() {
    const matching = focusedJob && findJob(focusedJob, queue().find(row => (row.jobId || row.id) === focusedJob));
    const queueRows = [...queue()].sort((a,b) => Number((b.jobId || b.id) === focusedJob) - Number((a.jobId || a.id) === focusedJob));
    const pending = records().filter(row => activeStates.includes(row.status));
    return '<div class="validation-section-bar"><h3>Phương pháp chờ xét duyệt</h3>' +
      actions(button('Tạo hồ sơ thủ công','create-manual'),button('Tải lại','refresh')) + '</div>' +
      (overview.tutorReviews?.length ? '<h4>Yêu cầu kiểm định lại từ AI Tutor</h4><ul class="research-list">'+
        overview.tutorReviews.map(item=>'<li><div><strong>'+esc(item.knowledgeId)+'</strong><p>'+esc(item.note)+'</p></div>'+
          actions(button('Mở hồ sơ','open-record',datum('id',item.knowledgeId)),
            button('Ghi nhận đã xem','close-tutor-review',datum('id',item.id)))+'</li>').join('')+'</ul>':'')+
      (matching ? '<div class="research-shared">' + rows([matching]) + '</div>' : '') +
      '<h4>Đề nghị từ Phòng thực nghiệm</h4>' + (queueRows.length ? '<ul class="research-list validation-rows">' + queueRows.map(row => {
        const job = row.jobId || row.id;
        return '<li' + (job === focusedJob ? ' class="validation-focus"' : '') + '><div><strong>' +
          esc(row.title || row.methodId) + '</strong><small>' + esc('Phiên bản ' + row.methodVersion + ' · ' + job) + '</small></div>' +
          button('Tiếp nhận hồ sơ','intake',datum('id',job)) + '</li>';
      }).join('') + '</ul>' : blank('Chưa có đề nghị từ Bước 3.')) +
      actions(button('Mở lịch sử Bước 3','lab')) + '<h4>Hồ sơ đang xử lý</h4>' + rows(pending,'open-record','Chưa có hồ sơ đang xử lý.');
  }

  function paintRecords() {
    return '<div class="validation-section-bar"><h3>Hồ sơ kiểm định</h3>' + actions(button('Tạo hồ sơ thủ công','create-manual'),
      button('Tải lại','refresh')) + '</div><div class="validation-filters">' + field('recordSearch','Tìm theo tên hoặc mã',recordSearch,{type:'search'}) +
      field('recordFilter','Trạng thái',recordFilter,{options:states}) + '</div><div data-validation-rows></div>';
  }

  function paintEvidence() {
    return '<h3>Kho bằng chứng</h3>' + rows([...records()].sort((a,b) => Number(b.evidenceCount > 0) - Number(a.evidenceCount > 0)),
      'evidence-record','Chưa có hồ sơ để quản lý bằng chứng.');
  }

  function paintIndependent() {
    return '<h3>Trung tâm phản biện độc lập</h3>' +
      '<p>Xuất hồ sơ để phản biện bằng Claude bên ngoài hoặc chuyển cho người phản biện. Sau đó nhập kết quả JSON vào đúng hồ sơ.</p>' +
      rows(records(),'independent-record');
  }

  function paintHoldout() {
    return '<h3>Đánh giá holdout</h3><p>Chọn hồ sơ để lấy câu hỏi độc lập, ghi nhận lời giải và lưu kết quả đối chiếu.</p>' +
      rows(records(),'holdout-record');
  }

  function paintRegistry() {
    return '<div class="validation-section-bar"><h3>Kho kiến thức chuẩn</h3>' +
      (registry().some(row => effectiveState(row) === 'APPROVED') ? button('Xuất kiến thức đang hiệu lực','export') : '') + '</div>' +
      '<div class="validation-filters">' + field('registrySearch','Tìm kiến thức theo tên hoặc mã',registrySearch,{type:'search'}) +
      '</div><div data-validation-rows></div>';
  }

  function paintFilteredRows() {
    const target = body.querySelector('[data-validation-rows]');
    if (active === 'records') {
      const query = recordSearch.trim().toLocaleLowerCase('vi');
      target.innerHTML = rows(records().filter(row => (!recordFilter || row.status === recordFilter) && matchesText(row,query)));
      return;
    }
    const query = registrySearch.trim().toLocaleLowerCase('vi');
    const items = registry().filter(row => matchesText(row,query));
    target.innerHTML = items.length ? items.map(row => details((row.title || row.methodId) + ' · v' + row.methodVersion,
      statePill(effectiveState(row)) + block('Mã kiến thức',row.id) + block('Dạng bài',row.problemTypeLabel || row.problemTypeId) +
      block('Điểm chất lượng',scoreText(row.quality)) + actions(
        button('Xem hồ sơ','open-record',datum('id',row.validationId)),
        effectiveState(row) === 'APPROVED' ? button('Xuất phiên bản hiệu lực','export',datum('id',row.methodId)) : '',
      ))).join('') : blank('Chưa có kiến thức phù hợp trong kho.');
  }

  function paintRevocation() {
    const changed = ['APPROVED','SUSPENDED','REVOKED','SUPERSEDED','ARCHIVED'];
    return '<h3>Quản lý thu hồi</h3><p>Mở hồ sơ để đình chỉ hoặc thu hồi đúng phiên bản, ghi lý do và xem lịch sử quyết định.</p>' +
      rows(registry().filter(row => changed.includes(row.status)).map(row => ({...row,status:effectiveState(row)})),
        'lifecycle-record', 'Chưa có phiên bản kiến thức có thể quản lý thu hồi.');
  }

  function paintAudit() {
    const audit = overview.audit || [];
    return '<div class="validation-section-bar"><h3>Nhật ký phê duyệt</h3>' + button('Tải lại','refresh') + '</div>' +
      (audit.length ? '<ul class="research-list validation-rows">' + audit.map(row => '<li><div><strong>' +
        esc(auditLabels[row.action] || auditLabels[String(row.action).toUpperCase()] || row.action) + '</strong><small>' +
        esc([dateLabel(row.at),row.actor,row.target].filter(Boolean).join(' · ')) + '</small>' +
        (row.reason ? '<p class="research-text">' + esc(row.reason) + '</p>' : '') + '</div>' +
        (find(row.target) ? button('Mở hồ sơ','open-record',datum('id',row.target)) : '') + '</li>').join('') + '</ul>' :
        blank('Chưa có nhật ký kiểm định.'));
  }

  function paintCompare() {
    const approved = registry().filter(row => effectiveState(row) === 'APPROVED' && row.problemTypeId);
    const options = Object.fromEntries(approved.map(row => [row.problemTypeId,row.problemTypeLabel || row.problemTypeId])
      .sort((a,b) => a[1].localeCompare(b[1],'vi')));
    const problemTypes = Object.keys(options);
    if (!problemTypes.length) return '<h3>So sánh phương pháp</h3>' + blank('Chưa có phương pháp đang hiệu lực để so sánh.');
    if (!problemTypes.includes(compareType)) compareType = problemTypes[0];
    const items = approved.filter(row => row.problemTypeId === compareType).map(row => ({
      ...row, assessment:row.profile || find(row.validationId)?.assessment || {},
    }));
    const measured = row => row.assessment.efficiency?.participants > 0 && isNumber(row.assessment.efficiency?.measuredSeconds);
    const calculator = row => row.assessment.efficiency?.calculatorModel && row.assessment.efficiency?.examRuleSource;
    function relativeScore(row,key) {
      const points = row.quality?.scores?.[key];
      const maximum = row.quality?.weights?.[key];
      return isNumber(points) && maximum > 0 ? points / maximum : NaN;
    }
    function leader(rows, score) {
      const ranked = rows.map(row => ({row, value:score(row)})).filter(item => isNumber(item.value)).sort((a,b) => b.value-a.value);
      return ranked.length ? ranked.filter(item => item.value === ranked[0].value).map(({row}) => row.title || row.methodId).join(' / ') : 'Chưa đủ dữ liệu';
    }
    const guidance = [
      ['Học từ nền tảng',leader(items.filter(row => row.assessment.pedagogy?.foundation), row => relativeScore(row,'pedagogy'))],
      ['Hiểu bản chất',leader(items.filter(row => row.assessment.explanation), row => relativeScore(row,'pedagogy') + relativeScore(row,'accuracy'))],
      ['Tốc độ đã đo',leader(items.filter(measured),row => -row.assessment.efficiency.measuredSeconds)],
      ['Phạm vi áp dụng ổn định',leader(items,row => relativeScore(row,'scope') + relativeScore(row,'evidence'))],
      ['Dùng máy tính theo nguồn quy chế',leader(items.filter(calculator),row => relativeScore(row,'efficiency'))],
    ];
    return '<h3>So sánh phương pháp</h3><div class="validation-filters">' + field('compareType','Dạng bài',compareType,{options}) +
      '</div>' + (items.length > 1 ? '<dl class="validation-guidance">' + guidance.map(([label,value]) =>
        '<div><dt>' + esc(label) + '</dt><dd>' + esc(value) + '</dd></div>').join('') + '</dl>' : blank('Dạng bài này có một phương pháp đang hiệu lực.')) +
      '<div class="validation-compare">' + items.map(row => {
        const {assessment} = row;
        const efficiency = assessment.efficiency || {};
        const estimate = isNumber(efficiency.estimatedSeconds) ? formatNumber(efficiency.estimatedSeconds) + ' giây' : '';
        const actual = measured(row) ? formatNumber(efficiency.measuredSeconds) + ' giây · ' + efficiency.participants + ' người học' : '';
        return '<article><h4>' + esc(row.title || row.methodId) + '</h4>' +
          block('Điểm chất lượng',scoreText(row.quality)) + block('Điều kiện lựa chọn',assessment.applicabilityConditions) +
          block('Kiến thức tiên quyết',assessment.prerequisites) + block('Bản chất',assessment.explanation) +
          block('Từ nền tảng',assessment.pedagogy?.foundation) + block('Cách giải nhanh',assessment.pedagogy?.quick) +
          block('Thời gian ước tính',estimate) + block('Thời gian đo',actual) + block('Nguy cơ nhầm lẫn',efficiency.risk) +
          (calculator(row) ? block('Máy tính và nguồn quy chế',efficiency.calculatorModel + ' · ' + efficiency.examRuleSource) :
            efficiency.calculatorModel ? block('Máy tính và nguồn quy chế','Chờ xác minh quy chế · ' + efficiency.calculatorModel) : '') +
          actions(button('Mở hồ sơ','open-record',datum('id',row.validationId))) + '</article>';
      }).join('') + '</div>';
  }

  function effectiveState(row) { return row.effectiveStatus || row.status; }

  function creation(seed = {}) {
    const node = validationDialog(dialogs,'Tạo hồ sơ kiểm định thủ công',form(
      full('<p>Dùng kiểm định thủ công khi phương pháp không phù hợp để thực nghiệm bằng Python. Ghi rõ căn cứ và nguồn bằng chứng trong hồ sơ.</p>') +
      full('<label><span>Phương pháp ở Bước 2</span><select data-methods><option value="">Chọn phương pháp</option></select></label>') +
      full(actions(button('Tải thêm phương pháp','more-methods'))) + full('<div data-method-versions></div>') +
      field('methodId','Mã phương pháp',seed.methodId,{required:true,max:100}) +
      num('methodVersion','Phiên bản',seed.methodVersion,{min:1,required:true}) + full(saveButton('Tạo hồ sơ'))));
    const store = experimentStore();
    const picker = node.querySelector('[data-methods]');
    const versions = node.querySelector('[data-method-versions]');
    const output = node.querySelector('.research-status');
    const more = node.querySelector('[data-action="more-methods"]');
    const methods = new Map();
    let cursor, request = 0;
    async function listMethods() {
      const result = await store.methods(cursor);
      if (!current() || !node.open) return;
      for (const row of result.rows) {
        methods.set(row.id,row);
        picker.add(new Option((row.title || row.id) + ' · v' + row.version,row.id));
      }
      if (seed.methodId && methods.has(seed.methodId)) picker.value = seed.methodId;
      cursor = result.cursor;
      more.hidden = !cursor;
    }
    bind(node,{'more-methods':listMethods},output);
    picker.onchange = async () => {
      const row = methods.get(picker.value);
      const ticket = ++request;
      versions.replaceChildren();
      if (!row) return;
      node.querySelector('[name="methodId"]').value = row.id;
      const versionField = node.querySelector('[name="methodVersion"]');
      versionField.value = row.version;
      try {
        const items = await store.methodVersions(row);
        if (!current() || !node.open || ticket !== request) return;
        const choices = Object.fromEntries(items.map(item => [item.version,'Phiên bản ' + item.version]));
        versions.innerHTML = field('knownVersion','Chọn phiên bản đã lưu',String(row.version),{options:choices});
        versions.querySelector('select').onchange = event => { if (event.target.value) versionField.value = event.target.value; };
      } catch (error) { if (node.open && ticket === request) status(output,error.message,true); }
    };
    more.click();
    submit(node,async data => {
      const {id} = await api('create',{methodId:data.methodId.trim(),methodVersion:Number(data.methodVersion)});
      if (!current()) return;
      node.close();
      void refresh('Đã tiếp nhận hồ sơ kiểm định.');
      openRecord(id);
    });
  }

  function weightsSettings() {
    const config = overview.scores;
    const node = validationDialog(dialogs,'Cấu hình trọng số',form(
      full('<p>Phiên bản ' + esc(config.version) + ' · Tổng trọng số phải bằng 100 điểm.</p>') +
      Object.entries(weightsLabels).map(([key,label]) => num(key,label,config.weights[key],{max:100,required:true})).join('') +
      full(actions(saveButton('Lưu cấu hình'),button('Tải cấu hình mới','reload-weights','hidden')))));
    const reload = node.querySelector('[data-action="reload-weights"]');
    reload.onclick = async () => {
      node.close();
      await refresh();
      if (current() && overview?.scores?.version !== config.version) weightsSettings();
    };
    submit(node,async data => {
      const weights = Object.fromEntries(Object.keys(weightsLabels).map(key => [key,Number(data[key])]));
      if (Object.values(weights).reduce((total,value) => total + value,0) !== 100) throw Error('Tổng trọng số phải bằng 100 điểm.');
      try { await api('weights',{version:config.version,weights}); }
      catch (error) {
        if (error.conflict) reload.hidden = false;
        throw error;
      }
      if (!current()) return;
      node.close();
      await refresh('Đã lưu phiên bản trọng số.');
    });
  }

  function reportPanel(report) {
    if (!report) return blank('Hồ sơ chưa gắn báo cáo thực nghiệm Python.');
    const data = report.result || report;
    const reportStats = Object.entries(reportCounts).filter(([key]) => isNumber(data.counts?.[key])).map(([key,label]) => [label,formatNumber(data.counts[key])]);
    const origin = report.source || data.source;
    const assurance = report.assurance || data.assurance;
    return block('Nguồn báo cáo', [origin === 'LOCAL' ? 'Python chạy cục bộ' : origin,
      assurance === 'UNVERIFIED' ? 'Chưa xác thực nguồn' : assurance].filter(Boolean).join(' · ')) +
      block('Kết quả', data.outcome) + block('Checksum báo cáo', report.checksum || report.reportChecksum || data.checksum) +
      block('Phiên bản Python và bộ giải đối chứng', [data.engineVersion,data.referenceSolverVersion].filter(Boolean).join(' · ')) +
      block('Tỷ lệ vượt thử nghiệm', isNumber(data.passRate) ? formatPercent(data.passRate) : '') +
      block('Thời gian xử lý của Python', isNumber(data.elapsedSeconds) ? formatNumber(data.elapsedSeconds) + ' giây' : '') +
      (reportStats.length ? researchMetrics(reportStats) : '') + block('Giới hạn báo cáo',valueText(data.limitations)) +
      details('Xem dữ liệu báo cáo, phản ví dụ và độ bao phủ',safeJson(report));
  }

  function holdoutSummary(holdout) {
    if (!holdout?.results?.length) return blank('Chưa ghi nhận kết quả trên tập độc lập.');
    return '<ul class="research-list validation-rows">' + holdout.results.map(row => '<li><div><strong>' + esc(row.id) +
      '</strong><small>Phiên bản ' + esc(row.version) + '</small>' + block('Giải thích',row.explanation) + '</div>' +
      (row.eligible === false ? pill('Câu không còn đủ điều kiện','attention') :
        pill(row.correct === true ? 'Đáp án đúng' : row.correct === false ? 'Đáp án sai' : 'Chưa đối chiếu',
          row.correct === true ? 'good' : row.correct === false ? 'bad' : 'neutral')) + '</li>').join('') + '</ul>';
  }

  function openRecord(id, initialSection = '') {
    const modal = validationDialog(dialogs,find(id)?.title || 'Hồ sơ kiểm định',
      '<div data-record-body><p role="status">Đang tải hồ sơ kiểm định…</p></div>');
    const target = modal.querySelector('[data-record-body]');
    const output = modal.querySelector('.research-status');
    let currentDetail, reading = 0;
    const isOpen = () => current() && modal.open;

    async function loadDetail(message) {
      const ticket = ++reading;
      if (!isOpen()) return;
      status(output,'Đang tải hồ sơ kiểm định…');
      try {
        const next = await api('detail',{id});
        if (!isOpen() || ticket !== reading) return;
        currentDetail = next;
        modal.querySelector('h2').textContent = next.record.title || next.method?.title || 'Hồ sơ kiểm định';
        target.innerHTML = detailView(next,initialSection);
        status(output,message || '');
      } catch (error) {
        if (!isOpen() || ticket !== reading) return;
        if (!currentDetail) target.innerHTML = '';
        status(output,error.message,true);
        target.insertAdjacentHTML('beforeend',actions(button('Tải lại hồ sơ','reload-detail')));
      }
    }

    function updateEditor(editor, action, payload, message, onApplied) {
      submit(editor, async (data, node) => {
        try {
          const value = typeof payload === 'function' ? payload(data,node) : payload;
          await api(action,value);
        } catch (error) {
          if (error.conflict && editor.open) {
            const reload = editor.querySelector('[data-conflict-reload]');
            if (reload) reload.hidden = false;
          }
          throw error;
        }
        if (isOpen()) {
          editor.close();
          onApplied?.();
          await Promise.all([loadDetail(message),refresh()]);
        }
      });
    }

    function addConflictReload(editor) {
      const control = editor.querySelector('[data-conflict-reload]');
      control?.addEventListener('click',() => {
        editor.close();
        void Promise.all([loadDetail('Đã tải bản mới nhất của hồ sơ.'),refresh()]);
      });
    }
    const controls = title => full(actions(saveButton(title),
      button('Đóng biểu mẫu và tải bản mới','conflict-reload','data-conflict-reload hidden')));
    const recordId = () => ({id,revision:currentDetail.record.revision});
    const assessment = () => currentDetail.record.assessment || {};

    function editAssessment(key) {
      const snapshot = recordId();
      const previous = assessment();
      const definitions = assessmentEditors(previous,currentDetail,getWeights(),registry());
      const editorDefinition = definitions[key];
      if (!editorDefinition) return;
      const editor = validationDialog(dialogs,editorDefinition.title,form(editorDefinition.html + controls('Lưu đánh giá')));
      addConflictReload(editor);
      if (key === 'evidence') bindEvidence(editor,previous.evidence || []);
      if (key === 'independent') bindIndependent(editor);
      updateEditor(editor,'save',(data,node) => ({...snapshot,assessment:cleanAssessment({...previous,...editorDefinition.read(data,node)})}),
        'Đã lưu đánh giá.');
    }

    function decide(trigger) {
      const next = trigger.dataset.state;
      const snapshot = recordId();
      const editor = validationDialog(dialogs,decisionLabels[next],form(
        full('<p>Phiên bản ' + esc(currentDetail.record.methodVersion) + ' · ' + esc(currentDetail.record.methodId) + '</p>') +
        (next === 'REVOKED' || next === 'SUSPENDED' ? full('<p>Phiên bản này sẽ ngừng xuất cho người học. Những hồ sơ phụ thuộc sẽ được kiểm tra lại.</p>') : '') +
        textarea('reason','Lý do quyết định','',2000,true) + controls('Xác nhận quyết định')));
      addConflictReload(editor);
      updateEditor(editor,'decision',data => ({...snapshot,status:next,reason:data.reason.trim()}),'Đã lưu quyết định.');
    }

    async function editHoldout() {
      const snapshot = recordId();
      const editor = validationDialog(dialogs,'Đánh giá câu hỏi holdout','<div data-sample><p role="status">Đang lấy tập câu hỏi độc lập…</p></div>');
      const sampleTarget = editor.querySelector('[data-sample]');
      const sampleOutput = editor.querySelector('.research-status');
      try {
        const samples = await api('sample',{id});
        if (!isOpen() || !editor.open) return;
        if (!samples.length) {
          sampleTarget.innerHTML = blank('Chưa có câu đủ điều kiện trong tập holdout.');
          return;
        }
        sampleTarget.innerHTML = form(full('<p>Chọn tối đa 12 câu đánh giá. Cần có cả ca áp dụng được và ca dễ nhận nhầm.</p>') +
          samples.map((item,index) => sampleForm(item,index,
          currentDetail.holdout?.results?.find(result => result.id === item.id && result.version === item.version))).join('') +
          controls('Lưu kết quả holdout'));
        addConflictReload(editor);
        for (const math of sampleTarget.querySelectorAll('[data-validation-math]')) void renderMath(math,math.textContent);
        const formNode = sampleTarget.querySelector('form');
        const picks = [...formNode.querySelectorAll('.validation-holdout-pick input')];
        function flagAnswers() {
          for (const [index,pick] of picks.entries()) {
            formNode.elements['sample-' + index + '-answer'].required = pick.checked;
            formNode.elements['sample-' + index + '-explanation'].required = pick.checked;
          }
        }
        flagAnswers();
        picks.forEach(pick => pick.addEventListener('change',flagAnswers));
        formNode.addEventListener('invalid',event => { event.target.closest('details').open = true; },true);
        updateEditor(editor,'holdout',data => {
          const results = samples.flatMap(({id,version},index) => {
            const base = 'sample-' + index + '-';
            if (!data[base + 'include']) return [];
            return [{id,version,...Object.fromEntries(Object.keys(holdoutChecks).map(key => [key,data[base + key] === 'on'])),
              answer:data[base + 'answer'].trim(),explanation:data[base + 'explanation'].trim()}];
          });
          if (!results.length || results.length > 12) throw Error('Chọn từ 1 đến 12 câu để lưu đánh giá.');
          return {...snapshot,results};
        },'Đã lưu kết quả holdout.');
        bind(editor,{'sample-media':trigger => showSampleMedia(editor,trigger,samples[Number(trigger.dataset.index)]),
          'mark-revealed':trigger => {
          const item = samples[Number(trigger.dataset.index)];
          const reveal = validationDialog(dialogs,'Ghi nhận câu holdout đã bị lộ',form(
            full('<p>Câu này sẽ bị loại khỏi đánh giá độc lập. Dùng thao tác này khi câu hỏi được đưa ra khỏi tập holdout để sửa phương pháp.</p>') +
            textarea('reason','Lý do tiết lộ','',2000,true) + controls('Ghi nhận đã lộ')));
          reveal.querySelector('[data-conflict-reload]').onclick = () => {
            reveal.close(); editor.close();
            void Promise.all([loadDetail('Đã tải bản mới nhất của hồ sơ.'),refresh()]);
          };
          updateEditor(reveal,'reveal',data => ({...snapshot,questionId:item.id,reason:data.reason.trim()}),
            'Đã loại câu bị lộ khỏi tập holdout.',() => editor.close());
        }},sampleOutput);
      } catch (error) { if (editor.open) { sampleTarget.replaceChildren(); status(sampleOutput,error.message,true); } }
    }

    bind(modal,{
      'reload-detail':() => loadDetail(),
      'edit-assessment':trigger => editAssessment(trigger.dataset.key),
      'edit-holdout':editHoldout,
      'decision':decide,
      'packet':async () => {
        const packet = await api('packet',{id});
        if (isOpen()) saveJson(packet,'phan-bien-vact-' + id);
      },
      'methods':() => { modal.close(); go('methods'); },
      'lab':() => { modal.close(); go('lab','jobs'); },
    },output);
    void loadDetail();
  }

  function detailView(detail, initialSection) {
    const {record,method,report,holdout,gates,quality,systemEvidence = [],history = []} = detail;
    const a = record.assessment || {};
    const options = legalDecisions(record.status,gates);
    const edit = activeStates.includes(record.status);
    const change = (key,title = 'Sửa đánh giá') => edit ? button(title,'edit-assessment',datum('key',key)) : '';
    const section = (id,title,html) => details(title,html,initialSection === id);
    const source = record.sources || {};
    const researchRuns = record.researchRunIds || source.researchRunIds;
    const experiments = record.experimentRunIds || source.experimentRunIds;
    const originals = record.originalQuestionIds || source.originalQuestionIds;
    const decision = record.finalDecision || record.decision;
    const methodLabels = {description:'Mô tả',standardSolution:'Lời giải tiêu chuẩn',optimizedSolution:'Lời giải nhanh',
      applicabilityConditions:'Điều kiện đề xuất',mathematicalJustification:'Căn cứ từ nghiên cứu',
      calculatorInstructions:'Hướng dẫn máy tính đề xuất',workedExamples:'Ví dụ nghiên cứu',counterexampleCandidates:'Phản ví dụ dự kiến'};
    return '<div class="validation-section-bar"><p>' + esc('Phiên bản ' + record.methodVersion + ' · ' + record.methodId) + '</p>' +
      statePill(record.status) + '</div>' + '<div class="validation-detail-grid">' +
      '<section><h3>Điểm chất lượng</h3>' + scorePanel(quality,record.status,getWeights()) +
      actions(change('scores','Chấm điểm')) + '</section><section><h3>Cổng kiểm định</h3>' + gatePanel(gates) + '</section></div>' +
      '<details class="validation-disclosure"><summary>Nguồn gốc và phiên bản hồ sơ</summary><div>' +
      block('Mã hồ sơ',record.id) + block('Checksum phương pháp',record.methodContentHash) +
      block('Dạng bài',record.problemTypeLabel || record.problemTypeId) +
      block('Chủ đề',record.topicId || method?.topicId) + block('Phiên nghiên cứu',valueText(researchRuns)) +
      block('Phiên thực nghiệm',valueText(experiments)) + block('Câu hỏi nguồn',valueText(originals)) +
      block('Mã bằng chứng',valueText(record.evidenceIds)) + block('Phiên bản trọng số',valueText(record.scoreVersion)) +
      block('Người kiểm định',record.reviewerIdentity || record.reviewer || record.createdBy) +
      block('Người phê duyệt',record.approvedBy || decision?.actor) + block('Ngày phê duyệt',dateLabel(record.approvedAt)) +
      block('Tạo hồ sơ',dateLabel(record.createdAt)) + block('Cập nhật',dateLabel(record.updatedAt)) +
      block('Lý do quyết định',decision?.reason || record.reason) +
      '</div></details>' +
      (history.length ? details('Lịch sử cập nhật hồ sơ', '<ul class="research-list validation-rows">' + history.map(item =>
        '<li><div><strong>Lần lưu ' + esc(item.revision) + '</strong><small>' +
        esc([dateLabel(item.updatedAt),item.updatedBy,item.scoreVersion && 'Trọng số v' + item.scoreVersion].filter(Boolean).join(' · ')) +
        '</small>' + block('Lý do quyết định',item.finalDecision?.reason) + '</div>' + statePill(item.status) + '</li>').join('') + '</ul>') : '') +
      section('method','Phương pháp và giới hạn áp dụng',textBlocks(methodLabels,method) + textBlocks(scopeLabels,a) +
        actions(change('scope','Sửa phạm vi'))) +
      section('math','Kiểm định toán học',textBlocks(mathematicsLabels,a) +
        block('Loại tuyên bố',claimTypes[a.claimType]) +
        block('Các kiểm tra đã xác nhận',Object.entries(mathChecks).filter(([key]) => a.mathematicalChecks?.[key]).map(([,label]) => label).join('\n')) +
        actions(change('math','Sửa kiểm định toán học'))) +
      section('report','Báo cáo thực nghiệm và vấn đề còn tồn tại',reportPanel(report) +
        block('Phương thức kiểm định',computeModes[a.computeMode]) + block('Lý do kiểm định thủ công',a.manualReason) +
        block('Nhận xét thực nghiệm hoặc bằng chứng thay thế',a.experimentAssessment) + block('Vấn đề cản trở phê duyệt',valueText(a.blockers)) +
        actions(change('experiment','Sửa nhận xét thực nghiệm'))) +
      section('evidence','Kho bằng chứng',assessmentEvidence([...(a.evidence || []),...systemEvidence]) +
        actions(change('evidence','Quản lý bằng chứng'))) +
      section('independent','Phản biện độc lập',independentReview(a.independent) + actions(
        button('Xuất hồ sơ Claude','packet'),change('independent','Nhập kết quả phản biện'))) +
      section('holdout','Đánh giá holdout',holdoutSummary(holdout) + (holdout?.issues?.length ? block('Vấn đề cần xử lý',valueText(holdout.issues)) : '') +
        actions(edit ? button('Mở tập câu hỏi holdout','edit-holdout') : '')) +
      section('pedagogy','Tính sư phạm và trình bày bài giải',textBlocks(lessonLabels,a) + textBlocks(pedagogyLabels,a.pedagogy) +
        (a.pedagogy?.standard && !a.pedagogy.quick ? blank('Sử dụng cách giải tiêu chuẩn.') : '') +
        actions(change('pedagogy','Sửa đánh giá sư phạm'))) +
      section('efficiency','Hiệu quả giải nhanh',textBlocks(efficiencyNumbers,a.efficiency) + textBlocks(efficiencyText,a.efficiency) +
        (a.efficiency?.calculatorModel && !a.efficiency?.examRuleSource ? pill('Chờ xác minh quy chế máy tính','attention') : '') +
        actions(change('efficiency','Sửa đánh giá giải nhanh'))) +
      section('dependencies','Kiến thức phụ thuộc',block('Phiên bản kiến thức được liên kết',valueText(a.dependencies)) +
        actions(change('dependencies','Sửa phụ thuộc'))) +
      '<section class="validation-decisions"><h3>Quyết định kiểm định</h3>' +
      (options.length ? actions(...options.map(next => button(decisionLabels[next],'decision',datum('state',next)))) : blank('Hồ sơ ở trạng thái cuối.')) +
      (edit && !integrityReady(gates) ? blank('Phê duyệt chỉ mở khi tất cả cổng bắt buộc đạt yêu cầu.') : '') +
      actions(button('Mở kho phương pháp Bước 2','methods'),button('Mở lịch sử Bước 3','lab')) + '</section>';
  }

  root.addEventListener('change',event => {
    if (!current()) return;
    const input = event.target;
    if (input.matches('[data-validation-picker]')) { active = input.value; notify(''); paint(); }
    if (input.matches('[data-featured]')) { featuredId = input.value; paint(); root.querySelector('[data-featured]')?.focus(); }
    if (input.name === 'recordFilter') { recordFilter = input.value; paintFilteredRows(); }
    if (input.name === 'compareType') {
      compareType = input.value || compareType;
      paint();
      root.querySelector('[name="compareType"]')?.focus();
    }
  });
  root.addEventListener('input',event => {
    if (!current()) return;
    const input = event.target;
    if (input.name === 'recordSearch') { recordSearch = input.value; paintFilteredRows(); }
    if (input.name === 'registrySearch') { registrySearch = input.value; paintFilteredRows(); }
  });
  bind(root,{
    'validation-tab':trigger => { active = trigger.dataset.key; notify(''); paint(); },
    'refresh':() => refresh(),
    'prev-page':() => refresh('',overview.pagination.page-1),
    'next-page':() => refresh('',overview.pagination.page+1),
    'open-record':trigger => openRecord(trigger.dataset.id,'method'),
    'evidence-record':trigger => openRecord(trigger.dataset.id,'evidence'),
    'independent-record':trigger => openRecord(trigger.dataset.id,'independent'),
    'holdout-record':trigger => openRecord(trigger.dataset.id,'holdout'),
    'lifecycle-record':trigger => openRecord(trigger.dataset.id,'dependencies'),
    'create-manual':() => creation(),
    'intake':async trigger => {
      const {id} = await api('create',{jobId:trigger.dataset.id});
      if (!current()) return;
      void refresh('Đã tiếp nhận hồ sơ từ Bước 3.');
      openRecord(id,'report');
    },
    'close-tutor-review':trigger=>{
      const node=validationDialog(dialogs,'Ghi nhận phản hồi AI Tutor',form(
        textarea('reason','Kết quả xem xét','',2000,true)+full(saveButton('Lưu kết quả'))));
      submit(node,async data=>{
        await api('close-tutor-review',{id:trigger.dataset.id,reason:data.reason});
        node.close();
        await refresh('Đã lưu kết quả xem xét.');
      });
    },
    'weights':weightsSettings,
    'export':async trigger => {
      const methodId = trigger.dataset.id;
      const result = await api('export',methodId ? {methodId} : {});
      if (current()) saveJson(result,methodId ? 'kien-thuc-vact-' + methodId : 'kho-kien-thuc-vact');
    },
    'lab':() => go('lab','jobs'),
  });
  paint();
  void refresh().then(() => {
    if (current() && initialTab?.methodId) creation(initialTab);
  });
}

const claimTypes = {GENERAL:'Tổng quát',FINITE:'Miền hữu hạn',CASE:'Trường hợp cụ thể'};
const computeModes = {PYTHON:'Đánh giá dựa trên báo cáo Python',MANUAL:'Kiểm định thủ công'};

function legalDecisions(state, gates) {
  const reopen = ['NEEDS_EVIDENCE','NEEDS_REVISION','NEEDS_RETEST','REJECTED'];
  const ready = integrityReady(gates);
  if (state === 'PENDING_VALIDATION') return ['VALIDATING','REJECTED'];
  if (state === 'READY_FOR_APPROVAL') return [...(ready ? ['APPROVED'] : []), ...reopen];
  if (activeStates.includes(state)) return [
    ...(state === 'VALIDATING' ? [] : ['VALIDATING']),
    ...(ready ? ['READY_FOR_APPROVAL'] : []),
    ...reopen.filter(next => next !== state),
  ];
  if (state === 'APPROVED') return ['SUSPENDED','REVOKED'];
  if (state === 'SUSPENDED') return ['VALIDATING','REVOKED'];
  if (['REVOKED','REJECTED','SUPERSEDED'].includes(state)) return ['ARCHIVED'];
  return [];
}

function assessmentEditors(a, detail, fallbackWeights, registry) {
  const efficiency = a.efficiency || {};
  const review = a.independent || {};
  const weights = detail.quality?.weights || fallbackWeights;
  return {
    scope:{title:'Phạm vi áp dụng',html:textInputs(scopeLabels,a),read:data => readText(data,scopeLabels)},
    math:{
      title:'Kiểm định toán học',
      html:field('claimType','Loại tuyên bố',a.claimType,{options:claimTypes}) + textInputs(mathematicsLabels,a) +
        fieldset('Kiểm tra đã thực hiện',Object.entries(mathChecks).map(([key,label]) => check('math-' + key,label,a.mathematicalChecks?.[key])).join('')),
      read:data => ({...readText(data,mathematicsLabels),claimType:data.claimType,
        mathematicalChecks:Object.fromEntries(Object.keys(mathChecks).map(key => [key,data['math-' + key] === 'on']))}),
    },
    experiment:{
      title:'Nhận xét thực nghiệm',
      html:field('computeMode','Phương thức kiểm định',a.computeMode || (detail.report ? 'PYTHON' : 'MANUAL'),{options:computeModes,wide:true}) +
        textarea('manualReason','Lý do kiểm định thủ công',a.manualReason) +
        textarea('experimentAssessment','Độ bao phủ, chất lượng đối chứng hoặc bằng chứng thay thế',a.experimentAssessment) +
        textarea('blockers','Vấn đề còn tồn tại, mỗi dòng một mục',a.blockers?.join('\n')),
      read:data => ({computeMode:data.computeMode,manualReason:data.manualReason.trim(),experimentAssessment:data.experimentAssessment.trim(),blockers:lines(data.blockers)}),
    },
    pedagogy:{
      title:'Đánh giá sư phạm',html:textInputs(lessonLabels,a) + textInputs(pedagogyLabels,a.pedagogy,'pedagogy-'),
      read:data => ({...readText(data,lessonLabels),pedagogy:readText(data,pedagogyLabels,'pedagogy-')}),
    },
    efficiency:{
      title:'Hiệu quả giải nhanh',
      html:Object.entries(efficiencyNumbers).map(([key,label]) => num(key,label,efficiency[key],{max:1_000_000})).join('') +
        textInputs(efficiencyText,efficiency),
      read:data => ({efficiency:{...readText(data,efficiencyText),...Object.fromEntries(Object.keys(efficiencyNumbers).map(key =>
        [key,data[key] === '' ? null : Number(data[key])]))}}),
    },
    scores:{
      title:'Chấm điểm chất lượng',
      html:full('<p>Để trống tiêu chí chưa đủ bằng chứng. Cổng kiểm định được xét riêng với điểm chất lượng.</p>') +
        Object.entries(weightsLabels).map(([key,label]) => num(key,label + ' (' + weights[key] + ' điểm)',a.qualityScores?.[key],{max:weights[key]})).join(''),
      read:data => ({qualityScores:Object.fromEntries(Object.keys(weightsLabels).map(key => [key,data[key] === '' ? null : Number(data[key])]))}),
    },
    evidence:{
      title:'Quản lý bằng chứng',
      html:full('<p>Ghi phạm vi, tài liệu và ghi chú cho từng bằng chứng. Với báo cáo Python cục bộ, ghi checksum báo cáo trong ô tham chiếu và mô tả cách tái lập độc lập đã thực hiện.</p>') +
        full('<div data-evidence-fields></div>') + full(actions(button('Thêm bằng chứng','add-evidence'))),
      read:(data,node) => ({evidence:[...node.querySelectorAll('[data-evidence-index]')].map(item => {
        const prefix = 'evidence-' + item.dataset.evidenceIndex + '-';
        return Object.fromEntries(['type','title','scope','reference','notes'].map(key => [key,data[prefix + key].trim()]));
      })}),
    },
    independent:{
      title:'Nhập kết quả phản biện độc lập',
      html:full('<label><span>Tệp kết quả JSON</span><input data-review-file type="file" accept=".json,application/json"></label>') +
        textarea('reviewJson','Kết quả JSON',review.source === 'CLAUDE_MANUAL' ? JSON.stringify(review,null,2) : '',30000) +
        full(details('Cấu trúc JSON',safeJson({source:'CLAUDE_MANUAL',reviewer:'',findings:'',missingEvidence:'',verdict:'ISSUES'}))) +
        full(details('Ghi nhận phản biện của con người','<div class="research-form">' +
          field('reviewer','Người phản biện',review.source === 'HUMAN' ? review.reviewer : '',{wide:true,max:200}) +
          textarea('findings','Phát hiện',review.source === 'HUMAN' ? review.findings : '') +
          textarea('missingEvidence','Bằng chứng còn thiếu',review.source === 'HUMAN' ? review.missingEvidence : '') +
          field('verdict','Kết luận',review.source === 'HUMAN' ? review.verdict : '',{options:verdicts}) + '</div>',review.source === 'HUMAN')) +
        (a.independent ? full(check('clearReview','Xóa kết quả phản biện đã lưu')) : ''),
      read:data => {
        if (data.clearReview) return {independent:null};
        if (data.reviewJson.trim()) return {independent:data.reviewJson.trim()};
        if (data.reviewer.trim() || data.findings.trim() || data.verdict || data.missingEvidence.trim()) {
          return {independent:{source:'HUMAN',...readText(data,{reviewer:'',findings:'',missingEvidence:'',verdict:''})}};
        }
        throw Error('Nhập nội dung JSON hoặc thông tin người phản biện.');
      },
    },
    dependencies:{
      title:'Quản lý phụ thuộc kiến thức',
      html:textarea('dependencies','Mã phiên bản kiến thức, mỗi dòng một mã',a.dependencies?.join('\n')) +
        full(details('Mã kiến thức đang hiệu lực',registry.some(row => (row.effectiveStatus || row.status) === 'APPROVED') ?
          '<ul class="research-list">' + registry.filter(row => (row.effectiveStatus || row.status) === 'APPROVED')
            .map(row => '<li><div><strong>' + esc(row.title || row.methodId) + '</strong><small>' + esc(row.id) + '</small></div></li>').join('') +
          '</ul>' : blank('Chưa có kiến thức đang hiệu lực.'))),
      read:data => ({dependencies:lines(data.dependencies)}),
    },
  };
}

function bindEvidence(editor, existing) {
  const target = editor.querySelector('[data-evidence-fields]');
  const addButton = editor.querySelector('[data-action="add-evidence"]');
  const options = Object.fromEntries(evidenceTypes.filter(key => !systemEvidenceTypes.includes(key)).map(key => [key,evidenceLabels[key]]));
  let next = 0;
  function add(row = {}) {
    const index = next++;
    const name = 'evidence-' + index + '-';
    target.insertAdjacentHTML('beforeend','<fieldset data-evidence-index="' + index + '"><legend>Bằng chứng</legend><div class="research-form">' +
      field(name + 'type','Loại',row.type,{options,required:true}) + field(name + 'title','Tên',row.title,{max:200,required:true}) +
      textarea(name + 'scope','Phạm vi',row.scope,2000,true) + field(name + 'reference','Tài liệu hoặc checksum',row.reference,{wide:true,max:600}) +
      textarea(name + 'notes','Ghi chú',row.notes) + full(button('Bỏ mục này','remove-evidence')) + '</div></fieldset>');
    addButton.disabled = target.children.length >= 15;
  }
  existing.forEach(add);
  addButton.onclick = () => { if (target.children.length < 15) add(); };
  target.onclick = event => {
    const trigger = event.target.closest('[data-action="remove-evidence"]');
    if (!trigger) return;
    trigger.closest('fieldset').remove();
    addButton.disabled = false;
  };
}

function bindIndependent(editor) {
  const input = editor.querySelector('[data-review-file]');
  input.onchange = async () => {
    const file = input.files[0];
    if (!file) return;
    const notice = editor.querySelector('.research-status');
    try {
      if (file.size > 30_000) throw Error('Tệp phản biện phải có tối đa 30.000 byte.');
      const json = await file.text();
      cleanAssessment({independent:json});
      if (!editor.open || file !== input.files[0]) return;
      editor.querySelector('[name="reviewJson"]').value = json;
      status(notice,'Đã đọc kết quả. Chọn Lưu đánh giá để cập nhật hồ sơ.');
    } catch (error) { if (editor.open) status(notice,error.message,true); }
  };
}

function sampleAttachments(item) {
  return [...new Set([...(item.attachments || []),...(item.group?.attachments || [])])];
}

async function showSampleMedia(editor,trigger,item) {
  const target = trigger.parentElement.querySelector('[data-sample-media]');
  target.textContent = 'Đang tải tệp đề bài…';
  const store = researchStore();
  const assets = await Promise.allSettled(sampleAttachments(item).map(key => store.loadAsset(key)));
  if (!editor.open) return;
  target.replaceChildren();
  for (const result of assets) {
    const asset = result.value;
    if (!asset || !['application/pdf','image/png','image/jpeg','image/gif','image/webp'].includes(asset.mime)) {
      target.append(document.createTextNode('Chưa đọc được tệp đề bài. '));
      continue;
    }
    const url = URL.createObjectURL(assetBlob(asset));
    editor.addEventListener('close',() => URL.revokeObjectURL(url),{once:true});
    const media = asset.mime === 'application/pdf'
      ? Object.assign(document.createElement('object'),{data:url,type:asset.mime,ariaLabel:asset.name})
      : Object.assign(document.createElement('img'),{src:url,alt:asset.name});
    target.append(media);
  }
  trigger.hidden = true;
}

function sampleForm(item,index,saved) {
  const base = 'sample-' + index + '-';
  const options = Object.fromEntries(Object.entries(item.options || {}).filter(([,value]) => value).map(([key,value]) => [key,key + ' · ' + value]));
  const hasOptions = Object.keys(options).length > 0;
  const latex = value => value ? '<div data-validation-math class="research-math">' + esc(value) + '</div>' : '';
  return full(details('Câu ' + (item.question_number || index + 1) + ' · Phiên bản ' + item.version,
    '<div class="research-form">' + full(block('Dữ kiện của nhóm câu',item.group?.shared_context) + latex(item.group?.question_latex) +
      tableBlock(item.group?.table_text) + block('Dữ kiện chung',item.shared_context) + block('Đề bài',item.question_text) +
      latex(item.question_latex) + tableBlock(item.table_text) + (hasOptions ? '<ul class="validation-question-options">' +
        Object.values(options).map(value => '<li class="research-text">' + esc(value) + '</li>').join('') + '</ul>' : '')) +
    (sampleAttachments(item).length ? full(button('Xem tệp đề bài','sample-media',datum('index',index)) +
      '<div class="validation-media" data-sample-media></div>') : '') +
    '<div class="research-wide validation-holdout-pick">' + check(base + 'include','Ghi nhận đánh giá cho câu này',!!saved) + '</div>' +
    full(Object.entries(holdoutChecks).map(([key,label]) => check(base + key,label,saved?.[key])).join('')) +
    field(base + 'answer','Đáp án chọn',saved?.answer,{...(hasOptions ? {options} : {}),wide:true,max:6000}) +
    textarea(base + 'explanation','Giải thích cách giải',saved?.explanation,3000) +
    full(button('Ghi nhận câu đã bị lộ','mark-revealed',datum('index',index))) + '</div>',!!saved || index === 0));
}
