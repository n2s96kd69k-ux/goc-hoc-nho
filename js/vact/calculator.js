import { calculate, calculateMode, displayResult, displayNumber, evaluateTree, parseExpression } from './calculator-engine.js?v=vact-workbench';

const modes = {
  scientific: ['Tính khoa học'],
  equation: ['Phương trình', [
    ['poly','Đa thức bậc 1–4','Các hệ số theo bậc giảm dần.','1 -5 6'],
    ['system','Hệ tuyến tính 2–4 ẩn','Mỗi dòng gồm các hệ số rồi đến vế phải.','2 1 5\n1 -1 1'],
  ]],
  calculus: ['Đạo hàm, tích phân và SOLVE', [
    ['derivative','Đạo hàm tại một điểm','Biểu thức theo x ở dòng đầu, giá trị x ở dòng hai.','x^2\n3'],
    ['integral','Tích phân xác định','Biểu thức theo x ở dòng đầu, hai cận ở dòng hai.','x^2\n0 3'],
    ['solve','Tìm nghiệm gần đúng','Phương trình theo x ở dòng đầu, giá trị khởi đầu ở dòng hai.','x^2=2\n1'],
  ]],
  table: ['Bảng giá trị', [['table','f(x)','Biểu thức theo x ở dòng đầu. Dòng hai gồm điểm đầu, điểm cuối và bước.','x^2\n-2 2 1']]],
  matrix: ['Ma trận', [
    ['det','Định thức','Mỗi dòng là một hàng, các số cách nhau bằng dấu cách.','1 2\n3 4'],
    ['inv','Nghịch đảo','Nhập ma trận vuông.','1 2\n3 4'],
    ['transpose','Chuyển vị','Nhập các hàng của ma trận.','1 2 3\n4 5 6'],
    ['multiply','Nhân A × B','Cách hai ma trận bằng một dòng trống.','1 2\n3 4\n\n2 0\n0 2'],
  ]],
  vector: ['Vectơ', [
    ['dot','Tích vô hướng','Mỗi vectơ trên một dòng.','1 2 3\n4 5 6'],
    ['cross','Tích có hướng','Mỗi dòng gồm ba tọa độ.','1 0 0\n0 1 0'],
    ['norm','Độ dài','Nhập các tọa độ của một vectơ.','3 4'],
  ]],
  statistics: ['Thống kê', [
    ['one','Một biến','Nhập các giá trị cách nhau bằng dấu cách.','1 2 3 4 5'],
    ['regression','Hồi quy tuyến tính y = a + bx','Mỗi dòng là một cặp x, y.','1 3\n2 5\n3 7'],
  ]],
  distribution: ['Phân phối xác suất', [
    ['normal','Chuẩn P(a ≤ X ≤ b)','Nhập hai cận, trung bình và độ lệch chuẩn.','-1 1 0 1'],
    ['binom','Nhị thức P(X = k)','Nhập k, n, p. Dùng dấu chấm thập phân.','2 5 0.5'],
    ['poisson','Poisson P(X = k)','Nhập k, λ.','2 3'],
  ]],
  base: ['Hệ cơ số', [['10','DEC'],['2','BIN'],['8','OCT'],['16','HEX']].map(([value,label]) => [value,label,'Nhập một số nguyên theo hệ đã chọn.',value === '16' ? 'FF' : '10'])],
  inequality: ['Bất phương trình', ['>','>=','<','<='].map(sign => [sign,`f(x) ${sign} 0`,'Nhập hệ số của đa thức theo bậc giảm dần.','1 0 -1'])],
  ratio: ['Tỉ lệ', [['ratio','a : b = c : x','Nhập a, b, c để tìm x.','2 3 8']]],
  spreadsheet: ['Bảng tính'],
};

// [Phím chính, chuỗi nhập, phím SHIFT, chuỗi nhập của SHIFT]
const keys = [
  ['SHIFT'], ['DEG'], ['(', '('], [')', ')'], ['DEL'], ['AC'],
  ['√','sqrt(', '∛','cbrt('], ['x²','^2','x³','^3'], ['xʸ','^','1/x','^(-1)'],
  ['log','log(', '10ˣ','10^('], ['ln','ln(', 'eˣ','exp('], ['a/b','/','%', 'percent('],
  ['sin','sin(', 'sin⁻¹','asin('], ['cos','cos(', 'cos⁻¹','acos('], ['tan','tan(', 'tan⁻¹','atan('],
  ['nCr','nCr(', 'nPr','nPr('], ['π','π','e','e'], ['i','i','x!','!'],
  ['7','7'], ['8','8'], ['9','9'], ['÷','÷'], ['S⇔D'], ['STO'],
  ['4','4'], ['5','5'], ['6','6'], ['×','×'], ['RCL'], [',',','],
  ['1','1'], ['2','2'], ['3','3'], ['−','−'], ['Ans','Ans'], ['×10ˣ','e'],
  ['0','0'], ['.','.'], ['(−)','−'], ['+','+'], ['='],
];

