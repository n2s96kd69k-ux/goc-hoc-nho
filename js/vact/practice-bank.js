import {getCurrentUser} from '../cloud.js';
import {escapeHtml as esc} from '../utils.js';
import {dialog,status} from '../research/ui.js';
import {renderBlockContent,renderQuestionContent} from '../research/content-render.js?v=pdf-rebuild';

const endpoint = 'https://dark-tooth-7030.n2s96kd69k.workers.dev/api/research/practice';
const errorMessages = {
  unauthenticated:'Đăng nhập để mở kho luyện đề.',
  'not-found':'Bộ đề hoặc câu hỏi hiện không còn mở cho luyện tập.',
  'practice-not-found':'Bộ đề hoặc câu hỏi hiện không còn mở cho luyện tập.',
  'practice-too-large':'Bộ đề hiện vượt giới hạn số câu có thể mở.',
  'invalid-request':'Yêu cầu luyện tập chưa đúng định dạng.',
  'access-denied':'Tài khoản này chưa có quyền mở kho luyện đề.',
};

async function request(action, fields, signal) {
  const user = getCurrentUser();
  if (!user) throw Error(errorMessages.unauthenticated);
  const token = await user.getIdToken();
  if (user !== getCurrentUser()) throw Error('Phiên đăng nhập vừa thay đổi. Hãy mở lại kho luyện đề.');
  const timeout = AbortSignal.timeout(20000);
  let response;
  try {
    response = await fetch(endpoint,{
      method:'POST',cache:'no-store',headers:{Authorization:'Bearer ' + token,'Content-Type':'application/json'},
      body:JSON.stringify({...fields,action}),signal:AbortSignal.any([signal,timeout]),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw Error('Chưa kết nối được kho luyện đề. Hãy thử lại.');
  }
  const data = await response.json().catch(()=>null);
  if (user !== getCurrentUser()) throw Error('Phiên đăng nhập vừa thay đổi. Hãy mở lại kho luyện đề.');
  if (!response.ok || !data?.ok) {
    const code = data?.error;
    const fallback = response.status===401 ? errorMessages.unauthenticated
      : response.status===404 ? errorMessages['not-found'] : 'Chưa tải được nội dung luyện đề. Hãy thử lại.';
    throw Error(Object.hasOwn(errorMessages,code) ? errorMessages[code] : fallback);
  }
  return data.result;
}

const idOf = row=>row.id || row.question_id;
const answered = value=>Array.isArray(value) ? value.length > 0 : Boolean(value?.trim());
const actionButton = (label, action, primary = false) => '<button type="button" class="btn btn-sm btn-' +
  (primary ? 'primary' : 'soft') + '" data-bank-action="' + action + '">' + esc(label) + '</button>';

function heading(text, level = 'h3') {
  return Object.assign(document.createElement(level),{textContent:text,tabIndex:-1});
}

function solution(item, response, submitted) {
  item.replaceChildren();
  if (!response) return;
  const label = response.correct === null ? 'Câu này chưa có đáp án để chấm.'
    : response.correct ? 'Trả lời đúng.' : answered(submitted) ? 'Trả lời chưa đúng.' : 'Bạn chưa trả lời.';
  const mark = Object.assign(document.createElement('p'),{className:'vact-bank-mark',textContent:label});
  item.append(mark);
  for (const [title,text] of [['Đáp án',response.correct_answer],['Lời giải tham khảo',response.reference_solution]]) {
    if (!text) continue;
    const body = document.createElement('div');
    body.className = 'question-content-blocks';
    item.append(heading(title,'h4'),body);
    void renderBlockContent(body,[{type:'text',text}]);
  }
}

export function bindBankPractice(trigger,root,routeSignal) {
  trigger.addEventListener('click',()=>openBankPractice(root,routeSignal),{signal:routeSignal});
}

function openBankPractice(root, routeSignal) {
  const controller = new AbortController();
  const signal = AbortSignal.any([routeSignal,controller.signal]);
  const node = dialog(root,'Luyện đề V-ACT','<div class="vact-bank-content" data-bank-content></div>',()=>controller.abort());
  node.classList.add('vact-bank-dialog');
  routeSignal.addEventListener('abort',()=>node.close(),{once:true,signal:controller.signal});
  const container = node.querySelector('[data-bank-content]');
  const notice = node.querySelector('.research-status');
  let attempt;

  function startBusy(message) {
    container.setAttribute('aria-busy','true');
    status(notice,message);
  }

  function doneBusy(error) {
    container.removeAttribute('aria-busy');
    status(notice,error || '',Boolean(error));
  }

  function bind(action, handler, view = container) {
    const button = view.querySelector('[data-bank-action="' + action + '"]');
    if (button) button.onclick = handler;
    return button;
  }

  async function catalog() {
    attempt = null;
    container.replaceChildren();
    startBusy('Đang tải kho luyện đề…');
    try {
      const exams = await request('catalog',{},signal);
      if (signal.aborted) return;
      doneBusy();
      if (!exams.length) {
        container.textContent = 'Chưa có bộ đề nào được mở cho luyện tập.';
        return;
      }
      container.innerHTML = '<ul class="vact-bank-catalog">' + exams.map((exam,index)=>'<li>' +
        '<div><strong>' + esc(exam.title) + '</strong>' + (exam.exam_year ? '<small>' + esc(exam.exam_year) + '</small>' : '') + '</div>' +
        '<div class="vact-bank-actions">' + actionButton('Luyện từng câu','practice-' + index) +
        actionButton('Thi thử','mock-' + index,true) + '</div></li>').join('') + '</ul>';
      exams.forEach((exam,index)=>{
        bind('practice-' + index,()=>start(exam.id,false));
        bind('mock-' + index,()=>start(exam.id,true));
      });
    } catch (error) {
      if (signal.aborted) return;
      container.innerHTML = actionButton('Thử lại','retry');
      bind('retry',catalog);
      doneBusy(error.message);
    }
  }

  async function start(examId,mock) {
    if (container.hasAttribute('aria-busy')) return;
    startBusy('Đang mở bộ đề…');
    try {
      const exam = await request('exam',{examId},signal);
      if (signal.aborted) return;
      doneBusy();
      if (!exam.questions.length) {
        status(notice,'Bộ đề chưa có câu hỏi được mở cho luyện tập.');
        return;
      }
      attempt = {exam, mock, index:0, answers:new Map(), marked:new Map(), assets:new Map(), submitted:false};
      showQuestion(true);
    } catch (error) {
      if (!signal.aborted) doneBusy(error.message);
    }
  }

  function loadAsset(session,questionId,assetId) {
    if (!session.assets.has(assetId)) {
      const file = request('asset',{examId:session.exam.id,questionId,assetId},signal).catch(error=>{
        session.assets.delete(assetId);
        throw error;
      });
      session.assets.set(assetId,file);
    }
    return session.assets.get(assetId);
  }

  function answerControl(session,row,current,setValue) {
    const multi = row.question_type === 'multi_choice';
    return letter=>{
      const input = Object.assign(document.createElement('input'),{
        type:multi ? 'checkbox' : 'radio',name:'vact-bank-option',value:letter,
        checked:multi ? (current || []).includes(letter) : current === letter,
      });
      if (session.submitted || session.marked.has(idOf(row))) input.disabled = true;
      input.onchange = ()=>{
        if (!multi) setValue(letter);
        else {
          const selected = new Set(session.answers.get(idOf(row)) || []);
          if (input.checked) selected.add(letter);
          else selected.delete(letter);
          setValue([...selected].sort());
        }
      };
      const label = Object.assign(document.createElement('label'),{className:'question-option-control'});
      label.append(input,document.createTextNode(' ' + letter + '.'));
      return label;
    };
  }

  function showQuestion(focus = false) {
    const session = attempt;
    const {exam,index,mock,submitted} = session;
    const row = exam.questions[index];
    const questionId = idOf(row);
    const reviewed = session.marked.get(questionId);
    const current = session.answers.get(questionId);
    const freeform = row.question_type === 'fill' || row.question_type === 'true_false' ||
      !Object.values(row.option_blocks || {}).some(blocks=>blocks.length);
    const options = exam.questions.map((question,i)=>'<option value="' + i + '"' + (index===i ? ' selected' : '') +
      '>Câu ' + esc(question.question_number || String(i+1)) + '</option>').join('');
    container.innerHTML = '<div class="vact-bank-actions" data-bank-nav>' + actionButton('Bộ đề','catalog') +
      '<label class="vact-bank-jump">Chuyển câu <select data-bank-index>' + options + '</select></label>' +
      '<small data-bank-progress></small></div><article data-bank-question><div data-bank-question-body></div>' +
      (freeform ? '<label class="field"><span>Câu trả lời của bạn</span><input data-bank-input type="text" maxlength="160"' +
        (row.question_type === 'true_false' ? ' placeholder="Ví dụ Đ, S, Đ, S"' : '') + '></label>' : '') +
      '<div class="vact-bank-solution" data-bank-solution></div></article><div class="vact-bank-actions">' +
      actionButton('Câu trước','previous') + actionButton('Câu sau','next') +
      (submitted ? actionButton('Tổng kết','results',true) : mock ? actionButton('Nộp bài','submit',true)
        : actionButton('Kiểm tra câu này','check',true)) + '</div>';
    const title = heading((mock ? 'Thi thử · ' : 'Luyện từng câu · ') + exam.title);
    const number = heading('Câu ' + (row.question_number || String(index+1)),'h4');
    const question = container.querySelector('[data-bank-question]');
    question.prepend(number);
    container.prepend(title);
    const check = bind('check',()=>grade(false));
    const updateProgress = ()=>{
      container.querySelector('[data-bank-progress]').textContent = 'Đã trả lời ' + [...session.answers.values()].filter(answered).length + '/' + exam.questions.length;
      if (check) check.disabled = Boolean(reviewed) || !answered(session.answers.get(questionId));
    };
    const setValue = value=>{
      if (answered(value)) session.answers.set(questionId,value);
      else session.answers.delete(questionId);
      updateProgress();
    };
    const input = container.querySelector('[data-bank-input]');
    if (input) {
      input.value = current || '';
      input.disabled = submitted || Boolean(reviewed);
      input.oninput = ()=>setValue(input.value);
    }
    void renderQuestionContent(question.querySelector('[data-bank-question-body]'),row,{
      shared:row.group,loadAsset:assetId=>loadAsset(session,questionId,assetId),
      optionControl:freeform ? undefined : answerControl(session,row,current,setValue),
    });
    solution(question.querySelector('[data-bank-solution]'),reviewed,current);
    const go = next=>{
      session.index = next;
      doneBusy();
      showQuestion(true);
    };
    container.querySelector('[data-bank-index]').onchange = event=>go(Number(event.target.value));
    bind('catalog',catalog);
    bind('previous',()=>go(index-1)).disabled = !index;
    bind('next',()=>go(index+1)).disabled = index===exam.questions.length-1;
    bind('submit',()=>grade(true));
    bind('results',showResults);
    updateProgress();
    if (focus) number.focus({preventScroll:true});
  }

  async function grade(mock) {
    if (container.hasAttribute('aria-busy')) return;
    const session = attempt;
    const questionId = idOf(session.exam.questions[session.index]);
    const answers = mock ? Object.fromEntries(session.answers) : {[questionId]:session.answers.get(questionId)};
    const controls = [...container.querySelectorAll('button,input,select')].filter(control=>!control.disabled);
    controls.forEach(control=>{ control.disabled = true; });
    container.inert = true;
    startBusy('Đang chấm bài…');
    try {
      const result = await request('grade',{examId:session.exam.id,answers,...(!mock && {questionId})},signal);
      if (signal.aborted) return;
      result.items.forEach(item=>session.marked.set(item.questionId,item));
      doneBusy();
      if (mock) {
        session.submitted = true;
        session.score = result;
        showResults();
      } else showQuestion(true);
    } catch (error) {
      if (!signal.aborted) doneBusy(error.message);
    } finally {
      container.inert = false;
      controls.forEach(control=>{ control.disabled = false; });
    }
  }

  function showResults() {
    const {exam,score,marked} = attempt;
    container.innerHTML = '<div class="vact-bank-actions">' + actionButton('Bộ đề','catalog') +
      actionButton('Làm lại','restart') + '</div><ul class="vact-bank-summary">' + exam.questions.map((row,index)=>{
        const result = marked.get(idOf(row));
        const outcome = result?.correct === null ? 'Chưa có đáp án chấm' : result?.correct ? 'Đúng' : 'Chưa đúng';
        return '<li>' + actionButton('Câu ' + (row.question_number || String(index+1)),'review-' + index) +
          '<span>' + esc(outcome) + '</span></li>';
      }).join('') + '</ul>';
    const title = heading('Kết quả thi thử · ' + exam.title);
    const summary = Object.assign(document.createElement('p'),{
      textContent:'Trả lời đúng ' + score.correct + '/' + score.total + ' câu có đáp án.',
    });
    container.prepend(title,summary);
    bind('catalog',catalog);
    bind('restart',()=>start(exam.id,true));
    exam.questions.forEach((_,index)=>bind('review-' + index,()=>{
      attempt.index = index;
      showQuestion(true);
    }));
    title.focus({preventScroll:true});
  }

  void catalog();
}
