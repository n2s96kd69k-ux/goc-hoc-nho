import {hasBrokenPdfGlyph} from './pdf-content.mjs';

const mathStyles = new URL('../vendor/katex/katex.min.css?v=0.16.47', import.meta.url).href;
const rasterImages = new Set(['image/png','image/jpeg','image/webp']);
const formulaDelimiter = /(?<!\\)\\[()[\]]|\$\$/u;
export const optionLetters = ['A','B','C','D'];

let katex;
function mathLibrary() {
  katex ||= import('../vendor/katex/katex.mjs?v=0.16.47').then(module=>module.default);
  return katex;
}

function mathOptions(displayMode) {
  return {
    displayMode, throwOnError:true, strict:'error', maxExpand:200, maxSize:12,
    trust:() => { throw Error('Lệnh LaTeX này cần quyền truy cập ngoài công thức.'); },
  };
}

function mathStyle(document) {
  if (!document.getElementById('research-katex')) {
    document.head.append(Object.assign(document.createElement('link'),{
      id:'research-katex', rel:'stylesheet', href:mathStyles,
    }));
  }
}

function checkGlyphs(value) {
  if (hasBrokenPdfGlyph(value)) throw Error('Còn ký hiệu lỗi trong bản chép. Đối chiếu ảnh và sửa ký hiệu trước khi duyệt.');
}

function plainTextParts(value) {
  if (formulaDelimiter.test(value)) throw Error('Cặp dấu mở và đóng của công thức LaTeX chưa khớp.');
  if (/\\[a-zA-Z]+/u.test(value)) throw Error('Đặt lệnh LaTeX trong khối toán hoặc trong cặp dấu công thức.');
  return {text:value};
}

function mixedParts(value) {
  checkGlyphs(value);
  const parts = [];
  const formulas = /(?<!\\)\\\(([^]*?)\\\)|(?<!\\)\\\[([^]*?)\\\]|\$\$([^]*?)\$\$/gu;
  let offset = 0;
  for (const match of value.matchAll(formulas)) {
    if (offset < match.index) parts.push(plainTextParts(value.slice(offset,match.index)));
    parts.push({latex:match[1] ?? match[2] ?? match[3], display:match[1] === undefined});
    offset = match.index + match[0].length;
  }
  if (offset < value.length) parts.push(plainTextParts(value.slice(offset)));
  return parts;
}

function rawFormula(value) {
  const latex = value.trim();
  checkGlyphs(latex);
  const wrapped = /^(?:\\\(([^]*?)\\\)|\\\[([^]*?)\\\]|\$\$([^]*?)\$\$)$/u.exec(latex);
  const content = (wrapped ? wrapped[1] ?? wrapped[2] ?? wrapped[3] : latex).trim();
  if (!content) throw Error('Công thức LaTeX còn trống.');
  if (formulaDelimiter.test(content)) throw Error('Cặp dấu mở và đóng của công thức LaTeX chưa khớp.');
  return content;
}

function tableRows(block) {
  return block.rows.map(row=>Array.isArray(row) ? row : row.cells);
}

function textBlock(text) { return text ? [{type:'text',text}] : []; }
function latexBlock(latex) { return latex ? [{type:'math',latex,display:true}] : []; }
function legacyTable(value) {
  if (!value?.includes('\t')) return textBlock(value);
  return [{type:'table',rows:value.split(/\r?\n/u).filter(Boolean).map(row=>row.split('\t'))}];
}

function contentBlocks(row, group = false) {
  return row?.extraction_version === 3 || row?.content_blocks?.length ? row.content_blocks || [] : [
    ...textBlock(group ? row?.shared_context : row?.question_text),
    ...latexBlock(row?.question_latex),
    ...legacyTable(row?.table_text),
  ];
}

function questionSections(row) {
  return [
    ['',textBlock(row.shared_context)],
    ['',contentBlocks(row)],
    ...optionLetters.map(letter=>[letter,row.option_blocks?.[letter] ?? textBlock(row.options?.[letter])]),
  ];
}

function mathParts(block) {
  switch (block.type) {
    case 'text': return mixedParts(block.text);
    case 'table': return tableRows(block).flatMap(row=>row.flatMap(mixedParts));
    case 'math': return [{latex:block.latex,display:Boolean(block.display)}];
    default: return [];
  }
}

async function formulaMarkup(sections) {
  const markup = new Map();
  for (const [label,blocks] of sections) {
    try {
      for (const block of blocks) {
        for (const {latex,display} of mathParts(block)) {
          if (latex === undefined) continue;
          const key = (display ? 'd' : 'i') + latex;
          if (!markup.has(key)) {
            const renderer = await mathLibrary();
            markup.set(key,renderer.renderToString(rawFormula(latex),mathOptions(display)));
          }
        }
      }
    } catch (error) {
      throw Error((label ? label + ' · ' : '') + error.message);
    }
  }
  return markup;
}

