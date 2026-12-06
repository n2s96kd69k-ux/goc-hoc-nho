import { toast } from '../components/toast.js';

export function bindTextMenu(form) {
  const menu = form.querySelector('.admin-text-menu');
  const nativePopover = typeof menu.showPopover === 'function';
  if (!nativePopover) {
    menu.removeAttribute('popover');
    menu.hidden = true;
  }

  const actions = [...menu.querySelectorAll('button')];
  const fieldFrom = element => {
    const field = element.closest('textarea, input:not([type]), input[type="text"], [data-vact-editor]');
    return field && !field.matches(':disabled, [readonly], [contenteditable="false"]') ? field : null;
  };
  function selectedRange(field) {
    const current = getSelection();
    return current.rangeCount && field.contains(current.getRangeAt(0).commonAncestorContainer)
      ? current.getRangeAt(0).cloneRange() : null;
  }
  const hasSelection = field => field.isContentEditable
    ? selectedRange(field)?.collapsed === false : field.selectionStart !== field.selectionEnd;
  const isOpen = () => nativePopover ? menu.matches(':popover-open') : !menu.hidden;
  const outside = event => { if (!menu.contains(event.target)) close(); };
  function close() {
    if (!isOpen()) return;
    if (nativePopover) menu.hidePopover();
    else {
      menu.hidden = true;
      document.removeEventListener('pointerdown', outside, true);
    }
  }
  let selection;

  function open(field, x, y, focusMenu = false) {
    field.focus({preventScroll: true});
    const start = field.selectionStart;
    const end = field.selectionEnd;
    const range = field.isContentEditable ? selectedRange(field) : null;
    selection = {field, start, end, range, value: field.isContentEditable ? field.innerHTML : field.value};
    actions.forEach(button => {
      button.disabled = !hasSelection(field) && ['cut', 'copy'].includes(button.dataset.textAction);
    });

    if (!isOpen()) {
      if (nativePopover) menu.showPopover();
      else {
        menu.hidden = false;
        document.addEventListener('pointerdown', outside, true);
      }
    }
    const {width, height} = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, Math.min(y, innerHeight - height - 8))}px`;
    if (focusMenu) actions.find(button => !button.disabled)?.focus();
  }

  form.addEventListener('pointerup', event => {
    const field = fieldFrom(event.target);
    if (!field || event.pointerType !== 'mouse' || event.button !== 0) return;
    requestAnimationFrame(() => {
      if (document.activeElement === field && hasSelection(field)) {
        open(field, event.clientX, event.clientY + 10);
      }
    });
  });

  form.addEventListener('contextmenu', event => {
    const field = fieldFrom(event.target);
    if (!field) return;
    event.preventDefault();
    open(field, event.clientX, event.clientY);
  }, {capture: true});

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
    const {field, start, end, range, value} = selection;
    const rich = field.isContentEditable;
    close();
    if (!field.isConnected || field.matches(':disabled, [contenteditable="false"]')) return;
    field.focus({preventScroll: true});
    if (rich) {
      const current = getSelection();
      current.removeAllRanges();
      if (range) current.addRange(range);
      else {
        current.selectAllChildren(field);
        current.collapseToEnd();
      }
    } else field.setSelectionRange(start, end);
    if (action === 'select') {
      if (rich) getSelection().selectAllChildren(field);
      else field.select();
      return;
    }

    let replacement = '';
    try {
      if (action === 'paste') {
        const clipboardText = await navigator.clipboard.readText();
        replacement = field instanceof HTMLInputElement || field.getAttribute('aria-multiline') === 'false'
          ? clipboardText.replace(/[\r\n]+/g, ' ')
          : clipboardText.replace(/\r\n?/g, '\n');
        if (!replacement) return;
      } else {
        await navigator.clipboard.writeText(rich ? range?.toString() || '' : value.slice(start, end));
        if (action === 'copy') return;
      }
    } catch {
      const shortcuts = {cut:'X', copy:'C', paste:'V'};
      toast(`Trình duyệt chưa cấp quyền clipboard. Dùng Ctrl+${shortcuts[action]} hoặc ⌘+${shortcuts[action]}.`);
      return;
    }

    if (rich) {
      if (field.isConnected && field.isContentEditable && document.activeElement === field && field.innerHTML === value) {
        if (range) {
          getSelection().removeAllRanges();
          getSelection().addRange(range);
        }
        document.execCommand(replacement ? 'insertText' : 'delete', false, replacement);
        field.dispatchEvent(new Event('input', {bubbles:true}));
      }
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
