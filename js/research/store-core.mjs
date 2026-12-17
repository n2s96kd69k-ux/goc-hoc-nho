import {
  exam, group, category, question, id, hash, digest, fingerprints, facets, queryFacets,
  adjustFamilies, bankMetrics, limits, validateImport, text, sourceFingerprint,
} from './model.mjs?v=research-teamsoclo';

const ROOT = ['research', 'phase1'];
const pageSize = 25;
const chunkSize = 350000;
const partsPerBatch = 16;
const writeBytes = 7*1024*1024;
const stamp = () => new Date().toISOString();
const uuid = () => crypto.randomUUID();
const unique = items => [...new Set(items.filter(Boolean))];
const data = snap => snap.exists() ? snap.data() : null;
const row = snap => ({...snap.data(), id:snap.id});
const sizes = value => new TextEncoder().encode(JSON.stringify(value)).length;
const trashChunkSize = 20;
const trashChunkBytes = 2.5*1024*1024;
export const wordMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const documentTypes = new Set(['application/pdf', wordMime]);
const fromBase64 = value => typeof Uint8Array.fromBase64 === 'function' ? Uint8Array.fromBase64(value)
  : Uint8Array.from(atob(value), char => char.charCodeAt(0));
const imageTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

export async function makeAsset(name, mime, bytes) {
  const document = documentTypes.has(mime);
  if ((!document && !imageTypes.has(mime)) || !bytes.length || bytes.length > (document ? limits.pdf : limits.image)) {
    throw Error('Chỉ nhận PDF hoặc Word (.docx) tối đa 100 MB hoặc ảnh PNG, JPEG, WebP tối đa 1 MB.');
  }
  const starts = (prefix, offset = 0) => prefix.every((byte, i) => bytes[i+offset] === byte);
  const ascii = value => [...value].map(char => char.charCodeAt(0));
  const valid = mime === 'application/pdf' ? starts(ascii('%PDF-'))
    : mime === wordMime ? starts([80,75,3,4])
    : mime === 'image/png' ? starts([137,80,78,71,13,10,26,10])
    : mime === 'image/jpeg' ? starts([255,216,255])
    : starts(ascii('RIFF')) && starts(ascii('WEBP'), 8);
  if (!valid) throw Error('Nội dung tệp không khớp với định dạng.');
  let base64 = '';
  if (typeof bytes.toBase64 === 'function') base64 = bytes.toBase64();
  else {
    // Encode in blocks divisible by three so the padding occurs only at the end.
    for (let i=0; i<bytes.length; i+=24000) base64 += btoa(String.fromCharCode(...bytes.subarray(i, i+24000)));
  }
  return {id:await digest(bytes), name:text(name, 240), mime, size:bytes.length, base64};
}
export async function fileAsset(file, allowed) {
  const mime = /\.pdf$/i.test(file.name) ? 'application/pdf' : /\.docx$/i.test(file.name) ? wordMime : file.type;
  if ((allowed === 'pdf' && mime !== 'application/pdf') || (allowed === 'word' && mime !== wordMime) ||
      (allowed === 'image' && !imageTypes.has(mime))) {
    throw Error('Loại tệp không phù hợp.');
  }
  const max = documentTypes.has(mime) ? limits.pdf : limits.image;
  if (file.size > max) throw Error('Tệp vượt quá ' + max/(1024*1024) + ' MB.');
  return makeAsset(file.name, mime, new Uint8Array(await file.arrayBuffer()));
}
export function assetBlob(asset) {
  const bytes = fromBase64(asset.base64);
  return new Blob([bytes], {type:asset.mime});
}

const groupHasMedia = group => Boolean(group?.attachments?.length || group?.table_text);
const sourceFields = ['question_type','question_text','question_latex','options','question_group_id','shared_context',
  'table_text','attachments','content_blocks','option_blocks','source_image','source_bbox','source_page','scan_review',
  'official_answer','correct_answer','answer_source'];
