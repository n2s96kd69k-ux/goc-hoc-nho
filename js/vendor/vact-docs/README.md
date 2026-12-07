# Trình đọc tài liệu V-ACT

Các thư viện chỉ được tải khi mở loại tệp tương ứng hoặc xuất PDF. Mã nguồn và tài nguyên đi kèm được lấy từ các gói npm sau.

- `pdfjs-dist@6.5.438` cung cấp legacy browser build, worker, CMap, font chuẩn, ICC và decoder WASM.
- `@aiden0z/pptx-renderer@1.4.0` cung cấp browser ESM build kèm các thông báo bản quyền.
- `docx-preview@0.4.1`, `fflate@0.8.4`, `html2canvas@1.4.1` và `jspdf@4.2.1` được đóng gói riêng bằng `esbuild@0.28.2`.

Mỗi entry chỉ tái xuất API dùng trong ứng dụng. Chép browser build của PowerPoint và PDF.js từ bản phát hành ở trên khi cập nhật.

| Tệp | API được tái xuất |
| --- | --- |
| docx.mjs | `renderAsync` từ docx-preview và `unzipSync` từ fflate |
| capture.mjs | Bản ESM của html2canvas, áp dụng bản vá bên dưới |
| pdf-export.mjs | `jsPDF` từ jspdf |

Dùng `esbuild entry.js --bundle --minify --format=esm --legal-comments=eof --outfile=...`. Với pdf-export, thêm `--external:html2canvas --external:dompurify` vì bảng chỉ xuất ảnh và không gọi API chuyển HTML của jsPDF.


Riêng `capture.mjs`, chạy `patch -o capture-webkit.js node_modules/html2canvas/dist/html2canvas.esm.js < capture-webkit.patch` rồi đóng gói `capture-webkit.js` làm entry. Bản vá dùng thao tác DOM thay cho `document.write` để WebKit chụp được ảnh từ khung đã tắt script, và giới hạn thời gian chờ bản sao của khung.
