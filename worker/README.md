# Cloudflare dashboard deployment

1. Set Production variables: FIREBASE_PROJECT_ID=goc-hoc-48ad4 and FIREBASE_WEB_API_KEY=AIzaSyDvFrAbTZM3JXNyQYp6_q4L-STw5tjm3M4. The latter is the existing public Firebase web config key, not a service-account secret.
2. Set FIREBASE_SERVICE_ACCOUNT as a **Secret**, containing the complete JSON for the dedicated Cloud Datastore User service account. Never commit this JSON.
3. Run npm run build:worker if source changed. Paste the entire worker/worker.js into Cloudflare Edit code, replacing Hello World, then Deploy.
4. Visit /health: expect ok=true, configured=true, walletMigrationEnabled=false. This checks variable presence, not successful service-account authentication.

POST /api/economy requires Authorization: Bearer <Firebase ID token> and JSON body accepted by server/economy.cjs. Identity Toolkit verifies the token; current Firestore role/status is checked in the transaction. The Firestore REST adapter uses service-account OAuth credentials and retries ABORTED transactions up to four attempts. No anonymous database diagnostic endpoint is exposed.

The API supports purchases, administrator adjustments, Pomodoro, and task commands for migrated wallets. The frontend selects the server path when a profile has economyVersion 1. The API does not create wallets or migrate users. Follow the [migration rehearsal](../docs/wallet-migration.md) before creating any canonical wallet.

Tests use unit fixtures and the bundled Worker over Firestore emulator REST with simulated Google authentication. Actual OAuth exchange, Firestore REST transport against production and Cloudflare runtime compatibility must be verified after deployment. No private credentials were used in local tests. /health alone does not prove that Firestore credentials work.

## Bật AI nhận dạng chữ V-ACT

1. Tạo một khóa mã hóa riêng bằng `openssl rand -base64 32` trên máy của chủ hệ thống. Thêm kết quả vào **Settings → Variables and Secrets → Production** của Worker dưới dạng **Secret** tên `VACT_AI_CONFIG_KEY`. Giữ lại khóa riêng để khôi phục các cấu hình đã mã hóa.
2. Triển khai bản `worker/worker.js` hiện tại theo hướng dẫn phía trên. Mở `/api/vact/ai-settings` khi chưa đăng nhập phải nhận HTTP 401. Bản Worker cũ trả HTTP 404.
3. Đăng nhập tài khoản chủ hệ thống, mở **Quản lý → AI nhận dạng chữ**, lưu khóa API của nhà cung cấp rồi chọn nhà cung cấp và bấm **Áp dụng**. OpenAI dùng GPT-4.1 mini, Anthropic dùng Claude Sonnet 4.6, xAI dùng Grok 4.20 Non-Reasoning. Cursor Cloud Agents không cung cấp API chép chữ từ ảnh.
4. Vào **Luyện thi**, viết vài chữ trên bảng nháp, bấm **Khoanh chữ viết tay**, khoanh trọn nét, rồi nhấp phải và chọn **Chuyển thành chữ**. Kiểm tra chữ tiếng Việt, xuống dòng và nút **Hoàn tác**.

API nhận dạng chỉ gửi ảnh nét bút đã khoanh tới nhà cung cấp đang bật. Mỗi lượt gọi nhà cung cấp dùng một lượt trong giới hạn 10 lượt mỗi tài khoản, 30 lượt cho chủ hệ thống và 100 lượt toàn web mỗi ngày, theo giờ Việt Nam. Khóa nhà cung cấp được mã hóa AES-GCM trước khi lưu vào Firestore. Nếu đổi khóa mã hóa Worker, hãy lưu lại các khóa nhà cung cấp đã dùng. Các đường dẫn `vactAi/*` và `vactAiUserUsage/*` đã được chặn truy cập từ trình duyệt theo Rules hiện tại.

### Dùng trực tiếp OpenAI qua Cloudflare

