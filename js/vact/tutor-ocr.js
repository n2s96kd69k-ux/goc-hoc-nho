const vendor = new URL('../vendor/vact-ocr/', import.meta.url);
const asset = name => new URL(name, vendor).href;

export async function readTutorImage(image, signal) {
  const {default:{createWorker}} = await import(asset('tesseract.esm.min.js'));
  signal.throwIfAborted();
  const worker = await createWorker('vie', 1, {
    workerPath: asset('worker.min.js'),
    corePath: asset('tesseract-core-lstm.wasm.js'),
    langPath: asset(''),
    workerBlobURL: false,
    cacheMethod: 'none',
  });
  try {
    signal.throwIfAborted();
    const {data} = await worker.recognize(image);
    return data.text.trim();
  } finally {
    await worker.terminate();
  }
}
