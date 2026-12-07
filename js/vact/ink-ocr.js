import {requestVactAi} from '../vact-ai-api.js';

export async function recognizeInk(canvas, signal) {
  const image = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!image) throw new Error('Chưa tạo được ảnh từ vùng khoanh.');
  const result = await requestVactAi('recognize', {body: image, type: 'image/png', signal});
  return typeof result?.text === 'string' ? result.text : '';
}
