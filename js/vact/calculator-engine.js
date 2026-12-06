import * as math from '../vendor/mathjs-15.3.0.js';

const operations = {
  add: math.add, subtract: math.subtract, multiply: math.multiply, divide: math.divide,
  pow: math.pow, mod: math.mod, unaryMinus: math.unaryMinus, unaryPlus: value => value,
  factorial: value => {
    if (!Number.isInteger(value) || value < 0 || value > 170) throw new Error('Giai thừa chỉ nhận số nguyên từ 0 đến 170.');
    return math.factorial(value);
  },
};
const functions = {
  abs: math.abs, sqrt: math.sqrt, cbrt: math.cbrt, exp: math.exp, ln: math.log,
  log: (value, base = 10) => math.log(value, base), sinh: math.sinh, cosh: math.cosh, tanh: math.tanh,
  gcd: math.gcd, lcm: math.lcm, floor: math.floor, ceil: math.ceil, round: math.round,
  re: math.re, im: math.im, conj: math.conj, arg: math.arg,
  nCr: (n, r) => combinatorics(math.combinations, n, r),
  nPr: (n, r) => combinatorics(math.permutations, n, r),
  percent: value => math.divide(value, 100),
};
const trigonometric = {sin: math.sin, cos: math.cos, tan: math.tan, asin: math.asin, acos: math.acos, atan: math.atan};

function combinatorics(fn, n, r) {
  if (![n, r].every(Number.isInteger) || r < 0 || n < r || n > 1000) throw new Error('Cần 0 ≤ r ≤ n ≤ 1.000.');
  return fn(n, r);
}

export function parseExpression(input) {
  if (input.length > 240) throw new Error('Biểu thức tối đa 240 ký tự.');
  if (/\d+(?:\.\d+)?e[+-]?\d{4,}/i.test(input)) throw new Error('Số mũ quá lớn.');
  return math.parse(input.replace(/[×÷−π√]/g, symbol => ({'×':'*', '÷':'/', '−':'-', 'π':'pi', '√':'sqrt'})[symbol]));
}

function boundedFraction(value) {
  const limit = 10n ** 40n;
  if (value.n > limit || value.d > limit) throw new Error();
  return value;
}

function read(node, scope, angle, exact) {
  if (node.isParenthesisNode) return read(node.content, scope, angle, exact);
  if (node.isConstantNode && typeof node.value === 'number' && Number.isFinite(node.value)) {
    if (!exact) return node.value;
    if (Math.abs(node.value) > 1e12 || (node.value && Math.abs(node.value) < 1e-12)) throw new Error();
    return math.fraction(node.value.toString());
  }
  if (node.isSymbolNode && Object.hasOwn(scope, node.name)) {
    const value = scope[node.name];
    if (!exact) return value?.isFraction ? Number(value) : value;
    if (value?.isFraction) return value;
    if (typeof value === 'number' && Number.isSafeInteger(value)) return math.fraction(value);
    throw new Error();
  }
  if (node.isOperatorNode && Object.hasOwn(operations, node.fn)) {
    if (exact && !['add', 'subtract', 'multiply', 'divide', 'pow', 'unaryMinus', 'unaryPlus'].includes(node.fn)) throw new Error();
    const args = node.args.map(arg => read(arg, scope, angle, exact));
    if (node.fn === 'pow') {
      if (!exact) return math.pow(...args);
      const exponent = Number(args[1]);
      if (!Number.isInteger(exponent) || Math.abs(exponent) > 32) throw new Error();
      return boundedFraction(args[0].pow(exponent));
    }
    const result = operations[node.fn](...args);
    return exact ? boundedFraction(result) : result;
  }
  if (!exact && node.isFunctionNode && node.fn.isSymbolNode) {
    const name = node.name;
    const args = node.args.map(arg => read(arg, scope, angle, false));
    const scale = angle === 'DEG' ? Math.PI / 180 : 1;
    if (Object.hasOwn(trigonometric, name) && args.length === 1) {
      if (name.startsWith('a')) return math.divide(trigonometric[name](args[0]), scale);
      const radian = math.multiply(args[0],scale);
      if (typeof radian === 'number') {
        const quarter = angle === 'DEG' ? args[0] / 90 : radian / (Math.PI / 2);
        if (Number.isSafeInteger(quarter)) {
          const turn = (quarter % 4 + 4) % 4;
          if (name === 'sin') return [0, 1, 0, -1][turn];
          if (name === 'cos') return [1, 0, -1, 0][turn];
          if (turn % 2) throw new Error('Tang không xác định tại góc này.');
          return 0;
        }
      }
      return trigonometric[name](radian);
    }
    if (Object.hasOwn(functions, name)) {
      const arities = name === 'log' || name === 'round' ? [1, 2] : ['gcd','lcm','nCr','nPr'].includes(name) ? [2] : [1];
      if (arities.includes(args.length)) return functions[name](...args);
    }
  }
  throw new Error('Biểu thức hoặc hàm chưa hợp lệ.');
}

