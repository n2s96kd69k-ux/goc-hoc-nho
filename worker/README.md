# Cloudflare dashboard deployment

1. Set Production variables: FIREBASE_PROJECT_ID=goc-hoc-48ad4 and FIREBASE_WEB_API_KEY=AIzaSyDvFrAbTZM3JXNyQYp6_q4L-STw5tjm3M4. The latter is the existing public Firebase web config key, not a service-account secret.
2. Set FIREBASE_SERVICE_ACCOUNT as a **Secret**, containing the complete JSON for the dedicated Cloud Datastore User service account. Never commit this JSON.
3. Run npm run build:worker if source changed. Paste the entire worker/worker.js into Cloudflare Edit code, replacing Hello World, then Deploy.
4. Visit /health: expect ok=true, configured=true, walletMigrationEnabled=false. This checks variable presence, not successful service-account authentication.

POST /api/economy requires Authorization: Bearer <Firebase ID token> and JSON body accepted by server/economy.cjs. Identity Toolkit verifies the token; current Firestore role/status is checked in the transaction. The Firestore REST adapter uses service-account OAuth credentials and retries ABORTED transactions up to four attempts. No anonymous database diagnostic endpoint is exposed.

The API supports purchases, administrator adjustments, Pomodoro, and task commands for migrated wallets. The frontend selects the server path when a profile has economyVersion 1. The API does not create wallets or migrate users. Follow the [migration rehearsal](../docs/wallet-migration.md) before creating any canonical wallet.

Tests use unit fixtures and the bundled Worker over Firestore emulator REST with simulated Google authentication. Actual OAuth exchange, Firestore REST transport against production and Cloudflare runtime compatibility must be verified after deployment. No private credentials were used in local tests. /health alone does not prove that Firestore credentials work.

## Tác vụ quét PDF / Word

1. Publish `firestore.rules` và Deploy toàn bộ `worker/worker.js` vào Worker đang phục vụ `gochocnho.id.vn`.
2. Trong **Settings → Triggers → Cron Triggers**, thêm lịch `* * * * *`. Worker dùng Firestore để lưu hàng đợi, khóa xử lý và kết quả từng bước. Mỗi lượt Cron nhận một bước đủ điều kiện xử lý.
3. Thêm biến văn bản **Production** `RESEARCH_SCAN_JOBS` có giá trị `1` và triển khai cấu hình. Tùy chọn `RESEARCH_SCAN_DAILY_CALLS` đặt trần lượt trích xuất và kiểm định nguồn trên toàn Worker. Mặc định là 100, với giá trị từ 1 đến 1.000. Giới hạn theo tác vụ áp dụng cả các bước giải và kiểm chứng đáp án.
4. Trong **Nghiên Cứu**, chọn tài liệu và mở **Theo dõi tác vụ AI**. Kiểm tra bước quét chuyển từ chờ sang xử lý theo lịch Cron. Sau khi đã lưu ảnh và đưa vào hàng đợi, đóng cửa sổ và mở lại để kiểm tra tiến độ.

Trình duyệt chuẩn bị ảnh PDF/Word và cắt vùng ở độ phân giải giữ được công thức. Có thể tiếp tục chuẩn bị từ ảnh đã lưu. Sau khi đưa đủ trang vào hàng đợi, Cloudflare tiếp tục xử lý khi đã đóng trình duyệt. Người dùng duyệt và nhập kết quả vào kho đề. Phiên bản quét trực tiếp vẫn dùng được khi biến `RESEARCH_SCAN_JOBS` chưa bật.

Mỗi tác vụ có giới hạn lượt gọi và token do người dùng chọn. Worker tính token do nhà cung cấp báo và dừng trước lượt tiếp theo khi chạm ngưỡng. API key, số dư và hạn mức ngày có thể làm tác vụ tạm dừng. Hãy cập nhật cấu hình hoặc đợi hạn mức làm mới, rồi bấm **Tiếp tục**. Trang chưa đọc chắc chắn vẫn có ảnh đối chiếu và trạng thái **Cần duyệt**.

## Bật AI nhận dạng chữ V-ACT

1. Tạo một khóa mã hóa riêng bằng `openssl rand -base64 32` trên máy của chủ hệ thống. Thêm kết quả vào **Settings → Variables and Secrets → Production** của Worker dưới dạng **Secret** tên `VACT_AI_CONFIG_KEY`. Giữ lại khóa riêng để khôi phục các cấu hình đã mã hóa.
2. Triển khai bản `worker/worker.js` hiện tại theo hướng dẫn phía trên. Mở `/api/vact/ai-settings` khi chưa đăng nhập phải nhận HTTP 401. Bản Worker cũ trả HTTP 404.
3. Đăng nhập tài khoản chủ hệ thống, mở **Quản lý → API AI**, lưu khóa API của nhà cung cấp rồi chọn nhà cung cấp và bấm **Áp dụng**. OpenAI dùng GPT-4.1 mini, Anthropic dùng Claude Sonnet 4.6, xAI dùng Grok 4.20 Non-Reasoning. Cursor Cloud Agents không cung cấp API chép chữ từ ảnh.
4. Vào **Luyện thi**, viết vài chữ trên bảng nháp, bấm **Khoanh chữ viết tay**, khoanh trọn nét, rồi nhấp phải và chọn **Chuyển thành chữ**. Kiểm tra chữ tiếng Việt, xuống dòng và nút **Hoàn tác**.

