export const PACKAGE='ghn-experiment-package/1';
export const REPORT='ghn-experiment-report/1';
export const maxBytes=500000;
export const strategies=['boundary','special','adversarial','random','exhaustive','property','regression','holdout'];
export const solvers={
  expression:'Biểu thức độc lập',derivative:'Đạo hàm đa thức',antiderivative:'Kiểm tra nguyên hàm đa thức',
  'linear-root':'Nghiệm phương trình bậc nhất',combination:'Tổ hợp chập k của n',
  'linear-system':'Hệ hai phương trình tuyến tính', 'statistics-mean':'Trung bình số học',
  'binomial-probability':'Xác suất nhị thức', 'critical-points':'Điểm dừng của đa thức',
  manual:'Ngoài phạm vi, cần kiểm định thủ công', logic:'So sánh logic','solution-set':'Tập nghiệm thực đa thức bậc 1–4',
};
export const countLabels={generated:'Đã sinh',unique:'Duy nhất',valid:'Hợp lệ',outside:'Ngoài phạm vi',invalid:'Đầu vào sai',
  evaluated:'Đã đánh giá',matches:'Khớp',mismatches:'Không khớp',inconclusive:'Chưa kết luận',timeouts:'Vượt thời gian'};
export const outcomes=['PASSED','FAILED','INCONCLUSIVE','UNSUPPORTED','CANCELLED','ERROR'];
const shaPattern=/^[a-f0-9]{64}$/;
const keyPattern=/^[\w-]{1,100}$/;
const namePattern=/^[A-Za-z][A-Za-z0-9_]{0,23}$/;
const numberPattern=/^-?\d{1,12}(?:\/\d{1,12}|\.\d{1,12})?$/;
const size=text=>new TextEncoder().encode(text).length;
const plain=(data)=>data!==null && typeof data==='object' && !Array.isArray(data);
const integer=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;
const number=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
const string=(value,max)=>typeof value==='string'&&size(value)<=max;
const match=(value,pattern)=>typeof value==='string'&&pattern.test(value);
const invalid=message=>{throw Error(message);};
export async function sha(text) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function envelope(schema,value) {
  const payload=JSON.stringify(value);
  if(!string(payload,maxBytes))invalid('Gói dữ liệu quá lớn.');
  return {schema,payload,sha256:await sha(payload)};
}
export async function unwrap(file,expected) {
  if(!plain(file)||Object.keys(file).length!==3||file.schema!==expected||!string(file.payload,maxBytes)||
    !match(file.sha256,shaPattern)||await sha(file.payload)!==file.sha256) invalid('Sai định dạng hoặc checksum SHA-256.');
  return JSON.parse(file.payload);
}
function rational(value) {
  if(!match(value,numberPattern))return NaN;
  const [first,second='1']=value.split('/');
  return Number(first)/Number(second);
}
function validInputs(input,variables) {
  return plain(input)&&Object.keys(input).length===variables.length&&variables.every(name=>
    Object.hasOwn(input,name)&&Number.isFinite(rational(input[name])));
}
export function validateSettings(settings) {
  const v=settings.variables;
  if(!Array.isArray(v)||v.length<1||v.length>5||new Set(v).size!==v.length||v.some(x=>
    !match(x,namePattern)||['sqrt','abs','result','True','False','and','or','not'].includes(x))) invalid('Khai báo 1–5 biến hợp lệ.');
  const domains=settings.variableDomains;
  if(!plain(domains)||Object.keys(domains).length!==v.length||v.some(name=>{
    const item=domains[name];
    if(!plain(item)||Object.keys(item).length!==3)return true;
    const [min,max,step]=['min','max','step'].map(key=>rational(item[key]));
    return ![min,max,step].every(Number.isFinite)||step<=0||max<min||(max-min)/step>1e9;
  })) invalid('Miền cần min, max và step dưới dạng chuỗi số nguyên, thập phân hoặc phân số.');
  if(!Object.hasOwn(solvers,settings.referenceSolverId)||!settings.candidateExpression?.trim()||
    ['candidateExpression','referenceExpression','applicabilityConditions'].some(k=>!string(settings[k],1200))||
    (!['combination','binomial-probability','manual'].includes(settings.referenceSolverId)&&!settings.referenceExpression.trim())) invalid('Cần công thức và bộ giải đối chứng hợp lệ.');
  const selected=settings.testStrategies;
  if(!Array.isArray(selected)||!selected.length||new Set(selected).size!==selected.length||selected.some(k=>!strategies.includes(k))) invalid('Chiến lược tạo mẫu không hợp lệ.');
  if(!integer(settings.sampleCount,1,20000)||!integer(settings.randomSeed,0,4294967295)||
    !number(settings.absoluteTolerance,0,0.01)||!number(settings.relativeTolerance,0,0.01))invalid('Số mẫu, seed hoặc sai số ngoài giới hạn.');
  const limits=settings.resourceLimits,criteria=settings.acceptanceCriteria;
  if(!integer(limits?.wallSeconds,1,600)||!integer(limits?.cpuSeconds,1,600)||!integer(limits?.memoryMiB,128,1024)||
    !integer(criteria?.minEvaluated,1,settings.sampleCount)||!number(criteria?.minPassRate,0,1))invalid('Giới hạn tài nguyên hoặc tiêu chí không hợp lệ.');
  for(const key of ['regressionCases','holdoutCases']) {
    if(!Array.isArray(settings[key])||settings[key].length>100||settings[key].some(row=>!validInputs(row,v)))invalid('Mẫu nhập sẵn sai cấu trúc.');
  }
  if(!Array.isArray(settings.properties)||settings.properties.length>5||settings.properties.some(x=>!string(x,1200)||!x.trim()))invalid('Khai báo tối đa 5 tính chất.');
  for(const key of ['estimatedSteps','estimatedCalculatorSteps']) {
    if(settings[key]!=null&&!integer(settings[key],0,100000))invalid('Số thao tác ước tính không hợp lệ.');
  }
  if(selected.includes("property")&&!settings.properties.length)invalid("Chiến lược property cần ít nhất một tính chất.");
  return settings;
}
export async function createPackage(id,method,settings,metadata={}) {
  if(!match(id,keyPattern)||!match(method?.id,keyPattern)||!integer(method?.version,1,1e7)) invalid('Thiếu mã hoặc phiên bản phương pháp.');
  validateSettings(settings);
  const snapshot=JSON.stringify(method);
  return envelope(PACKAGE,{schemaVersion:1,experimentId:id,methodId:method.id,methodVersion:method.version,
    snapshot,methodContentHash:await sha(snapshot),referenceSolverVersion:'1',settings,...metadata});
}
export async function verifyReport(file,job) {
  const report=await unwrap(file,REPORT);
  if(!plain(report)||report.schemaVersion!==1||!match(report.experimentId,keyPattern)||report.experimentId!==job.id||
    report.methodId!==job.methodId||report.methodVersion!==job.methodVersion||report.methodContentHash!==job.methodContentHash||
    report.packageChecksum!==job.packageChecksum||report.referenceSolverVersion!==job.referenceSolverVersion||
    report.randomSeed!==job.randomSeed)invalid('Báo cáo không thuộc gói và phiên bản phương pháp này.');
  if(report.source!=='LOCAL'||report.assurance!=='UNVERIFIED'||!outcomes.includes(report.outcome)||
    report.status!==(report.outcome==='CANCELLED'?'CANCELLED':'COMPLETED')||!match(report.engineVersion,/^\d+\.\d+\.\d+$/)||
    !number(report.elapsedSeconds,0,610)||!string(report.createdAt,100)||!Number.isFinite(Date.parse(report.createdAt)))invalid('Nguồn hoặc trạng thái báo cáo không hợp lệ.');
  const c=report.counts;
  if(!plain(c)||Object.keys(c).length!==Object.keys(countLabels).length||Object.keys(countLabels).some(k=>!integer(c[k],0,100000))||
    c.generated<c.unique||c.unique>job.sampleCount||c.evaluated!==c.matches+c.mismatches||c.valid<c.evaluated||
    c.valid+c.outside+c.invalid>c.unique||c.evaluated+c.inconclusive+c.outside+c.invalid!==c.unique||
    (c.evaluated?report.passRate!==c.matches/c.evaluated:report.passRate!==null))invalid('Số liệu báo cáo không nhất quán.');
  const s=report.symbolic;
  if(!plain(s)||!['SYMBOLIC_MATCH','SYMBOLIC_MISMATCH','UNKNOWN','TIMEOUT','UNSUPPORTED'].includes(s.status)||
    !string(s.method,500)||!plain(s.assumptions)||Object.keys(s.assumptions).some(k=>!job.variables.includes(k))||
    Object.values(s.assumptions).some(v=>!string(v,300)))invalid('Kết quả ký hiệu không hợp lệ.');
  if(!plain(report.coverage)||Object.entries(report.coverage).some(([k,v])=>!strategies.includes(k)||!integer(v,0,c.unique))||
    Object.values(report.coverage).reduce((a,b)=>a+b,0)!==c.unique||
    !Array.isArray(report.limitations)||report.limitations.length>6||report.limitations.some(value=>!string(value,300))||
    !plain(report.benchmark)||Object.entries(report.benchmark).some(([key,value])=>
      !['candidateNs','referenceNs','candidateOperations','referenceOperations','peakMemoryKiB','estimatedSteps','estimatedCalculatorSteps'].includes(key)||(value!==null&&!integer(value,0,1e15)))||
    !plain(report.referenceErrors)||Object.entries(report.referenceErrors).some(([key,value])=>
      !['condition-undefined','reference-unavailable','comparison-undefined'].includes(key)||!integer(value,0,c.inconclusive)))invalid('Chi tiết báo cáo không hợp lệ.');
  if(!Array.isArray(report.counterexamples)||report.counterexamples.length>20||report.counterexamples.length>c.mismatches||
    (c.mismatches>0&&!report.counterexamples.length)||report.counterexamples.some(row=>!plain(row)||!validInputs(row.inputs,job.variables)||
      (row.minimalInputs&&!validInputs(row.minimalInputs,job.variables))||!strategies.includes(row.strategy)||
      !['candidate-undefined','formula-difference','property-failed'].includes(row.reason)||row.methodVersion!==job.methodVersion||
      row.randomSeed!==job.randomSeed||row.referenceSolverVersion!==job.referenceSolverVersion||
      !string(row.detectedAt,100)||!Number.isFinite(Date.parse(row.detectedAt))||
      ['expected','actual','difference'].some(key=>row[key]!==null&&!string(row[key],1280))||
      ['candidateExpression','referenceExpression','applicabilityConditions'].some(key=>!string(row[key],4800))))invalid('Phản ví dụ không hợp lệ.');
  if(Object.hasOwn(report,'analysis')) {
    const a=report.analysis;
    const groups=['integers','fractions'];
    const keys=['matches','mismatches'];
    if(!plain(a)||Object.keys(a).length!==3||!integer(a.undefined,0,c.mismatches)||
      groups.some(key=>!plain(a[key])||Object.keys(a[key]).length!==2||
        keys.some(metric=>!integer(a[key][metric],0,c[metric])))||
      keys.some(metric=>a.integers[metric]+a.fractions[metric]!==c[metric]))invalid('Phân tích mẫu không nhất quán.');
  }
  const expectedKeys=['outcome','counts','coverage','counterexamples','referenceErrors','analysis','passRate','benchmark','status','schemaVersion','experimentId','methodId','methodVersion','methodContentHash','packageChecksum','randomSeed','referenceSolverVersion','engineVersion','symbolic','elapsedSeconds','limitations','source','assurance','createdAt'];
  if(Object.keys(report).some(key=>!expectedKeys.includes(key)))invalid('Báo cáo chứa trường nằm ngoài schema.');
  if(report.outcome==='PASSED'&&(c.mismatches||c.timeouts||c.evaluated<job.minEvaluated||report.passRate<job.minPassRate||
    job.testStrategies.some(k=>!report.coverage[k])))invalid('Báo cáo không đạt tiêu chí để ghi PASSED.');
  return report;
}
