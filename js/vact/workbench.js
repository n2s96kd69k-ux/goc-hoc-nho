import { boardSurface, boardToolbar, documentToolbar } from './board-ui.js?v=document-header';
import { bindWhiteboard } from './whiteboard.js?v=exercise-cards';

const noteKey = 'goc-hoc-nho.vact-note.v1';

export function bindWorkbench(root, signal) {
  bindWhiteboard(root, signal);
  const note = root.querySelector('#vact-note textarea');
  const status = root.querySelector('.vact-note-status');
  const notePanel = root.querySelector('[data-panel=note]');
  const calculator = root.querySelector('[data-panel=calculator]');
  const buttons = [...root.querySelectorAll('button[data-tool]')];
  let loading;
  try { note.value = localStorage.getItem(noteKey) ?? ''; }
  catch { status.textContent = 'Trình duyệt chưa cho đọc bản ghi đã lưu.'; }

  function save(value) {
    try {
      if (value) localStorage.setItem(noteKey,value);
      else localStorage.removeItem(noteKey);
      status.textContent = value ? 'Đã lưu trên trình duyệt này.' : 'Đã xóa ghi chú.';
      return true;
    } catch {
      status.textContent = 'Chưa lưu được thay đổi trên trình duyệt này.';
      return false;
    }
  }

  note.addEventListener('input',()=>{ status.textContent = 'Chưa lưu thay đổi.'; });
  root.querySelector('[data-save]').onclick = () => save(note.value);
  root.querySelector('[data-delete]').onclick = () => {
    if (save('')) { note.value = ''; note.focus(); }
  };

  function loadCalculator() {
    if (loading) return;
    calculator.textContent = 'Đang tải máy tính…';
    loading = import('./calculator.js?v=vact-workbench').then(({mountCalculator})=>{
      if (calculator.isConnected) mountCalculator(calculator);
    }).catch(()=>{
      if (!calculator.isConnected) return;
      loading = null;
      calculator.textContent = 'Chưa tải được máy tính. ';
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'btn btn-soft';
      retry.textContent = 'Thử lại';
      retry.onclick = loadCalculator;
      calculator.append(retry);
    });
  }

  root.addEventListener('vact:open-panel', event => {
    if (event.detail === 'note' || event.detail === 'calculator') return;
    notePanel.hidden = calculator.hidden = true;
    for (const tab of buttons) tab.setAttribute('aria-expanded','false');
  });

  for (const button of buttons) button.onclick = () => {
    const open = button.getAttribute('aria-expanded') === 'false';
    const showNotes = button.dataset.tool === 'note';
    if (open) root.dispatchEvent(new CustomEvent('vact:open-panel', {detail:button.dataset.tool}));
    notePanel.hidden = !open || !showNotes;
    calculator.hidden = !open || showNotes;
    for (const tab of buttons) tab.setAttribute('aria-expanded',String(open && tab === button));
    if (!calculator.hidden) loadCalculator();
  };
}

const panels = `
    <div id="vact-note" class="vact-board-pane vact-workbench-pane" data-panel="note" hidden>
      <label class="field"><span>Ghi chú tạm</span>
        <textarea rows="8" maxlength="16000" placeholder="Ghi công thức, phép tính hoặc cách giải cần nhớ…"></textarea>
      </label>
      <div class="vact-calc-actions">
        <button type="button" class="btn btn-primary" data-save>Lưu</button>
        <button type="button" class="btn btn-soft" data-delete>Xóa</button>
      </div>
      <p class="small muted vact-note-status" role="status"></p>
    </div>
    <div id="vact-calculator" class="vact-board-pane vact-workbench-pane" data-panel="calculator" hidden></div>
`;

export const workbench = catalog => `
  <section class="vact-workbench" id="vact-workbench" aria-labelledby="vact-workbench-title">
    <div class="paper vact-board-toolbar">
      <h1 id="vact-workbench-title" tabindex="-1">Bảng nháp</h1>
      <div class="vact-board-group vact-tools" role="group" aria-label="Công cụ bàn nháp">
        <button type="button" class="vact-shortcut" data-tool="note" aria-controls="vact-note" aria-expanded="false">Ghi chú</button>
        <button type="button" class="vact-shortcut" data-tool="calculator" aria-controls="vact-calculator" aria-expanded="false">Máy tính</button>
        ${catalog}
      </div>
      ${documentToolbar}
      <div class="vact-board-controls">${boardToolbar}</div>
    </div>
    ${boardSurface(panels)}
    <article class="paper vact-detail" id="vact-detail" aria-labelledby="vact-detail-title" hidden></article>
  </section>`;
