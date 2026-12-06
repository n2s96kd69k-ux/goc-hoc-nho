import { toast } from '../components/toast.js';

export function bindTextMenu(form) {
  const menu = form.querySelector('.admin-text-menu');
  if (typeof menu?.showPopover !== 'function') {
    if (menu) menu.hidden = true;
    return;
  }

  const actions = [...menu.querySelectorAll('button')];
  const fieldFrom = element =>
    element.matches('textarea, input:not([type]), input[type="text"]') && !element.matches(':disabled, [readonly]')
      ? element : null;
  const isOpen = () => menu.matches(':popover-open');
  const close = () => { if (isOpen()) menu.hidePopover(); };
  let selection;

  function open(field, x, y, focusMenu = false) {
    field.focus({preventScroll: true});
    const start = field.selectionStart;
    const end = field.selectionEnd;
    selection = {field, start, end, value: field.value};
    actions.forEach(button => {
      button.disabled = start === end && ['cut', 'copy'].includes(button.dataset.textAction);
    });

    if (!isOpen()) menu.showPopover();
    const {width, height} = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
    if (focusMenu) actions.find(button => !button.disabled)?.focus();
  }

  form.addEventListener('pointerup', event => {
    const field = fieldFrom(event.target);
    if (!field || event.pointerType !== 'mouse' || event.button !== 0) return;
    requestAnimationFrame(() => {
      if (document.activeElement === field && field.selectionStart !== field.selectionEnd) {
        open(field, event.clientX, event.clientY + 10);
      }
    });
  });

  form.addEventListener('contextmenu', event => {
    const field = fieldFrom(event.target);
    if (!field || event.pointerType === 'touch') return;
    event.preventDefault();
    open(field, event.clientX, event.clientY);
  });

  form.addEventListener('keydown', event => {
    const field = fieldFrom(event.target);
    if (field && (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))) {
      event.preventDefault();
      const {left, bottom} = field.getBoundingClientRect();
      open(field, left, bottom + 6, true);
    } else if (event.key === 'Escape' && isOpen()) {
      event.preventDefault();
      close();
      selection?.field.focus({preventScroll: true});
    }
  });

  form.addEventListener('input', close);
  form.addEventListener('reset', close);
  form.addEventListener('submit', close);
  menu.addEventListener('pointerdown', event => event.preventDefault());
  menu.addEventListener('click', async event => {
    const action = event.target.closest('button')?.dataset.textAction;
    if (!action || !selection) return;
    const {field, start, end, value} = selection;
    close();
    if (!field.isConnected || field.matches(':disabled')) return;
    field.focus({preventScroll: true});
    field.setSelectionRange(start, end);
    if (action === 'select') {
      field.select();
      return;
    }

    let replacement = '';
    try {
      if (action === 'paste') {
        const clipboardText = await navigator.clipboard.readText();
        replacement = field instanceof HTMLInputElement
          ? clipboardText.replace(/[\r\n]+/g, ' ')
          : clipboardText.replace(/\r\n?/g, '\n');
        if (!replacement) return;
      } else {
        await navigator.clipboard.writeText(value.slice(start, end));
        if (action === 'copy') return;
      }
    } catch {
      const shortcuts = {cut:'X', copy:'C', paste:'V'};
      toast(`Trình duyệt chưa cấp quyền clipboard. Dùng Ctrl+${shortcuts[action]} hoặc ⌘+${shortcuts[action]}.`);
      return;
    }

    if (!field.isConnected || field.matches(':disabled') || document.activeElement !== field
      || field.value !== value || field.selectionStart !== start || field.selectionEnd !== end) return;
    if (field.maxLength >= 0) {
      replacement = replacement.slice(0, Math.max(0, field.maxLength - value.length + end - start));
    }
    if ((replacement || end > start)
      && !document.execCommand?.(replacement ? 'insertText' : 'delete', false, replacement)) {
      field.setRangeText(replacement, start, end, 'end');
      field.dispatchEvent(new Event('input', {bubbles: true}));
    }
  });
}
