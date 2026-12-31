// Trình soạn thảo thấy sao được vậy. Ghi chú vẫn lưu bằng Markdown (md.js) để Claude đọc được và xuất file được.
// Mọi lệnh định dạng đi theo một đường: đọc trang thành danh sách khối (flat), sửa danh sách, vẽ lại (toHtml).
import { md, inl, esc, starts } from './md.js';

const BLOCKS = 'P DIV H1 H2 H3 H4 H5 H6 UL OL LI BLOCKQUOTE PRE TABLE THEAD TBODY TFOOT TR TD TH CAPTION HR SECTION ARTICLE HEADER FOOTER MAIN ASIDE NAV FIGURE FIGCAPTION DL DT DD FORM FIELDSET DETAILS SUMMARY ADDRESS'.split(' ');
const SKIP = 'STYLE SCRIPT META TITLE HEAD LINK TEMPLATE INPUT BUTTON SELECT TEXTAREA SVG NOSCRIPT IFRAME OBJECT'.split(' ');
const isB = n => n.nodeType === 1 && BLOCKS.includes(n.tagName), isL = b => b.t === 'ul' || b.t === 'ol' || b.t === 'todo', isH = b => /^h\d$/.test(b.t);
const ZW = /\u200b/g, HREF = /^(https?:\/\/[^\s)]+|\/files\/[\w./-]+)$/, FILE = /^\/files\/[\w./-]+$/;
export const INKS = ['#c8102e', '#b45309', '#0b7a53', '#1458a6', '#7a3e9d', '#66727a'];

