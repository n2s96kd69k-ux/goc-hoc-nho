const noteKey = 'goc-hoc-nho.vact-note.v1';

export function bindWorkbench(root) {
  const note = root.querySelector('textarea');
  const status = root.querySelector('[role=status]');
  const notePanel = root.querySelector('[data-panel=note]');
  const calculator = root.querySelector('[data-panel=calculator]');
  const buttons = [...root.querySelectorAll('[data-tool]')];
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

  for (const button of buttons) button.onclick = () => {
    const showNotes = button.dataset.tool === 'note';
    notePanel.hidden = !showNotes;
    calculator.hidden = showNotes;
    for (const tab of buttons) tab.setAttribute('aria-pressed',String(tab === button));
    if (!showNotes) loadCalculator();
  };
}

export const workbench = `
  <section class="paper vact-workbench" id="vact-workbench" aria-labelledby="vact-workbench-title">
    <h2 id="vact-workbench-title" tabindex="-1">Bàn nháp V-ACT</h2>
    <div class="vact-tools" role="group" aria-label="Công cụ bàn nháp">
      <button type="button" class="btn btn-soft" data-tool="note" aria-controls="vact-note" aria-pressed="true">Ghi chú</button>
      <button type="button" class="btn btn-soft" data-tool="calculator" aria-controls="vact-calculator" aria-pressed="false">Máy tính</button>
    </div>
    <div id="vact-note" data-panel="note">
      <label class="field"><span>Ghi chú tạm</span>
        <textarea rows="11" maxlength="16000" placeholder="Ghi công thức, phép tính hoặc cách giải cần nhớ…"></textarea>
      </label>
      <div class="vact-calc-actions">
        <button type="button" class="btn btn-primary" data-save>Lưu</button>
        <button type="button" class="btn btn-soft" data-delete>Xóa</button>
      </div>
      <p class="small muted vact-note-status" role="status"></p>
    </div>
    <div id="vact-calculator" data-panel="calculator" hidden></div>
  </section>`;