export function evaluateTree(tree, {angle = 'DEG', ans = 0, variables = {}, exact = false} = {}) {
  const value = read(tree, {pi: Math.PI, e: Math.E, i: math.complex(0, 1), Ans: ans, ...variables}, angle, exact);
  if (typeof value === 'number' && !Number.isFinite(value)
    || value?.isComplex && ![value.re, value.im].every(Number.isFinite)) throw new Error('Kết quả ngoài miền tính.');
  return value;
}

export function calculate(text, options) {
  const tree = parseExpression(text);
  const value = evaluateTree(tree, options);
  let exactValue;
  try { exactValue = evaluateTree(tree, {...options, exact:true}); } catch { /* Hàm lượng giác và số phức dùng số gần đúng. */ }
  let radical;
  if (tree.isFunctionNode && tree.name === 'sqrt' && tree.args.length === 1) {
    const n = evaluateTree(tree.args[0],options);
    if (Number.isInteger(n) && n > 1 && n <= 1e8 && !Number.isInteger(value)) {
      let reduced = n, outside = 1;
      for (let divisor = 2; divisor * divisor <= reduced; divisor++) {
        while (reduced % (divisor * divisor) === 0) {
          outside *= divisor;
          reduced /= divisor * divisor;
        }
      }
      radical = `${outside === 1 ? '' : outside}√${reduced}`;
    }
  }
  return {value, exactValue, radical};
}

export function displayNumber(value) {
  if (typeof value === 'number' && Object.is(value, -0)) return '0';
  if (value?.isComplex && value.im === 0) return displayNumber(value.re);
  return math.format(value, {precision: 12});
}

export function displayResult({value, exactValue, radical}, decimal) {
  if (!decimal && radical) return radical;
  const rational = exactValue?.isFraction ? exactValue.toFraction() : '';
  return !decimal && rational.includes('/') && rational.length <= 24 ? rational : displayNumber(value);
}

function numeric(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error('Chế độ này cần số thực hữu hạn.');
  return value;
}

function real(text, options) {
  return numeric(evaluateTree(parseExpression(text), options));
}

function values(text, options) {
  if (!text?.trim()) throw new Error('Hãy nhập dữ liệu.');
  return text.trim().split(/[;,\s]+/).map(part => real(part, options));
}

function rows(text, options) {
  return text.trim().split(/\r?\n/).map(line => values(line, options));
}

function matrix(text, options) {
  const result = rows(text, options);
  if (result.length > 4 || result[0].length > 4 || result.some(row => row.length !== result[0].length)) {
    throw new Error('Ma trận cần các hàng bằng nhau và tối đa 4 × 4.');
  }
  return result;
}

function polynomialRoots(coefficients) {
  const c = [...coefficients];
  while (c.length && c[0] === 0) c.shift();
  if (c.length < 2 || c.length > 5) throw new Error('Nhập hệ số của đa thức bậc 1 đến 4.');
  const n = c.length - 1;
  if (n === 1) return [-c[1] / c[0]];
  if (n === 2) {
    const [a,b,d] = c;
    const discriminant = b * b - 4 * a * d;
    if (discriminant === 0) return [-b / (2 * a)];
    if (discriminant > 0) {
      const q = -(b + (b < 0 ? -1 : 1) * Math.sqrt(discriminant)) / 2;
      return [q / a, d / q];
    }
    return [1,-1].map(sign => math.complex(-b / (2*a), sign * Math.sqrt(-discriminant) / (2*a)));
  }
  const companion = Array.from({length:n}, (_, row) =>
    Array.from({length:n}, (_, col) => row === 0 ? -c[col+1] / c[0] : col === row-1 ? 1 : 0));
  return math.eigs(companion, {eigenvectors:false}).values;
}

function formatLines(list) { return list.map(displayNumber).join('  ·  '); }
function fmtLines(prefix, list) { return list.map((value, index) => `${prefix}${index+1} = ${displayNumber(value)}`).join('\n'); }

function equation(text, op, options) {
  if (op === 'poly') return fmtLines('x', polynomialRoots(values(text, options)));
  const augmented = rows(text, options);
  const n = augmented.length;
  if (n < 2 || n > 4 || augmented.some(row => row.length !== n+1)) {
    throw new Error('Hệ 2–4 ẩn cần mỗi hàng gồm các hệ số và vế phải.');
  }
  return fmtLines('x', math.lusolve(augmented.map(row => row.slice(0,-1)), augmented.map(row => row[n])).flat());
}

