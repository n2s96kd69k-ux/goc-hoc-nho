import {getCurrentUser} from '../cloud.js';
import {openPdf,captureRegion,captureSourcePage} from './pdf.js?v=research-scan-review';
import {readPdfLayout} from './pdf-drafts.js?v=research-scan-engine-v2';
import {planScanPdfPages,scanPageRegions} from './scan-pdf-layout.mjs?v=research-scan-engine-v2';
import {assetBlob,fileAsset} from './store-core.mjs?v=research-durable-scan';
import {openWord} from '../vact/document-render.js?v=research-documents';
import {requestScanJob} from './scan-jobs.js?v=research-durable-pdf-v2';

const transientUploadErrors = new Set(['unavailable','deadline-exceeded','aborted','resource-exhausted','scan-jobs-network']);
const activeUploads = new Map();
const checkpointKey = user => 'research-scan-upload-v1:' + user.uid;

function pendingUploads(user) {
  try {
    const ids = JSON.parse(localStorage.getItem(checkpointKey(user)));
    return Array.isArray(ids) ? ids.filter(id=>typeof id==='string' && /^[a-f0-9]{64}$/u.test(id)) : [];
  } catch { return []; }
}

function savePendingUploads(user,ids) {
  try {
    if (ids.length) localStorage.setItem(checkpointKey(user),JSON.stringify(ids));
    else localStorage.removeItem(checkpointKey(user));
  } catch {}
}

function forgetUpload(user,id) {
  savePendingUploads(user,pendingUploads(user).filter(value=>value!==id));
}

export function rememberScanUpload(job) {
  const user = getCurrentUser();
  if (!user || job.options?.autoResume===false || job.status!=='uploading') return;
  savePendingUploads(user,[...new Set([...pendingUploads(user),job.id])]);
}

export function watchScanUploads(root,store) {
  const user = getCurrentUser();
  if (!user) return ()=>{};
  const request = new AbortController();
  let running = false;
  async function resume() {
    if (running || request.signal.aborted || getCurrentUser()!==user || !root.isConnected) return;
    running = true;
    try {
      for (const id of pendingUploads(user)) {
        if (request.signal.aborted || getCurrentUser()!==user || !root.isConnected) return;
        if (activeUploads.has(user.uid+':'+id)) continue;
        try {
          const job = await requestScanJob('get',{id},request.signal);
          if (job.status!=='uploading' || job.options?.autoResume===false) { forgetUpload(user,id); continue; }
          const {source} = await restoreScanDocument(store,job,request.signal);
          try { await stageScanDocument(store,job,source,request.signal,()=>{}); }
          finally { await source.close(); }
        } catch (error) {
          if (error.status===404) forgetUpload(user,id);
          // Manual controls remain available for staging errors or a paused connection.
        }
      }
    } finally { running = false; }
  }
  window.addEventListener('online',resume,{signal:request.signal});
  void resume();
  return ()=>request.abort();
}

async function retryUpload(operation,enabled,signal) {
  for (let attempt=0; ;attempt++) {
    signal.throwIfAborted();
    try { return await operation(); }
    catch (error) {
      signal.throwIfAborted();
      const temporary = (!error.code && !error.status) || transientUploadErrors.has(error.code) ||
        [408,429,500,502,503,504].includes(error.status);
      if (!enabled || !temporary || attempt>=2) throw error;
      const delay = 600*2**attempt + Math.floor(Math.random()*500);
      await new Promise((resolve,reject)=>{
        const cancelled = ()=>{
          clearTimeout(timer);
          signal.removeEventListener('abort',cancelled);
          reject(signal.reason);
        };
        const timer = setTimeout(()=>{
          signal.removeEventListener('abort',cancelled);
          resolve();
        },delay);
        signal.addEventListener('abort',cancelled,{once:true});
        if (signal.aborted) cancelled();
      });
    }
  }
}

export async function openScanDocument(file, signal) {
  if (/\.pdf$/i.test(file.name)) return openPdf(file);
  if (!/\.docx$/i.test(file.name)) throw Error('Chọn PDF hoặc Word (.docx). Với tệp .doc, hãy lưu thành .docx hoặc PDF trong Word.');
  const original = await fileAsset(file,'word');
  const doc = await openWord(await file.arrayBuffer(),signal,{maxExpandedBytes:200*1024*1024});
  let buffered;
  const pageCanvas = number => {
    if (buffered?.number===number) return buffered.canvas;
    const canvas = (async ()=>{
      const {blob,width,height} = await doc.render(number);
      const image = await createImageBitmap(blob);
      try {
        const page = document.createElement('canvas');
        page.width = width;
        page.height = height;
        page.getContext('2d').drawImage(image,0,0);
        return page;
      } finally { image.close(); }
    })();
    buffered = {number,canvas};
    return canvas;
  };
  return {
    original,pages:doc.pages,async close(){buffered=null;doc.close();},
    async render(number,canvas,{maxDimension=Infinity,signal:abort} = {}) {
      const page = await pageCanvas(number);
      abort?.throwIfAborted();
      const scale = Math.min(1,maxDimension/Math.max(page.width,page.height));
      canvas.width = Math.max(1,Math.round(page.width*scale));
      canvas.height = Math.max(1,Math.round(page.height*scale));
      canvas.getContext('2d').drawImage(page,0,0,canvas.width,canvas.height);
    },
    async capture(number,{region,mime,signal:abort} = {}) {
      abort?.throwIfAborted();
      const page = await pageCanvas(number);
      abort?.throwIfAborted();
      if (!region) return captureSourcePage(page,number,{mime});
      return captureRegion(page,{x:region.x*page.width,y:region.y*page.height,
        width:region.w*page.width,height:region.h*page.height},number);
    },
  };
}

