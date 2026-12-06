export const sections = {
  vi: { label: 'Tiếng Việt', tone: 'peach' },
  en: { label: 'Tiếng Anh', tone: 'sky' },
  math: { label: 'Toán học', tone: 'matcha' },
  science: { label: 'Tư duy khoa học', tone: 'lavender' },
};
export const kinds = { tip: 'Mẹo', method: 'Phương pháp' };

export const contentFields = [
  {name: 'title', label: 'Tên mục', max: 120},
  {name: 'type', label: 'Dạng câu', max: 80},
  {name: 'recognition', label: 'Dấu hiệu nhận biết', max: 700, rows: 2},
  {name: 'stepsText', label: 'Cách làm nhanh', max: 2400, rows: 4, placeholder: 'Mỗi dòng là một bước'},
  {name: 'conditions', label: 'Điều kiện áp dụng', max: 700, rows: 2},
  {name: 'mistakes', label: 'Lỗi dễ gặp', max: 700, rows: 2},
  {name: 'exampleQuestion', label: 'Đề bài ví dụ', max: 1400, rows: 3},
  {name: 'exampleStepsText', label: 'Các bước giải ví dụ', max: 2400, rows: 4, placeholder: 'Mỗi dòng là một bước'},
  {name: 'exampleAnswer', label: 'Đáp án ví dụ', max: 500, rows: 2},
];

export function validateContent(values) {
  if (!Object.hasOwn(sections, values.section) || !Object.hasOwn(kinds, values.kind)) {
    throw new Error('Chọn phần thi và loại nội dung hợp lệ.');
  }
  const entry = {section: values.section, kind: values.kind};
  for (const {name, label, max} of contentFields) {
    const value = typeof values[name] === 'string' ? values[name].trim() : '';
    if (!value || value.length > max) throw new Error(`${label} cần từ 1 đến ${max} ký tự.`);
    entry[name] = value;
  }
  return entry;
}

export function toCatalogItem(data) {
  const content = validateContent(data);
  const {stepsText, exampleQuestion, exampleStepsText, exampleAnswer, ...item} = content;
  const toSteps = text => text.split(/\r?\n/).map(step => step.trim()).filter(Boolean);
  return {
    ...item,
    steps: toSteps(stepsText),
    example: {question: exampleQuestion, steps: toSteps(exampleStepsText), answer: exampleAnswer},
  };
}
