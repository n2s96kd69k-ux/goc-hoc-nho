import {sections} from '../vact/catalog.js';
import {limits} from './model.mjs';

export const scanSubjects = Object.values(sections).map(section=>section.label);
const questionHeading = /^\s*(?:Câu|Cau|Question)\s+(?:hỏi\s+)?(\d{1,4})(?:\s*[.):]|(?=\s|$))\s*/iu;
const questionLabel = /^(?:Câu|Cau|Question)$/iu;
const answerHeading = /^\s*(?:[-–—]+\s*)?(?:(?:bang|goi y)\s+)?dap an(?:\s+(?:chinh thuc|tham khao|trac nghiem))?(?:\s*[-–—]+)?\s*[:.]?\s*$/u;
const endHeading = /^\s*(?:[-–—]+\s*)?het(?:\s*[-–—]+)?\s*$/u;
const isEndHeading = text => endHeading.test(text) || answerHeading.test(text);
const passageHeading = /^\s*(?:dua vao|su dung|doc|thong tin|du kien|ngu lieu)\b.*\bcau\s*(?:tu\s+)?(\d{1,4})\s*(?:den|toi|[–—-])\s*(?:cau\s*)?(\d{1,4})\b/u;
const possibleHeading = /^\s*(?:(?:cau|question)\s+(?:hoi\s+)?[\dIlO]{1,4}\s*[.):]|\d{1,4}[.):]\s+\D)/iu;
const fold = value => value.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d').toLowerCase();
const unit = value=>Math.min(1,Math.max(0,value));

function sectionHeading(line) {
  const heading = fold(line.trim()).replace(/^(?:phan|muc)\s+(?:\d+(?:\.\d+)*|[ivx]+)[\s.():–—-]+/u,'')
    .replace(/^\d+(?:\.\d+)*[\s.():–—-]+/u,'');
  const match = /^(tieng viet|tieng anh|toan(?: hoc)?|tu duy khoa hoc)(?:\s*[:.–—-]?\s*(?:\(\s*\d+\s*cau(?: hoi)?\s*\)|\d+\s*cau(?: hoi)?))?[\s.:]*$/u.exec(heading);
  if (match) return scanSubjects.find(label=>fold(label)===match[1]) || sections.math.label;
  return '';
}

function splitOptions(text) {
  const markers = [...text.matchAll(/(?:^|\s)([A-D])[.)][ \t]+/gm)];
  if (markers.length !== 4 || markers.map(match=>match[1]).join('') !== 'ABCD' || !text.slice(0,markers[0].index).trim()) {
    return {question_text:text,options:{}};
  }
  const options = Object.fromEntries(markers.map((match,i)=>[match[1],
    text.slice(match.index+match[0].length,markers[i+1]?.index).trim()]));
  if (Object.values(options).some(value=>!value)) return {question_text:text,options:{}};
  const trailingLines = options.D.split('\n');
  const caption = trailingLines.findIndex((line,i)=>i>0 &&
    /^\s*(?:hinh|bang|bieu do|do thi)\s+(?:\d+|minh hoa|sau|ben)\b/u.test(fold(line)));
  const shared_context = caption>0 ? trailingLines.slice(caption).join('\n').trim() : '';
  if (caption>0) options.D = trailingLines.slice(0,caption).join('\n').trim();
  return {question_text:text.slice(0,markers[0].index).trim(),options,question_type:'choice',shared_context};
}

function joinLine(items) {
  let text = '', right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const item of items) {
    if (item.bounds.left-right > Math.max(0.5,item.height*0.13) && text && !/\s$/u.test(text) && !/^\s/u.test(item.text)) text += ' ';
    text += item.text;
    right = Math.max(right,item.bounds.right);
    top = Math.min(top,item.bounds.top);
    bottom = Math.max(bottom,item.bounds.bottom);
  }
  return {text:text.trim(),left:items[0].bounds.left,right,top,bottom};
}

