import { drawObject } from './board-paint.js?v=vact-ruler-length';

export const inkControls = `
  <div class="vact-ink-menu paper" hidden>
    <button type="button" class="btn btn-soft btn-sm" data-ink-convert>Chuyển thành chữ</button>
  </div>
  <form class="vact-board-editor vact-ink-editor" hidden>
    <label class="field"><span>Chữ nhận dạng</span><textarea rows="4" maxlength="280" required></textarea></label>
    <p class="small muted" role="status" data-ink-status></p>
    <button class="btn btn-primary btn-sm" type="submit">Thay chữ</button>
    <button class="btn btn-soft btn-sm" type="button" data-ink-cancel>Hủy</button>
  </form>`;

export function bindInkSelection(stage,{getBoard,replace,render,message,onOpen},signal) {
  const menu=stage.querySelector('.vact-ink-menu');
  const form=stage.querySelector('.vact-ink-editor');
  const input=form.querySelector('textarea');
  const status=form.querySelector('[data-ink-status]');
  const submit=form.querySelector('[type=submit]');
  let rect, strokes=[], original, generation=0;
  const hideMenu=()=>{menu.hidden=true;};
  function reset() {
    generation++;
    rect=null;
    strokes=[];
    original=null;
    form.hidden=true;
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
    if (!strokes.length || original!==getBoard()) return false;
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
    if (!rect || original!==getBoard()) return;
    onOpen();
    const current=++generation;
    const [x,y,w,h]=rect;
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
    form.hidden=false;
    input.disabled=submit.disabled=true;
    input.value='';
    status.textContent='Đang đọc nét viết…';
    try {
      const {recognizeInk}=await import('./ink-ocr.js?v=vact-ink');
      const text=await recognizeInk(canvas);
      if(signal.aborted || current!==generation)return;
      input.value=text.slice(0,input.maxLength);
      status.textContent=text?'Kiểm tra chữ và dấu trước khi thay.':'Chưa đọc được nét viết. Bạn có thể nhập lại hoặc hủy.';
    } catch {
      if(signal.aborted || current!==generation)return;
      status.textContent='Chưa chạy được bộ nhận dạng. Bạn có thể nhập chữ hoặc hủy.';
    } finally {
      if(!signal.aborted && current===generation){
        input.disabled=submit.disabled=false;
        input.focus({preventScroll:true});
      }
    }
  };
  form.onsubmit=event=>{
    event.preventDefault();
    if (!input.value.trim() || !rect || original!==getBoard()) return;
    const [x,y]=rect;
    const first=strokes[0];
    const text={kind:'text',color:first.color,size:Math.max(4,first.size),points:[[x,y+16]],text:input.value.trim()};
    const selected=new Set(strokes);
    const objects=original.objects.filter(item=>!selected.has(item));
    reset();
    replace([...objects,text]);
  };
  function cancel(){form.hidden=true;generation++;render();}
  form.querySelector('[data-ink-cancel]').onclick=cancel;
  form.onkeydown=event=>{if(event.key==='Escape'){event.stopPropagation();cancel();}};
  return {reset,setRect,finish,showMenu,hideMenu, bounds:()=>rect};
}