export async function validateQuestionMath(row, shared) {
  await formulaMarkup([
    ...(shared ? [['Dữ kiện chung',contentBlocks(shared,true)]] : []),
    ...questionSections(row).map(([letter,blocks])=>[letter ? 'Phương án ' + letter : 'Nội dung câu hỏi',blocks]),
    ['Đáp án',textBlock(row.correct_answer)],
    ['Lời giải tham khảo',textBlock(row.reference_solution)],
  ]);
}

const renderVersions = new WeakMap();
function nextRender(target) {
  const version = {};
  renderVersions.set(target,version);
  return ()=>renderVersions.get(target) === version;
}

function element(document, tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export async function renderMath(target, latex, displayMode = true) {
  if (!target) return false;
  const current = nextRender(target);
  target.replaceChildren();
  if (!latex?.trim()) return true;
  try {
    const renderer = await mathLibrary();
    const markup = renderer.renderToString(rawFormula(latex),mathOptions(displayMode));
    if (!current()) return false;
    mathStyle(target.ownerDocument);
    target.innerHTML = markup;
    return true;
  } catch {
    if (current()) target.textContent = 'Công thức cần kiểm tra.';
    return false;
  }
}

function appendParts(node, parts, markup) {
  const document = node.ownerDocument;
  for (const part of parts) {
    if (part.text !== undefined) {
      node.append(document.createTextNode(part.text));
      continue;
    }
    const math = element(document,'span',part.display ? 'question-display-math' : 'question-inline-math');
    math.innerHTML = markup.get((part.display ? 'd' : 'i') + part.latex);
    node.append(math);
  }
}

export async function renderMixedMath(target) {
  if (!target) return false;
  const value = target.textContent;
  if (!hasBrokenPdfGlyph(value) && !formulaDelimiter.test(value) && !/\\[a-zA-Z]+/u.test(value)) return true;
  return renderBlockContent(target,textBlock(value),{error:'Nội dung cần kiểm tra.'});
}

async function appendImage(parent, id, loadAsset, current, fallback = false) {
  if (!loadAsset) return false;
  let url;
  try {
    const asset = await loadAsset(id);
    if (!current() || !rasterImages.has(asset?.mime) || !asset.base64) return false;
    const bytes = Uint8Array.from(atob(asset.base64),char=>char.charCodeAt(0));
    const image = element(parent.ownerDocument,'img','research-source-page question-image');
    image.alt = asset.name || (fallback ? 'Ảnh vùng đề gốc' : 'Hình trong đề');
    url = URL.createObjectURL(new Blob([bytes],{type:asset.mime}));
    image.src = url;
    await image.decode();
    if (!current()) return false;
    parent.append(image);
    return true;
  } catch { return false; }
  finally { if (url) URL.revokeObjectURL(url); }
}

function appendBlocks(target, blocks, markup, loadAsset, current) {
  const document = target.ownerDocument;
  const images = [];
  for (const block of blocks) {
    switch (block.type) {
      case 'text': appendParts(target,mixedParts(block.text),markup); break;
      case 'math': appendParts(target,mathParts(block),markup); break;
      case 'line_break': target.append(document.createElement('br')); break;
      case 'table': {
        const container = element(document,'div','research-table question-table');
        const table = document.createElement('table');
        const body = table.createTBody();
        for (const row of tableRows(block)) {
          const tr = body.insertRow();
          for (const cell of row) appendParts(tr.insertCell(),mixedParts(cell),markup);
        }
        container.append(table);
        target.append(container);
        break;
      }
      case 'image': {
        const image = element(document,'span','question-image-block');
        target.append(image);
        images.push(appendImage(image,block.asset_id,loadAsset,current).then(loaded=>{
          if (!loaded && current()) image.textContent = 'Chưa tải được hình trong đề.';
          return loaded;
        }));
        break;
      }
    }
  }
  return images;
}

export async function renderBlockContent(target, blocks, {loadAsset,error = 'Nội dung cần đối chiếu.'} = {}) {
  if (!target) return false;
  const current = nextRender(target);
  target.replaceChildren();
  try {
    const markup = await formulaMarkup([['',blocks]]);
    if (!current()) return false;
    if (markup.size) mathStyle(target.ownerDocument);
    return (await Promise.all(appendBlocks(target,blocks,markup,loadAsset,current))).every(Boolean);
  } catch {
    if (current()) target.textContent = error;
    return false;
  }
}

export const usesSourceImage = row=>row?.extraction_status === 'needs_review'
  || (row?.scan_review !== 'approved' && row?.verification_notes?.startsWith('Bản chữ trích từ PDF.'));

export function originalImageIds(row) {
  const ids = [row?.source_image,...(row?.source_bbox || []).map(region=>region.asset_id)].filter(Boolean);
  return [...new Set(ids.length ? ids : row?.attachments || [])];
}

export function positionedImageIds(row) {
  return [...new Set([...(row?.content_blocks || []),...optionLetters.flatMap(letter=>row?.option_blocks?.[letter] || [])]
    .filter(block=>block.type === 'image').map(block=>block.asset_id))];
}

export function renderExtractionReview(target,row) {
  if (!target || row.extraction_version !== 3) return;
  const document = target.ownerDocument;
  const verification = row.extraction_verification;
  const reconstructed = row.extraction_status === 'extracted' ? 'Đã dựng nội dung' : 'Cần đối chiếu vùng đề';
  const verified = verification?.status === 'verified' ? 'AI đã đối chiếu' : 'AI chưa xác nhận';
  const provider = {claude:'Claude',grok:'Grok',openai:'OpenAI',teamsoclo:'TeamSoclo'}[verification?.provider];
  target.append(element(document,'p','question-review-status',reconstructed + ' · ' + verified + (provider ? ' (' + provider + ')' : '')));
  if (!row.warnings?.length) return;
  const list = document.createElement('ul');
  for (const issue of row.warnings) {
    const labels = [issue.region?.page && 'Trang ' + issue.region.page,issue.message,issue.suggestion];
    const text = labels.filter(value=>value && !hasBrokenPdfGlyph(value)).join(' · ');
    if (text) list.append(element(document,'li','',text));
  }
  if (list.children.length) target.append(list);
}

async function originalImages(target,row,loadAsset,current,optionControl) {
  const document = target.ownerDocument;
  const notice = element(document,'p','question-source-note','Đối chiếu ảnh vùng đề gốc.');
  const photos = element(document,'div','question-source-images');
  target.replaceChildren(notice,photos);
  if (optionControl) {
    const options = element(document,'ul','question-options');
    for (const letter of optionLetters) {
      const item = document.createElement('li');
      item.append(optionControl(letter));
      options.append(item);
    }
    target.append(options);
  }
  const images = originalImageIds(row).map(id=>{
    const image = document.createElement('div');
    photos.append(image);
    return appendImage(image,id,loadAsset,current,true);
  });
  if (!(await Promise.all(images)).some(Boolean) && current()) {
    notice.textContent = 'Nội dung cần đối chiếu. Chưa tải được ảnh đề gốc.';
  }
}

async function renderSections(target, row, sections, {loadAsset, optionControl} = {}) {
  const current = nextRender(target);
  target.replaceChildren();
  if (usesSourceImage(row) || (!sections.some(([,blocks])=>blocks.length) && row.attachments?.length)) {
    return originalImages(target,row,loadAsset,current,optionControl);
  }
  let markup;
  try { markup = await formulaMarkup(sections); }
  catch {
    if (current()) await originalImages(target,row,loadAsset,current,optionControl);
    return;
  }
  if (!current()) return;
  const document = target.ownerDocument;
  if (markup.size) mathStyle(document);
  const images = [];
  const options = element(document,'ul','question-options');
  for (const [letter,blocks] of sections) {
    if (!blocks.length) continue;
    const body = element(document,'div','question-content-blocks');
    if (letter) {
      const item = document.createElement('li');
      const control = optionControl?.(letter) || element(document,'strong','',letter + '.');
      item.append(control,body);
      options.append(item);
    } else target.append(body);
    images.push(...appendBlocks(body,blocks,markup,loadAsset,current));
  }
  if (options.children.length) target.append(options);
  if (!(await Promise.all(images)).every(Boolean) && current() && row.source_image) {
    await originalImages(target,row,loadAsset,current,optionControl);
  }
}

export async function renderQuestionContent(target,row,{shared,loadAsset,showOptions = true,optionControl} = {}) {
  if (!target) return;
  const document = target.ownerDocument;
  const content = element(document,'div','question-body');
  const pending = [];
  target.classList.add('question-content');
  target.replaceChildren();
  if (shared) {
    const group = element(document,'section','question-shared research-shared');
    const heading = element(document,'h4','',shared.title || 'Dữ kiện chung');
    const body = document.createElement('div');
    group.append(heading,body);
    target.append(group);
    const blocks = contentBlocks(shared,true);
    const positioned = new Set(positionedImageIds(shared));
    const otherImages = (shared.attachments || []).filter(id=>!positioned.has(id) && id!==shared.source_image);
    const images = shared.content_blocks?.length ? [] : otherImages.map(asset_id=>({type:'image',asset_id}));
    pending.push(renderSections(body,shared,[['',blocks.concat(images)]],{loadAsset}));
  }
  target.append(content);
  const sections = questionSections(row).filter(([letter])=>showOptions || !letter);
  pending.push(renderSections(content,row,sections,{loadAsset,optionControl}));
  await Promise.all(pending);
}
