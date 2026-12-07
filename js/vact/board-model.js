export const pixelsPerCm = 96 / 2.54;
export const boardSize = {width:1800,height:1200};
export const backgrounds = {plain:'Trơn',dots:'Chấm',grid:'Ô vuông',lined:'Kẻ ngang',music:'Khuông nhạc',axes:'Tọa độ'};
export const boardKey = 'goc-hoc-nho.vact-board.v1';
const kinds = new Set(['pen','marker','line','arrow','rect','ellipse','ruler','text','comment']);
const limit = 2500000;
export const emptyBoard = () => ({background:'lined',objects:[]});

export function readBoard(text) {
  if (text.length > limit) throw new Error('Tệp bảng quá lớn.');
  const value = JSON.parse(text);
  if (!value || !Object.hasOwn(backgrounds,value.background) || !Array.isArray(value.objects) || value.objects.length > 1500) throw new Error('Tệp bảng không hợp lệ.');
  const objects = value.objects.map(item => {
    if (!item || !kinds.has(item.kind) || !/^#[a-f\d]{6}$/i.test(item.color) ||
        !Number.isFinite(item.size) || item.size < 1 || item.size > 60 ||
        !Array.isArray(item.points) || !item.points.length || item.points.length > 1500 ||
        !item.points.every(point => Array.isArray(point) && point.length === 2 && point.every(n=>Number.isFinite(n) && Math.abs(n)<10000))) {
      throw new Error('Tệp chứa nét vẽ không hợp lệ.');
    }
    if (['text','comment'].includes(item.kind) && (typeof item.text !== 'string' || item.text.length > 280)) throw new Error('Nội dung chữ không hợp lệ.');
    return {kind:item.kind,color:item.color,size:item.size,points:item.points,text:item.text};
  });
  return {background:value.background,objects};
}

export function saveBoard(board) {
  const text = JSON.stringify(board);
  if (text.length > limit || board.objects.length > 1500) throw new Error('Bảng đã vượt dung lượng lưu.');
  localStorage.setItem(boardKey,text);
}

export function objectBounds(object) {
  const xs = object.points.map(([x])=>x), ys = object.points.map(([,y])=>y);
  const x = Math.min(...xs), y = Math.min(...ys);
  if (['text','comment'].includes(object.kind)) {
    const size = Math.max(16, object.size*3);
    const lines=object.text.split(/\r?\n/);
    const width=Math.max(...lines.map(line=>line.length));
    return [x,y-size,Math.min(360,Math.max(24,width*size*.62)),size+6+(lines.length-1)*size*1.25];
  }
  return [x,y,Math.max(...xs)-x,Math.max(...ys)-y];
}

export function hitTest(object, point, radius) {
  const [x,y,w,h] = objectBounds(object), [px,py] = point;
  if (px<x-radius || py<y-radius || px>x+w+radius || py>y+h+radius) return false;
  if (['text','comment','rect','ellipse'].includes(object.kind)) return true;
  return object.points.some(([ax,ay], index) => {
    const [bx,by] = object.points[index+1] ?? [ax,ay];
    const dx=bx-ax,dy=by-ay;
    const t=Math.max(0,Math.min(1,((px-ax)*dx+(py-ay)*dy)/(dx*dx+dy*dy || 1)));
    return Math.hypot(px-ax-t*dx,py-ay-t*dy) <= radius+object.size/2;
  });
}

const templatePen = '#765649';
const shape = (kind,points,text) => ({kind,points,text,color:templatePen,size:kind==='text'?7:2});
export const templates = {
  kanban: ['Kanban', [
    ...['Cần làm','Đang làm','Đã xong'].flatMap((title,i)=>{
      const x=i*200;
      return [shape('rect',[[x,0],[x+182,232]]),shape('text',[[x+12,30]],title),shape('line',[[x,44],[x+182,44]])];
    }),
  ],600,250],
  mindmap: ['Sơ đồ tư duy', [
    shape('ellipse',[[185,90],[385,154]]),shape('text',[[225,128]],'Chủ đề chính'),
    ...[[18,38],[429,38],[18,220],[429,220]].flatMap(([x,y],i)=>[
      shape('line',[[i%2?365:200,i<2?102:144],[x+(i%2?0:118),y+15]]),
      shape('rect',[[x,y],[x+118,y+39]]),shape('text',[[x+15,y+26]],'Ý '+(i+1)),
    ]),
  ],565,270],
  week: ['Kế hoạch tuần', [
    shape('rect',[[0,0],[650,232]]),shape('line',[[0,44],[650,44]]),
    ...['T2','T3','T4','T5','T6','T7','CN'].flatMap((title,i)=>[
      shape('text',[[i*93+9,30]],title),...(i?[shape('line',[[i*93,0],[i*93,232]])]:[]),
    ]),
  ],650,232],
};
