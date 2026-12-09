import {PACKAGE, REPORT, createPackage, unwrap, verifyReport, outcomes} from './protocol.mjs?v=runtime';

const root=['research','phase3'];
const phase2=['research','phase2'];
const now=()=>new Date().toISOString();
const nonTerminal=['DRAFT','QUEUED','RUNNING','PAUSED'];
const transitions={DRAFT:['QUEUED','CANCELLED'],QUEUED:['RUNNING','CANCELLED'],RUNNING:['PAUSED','CANCELLED'],PAUSED:['RUNNING','CANCELLED']};

export function createExperimentStore(sdk,db,uid) {
  const {collection,doc,query,where,orderBy,limit,startAfter,getDocsFromServer,getDocFromServer,getCountFromServer,runTransaction,serverTimestamp}=sdk;
  const ref=(...path)=>doc(db,...root,...path);
  const source=(...path)=>doc(db,...phase2,...path);
  const row=snap=>({...snap.data(),id:snap.id});
  const get=async(kind,id)=>{
    const snap=await getDocFromServer(ref(kind,id));
    return snap.exists()?row(snap):null;
  };
  async function page(kind,cursor=null,filters=[]) {
    const coll=collection(db,...root,kind);
    const result=await getDocsFromServer(query(coll,...filters,...(cursor?[startAfter(cursor)]:[]),limit(26)));
    return {rows:result.docs.slice(0,25).map(row),cursor:result.size>25?result.docs[24]:null};
  }
  async function methods(cursor=null) {
    const result=await getDocsFromServer(query(collection(db,...phase2,'methods'),...(cursor?[startAfter(cursor)]:[]),limit(26)));
    return {rows:result.docs.slice(0,25).map(row),cursor:result.size>25?result.docs[24]:null};
  }
  async function methodVersions(method) {
    const result=await getDocsFromServer(query(collection(db,...phase2,'methods',method.id,'versions'),orderBy('version','desc'),limit(25)));
    return [method,...result.docs.map(snap=>({...snap.data(),id:method.id}))];
  }
  async function pending(cursor=null) {
    const result=await getDocsFromServer(query(collection(db,...phase2,'experiments'),where('status','==','WAITING'),...(cursor?[startAfter(cursor)]:[]),limit(26)));
    return {rows:result.docs.slice(0,25).map(row),cursor:result.size>25?result.docs[24]:null};
  }
  async function method(id,version,reader=getDocFromServer) {
    const current=await reader(source('methods',id));
    if(current.exists()&&current.data().version===version)return row(current);
    const historic=await reader(source('methods',id,'versions',String(version)));
    if(!historic.exists()||historic.data().version!==version)throw Error('Không tìm thấy phiên bản phương pháp.');
    return {...historic.data(),id};
  }
  function audit(tx,jobId,operation,details='') {
    tx.set(ref('logs',crypto.randomUUID()),{jobId,operation,details,actor:uid,createdAt:now()});
  }
  async function create(methodId,version,settings,metadata={}) {
    const id=crypto.randomUUID();
    return runTransaction(db,async tx=>{
      const original=await method(methodId,version,record=>tx.get(record));
      const queueId=metadata.queueId||'';
      const queue=queueId?await tx.get(source('experiments',queueId)):null;
      if(queue&&(!queue.exists()||queue.data().status!=='WAITING'||queue.data().methodId!==methodId||
        queue.data().methodVersion!==version))throw Error('Đề nghị đã được xử lý hoặc không khớp phiên bản phương pháp.');
      const stamp=now();
      const bundle=await createPackage(id,original,settings,{problemTypeId:original.problemTypeId||'',createdAt:stamp,createdBy:uid});
      const p=JSON.parse(bundle.payload);
      const record={methodId,methodVersion:version,methodContentHash:p.methodContentHash,packageChecksum:bundle.sha256,
        referenceSolverVersion:p.referenceSolverVersion,problemTypeId:p.problemTypeId,topicId:original.topicId||'',
        title:original.title||methodId,variables:settings.variables,sampleCount:settings.sampleCount,randomSeed:settings.randomSeed,
        testStrategies:settings.testStrategies,minEvaluated:settings.acceptanceCriteria.minEvaluated,
        minPassRate:settings.acceptanceCriteria.minPassRate,schemaVersion:1,package:bundle,
        queueId,status:'DRAFT',outcome:'',reportChecksum:'',createdAt:stamp,updatedAt:stamp,actor:uid};
      tx.set(ref('jobs',id),record);
      if(queue)updateQueue(tx,queueId,'QUEUED',id,stamp);
      tx.set(ref('quotas',uid),{lastJob:id,at:serverTimestamp()});
      audit(tx,id,'Tạo thực nghiệm');
      return {...record,id};
    });
  }
  function updateQueue(tx,queueId,status,jobId,stamp) {
    tx.update(source('experiments',queueId),{status,jobId,updatedAt:stamp,actor:uid});
  }
  async function linkedQueue(tx,job) {
    if(!job.queueId)return null;
    const snap=await tx.get(source('experiments',job.queueId));
    return snap.exists()&&snap.data().status==='QUEUED'&&snap.data().jobId===job.id?job.queueId:null;
  }
  async function transition(current,status) {
    return runTransaction(db,async tx=>{
      const snap=await tx.get(ref('jobs',current.id));
      if(!snap.exists()||!transitions[snap.data().status]?.includes(status))throw Error('Chuyển trạng thái không hợp lệ.');
      const queueId=status==='CANCELLED'?await linkedQueue(tx,row(snap)):null;
      const patch={status,updatedAt:now(),actor:uid};
      tx.update(ref('jobs',current.id),patch);
      if(queueId)updateQueue(tx,queueId,'WAITING','',patch.updatedAt);
      audit(tx,current.id,'Cập nhật trạng thái',status);
      return {...row(snap),...patch};
    });
  }
  async function importReport(current,bundle) {
    const result=await verifyReport(bundle,current);
    return runTransaction(db,async tx=>{
      const job=await tx.get(ref('jobs',current.id));
      const existing=await tx.get(ref('reports',current.id));
      const summary=await tx.get(ref('summaries',current.methodId));
      if(!job.exists())throw Error('Không còn tìm thấy thực nghiệm.');
      if(existing.exists()) {
        if(existing.data().checksum===bundle.sha256)return row(job);
        throw Error('Nhiệm vụ đã có báo cáo. Hãy tạo một thực nghiệm mới để chạy lại.');
      }
      if(!['QUEUED','RUNNING','PAUSED','CANCELLED'].includes(job.data().status)||
        (job.data().status==='CANCELLED'&&result.outcome!=='CANCELLED'))throw Error('Hãy xếp lịch hoặc bắt đầu nhiệm vụ trước khi nhập.');
      const queueId=await linkedQueue(tx,row(job));
      const stamp=now();
      tx.set(ref('reports',current.id),{jobId:current.id,methodId:current.methodId,methodVersion:current.methodVersion,
        packageChecksum:current.packageChecksum,methodContentHash:current.methodContentHash,
        checksum:bundle.sha256,payload:bundle.payload,source:'LOCAL',assurance:'UNVERIFIED',
        outcome:result.outcome,createdAt:stamp,actor:uid});
      const patch={status:result.status,outcome:result.outcome,reportChecksum:bundle.sha256,updatedAt:stamp,actor:uid};
      tx.update(ref('jobs',current.id),patch);
      if(queueId)updateQueue(tx,queueId,result.status==='CANCELLED'?'WAITING':'COMPLETED',
        result.status==='CANCELLED'?'':current.id,stamp);
      const kind=result.outcome==='FAILED'?'feedback':result.outcome==='PASSED'?'reviews':null;
      if(kind)writeHandoff(tx,current,kind,result,bundle.sha256,'',stamp);
      if(result.status==='COMPLETED'&&(!summary.exists()||summary.data().methodVersion<=current.methodVersion)) {
        tx.set(ref('summaries',current.methodId),{methodVersion:current.methodVersion,jobId:current.id,outcome:result.outcome,
          hasCounterexamples:result.counts.mismatches>0,actor:uid,updatedAt:stamp});
      }
      audit(tx,current.id,'Nhập báo cáo cục bộ',result.outcome);
      return {...row(job),...patch};
    });
  }
  async function report(current,record) {
    const saved=record||await get('reports',current.id);
    if(!saved)return null;
    const file={schema:REPORT,payload:saved.payload,sha256:saved.checksum};
    return {file,result:await verifyReport(file,current)};
  }
  async function latestReport() {
    const result=await getDocsFromServer(query(collection(db,...root,'reports'),orderBy('createdAt','desc'),limit(1)));
    const saved=result.docs[0];
    if(!saved)return null;
    const current=await get('jobs',saved.id);
    if(!current)throw Error('Không còn tìm thấy thực nghiệm của báo cáo gần nhất.');
    return {job:current,...await report(current,row(saved))};
  }
  function writeHandoff(tx,job,kind,result,checksum,notes,stamp) {
    const examples=kind==='feedback'?result.counterexamples.filter(item=>item.strategy!=='holdout')
      .map(({inputs,minimalInputs,reason,strategy})=>({inputs,minimalInputs:minimalInputs||inputs,reason,strategy})):[];
    tx.set(ref(kind,job.id),{jobId:job.id,methodId:job.methodId,methodVersion:job.methodVersion,
      reportChecksum:checksum,status:'WAITING',assurance:'UNVERIFIED',actor:uid,
      createdAt:stamp,notes,examples});
    audit(tx,job.id,kind==='feedback'?'Đề nghị nghiên cứu lại':'Chuyển sang hàng đợi Bước 4');
  }
  async function transfer(current,kind,notes) {
    if(typeof notes!=='string'||notes.length>2000)throw Error('Ghi chú quá dài.');
    if(!['feedback','reviews'].includes(kind))throw Error('Hàng đợi không hợp lệ.');
    const details=await report(current);
    if(!details || (kind==='feedback'?details.result.outcome!=='FAILED':details.result.outcome!=='PASSED')) {
      throw Error('Trạng thái báo cáo không phù hợp.');
    }
    return runTransaction(db,async tx=>{
      const saved=await tx.get(ref(kind,current.id));
      if(saved.exists())return;
      const sourceJob=await tx.get(ref('jobs',current.id));
      if(!sourceJob.exists()||sourceJob.data().reportChecksum!==details.file.sha256)throw Error('Nguồn báo cáo đã thay đổi.');
      writeHandoff(tx,current,kind,details.result,details.file.sha256,notes,now());
    });
  }
  async function annotate(job,reportRow,index,cause,notes) {
    const id=job.id+'-'+index;
    const existing=await get('annotations',id);
    return runTransaction(db,async tx=>{
      const latest=await tx.get(ref('annotations',id));
      if(latest.exists()&&latest.data().updatedAt!==existing?.updatedAt)throw Error('Ghi chú vừa được cập nhật.');
      tx.set(ref('annotations',id),{jobId:job.id,reportChecksum:reportRow.sha256,index,cause,notes,actor:uid,updatedAt:now()});
      audit(tx,job.id,'Ghi chú phản ví dụ',cause);
    });
  }
  async function counts() {
    const count=async expression=>(await getCountFromServer(expression)).data().count;
    const jobs=collection(db,...root,'jobs'), summaries=collection(db,...root,'summaries');
    const keys=['methods','tested','running','complete','passed','counterexamples','inconclusive'];
    const result=await Promise.all([
      collection(db,...phase2,'methods'),summaries,query(jobs,where('status','==','RUNNING')),query(jobs,where('status','==','COMPLETED')),
      query(summaries,where('outcome','==','PASSED')),query(summaries,where('hasCounterexamples','==',true)),
      query(summaries,where('outcome','in',['INCONCLUSIVE','UNSUPPORTED','ERROR'])),
    ].map(count));
    return Object.fromEntries(keys.map((key,i)=>[key,result[i]]));
  }
  const packageData=job=>unwrap(job.package,PACKAGE);
  const methodCurrent=async id=>{
    const snapshot=await getDocFromServer(source('methods',id));
    if(!snapshot.exists())throw Error('Không tìm thấy phương pháp.');
    return row(snapshot);
  };
  return {get,page,methods,methodCurrent,methodVersions,pending,method,create,transition,importReport,report,latestReport,transfer,annotate,counts,packageData,
    logs:jobId=>page('logs',null,[where('jobId','==',jobId)]),
    annotations:jobId=>page('annotations',null,[where('jobId','==',jobId)]),
    byCause:(cause,cursor=null)=>page('annotations',cursor,[where('cause','==',cause)]),
    feedbackFor:(methodId,cursor=null)=>page('feedback',cursor,[where('methodId','==',methodId)]),
    jobsFor:(methodId,cursor=null)=>page('jobs',cursor,[where('methodId','==',methodId)]),
    activePhase:status=>nonTerminal.includes(status),outcomes};
}
