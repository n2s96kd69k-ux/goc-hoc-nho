import { escapeHtml as esc } from '../utils.js';
import { renderMath } from '../research/ui.js';

export const modes = {
  FOUNDATION: 'Từ gốc',
  STANDARD: 'Giải chuẩn',
  QUICK: 'Giải nhanh',
  HINT: 'Gợi ý',
  CHECK: 'Kiểm tra',
  TEACHER: 'Giáo viên',
};

export const verificationLabels = {
  VERIFIED_RESULT: 'Đã đối chiếu kết quả',
  PARTIALLY_VERIFIED: 'Đã kiểm chứng một phần',
  UNVERIFIED: 'Chưa kiểm chứng độc lập',
  MISMATCH: 'Kết quả đối chiếu không khớp',
  INCONCLUSIVE: 'Chưa thể kết luận',
  UNSUPPORTED: 'Chưa hỗ trợ kiểm chứng',
};

const sourceLabels = {
  DETERMINISTIC: 'Bộ giải xác định',
  APPROVED_GUIDANCE: 'Hướng dẫn từ kho đã phê duyệt',
  INSUFFICIENT: 'Chưa đủ cơ sở giải',
  MANUAL_AI: 'Lời giải AI nhập thủ công',
  CONNECTED: 'Lời giải AI kết nối',
};

const knowledgeLabels = {
  EMPTY: 'Kho tri thức chưa có phương pháp được phê duyệt đang có hiệu lực.',
  NO_MATCH: 'Chưa tìm thấy phương pháp phù hợp trong kho tri thức.',
  UNAVAILABLE: 'Chưa kết nối kho tri thức. Kết quả được tính trên thiết bị và chưa lưu vào lịch sử.',
};

const conditionLabels = {
  APPLICABLE: 'Có thể áp dụng',
  NOT_APPLICABLE: 'Không áp dụng',
  UNKNOWN: 'Chưa đủ dữ kiện',
};

const escape = value => esc(String(value ?? ''));
const math = value => value ? '<div class="vact-tutor-math" data-tutor-latex="' + escape(value) + '"></div>' : '';
const items = value => Array.isArray(value) ? value : [];
const textValue = value => typeof value === 'string' || typeof value === 'number' ? String(value)
  : String(value?.text || value?.title || value?.label || value?.description || '');

function information(title, entries) {
  const values = items(entries).map(textValue).filter(Boolean);
  if (!values.length) return '';
  return '<section><h4>' + title + '</h4><ul>' +
    values.map(value => '<li>' + escape(value) + '</li>').join('') + '</ul></section>';
}

export function renderTutorMath(container) {
  for (const node of container.querySelectorAll('[data-tutor-latex]')) {
    void renderMath(node, node.dataset.tutorLatex);
  }
}

export function renderQuestion(question, editable = false) {
  const options = ['A','B','C','D'].filter(letter => question.options?.[letter]);
  return '<div class="vact-tutor-question-heading"><p class="vact-tutor-label">Câu hỏi</p>' +
    (editable ? '<button type="button" class="btn btn-ghost btn-sm" data-tutor-edit-question>Sửa đề</button>' : '') + '</div>' +
    (question.sharedContext ? '<p class="vact-tutor-shared">' + escape(question.sharedContext) + '</p>' : '') +
    (question.text ? '<p class="vact-tutor-question-text">' + escape(question.text) + '</p>' : '') +
    math(question.latex) +
    (options.length ? '<ul class="vact-tutor-options-list">' + options.map(letter =>
      '<li><strong>' + letter + '.</strong> ' + escape(question.options[letter]) + '</li>').join('') + '</ul>' : '') +
    (question.work ? '<details><summary>Bài làm đã gửi</summary><p class="vact-tutor-explanation">' + escape(question.work) + '</p></details>' : '');
}

function verification({status,reason} = {}) {
  return '<span class="vact-tutor-status-tag" data-verification="' + escape(status) + '">' +
    escape(verificationLabels[status] || verificationLabels.UNVERIFIED) + '</span>' +
    (reason ? '<p class="vact-tutor-small">' + escape(reason) + '</p>' : '');
}

