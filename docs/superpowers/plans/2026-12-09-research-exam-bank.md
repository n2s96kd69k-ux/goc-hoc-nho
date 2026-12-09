# Kế hoạch kho đề Nghiên Cứu giai đoạn 01

> Dùng Superpowers Executing Plans để triển khai và Verification Before Completion để đối chiếu với prompt (2).txt.

**Mục tiêu** — Quản trị viên xây dựng, kiểm định và xuất kho đề từ dữ liệu thật.

**Kiến trúc** — Giao diện JavaScript thuần, Firebase Auth, Firestore và PDF.js có sẵn. Tái sử dụng một giao diện kho đề từ hai đường vào. Dữ liệu nằm dưới `research/phase1`. Tệp gốc được chia thành từng phần nhỏ và lưu theo mã SHA-256. Các thao tác nhập và sửa liên quan đến nhiều bản ghi dùng giao dịch.

- [x] **Dữ liệu và phân quyền** — Thêm mô hình ở `js/research/model.mjs`, API kho ở `js/research/store.js`, Firestore rules và kiểm thử. Kiểm tra lưu lịch sử, khôi phục, trùng lặp, xung đột phiên bản và giới hạn tệp.
- [x] **Giao diện kho** — Nối `js/main.js` và `js/pages/admin.js` với kho đề. Hiện số liệu thật, danh sách theo trang, trình sửa nhóm/câu hỏi, phân loại, xác minh và thùng rác. Dùng PDF.js để xem trước và cắt vùng, dùng JSON để xem trước, xác nhận và xuất kèm dữ kiện.
- [x] **Bàn giao** — Chạy đủ 12 tình huống trong prompt, gồm quyền truy cập trực tiếp và các bộ kiểm thử hiện có. Báo cáo tên tệp, sơ đồ dữ liệu, giới hạn nhập và tình trạng triển khai.

Tập Validation và Holdout chỉ nhận câu đã xác minh. Câu trùng hoặc cùng cấu trúc được giữ lại và bị chặn khi phân vào các tập khác nhau. Mỗi lần sửa giữ bản trước trong lịch sử. Luồng Luyện thi và AI giải bài hiện tại được giữ nguyên.
