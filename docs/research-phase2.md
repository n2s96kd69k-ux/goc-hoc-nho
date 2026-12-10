# Nghiên Cứu V-ACT, Bước 2

Quản trị viên có thể vào mục **Nghiên Cứu** hoặc **Quản lý → Huấn luyện AI**. Bước 2 lấy câu thuộc tập **Research** và ghi mã, phiên bản câu cùng phiên bản nhóm dữ kiện. Luồng bàn giao cần phiên bản [Firestore Rules](../firestore.rules) đi cùng mã nguồn.

## Cách dùng

1. Trong **Kho đề thi**, gán câu được phép dùng vào tập **Research**. Chọn từng câu, có thể qua nhiều bộ đề, rồi bấm **Nghiên cứu các câu đã chọn**. Có thể dùng mã câu từ các bộ đề khi tạo nhiệm vụ.
2. Trong **Bước 2 → Phân loại kiến thức**, tạo đường dẫn môn thi, chủ đề, kiến thức nền tảng, dạng bài và biến thể. Gắn mã câu hoặc mã kiến thức từ các kho. Để tách nhóm, tạo nhóm đích rồi chuyển các mã câu. Hợp nhất giữ lại nhóm nguồn dưới trạng thái lưu trữ. Các nhóm có thể cùng tham chiếu một câu.
3. Tạo nhiệm vụ, xem trước dữ liệu rồi đưa vào hàng đợi và bấm **Bắt đầu nghiên cứu**. Hệ thống lưu dạng bài từ kho đề hoặc nhóm đã chọn. Mỗi lô có từ một đến bốn câu và một trạng thái riêng. Nhiệm vụ có tối đa 60 câu và ba lượt. Tập Holdout và Validation nằm ngoài quy trình này.
4. Với chế độ thủ công, xuất gói nghiên cứu và gói giải độc lập cho hai phiên Claude riêng. Có thể nhập hai kết quả JSON theo bất kỳ thứ tự nào. Khi đủ cả hai, hệ thống mở gói phản biện chứa hai kết quả và nguồn đáp án. Với câu phụ thuộc ảnh, tải bản ảnh từ phần xem gói và đính kèm trong phiên phù hợp. Chỉ xuất gói khi có quyền sử dụng tài liệu với nhà cung cấp bên ngoài.
5. Khi phản biện chọn thực nghiệm, hệ thống lưu mỗi phương pháp đề xuất kèm kết quả phản biện và đưa phiên bản đó vào hàng đợi Bước 3. Quản trị viên có thể lưu kiến thức vào **Kho kiến thức nền tảng**. Mọi bản ghi phương pháp mới ở trạng thái **Đề xuất**. AI Tutor không đọc kho này.
6. Mở đề nghị trong [Phòng thực nghiệm Bước 3](research-phase3.md), cấu hình công thức, biến, miền, điều kiện, trường hợp biên, đối chứng, số mẫu và tiêu chí. Kế hoạch phản biện đi kèm đề nghị để đối chiếu khi cấu hình.

## Dữ liệu và chi phí

- Firestore bổ sung đường dẫn `research/phase2`, gồm `tasks`, `groups`, `knowledge`, `methods`, `experiments` và `logs`. Lịch sử nằm trong `versions`. Firestore kiểm tra quyền quản trị, nguồn Research, phiên bản, trạng thái nhiệm vụ và tham chiếu của hàng đợi.
- Worker quản lý `provider_cache` và `service` ở cùng đường dẫn. Hai collection này chỉ truy cập từ máy chủ. Worker kiểm tra quản trị, nguồn, trạng thái và ngân sách trước mỗi lần gọi.
- Yêu cầu API chỉ gửi khi quản trị viên bấm chạy và xác nhận ngân sách. Mỗi thời điểm có tối đa một phiên gọi AI. Nếu timeout và chưa nhận số liệu, khoản dự phòng được giữ trong ngân sách. Nhật ký phân biệt phí dự phòng, phí từ token thực tế và kết quả lấy từ cache.
- Phiên API gửi dữ kiện văn bản, công thức và định danh tệp. Ảnh tải riêng trong chế độ thủ công. Ước tính token trên giao diện là dự phòng, chi phí thực tế dựa trên số token do nhà cung cấp trả về và bảng giá đã cấu hình.

## Cấu hình Worker

Chạy `npm run build:worker` để tạo `worker/worker.js`. Phát hành Worker hiện có và cập nhật Firestore Rules của đúng dự án. Các biến Firebase hiện có tiếp tục được dùng.

Chọn API của Bước 2 trong **Quản lý → API AI → API dùng trong Nghiên Cứu**. Với TeamSoclo, nhập giá theo model đã lưu. Các biến dưới đây hỗ trợ cấu hình Claude cũ và giới hạn chung.

| Biến | Nội dung |
| --- | --- |
| `RESEARCH_CLAUDE_KEY` | Secret của Worker, không lưu ở trình duyệt hoặc trong repo |
| `RESEARCH_CLAUDE_MODEL` | Mã mô hình Claude được cho phép |
| `RESEARCH_CLAUDE_BASE_URL` | Tùy chọn, chỉ chấp nhận `https://api.anthropic.com/v1/messages` |
| `RESEARCH_INPUT_USD_PER_MTOK` | Giá USD trên một triệu token đầu vào của mô hình |
| `RESEARCH_OUTPUT_USD_PER_MTOK` | Giá USD trên một triệu token đầu ra của mô hình |
| `RESEARCH_MAX_TOKENS` | Tùy chọn, mặc định 1.800, tối đa 4.000 |
| `RESEARCH_TIMEOUT_MS` | Tùy chọn, mặc định 18.000, tối đa 25.000 |

Thiếu cấu hình hợp lệ thì dùng chế độ thủ công. Đường gọi API được kiểm thử với phản hồi giả từ nhà cung cấp.

## Chuẩn bị Bước 3

Cần chọn phương pháp có phiên bản ổn định, miền đầu vào và tiêu chí thành công rõ ràng. Giữ tập Holdout độc lập đến giai đoạn kiểm định. Dữ liệu hàng đợi là đề nghị thực nghiệm và trạng thái của nó là `WAITING`.
