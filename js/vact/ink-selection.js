import { objectBounds } from './board-model.js?v=vact-ruler-length';
import { drawObject } from './board-paint.js?v=vact-ruler-length';

export const inkControls = `
  <div class="vact-ink-menu paper" hidden>
    <button type="button" class="btn btn-soft btn-sm" data-ink-convert aria-describedby="vact-ink-ai-note">Chuyển thành chữ</button>
    <small id="vact-ink-ai-note">Gửi ảnh nét đã khoanh cho AI.</small>
  </div>`;

export function bindInkSelection(stage,{getBoard,replace,message,onOpen},signal) {
  const menu=stage.querySelector('.vact-ink-menu');
  let rect, strokes=[], original, generation=0, recognizing=false;
  const hideMenu=()=>{menu.hidden=true;};
  function reset() {
    generation++;
    rect=null;
    strokes=[];
    original=null;
    recognizing=false;
    hideMenu();
  }
  function setRect(start,end) {
    rect=[Math.min(start[0],end[0]),Math.min(start[1],end[1]),Math.abs(start[0]-end[0]),Math.abs(start[1]-end[1])];
  }
  function finish() {
    if(!rect)return;
    const [x,y,w,h]=rect;
    original=getBoard();
    strokes=original.objects.filter(item=>item.kind==='pen' &&
      item.points.every(([px,py])=>px>=x && px<=x+w && py>=y && py<=y+h));
    if(!strokes.length) {reset();message('Khoanh trọn các nét bút muốn chuyển thành chữ.');}
  }
  function showMenu(point,clientX,clientY) {
    if (recognizing || !strokes.length || original!==getBoard()) return false;
    const [x,y,w,h]=rect;
    if(point && (point[0]<x || point[0]>x+w || point[1]<y || point[1]>y+h))return false;
    const box=stage.getBoundingClientRect();
    menu.hidden=false;
    menu.style.left=`${Math.max(4,Math.min(clientX-box.left,stage.clientWidth-menu.offsetWidth-4))}px`;
    menu.style.top=`${Math.max(4,Math.min(clientY-box.top,stage.clientHeight-menu.offsetHeight-4))}px`;
    menu.querySelector('button').focus({preventScroll:true});
    return true;
  }
  document.addEventListener('pointerdown',event=>{if(!menu.contains(event.target))hideMenu();},{signal});
  menu.querySelector('button').onclick=async()=>{
    hideMenu();
    if (recognizing || !rect || original!==getBoard()) return;
    onOpen();
    const current=++generation;
    recognizing=true;
    message('AI đang đọc nét viết…');
    const bounds=strokes.map(objectBounds);
    const x=Math.min(...bounds.map(([left])=>left));
    const y=Math.min(...bounds.map(([,top])=>top));
    const w=Math.max(...bounds.map(([left,,width])=>left+width))-x;
    const h=Math.max(...bounds.map(([,top,,height])=>top+height))-y;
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
    for(const stroke of strokes)drawObject(context,{...stroke,color:'#000000'},false);
    try {
      const {recognizeInk}=await import('./ink-ocr.js?v=vact-ai');
      const recognized=(await recognizeInk(canvas,signal)).trim();
      if(signal.aborted || current!==generation || original!==getBoard())return;
      if (!recognized || recognized.length>280) {
        message('Chưa đọc được vùng này. Hãy khoanh ít chữ hơn hoặc viết rõ nét hơn.');
        return;
      }
      const first=strokes[0], size=Math.max(4,first.size);
      const text={kind:'text',color:first.color,size,points:[[x,y+Math.max(16,size*3)]],text:recognized};
      const selected=new Set(strokes);
      const objects=original.objects.filter(item=>!selected.has(item));
      reset();
      replace([...objects,text]);
    } catch (error) {
      if(!signal.aborted && current===generation) {
        const detail=error instanceof TypeError || error.name==='TimeoutError' ? 'Chưa kết nối được máy chủ AI.' : error.message;
        message(detail + ' Nét viết vẫn còn trên bảng.');
      }
    } finally {
      if(current===generation)recognizing=false;
    }
  };
  return {reset,setRect,finish,showMenu, bounds:()=>rect};
}
