import {verifiedUid,firestore} from './transport.mjs';
import {OWNER_UID} from './economy.mjs';
import {researchBody} from './research.mjs';
import {cleanAssessment,cleanWeights,qualityScore,evaluationGates,independentPacket,weightsDefault,systemEvidenceTypes} from '../js/research/phase4/model.mjs';
import * as validationProtocol from '../js/research/phase3/protocol.mjs';

const v4Root='research/phase4/';
const v4Id=/^[A-Za-z0-9_-]{1,100}$/;
const v4Hash=/^[a-f0-9]{64}$/;
const v4Waiting=['PENDING_VALIDATION','VALIDATING','NEEDS_EVIDENCE','READY_FOR_APPROVAL'];
const v4Drafts=['VALIDATING','NEEDS_EVIDENCE','NEEDS_REVISION','NEEDS_RETEST','READY_FOR_APPROVAL'];
const v4ReviewDecisions=['VALIDATING','NEEDS_EVIDENCE','NEEDS_REVISION','NEEDS_RETEST','READY_FOR_APPROVAL','REJECTED'];
const v4Transitions={
  PENDING_VALIDATION:['VALIDATING','REJECTED'],
  VALIDATING:v4ReviewDecisions,
  NEEDS_EVIDENCE:v4ReviewDecisions,
  NEEDS_REVISION:v4ReviewDecisions,
  NEEDS_RETEST:v4ReviewDecisions,
  READY_FOR_APPROVAL:['APPROVED','NEEDS_EVIDENCE','NEEDS_REVISION','NEEDS_RETEST','REJECTED'],
  APPROVED:['SUSPENDED','REVOKED'],SUSPENDED:['VALIDATING','REVOKED'],
  REVOKED:['ARCHIVED'],REJECTED:['ARCHIVED'],SUPERSEDED:['ARCHIVED'],
};
const v4DefaultScore={version:1,weights:weightsDefault};
const v4Error=(code,message)=>{throw Object.assign(Error(message),{validationError:true,code});};
const v4Key=value=>{
  if(typeof value!=='string'||!v4Id.test(value))v4Error(400,'Mã dữ liệu không hợp lệ.');
  return value;
};
const v4Version=value=>{
  if(!Number.isSafeInteger(value)||value<1||value>1e7)v4Error(400,'Phiên bản không hợp lệ.');
  return value;
};
const v4Reason=value=>{
  if(typeof value!=='string'||!value.trim()||value.length>2000)v4Error(400,'Cần ghi lý do, tối đa 2.000 ký tự.');
  return value.trim();
};
const v4Match=(row,version)=>row?.version===version;
const v4Canonical=value=>JSON.stringify(value,(_,item)=>item&&typeof item==='object'&&!Array.isArray(item)
  ?Object.fromEntries(Object.keys(item).sort().map(key=>[key,item[key]])):item);
const v4Unique=values=>[...new Set(values)];
const v4DownloadFields=['applicabilityConditions','excludedConditions','prerequisites','specialCases','misclassificationSignals',
  'alternatives','recognition','formula','explanation','examples','commonMistakes','outsideExample','knownLimitations','pedagogy','efficiency'];
const v4Pick=(row,fields)=>Object.fromEntries(fields.filter(key=>row[key]!==undefined).map(key=>[key,row[key]]));
const v4Last=(a,b)=>String(b.updatedAt||b.createdAt||b.at||'').localeCompare(String(a.updatedAt||a.createdAt||a.at||''));

export function validationKnowledgeReader(read) {
  const memo=new Map();
  const fetch=(bucket,id)=>{
    const path=bucket+'/'+id;
    if(!memo.has(path))memo.set(path,read(bucket,id));
    return memo.get(path);
  };
  const readKnowledge=id=>fetch('registry',id);
  const readActive=id=>fetch('active',id);
  async function activeKnowledge(id,visited=new Set()) {
    if(visited.has(id))return false;
    const row=await readKnowledge(id);
    if(row?.status!=='APPROVED'||(await readActive(row.methodId))?.releaseId!==id)return false;
    if(!Array.isArray(row.holdoutHashes)||!Array.isArray(row.dependencies))return false;
    const exposures=await Promise.all(row.holdoutHashes.map(hash=>fetch('holdoutExposures',hash)));
    if(exposures.some(Boolean))return false;
    const path=new Set([...visited,id]);
    const dependencies=await Promise.all(row.dependencies.map(dep=>activeKnowledge(dep,path)));
    return dependencies.every(Boolean);
  }
  return {readKnowledge,readActive,activeKnowledge};
}

/** @param {Record<string, {min: string, max: string, step: string}>} domains */
function v4DomainSize(domains) {
  /** @param {string} value
   * @returns {[bigint, bigint]}
   */
  function fraction(value) {
    if(value.includes('/')) {
      const [numerator,denominator]=value.split('/');
      return [BigInt(numerator),BigInt(denominator)];
    }
    const [whole,decimal='']=value.split('.');
    return [BigInt(whole+decimal),10n**BigInt(decimal.length)];
  }
  let size=1n;
  for(const domain of Object.values(domains)) {
    const [a,b]=fraction(domain.min), [c,d]=fraction(domain.max), [e,f]=fraction(domain.step);
    const slots=((c*b-a*d)*f)/(b*d*e)+1n;
    if(slots<1n||size*slots>20000n)return 0;
    size*=slots;
  }
  return Number(size);
}

