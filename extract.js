// Lấy chữ từ .docx, .pptx và trang web, không cần thư viện ngoài.
import zlib from 'node:zlib';

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', times: '×', rarr: '→', larr: '←', le: '≤', ge: '≥', copy: '©' };
const cp = n => { try { return String.fromCodePoint(n); } catch { return ''; } };
const TONE = { grave: '\u0300', acute: '\u0301', circ: '\u0302', tilde: '\u0303', uml: '\u0308' };
const accent = e => { const m = e.match(/^([a-z])(grave|acute|circ|tilde|uml)$/i); return m ? (m[1] + TONE[m[2]]).normalize('NFC') : undefined; };
export const decode = s => s.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (m, e) => e[0] === '#' ? cp(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e] ?? accent(e) ?? m);

function unzip(buf, want, bin) {
  let e = buf.length - 22; const min = Math.max(0, e - 65535);
  while (e >= min && buf.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < min) throw new Error('File không đúng định dạng.');
  const out = {}; let p = buf.readUInt32LE(e + 16);
  for (let i = buf.readUInt16LE(e + 10); i > 0 && buf.readUInt32LE(p) === 0x02014b50; i--) {
    const how = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), nl = buf.readUInt16LE(p + 28), xl = buf.readUInt16LE(p + 30), cl = buf.readUInt16LE(p + 32), at = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    if (want.test(name)) {
      const s = at + 30 + buf.readUInt16LE(at + 26) + buf.readUInt16LE(at + 28), raw = buf.subarray(s, s + size);
      const b = how ? zlib.inflateRawSync(raw, { maxOutputLength: 40e6 }) : raw; out[name] = bin ? b : b.toString('utf8');
    }
    p += 46 + nl + xl + cl;
  }
  return out;
}
const runs = (xml, ns) => decode([...xml.matchAll(new RegExp(`<${ns}:t(?:\\s[^>]*)?>([^<]*)</${ns}:t>|<${ns}:(?:tab|br)\\b[^>]*>`, 'g'))].map(m => m[1] ?? ' ').join('')).trim();

