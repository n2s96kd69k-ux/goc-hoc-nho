# Dựng đề thi từ PDF

## Nguyên nhân

Lớp chữ của PDF có thể thiếu ánh xạ Unicode hoặc sắp theo thứ tự vẽ thay vì thứ tự đọc. Trải các glyph thành một chuỗi sẽ làm mất quan hệ không gian của phân số, số mũ và chỉ số. Bản cũ cho phép xem lại chuỗi đó khi Vision thất bại. PDF.js cũng được cấu hình bỏ qua một số ảnh nhúng lớn nên trang scan có thể mất hình trước khi gửi AI. JSON và Firestore lưu được dấu gạch chéo của LaTeX qua bộ tuần tự chuẩn. Mất ký hiệu xảy ra trước khâu lưu, rồi cách hiển thị bản chữ làm lỗi lộ ra trên giao diện.

## Đường đi của dữ liệu

1. Trình duyệt giữ PDF gốc, dùng PDF.js để render ảnh và dò bố cục. Vị trí từ lớp chữ giúp tìm vùng, xác định phần thi và thứ tự cột. Ảnh trang mới là nguồn gửi Vision.
2. Worker đọc ảnh theo nhóm nhỏ và trả cấu trúc phiên bản 3. Mỗi câu có vùng theo trang với tọa độ chuẩn hóa 0–1, các khối nội dung, khối riêng của A–D, điểm tin cậy tham khảo và cảnh báo. Kho nhận trắc nghiệm một hoặc nhiều đáp án, đúng/sai và điền đáp án. Khi có khóa độc lập và người tải chấp thuận, Claude hoặc Grok nhận ảnh và đối chiếu bản dựng. Kết quả đối chiếu chỉ ghi vấn đề và gợi ý, dữ liệu trích xuất giữ nguyên để người duyệt kiểm tra.
3. Trình duyệt dùng vùng được xác định để cắt trực tiếp từ PDF, lưu theo mã băm và gắn ảnh với câu, dữ kiện chung hoặc phương án. Ảnh ưu tiên PNG. Các giới hạn bộ nhớ, chất lượng nguồn và kích thước trên mỗi tệp có thể làm độ phân giải thực tế thấp hơn mức 300 DPI hoặc cần nén JPEG. Vùng đọc lại có thể được render ở DPI cao hơn.
4. Bản dựng có vấn đề giữ ảnh gốc để đối chiếu. Biên tập viên dùng KaTeX để kiểm tra công thức khi duyệt. Người quản trị phải chủ động bật chế độ luyện đề cho bộ đề. Worker chỉ cấp câu có bản dựng đã duyệt và ảnh được câu đó tham chiếu. Học sinh xem câu, làm từng câu hoặc thi thử, rồi nhận đáp án và lời giải sau khi chấm.
5. Cache máy chủ dựa trên hash ảnh, phiên bản schema, mô hình và phạm vi trang. Tiến độ trên trình duyệt gắn với tài khoản và hash file. Ảnh cắt được xử lý tối đa hai vùng cùng lúc. Nút đọc lại dùng ảnh trang, vùng phóng to và gọi đối chiếu lại nếu đã được phép.

## Tệp chính

- Xử lý ảnh và bố cục trong `js/research/pdf.js`, `js/research/pdf-drafts.js` và `js/research/pdf-import-content.js`.
- Lưu schema và ảnh trong `js/research/pdf-content.mjs`, `js/research/model.mjs` và `js/research/store-core.mjs`.
- Duyệt và hiển thị qua `js/research/bank-ai.js`, `js/research/scan-review.js`, `js/research/content-render.js`, `js/research/editors.js` và `js/research/import-ui.js`.
- Luyện đề và chấm bài trong `js/pages/practice.js`, `js/vact/practice-bank.js` và `worker/bank-practice.mjs`.
- Trích xuất, kiểm định và giới hạn ở `worker/research-bank-ai.mjs`, `worker/vact-ai.mjs`, `worker/tutor.mjs` và bundle `worker/worker.js`.
- Bộ render dùng KaTeX 0.16.47 kèm CSS và font WOFF2 trong dự án. Phần lớn dữ liệu cũ vẫn dùng adapter đọc trường trước đây. Dữ liệu phiên bản 3 nhập qua JSON quay về trạng thái cần duyệt.

## Kiểm tra và giới hạn

- `npm test` chạy kiểm tra schema, JSON, thứ tự bố cục, cache, đồng ý chuyển ảnh và đối chiếu giả lập.
- `npm run test:pdf-ui` dựng PDF mẫu với Chromium, kiểm tra trang scan 4100 × 4100, vị trí ảnh sau xoay, nhiều cột, parser KaTeX, hiển thị ảnh gốc và giao diện điện thoại. Lượt Vision trong fixture dùng phản hồi giả lập.
- Bộ kiểm thử Firestore và giao diện Nghiên Cứu kiểm tra câu đã nhập, ảnh vùng được lưu, duyệt trước khi chuyển sang Luyện thi, và từ chối đọc ảnh ngoài câu đã xuất bản.
- Trang mờ, font có ánh xạ sai, vùng hình cắt thiếu, công thức chưa đọc rõ, dữ kiện kéo qua nhiều cột/trang hoặc lượt đối chiếu thất bại cần duyệt thủ công. Ảnh gốc là căn cứ duyệt. Các PDF đã nhập theo luồng cũ cần quét lại để có vùng cắt và các khối mới.
