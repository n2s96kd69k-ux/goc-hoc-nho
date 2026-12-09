import { getCurrentUser, onCloudAuthChange } from '../cloud.js';
import { saveJson } from '../research/ui.js';
import { tutorRequest } from './tutor-api.js?v=vact-tutor-5';
import { tutorPanel } from './tutor-markup.js?v=vact-tutor-5';
import { modes, renderQuestion, renderTutorMath, renderTutorResult } from './tutor-result.js?v=vact-tutor-5';

const roles = {question:'text', work:'work'};
const choices = ['A','B','C','D'];
const attachmentTypes = ['image/png','image/jpeg','image/webp'];
const submitTitles = {HINT:'Xem gợi ý', CHECK:'Kiểm tra bài làm'};
const parsedFileLimit = 512 * 1024;
const historyPageSize = 50;

function button(text, action) {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = 'btn btn-ghost btn-sm';
  element.textContent = text;
  element.onclick = action;
  return element;
}

async function solveWithoutServer(error, fields) {
  const unavailable = ['not-found','network','unauthenticated'].includes(error.code) || error.httpStatus === 503;
  if (!unavailable || fields.engine !== 'KNOWLEDGE') throw error;
  const {tutorQuestion,tutorSolve} = await import('../../worker/tutor-model.mjs?v=vact-tutor-5');
  const lesson = tutorSolve(tutorQuestion(fields.question), [], fields);
  return {...lesson, responseId:'local-preview', knowledgeStatus:'UNAVAILABLE', localPreview:true};
}

