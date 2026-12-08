const verdicts = {correct:'Đúng', incorrect:'Sai', missing:'Chưa có đáp án', unclear:'Chưa đủ dữ kiện'};

const subjects = {
  math:'Toán học', vietnamese:'Tiếng Việt', english:'Tiếng Anh',
  logic:'Logic', science:'Khoa học', other:'Chủ đề khác',
};

const mathSymbols = {
  times:'×', cdot:'·', div:'÷', pm:'±', le:'≤', leq:'≤', ge:'≥', geq:'≥',
  ne:'≠', neq:'≠', approx:'≈', pi:'π', theta:'θ', alpha:'α', beta:'β', infty:'∞',
  to:'→', Rightarrow:'⇒', angle:'∠', circ:'°', quad:' ', qquad:' ',
};

export function cleanExerciseText(value) {
  return String(value || '')
    .replace(/\\(?:\(|\)|\[|\])/g, '')
    .replace(/\$\$?([^$]+)\$\$?/g, '$1')
    .replace(/\\(?:left|right)(?=[\s()[\]{}|])/g, '')
    .replace(/\\(?:boxed|text|mathrm)\{([^{}]*)\}/g, '$1')
    .replace(/\\(?:dfrac|tfrac|frac)\{([^{}]*)\}\{([^{}]*)\}/g, (_, n, d) =>
      [n,d].map(part => /^[\p{L}\p{N}]+$/u.test(part) ? part : '(' + part + ')').join('⁄'))
    .replace(/\\sqrt\{([^{}]*)\}/g, '√($1)')
    .replace(/\\boxed\{([^{}]*)\}/g, '$1')
    .replace(/\\([a-z]+)\b/gi, (original, command) => Object.hasOwn(mathSymbols, command) ? mathSymbols[command] : original)
    .replace(/\^\{([0-9+-]+)\}/g, (_, power) => [...power].map(character => '⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻'['0123456789+-'.indexOf(character)]).join(''))
    .replace(/\\([ ,;!])/g, ' ')
    .replace(/^\s*```(?:json|latex|tex|markdown)?\s*$|^\s*#{1,6}\s+/gim, '')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__|`([^`]+)`/g, (_, bold, underline, code) => bold || underline || code)
    .replace(/[ \t]+\n/g, '\n')
    .trim();
}

export async function calculateBoardExercise(source, mode) {
  const equation = cleanExerciseText(source);
  if (equation.length > 120 || !/^[\d.()+×xX*÷/:=−\- \t]+$/.test(equation)) return null;
  const [left, right, ...rest] = equation.split('=').map(part => part.trim());
  if (!left || !/[+×xX*÷/:−\-]/.test(left.slice(1)) || rest.length || /[xX](?!\s*\d)/.test(equation)) return null;
  const normalize = part => part.replace(/[×xX]/g, '*').replace(/[:÷]/g, '/').replace(/−/g, '-').replace(/ /g, '');
  const {calculate, displayResult} = await import('./calculator-engine.js');
  try {
    const computed = calculate(normalize(left));
    if (!computed.exactValue) return null;
    const answer = displayResult(computed, false);
    const repeated = /^(\d{1,4})\s*[×xX*]\s*([2-5])$/.exec(left);
    const expression = left.replace(/[xX*]/g, '×');
    const steps = [repeated
      ? `${expression} = ${Array(Number(repeated[2])).fill(repeated[1]).join(' + ')} = ${answer}`
      : `${expression} = ${answer}`];
    let verdict = '';
    if (mode === 'check') {
      if (!right) {
        verdict = 'missing';
      } else {
        const submitted = calculate(normalize(right)).exactValue;
        if (!submitted) return null;
        verdict = computed.exactValue.equals(submitted) ? 'correct' : 'incorrect';
        if (verdict === 'incorrect') steps.unshift(`Đáp án đã viết là ${right}. Kết quả đúng là ${answer}.`);
      }
    }
    const topics = ['Số học'];
    const operations = [
      [/[+]/,'Phép cộng'], [/[-−]/,'Phép trừ'], [/[×xX*]/,'Phép nhân'], [/[÷:/]/,'Phép chia'],
    ];
    for (const [pattern, label] of operations) if (pattern.test(left.slice(1))) topics.push(label);
    return {problem:equation, answer, verdict, steps, classification:{
      subject:'math', form:'Tính giá trị biểu thức', topics:topics.slice(0,3), outsideVact:false,
    }};
  } catch {
    return null;
  }
}

function plainExercise(text) {
  const lines = cleanExerciseText(text).split(/\n+/).map(line => line.trim()).filter(Boolean);
  const answer = lines.find(line => /^(?:[-•]\s*)?(?:Đáp án|Kết quả)\s*:/i.test(line));
  return {
    answer: answer?.replace(/^[^:]+:\s*/, '') || '',
    steps: lines.filter(line => line !== answer).map(line => line.replace(/^[-•]\s+/, '')),
  };
}

export async function readExerciseResult(result, mode) {
  if (!result?.exercise?.items?.length) {
    return result?.text ? [plainExercise(result.text)] : [];
  }
  return Promise.all(result.exercise.items.map(async item =>
    (item.problem && await calculateBoardExercise(item.problem, mode)) || item
  ));
}

function resultElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = cleanExerciseText(text);
  return element;
}

function appendClassification(card, classification) {
  const subject = classification?.subject;
  if (!Object.hasOwn(subjects,subject)) return;
  const details = resultElement('div','vact-solution-classification');
  const label = [subjects[subject], classification.form].filter(Boolean).join(' · ');
  const identity = resultElement('p','vact-solution-identity');
  identity.append(resultElement('span','','Nhận diện dạng bài'), resultElement('strong','',label));
  details.append(identity);
  const topics = classification.outsideVact
    ? ['Ngoài phạm vi V-ACT', ...(classification.topics || [])]
    : classification.topics || [];
  if (topics.length) {
    const list = resultElement('ul','vact-solution-topics');
    list.setAttribute('aria-label','Chủ đề');
    for (const topic of new Set(topics)) {
      const tag = resultElement('li','',topic);
      if (topic === 'Ngoài phạm vi V-ACT') tag.dataset.outside = '';
      list.append(tag);
    }
    details.append(list);
  }
  card.append(details);
}

export function showExerciseItems(container, items, mode) {
  const cards = items.map((item, index) => {
    const card = resultElement('article', 'vact-solution-card');
    const lead = resultElement('div', 'vact-solution-lead');
    if (item.problem) lead.append(resultElement('p', 'vact-solution-problem', item.problem));
    if (mode === 'check' && Object.hasOwn(verdicts, item.verdict)) {
      const badge = resultElement('span', 'vact-solution-verdict', verdicts[item.verdict]);
      badge.dataset.verdict = item.verdict;
      lead.append(badge);
    }
    if (lead.childElementCount) card.append(lead);
    if (item.answer) {
      const answer = resultElement('div', 'vact-solution-answer');
      answer.append(resultElement('span', '', 'Đáp án'), resultElement('strong', '', item.answer));
      card.append(answer);
    }
    appendClassification(card,item.classification);
    if (item.steps?.length) {
      const steps = resultElement('ol', 'vact-solution-steps');
      for (const [stepIndex, text] of item.steps.entries()) {
        const step = resultElement('li', '', text);
        step.style.animationDelay = Math.min(360, index * 65 + stepIndex * 65) + 'ms';
        steps.append(step);
      }
      card.append(steps);
    }
    card.style.animationDelay = Math.min(240, index * 65) + 'ms';
    return card;
  });
  container.replaceChildren(...cards);
}