function sourceReferences(result) {
  const references = items(result.sourceReferences);
  if (!references.length) return '';
  return '<section><h4>Nguồn kiến thức nội bộ</h4><ul class="vact-tutor-references">' +
    references.map(ref => '<li><strong>' + escape(ref.title || ref.methodId || ref.id) + '</strong>' +
      (ref.version ? ' · Phiên bản ' + escape(ref.version) : '') +
      (ref.conditions ? '<p>' + escape(items(ref.conditions).map(textValue).filter(Boolean).join(' · ') || textValue(ref.conditions)) + '</p>' : '') +
      '</li>').join('') + '</ul></section>';
}

function applicability(result) {
  const checks = items(result.applicabilityChecks);
  if (!checks.length) return '';
  return '<section><h4>Điều kiện áp dụng</h4><ul>' + checks.map(check =>
    '<li><strong>' + escape(check.title || check.id || '') + '</strong> · ' +
      escape(conditionLabels[check.status] || conditionLabels.UNKNOWN) +
      (check.reason ? '<p>' + escape(check.reason) + '</p>' : '') + '</li>').join('') + '</ul></section>';
}

function methodDetails(method) {
  const fields = [
    ['Điều kiện sử dụng', method.conditions], ['Trường hợp loại trừ', method.excludedConditions],
    ['Kiến thức tiên quyết', method.prerequisite], ['Công thức', method.formula, true],
    ['Cách thực hiện', method.procedure], ['Ví dụ trong kho', method.examples], ['Giới hạn của phương pháp', method.limitations],
  ];
  return '<dl class="vact-tutor-method-definition">' + fields.filter(([,value]) => textValue(value)).map(([label,value,latex]) =>
    '<dt>' + label + '</dt><dd>' + (latex ? math(value.replace(/^\$\$?|\$\$?$/gu,'')) : escape(value)) + '</dd>').join('') + '</dl>';
}

function relatedKnowledge(result) {
  const entries = items(result.relatedKnowledge);
  if (!entries.length) return '';
  return '<section><h4>Kiến thức tham khảo</h4><ul>' + entries.map(entry =>
    '<li><strong>' + escape(entry.title || entry.methodId || entry.id) + '</strong> · ' +
    escape(conditionLabels[entry.status] || conditionLabels.UNKNOWN) +
    (entry.reason ? '<p>' + escape(entry.reason) + '</p>' : '') +
    (entry.status === 'APPLICABLE' ? methodDetails(entry) : '') + '</li>').join('') + '</ul></section>';
}

function answer(result, isHint) {
  if (isHint || result.verification?.status === 'MISMATCH' ||
      !(result.finalAnswer || result.answerLatex || result.answerChoice)) return '';
  const domain = result.domain || items(result.applicabilityChecks).find(check =>
    check.status === 'APPLICABLE' && /miền xác định/i.test(check.title || ''))?.reason;
  const domainMath = result.verificationPayload?.type === 'radical-derivative' ? result.verificationPayload.claimedDomain : '';
  return '<hr><div class="vact-tutor-answer"><span class="vact-tutor-label">Đáp án</span><div>' +
    (result.answerChoice ? '<strong>Chọn ' + escape(result.answerChoice) + '</strong>' : '') +
    (result.answerLatex ? math(result.answerLatex) : '<strong>' + escape(result.finalAnswer) + '</strong>') +
    (result.answerUnit ? '<span>' + escape(result.answerUnit) + '</span>' : '') + '</div></div>' +
    (domainMath ? '<div class="vact-tutor-domain">Miền xác định của đạo hàm' + math(domainMath) + '</div>' :
      (domain ? '<p class="vact-tutor-domain">' + escape(domain) + '</p>' : ''));
}

function assessedWork(report) {
  if (!report) return '';
  const labels = {VERIFIED_RESULT:'Đáp án của bạn khớp', MISMATCH:'Đáp án của bạn chưa khớp', INCONCLUSIVE:'Chưa thể kết luận bài làm'};
  const observations = items(report.observations);
  return '<section><h4>' + escape(labels[report.status] || 'Nhận xét bài làm') + '</h4>' +
    (report.reason ? '<p>' + escape(report.reason) + '</p>' : '') + (observations.length ? '<ul>' + observations.map(observation =>
      '<li><strong>Dòng ' + escape(observation.line) + '</strong> · ' + escape(observation.reason) + '</li>').join('') + '</ul>' : '') + '</section>';
}