function layoutLines({width,height,items}) {
  const horizontal = items.filter(item=>item.horizontal && item.text.trim());
  const sizes = horizontal.map(item=>item.height).sort((a,b)=>a-b);
  const lineHeight = sizes[Math.floor(sizes.length/2)] || 10;
  const bands = [];
  for (const item of horizontal.sort((a,b)=>a.y-b.y || a.bounds.left-b.bounds.left)) {
    const last = bands.at(-1);
    if (last && item.y-last.y <= Math.max(1,lineHeight*0.36)) last.items.push(item);
    else bands.push({y:item.y,items:[item]});
  }

  const separated = bands.map(band=>{
    const runs = [];
    let right = -Infinity;
    for (const item of band.items.sort((a,b)=>a.bounds.left-b.bounds.left)) {
      const gap = item.bounds.left-right;
      const rightHeading = item.bounds.left>width*0.39 && (questionLabel.test(item.text.trim()) || questionHeading.test(item.text));
      if (gap>Math.max(width*0.028,lineHeight*1.65) || (rightHeading && gap>lineHeight*0.6)) runs.push([]);
      runs.at(-1).push(item);
      right = Math.max(right,item.bounds.right);
    }
    return runs.map(run=>({...joinLine(run),items:run}));
  });

  const anchors = separated.flat().filter(line=>questionHeading.test(line.text)).map(line=>line.left/width);
  const rightAnchor = Math.min(...anchors.filter(x=>x>0.39 && x<0.81));
  // A large gap between question headings distinguishes columns from indented options or formulas.
  let gutter = 0;
  if (Number.isFinite(rightAnchor) && anchors.some(x=>x<0.36 && rightAnchor-x>0.21)) {
    const start = rightAnchor*width;
    const neighbors = separated.filter(row=>row.some(line=>line.left>=start-width*0.005));
    const leftEdge = Math.max(start-width*0.04,...neighbors.flat()
      .filter(line=>line.left<width*0.36 && line.right<=start).map(line=>line.right));
    gutter = (leftEdge+start)/2;
  }
  const lines = [];
  const append = (rows,x,right,top,bottom)=>{
    const column = {x,w:right-x,top,bottom};
    for (const line of rows) {
      const text = fold(line.text);
      if (line.bottom>height*0.91 && /^(?:(?:trang|page)\s+)?\d+(?:\s*(?:\/|of|tren)\s*\d+)?\s*$/u.test(text)) continue;
      lines.push({text:line.text,left:unit(line.left/width),top:unit(line.top/height),bottom:unit(line.bottom/height),column});
    }
  };
  if (!gutter) {
    append(bands.map(band=>joinLine(band.items)),0,1,0,1);
    return {lines,gutter:0};
  }

  let left = [], right = [], top = 0;
  const flush = bottom=>{
    append(left,0,gutter/width,top,bottom);
    append(right,gutter/width,1,top,bottom);
    left = [];
    right = [];
  };
  for (const row of separated) {
    const centeredHeading = row.length===1 && row[0].left>width*0.30 && row[0].right<width*0.72 &&
      (sectionHeading(row[0].text) || isEndHeading(fold(row[0].text)));
    const spanning = centeredHeading || row.some(line=>line.left<gutter-width*0.02 && line.right>gutter+width*0.02);
    if (spanning) {
      const line = joinLine(row.flatMap(run=>run.items));
      const bottom = unit((line.top-2)/height);
      flush(bottom);
      top = unit((line.bottom+2)/height);
      append([line],0,1,bottom,top);
    } else {
      const leftItems = row.filter(line=>line.left<gutter).flatMap(line=>line.items);
      const rightItems = row.filter(line=>line.left>=gutter).flatMap(line=>line.items);
      if (leftItems.length) left.push(joinLine(leftItems));
      if (rightItems.length) right.push(joinLine(rightItems));
    }
  }
  flush(1);
  return {lines,gutter:gutter/width};
}