export function bindTutor(panel, signal) {
  panel.innerHTML = tutorPanel;
  panel = panel.firstElementChild;
  const q = selector => panel.querySelector(selector);
  const form = q('.vact-tutor-form');
  const input = key => form.elements.namedItem(key);
  const notice = q('[data-tutor-message]');
  const lesson = q('[data-tutor-lesson]');
  const heading = q('#vact-tutor-title');
  const closeButton = q('[data-tutor-close]');
  const submit = q('.vact-tutor-submit');
  const problem = q('[data-tutor-question]');
  const resultPanel = q('[data-tutor-result]');
  const resultActions = q('[data-tutor-result-actions]');
  const questionEditor = q('.vact-tutor-input');
  const history = q('#vact-tutor-history');
  const historyButton = q('[data-tutor-history]');
  const historyList = q('[data-tutor-history-list]');
  const capabilitiesPanel = q('[data-tutor-connected]');
  const manualPanel = q('[data-tutor-manual]');
  const attachment = {};
  let mode = 'STANDARD';
  let uid = getCurrentUser()?.uid;
  let session = 0;
  let revision = 0;
  let request = null;
  let historyRevision = 0;
  let shown = null;
  let revisit = null;
  let loadedCapabilities = false;
  let connectedAvailable = false;

  function report(text = '', error = false) {
    notice.textContent = text;
    notice.toggleAttribute('data-error', error);
  }

  function forgetResult() {
    shown = null;
    form.removeAttribute('data-history-result');
    questionEditor.hidden = false;
    for (const node of [problem, resultPanel, resultActions, q('[data-tutor-verify]'), q('[data-tutor-feedback]')]) {
      node.hidden = true;
    }
    problem.replaceChildren();
    resultPanel.replaceChildren();
    q('[data-tutor-feedback-form]').reset();
    q('[data-tutor-feedback]').open = false;
    q('[data-tutor-verify]').open = false;
  }

  function invalidateDraft() {
    revision++;
    forgetResult();
    q('[data-tutor-method]').hidden = true;
    input('methodId').replaceChildren();
  }

  function selectMode(value) {
    if (!modes[value]) value = 'STANDARD';
    if (value !== mode) {
      revision++;
      forgetResult();
      input('allowPaid').checked = false;
    }
    mode = value;
    for (const tab of panel.querySelectorAll('[data-tutor-mode]')) {
      tab.setAttribute('aria-pressed', String(tab.dataset.tutorMode === mode));
    }
    q('.vact-tutor-work').hidden = mode !== 'CHECK';
    q('[data-tutor-hint]').hidden = mode !== 'HINT';
    capabilitiesPanel.hidden = !connectedAvailable || mode === 'HINT';
    submit.textContent = submitTitles[mode] || 'Giải bài';
  }

  function editor(role) {
    return q('[data-tutor-attachment="' + role + '"]');
  }

  function removeAttachment(role) {
    if (attachment[role]) URL.revokeObjectURL(attachment[role].url);
    delete attachment[role];
    const node = editor(role);
    node.hidden = true;
    node.querySelector('img').removeAttribute('src');
    node.querySelector('details').hidden = true;
    node.querySelector('details p').textContent = '';
    node.querySelector('input').checked = false;
    q('[data-tutor-file="' + role + '"]').value = '';
  }

  function setAttachment(role, details) {
    if (role === 'question') revisit = null;
    removeAttachment(role);
    invalidateDraft();
    const data = {...details, url:URL.createObjectURL(details.blob)};
    attachment[role] = data;
    const node = editor(role);
    node.hidden = false;
    node.querySelector('img').src = data.url;
    node.querySelector('figcaption').textContent = details.caption || 'Vùng đã chọn trên bảng';
    node.querySelector('[data-tutor-read]').disabled = false;
    if (details.text) setRecognition(role, details.text);
    if (role === 'question') questionEditor.open = true;
    else selectMode('CHECK');
  }

  function setRecognition(role, text) {
    const field = input(roles[role]);
    attachment[role].recognized = text.slice(0, field.maxLength);
    const raw = editor(role).querySelector('details');
    raw.hidden = false;
    raw.querySelector('p').textContent = text;
    if (!field.value.trim()) field.value = text.slice(0, field.maxLength);
    editor(role).querySelector('input').checked = false;
  }

  function showHistory(open) {
    history.hidden = !open;
    lesson.hidden = open;
    historyButton.setAttribute('aria-expanded', String(open));
  }

  function updateConsent() {
    const enabled = !capabilitiesPanel.hidden && input('engine').value === 'CONNECTED';
    q('[data-tutor-consent]').hidden = !enabled;
    input('allowPaid').checked = false;
  }

  async function capabilities() {
    if (loadedCapabilities || !getCurrentUser()) return;
    const account = session;
    loadedCapabilities = true;
    try {
      const data = await tutorRequest('capabilities', {}, signal);
      if (signal.aborted || account !== session) return;
      manualPanel.hidden = data?.admin !== true;
      connectedAvailable = data?.connected === true;
      capabilitiesPanel.hidden = !connectedAvailable || mode === 'HINT';
    } catch {
      if (account === session) loadedCapabilities = false;
    }
  }

  function resetAccount() {
    session++;
    request = null;
    revisit = null;
    form.reset();
    forgetResult();
    invalidateDraft();
    selectMode('STANDARD');
    for (const role of Object.keys(roles)) removeAttachment(role);
    questionEditor.open = true;
    q('[data-tutor-import]').value = '';
    manualPanel.hidden = capabilitiesPanel.hidden = true;
    manualPanel.open = capabilitiesPanel.open = false;
    loadedCapabilities = false;
    connectedAvailable = false;
    submit.disabled = false;
    updateConsent();
    showHistory(false);
    historyList.replaceChildren();
    report();
  }

  const stopAccount = onCloudAuthChange(user => {
    if (uid && uid !== user?.uid) resetAccount();
    uid = user?.uid;
    if (!panel.hidden) void capabilities();
  });
  signal.addEventListener('abort', () => {
    stopAccount();
    for (const role of Object.keys(roles)) removeAttachment(role);
  }, {once:true});

  function readDraft() {
    const questionImage = attachment.question;
    const confirmed = !!editor('question').querySelector('input').checked;
    const text = input('text').value;
    const latex = input('latex').value;
    if (!text.trim() && !latex.trim()) {
      throw new Error('Nhập nội dung đề bằng văn bản hoặc LaTeX.');
    }
    if (questionImage && (!text.trim() || !confirmed)) {
      throw new Error('Chép nội dung đề từ ảnh rồi xác nhận bản chép.');
    }
    const work = input('work').value;
    if (mode === 'CHECK' && !work.trim()) throw new Error('Nhập các bước bài làm bạn muốn kiểm tra.');
    if (mode === 'CHECK' && attachment.work && !editor('work').querySelector('input').checked) {
      throw new Error('Đối chiếu và xác nhận bản chép bài làm.');
    }
    return {
      text, latex, work: mode === 'CHECK' ? work : '',
      sharedContext:input('sharedContext').value,
      options:Object.fromEntries(choices.map(letter => [letter,input(letter).value])),
      source:questionImage?.source || revisit?.question.source || 'TEXT',
      recognizedText:questionImage?.recognized ?? revisit?.question.recognizedText ?? '',
      confirmed:questionImage ? confirmed : revisit?.question.confirmed ?? true,
      factInputs:revisit?.question.factInputs,
    };
  }

  async function perform(action, fields, success, message = 'Đang xử lý…') {
    if (request || signal.aborted) return;
    const active = {session};
    request = active;
    submit.disabled = true;
    report(message);
    try {
      const data = await tutorRequest(action, fields, signal).catch(error => {
        if (action === 'solve' && !signal.aborted && session === active.session) return solveWithoutServer(error, fields);
        throw error;
      });
      if (!signal.aborted && session === active.session) {
        report();
        await success(data);
      }
    } catch (error) {
      if (!signal.aborted && session === active.session) report(error.message, true);
    } finally {
      if (request === active) {
        request = null;
        submit.disabled = false;
      }
    }
  }

  function present(question, result, {id = result?.responseId, favorite = false, note = '', affected = false, saved = false} = {}) {
    if (!result?.responseId || !modes[result.solutionMode] || !Array.isArray(result.solutionSteps)) {
      throw new Error('Phản hồi sai định dạng. Hãy yêu cầu giải lại.');
    }
    if (result.localPreview) id = null;
    shown = {id, question, result, favorite, note, affected, saved};
    problem.innerHTML = renderQuestion(question, !saved);
    if (!saved) q('[data-tutor-edit-question]').onclick = () => {
      forgetResult();
      questionEditor.open = true;
      input('text').focus();
    };
    renderTutorMath(problem);
    problem.hidden = false;
    renderTutorResult(resultPanel, result, {mode:result.solutionMode, affected});
    resultPanel.hidden = false;
    resultActions.hidden = !id;
    q('[data-tutor-feedback]').hidden = !id;
    const canVerify = result.finalAnswer || result.verificationPayload?.candidate;
    q('[data-tutor-verify]').hidden = !id || affected || !canVerify || result.solutionMode === 'HINT';
    q('[data-tutor-use]').hidden = !saved;
    q('[data-tutor-return]').hidden = !saved;
    q('[data-tutor-favorite]').setAttribute('aria-pressed', String(favorite));
    if (!saved) {
      const available = (result.availableMethods || []).filter(method => method.status === 'APPLICABLE' && method.id);
      const selected = input('methodId').value;
      input('methodId').replaceChildren(new Option('Tutor chọn theo điều kiện áp dụng', ''), ...available.map(method =>
        new Option(method.title || method.methodId, method.id)));
      if (available.some(method => method.id === selected)) input('methodId').value = selected;
      q('[data-tutor-method]').hidden = !available.length;
    }
    questionEditor.open = false;
    questionEditor.hidden = true;
    form.toggleAttribute('data-history-result', saved);
    panel.scrollTop = 0;
  }

  function draftFields() {
    return {question:readDraft(), mode, methodId:input('methodId').value || undefined};
  }

  function workWithDraft(action, extra, success, message) {
    try {
      const fields = draftFields();
      return perform(action, {...fields, ...extra}, data => success(data, fields), message);
    } catch (error) {
      report(error.message, true);
    }
  }

  form.onsubmit = event => {
    event.preventDefault();
    if (request) return;
    const engine = capabilitiesPanel.hidden || mode === 'HINT' ? 'KNOWLEDGE' : input('engine').value;
    if (engine === 'CONNECTED' && !input('allowPaid').checked) {
      report('Xác nhận dùng ngân sách cho yêu cầu kết nối này.', true);
      return;
    }
    const submittedRevision = revision;
    void workWithDraft('solve', {
      engine,
      revisitId:revisit?.id,
      hintLevel:mode === 'HINT' ? Number(input('hintLevel').value) : undefined,
      allowPaid:engine === 'CONNECTED' ? true : undefined,
    }, (data, {question}) => {
      if (submittedRevision === revision) present(question, data);
      else if (!data.localPreview) report('Lời giải đã được lưu trong Lịch sử.');
    }, 'Tutor đang xử lý câu hỏi…');
    input('allowPaid').checked = false;
  };

  for (const tab of panel.querySelectorAll('[data-tutor-mode]')) {
    tab.onclick = () => { selectMode(tab.dataset.tutorMode); report(); };
  }
  form.addEventListener('input', event => {
    const field = event.target.name;
    if (!['text','latex','sharedContext','work',...choices].includes(field)) return;
    const confirmation = field === 'work' ? 'work' : 'question';
    if (confirmation === 'question') revisit = null;
    editor(confirmation).querySelector('input').checked = false;
    invalidateDraft();
  });
  input('engine').onchange = updateConsent;
  input('hintLevel').onchange = () => { revision++; forgetResult(); };
  input('methodId').onchange = () => { revision++; forgetResult(); };

  for (const role of Object.keys(roles)) {
    const node = editor(role);
    node.querySelector('[data-tutor-remove]').onclick = () => {
      removeAttachment(role);
      invalidateDraft();
      report();
    };
    q('[data-tutor-file="' + role + '"]').onchange = event => {
      const file = event.target.files[0];
      event.target.value = '';
      if (!file) return;
      if (!attachmentTypes.includes(file.type) || file.size > 8 * 1024 * 1024) {
        report('Chọn ảnh PNG, JPEG hoặc WebP không quá 8 MB.', true);
        return;
      }
      setAttachment(role, {source:'IMAGE', blob:file, caption:file.name});
      report(input(roles[role]).value.trim() ? 'Ảnh đã được thêm. Hãy đối chiếu và sửa bản chép hiện có.' : '');
    };
    const read = node.querySelector('[data-tutor-read]');
    read.onclick = async () => {
      const image = attachment[role];
      if (!image || read.disabled) return;
      read.disabled = true;
      report('Đang nhận dạng chữ trên thiết bị…');
      try {
        const {readTutorImage} = await import('./tutor-ocr.js?v=vact-tutor-5');
        const raw = await readTutorImage(image.blob, signal);
        if (signal.aborted || attachment[role] !== image) return;
        if (!raw) {
          report('Chưa đọc được chữ từ ảnh. Hãy chép nội dung theo ảnh gốc.', true);
          return;
        }
        invalidateDraft();
        setRecognition(role, raw);
        report('Đối chiếu, chỉnh sửa rồi xác nhận bản chép trước khi giải.');
      } catch {
        if (!signal.aborted && attachment[role] === image) report('Chưa nhận dạng được ảnh. Bạn có thể chép và xác nhận thủ công.', true);
      } finally {
        if (attachment[role] === image) read.disabled = false;
      }
    };
  }

  async function refreshHistory(before) {
    const current = ++historyRevision;
    const startSession = session;
    historyList.textContent = 'Đang mở lịch sử…';
    try {
      const rows = await tutorRequest('history', {before}, signal);
      if (signal.aborted || current !== historyRevision || startSession !== session) return;
      historyList.replaceChildren();
      if (!rows?.length) {
        historyList.textContent = before ? 'Bạn đã xem hết lịch sử.' : 'Bạn chưa có câu hỏi nào trong lịch sử.';
        return;
      }
      const list = document.createElement('ul');
      list.className = 'vact-tutor-history-list';
      for (const row of rows) {
        const item = document.createElement('li');
        const text = document.createElement('strong');
        text.textContent = (row.question?.text || row.question?.latex || 'Câu hỏi đã lưu').slice(0, 180);
        const summary = document.createElement('p');
        summary.className = 'vact-tutor-small';
        summary.textContent = [modes[row.result?.solutionMode], row.attempt > 1 ? 'Lần làm ' + row.attempt : '',
          row.afterGuidance ? 'Làm lại sau khi xem hướng dẫn' : '', row.favorite ? 'Cần luyện lại' : '',
          row.affected ? 'Kiến thức nguồn đã thay đổi' : ''].filter(Boolean).join(' · ');
        const controls = document.createElement('div');
        controls.className = 'vact-tutor-actions';
        const note = document.createElement('textarea');
        note.value = row.note || '';
        note.rows = 2;
        note.maxLength = 500;
        note.setAttribute('aria-label', 'Ghi chú riêng cho câu hỏi');
        controls.append(button('Mở lời giải', () => {
          try {
            present(row.question, row.result, {...row, saved:true});
            showHistory(false);
            heading.focus({preventScroll:true});
          } catch (error) {
            report(error.message, true);
          }
        }), button('Lưu ghi chú', () => perform('edit', {id:row.id, note:note.value, favorite:row.favorite === true}, () => {
          row.note = note.value;
          if (shown?.id === row.id) shown.note = row.note;
          report('Đã lưu ghi chú.');
        })), button('Xóa khỏi lịch sử', () => {
          if (!window.confirm('Xóa câu hỏi và ghi chú này khỏi lịch sử của bạn?')) return;
          void perform('delete', {id:row.id}, () => {
            if (shown?.id === row.id) forgetResult();
            item.remove();
            if (!list.childElementCount) {
              if (before) historyList.textContent = 'Trang này không còn câu hỏi.';
              else if (rows.length < historyPageSize) historyList.textContent = 'Bạn chưa có câu hỏi nào trong lịch sử.';
            }
            report('Đã xóa mục đã chọn.');
          });
        }));
        item.append(text, summary);
        if (row.mistake) {
          const mistake = document.createElement('p');
          const resolved = () => row.mistake.resolutionStatus === 'RESOLVED';
          const update = () => {
            mistake.textContent = (resolved() ? 'Đã xem lại lỗi · ' : 'Cần xem lại · ') +
              (row.mistake.explanation || 'Kết quả bài làm chưa khớp.');
          };
          const resolve = button(resolved() ? 'Đánh dấu cần xem lại' : 'Đánh dấu đã xem lại', () => {
            const mistakeStatus = resolved() ? 'OPEN' : 'RESOLVED';
            void perform('edit', {id:row.id, note:note.value, favorite:row.favorite === true, mistakeStatus}, () => {
              row.note = note.value;
              row.mistake.resolutionStatus = mistakeStatus;
              resolve.textContent = resolved() ? 'Đánh dấu cần xem lại' : 'Đánh dấu đã xem lại';
              update();
            });
          });
          update();
          item.append(mistake);
          controls.append(resolve);
        }
        item.append(note, controls);
        list.append(item);
      }
      historyList.append(list);
      if (rows.length === historyPageSize) {
        historyList.append(button('Xem mục cũ hơn', () => refreshHistory(rows.at(-1).id)));
      }
    } catch (error) {
      if (!signal.aborted && current === historyRevision && startSession === session) historyList.textContent = error.message;
    }
  }

  historyButton.onclick = () => {
    const open = history.hidden;
    showHistory(open);
    report();
    if (open) void refreshHistory();
  };
  q('[data-tutor-reload]').onclick = () => refreshHistory();
  q('[data-tutor-use]').onclick = () => {
    if (!shown?.saved) return;
    const {id,question,result} = shown;
    selectMode(result.solutionMode);
    revisit = {id,question};
    for (const role of Object.keys(roles)) removeAttachment(role);
    for (const field of ['text','latex','sharedContext','work']) input(field).value = question[field] || '';
    if (!input('text').value && !input('latex').value) input('text').value = question.recognizedText || '';
    for (const letter of choices) input(letter).value = question.options?.[letter] || '';
    invalidateDraft();
    questionEditor.open = true;
    input('text').focus();
  };
  q('[data-tutor-return]').onclick = () => {
    forgetResult();
    questionEditor.open = true;
    input('text').focus();
  };
  q('[data-tutor-favorite]').onclick = () => {
    const item = shown;
    if (!item) return;
    void perform('edit', {id:item.id, favorite:!item.favorite, note:item.note}, () => {
      item.favorite = !item.favorite;
      if (shown === item) q('[data-tutor-favorite]').setAttribute('aria-pressed', String(item.favorite));
      report(item.favorite ? 'Đã đánh dấu câu cần luyện lại.' : 'Đã bỏ đánh dấu luyện lại.');
    });
  };
  q('[data-tutor-feedback-form]').onsubmit = event => {
    event.preventDefault();
    if (!shown?.id) return;
    const evidence = event.currentTarget;
    const fields = Object.fromEntries(new FormData(evidence));
    if (!fields.comment.trim()) return report('Mô tả vấn đề bạn gặp phải.', true);
    void perform('feedback', {id:shown.id, ...fields}, () => {
      evidence.reset();
      report('Đã gửi phản hồi để xem xét.');
    });
  };

  q('[data-tutor-download-verification]').onclick = () => {
    const id = shown?.id;
    if (id) void perform('verification-package', {id}, data => saveJson(data, 'tutor-python-' + id));
  };
  q('[data-tutor-report]').onchange = async event => {
    const file = event.target.files[0];
    event.target.value = '';
    const item = shown;
    if (!file || !item) return;
    try {
      if (file.size > parsedFileLimit) throw new Error('Báo cáo JSON vượt quá 512 KB.');
      const pythonReport = JSON.parse(await file.text());
      if (shown !== item || signal.aborted) return;
      void perform('verify', {id:item.id, report:pythonReport}, data => {
        if (shown === item && data?.verification) {
          item.result = {...item.result, verification:data.verification};
          present(item.question, item.result, item);
        }
        report('Đã đối chiếu báo cáo với câu hỏi đã lưu.');
      });
    } catch (error) {
      report(error instanceof SyntaxError ? 'Báo cáo Python phải là JSON hợp lệ.' : error.message, true);
    }
  };

  q('[data-tutor-packet]').onclick = () => {
    if (!manualPanel.hidden) void workWithDraft('packet', {}, data => saveJson(data, 'tutor-goi-ngu-canh'));
  };
  q('[data-tutor-copy]').onclick = () => {
    if (manualPanel.hidden) return;
    void workWithDraft('packet', {}, async data => {
      if (typeof data?.prompt !== 'string') throw new Error('Gói ngữ cảnh chưa có prompt dạng văn bản.');
      await navigator.clipboard.writeText(data.prompt);
      report('Đã sao chép prompt.');
    });
  };
  q('[data-tutor-import-button]').onclick = () => {
    if (manualPanel.hidden) return;
    try {
      const result = JSON.parse(q('[data-tutor-import]').value);
      const submittedRevision = revision;
      void workWithDraft('import', {result}, (data, {question}) => {
        q('[data-tutor-import]').value = '';
        if (submittedRevision === revision) present(question, data);
        else report('Lời giải đã được lưu trong Lịch sử.');
      });
    } catch {
      report('Dán lời giải ở định dạng JSON hợp lệ.', true);
    }
  };

  return {
    element:panel,
    setOpen(open, onClose) {
      panel.hidden = !open;
      closeButton.onclick = onClose;
      panel.onkeydown = event => {
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      };
      if (open) {
        heading.focus({preventScroll:true});
        void capabilities();
      }
    },
    addCrop(crop) {
      setAttachment(crop.role, crop);
      showHistory(false);
      report('Vùng đã chọn được giữ trong Tutor để bạn đối chiếu bản chép.');
      panel.scrollTop = 0;
    },
  };
}