export function renderTutorResult(container, result, {mode, affected = false} = {}) {
  const hint = mode === 'HINT' || result.solutionMode === 'HINT';
  const mismatch = result.verification?.status === 'MISMATCH';
  const required = items(result.requiredKnowledge).map(textValue).filter(Boolean);
  const candidates = items(result.problemTypeCandidates);
  const selected = candidates.find(candidate => candidate.id === result.selectedProblemType);
  const method = !affected && !hint ? result.selectedKnowledge : null;
  const steps = items(result.solutionSteps);
  const given = Array.isArray(result.extractedGivenData) ? result.extractedGivenData : Object.entries(result.extractedGivenData || {}).map(([key, value]) =>
    typeof value === 'object' ? value : key + ' = ' + value);
  container.innerHTML =
    (required.length ? '<p class="vact-tutor-knowledge"><strong>Kiến thức sử dụng</strong> ' + escape(required.join(' · ')) + '</p>' : '') +
    '<div class="vact-tutor-result-meta"><span class="vact-tutor-status-tag">' +
      escape(sourceLabels[result.source] || 'Nguồn chưa xác định') + '</span>' + verification(result.verification) + '</div>' +
    (knowledgeLabels[result.knowledgeStatus] ? '<p class="vact-tutor-notice">' + knowledgeLabels[result.knowledgeStatus] + '</p>' : '') +
    (affected ? '<p class="vact-tutor-notice">Phiên bản kiến thức dùng trong lời giải này đã thay đổi. Hãy giải lại với kho hiện hành.</p>' : '') +
    (mismatch && !result.workAssessment ? '<p class="vact-tutor-notice">Đáp án được ẩn vì bộ giải đối chứng cho kết quả khác. Bạn có thể thử giải lại.</p>' : '') +
    (result.verification?.local ? '<p class="vact-tutor-small"><strong>Báo cáo Python đã tải lên</strong> ' +
      escape(verificationLabels[result.verification.local.status] || verificationLabels.UNVERIFIED) + ' · Bằng chứng do người dùng cung cấp</p>' : '') +
    assessedWork(result.workAssessment) +
    (result.explanation && result.explanation !== result.workAssessment?.reason ? '<p class="vact-tutor-explanation">' + escape(result.explanation) + '</p>' : '') +
    (steps.length ? '<ol class="vact-tutor-steps">' + steps.map(step => '<li>' +
      (step.text ? '<p>' + escape(step.text) + '</p>' : '') + math(step.latex) + '</li>').join('') + '</ol>' : '') +
    answer(result, hint || affected) +
    '<details class="vact-tutor-details vact-tutor-evidence"><summary>Dữ kiện, điều kiện và nguồn</summary>' +
    (result.questionInterpretation ? '<section><h4>Cách Tutor đọc đề</h4><p>' + escape(result.questionInterpretation) + '</p></section>' : '') +
    information('Dữ kiện', given) +
    (selected ? '<p><strong>Dạng bài được chọn</strong> ' + escape(selected.label || selected.id) + '</p>' : '') +
    (candidates.length ? '<section><h4>Dạng bài ứng viên</h4><ul>' + candidates.map(candidate =>
      '<li><strong>' + escape(candidate.label || candidate.id) + '</strong>' + (candidate.reason ? ' · ' + escape(candidate.reason) : '') + '</li>').join('') + '</ul></section>' : '') +
    applicability(result) + (method ? '<section><h4>Phương pháp đã chọn</h4><p>' + escape(method.title) + '</p>' + methodDetails(method) + '</section>' : '') +
    sourceReferences(result) + relatedKnowledge(result) + '</details>' +
    information('Giới hạn', result.limitations) + information('Dữ kiện hoặc vấn đề còn thiếu', result.unresolvedIssues) +
    (result.suggestedNextTopic ? '<p class="vact-tutor-small"><strong>Chủ đề nên ôn</strong> ' + escape(result.suggestedNextTopic) + '</p>' : '');
  renderTutorMath(container);
}
