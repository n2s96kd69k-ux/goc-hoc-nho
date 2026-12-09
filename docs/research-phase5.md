# Bước 5 — AI Tutor V-ACT

Mở **Luyện thi → AI Tutor** để gõ đề hoặc nhập LaTeX. Khi đã mở PDF hoặc ảnh trên bảng nháp, dùng **Khoanh vùng → Mở trong AI Tutor**. Ảnh và vùng cắt được giữ trong trình duyệt. Có thể dùng nhận dạng chữ trên thiết bị hoặc tự chép rồi xác nhận. Với câu dùng đoạn văn, bảng hoặc hình chung, nhập phần dữ kiện đi kèm trước khi gửi. Nút Giải bài, Kiểm tra và nhận dạng nét bút sẵn có tiếp tục hoạt động ở menu bảng nháp.

AI Tutor có chế độ **Từ gốc**, **Giải chuẩn**, **Giải nhanh**, **Gợi ý**, **Kiểm tra bài làm** và **Giáo viên**. Lịch sử của tài khoản cho phép mở lại đề, ghi chú riêng, đánh dấu luyện lại, xóa mục và báo cáo lời giải. Chế độ không kết nối vẫn có bộ giải cho dạng bài được hỗ trợ trong trình duyệt. Bản giải cục bộ báo khi kho tri thức chưa thể kết nối. Chức năng tài khoản, phản hồi và truy xuất kho chuẩn dùng Worker.

## Luồng xử lý

1. Chuẩn hóa đề, giữ riêng văn bản gốc, bản nhận dạng, LaTeX, dữ kiện chung, các lựa chọn và bài làm. Câu lấy từ ảnh cần xác nhận. Trường hợp có nhiều cách hiểu hoặc sai khác giữa đề và LaTeX trả về trạng thái giới hạn.
2. Nhận diện dạng bài bằng quy tắc tiếng Việt và cấu trúc toán. Truy xuất từ khóa, kết hợp điểm BM25, metadata, ký hiệu và quan hệ phụ thuộc. Mỗi mục giữ công thức cùng điều kiện và giới hạn. Chuẩn hóa Unicode và dấu tiếng Việt riêng cho tìm kiếm.
3. Đọc phiên bản đang có hiệu lực từ `research/phase4/active` và `registry`. Quy tắc hiệu lực dùng chung với Bước 4, bao gồm kiến thức tiên quyết và dấu Holdout đã lộ. Điều kiện được phân thành APPLICABLE, NOT_APPLICABLE và UNKNOWN. Chỉ trường hợp APPLICABLE được chọn như phương pháp áp dụng. Các trường hợp UNKNOWN có thể xuất hiện ở phần kiến thức liên quan, kèm điều kiện cần đối chiếu.
4. Dùng bộ giải xác định khi đủ dữ kiện. Có thể xuất gói prompt giới hạn cho Claude thủ công, hoặc dùng nhà cung cấp đang cấu hình nếu chủ hệ thống bật quyền và người dùng xác nhận cho yêu cầu đó. Backend kiểm tra JSON và đối chiếu đáp án trong miền hỗ trợ. Gợi ý tránh xuất lời giải hoặc ví dụ tiết lộ đáp án.
5. Worker kiểm tra lại hiệu lực trước khi trả lời hoặc lưu. Kho chỉ mục BM25 dựng từ nguồn đang có hiệu lực theo yêu cầu. Lịch sử tự báo và ẩn nội dung lời giải bị ảnh hưởng khi phiên bản nguồn mất hiệu lực. Nhật ký kỹ thuật chỉ ghi metadata. Phản hồi do học sinh gửi mới chuyển một bản đề, lời giải và nguồn cho quản trị viên xem xét.

## Kiểm chứng và phạm vi toán

Bộ giải xác định hỗ trợ phép tính hữu tỉ, phương trình bậc nhất một ẩn có nghiệm duy nhất, đạo hàm đa thức, đạo hàm và tập xác định của căn bậc hai trên biểu thức bậc nhất. Các biểu thức tổ hợp và xác suất nhị thức dùng dạng `comb(n,k)` và `binomial(n,k,p)`. Bài làm có đáp án tương đương có thể được công nhận ở mức kết quả. Những bước không đối chiếu được giữ trạng thái chưa kết luận. Các bài cần hình học, dữ liệu chung hoặc công thức vượt phạm vi có thể chỉ hiển thị gợi ý kiểm tra đề và tri thức liên quan.

Từ một lời giải trên máy chủ, có thể tải tệp kiểm chứng, chạy Python rồi nhập báo cáo.

    python -m pip install -r research_engine/requirements.txt
    python -m research_engine verify-tutor cau-hoi.json --output kiem-chung.json

