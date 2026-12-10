import {eligible, questionSnapshot, splitBatches, requestKey, promptVersion, cleanRecord, roles,
  transition, completeResearchRole, classifyResearch, reviewedExperimentRecords, maxAttempts, bytes} from './model.mjs?v=runtime';

const root=['research','phase2'];
const source=['research','phase1'];
const date=()=>new Date().toISOString();
const kinds=['groups','knowledge','methods','experiments'];

export function createPhase2Store(sdk,db,uid) {
  const {doc,collection,query,where,orderBy,limit,startAfter,getDocFromServer,getDocsFromServer,getCountFromServer,runTransaction}=sdk;
  const ref=(...path)=>doc(db,...root,...path);
  const sourceRef=(kind,id)=>doc(db,...source,kind,id);
  const map=snap=>({...snap.data(),id:snap.id});
  const get=async(kind,id)=>{
    const snap=await getDocFromServer(ref(kind,id));
    return snap.exists()?map(snap):null;
  };
  async function page(kind,cursor) {
    const snapshots=await getDocsFromServer(query(collection(db,...root,kind),orderBy('updatedAt','desc'),
      ...(cursor?[startAfter(cursor)]:[]),limit(26)));
    return {rows:snapshots.docs.slice(0,25).map(map),cursor:snapshots.size>25?snapshots.docs[24]:null};
  }
  async function questions(ids,reader=getDocFromServer) {
    const rows=await Promise.all(ids.map(id=>reader(sourceRef('questions',id))));
    const result=await Promise.all(rows.map(async snap=>{
      const row=snap.exists()?map(snap):null;
      if(!eligible(row)) throw Error('Chỉ dùng câu thuộc tập Research và chưa xóa.');
      const exam=await reader(sourceRef('exam_sets',row.exam_id));
      if(!exam.exists() || exam.data().deleted_at) throw Error('Bộ đề nguồn không còn hoạt động.');
      const group=row.question_group_id?await reader(sourceRef('question_groups',row.question_group_id)):null;
      if(group && !group.exists()) throw Error('Nhóm dữ kiện nguồn không còn khả dụng.');
      return questionSnapshot(row,group&&map(group));
    }));
    return result;
  }
  const versions=rows=>rows.map(q=>({id:q.id,version:q.version,groupId:q.group?.id||'',groupVersion:q.group?.version||0}));
  async function originals(task,reader) {
    const rows=await questions(task.sources.map(item=>item.id),reader);
    if(JSON.stringify(versions(rows))!==JSON.stringify(task.sources.map(({id,version,groupId,groupVersion})=>({id,version,groupId,groupVersion})))) {
      throw Error('Câu nguồn đã thay đổi. Tạo nhiệm vụ mới từ phiên bản hiện tại.');
    }
    const classification=new Map((task.classification||[]).map(item=>[item.id,item]));
    return rows.map(row=>({...row,classification:classification.get(row.id)||row.classification}));
  }
  function writeAudit(tx,operation,target,details='') {
    tx.set(ref('logs',crypto.randomUUID()),{operation,target,details,actor:uid,updatedAt:date()});
  }
  async function createTasks({ids,title,objective,groupId='',mode='manual',model='',budget=0,maxTokens=1800,batchSize=4}) {
    if(!Array.isArray(ids)||!ids.length||ids.length>60 || typeof title!=='string' || !title.trim() || bytes(title)>240 ||
      typeof objective!=='string'||bytes(objective)>1000||!['manual','claude'].includes(mode) ||
      !Number.isFinite(budget)||budget<0||budget>100||!Number.isInteger(maxTokens)||maxTokens<256||maxTokens>4000||
      !Number.isInteger(batchSize)||batchSize<1||batchSize>4) throw Error('Thông tin nhiệm vụ không hợp lệ.');
    // Paid tasks retain the stored mode used by existing Firestore rules.
    if(mode==='claude' && (typeof model!=='string'||model.length>100||!/^(?:(?:openai|teamsoclo)\/)?[A-Za-z0-9._-]+$/.test(model)||budget<=0)) {
      throw Error('Cần mã mô hình và ngân sách USD.');
    }
    const originalsNow=await questions([...new Set(ids)].sort());
    const batches=splitBatches(originalsNow,batchSize);
    const created=[];
    for(const [i,batch] of batches.entries()) {
      const sources=versions(batch);
      const key=await requestKey({sources,objective:objective.trim(),model,mode,groupId,promptVersion});
      const saved=await runTransaction(db,async tx=>{
        const task=await tx.get(ref('tasks',key));
        if(task.exists())return {id:key,existing:true};
        const rows=await originals({sources},snap=>tx.get(snap));
        const group=groupId?await tx.get(ref('groups',groupId)):null;
        if(group&&!group.exists())throw Error('Nhóm dạng bài không tồn tại.');
        if(group?.data().archived)throw Error('Nhóm dạng bài đã được lưu trữ.');
        const classification=classifyResearch(rows,group?.data());
        if(classification.some(item=>!item.pattern))throw Error('Hãy gán dạng bài ở kho đề hoặc chọn nhóm dạng bài khi tạo nhiệm vụ.');
        const now=date();
        tx.set(ref('tasks',key),{title:title.trim(),objective:objective.trim(),groupId,mode,model,budget:budget/batches.length,maxTokens,
          sources,classification,batch:i+1,batches:batches.length,promptVersion,status:'DRAFT',paused:false,attempt:1,result:{},
          createdAt:now,updatedAt:now,version:1,actor:uid});
        writeAudit(tx,'Tạo nhiệm vụ',key);
        return {id:key,existing:false};
      });
      created.push(saved);
    }
    return created;
  }
  async function mutate(task,action,payload,requestedRole) {
    return runTransaction(db,async tx=>{
      const snap=await tx.get(ref('tasks',task.id)), before=snap.exists()?map(snap):null;
      if(!before||before.version!==task.version)throw Error('Nhiệm vụ đã thay đổi. Hãy tải lại.');
      let next={...before};
      if(action==='pause'||action==='resume') {
        if(!['QUEUED',...Object.keys(roles)].includes(before.status)) throw Error('Trạng thái không hỗ trợ tạm dừng.');
        next.paused=action==='pause';
      } else if(action==='transition') {
        const to=payload;
        if(!['QUEUED','RESEARCHING','CANCELLED','ARCHIVED','NEEDS_REVISION'].includes(to)) throw Error('Trạng thái do quy trình điều khiển.');
        next.status=transition(before.status,to);
        next.paused=false;
        if(to==='QUEUED'&&before.status!=='DRAFT') {
          if(before.attempt>=maxAttempts)throw Error('Đã đạt giới hạn số lần nghiên cứu.');
          next.attempt++;
          next.result={};
        }
      } else if(action==='import') {
        if(before.mode!=='manual'||before.paused||!roles[before.status])throw Error('Nhiệm vụ không nhận kết quả thủ công lúc này.');
        await originals(before,snap=>tx.get(snap));
        const role=requestedRole||roles[before.status];
        next={...next,...completeResearchRole(before,role,payload)};
      } else throw Error('Thao tác không hợp lệ.');
      delete next.id;
      next.version++;
      next.updatedAt=date();
      next.actor=uid;
      tx.set(ref('tasks',task.id,'versions',String(before.version)),before);
      tx.set(ref('tasks',task.id),next);
      if(action==='import'&&next.status==='READY_FOR_EXPERIMENT') {
        for(const {method,experiment} of reviewedExperimentRecords({...next,id:task.id},uid,next.updatedAt)) {
          tx.set(ref('methods',method.id),method);
          tx.set(ref('experiments',experiment.id),experiment);
        }
      }
      writeAudit(tx,action,task.id,next.status);
      return {...next,id:task.id};
    });
  }
  async function saveRecord(kind,form,old=null,links={}) {
    if(!kinds.includes(kind))throw Error('Kho không hợp lệ.');
    const values=cleanRecord(kind,form);
    const id=old?.id||crypto.randomUUID();
    return runTransaction(db,async tx=>{
      const snapshot=await tx.get(ref(kind,id));
      const before=snapshot.exists()?map(snapshot):null;
      if((before?.version||0)!==(old?.version||0))throw Error('Bản ghi đã thay đổi. Hãy tải lại.');
      let metadata={};
      if(kind==='experiments') {
        const method=await tx.get(ref('methods',links.methodId));
        if(!method.exists() || method.data().version!==links.methodVersion)throw Error('Phương pháp đã đổi phiên bản.');
        const runId=method.data().researchRunIds?.[0];
        const run=runId?await tx.get(ref('tasks',runId)):null;
        if(!run?.exists() || run.data().status!=='READY_FOR_EXPERIMENT')throw Error('Cần phương pháp có nhiệm vụ sẵn sàng thực nghiệm.');
        metadata={methodId:links.methodId,methodVersion:links.methodVersion,status:'WAITING'};
      } else {
        const cleanIds=value=>[...new Set(value||[])].filter(id=>typeof id==='string' && /^[\w-]{1,100}$/.test(id)).slice(0,100);
        metadata={relatedQuestionIds:cleanIds(links.relatedQuestionIds),requiredKnowledgeIds:cleanIds(links.requiredKnowledgeIds),
          researchRunIds:cleanIds(links.researchRunIds),problemTypeIds:cleanIds(links.problemTypeIds),
          verificationStatus:'PROPOSED',archived:links.archived===true};
      }
      const now=date();
      const record={...values,...metadata,id,actor:uid,version:(before?.version||0)+1,createdAt:before?.createdAt||now,updatedAt:now};
      if(before)tx.set(ref(kind,id,'versions',String(before.version)),before);
      tx.set(ref(kind,id),record);
      writeAudit(tx,old?'Sửa bản ghi':'Tạo bản ghi',kind+'/'+id);
      return record;
    });
  }
  async function regroup(target,other,selectedIds,split=false) {
    return runTransaction(db,async tx=>{
      const rows=await Promise.all([target,other].map(async expected=>{
        const snapshot=await tx.get(ref('groups',expected.id));
        const row=snapshot.exists()?map(snapshot):null;
        if(!row || row.version!==expected.version || row.archived) throw Error('Nhóm đã thay đổi hoặc đã lưu trữ.');
        return row;
      }));
      const [destination,origin]=rows;
      if(destination.id===origin.id)throw Error('Chọn hai nhóm khác nhau.');
      const moving=split?origin.relatedQuestionIds.filter(id=>selectedIds.includes(id)):origin.relatedQuestionIds;
      const assigned=[...new Set([...destination.relatedQuestionIds,...moving])];
      if(!moving.length||assigned.length>100)throw Error('Số câu được chuyển không hợp lệ.');
      const now=date();
      for(const [old,relatedQuestionIds,archived] of [[destination,assigned,false],
        [origin,origin.relatedQuestionIds.filter(id=>!moving.includes(id)),!split]]) {
        tx.set(ref('groups',old.id,'versions',String(old.version)),old);
        tx.set(ref('groups',old.id),{...old,relatedQuestionIds,archived,
          requiredKnowledgeIds:old.id===destination.id?[...new Set([...destination.requiredKnowledgeIds,...origin.requiredKnowledgeIds])].slice(0,100):old.requiredKnowledgeIds,
          version:old.version+1,actor:uid,updatedAt:now});
      }
      writeAudit(tx,split?'Tách nhóm':'Hợp nhất nhóm',destination.id,origin.id);
    });
  }
  async function history(kind,id) {
    const values=await getDocsFromServer(query(collection(db,...root,kind,id,'versions'),orderBy('version','desc'),limit(25)));
    return values.docs.map(map);
  }
  const counts=async()=>{
    const coll=kind=>collection(db,...root,kind);
    const targets={
      groups:coll('groups'),
      methods:coll('methods'),
      reviewing:query(coll('tasks'),where('status','==','REVIEWING')),
      waiting:query(coll('experiments'),where('status','==','WAITING')),
    };
    return Object.fromEntries(await Promise.all(Object.entries(targets).map(async ([key,target])=>
      [key,(await getCountFromServer(target)).data().count])));
  };
  return {get,page,counts,questions,originals,createTasks,mutate,saveRecord,regroup,history};
}
