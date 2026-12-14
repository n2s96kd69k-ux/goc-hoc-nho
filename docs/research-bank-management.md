# Quản lý kho đề và AI giải đề

## Mở và quản lý bộ đề

Trong **Nghiên Cứu → Kho đề thi**, bấm **Mở bộ đề** để tải danh sách câu theo mã bộ đề. Nút mở PDF nguồn được đặt riêng. Khi chuyển sang bộ đề khác, danh sách dùng lại trang đầu và phạm vi của bộ đề vừa chọn. Bảng câu hỏi hiển thị lỗi tải và thao tác thử lại.

Thanh công cụ dưới **Bộ lọc** luôn hiển thị tổng số câu và số đã chọn. **Chọn tất cả** lấy câu qua mọi trang của bộ đề đang mở hoặc của mọi bộ đề đang hoạt động trong chế độ **Xem mọi bộ đề**. **Xóa các câu đã chọn** chuyển các câu được tích vào thùng rác. **Xóa tất cả câu hỏi** chuyển toàn bộ câu trong phạm vi hiện tại, kể cả các câu ngoài bộ lọc. Hộp thoại ghi số câu và phạm vi, đồng thời yêu cầu đánh dấu xác nhận khi xóa toàn kho. Thùng rác hỗ trợ khôi phục từng câu và các câu đã chọn. Bộ đề và PDF nguồn vẫn truy cập được sau khi chuyển câu vào thùng rác.

Ngân hàng hiện dùng quyền quản trị chung với các bộ đề cũ. Nếu một bộ đề có `owner_uid`, Firestore kiểm tra chủ bộ đề hoặc chủ hệ thống khi đưa câu vào thùng rác và khôi phục. Mã bộ đề của câu là bất biến. Mỗi giao dịch kiểm tra lại mã, phiên bản và trạng thái trước khi thay đổi câu, lịch sử, chỉ mục và thống kê.

Trong danh sách **Bộ đề thi**, nút **Xóa bộ đề** chuyển đề vào **Thùng rác bộ đề**. Khôi phục bộ đề sẽ mở lại các câu vẫn thuộc đề. **Xóa vĩnh viễn** trong thùng rác xóa bộ đề, câu hỏi, nhóm dữ kiện và lịch sử của các bản ghi đó. Trong **Thùng rác câu hỏi**, có thể xóa riêng từng câu hoặc các câu đã chọn. Kho tệp tiếp tục giữ PDF và ảnh mà các bản ghi khác có thể đang dùng.

Triển khai `worker/worker.js` và Publish `firestore.rules` để bật thao tác xóa vĩnh viễn. Worker xác minh quyền, chỉ bắt đầu với bản ghi đã vào thùng rác và xóa theo từng giao dịch. Firestore khóa thao tác khôi phục khi quá trình đã bắt đầu. Nếu kết nối gián đoạn, mở lại thùng rác và chọn **Tiếp tục xóa vĩnh viễn**.

## AI giải câu hỏi

Khi đã bật lịch Cron quét trên Worker, **Theo dõi tác vụ AI** cho phép xem tác vụ đã lưu, tạm dừng, tiếp tục, thử lại phần lỗi và mở kết quả đang có. Chế độ ưu tiên hoàn thành giảm nhóm ba trang xuống nhóm nhỏ hơn, sau đó dùng ảnh vùng hoặc câu hỏi nhận diện được nếu lượt trước bị lỗi. Việc giải, kiểm chứng đáp án và phân loại dùng checkpoint riêng của câu. Trang còn thiếu hoặc chưa chắc chắn được đánh dấu **Cần duyệt**, kèm ảnh gốc. [Cấu hình triển khai](../worker/README.md#tác-vụ-quét-pdf--word)

**Quét PDF / Word bằng GPT** có tùy chọn tự động giải để trống theo mặc định. Mở tùy chọn để chọn lời giải chi tiết, đối chiếu độc lập, phân loại hoặc độ khó. Người dùng xác nhận gửi dữ liệu tới các nhà cung cấp đã cấu hình trước khi gọi Solver. Với PDF có cấu trúc, câu được chọn đưa vào hàng đợi sau khi bản dựng đủ dữ kiện, công thức hợp lệ và người duyệt đã đối chiếu.

Từ bộ đề đã mở, quản trị viên có thể giải một câu, các câu đã chọn hoặc toàn bộ các câu chưa có đáp án. Kiểm chứng lại và tạo lại lời giải là thao tác riêng. Hàng đợi tuần tự hiển thị tiến độ và cho phép dừng, tiếp tục hoặc thử lại. Câu còn lỗi công thức, mất dữ kiện hoặc thiếu tệp ảnh cần được sửa trước.

Solver và bộ kiểm chứng chạy qua Worker riêng với quá trình trích xuất PDF. Bộ kiểm chứng giải từ nguồn đề thay vì xem lời giải của Solver. Hệ thống dùng đáp án chính thức khi đề cung cấp. Đáp án, lời giải và ghi chú do AI tạo được lưu riêng. Chênh lệch sau lượt đối chiếu lại được đánh dấu cần duyệt. Bài luyện đề chỉ chấm dựa trên đáp án chính thức, đáp án do người biên tập xác minh hoặc đáp án AI đã khớp qua đối chiếu độc lập.

Quét cả những trang chứa bảng đáp án để ghép các đáp án đã đối chiếu độc lập với số câu duy nhất trong PDF. Người duyệt kiểm tra thêm khi số câu bị trùng, đáp án mâu thuẫn hoặc vùng ảnh chưa đọc rõ. Đề gốc vẫn có thể mở từ bộ đề để đối chiếu.

Các mô hình dùng cấu hình trong **Quản lý → API AI**. Nhật ký thao tác, hạn mức và cache ở phía Worker. Solver xử lý tối đa hai tác vụ đồng thời trên toàn hệ thống. `RESEARCH_BANK_SOLVE_DAILY_CALLS` đặt hạn mức số lượt nhà cung cấp trong ngày, mặc định 120. Kết quả được liên kết với dấu vân tay nội dung để tránh dùng lại lời giải nếu câu, ảnh hoặc nhóm dữ kiện thay đổi.
