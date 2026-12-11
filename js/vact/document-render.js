const vendor = new URL('../vendor/vact-docs/', import.meta.url);
const fromVendor = path => new URL(path,vendor).href;
const maxPages = 40;
const maxFileBytes = 25*1024*1024;

function checkPageCount(count) {
  if (!count) throw new Error('Tệp không có trang để mở.');
  if (count>maxPages) throw new Error(`Bảng hỗ trợ tối đa ${maxPages} trang mỗi tài liệu.`);
}

function rasterScale(width,height) {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width<1 || height<1) throw new Error('Kích thước trang không hợp lệ.');
  return Math.min(1600/Math.max(width,height),2);
}

function pageImage(canvas) {
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
    if (!blob) { reject(new Error('Chưa tạo được ảnh của trang.')); return; }
    resolve({blob,width:canvas.width,height:canvas.height});
  },'image/jpeg',.91));
}

async function renderPdf(buffer, signal, progress) {
  const pdf = await import(fromVendor('pdf/pdf.min.mjs'));
  pdf.GlobalWorkerOptions.workerSrc = fromVendor('pdf/pdf.worker.min.mjs');
  const task = pdf.getDocument({
    data:buffer, isEvalSupported:false, enableXfa:false, maxImageSize:16000000, canvasMaxAreaInBytes:64000000,
    cMapUrl:fromVendor('pdf/cmaps/'), cMapPacked:true, standardFontDataUrl:fromVendor('pdf/standard_fonts/'),
    wasmUrl:fromVendor('pdf/wasm/'), iccUrl:fromVendor('pdf/iccs/'),
  });
  const abort = ()=>{ void task.destroy().catch(()=>{}); };
  signal.addEventListener('abort',abort,{once:true});
  try {
    signal.throwIfAborted();
    const doc=await task.promise;
    checkPageCount(doc.numPages);
    const pages=[];
    for (let n=1;n<=doc.numPages;n++) {
      signal.throwIfAborted();
      progress(n,doc.numPages);
      const page=await doc.getPage(n);
      const {width,height}=page.getViewport({scale:1});
      const viewport=page.getViewport({scale:rasterScale(width,height)});
      const canvas=document.createElement('canvas');
      canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
      try {
        await page.render({canvas, viewport, background:'#ffffff'}).promise;
        pages.push(await pageImage(canvas));
      } finally {
        page.cleanup();
        canvas.width=canvas.height=0;
      }
    }
    return pages;
  } catch (error) {
    if (error.name==='PasswordException') throw new Error('PDF có mật khẩu. Hãy dùng bản đã mở khóa.');
    throw error;
  } finally {
    signal.removeEventListener('abort',abort);
    await task.destroy().catch(()=>{});
  }
}

// A scriptless, off-screen document prevents imported markup from running or loading remote media.
async function captureFrame(signal) {
  const frame=document.createElement('iframe');
  frame.setAttribute('sandbox','allow-same-origin');
  frame.setAttribute('aria-hidden','true');
  frame.tabIndex=-1;
  frame.className='vact-render-frame';
  frame.srcdoc=`<!doctype html><meta charset="UTF-8"><meta http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; media-src blob: data:;">
    <style>html,body{margin:0;background:white;color:#171717}</style><body></body>`;
  try {
    await new Promise((resolve,reject)=>{
      frame.addEventListener('load',resolve,{once:true,signal});
      signal.addEventListener('abort',()=>reject(signal.reason),{once:true,signal});
      signal.throwIfAborted();
      document.body.append(frame);
    });
    signal.throwIfAborted();
    return frame;
  } catch(error) {frame.remove();throw error;}
}

async function settleImages(element) {
  await Promise.all([...element.querySelectorAll('img')].map(img=>img.decode().catch(()=>{})));
  await element.ownerDocument.fonts?.ready;
}

async function capturePage(capture,element,width,height,y=0) {
  const canvas=await capture(element,{
    backgroundColor:'#ffffff', scale:rasterScale(width,height),
    width, height, y, logging:false, allowTaint:false, imageTimeout:3000,
  });
  try {return await pageImage(canvas);}
  finally {canvas.width=canvas.height=0;}
}

