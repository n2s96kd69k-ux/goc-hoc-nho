# Cloudflare dashboard deployment

1. Set Production variables: FIREBASE_PROJECT_ID=goc-hoc-48ad4 and FIREBASE_WEB_API_KEY=AIzaSyDvFrAbTZM3JXNyQYp6_q4L-STw5tjm3M4. The latter is the existing public Firebase web config key, not a service-account secret.
2. Set FIREBASE_SERVICE_ACCOUNT as a **Secret**, containing the complete JSON for the dedicated Cloud Datastore User service account. Never commit this JSON.
3. Run npm run build:worker if source changed. Paste the entire worker/worker.js into Cloudflare Edit code, replacing Hello World, then Deploy.
4. Visit /health: expect ok=true, configured=true, walletMigrationEnabled=false. This checks variable presence, not successful service-account authentication.

POST /api/economy requires Authorization: Bearer <Firebase ID token> and JSON body accepted by server/economy.cjs. Identity Toolkit verifies the token; current Firestore role/status is checked in the transaction. The Firestore REST adapter uses service-account OAuth credentials and retries ABORTED transactions up to four attempts. No anonymous database diagnostic endpoint is exposed.

The API supports purchases, administrator adjustments, Pomodoro, and task commands for migrated wallets. The frontend selects the server path when a profile has economyVersion 1. The API does not create wallets or migrate users. Follow the [migration rehearsal](../docs/wallet-migration.md) before creating any canonical wallet.

Tests use unit fixtures and the bundled Worker over Firestore emulator REST with simulated Google authentication. Actual OAuth exchange, Firestore REST transport against production and Cloudflare runtime compatibility must be verified after deployment. No private credentials were used in local tests. /health alone does not prove that Firestore credentials work.

## Tác vụ quét PDF / Word

### Build và triển khai

Chạy từ thư mục gốc của repo. Lệnh `test:rules` dùng Firestore emulator và bao gồm kiểm thử engine quét bền vững.

```sh
npm run test
npm run test:rules
npm run test:pdf-ui
npm run build:worker
```

