import {fileAsset, makeAsset} from './store-core.mjs?v=research-pdf-engine';
import {limits} from './model.mjs';

const vendor = path => new URL('../vendor/vact-docs/pdf/' + path, import.meta.url).href;
const fullPage = {x:0,y:0,w:1,h:1};
const maxRenderPixels = 12000000;
const maxRenderDimension = 4600;
const maxImageBytes = Math.min(limits.image,Math.floor(1400000/4)*3);

function boundedRegion(region) {
  const {x,y,w,h} = region;
  if (![x,y,w,h].every(Number.isFinite) || w <= 0 || h <= 0) throw Error('Vùng ảnh PDF không hợp lệ.');
  const left = Math.max(0,x), top = Math.max(0,y);
  const right = Math.min(1,x+w), bottom = Math.min(1,y+h);
  if (right <= left || bottom <= top) throw Error('Vùng ảnh PDF nằm ngoài trang.');
  return {x:left,y:top,w:right-left,h:bottom-top};
}

function pixelRegion({x,y,w,h},width,height) {
  const left = Math.floor(x*width), top = Math.floor(y*height);
  return {left,top,width:Math.ceil((x+w)*width)-left,height:Math.ceil((y+h)*height)-top};
}

async function positionedText(page,viewport,transform,left=0,top=0) {
  const {items,styles} = await page.getTextContent();
  return items.filter(item=>item.str).map(item=>{
    const [a,b,c,d,originX,originY] = transform(viewport.transform,item.transform);
    const x = originX-left, y = originY-top;
    const length = Math.hypot(a,b) || 1;
    const height = Math.hypot(c,d);
    const width = item.width*viewport.scale*viewport.userUnit;
    const dx = a/length*width, dy = b/length*width;
    const style = styles[item.fontName];
    const ascent = Number.isFinite(style?.ascent) ? style.ascent : 0.8;
    const descent = Number.isFinite(style?.descent) ? style.descent : -0.2;
    const corners = [[x+c*ascent,y+d*ascent],[x+c*descent,y+d*descent]];
    const xs = corners.flatMap(([px])=>[px,px+dx]);
    const ys = corners.flatMap(([,py])=>[py,py+dy]);
    const bounds = {left:Math.min(...xs),right:Math.max(...xs),top:Math.min(...ys),bottom:Math.max(...ys)};
    return {text:item.str,end:item.hasEOL,x,y,width,height,bounds,horizontal:!style?.vertical && Math.abs(b)<Math.abs(a)*0.25};
  });
}

export async function openPdf(file) {
  const original = await fileAsset(file, 'pdf');
  const pdf = await import(vendor('pdf.min.mjs'));
  pdf.GlobalWorkerOptions.workerSrc = vendor('pdf.worker.min.mjs');
  const task = pdf.getDocument({
    data:new Uint8Array(await file.arrayBuffer()), isEvalSupported:false, enableXfa:false,
    cMapUrl:vendor('cmaps/'), cMapPacked:true, standardFontDataUrl:vendor('standard_fonts/'),
    // PDF.js skips embedded bitmaps above maxImageSize. Its canvas budget can downsample them instead.
    wasmUrl:vendor('wasm/'), iccUrl:vendor('iccs/'), canvasMaxAreaInBytes:64000000,
  });
  try {
    const document = await task.promise;
    async function render(number,canvas,{maxDimension=1500,readText=true,dpi=readText ? 144 : 288,region,signal} = {}) {
      signal?.throwIfAborted();
      const page = await document.getPage(number);
      try {
        signal?.throwIfAborted();
        const box = boundedRegion(region || fullPage);
        const {width,height} = page.getViewport({scale:1});
        const cropWidth = width*box.w, cropHeight = height*box.h;
        const scale = Math.min(dpi/72,Math.min(maxRenderDimension,maxDimension)/Math.max(cropWidth,cropHeight),
          Math.sqrt(maxRenderPixels/(cropWidth*cropHeight)));
        const viewport = page.getViewport({scale});
        const crop = pixelRegion(box,viewport.width,viewport.height);
        canvas.width = crop.width;
        canvas.height = crop.height;
        const rendering = page.render({canvas,viewport,background:'#fff',annotationMode:0,
          transform:region ? [1,0,0,1,-crop.left,-crop.top] : undefined});
        const cancel = ()=>rendering.cancel();
        signal?.addEventListener('abort',cancel,{once:true});
        try { await rendering.promise; }
        finally { signal?.removeEventListener('abort',cancel); }
        signal?.throwIfAborted();
        return readText ? await positionedText(page,viewport,pdf.Util.transform,crop.left,crop.top) : [];
      } finally { page.cleanup(); }
    }
    return {
      original, pages:document.numPages, close:() => task.destroy(),render,
      async text(number) {
        const page = await document.getPage(number);
        try {
          const {items} = await page.getTextContent();
          return items.filter(item => 'str' in item)
            .map(item => item.str + (item.hasEOL ? '\n' : '')).join('');
        } finally { page.cleanup(); }
      },
      async layout(number) {
        const page = await document.getPage(number);
        try {
          const viewport = page.getViewport({scale:1});
          return {width:viewport.width,height:viewport.height,items:await positionedText(page,viewport,pdf.Util.transform)};
        } finally { page.cleanup(); }
      },
      async capture(number,{dpi=300,maxDimension=maxRenderDimension,region,mime,signal} = {}) {
        const canvas = globalThis.document.createElement('canvas');
        try {
          await render(number,canvas,{readText:false,dpi,maxDimension,region,signal});
          const asset = region ? await captureImage(canvas,'Vùng chọn trang ' + number,mime)
            : await captureSourcePage(canvas,number,{mime});
          signal?.throwIfAborted();
          return asset;
        } finally { canvas.width = canvas.height = 0; }
      },
    };
  } catch(error) {
    await task.destroy().catch(()=>{});
    if (error.name === 'PasswordException') throw Error('Hãy dùng bản PDF đã mở khóa.');
    throw error;
  }
}

