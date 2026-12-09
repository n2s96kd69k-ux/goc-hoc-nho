# Phòng thực nghiệm Bước 3

Dùng **Nghiên Cứu → Bước 3 — Phòng thực nghiệm** hoặc **Quản lý → Huấn luyện AI → Bước 3 — Phòng thực nghiệm**. Phòng thực nghiệm lấy phương pháp và phiên bản từ Bước 2. Tác vụ Python chạy trên máy cá nhân với các gói JSON, không cần khóa AI và không gọi API AI.

## Cài và chạy cục bộ

Cần Python 3.12 trên Linux hoặc WSL. Có thể dùng macOS nếu hệ thống hỗ trợ giới hạn bộ nhớ của tiến trình. Kiểm thử bàn giao chạy trên Linux.

```sh
python3 -m venv .venv
. .venv/bin/activate
python -m pip install -r research_engine/requirements.txt
python -m research_engine run goi-thuc-nghiem.json --output bao-cao.json
```

1. Trong **Phòng thực nghiệm**, mở một đề nghị từ **Hàng đợi Bước 2** hoặc chọn một phương pháp và phiên bản từ kho. Khi tạo thực nghiệm từ đề nghị, hệ thống gắn phiên bản và đánh dấu đề nghị đã có nhiệm vụ. Hủy nhiệm vụ đưa đề nghị trở lại hàng đợi.
2. Nhập công thức cần kiểm tra và công thức gốc độc lập hoặc bộ giải tham chiếu. Khai báo miền bằng chuỗi số nguyên, thập phân hoặc phân số, chẳng hạn `{"x":{"min":"-10","max":"10","step":"1/2"}}`. Bắt đầu với Smoke 10 mẫu.
3. Xếp lịch, tải gói JSON rồi chạy lệnh ở trên. CLI in số ca đã sinh và đánh giá theo từng lô. Checkpoint lưu số liệu, các điểm đã chạy, thời gian và heartbeat. Trạng thái trên web trong khi chạy cục bộ là trạng thái quản trị viên ghi nhận. Nút **Xem tiến độ từ checkpoint** đọc số mẫu và heartbeat của tệp cục bộ.
4. Dùng **Nhập báo cáo** để kiểm tra checksum, mã thực nghiệm, phiên bản và số liệu. Báo cáo có nguồn **LOCAL** và mức xác thực **UNVERIFIED**.

Trong terminal khác, gửi lệnh tạm dừng hoặc hủy. Có thể bấm Ctrl+C để tạm dừng. Để chạy lại từ checkpoint, thêm `--resume` vào đúng lệnh đã chạy. Sau một lần dừng hoặc gián đoạn, chương trình tiếp tục từ lô đã ghi gần nhất. Tối đa ba lần khôi phục trên mỗi checkpoint.

```sh
python -m research_engine control pause bao-cao.checkpoint.json
python -m research_engine control cancel bao-cao.checkpoint.json
python -m research_engine case goi-thuc-nghiem.json ca-kiem-thu.json
```

## Phạm vi tính toán

| Bộ giải | Phạm vi |
| --- | --- |
| Biểu thức độc lập | Số học, biến đổi đại số, giá trị hàm số, dãy có công thức trực tiếp và vector hoặc ma trận kích thước nhỏ |
| Đạo hàm, nguyên hàm, điểm dừng | Đa thức một biến chính. Kiểm tra nguyên hàm bằng đạo hàm, điểm dừng chỉ trả tập điểm |
| Phương trình và hệ | Nghiệm tuyến tính duy nhất, hệ hai phương trình dạng `[a,b,c,d,e,f]`, tập nghiệm thực đa thức bậc 1–4 |
| Tổ hợp, xác suất và thống kê | Tổ hợp chập k của n, xác suất nhị thức chính xác, trung bình số học |
| Logic | Mệnh đề số học, so sánh và `and`, `or`, `not` |

Bộ kiểm chứng ký hiệu so hệ số đa thức chính xác với giả định biến thực. Biểu thức có mẫu số, căn hoặc điều kiện khó xác minh có thể trả `UNKNOWN`. Khi bộ giải không áp dụng, kết quả là `UNSUPPORTED` hoặc chưa kết luận cho ca đó. Hình học tổng quát, đồ thị, đọc hiểu, phương trình phi tuyến tổng quát và tích phân ngoài đa thức cần kiểm định thủ công.

