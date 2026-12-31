// Trích dẫn: máy chủ và giao diện cùng chia tài liệu thành đoạn theo một cách, nên nhãn [[3.12]] luôn trỏ đúng chỗ.
// 3 là số của tài liệu, 12 là số đoạn (đếm từ 1).
export const CITE = /[ \t]*\[\[\s*(\d+\.\d+(?:[\s,;]+\d+\.\d+)*)\s*\]\]/g;
export const keys = g => g.split(/[\s,;]+/).filter(Boolean);
export const uncite = t => t.replace(CITE, '');

const BIG = 900;
/** Chia theo dòng trống, không cắt ngang khối code và bảng. Tiêu đề đi cùng đoạn ngay sau nó. */
export function passages(text) {
  const out = []; let cur = [], code = false, held = '';
  const push = s => { if (/^#{1,6}\s[^\n]*$/.test(s)) { held += s + '\n\n'; return; } out.push(held + s); held = ''; };
  const end = () => {
    const s = cur.join('\n').replace(/^\n+|\s+$/g, ''); if (s.trim()) {
      if (s.length <= BIG || cur.length < 2 || /^\s*(```|\|)/m.test(s)) push(s);
      else { let part = ''; for (const l of cur) { if (part && part.length + l.length > BIG) { push(part); part = ''; } part += (part ? '\n' : '') + l; } if (part.trim()) push(part); }
    } cur = [];
  };
  for (const l of String(text ?? '').replace(/\r/g, '').split('\n')) { if (/^\s*```/.test(l)) code = !code; if (!code && !l.trim()) end(); else cur.push(l); }
  end(); if (held) out.push(held.trim());
  return out;
}
/** Chữ trơn của một đoạn, để xem trước và để dò lại đoạn khi tài liệu đã đổi */
export const flat = s => s.replace(/!\[[^\]]*\]\([^)]*\)/g, '[hình]').replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '').replace(/\*\*|==|~~|`/g, '').replace(/^\s*\|?[\s|:-]+\|?\s*$/gm, '').replace(/\s*\|\s*/g, ' ').replace(/\s+/g, ' ').trim();
