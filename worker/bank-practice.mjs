import {verifiedUid,firestore,readDocument} from './transport.mjs';
import {researchBody} from './research.mjs';
import {publishedPdfQuestion,pdfBlockAssets,pdfStructure,hasBrokenPdfGlyph} from '../js/research/pdf-content.mjs';

const practiceBankPath = 'research/phase1/';
const practiceBankId = /^[A-Za-z0-9_-]{1,100}$/u;
const practiceImageMime = ['image/png','image/jpeg','image/webp'];
const practiceBankStatuses = {'unauthenticated':401,'access-denied':403,'practice-not-found':404,'method-not-allowed':405,
  'invalid-request':400,'request-too-large':413,'practice-too-large':413,'database-error':503,'service-auth-failed':503,'configuration-error':503};

function practicePublicContent(row) {
  return {
    content_blocks:row.content_blocks || [],option_blocks:row.option_blocks || {},source_bbox:row.source_bbox || [],
    source_image:row.source_image || '',attachments:pdfBlockAssets(row),
  };
}

function practiceBankAnswer(value,type) {
  if (Array.isArray(value) && type!=='multi_choice') return '';
  const raw = Array.isArray(value) ? value.join(',') : typeof value==='string' ? value : '';
  if (!raw.trim() || raw.length>1000) return '';
  if (type==='multi_choice') {
    const value = raw.toUpperCase().replace(/VÀ|[\s,;]+/gu,'');
    return /^[A-D]{1,4}$/u.test(value) ? [...new Set(value)].sort().join('') : '';
  }
  if (type==='true_false') {
    const compact = raw.toLowerCase().replace(/\b[a-d][.):]\s*/gu,'').replace(/[\s,;/-]+/gu,'');
    const values = compact.match(/đúng|sai|true|false|[đstf]/gu) || [];
    if (values.length===4 && values.join('')===compact) return values.map(item=>['đúng','true','đ','t'].includes(item) ? 'T' : 'F').join('');
    return '';
  }
  return raw.normalize('NFC').trim().replace(/\s+/gu,' ').toLowerCase();
}

async function practiceBankGroup(read,row) {
  if (!row.question_group_id) return null;
  const group = await read('question_groups',row.question_group_id);
  if (!group || group.deleted_at || group.deleted || group.exam_id!==row.exam_id ||
      [group.shared_context,group.question_latex,group.table_text].some(hasBrokenPdfGlyph)) {
    throw Error('practice-not-found');
  }
  if (group.extraction_version===3) {
    try {
      if (group.extraction_status!=='extracted' || !pdfStructure(group).content_blocks.length) throw Error('practice-not-found');
    } catch { throw Error('practice-not-found'); }
  } else if (group.attachments?.length) throw Error('practice-not-found');
  return {title:group.title,shared_context:group.shared_context,question_latex:group.question_latex,
    table_text:group.table_text,...practicePublicContent(group)};
}

