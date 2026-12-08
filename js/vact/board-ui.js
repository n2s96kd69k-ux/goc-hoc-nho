import { inkControls } from './ink-selection.js?v=exercise-cards';
import { backgrounds, templates } from './board-model.js?v=vact-ruler-length';

const paths = {
  undo:'M9 7 4 12l5 5M4 12h10a5 5 0 0 1 5 5',
  redo:'m15 7 5 5-5 5m5-5H10a5 5 0 0 0-5 5',
  select:'m5 3 13 9-6 1-2 6Z',
  pen:'m4 20 4-1L20 7l-3-3L5 16Z M14 7l3 3',
  marker:'m5 15 9-10 5 5-9 9H5Z M4 22h9',
  eraser:'m5 13 7-8 7 6-7 8H9Z M8 10l7 6m-3 3h8',
  line:'M5 19 19 5',
  arrow:'M5 19 19 5m-7 0h7v7',
  rect:'M5 5h14v14H5Z',
  ellipse:'M20 12a8 6 0 1 1-16 0 8 6 0 0 1 16 0Z',
  ink:'M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4M8 12h8',
  text:'M5 7V5h14v2M12 5v14m-3 0h6',
  ruler:'M4 19 19 4v15Zm8-5 2 2m1-5 2 2',
  hand:'M7 13V8a1.5 1.5 0 0 1 3 0v3-6a1.5 1.5 0 0 1 3 0v6-4a1.5 1.5 0 0 1 3 0v5-2a1.5 1.5 0 0 1 3 0v5a6 6 0 0 1-12 1l-2-3a1.5 1.5 0 0 1 2-2',
  settings:'M4 7h16M4 12h16M4 17h16M8 5v4m8 1v4m-6 1v4',
  export:'M12 4v11m-4-4 4 4 4-4M5 16v4h14v-4',
  import:'M12 15V4m-4 4 4-4 4 4M5 16v4h14v-4',
  fullscreen:'M4 9V4h5m6 0h5v5M4 15v5h5m11-5v5h-5',
  emoji:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM8 14q4 5 8 0M9 9h.01m6 0h.01',
};
const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[key]}"/></svg>`;
const tool = (key,label) => `<button type="button" data-draw="${key}" aria-label="${label}" title="${label}" aria-pressed="${key==='pen'}">${icon(key)}</button>`;
const action = (key,label,attrs='') => `<button type="button" data-board-action="${key}" aria-label="${label}" title="${label}" ${attrs}>${icon(key)}</button>`;
const palette = {'#49382e':'Nâu mực','#367eb3':'Xanh lam','#d6485c':'Đỏ hồng','#38955c':'Xanh lá','#dba71f':'Vàng'};
export const boardToolbar = `
  <div class="vact-board-group" role="group" aria-label="Lịch sử bảng">
    ${action('undo','Hoàn tác','disabled')}${action('redo','Làm lại','disabled')}
  </div>
  <div class="vact-board-group" role="group" aria-label="Công cụ vẽ">
    ${tool('select','Chọn và di chuyển')}${tool('pen','Bút vẽ')}${tool('marker','Bút tô sáng')}${tool('eraser','Tẩy nét')}
    ${tool('line','Đường thẳng')}${tool('arrow','Mũi tên')}${tool('rect','Hình chữ nhật')}${tool('ellipse','Hình elip')}
    ${tool('text','Thêm chữ')}${tool('ink','Khoanh chữ viết tay')}${tool('ruler','Thước đo')}${tool('hand','Kéo bảng')}
  </div>
  <div class="vact-board-group" role="group" aria-label="Màu và độ dày nét">
    <input type="color" aria-label="Màu tùy chọn" value="#49382e">
    ${Object.entries(palette).map(([hex,label],i)=>`<button type="button" class="vact-board-swatch" data-ink="${hex}" style="--ink:${hex}" aria-label="${label}" title="${label}" aria-pressed="${i===0}"></button>`).join('')}
    <input type="range" aria-label="Độ dày nét" min="1" max="20" value="3"><output data-brush-size>3 px</output>
  </div>
  <div class="vact-board-group" role="group" aria-label="Công cụ bảng">
    ${action('emoji','Chèn biểu tượng','aria-expanded="false" aria-controls="vact-board-emoji"')}
    ${action('import','Mở tệp bảng')}
    ${action('export','Tải ảnh PNG')}
    ${action('fullscreen','Toàn màn hình')}
    ${action('settings','Cài đặt bảng','aria-expanded="false" aria-controls="vact-board-settings"')}
  </div>`;