const groupSourceFields = ['shared_context','question_latex','table_text','attachments','content_blocks','source_image','source_bbox'];
const changed = (before, after, fields) => fields.some(key => JSON.stringify(before[key]) !== JSON.stringify(after[key]));
function invalidateSolver(value) {
  if (['AI_SOLVER','AI_VERIFIED'].includes(value.answer_source)) {
    value.correct_answer = value.official_answer || (value.extraction_version === 3 ? null : '');
    value.answer_source = value.official_answer ? 'OFFICIAL' : '';
    value.verification_status = value.official_answer ? 'reference' : 'unanswered';
    if (['holdout','validation'].includes(value.research_status)) value.research_status = 'research';
  }
  Object.assign(value,{ai_answer:null,explanation:'',quick_solution:'',ai_verification_notes:'',solving_status:'unsolved'});
  for (const field of ['ai_verification_mode','ai_verification_method','ai_verifier_provider','ai_verifier_model']) delete value[field];
}
export function createStore(sdk, db, actor, {systemOwner = false} = {}) {
  const {collection, doc, getDocFromServer, getDocsFromServer, getCountFromServer, query, where, limit, startAfter, orderBy,
    runTransaction, increment} = sdk;
  const ref = (...segments) => doc(db, ...ROOT, ...segments);
  const col = (...segments) => collection(db, ...ROOT, ...segments);
  const get = async (kind, key) => {
    if (!key) return null;
    const snap = await getDocFromServer(ref(kind, id(key)));
    return snap.exists() ? row(snap) : null;
  };
  async function page(kind, constraints = [], cursor = null, size = pageSize) {
    const specs = [...constraints, ...(cursor ? [startAfter(cursor)] : []), limit(size+1)];
    const result = await getDocsFromServer(query(col(kind), ...specs));
    const rows = result.docs.slice(0, size);
    return {rows:rows.map(row), cursor:result.docs.length > size ? rows.at(-1) : null};
  }
  async function all(kind, constraints = []) {
    const result = [];
    let cursor;
    do {
      const part = await page(kind, constraints, cursor, 100);
      result.push(...part.rows);
      cursor = part.cursor;
    } while (cursor);
    return result;
  }
  const read = async (tx, kind, key) => data(await tx.get(ref(kind, key)));
  const openExam = (value, examId) => value && !value.deleted_at && !value.deleted && (!value.exam_id || value.exam_id === examId);
  function checkExamScope(value, examId) {
    if (!openExam(value,examId)) {
      throw Error('Không tìm thấy bộ đề đang hoạt động.');
    }
  }
  function checkTrashScope(value, examId) {
    checkExamScope(value,examId);
    if (value.owner_uid && value.owner_uid !== actor() && !systemOwner) {
      throw Error('Bạn không có quyền chuyển câu hỏi của bộ đề “' + value.title + '”.');
    }
  }
  const questionFacet = (key, deleted) => (deleted ? 'deleted:' : 'active:') + (queryFacets({exam_id:key})[0] || '*');
  const openExams = async () => (await all('exam_sets')).filter(value => openExam(value,value.id));
  async function listExamQuestions(examId, deleted = false) {
    const key = id(examId);
    if (!key) throw Error('Chọn bộ đề trước.');
    checkExamScope(await get('exam_sets',key),key);
    return (await all('questions',[where('exam_id','==',key)])).filter(value => Boolean(value.deleted_at) === deleted);
  }
  async function listQuestionScope(examId, deleted = false) {
    if (examId) return listExamQuestions(examId,deleted);
    const [exams,rows] = await Promise.all([openExams(),all('questions',[where('facets','array-contains',questionFacet('',deleted))])]);
    const keys = new Set(exams.map(value => value.id));
    return rows.filter(value => keys.has(value.exam_id) && Boolean(value.deleted_at) === deleted);
  }
  async function countExamQuestions(key, deleted = false) {
    const result = await getCountFromServer(query(col('questions'),where('facets','array-contains',questionFacet(key,deleted))));
    return result.data().count;
  }
  async function countQuestionScope(examId, deleted = false) {
    if (examId) return countExamQuestions(examId,deleted);
    const exams = await openExams();
    let total = 0;
    for (let start=0; start<exams.length; start+=12) {
      const counts = await Promise.all(exams.slice(start,start+12).map(value => countExamQuestions(value.id,deleted)));
      total += counts.reduce((sum,count) => sum+count,0);
    }
    return total;
  }
  function putAsset(tx, asset) {
    const {id:key, base64, ...metadata} = asset;
    const chunks = Math.ceil(base64.length/chunkSize);
    tx.set(ref('attachments', key), {...metadata, chunks, created_at:stamp()});
    for (let i=0; i<chunks; i++) tx.set(ref('attachments', key, 'parts', String(i)), {
      base64:base64.slice(i*chunkSize, (i+1)*chunkSize),
    });
  }
  // Publish metadata after every part is saved so readers never see an incomplete file.
  // Content-addressed parts let interrupted uploads resume without overwriting existing data.
  async function stageLargeAssets(assets) {
    const inline = [];
    for (const asset of assets) {
      if (asset.base64.length <= 5*1024*1024) {
        inline.push(asset);
        continue;
      }
      const {id:key,base64,...metadata} = asset;
      if (await get('attachments',key)) continue;
      const chunks = Math.ceil(base64.length/chunkSize);
      for (let start=0; start<chunks; start+=partsPerBatch) {
        const parts = Array.from({length:Math.min(partsPerBatch,chunks-start)},(_,i)=>ref('attachments',key,'parts',String(start+i)));
        await runTransaction(db,async tx=>{
          const existing = await Promise.all(parts.map(part=>tx.get(part)));
          parts.forEach((part,i)=>{
            if (existing[i].exists()) return;
            const offset = (start+i)*chunkSize;
            tx.set(part,{base64:base64.slice(offset,offset+chunkSize)});
          });
        });
      }
      await runTransaction(db,async tx=>{
        if (!await read(tx,'attachments',key)) {
          tx.set(ref('attachments',key),{...metadata,chunks,created_at:stamp()});
        }
      });
    }
    return inline;
  }
  async function saveScanAsset(asset) {
    const [inline] = await stageLargeAssets([asset]);
    if (!inline) return asset.id;
    await runTransaction(db,async tx=>{
      if (!await read(tx,'attachments',inline.id)) putAsset(tx,inline);
    });
    return asset.id;
  }
  async function loadAsset(key) {
    const value = await get('attachments', key);
    if (!value || !Number.isInteger(value.chunks) || value.chunks < 1 || value.chunks > Math.ceil(Math.ceil(limits.pdf/3)*4/chunkSize)) {
      throw Error('Không tìm thấy tệp đính kèm.');
    }
    const chunks = [];
    for (let start=0; start<value.chunks; start+=partsPerBatch) {
      const batch = await Promise.all(Array.from({length:Math.min(partsPerBatch,value.chunks-start)}, (_, i) =>
        getDocFromServer(ref('attachments',key,'parts',String(start+i)))));
      if (batch.some(snapshot => !snapshot.exists())) throw Error('Tệp đính kèm bị thiếu dữ liệu.');
      chunks.push(...batch.map(part => part.data().base64));
    }
    return {id:key, name:value.name, mime:value.mime, size:value.size, base64:chunks.join('')};
  }
  function writeRecord(tx, kind, key, previous, value) {
    if (previous) tx.set(ref(kind, key, 'versions', String(previous.version)), {
      ...previous, saved_at:stamp(), replaced_by:actor(),
    });
    tx.set(ref(kind, key), value);
  }
  function versioned(previous, fields) {
    const now = stamp();
    return {...fields, created_at:previous?.created_at || now, updated_at:now,
      updated_by:actor(), version:(previous?.version || 0)+1};
  }
  function checkVersion(previous, version) {
    if ((previous?.version || 0) !== (version || 0)) throw Error('Dữ liệu đã thay đổi ở nơi khác. Hãy mở lại trước khi lưu.');
  }

  function updateMetrics(tx, before, after) {
    const deltas = {};
    for (const m of [...before.map(value => bankMetrics(value, -1)), ...after.map(value => bankMetrics(value, 1))]) {
      for (const [key, delta] of Object.entries(m)) deltas[key] = (deltas[key] || 0) + delta;
    }
    const fields = Object.entries(deltas).filter(([, delta]) => delta).map(([key, delta]) => [key, increment(delta)]);
    if (fields.length) tx.set(ref('statistics','totals'), Object.fromEntries(fields), {merge:true});
  }
  async function breakdown(before, after) {
    const changes = new Map();
    for (const [rows, direction] of [[before,-1],[after,1]]) {
      for (const value of rows) {
        if (!value?.exam_id || value.deleted_at) continue;
        for (const kind of ['subject','subtopic','source_name']) {
          const label = value[kind];
          if (!label) continue;
          const key = kind + ':' + label;
          const item = changes.get(key) || {kind, label, count:0};
          item.count += direction;
          changes.set(key, item);
        }
      }
    }
    return Promise.all([...changes.entries()].filter(([, value]) => value.count).map(async ([key, value]) =>
      [await hash(key), {...value, count:increment(value.count)}]));
  }

  // Read every dependency before the first write. Retries recheck edit versions and split membership.
  async function saveQuestions(entries, {exams:newExams = [], groups:newGroups = [], assets = [], standaloneAssets = [], operationId = '', updatedGroup = null,
    expectedExamId = '', expectedDeleted} = {}) {
    if (entries.length > limits.transactionQuestions || newExams.length > limits.transactionQuestions || newGroups.length > limits.transactionQuestions) {
      throw Error('Chia thành các lượt tối đa ' + limits.transactionQuestions + ' câu, bộ đề và nhóm dữ kiện.');
    }
    if (sizes({entries, newExams, newGroups, assets, standaloneAssets, updatedGroup}) > writeBytes) throw Error('Lượt lưu quá lớn. Hãy chia tệp hoặc số câu thành nhiều lượt.');
    const scope = id(expectedExamId);
    const trash = typeof expectedDeleted === 'boolean';
    if (trash && (!scope || newExams.length || newGroups.length || assets.length || standaloneAssets.length || updatedGroup ||
        entries.some(entry => !entry.id || !Number.isInteger(entry.version) || entry.version < 1 || entry.deleted !== !expectedDeleted))) {
      throw Error('Thiếu bộ đề, phiên bản hoặc trạng thái câu hỏi cần thay đổi.');
    }
    const items = entries.map(entry => ({...entry, key:entry.id ? id(entry.id) : uuid(), value:trash ? null : question(entry.value)}));
    if (unique(items.map(item => item.key)).length !== items.length) throw Error('Lượt lưu chứa mã câu bị lặp.');
    const examData = new Map(newExams.map(item => [id(item.id), exam(item)]));
    const groupData = new Map(newGroups.map(item => [id(item.id), {...group(item), exam_id:id(item.exam_id)}]));
    const assetsById = new Map([...assets, ...standaloneAssets].map(asset => [asset.id, asset]));
    return runTransaction(db, async tx => {
      const receipt = operationId ? await read(tx,'operations',id(operationId)) : null;
      if (receipt) {
        if (trash && (receipt.actor !== actor() || receipt.exam_id !== scope || receipt.deleted !== !expectedDeleted ||
            JSON.stringify(receipt.questions) !== JSON.stringify(items.map(item => item.key)))) {
          throw Error('Mã thao tác không khớp phạm vi bộ đề hoặc danh sách câu hỏi.');
        }
        return receipt.questions;
      }
      const existingScanRecords = await Promise.all([
        ...[...examData.keys()].filter(key=>key.startsWith('scan-')).map(key=>read(tx,'exam_sets',key)),
        ...[...groupData.keys()].filter(key=>key.startsWith('scan-')).map(key=>read(tx,'question_groups',key)),
      ]);
      if (existingScanRecords.some(Boolean)) throw Error('Một phần tác vụ đã được nhập ở phiên khác. Hãy mở lại kết quả trước khi nhập tiếp.');
      const previous = await Promise.all(items.map(item => read(tx, 'questions', item.key)));
      items.forEach((item, i) => {
        const old = previous[i];
        checkVersion(old, item.version);
        if (old?.purging) throw Error('Câu hỏi đang được xóa vĩnh viễn.');
        if ((scope && (old?.exam_id !== scope || (!trash && item.value.exam_id !== scope))) ||
            (trash && Boolean(old.deleted_at) !== expectedDeleted)) {
          throw Error('Câu hỏi không thuộc bộ đề hoặc trạng thái đã thay đổi.');
        }
        if (trash) item.value = old;
      });
      const exams = new Map(examData);
      const groups = new Map(groupData);
      const updateGroupKey = updatedGroup?.id;
      await Promise.all([
        ...unique(items.map(item => item.value.exam_id).concat([...groupData.values()].map(value => value.exam_id),updatedGroup?.exam_id))
          .filter(key => !exams.has(key)).map(async key => exams.set(key, await read(tx,'exam_sets',key))),
        ...unique(items.map(item => item.value.question_group_id).concat(previous.map(value => value?.question_group_id),updateGroupKey)).filter(key => !groups.has(key))
          .map(async key => groups.set(key, await read(tx,'question_groups',key))),
      ]);
      if (scope) checkExamScope(exams.get(scope),scope);
      const oldGroup = groups.get(updateGroupKey);
      const previousGroups = new Map(groups);
      if (updatedGroup) {
        checkVersion(oldGroup,updatedGroup.version);
        if ((oldGroup.membership_version || 0) !== updatedGroup.membership_version) {
          throw Error('Danh sách câu trong nhóm vừa thay đổi. Hãy mở lại nhóm trước khi lưu.');
        }
        if (!exams.get(oldGroup.exam_id) || exams.get(oldGroup.exam_id).deleted_at) throw Error('Bộ đề đã bị xóa.');
        groups.set(updateGroupKey,versioned(oldGroup,{...group(updatedGroup),exam_id:oldGroup.exam_id,
          group_id:updateGroupKey, membership_version:oldGroup.membership_version || 0}));
      }
      const referenced = unique([
        ...standaloneAssets.map(asset => asset.id),
        ...(updatedGroup?.attachments || []),
        ...(trash ? [] : items.flatMap(item => item.value.attachments)),
        ...[...examData.values(), ...groupData.values()].flatMap(value => value.attachments),
      ]);
      const savedAssets = new Map(await Promise.all(referenced.map(async key => [key, await read(tx,'attachments',key)])));
      if (referenced.some(key => !(savedAssets.get(key) || assetsById.has(key)))) throw Error('Một tệp tham chiếu chưa có trong kho hoặc trong JSON.');
      for (const value of groupData.values()) {
        if (!exams.get(value.exam_id) || exams.get(value.exam_id).deleted_at) throw Error('Nhóm dữ kiện thiếu bộ đề hợp lệ.');
      }
      const next = await Promise.all(items.map(async (item, i) => {
        const value = item.value;
        const parent = exams.get(value.exam_id);
        const shared = groups.get(value.question_group_id);
        if (!parent || parent.deleted_at) throw Error('Bộ đề đã bị xóa hoặc chưa được lưu.');
        if (value.question_group_id && (!shared || shared.exam_id !== value.exam_id)) {
          throw Error('Nhóm dữ kiện phải thuộc cùng bộ đề.');
        }
        const old = previous[i];
        if (trash) return versioned(old,{...old,group_media:groupHasMedia(shared),deleted_at:item.deleted ? stamp() : null});
        const merged = {...value};
        const groupEdited = updatedGroup && value.question_group_id === updateGroupKey && changed(oldGroup,shared,groupSourceFields);
        if (old && (old.ai_answer || old.solving_status && old.solving_status !== 'unsolved') &&
            (groupEdited || changed(old,value,sourceFields))) invalidateSolver(merged);
        for (const field of ['source_name','source_url','source_type','exam_year']) {
          merged[field] ||= parent[field];
        }
        const {exact, family} = await fingerprints(merged,shared || {});
        const sourceHash = await sourceFingerprint(merged);
        const keepVerifier = old?.verification_status === 'verified' && old.content_hash === exact
          && old.correct_answer === merged.correct_answer && old.answer_source === merged.answer_source
          && old.question_group_id === merged.question_group_id;
        return versioned(old, {...merged, question_id:item.key, content_hash:exact, family_hash:family, source_hash:sourceHash,
          group_media:groupHasMedia(shared), deleted_at:item.deleted ? stamp() : null,
          verified_by:merged.verification_status === 'verified' ? (keepVerifier && old.verified_by || actor()) : '',
          verified_at:merged.verification_status === 'verified' ? (keepVerifier && old.verified_at || stamp()) : null,
        });
      }));
      const families = new Map();
      const hashes = new Map();
      await Promise.all([
        ...unique([...previous, ...next].map(value => value?.family_hash)).map(async key =>
          families.set(key, await read(tx,'families',key) || {})),
        ...unique([...previous, ...next].flatMap(value => [value?.content_hash,value?.source_hash])).map(async key =>
          hashes.set(key, {...await read(tx,'hashes',key)})),
      ]);
      const activeBefore = previous.filter(value => value && !value.deleted_at);
      function changeOrigin(value, delta) {
        const origin = hashes.get(value.source_hash);
        if (origin) origin.count = (origin.count || 0) + delta;
      }
      activeBefore.forEach(value => {
        changeOrigin(value,-1);
        const counts = hashes.get(value.content_hash);
        counts.count = (counts.count || 0) - 1;
        const family = families.get(value.family_hash);
        family.count = (family.count || 0) - 1;
      });
      for (const [index, value] of next.entries()) {
        if (value.deleted_at) continue;
        const counts = hashes.get(value.content_hash), family = families.get(value.family_hash);
        if (value.duplicate_status !== 'dismissed' || (previous[index]?.content_hash !== value.content_hash)) {
          value.duplicate_status = counts.count > 0 ? 'exact' : family.count > 0 || hashes.get(value.source_hash)?.count > 0 ? 'similar' : '';
        }
        counts.count = (counts.count || 0) + 1;
        family.count = (family.count || 0) + 1;
        changeOrigin(value,1);
      }
      const familySplits = new Map([...families].map(([key,value]) => [key, {
        research:value.research || 0, validation:value.validation || 0, holdout:value.holdout || 0,
      }]));
      adjustFamilies(familySplits, previous, next);
      const membershipChanges = new Set();
      for (let i=0; i<next.length; i++) {
        const before = previous[i] && !previous[i].deleted_at ? previous[i].question_group_id : '';
        const after = !next[i].deleted_at ? next[i].question_group_id : '';
        if (before === after) continue;
        if (before) membershipChanges.add(before);
        if (after) membershipChanges.add(after);
      }
      const stats = await breakdown(previous, next);
      // Re-evaluate previous question media from the live group, even after a group edit.
      const metricsBefore = previous.map(value => value ? {...value,group_media:groupHasMedia(previousGroups.get(value.question_group_id))} : value);
      const newAssets = referenced.filter(key => !savedAssets.get(key)).map(key => assetsById.get(key));
      const writes = items.length + previous.filter(Boolean).length + examData.size + groupData.size + stats.length
        + families.size + hashes.size + membershipChanges.size + (updatedGroup ? 2 : 0) + 2 + newAssets.reduce((sum, asset) => sum+1+Math.ceil(asset.base64.length/chunkSize), 0);
      if (writes > 450 || sizes({previous, next, assets:newAssets}) > writeBytes) {
        throw Error('Lượt lưu vượt giới hạn giao dịch. Hãy chia thành nhiều lượt nhỏ hơn.');
      }
      newAssets.forEach(asset => putAsset(tx, asset));
      examData.forEach((value,key) => tx.set(ref('exam_sets', key), versioned(null, {...value, exam_id:key, deleted_at:null, deleted:false})));
      groupData.forEach((value,key) => tx.set(ref('question_groups', key), versioned(null, value)));
      if (updatedGroup) writeRecord(tx,'question_groups',updateGroupKey,oldGroup,groups.get(updateGroupKey));
      membershipChanges.forEach(key => tx.set(ref('question_groups',key),{membership_version:increment(1)},{merge:true}));
      families.forEach((value,key) => tx.set(ref('families',key), {...value, ...familySplits.get(key)}));
      hashes.forEach((value,key) => tx.set(ref('hashes',key), value));
      stats.forEach(([key,value]) => tx.set(ref('breakdowns',key), value, {merge:true}));
      next.forEach((value,i) => writeRecord(tx, 'questions', value.question_id, previous[i], {...value, facets:['*', 'family:'+value.family_hash, value.source_hash, ...facets(value)].filter(Boolean).map(key => (value.deleted_at ? 'deleted:' : 'active:') + key)}));
      updateMetrics(tx, metricsBefore, [...next, ...examData.values()]);
      const keys = next.map(value => value.question_id);
      if (operationId) tx.set(ref('operations',id(operationId)),{questions:keys,created_at:stamp(),actor:actor(),
        ...(trash ? {exam_id:scope,deleted:!expectedDeleted} : {})});
      return keys;
    });
  }

  function validateTrashRows(scope, rows, deleted) {
    if (!scope || typeof deleted !== 'boolean' || rows.some(value => value.exam_id !== scope ||
        Boolean(value.deleted_at) === deleted || !id(value.id) || !Number.isInteger(value.version) || value.version < 1) ||
        new Set(rows.map(value => value.id)).size !== rows.length) {
      throw Error('Danh sách chứa câu hỏi sai bộ đề, phiên bản hoặc trạng thái.');
    }
  }
  async function changeQuestionTrash(examId, rows, deleted, {operationId = uuid(), onProgress = () => {}} = {}) {
    const scope = id(examId);
    validateTrashRows(scope,rows,deleted);
    checkExamScope(await get('exam_sets',scope),scope);
    let chunk = [], bytes = 0, index = 0, saved = 0;
    async function writeChunk() {
      await saveQuestions(chunk,{expectedExamId:scope,expectedDeleted:!deleted,operationId:operationId + '-' + index++});
      saved += chunk.length;
      onProgress(saved,rows.length);
      chunk = [];
      bytes = 0;
    }
    try {
      for (const value of rows) {
        const cost = sizes(value);
        if (chunk.length && (chunk.length === trashChunkSize || bytes + cost > trashChunkBytes)) await writeChunk();
        chunk.push({id:value.id,version:value.version,deleted});
        bytes += cost;
      }
      if (chunk.length) await writeChunk();
      return saved;
    } catch (error) {
      if (!saved) throw error;
      throw Error('Đã hoàn tất ' + saved + '/' + rows.length + ' câu. ' + error.message,{cause:error});
    }
  }

  async function changeQuestionScopeTrash(examId, rows, deleted, {operationId = uuid(), onProgress = () => {}} = {}) {
    if (examId) return changeQuestionTrash(examId,rows,deleted,{operationId,onProgress});
    const groups = new Map();
    for (const row of rows) {
      const group = groups.get(row.exam_id) || [];
      group.push(row);
      groups.set(row.exam_id,group);
    }
    const exams = new Map((await openExams()).map(value => [value.id,value]));
    for (const [key,group] of groups) {
      validateTrashRows(key,group,deleted);
      checkTrashScope(exams.get(key),key);
    }
    let completed = 0, saved = 0, index = 0;
    try {
      for (const [key,group] of groups) {
        completed += await changeQuestionTrash(key,group,deleted,{operationId:operationId + '-' + index++,onProgress:count => {
          saved = completed + count;
          onProgress(saved,rows.length);
        }});
      }
      return completed;
    } catch (error) {
      if (!saved) throw error;
      throw Error('Đã hoàn tất ' + saved + '/' + rows.length + ' câu trong kho. ' + error.message,{cause:error});
    }
  }

  async function saveRecord(kind, value, original, assets = [], deleted = false) {
    const normalize = {exam_sets:exam, question_groups:group, categories:category}[kind];
    const fields = normalize(value);
    const key = original ? id(original.id) : uuid();
    const examId = kind === 'question_groups' ? id(value.exam_id) : null;
    if (kind === 'question_groups' && original) {
      const current = await get(kind,key);
      checkVersion(current,original.version);
      const linked = await all('questions',[where('question_group_id','==',key)]);
      const entries = linked.filter(row => !row.deleted_at).map(row => ({
        id:row.id,version:row.version,value:row.scan_review ? {...row,scan_review:'pending'} : row,
      }));
      await saveQuestions(entries,{assets,updatedGroup:{...fields,id:key,exam_id:examId,
        version:current.version,membership_version:current.membership_version || 0}});
      return key;
    }
    assets = await stageLargeAssets(assets);
    if (sizes({fields, assets}) > writeBytes) throw Error('Lượt lưu tệp quá lớn.');
    return runTransaction(db, async tx => {
      const previous = await read(tx, kind, key);
      checkVersion(previous, original?.version);
      if (previous?.purging) throw Error('Bản ghi đang được xóa vĩnh viễn.');
      if (examId) {
        const parent = await read(tx, 'exam_sets', examId);
        if (!parent || parent.deleted_at || (previous && previous.exam_id !== examId)) throw Error('Bộ đề không hợp lệ.');
      }
      const assetRows = new Map(await Promise.all((fields.attachments || []).map(async key => [key, await read(tx,'attachments',key)])));
      const sources = new Map(assets.map(asset => [asset.id, asset]));
      for (const [assetKey, stored] of assetRows) {
        if (stored) continue;
        const asset = sources.get(assetKey);
        if (!asset) throw Error('Tệp chưa được lưu.');
        putAsset(tx, asset);
      }
      const record = versioned(previous, {...fields, deleted_at:deleted ? stamp() : null, deleted,
        ...(examId ? {exam_id:examId, group_id:key, membership_version:0} : {}),
        ...(kind === 'exam_sets' ? {exam_id:key,...(Object.hasOwn(previous || {},'owner_uid') && {owner_uid:previous.owner_uid})} : {}),
      });
      writeRecord(tx, kind, key, previous, record);
      if (kind === 'exam_sets') updateMetrics(tx, [previous], [record]);
      return key;
    });
  }
  async function duplicateMatches(value, context) {
    const shared = context ?? await get('question_groups',value.question_group_id);
    const {exact, family} = await fingerprints(value,shared || {});
    const origin = await sourceFingerprint(value);
    const related = ['active:family:' + family, ...(origin ? ['active:' + origin] : [])];
    const matches = await page('questions',[where('facets','array-contains-any',related)],null,20);
    return matches.rows.map(other => ({
      ...other, match:other.content_hash === exact ? 'exact' : 'similar',
      same_source:Boolean(origin && other.source_hash === origin),
    }));
  }

  async function exportRows(questionRows, explicitExams = [], explicitGroups = [], includeFiles = true) {
    const exams = new Map(explicitExams.map(value => [value.id,value]));
    const groups = new Map(explicitGroups.map(value => [value.id,value]));
    const questions = questionRows.map(({facets:ignored, ...value}) => value);
    await Promise.all([
      ...unique(questions.map(value => value.exam_id)).filter(key => !exams.has(key)).map(async key => exams.set(key, await get('exam_sets',key))),
      ...unique(questions.map(value => value.question_group_id)).filter(key => !groups.has(key)).map(async key => groups.set(key, await get('question_groups',key))),
    ]);
    const exam_sets = [...exams.values()].filter(Boolean);
    const question_groups = [...groups.values()].filter(Boolean);
    const keys = unique([...questions, ...exam_sets, ...question_groups].flatMap(value => value.attachments || []));
    const attachments = [];
    if (includeFiles) for (const key of keys) attachments.push(await loadAsset(key));
    return {format:'gochocnho-research-v1', exported_at:stamp(), exam_sets, question_groups, questions, attachments};
  }
  async function prepareImport(payload, selectedExam, detectDuplicates = true, localAssets = [], {scanJobId} = {}) {
    const input = Array.isArray(payload) ? {} : payload;
    const candidates = Array.isArray(payload) ? payload : input.questions;
    const pending = Array.isArray(candidates) ? candidates.map(row=>row?.extraction_version===3 ?
      {...row,scan_review:'pending',math_validated:false,
        research_status:row.research_status && row.research_status!=='research' ? 'research' : row.research_status} : row) : candidates;
    const checked = validateImport(Array.isArray(payload) ? pending : {...input,questions:pending});
    const scanId = (kind,key) => hash(JSON.stringify([scanJobId,kind,key])).then(value=>'scan-'+value);
    const parseRecords = async (records, parse, kind) => {
      if (records == null) return new Map();
      if (!Array.isArray(records) || records.length > limits.questions) throw Error('Số bộ đề hoặc nhóm dữ kiện vượt giới hạn.');
      const entries = new Map();
      for (const value of records) {
        const old = id(value.id || value.exam_id);
        if (!old || entries.has(old)) throw Error('Bản nhập chứa mã bộ đề hoặc nhóm rỗng hoặc bị lặp.');
        entries.set(old, {old,id:scanJobId ? await scanId(kind,old) : uuid(),...parse(value)});
      }
      return entries;
    };
    const exams = await parseRecords(input.exam_sets,value=>({...exam(value),practice_published:false}),'exam');
    const groups = await parseRecords(input.question_groups, value => ({...group(value), exam_id:id(value.exam_id)}),'group');
    for (const value of groups.values()) {
      value.exam_id = (exams.get(value.exam_id)?.id || selectedExam);
      if (!value.exam_id) throw Error('Thiếu bộ đề của nhóm dữ kiện.');
    }
    if (!Array.isArray(input.attachments ?? []) || (input.attachments?.length || 0) > 240) throw Error('Danh sách tệp không hợp lệ.');
    const assets = [...localAssets];
    for (const entry of input.attachments || []) {
      if (typeof entry.base64 !== 'string' || entry.base64.length > 7*1024*1024) throw Error('Tệp trong JSON không hợp lệ.');
      const value = await makeAsset(entry.name, entry.mime, Uint8Array.from(atob(entry.base64), char => char.charCodeAt(0)));
      if (value.id !== entry.id) throw Error('Mã kiểm tra tệp không khớp.');
      assets.push(value);
    }
    const rows = [], imported = new Set();
    if (scanJobId) {
      const records = await Promise.all([
        ...[...exams.values()].map(async value=>[value,await get('exam_sets',value.id)]),
        ...[...groups.values()].map(async value=>[value,await get('question_groups',value.id)]),
      ]);
      for (const [value,existing] of records) {
        if (!existing) continue;
        if (existing.deleted_at || existing.deleted || existing.purging) throw Error('Bộ đề hoặc nhóm của tác vụ đã vào thùng rác.');
        imported.add(value.id);
      }
    }
    const knownAssets = new Map(assets.map(asset => [asset.id, true]));
    async function missingFiles(attachments) {
      for (const key of attachments) {
        if (!knownAssets.has(key)) knownAssets.set(key,Boolean(await get('attachments',key)));
        if (!knownAssets.get(key)) return true;
      }
      return false;
    }
    for (const record of [...exams.values(), ...groups.values()]) {
      if (await missingFiles(record.attachments)) throw Error('Bộ đề hoặc nhóm tham chiếu tệp chưa có.');
    }
    const seen = new Set(), seenFamilies = new Set(), seenOrigins = new Set(), seenScanRows = new Set();
    for (const {line,data:value} of checked.valid) {
      try {
        value.exam_id = exams.get(value.exam_id)?.id || selectedExam;
        if (!value.exam_id) throw Error('Chọn một bộ đề hoặc cung cấp bộ đề trong bản JSON.');
        const sourceId = scanJobId && await scanId('question',candidates[line-1]._scanQuestionId || [value.source_page,value.question_number]);
        if (sourceId) {
          if (seenScanRows.has(sourceId) || await get('questions',sourceId)) continue;
          seenScanRows.add(sourceId);
        }
        let shared = null;
        if (value.question_group_id) {
          shared = groups.get(value.question_group_id) || await get('question_groups',value.question_group_id);
          if (!shared || shared.exam_id !== value.exam_id) throw Error('Nhóm dữ kiện không thuộc bộ đề.');
          value.question_group_id = shared.id;
        }
        if (await missingFiles(value.attachments)) throw Error('Câu tham chiếu tệp chưa có.');
        const {exact,family} = await fingerprints(value,shared || {});
        const [sample,origin] = await Promise.all([detectDuplicates ? duplicateMatches(value,shared || {}) : [],sourceFingerprint(value)]);
        const match = seen.has(exact) || sample.some(item => item.match === 'exact') ? 'exact'
          : seenFamilies.has(family) || seenOrigins.has(origin) || sample.length ? 'similar' : '';
        rows.push({line,value,match,...(sourceId && {id:sourceId})});
        seen.add(exact);
        seenFamilies.add(family);
        if (origin) seenOrigins.add(origin);
      } catch (error) { checked.invalid.push({line, message:error.message}); }
    }
    return {rows,invalid:checked.invalid,examId:selectedExam || exams.values().next().value?.id,
      exams:[...exams.values()].filter(value=>!imported.has(value.id)),groups:[...groups.values()].filter(value=>!imported.has(value.id)),assets};
  }
  async function commitImport(prepared, onProgress = () => {}) {
    const {rows, exams = [], groups = [], assets = [], operationId = uuid()} = prepared;
    const entries = rows.map(entry => ({value:entry.value,...(entry.id && {id:entry.id})}));
    const files = new Map(assets.map(asset => [asset.id,asset]));
    const included = await stageLargeAssets(unique([...entries.map(entry => entry.value), ...exams, ...groups]
      .flatMap(value => value.attachments)).map(key => files.get(key)).filter(Boolean));
    const count = entries.length + exams.length + groups.length;
    if (count <= 55 && sizes({entries,exams,groups,assets:included}) <= 5*1024*1024) {
      return saveQuestions(entries,{exams,groups,assets:included,operationId});
    }
    // A Firestore transaction is atomic per chunk. Stable receipts make resubmission safe.
    const keys = [];
    let batch = 0;
    const run = async (rows, docs = {}) => {
      const operation = operationId + '-' + batch++;
      keys.push(...await saveQuestions(rows,{...docs,operationId:operation}));
      onProgress(keys.length,entries.length);
    };
    try {
      let assets = [], assetBytes = 0;
      for (const asset of included) {
        const cost = asset.base64.length+1024;
        if (assets.length && assetBytes+cost>4.5*1024*1024) {
          await run([], {standaloneAssets:assets});
          assets = [];
          assetBytes = 0;
        }
        assets.push(asset);
        assetBytes += cost;
      }
      if (assets.length) await run([], {standaloneAssets:assets});
      for (const value of exams) await run([],{exams:[value]});
      for (const value of groups) await run([],{groups:[value]});
      let chunk = [], bytes = 0;
      for (const entry of entries) {
        const cost = sizes(entry);
        if (chunk.length === 35 || bytes+cost > 3*1024*1024 && chunk.length) {
          await run(chunk);
          chunk = [];
          bytes = 0;
        }
        chunk.push(entry);
        bytes += cost;
      }
      if (chunk.length) await run(chunk);
      return keys;
    } catch (error) {
      throw Error('Đã xác nhận lưu '+keys.length+'/'+entries.length+' câu. Giữ bản xem trước để thử lại các lượt còn lại. '+error.message);
    }
  }

  return {
    get, loadAsset, saveScanAsset, saveRecord, saveQuestions, changeQuestionTrash, changeQuestionScopeTrash, listExamQuestions, listQuestionScope,
    duplicateMatches, exportRows, prepareImport, commitImport,
    listExams:(cursor, deleted = false) => page('exam_sets', [where('deleted','==',deleted)], cursor),
    listGroups:examId => all('question_groups', [where('exam_id','==',examId)]),
    listCategories:cursor => page('categories',[],cursor),
    countExamQuestions, countQuestionScope,
    listQuestions:async (values, cursor, deleted = false) => {
      const {media, exam_id:examId, ...queryValues} = values;
      const keys = queryFacets(queryValues);
      const [primary, ...remaining] = examId ? [...queryFacets({exam_id:id(examId)}),...keys] : keys;
      const state = deleted ? 'deleted' : 'active';
      const constraints = [where('facets','array-contains',state + ':' + (primary || '*'))];
      const result = await page('questions', constraints, cursor);
      result.rows = result.rows.filter(value => (!examId || value.exam_id === examId) && Boolean(value.deleted_at) === deleted &&
        remaining.every(key => value.facets.includes(state + ':' + key)));
      if (!examId) {
        const parents = new Map(await Promise.all(unique(result.rows.map(value => value.exam_id))
          .map(async key => [key,await get('exam_sets',key)])));
        result.rows = result.rows.filter(value => openExam(parents.get(value.exam_id),value.exam_id));
      }
      if (media) {
        const groups = new Map(await Promise.all(unique(result.rows.map(value => value.question_group_id))
          .map(async key => [key, await get('question_groups',key)])));
        result.rows = result.rows.filter(value => {
          const hasImage = Boolean(value.attachments?.length || value.table_text || groupHasMedia(groups.get(value.question_group_id)));
          return hasImage === (media === 'yes');
        });
      }
      return result;
    },
    history:(kind,key,cursor) => getDocsFromServer(query(col(kind,key,'versions'),orderBy('version','desc'),
      ...(cursor ? [startAfter(cursor)] : []),limit(26))).then(result => ({
      rows:result.docs.slice(0,25).map(row), cursor:result.docs.length>25 ? result.docs[24] : null,
    })),
    stats:() => get('statistics','totals'),
    statsBreakdown:(kind,cursor) => page('breakdowns',[where('kind','==',kind)],cursor),
    async exportExam(value, includeFiles = true) {
      const [questions, groups] = await Promise.all([
        all('questions',[where('exam_id','==',value.id)]),
        all('question_groups',[where('exam_id','==',value.id)]),
      ]);
      return exportRows(questions.filter(row => !row.deleted_at),[value],groups,includeFiles);
    },
  };
}
