import assert from 'node:assert/strict';
import test from 'node:test';
import {readPdfLayout} from '../js/research/pdf-drafts.js';
import {planScanPdfPages,scanPageRegions} from '../js/research/scan-pdf-layout.mjs';

function item(text,x,y,width,height=11) {
  return {text,x,y,width,height,horizontal:true,bounds:{left:x,right:x+width,top:y-height,bottom:y+2}};
}

function read(pages,start=1,scan=false) {
  const doc = {layout:async number=>({width:600,height:800,items:pages[number-1]})};
  return readPdfLayout(doc,start,pages.length,new AbortController().signal,undefined,{scan});
}

test('orders each question column and groups visual regions by the original question boundaries',async()=>{
  const result = await read([[
    item('Câu 3. Hình bên phải',320,140,152),item('Câu 4. Hỏi gì?',320,320,110),
    item('Toán học',272,75,56),item('Câu',35,140,21),item('1.',60,140,7),
    item('Đọc hình bên trái.',72,140,114),item('A. Một',40,183,44),item('B. Hai',147,183,40),
    item('C. Ba',40,205,39),item('D. Bốn',146,205,42),item('Câu 2.',35,350,40),
    item('Trang 1/1',266,782,62),
  ]]);
  assert.deepEqual(result.questions.map(row=>row.question_number),['1','2','3','4']);
  assert.equal(result.questions[0].subject,'Toán học');
  assert.equal(result.questions[0].question_text,'Đọc hình bên trái.');
  assert.deepEqual(result.questions[0].options,{A:'Một',B:'Hai',C:'Ba',D:'Bốn'});
  assert.equal(result.questions[1].question_text,'');
  assert.equal(result.questions[3].question_text,'Hỏi gì?');
  const [left,right] = [result.questions[0],result.questions[2]].map(row=>row.source_bbox[0]);
  assert.equal(left.page,1);
  assert.equal(left.x,0);
  assert.equal(left.w,right.x);
  assert.equal(right.x+right.w,1);
  assert.equal(left.y,result.questions[2].source_bbox[0].y);
  assert.ok(left.y+left.h>0.37 && left.y+left.h<0.43);
});

test('single-column option gaps retain a full-width region and a continuation on the next page',async()=>{
  const result = await read([
    [item('Câu 8. Cho đồ thị.',35,130,110),item('A. Một',40,180,44),item('B. Hai',320,180,40)],
    [item('C. Ba',40,110,39),item('D. Bốn',320,110,42),item('Câu 9. Tính giá trị.',30,240,105)],
    [],
  ]);
  const [first,second] = result.questions;
  assert.deepEqual(result.unreadable,[3]);
  assert.equal(first.lastPage,2);
  assert.equal(second.lastPage,3);
  assert.deepEqual(first.source_bbox.map(({page,x,w})=>({page,x,w})),[{page:1,x:0,w:1},{page:2,x:0,w:1}]);
  assert.equal(first.source_bbox[1].y,0);
  assert.equal(first.source_bbox[1].h,second.source_bbox[0].y);
  assert.deepEqual(first.options,{A:'Một',B:'Hai',C:'Ba',D:'Bốn'});
});

test('bounds shared data separately from questions even when its visible body has no text layer',async()=>{
  const result = await read([
    [item('TOÁN HỌC',245,155,72)],
    [item('Dựa vào bảng để trả lời các câu từ 7 đến 8',30,140,235),
      item('Câu 7. Tính giá trị.',30,400,100),item('Câu 8. So sánh.',30,510,89)],
  ],2);
  assert.equal(result.questions[0].subject,'Toán học');
  assert.equal(result.questions[0].firstPage,1);
  const [group] = result.groups;
  assert.deepEqual([group.from,group.to,group.text],[7,8,'']);
  assert.equal(group.source_bbox[0].page,2);
  assert.equal(group.source_bbox[0].y+group.source_bbox[0].h,result.questions[0].source_bbox[0].y);
});

test('uses the linked shared region and stages only the bounded fragment of a continued question',async()=>{
  const result = await read([
    [item('Dựa vào bảng để trả lời các câu từ 7 đến 8',30,140,235)],
    [item('Câu 7. Cho đồ thị.',35,130,110),item('A. Một',40,740,44),item('B. Hai',320,740,40)],
    [item('C. Ba',40,110,39),item('D. Bốn',320,110,42),
      item('Câu 8. Tính giá trị.',30,240,105),item('Câu 9. So sánh.',30,400,89)],
  ],2,true);
  const plans = planScanPdfPages(result,2,3);
  assert.equal(plans.get(2).preferTargets,true);
  const [continued] = plans.get(2).targets;
  const [shared,fragment] = continued.context;
  assert.deepEqual([shared.kind,shared.page],['shared',1]);
  assert.deepEqual([fragment.kind,fragment.page],['continuation',3]);
  assert.equal(fragment.y+fragment.h,plans.get(3).targets[0].y);
  assert.ok(fragment.h<0.35);
  assert.deepEqual(plans.get(3).targets.map(target=>target.context.map(box=>[box.kind,box.page])),[[['shared',1]],[]]);
});