const labels = {
  'SHIFT':'SHIFT', 'DEG':'Đổi DEG/RAD', 'DEL':'DEL', 'AC':'AC', 'STO':'Lưu kết quả vào M', 'RCL':'Gọi lại M',
  'S⇔D':'Đổi phân số và thập phân', '=':'Tính kết quả', '×10ˣ':'Nhập số mũ cơ số 10', 'a/b':'Nhập phân số',
};
const columns = 'ABCDE';
const cellNames = Array.from({length:8},(_,row)=>[...columns].map(col=>col+(row+1))).flat();

function spreadsheet(panel, angle) {
  panel.innerHTML = `
    <p class="small muted">Nhập số hoặc công thức như =A1+B1. Bấm Tính bảng để cập nhật.</p>
    <div class="vact-sheet-scroll">
      <table class="vact-sheet"><thead><tr><th></th>${[...columns].map(col=>`<th scope="col">${col}</th>`).join('')}</tr></thead>
      <tbody>${Array.from({length:8},(_,row)=>`<tr><th scope="row">${row+1}</th>${[...columns].map(col=>`<td><input aria-label="Ô ${col}${row+1}" data-cell="${col}${row+1}" maxlength="100" autocomplete="off"><span></span></td>`).join('')}</tr>`).join('')}</tbody></table>
    </div>
    <button type="button" class="btn btn-primary">Tính bảng</button>
    <p role="status" class="small muted"></p>`;
  const cells = new Map([...panel.querySelectorAll('[data-cell]')].map(input=>[input.dataset.cell,input]));
  panel.querySelector('button').onclick = () => {
    const cache = new Map(), visiting = new Set();
    function value(name) {
      if (cache.has(name)) return cache.get(name);
      if (visiting.has(name)) throw new Error('Tham chiếu vòng.');
      const text = cells.get(name).value.trim();
      if (!text) return 0;
      visiting.add(name);
      try {
        const source = text.replace(/^=/,'');
        const variables = Object.fromEntries((source.match(/\b[A-E][1-8]\b/g) || []).map(ref=>[ref,value(ref)]));
        const result = evaluateTree(parseExpression(source), {angle:angle(),variables});
        cache.set(name,result);
        return result;
      } finally {
        visiting.delete(name);
      }
    }
    let errors = 0;
    for (const name of cellNames) {
      const input = cells.get(name), result = input.nextElementSibling;
      try { result.textContent = input.value.trim() ? displayNumber(value(name)) : ''; }
      catch { result.textContent = 'Lỗi'; errors++; }
    }
    panel.querySelector('[role=status]').textContent = errors ? `${errors} ô có biểu thức sai hoặc tham chiếu vòng.` : 'Đã tính bảng.';
  };
}

