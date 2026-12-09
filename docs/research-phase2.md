# Nghiên Cứu V-ACT, Bước 2

Quản trị viên có thể vào mục **Nghiên Cứu** hoặc **Quản lý → Huấn luyện AI**. Kho đề ở Bước 1 vẫn dùng cấu trúc cũ. Bước 2 lấy câu thuộc tập **Research** và ghi mã, phiên bản câu cùng phiên bản nhóm dữ kiện. Chưa xác minh trạng thái của Firestore Rules trên dự án thật trong phiên phát triển này.

## Cách dùng

1. Trong **Kho đề thi**, gán câu được phép dùng vào tập **Research**. Chọn từng câu, có thể qua nhiều bộ đề, rồi bấm **Nghiên cứu các câu đã chọn**. Có thể dùng mã câu từ các bộ đề khi tạo nhiệm vụ.
2. Trong **Bước 2 → Phân loại kiến thức**, tạo đường dẫn môn thi, chủ đề, kiến thức nền tảng, dạng bài và biến thể. Gắn mã câu hoặc mã kiến thức từ các kho. Để tách nhóm, tạo nhóm đích rồi chuyển các mã câu. Hợp nhất giữ lại nhóm nguồn dưới trạng thái lưu trữ. Các nhóm có thể cùng tham chiếu một câu.
3. Tạo nhiệm vụ, xem trước dữ liệu rồi đưa vào hàng đợi và bấm **Bắt đầu nghiên cứu**. Mỗi lô có từ một đến bốn câu và một trạng thái riêng. Nhiệm vụ có tối đa 60 câu và ba lượt. Tập Holdout và Validation nằm ngoài quy trình này.
4. Với chế độ thủ công, mở gói của vai trò hiện tại, dùng phiên Claude riêng và nhập kết quả JSON. Khi câu phụ thuộc ảnh, tải bản ảnh từ phần xem gói và đính kèm trong phiên phù hợp. Phiên giải độc lập dùng đề gốc. Phiên phản biện nhận hai kết quả trước và nguồn đáp án. Chỉ xuất gói khi có quyền sử dụng tài liệu với nhà cung cấp bên ngoài.
5. Xem kết quả trong nhiệm vụ hoặc trung tâm phản biện. Lưu đề xuất vào **Kho kiến thức nền tảng** hoặc **Kho phương pháp giải**, rồi chỉnh sửa để tạo phiên bản. Mọi bản ghi ở trạng thái **Đề xuất**. AI Tutor không đọc kho này.
6. Khi phản biện đề nghị thực nghiệm, mở phương pháp đã lưu và bấm **Đưa vào hàng đợi**. Điền công thức, biến, miền, điều kiện, trường hợp biên, phản ví dụ, đối chứng, số mẫu và tiêu chí. Hàng đợi lưu đầu vào theo phiên bản phương pháp để [Phòng thực nghiệm Bước 3](research-phase3.md) sử dụng.

## Dữ liệu và chi phí

- Firestore bổ sung đường dẫn `research/phase2`, gồm `tasks`, `groups`, `knowledge`, `methods`, `experiments` và `logs`. Lịch sử nằm trong `versions`. Firestore kiểm tra quyền quản trị, nguồn Research, phiên bản, trạng thái nhiệm vụ và tham chiếu của hàng đợi.
- Worker quản lý `provider_cache` và `service` ở cùng đường dẫn. Hai collection này chỉ truy cập từ máy chủ. Worker kiểm tra quản trị, nguồn, trạng thái và ngân sách trước mỗi lần gọi.
- Yêu cầu API chỉ gửi khi quản trị viên bấm chạy và xác nhận ngân sách. Một phiên Claude được phép chạy tại một thời điểm. Worker không tự động gọi lại nhà cung cấp. Nếu timeout và chưa nhận số liệu, khoản dự phòng được giữ trong ngân sách. Nhật ký phân biệt phí dự phòng, phí từ token thực tế và kết quả lấy từ cache.
- Phiên Claude API hiện gửi dữ kiện văn bản, công thức và định danh tệp. Ảnh tải riêng trong chế độ thủ công. Ước tính token trên giao diện là dự phòng, chi phí thực tế dựa trên số token do nhà cung cấp trả về và bảng giá đã cấu hình.

## Cấu hình Worker

Chạy `npm run build:worker` để tạo `worker/worker.js`. Phát hành Worker hiện có và cập nhật Firestore Rules của đúng dự án. Các biến Firebase hiện có tiếp tục được dùng.

| Biến | Nội dung |
| --- | --- |
| `RESEARCH_CLAUDE_KEY` | Secret của Worker, không lưu ở trình duyệt hoặc trong repo |
| `RESEARCH_CLAUDE_MODEL` | Mã mô hình Claude được cho phép |
| `RESEARCH_CLAUDE_BASE_URL` | Tùy chọn, chỉ chấp nhận `https://api.anthropic.com/v1/messages` |
| `RESEARCH_INPUT_USD_PER_MTOK` | Giá USD trên một triệu token đầu vào của mô hình |
| `RESEARCH_OUTPUT_USD_PER_MTOK` | Giá USD trên một triệu token đầu ra của mô hình |
| `RESEARCH_MAX_TOKENS` | Tùy chọn, mặc định 1.800, tối đa 4.000 |
| `RESEARCH_TIMEOUT_MS` | Tùy chọn, mặc định 18.000, tối đa 25.000 |

Thiếu cấu hình hợp lệ thì dùng chế độ thủ công. Adapter Claude có kiểm thử bằng phản hồi giả và Mock Provider. Việc chạy Claude thật cần kiểm tra riêng sau khi có quyền truy cập và ngân sách.

## Chuẩn bị Bước 3

Cần chọn phương pháp có phiên bản ổn định, miền đầu vào và tiêu chí thành công rõ ràng. Giữ tập Holdout độc lập đến giai đoạn kiểm định. Dữ liệu hàng đợi là đề nghị thực nghiệm và trạng thái của nó là `WAITING`.