1. Nếu bản phát hành có thay đổi `firestore.rules`, publish bộ rules đã qua kiểm thử emulator vào dự án `goc-hoc-48ad4` bằng tài khoản Firebase có quyền triển khai.
2. Trong Cloudflare **Workers & Pages**, chọn Worker `dark-tooth-7030`. Mở **Edit code**, thay toàn bộ mã bằng `worker/worker.js` vừa build rồi chọn **Deploy**. Xác nhận phiên bản vừa deploy đang nhận lưu lượng trong **Deployments**. GitHub Pages phát hành giao diện. Triển khai API chạy riêng trên Cloudflare.
3. Trong **Settings → Triggers → Cron Triggers**, xác nhận lịch `* * * * *`. Trong **Settings → Variables and Secrets**, đặt biến văn bản **Production** `RESEARCH_SCAN_JOBS=1` để bật hàng đợi và xử lý theo lịch.
4. Kiểm tra `/health` trả HTTP 200 với `configured=true` và `GET /api/research/scan-jobs` trả HTTP 405 kèm header `X-Research-Scan-Version: 3`. Xem **Trigger Events** và **Observability → Logs** để xác nhận lượt Cron, CPU và thời gian thực thi. Dùng tài khoản quản trị kiểm tra một tác vụ với tài liệu được phép sử dụng, đưa đủ ảnh nguồn vào hàng đợi rồi đóng tab và mở lại để đối chiếu kết quả từng bước. [API Worker](https://dark-tooth-7030.n2s96kd69k.workers.dev/health) · [Cron Triggers](https://developers.cloudflare.com/workers/configuration/cron-triggers/)

### Chạy tác vụ với một khóa TeamSoclo

Trong **Quản lý → API AI → API dùng trong Nghiên Cứu**, lưu khóa và mô hình TeamSoclo có khả năng đọc ảnh, rồi chọn TeamSoclo cho quét PDF. Khi tạo tác vụ, chọn **Kiểm tra chéo bằng GPT TeamSoclo**. Hai lượt đối chiếu nguồn và đáp án dùng request riêng. Lượt đối chiếu đáp án đọc câu hỏi và dữ kiện nguồn mà không nhận đáp án đã lưu hay lời giải của lượt trước. Nếu ảnh gốc in sẵn đáp án, chi tiết đó vẫn có thể xuất hiện trên ảnh. Kết quả ghi rõ phương pháp đối chiếu và giữ trạng thái **Cần duyệt** khi hai lượt bất đồng.

Để khôi phục job cũ, mở **Nghiên cứu → Tác vụ quét**, chọn job rồi dùng **Chuyển kiểm chứng sang GPT TeamSoclo** và xác nhận. Worker giữ PDF, ảnh, mã tác vụ, dữ liệu đã chép, kết quả hợp lệ và lịch sử sử dụng. Các bước còn thiếu sẽ chạy theo cấu hình mới. Với job đang giữ khóa xử lý, hãy tạm dừng và chờ lượt hiện tại lưu xong. Nếu job vẫn dừng vì hạn mức, xem lý do hiện tại trước khi bấm **Tiếp tục**.

Khi nhà cung cấp từ chối cấu hình, xem bước, mô hình, HTTP status, mã lỗi và tham số trong phần chi tiết tác vụ. Sau khi sửa cấu hình, tiếp tục job đang có để kiểm tra đúng bước lỗi. Dữ liệu chẩn đoán loại bỏ nội dung trang, tiêu đề xác thực và khóa API.

### Giới hạn Cloudflare

| Giới hạn mỗi lượt Cron | Workers Free | Workers Paid với lịch mỗi phút |
| --- | --- | --- |
| CPU | 10 ms | 30 giây mặc định, có thể cấu hình đến 5 phút |
| Thời gian thực thi, gồm thời gian chờ mạng | 15 phút | 15 phút |
| Subrequest ra ngoài | 50 | 10.000 mặc định, tùy cấu hình |
| Kết nối đồng thời đang chờ header | 6 | 6 |

Kiểm tra gói Workers và cấu hình thực tế của Worker trong Cloudflare trước khi điều chỉnh giới hạn. Mỗi request OAuth, request Firestore REST và request nhà cung cấp AI dùng một subrequest. Firestore có thể phát sinh thêm request khi giao dịch bị ABORTED và được thử lại. Thời gian chờ mạng tách biệt với thời gian CPU dùng để đọc JSON, giải mã ảnh và tính mã băm. [Giới hạn Cloudflare Workers](https://developers.cloudflare.com/workers/platform/limits/)

### Cấu hình tác vụ

`RESEARCH_SCAN_DAILY_CALLS` đặt trần lượt AI mỗi ngày trên toàn Worker, theo giờ Việt Nam. Mặc định là 100, với giá trị từ 1 đến 1.000. Mỗi tác vụ còn có giới hạn lượt gọi và token do người dùng chọn.

| Biến Cron | Mặc định | Khoảng |
| --- | --- | --- |
| `RESEARCH_SCAN_CRON_CHECKPOINTS` | 2 bước lưu kết quả mỗi lượt Cron | 1–10 |
| `RESEARCH_SCAN_CRON_AI_CALLS` | 2 lượt gọi AI mỗi lượt Cron | 1–10 |
| `RESEARCH_SCAN_CRON_SUBREQUESTS` | 50 request ra ngoài mỗi lượt Cron | 50–10.000, tùy hạn mức Worker |

Mỗi lượt Cron dành tối đa 165 giây cho phần xử lý. Worker chỉ nhận bước tiếp theo khi còn ít nhất 120 giây và còn ít nhất 27 subrequest. Worker dành 8 subrequest để lưu kết quả hoặc lỗi sau bước đang chạy. Mỗi bước giữ khóa toàn cục tối đa 240 giây rồi giải phóng khóa khi lưu trạng thái vào Firestore. Giao dịch lưu kết quả kiểm tra mã khóa hiện hành để một lượt Cron cũ không thể ghi đè kết quả của lượt mới.

Có thể đặt thời gian chờ AI từ 1.000 đến 150.000 mili giây mỗi request. Thứ tự ưu tiên là biến theo bước và nhà cung cấp, theo nhóm và nhà cung cấp, theo bước, rồi theo nhóm. Ví dụ `RESEARCH_SCAN_EXTRACT_TIMEOUT_MS_TEAMSOCLO=145000` áp dụng cho TeamSoclo ở nhóm trích xuất.

| Biến thời gian chờ | Mặc định |
| --- | --- |
| `RESEARCH_SCAN_EXTRACT_TIMEOUT_MS` | Nhóm trích xuất. TeamSoclo 145 giây, OpenAI 80 giây, còn lại 60 giây |
| `RESEARCH_SCAN_LAYOUT_TIMEOUT_MS` | 45 giây. Thuộc nhóm trích xuất |
| `RESEARCH_SCAN_SHARED_TIMEOUT_MS`, `RESEARCH_SCAN_ANSWER_KEY_TIMEOUT_MS` | Theo nhóm trích xuất |
| `RESEARCH_SCAN_VERIFY_TIMEOUT_MS` | Nhóm kiểm định. Claude 75 giây, Grok 55 giây, còn lại 60 giây |
| `RESEARCH_SCAN_ANSWER_VERIFY_TIMEOUT_MS` | Theo nhóm kiểm định |
| `RESEARCH_SCAN_SOLVE_TIMEOUT_MS` | Nhóm giải. TeamSoclo 90 giây, Claude 75 giây, còn lại 60 giây |
| `RESEARCH_SCAN_CLASSIFY_TIMEOUT_MS` | 40 giây. Thuộc nhóm giải |

Khi ảnh cả trang hoặc một dải gần kín chiều ngang hết giờ (`bank-ai-timeout`, `bank-ai-worker-timeout`, `bank-ai-upstream-timeout`, gồm HTTP 524 của proxy) hoặc nhà cung cấp trả kết quả không dùng được (`bank-ai-incomplete`, `bank-ai-truncated`, `bank-ai-malformed-json`), Worker không gọi lại ảnh đó. Nếu mô hình ghi sai số trang, ghi nhãn dạng “Câu 10”, hoặc nhét cả đề vào nhãn câu, các câu đọc được vẫn được giữ và gắn về trang đang đọc. Nếu đã có vùng hẹp hơn hoặc từng câu đã cắt, lượt sau đọc vùng đó. Trang không bị giữ ở trạng thái chờ thử lại chỉ vì lượt ảnh lớn vừa thất bại. Số câu và số trang trả về dạng số hoặc chuỗi số vẫn được nhận.

Trình duyệt chuẩn bị ảnh PDF/Word và cắt vùng ở độ phân giải giữ được công thức. Có thể tiếp tục chuẩn bị từ ảnh đã lưu. Sau khi đưa đủ trang vào hàng đợi, Cloudflare tiếp tục xử lý khi đã đóng trình duyệt. Người dùng duyệt và nhập kết quả vào kho đề. Phiên bản quét trực tiếp vẫn dùng được khi biến `RESEARCH_SCAN_JOBS` chưa bật.

Worker tính token do nhà cung cấp báo và dừng trước lượt tiếp theo khi chạm ngưỡng. Các lượt gọi thiếu thông tin token, chẳng hạn khi API timeout, được đếm riêng. Worker tạm giữ ngân sách theo mức ước tính của request đó để các lần retry không bỏ qua chi phí chưa rõ. Số token đã ghi nhận vẫn lấy từ báo cáo của nhà cung cấp. Khi hết hạn mức ngày, tác vụ có bật tự khôi phục sẽ chờ hạn mức làm mới. Sau khi cập nhật API key, số dư hoặc ngân sách cho một tác vụ đã tạm dừng, bấm **Tiếp tục**. Trang chưa đọc chắc chắn vẫn có ảnh đối chiếu và trạng thái **Cần duyệt**.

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
