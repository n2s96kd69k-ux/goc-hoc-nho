import { boardSize, objectBounds, pixelsPerCm } from './board-model.js?v=vact-ruler-length';

const cmFormatter = new Intl.NumberFormat('vi-VN', {minimumFractionDigits:2,maximumFractionDigits:2});

export function drawBackground(ctx, kind, dark) {
  const {width,height}=boardSize;
  ctx.fillStyle = dark ? '#24202c' : '#fffdf9';
  ctx.fillRect(0,0,width,height);
  if (kind==='plain') return;
  const line = dark ? '#50465e' : '#e7dacb';
  ctx.fillStyle = line;
  ctx.strokeStyle = line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const step = kind==='music'?10:28;
  for (let y=step;y<height;y+=step) {
    if (kind==='dots') {
      for (let x=step;x<width;x+=step) ctx.fillRect(x,y,2,2);
    } else if (kind!=='music' || (y/step-1)%9<5) {
      ctx.moveTo(0,y+.5); ctx.lineTo(width,y+.5);
    }
  }
  if (kind==='grid' || kind==='axes') {
    for (let x=step;x<width;x+=step) {ctx.moveTo(x+.5,0);ctx.lineTo(x+.5,height);}
  }
  ctx.stroke();
  if (kind==='lined' || kind==='axes') {
    ctx.beginPath();
    ctx.strokeStyle = dark ? '#9482a9' : '#c88688';
    const x=kind==='lined'?55:width/2;
    ctx.moveTo(x,0);ctx.lineTo(x,height);
    if (kind==='axes') {ctx.moveTo(0,height/2);ctx.lineTo(width,height/2);}
    ctx.stroke();
  }
}

export function drawObject(ctx, item, dark) {
  const {kind,points,size,text}=item;
  const [first,...rest]=points, last=rest.at(-1) ?? first;
  const [x,y]=first,[endX,endY]=last;
  const color = dark && ['#49382e','#765649'].includes(item.color) ? '#f3e4d5' : item.color;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = size;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (kind==='text' || kind==='comment') {
    if (kind==='comment') {
      ctx.fillStyle = '#f6dea7';
      ctx.fillRect(x-6,y-Math.max(16,size*3),objectBounds(item)[2]+12,Math.max(16,size*3)+10);
      ctx.fillStyle = '#49382e';
    }
    ctx.font = `${Math.max(16,size*3)}px Nunito, sans-serif`;
    const lineHeight=Math.max(16,size*3)*1.25;
    text.split(/\r?\n/).forEach((line,i)=>ctx.fillText(line,x,y+i*lineHeight,360));
  } else if (kind==='rect') {
    ctx.strokeRect(x,y,endX-x,endY-y);
  } else if (kind==='ellipse') {
    ctx.beginPath();
    ctx.ellipse((x+endX)/2,(y+endY)/2,Math.abs(endX-x)/2,Math.abs(endY-y)/2,0,0,2*Math.PI);
    ctx.stroke();
  } else {
    if (kind==='marker') ctx.globalAlpha=.27;
    ctx.beginPath();
    ctx.moveTo(x,y);
    if (!rest.length) ctx.lineTo(x+.01,y+.01);
    else for (const [px,py] of rest) ctx.lineTo(px,py);
    if (kind==='arrow') {
      const angle=Math.atan2(endY-y,endX-x), head=Math.max(12,size*3);
      ctx.moveTo(endX-head*Math.cos(angle-.5),endY-head*Math.sin(angle-.5));
      ctx.lineTo(endX,endY);
      ctx.lineTo(endX-head*Math.cos(angle+.5),endY-head*Math.sin(angle+.5));
    }
    ctx.stroke();
    if (kind==='ruler') {
      ctx.font='13px Nunito, sans-serif';
      const centimeters = Math.hypot(endX-x,endY-y) / pixelsPerCm;
      ctx.fillText(`${cmFormatter.format(centimeters)} cm`,(x+endX)/2,(y+endY)/2-6);
    }
  }
  ctx.restore();
}
