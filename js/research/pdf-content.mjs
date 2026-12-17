const pdfBlockTypes = ['text','math','image','table','line_break'];
const pdfChoiceLabels = ['A','B','C','D'];
const pdfAssetId = /^[a-f0-9]{64}$/u;
export const hasBrokenPdfGlyph = value => /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uFFFD\u25A0\u25A1\p{Co}]/u.test(String(value ?? ''));

function pdfContentString(value,max=6000) {
  if (typeof value!=='string' || value.length>max || hasBrokenPdfGlyph(value)) {
    throw Error('Nội dung có ký hiệu lỗi hoặc vượt giới hạn.');
  }
  return value;
}

export function normalizePdfRegion(region) {
  if (!region || !Number.isSafeInteger(region.page) || region.page<1 ||
     !['x','y','w','h'].every(key=>Number.isFinite(region[key])) || region.x<0 || region.y<0 ||
     region.w<=0 || region.h<=0 || region.x+region.w>1.000001 || region.y+region.h>1.000001) {
    throw Error('Vùng ảnh PDF không hợp lệ.');
  }
  const {page,x,y,w,h,asset_id} = region;
  if (asset_id!==undefined && !pdfAssetId.test(asset_id)) throw Error('Mã ảnh PDF không hợp lệ.');
  return {page,x,y,w,h,...(asset_id && {asset_id})};
}

export function normalizeContentBlocks(blocks) {
  if (!Array.isArray(blocks) || blocks.length>64) throw Error('Danh sách khối nội dung không hợp lệ.');
  const result = blocks.map(block=>{
    if (!block || !pdfBlockTypes.includes(block.type)) throw Error('Loại khối nội dung không hợp lệ.');
    const {type} = block;
    if (type==='text') return {type,text:pdfContentString(block.text)};
    if (type==='math') return {type,latex:pdfContentString(block.latex).trim()};
    if (type==='image') {
      if (!pdfAssetId.test(block.asset_id || '')) throw Error('Thiếu ảnh gốc của khối hình.');
      return {type,asset_id:block.asset_id};
    }
    if (type==='table') {
      if (!Array.isArray(block.rows) || !block.rows.length || block.rows.length>40) throw Error('Bảng dữ liệu không hợp lệ.');
      const rows = block.rows.map(row=>{
        const cells = Array.isArray(row) ? row : row?.cells;
        if (!Array.isArray(cells) || !cells.length || cells.length>20) throw Error('Hàng trong bảng không hợp lệ.');
        return {cells:cells.map(cell=>pdfContentString(cell,1200))};
      });
      return {type,rows};
    }
    return {type};
  });
  if (JSON.stringify(result).length>75000) throw Error('Khối nội dung vượt giới hạn lưu.');
  return result;
}

export function normalizeOptionBlocks(options) {
  if (!options || typeof options!=='object' || Array.isArray(options) ||
    Object.keys(options).some(key=>!pdfChoiceLabels.includes(key))) throw Error('Các phương án không hợp lệ.');
  return Object.fromEntries(pdfChoiceLabels.map(key=>[key,normalizeContentBlocks(options[key] ?? [])]));
}

export function projectContentBlocks(blocks) {
  return blocks.map(block=>{
    if (block.type==='text') return block.text;
    if (block.type==='math') return '\\('+block.latex+'\\)';
    if (block.type==='table') return block.rows.map(row=>(row.cells ?? row).join('\t')).join('\n');
    return block.type==='line_break' ? '\n' : '';
  }).join('').trim();
}

export function pdfBlockAssets(row) {
  return [...new Set([row.source_image,...(row.source_bbox || []).map(region=>region.asset_id),
    ...(row.content_blocks || []).flatMap(block=>block.type==='image' ? [block.asset_id] : []),
    ...Object.values(row.option_blocks || {}).flatMap(blocks=>blocks.flatMap(block=>block.type==='image' ? [block.asset_id] : [])),
  ].filter(Boolean))];
}

export function pdfStructure(value) {
  if (value.extraction_version!==3) return {};
  const bboxes = value.source_bbox ?? [];
  if (!Array.isArray(bboxes) || bboxes.length>12) throw Error('Vùng ảnh PDF không hợp lệ.');
  const source_image = value.source_image || '';
  if (source_image && !pdfAssetId.test(source_image)) throw Error('Mã ảnh PDF không hợp lệ.');
  const confidence = value.extraction_confidence;
  const warnings = Array.isArray(value.warnings) ? value.warnings.slice(0,20).map(item=>({
    message:pdfContentString(item.message,1000),
    ...(item.region && {region:normalizePdfRegion(item.region)}),
    ...(item.suggestion && {suggestion:pdfContentString(item.suggestion,2000)}),
  })) : [];
  const status = value.extraction_status==='extracted' ? 'extracted' : 'needs_review';
  const verification = value.extraction_verification || {};
  const result = {
    extraction_version:3,source_bbox:bboxes.map(normalizePdfRegion),source_image,
    extraction_confidence:Number.isFinite(confidence) && confidence>=0 && confidence<=1 ? confidence : null,
    extraction_status:status,warnings,
    extraction_verification:{
      status:verification.status==='verified' ? 'verified' : 'needs_review',
      provider:['claude','grok','openai','teamsoclo'].includes(verification.provider) ? verification.provider : null,
      ...(['manual','independent','teamsoclo_crosscheck'].includes(verification.method) && {method:verification.method}),
    },
    content_blocks:normalizeContentBlocks(value.content_blocks ?? []),
    ...(value.option_blocks!==undefined && {option_blocks:normalizeOptionBlocks(value.option_blocks)}),
  };
  if (pdfBlockAssets(result).some(key=>!value.attachments?.includes(key))) throw Error('Ảnh của câu hỏi phải có trong tệp đính kèm.');
  return result;
}

export function reviewablePdfStructure(row) {
  try {
    const data = pdfStructure(row);
    if (data.extraction_version!==3 || data.extraction_status!=='extracted' || !data.source_image ||
        !data.source_bbox.some(box=>box.asset_id===data.source_image) || data.source_bbox.some(box=>!box.asset_id) || !data.content_blocks.some(block=>block.type!=='line_break')) return false;
    if (data.content_blocks.some(block=>block.type==='math' && !block.latex)) return false;
    if (['choice','multi_choice','true_false'].includes(row.question_type) &&
        pdfChoiceLabels.some(key=>!data.option_blocks?.[key]?.some(block=>block.type!=='line_break'))) return false;
    return true;
  } catch {
    return false;
  }
}

export const publishedPdfQuestion = row=>Boolean(row && !row.deleted && !row.deleted_at &&
  row.scan_review==='approved' && row.math_validated===true && reviewablePdfStructure(row) &&
  ![row.question_text,row.question_latex,row.shared_context,row.table_text,...Object.values(row.options || {})].some(hasBrokenPdfGlyph));