function table(text, options) {
  const [expression, range] = text.trim().split(/\r?\n/);
  const tree = parseExpression(expression);
  const [start, end, step = 1] = values(range, options);
  const count = Math.floor((end-start)/step + 1e-10) + 1;
  if (!(step > 0) || count < 1 || count > 60) throw new Error('Bước phải dương, khoảng cần từ 1 đến 60 hàng.');
  return ['x     |     f(x)', ...Array.from({length:count}, (_, index) => {
    const x = start+index*step;
    return `${displayNumber(x)}     |     ${displayNumber(evaluateTree(tree,{...options,variables:{x}}))}`;
  })].join('\n');
}

function calculus(text, op, options) {
  const [expression, range] = text.trim().split(/\r?\n/);
  const sides = expression.split('=');
  if (sides.length > (op === 'solve' ? 2 : 1)) throw new Error('Biểu thức chưa hợp lệ.');
  const tree = parseExpression(sides.length === 2 ? `(${sides[0]})-(${sides[1]})` : expression);
  const f = x => numeric(evaluateTree(tree,{...options,variables:{x}}));
  const [a, b] = values(range, options);
  const derivative = x => {
    const h = 1e-5 * Math.max(1, Math.abs(x));
    return (f(x+h)-f(x-h))/(2*h);
  };
  if (op === 'derivative') return displayNumber(derivative(a));
  if (op === 'solve') {
    let x = a;
    for (let i = 0; i < 60 && Number.isFinite(x); i++) {
      const y = f(x), slope = derivative(x);
      if (y === 0 || Math.abs(y) <= 1e-12 && Math.abs(y/slope) <= 1e-9) return `x ≈ ${displayNumber(x)}`;
      if (!slope) break;
      x -= y/slope;
    }
    throw new Error('Chưa tìm được nghiệm gần giá trị ban đầu. Hãy thử một giá trị khác.');
  }
  if (!Number.isFinite(b)) throw new Error('Tích phân cần đủ hai cận.');
  const simpson = segments => {
    const width = (b-a)/segments;
    let total = f(a)+f(b);
    for (let i = 1; i < segments; i++) total += (i % 2 ? 4 : 2)*f(a+i*width);
    return total*width/3;
  };
  let previous = simpson(16);
  for (let n = 32; n <= 2048; n *= 2) {
    const current = simpson(n);
    if (Math.abs(current-previous) <= 1e-10*Math.max(1,Math.abs(current))) return `≈ ${displayNumber(current)}`;
    previous = current;
  }
  throw new Error('Tích phân chưa hội tụ với khoảng đã nhập.');
}

function statistics(text, op, options) {
  if (op === 'one') {
    const data = values(text, options);
    return `n = ${data.length}\nx̄ = ${displayNumber(math.mean(data))}\nσ = ${displayNumber(math.std(data,'uncorrected'))}\ns = ${data.length > 1 ? displayNumber(math.std(data)) : '—'}\nTrung vị = ${displayNumber(math.median(data))}\nMin / Max = ${formatLines([math.min(data), math.max(data)])}`;
  }
  const paired = rows(text, options);
  if (paired.length < 2 || paired.some(row => row.length !== 2)) throw new Error('Nhập ít nhất hai cặp x, y, mỗi cặp một dòng.');
  const xs = paired.map(([x]) => x), ys = paired.map(([,y]) => y);
  const mx = math.mean(xs), my = math.mean(ys);
  const xx = xs.reduce((sum,x) => sum+(x-mx)**2,0);
  const yy = ys.reduce((sum,y) => sum+(y-my)**2,0);
  const xy = xs.reduce((sum,x,i) => sum+(x-mx)*(ys[i]-my),0);
  if (!xx) throw new Error('Các giá trị x phải khác nhau.');
  const slope = xy/xx;
  return `a = ${displayNumber(my-slope*mx)}\nb = ${displayNumber(slope)}\nr = ${yy ? displayNumber(xy/Math.sqrt(xx*yy)) : '—'}`;
}

function distribution(text, op, options) {
  if (op === 'normal') {
    const [low, high, mean, sd] = values(text, options);
    if (low > high || !Number.isFinite(mean) || !(sd > 0)) throw new Error('Cần cận dưới, cận trên, trung bình và độ lệch chuẩn dương.');
    return displayNumber((math.erf((high-mean)/(sd*Math.SQRT2))-math.erf((low-mean)/(sd*Math.SQRT2)))/2);
  }
  const [k, n, p] = values(text, options);
  if (!Number.isInteger(k) || k < 0 || k > 1000) throw new Error('k phải là số nguyên từ 0 đến 1.000.');
  if (op === 'binom') {
    if (!Number.isInteger(n) || n < k || n > 1000 || !(p >= 0 && p <= 1)) throw new Error('Cần 0 ≤ k ≤ n ≤ 1.000 và 0 ≤ p ≤ 1.');
    return displayNumber(math.combinations(n,k)*p**k*(1-p)**(n-k));
  }
  if (!(n > 0)) throw new Error('λ phải dương.');
  const logFactorial = Array.from({length:k},(_,i)=>Math.log(i+1)).reduce((sum, term)=>sum+term,0);
  return displayNumber(Math.exp(k*Math.log(n)-n-logFactorial));
}

