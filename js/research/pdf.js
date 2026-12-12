import {fileAsset, makeAsset} from './store-core.mjs?v=research-bank-layout';

const vendor = path => new URL('../vendor/vact-docs/pdf/' + path, import.meta.url).href;
export async function openPdf(file) {
  const original = await fileAsset(file, 'pdf');
  const pdf = await import(vendor('pdf.min.mjs'));
  pdf.GlobalWorkerOptions.workerSrc = vendor('pdf.worker.min.mjs');
  const task = pdf.getDocument({
    data:new Uint8Array(await file.arrayBuffer()), isEvalSupported:false, enableXfa:false,
    cMapUrl:vendor('cmaps/'), cMapPacked:true, standardFontDataUrl:vendor('standard_fonts/'),
    wasmUrl:vendor('wasm/'), iccUrl:vendor('iccs/'), maxImageSize:16000000, canvasMaxAreaInBytes:64000000,
  });
  try {
    const document = await task.promise;
    return {
      original, pages:document.numPages, close:() => task.destroy(),
      async text(number) {
        const page = await document.getPage(number);
        try {
          const {items} = await page.getTextContent();
          return items.filter(item => 'str' in item)
            .map(item => item.str + (item.hasEOL ? '\n' : '')).join('');
        } finally { page.cleanup(); }
      },
      async render(number, canvas, {maxDimension=1500, readText=true} = {}) {
        const page = await document.getPage(number);
        try {
          const {width,height} = page.getViewport({scale:1});
          const viewport = page.getViewport({scale:Math.min(maxDimension/Math.max(width,height),readText ? 2 : 4)});
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          await page.render({canvas, viewport, background:'#fff', annotationMode:0}).promise;
          if (!readText) return [];
          const {items} = await page.getTextContent();
          return items.filter(item => item.str).map(item => {
            const m = pdf.Util.transform(viewport.transform, item.transform);
            const [x,y] = [m[4],m[5]];
            return {text:item.str, end:item.hasEOL, x, y, width:item.width*viewport.scale, height:Math.hypot(m[2],m[3])};
          });
        } finally { page.cleanup(); }
      },
    };
  } catch(error) {
    await task.destroy().catch(()=>{});
    if (error.name === 'PasswordException') throw Error('Hãy dùng bản PDF đã mở khóa.');
    throw error;
  }
}

export function selectedText(items, {x,y,width,height}) {
  return items.filter(item => item.x < x+width && item.x+item.width>x && item.y>y && item.y-item.height<y+height)
    .map(item => item.text+(item.end ? '\n' : ' ')).join('').trim();
}

export async function captureRegion(canvas, rect, page) {
  const cropped = document.createElement('canvas');
  cropped.width = Math.round(rect.width);
  cropped.height = Math.round(rect.height);
  cropped.getContext('2d').drawImage(canvas,rect.x,rect.y,rect.width,rect.height,0,0,cropped.width,cropped.height);
  const image = await new Promise(resolve => cropped.toBlob(resolve,'image/jpeg',0.9));
  if (!image) throw Error('Không thể lưu ảnh của vùng đã chọn.');
  return makeAsset('Vùng chọn trang ' + page + '.jpg',image.type,new Uint8Array(await image.arrayBuffer()));
}

export async function captureSourcePage(canvas, number) {
  // Keep the original layout and stay within the existing Firestore image limit.
  const encode = quality => new Promise(resolve=>canvas.toBlob(resolve,'image/jpeg',quality));
  let image = await encode(0.94);
  if (image?.size > 1024*1024) image = await encode(0.82);
  if (image?.size > 1024*1024) {
    const smaller = document.createElement('canvas');
    const scale = Math.sqrt(800000/image.size);
    smaller.width = Math.max(1,Math.floor(canvas.width*scale));
    smaller.height = Math.max(1,Math.floor(canvas.height*scale));
    smaller.getContext('2d').drawImage(canvas,0,0,smaller.width,smaller.height);
    image = await new Promise(resolve=>smaller.toBlob(resolve,'image/jpeg',0.78));
  }
  if (!image) throw Error('Không thể lưu ảnh đề gốc ở trang ' + number + '.');
  return makeAsset('Trang đề gốc ' + number + '.jpg',image.type,new Uint8Array(await image.arrayBuffer()));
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
