import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve,sep} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {deflateSync} from 'node:zlib';
import {chromium} from 'playwright';

const browserPath = [process.env.CHROMIUM_PATH,'/usr/bin/chromium',chromium.executablePath()].find(path=>path && existsSync(path));
const repo = fileURLToPath(new URL('..',import.meta.url));
const stream = (data,attrs='')=>Buffer.concat([
  Buffer.from(`<< ${attrs} /Length ${data.length} >>\nstream\n`),Buffer.from(data),Buffer.from('\nendstream'),
]);

function fixture() {
  const scan = deflateSync(Buffer.alloc(4100*4100,70));
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R 6 0 R 9 0 R] /Count 3 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /CropBox [20 40 580 740] /Rotate 90 /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>',
    stream('1 0 0 rg 20 40 280 700 re f\n0 0 1 rg 300 40 280 700 re f\nBT /F1 13 Tf 0 0 0 rg 0 1 -1 0 55 100 Tm (Question 1. Rotate the figure.) Tj ET'),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /XObject << /Im0 8 0 R >> >> /Contents 7 0 R >>',
    stream('q 500 0 0 500 50 100 cm /Im0 Do Q'),
    stream(scan,'/Type /XObject /Subtype /Image /Width 4100 /Height 4100 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode'),
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 10 0 R >>',
    stream('BT /F1 11 Tf ' +
      '1 0 0 1 320 720 Tm (Question 4. Read the right figure.) Tj ' +
      '1 0 0 1 40 720 Tm (Question 2. Read the left figure and its labels.) Tj ' +
      '1 0 0 1 320 650 Tm (Question 5. Compare the numbers.) Tj ' +
      '1 0 0 1 40 610 Tm (Question 3. Read the second left figure.) Tj ET'),
  ];
  const chunks = [Buffer.from('%PDF-1.4\n')];
  const offsets = [0];
  let length = chunks[0].length;
  for (const [index,object] of objects.entries()) {
    offsets.push(length);
    const chunk = Buffer.concat([Buffer.from(`${index+1} 0 obj\n`),Buffer.from(object),Buffer.from('\nendobj\n')]);
    chunks.push(chunk);
    length += chunk.length;
  }
  const table = offsets.slice(1).map(offset=>`${String(offset).padStart(10,'0')} 00000 n \n`).join('');
  chunks.push(Buffer.from(`xref\n0 ${offsets.length}\n0000000000 65535 f \n${table}trailer\n<< /Size ${offsets.length} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Array.from(Buffer.concat(chunks));
}

test('PDF.js keeps dense scans, normalizes rotated crops, and fits source images within upload limits',{
  skip:!browserPath && 'No Chromium executable',timeout:45000,
},async t=>{
  const server = createServer((req,res)=>{
    try {
      const path = new URL(req.url,'http://localhost').pathname;
      if (path === '/') { res.end('<!doctype html><title>PDF render regression</title>'); return; }
      const file = resolve(repo,'.'+path);
      if (!file.startsWith(repo.endsWith(sep) ? repo : repo+sep)) {res.writeHead(403).end(); return;}
      if (/\.m?js$/.test(file)) res.setHeader('Content-Type','text/javascript');
      res.end(readFileSync(file));
    } catch { res.writeHead(404).end(); }
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const browser = await chromium.launch({executablePath:browserPath,headless:true});
  t.after(()=>browser.close());
  const tab = await browser.newPage();
  await tab.goto('http://127.0.0.1:'+server.address().port);
  const result = await tab.evaluate(async bytes=>{
    const {openPdf,captureSourcePage,captureRegion,selectedText} = await import('/js/research/pdf.js');
    const {readPdfLayout} = await import('/js/research/pdf-drafts.js');
    const pdf = await openPdf(new File([new Uint8Array(bytes)],'geometry.pdf',{type:'application/pdf'}));
    const decode = async asset=>{
      const bytes = Uint8Array.from(atob(asset.base64),char=>char.charCodeAt(0));
      const bitmap = await createImageBitmap(new Blob([bytes],{type:asset.mime}));
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bitmap,0,0);
      bitmap.close();
      return {width:canvas.width,height:canvas.height,sample:(x,y)=>Array.from(ctx.getImageData(x,y,1,1).data)};
    };
    try {
      const canvas = document.createElement('canvas');
      const positioned = await pdf.render(1,canvas);
      const manualText = selectedText(positioned,{x:0,y:0,width:canvas.width,height:canvas.height});
      const manualCrop = await captureRegion(canvas,{x:44.2,y:25.1,width:100.7,height:73.3},1);
      const full = await decode(await pdf.capture(1));
      const region = {x:.211,y:.381,w:.314,h:.28};
      const asset = await pdf.capture(1,{region});
      const crop = await decode(asset);
      const [x,y] = [Math.floor(full.width*region.x),Math.floor(full.height*region.y)];
      const scan = await decode(await pdf.capture(2,{dpi:144}));
      const layout = await readPdfLayout(pdf,1,3,new AbortController().signal);

      canvas.width = 1900;
      canvas.height = 1600;
      const ctx = canvas.getContext('2d');
      const noise = ctx.createImageData(canvas.width,canvas.height);
      let value = 1927;
      for (let i=0;i<noise.data.length;i+=4) {
        value ^= value<<13;
        value ^= value>>>17;
        value ^= value<<5;
        noise.data[i] = value & 255;
        noise.data[i+1] = (value>>>8) & 255;
        noise.data[i+2] = (value>>>16) & 255;
        noise.data[i+3] = 255;
      }
      ctx.putImageData(noise,0,0);
      const fallback = await captureSourcePage(canvas,3);
      const compressed = await decode(fallback);
      return {
        manualText,manualMime:manualCrop.mime,questions:layout.questions.map(row=>row.question_number),unreadable:layout.unreadable,
        full:[full.width,full.height],crop:[crop.width,crop.height],cropMime:asset.mime,
        sourceSamples:[full.sample(x+40,y+20),full.sample(x+40,y+crop.height-20)],
        cropSamples:[crop.sample(40,20),crop.sample(40,crop.height-20)],scanSample:scan.sample(400,600),
        fallback:{mime:fallback.mime,size:fallback.size,base64:fallback.base64.length,width:compressed.width},
      };
    } finally { await pdf.close(); }
  },fixture());
  assert.match(result.manualText,/Question 1\. Rotate the figure/);
  assert.equal(result.manualMime,'image/png');
  assert.deepEqual(result.questions,['1','2','3','4','5']);
  assert.deepEqual(result.unreadable,[2]);
  assert.deepEqual(result.full,[2917,2334]);
  assert.deepEqual(result.crop,[917,654]);
  assert.equal(result.cropMime,'image/png');
  assert.deepEqual(result.cropSamples,result.sourceSamples);
  assert.deepEqual(result.cropSamples,[[255,0,0,255],[0,0,255,255]]);
  assert.deepEqual(result.scanSample,[70,70,70,255]);
  assert.equal(result.fallback.mime,'image/jpeg');
  assert.ok(result.fallback.size<=1024*1024 && result.fallback.base64<=1400000);
  assert.ok(result.fallback.width>0 && result.fallback.width<1900);
});
