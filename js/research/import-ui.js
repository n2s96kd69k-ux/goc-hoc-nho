import {duplicates, limits} from './model.mjs?v=research-pdf-engine';
import {openPdf, captureRegion, dragRegion, selectedText} from './pdf.js?v=research-pdf-engine';
import {editGroup, editQuestion} from './editors.js?v=research-pdf-engine';
import {button, dialog, saveJson, status} from './ui.js?v=research-pdf-engine';
import {escapeHtml as esc} from '../utils.js';
import {renderExtractionReview,renderQuestionContent} from './content-render.js?v=pdf-rebuild';

const example = {
  format:'gochocnho-research-v1',
  questions:[{question_number:'1',question_type:'choice',question_text:'',question_latex:'',
    options:{A:'',B:'',C:'',D:''},correct_answer:'',reference_solution:'',tags:[]}],
};

export function jsonImport(root, store, exam, after) {
  const node = dialog(root,'Nhập JSON','<p>Chọn tệp JSON có tối đa ' + limits.questions +
    ' câu. Bản xuất có thông tin bộ đề sẽ được nhập thành bộ mới. Danh sách câu không kèm bộ đề sẽ vào bộ đang mở. Khi nhập câu ở trạng thái đã xác minh, tài khoản hiện tại được ghi là người xác minh.</p>' +
    '<label><span>Tệp JSON</span><input type="file" accept=".json,application/json"></label>' +
    '<div class="research-actions">' + button('Tải mẫu JSON','sample') + button('Xem trước','preview') + button('Nhập các câu đã chọn','import','disabled') +
    '</div><div data-preview></div>');
  const notice = node.querySelector('.research-status');
  const target = node.querySelector('[data-preview]');
  const preview = node.querySelector('[data-action="preview"]'), confirm = node.querySelector('[data-action="import"]');
  const fileInput = node.querySelector('input');
  let prepared, ticket = 0;
  const clear = () => { prepared = null; confirm.disabled = true; target.replaceChildren(); };
  fileInput.onchange = () => { ticket++; clear(); preview.disabled = false; };
  node.querySelector('[data-action="sample"]').onclick = () => saveJson(example,'mau-kho-de');
  preview.onclick = async () => {
    const run = ++ticket;
    clear();
    preview.disabled = true;
    status(notice,'Đang kiểm tra định dạng và câu trùng…');
    try {
      const file = fileInput.files[0];
      if (!file || file.size > limits.json) throw Error('Chọn tệp JSON tối đa 22 MB.');
      const payload = JSON.parse(await file.text());
      const result = await store.prepareImport(payload,exam?.id);
      result.operationId = crypto.randomUUID();
      if (run !== ticket || !node.isConnected) return;
      prepared = result;
      confirm.disabled = !result.rows.length && !result.exams.length;
      target.innerHTML = '<h3>Hợp lệ (' + result.rows.length + ')</h3><div class="research-list">' + result.rows.map((entry,index) =>
        '<div><label class="research-check"><input type="checkbox" value="' + entry.line + '"' + (entry.match ? '' : ' checked') +
        '> <span>Câu ' + esc(entry.value.question_number || String(entry.line)) +
        (entry.match ? ' · <strong>' + esc(duplicates[entry.match]) + '</strong>' : '') + '</span></label>' +
        '<details data-json-row="' + index + '"' + (index === 0 ? ' open' : '') + '><summary>Xem nội dung</summary>' +
        '<div data-json-content></div><div data-json-extraction></div></details></div>').join('') + '</div>' +
        '<h3>Không hợp lệ (' + result.invalid.length + ')</h3><ul>' + result.invalid.map(entry =>
          '<li>Câu ' + entry.line + ' · ' + esc(entry.message) + '</li>').join('') + '</ul>';
      const assets = new Map(result.assets.map(asset=>[asset.id,asset]));
      const groups = new Map(result.groups.map(group=>[group.id,group]));
      for (const item of target.querySelectorAll('[data-json-row]')) {
        const row = result.rows[Number(item.dataset.jsonRow)].value;
        let shown = false;
        const show = async ()=>{
          if (!item.open || shown) return;
          shown = true;
          const shared = row.question_group_id && (groups.get(row.question_group_id) ||
            await store.get('question_groups',row.question_group_id).catch(()=>null));
          if (!item.isConnected) return;
          renderExtractionReview(item.querySelector('[data-json-extraction]'),row);
          await renderQuestionContent(item.querySelector('[data-json-content]'),row,{
            shared,loadAsset:id=>assets.get(id) || store.loadAsset(id),
          });
        };
        item.addEventListener('toggle',show);
        if (item.open) void show();
      }
      status(notice,'Kiểm tra các câu được chọn trước khi nhập.');
    } catch (error) { if (run === ticket) status(notice,error.message,true); }
    finally { if (run === ticket) preview.disabled = false; }
  };
  confirm.onclick = async () => {
    const current = prepared;
    if (!current) return;
    const selected = new Set([...target.querySelectorAll('input:checked')].map(input => Number(input.value)));
    const rows = current.rows.filter(entry => selected.has(entry.line));
    if (!rows.length && (current.rows.length || !current.exams.length)) { status(notice,'Chọn ít nhất một câu để nhập.',true); return; }
    confirm.disabled = preview.disabled = fileInput.disabled = true;
    status(notice,'Đang nhập dữ liệu…');
    try {
      const groups = current.groups.filter(group => rows.some(entry => entry.value.question_group_id === group.id) ||
        current.exams.some(exam => exam.id === group.exam_id));
      await store.commitImport({...current,rows,groups},(saved,total) => {
        current.segmented = true;
        target.querySelectorAll('input').forEach(input => { input.disabled = true; });
        status(notice,'Đã ghi ' + saved + '/' + total + ' câu…');
      });
      node.close();
      await after(current.exams[0]?.id || exam?.id,'Đã nhập ' + rows.length + ' câu hỏi.');
    } catch (error) {
      status(notice,(current.segmented ? '' : 'Chưa ghi dữ liệu. ') + error.message,true);
      confirm.disabled = preview.disabled = fileInput.disabled = false;
    }
  };
}

