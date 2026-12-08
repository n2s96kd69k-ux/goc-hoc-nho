import { bindInkSelection } from './ink-selection.js?v=exercise-cards';
import { boardKey, boardSize, emptyBoard, hitTest, objectBounds, readBoard, saveBoard, templates, pixelsPerCm } from './board-model.js?v=vact-ruler-length';
import { drawBackground, drawObject } from './board-paint.js?v=vact-ruler-length';

import { bindDocuments } from './document-panel.js?v=vact-document-tools';

const templateKey = 'goc-hoc-nho.vact-board-templates.v1';

const clamp = (n,min,max) => Math.max(min,Math.min(max,n));
const translated = (object,dx,dy) => ({...object,points:object.points.map(([x,y])=>[x+dx,y+dy])});

export function bindWhiteboard(root, signal) {
  const q = selector => root.querySelector(selector);
  const canvas = q('.vact-board-canvas'), ctx = canvas.getContext('2d');
  const stage = q('.vact-board-stage');
  const ink = bindInkSelection(stage,{
    getBoard:()=>board,
    getPageImage:()=>documentPage?.image,
    focusBoard:()=>canvas.focus({preventScroll:true}),
    replace:objects=>{selectTool('select');commit({...board,objects});canvas.focus({preventScroll:true});},
    message,
    onOpen:()=>root.dispatchEvent(new CustomEvent('vact:open-panel',{detail:'ink'})),
  },signal);
  const map = q('.vact-board-map'), mapCtx = map.getContext('2d');
  const status = q('[data-board-status]');
  const editor = q('.vact-board-editor'), input = editor.querySelector('textarea');
  const colorInput = q('input[type=color]'), sizeInput = q('input[type=range]');
  const buttons = [...root.querySelectorAll('[data-draw]')];
  const rulerOptions = q('.vact-ruler-options');
  const rulerInput = q('#vact-ruler-length');
  const [undoButton,redoButton] = ['undo','redo'].map(key=>q(`[data-board-action="${key}"]`));
  const view = {x:0,y:0,zoom:1};
  const past=[], future=[];
  let board=emptyBoard(), customTemplates=[];
  let scratchBoard=null, documentPage=null, documents;
  let {width:worldWidth,height:worldHeight}=boardSize;
  let tool='pen', color=colorInput.value, size=Number(sizeInput.value);
  let active=null, pendingText=null, selected=-1, frame=0;
  let pixels={width:0,height:0,ratio:1};
  let cursor=null, cursorMode='crosshair';
  const backgroundCanvas=document.createElement('canvas');
  backgroundCanvas.width=worldWidth;
  backgroundCanvas.height=worldHeight;
  let lastBackground;

  function cachedBackground(dark) {
    const key=board.background+dark;
    if (key!==lastBackground) {
      drawBackground(backgroundCanvas.getContext('2d'),board.background,dark);
      lastBackground=key;
    }
    return backgroundCanvas;
  }

  function message(text) {status.textContent=text;}
  try {
    const stored = localStorage.getItem(boardKey);
    if (stored) board=readBoard(stored);
    const saved = JSON.parse(localStorage.getItem(templateKey) ?? '[]');
    if (Array.isArray(saved)) customTemplates=saved.slice(0,5).map(entry=>readBoard(JSON.stringify(entry)));
  } catch {message('Chưa đọc được bảng hoặc mẫu đã lưu.');}

  function persist() {
    if (documentPage) void documents.savePage(board.objects);
    else {
      try {saveBoard(board);message('Đã lưu bảng trên trình duyệt này.');}
      catch {message('Bảng chưa lưu được. Bạn có thể tải ảnh của bảng.');}
    }
    undoButton.disabled=!past.length;
    redoButton.disabled=!future.length;
    for (const button of root.querySelectorAll('[data-background]')) {
      button.setAttribute('aria-pressed',String(button.dataset.background===board.background));
    }
    render();
  }

  function commit(next) {
    if (next.objects.length > 1500) {message('Bảng đã đạt giới hạn nét vẽ.');render();return;}
    ink.reset();
    past.push(board);
    if (past.length>40) past.shift();
    future.length=0;
    board=next;
    persist();
  }

  function history(from,to) {
    if (!from.length) return;
    ink.reset();
    to.push(board);
    board=from.pop();
    selected=-1;
    persist();
  }

  function paintBackdrop(target,dark) {
    if(documentPage)target.drawImage(documentPage.image,0,0);
    else target.drawImage(cachedBackground(dark),0,0);
  }

  function drawScene(target, objects, dark) {
    paintBackdrop(target,dark);
    for (const item of objects) drawObject(target,item,documentPage?false:dark);
  }

  function render() {
    if (frame || signal.aborted) return;
    frame=requestAnimationFrame(()=>{
      frame=0;
      if (!pixels.width || !pixels.height) return;
      const dark = document.documentElement.dataset.theme==='dark';
      const objects = active?.objects || board.objects;
      ctx.setTransform(pixels.ratio,0,0,pixels.ratio,0,0);
      ctx.clearRect(0,0,pixels.width,pixels.height);
      ctx.save();
      ctx.scale(view.zoom,view.zoom);ctx.translate(-view.x,-view.y);
      paintBackdrop(ctx,dark);
      for (const item of objects) drawObject(ctx,item,documentPage?false:dark);
      if (active?.draft) drawObject(ctx,active.draft,documentPage?false:dark);
      if (selected>=0 && objects[selected]) {
        const [x,y,w,h]=objectBounds(objects[selected]);
        ctx.strokeStyle=dark?'#bfa8ee':'#7858aa';ctx.lineWidth=1/view.zoom;
        ctx.setLineDash([5/view.zoom,4/view.zoom]);ctx.strokeRect(x-5,y-5,w+10,h+10);
      }
      const inkBounds=ink.bounds();
      if (inkBounds) {
        ctx.strokeStyle=dark?'#cbb8ed':'#7858aa';
        ctx.lineWidth=1.5/view.zoom;
        ctx.setLineDash([5/view.zoom,4/view.zoom]);
        ctx.strokeRect(...inkBounds);
        ctx.setLineDash([]);
      }
      if (cursor && cursorMode==='brush' && ['pen','marker','eraser'].includes(tool)) {
        ctx.setLineDash([]);ctx.strokeStyle=dark?'#fffdf9':'#49382e';ctx.lineWidth=1/view.zoom;
        ctx.beginPath();ctx.arc(...cursor,Math.max(tool==='eraser'?10:2,size/2),0,Math.PI*2);ctx.stroke();
      }
      ctx.restore();
      if (!map.hidden) {
        const scale=Math.min(map.width/worldWidth,map.height/worldHeight);
        mapCtx.resetTransform();
        mapCtx.clearRect(0,0,map.width,map.height);
        mapCtx.setTransform(scale,0,0,scale,0,0);
        paintBackdrop(mapCtx,dark);
        for (const item of objects) drawObject(mapCtx,item,documentPage?false:dark);
        mapCtx.strokeStyle=dark?'#cbb8ed':'#7858aa';mapCtx.lineWidth=2/scale;
        mapCtx.strokeRect(view.x,view.y,Math.min(worldWidth,pixels.width/view.zoom),Math.min(worldHeight,pixels.height/view.zoom));
      }
    });
  }

  function minimumZoom() {
    const ratios=[pixels.width/worldWidth,pixels.height/worldHeight];
    return documentPage ? Math.max(Math.min(...ratios),.1) : Math.max(...ratios,.3);
  }

  function updateView() {
    view.zoom=clamp(view.zoom,minimumZoom(),Math.max(3,minimumZoom()));
    const maxX=worldWidth-pixels.width/view.zoom, maxY=worldHeight-pixels.height/view.zoom;
    view.x=maxX<0 && documentPage ? maxX/2 : clamp(view.x,0,Math.max(0,maxX));
    view.y=maxY<0 && documentPage ? maxY/2 : clamp(view.y,0,Math.max(0,maxY));
    q('[data-reset-view]').textContent=`${Math.round(view.zoom*100)}%`;
    render();
  }
  const resize = new ResizeObserver(()=>{
    const {clientWidth:width,clientHeight:height}=stage;
    if (!width || !height) return;
    const ratio=Math.min(devicePixelRatio||1,2);
    pixels={width,height,ratio};
    canvas.width=Math.round(width*ratio);
    canvas.height=Math.round(height*ratio);
    updateView();
  });
  resize.observe(stage);
  const theme = new MutationObserver(render);
  theme.observe(document.documentElement,{attributes:true,attributeFilter:['data-theme']});
  signal.addEventListener('abort',()=>{resize.disconnect();theme.disconnect();cancelAnimationFrame(frame);},{once:true});

  function point(event) {
    const box=canvas.getBoundingClientRect();
    const coordinates = [(event.clientX-box.left)/view.zoom+view.x, (event.clientY-box.top)/view.zoom+view.y];
    if (documentPage && active?.mode!=='hand') {
      coordinates[0]=clamp(coordinates[0],0,worldWidth);
      coordinates[1]=clamp(coordinates[1],0,worldHeight);
    }
    return tool==='ruler' ? coordinates : coordinates.map(Math.round);
  }
  function selectTool(next) {
    ink.reset();
    tool=next;
    if (tool==='ink') message('Khoanh vùng chữ rồi bấm chuột phải. Trên cảm ứng, menu hiện khi thả tay.');
    rulerOptions.hidden=tool!=='ruler';
    selected=-1;
    for (const button of buttons) button.setAttribute('aria-pressed',String(button.dataset.draw===tool));
    canvas.dataset.tool=tool;
    canvas.dataset.cursor=cursorMode;
    render();
  }
  function makeItem(kind,points,text) {
    return {kind,points,text,color,size:kind==='marker'?Math.max(9,size*3):size};
  }

  function editText(kind,position,index=-1) {
    root.dispatchEvent(new CustomEvent('vact:open-panel', {detail:'editor'}));
    pendingText={kind,position,index};
    q('[data-text-label]').textContent=kind==='comment'?'Lời nhắc trên bảng':'Chữ trên bảng';
    input.value=index>=0?board.objects[index].text:'';
    editor.hidden=false;
    input.focus({preventScroll:true});
  }
  function closeEditor() {
    selectTool('select');
    editor.hidden=true;
    pendingText=null;
    canvas.focus({preventScroll:true});
  }
  editor.onsubmit=event=>{
    event.preventDefault();
    if (!pendingText || !input.value.trim()) return;
    const {kind,position,index}=pendingText;
    const objects=[...board.objects];
    if (index>=0) objects[index]={...objects[index],text:input.value.trim()};
    else objects.push(makeItem(kind,[position],input.value.trim()));
    commit({...board,objects});
    closeEditor();
  };
  q('[data-text-cancel]').onclick=closeEditor;
  editor.onkeydown=event=>{
    if(event.key==='Escape'){event.stopPropagation();closeEditor();}
    if(event.target===input && event.key==='Enter' && !event.isComposing){
      event.preventDefault();
      if (event.shiftKey) {
        const {selectionStart:start,selectionEnd:end}=input;
        if (input.value.length-(end-start)<input.maxLength) input.setRangeText('\n',start,end,'end');
      } else editor.requestSubmit();
    }
  };

  function erase(current) {
    const next=active.objects.filter(item=>!hitTest(item,current,Math.max(10,size)));
    if (next.length!==active.objects.length) {active.objects=next;active.changed=true;}
  }
  rulerInput.oninput=()=>rulerInput.setCustomValidity('');
  canvas.onpointerdown=event=>{
    if (active || event.button!==0) return;
    const current=point(event);
    if (tool==='text') return;
    if (documentPage && tool!=='hand') {
      const box=canvas.getBoundingClientRect();
      const x=(event.clientX-box.left)/view.zoom+view.x, y=(event.clientY-box.top)/view.zoom+view.y;
      if(x<0 || y<0 || x>worldWidth || y>worldHeight)return;
    }
    const requested = tool==='ruler' ? rulerInput.value.trim() : '';
    const rulerLength = Number(requested.replace(',','.')) * pixelsPerCm;
    if (requested && (!/^\d+(?:[,.]\d{1,2})?$/.test(requested) || !(rulerLength>0) || rulerLength>Math.hypot(worldWidth,worldHeight))) {
      rulerInput.setCustomValidity('Nhập độ dài dương vừa với bảng, tối đa hai chữ số sau dấu phẩy.');
      rulerInput.reportValidity();
      return;
    }
    canvas.focus({preventScroll:true});
    canvas.setPointerCapture(event.pointerId);
    active={id:event.pointerId,start:current,mode:tool,screen:[event.clientX,event.clientY],view:{...view},changed:false,rulerLength};
    if (tool==='ink') {ink.reset();ink.setRect(current,current);}
    else if (tool==='select') {
      selected=board.objects.findLastIndex(item=>hitTest(item,current,8/view.zoom));
      active.objects=[...board.objects];
    } else if (tool==='eraser') {
      active.objects=board.objects;
      erase(current);
    } else if (tool!=='hand') active.draft=makeItem(tool,[current]);
    render();
  };
  canvas.onpointermove=event=>{
    if (active && active.id!==event.pointerId) return;
    const current=point(event);
    cursor=current;
    q('[data-coordinate]').textContent=`X: ${Math.round(current[0])} · Y: ${Math.round(current[1])}`;
    if (!active && cursorMode!=='brush') return;
    if (active) {
      const [x,y]=active.start;
      if (active.mode==='ink') ink.setRect(active.start,current);
      else if (active.mode==='hand') {
        view.x=active.view.x-(event.clientX-active.screen[0])/view.zoom;
        view.y=active.view.y-(event.clientY-active.screen[1])/view.zoom;
        updateView();
      } else if (active.mode==='select' && selected>=0) {
        active.objects[selected]=translated(board.objects[selected],current[0]-x,current[1]-y);
        active.changed ||= current[0]!==x || current[1]!==y;
      } else if (active.mode==='eraser') {
        for (const sample of event.getCoalescedEvents?.() || []) erase(point(sample));
        erase(current);
      } else if (active.draft) {
        if (['pen','marker'].includes(active.mode)) {
          const samples=event.getCoalescedEvents?.() || [];
          for (const sample of [...samples,event]) {
            const p=point(sample), last=active.draft.points.at(-1);
            if (active.draft.points.length<1500 && Math.hypot(p[0]-last[0],p[1]-last[1])>=1) active.draft.points.push(p);
          }
        } else if (active.rulerLength) {
          const dx=current[0]-x, dy=current[1]-y;
          const angle=dx || dy ? Math.atan2(dy,dx) : x+active.rulerLength<=worldWidth ? 0 : Math.PI;
          active.draft.points=[active.start,[x+Math.cos(angle)*active.rulerLength,y+Math.sin(angle)*active.rulerLength]];
        } else active.draft.points=[active.start,current];
      }
    }
    render();
  };
  canvas.onpointerleave=()=>{cursor=null;render();};
  canvas.onpointerup=event=>{
    if (active?.id!==event.pointerId) return;
    canvas.onpointermove(event);
    const {draft,objects,changed,rulerLength,mode}=active;
    active=null;
    if (mode==='ink') {
      ink.finish();
      if(event.pointerType==='touch')ink.showMenu(null,event.clientX,event.clientY);
      render();
      return;
    }
    if (rulerLength) {
      const [x,y]=draft.points[1];
      if (x<0 || y<0 || x>worldWidth || y>worldHeight) {
        message('Đoạn thước vượt mép bảng. Hãy kéo theo hướng khác.');
        render();
        return;
      }
    }
    if (draft || changed) commit({...board,objects:draft?[...board.objects,draft]:objects});
    else render();
  };
  canvas.onpointercancel=()=>{if(active?.mode==='ink')ink.reset();active=null;render();};
  canvas.oncontextmenu=event=>{
    if (ink.showMenu(point(event),event.clientX,event.clientY))event.preventDefault();
  };
  canvas.ondblclick=()=>{
    const object=board.objects[selected];
    if (tool==='select' && object && ['text','comment'].includes(object.kind)) editText(object.kind,object.points[0],selected);
  };

  function zoom(direction) {
    const center=[view.x+pixels.width/(2*view.zoom),view.y+pixels.height/(2*view.zoom)];
    view.zoom=clamp(view.zoom*(direction>0?1.2:1/1.2),minimumZoom(),Math.max(3,minimumZoom()));
    view.x=center[0]-pixels.width/(2*view.zoom);view.y=center[1]-pixels.height/(2*view.zoom);
    updateView();
  }

  function centerMap(x,y) {
    view.x=x-pixels.width/(2*view.zoom);view.y=y-pixels.height/(2*view.zoom);updateView();
  }
  map.onclick=event=>{
    const box=map.getBoundingClientRect();
    const scale=Math.min(map.width/worldWidth,map.height/worldHeight);
    centerMap((event.clientX-box.left)*map.width/(box.width*scale),(event.clientY-box.top)*map.height/(box.height*scale));
  };
  function nudge(event) {
    const direction={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[event.key];
    if (!direction) return;
    event.preventDefault();
    view.x+=direction[0]*80;view.y+=direction[1]*80;updateView();
  }
  map.onkeydown=nudge;
  canvas.onkeydown=event=>{
    if ((event.ctrlKey || event.metaKey) && ['z','y'].includes(event.key.toLowerCase())) {
      event.preventDefault();
      if (event.shiftKey || event.key.toLowerCase()==='y') history(future,past);
      else history(past,future);
    } else if (['Delete','Backspace'].includes(event.key) && selected>=0) {
      event.preventDefault();
      const objects=board.objects.filter((_,i)=>i!==selected);selected=-1;commit({...board,objects});
    } else if (event.key==='ContextMenu' || (event.shiftKey && event.key==='F10')) {
      const box=canvas.getBoundingClientRect();
      if(ink.showMenu(null,box.left+20,box.top+20))event.preventDefault();
    } else if (event.key==='Escape') {ink.reset();selected=-1;render();}
    else nudge(event);
  };

  function palette(hex) {
    color=hex;colorInput.value=hex;
    for (const button of root.querySelectorAll('[data-ink]')) button.setAttribute('aria-pressed',String(button.dataset.ink===hex));
  }
  colorInput.oninput=()=>palette(colorInput.value);
  sizeInput.oninput=()=>{size=Number(sizeInput.value);q('[data-brush-size]').textContent=`${size} px`;render();};
  q('[data-map-toggle]').onchange=event=>{map.hidden=!event.target.checked;render();};
  q('[data-board-cursor]').onchange=event=>{cursorMode=event.target.value;canvas.dataset.cursor=cursorMode;render();};
  for (const button of buttons) button.onclick=()=>{
    const next=button.dataset.draw;
    if (next==='text' && !editor.hidden && tool==='text') {closeEditor();return;}
    if (!editor.hidden) closeEditor();
    selectTool(next);
    if (next==='text') {
      editText('text',[Math.round(Math.max(0,view.x)+60/view.zoom),Math.round(Math.max(0,view.y)+84/view.zoom)]);
    }
  };
  for (const button of root.querySelectorAll('[data-ink]')) button.onclick=()=>palette(button.dataset.ink);
  for (const button of root.querySelectorAll('[data-zoom]')) button.onclick=()=>zoom(Number(button.dataset.zoom));
  q('[data-reset-view]').onclick=()=>{Object.assign(view,{x:0,y:0,zoom:documentPage?minimumZoom():1});updateView();};
  const fitWidth=q('[data-fit-width]');
  fitWidth.onclick=()=>{
    Object.assign(view,{x:0,y:0,zoom:Math.max(1,pixels.width-24)/worldWidth});
    updateView();
  };
  canvas.addEventListener('wheel',event=>{
    if (!documentPage || active || event.ctrlKey || event.metaKey) return;
    const multiplier=event.deltaMode===1?16:event.deltaMode===2?pixels.height:1;
    const next=clamp(view.y+event.deltaY*multiplier/view.zoom,0,Math.max(0,worldHeight-pixels.height/view.zoom));
    if(next!==view.y && worldHeight>pixels.height/view.zoom) {
      event.preventDefault();
      view.y=next;
      updateView();
    }
  },{passive:false,signal});
  undoButton.onclick=()=>history(past,future);
  redoButton.onclick=()=>history(future,past);

  function insertTemplate(objects,w,h) {
    const dx=clamp(view.x+(pixels.width/view.zoom-w)/2,12,worldWidth-w-12);
    const dy=clamp(view.y+(pixels.height/view.zoom-h)/2,12,worldHeight-h-12);
    commit({...board,objects:[...board.objects,...objects.map(item=>translated(item,dx,dy))]});
  }
  for (const button of root.querySelectorAll('[data-template]')) button.onclick=()=>{
    const [,objects,w,h]=templates[button.dataset.template];insertTemplate(objects,w,h);
  };
  const userTemplates=q('[data-user-templates]');
  function paintTemplates() {
    userTemplates.replaceChildren(...customTemplates.map((saved,i)=>{
      const row=document.createElement('div'), use=document.createElement('button'), remove=document.createElement('button');
      use.type=remove.type='button';use.className=remove.className='btn btn-soft btn-sm';
      use.textContent=`Chèn mẫu ${i+1}`;
      use.onclick=()=>commit({...board,objects:[...board.objects,...saved.objects]});
      remove.textContent='×';remove.setAttribute('aria-label',`Xóa mẫu ${i+1}`);
      remove.onclick=()=>storeTemplates(customTemplates.filter((_,index)=>i!==index));
      row.append(use,remove);return row;
    }));
  }
  function storeTemplates(next) {
    try {localStorage.setItem(templateKey,JSON.stringify(next));customTemplates=next;paintTemplates();message('Đã cập nhật mẫu của bạn.');}
    catch {message('Chưa lưu được mẫu trên trình duyệt này.');}
  }
  q('[data-save-template]').onclick=()=>{
    if (board.objects.length) storeTemplates([...customTemplates,board].slice(-5));
    else message('Thêm nội dung vào bảng trước khi lưu mẫu.');
  };
  for (const button of root.querySelectorAll('[data-background]')) button.onclick=()=>{
    if (button.dataset.background!==board.background) commit({...board,background:button.dataset.background});
  };
  q('[data-clear-board]').onclick=()=>{selected=-1;if(board.objects.length)commit({...board,objects:[]});};

  const panes=['settings','emoji'].map(id=>q('#vact-board-'+id));
  const paneButtons=['settings','emoji'].map(name=>q(`[data-board-action="${name}"]`));
  function showPane(index=-1) {

    panes.forEach((panel,i)=>{panel.hidden=i!==index;paneButtons[i].setAttribute('aria-expanded',String(i===index));});
  }
  root.addEventListener('vact:open-panel', event => {
    if (event.detail!=='ink') {ink.reset();render();}
    if (event.detail !== 'board') showPane();
    if (event.detail !== 'editor' && !editor.hidden) {
      editor.hidden=true;
      pendingText=null;
      if (tool==='text') selectTool('select');
    }
  });
  paneButtons.forEach((button,index)=>{
    button.onclick=()=>{
      const opening=panes[index].hidden;
      if (opening) root.dispatchEvent(new CustomEvent('vact:open-panel', {detail:'board'}));
      showPane(opening?index:-1);
    };
  });
  for (const button of root.querySelectorAll('[data-emoji]')) button.onclick=()=>{
    const x=view.x+pixels.width/(2*view.zoom), y=view.y+pixels.height/(2*view.zoom);
    commit({...board,objects:[...board.objects,{...makeItem('text',[[x,y]],button.dataset.emoji),size:12}]});showPane();
  };

  function download(blob,name) {
    const link=document.createElement('a');
    link.href=URL.createObjectURL(blob);link.download=name;link.click();
    setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  q('[data-board-action=export]').onclick=()=>{
    const output=document.createElement('canvas');
    output.width=worldWidth;output.height=worldHeight;
    drawScene(output.getContext('2d'),board.objects,document.documentElement.dataset.theme==='dark');
    output.toBlob(blob=>{if(blob)download(blob,'bang-vact.png');},'image/png');
  };
  const fileInput=q('[data-import-board]');
  q('[data-board-action=import]').onclick=()=>fileInput.click();
  fileInput.onchange=async()=>{
    const file=fileInput.files[0];
    fileInput.value='';
    if(!file)return;
    try {
      if(file.size>2500000)throw new Error('Tệp bảng quá lớn.');
      const next=readBoard(await file.text());
      if(signal.aborted)return;
      if(documentPage)documents.returnToScratch();
      selected=-1;
      commit(next);
      message('Đã mở bản sao bảng. Có thể hoàn tác để quay lại.');
    } catch(error){message(error.message);}
  };

  const full=q('[data-board-action=fullscreen]');
  full.onclick=async()=>{
    try {
      if (document.fullscreenElement===root) await document.exitFullscreen();
      else if (root.requestFullscreen) await root.requestFullscreen();
      else message('Trình duyệt này chưa hỗ trợ toàn màn hình.');
    } catch {message('Chưa mở được chế độ toàn màn hình.');}
  };
  document.addEventListener('fullscreenchange',()=>full.setAttribute('aria-pressed',String(document.fullscreenElement===root)),{signal});
  paintTemplates();
  for (const button of root.querySelectorAll('[data-background]')) button.setAttribute('aria-pressed',String(button.dataset.background===board.background));
  selectTool('pen');

  function switchSurface(page,objects) {
    ink.reset();
    if (page && !documentPage) scratchBoard=board;
    board=page ? {background:'plain',objects} : scratchBoard || board;
    documentPage=page;
    ({width:worldWidth,height:worldHeight}=page || boardSize);
    selected=-1;
    active=null;
    past.length=future.length=0;
    undoButton.disabled=redoButton.disabled=true;
    for (const button of root.querySelectorAll('[data-background]')) {
      button.setAttribute('aria-pressed',String(button.dataset.background===board.background));
    }
    root.toggleAttribute('data-document-open',!!page);
    fitWidth.hidden=!page;
    Object.assign(view,{x:0,y:0,zoom:page?minimumZoom():1});
    updateView();
  }
  documents=bindDocuments(root,signal,{
    message,download, getObjects:()=>board.objects,
    showPage:switchSurface, showScratch:()=>switchSurface(null),
  });
}
