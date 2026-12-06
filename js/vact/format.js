import { escapeHtml } from '../utils.js';

const tokens = 'b|i|(?:color|mark)-(?:green|blue|gold|pink|purple|[0-9a-f]{6})';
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
    const hex = /^(color|mark)-([0-9a-f]{6})$/.exec(token);
    if (hex) {
      const property = hex[1] === 'color' ? 'color' : 'background-color';
      html += `<span data-vact-tone="${hex[1]}" style="${property}:#${hex[2]}">${inner}</span>`;
    } else html += token === 'b' || token === 'i'
      ? `<${tag}>${inner}</${tag}>`
      : `<span class="vact-format-${token}">${inner}</span>`;
    text = text.slice(match.index + whole.length);
  }
  return html + escapeHtml(text);
}