export async function restoreScanDocument(store,job,signal) {
  const original = await store.loadAsset(job.documentId);
  signal.throwIfAborted();
  const blob = assetBlob(original);
  const name = job.name || original.name;
  const file = new File([blob],name,{type:blob.type});
  const source = await openScanDocument(file,signal);
  if (signal.aborted || source.original.id!==original.id || source.pages<job.end) {
    await source.close();
    signal.throwIfAborted();
    throw Error('Tệp gốc hoặc phạm vi trang không khớp với tác vụ.');
  }
  return {file,source};
}

export function stageScanDocument(store,job,source,signal,onPage) {
  const user = getCurrentUser();
  if (!user) throw Error('Phiên đăng nhập đã hết hạn.');
  const key = user.uid+':'+job.id;
  if (activeUploads.has(key)) return activeUploads.get(key);
  const operation = uploadScanPages(store,job,source,signal,onPage,user).then(result=>{
    forgetUpload(user,job.id);
    return result;
  }).finally(()=>activeUploads.delete(key));
  activeUploads.set(key,operation);
  return operation;
}

async function readScanRaster(source,number,signal) {
  const canvas = document.createElement('canvas');
  try {
    await source.render(number,canvas,{dpi:72,maxDimension:520,readText:false,signal});
    return canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height);
  } catch {
    signal.throwIfAborted();
    return undefined;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

async function uploadScanPages(store,job,source,signal,onPage,user) {
  const check = ()=>{
    signal.throwIfAborted();
    if (user!==getCurrentUser()) throw Object.assign(Error('Phiên đăng nhập đã thay đổi.'),{code:'unauthenticated'});
  };
  check();
  const missing = job.missingPages ?? Array.from({length:job.end-job.start+1},(_,index)=>job.start+index);
  let plans;
  if (source.layout && missing.length) {
    try {
      const layout = await readPdfLayout(source,job.start,job.end,signal,undefined,{scan:true});
      plans = planScanPdfPages(layout,job.start,job.end);
    } catch { check(); }
  }
  const repeat = operation=>retryUpload(()=>{check();return operation();},job.options?.retry!==false,signal);
  const captured = new Map();
  const durableV2 = job.engineVersion>=2;
  async function saveCrop(number,region,dpi) {
    check();
    const key = [number,region.x,region.y,region.w,region.h,dpi].join(':');
    if (captured.has(key)) return captured.get(key);
    const asset = await source.capture(number,{region,dpi,maxDimension:3400,signal});
    await repeat(()=>store.saveScanAsset(asset));
    captured.set(key,asset.id);
    return asset.id;
  }
  for (const number of missing) {
    check();
    onPage(number,missing.length);
    const page = await source.capture(number,{dpi:220,maxDimension:2800,signal});
    check();
    await repeat(()=>store.saveScanAsset(page));
    const {targets:pageTargets=[],gutter=0,preferTargets:layoutTrusted=false,keyPage=false} = plans?.get(number) || {};
    const raster = durableV2 && !keyPage ? await readScanRaster(source,number,signal) : undefined;
    const {regions,preferTargets} = durableV2 ? scanPageRegions(gutter,raster,layoutTrusted || keyPage) :
      {regions:[{x:0,y:0,w:1,h:.6},{x:0,y:.4,w:1,h:.6}],preferTargets:false};
    const crops = [];
    for (const region of regions) {
      crops.push({...region,assetId:await saveCrop(number,region,360)});
    }
    const targets = [];
    for (const target of durableV2 ? pageTargets : pageTargets.slice(0,12)) {
      const assetId = await saveCrop(number,target,420);
      const context = [];
      for (const box of durableV2 ? target.context : []) {
        context.push({...box,assetId:await saveCrop(box.page,box,420)});
      }
      targets.push({...target,assetId,context});
    }
    await repeat(()=>requestScanJob('stage',{id:job.id,page:number,assetId:page.id,
      regions:crops,targets,preferTargets:preferTargets && layoutTrusted,keyPage},signal));
  }
  return repeat(()=>requestScanJob('start',{id:job.id},signal));
}
