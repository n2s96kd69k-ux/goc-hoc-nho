import assert from 'node:assert/strict';
import test from 'node:test';
import {readPdfLayout} from '../js/research/pdf-drafts.js';

function item(text,x,y,width,height=11) {
  return {text,x,y,width,height,horizontal:true,bounds:{left:x,right:x+width,top:y-height,bottom:y+2}};
}

function read(pages,start=1) {
  const doc = {layout:async number=>({width:600,height:800,items:pages[number-1]})};
  return readPdfLayout(doc,start,pages.length,new AbortController().signal);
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
