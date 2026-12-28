const maxTargets = 400;
const maxContext = 4;
const optionLabels = text => [...text.matchAll(/(?:^|\s)([A-D])[.)](?=\s|$)/gu)].map(match=>match[1]).join('');
const unfinished = text => /[:;,–—+\-=(]$/u.test(text);
const lowerCaseStart = /^\p{Ll}/u;
const caption = /^(?:hình|bảng|biểu đồ|đồ thị)\s+(?:\d+|minh họa|sau|bên)/iu;
const visualReference = /(?:^|\s)(?:hình|bảng|biểu đồ|đồ thị)(?=\s|[.,;:?!()]|$)/iu;

function isContinuation(previous,next,nearEdge) {
  const labels = optionLabels(previous);
  const nextLabels = optionLabels(next);
  if (nextLabels && ['A','AB','ABC'].includes(labels) && 'ABCD'.startsWith(labels+nextLabels) &&
      new RegExp(`^${nextLabels[0]}[.)](?:\\s|$)`, 'u').test(next)) return true;
  return Boolean(next && ((lowerCaseStart.test(next) && (unfinished(previous) || (nearEdge && !/[.!?]$/u.test(previous)))) ||
    (visualReference.test(previous) && caption.test(next))));
}

function questionTarget(question) {
  const [primary,...extra] = question.source_bbox || [];
  if (!primary || primary.page!==question.source_page || !/^\d{1,4}$/u.test(question.question_number) ||
      question.lastPage>(extra.at(-1) || primary).page) return;

  const context = (question.contextGroup?.source_bbox || []).map(box=>({...box,kind:'shared'}));
  if (question.contextGroup && !context.length) return;
  let previous = question.regionText[0].text;
  let previousBox = primary;
  for (const [index,box] of extra.entries()) {
    const next = question.regionText[index+1].text;
    const nearEdge = previousBox.y+previousBox.h>0.94 &&
      question.regionText[index].bottom>0.85 && box.y<0.1;
    if (box.page>previousBox.page+1) return;
    if (isContinuation(previous,next,nearEdge)) {
      if ((box.h>=0.9 && box.w>=0.85) || box.page>primary.page+1) return;
      context.push({...box,kind:'continuation'});
      previous += '\n'+next;
      previousBox = box;
    } else {
      // A complete set of options can precede unrelated text in the next column or page.
      // Otherwise the coverage of this target needs region extraction.
      if (optionLabels(previous)!=='ABCD') return;
      break;
    }
  }
  if (context.length>maxContext) return;
  const {page,...bounds} = primary;
  return {...bounds,question_number:question.question_number,context};
}

function breaksSequence(left,right) {
  return left && right && left.subject===right.subject && Number(right.label)>Number(left.label)+1;
}

export function planScanPdfPages(layout,start,end) {
  const questions = new Map();
  for (const question of layout.questions) {
    if (!questions.has(question.source_page)) questions.set(question.source_page,[]);
    questions.get(question.source_page).push(question);
  }

  const plans = new Map();
  for (let number=start;number<=end;number++) {
    const {anchors,gutter,possibleMissing,keyPage} = layout.pages.get(number);
    const counts = new Map();
    for (const {label} of anchors) counts.set(label,(counts.get(label) || 0)+1);
    const targets = anchors.length>maxTargets ? [] : (questions.get(number) || [])
      .filter(question=>counts.get(String(Number(question.question_number)))===1)
      .map(questionTarget).filter(Boolean);
    const previous = layout.pages.get(number-1)?.anchors.at(-1);
    const next = layout.pages.get(number+1)?.anchors[0];
    const sequenceGap = breaksSequence(previous,anchors[0]) || breaksSequence(anchors.at(-1),next) ||
      anchors.some((anchor,index)=>anchors[index-1]?.subject===anchor.subject &&
        Number(anchor.label)!==Number(anchors[index-1].label)+1);
    const preferTargets = targets.length>0 && targets.length===anchors.length && !possibleMissing && !sequenceGap;
    plans.set(number,{targets,gutter,preferTargets,keyPage});
  }
  return plans;
}

function findGutter({data,width,height}, columns) {
  let best, runStart = -1;
  const top = Math.round(height*0.08), bottom = Math.round(height*0.92);
  const maxInk = Math.max(2,(bottom-top)*0.025);
  for (let x=Math.round(width*0.34);x<=Math.round(width*0.66);x++) {
    const clear = columns[x]<=maxInk;
    if (clear && runStart<0) runStart = x;
    if ((clear && x<Math.round(width*0.66)) || runStart<0) continue;
    const end = clear ? x+1 : x;
    if (end-runStart>=width*0.025 && (!best || end-runStart>best.end-best.start)) best = {start:runStart,end};
    runStart = -1;
  }
  if (!best) return 0;
  const split = Math.floor((best.start+best.end)/2);
  let left = 0, right = 0, paired = 0;
  for (let y=top;y<bottom;y++) {
    let hasLeft = false, hasRight = false;
    for (let x=Math.round(width*0.06);x<width*0.94;x++) {
      if (!isInk(data,(y*width+x)*4)) continue;
      if (x<split) hasLeft = true;
      else hasRight = true;
    }
    left += Number(hasLeft);
    right += Number(hasRight);
    paired += Number(hasLeft && hasRight);
  }
  return paired/height>=0.07 && paired>=Math.max(left,right)*0.35 ? split/width : 0;
}

function isInk(data,index) {
  return data[index+3]>127 && (data[index]*3+data[index+1]*6+data[index+2])<1950;
}

function findRowBreak({data,width,height},left,right) {
  const start = Math.floor(left*width), end = Math.ceil(right*width);
  let bestCost = Infinity, best = 0.5;
  for (let y=Math.round(height*0.32);y<=Math.round(height*0.68);y++) {
    let marks = 0;
    for (let x=start;x<end;x++) marks += Number(isInk(data,(y*width+x)*4));
    const position = y/height;
    const cost = marks/(end-start) + Math.abs(position-0.5)*0.11;
    if (cost<bestCost) {
      bestCost = cost;
      best = position;
    }
  }
  return best;
}

function splitRows(left,right,split,overlap) {
  const y = split-overlap, w = right-left;
  return [{x:left,y:0,w,h:split+overlap},{x:left,y,w,h:1-y}];
}

export function scanPageRegions(gutter,raster,preferTargets=false) {
  const full = splitRows(0,1,raster ? findRowBreak(raster,0,1) : 0.5,0.13);
  let detected = 0, inkInGutter = 0;
  if (raster) {
    const {data,width,height} = raster;
    const columns = new Uint16Array(width);
    for (let y=Math.round(height*0.08);y<height*0.92;y++) {
      for (let x=0;x<width;x++) columns[x] += Number(isInk(data,(y*width+x)*4));
    }
    detected = findGutter(raster,columns);
    const split = gutter || detected;
    if (split) inkInGutter = columns[Math.round(split*width)]/height;
  }
  // A gutter missing from the text layer may hide an entire column of questions.
  // A text-layer gutter is trusted only when the page image shows the same empty split.
  const corroborated = raster && detected && Math.abs(gutter-detected)<=0.04 && inkInGutter<0.012;
  const trusted = preferTargets && (gutter ? Boolean(corroborated) : !detected);
  if (trusted && !gutter) return {regions:full,preferTargets:true};

  const split = Math.max(0.36,Math.min(0.64,detected || gutter || 0.5));
  const overlap = detected || gutter ? 0.075 : 0.12;
  const left = splitRows(0,split+overlap,raster ? findRowBreak(raster,0,split+overlap) : 0.5,0.15);
  const right = splitRows(split-overlap,1,raster ? findRowBreak(raster,split-overlap,1) : 0.5,0.15);
  // Broad slices retain figures or tables that span the gutter.
  const regions = detected && inkInGutter<0.012 && (!gutter || corroborated) ? [...left,...right,...full] : [...full,...left,...right];
  return {regions,preferTargets:trusted};
}