function baseConversion(text, op) {
  const base = Number(op);
  const pattern = {2:/^[01]+$/, 8:/^[0-7]+$/, 10:/^\d+$/, 16:/^[\da-f]+$/i}[base];
  const digits = text.trim().replace(/^-/,'');
  if (!pattern?.test(digits) || digits.length > 64) throw new Error('Số không hợp lệ trong hệ cơ số đã chọn.');
  const value = BigInt({2:'0b',8:'0o',10:'',16:'0x'}[base]+digits)*(text.trim().startsWith('-')?-1n:1n);
  return [2,8,10,16].map(radix => `${{2:'BIN',8:'OCT',10:'DEC',16:'HEX'}[radix]}  ${value.toString(radix).toUpperCase()}`).join('\n');
}

function inequality(text, op, options) {
  const c = values(text,options);
  const roots = polynomialRoots(c).flatMap(root => typeof root === 'number' ? [root] : Math.abs(root.im) < 1e-9 ? [root.re] : [])
    .sort((a,b)=>a-b).filter((root,i,list)=>!i || Math.abs(root-list[i-1])>1e-8*Math.max(1,Math.abs(root)));
  const boundaries = [-Infinity,...roots, Infinity];
  const intervals = [];
  const greater = op.startsWith('>');
  const inclusive = op.endsWith('=');
  for (let i=0; i<boundaries.length-1; i++) {
    const [l,r] = boundaries.slice(i,i+2);
    const x = Number.isFinite(l) && Number.isFinite(r) ? l+(r-l)/2
      : Number.isFinite(l) ? l+Math.max(1,Math.abs(l))*2 : Number.isFinite(r) ? r-Math.max(1,Math.abs(r))*2 : 0;
    const sign = c.reduce((sum,coefficient)=>sum*x+coefficient,0);
    if (greater ? sign>0 : sign<0) {
      if (inclusive && intervals.at(-1)?.[1] === l) intervals.at(-1)[1] = r;
      else intervals.push([l,r]);
    }
  }
  const parts = intervals.map(([l,r]) => `${inclusive && Number.isFinite(l) ? '[' : '('}${Number.isFinite(l) ? displayNumber(l) : '−∞'}; ${Number.isFinite(r) ? displayNumber(r) : '+∞'}${inclusive && Number.isFinite(r) ? ']' : ')'}`);
  if (inclusive) for (const root of roots) if (!intervals.some(([l,r])=>l<=root && root<=r)) parts.push(`{${displayNumber(root)}}`);
  return parts.join(' ∪ ') || 'Vô nghiệm';
}

export function calculateMode(mode, op, text, options) {
  if (text.length > 2000) throw new Error('Dữ liệu tối đa 2.000 ký tự.');
  switch (mode) {
    case 'equation': return equation(text,op,options);
    case 'calculus': return calculus(text,op,options);
    case 'table': return table(text,options);
    case 'statistics': return statistics(text,op,options);
    case 'distribution': return distribution(text,op,options);
    case 'base': return baseConversion(text,op);
    case 'inequality': return inequality(text,op,options);
    case 'ratio': {
      const [a,b,c] = values(text,options);
      if (!a || !b || !Number.isFinite(c)) throw new Error('Nhập a, b, c với a và b khác 0.');
      return `x = ${displayNumber(b*(c/a))}`;
    }
    case 'matrix': {
      const [a,b] = text.trim().split(/\r?\n\s*\r?\n/);
      const value = matrix(a,options);
      const result = op === 'det' ? math.det(value) : op === 'inv' ? math.inv(value)
        : op === 'transpose' ? math.transpose(value) : math.multiply(value,matrix(b ?? '',options));
      return Array.isArray(result) ? result.map(formatLines).join('\n') : displayNumber(result);
    }
    case 'vector': {
      const [a,b] = rows(text,options);
      if (a.length > 3 || a.length < 2 || (op !== 'norm' && a.length !== b?.length)) throw new Error('Cần vectơ 2 hoặc 3 chiều cùng kích thước.');
      if (op === 'cross' && a.length !== 3) throw new Error('Tích có hướng cần hai vectơ 3 chiều.');
      const result = op === 'norm' ? math.norm(a) : op === 'dot' ? math.dot(a,b) : math.cross(a,b);
      return Array.isArray(result) ? formatLines(result) : displayNumber(result);
    }
    default: throw new Error('Chế độ chưa hợp lệ.');
  }
}
