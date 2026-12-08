import test from 'node:test';
import assert from 'node:assert/strict';
import { calculate, calculateMode, displayResult } from '../js/vact/calculator-engine.js';

test('scientific keys evaluate precedence, exact fractions, radians, roots and complex values', () => {
  const cases = [
    ['-2^2','-4'], ['2^-3','1/8'], ['1/3+1/6','1/2'], ['0.1+0.2','3/10'],
    ['sqrt(8)','2√2'], ['sqrt(-4)','2i'], ['nCr(10,3)','120'], ['nPr(5,2)','20'],
    ['sin(30)','0.5'], ['asin(0.5)','30'], ['5!','120'], ['log(8,2)','3'], ['2e3','2000'],
  ];
  for (const [expression, expected] of cases) assert.equal(displayResult(calculate(expression), false),expected,expression);
  assert.equal(displayResult(calculate('1/3+1/6'),true),'0.5');
  assert.equal(displayResult(calculate('sin(pi/6)',{angle:'RAD'}),false),'0.5');
  const ans = calculate('1/3').exactValue;
  assert.equal(displayResult(calculate('Ans+1/6',{ans}),false),'1/2');
  assert.ok(Math.abs(calculate('Ans+pi',{ans}).value-(1/3+Math.PI))<1e-12);
  assert.ok(Math.abs(calculate('sin(Ans)',{ans}).value-Math.sin(Math.PI/540))<1e-12);
  for (const expression of ['1/0','tan(90)','171!','a=3','[1,2]','round(1,2,3)']) {
    assert.throws(()=>calculate(expression),undefined,expression);
  }
});

test('advanced modes compute numeric results and validate invalid input', () => {
  const cases = [
    ['calculus','derivative','x^2\n3', /^6(?:\.0+\d*)?$/],
    ['calculus','integral','x^2\n0 3', '≈ 9'],
    ['calculus','solve','x^2=2\n1', /^x ≈ 1\.4142135623/],
    ['equation','system','2 1 5\n1 -1 1','x1 = 2\nx2 = 1'],
    ['matrix','multiply','1 2\n3 4\n\n2 0\n0 2','2  ·  4\n6  ·  8'],
    ['matrix','det','1 2\n3 4','-2'],
    ['vector','dot','1 2 3\n4 5 6','32'],
    ['vector','cross','1 0 0\n0 1 0','0  ·  0  ·  1'],
    ['statistics','regression','1 3\n2 5\n3 7','a = 1\nb = 2\nr = 1'],
    ['distribution','binom','2 5 0.5','0.3125'],
    ['distribution','normal','-1 1 0 1',/^0\.68268949/],
    ['inequality','>=','1 0 -1','(−∞; -1] ∪ [1; +∞)'],
    ['ratio','ratio','2 3 8','x = 12'],
    ['base','16','FF','BIN  11111111\nOCT  377\nDEC  255\nHEX  FF'],
    ['table','table','x^2\n-2 2 1', /-2 +\| +4[\s\S]+2 +\| +4/],
  ];
  for (const [mode, operation, input, expected] of cases) {
    const result = calculateMode(mode,operation,input);
    if (expected instanceof RegExp) assert.match(result, expected, mode);
    else assert.equal(result,expected,mode);
  }
  const roots = calculateMode('equation','poly','1 0 -5 0 4').split('\n').map(line=>Number(line.split(' = ')[1])).sort((a,b)=>a-b);
  assert.deepEqual(roots,[-2,-1,1,2]);
  assert.throws(()=>calculateMode('matrix','det','1 2\n3'));
  assert.throws(()=>calculateMode('table','table','x\n0 100 1'));
  assert.throws(()=>calculateMode('base','2','21'));
});

test('board checks complete equations and keeps answers when formatting the result', async () => {
  const {calculateBoardExercise, cleanExerciseText, readExerciseResult} = await import('../js/vact/exercise-result.js');
  const right = await calculateBoardExercise('3 × 2 = 6','check');
  assert.equal(right.verdict,'correct');
  assert.equal(right.answer,'6');
  assert.deepEqual(right.classification,{subject:'math',form:'Tính giá trị biểu thức',
    topics:['Số học','Phép nhân'],outsideVact:false});
  assert.deepEqual(right.steps,['3 × 2 = 3 + 3 = 6']);
  assert.equal((await calculateBoardExercise('3 × 2 = 7','check')).verdict,'incorrect');
  assert.equal((await calculateBoardExercise('3 × 2 =','check')).verdict,'missing');
  assert.equal((await calculateBoardExercise('0.1 + 0.2 = 0.3','check')).verdict,'correct');
  assert.equal(await calculateBoardExercise('5x + 2 = 17','check'),null);
  const legacy = await readExerciseResult({text:String.raw`**Đáp án:** \(\boxed{6}\)`},'solve');
  assert.equal(legacy[0].answer,'6');
  assert.equal(cleanExerciseText(String.raw`\[3 \times 2 = \frac{12}{2}\]`),'3 × 2 = 12⁄2');
});