export function selectedText(items, {x,y,width,height}) {
  return items.filter(item=>{
    const bounds = item.bounds || {left:item.x,right:item.x+item.width,top:item.y-item.height,bottom:item.y};
    return bounds.left < x+width && bounds.right > x && bounds.top < y+height && bounds.bottom > y;
  })
    .map(item => item.text+(item.end ? '\n' : ' ')).join('').trim();
}

export async function captureRegion(canvas, rect, page) {
  const box = boundedRegion({x:rect.x/canvas.width,y:rect.y/canvas.height,w:rect.width/canvas.width,h:rect.height/canvas.height});
  const {left,top,width,height} = pixelRegion(box,canvas.width,canvas.height);
  const cropped = document.createElement('canvas');
  cropped.width = width;
  cropped.height = height;
  try {
    cropped.getContext('2d').drawImage(canvas,left,top,width,height,0,0,width,height);
    return await captureImage(cropped,'Vùng chọn trang ' + page);
  } finally { cropped.width = cropped.height = 0; }
}

async function captureImage(canvas,name,mime) {
  const encode = (source,type,quality)=>new Promise(resolve=>source.toBlob(resolve,type,quality));
  const fits = blob=>blob?.size > 0 && blob.size <= maxImageBytes;
  const save = async image=>makeAsset(name + (image.type === 'image/png' ? '.png' : '.jpg'),
    image.type,new Uint8Array(await image.arrayBuffer()));
  if (mime !== 'image/jpeg') {
    const png = await encode(canvas,'image/png');
    if (fits(png)) return save(png);
  }
  let image = await encode(canvas,'image/jpeg',0.94);
  if (fits(image)) return save(image);
  image = await encode(canvas,'image/jpeg',0.88);
  if (fits(image)) return save(image);

  const smaller = document.createElement('canvas');
  let width = canvas.width, height = canvas.height;
  try {
    while (width > 1 || height > 1) {
      const scale = image?.size ? Math.min(0.9,Math.sqrt(0.9*maxImageBytes/image.size)) : 0.75;
      width = Math.max(1,Math.floor(width*scale));
      height = Math.max(1,Math.floor(height*scale));
      smaller.width = width;
      smaller.height = height;
      const context = smaller.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(canvas,0,0,width,height);
      image = await encode(smaller,'image/jpeg',0.88);
      if (fits(image)) return await save(image);
    }
  } finally {
    smaller.width = smaller.height = 0;
  }
  throw Error('Không thể lưu ảnh PDF trong giới hạn dung lượng.');
}

export function captureSourcePage(canvas, number, {mime} = {}) {
  return captureImage(canvas,'Trang đề gốc ' + number,mime);
}

export function dragRegion(canvas, marker, onSelect) {
  let start;
  const point = event => {
    const box = canvas.getBoundingClientRect();
    return {
      x:Math.min(1, Math.max(0,(event.clientX-box.left)/box.width)),
      y:Math.min(1, Math.max(0,(event.clientY-box.top)/box.height)),
    };
  };
  const update = event => {
    const end = point(event);
    const x=Math.min(start.x,end.x), y=Math.min(start.y,end.y);
    const width=Math.abs(end.x-start.x), height=Math.abs(end.y-start.y);
    Object.assign(marker.style,{left:x*100+'%',top:y*100+'%',width:width*100+'%',height:height*100+'%'});
    marker.hidden = false;
    return {x:x*canvas.width,y:y*canvas.height,width:width*canvas.width,height:height*canvas.height};
  };
  canvas.onpointerdown = event => {
    if (event.button !== 0 || !event.isPrimary) return;
    start = point(event);
    canvas.setPointerCapture(event.pointerId);
    update(event);
  };
  canvas.onpointermove = event => { if (start && event.isPrimary) update(event); };
  canvas.onpointerup = event => {
    if (!start || !event.isPrimary) return;
    const region = update(event);
    start = null;
    if (region.width >= 4 && region.height >= 4) onSelect(region);
    else { marker.hidden = true; onSelect(null); }
  };
  canvas.onpointercancel = () => { start = null; marker.hidden = true; onSelect(null); };
}
