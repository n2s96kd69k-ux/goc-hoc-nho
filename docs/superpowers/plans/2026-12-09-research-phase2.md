# Bước 2 Nghiên Cứu

- Kế thừa bộ lọc, phân quyền, giao diện và truy xuất kho đề Bước 1. Kiểm tra migration Firebase và chạy hồi quy.
- Tạo mô hình đề xuất, các trạng thái nhiệm vụ, ba ngữ cảnh AI, cấu hình và ngân sách. Thêm kiểm thử schema, holdout, chi phí, hủy và lỗi nhà cung cấp.
- Dùng Firestore riêng cho nhiệm vụ, kết quả và phiên bản. Cho phép xuất và nhập thủ công theo từng vai trò.
- Nối các màn hình nhóm dạng bài, kho kiến thức, phương pháp, phản biện, hàng đợi và nhật ký.
- Dùng Workers cho API Claude, giới hạn chi phí và chỉ gọi máy chủ được phép. Dùng Mock Provider khi kiểm thử. Chạy kiểm thử trước khi đẩy main.