export async function transactValidation(db,uid,command,clock=()=>new Date()) {
  if(!uid)v4Error(401,'Cần đăng nhập.');
  return db.runTransaction(async tx=>{
    const stamp=clock().toISOString();
    const v4Ref=(bucket,id)=>db.doc(v4Root+bucket+'/'+id);
    const v4Read=async path=>(await tx.get(db.doc(path))).data();
    const v4Get=(bucket,id)=>v4Read(v4Root+bucket+'/'+id);
    const v4Set=(bucket,id,value)=>tx.set(v4Ref(bucket,id),value);
    const v4Create=(bucket,id,value)=>tx.create(v4Ref(bucket,id),value);
    const account=await v4Read('users/'+uid);
    if(account?.status==='banned'||(uid!==OWNER_UID&&account?.role!=='admin'))v4Error(403,'Cần quyền quản trị viên.');
    if(!command||typeof command!=='object'||Array.isArray(command))v4Error(400,'Yêu cầu kiểm định không hợp lệ.');
    const action=command.action;
    const audit=(target,operation,reason='',details={})=>{
      const id=crypto.randomUUID();
      v4Create('audit',id,{id,target,action:operation,reason,actor:uid,at:stamp,...details});
    };
    async function list(path,filter={}) {
      const rows=[];
      let after;
      do {
        const page=await tx.list(db.doc(path),{...filter,after,limit:100});
        rows.push(...page.map(row=>({...row.data,id:row.name.split('/').pop()})));
        after=page.length===100?page.at(-1).name:null;
      } while(after);
      return rows;
    }
    async function phaseVersion(phase,bucket,id,version) {
      const path='research/'+phase+'/'+bucket+'/'+id;
      const current=await v4Read(path);
      if(v4Match(current,version))return {...current,id};
      const old=await v4Read(path+'/versions/'+version);
      return v4Match(old,version)?{...old,id}:null;
    }
    const currentMethod=id=>v4Read('research/phase2/methods/'+id);
    const atMethod=(id,version)=>phaseVersion('phase2','methods',id,version);
    const methodHash=method=>validationProtocol.sha(v4Canonical(method));

    async function getExperiment(jobId,method,requireQueue=false) {
      const read=path=>v4Read('research/phase3/'+path+'/'+jobId);
      const [job,receipt,queue]=await Promise.all([read('jobs'),read('reports'),requireQueue?read('reviews'):null]);
      if(!job||!receipt||job.status!=='COMPLETED'||job.methodId!==method.id||job.methodVersion!==method.version||
        receipt.jobId!==jobId||receipt.methodId!==job.methodId||receipt.methodVersion!==job.methodVersion||
        job.reportChecksum!==receipt.checksum||receipt.packageChecksum!==job.packageChecksum||
        receipt.methodContentHash!==job.methodContentHash||receipt.source!=='LOCAL'||receipt.assurance!=='UNVERIFIED'||
        (requireQueue&&(!queue||queue.status!=='WAITING'||queue.reportChecksum!==receipt.checksum||
          queue.methodId!==method.id||queue.methodVersion!==method.version||queue.assurance!=='UNVERIFIED'))) {
        v4Error(400,'Thiếu báo cáo hoặc báo cáo sai mã, phiên bản, checksum hay nguồn.');
      }
      let pack,report;
      try {
        pack=await validationProtocol.unwrap(job.package,validationProtocol.PACKAGE);
        if(job.package.sha256!==job.packageChecksum||pack.experimentId!==jobId||pack.methodId!==method.id||
          pack.methodVersion!==method.version||pack.methodContentHash!==job.methodContentHash||
          await validationProtocol.sha(pack.snapshot)!==job.methodContentHash||
          v4Canonical(JSON.parse(pack.snapshot))!==v4Canonical(method))throw Error('snapshot');
        validationProtocol.validateSettings(pack.settings);
        if(pack.settings.randomSeed!==job.randomSeed||pack.settings.sampleCount!==job.sampleCount||
          v4Canonical(pack.settings.variables)!==v4Canonical(job.variables)||
          v4Canonical(pack.settings.testStrategies)!==v4Canonical(job.testStrategies)||
          pack.settings.acceptanceCriteria.minEvaluated!==job.minEvaluated||
          pack.settings.acceptanceCriteria.minPassRate!==job.minPassRate)throw Error('settings');
        report=await validationProtocol.verifyReport({schema:validationProtocol.REPORT,payload:receipt.payload,sha256:receipt.checksum},{...job,id:jobId});
        if(report.outcome!==job.outcome||report.outcome!==receipt.outcome)throw Error('outcome');
      } catch {
        v4Error(400,'Gói Python, báo cáo hoặc nội dung phương pháp không khớp bản đã lưu.');
      }
      const {counts,coverage,outcome,symbolic}=report;
      const summary={counts,coverage,outcome,symbolic,
        ...v4Pick(report,['source','assurance','passRate','engineVersion','referenceSolverVersion',
          'referenceErrors','limitations','benchmark','elapsedSeconds','randomSeed']),
        jobId,checksum:receipt.checksum,referenceSolverId:pack.settings.referenceSolverId,criteria:pack.settings.acceptanceCriteria,
        counterexamples:report.counterexamples.filter(item=>item.strategy!=='holdout')};
      return {summary,settings:pack.settings};
    }

    async function provenance(method) {
      const runIds=v4Unique(method.researchRunIds||[]);
      const runs=await Promise.all(runIds.map(async id=>{
        const path='research/phase2/tasks/'+v4Key(id);
        const current=await v4Read(path);
        const attempt=Number(method.id.startsWith(id+'-')?method.id.slice(id.length+1).split('-')[0]:0);
        const complete=row=>row?.result?.researcher&&row.result.independent&&row.result.critic&&(!attempt||row.attempt===attempt);
        if(complete(current))return current;
        return (await list(path+'/versions')).filter(complete).sort((a,b)=>b.version-a.version)[0]||null;
      }));
      const linked=v4Unique(method.relatedQuestionIds||[]);
      const sources=new Map();
      let intact=runs.every(Boolean);
      for(const run of runs.filter(Boolean)) {
        if(!run.sources?.length||!run.result?.researcher||!run.result?.independent||!run.result?.critic)intact=false;
        for(const source of run.sources||[]) {
          const id=v4Key(source.id), version=v4Version(source.version);
          sources.set(id+'-'+version,{id,version,groupId:source.groupId||'',groupVersion:source.groupVersion||0});
        }
      }
      for(const id of linked.map(v4Key)) {
        if([...sources.values()].some(source=>source.id===id))continue;
        const question=await v4Read('research/phase1/questions/'+id);
        if(!question)intact=false;
        else sources.set(id+'-'+question.version,{id,version:question.version,groupId:'',groupVersion:0});
      }
      const originals=await Promise.all([...sources.values()].map(async source=>{
        const row=await phaseVersion('phase1','questions',source.id,source.version);
        if(!row||row.research_status!=='research'||row.deleted_at)intact=false;
        if(!row)return source;
        if(source.groupId&&!(await phaseVersion('phase1','question_groups',source.groupId,source.groupVersion)))intact=false;
        return {...source,familyHash:row.family_hash||'',contentHash:row.content_hash||'',
          subject:row.subject||'',topic:row.topic||'',pattern:row.question_pattern||''};
      }));
      const groupId=method.problemTypeId||method.problemTypeIds?.[0]||'';
      const group=groupId&&v4Id.test(groupId)?await v4Read('research/phase2/groups/'+groupId):null;
      const category=groupId&&v4Id.test(groupId)&&!group?await v4Read('research/phase1/categories/'+groupId):null;
      const groupLabel=group&&!group.archived?group.title:category&&!category.deleted_at?category.title||category.name:'';
      const categories=new Map(originals.filter(source=>source.pattern).map(source=>[
        v4Canonical([source.subject,source.topic,source.pattern].map(value=>value.trim().normalize('NFKC').toLowerCase())),source.pattern,
      ]));
      const classified=categories.size===1?[...categories][0]:null;
      return {intact,originals,researchRunIds:runIds,
        problemTypeId:groupLabel?groupId:classified?'taxonomy-'+await validationProtocol.sha(classified[0]):'',
        problemTypeLabel:groupLabel||classified?.[1]||''};
    }

    async function validHoldout(question,record) {
      if(!question||question.deleted_at||question.research_status!=='holdout'||question.verification_status!=='verified'||
        !question.correct_answer||!v4Hash.test(question.family_hash||'')||!v4Hash.test(question.content_hash||''))return false;
      if(record.originals.some(item=>item.id===question.id||item.familyHash===question.family_hash||item.contentHash===question.content_hash))return false;
      const [exposure,exactExposure,family,previous,exam]=await Promise.all([
        v4Get('holdoutExposures',question.family_hash),v4Get('holdoutExposures',question.content_hash),
        v4Read('research/phase1/families/'+question.family_hash),list('research/phase1/questions/'+question.id+'/versions'),
        v4Read('research/phase1/exam_sets/'+question.exam_id),
      ]);
      return !exposure&&!exactExposure&&!family?.research&&exam&&!exam.deleted_at&&
        !previous.some(old=>old.research_status==='research'&&(old.family_hash===question.family_hash||old.content_hash===question.content_hash));
    }
    const getQuestion=async id=>{
      const question=await v4Read('research/phase1/questions/'+v4Key(id));
      return question?{...question,id}:null;
    };
    async function evaluateHoldout(record) {
      const results=await Promise.all((record.holdoutResults||[]).map(async result=>{
        const row=await getQuestion(result.id);
        const eligible=row?.version===result.version&&row.content_hash===result.contentHash&&await validHoldout(row,record);
        const correct=eligible&&v4Answer(result.answer)===v4Answer(row.correct_answer);
        return {...result,correct:!!correct,eligible:!!eligible};
      }));
      const issues=[];
      if(new Set(results.filter(item=>item.eligible).map(item=>item.familyHash)).size<2||
        !results.some(item=>item.eligible&&item.applicable)||!results.some(item=>item.eligible&&!item.applicable)) {
        issues.push('Cần ít nhất hai họ câu độc lập, gồm ca áp dụng và ca dễ áp dụng nhầm.');
      }
      if(results.some(item=>!item.eligible||!item.correct||!item.recognized||!item.variantHandled||!item.noFalseMatch)) {
        issues.push('Có câu đã lộ, đã đổi phiên bản hoặc có kết quả đánh giá chưa đạt.');
      }
      return {passed:!issues.length,issues,results};
    }
    function v4Answer(text) {
      return String(text).normalize('NFKC').trim().replace(/\s+/gu,' ').toLowerCase();
    }

    const policy=async()=>await v4Get('settings','scores')||v4DefaultScore;
    const adjustRevision=(record,patch)=>({...record,...patch,revision:record.revision+1,updatedAt:stamp,updatedBy:uid});
    function persist(record,patch) {
      v4Create('history',record.id+'-'+record.revision,record);
      const next=adjustRevision(record,patch);
      v4Set('records',record.id,next);
      return next;
    }
    const short=record=>({id:record.id,revision:record.revision,status:record.status});
    const expected=record=>{
      if(record.revision!==command.revision)v4Error(409,'Hồ sơ đã thay đổi. Mở lại trước khi lưu.');
    };
    async function recordById(id) {
      const record=await v4Get('records',v4Key(id));
      if(!record)v4Error(404,'Không tìm thấy hồ sơ kiểm định.');
      return record;
    }
    const {readKnowledge,readActive,activeKnowledge}=validationKnowledgeReader(v4Get);
    async function evaluate(record,method) {
      const evidence=record.assessment.evidence;
      const rules=record.scoreWeights;
      const quality=qualityScore(record.assessment.qualityScores,rules);
      const issues=[];
      let report=null;
      let settings=null;
      let exhaustive=false;
      const jobs=(await list('research/phase3/jobs',{field:'methodId',value:record.methodId}))
        .filter(job=>job.methodVersion===record.methodVersion&&job.status==='COMPLETED');
      const independentlyReviewed=checksum=>evidence.some(item=>
        item.type==='HUMAN_REVIEWED'&&item.reference===checksum&&item.scope&&item.notes);
      if(record.experimentRunIds.length) {
        try {
          const experiment=await getExperiment(record.experimentRunIds.at(-1),method);
          report=experiment.summary;
          settings=experiment.settings;
          exhaustive=settings.testStrategies.length===1&&settings.testStrategies[0]==='exhaustive'&&
            report.counts.evaluated===report.coverage.exhaustive&&report.coverage.exhaustive===v4DomainSize(settings.variableDomains);
          if(report.outcome!=='PASSED'||report.counts.mismatches||report.counts.inconclusive||
            report.symbolic.status==='SYMBOLIC_MISMATCH'||(!exhaustive&&(!report.coverage.boundary||!report.coverage.special))||
            report.referenceSolverId==='manual')issues.push('Cần đối chứng độc lập, đủ ca biên và đặc biệt, không còn ca sai hoặc chưa kết luận.');
          if(report.referenceSolverId==='expression'&&experiment.settings.candidateExpression.replace(/\s+/gu,'')===
            experiment.settings.referenceExpression.replace(/\s+/gu,'')) {
            issues.push('Biểu thức đối chứng trùng công thức đang được kiểm tra.');
          }
          if(record.assessment.computeMode!=='PYTHON'||record.assessment.formula.replace(/\s+/gu,'')!==
            experiment.settings.candidateExpression.replace(/\s+/gu,'')) {
            issues.push('Công thức trong hồ sơ phải khớp với công thức đã thử trong gói Python. Nếu đổi công thức, hãy tạo phiên bản mới.');
          }
          if(!independentlyReviewed(report.checksum)) {
            issues.push('Báo cáo LOCAL chưa xác thực. Cần bằng chứng người kiểm định tái lập hoặc đối chiếu độc lập đúng checksum.');
          }
        } catch(error) {
          if(!error.validationError)throw error;
          issues.push(error.message);
        }
      } else if(record.assessment.computeMode==='PYTHON') {
        issues.push('Cần bàn giao báo cáo Bước 3.');
      } else if(jobs.some(job=>['PASSED','FAILED'].includes(job.outcome))) {
        issues.push('Phiên bản này đã có kết quả tính toán ở Bước 3. Cần bàn giao thực nghiệm để tiếp tục.');
      }
      for(const job of jobs.filter(job=>job.outcome==='FAILED')) {
        if(!report||!settings.testStrategies.includes('regression')||!independentlyReviewed(job.reportChecksum)) {
          issues.push('Còn phản ví dụ từ thực nghiệm '+job.id+'. Cần báo cáo chạy hồi quy và ghi nhận kết quả đối chiếu báo cáo cũ.');
        }
      }
      const integrity=!!method&&!method.archived&&await methodHash(method)===record.methodContentHash&&
        record.provenanceIntact&&!!record.originals.length;
      const holdout=await evaluateHoldout(record);
      const gates=evaluationGates(record,{integrity,experiment:{passed:!issues.length,issues},holdout,
        calculatorRequired:!!method?.calculatorInstructions});
      const systemEvidence=[];
      if(report?.counts.evaluated) {
        const entry=(type,title,scope)=>({type,title,scope,reference:report.checksum,notes:'Báo cáo LOCAL · UNVERIFIED'});
        systemEvidence.push(entry('NUMERICALLY_TESTED','Thực nghiệm Python',report.counts.evaluated+' ca đã đánh giá.'));
        if(report.symbolic.status==='SYMBOLIC_MATCH') {
          systemEvidence.push(entry('SYMBOLICALLY_CHECKED','Kiểm tra ký hiệu',report.symbolic.method));
        }
        if(exhaustive) {
          systemEvidence.push(entry('EXHAUSTIVELY_TESTED','Duyệt toàn miền hữu hạn',report.coverage.exhaustive+' điểm lưới khai báo.'));
        }
      }
      if(holdout.passed)systemEvidence.push({type:'HOLDOUT_EVALUATED',title:'Đánh giá trên tập độc lập',
        scope:holdout.results.length+' ca hợp lệ.',reference:record.id,notes:'Đáp án được đối chiếu trong kho đề.'});
      return {gates,quality,holdout,report,systemEvidence};
    }
    async function effectiveStatus(record) {
      return record.status==='APPROVED'&&!await activeKnowledge(record.id)?'SUSPENDED':record.status;
    }

    if(action==='overview') {
      const page=command.page===undefined?1:v4Version(command.page);
      const start=(page-1)*100;
      const focused=command.jobId?v4Key(command.jobId):null;
      const [records,reviews,registry,events,scores,tutorReviews]=await Promise.all([
        list(v4Root+'records'),list('research/phase3/reviews'),list(v4Root+'registry'),list(v4Root+'audit'),policy(),
        list(v4Root+'tutorReview',{field:'status',value:'WAITING'}),
      ]);
      const release=await Promise.all(registry.map(async row=>({id:row.id,methodId:row.methodId,methodVersion:row.methodVersion,
        title:row.title,problemTypeId:row.problemTypeId,problemTypeLabel:row.problemTypeLabel,status:row.status,validationId:row.validationId,quality:row.quality,
        effectiveStatus:row.status==='APPROVED'&&!(await activeKnowledge(row.id))?'SUSPENDED':row.status,
        createdAt:row.createdAt,updatedAt:row.updatedAt,profile:{pedagogy:row.content.pedagogy,efficiency:row.content.efficiency,
          explanation:row.content.explanation,applicabilityConditions:row.content.applicabilityConditions,prerequisites:row.content.prerequisites}})));
      const byKey=new Map(records.map(row=>[row.id,row]));
      const queue=reviews.filter(row=>{
        const saved=byKey.get(row.methodId+'-'+row.methodVersion);
        return row.status==='WAITING'&&(!saved||saved.status==='NEEDS_RETEST')&&!saved?.experimentRunIds.includes(row.jobId||row.id);
      }).sort(v4Last);
      const counts={pending:new Set(queue.filter(row=>!byKey.has(row.methodId+'-'+row.methodVersion))
        .map(row=>row.methodId+'-'+row.methodVersion).concat(records.filter(row=>v4Waiting.includes(row.status)).map(row=>row.id))).size,
      approved:release.filter(row=>row.effectiveStatus==='APPROVED').length,
      revision:records.filter(row=>['NEEDS_REVISION','NEEDS_RETEST','SUSPENDED'].includes(row.status)).length+
        release.filter(row=>row.status==='APPROVED'&&row.effectiveStatus==='SUSPENDED').length,
      rejected:records.filter(row=>row.finalDecision?.status==='REJECTED').length};
      const window=items=>items.slice(start,start+100);
      const prioritized=(values,matches)=>page===1&&focused?values.sort((a,b)=>Number(matches(b))-Number(matches(a))):values;
      const more=Math.max(records.length,queue.length,release.length,events.length,tutorReviews.length)>start+100;
      return {counts,pagination:{page,more},
        queue:window(prioritized(queue,row=>(row.jobId||row.id)===focused)),
        records:await Promise.all(window(prioritized(records.sort(v4Last),row=>row.experimentRunIds.includes(focused))).map(async row=>({...short(row),
        status:await effectiveStatus(row),
        ...v4Pick(row,['title','methodId','methodVersion','problemTypeId','problemTypeLabel','createdAt','updatedAt','gates','scoreVersion','experimentRunIds']),
        evidenceCount:row.assessment.evidence.length+(row.experimentRunIds.length?1:0),
        quality:qualityScore(row.assessment.qualityScores,row.scoreWeights)}))),
        registry:window(release.sort(v4Last)),audit:window(events.sort(v4Last)),tutorReviews:window(tutorReviews.sort(v4Last)),scores};
    }
    if(action==='close-tutor-review') {
      const id=command.id;
      if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,160}$/.test(id))v4Error(400,'Mã phản hồi không hợp lệ.');
      const item=await v4Get('tutorReview',id);
      if(item?.status!=='WAITING')v4Error(409,'Yêu cầu đã được xử lý.');
      const reason=v4Reason(command.reason);
      v4Set('tutorReview',id,{...item,status:'REVIEWED',resolution:reason,reviewedAt:stamp,reviewedBy:uid});
      audit(item.knowledgeId,'TUTOR_REVIEW',reason,{report:item.report});
      return {id};
    }
    if(action==='weights') {
      const prev=await policy();
      if(command.version!==prev.version)v4Error(409,'Trọng số đã thay đổi. Mở lại cấu hình.');
      const next={version:prev.version+1,weights:cleanWeights(command.weights),actor:uid,updatedAt:stamp};
      if(prev.version===1)v4Create('scoreVersions','1',prev);
      v4Create('scoreVersions',String(next.version),next);
      v4Set('settings','scores',next);
      audit('scores','SCORE_WEIGHTS','',{version:next.version});
      return next;
    }
    if(action==='returns') {
      const target=command.step===2?'NEEDS_REVISION':command.step===3?'NEEDS_RETEST':null;
      if(!target)v4Error(400,'Bước nhận phản hồi không hợp lệ.');
      const rows=await list(v4Root+'returns',{field:'status',value:target});
      if(command.step===2) {
        const approved=await list(v4Root+'registry',{field:'status',value:'APPROVED'});
        const affected=await Promise.all(approved.map(async item=>await activeKnowledge(item.id)?null:item));
        for(const item of affected.filter(Boolean)) {
          if(rows.some(row=>row.id===item.id))continue;
          rows.push({id:item.id,methodId:item.methodId,methodVersion:item.methodVersion,validationId:item.validationId,
            title:item.title,status:target,reason:'Kiến thức tiên quyết mất hiệu lực.',updatedAt:item.updatedAt});
        }
      }
      const selected=command.methodId?rows.filter(row=>row.methodId===v4Key(command.methodId)):rows;
      return selected.sort(v4Last).slice(0,100);
    }
    if(action==='export') {
      const registry=command.methodId
        ? [await readActive(v4Key(command.methodId))].filter(Boolean)
        : await list(v4Root+'active');
      const records=(await Promise.all(registry.map(async ({releaseId})=>
        releaseId&&await activeKnowledge(releaseId)?await readKnowledge(releaseId):null))).filter(Boolean);
      return {schema:'ghn-approved-knowledge/1',generatedAt:stamp,records:records.map(row=>v4Pick(row,
        ['id','methodId','methodVersion','methodContentHash','title','topicId','problemTypeId','problemTypeLabel','validationId','status','content','provenance','dependencies','quality','approvedAt','approvedBy']))};
    }
    if(action==='create') {
      const jobId=command.jobId?v4Key(command.jobId):null;
      const queue=jobId?await v4Read('research/phase3/reviews/'+jobId):null;
      if(jobId&&!queue)v4Error(400,'Thực nghiệm chưa vào hàng đợi Bước 4.');
      const methodId=v4Key(queue?.methodId||command.methodId), methodVersion=v4Version(queue?.methodVersion||command.methodVersion);
      const id=v4Key(methodId+'-'+methodVersion);
      const prior=await v4Get('records',id);
      const method=await atMethod(methodId,methodVersion);
      if(!method||method.archived)v4Error(404,'Không tìm thấy phương pháp còn hiệu lực.');
      if(jobId) {
        const experiment=await getExperiment(jobId,method,true);
        if(experiment.summary.outcome!=='PASSED')v4Error(400,'Chỉ nhận bàn giao với kết quả PASSED.');
      }
      if(prior) {
        if(jobId&&!prior.experimentRunIds.includes(jobId)&&['NEEDS_RETEST','PENDING_VALIDATION','VALIDATING','NEEDS_EVIDENCE'].includes(prior.status)) {
          const next=persist(prior,{experimentRunIds:[...prior.experimentRunIds,jobId],status:'VALIDATING',gates:null});
          v4Set('returns',id,{id,methodId,methodVersion,status:'RESOLVED',updatedAt:stamp});
          audit(id,'ATTACH_EXPERIMENT','',{jobId});
          return short(next);
        }
        return short(prior);
      }
      const {intact,originals,researchRunIds,problemTypeId,problemTypeLabel}=await provenance(method);
      const scores=await policy();
      const methodContentHash=await methodHash(method);
      const record={id,validationId:id,methodId,methodVersion,methodContentHash,title:method.title||methodId,
        problemTypeId,problemTypeLabel,topicId:method.topicId||'',
        researchRunIds,experimentRunIds:jobId?[jobId]:[],originals,originalQuestionIds:v4Unique(originals.map(row=>row.id)),
        provenanceIntact:intact,status:'PENDING_VALIDATION',revision:1,gates:null,holdoutResults:[],
        finalDecision:null,approvedBy:null,reviewerIdentity:uid,createdAt:stamp,updatedAt:stamp,updatedBy:uid,
        scoreVersion:scores.version,scoreWeights:scores.weights,
        assessment:cleanAssessment({computeMode:jobId?'PYTHON':'MANUAL',applicabilityConditions:method.applicabilityConditions||'',
          excludedConditions:method.invalidConditions||'',mathematicalJustification:method.mathematicalJustification||''})};
      v4Create('records',id,record);
      audit(id,'CREATE','',{jobId});
      return short(record);
    }

    const record=await recordById(command.id);
    const method=await atMethod(record.methodId,record.methodVersion);
    if(action==='detail') {
      const history=await list(v4Root+'history',{field:'id',value:record.id});
      return {record:{...record,status:await effectiveStatus(record)},method,...await evaluate(record,method),
        history:history.sort((a,b)=>b.revision-a.revision).slice(0,25).map(row=>
          v4Pick(row,['revision','status','updatedAt','updatedBy','finalDecision','scoreVersion','experimentRunIds']))};
    }
    if(action==='packet') {
      const {report}=await evaluate(record,method);
      audit(record.id,'EXPORT_REVIEW_PACKET');
      return independentPacket(record,method||{},report);
    }
    if(action==='sample') {
      const questions=await list('research/phase1/questions',{field:'research_status',value:'holdout'});
      const eligible=[];
      const families=new Set();
      for(const row of questions) {
        if(families.has(row.family_hash)||!await validHoldout(row,record))continue;
        const group=row.question_group_id?await v4Read('research/phase1/question_groups/'+row.question_group_id):null;
        eligible.push({...v4Pick(row,['id','version','question_text','question_latex','options','shared_context','table_text','attachments']),
          group:group?v4Pick(group,['shared_context','question_latex','table_text','attachments']):null});
        families.add(row.family_hash);
        if(eligible.length===25)break;
      }
      return eligible;
    }
    expected(record);
    if(action==='save') {
      if(!v4Drafts.includes(record.status)&&record.status!=='PENDING_VALIDATION')v4Error(409,'Trạng thái hiện tại không cho sửa hồ sơ.');
      const assessment=cleanAssessment(command.assessment);
      if(assessment.evidence.some(item=>systemEvidenceTypes.includes(item.type))) {
        v4Error(400,'Bằng chứng thực nghiệm, ký hiệu và Holdout được lấy từ báo cáo hoặc kết quả đã đối chiếu.');
      }
      const next={...record,assessment};
      const {gates}=await evaluate(next,method);
      const saved=persist(record,{assessment,gates,status:'VALIDATING',reviewerIdentity:uid});
      audit(record.id,'SAVE');
      return short(saved);
    }
    if(action==='holdout') {
      if(!v4Drafts.includes(record.status)&&record.status!=='PENDING_VALIDATION')v4Error(409,'Hồ sơ đang khóa kết quả Holdout.');
      if(!Array.isArray(command.results)||command.results.length>12)v4Error(400,'Nhập tối đa 12 kết quả Holdout.');
      const seen=new Set();
      const results=[];
      for(const item of command.results) {
        if(!item||typeof item!=='object'||Array.isArray(item))v4Error(400,'Ca Holdout sai định dạng.');
        const {id,version,recognized,applicable,variantHandled,noFalseMatch,answer,explanation}=item;
        const row=await getQuestion(id);
        if(row?.version!==v4Version(version)||!await validHoldout(row,record)||seen.has(row.family_hash)) {
          v4Error(400,'Câu Holdout đã lộ, trùng họ, hoặc đã đổi phiên bản.');
        }
        if([recognized,applicable,variantHandled,noFalseMatch].some(value=>typeof value!=='boolean')||
          typeof answer!=='string'||!answer.trim()||answer.length>6000||typeof explanation!=='string'||!explanation.trim()||explanation.length>3000) {
          v4Error(400,'Mỗi ca Holdout cần lựa chọn, đáp án và giải thích hợp lệ.');
        }
        seen.add(row.family_hash);
        results.push({id,version,recognized,applicable,variantHandled,noFalseMatch,answer:answer.trim(),explanation:explanation.trim(),
          familyHash:row.family_hash,contentHash:row.content_hash,actor:uid,at:stamp});
      }
      const {gates}=await evaluate({...record,holdoutResults:results},method);
      const saved=persist(record,{holdoutResults:results,status:'VALIDATING',gates});
      audit(record.id,'HOLDOUT','',{count:results.length});
      return short(saved);
    }
    if(action==='reveal') {
      const reason=v4Reason(command.reason);
      const row=await getQuestion(command.questionId);
      if(!row||row.research_status!=='holdout'||!v4Hash.test(row.family_hash||'')||!v4Hash.test(row.content_hash||''))v4Error(404,'Không tìm thấy câu Holdout.');
      const hashes=v4Unique([row.family_hash,row.content_hash]);
      const affected=v4Unique((await Promise.all(hashes.map(value=>list(v4Root+'registry',
        {field:'holdoutHashes',value,operator:'ARRAY_CONTAINS'})))).flat().filter(item=>item.status==='APPROVED').map(item=>item.id));
      const paused=await cascadePlan(affected);
      const affectedRecords=await Promise.all(affected.slice(0,30).map(async id=>({
        entry:await readKnowledge(id),record:await recordById(id),
      })));
      const exposure=await Promise.all(hashes.map(hash=>v4Get('holdoutExposures',hash)));
      hashes.forEach((hash,index)=>{
        if(!exposure[index])v4Create('holdoutExposures',hash,{questionId:row.id,version:row.version,actor:uid,at:stamp,reason});
      });
      const suspended=applyCascade([...affectedRecords,...paused],reason);
      audit(record.id,'HOLDOUT_REVEAL',reason,{questionId:row.id});
      return short(suspended.find(item=>item.id===record.id)||record);
    }
    if(action==='decision') {
      const status=command.status, reason=v4Reason(command.reason);
      if(!v4Transitions[await effectiveStatus(record)]?.includes(status))v4Error(409,'Không thể chuyển sang trạng thái này.');
      const resolution={status,reason,actor:uid,at:stamp,methodVersion:record.methodVersion};
      let gates=null;
      if(status==='READY_FOR_APPROVAL'||status==='APPROVED') {
        const current=await currentMethod(record.methodId);
        if(!v4Match(current,record.methodVersion)||current.archived)v4Error(409,'Phương pháp đã đổi phiên bản. Cần mở hồ sơ mới.');
        const {gates:checked,quality,holdout,systemEvidence}=await evaluate(record,method);
        gates=checked;
        if(Object.values(gates).some(gate=>!gate.passed))v4Error(422,'Hồ sơ chưa vượt qua toàn bộ cổng bắt buộc.');
        const currentRelease=await readActive(record.methodId);
        const previous=currentRelease?.releaseId?await readKnowledge(currentRelease.releaseId):null;
        const invalidated=previous&&previous.id!==record.id?[previous.id]:[];
        for(const dep of record.assessment.dependencies) {
          if(dep===record.id||!await activeKnowledge(dep,new Set([...invalidated,record.id]))) {
            v4Error(422,'Cần phiên bản kiến thức tiên quyết đang có hiệu lực và không tạo vòng phụ thuộc.');
          }
        }
        if(status==='APPROVED') {
          const superseded=previous&&previous.id!==record.id&&previous.status==='APPROVED'
            ? await recordById(previous.validationId):null;
          const oldEntry=await readKnowledge(record.id);
          const paused=invalidated.length?await cascadePlan(invalidated):[];
          const evidence=[...record.assessment.evidence,...systemEvidence];
          const release={
            id:record.id,methodId:record.methodId,methodVersion:record.methodVersion,methodContentHash:record.methodContentHash,
            validationId:record.id,title:record.title,topicId:record.topicId,problemTypeId:record.problemTypeId,
            problemTypeLabel:record.problemTypeLabel,status,
            content:{...v4Pick(record.assessment,v4DownloadFields),
              calculatorInstructions:method.calculatorInstructions||'',standardSolution:record.assessment.pedagogy.standard,
              optimizedSolution:record.assessment.pedagogy.quick||''},
            dependencies:record.assessment.dependencies,holdoutHashes:v4Unique(holdout.results.flatMap(item=>[item.familyHash,item.contentHash])),
            quality,scoreVersion:record.scoreVersion,
            provenance:{originalQuestionIds:record.originalQuestionIds,researchRunIds:record.researchRunIds,
              experimentRunIds:record.experimentRunIds,evidenceIds:evidence.map((_,index)=>record.id+'-'+record.revision+'-'+(index+1))},
            approvedAt:stamp,approvedBy:uid,createdAt:oldEntry?.createdAt||stamp,updatedAt:stamp,
          };
          if(superseded)physicalState(previous,superseded,'SUPERSEDED','Đã phê duyệt phiên bản '+record.methodVersion+'.');
          applyCascade(paused,reason);
          v4Set('active',record.methodId,{releaseId:record.id,methodId:record.methodId,updatedAt:stamp});
          evidence.forEach((item,index)=>{
            const evidenceId=release.provenance.evidenceIds[index];
            v4Create('evidence',evidenceId,{...item,id:evidenceId,validationId:record.id,methodId:record.methodId,
              methodVersion:record.methodVersion,decisionRevision:record.revision+1,actor:record.reviewerIdentity,approvedAt:stamp});
          });
          // Registry provenance refers to the exact evidence documents of this decision.
          v4Set('registry',record.id,release);
          v4Set('returns',record.id,{id:record.id,methodId:record.methodId,methodVersion:record.methodVersion,status:'RESOLVED',updatedAt:stamp});
          const saved=persist(record,{status,gates,finalDecision:resolution,approvedBy:uid,approvedAt:stamp,
            evidenceIds:release.provenance.evidenceIds});
          audit(record.id,'APPROVED',reason,{methodVersion:record.methodVersion});
          return short(saved);
        }
      }

      if(['REVOKED','SUSPENDED'].includes(status)) {
        const [entry,active]=await Promise.all([readKnowledge(record.id),readActive(record.methodId)]);
        const paused=await cascadePlan([record.id]);
        if(entry)v4Set('registry',entry.id,{...entry,status,updatedAt:stamp});
        if(active?.releaseId===record.id)v4Set('active',record.methodId,{releaseId:'',methodId:record.methodId,updatedAt:stamp});
        applyCascade(paused,reason);
        if(status==='SUSPENDED')writeReturn(record,'NEEDS_REVISION',reason);
      }
      if(['NEEDS_REVISION','NEEDS_RETEST'].includes(status))writeReturn(record,status,reason);
      if(status==='ARCHIVED') {
        const entry=await readKnowledge(record.id);
        if(entry)v4Set('registry',entry.id,{...entry,status,updatedAt:stamp});
      }
      const saved=persist(record,{status,gates,finalDecision:resolution});
      audit(record.id,status,reason,{methodVersion:record.methodVersion});
      return short(saved);
    }
    v4Error(400,'Hành động kiểm định không hợp lệ.');

    function writeReturn(value,status,reason) {
      v4Set('returns',value.id,{id:value.id,methodId:value.methodId,methodVersion:value.methodVersion,
        validationId:value.id,title:value.title,status,reason,experimentRunIds:value.experimentRunIds,
        blockingIssues:value.assessment.blockers||[],actor:uid,updatedAt:stamp});
    }
    async function cascadePlan(rootIds) {
      const queue=[...rootIds], seen=new Set(rootIds), results=[];
      for(const id of queue) {
        const dependents=await list(v4Root+'registry',{field:'dependencies',value:id,operator:'ARRAY_CONTAINS'});
        for(const item of dependents) {
          if(seen.has(item.id)||item.status!=='APPROVED')continue;
          queue.push(item.id);
          seen.add(item.id);
          const linked=await v4Get('records',item.validationId);
          if(linked?.status==='APPROVED')results.push({entry:item,record:linked});
        }
      }
      return results;
    }
    function physicalState(entry,profile,status,reason) {
      v4Set('registry',entry.id,{...entry,status,updatedAt:stamp});
      const updated=persist(profile,{status,finalDecision:{status,reason,actor:uid,at:stamp,methodVersion:profile.methodVersion}});
      audit(profile.id,status,reason,{methodVersion:profile.methodVersion});
      return updated;
    }
    function applyCascade(items,reason) {
      // Large cascades remain ineligible through the live dependency check at export.
      return items.slice(0,20).map(item=>{
        const updated=physicalState(item.entry,item.record,'SUSPENDED',reason);
        writeReturn(item.record,'NEEDS_REVISION','Kiến thức tiên quyết mất hiệu lực. '+reason);
        return updated;
      });
    }
  });
}

export async function handleValidation(request,env,reply) {
  if(request.method!=='POST')return reply({ok:false,error:'Yêu cầu POST.'},405);
  try {
    const uid=await verifiedUid(request,env);
    const body=await researchBody(request,150000);
    const result=await transactValidation(firestore(env),uid,body);
    return reply({ok:true,result});
  } catch(error) {
    if(error.validationError)return reply({ok:false,error:error.message},error.code);
    if(error.message==='unauthenticated')return reply({ok:false,error:'Cần đăng nhập.'},401);
    if(error.code==='request-too-large')return reply({ok:false,error:'Dữ liệu vượt giới hạn.'},413);
    if(['configuration-error','service-auth-failed','database-error'].includes(error.message)) {
      return reply({ok:false,error:'Máy chủ kiểm định tạm thời không kết nối được.'},503);
    }
    return reply({ok:false,error:error.code==='invalid-request'?'Yêu cầu kiểm định không hợp lệ.':error.message},400);
  }
}
