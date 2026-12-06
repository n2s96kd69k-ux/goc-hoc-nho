(() => {
  const key = 'ghn_appearance';
  const root = document.documentElement;
  const color = document.querySelector('meta[name="theme-color"]');

  function applyTheme(dark) {
    root.dataset.theme = dark ? 'dark' : 'light';
    if (color) color.content = dark ? '#191721' : '#FFF8EC';
    const toggle = document.getElementById('theme-toggle');
    if (toggle) toggle.checked = dark;
  }

  try {
    applyTheme(localStorage.getItem(key) === 'dark');
  } catch {
    applyTheme(false);
  }

  document.addEventListener('change', event => {
    const toggle = event.target;
    if (toggle.id !== 'theme-toggle') return;
    applyTheme(toggle.checked);
    const status = document.getElementById('theme-save-status');
    try {
      localStorage.setItem(key, root.dataset.theme);
      if (status) status.textContent = '';
    } catch {
      if (status) status.textContent = 'Giao diện đã đổi. Trình duyệt chưa lưu được lựa chọn.';
    }
  });

  window.addEventListener('storage', event => {
    if (event.storageArea === localStorage && (event.key === key || event.key === null)) {
      applyTheme(event.newValue === 'dark');
    }
  });
})();
