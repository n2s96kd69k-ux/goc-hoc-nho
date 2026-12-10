import {getCurrentUser} from './cloud.js';

const worker = 'https://dark-tooth-7030.n2s96kd69k.workers.dev';
const errors = {
  'not-found': 'Cần cập nhật Cloudflare Worker để dùng AI nhận dạng chữ.',
  'unauthenticated': 'Hãy đăng nhập để dùng AI nhận dạng chữ.',
  'account-changed': 'Tài khoản đã thay đổi. Hãy mở lại thao tác.',
  'access-denied': 'Tài khoản không có quyền truy cập.',
  'owner-required': 'Chỉ chủ hệ thống có quyền cấu hình AI.',
  'ai-disabled': 'AI nhận dạng chữ chưa được bật trong Quản lý.',
  'ai-config-key': 'Kiểm tra Secret VACT_AI_CONFIG_KEY trên Cloudflare Worker.',
  'ai-exercise-format': 'AI trả lời sai định dạng lời giải. Bạn có thể thử lại hoặc chọn model khác.',
  'ai-exercise-incomplete': 'AI chưa trả đủ lời giải. Hãy khoanh từng câu để thử lại.',
  'ai-vision-required': 'Hãy chọn nhà cung cấp đọc ảnh trong Quản lý để giải hoặc kiểm tra bài.',
  'ai-invalid-model': 'Chọn một model TeamSoclo trong danh sách.',
  'ai-invalid-research-rates': 'Nhập cả giá đầu vào và giá đầu ra cho TeamSoclo ở Bước 2.',
  'ai-model-image': 'TeamSoclo từ chối yêu cầu ảnh của model này. Hãy thử lưu khóa với model khác.',
  'ai-invalid-key': 'Khóa API không hợp lệ. Hãy kiểm tra khoảng trắng và độ dài.',
  'ai-key-missing': 'Hãy lưu khóa của nhà cung cấp này trong Quản lý → API AI trước.',
  'ai-provider-key': 'Nhà cung cấp từ chối khóa API hoặc quyền truy cập mô hình.',
  'ai-team-redirect': 'TeamSoclo trả về chuyển hướng. Worker đã dừng để bảo vệ khóa.',
  'ai-team-dns': 'Worker không phân giải được tên miền TeamSoclo.',
  'ai-team-tls': 'Worker không thiết lập được kết nối HTTPS với TeamSoclo.',
  'ai-team-timeout': 'TeamSoclo chưa phản hồi trong 45 giây.',
  'ai-team-connection': 'Worker chưa kết nối được TeamSoclo.',
  'ai-team-credit': 'TeamSoclo báo khóa đã hết hạn mức. Hãy xem số dư của khóa.',
  'ai-team-rate': 'TeamSoclo đang giới hạn tốc độ gọi. Hãy thử lại sau.',
  'ai-team-gateway': 'Gateway TeamSoclo báo lỗi khi xử lý ảnh.',
  'ai-team-unreadable': 'Model TeamSoclo đã nhận ảnh nhưng báo không đọc được.',
  'ai-team-format': 'TeamSoclo đã phản hồi nhưng nội dung không đúng định dạng bản chép.',
  'ai-team-incomplete': 'TeamSoclo trả về kết quả chưa đầy đủ. Hãy thử khoanh ít chữ hơn.',
  'ai-unavailable': 'AI chưa trả được kết quả. Hãy thử lại sau.',
  'ai-invalid-strokes': 'Vùng khoanh có dữ liệu nét bút không hợp lệ.',
  'ai-input-changed': 'Nhà cung cấp vừa thay đổi. Hãy bấm Chuyển thành chữ lần nữa.',
  'ai-invalid-image': 'Ảnh nét bút không hợp lệ.',
  'ai-account-limit': 'Tài khoản đã hết lượt nhận dạng hôm nay. Hạn mức làm mới lúc 0 giờ Việt Nam.',
  'ai-site-limit': 'Toàn web đã dùng hết lượt nhận dạng hôm nay. Hạn mức làm mới lúc 0 giờ Việt Nam.',
  'ai-limit': 'Đã đạt giới hạn nhận dạng hôm nay. Hãy thử lại sau 0 giờ.',
  'request-too-large': 'Vùng khoanh quá lớn. Hãy khoanh ít chữ hơn.',
};

function apiError(code) {
  return Object.assign(new Error(errors[code] || 'Máy chủ AI chưa xử lý được thao tác. Hãy thử lại sau.'), {code});
}

export async function requestVactAi(action, {body, type, signal, mode} = {}) {
  const user = getCurrentUser();
  if (!user) throw apiError('unauthenticated');
  const token = await user.getIdToken();
  if (getCurrentUser() !== user) throw apiError('account-changed');
  const headers = {Authorization: 'Bearer ' + token};
  if (type) headers['Content-Type'] = type;
  const timeout = AbortSignal.timeout(action === 'recognize' && body !== undefined ? 55000 : 25000);
  const response = await fetch(worker + '/api/vact/' + action + (mode && mode !== 'convert' ? '?mode=' + mode : ''), {
    method: body === undefined ? 'GET' : 'POST',
    headers, body, cache: 'no-store',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  });
  const data = await response.json().catch(() => null);
  if (getCurrentUser() !== user) throw apiError('account-changed');
  if (!response.ok || !data?.ok) {
    throw apiError(data?.error || (response.status === 404 ? 'not-found' : 'ai-unavailable'));
  }
  return data.result;
}
