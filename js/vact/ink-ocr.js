import {requestVactAi} from '../vact-ai-api.js?v=exercise-cards';
import {drawObject} from './board-paint.js?v=vact-ruler-length';

function inkCanvas(strokes, {x,y,w,h}, pageImage, crop, preserveColor=false) {
  const scale=Math.min(5,1400/Math.max(w,h));
  const canvas=document.createElement('canvas');
  canvas.width=Math.ceil(w*scale)+48;
  canvas.height=Math.ceil(h*scale)+48;
  const context=canvas.getContext('2d');
  context.fillStyle='white';
  context.fillRect(0,0,canvas.width,canvas.height);
  context.translate(24,24);
  context.scale(scale,scale);
  context.translate(-x,-y);
  if(crop) {
    context.beginPath();
    context.rect(x,y,w,h);
    context.clip();
    if(pageImage) context.drawImage(pageImage,0,0);
  }
  for(const stroke of strokes)drawObject(context,preserveColor ? stroke : {...stroke,kind:stroke.kind==='marker'?'pen':stroke.kind,color:'#000000'},false);
  return canvas;
}

export function captureInkCrop(objects, bounds, pageImage) {
  const canvas=inkCanvas(objects, bounds, pageImage, true, true);
  return new Promise((resolve,reject)=>canvas.toBlob(blob=>{
    canvas.width=canvas.height=0;
    if (blob) resolve(blob);
    else reject(new Error('Chưa tạo được ảnh từ vùng khoanh.'));
  },'image/png'));
}

export async function recognizeInk(strokes, bounds, signal, mode = 'convert', pageImage) {
  let input;
  try {
    const setup = await requestVactAi('recognize', {signal,mode});
    if (mode !== 'convert' && setup?.mode !== mode) throw new Error('Cần cập nhật Cloudflare Worker để giải hoặc kiểm tra bài.');
    input = setup.input;
  } catch (error) {
    if (mode !== 'convert' || error.code !== 'not-found') throw error;
    input = 'image';
  }
  const options = {signal,mode};
  if (input === 'strokes') {
    const normalize = value => Math.max(0, Math.round(value * 10) / 10);
    options.body = JSON.stringify({
      strokes: strokes.map(stroke => stroke.points.map(([x,y]) => [normalize(x-bounds.x),normalize(y-bounds.y)])),
    });
    options.type = 'application/json';
  } else {
    const canvas = inkCanvas(strokes, bounds, pageImage, mode!=='convert');
    options.body = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!options.body) throw new Error('Chưa tạo được ảnh từ vùng khoanh.');
    options.type = 'image/png';
  }
  const result = await requestVactAi('recognize', options);
  if (mode !== 'convert' && result?.mode !== mode) throw new Error('Cần cập nhật Cloudflare Worker để giải hoặc kiểm tra bài.');
  if (mode !== 'convert') return result;
  return typeof result?.text === 'string' ? result.text : '';
}