export const documentToolbar = `
  <div class="vact-board-group vact-document-tools" role="group" aria-label="Tài liệu V-ACT">
    <button type="button" class="vact-document-shortcut" data-doc-import>Nhập tài liệu</button>
    <div class="vact-catalog-anchor">
      <button type="button" class="vact-document-shortcut" data-doc-pages aria-label="Các trang" aria-controls="vact-document-pages" aria-expanded="false">Các trang</button>
      <section class="paper vact-catalog vact-document-pages" id="vact-document-pages" aria-labelledby="vact-document-pages-title" inert>
        <div class="vact-catalog-head">
          <h2 id="vact-document-pages-title">Các trang</h2>
          <button class="vact-catalog-close" type="button" data-doc-close aria-label="Đóng danh sách trang">×</button>
        </div>
        <p class="muted small" data-doc-name>Chưa mở tài liệu.</p>
        <label class="field" hidden><span>Tài liệu đã lưu</span><select data-doc-library></select></label>
        <div class="vact-document-commands" hidden>
          <button type="button" class="btn btn-soft btn-sm" data-doc-open>Mở tài liệu</button>
          <button type="button" class="btn btn-soft btn-sm" data-doc-scratch>Về bảng nháp</button>
          <button type="button" class="btn btn-soft btn-sm" data-doc-save>Lưu ghi chú</button>
          <button type="button" class="btn btn-primary btn-sm" data-doc-pdf>Tải PDF</button>
          <button type="button" class="btn btn-soft btn-sm" data-doc-delete>Xóa tài liệu</button>
        </div>
        <p class="muted small" data-doc-status role="status"></p>
        <ul class="vact-document-page-list" data-doc-page-list></ul>
      </section>
    </div>
  </div>`;

export const boardSurface = panels => `
  <div class="vact-ruler-options" hidden>
    <label for="vact-ruler-length">Độ dài (cm)</label>
    <input id="vact-ruler-length" type="text" inputmode="decimal" maxlength="6" placeholder="3,54" aria-describedby="vact-ruler-hint">
    <span id="vact-ruler-hint" class="small muted">Nhập số rồi kéo theo hướng muốn kẻ. Để trống để kéo tự do.</span>
  </div>
  <div class="vact-board-stage">
    <canvas class="vact-board-canvas" aria-label="Bảng vẽ V-ACT. Dùng chuột, bút cảm ứng hoặc ngón tay." tabindex="0"></canvas>
    <form class="vact-board-editor" hidden>
      <label class="field"><span data-text-label>Chữ trên bảng</span><textarea rows="4" maxlength="280" required aria-describedby="vact-board-text-help"></textarea></label>
      <p id="vact-board-text-help" class="small muted">Enter để chèn · Shift+Enter để xuống dòng</p>
      <button class="btn btn-primary btn-sm" type="submit">Chèn</button>
      <button class="btn btn-soft btn-sm" data-text-cancel type="button">Hủy</button>
    </form>
    ${inkControls}
    <div class="vact-board-hud">
      <span data-coordinate aria-hidden="true">X: 0 · Y: 0</span>
      <button type="button" data-zoom="-1" aria-label="Thu nhỏ">−</button>
      <button type="button" data-reset-view aria-label="Về vị trí ban đầu">100%</button>
      <button type="button" data-zoom="1" aria-label="Phóng to">+</button>
      <button type="button" data-fit-width hidden>Vừa ngang</button>
    </div>
    <canvas class="vact-board-map" width="140" height="94" aria-label="Bản đồ tổng quan" tabindex="0"></canvas>
    <div id="vact-board-emoji" class="vact-board-pane vact-board-emoji" hidden>
      <h3>Chèn biểu tượng</h3>
      <div>${['✦','✅','⭐','💡','📌','❓','🌷','🔥'].map(emoji=>`<button type="button" data-emoji="${emoji}">${emoji}</button>`).join('')}</div>
    </div>
    <section id="vact-board-settings" class="vact-board-pane" aria-label="Cài đặt bảng trắng" hidden>
      <h3 data-scratch-background>Nền bảng</h3>
      <div class="vact-board-options" data-scratch-background>${Object.entries(backgrounds).map(([id,name])=>`<button type="button" data-background="${id}" aria-pressed="false"><span class="vact-board-preview" data-preview="${id}" aria-hidden="true"></span>${name}</button>`).join('')}</div>
      <h3>Mẫu bảng</h3>
      <div class="vact-board-options">${Object.entries(templates).map(([id,[name]])=>`<button type="button" data-template="${id}">${name}</button>`).join('')}</div>
      <h3>Mẫu của tôi</h3>
      <button type="button" class="btn btn-soft btn-sm" data-save-template>Lưu bảng làm mẫu</button>
      <div data-user-templates></div>
      <h3>Hiển thị</h3>
      <label class="field"><span>Con trỏ</span><select data-board-cursor><option value="crosshair">Chữ thập</option><option value="brush">Viền theo cỡ bút</option><option value="auto">Mặc định</option></select></label>
      <label class="vact-board-check"><input type="checkbox" data-map-toggle checked> Bản đồ tổng quan</label>
      <button type="button" class="btn btn-soft btn-sm" data-clear-board>Xóa nét trên bảng</button>
    </section>
    ${panels}
  </div>
  <input type="file" data-doc-file accept=".pdf,.docx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation" hidden>
  <input type="file" data-import-board accept=".json,application/json" hidden>
  <p class="vact-board-status small muted" data-board-status role="status"></p>`;