/** Chữ đậm, nghiêng trong Word. Không chắc thì trả về chữ trơn, để không bao giờ mất chữ. */
function rich(p) {
  const plain = runs(p, 'w'), on = (x, k) => new RegExp(`<w:${k}(?:/>| w:val="(?:1|true|on)")`).test(x), L = [];
  for (const [r] of p.matchAll(/<w:r[ >][\s\S]*?<\/w:r>/g)) { const t = decode([...r.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:(?:tab|br)\b[^>]*>/g)].map(m => m[1] ?? ' ').join('')), k = (on(r, 'b') ? '**' : '') + (on(r, 'i') ? '*' : ''); if (!t) continue; L.at(-1)?.k === k ? L.at(-1).t += t : L.push({ k, t }); }
  if (L.map(x => x.t).join('').trim() !== plain || /[*]/.test(plain)) return plain;
  return L.map(({ k, t }) => k && t.trim() ? t.replace(/^(\s*)([\s\S]*?)(\s*)$/, (_, a, b, c) => a + k + b + [...k].reverse().join('') + c) : t).join('').trim();
}
/** Ảnh nằm trong Word, PowerPoint. save(đuôi, dữ liệu) cất ảnh và trả về đường dẫn; không có save thì bỏ qua ảnh. */
function pictures(buf, base, save) {
  if (!save) return () => () => [];
  const media = unzip(buf, new RegExp(`^${base}/media/.+\\.(png|jpe?g|gif|webp)$`, 'i'), true), done = new Map();
  return rels => { const at = Object.fromEntries([...(rels || '').matchAll(/<Relationship\b[^>]*>/g)].map(([r]) => [r.match(/\bId="([^"]+)"/)?.[1], `${base}/media/` + (r.match(/\bTarget="[^"]*?media\/([^"\/]+)"/)?.[1] || '')]));
    return xml => [...xml.matchAll(/<a:blip\b[^>]*r:embed="([^"]+)"/g)].map(m => at[m[1]]).filter(f => media[f]).map(f => { if (!done.has(f)) done.set(f, save(f.match(/\.\w+$/)[0].toLowerCase(), media[f])); return `![Hình trong tài liệu](${done.get(f)})`; }); };
}

export function docx(buf, save) {
  const zip = unzip(buf, /^word\/(document\.xml|_rels\/document\.xml\.rels)$/), xml = zip['word/document.xml'];
  if (!xml) throw new Error('Không thấy nội dung trong file Word.');
  const pics = pictures(buf, 'word', save)(zip['word/_rels/document.xml.rels']);
  const para = p => [text(p), ...pics(p)].filter(Boolean).join('\n\n');
  const text = p => { const t = runs(p, 'w'); if (!t) return ''; const h = p.match(/<w:pStyle w:val="(?:Heading|heading|u)(\d)"/); return h ? '#'.repeat(Math.min(4, +h[1] + 1)) + ' ' + t : /<w:numPr>|<w:pStyle w:val="List(?:Bullet|Number)/.test(p) ? '- ' + rich(p) : rich(p); };
  const P = /<w:p[ >][\s\S]*?<\/w:p>/g, out = [];
  for (const m of xml.matchAll(/<w:tbl>([\s\S]*?)<\/w:tbl>|<w:p[ >][\s\S]*?<\/w:p>/g)) {
    if (m[1] === undefined) { const t = para(m[0]); if (t) out.push(t); continue; }
    const rows = [...m[1].matchAll(/<w:tr[ >][\s\S]*?<\/w:tr>/g)].map(r => '| ' + [...r[0].matchAll(/<w:tc>[\s\S]*?<\/w:tc>|<w:tc [\s\S]*?<\/w:tc>/g)].map(c => (c[0].match(P) || []).map(x => [runs(x, 'w'), ...pics(x)].filter(Boolean).join(' ')).join(' ').replace(/\|/g, '/')).join(' | ') + ' |');
    if (rows.length) { rows.splice(1, 0, '|' + '---|'.repeat(rows[0].split('|').length - 2)); out.push(rows.join('\n')); }
  }
  return out.join('\n\n').replace(/(^- .*)\n\n(?=- )/gm, '$1\n');
}
export function pptx(buf, save) {
  const f = unzip(buf, /^ppt\/slides\/slide\d+\.xml$/), rel = save ? unzip(buf, /^ppt\/slides\/_rels\/slide\d+\.xml\.rels$/) : {}, pics = pictures(buf, 'ppt', save), num = n => +n.match(/(\d+)\.xml/)[1];
  return Object.keys(f).sort((a, b) => num(a) - num(b)).map(n => {
    const ps = [...f[n].matchAll(/<a:p>[\s\S]*?<\/a:p>|<a:p [\s\S]*?<\/a:p>/g)].map(m => runs(m[0], 'a')).filter(Boolean), im = pics(rel[n.replace('slides/', 'slides/_rels/') + '.rels'])(f[n]);
    return ps.length || im.length ? [`## Slide ${num(n)}${ps.length ? ': ' + ps[0] : ''}\n${ps.slice(1).map(x => '- ' + x).join('\n')}`.trim(), ...im].join('\n\n') : '';
  }).filter(Boolean).join('\n\n');
}
/** File chữ: nhận UTF-8, UTF-16 và bảng mã tiếng Việt cũ của Windows */
export function plain(b) {
  const as = (e, o) => new TextDecoder(e, o).decode(b).replace(/\r\n?/g, '\n');
  if (b[0] === 0xff && b[1] === 0xfe) return as('utf-16le'); if (b[0] === 0xfe && b[1] === 0xff) return as('utf-16be');
  try { return as('utf-8', { fatal: true }); } catch { return as('windows-1258').normalize('NFC'); }
}
export function web(html) {
  const title = decode((html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '').replace(/\s+/g, ' ').trim());
  let h = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript|svg|nav|header|footer|aside|form|template|iframe|button)\b[\s\S]*?<\/\1>/gi, '');
  h = [...h.matchAll(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map(m => m[2]).sort((a, b) => b.length - a.length)[0] || h.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] || h;
  const pre = [];
  h = h.replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (_, c) => `\n\n\u0000${pre.push(decode(c.replace(/<br[^>]*>/gi, '\n').replace(/<[^>]+>/g, ''))) - 1}\u0000\n\n`);
  h = h.replace(/\s+/g, ' ').replace(/<h([1-6])[^>]*>/gi, (_, n) => '\n\n' + '#'.repeat(Math.max(2, +n)) + ' ').replace(/<li[^>]*>/gi, '\n- ').replace(/<(\/h\d|p|\/p|\/?ul|\/?ol|\/?table|blockquote|section|div)\b[^>]*>/gi, '\n\n').replace(/<(br|tr|\/tr)\b[^>]*>/gi, '\n').replace(/<\/t[dh]>/gi, ' | ').replace(/<\/?(b|strong)>/gi, '**').replace(/<[^>]+>/g, '');
  const text = decode(h).replace(/\*\*\s*\*\*/g, '').split('\n').map(l => l.trim()).join('\n').replace(/^(#+|-)$/gm, '').replace(/\n{3,}/g, '\n\n').replace(/\u0000(\d+)\u0000/g, (_, i) => '```\n' + pre[i].trim() + '\n```').trim();
  return { title, text };
}