Có thể thêm Production Secret `VACT_OPENAI_API_KEY` với khóa OpenAI và triển khai Worker. Khi Secret này có giá trị, Worker dùng OpenAI cho nhận dạng chữ, giữ hạn mức hiện hành và quản lý khóa qua Cloudflare. Gỡ Secret này để quay lại cấu hình nhà cung cấp trong Quản lý.

Để nhập khóa API trong Quản lý, Worker ưu tiên Secret mã hóa riêng nếu hợp lệ. Khi Secret đó thiếu hoặc sai định dạng, Worker dẫn xuất khóa mã hóa riêng bằng HKDF từ khóa dịch vụ Firebase hiện có. Nếu thay khóa dịch vụ Firebase, hãy lưu lại các khóa nhà cung cấp đã mã hóa bằng khóa dẫn xuất. Chế độ nhập trên web dùng khi Worker không có `VACT_OPENAI_API_KEY`.

### Nhận dạng theo tọa độ nét bút với MyScript

Triển khai Worker mới. Vào **Quản lý → AI nhận dạng chữ**, chọn **MyScript / Nét bút**, nhập **Application Key** và **HMAC Key** từ [MyScript Cloud](https://cloud.myscript.com/), lưu khóa rồi chọn MyScript ở mục **AI đang dùng**. Mỗi lần bấm **Chuyển thành chữ**, web gửi các tọa độ đã khoanh theo thứ tự nét. Worker gọi MyScript với cấu hình tiếng Việt và cùng hạn mức nhận dạng hiện có. Tài khoản MyScript cần quyền gọi API nhận dạng. [Tài liệu MyScript](https://developer.myscript.com/docs/cloud/4.5/rest/new-api/)

### Dùng khóa TeamSoclo

Triển khai Worker mới, mở **Quản lý → AI nhận dạng chữ**, chọn **TeamSoclo / GPT**, chọn model và nhập khóa do TeamSoclo cấp. Lưu khóa rồi chọn TeamSoclo ở mục **AI đang dùng** và bấm **Áp dụng**. Worker gửi ảnh vùng nét bút tới `https://gpt.teamsoclo.site/v1/responses`. Danh sách loại trừ model tạo ảnh. Khả năng nhận ảnh phụ thuộc model và gói bên bán.

### Giải và kiểm tra bài trên bảng nháp

Khoanh toàn bộ đề trên bảng hoặc trên một trang tài liệu đã nhập. Nhấp phải và chọn **Giải bài** để mở lời giải. Khi chọn **Kiểm tra**, khoanh cả đề và phần đáp án đã viết để AI đối chiếu. Cả hai thao tác giữ nguyên nội dung bảng và dùng một lượt nhận dạng với nhà cung cấp đọc ảnh đang bật.

### GPT trong Kho dữ liệu đề thi

Triển khai Worker đã build theo hướng dẫn đầu trang. Trong **Nghiên Cứu → Bước 1 → Cấu hình GPT**, chủ hệ thống có thể lưu khóa OpenAI. Đây là khóa OpenAI dùng chung trong **Quản lý → AI nhận dạng chữ**. Worker ưu tiên Secret `VACT_OPENAI_API_KEY` nếu đã cấu hình. Tìm đề và quét PDF dùng GPT-4.1 mini qua Responses API, với 25 lượt dùng chung mỗi ngày theo giờ Việt Nam.

**Tìm đề bằng GPT** trả nguồn web có trích dẫn để quản trị viên kiểm tra và lưu vào bộ đề. **Quét PDF bằng GPT** gửi ảnh các trang đã chọn sau khi người dùng xác nhận, xử lý tối đa 30 trang/lần theo nhóm có trang chồng lấn. Đáp án đọc từ PDF được nhập dưới dạng tham khảo. Quản trị viên chọn câu trước khi lưu vào Kho dữ liệu đề thi.
