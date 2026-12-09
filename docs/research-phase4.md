# Trung tâm kiểm định V-ACT

Mở **Nghiên Cứu → Bước 4 — Trung tâm kiểm định** hoặc **Quản lý → Huấn luyện AI → Bước 4**. Màn hình sử dụng số liệu của dự án. Có thể kiểm định và phê duyệt bằng đánh giá thủ công, báo cáo Python và bằng chứng do quản trị viên đối chiếu.

## Chuẩn bị và xem hồ sơ

1. Trong Bước 3, nhập báo cáo và mở kết quả **Vượt tiêu chí**. Nút **Mở hàng đợi Bước 4** dẫn tới đề nghị tương ứng. Với nội dung cần kiểm định thủ công, mở phương pháp ở Bước 2 và chọn **Kiểm định thủ công**. Cần liên kết phương pháp với dạng bài và nguồn đề Bước 1.
2. Mở hồ sơ, kiểm tra công thức, lập luận, miền áp dụng, các trường hợp đặc biệt, phản ví dụ và cách dạy từ nền tảng. Tạo **phiên bản phương pháp mới ở Bước 2** khi sửa công thức hoặc nội dung phương pháp. Các phiên bản đã công nhận nằm trong Kho kiến thức chuẩn.
3. Với báo cáo Python, đối chiếu và chạy lại gói hoặc kiểm tra độc lập. Ghi nhận bằng chứng **HUMAN_REVIEWED** kèm phạm vi, cách đối chiếu và đúng SHA-256 của báo cáo. Báo cáo nhập từ CLI mang nhãn **LOCAL · UNVERIFIED**. Tại hồ sơ kiểm định, dùng cùng biểu thức đã thử trong gói Python.
4. Xuất gói phản biện để dùng riêng trong Claude hoặc gửi cho người phản biện. Dán JSON theo mẫu trong gói. Kết quả có nguồn **CLAUDE_MANUAL** hoặc **HUMAN**. Gói tự động chỉ chứa nội dung phương pháp, tiêu chí, số liệu và phản ví dụ ngoài Holdout theo danh sách trường được phép. Giữ nội dung Holdout ở trong phần đánh giá nội bộ.
5. Chọn tối thiểu hai họ câu Holdout đã xác minh, gồm một ca áp dụng và một ca tương tự nhưng nằm ngoài phạm vi. Ghi rõ phương pháp để nhận diện, xử lý biến thể, tránh áp dụng nhầm, rồi nhập đáp án và giải thích từng ca. Worker đối chiếu đáp án với Bước 1. Nếu tiết lộ bài để nghiên cứu lại, dùng **Đánh dấu đã lộ**. Các câu cùng họ hoặc cùng dấu vân tay nội dung sẽ mất điều kiện dùng làm Holdout.
6. Chấm điểm theo trọng số hồ sơ. Khi một tiêu chí chưa được đánh giá, để trống. Dùng **Đủ điều kiện xét duyệt**, rồi quản trị viên ra quyết định riêng với lý do. Có thể từ chối, trả về Bước 2 hoặc yêu cầu Bước 3 chạy bổ sung.

Để xem yêu cầu Bước 4 từ Bước 2, mở phương pháp và chọn **Phản hồi kiểm định Bước 4**. Tại Bước 3, mở **Yêu cầu thực nghiệm lại** để dùng lại cấu hình hợp lệ, đổi seed và chạy lại các phản ví dụ có thể xuất.

## Cổng kiểm định

| Cổng | Điều kiện chính |
| --- | --- |
| Toàn vẹn | Phiên bản và dấu vân tay nội dung; câu, nhóm dữ kiện và nhiệm vụ nguồn; gói và báo cáo đúng mã |
| Toán học | Công thức, lập luận, điều kiện, nghiệm và phản ví dụ; tuyên bố tổng quát cần có chứng minh được dẫn chiếu |
| Phạm vi | Dạng bài, kiến thức tiên quyết, điều kiện, ngoại lệ, dấu hiệu nhầm và cách thay thế |
| Thực nghiệm | Gói và báo cáo hợp lệ, đối chứng độc lập, độ bao phủ và bằng chứng người kiểm định đối chiếu; có nhánh bằng chứng thủ công |
| Holdout | Hai họ câu độc lập trở lên, kiểm tra đáp án và phạm vi, lọc ca đã lộ |
| Phản biện | Kết quả nhập đúng schema, có nguồn, người phản biện, nhận xét, kết luận và các thiếu sót đã xử lý |
| Sư phạm và thực tiễn | Giải từ nền tảng, giải chuẩn, ví dụ, giải thích; hướng dẫn máy tính cần dòng máy và nguồn quy chế |

Thang điểm mặc định là 30, 20, 15, 15, 10, 10. Điểm và trọng số gắn với hồ sơ. Thay đổi cấu hình tạo phiên bản thang điểm mới cho các hồ sơ tạo sau đó. Xếp hạng S, A, B, C, D chỉ có khi đủ tiêu chí. Hồ sơ có phản ví dụ hoặc thiếu bằng chứng sẽ bị chặn ở các cổng tương ứng dù điểm cao.