export async function readPdfLayout(doc,start,end,signal,onPage=()=>{},{scan=false}={}) {
  const drafts = [], groups = [];
  const pages = new Map();
  const unreadable = [];
  let draft, passage, contextGroup, subject = '';
  for (let number=1; number<=end; number++) {
    signal.throwIfAborted();
    onPage(number);
    let lines, gutter = 0;
    try {
      if (doc.layout) ({lines,gutter} = layoutLines(await doc.layout(number)));
      else lines = (await doc.text(number)).split(/\r?\n/).map(text=>({text}));
    } catch (error) {
      if (!scan) throw error;
      signal.throwIfAborted();
      lines = [];
    }
    signal.throwIfAborted();
    const hasText = lines.some(line=>line.text.trim());
    if (number>=start && !hasText) unreadable.push(number);
    const page = {subject,questions:new Map(),...(scan && {anchors:[],gutter,possibleMissing:false,keyPage:false})};
    pages.set(number,page);
    let region, answerStart = false, answerPairs = 0, answerNumbers = false, answerLetters = false;
    const finishRegion = (bottom=1)=>{
      if (!region) return;
      const {row,column,y} = region;
      const h = Math.min(bottom,column.bottom)-y;
      if (h>0) {
        (row.source_bbox ||= []).push({page:number,x:column.x,y,w:column.w,h});
        if (scan) (row.regionText ||= []).push({text:region.lines.join('\n').trim(),bottom:region.bottom});
      }
      region = null;
    };
    const markRegion = (row,line,heading=false,text=line.text)=>{
      if (line.column && !region) {
        const y = heading ? Math.max(line.column.top,line.top-0.004) : line.column.top;
        region = {row,column:line.column,y,lines:[],bottom:y};
      }
      if (scan && region) {
        region.lines.push(text);
        region.bottom = Math.max(region.bottom,line.bottom);
      }
    };
    for (const position of lines) {
      const line = position.text;
      if (region && region.column!==position.column) finishRegion();
      const boundary = position.top-0.004;
      const normalized = fold(line);
      if (isEndHeading(normalized)) {
        finishRegion(boundary);
        draft = null;
        passage = null;
        contextGroup = null;
        answerStart ||= scan && answerHeading.test(normalized);
        continue;
      }
      const heading = sectionHeading(line);
      if (heading) {
        if (subject !== heading) {
          finishRegion(boundary);
          draft = null;
          passage = null;
          contextGroup = null;
        }
        subject = heading;
        if (!page.questions.size) page.subject = heading;
        continue;
      }
      const range = passageHeading.exec(normalized);
      if (range && Number(range[1])<=Number(range[2])) {
        finishRegion(boundary);
        draft = null;
        passage = {from:Number(range[1]),to:Number(range[2]),source_page:number,lines:[]};
        contextGroup = passage;
        markRegion(passage,position,true);
        groups.push(passage);
        continue;
      }
      const marker = questionHeading.exec(line);
      if (marker) {
        finishRegion(boundary);
        passage = null;
        const numberLabel = String(Number(marker[1]));
        page.questions.set(numberLabel,subject);
        if (scan) page.anchors.push({label:numberLabel,subject});
        draft = null;
        if (contextGroup && (Number(numberLabel)<contextGroup.from || Number(numberLabel)>contextGroup.to)) contextGroup = null;
        if (number<start || (!scan && drafts.length>=limits.questions)) continue;
        const previous = pages.get(number-1);
        const firstPage = page.questions.size === 1 && subject && previous?.subject === subject && !previous.questions.size
          ? number-1 : number;
        const stem = line.slice(marker[0].length);
        draft = {source_page:number,firstPage,lastPage:number,question_number:marker[1],subject,lines:[stem]};
        if (scan && contextGroup) draft.contextGroup = contextGroup;
        markRegion(draft,position,true,stem);
        drafts.push(draft);
        continue;
      }
      if (scan && answerStart) {
        answerPairs += (line.match(/\b\d{1,4}\s*[.):–—-]?\s*[A-D]\b/gu) || []).length;
        answerNumbers ||= /^\s*\d{1,4}(?:\s+\d{1,4}){2,}\s*$/u.test(line);
        answerLetters ||= /^\s*[A-D](?:\s+[A-D]){2,}\s*$/u.test(line);
      }
      if (scan && !answerStart && position.column && position.left-position.column.x<0.16 && possibleHeading.test(normalized)) {
        page.possibleMissing = true;
      }
      if (passage) {
        markRegion(passage,position);
        passage.lines.push(line);
      } else if (draft) {
        markRegion(draft,position);
        draft.lastPage = number;
        draft.lines.push(line);
      }
    }
    finishRegion();
    if (scan) page.keyPage = !page.anchors.length && (answerPairs >= 2 || (answerNumbers && answerLetters));
    if (!hasText && draft) draft.lastPage = number;
  }
  const questions = drafts.map(({lines,...row})=>{
    const text = lines.join('\n').trim();
    return {...row,...splitOptions(text),correct_answer:'',
      review_note:'Bản chữ trích từ PDF. Dùng ảnh đề gốc để đối chiếu ký hiệu, bố cục và hình.'};
  }).filter(row=>row.question_text || row.source_bbox?.length);
  return {questions,unreadable,pages,groups:groups.map(({lines,...group})=>({...group,text:lines.join('\n').trim()}))
    .filter(group=>group.text || group.source_bbox?.length)};
}
