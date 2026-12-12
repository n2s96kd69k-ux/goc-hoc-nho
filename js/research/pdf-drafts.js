import {sections} from '../vact/catalog.js';
import {limits} from './model.mjs';

export const scanSubjects = Object.values(sections).map(section=>section.label);
const questionHeading = /^\s*(?:Câu|Cau|Question)\s+(?:hỏi\s+)?(\d{1,4})(?:\s*[.):]|(?=\s|$))\s*/iu;
const fold = value => value.normalize('NFD').replace(/\p{M}/gu,'').replace(/[đĐ]/g,'d').toLowerCase();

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

export async function readPdfLayout(doc,start,end,signal,onPage) {
  const drafts = [], groups = [];
  const pages = new Map();
  const unreadable = [];
  let draft, passage, subject = '';
  for (let number=1; number<=end; number++) {
    signal.throwIfAborted();
    onPage(number);
    const content = await doc.text(number);
    if (number>=start && !content.trim()) unreadable.push(number);
    const page = {subject,questions:new Map()};
    pages.set(number,page);
    for (const line of content.split(/\r?\n/)) {
      if (/^\s*(?:[-–—]+\s*)?(?:het|dap an)(?:\s*[-–—]+)?\s*$/u.test(fold(line))) {
        draft = null;
        passage = null;
        continue;
      }
      const heading = sectionHeading(line);
      if (heading) {
        if (subject !== heading) {
          draft = null;
          passage = null;
        }
        subject = heading;
        if (!page.questions.size) page.subject = heading;
        continue;
      }
      const range = /^\s*(?:dua vao|su dung|doc)\b.*\bcau\s*(?:tu\s+)?(\d{1,4})\s*(?:den|toi|[–—-])\s*(?:cau\s*)?(\d{1,4})\b/u.exec(fold(line));
      if (range && Number(range[1])<=Number(range[2])) {
        draft = null;
        passage = {from:Number(range[1]),to:Number(range[2]),source_page:number,lines:[]};
        groups.push(passage);
        continue;
      }
      const marker = questionHeading.exec(line);
      if (marker) {
        passage = null;
        page.questions.set(String(Number(marker[1])),subject);
        draft = null;
        if (number<start || drafts.length>limits.questions) continue;
        const previous = pages.get(number-1);
        const firstPage = page.questions.size === 1 && subject && previous?.subject === subject && !previous.questions.size
          ? number-1 : number;
        draft = {source_page:number,firstPage,lastPage:number,question_number:marker[1],subject,lines:[line.slice(marker[0].length)]};
        drafts.push(draft);
      } else if (passage) passage.lines.push(line);
      else if (draft) {
        draft.lastPage = number;
        draft.lines.push(line);
      }
    }
    if (!content.trim() && draft) draft.lastPage = number;
  }
  const questions = drafts.map(({lines,...row})=>{
    const text = lines.join('\n').trim();
    return {...row,...splitOptions(text),correct_answer:'',
      review_note:'Bản chữ trích từ PDF. Dùng ảnh đề gốc để đối chiếu ký hiệu, bố cục và hình.'};
  }).filter(row=>row.question_text);
  return {questions,unreadable,pages,groups:groups.map(({lines,...group})=>({...group,text:lines.join('\n').trim()}))
    .filter(group=>group.text)};
}