export async function openWord(buffer,signal,{maxExpandedBytes=90*1024*1024}={}) {
  const [{renderAsync,unzipSync},{default:capture}]=await Promise.all([
    import(fromVendor('docx.mjs')),import(fromVendor('capture.mjs?v=sandbox-frame')),
  ]);
  // Inspect declared sizes before the Word renderer expands the archive.
  let total=0, entries=0;
  unzipSync(new Uint8Array(buffer),{filter:entry=>{
    total+=entry.originalSize;
    if (++entries>3500 || entry.originalSize>24*1024*1024 || total>maxExpandedBytes) throw new Error('Tài liệu Word giải nén quá lớn.');
    return false;
  }});
  const frame=await captureFrame(signal);
  try {
    const body=frame.contentDocument.body;
    await renderAsync(buffer,body,body,{
      inWrapper:false, className:'vact-word-page', breakPages:true, ignoreLastRenderedPageBreak:false,
      useBase64URL:true, renderAltChunks:false, renderComments:false,
    });
    await settleImages(body);
    const sections=[...body.querySelectorAll('section.vact-word-page')];
    const layout=sections.map(section=>{
      const {width,height}=section.getBoundingClientRect();
      const specified=parseFloat(section.ownerDocument.defaultView.getComputedStyle(section).minHeight);
      const pageHeight=Number.isFinite(specified) && specified>120 ? specified : Math.max(160,Math.min(height,width*1.414));
      const totalHeight=Math.max(height,section.scrollHeight);
      return {section,width,pageHeight,parts:Math.max(1,Math.ceil((totalHeight-4)/pageHeight))};
    });
    const pages=layout.flatMap(({section,width,pageHeight,parts})=>
      Array.from({length:parts},(_,index)=>({section,width,pageHeight,y:index*pageHeight})));
    if (!pages.length) throw new Error('Tệp không có trang để mở.');
    signal.throwIfAborted();
    return {
      pages:pages.length,
      render(number) {
        signal.throwIfAborted();
        const {section,width,pageHeight,y}=pages[number-1];
        return capturePage(capture,section,width,pageHeight,y);
      },
      close:()=>frame.remove(),
    };
  } catch(error) {frame.remove();throw error;}
}

async function renderWord(buffer,signal,progress) {
  const doc=await openWord(buffer,signal);
  try {
    checkPageCount(doc.pages);
    const pages=[];
    for(let number=1;number<=doc.pages;number++) {
      progress(number,doc.pages);
      pages.push(await doc.render(number));
    }
    return pages;
  } finally {doc.close();}
}

async function renderSlides(buffer,signal,progress) {
  const [{parseZip,buildPresentation,renderSlide},{default:capture}]=await Promise.all([
    import(fromVendor('pptx.mjs')),import(fromVendor('capture.mjs?v=sandbox-frame')),
  ]);
  const zip=await parseZip(buffer,{
    maxEntries:3500,maxEntryUncompressedBytes:24*1024*1024,maxTotalUncompressedBytes:90*1024*1024,
  });
  const deck=await buildPresentation(zip);
  checkPageCount(deck.slides.length);
  const frame=await captureFrame(signal);
  try {
    const pages=[];
    for (const slide of deck.slides) {
      signal.throwIfAborted();
      progress(pages.length+1,deck.slides.length);
      const handle=renderSlide(deck,slide,{externalMedia:'block',pdfjs:false});
      try {
        frame.contentDocument.body.replaceChildren(handle.element);
        await handle.ready;
        await settleImages(handle.element);
        const {width,height}=handle.element.getBoundingClientRect();
        pages.push(await capturePage(capture,handle.element,width,height));
      } finally {handle.dispose();}
    }
    return pages;
  } finally {frame.remove();}
}

export async function renderDocument(file,signal,progress) {
  if (file.size>maxFileBytes) throw new Error('Tệp quá 25 MB. Hãy tách thành các tài liệu nhỏ hơn.');
  const extension=file.name.split('.').at(-1)?.toLowerCase();
  const parser={pdf:renderPdf,docx:renderWord,pptx:renderSlides}[extension];
  if (!Object.hasOwn({pdf:true,docx:true,pptx:true},extension)) throw new Error('Chọn tệp PDF, Word (.docx) hoặc PowerPoint (.pptx).');
  const data=await file.arrayBuffer();
  signal.throwIfAborted();
  try {return await parser(data,signal,progress);}
  catch(error) {
    if (signal.aborted) throw error;
    if (typeof error.message==='string' && /^(Tệp|Bảng|Kích|Tài liệu Word|PDF|Chưa tạo)/.test(error.message)) throw error;
    throw new Error('Chưa đọc được tài liệu. Kiểm tra tệp và thử lại.',{cause:error});
  }
}
