import { escapeHtml } from '../utils.js';

export const colors = { green: 'Xanh lá', blue: 'Xanh dương', gold: 'Vàng', pink: 'Hồng', purple: 'Tím' };

const tokens = 'b|i|(?:color|mark)-(?:green|blue|gold|pink|purple)';
const paired = new RegExp(`\\[(${tokens})\\]([^\\r\\n]*?)\\[/\\1\\]`);
const anyToken = new RegExp(`\\[/?(?:${tokens})\\]`, 'g');

export const plainContent = text => text.replace(anyToken, '');

export function formatContent(text, depth = 0) {
  if (depth >= 12) return escapeHtml(text);
  let html = '';
  let match;
  while ((match = paired.exec(text))) {
    const [whole, token, contents] = match;
    html += escapeHtml(text.slice(0, match.index));
    const inner = formatContent(contents, depth + 1);
    const tag = token === 'b' ? 'strong' : token === 'i' ? 'em' : 'span';
    html += token === 'b' || token === 'i'
      ? `<${tag}>${inner}</${tag}>`
      : `<span class="vact-format-${token}">${inner}</span>`;
    text = text.slice(match.index + whole.length);
  }
  return html + escapeHtml(text);
}
