import {getCurrentUser} from '../cloud.js';

const endpoint = 'https://dark-tooth-7030.n2s96kd69k.workers.dev/api/vact/tutor';
const messages = {
  'not-found': 'Máy chủ chưa hỗ trợ AI Tutor.',
  'unauthenticated': 'Đăng nhập để dùng AI Tutor và lưu lịch sử học tập.',
  'account-changed': 'Phiên đăng nhập đã thay đổi. Hãy thực hiện lại thao tác.',
  'access-denied': 'Tài khoản của bạn chưa có quyền thực hiện thao tác này.',
  'admin-required': 'Thao tác này dành cho quản trị viên.',
  'owner-required': 'Thao tác này dành cho chủ hệ thống.',
  'request-too-large': 'Nội dung quá dài. Hãy chọn phần cần dùng cho câu hỏi này.',
  'tutor-bank-review': 'Câu trong kho cần được đối chiếu lại trước khi gửi cho AI Tutor.',
  'tutor-bank-images': 'Tệp hình của câu bị thiếu hoặc vượt giới hạn gửi cho AI Tutor.',
  'tutor-invalid-question': 'Hãy kiểm tra nội dung đề và độ dài các trường.',
  'tutor-confirm-question': 'Hãy đối chiếu và xác nhận nội dung câu hỏi được chép từ ảnh hoặc bảng.',
  'tutor-invalid-result': 'Lời giải sai định dạng. Hãy kiểm tra JSON hoặc yêu cầu giải lại.',
  'tutor-invalid-action': 'Máy chủ chưa hỗ trợ thao tác này.',
  'tutor-invalid-text': 'Nội dung quá dài. Hãy rút gọn rồi gửi lại.',
  'tutor-invalid-verification': 'Báo cáo Python chưa đúng định dạng hoặc không khớp câu hỏi này.',
  'tutor-feedback-sent': 'Lời giải này đã được báo cáo.',
  'tutor-no-answer': 'Lời giải này chưa có đáp án để đối chiếu.',
  'tutor-hint-offline': 'Gợi ý từng bước sử dụng bộ giải của Tutor.',
  'tutor-refresh': 'Kiến thức nguồn vừa thay đổi. Hãy yêu cầu Tutor giải lại.',
  'tutor-connected-disabled': 'Chế độ kết nối hiện chưa khả dụng.',
  'tutor-consent-required': 'Chọn ô xác nhận trước khi dùng chế độ kết nối.',
  'tutor-budget': 'Đã dùng hết hạn mức kết nối. Bạn vẫn có thể dùng kho tri thức.',
  'tutor-rate': 'Bạn đã gửi nhiều yêu cầu. Hãy thử lại sau.',
  'tutor-busy': 'Bộ giải kết nối đang bận. Hãy thử lại sau.',
  'tutor-timeout': 'Yêu cầu mất quá nhiều thời gian. Đề bài của bạn vẫn còn.',
};

function errorFor(code, fallback) {
  return Object.assign(new Error(messages[code] || fallback || 'Máy chủ chưa xử lý được thao tác. Hãy thử lại.'), {code});
}

export async function tutorRequest(action, fields = {}, signal) {
  const user = getCurrentUser();
  if (!user) throw errorFor('unauthenticated');
  const token = await user.getIdToken();
  if (getCurrentUser() !== user) throw errorFor('account-changed');
  const timeout = AbortSignal.timeout(action === 'solve' ? 50000 : 20000);
  let response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: {Authorization: 'Bearer ' + token, 'Content-Type': 'application/json'},
      body: JSON.stringify({...fields, action}),
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (timeout.aborted) throw errorFor('tutor-timeout');
    throw errorFor('network', 'Chưa kết nối được máy chủ AI Tutor. Hãy thử lại.');
  }
  const data = await response.json().catch(() => null);
  if (getCurrentUser() !== user) throw errorFor('account-changed');
  if (!response.ok || !data?.ok) {
    const fallback = {
      401: 'Đăng nhập lại để tiếp tục.',
      403: 'Tài khoản của bạn chưa có quyền thực hiện thao tác này.',
      404: 'Không tìm thấy nội dung yêu cầu.',
      413: messages['request-too-large'],
      429: 'Đã đạt giới hạn yêu cầu. Hãy thử lại sau.',
      503: 'AI Tutor đang tạm thời gián đoạn. Hãy thử lại sau.',
    };
    throw Object.assign(errorFor(data?.error, fallback[response.status]), {httpStatus:response.status});
  }
  return data.result;
}
