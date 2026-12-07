import { boardKey, boardSize, emptyBoard, hitTest, objectBounds, readBoard, saveBoard, templates } from './board-model.js?v=vact-whiteboard';
import { drawBackground, drawObject } from './board-paint.js?v=vact-whiteboard';

const templateKey = 'goc-hoc-nho.vact-board-templates.v1';
const {width:worldWidth,height:worldHeight} = boardSize;
const clamp = (n,min,max) => Math.max(min,Math.min(max,n));
const translated = (object,dx,dy) => ({...object,points:object.points.map(([x,y])=>[x+dx,y+dy])});

export function bindWhiteboard(root, signal) {
  const q = selector => root.querySelector(selector);
  const canvas = q('.vact-board-canvas'), ctx = canvas.getContext('2d');
  const stage = q('.vact-board-stage');
  const map = q('.vact-board-map'), mapCtx = map.getContext('2d');
  const status = q('[data-board-status]');
  const editor = q('.vact-board-editor'), input = editor.querySelector('input');
  const colorInput = q('input[type=color]'), sizeInput = q('input[type=range]');
  const buttons = [...root.querySelectorAll('[data-draw]')];
  const [undoButton,redoButton] = ['undo','redo'].map(key=>q(`[data-board-action="${key}"]`));
  const view = {x:0,y:0,zoom:1};
  const past=[], future=[];
  let board=emptyBoard(), customTemplates=[];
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
    try {saveBoard(board);message('Đã lưu bảng trên trình duyệt này.');}
    catch {message('Bảng chưa lưu được. Bạn có thể chia sẻ hoặc tải một bản sao.');}
    undoButton.disabled=!past.length;
    redoButton.disabled=!future.length;
    for (const button of root.querySelectorAll('[data-background]')) {
      button.setAttribute('aria-pressed',String(button.dataset.background===board.background));
    }
    render();
  }

  function commit(next) {
    if (next.objects.length > 1500) {message('Bảng đã đạt giới hạn nét vẽ.');render();return;}
    past.push(board);
    if (past.length>40) past.shift();
    future.length=0;
    board=next;
    persist();
  }

  function history(from,to) {
    if (!from.length) return;
    to.push(board);
    board=from.pop();
    selected=-1;
    persist();
  }

  function drawScene(target, objects, dark) {
    drawBackground(target,board.background,dark);
    for (const item of objects) drawObject(target,item,dark);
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
      ctx.drawImage(cachedBackground(dark),0,0);
      for (const item of objects) drawObject(ctx,item,dark);
      if (active?.draft) drawObject(ctx,active.draft,dark);
      if (selected>=0 && objects[selected]) {
        const [x,y,w,h]=objectBounds(objects[selected]);
        ctx.strokeStyle=dark?'#bfa8ee':'#7858aa';ctx.lineWidth=1/view.zoom;
        ctx.setLineDash([5/view.zoom,4/view.zoom]);ctx.strokeRect(x-5,y-5,w+10,h+10);
      }
      if (cursor && cursorMode==='brush' && ['pen','marker','eraser'].includes(tool)) {
        ctx.setLineDash([]);ctx.strokeStyle=dark?'#fffdf9':'#49382e';ctx.lineWidth=1/view.zoom;
        ctx.beginPath();ctx.arc(...cursor,Math.max(tool==='eraser'?10:2,size/2),0,Math.PI*2);ctx.stroke();
      }
      ctx.restore();
      if (!map.hidden) {
        const scale=map.width/worldWidth;
        mapCtx.setTransform(scale,0,0,scale,0,0);
        mapCtx.drawImage(cachedBackground(dark),0,0);
        for (const item of objects) drawObject(mapCtx,item,dark);
        mapCtx.strokeStyle=dark?'#cbb8ed':'#7858aa';mapCtx.lineWidth=2/scale;
        mapCtx.strokeRect(view.x,view.y,Math.min(worldWidth,pixels.width/view.zoom),Math.min(worldHeight,pixels.height/view.zoom));
      }
    });
  }

  function updateView() {
    const minimum=Math.max(pixels.width/worldWidth,pixels.height/worldHeight,.3);
    view.zoom=clamp(view.zoom,minimum,3);
    view.x=clamp(view.x,0,Math.max(0,worldWidth-pixels.width/view.zoom));
    view.y=clamp(view.y,0,Math.max(0,worldHeight-pixels.height/view.zoom));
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
    return [Math.round((event.clientX-box.left)/view.zoom+view.x),Math.round((event.clientY-box.top)/view.zoom+view.y)];
  }
  function selectTool(next) {
    tool=next;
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
  editor.onkeydown=event=>{if(event.key==='Escape'){event.stopPropagation();closeEditor();}};

  function erase(current) {
    const next=active.objects.filter(item=>!hitTest(item,current,Math.max(10,size)));
    if (next.length!==active.objects.length) {active.objects=next;active.changed=true;}
  }
  canvas.onpointerdown=event=>{
    if (active || event.button!==0) return;
    const current=point(event);
    if (tool==='text' || tool==='comment') {editText(tool,current);return;}
    canvas.focus({preventScroll:true});
    canvas.setPointerCapture(event.pointerId);
    active={id:event.pointerId,start:current,mode:tool,screen:[event.clientX,event.clientY],view:{...view},changed:false};
    if (tool==='select') {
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
    q('[data-coordinate]').textContent=`X: ${current[0]} · Y: ${current[1]}`;
    if (!active && cursorMode!=='brush') return;
    if (active) {
      const [x,y]=active.start;
      if (active.mode==='hand') {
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
        } else active.draft.points=[active.start,current];
      }
    }
    render();
  };
  canvas.onpointerleave=()=>{cursor=null;render();};
  canvas.onpointerup=event=>{
    if (active?.id!==event.pointerId) return;
    canvas.onpointermove(event);
    const {draft,objects,changed}=active;
    active=null;
    if (draft || changed) commit({...board,objects:draft?[...board.objects,draft]:objects});
    else render();
  };
  canvas.onpointercancel=()=>{active=null;render();};
  canvas.ondblclick=()=>{
    const object=board.objects[selected];
    if (tool==='select' && object && ['text','comment'].includes(object.kind)) editText(object.kind,object.points[0],selected);
  };

  function zoom(direction) {
    const center=[view.x+pixels.width/(2*view.zoom),view.y+pixels.height/(2*view.zoom)];
    view.zoom=clamp(view.zoom*(direction>0?1.2:1/1.2),Math.max(pixels.width/worldWidth,pixels.height/worldHeight,.3),3);
    view.x=center[0]-pixels.width/(2*view.zoom);view.y=center[1]-pixels.height/(2*view.zoom);
    updateView();
  }

  function centerMap(x,y) {
    view.x=x-pixels.width/(2*view.zoom);view.y=y-pixels.height/(2*view.zoom);updateView();
  }
  map.onclick=event=>{
    const box=map.getBoundingClientRect();
    centerMap((event.clientX-box.left)/box.width*worldWidth,(event.clientY-box.top)/box.height*worldHeight);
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
    } else if (event.key==='Escape') {selected=-1;render();}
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
  for (const button of buttons) button.onclick=()=>selectTool(button.dataset.draw);
  for (const button of root.querySelectorAll('[data-ink]')) button.onclick=()=>palette(button.dataset.ink);
  for (const button of root.querySelectorAll('[data-zoom]')) button.onclick=()=>zoom(Number(button.dataset.zoom));
  q('[data-reset-view]').onclick=()=>{Object.assign(view,{x:0,y:0,zoom:1});updateView();};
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

  const panes=['settings','emoji','audio'].map(id=>q('#vact-board-'+id));
  const paneButtons=['settings','emoji','mic'].map(name=>q(`[data-board-action="${name}"]`));
  function showPane(index=-1) {

    panes.forEach((panel,i)=>{panel.hidden=i!==index;paneButtons[i].setAttribute('aria-expanded',String(i===index));});
  }
  root.addEventListener('vact:open-panel', event => {
    if (event.detail !== 'board') showPane();
    if (event.detail !== 'editor') {editor.hidden=true;pendingText=null;}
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
  q('[data-board-action=share]').onclick=async()=>{
    const file=new File([JSON.stringify(board)],'bang-vact.json',{type:'application/json'});
    try {
      if (navigator.canShare?.({files:[file]})) await navigator.share({files:[file],title:'Bảng V-ACT'});
      else download(file,file.name);
    } catch (error) {if(error.name!=='AbortError')download(file,file.name);}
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
  bindRecording(root,signal);
  paintTemplates();
  for (const button of root.querySelectorAll('[data-background]')) button.setAttribute('aria-pressed',String(button.dataset.background===board.background));
  selectTool('pen');
}

function bindRecording(root,signal) {
  const button=root.querySelector('[data-record]'), audio=root.querySelector('audio');
  const status=root.querySelector('[data-audio-status]'), save=root.querySelector('[data-download-audio]');
  let recorder, stream, url, timer;
  const stop=()=>{
    if(recorder?.state==='recording'){button.disabled=true;recorder.stop();}
  };
  signal.addEventListener('abort',()=>{stop();clearTimeout(timer);stream?.getTracks().forEach(track=>track.stop());if(url)URL.revokeObjectURL(url);},{once:true});
  button.onclick=async()=>{
    if (recorder?.state==='recording') {stop();return;}
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder!=='function') {
      status.textContent='Trình duyệt này chưa hỗ trợ ghi âm.';return;
    }
    button.disabled=true;
    try {
      stream=await navigator.mediaDevices.getUserMedia({audio:true});
      if(signal.aborted){stream.getTracks().forEach(track=>track.stop());return;}
      recorder=new MediaRecorder(stream);
      const chunks=[];
      recorder.ondataavailable=event=>{if(event.data.size)chunks.push(event.data);};
      recorder.onstop=()=>{
        clearTimeout(timer);
        stream.getTracks().forEach(track=>track.stop());
        if(signal.aborted)return;
        if(url)URL.revokeObjectURL(url);
        url=URL.createObjectURL(new Blob(chunks,{type:recorder.mimeType}));
        audio.src=save.href=url;audio.hidden=save.hidden=false;
        save.download='nhap-vact.'+(recorder.mimeType.includes('mp4')?'m4a':recorder.mimeType.includes('ogg')?'ogg':'webm');
        button.disabled=false;button.textContent='Ghi lại';status.textContent='Ghi âm đã sẵn sàng để nghe hoặc tải xuống.';
      };
      recorder.start();
      timer=setTimeout(stop,120000);
      button.textContent='Dừng ghi';status.textContent='Đang ghi âm, tối đa 2 phút.';
    } catch {stream?.getTracks().forEach(track=>track.stop());status.textContent='Chưa bật được mic. Kiểm tra quyền mic của trình duyệt.';}
    finally {button.disabled=false;}
  };
}
