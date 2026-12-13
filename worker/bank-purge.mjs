import {verifiedUid,firestore,readDocument} from './transport.mjs';
import {OWNER_UID} from './economy.mjs';
import {researchBody} from './research.mjs';
import {hash as bankSolveHash,bankMetrics as bankPurgeMetrics} from '../js/research/model.mjs';

const bankPurgeRoot = 'research/phase1/';
const bankPurgeId = /^(?!__.*__$)[A-Za-z0-9_-]{1,100}$/u;
const bankPurgeHistorySize = 40;
const bankPurgeRecordSize = 6;
const bankPurgeTrashed = row => Boolean(row.deleted_at || row.deleted);
const bankPurgeErrors = {unauthenticated:401,'admin-required':403,'bank-purge-owner':403,
  'invalid-request':400,'request-too-large':413,'method-not-allowed':405,'bank-purge-active':409,
  'bank-purge-stale':409,'bank-purge-parent':409,'bank-purge-exam-running':409,
  'configuration-error':503,'service-auth-failed':503,'database-error':503};

function bankPurgeInput(input) {
  if (!input || !['exam','question'].includes(input.kind) || typeof input.id !== 'string' ||
      !bankPurgeId.test(input.id) || !Number.isSafeInteger(input.version) || input.version < 1 || input.confirmed !== true) {
    throw Error('invalid-request');
  }
  return {kind:input.kind,id:input.id,version:input.version};
}

async function bankPurgePlan(tx, rows) {
  return Promise.all(rows.map(async row => {
    const history = await tx.list(row.name+'/versions',{namesOnly:true,limit:bankPurgeHistorySize});
    return {row,history,complete:history.length<bankPurgeHistorySize};
  }));
}

function bankPurgeWritePlan(tx, plan) {
  for (const {row,history,complete} of plan) {
    for (const item of history) tx.delete(item.name);
    if (complete) tx.delete(row.name);
  }
}

async function bankPurgeQuestionStats(db, tx, records) {
  const changes = new Map();
  function add(bucket, key, deltas, labels = {}) {
    const path = db.doc(bankPurgeRoot+bucket+'/'+key);
    const entry = changes.get(path) || {deltas:{},labels};
    for (const [field,delta] of Object.entries(deltas)) entry.deltas[field] = (entry.deltas[field] || 0)+delta;
    changes.set(path,entry);
  }
  for (const {name,data:row} of records) {
    if (row.deleted_at) continue;
    add('statistics','totals',bankPurgeMetrics({...row,question_id:name.split('/').at(-1)},-1));
    for (const digest of [row.content_hash,row.source_hash]) {
      if (typeof digest === 'string' && bankPurgeId.test(digest)) add('hashes',digest,{count:-1});
    }
    if (typeof row.family_hash === 'string' && bankPurgeId.test(row.family_hash)) {
      add('families',row.family_hash,{count:-1,
        ...(['research','validation','holdout'].includes(row.research_status) && {[row.research_status]:-1})});
    }
    for (const kind of ['subject','subtopic','source_name']) {
      const label = row[kind];
      if (label) add('breakdowns',await bankSolveHash(kind+':'+label),{count:-1},{kind,label});
    }
  }
  const paths = [...changes.keys()];
  if (!paths.length) return;
  const previous = await tx.getAll(...paths);
  paths.forEach((path,index) => {
    const stored = previous[index].data() || {};
    const {labels,deltas} = changes.get(path);
    tx.set(path,{...stored,...labels,...Object.fromEntries(Object.entries(deltas)
      .map(([field,delta])=>[field,Math.max(0,(stored[field] || 0)+delta)]))});
  });
}

export async function transactBankPurge(db, uid, command) {
  const {kind,id,version} = bankPurgeInput(command);
  const doc = path => db.doc(bankPurgeRoot+path);
  const rootPath = doc((kind==='exam' ? 'exam_sets/' : 'questions/')+id);
  return db.runTransaction(async tx => {
    const row = (await tx.get(rootPath)).data();
    if (!row) return {done:true,questions:0,groups:0};
    if (!bankPurgeTrashed(row)) throw Error('bank-purge-active');
    if (row.version !== version) throw Error('bank-purge-stale');

    const examId = kind==='exam' ? id : row.exam_id;
    if (typeof examId !== 'string' || !bankPurgeId.test(examId)) throw Error('bank-purge-parent');
    const exam = kind==='exam' ? row : (await tx.get(doc('exam_sets/'+examId))).data();
    if (!exam || (exam.exam_id && exam.exam_id!==examId)) throw Error('bank-purge-parent');
    if (exam.owner_uid && exam.owner_uid!==uid && uid!==OWNER_UID) throw Error('bank-purge-owner');
    if (kind==='question' && exam.purging) throw Error('bank-purge-exam-running');

    // The lock survives a network or browser interruption and blocks restores during the purge.
    if (!row.purging) {
      tx.update(rootPath,{purging:true});
      return {done:false,questions:0,groups:0};
    }
    if (kind==='exam') {
      const questions = await tx.list(doc('questions'),{field:'exam_id',value:id,limit:bankPurgeRecordSize});
      if (questions.length) {
        const plan = await bankPurgePlan(tx,questions);
        const finished = plan.filter(item=>item.complete).map(item=>item.row);
        await bankPurgeQuestionStats(db,tx,finished);
        bankPurgeWritePlan(tx,plan);
        for (const item of finished) tx.delete(doc('solveState/'+item.name.split('/').at(-1)));
        return {done:false,questions:finished.length,groups:0};
      }
      const groups = await tx.list(doc('question_groups'),{field:'exam_id',value:id,limit:bankPurgeRecordSize,namesOnly:true});
      if (groups.length) {
        const plan = await bankPurgePlan(tx,groups);
        bankPurgeWritePlan(tx,plan);
        return {done:false,questions:0,groups:plan.filter(item=>item.complete).length};
      }
    }
    const [item] = await bankPurgePlan(tx,[{name:rootPath,data:row}]);
    bankPurgeWritePlan(tx,[item]);
    const deletedQuestion = kind==='question' && item.complete;
    if (deletedQuestion) tx.delete(doc('solveState/'+id));
    return {done:item.complete,questions:Number(deletedQuestion),groups:0};
  });
}

export async function handleBankPurge(request, env, reply) {
  if (request.method!=='POST') return reply({ok:false,error:'method-not-allowed'},405);
  try {
    const uid = await verifiedUid(request,env);
    const account = await readDocument(env,'users/'+uid);
    if (!account || account.status==='banned' || (uid!==OWNER_UID && account.role!=='admin')) throw Error('admin-required');
    const input = await researchBody(request,2048);
    return reply({ok:true,result:await transactBankPurge(firestore(env),uid,input)});
  } catch (error) {
    const code = error.code || error.message;
    const known = Object.hasOwn(bankPurgeErrors,code);
    return reply({ok:false,error:known ? code : 'database-error'},known ? bankPurgeErrors[code] : 503);
  }
}
