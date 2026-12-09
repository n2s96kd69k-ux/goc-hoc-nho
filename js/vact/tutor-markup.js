import { modes } from './tutor-result.js?v=vact-tutor-5';

const modeButtons = names => names.map(mode =>
  '<button type="button" data-tutor-mode="' + mode + '" aria-pressed="' + (mode === 'STANDARD') + '">' + modes[mode] + '</button>').join('');

const attachment = (role, alt) => `
  <div class="vact-tutor-attachment" data-tutor-attachment="${role}" hidden>
    <figure><img alt="${alt}"><figcaption></figcaption></figure>
    <div class="vact-tutor-actions">
      <button type="button" class="btn btn-soft btn-sm" data-tutor-read="${role}">Đọc chữ trên thiết bị</button>
      <button type="button" class="btn btn-ghost btn-sm" data-tutor-remove="${role}">Gỡ ảnh</button>
    </div>
    <details hidden><summary>Bản nhận dạng gốc</summary><p></p></details>
    <label class="vact-tutor-checkbox"><input type="checkbox" data-tutor-confirm="${role}">
      <span>Tôi đã đối chiếu bản chép với ảnh.</span>
    </label>
  </div>`;

export const tutorPanel = `
  <section id="vact-tutor" class="vact-tutor paper" aria-labelledby="vact-tutor-title" hidden>
    <header class="vact-tutor-head">
      <h2 id="vact-tutor-title" tabindex="-1">Góc Học Nhỏ — AI Tutor</h2>
      <div class="vact-tutor-actions">
        <button type="button" class="btn btn-ghost btn-sm" data-tutor-history aria-expanded="false" aria-controls="vact-tutor-history">Lịch sử</button>
        <button type="button" class="btn btn-ghost btn-sm" data-tutor-close>Đóng</button>
      </div>
    </header>
    <section id="vact-tutor-history" aria-label="Lịch sử của tôi" hidden>
      <div class="vact-tutor-actions">
        <h3>Lịch sử của tôi</h3>
        <button type="button" class="btn btn-ghost btn-sm" data-tutor-reload>Làm mới</button>
      </div>
      <div data-tutor-history-list></div>
    </section>
    <div data-tutor-lesson>
      <div class="vact-tutor-question" data-tutor-question hidden></div>
      <form class="vact-tutor-form">
        <details class="vact-tutor-details vact-tutor-input" open>
          <summary>Nhập hoặc sửa câu hỏi</summary>
          <label class="vact-tutor-field">
            <span>Nội dung đề</span>
            <textarea name="text" rows="3" maxlength="3000" placeholder="Nhập nguyên văn câu hỏi…"></textarea>
          </label>
          <label class="vact-tutor-field">
            <span>Biểu thức LaTeX <small>(nếu có)</small></span>
            <input name="latex" type="text" maxlength="1600" spellcheck="false" autocomplete="off">
          </label>
          <label class="vact-tutor-field">
            <span>Ảnh câu hỏi <small>(PNG, JPEG hoặc WebP)</small></span>
            <input type="file" accept="image/png,image/jpeg,image/webp" data-tutor-file="question">
          </label>
          <p class="vact-tutor-small">Với đề PDF, mở tệp trên bảng, khoanh vùng câu hỏi rồi chọn Mở trong Tutor. Chép cả dữ kiện từ bảng, hình hoặc đoạn văn đi kèm.</p>
          ${attachment('question', 'Ảnh câu hỏi gốc')}
          <details class="vact-tutor-details">
            <summary>Dữ kiện chung và phương án trắc nghiệm</summary>
            <label class="vact-tutor-field"><span>Dữ kiện dùng chung</span><textarea name="sharedContext" rows="3" maxlength="4000"></textarea></label>
            <div class="vact-tutor-option-fields">${['A','B','C','D'].map(letter =>
              '<label class="vact-tutor-field"><span>Phương án ' + letter + '</span><input type="text" name="' + letter + '" maxlength="500"></label>').join('')}</div>
          </details>
        </details>
        <div class="vact-tutor-modes" aria-label="Chế độ giải" role="group">${modeButtons(['FOUNDATION','STANDARD','QUICK'])}</div>
        <div class="vact-tutor-tools" aria-label="Cách học khác" role="group">${modeButtons(['HINT','CHECK','TEACHER'])}</div>
        <div class="vact-tutor-result" data-tutor-result hidden></div>
        <fieldset class="vact-tutor-work" hidden>
          <legend>Bài làm của bạn</legend>
          <label class="vact-tutor-field"><span>Chép các bước bạn đã làm</span><textarea name="work" rows="4" maxlength="3000"></textarea></label>
          <label class="vact-tutor-field"><span>Ảnh bài làm <small>(nếu có)</small></span>
            <input type="file" accept="image/png,image/jpeg,image/webp" data-tutor-file="work">
          </label>
          ${attachment('work', 'Ảnh bài làm gốc')}
        </fieldset>
        <label class="vact-tutor-field" data-tutor-hint hidden><span>Mức gợi ý</span>
          <select name="hintLevel"><option value="1">1 · Nhận diện</option><option value="2">2 · Cách bắt đầu</option><option value="3">3 · Bước tiếp theo</option></select>
        </label>
        <label class="vact-tutor-field" data-tutor-method hidden><span>Phương pháp áp dụng</span><select name="methodId"></select></label>
        <details class="vact-tutor-details" data-tutor-connected hidden>
          <summary>Chế độ kết nối AI</summary>
          <label class="vact-tutor-field"><span>Bộ giải</span>
            <select name="engine"><option value="KNOWLEDGE">Kho tri thức</option><option value="CONNECTED">Nhà cung cấp đã cấu hình</option></select>
          </label>
          <label class="vact-tutor-checkbox" data-tutor-consent hidden><input type="checkbox" name="allowPaid">
            <span>Tôi đồng ý gửi đề và bài làm đã nhập đến nhà cung cấp AI cho yêu cầu này. Yêu cầu có thể sử dụng ngân sách.</span>
          </label>
        </details>
        <button type="submit" class="btn btn-primary vact-tutor-submit">Giải bài</button>
      </form>
      <div class="vact-tutor-actions vact-tutor-result-actions" data-tutor-result-actions hidden>
        <button type="button" class="btn btn-ghost btn-sm" data-tutor-favorite aria-pressed="false">Đánh dấu luyện lại</button>
        <button type="button" class="btn btn-ghost btn-sm" data-tutor-use hidden>Dùng lại đề này</button>
        <button type="button" class="btn btn-ghost btn-sm" data-tutor-return hidden>Về bản nháp</button>
      </div>
      <details class="vact-tutor-details" data-tutor-feedback hidden>
        <summary>Báo cáo lời giải</summary>
        <form class="vact-tutor-detail-form" data-tutor-feedback-form>
          <label class="vact-tutor-field"><span>Vấn đề</span>
            <select name="category">
              <option value="OTHER">Khác hoặc chưa rõ</option>
              <option value="OCR">Đọc sai đề hoặc bản chép</option>
              <option value="WRONG_TYPE">Nhận diện sai dạng bài</option>
              <option value="WRONG_METHOD">Chọn sai phương pháp</option>
              <option value="WRONG_CONDITION">Áp dụng sai điều kiện</option>
              <option value="SOURCE_ISSUE">Kiến thức nguồn có vấn đề</option>
              <option value="REASONING">Sai bước giải</option>
              <option value="WRONG_ANSWER">Sai đáp án</option>
              <option value="VERIFIER">Kết quả đối chiếu có vấn đề</option>
            </select>
          </label>
          <label class="vact-tutor-field"><span>Mô tả</span><textarea name="comment" rows="3" maxlength="650" required></textarea></label>
          <button class="btn btn-soft btn-sm" type="submit">Gửi báo cáo</button>
        </form>
      </details>
      <details class="vact-tutor-details" data-tutor-verify hidden>
        <summary>Đối chiếu bằng Python</summary>
        <div class="vact-tutor-detail-form">
          <button class="btn btn-soft btn-sm" type="button" data-tutor-download-verification>Tải gói đối chiếu</button>
          <p class="vact-tutor-small">Mở gói bằng Python Engine của dự án rồi tải lên báo cáo JSON.</p>
          <label class="vact-tutor-field"><span>Báo cáo Python</span><input type="file" accept=".json,application/json" data-tutor-report></label>
        </div>
      </details>
      <details class="vact-tutor-details" data-tutor-manual hidden>
        <summary>AI thủ công · Quản trị viên</summary>
        <div class="vact-tutor-detail-form">
          <div class="vact-tutor-actions">
            <button class="btn btn-soft btn-sm" type="button" data-tutor-packet>Tải gói ngữ cảnh</button>
            <button class="btn btn-soft btn-sm" type="button" data-tutor-copy>Sao chép prompt</button>
          </div>
          <label class="vact-tutor-field"><span>Lời giải JSON</span><textarea rows="5" maxlength="50000" data-tutor-import></textarea></label>
          <button class="btn btn-soft btn-sm" type="button" data-tutor-import-button>Nhập lời giải</button>
        </div>
      </details>
    </div>
    <p class="vact-tutor-message" data-tutor-message role="status" aria-live="polite"></p>
  </section>`;