export function pdfImport(root, store, exam, after) {
  let doc, draftPage = 1, items = [], region, session = 0, lastPage = 0;
  const node = dialog(root,'Nhập PDF',
    '<label><span>Tài liệu PDF (tối đa 100 MB)</span><input type="file" accept="application/pdf,.pdf"></label>' +
    '<label class="research-check"><input type="checkbox" data-permission> Tôi được phép lưu và sử dụng tài liệu này.</label>' +
    '<div class="research-actions">' + button('Mở PDF','open') + button('Lưu PDF gốc','save','disabled') + '</div>' +
    '<section data-pager hidden>' +
    '<div class="research-actions">' + button('Trang trước','prev') + '<label class="research-page-number"><span>Số trang</span>' +
    '<input type="number" min="1" value="1"></label><span data-pages></span>' + button('Trang sau','next') + '</div>' +
    '<div class="research-pdf-scroll"><div class="research-pdf-canvas"><canvas></canvas><span data-marker hidden></span></div></div>' +
    '<p>Kéo trên trang để khoanh vùng. Với PDF scan, bạn có thể giữ ảnh vùng khoanh và gõ nội dung.</p>' +
    '<label><span>Văn bản vùng chọn</span><textarea data-extract rows="5"></textarea></label>' +
    '<div class="research-actions">' + button('Lấy chữ cả trang','page-text') + button('Tách thành câu hỏi','extract') + button('Tạo dữ kiện từ vùng chọn','group') + '</div>' +
    '</section>', () => { session++; if (doc) void doc.close().catch(()=>{}); });
  const notice = node.querySelector('.research-status');
  const pager = node.querySelector('[data-pager]'), pageNumber = pager.querySelector('input'), canvas = pager.querySelector('canvas');
  const marker = node.querySelector('[data-marker]'), editor = node.querySelector('[data-extract]');
  const controls = Object.fromEntries([...node.querySelectorAll('[data-action]')].map(button => [button.dataset.action,button]));
  const rights = node.querySelector('[data-permission]');
  const fileInput = node.querySelector('input[type=file]');
  let saved = false, busy = false;
  const ready = enabled => { controls.extract.disabled = controls.group.disabled = !enabled; };
  async function render(number) {
    if (!doc || busy) return;
    busy = true;
    const run = session;
    controls.open.disabled = controls.prev.disabled = controls.next.disabled = pageNumber.disabled = true;
    region = null;
    ready(false);
    marker.hidden = true;
    editor.value = '';
    draftPage = Math.min(doc.pages,Math.max(1,Math.trunc(number) || 1));
    pageNumber.value = draftPage;
    status(notice,'Đang vẽ trang…');
    try {
      items = await doc.render(draftPage,canvas);
      if (run !== session || !node.isConnected) return;
      lastPage = draftPage;
      status(notice,items.length ? 'Kéo để chọn nội dung trên trang.' : 'Trang không có lớp văn bản. Có thể gõ câu hỏi hoặc khoanh vùng ảnh.');
      ready(saved);
    } catch (error) { if (node.isConnected) status(notice,error.message,true); }
    finally {
      busy = false;
      controls.open.disabled = pageNumber.disabled = false;
      controls.prev.disabled = draftPage <= 1;
      controls.next.disabled = draftPage >= (doc?.pages || 0);
    }
  }
  dragRegion(canvas,marker,selection => {
    if (busy) return;
    region = selection;
    editor.value = selection ? selectedText(items,selection) : '';
  });
  controls.open.onclick = async () => {
    try {
      const file = fileInput.files[0];
      if (!file || !rights.checked) throw Error('Chọn PDF và xác nhận quyền sử dụng.');
      controls.open.disabled = controls.save.disabled = true;
      pager.hidden = true;
      status(notice,'Đang mở PDF…');
      if (doc) await doc.close();
      doc = null;
      const run = ++session;
      const next = await openPdf(file);
      if (!node.isConnected || run !== session) { await next.close(); return; }
      doc = next;
      saved = exam.attachments.includes(doc.original.id);
      pageNumber.max = doc.pages;
      node.querySelector('[data-pages]').textContent = '/ '+doc.pages;
      pager.hidden = false;
      controls.save.disabled = saved;
      await render(1);
    } catch (error) { status(notice,error.message,true); }
    finally { controls.open.disabled = false; }
  };
  controls.save.onclick = async () => {
    controls.save.disabled = true;
    controls.open.disabled = true;
    try {
      if (!rights.checked) throw Error('Xác nhận quyền sử dụng tài liệu.');
      const original = doc.original;
      const newest = await store.get('exam_sets',exam.id);
      await store.saveRecord('exam_sets',{...newest,attachments:[...newest.attachments,original.id]},newest,[original]);
      saved = true;
      exam = await store.get('exam_sets',exam.id);
      ready(!busy && Boolean(lastPage));
      status(notice,'Đã lưu PDF gốc.');
      await after('Đã lưu PDF gốc.');
    } catch (error) { status(notice,error.message,true); controls.save.disabled = false; }
    finally { controls.open.disabled = false; }
  };
  controls['page-text'].onclick = () => {
    if (busy) return;
    region = null;
    marker.hidden = true;
    editor.value = selectedText(items,{x:0,y:0,width:canvas.width,height:canvas.height});
  };
  controls.prev.onclick = () => render(draftPage-1);
  controls.next.onclick = () => render(draftPage+1);
  pageNumber.onchange = () => render(Number(pageNumber.value));
  async function draft(open) {
    if (!saved || busy) return;
    try {
      const assets = region ? [await captureRegion(canvas,region,lastPage)] : [];
      await open(assets);
    } catch (error) { status(notice,error.message,true); }
  }
  controls.extract.onclick = () => draft(assets =>
    editQuestion(root,store,exam,null,after,{question_text:editor.value,source_page:String(lastPage)},assets));
  controls.group.onclick = () => draft(assets =>
    editGroup(root,store,null,exam.id,after,{shared_context:editor.value},assets));
}
