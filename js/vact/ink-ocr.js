import Tesseract from '../vendor/vact-ocr/tesseract.esm.min.js';

const assets = new URL('../vendor/vact-ocr/',import.meta.url);

export async function recognizeInk(canvas) {
  const worker=await Tesseract.createWorker('vie',1,{
    workerPath:new URL('worker.min.js',assets).href,
    corePath:new URL('tesseract-core-lstm.wasm.js',assets).href,
    langPath:assets.href,
    workerBlobURL:false,
    cacheMethod:'none',
  });
  try {
    await worker.setParameters({tessedit_pageseg_mode:'6'});
    const {data}=await worker.recognize(canvas);
    return data.text.trim();
  } finally {await worker.terminate();}
}