Công thức chỉ được đọc bằng parser giới hạn. Dùng tên biến, số và phép `+`, `-`, `*`, `/`, `**`, `sqrt`, `abs`. Số mũ nguyên từ −12 đến 12. Mỗi nhiệm vụ có 1–5 biến, tối đa 20.000 mẫu, 600 giây và 1.024 MiB. Mỗi người dùng máy cục bộ chạy một tiến trình tại một thời điểm. Phép tính ở tiến trình con có giới hạn CPU, bộ nhớ và thời gian. Tiến trình con chỉ nhận cấu hình JSON và được chạy với môi trường tối thiểu.

Các chiến lược có seed gồm biên, đặc biệt, đối nghịch, ngẫu nhiên, duyệt hữu hạn, tính chất, hồi quy và Holdout nhập riêng. Bộ sinh loại trùng trước khi đánh giá. Độ bao phủ mỗi chiến lược đếm ca duy nhất được gán cho chiến lược đó. Holdout được ưu tiên gắn nhãn khi trùng với chiến lược khác. Giữ tập Holdout ở ngoài gói phản hồi nghiên cứu.

## Kết quả và Bước 4

**Tổng quan** lấy số liệu và tiến độ từ báo cáo nhập gần nhất. Phân tích mẫu ghi riêng ca đầu vào nguyên, ca có phân số và ca phương pháp không xác định. Báo cáo cũ vẫn mở được và có thể thiếu số liệu phân theo nhóm.

- `COMPLETED` ghi nhận kết thúc. `PASSED` chỉ ghi nhận đạt ngưỡng đã khai báo, đủ độ bao phủ và không có phản ví dụ hợp lệ.
- Phản ví dụ lưu đầu vào, điều kiện, công thức, kết quả đối chứng, sai lệch, seed và phiên bản. Có thể tải ca thu nhỏ để chạy riêng hoặc đưa ca cũ vào phiên bản mới. Thời gian CPU là số đo máy tính. Số bước biến đổi và thao tác máy tính cầm tay là ước tính do quản trị viên nhập.
- Báo cáo `FAILED` tự lưu phản hồi Bước 2 gắn với đúng phiên bản phương pháp. Kho phương pháp có nút xem phản hồi và xuất JSON dùng thủ công. Việc lưu phương pháp đã sửa tạo phiên bản mới.
- Báo cáo `PASSED` tự đưa đề nghị và checksum báo cáo vào hàng đợi kiểm định. Mở **Chờ kiểm định Bước 4** để chuyển đến hồ sơ. Nút **Yêu cầu thực nghiệm lại** nhận các hồ sơ mà quản trị viên gửi về để bổ sung kết quả. [Trung tâm kiểm định Bước 4](research-phase4.md)

## Dữ liệu và triển khai

Firestore thêm `research/phase3/jobs` với gói và snapshot bất biến, `reports` với báo cáo không sửa được, `summaries` cho thống kê, `logs` cho lịch sử, `annotations` cho phân loại nguyên nhân, `feedback` và `reviews` cho các hàng đợi, cùng `quotas` giới hạn tốc độ tạo. Không cần chuyển đổi bộ đề hoặc phương pháp các bước trước.

Cần áp dụng `firestore.rules` cho dự án thật. GitHub Pages phục vụ giao diện. Worker Cloudflare hiện không chạy Python, nên phiên bản này cung cấp CLI và tiến trình cục bộ thay cho máy chủ Python. Việc triển khai Python Worker từ xa sẽ cần môi trường riêng và cơ chế xác thực nguồn báo cáo. Không có khóa hoặc biến môi trường AI mới.

## Kiểm thử

```sh
python -m pip install -r research_engine/requirements-test.txt
python -m pytest -q engine_tests
npm test
npm run test:rules
npm run test:research-ui
```

`test:research-ui` dùng Chromium, Firestore Emulator và Python đã cài SymPy. Có thể đặt `RESEARCH_PYTHON` thành đường dẫn interpreter trong venv.
