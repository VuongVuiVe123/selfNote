// Markdown rút gọn. Mọi chữ đều được escape trước, rồi mới thêm thẻ, nên nội dung lạ không chạy được mã.
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

const inl = s => s.split(/(`[^`]+`)/).map((p, i) => i % 2 ? '<code>' + esc(p.slice(1, -1)) + '</code>' : esc(p)
  .replace(/!\[(.*?)\]\((\/files\/[\w./-]+)\)/g, '<img src="$2" alt="$1" loading="lazy">')
  .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/files\/[\w./-]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
  .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>')
  .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/==(.+?)==/g, '<mark>$1</mark>').replace(/~~(.+?)~~/g, '<s>$1</s>')
  .replace(/(^|[^\w*])\*([^*\s](?:[^*]*?[^*\s])?)\*(?!\w)/g, '$1<em>$2</em>')).join('');

const cells = l => l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim());
const starts = l => /^\s*(```|#{1,6}\s|>|[-*+]\s|\d+[.)]\s|---+\s*$)/.test(l);

export function md(src) {
  const L = String(src ?? '').replace(/\r/g, '').split('\n'), out = []; let i = 0, m;
  while (i < L.length) {
    const l = L[i];
    if (!l.trim()) { i++; continue; }
    if (/^\s*```/.test(l)) { const b = []; i++; while (i < L.length && !/^\s*```/.test(L[i])) b.push(L[i++]); i++; out.push('<pre><code>' + esc(b.join('\n')) + '</code></pre>'); continue; }
    if (m = l.match(/^\s*(#{1,6})\s+(.*)/)) { const h = Math.min(5, m[1].length + 1 < 3 ? 3 : m[1].length + 1); out.push(`<h${h}>${inl(m[2])}</h${h}>`); i++; continue; }
    if (/^\s*---+\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (l.includes('|') && (L[i + 1] || '').includes('|') && /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(L[i + 1])) {
      const h = cells(l), r = []; i += 2; while (i < L.length && L[i].includes('|')) r.push(cells(L[i++]));
      out.push('<div class="scroll"><table><tr>' + h.map(c => `<th>${inl(c)}</th>`).join('') + '</tr>' + r.map(x => '<tr>' + x.map(c => `<td>${inl(c)}</td>`).join('') + '</tr>').join('') + '</table></div>'); continue;
    }
    if (/^\s*>/.test(l)) { const b = []; while (i < L.length && /^\s*>/.test(L[i])) b.push(inl(L[i++].replace(/^\s*>\s?/, ''))); out.push('<blockquote>' + b.join('<br>') + '</blockquote>'); continue; }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) { let html; [html, i] = items(L, i); out.push(html); continue; }
    const b = [inl(l)]; i++; while (i < L.length && L[i].trim() && !starts(L[i])) b.push(inl(L[i++])); out.push('<p>' + b.join('<br>') + '</p>');
  }
  return out.join('');
}

function items(L, i) {
  const re = /^(\s*)([-*+]|(\d+)[.)])\s+(.*)/, first = L[i].match(re), base = first[1].length, ol = first[3] !== undefined, li = [];
  while (i < L.length) {
    const m = L[i].match(re);
    if (m && m[1].length > base + 1 && li.length) { let sub; [sub, i] = items(L, i); li[li.length - 1].t += sub; continue; }
    if (m && m[1].length >= base - 1 && (m[3] !== undefined) === ol) {
      const t = m[4].match(/^\[([ xX])\]\s+(.*)/);
      li.push(t ? { todo: 1, t: `<input type="checkbox" data-line="${i}" ${t[1] === ' ' ? '' : 'checked'}> ${inl(t[2])}` } : { t: inl(m[4]) }); i++; continue;
    }
    if (!m && L[i].trim() && /^\s{2,}/.test(L[i]) && li.length && !starts(L[i])) { li[li.length - 1].t += '<br>' + inl(L[i].trim()); i++; continue; }
    break;
  }
  return [(ol ? `<ol start="${+first[3]}">` : '<ul>') + li.map(x => `<li${x.todo ? ' class="todo"' : ''}>${x.t}</li>`).join('') + (ol ? '</ol>' : '</ul>'), i];
}