API nhận dạng chỉ gửi ảnh nét bút đã khoanh tới nhà cung cấp đang bật. Mỗi lượt gọi nhà cung cấp dùng một lượt trong giới hạn 10 lượt mỗi tài khoản, 30 lượt cho chủ hệ thống và 100 lượt toàn web mỗi ngày, theo giờ Việt Nam. Khóa nhà cung cấp được mã hóa AES-GCM trước khi lưu vào Firestore. Nếu đổi khóa mã hóa Worker, hãy lưu lại các khóa nhà cung cấp đã dùng. Các đường dẫn `vactAi/*` và `vactAiUserUsage/*` đã được chặn truy cập từ trình duyệt theo Rules hiện tại.

### Dùng trực tiếp OpenAI qua Cloudflare

Có thể thêm Production Secret `VACT_OPENAI_API_KEY` với khóa OpenAI và triển khai Worker. Khi Secret này có giá trị, Worker dùng OpenAI cho nhận dạng chữ, giữ hạn mức hiện hành và quản lý khóa qua Cloudflare. Gỡ Secret này để quay lại cấu hình nhà cung cấp trong Quản lý.

Để nhập khóa API trong Quản lý, Worker ưu tiên Secret mã hóa riêng nếu hợp lệ. Khi Secret đó thiếu hoặc sai định dạng, Worker dẫn xuất khóa mã hóa riêng bằng HKDF từ khóa dịch vụ Firebase hiện có. Nếu thay khóa dịch vụ Firebase, hãy lưu lại các khóa nhà cung cấp đã mã hóa bằng khóa dẫn xuất. Khi có `VACT_OPENAI_API_KEY`, nhận dạng bảng nháp cố định ở OpenAI. Bạn vẫn có thể lưu khóa cho các tác vụ khác trong **API AI**.

### Nhận dạng theo tọa độ nét bút với MyScript

Triển khai Worker mới. Vào **Quản lý → API AI**, chọn **MyScript / Nét bút**, nhập **Application Key** và **HMAC Key** từ [MyScript Cloud](https://cloud.myscript.com/), lưu khóa rồi chọn MyScript ở mục **AI đang dùng**. Mỗi lần bấm **Chuyển thành chữ**, web gửi các tọa độ đã khoanh theo thứ tự nét. Worker gọi MyScript với cấu hình tiếng Việt và cùng hạn mức nhận dạng hiện có. Tài khoản MyScript cần quyền gọi API nhận dạng. [Tài liệu MyScript](https://developer.myscript.com/docs/cloud/4.5/rest/new-api/)

### Dùng khóa TeamSoclo

Triển khai Worker mới, mở **Quản lý → API AI**, chọn **TeamSoclo / GPT**, chọn model và nhập khóa do TeamSoclo cấp. Lưu khóa rồi chọn TeamSoclo ở mục **AI đang dùng** và bấm **Áp dụng**. Worker gửi ảnh vùng nét bút tới `https://gpt.teamsoclo.site/v1/responses`. Danh sách loại trừ model tạo ảnh. Khả năng nhận ảnh phụ thuộc model và gói bên bán.

### Giải và kiểm tra bài trên bảng nháp

Khoanh toàn bộ đề trên bảng hoặc trên một trang tài liệu đã nhập. Nhấp phải và chọn **Giải bài** để mở lời giải. Khi chọn **Kiểm tra**, khoanh cả đề và phần đáp án đã viết để AI đối chiếu. Cả hai thao tác giữ nguyên nội dung bảng và dùng một lượt nhận dạng với nhà cung cấp đọc ảnh đang bật.

### API AI trong Nghiên Cứu

Triển khai Worker đã build theo hướng dẫn đầu trang. Lưu khóa trong **Quản lý → API AI**, rồi chọn nhà cung cấp riêng cho từng tác vụ ở **API dùng trong Nghiên Cứu**.

**Kiểm tra kết nối đã lưu** dùng chính Worker và khóa của từng tác vụ để đọc danh sách model. Kiểm tra này không gửi đề và không tạo một lượt xử lý AI. Khi tìm đề hoặc quét PDF gặp lỗi kết nối, thông báo ghi tên nhà cung cấp, đường API và loại lỗi Worker nhận được.

- **Tìm đề bằng GPT** và **Quét PDF bằng GPT** hỗ trợ TeamSoclo và OpenAI. Tìm đề cần model hỗ trợ công cụ tìm kiếm web. Giao diện quét PDF báo nơi nhận ảnh trước khi gửi. Hai tác vụ dùng chung 25 lượt mỗi ngày theo giờ Việt Nam.
- **Nghiên cứu AI ở Bước 2** hỗ trợ Claude, OpenAI và TeamSoclo cho cả ba vai trò. Với TeamSoclo, nhập giá đầu vào và đầu ra của model đã lưu để hệ thống tính ngân sách trước khi gọi. Claude dùng `RESEARCH_CLAUDE_KEY` khi chưa lưu khóa qua giao diện. Khi đặt `RESEARCH_CLAUDE_MODEL` khác mặc định, thiết lập cả `RESEARCH_INPUT_USD_PER_MTOK` và `RESEARCH_OUTPUT_USD_PER_MTOK` trên Worker.
- **AI Tutor có kết nối** dùng nhà cung cấp được chọn ở đây. Lưu mô hình và ngân sách tương ứng trong **Quản lý → AI Tutor** khi đổi sang nhà cung cấp khác.

Bước 3 chạy Python cục bộ. Bước 4 ghi bằng chứng, phản biện thủ công và quyết định của quản trị viên.
