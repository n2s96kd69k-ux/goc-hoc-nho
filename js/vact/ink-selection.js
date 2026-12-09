import { objectBounds } from './board-model.js?v=vact-ruler-length';

const inkKinds = new Set(['pen','marker','line']);

export const inkControls = `
  <div class="vact-ink-menu paper" hidden>
    <button type="button" class="btn btn-soft btn-sm" data-ink-action="convert">Chuyển thành chữ</button>
    <button type="button" class="btn btn-soft btn-sm" data-ink-action="solve">Giải bài</button>
    <button type="button" class="btn btn-soft btn-sm" data-ink-action="check">Kiểm tra</button>
    <button type="button" class="btn btn-soft btn-sm" data-ink-action="tutor-question">Mở trong Tutor</button>
    <button type="button" class="btn btn-soft btn-sm" data-ink-action="tutor-work">Dùng làm bài làm trong Tutor</button>
  </div>
  <div class="vact-ink-result paper" role="region" aria-label="Kết quả AI" hidden>
    <div class="vact-ink-result-head"><h3 data-ink-title></h3><button type="button" class="btn btn-soft btn-sm" data-ink-close>Đóng</button></div>
    <div class="vact-ink-result-body" data-ink-result role="status"></div>
  </div>`;

export function bindInkSelection(stage,{getBoard,getPageImage,replace,message,onOpen,focusBoard},signal) {
  const menu=stage.querySelector('.vact-ink-menu');
  const buttons = [...menu.querySelectorAll('[data-ink-action]')];
  const panel = stage.querySelector('.vact-ink-result');
  const results = panel.querySelector('[data-ink-result]');
  const close = panel.querySelector('[data-ink-close]');
  close.onclick = () => {panel.hidden=true;focusBoard();};
  panel.onkeydown = event => {if (event.key==='Escape') {event.stopPropagation();close.click();}};
  let rect, strokes=[], problem=[], original, generation=0, recognizing=false;
  const hideMenu=()=>{menu.hidden=true;};
  function reset() {
    generation++;
    rect=null;
    strokes=[];
    problem=[];
    panel.hidden=true;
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
    strokes=original.objects.filter(item=>inkKinds.has(item.kind) &&
      item.points.every(([px,py])=>px>=x && px<=x+w && py>=y && py<=y+h));
    problem=original.objects.filter(item=>{
      const [left,top,width,height]=objectBounds(item);
      return left<=x+w && top<=y+h && left+width>=x && top+height>=y;
    });
    if(!w || !h || (!problem.length && !getPageImage())) {
      reset();
      message('Khoanh vùng có đề bài hoặc nét cần nhận dạng.');
    }
  }
  function showMenu(point,clientX,clientY) {
    if (recognizing || !rect || original!==getBoard()) return false;
    const [x,y,w,h]=rect;
    if(point && (point[0]<x || point[0]>x+w || point[1]<y || point[1]>y+h))return false;
    const box=stage.getBoundingClientRect();
    buttons[0].hidden=!strokes.length;
    menu.hidden=false;
    menu.style.left=`${Math.max(4,Math.min(clientX-box.left,stage.clientWidth-menu.offsetWidth-4))}px`;
    menu.style.top=`${Math.max(4,Math.min(clientY-box.top,stage.clientHeight-menu.offsetHeight-4))}px`;
    buttons.find(button=>!button.hidden).focus({preventScroll:true});
    return true;
  }
  document.addEventListener('pointerdown',event=>{if(!menu.contains(event.target))hideMenu();},{signal});
  async function openTutor(role) {
    const current=++generation;
    const [x,y,w,h]=rect;
    const page=getPageImage();
    const caption=stage.closest('.vact-workbench')?.querySelector('[data-doc-name]')?.textContent || '';
    const pdf=page && /\.pdf\s*·/i.test(caption);
    const selected=problem;
    recognizing=true;
    try {
      const {captureInkCrop}=await import('./ink-ocr.js?v=vact-tutor-5');
      if (signal.aborted || current!==generation || original!==getBoard()) return;
      const blob=await captureInkCrop(selected,{x,y,w,h},page);
      if (signal.aborted || current!==generation || original!==getBoard()) return;
      const text=!page && selected.every(item=>{
        if (item.kind!=='text') return false;
        const [left,top,width,height]=objectBounds(item);
        return left>=x && top>=y && left+width<=x+w && top+height<=y+h;
      }) ? [...selected].sort((one,two)=>one.points[0][1]-two.points[0][1]).map(item=>item.text).join('\n') : '';
      stage.dispatchEvent(new CustomEvent('vact:tutor-crop',{
        bubbles:true,detail:{blob,role,text,source:pdf?'PDF':'BOARD',caption:page?caption.split(' · ')[0]:undefined},
      }));
    } catch {
      if (!signal.aborted && current===generation) {
        message('Chưa tạo được ảnh vùng khoanh. Bạn có thể nhập nội dung trực tiếp vào Tutor.');
      }
    } finally {
      if(current===generation)recognizing=false;
    }
  }
  for(const button of buttons) button.onclick=async()=>{
    const mode=button.dataset.inkAction;
    hideMenu();
    if (recognizing || !rect || original!==getBoard()) return;
    if(mode.startsWith('tutor-')) {
      await openTutor(mode==='tutor-work'?'work':'question');
      return;
    }
    onOpen();
    const current=++generation;
    recognizing=true;
    if(mode!=='convert') {
      panel.querySelector('[data-ink-title]').textContent=mode==='solve'?'Lời giải':'Kiểm tra đáp án';
      panel.dataset.state='pending';
      results.textContent=mode==='solve'?'Đang giải bài…':'Đang kiểm tra đáp án…';
      panel.hidden=false;
      close.focus({preventScroll:true});
    } else {
      panel.hidden=true;
      message('AI đang đọc nét viết…');
    }
    let [x,y,w,h]=rect;
    if(mode==='convert') {
      const bounds=strokes.map(objectBounds);
      x=Math.min(...bounds.map(([left])=>left));
      y=Math.min(...bounds.map(([,top])=>top));
      w=Math.max(...bounds.map(([left,,width])=>left+width))-x;
      h=Math.max(...bounds.map(([,top,,height])=>top+height))-y;
    }
    const report=text=>{
      if(mode==='convert') message(text);
      else {
        panel.dataset.state='message';
        results.textContent=text;
      }
    };
    try {
      const stillActive=()=>!signal.aborted && current===generation && original===getBoard();
      if (mode!=='convert') {
        const {calculateBoardExercise, readExerciseResult, showExerciseItems}=await import('./exercise-result.js?v=exercise-tags');
        if (!stillActive()) return;
        let local;
        if (!getPageImage() && problem.length===1 && problem[0].kind==='text') {
          const [left,top,width,height]=objectBounds(problem[0]);
          if (left>=x && top>=y && left+width<=x+w && top+height<=y+h) {
            local=await calculateBoardExercise(problem[0].text, mode);
          }
        }
        if (!stillActive()) return;
        let items=local ? [local] : [];
        if (!local) {
          const {recognizeInk}=await import('./ink-ocr.js?v=exercise-cards');
          if (!stillActive()) return;
          items=await readExerciseResult(await recognizeInk(problem, {x,y,w,h}, signal, mode, getPageImage()),mode);
        }
        if (!stillActive()) return;
        if (items.length) {
          panel.dataset.state='ready';
          showExerciseItems(results,items,mode);
        } else {
          report('Chưa đọc được đề trong vùng khoanh.');
        }
        return;
      }
      const {recognizeInk}=await import('./ink-ocr.js?v=exercise-cards');
      if (!stillActive()) return;
      const recognized=(await recognizeInk(strokes, {x,y,w,h}, signal)).trim();
      if (!stillActive()) return;
      if (!recognized || recognized.length>280) {
        message('AI chưa nhận ra nội dung vùng này. Nét viết vẫn còn trên bảng.');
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
        report(detail + ' Nét viết vẫn còn trên bảng.');
      }
    } finally {
      if(current===generation)recognizing=false;
    }
  };
  return {reset,setRect,finish,showMenu, bounds:()=>rect};
}