Python dùng bộ phân tích và môi trường tiến trình cô lập của Bước 3 để kiểm tra trực tiếp từ đề đã xác nhận. Báo cáo có nguồn LOCAL_PYTHON và mức đảm bảo UNVERIFIED. SHA-256 dùng để gắn báo cáo với đúng đề, đáp án, miền và cờ dữ kiện. Worker ghi riêng báo cáo nhập và kết quả kiểm tra của chính nó. Hệ thống không dùng một lần kiểm tra kết quả để xác nhận toàn bộ lập luận.

## Quản trị và kết nối

Mở **Quản lý → AI Tutor** để xem phiên bản tri thức hiệu lực, chẩn đoán nhận diện và chọn phương pháp, nhật ký, các dạng bài thiếu, số liệu dùng kiến thức, hạn mức và phản hồi đã gửi. Quản trị viên có thể chuyển phản hồi về nguồn kiến thức sang hàng đợi kiểm định của Bước 4. Xử lý phản hồi chưa làm thay đổi trạng thái phê duyệt.

Kết nối mặc định tắt. Để bật sau này, chủ hệ thống chọn nhà cung cấp và lưu khóa bằng cơ chế backend hiện có trong **Quản lý → AI nhận dạng chữ**. Ở **AI Tutor**, nhập mô hình tương thích của nhà cung cấp, giới hạn token, thời hạn, khung giá và ngân sách. Chế độ Tutor sử dụng cùng khóa đã cấu hình, hạn mức riêng, giới hạn yêu cầu đồng thời và một lần gọi cho mỗi lượt xử lý. Cấu hình và hướng dẫn bổ sung cho prompt được lưu theo phiên bản. Với Claude, nhập tên mô hình được phép trong cấu hình Tutor. Chế độ thủ công cho quản trị viên không cần cấu hình kết nối.

Bộ kiểm thử quản trị sử dụng ca kỹ thuật riêng để so sánh đường bộ giải với đường bộ giải cộng truy xuất. Kiểm thử adapter dùng Mock Provider để kiểm tra timeout, schema, giới hạn chi phí và đổi hiệu lực khi đang xử lý. Chưa có phép đo chất lượng trên nhà cung cấp thật. Ranh giới API truy xuất ngữ nghĩa được mô tả trong mô-đun truy xuất để có thể bổ sung embedding và lập chỉ mục có phiên bản khi có hạ tầng.

## Dữ liệu và tích hợp Bước 6

| Đường dẫn | Nội dung |
| --- | --- |
| `research/phase4/active`, `registry`, `holdoutExposures` | Nguồn tri thức hiệu lực dùng chung với Bước 4 |
| `users/{uid}/tutorLessons` | Đề, bản nhận dạng, lời giải, nguồn, chế độ, ghi chú riêng, đánh dấu luyện lại, lần làm, lỗi quan sát và thông tin kiểm chứng |
| `users/{uid}/tutorPrivate` | Giới hạn theo tài khoản và trạng thái yêu cầu đang chạy |
| `tutor/control` | Cấu hình, lịch sử cấu hình, ngân sách, số liệu kỹ thuật, phản hồi và đề xuất dạng bài |
| `research/phase4/tutorReview` | Yêu cầu kiểm định lại bằng mã phiên bản tri thức |

Hợp đồng đọc qua Worker định danh `responseId`, `questionId`, chế độ, dạng bài, mã phiên bản, `workAssessment`, `verification`, `attempt`, `previousId`, `afterGuidance` và `mistake`. Tiến độ chỉ phản ánh lượt đã ghi nhận và kết quả quan sát được. Phần cá nhân hóa đầy đủ thuộc Bước 6.

Mã giao diện ở `js/vact/tutor*.js` và `css/vact-tutor.css`. Truy xuất, bộ giải và schema ở `worker/tutor-model.mjs`. Phân quyền, điều phối và lưu dữ liệu ở `worker/tutor.mjs` và Firestore Rules. Bộ kiểm chứng cục bộ ở `research_engine/tutor.py`.

## Phát hành và kiểm thử

Dùng `npm run build:worker`, sau đó phát hành `worker/worker.js` lên Worker đang dùng và áp dụng `firestore.rules` vào Firebase của dự án. GitHub Pages phục vụ giao diện. [Hướng dẫn triển khai Worker](../worker/README.md)

Chạy `npm test`, `npm run test:rules`, `npm run test:ui`, `npm run test:quality-ui`, `npm run test:research-ui`, `npm run test:tutor-ui` và `python -m pytest -q`. Đặt `RESEARCH_PYTHON` để kiểm thử nhập báo cáo thực do Python tạo trong Firestore Emulator. Kiểm thử không cần AI API hoặc embedding.