## Mô hình lưu trữ và quyền

Worker hiện có tiếp nhận POST tại **/api/research/validation**. Firebase ID token xác định người dùng và quyền quản trị được đọc trong giao dịch. Firestore Rules chặn truy cập trực tiếp vào Bước 4. Các thao tác phê duyệt, lịch sử, phát hành, trả về và thu hồi đi qua một giao dịch Firestore có phiên bản kỳ vọng, kể cả khi nhiều người cùng thao tác.

| Dưới `research/phase4` | Vai trò |
| --- | --- |
| `records`, `history` | Hồ sơ theo mã phương pháp và phiên bản bất biến, lịch sử từng lần sửa |
| `registry`, `active` | Phiên bản chuẩn, khóa chọn bản đang có hiệu lực, và phụ thuộc vào mã phiên bản chuẩn |
| `evidence`, `scoreVersions`, `settings` | Hồ sơ bằng chứng khi phê duyệt và cấu hình chấm điểm có phiên bản |
| `holdoutExposures` | Dấu vân tay của nội dung và họ câu đã bị lộ |
| `returns`, `audit` | Đề nghị cho Bước 2 hoặc 3 và sự kiện ghi nhận quyết định |

Bước 4 đọc hàng đợi `research/phase3/reviews` hiện có. Tạo hồ sơ lần đầu theo yêu cầu và liên kết với chứng từ Bước 3, kho phương pháp Bước 2 và đề nguồn Bước 1. Không cần chạy chuyển đổi cho dữ liệu đã lưu. Hồ sơ phương pháp sửa hoặc thử lại luôn kiểm tra đúng phiên bản nguồn. Trường hợp thiếu phân loại hoặc chứng từ cũ cần quản trị viên hoàn thiện ở bước nguồn.

Khi đình chỉ, thu hồi hoặc thay thế, gỡ quyền xuất ngay trong giao dịch. Kho chuẩn lưu quan hệ phiên bản để vô hiệu hóa các phương pháp phụ thuộc và mở yêu cầu nghiên cứu lại. Với chuỗi phụ thuộc lớn, Worker ghi ngay tối đa 20 hồ sơ đình chỉ trong một giao dịch và kiểm tra phụ thuộc trực tiếp khi đọc hoặc xuất để vô hiệu và báo yêu cầu nghiên cứu cho toàn bộ các hồ sơ còn lại. Các quyết định và lịch sử vẫn được lưu. Cơ chế này không xóa các gói JSON đã được người dùng tải trước đó.

## Hợp đồng dữ liệu cho Bước 5

Quản trị viên có thể xuất từ Kho kiến thức chuẩn hoặc gọi action `export`, tùy chọn `methodId`. Kiểm tra hiệu lực bản phát hành, trạng thái phụ thuộc và Holdout bị lộ trước mỗi lần xuất. Payload có schema `ghn-approved-knowledge/1`, thời điểm tạo và danh sách bản ghi. Mỗi bản gồm mã kiến thức, phương pháp, phiên bản, dấu vân tay, chủ đề, dạng bài, nội dung, điều kiện, cách dạy, ví dụ, lỗi thường gặp, phương pháp thay thế, mã chứng từ nguồn, mã phụ thuộc, mức điểm và trạng thái phê duyệt. Dữ liệu đang bị đình chỉ, thu hồi hoặc thay thế không có trong kết quả. Bước 5 có thể dùng nhật ký quyết định để phát hiện thay đổi và làm mới phần dữ liệu truy xuất.

## Triển khai và giới hạn

Phát hành Cloudflare Worker từ `worker/worker.js` đã được build, dùng cùng quyền Datastore và cấu hình Firebase của Worker hiện tại. Phát hành `firestore.rules` của dự án `goc-hoc-48ad4`. GitHub Pages chỉ phục vụ phần giao diện. [Hướng dẫn Worker](../worker/README.md)

Chứng minh, tính phù hợp quy chế, thời gian người học, tính độc lập của phản biện và chất lượng bài mẫu cần được quản trị viên đối chiếu. Dấu vân tay xác nhận nội dung báo cáo và phiên bản. Việc xác minh xuất xứ báo cáo LOCAL vẫn dựa vào tái lập hoặc đối chiếu thủ công. Bước 4 cung cấp kho chuẩn và JSON đã kiểm soát cho Bước 5, kèm sự kiện thu hồi. Việc đồng bộ tới dịch vụ người học nằm trong phạm vi Bước 5.

Chạy `npm test`, `npm run test:rules` và `npm run test:research-ui` trên máy có Chromium, Firestore Emulator và Python/SymPy. Các tệp triển khai chính nằm ở `js/research/phase4/`, `css/research-validation.css`, `worker/validation.mjs` và `firestore.rules`.
