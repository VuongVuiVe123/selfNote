// Markdown rút gọn. Mọi chữ đều được escape trước, rồi mới thêm thẻ, nên nội dung lạ không chạy được mã.
// Cỡ chữ, màu, gạch chân, căn lề không có trong Markdown nên ghi bằng vài thẻ HTML quen thuộc:
// <font size="5">, <font color="#c8102e">, <u>, <em>, <mark class="g">, <p align="center">. Thẻ khác hiện nguyên chữ.
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');

const TAGS = [
  [/&#60;u&#62;/g, /&#60;\/u&#62;/g, () => '<u>', '</u>'],
  [/&#60;em&#62;/g, /&#60;\/em&#62;/g, () => '<em>', '</em>'],
  [/&#60;mark class=&#34;([gpb])&#34;&#62;/g, /&#60;\/mark&#62;/g, (_, c) => `<mark class="${c}">`, '</mark>'],
  [/&#60;font (?:size=&#34;([1-7])&#34;|color=&#34;(#[0-9a-f]{6})&#34;)&#62;/g, /&#60;\/font&#62;/g, (_, z, k) => z ? `<font size="${z}">` : `<font color="${k}">`, '</font>']
];
/** Chữ trong một dòng. br: hiểu <br> là xuống dòng (chỉ trong ô bảng và đoạn căn lề). */
export function inl(src, br) {
  const hold = [], keep = h => `\uE000${hold.push(h) - 1}\uE001`;
  let s = esc(String(src).replace(/[\uE000\uE001]/g, '').replace(/`([^`]+)`|\\([*=~`<])/g, (_, c, e) => { const h = c ? '<code>' + esc(c) + '</code>' : esc(e); return keep(h); }));
  if (br) s = s.replace(/&#60;br ?\/?&#62;/g, '<br>');
  for (const [a, b, open, close] of TAGS) { const n = s.match(a)?.length; if (n && n === s.match(b)?.length) s = s.replace(a, open).replace(b, close); }
  return s.replace(/!\[(.*?)\]\((\/files\/[\w./-]+)\)/g, '<img src="$2" alt="$1" loading="lazy">')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+|\/files\/[\w./-]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>')
    .replace(/\*\*(.+?)\*\*(?!\*)/g, '<b>$1</b>').replace(/==(.+?)==/g, '<mark>$1</mark>').replace(/~~(.+?)~~/g, '<s>$1</s>')
    .replace(/(^|[^\w*])\*([^*\s](?:[^*]*?[^*\s])?)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/\uE000(\d+)\uE001/g, (_, i) => hold[i]);
}

const cells = l => l.trim().replace(/^\||(?<!\\)\|$/g, '').split(/(?<!\\)\|/).map(c => c.trim().replace(/\\\|/g, '|'));
export const starts = l => /^\s*(```|#{1,6}\s|>|[-*+]\s|\d+[.)]\s|---+\s*$)/.test(l);
const ALIGN = /^<(p|h[2-5]) align="(center|right|justify)">(.*)<\/\1>$/;
/** Dấu \ đầu dòng nghĩa là dòng này chỉ là chữ, không phải tiêu đề hay danh sách */
const line = l => inl(l[0] === '\\' && starts(l.slice(1)) ? l.slice(1) : l);

/** gaps: giữ các dòng trống người viết cố ý chừa ra (dùng cho trình soạn thảo) */
export function md(src, gaps) {
  const L = String(src ?? '').replace(/\r/g, '').split('\n'), out = []; let i = 0, m, head = false;
  while (i < L.length) {
    const l = L[i];
    if (!l.trim()) { let k = 0; while (i < L.length && !L[i].trim()) { k++; i++; } if (gaps && out.length && i < L.length) out.push('<p><br></p>'.repeat(Math.floor((head ? k : k - 1) / 2))); continue; }
    head = false;
    if (/^\s*```/.test(l)) { const b = [], lang = l.trim().slice(3).match(/^[\w+#-]*/)[0]; i++; while (i < L.length && !/^\s*```/.test(L[i])) b.push(L[i++]); i++; out.push(`<pre${lang ? ` data-lang="${esc(lang)}"` : ''}><code>` + esc(b.join('\n')) + '</code></pre>'); continue; }
    if (m = l.match(/^\s*(#{1,6})\s+(.*)/)) { const h = Math.min(5, m[1].length + 1); out.push(`<h${h}>${inl(m[2])}</h${h}>`); head = true; i++; continue; }
    if (m = l.match(ALIGN)) { out.push(`<${m[1]} style="text-align:${m[2]}">${inl(m[3], true)}</${m[1]}>`); head = m[1] !== 'p'; i++; continue; }
    if (/^\s*---+\s*$/.test(l)) { out.push('<hr>'); i++; continue; }
    if (l.includes('|') && (L[i + 1] || '').includes('|') && /^\s*\|?[\s:|-]*-[\s:|-]*$/.test(L[i + 1])) {
      const h = cells(l), r = []; i += 2; while (i < L.length && L[i].includes('|')) r.push(cells(L[i++]));
      out.push('<div class="scroll"><table><tr>' + h.map(c => `<th>${inl(c, true)}</th>`).join('') + '</tr>' + r.map(x => '<tr>' + x.map(c => `<td>${inl(c, true)}</td>`).join('') + '</tr>').join('') + '</table></div>'); continue;
    }
    if (/^\s*>/.test(l)) { const b = []; while (i < L.length && /^\s*>/.test(L[i])) b.push(inl(L[i++].replace(/^\s*>\s?/, ''))); out.push('<blockquote>' + b.join('<br>') + '</blockquote>'); continue; }
    if (/^\s*([-*+]|\d+[.)])\s+/.test(l)) { let html; [html, i] = items(L, i); out.push(html); continue; }
    const b = [line(l)]; i++; while (i < L.length && L[i].trim() && !starts(L[i]) && !ALIGN.test(L[i])) b.push(line(L[i++])); out.push('<p>' + b.join('<br>') + '</p>');
  }
  return out.join('');
}

function items(L, i) {
  const re = /^(\s*)([-*+]|(\d+)[.)])\s+(.*)/, first = L[i].match(re), base = first[1].length, ol = first[3] !== undefined, li = [];
  while (i < L.length) {
    const m = L[i].match(re);
    if (m && m[1].length > base + 1 && li.length) { let sub; [sub, i] = items(L, i); li[li.length - 1].t += sub; continue; }
    if (m && m[1].length >= base - 1 && (m[3] !== undefined) === ol) {
      const t = m[4].match(/^\[([ xX])\](?:\s+(.*)|$)/);
      li.push(t ? { todo: 1, t: `<input type="checkbox" data-line="${i}" ${t[1] === ' ' ? '' : 'checked'}> ${inl(t[2] || '')}` } : { t: line(m[4]) }); i++; continue;
    }
    if (!m && L[i].trim() && /^\s{2,}/.test(L[i]) && li.length && !starts(L[i])) { li[li.length - 1].t += '<br>' + line(L[i].trim()); i++; continue; }
    break;
  }
  return [(ol ? `<ol start="${+first[3]}">` : '<ul>') + li.map(x => `<li${x.todo ? ' class="todo"' : ''}>${x.t}</li>`).join('') + (ol ? '</ol>' : '</ul>'), i];
}