test('keeps a complete question self-contained and recognizes an explicit key page',async()=>{
  const result = await read([
    [item('Câu 1. Chọn kết quả. A. Một B. Hai C. Ba D. Bốn',30,140,290)],
    [item('ĐÁP ÁN CHÍNH THỨC',270,75,130),item('1. A  2. D  3. C',30,160,100)],
  ],1,true);
  const plans = planScanPdfPages(result,1,2);
  assert.equal(plans.get(1).preferTargets,true);
  assert.deepEqual(plans.get(1).targets[0].context,[]);
  assert.equal(plans.get(2).keyPage,true);
});

test('plans every reliable question after the twelfth and marks gaps for region extraction',async()=>{
  const anchors = Array.from({length:20},(_,index)=>item(`Câu ${index+1}. Tính giá trị.`,35,55+index*33,140));
  const complete = planScanPdfPages(await read([anchors],1,true),1,1).get(1);
  assert.equal(complete.preferTargets,true);
  assert.equal(complete.targets.length,20);
  assert.equal(complete.targets.at(-1).question_number,'20');

  const gap = planScanPdfPages(await read([anchors.filter((_,index)=>index!==12)],1,true),1,1).get(1);
  assert.equal(gap.preferTargets,false);
  assert.equal(gap.targets.at(-1).question_number,'20');
});

test('keeps later page targets when one page text layer cannot be opened',async()=>{
  const doc = {layout:async number=>{
    if (number===1) throw Error('broken PDF text stream');
    return {width:600,height:800,items:[item('Câu 2. Tính giá trị.',30,120,105)]};
  }};
  const layout = await readPdfLayout(doc,1,2,new AbortController().signal,undefined,{scan:true});
  const plans = planScanPdfPages(layout,1,2);
  assert.deepEqual(layout.unreadable,[1]);
  assert.equal(plans.get(1).preferTargets,false);
  assert.equal(plans.get(2).preferTargets,true);
});

test('uses overlapping two-dimensional crops for a two-column scan without a text layer',()=>{
  const width = 200, height = 280;
  const data = new Uint8ClampedArray(width*height*4).fill(255);
  for (let y=26;y<254;y+=11) {
    for (let row=y;row<y+3;row++) {
      for (const [start,end] of [[13,83],[113,184]]) {
        for (let x=start;x<end;x++) {
          data.fill(0,(row*width+x)*4,(row*width+x)*4+3);
        }
      }
    }
  }
  const {regions,preferTargets} = scanPageRegions(0,{width,height,data},true);
  const [topLeft,bottomLeft,topRight,bottomRight,...broad] = regions;
  assert.equal(preferTargets,false);
  assert.equal(topLeft.x,0);
  assert.equal(topRight.x+topRight.w,1);
  assert.equal(bottomLeft.y+bottomLeft.h,1);
  assert.equal(bottomRight.y+bottomRight.h,1);
  assert.ok(topLeft.w<0.7 && topLeft.w>topRight.x && topLeft.h>bottomLeft.y);
  assert.ok(broad.every(box=>box.x===0 && box.w===1));
});

test('rejects narrow text targets when raster content crosses the proposed gutter',()=>{
  const width = 200, height = 280;
  const data = new Uint8ClampedArray(width*height*4).fill(255);
  const raster = {width,height,data};
  for (let y=26;y<254;y+=11) {
    for (let row=y;row<y+3;row++) {
      for (let x=13;x<184;x++) {
        if (x>=83 && x<113) continue;
        data.fill(0,(row*width+x)*4,(row*width+x)*4+3);
      }
    }
  }
  assert.equal(scanPageRegions(0.49,raster,true).preferTargets,true);
  for (let y=130;y<140;y++) {
    for (let x=50;x<170;x++) data.fill(0,(y*width+x)*4,(y*width+x)*4+3);
  }
  const plan = scanPageRegions(0.49,raster,true);
  assert.equal(plan.preferTargets,false);
  assert.deepEqual(plan.regions.slice(0,2).map(({x,w})=>[x,w]),[[0,1],[0,1]]);
  assert.equal(scanPageRegions(0.49,undefined,true).preferTargets,false);
});
