import {requestVactAi} from '../vact-ai-api.js?v=team-transcript';
import {drawObject} from './board-paint.js?v=vact-ruler-length';

function inkCanvas(strokes, {x,y,w,h}) {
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
  for(const stroke of strokes)drawObject(context,{...stroke,kind:stroke.kind==='marker'?'pen':stroke.kind,color:'#000000'},false);
  return canvas;
}

export async function recognizeInk(strokes, bounds, signal) {
  let input;
  try {
    ({input} = await requestVactAi('recognize', {signal}));
  } catch (error) {
    if (error.code !== 'not-found') throw error;
    input = 'image';
  }
  const options = {signal};
  if (input === 'strokes') {
    const normalize = value => Math.max(0, Math.round(value * 10) / 10);
    options.body = JSON.stringify({
      strokes: strokes.map(stroke => stroke.points.map(([x,y]) => [normalize(x-bounds.x),normalize(y-bounds.y)])),
    });
    options.type = 'application/json';
  } else {
    const canvas = inkCanvas(strokes, bounds);
    options.body = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
    if (!options.body) throw new Error('Chưa tạo được ảnh từ vùng khoanh.');
    options.type = 'image/png';
  }
  const result = await requestVactAi('recognize', options);
  return typeof result?.text === 'string' ? result.text : '';
}