export async function handleBankPractice(request,env,reply) {
  if (request.method!=='POST') return reply({ok:false,error:'method-not-allowed'},405);
  try {
    const uid = await verifiedUid(request,env);
    const user = await readDocument(env,'users/'+uid);
    if (!user || user.status==='banned') throw Error('access-denied');
    const input = await researchBody(request,64000);
    if (!input || !['catalog','exam','asset','grade'].includes(input.action)) throw Error('invalid-request');
    const {action,examId} = input;
    const db = firestore(env);
    const result = await db.runTransaction(async tx=>{
      const read = async (collection,id)=>{
        if (typeof id!=='string' || !practiceBankId.test(id)) throw Error('invalid-request');
        return (await tx.get(db.doc(practiceBankPath+collection+'/'+id))).data();
      };
      if (action==='catalog') {
        const docs = await tx.list(db.doc(practiceBankPath+'exam_sets'),{field:'practice_published',value:true,limit:100});
        return docs.filter(({data})=>!data.deleted && !data.deleted_at && !data.archived).map(({name,data})=>
          ({id:name.split('/').at(-1),title:data.title,exam_year:data.exam_year}));
      }
      const exam = await read('exam_sets',examId);
      if (!exam || exam.practice_published!==true || exam.deleted || exam.deleted_at || exam.archived) throw Error('practice-not-found');
      if (action==='asset') {
        const row = await read('questions',input.questionId);
        if (row?.exam_id!==examId || !publishedPdfQuestion(row)) throw Error('practice-not-found');
        const shared = await practiceBankGroup(read,row);
        const id = input.assetId;
        if (typeof id!=='string' || !/^[a-f0-9]{64}$/u.test(id) ||
            ![...pdfBlockAssets(row),...(shared?.attachments || [])].includes(id)) throw Error('practice-not-found');
        const meta = await read('attachments',id);
        if (!practiceImageMime.includes(meta?.mime) || !Number.isInteger(meta.chunks) || meta.chunks<1 || meta.chunks>4 ||
            !Number.isInteger(meta.size) || meta.size<1 || meta.size>1048576) throw Error('practice-not-found');
        const chunks = await Promise.all(Array.from({length:meta.chunks},(_,i)=>
          tx.get(db.doc(practiceBankPath+'attachments/'+id+'/parts/'+i))));
        const base64 = chunks.map(part=>part.data()?.base64 || '').join('');
        if (base64.length!==4*Math.ceil(meta.size/3) || !/^[A-Za-z0-9+/]+={0,2}$/u.test(base64)) throw Error('practice-not-found');
        return {id,mime:meta.mime,base64};
      }
      if (action==='grade' && (!input.answers || typeof input.answers!=='object' || Array.isArray(input.answers))) throw Error('invalid-request');
      const questions = [];
      let after;
      do {
        const docs = await tx.list(db.doc(practiceBankPath+'questions'),{field:'exam_id',value:examId,limit:251,after});
        for (const {name,data} of docs) {
          if (publishedPdfQuestion(data)) questions.push({...data,id:name.split('/').at(-1)});
        }
        if (questions.length>250) throw Error('practice-too-large');
        after = docs.length===251 ? docs.at(-1).name : undefined;
      } while (after);
      questions.sort((left,right)=>Number(left.source_page)-Number(right.source_page) ||
        left.question_number.localeCompare(right.question_number,'vi',{numeric:true}));
      const groups = new Map();
      const visible = [];
      for (const row of questions) {
        if (row.question_group_id && !groups.has(row.question_group_id)) {
          try { groups.set(row.question_group_id,await practiceBankGroup(read,row)); }
          catch (error) {
            if (error.message==='practice-not-found') groups.set(row.question_group_id,false);
            else throw error;
          }
        }
        if (groups.get(row.question_group_id)!==false) visible.push(row);
      }
      if (!visible.length) throw Error('practice-not-found');
      if (action==='grade') {
        const graded = input.questionId===undefined ? visible : visible.filter(row=>row.id===input.questionId);
        if (!graded.length) throw Error('practice-not-found');
        const items = graded.map(row=>{
          const fromAi = ['AI_SOLVER','AI_VERIFIED'].includes(row.answer_source);
          const verifiedAnswer = row.solving_status==='verified' || row.verification_status==='verified';
          const key = row.official_answer || (!fromAi || verifiedAnswer ? row.correct_answer : null);
          const expected = practiceBankAnswer(key,row.question_type);
          const provided = Object.hasOwn(input.answers,row.id) ? practiceBankAnswer(input.answers[row.id],row.question_type) : '';
          return {questionId:row.id,correct:expected ? expected===provided : null,
            correct_answer:key || null,reference_solution:row.reference_solution ||
              (row.solving_status==='verified' ? row.explanation || '' : '')};
        });
        return {items,correct:items.filter(item=>item.correct===true).length,total:items.filter(item=>item.correct!==null).length};
      }
      const payload = {id:examId,title:exam.title,questions:visible.map(row=>({
        id:row.id,question_id:row.id,question_number:row.question_number,question_type:row.question_type,source_page:row.source_page,
        question_text:row.question_text,question_latex:row.question_latex,options:row.options,
        shared_context:row.shared_context,table_text:row.table_text,group:groups.get(row.question_group_id) || null,
        ...practicePublicContent(row),
      }))};
      if (JSON.stringify(payload).length>2200000) throw Error('practice-too-large');
      return payload;
    });
    return reply({ok:true,result});
  } catch (error) {
    const code = error.code || error.message;
    return reply({ok:false,error:Object.hasOwn(practiceBankStatuses,code) ? code : 'invalid-request'},practiceBankStatuses[code] || 400);
  }
}
