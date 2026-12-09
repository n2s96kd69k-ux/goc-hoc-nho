# Kho đề Nghiên Cứu

Giai đoạn 01 cung cấp dữ liệu đầu vào cho nghiên cứu. Quản trị viên mở **Nghiên Cứu** ở thanh bên hoặc **Quản lý → Huấn luyện AI**. Hai đường vào dùng chung dữ liệu. Các khu vực nghiên cứu phương pháp và hàng đợi được mô tả trong [hướng dẫn Bước 2](research-phase2.md).

## Quy trình sử dụng

1. Tạo bộ đề và nhập thông tin nguồn. Chỉ đưa vào kho những tài liệu bạn được phép lưu và sử dụng.
2. Chọn **Thêm câu hỏi**, **Nhập JSON** hoặc **Nhập PDF**. PDF có lớp văn bản hỗ trợ kéo chọn vùng để lấy chữ. Bản scan có thể lưu vùng ảnh và nhập nội dung thủ công.
3. Tạo nhóm khi nhiều câu dùng chung đoạn văn, hình hoặc bảng. Nhập công thức bằng LaTeX. Bảng có thể nhập ở dạng văn bản phân cách bằng tab hoặc đính kèm dưới dạng ảnh.
4. Xem nguồn câu nghi trùng, sửa phân loại và xác minh đáp án. Dùng bộ lọc và chọn nhiều câu để phân loại hoặc xuất cùng lúc.
5. Chỉ gán câu đã xác minh vào **Validation** hoặc **Holdout**. Hệ thống kiểm tra các câu trùng và biến thể số trước khi lưu. Quản trị viên xem lại các trường hợp nghi trùng.

## Cấu trúc Firestore

Đường dẫn gốc là `research/phase1`.

| Collection | Nội dung |
| --- | --- |
| `exam_sets` | Thông tin bộ đề, nguồn, tài liệu gốc và trạng thái lưu trữ hoặc xóa mềm |
| `questions` | Nội dung, đáp án, xác minh, phân loại, mã băm và tham chiếu đến bộ đề hoặc nhóm |
| `question_groups` | Văn bản, công thức, bảng và tệp dùng chung |
| `categories` | Đường dẫn môn học, chủ đề, chuyên đề và dạng bài |
| `attachments` | Siêu dữ liệu tệp theo SHA-256. Các phần byte nằm trong `parts` |
| `families`, `hashes` | Đếm các câu theo cấu trúc, nội dung và nguồn để phát hiện trùng và giữ cùng tập dữ liệu |
| `statistics`, `breakdowns` | Thống kê kho và số lượng theo môn, chuyên đề hoặc nguồn |
| `operations` | Biên nhận giao dịch để thử lại mà không tạo câu trùng |

Các bản ghi có thể sửa lưu bản trước dưới collection con `versions`. Tệp gốc và phiên bản đã lưu chỉ cho phép tạo một lần. Người dùng thường, khách và tài khoản quản trị bị khóa không có quyền đọc hay ghi các đường dẫn của kho.

## Giới hạn nhập và sao lưu

- PDF tối đa 5 MiB mỗi tệp. Ảnh PNG, JPEG và WebP tối đa 1 MiB mỗi tệp.
- JSON tối đa 22 MiB và 1.000 câu mỗi lượt. Giao dịch lớn được chia thành từng phần có biên nhận. Nếu gặp lỗi sau khi đã lưu một phần, giữ bản xem trước và thử lại cùng lượt để tiếp tục.
- Chỉnh nội dung nhóm dữ kiện cập nhật đồng thời các câu đang liên kết, tối đa 80 câu trong một giao dịch.
- Xuất bộ đề JSON kèm nhóm dữ kiện, câu đang hoạt động và tệp gốc. Muốn khôi phục câu hoặc bộ đề đã xóa mềm, dùng thùng rác trong kho.
- Tìm kiếm theo từ khóa bỏ dấu tiếng Việt. Khi lọc nhiều tiêu chí, mỗi trang đọc một nhóm bản ghi từ Firestore. Có thể dùng **Trang sau** khi trang hiện tại chưa có mục phù hợp.

## Kiểm thử và xuất bản

- `npm test`
- `npm run test:rules`
- `npm run test:research-ui`
- `npm run test:ui` và `npm run test:quality-ui`

Bài kiểm thử Firestore dùng dự án giả lập `demo-goc-hoc-nho`. Bài kiểm thử Chromium nạp PDF và JSON kiểm thử, đối chiếu lưu trữ trên emulator rồi thử lại sau khi tải lại trang. Có thể đặt `CHROMIUM_PATH` để dùng Chromium cài sẵn.

GitHub Pages của Góc Học Nhỏ phát hành từ `main`. Cần áp dụng `firestore.rules` bằng tài khoản có quyền với dự án thật `goc-hoc-48ad4` trước khi đưa giao diện kho lên web. Phần thay đổi Firestore thêm đường dẫn Nghiên Cứu.