/* ---------- Trang đang hiện → danh sách khối ---------- */
// Định dạng của một mẩu chữ: a link, z cỡ, k màu, m tô sáng, u gạch chân, s gạch ngang, b đậm, i nghiêng, c code
function fmt(e, f, outside) {
  const t = e.tagName, g = { ...f };
  if (t === 'B' || t === 'STRONG') g.b = 1; else if (t === 'I' || t === 'EM') g.i = 1; else if (t === 'U' || t === 'INS') g.u = 1; else if (t === 'S' || t === 'DEL' || t === 'STRIKE') g.s = 1; else if (t === 'CODE' || t === 'KBD') g.c = 1;
  else if (t === 'MARK') g.m = ['g', 'p', 'b'].includes(e.className) ? e.className : 'y';
  else if (t === 'FONT') { const z = e.getAttribute('size'), k = e.getAttribute('color'); if (/^[1-7]$/.test(z)) g.z = z; if (/^#[0-9a-f]{6}$/.test(k)) g.k = k; if (g.z === '3') delete g.z; }
  else if (t === 'A') { let h = e.getAttribute('href') || ''; if (HREF.test(h = h.replace(/\)/g, '%29'))) g.a = h; }
  if (outside && e.style) { const w = e.style.fontWeight; if (w) { if (w === 'bold' || +w >= 600) g.b = 1; else delete g.b; } if (e.style.fontStyle === 'italic') g.i = 1; if (/underline/.test(e.style.textDecoration) && t !== 'A') g.u = 1; if (/line-through/.test(e.style.textDecoration)) g.s = 1; }
  return g;
}
function raws(nodes, o, f = {}, out = []) {
  for (const n of nodes) {
    if (n.nodeType === 3) { let s = n.data.replace(ZW, ''); if (!o.pre) s = s.replace(/[\t\n\r\u00a0]/g, ' '); out.push({ s, f, n }); }
    else if (n.nodeType !== 1 || SKIP.includes(n.tagName)) continue;
    else if (n.tagName === 'BR') out.push({ s: '\n', f: {}, n, br: 1 });
    else if (n.tagName === 'IMG') { const src = n.getAttribute('src') || ''; if (FILE.test(src)) out.push({ s: '\ufffc', img: src, alt: (n.alt || '').replace(/[\[\]\n]/g, ' '), f: {}, n }); }
    else if (isB(n)) { if (out.length && out.at(-1).s !== '\n') out.push({ s: '\n', f: {}, n }); raws(n.childNodes, o, f, out); }
    else raws(n.childNodes, o, fmt(n, f, o.outside), out);
  }
  return out;
}
const same = (a, b) => { const x = Object.keys(a), y = Object.keys(b); return x.length === y.length && x.every(k => a[k] === b[k]); };
function merge(r) { const out = []; for (const x of r) { if (!x.s) continue; const p = out.at(-1); if (p && !p.img && !x.img && p.s !== '\n' && x.s !== '\n' && same(p.f, x.f)) p.s += x.s; else out.push({ s: x.s, f: x.f, ...(x.img ? { img: x.img, alt: x.alt } : {}) }); } return out; }
function leaf(t, el, nodes, o, more) {
  const raw = raws(nodes, t === 'pre' ? { ...o, pre: 1 } : o); let r = raw.filter(x => x.s); if (r.at(-1)?.br) r = r.slice(0, -1); else if (o.live && t === 'pre' && r.at(-1)?.s.endsWith('\n')) r = [...r.slice(0, -1), { ...r.at(-1), s: r.at(-1).s.slice(0, -1) }];   // <br> cuối khối chỉ để giữ chỗ
  r = r.flatMap(x => t === 'pre' || x.s.length < 2 || !x.s.includes('\n') ? [x] : x.s.split(/(\n)/).map(s => ({ ...x, s })));
  if (o.outside && t !== 'pre') { r = merge(r.map(x => x.s === '\n' ? x : { ...x, s: x.s.replace(/ +/g, ' ') })); if (r[0]) r[0].s = r[0].s.replace(/^ +/, ''); }
  return { t, el, nodes: [...nodes], raw, r: t === 'pre' ? [{ s: r.map(x => x.s).join(''), f: {} }].filter(x => x.s) : merge(r), ...more };
}
function flat(root, o = {}) {
  const out = []; let run = [];
  const flush = () => { if (run.length) { const b = leaf('p', root, run, o); if (b.r.some(x => x.s.trim()) || (!o.outside && run.some(n => n.tagName === 'BR'))) out.push(b); } run = []; };
  for (const e of root.childNodes) {
    if (!isB(e)) { if (e.nodeType === 1 && !SKIP.includes(e.tagName) && [...e.querySelectorAll('*')].some(isB)) { flush(); out.push(...flat(e, o)); } else run.push(e); continue; }
    flush(); const t = e.tagName, al = (e.style.textAlign || e.getAttribute('align') || '').match(/^(center|right|justify)$/)?.[0], more = al && !o.outside ? { al } : {};
    if (t === 'UL' || t === 'OL') list(e, 0, o, out);
    else if (t === 'PRE') out.push(leaf('pre', e, e.childNodes, o, { lang: e.dataset.lang || '' }));
    else if (t === 'HR') out.push({ t: 'hr', el: e });
    else if (t === 'TABLE') { const rows = [...e.rows].map(r => [...r.cells].map(c => leaf('td', c, c.childNodes, o))).filter(r => r.length); if (rows.length) out.push({ t: 'table', el: e, rows }); }
    else if (t === 'BLOCKQUOTE') { if ([...e.children].some(isB)) out.push(...flat(e, o).map(b => b.t === 'p' ? { ...b, t: 'q' } : b)); else out.push(leaf('q', e, e.childNodes, o)); }
    else if ([...e.childNodes].some(n => isB(n) || (n.nodeType === 1 && [...n.querySelectorAll('*')].some(isB)))) out.push(...flat(e, o));
    else if (/^H\d$/.test(t)) out.push(leaf('h' + Math.min(5, Math.max(2, +t[1])), e, e.childNodes, o, more));
    else { const b = leaf('p', e, e.childNodes, o, more); if (!o.outside || b.r.some(x => x.s.trim())) out.push(b); }
  }
  flush(); return out;
}
function list(e, d, o, out) {
  let first = true;
  for (const li of e.children) {
    if (li.tagName === 'UL' || li.tagName === 'OL') { list(li, d + 1, o, out); continue; }
    const own = [], sub = []; for (const n of li.childNodes) (n.tagName === 'UL' || n.tagName === 'OL' ? sub : own).push(n);
    const box = own.find(n => n.tagName === 'INPUT') || (o.outside && li.querySelector(':scope>p>input,:scope>label>input')), todo = li.classList.contains('todo') || box?.type === 'checkbox';
    const b = leaf(todo ? 'todo' : e.tagName === 'OL' ? 'ol' : 'ul', li, own, o, { d }); if (todo) { b.done = li.dataset.done === '1' || !!box?.hasAttribute('checked'); if (box && b.r[0]) { b.r[0].s = b.r[0].s.replace(/^ /, ''); b.r = b.r.filter(x => x.s); } }
    if (first && e.tagName === 'OL') b.start = +e.getAttribute('start') || 1; first = false;
    out.push(b); for (const s of sub) list(s, d + 1, o, out);
  }
}
const leaves = B => B.flatMap(b => b.t === 'table' ? b.rows.flat() : b.t === 'hr' ? [] : [b]);

/* ---------- Danh sách khối → HTML ---------- */
const ORDER = ['a', 'z', 'k', 'm', 'u', 's', 'b', 'i', 'c'];
function emit(runs, open, close, text) {
  let out = '', on = [];
  const shut = n => { while (on.length > n) { const [k, v] = on.pop(); out += close(k, v); } };
  runs.forEach((x, i) => {   // định dạng nào kéo dài hơn thì mở trước, để thẻ lồng nhau gọn
    let n = 0; while (n < on.length && x.f[on[n][0]] === on[n][1]) n++; shut(n);
    const far = k => { if (k === 'a') return 1e9; if (k === 'c') return -1; let j = i; while (j < runs.length && runs[j].f[k] === x.f[k]) j++; return j; };
    for (const k of ORDER.filter(k => x.f[k] && !on.some(o => o[0] === k)).map(k => [k, far(k)]).sort((a, b) => b[1] - a[1]).map(z => z[0])) { out += open(k, x.f[k]); on.push([k, x.f[k]]); } out += text(x);
  });
  shut(0); return out;
}
const TAG = { u: 'u', s: 's', b: 'b', i: 'em', c: 'code' };
const openH = (k, v) => k === 'a' ? `<a href="${esc(v)}" title="Ctrl + bấm để mở">` : k === 'z' ? `<font size="${v}">` : k === 'k' ? `<font color="${v}">` : k === 'm' ? (v === 'y' ? '<mark>' : `<mark class="${v}">`) : `<${TAG[k]}>`;
const closeH = k => k === 'a' ? '</a>' : k === 'z' || k === 'k' ? '</font>' : k === 'm' ? '</mark>' : `</${TAG[k]}>`;
const inHtml = b => b.r.length ? emit(b.r, openH, closeH, x => x.img ? `<img src="${esc(x.img)}" alt="${esc(x.alt)}">` : x.s === '\n' ? '<br>' : esc(x.s)) + (b.r.at(-1).s === '\n' ? '<br>' : '') : '<br>';
function depths(B) { let p = -1; for (const b of B) { if (isL(b)) p = b.d = Math.max(0, Math.min(b.d || 0, p + 1)); else p = -1; } return B; }
function lists(B, i, d) {
  const ol = B[i].t === 'ol'; let h = ol ? `<ol${B[i].start > 1 ? ` start="${B[i].start}"` : ''}>` : '<ul>';
  while (i < B.length && isL(B[i]) && B[i].d >= d && (B[i].d > d || (B[i].t === 'ol') === ol)) {
    if (B[i].d > d) { let sub;[sub, i] = lists(B, i, d + 1); h = h.replace(/<\/li>$/, '') + sub + '</li>'; }
    else { h += `<li${B[i].t === 'todo' ? ` class="todo"${B[i].done ? ' data-done="1"' : ''}` : ''}>${inHtml(B[i])}</li>`; i++; }
  }
  return [h + (ol ? '</ol>' : '</ul>'), i];
}
function toHtml(B) {
  let h = ''; depths(B);
  for (let i = 0; i < B.length;) {
    const b = B[i]; if (isL(b)) { let x;[x, i] = lists(B, i, 0); h += x; continue; } i++;
    if (b.t === 'hr') h += '<hr contenteditable="false">';
    else if (b.t === 'table') { const w = Math.max(...b.rows.map(r => r.length)); h += '<div class="scroll"><table><tbody>' + b.rows.map((r, y) => '<tr>' + Array.from({ length: w }, (_, x) => { const g = y ? 'td' : 'th'; return `<${g}>${r[x] ? inHtml(r[x]) : '<br>'}</${g}>`; }).join('') + '</tr>').join('') + '</tbody></table></div>'; }
    else if (b.t === 'pre') { const s = b.r[0]?.s || ''; h += `<pre${b.lang ? ` data-lang="${esc(b.lang)}"` : ''} spellcheck="false">${s ? '\n' + esc(s) + (s.endsWith('\n') ? '\n' : '') : '<br>'}</pre>`; }
    else { const g = b.t === 'q' ? 'blockquote' : b.t; h += `<${g}${b.al ? ` style="text-align:${b.al}"` : ''}>${inHtml(b)}</${g}>`; }
  }
  return h || '<p><br></p>';
}

/* ---------- Danh sách khối → Markdown ---------- */
const MARKS = { s: '~~', b: '**', i: '*', c: '`' };
const openM = safe => (k, v) => k === 'a' ? '[' : k === 'z' ? `<font size="${v}">` : k === 'k' ? `<font color="${v}">` : k === 'm' ? (v === 'y' ? '==' : `<mark class="${v}">`) : k === 'u' ? '<u>' : k === 'i' && safe ? '<em>' : MARKS[k];
const closeM = safe => (k, v) => k === 'a' ? `](${v})` : k === 'z' || k === 'k' ? '</font>' : k === 'm' ? (v === 'y' ? '==' : '</mark>') : k === 'u' ? '</u>' : k === 'i' && safe ? '</em>' : MARKS[k];
/** Dấu cách ở mép không mang định dạng, vì "** đậm**" không phải Markdown đúng */
function trimmed(runs) {
  const p = runs.flatMap(x => x.img || x.f.c || !/^\s|\s$/.test(x.s) ? [x] : x.s.match(/^\s+|\s+$|\S(?:[\s\S]*\S)?/g).map(s => ({ s, f: x.f })));
  return merge(p.map((x, i) => { if (x.s.trim() || x.f.c) return x; const a = p[i - 1]?.f || {}, b = p[i + 1]?.f || {}, f = {}; for (const k in a) if (k !== 'c' && a[k] === b[k]) f[k] = a[k]; return { s: x.s, f }; }));
}
const canon = r => r.flatMap(x => x.img ? ['img:' + x.img] : [...x.s].map(c => /\s/.test(c) ? ' ' : c + ORDER.filter(k => x.f[k] && !(k === 'a' && x.f.a === x.s)).map(k => k + x.f[k]).join())).join('\u0001');
const box = document.createElement('template'), seen = new Map();
/** Ghi ra Markdown gọn nhất, đọc thử lại; sai khác thì ghi kiểu chắc chắn hơn. Nhờ vậy gõ gì cũng không bị đổi nghĩa. */
function lineMd(runs, cell) {
  runs = trimmed(runs.map(x => x.f.c ? { ...x, s: x.s.replace(/`/g, "'") } : x)); if (!runs.length) return ''; const want = canon(runs), key = want + (cell ? 1 : 0); if (seen.has(key)) return seen.get(key);
  let s; for (const [safe, back] of [[0, 0], [0, 1], [1, 0], [1, 1]]) {
    s = emit(runs, openM(safe), closeM(safe), x => x.img ? `![${x.alt}](${x.img})` : x.f.a && x.f.a === x.s && !back ? '\u0002' : back && !x.f.c ? x.s.replace(/[*=~`<]/g, '\\$&') : x.s).replace(/\[\u0002\]\((.*?)\)/g, '$1').replace(/\u0002/g, () => runs.find(x => x.f.a === x.s).s);
    box.innerHTML = inl(s, cell); if (canon(trimmed(merge(raws(box.content.childNodes, {})))) === want) break;
  }
  if (seen.size > 4000) seen.clear(); seen.set(key, s); return s;
}
function lines(b, cell) { const L = [[]]; for (const x of b.r) x.s === '\n' ? L.push([]) : L.at(-1).push(x); return L.map(r => lineMd(r, cell)); }
const guard = s => starts(s) || (s[0] === '\\' && starts(s.slice(1))) ? '\\' + s : s;
function toMd(B) {
  let out = '', prev = null; const num = []; depths(B);
  for (const b of B) {
    let s; const L = b.r && b.t !== 'pre' ? lines(b, !!b.al) : null;
    if (b.al && b.r.length) s = `<${b.t} align="${b.al}">${L.join('<br>')}</${b.t}>`;
    else if (b.t === 'p') { while (L.length && !L.at(-1).trim()) L.pop(); s = L.map(x => x.trim() ? guard(x) : '\u0003').join('\n').replace(/\n?\u0003\n?/g, '\n\n'); }
    else if (isH(b)) s = '#'.repeat(b.t[1] - 1) + ' ' + L.join(' ').trim();
    else if (b.t === 'q') s = L.map(x => '> ' + x).join('\n');
    else if (b.t === 'hr') s = '---';
    else if (b.t === 'pre') s = '```' + (b.lang || '') + '\n' + (b.r[0]?.s || '') + '\n```';
    else if (b.t === 'table') { const w = Math.max(...b.rows.map(r => r.length)), row = r => '| ' + Array.from({ length: w }, (_, i) => r[i] ? lines(r[i], true).join('<br>').replace(/\|/g, '\\|').trim() : '').join(' | ') + ' |'; s = [row(b.rows[0]), '|' + '---|'.repeat(w), ...b.rows.slice(1).map(row)].join('\n'); }
    else { num.length = b.d + 1; num[b.d] = b.t !== 'ol' ? 0 : num[b.d] && isL(prev || {}) ? num[b.d] + 1 : b.start || 1; const pad = '  '.repeat(b.d), g = b.t === 'ol' ? num[b.d] + '. ' : b.t === 'todo' ? `- [${b.done ? 'x' : ' '}] ` : '- '; s = pad + g + L.map((x, i) => i ? '\n' + pad + '   ' + guard(x) : b.t === 'todo' ? x : guard(x)).join(''); }
    out += (!prev ? '' : isH(prev) || (isL(prev) && isL(b) && (b.d || (prev.t === 'ol') === (b.t === 'ol'))) || (prev.t === 'q' && b.t === 'q') ? '\n' : '\n\n') + s; if (!isL(b)) num.length = 0; prev = b;
  }
  return out.replace(/^\n+|\n+$/g, '');
}
const parse = (html, o) => { const t = document.createElement('template'); t.innerHTML = html; return flat(t.content, o); };

/* ---------- Vị trí con trỏ: khối thứ mấy, chữ thứ mấy ---------- */
const len = b => b.r.reduce((n, x) => n + x.s.length, 0), has = (l, n) => l.el === n || l.nodes.some(x => x === n || x.contains(n));
function where(root, L, node, off) {
  while (node.nodeType === 1 && !L.some(l => has(l, node) && (l.el !== root || node !== root))) { const c = node.childNodes[off]; if (c) { node = c; off = 0; } else if (node.lastChild) { node = node.lastChild; off = node.nodeType === 3 ? node.length : node.childNodes.length; } else break; }
  let i = -1; L.forEach((l, k) => { if (has(l, node)) i = k; }); if (i < 0) { i = L.findIndex(l => node.compareDocumentPosition(l.el) & 4); return i < 0 ? { i: L.length - 1, o: L.length ? len(L.at(-1)) : 0 } : { i, o: 0 }; }
  let o = 0; const stop = node.nodeType === 1 ? node.childNodes[off] : null;
  for (const x of L[i].raw) {
    if (x.n === node) { if (node.nodeType === 3) o += node.data.slice(0, off).replace(ZW, '').length; break; }
    if (stop ? x.n === stop || stop.contains(x.n) || stop.compareDocumentPosition(x.n) & 4 : !node.contains(x.n) && node.compareDocumentPosition(x.n) & 4) break; o += x.s.length;
  }
  return { i, o: Math.min(o, len(L[i])) };
}
function point(L, { i, o }) {
  const l = L[Math.max(0, Math.min(i, L.length - 1))]; if (!l) return null; let n = 0, last = [l.el, 0];
  for (const x of l.raw) { if (x.n.nodeType === 3) { if (o <= n + x.s.length) return [x.n, o - n]; last = [x.n, x.n.length]; } else { const p = x.n.parentNode, k = [...p.childNodes].indexOf(x.n); if (o === n) return [p, k]; last = [p, k + 1]; } n += x.s.length; }
  return last;
}
/** Cắt mảng chữ sao cho có ranh giới tại vị trí o; trả về chỉ số */
function cut(r, o) { let n = 0; for (let i = 0; i < r.length; i++) { if (o === n) return i; if (o < n + r[i].s.length) { const x = r[i]; r.splice(i, 1, { ...x, s: x.s.slice(0, o - n) }, { ...x, s: x.s.slice(o - n) }); return i + 1; } n += r[i].s.length; } return r.length; }

/* ---------- Trình soạn thảo ---------- */
export function editor(el, { change, state, slash }) {
  let held = null, cur = '', id, timer = 0, stale = false, saved = null, H = [], h = -1, typing = 0, cost = 0; const TOP = 120, lull = ms => Math.max(ms, cost * 6);   // ghi chú càng dài càng đợi ngớt tay mới lưu, để gõ không khựng
  const read = () => flat(el, { live: 1 });
  const selIn = () => { const s = getSelection(); return s.rangeCount && el.contains(s.anchorNode) && el.contains(s.focusNode) ? s.getRangeAt(0) : null; };
  const range = () => selIn() || (saved && el.contains(saved.startContainer) && el.contains(saved.endContainer) ? saved : null);
  function sel(L) { const r = range(); if (!r) { const e = { i: L.length - 1, o: L.length ? len(L.at(-1)) : 0 }; return { a: e, b: e }; } const a = where(el, L, r.startContainer, r.startOffset); return { a, b: r.collapsed ? a : where(el, L, r.endContainer, r.endOffset) }; }
  function place({ a, b = a }, B = read()) { const L = leaves(B), x = point(L, a), y = point(L, b); if (!x || !y) return; const s = getSelection(); s.setBaseAndExtent(...x, ...y); saved = s.getRangeAt(0).cloneRange(); }
  const ends = () => { const l = el.lastElementChild; if (!l || l.matches('pre,hr,.scroll')) el.insertAdjacentHTML('beforeend', '<p><br></p>'); };
  const blank = () => el.classList.toggle('empty', el.childElementCount < 2 && !el.textContent.replace(ZW, '') && !el.querySelector('img,li,table,hr,pre,blockquote'));
  function draw(html) { const p = el.closest('.scroller') || el, y = p.scrollTop; el.innerHTML = html; ends(); blank(); p.scrollTop = y; }

  // Hoàn tác: tự giữ các bản chụp, vì lệnh của mình vẽ lại trang nên Ctrl+Z có sẵn của trình duyệt không theo được
  const shot = () => ({ html: el.innerHTML, s: sel(leaves(read())) });
  function commit() { clearTimeout(typing); typing = 0; if (h >= 0 && H[h].html === el.innerHTML) { H[h].s = shot().s; return; } H.length = h + 1; H.push(shot()); if (H.length > TOP) H.shift(); h = H.length - 1; }
  function travel(d) { commit(); if (!H[h + d]) return; h += d; draw(H[h].html); place(H[h].s); touched(); }
  function touched() { stale = true; blank(); clearTimeout(timer); timer = setTimeout(sync, lull(250)); change.soon?.(); tell(); }
  function sync() { if (!stale) return; stale = false; clearTimeout(timer); const from = performance.now(), t = toMd(read()); cost = performance.now() - from; if (t !== cur) { cur = t; change(id, t); } }

  /** Một lệnh: fn nhận khối B, lá L, vùng chọn s; trả về vùng chọn mới */
  function run(fn) { el.focus({ preventScroll: true }); if (typing) commit(); else if (h >= 0) H[h].s = shot().s; const B = read(), L = leaves(B), s = sel(L), r = fn(B, L, s) || s; draw(toHtml(B)); const zw = document.createTreeWalker(el, 4); let n; while (n = zw.nextNode()) if (n.data === '\u200b') break; if (n) { getSelection().collapse(n, 1); saved = selIn()?.cloneRange(); } else place(r); commit(); touched(); }
  const owner = (B, l) => B.indexOf(l) >= 0 ? B.indexOf(l) : B.findIndex(b => b.rows?.flat().includes(l));
  function each(L, { a, b }, fn) { for (let i = a.i; i <= b.i; i++) { const l = L[i]; if (l.t === 'pre') continue; const x = i === a.i ? a.o : 0, y = i === b.i ? b.o : len(l); if (x < y) { const p = cut(l.r, x), q = cut(l.r, y); fn(l.r.slice(p, q)); } } }
  const now = () => { const r = range(); if (!r) return { f: {}, t: 'p' }; let n = r.startContainer, f = {}, up = []; if (!r.collapsed && n.nodeType === 3 && r.startOffset === n.length) { const w = document.createTreeWalker(el, 4); w.currentNode = n; n = w.nextNode() || n; } for (let e = n.nodeType === 3 ? n.parentElement : n; e && e !== el; e = e.parentElement) up.unshift(e); for (const e of up) f = fmt(e, f); const b = up.findLast(e => /^(P|H\d|LI|BLOCKQUOTE|PRE)$/.test(e.tagName)), t = b?.tagName; return { f, el: b, cell: up.find(e => /^T[DH]$/.test(e.tagName)), al: b?.style.textAlign || '', t: t === 'LI' ? b.classList.contains('todo') ? 'todo' : b.parentElement.tagName.toLowerCase() : t === 'BLOCKQUOTE' ? 'q' : (t || 'p').toLowerCase() }; };
  const tell = () => state(now(), { undo: h > 0 || !!typing, redo: h < H.length - 1 });
  /** Đổi định dạng chữ. v = null là bỏ; không truyền v là bật tắt */
  function style(k, v = 1) {
    const at = now(); if (at.t === 'pre') return; run((B, L, s) => {
      if (s.a.i === s.b.i && s.a.o === s.b.o) { const f = { ...at.f }; if (v === null || (f[k] === v && !['z', 'k'].includes(k))) delete f[k]; else f[k] = v; const r = L[s.a.i].r; r.splice(cut(r, s.a.o), 0, { s: '\u200b', f }); return s; }
      let on = v !== null; if (on && !['z', 'k', 'a'].includes(k)) { let all = true; each(L, s, r => r.forEach(x => { if (x.s.trim() && x.f[k] !== v) all = false; })); on = !all; }
      each(L, s, r => r.forEach(x => { if (x.s === '\n' || x.img) return; x.f = { ...x.f }; if (on) x.f[k] = v; else delete x.f[k]; }));
    });
  }
  function clear() { run((B, L, s) => each(L, s, r => r.forEach(x => { x.f = x.f.a ? { a: x.f.a } : {}; }))); }
  function block(t) {
    run((B, L, s) => {
      const x = owner(B, L[s.a.i]), y = owner(B, L[s.b.i]), P = B.slice(x, y + 1).filter(b => b.t !== 'table' && b.t !== 'hr'); if (!P.length) return s; if (P.every(b => b.t === t)) t = 'p';
      if (t === 'pre') { const text = P.map(b => b.r.map(r => r.img ? '' : r.s).join('')).join('\n'), n = { t: 'pre', r: text ? [{ s: text, f: {} }] : [] }; B.splice(x, y - x + 1, n); const i = leaves(B).indexOf(n); return { a: { i, o: len(n) } }; }
      for (const b of P) { if (b.t === 'pre') { const ps = (b.r[0]?.s || '').split('\n').map(z => ({ t, d: 0, r: z ? [{ s: z, f: {} }] : [] })); B.splice(B.indexOf(b), 1, ...ps); continue; } if (!isL(b) || t === 'p') b.d = 0; b.t = t; b.done = false; delete b.start; if (b.al && !(t === 'p' || isH(b))) delete b.al; }
    });
  }
  const indent = n => run((B, L, s) => { for (let i = s.a.i; i <= s.b.i; i++) if (isL(L[i])) L[i].d = Math.max(0, L[i].d + n); });
  const align = v => run((B, L, s) => { for (let i = s.a.i; i <= s.b.i; i++) if (L[i].t === 'p' || isH(L[i])) { if (v) L[i].al = v; else delete L[i].al; } });
  function insert(N) {
    if (!N.length) return; const r = range(); if (r && !r.collapsed) { el.focus(); document.execCommand('delete'); }
    run((B, L, s) => {
      const l = L[s.a.i], k = owner(B, l), at = cut(l.r, s.a.o), one = N.length === 1 && N[0].t === 'p';
      if (one || l.t === 'td' || l.t === 'pre') { let add = one ? N[0].r : leaves(N).flatMap((b, i) => i ? [{ s: '\n', f: {} }, ...b.r] : b.r); if (l.t === 'pre') { add = [{ s: add.map(x => x.img ? '' : x.s).join(''), f: {} }]; l.r.splice(at, 0, ...add); l.r = merge(l.r.map(x => ({ s: x.s, f: {} }))); l.r = [{ s: l.r.map(x => x.s).join(''), f: {} }]; } else l.r.splice(at, 0, ...add.map(x => ({ ...x }))); return { a: { i: s.a.i, o: s.a.o + add.reduce((n, x) => n + x.s.length, 0) } }; }
      const right = { ...l, r: l.r.slice(at), start: undefined }, left = { ...l, r: l.r.slice(0, at) }, out = [...(left.r.length ? [left] : []), ...N, ...(right.r.length ? [right] : [])];
      if (N.at(-1).t === 'hr' && !right.r.length) out.push({ t: 'p', r: [] }); B.splice(k, 1, ...out); const M = leaves(B); if (N.at(-1).t === 'hr') { const i = M.indexOf(out.at(-1)); return { a: { i, o: 0 } }; }
      const last = N.at(-1).t === 'table' ? N.at(-1).rows[0][0] : N.at(-1); return { a: { i: M.indexOf(last), o: N.at(-1).t === 'table' ? 0 : len(last) } };
    });
  }
  const grab = () => { if (!held) return; const r = held; held = null; el.focus({ preventScroll: true }); const s = getSelection(); s.removeAllRanges(); s.addRange(r); saved = r.cloneRange(); };
  const cell = () => ({ t: 'td', r: [] });
  function table(op, a, b) {
    if (op === 'new') return insert([{ t: 'table', rows: Array.from({ length: a }, () => Array.from({ length: b }, cell)) }]);
    run((B, L, s) => {
      const T = B[owner(B, L[s.a.i])]; if (T?.t !== 'table') return s; const y = T.rows.findIndex(r => r.includes(L[s.a.i])), x = T.rows[y].indexOf(L[s.a.i]); let go = [y, x];
      if (op === 'row') { T.rows.splice(y + 1, 0, T.rows[0].map(cell)); go = [y + 1, 0]; } if (op === 'col') { T.rows.forEach(r => r.splice(x + 1, 0, cell())); go = [y, x + 1]; }
      if (op === 'row-x') { T.rows.splice(y, 1); go = [Math.max(0, y - 1), x]; } if (op === 'col-x') { T.rows.forEach(r => r.splice(x, 1)); go = [y, Math.max(0, x - 1)]; }
      if (op === 'del' || !T.rows.length || !T.rows[0].length) { const p = { t: 'p', r: [] }; B.splice(B.indexOf(T), 1, p); return { a: { i: leaves(B).indexOf(p), o: 0 } }; }
      return { a: { i: leaves(B).indexOf(T.rows[go[0]][go[1]]), o: 0 } };
    });
  }
  const before = () => { const L = leaves(read()), { a } = sel(L), l = L[a.i]; return { l, o: a.o, text: l ? l.r.map(x => x.s).join('').slice(0, a.o) : '' }; };
  const single = () => { const r = range(); return r?.collapsed; };
  function tick(li) { commit(); li.dataset.done === '1' ? delete li.dataset.done : li.dataset.done = '1'; commit(); touched(); }

  /* Gõ tắt kiểu Markdown: "## ", "- ", "1. ", "[] ", "> ", "**đậm**" */
  const HEAD = { '#': 'h2', '##': 'h3', '###': 'h4', '####': 'h5', '-': 'ul', '*': 'ul', '+': 'ul', '[]': 'todo', '[ ]': 'todo', '>': 'q', '```': 'pre' };
  function shortcuts(ch) {
    const { l, o, text } = before(); if (!l || l.t === 'pre') return;
    if (ch === ' ') { const m = text.slice(0, -1), n = m.match(/^(\d{1,3})[.)]$/), t = n ? 'ol' : HEAD[m]; if (t && (l.t === 'p' || (l.t === 'ul' && t === 'todo'))) run((B, L, s) => { const b = L[s.a.i]; b.r = b.r.slice(cut(b.r, o)); b.t = t; b.d ||= 0; if (n) b.start = +n[1]; return { a: { i: s.a.i, o: 0 } }; }); return; }
    const m = ch === '*' ? text.match(/(?:^|[^*])(\*\*)([^*\s](?:[^*]*[^*\s])?)\*\*$/) || text.match(/(?:^|[\s(])(\*)([^*\s](?:[^*]*[^*\s])?)\*$/) : ch === '=' ? text.match(/(==)([^=\s](?:[^=]*[^=\s])?)==$/) : ch === '~' ? text.match(/(~~)([^~\s](?:[^~]*[^~\s])?)~~$/) : ch === '`' ? text.match(/(`)([^`]+)`$/) : null; if (!m) return;
    const k = { '**': 'b', '*': 'i', '==': 'm', '~~': 's', '`': 'c' }[m[1]], w = m[1].length, size = m[2].length + 2 * w;
    run((B, L, s) => { const r = L[s.a.i].r, z = cut(r, o), y = cut(r, o - size), end = cut(r, o), mid = r.slice(y, end), t = { r: mid.map(x => ({ ...x })) }; const p = cut(t.r, w), q = cut(t.r, size - w), keep = t.r.slice(p, q).map(x => ({ ...x, f: { ...x.f, [k]: k === 'm' ? 'y' : 1 } })); r.splice(y, end - y, ...keep, { s: '\u200b', f: { ...(t.r.at(-1)?.f || {}) } }); return { a: { i: s.a.i, o: o - 2 * w } }; });
  }
  el.addEventListener('input', e => {
    if (e.isComposing) { touched(); return; }
    if ([...el.childNodes].some(n => !isB(n)) || !el.firstChild) run(() => { }); else if (/^(delete|insertFromDrop|insertReplacement)/.test(e.inputType) && el.querySelector('span,[style*="font"],[style*="background"]')) run(() => { });
    if (e.inputType === 'insertParagraph') { const li = now().el; if (li?.dataset?.done && !li.textContent.trim()) delete li.dataset.done; }
    ends(); clearTimeout(typing); typing = setTimeout(commit, lull(500)); touched(); if (!single()) return; const near = now().el?.textContent.slice(0, 16) || ''; if (e.inputType === 'insertText' && ('*=~`'.includes(e.data) || (e.data === ' ' && /^\S{1,4}[ \u00a0]|^\[ /.test(near)))) shortcuts(e.data); if (near[0] === '/' || !menu.hidden) hint();
  });
  el.addEventListener('compositionend', () => { clearTimeout(typing); typing = setTimeout(commit, lull(500)); touched(); });
  el.addEventListener('beforeinput', e => { if (e.inputType === 'historyUndo') { e.preventDefault(); travel(-1); } else if (e.inputType === 'historyRedo') { e.preventDefault(); travel(1); } else if (/^format/.test(e.inputType)) e.preventDefault(); });
  document.addEventListener('selectionchange', () => { const r = selIn(); if (r) { saved = r.cloneRange(); tell(); if (!r.collapsed) menu.hidden = true; } });

  el.addEventListener('keydown', e => {
    if (e.isComposing) return; const k = e.key.toLowerCase(), c = e.ctrlKey || e.metaKey;
    if (!menu.hidden && ['arrowdown', 'arrowup', 'enter', 'tab', 'escape'].includes(k)) { e.preventDefault(); e.stopPropagation(); if (k === 'escape') return void (menu.hidden = true); if (k === 'enter' || k === 'tab') return pick(); const n = menu.children.length; focus = (focus + (k === 'arrowdown' ? 1 : n - 1)) % n; return paint(); }
    const act = (fn, ...a) => { e.preventDefault(); fn(...a); };
    if (c && !e.altKey && !e.shiftKey && 'biu'.includes(k) && k.length === 1) return act(style, k);
    if (c && !e.altKey && (k === 'z' || k === 'y')) return act(travel, k === 'y' || e.shiftKey ? 1 : -1);
    if (c && e.shiftKey && !e.altKey) { const t = { Digit7: 'ol', Digit8: 'ul', Digit9: 'todo' }[e.code]; if (t) return act(block, t); if (k === 'x') return act(style, 's'); if (k === 'h') return act(style, 'm', 'y'); if (e.code === 'Period') return act(step, 1); if (e.code === 'Comma') return act(step, -1); }
    if (c && e.altKey && /^Digit[0-4]$/.test(e.code)) return act(block, ['p', 'h2', 'h3', 'h4', 'h5'][e.code.at(-1)]);
    if (c && !e.shiftKey && e.code === 'Backslash' && e.altKey) return act(clear);
    const at = now();
    if (c && k === 'enter' && at.t === 'todo') return act(tick, at.el);
    if (k === 'tab' && !c && !e.altKey) { if (at.cell) return act(hop, at.cell, e.shiftKey ? -1 : 1); if (['ul', 'ol', 'todo'].includes(at.t)) return act(indent, e.shiftKey ? -1 : 1); if (at.t === 'pre' && !e.shiftKey) return act(() => document.execCommand('insertText', false, '  ')); return; }
    if (c || e.altKey || !single()) return;
    if (k === 'backspace') { const { l, o } = before(); if (o || !l || ['p', 'td'].includes(l.t)) return; if (isL(l) && l.d) return act(indent, -1); if (l.t === 'pre' && len(l)) return; return act(block, 'p'); }
    if (k !== 'enter') return;
    const { l, o, text } = before(); if (!l) return; const all = l.r.map(x => x.s).join('');
    if (at.cell || (e.shiftKey && l.t !== 'pre')) return act(() => document.execCommand('insertLineBreak'));
    if (l.t === 'pre') return act(run, (B, L, s) => { const b = L[s.a.i]; if (o === all.length && /(^|\n)$/.test(all) && all) { b.r = all.slice(0, -1) ? [{ s: all.slice(0, -1), f: {} }] : []; const p = { t: 'p', r: [] }; B.splice(B.indexOf(b) + 1, 0, p); return { a: { i: s.a.i + 1, o: 0 } }; } b.r = [{ s: text + '\n' + all.slice(o), f: {} }]; return { a: { i: s.a.i, o: o + 1 } }; });
    if (!all.trim() && (isL(l) || l.t === 'q')) return isL(l) && l.d ? act(indent, -1) : act(block, 'p');
    if (l.t === 'p' && /^(---+|```\w*)$/.test(all) && o === all.length) return act(run, (B, L, s) => { const b = L[s.a.i], p = { t: 'p', r: [] }, k = B.indexOf(b); if (all[0] === '-') B.splice(k, 1, { t: 'hr' }, p); else B.splice(k, 1, { t: 'pre', lang: all.slice(3), r: [] }); return { a: { i: s.a.i, o: 0 } }; });
    if (isH(l)) return act(run, (B, L, s) => { const b = L[s.a.i], p = cut(b.r, o), rest = b.r.slice(p), n = { t: rest.length && o ? 'p' : rest.length ? b.t : 'p', r: rest }; b.r = b.r.slice(0, p); if (!o && rest.length) b.t = 'p'; B.splice(B.indexOf(b) + 1, 0, n); return { a: { i: s.a.i + 1, o: 0 } }; });
  });
  function hop(td, d) { const L = [...td.closest('table').querySelectorAll('th,td')], n = L[L.indexOf(td) + d]; if (!n) return d > 0 ? table('row') : 0; const r = document.createRange(); r.selectNodeContents(n); const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
  const step = d => style('z', (z => z === '3' ? null : z)(String(Math.max(1, Math.min(7, +(now().f.z || 3) + d)))));

  el.addEventListener('click', e => {
    const a = e.target.closest('a'); if (a && (e.ctrlKey || e.metaKey)) { e.preventDefault(); return void window.open(a.href, '_blank', 'noopener'); }
    const li = e.target.closest('li.todo'); if (li && e.target === li) { const r = li.getBoundingClientRect(); if (e.clientX < r.left + 28 && e.clientY < r.top + 34) tick(li); }
  });
  el.addEventListener('paste', e => {
    if (e.defaultPrevented) return; const d = e.clipboardData, html = d.getData('text/html'), text = d.getData('text/plain').replace(/\r\n?/g, '\n'); e.preventDefault(); if (!html && !text) return; const t = now().t;
    if (t === 'pre') return insert([{ t: 'p', r: [{ s: text, f: {} }] }]);
    const own = html.includes('data-selfnote'), asMd = text.split('\n').some(l => starts(l)) || /\*\*\S.*\*\*|^\|.*\|$/m.test(text); let B = html ? parse(html, { outside: !own }) : [];
    if (!B.length || (asMd && !/<(h\d|li|table|b|strong|blockquote|pre)\b/i.test(html))) B = asMd ? parse(md(text, true)) : text.split('\n').map(l => ({ t: 'p', r: l ? [{ s: l, f: {} }] : [] })).filter((b, i, A) => b.r.length || (A[i - 1] && A[i - 1].r.length === 0)); insert(B);
  });
  for (const ev of ['copy', 'cut']) el.addEventListener(ev, e => { const r = selIn(); if (!r || r.collapsed) return; e.preventDefault(); const B = picked(r); e.clipboardData.setData('text/html', '<div data-selfnote>' + toHtml(B) + '</div>'); e.clipboardData.setData('text/plain', B.length === 1 && !isL(B[0]) && B[0].r ? B[0].r.map(x => x.s).join('') : toMd(B)); if (ev === 'cut') document.execCommand('delete'); });
  /** Vùng chọn thành danh sách khối, đã cắt hai đầu */
  function picked(r) { const B = read(), L = leaves(B), a = where(el, L, r.startContainer, r.startOffset), b = where(el, L, r.endContainer, r.endOffset); if (a.i === b.i) { const l = L[a.i], x = cut(l.r, a.o), y = cut(l.r, b.o), whole = a.o === 0 && b.o === len(l); l.r = l.r.slice(x, y); return [whole && l.t !== 'td' ? l : { t: l.t === 'pre' ? 'pre' : 'p', r: l.r }]; } L[a.i].r = L[a.i].r.slice(cut(L[a.i].r, a.o)); L[b.i].r = L[b.i].r.slice(0, cut(L[b.i].r, b.o)); return B.slice(owner(B, L[a.i]), owner(B, L[b.i]) + 1); }

  /* Gõ / để chèn */
  const menu = document.createElement('div'); let focus = 0, items = []; menu.id = 'slash'; menu.hidden = true; menu.setAttribute('role', 'listbox'); menu.setAttribute('aria-label', 'Chèn'); document.body.append(menu);
  const bare = s => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd');
  function hint() { const { l, text } = single() ? before() : {}; const m = l && l.t === 'p' && text.match(/^\/(\S{0,14})$/); items = m ? slash.filter(x => bare(x[1] + ' ' + (x[3] || '')).includes(bare(m[1]))) : []; menu.hidden = !items.length; if (!items.length) return; focus = 0; paint(); const r = range().getBoundingClientRect(), q = r.height ? r : now().el.getBoundingClientRect(), z = menu.getBoundingClientRect(); menu.style.left = Math.max(8, Math.min(innerWidth - z.width - 8, q.left)) + 'px'; menu.style.top = (q.bottom + z.height + 12 > innerHeight ? Math.max(8, q.top - z.height - 6) : q.bottom + 6) + 'px'; }
  function paint() { menu.innerHTML = items.map((x, i) => `<button role="option" data-i="${i}" aria-selected="${i === focus}"><b>${x[1]}</b><small>${x[2]}</small></button>`).join(''); menu.children[focus]?.scrollIntoView({ block: 'nearest' }); }
  function pick() { const it = items[focus]; menu.hidden = true; if (!it) return; run((B, L, s) => { L[s.a.i].r = L[s.a.i].r.slice(cut(L[s.a.i].r, s.a.o)); return { a: { i: s.a.i, o: 0 } }; }); it[0](); }
  menu.addEventListener('mousedown', e => { e.preventDefault(); const b = e.target.closest('[data-i]'); if (b) { focus = +b.dataset.i; pick(); } });
  el.addEventListener('blur', () => { menu.hidden = true; });

  return {
    /** Nạp ghi chú. Cùng ghi chú mà nội dung đổi từ ngoài (Claude thêm vào) thì vẫn hoàn tác được. */
    load(key, text) { if (key === id && (stale || text === cur)) return; if (key !== id) sync(); const fresh = key !== id; if (!fresh) commit(); id = key; cur = text; stale = false; clearTimeout(timer); draw(toHtml(parse(md(text, true)))); if (fresh) { H = []; h = -1; saved = null; } commit(); tell(); },
    sync, style, clear, block, indent, align, table, step, now, undo: () => travel(-1), redo: () => travel(1), focus: () => { el.focus(); if (!saved) place({ a: { i: 0, o: 0 } }); },
    hr: () => insert([{ t: 'hr' }]), md: t => insert(parse(md(t, true))), text: t => { const { text } = before(); insert([{ t: 'p', r: [{ s: (text && !/\s$/.test(text) ? ' ' : '') + t, f: {} }] }]); },
    /** Hộp thoại lấy mất vùng chọn, nên giữ lại trước khi mở */
    hold() { held = range()?.cloneRange() || null; },
    link(href) { grab(); if (!HREF.test(href = href.replace(/\)/g, '%29'))) return false; single() !== false ? insert([{ t: 'p', r: [{ s: href, f: { a: href } }] }]) : style('a', href); return true; }, unlink() { grab(); const a = now().el && range()?.startContainer.parentElement?.closest('a'); if (a) { const r = document.createRange(); r.selectNodeContents(a); saved = r; const s = getSelection(); s.removeAllRanges(); s.addRange(r); style('a', null); } },
    /** Đoạn đang chọn, dạng Markdown */
    picked() { const r = range(); return !r || r.collapsed ? '' : toMd(picked(r)).trim(); }, toMd: t => toMd(parse(md(t, true)))
  };
}
