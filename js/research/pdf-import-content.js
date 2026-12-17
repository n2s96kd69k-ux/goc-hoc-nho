import {hasBrokenPdfGlyph,normalizePdfRegion,normalizeContentBlocks} from './pdf-content.mjs?v=research-pdf-engine';
import {normalizeOptionBlocks} from './model.mjs?v=research-pdf-engine';

const blockWarning = 'Có khối chưa đọc được. Đối chiếu ảnh gốc trước khi duyệt.';
const noTranscription = 'Vùng này chỉ có ảnh gốc. Cần đọc và dựng lại công thức.';
const clean = value=>typeof value==='string' && !hasBrokenPdfGlyph(value) ? value : '';
export const pdfRegionKey = ({page,x,y,w,h})=>[page,x,y,w,h].join(':');

function regionsFrom(row,first,last) {
  const regions = [
    ...(row.source_bbox || []),...(row.figures || []),
    ...(row.warnings || []).flatMap(item=>item.region ? [item.region] : []),
    ...(row.verification?.issues || []).flatMap(item=>item.region ? [item.region] : []),
    ...[row.content_blocks,...Object.values(row.option_blocks || {})].flatMap(blocks=>
      (blocks || []).flatMap(block=>block.type==='image' && block.region ? [block.region] : [])),
  ];
  return regions.flatMap(region=>{
    try {
      const box = normalizePdfRegion(region);
      return box.page>=first && box.page<=last ? [box] : [];
    } catch { return []; }
  });
}

export async function collectPdfRegions(doc,rows,start,end,cache,signal,onPage) {
  const areas = new Map(rows.flatMap(row=>regionsFrom(row,start,end)).map(region=>[pdfRegionKey(region),region]));
  const pending = [...areas].filter(([code])=>!cache.has(code));
  for (let offset=0;offset<pending.length;offset+=2) {
    signal.throwIfAborted();
    await Promise.all(pending.slice(offset,offset+2).map(async ([key,region])=>{
      onPage(region.page);
      try {
        cache.set(key,await doc.capture(region.page,{region,maxDimension:3000,signal,name:'Vùng đề gốc trang '+region.page+'.png'}));
      } catch {
        signal.throwIfAborted();
        cache.set(key,null);
      }
    }));
  }
}

export function buildPdfRecord(row,crops,pages,verificationProvider,group=false) {
  const warnings = [...(row.warnings || []),...(row.verification?.issues || [])].flatMap(item=>{
    const message = clean(item?.message);
    if (!message) return [];
    let region;
    try {
      const normalized = normalizePdfRegion(item.region);
      region = {...normalized,...(crops.get(pdfRegionKey(normalized)) && {asset_id:crops.get(pdfRegionKey(normalized)).id})};
    } catch {}
    return [{message:message.slice(0,1000),...(region && {region}),
      ...(clean(item.suggestion) && {suggestion:clean(item.suggestion).slice(0,2000)})}];
  });
  let incomplete = (row.source_bbox?.length || 0)>12;
  const blocks = input=>(input || []).flatMap(block=>{
    try {
      if (block.type==='image') {
        const image = crops.get(pdfRegionKey(normalizePdfRegion(block.region)));
        if (!image) throw Error('image-unavailable');
        return [{type:'image',asset_id:image.id}];
      }
      return normalizeContentBlocks([{...block,type:block.type==='latex' ? 'math' : block.type}]);
    } catch {
      incomplete = true;
      return [];
    }
  });
  const content_blocks = blocks(row.content_blocks).slice(0,64);
  if ((row.content_blocks?.length || 0)>64 || Object.values(row.option_blocks || {}).some(items=>items.length>64)) incomplete = true;
  const option_blocks = group ? undefined : normalizeOptionBlocks(Object.fromEntries(
    ['A','B','C','D'].map(key=>[key,blocks(row.option_blocks?.[key]).slice(0,64)])));
  const source_bbox = (row.source_bbox || []).slice(0,12).flatMap(area=>{
    try {
      const region = normalizePdfRegion(area);
      const asset_id = crops.get(pdfRegionKey(region))?.id;
      return [{...region,...(asset_id && {asset_id})}];
    } catch { incomplete = true; return []; }
  });
  const source_image = source_bbox.find(box=>box.asset_id)?.asset_id || pages.get(row.source_page)?.id || '';
  if (group && !content_blocks.length) warnings.unshift({message:noTranscription});
  if (!group && !content_blocks.length) {
    warnings.unshift({message:noTranscription});
    incomplete = true;
  }
  if (incomplete || source_bbox.some(box=>!box.asset_id)) warnings.unshift({message:blockWarning});
  const extraction_status = !incomplete && row.extraction_status==='extracted' &&
    row.verification?.status==='verified' && source_bbox.some(box=>box.asset_id) ? 'extracted' : 'needs_review';
  const foreground = [...new Set([source_image,...source_bbox.map(box=>box.asset_id),...[
    content_blocks,...Object.values(option_blocks || {}),
  ].flatMap(items=>items.map(block=>block.asset_id))].filter(Boolean))];
  return {
    extraction_version:3,extraction_confidence:row.extraction_confidence ?? null,
    extraction_verification:{status:row.verification?.status,provider:verificationProvider,
      ...(row.verification?.method && {method:row.verification.method})},
    extraction_status,source_bbox,source_image,content_blocks,...(option_blocks && {option_blocks}),
    ...(group ? {} : {question_text:'',question_latex:'',options:{},table_text:clean(row.table_text),
      shared_context:clean(row.shared_context),scan_review:'pending',math_validated:false}),
    warnings:warnings.slice(0,20),foreground,
  };
}
