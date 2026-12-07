import { loadDocument, loadLibrary, loadWorkspaceState, loadAnnotations, saveAnnotations, saveWorkspaceState, storeDocument, deleteDocument } from './document-storage.js?v=vact-document-tools';
import { drawObject } from './board-paint.js?v=vact-ruler-cm';

async function decodePage(blob) {
  if (typeof createImageBitmap==='function') {
    try { return await createImageBitmap(blob); }
    catch { /* Some WebKit builds only decode this image through HTMLImageElement. */ }
  }
  const url=URL.createObjectURL(blob);
  try {
    const image=new Image();
    image.src=url;
    await image.decode();
    return image;
  } finally {URL.revokeObjectURL(url);}
}

export function bindDocuments(root, signal, {message, showPage, showScratch, getObjects, download}) {
  const q=selector=>root.querySelector(selector);
  const panel=q('#vact-document-pages');
  const toggle=q('[data-doc-pages]');
  const importButton=q('[data-doc-import]');
  const input=q('[data-doc-file]');
  const close=q('[data-doc-close]');
  const list=q('[data-doc-page-list]');
  const library=q('[data-doc-library]');
  const caption=q('[data-doc-name]');
  const commands=q('.vact-document-commands');
  const save=q('[data-doc-save]');
  const open=q('[data-doc-open]');
  const remove=q('[data-doc-delete]');
  const pdf=q('[data-doc-pdf]');
  const scratch=q('[data-doc-scratch]');
  const panelStatus=q('[data-doc-status]');
  let doc=null, image=null, index=-1, lastPage=0, urls=[], version=0, busy=false;
  const pendingMarks=new Map();
  const markKey=(id,page)=>`${id}:${page}`;

  function marksFor(id,page) {
    return pendingMarks.get(markKey(id,page)) ?? loadAnnotations(id,page);
  }

  function report(text) {
    message(text);
    panelStatus.textContent=text;
  }

  function showPanel(open, restoreFocus=false) {
    if(open)root.dispatchEvent(new CustomEvent('vact:open-panel',{detail:'documents'}));
    panel.inert=!open;
    toggle.setAttribute('aria-expanded',String(open));
    if (open) close.focus({preventScroll:true});
    else if (restoreFocus) toggle.focus({preventScroll:true});
  }

  function updateSelection() {
    for (const button of list.querySelectorAll('button')) {
      if (Number(button.dataset.page)===index) button.setAttribute('aria-current','page');
      else button.removeAttribute('aria-current');
    }
    caption.textContent=doc ? `${doc.name} · ${doc.pages.length} trang` : 'Chưa mở tài liệu.';
    toggle.textContent=index>=0 ? `Trang ${index+1}/${doc.pages.length}` : 'Các trang';
    open.hidden=index>=0;
    save.disabled=index<0;
    scratch.disabled=index<0;
  }

  function clearURLs() {for (const url of urls) URL.revokeObjectURL(url);urls=[];}
  function buildPages() {
    clearURLs();
    list.replaceChildren();
    commands.hidden=!doc;
    if (doc) {
      const entries=doc.pages.map((page,pageNumber)=>{
        const button=document.createElement('button');
        button.type='button';
        button.className='vact-document-preview';
        button.dataset.page=pageNumber;
        const thumbnail=new Image();
        thumbnail.alt='';
        thumbnail.loading='lazy';
        thumbnail.src=URL.createObjectURL(page.blob);
        urls.push(thumbnail.src);
        const label=document.createElement('span');
        label.textContent=`Trang ${pageNumber+1}`;
        button.append(thumbnail,label);
        const item=document.createElement('li');
        item.append(button);
        return item;
      });
      list.append(...entries);
    }
    updateSelection();
  }

  async function refreshLibrary() {
    const docs=await loadLibrary() || [];
    if(signal.aborted)return;
    library.replaceChildren(new Option('Chọn tài liệu đã lưu',''),...docs.map(entry=>new Option(entry.name,entry.id)));
    library.value=doc?.id || '';
    library.closest('label').hidden=!docs.length;
  }

  async function openPage(document,page,{remember=true}={}) {
    const entry=document.pages[page];
    if (!entry) return;
    const current=++version;
    const objects=await marksFor(document.id,page);
    if (signal.aborted || current!==version) return;
    const bitmap=await decodePage(entry.blob);
    if (signal.aborted || current!==version) {bitmap.close?.();return;}
    const changed=doc?.id!==document.id;
    doc=document;
    index=lastPage=page;
    image?.close?.();
    image=bitmap;
    showPage({image,width:entry.width,height:entry.height},objects ?? []);
    if (changed) buildPages(); else updateSelection();
    library.value=doc.id;
    if (remember) await saveWorkspaceState({id:doc.id,page:index,active:true});
  }

  async function savePage(objects,notify=true) {
    if (!doc || index<0) return false;
    const id=doc.id,page=index,key=markKey(id,page);
    pendingMarks.set(key,objects);
    try {
      await saveAnnotations(id,page,objects);
      if (pendingMarks.get(key)===objects) pendingMarks.delete(key);
      if(notify && !signal.aborted && doc.id===id && index===page) report('Đã lưu ghi chú trên trình duyệt này.');
      return true;
    } catch {
      report('Chưa lưu được ghi chú. Bạn vẫn có thể tải bản PDF của tài liệu.');
      return false;
    }
  }

  function returnToScratch() {
    ++version;
    if (index<0) return;
    const page=index;
    index=-1;
    showScratch();
    image?.close?.();
    image=null;
    updateSelection();
    saveWorkspaceState({id:doc.id,page,active:false}).catch(()=>{});
    showPanel(false,true);
  }

  toggle.onclick=()=>showPanel(panel.inert);
  close.onclick=()=>showPanel(false,true);
  root.addEventListener('vact:open-panel',event=>{
    if (event.detail!=='documents' && !panel.inert) showPanel(false);
  },{signal});
  document.addEventListener('pointerdown',event=>{
    if(!panel.inert && !panel.contains(event.target) && !toggle.contains(event.target))showPanel(false);
  },{signal});
  document.addEventListener('keydown',event=>{
    if(event.key==='Escape' && !panel.inert && !event.defaultPrevented) {
      event.preventDefault();showPanel(false,true);
    }
  },{signal});
  signal.addEventListener('abort',()=>{clearURLs();image?.close?.();},{once:true});

  importButton.onclick=()=>input.click();
  input.onchange=async()=>{
    const file=input.files[0];
    input.value='';
    if(!file || busy)return;
    busy=true;
    importButton.disabled=true;
    importButton.textContent='Đang nhập…';
    ++version;
    try {
      report('Đang đọc tài liệu…');
      const {renderDocument}=await import('./document-render.js?v=vact-documents-3');
      const pages=await renderDocument(file,signal,(page,count)=>report(`Đang chuẩn bị trang ${page}/${count}…`));
      if(signal.aborted)return;
      const document={id:crypto.randomUUID(),name:file.name,pages};
      await storeDocument(document);
      await openPage(document,0,{remember:false});
      if(signal.aborted)return;
      await refreshLibrary();
      showPanel(false);
      report('Đã mở và lưu tài liệu. Có thể vẽ và viết ngay trên trang.');
    } catch(error) {
      if(!signal.aborted) {
        console.warn('Không mở được tài liệu V-ACT:',error.cause || error);
        report(error.name==='QuotaExceededError'?'Thiết bị không đủ dung lượng để lưu tài liệu.':error.message);
      }
    } finally {busy=false;importButton.disabled=false;importButton.textContent='Nhập tài liệu';}
  };
  list.onclick=async event=>{
    const entry=event.target.closest('[data-page]');
    if (!entry || !doc || busy) return;
    try {
      await openPage(doc,Number(entry.dataset.page));
      if(!signal.aborted) {showPanel(false,true);report('');}
    } catch {if(!signal.aborted)report('Chưa mở được trang. Hãy thử lại.');}
  };
  library.onchange=async()=>{
    if (!library.value || busy) return;
    const current=++version;
    try {
      const selected=await loadDocument(library.value);
      if (selected && !signal.aborted && current===version) await openPage(selected,0);
    } catch {if(!signal.aborted)report('Chưa đọc được tài liệu đã lưu.');}
  };
  open.onclick=async()=>{
    if (!doc || busy) return;
    try {
      await openPage(doc,lastPage);
      if (!signal.aborted) {showPanel(false,true);report('');}
    } catch {if(!signal.aborted)report('Chưa mở lại được tài liệu. Hãy thử lại.');}
  };
  remove.onclick=async()=>{
    if (!doc || busy || !window.confirm(`Xóa “${doc.name}” và toàn bộ ghi chú của tài liệu này trên trình duyệt?`)) return;
    const id=doc.id;
    busy=true;
    remove.disabled=true;
    ++version;
    try {
      await deleteDocument(id);
      if(signal.aborted)return;
      if (index>=0) showScratch();
      image?.close?.();
      image=null;
      index=-1;
      lastPage=0;
      doc=null;
      for (const key of pendingMarks.keys()) if(key.startsWith(id+':'))pendingMarks.delete(key);
      buildPages();
      await refreshLibrary();
      report('Đã xóa tài liệu và ghi chú đã lưu.');
    } catch {if(!signal.aborted)report('Chưa xóa được tài liệu. Hãy thử lại.');}
    finally {remove.disabled=false;busy=false;}
  };
  scratch.onclick=returnToScratch;
  save.onclick=()=>savePage(getObjects());

  pdf.onclick=async()=>{
    if(!doc)return;
    const selectedDoc=doc;
    const currentPage=index;
    const currentObjects=currentPage>=0?getObjects():null;
    pdf.disabled=true;
    try {
      const {jsPDF}=await import('../vendor/vact-docs/pdf-export.mjs');
      let output;
      for (const [page,entry] of selectedDoc.pages.entries()) {
        signal.throwIfAborted();
        report(`Đang chuẩn bị PDF trang ${page+1}/${selectedDoc.pages.length}…`);
        const canvas=document.createElement('canvas');
        canvas.width=entry.width;canvas.height=entry.height;
        const ctx=canvas.getContext('2d');
        const bitmap=await decodePage(entry.blob);
        ctx.drawImage(bitmap,0,0);
        bitmap.close?.();
        const objects=page===currentPage ? currentObjects : await marksFor(selectedDoc.id,page) ?? [];
        for(const object of objects)drawObject(ctx,object,false);
        const orientation=entry.width>entry.height?'landscape':'portrait';
        const scale=842/Math.max(entry.width,entry.height);
        const format=[entry.width*scale,entry.height*scale];
        if(!output)output=new jsPDF({orientation,unit:'pt',format,compress:true});
        else output.addPage(format,orientation);
        output.addImage(canvas.toDataURL('image/jpeg',.91),'JPEG',0,0,...format,undefined,'FAST');
        canvas.width=canvas.height=0;
      }
      if(signal.aborted)return;
      download(output.output('blob'),selectedDoc.name.replace(/\.[^.]*$/,'')+'-ghi-chu.pdf');
      report('Đã tải PDF kèm ghi chú.');
    } catch {if(!signal.aborted)report('Chưa xuất được PDF. Hãy thử lại.');}
    finally {pdf.disabled=false;}
  };

  const startup=version;
  Promise.all([refreshLibrary(),loadWorkspaceState()]).then(async ([,state])=>{
    if (!state || signal.aborted || startup!==version) return;
    const saved=await loadDocument(state.id);
    if (!saved || signal.aborted || startup!==version) return;
    if (state.active) await openPage(saved,state.page,{remember:false});
    else {doc=saved;lastPage=state.page;library.value=doc.id;buildPages();}
  }).catch(()=>{if(!signal.aborted)report('Không mở được kho tài liệu trên trình duyệt này.');});
  return {savePage,returnToScratch};
}