export function mountCalculator(root) {
  root.innerHTML = `
    <div class="vact-calculator">
      <label class="field"><span>Chế độ tính</span>
        <select data-mode>${Object.entries(modes).map(([id,[name]])=>`<option value="${id}">${name}</option>`).join('')}</select>
      </label>
      <div class="vact-calc-scientific">
        <div class="vact-calc-display">
          <div class="vact-calc-indicators"><span data-angle>DEG</span><span data-shift hidden>SHIFT</span><span data-memory hidden>M</span></div>
          <input aria-label="Biểu thức" autocomplete="off" spellcheck="false" maxlength="240" placeholder="0">
          <output aria-label="Kết quả" aria-live="polite">0</output>
        </div>
        <div class="vact-calc-pad" role="group" aria-label="Bàn phím máy tính">
          ${keys.map(([key])=>`<button type="button" data-key="${key}" aria-label="${labels[key] || key}" ${key==='SHIFT'?'aria-pressed="false"':''}><small></small><span>${key}</span></button>`).join('')}
        </div>
      </div>
      <form class="vact-calc-mode" hidden>
        <label class="field" data-op-field><span>Phép tính</span><select data-op></select></label>
        <label class="field"><span>Dữ liệu</span><textarea rows="4" maxlength="2000" required></textarea></label>
        <p class="small muted" data-help></p>
        <div class="vact-calc-actions">
          <button type="submit" class="btn btn-primary">Tính</button>
          <button type="button" class="btn btn-soft" data-example>Thử ví dụ</button>
        </div>
        <pre role="status" aria-label="Kết quả chế độ" data-mode-result></pre>
      </form>
      <div class="vact-calc-spreadsheet" hidden></div>
    </div>`;
  const q = selector => root.querySelector(selector);
  const expression = q('.vact-calc-display input');
  const output = q('output');
  const pad = q('.vact-calc-pad');
  const scientific = q('.vact-calc-scientific');
  const modeSelect = q('[data-mode]');
  const modeForm = q('.vact-calc-mode');
  const opSelect = q('[data-op]');
  const data = q('textarea');
  const modeResult = q('[data-mode-result]');
  const sheet = q('.vact-calc-spreadsheet');
  const drafts = new Map();
  let shift = false, angle = 'DEG', decimal = false, fresh = false;
  let answer = 0, memory = 0, result, currentMode, operation;
  const options = () => ({angle, ans:answer, variables:{M:memory}});

  function paint() {
    q('[data-angle]').textContent = angle;
    q('[data-shift]').hidden = !shift;
    q('[data-memory]').hidden = memory === 0;
    keys.forEach(([key,, alternate], index) => {
      const button = pad.children[index];
      button.lastElementChild.textContent = key === 'DEG' ? angle : (shift && alternate ? alternate : key);
      button.firstElementChild.textContent = alternate ? (shift ? key : alternate) : '';
      if (alternate) button.setAttribute('aria-label', shift ? alternate : (labels[key] || key));
    });
    q('[data-key="SHIFT"]').setAttribute('aria-pressed', String(shift));
  }

  function equals() {
    try {
      result = calculate(expression.value.trim() || '0', options());
      answer = result.exactValue ?? result.value;
      output.textContent = displayResult(result, decimal);
      fresh = true;
    } catch (error) {
      result = null;
      output.textContent = error.message || 'Lỗi tính toán.';
    }
  }

  function edit(key, token) {
    expression.focus({preventScroll:true});
    const start = expression.selectionStart;
    const end = expression.selectionEnd;
    if (key === 'DEL') expression.setRangeText('', start === end ? Math.max(0,start-1) : start, end, 'end');
    else if (fresh && /^[+−×÷^!]/.test(token)) expression.value = `Ans${token}`;
    else if (fresh) expression.value = token;
    else if (expression.value.length-end+start+token.length <= 240) expression.setRangeText(token,start,end,'end');
    fresh = false;
  }

  pad.addEventListener('pointerdown', event => {
    if (event.target.closest('button') && document.activeElement === expression) event.preventDefault();
  });
  pad.addEventListener('click', event => {
    const button = event.target.closest('button');
    const index = [...pad.children].indexOf(button);
    if (index === -1) return;
    const [key,base,,secondary] = keys[index];
    if (key === 'SHIFT') shift = !shift;
    else {
      switch (key) {
        case '=': equals(); break;
        case 'AC': expression.value = ''; output.textContent = '0'; result = null; fresh = false; break;
        case 'DEG': angle = angle === 'DEG' ? 'RAD' : 'DEG'; break;
        case 'S⇔D': decimal = !decimal; if (result) output.textContent = displayResult(result,decimal); break;
        case 'STO': if (result) memory = answer; break;
        case 'RCL': edit(key,'M'); break;
        default: edit(key, shift && secondary ? secondary : base);
      }
      shift = false;
    }
    paint();
  });
  expression.addEventListener('input',()=>{ fresh = false; });
  expression.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === '=') { event.preventDefault(); equals(); }
  });

  function selectOperation() {
    const [value,,help,example] = modes[currentMode][1].find(([value])=>value === opSelect.value);
    operation = value;
    const draft = drafts.get(`${currentMode}:${operation}`);
    data.value = draft?.text || '';
    data.placeholder = example;
    q('[data-help]').textContent = help;
    modeResult.textContent = draft?.result || '';
  }

  function saveMode() {
    if (operation) drafts.set(`${currentMode}:${operation}`,{text:data.value,result:modeResult.textContent});
  }

  function selectMode() {
    saveMode();
    currentMode = modeSelect.value;
    operation = null;
    scientific.hidden = currentMode !== 'scientific';
    sheet.hidden = currentMode !== 'spreadsheet';
    const operations = modes[currentMode][1];
    modeForm.hidden = !operations;
    if (operations) {
      opSelect.replaceChildren(...operations.map(([id,name])=>new Option(name,id)));
      q('[data-op-field]').hidden = operations.length === 1;
      selectOperation();
    }
  }
  modeSelect.addEventListener('change',selectMode);
  opSelect.addEventListener('change',()=>{ saveMode(); selectOperation(); });
  q('[data-example]').onclick = () => { data.value = data.placeholder; data.focus(); };
  modeForm.addEventListener('submit',event=>{
    event.preventDefault();
    try { modeResult.textContent = calculateMode(currentMode,operation,data.value,options()); }
    catch (error) { modeResult.textContent = error.message || 'Lỗi tính toán.'; }
  });
  spreadsheet(sheet,()=>angle);
  selectMode();
  paint();
}
