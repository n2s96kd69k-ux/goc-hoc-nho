import {getCurrentUser} from '../cloud.js';
import {escapeHtml as esc} from '../utils.js';
import {dialog,status,submit} from './ui.js?v=research-bank-management';

const purgeApi = 'https://dark-tooth-7030.n2s96kd69k.workers.dev/api/research/trash/purge';
const errors = {
  unauthenticated:'Phiên đăng nhập đã hết hạn.',
  'admin-required':'Cần quyền quản trị để xóa vĩnh viễn.',
  'bank-purge-owner':'Bạn không có quyền xóa dữ liệu của bộ đề này.',
  'bank-purge-active':'Mục này đã rời thùng rác. Hãy tải lại danh sách.',
  'bank-purge-stale':'Mục này vừa thay đổi. Hãy đóng và mở lại hộp thoại.',
  'bank-purge-parent':'Không tìm thấy bộ đề chứa câu hỏi này.',
  'bank-purge-exam-running':'Bộ đề đang được xóa. Hãy tiếp tục trong Thùng rác bộ đề.',
  'not-found':'Hãy triển khai Worker hỗ trợ xóa vĩnh viễn trước khi dùng thao tác này.',
};

async function purgeStep(user, kind, row, signal) {
  if (!user || getCurrentUser()!==user) throw Error(errors.unauthenticated);
  const token = await user.getIdToken().catch(()=>{throw Error(errors.unauthenticated);});
  if (getCurrentUser()!==user) throw Error(errors.unauthenticated);
  let response;
  try {
    response = await fetch(purgeApi,{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({kind,id:row.id,version:row.version,confirmed:true}),
      signal:AbortSignal.any([signal,AbortSignal.timeout(30000)]),cache:'no-store',
    });
  } catch { throw Error('Mất kết nối khi xóa vĩnh viễn. Bấm lại để tiếp tục.'); }
  const data = await response.json().catch(()=>null);
  if (!response.ok || !data?.ok || typeof data?.result?.done !== 'boolean') {
    throw Error(errors[data?.error] || (response.status===404 ? errors['not-found'] : 'Xóa vĩnh viễn bị gián đoạn. Bấm lại để tiếp tục.'));
  }
  return data.result;
}

export function confirmBankPurge(root, kind, rows, {description, onChange}) {
  const isExam = kind==='exam';
  const title = isExam ? 'Xóa vĩnh viễn bộ đề' : 'Xóa vĩnh viễn câu hỏi';
  const controller = new AbortController();
  const node = dialog(root,title,'<p>' + esc(description) + '</p><p>Dữ liệu đã xóa không thể khôi phục.</p>' +
    '<form class="research-form"><label class="research-check research-wide"><input type="checkbox" required>' +
    ' Tôi xác nhận xóa vĩnh viễn</label><div><button type="submit" class="btn btn-danger">' + esc(title) +
    '</button></div></form>',()=>controller.abort());
  const close = node.querySelector('[data-action="close"]');
  const notice = node.querySelector('.research-status');
  node.addEventListener('cancel',event=>{ if (close.disabled) event.preventDefault(); });
  let completed = 0, questions = 0;
  submit(node,async ()=>{
    const user = getCurrentUser();
    close.disabled = true;
    try {
      while (completed<rows.length && node.open) {
        status(notice,isExam ? 'Đang xóa bộ đề · ' + questions + ' câu đã xóa…' :
          'Đang xóa câu hỏi · ' + completed + '/' + rows.length + ' câu đã xóa…');
        const result = await purgeStep(user,kind,rows[completed],controller.signal);
        questions += result.questions || 0;
        if (result.done) completed++;
      }
      if (node.open) {
        node.close();
        await onChange(isExam ? 'Đã xóa vĩnh viễn bộ đề.' : 'Đã xóa vĩnh viễn ' + completed + ' câu hỏi.');
      }
    } catch (error) {
      if (node.open) await onChange();
      throw error;
    } finally { close.disabled = false; }
  });
}
