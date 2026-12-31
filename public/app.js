import { md, esc } from './md.js';
import { editor, INKS } from './editor.js';
import { CITE, keys, uncite, passages, flat } from './cite.js';

const $ = i => document.getElementById(i);
const S = { notes: new Map(), docs: new Map(), sections: [], doc: null, wide: false, asText: false, picks: {}, at: null, from: null, outs: [], out: null, shut: {}, zoom: 1, into: null, commands: [], settings: {}, mistakes: [], cards: [], cur: null, tab: 'chat', tag: '', viewing: false, quote: '', msgs: [], pend: null, mcq: {}, jobs: {}, cover: false, study: null, claude: null };
const note = () => { ed?.sync(); return S.notes.get(S.cur); };   // chữ vừa gõ phải vào ghi chú trước khi ai đó đọc nó
let ed = null;
const alive = () => [...S.notes.values()].filter(n => !n.deleted);
const name = n => n?.title.trim() || 'Chưa đặt tên';
const docsOf = s => [...S.docs.values()].filter(d => !d.deleted && (s === undefined || d.subject === s));
const doc = () => { const d = S.docs.get(S.doc); return d && !d.deleted ? d : null; };
const NONE = 'Chưa xếp mục', tint = n => n?.color || S.sections.find(s => s.name === n?.subject)?.color || '';   // màu riêng của ghi chú, không có thì theo mục
const here = () => S.into ?? note()?.subject ?? doc()?.subject ?? '';

/* ---------- Gọi máy chủ ---------- */
async function api(method, path, body, extra = {}) {
  let r; try { r = await fetch('/api/' + path, { method, headers: { 'x-selfnote': '1', ...(body && !(body instanceof Blob) ? { 'content-type': 'application/json' } : {}), ...extra.headers }, body: body instanceof Blob ? body : body ? JSON.stringify(body) : undefined, keepalive: extra.keepalive }); }
  catch { throw new Error('SelfNote đã tắt. Mở lại app từ biểu tượng SelfNote.'); }
  const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Có lỗi trong app.'); return d;
}
const tried = async f => { try { return await f(); } catch (e) { toast(e.message); } };
let toastDo = null, toastT;
function toast(text, label, fn) { clearTimeout(toastT); toastDo = fn || null; const t = $('toast'); t.children[0].textContent = text; t.children[1].hidden = !fn; t.children[1].textContent = label || ''; t.hidden = false; toastT = setTimeout(() => t.hidden = true, fn ? 9000 : 6000); }
const stat = (t, bad) => { $('stat').textContent = t; $('stat').classList.toggle('bad', !!bad); };

/** Hỏi Claude, nhận chữ dần dần. key là ghi chú đang dùng Claude. */
async function ask(q, { onText, onMsg } = {}) {
  const who = q.note || q.doc, ctl = new AbortController(), job = { ctl, kind: q.kind, text: '' }; S.jobs[who] = job; let done;
  try {
    const r = await fetch('/api/ask', { method: 'POST', headers: { 'x-selfnote': '1', 'content-type': 'application/json' }, body: JSON.stringify(q), signal: ctl.signal });
    if (!r.ok) throw new Error((await r.json()).error);
    const rd = r.body.pipeThrough(new TextDecoderStream()).getReader(); let buf = '';
    for (;;) {
      const { value, done: end } = await rd.read(); if (end) break; buf += value; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const e = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        if (e.t === 'text') { job.text += e.d; onText?.(job.text); } else if (e.t === 'reset') job.text = '';
        else if (e.t === 'msg') onMsg?.(e.msg); else if (e.t === 'error') throw Object.assign(new Error(e.message), { code: e.code }); else if (e.t === 'done') done = e;
      }
    }
    if (!done) throw new Error('Mất kết nối giữa chừng. Thử lại nhé.');
    if (done.cards) { S.cards = done.cards; S.mistakes = done.mistakes; }
    if (S.claude?.state !== 'ok') { S.claude = { state: 'ok' }; drawHealth(); }
    return done;
  } catch (e) {
    if (e.name === 'AbortError') throw Object.assign(new Error('Đã dừng.'), { code: 'aborted' });
    if (e.code === 'missing' || e.code === 'login') { S.claude = { state: e.code }; drawHealth(); }
    throw e;
  } finally { delete S.jobs[who]; }
}

/* ---------- Lưu ghi chú ---------- */
const dirty = new Map(), saving = new Map();
function change(n, fields) {
  Object.assign(n, fields); if ('body' in fields || 'title' in fields) n.updated = Date.now();
  const d = dirty.get(n.id) || { f: {} }; Object.assign(d.f, fields); clearTimeout(d.t); d.t = setTimeout(() => save(n.id), 600); dirty.set(n.id, d); stat('Đang lưu…');
}
async function save(id, keepalive) {
  const d = dirty.get(id); if (!d) return saving.get(id); clearTimeout(d.t); dirty.delete(id);
  const p = (saving.get(id) || Promise.resolve()).then(async () => {
    try { await api('PUT', 'notes/' + id, d.f, { keepalive: keepalive && JSON.stringify(d.f).length < 20000 }); if (!dirty.size) stat('Đã lưu'); }
    catch (e) { const now = dirty.get(id) || { f: {} }; now.f = { ...d.f, ...now.f }; dirty.set(id, now); clearTimeout(now.t); now.t = setTimeout(() => save(id), 4000); stat('Chưa lưu được, đang thử lại', true); }
  });
  saving.set(id, p); await p; if (saving.get(id) === p) saving.delete(id);
}
const flush = k => (ed?.sync(), Promise.all([...dirty.keys()].map(id => save(id, k))));
document.addEventListener('visibilitychange', () => document.hidden && flush(true)); addEventListener('pagehide', () => flush(true));
addEventListener('beforeunload', e => { ed.sync(); if (dirty.size) { flush(true); e.preventDefault(); } });

async function create(f = {}) { const n = await api('POST', 'notes', { subject: here(), color: '', ...f }); S.into = null; S.notes.set(n.id, n); if (n.subject && !S.sections.some(s => s.name === n.subject)) await refresh(); S.tag = ''; $('find').value = ''; await open(n.id); return n; }
/** Thêm chữ vào cuối ghi chú, kể cả khi đang mở ghi chú khác */
function append(id, text) { ed.sync(); const n = S.notes.get(id); if (!n) return; change(n, { body: (n.body.trimEnd() + '\n\n' + text.trim()).trimStart() + '\n' }); if (id === S.cur) drawBody(); }

/* ---------- Vẽ danh sách ---------- */
const tagsOf = n => n.tags.split(',').map(t => t.trim()).filter(Boolean);
const dueCards = id => S.cards.filter(c => c.due <= Date.now() && (!id || c.note_id === id));
const missOf = id => S.mistakes.filter(m => !id || m.note_id === id);
/** Bỏ dấu để gõ "dao ham" vẫn tìm ra "Đạo hàm". Giữ nguyên độ dài chuỗi NFC. */
const bare = s => s.replace(/[^\x00-\x7f]/g, c => c.normalize('NFD')[0]).replace(/đ/g, 'd');
function finder(q) { const low = s => s.normalize('NFC').toLowerCase(), k = low(q), f = bare(k) === k ? s => bare(low(s)) : low; return s => f(s).indexOf(k); }
function excerpt(n, at, q) { if (!q || at(n.title) >= 0) return ''; const b = n.body.normalize('NFC'), i = at(b); if (i < 0) return ''; const a = Math.max(0, i - 24), t = s => esc(s.replace(/\s+/g, ' ')); return `<small>${a ? '…' : ''}${t(b.slice(a, i))}<mark>${t(b.slice(i, i + q.length))}</mark>${t(b.slice(i + q.length, i + q.length + 40))}</small>`; }
function drawSide() {
  const q = $('find').value.trim(), at = finder(q), all = alive();
  const hit = all.filter(n => (!S.tag || tagsOf(n).includes(S.tag)) && (!q || at(`${n.title} ${n.subject} ${n.tags} ${n.body}`) >= 0)).sort((a, b) => b.pinned - a.pinned || b.updated - a.updated);
  const papers = S.tag ? [] : docsOf().filter(d => !q || at(d.name) >= 0 || at(d.subject) >= 0 || flatHas(d, q)), pins = hit.filter(n => n.pinned);
  const row = n => `<button draggable="true" data-act="open" data-id="${n.id}" data-c="${esc(tint(n))}" aria-current="${n.id === S.cur}"><span>${esc(name(n))}${excerpt(n, at, q)}</span>${dueCards(n.id).length ? `<b title="Thẻ đến hạn ôn">${dueCards(n.id).length}</b>` : ''}${n.pinned ? '<svg><use href="#i-pin"/></svg>' : ''}</button>`;
  const sheet = d => `<button draggable="true" class="d" data-act="doc" data-id="${d.id}" aria-current="${S.tab === 'docs' && d.id === S.doc}"><i>${EXT[d.ext]}</i><span>${esc(d.name)}</span></button>`;
  const group = (k, c) => { const N = hit.filter(n => !n.pinned && n.subject === k), D = papers.filter(d => d.subject === k), any = N.length + D.length; if (!any && (q || S.tag || !k)) return ''; const shut = !q && !S.tag && folded.has(k);
    return `<section data-s="${esc(k)}" data-c="${esc(c)}"><h2><button data-act="fold" aria-expanded="${!shut}"><svg><use href="#i-fold"/></svg><span>${esc(k || NONE)}</span><small>${any || ''}</small></button><button class="ic" data-act="sec-add" title="Thêm vào mục này" aria-label="Thêm vào ${esc(k || NONE)}"><svg><use href="#i-plus"/></svg></button>${k ? `<button class="ic" data-act="sec-more" title="Sửa mục" aria-label="Sửa mục ${esc(k)}"><svg><use href="#i-more"/></svg></button>` : ''}</h2>${shut ? '' : N.map(row).join('') + D.map(sheet).join('') || '<p>Mục này còn trống. Bấm dấu cộng để thêm, hoặc kéo ghi chú vào đây.</p>'}</section>`; };
  const top = $('list').scrollTop;
  $('list').innerHTML = ((pins.length ? `<section><h2><span>Đã ghim</span></h2>${pins.map(row).join('')}</section>` : '') + S.sections.map(s => group(s.name, s.color)).join('') + group('', '') || `<p>${q || S.tag ? 'Không tìm thấy gì.' : 'Sổ đang trống.'}</p>`) + (q || S.tag ? '' : '<button class="sec-new" data-act="sec-new"><svg><use href="#i-plus"/></svg>Mục mới</button>');
  $('list').scrollTop = top;
  const tags = [...new Set(all.flatMap(tagsOf))].sort((a, b) => a.localeCompare(b, 'vi'));
  $('tags').innerHTML = tags.slice(0, 14).map(t => `<button data-act="tag" data-v="${esc(t)}" aria-pressed="${t === S.tag}">${esc(t)}</button>`).join('');
  $('subject').innerHTML = secOptions(note()?.subject);
  $('n-due').textContent = dueCards(S.cur).length || ''; $('n-miss').textContent = missOf(S.cur).length || '';
}

const EXT = { '.pdf': 'PDF', '.docx': 'Word', '.pptx': 'Slide', '.md': 'MD', '.txt': 'TXT', '.png': 'Ảnh', '.jpg': 'Ảnh', '.webp': 'Ảnh', '.gif': 'Ảnh' };
const flatHas = (d, q) => { d.low ??= bare(d.text.normalize('NFC').toLowerCase()); const k = q.normalize('NFC').toLowerCase(); return bare(k) === k ? d.low.includes(k) : d.low.includes(bare(k)) && d.text.normalize('NFC').toLowerCase().includes(k); };
const secOptions = (at = '') => [['', NONE], ...S.sections.map(s => [s.name, s.name])].map(([v, t]) => `<option value="${esc(v)}" ${v === at ? 'selected' : ''}>${esc(t)}</option>`).join('') + '<option value="\u0001">+ Mục mới…</option>';
let folded = new Set(); try { folded = new Set(JSON.parse(localStorage.folded || '[]')); } catch {}
const keepFold = () => { try { localStorage.folded = JSON.stringify([...folded]); } catch {} };
/** Chuyển ghi chú hoặc tài liệu sang mục khác */
async function move(kind, id, s) {
  const x = (kind === 'doc' ? S.docs : S.notes).get(id); if (!x || x.subject === s) return;
  if (kind === 'doc') putDoc(await api('PUT', 'docs/' + id, { subject: s })); else change(x, { subject: s });
  folded.delete(s); keepFold(); drawSide(); if (id === S.cur) drawPage(); if (S.tab === 'docs') drawDocs();
}
{ // Kéo ghi chú, tài liệu từ mục này sang mục khác
  const L = $('list'), T = 'application/x-selfnote', spot = e => e.dataTransfer.types.includes(T) && e.target.closest('section[data-s]'), clear = () => L.querySelector('.over')?.classList.remove('over');
  L.addEventListener('dragstart', e => { const b = e.target.closest?.('[data-id]'); if (b) { e.dataTransfer.setData(T, b.dataset.act + ' ' + b.dataset.id); e.dataTransfer.effectAllowed = 'move'; } });
  L.addEventListener('dragover', e => { const s = spot(e); if (!s) return clear(); e.preventDefault(); if (!s.classList.contains('over')) { clear(); s.classList.add('over'); } });
  L.addEventListener('dragleave', e => { if (!L.contains(e.relatedTarget)) clear(); }); L.addEventListener('dragend', clear);
  L.addEventListener('drop', e => { const s = spot(e); if (!s) return; e.preventDefault(); clear(); const [k, id] = e.dataTransfer.getData(T).split(' '); tried(() => move(k === 'doc' ? 'doc' : 'note', id, s.dataset.s)); });
}

/* ---------- Vẽ trang ---------- */
const setIf = (el, v) => { if (el.value !== v) el.value = v; };
function drawBody() { const n = note(); ed.load(S.cur, n?.body || ''); if (S.viewing) $('view').innerHTML = md(n?.body) || '<p class="wait">Trang này chưa có gì.</p>'; if (S.viewing && S.cover) veil(); }
/** Che các ý chính trong trang xem để tự nhớ lại. Không tô sáng chỗ nào thì che chữ đậm. */
function veil() {
  const v = $('view'), m = v.querySelectorAll('mark'), L = m.length ? m : v.querySelectorAll('b');
  for (const e of L) { e.classList.add('veil'); e.tabIndex = 0; e.setAttribute('role', 'button'); e.setAttribute('aria-label', 'Ý đang che, bấm để mở'); } return L.length;
}
function unveil(e) { const on = e.classList.toggle('open'); on ? e.removeAttribute('aria-label') : e.setAttribute('aria-label', 'Ý đang che, bấm để mở'); }
function drawPage() {
  const n = note(); $('subject').innerHTML = secOptions(n?.subject); for (const [i, k] of [['ntags', 'tags'], ['title', 'title']]) setIf($(i), n?.[k] || '');
  $('page').classList.toggle('viewing', S.viewing); $('body').hidden = S.viewing; $('view').hidden = !S.viewing; $('cover').setAttribute('aria-pressed', S.cover); $('page').dataset.c = tint(n);
  $('sheet').dataset.paper = n?.paper || S.settings.paper || 'tron'; $('sheet').dataset.wide = S.settings.wide || 'het'; $('pin').setAttribute('aria-pressed', !!n?.pinned);
  for (const e of $('page').querySelectorAll('input,select,button:not(.only-mid)')) e.disabled = !n; $('body').contentEditable = !!n;
  document.documentElement.style.setProperty('--size', (S.settings.size || 17) + 'px'); const t = S.settings.theme || ''; t ? document.documentElement.dataset.theme = t : delete document.documentElement.dataset.theme;
  drawBody(); drawJob(); drawStart();
}
/** Trang trắng thì phần trống bên dưới là chỗ để bắt đầu: mẫu có sẵn và tài liệu của mục */
function drawStart() {
  const n = note(), D = n ? docsOf(n.subject).slice(0, 6) : [];
  $('start').innerHTML = !n || S.viewing ? '' : `<h3>Bắt đầu từ mẫu</h3><div class="ways">${Object.entries(TPL).map(([k, t]) => `<button data-act="start" data-v="${k}"><b>${t[0]}</b><small>${t[1]}</small></button>`).join('')}</div><h3>${D.length ? 'Đọc tài liệu cạnh ghi chú' : 'Có tài liệu của bài này?'}</h3><div class="row">${D.map(d => `<button class="line" data-act="doc" data-id="${d.id}"><i class="ext">${EXT[d.ext]}</i>${esc(d.name)}</button>`).join('')}<button class="line" data-act="doc-add">${D.length ? 'Thêm tài liệu' : 'Thêm PDF, Word, slide để đọc cạnh ghi chú'}</button></div>`;
}
$('sheet').addEventListener('click', e => { if (note() && !S.viewing && ['sheet', 'start'].includes(e.target.id)) ed.focus(); });

/* ---------- Tài liệu ---------- */
const kb = n => n < 1e6 ? Math.max(1, Math.round(n / 1e3)) + ' KB' : (n / 1e6).toFixed(1).replace('.', ',') + ' MB';
const putDoc = r => { S.docs.set(r.doc.id, r.doc); if (r.sections) S.sections = r.sections; return r.doc; };
const visual = d => d.ext === '.pdf' || EXT[d.ext] === 'Ảnh';   // file phải nhờ Claude chép thì mới có chữ
function layout() { const on = S.tab === 'docs' && !!doc() || S.tab === 'outs' && !!S.out; $('main').classList.toggle('docs', on); $('main').classList.toggle('wide', on && S.wide); }

/* Tài liệu gửi kèm cho Claude: mỗi ghi chú nhớ lựa chọn riêng */
try { S.picks = JSON.parse(localStorage.picks || '{}'); } catch {}
const pickOf = () => S.picks[S.cur] || {}, chosen = () => docsOf().filter(d => pickOf()[d.id] && d.text.trim());
function pick(id, on) { if (!S.cur) return; (S.picks[S.cur] ||= {})[id] = on; try { localStorage.picks = JSON.stringify(S.picks); } catch {} }
const useDocs = () => { const L = chosen().map(d => d.id); return L.length ? L : undefined; };
const srcRow = () => { if (!docsOf().length || !note()) return ''; const L = chosen(); return `<button class="line srcs" data-act="src" title="Chọn tài liệu Claude được đọc cùng ghi chú"><svg><use href="#i-clip"/></svg><span>${L.length ? `${L.length > 1 ? L.length + ' tài liệu: ' : ''}${L.map(d => esc(d.name)).join(', ')}` : 'Chọn tài liệu để hỏi cùng'}</span></button>`; };
const LONG = 160000;   // khớp với ROOM trong server.js
function dlgSrc() {
  const at = note()?.subject ?? '', P = pickOf(), G = [at, ...['', ...S.sections.map(s => s.name)].filter(s => s !== at)].map(s => [s, docsOf(s)]).filter(([, L]) => L.length), sum = chosen().reduce((a, d) => a + d.text.length, 0), top = $('dlg').querySelector('.pick')?.scrollTop || 0;
  dlg(`<h2>Claude đọc những tài liệu nào?</h2><p>Lựa chọn này nhớ riêng cho ghi chú đang mở, dùng cho trò chuyện, kiểm tra, thẻ nhớ và tổng hợp.</p><div class="pick">${G.map(([s, L]) => { const T = L.filter(d => d.text.trim()), all = T.length && T.every(d => P[d.id]); return `<h3>${esc(s || NONE)}${T.length > 1 ? `<button type="button" data-act="src-all" data-s="${esc(s)}" data-v="${all ? '' : 1}">${all ? 'Bỏ chọn cả mục' : 'Chọn cả mục'}</button>` : ''}</h3>${L.map(d => d.text.trim() ? `<label class="item"><input type="checkbox" data-pick="${d.id}" ${P[d.id] ? 'checked' : ''}><span>${esc(d.name)}<small>${EXT[d.ext]}${d.text.length > LONG ? ', rất dài' : ''}</small></span></label>` : `<div class="item"><input type="checkbox" disabled aria-label="${esc(d.name)}"><span>${esc(d.name)}<small>${visual(d) ? 'Chưa có bản chữ' : 'File không có chữ'}</small></span>${visual(d) ? `<button class="line" data-act="doc-read" data-id="${d.id}">Nhờ Claude chép chữ</button>` : ''}</div>`).join('')}`; }).join('')}</div>${sum > LONG ? '<p class="err">Tổng cộng quá dài cho một lần đọc. Tài liệu ngắn được đọc hết, tài liệu dài chỉ đọc phần đầu. Bớt vài tài liệu để đọc kỹ hơn.</p>' : ''}<div class="end"><button class="main" data-act="close">Xong</button></div>`);
  $('dlg').querySelector('.pick').scrollTop = top;
}
const tooLong = d => { if (d.cut?.length) toast(`Quá dài nên Claude chỉ đọc phần đầu của: ${d.cut.join(', ')}.`); };

/* Trích dẫn: đổi nhãn [[3.12]] thành số bấm được */
function cited(html, cites, no = new Map()) {
  return html.replace(CITE, (_, g) => keys(g).filter(k => cites?.[k]).map(k => { if (!no.has(k)) no.set(k, no.size + 1); const c = cites[k]; return `<button class="cite" data-act="cite" data-d="${c.d}" data-p="${c.p}" data-s="${esc(c.s)}" aria-label="Nguồn ${no.get(k)}: ${esc(S.docs.get(c.d)?.name || 'tài liệu đã xóa')}">${no.get(k)}</button>`; }).join(''));
}
/** Đưa sang ghi chú thì bỏ số, ghi tên tài liệu ở cuối */
const plainOf = (t, cites) => { const N = [...new Set([...t.matchAll(CITE)].flatMap(m => keys(m[1])).map(k => S.docs.get(cites?.[k]?.d)?.name).filter(Boolean))]; return uncite(t) + (N.length ? `\n\nNguồn: ${N.join(', ')}` : ''); };
function goCite(id, p, s) {
  const d = S.docs.get(id); if (!d || d.deleted) return toast('Tài liệu này không còn trong sổ. Có thể nó đang ở thùng rác.');
  const L = passages(d.text), same = x => flat(x || '').slice(0, 260) === s, i = same(L[p - 1]) ? p : L.findIndex(same) + 1;
  if (S.tab !== 'docs') S.from = { tab: S.tab, top: (S.tab === 'chat' ? $('log') : $('outv')).scrollTop, wide: S.wide }; const from = S.from; S.wide = false; openDoc(id, true); S.from = from; S.asText = true; S.at = i || null; drawDocs(); hit();
  if (!i) toast('Tài liệu đã đổi sau khi Claude trả lời nên không tìm lại được đúng đoạn này.');
}
function hit() { const e = S.at && $('docv').querySelector(`[data-p="${S.at}"]`); $('docv').querySelector('.hit')?.classList.remove('hit'); if (e) { e.classList.add('hit'); e.scrollIntoView({ block: 'center' }); } }
/** Trang PDF chứa đoạn đang xem, dựa vào tiêu đề "Trang N" lúc chép chữ */
const pageOf = d => { if (!S.at) return 0; const m = passages(d.text).slice(0, S.at).join('\n').match(/^#+\s*Trang\s+(\d+)/gmi); return m ? +m.at(-1).match(/\d+/)[0] : 0; };
function drawDocs() {
  const d = doc(), j = d && S.jobs[d.id]; $('shelf').hidden = !!d; $('doc').hidden = !d; layout();
  if (!d) {
    const s = note()?.subject ?? '', item = x => `<div class="item"><button class="to" data-act="doc" data-id="${x.id}"><b>${esc(x.name)}</b><small>${EXT[x.ext]}, ${kb(x.size)}</small></button></div>`, mine = docsOf(s), rest = docsOf().filter(x => x.subject !== s);
    $('shelf').innerHTML = `<div class="box"><h2>${mine.length ? esc(s || NONE) : 'Đọc tài liệu cạnh ghi chú'}</h2>${mine.map(item).join('') || '<p>Thêm giáo trình, slide, đề cương để vừa đọc vừa ghi. Bôi đen một đoạn trong tài liệu là chép được sang ghi chú hoặc hỏi Claude.</p>'}<div class="row"><button class="main" data-act="doc-add">Thêm tài liệu</button></div><p class="wait">PDF, Word, PowerPoint, .md, .txt, ảnh. Kéo thả vào cửa sổ cũng được.</p></div>${rest.length ? `<details class="box"><summary>${rest.length} tài liệu ở mục khác</summary>${rest.map(item).join('')}</details>` : ''}`; return;
  }
  const raw = visual(d) && (!d.text || !S.asText);
  $('dochead').innerHTML = `<button class="ic" data-act="doc-back" title="Tất cả tài liệu" aria-label="Tất cả tài liệu"><svg><use href="#i-back"/></svg></button>${S.from ? `<button class="line" data-act="cite-back">Về ${S.from.tab === 'chat' ? 'câu trả lời' : 'bản tổng hợp'}</button>` : ''}<b title="${esc(d.name)}">${esc(d.name)}</b>${visual(d) && d.text ? `<button data-act="doc-raw">${raw ? 'Xem bản chữ' : 'Xem bản gốc'}</button>` : ''}<button data-act="doc-brief">Tóm tắt</button><button data-act="doc-note">Tạo ghi chú</button><button class="ic only-wide" data-act="doc-wide" aria-pressed="${S.wide}" title="${S.wide ? 'Hiện lại ghi chú' : 'Đọc rộng, tạm ẩn ghi chú'}" aria-label="Đọc rộng"><svg><use href="#i-wide"/></svg></button><button class="ic" data-act="doc-more" title="Thêm" aria-label="Thêm"><svg><use href="#i-more"/></svg></button>${j ? `<p role="status">Claude đang chép chữ, có thể mất vài phút${j.text ? ` (${j.text.length.toLocaleString('vi')} chữ cái)` : ''}… <button data-act="doc-stop">Dừng</button></p>` : ''}`;
  const pg = raw && d.ext === '.pdf' ? pageOf(d) : 0, key = [d.id, raw, d.text.length, pg].join(), v = $('docv'); if (v.dataset.key === key) return; v.dataset.key = key; v.scrollTop = 0; v.className = raw ? 'raw' : '';
  if (raw) v.innerHTML = d.ext === '.pdf' ? `<iframe src="/files/${d.id}/tep.pdf#${pg ? `page=${pg}&` : ''}navpanes=0&view=FitH" title="${esc(d.name)}"></iframe>` : `<img src="/files/${d.id}/tep${d.ext}" alt="${esc(d.name)}">`;
  else v.innerHTML = !d.text.trim() ? '<p class="wait">File này không có chữ để hiện. Dùng nút ba chấm để tải file gốc.</p>' : d.ext === '.txt' ? passages(d.text).map((p, i) => `<div class="pas plain" data-p="${i + 1}">${esc(p)}</div>`).join('') : passages(d.text).map((p, i) => `<div class="pas md" data-p="${i + 1}">${md(p)}</div>`).join(''); hit();
}
function openDoc(id, quiet) { S.from = null; S.at = null; if (S.doc !== id) S.asText = false; S.doc = id; if (!quiet && pickOf()[id] === undefined && S.docs.get(id)?.text.trim()) pick(id, true); try { localStorage.doc = id || ''; } catch {} document.body.classList.remove('open'); hidePop(); setTab('docs'); pane('ai'); drawSide(); }
async function addDocs(files, s) {
  let last, n = 0; stat('Đang thêm tài liệu…');
  for (const f of files) await tried(async () => { if (f.size > 150e6) throw new Error(`“${f.name}” lớn hơn 150 MB.`); last = putDoc(await api('POST', 'docs', f, { headers: { 'x-name': encodeURIComponent(f.name), 'x-subject': encodeURIComponent(s) } })); n++; });
  stat(''); if (!last) return; folded.delete(s); keepFold(); drawStart(); openDoc(last.id); if (n === files.length) toast(`Đã thêm ${n > 1 ? n + ' tài liệu' : `“${last.name}”`} vào ${s ? `mục ${s}` : NONE.toLowerCase()}.`, ...(n === 1 && last.text.trim() && note() ? ['Tóm tắt', () => make('brief', last.id)] : []));
}
/** Nhờ Claude chép chữ trong PDF, ảnh. Máy chủ cất luôn bản chữ vào tài liệu. */
async function readDoc(id) {
  if (S.jobs[id]) return false; const p = ask({ kind: 'read', doc: id }, { onText: () => S.doc === id && S.tab === 'docs' && drawDocs() }); drawDocs();
  try { const { text } = await p, d = S.docs.get(id); d.text = text; delete d.low; pick(id, true); if (S.doc === id) S.asText = true; toast(`Đã chép xong chữ của “${d.name}”. Từ giờ Claude đọc được tài liệu này.`); return true; }
  catch (e) { toast(e.message, 'Thử lại', () => readDoc(id)); return false; } finally { drawAI(); }
}
const noText = d => dlg(`<h2>Tài liệu này chưa có bản chữ</h2><p>“${esc(d.name)}” là ${d.ext === '.pdf' ? 'PDF' : 'ảnh'}, nên cần Claude đọc và chép chữ ra một lần (tối đa 40 trang đầu, tính vào hạn mức gói Claude của bạn). Sau đó tìm kiếm, hỏi Claude và tạo ghi chú từ tài liệu đều dùng được.</p><div class="end">${X}<button class="main" data-act="doc-read">Nhờ Claude chép chữ</button></div>`);
function drawJob() { const j = S.jobs[S.cur], on = j && ['read', 'edit'].includes(j.kind) && j.label; $('job').hidden = !on; if (on) $('job').firstElementChild.textContent = j.label + (j.text ? ` (${j.text.length.toLocaleString('vi')} chữ cái)` : ''); }
async function open(id) {
  hidePop(); if (id !== S.cur) { flush(); S.quote = ''; S.viewing = false; S.cover = false; S.err = null; stat(''); }
  S.cur = id; document.body.classList.remove('open'); try { localStorage.cur = id || ''; } catch {}
  S.msgs = []; S.pend = null; S.outs = []; S.out = null; S.from = null; $('sheet').scrollTop = 0; drawSide(); drawPage(); drawAI();
  if (id) await tried(async () => { const c = await api('GET', 'chat/' + id); if (S.cur === id) { S.msgs = c.msgs; S.pend = c.pend; S.outs = c.outs; drawAI(true); } });
}

/* ---------- Trò chuyện ---------- */
const MARK = { DUNG: ['Đúng', 'ok'], GAN: ['Gần đúng', ''], SAI: ['Chưa đúng', ''] };
const CHIPS = [['explain', 'Giải thích'], ['example', 'Ví dụ'], ['summary', 'Tóm tắt'], ['gaps', 'Soát lỗi'], ['quiz', 'Hỏi mình'], ['teach', 'Mình giảng lại']];
function bubble(m) {
  if (m.role === 'user') return `<div class="u">${esc(m.content)}${m.sel ? `<q>${esc(m.sel.slice(0, 400))}</q>` : ''}</div>`;
  const k = MARK[m.mark];
  return `<div class="a">${k ? `<div class="mark ${k[1]}">${k[0]}</div>` : ''}<div class="md">${cited(md(m.content), m.cites)}</div><div class="foot">${m.replace ? `<button class="main" data-act="replace" data-id="${m.id}">Thay đoạn gốc</button>` : ''}<button data-act="add" data-id="${m.id}">Thêm vào ghi chú</button><button data-act="copy" data-id="${m.id}">Chép</button>${m.mark ? '<button data-act="ask" data-v="quiz">Câu tiếp theo</button>' : ''}</div></div>`;
}
const clean = t => t.replace(/[ \t]*\[\[[\d.,;\s]*(\]\]|\]?$)/g, '').replace(/[ \t]*\[$/, '').replace(/^\s*KETQUA:.*(\n|$)/, '').replace(/^\s*K(E(T(Q(U(A)?)?)?)?)?$/, '');
function drawAI(jump) {
  for (const b of $('tabs').children) b.setAttribute('aria-selected', b.dataset.v === S.tab);
  for (const t of ['chat', 'test', 'cards', 'docs', 'outs']) $(t).hidden = t !== S.tab; layout();
  const n = note(), j = S.jobs[S.cur], chatting = j && !['read', 'mcq', 'cards', ...Object.keys(OUT)].includes(j.kind) && !j.label;
  if (S.tab === 'test') return drawTest(); if (S.tab === 'cards') return drawCards(); if (S.tab === 'docs') return drawDocs(); if (S.tab === 'outs') return drawOuts();
  $('src').innerHTML = srcRow();
  const log = $('log'), near = log.scrollHeight - log.scrollTop - log.clientHeight < 100;
  log.innerHTML = !S.msgs.length && !chatting && !S.err ? `<div id="hello"><h2>Học tới đâu, hỏi tới đó</h2><p>Bấm một nút bên dưới, hoặc nhắn như nói chuyện với bạn cùng lớp.</p><p>Muốn hỏi riêng một đoạn thì <b>bôi đen đoạn đó trong ghi chú</b>.</p></div>`
    : S.msgs.map(bubble).join('') + (chatting ? `<div class="a">${clean(j.text) ? `<div class="md">${md(clean(j.text))}</div>` : '<span class="wait">Claude đang nghĩ…</span>'}</div>` : '') + (S.err ? `<div class="a err">${esc(S.err.message)} ${S.err.q ? '<button class="line" data-act="retry">Thử lại</button>' : ''}</div>` : '');
  $('chips').innerHTML = CHIPS.map(([k, t]) => `<button data-act="ask" data-v="${k}">${t}</button>`).join('') + S.commands.map(c => `<button class="mine" data-act="cmd" data-id="${c.id}">${esc(c.name)}</button>`).join('') + '<button class="mine" data-act="cmd-edit" title="Tạo nút riêng với lời dặn của bạn">+ Nút riêng</button>';
  for (const e of $('chips').children) e.disabled = !n || !!j;
  $('pend').hidden = !S.pend; $('pend').firstElementChild.textContent = S.pend?.mode === 'teach' ? 'Claude đang nghe bạn giảng' : 'Claude đang chờ câu trả lời';
  $('quote').hidden = !S.quote; $('quote').firstElementChild.textContent = 'Hỏi về: ' + S.quote;
  $('say').placeholder = S.pend?.mode === 'teach' ? 'Giảng lại như đang dạy một người bạn' : S.pend ? 'Trả lời theo ý hiểu, không biết cứ nói không biết' : 'Hỏi Claude về ghi chú này';
  $('say').disabled = !n; $('send').disabled = !n; $('send').textContent = j ? 'Dừng' : 'Gửi';
  if (jump || near) log.scrollTop = log.scrollHeight;
}
let drawT = 0; const drawSoon = () => { const t = performance.now(); if (t - drawT > 70) { drawT = t; S.tab === 'chat' ? drawAI() : 0; } };
async function talk(q) {
  const id = S.cur; if (!id) return; if (S.jobs[id]) return toast('Claude đang làm việc khác ở ghi chú này. Đợi xong hoặc bấm Dừng.');
  setTab('chat'); pane('ai'); S.err = null; const here = () => S.cur === id;
  await flush(); if (S.jobs[id]) return;
  q = { docs: useDocs(), scope: $('scope').value, level: $('level').value, web: $('web').checked, ...q, note: id };
  const p = ask(q, { onMsg: m => { if (here()) { S.msgs.push(m); drawAI(true); } }, onText: () => here() && drawSoon() }); drawAI(true);
  try { const d = await p; if (here()) { S.msgs.push(d.msg); S.pend = d.pend; tooLong(d); } }
  catch (e) { if (here()) S.err = { message: e.message, q: { ...q, retry: true } }; }
  drawSide(); if (here()) drawAI();
}
async function say(text, mode, q) { const id = S.cur; if (!id || S.jobs[id]) return; setTab('chat'); pane('ai'); await tried(async () => { const r = await api('POST', 'pend/' + id, { say: text, mode, q }); if (S.cur !== id) return; if (r.msg) S.msgs.push(r.msg); S.pend = r.pend; S.err = null; drawAI(true); $('say').focus(); }); }
function doAsk(kind, sel) {
  if (kind === 'teach') return say(`Giảng lại **${name(note()).replace(/[*`]/g, '')}** như thể mình chưa biết gì nhé. Không nhìn ghi chú, nhớ tới đâu nói tới đó.`, 'teach');
  const s = sel ?? (['quiz', 'gaps'].includes(kind) ? '' : picked()); return talk({ kind, sel: s });
}

/* ---------- Tổng hợp: sơ đồ tư duy, tóm tắt, đề cương, hỏi đáp ---------- */
const OUT = { map: ['Sơ đồ tư duy', 'Các ý chính và chỗ chúng nối với nhau'], brief: ['Tóm tắt', 'Nắm nội dung trong vài phút'], guide: ['Đề cương ôn tập', 'Ý phải thuộc, thuật ngữ, câu tự kiểm tra kèm đáp án'], faq: ['Hỏi đáp', 'Những câu hay thắc mắc và câu trả lời'] };
const theOut = () => S.outs.find(o => o.id === S.out), outName = o => `${OUT[o.kind][0]}: ${o.kind === 'map' ? o.data.t : o.title.trim() || 'Chưa đặt tên'}`;
const listOf = (n, deep = 0) => '  '.repeat(deep) + '- ' + n.t + (n.c.length ? '\n' + n.c.map(c => listOf(c, deep + 1)).join('\n') : '');
const outMd = o => { if (o.kind !== 'map') return plainOf(o.data, o.cites); const N = [...new Set(Object.values(o.cites || {}).map(c => S.docs.get(c.d)?.name).filter(Boolean))]; return o.data.c.map(c => listOf(c)).join('\n') + (N.length ? `\n\nNguồn: ${N.join(', ')}` : ''); };
async function make(kind, only) {
  const id = S.cur; if (!id) return toast('Tạo một ghi chú trước đã.'); if (S.jobs[id]) return toast('Đợi Claude làm xong việc đang làm nhé.');
  if (!only && !note().body.trim() && !useDocs()) return toast('Chưa có gì để tổng hợp. Viết vài dòng hoặc chọn tài liệu trước đã.');
  S.out = null; S.wide = false; S.outErr = ''; setTab('outs'); pane('ai'); await flush(); if (S.jobs[id]) return;
  const here = () => S.cur === id, p = ask({ kind, docs: only ? [only] : useDocs(), solo: !!only, note: id }, { onText: () => { const e = $('make').querySelector('.count'); if (here() && e) e.textContent = `${S.jobs[id]?.text.length.toLocaleString('vi')} chữ cái`; } }); drawOuts();
  try { const d = await p; if (here()) { S.outs.unshift(d.out); if (S.tab === 'outs' && !S.out) act['out-open']({ id: d.out.id }); } else toast(`Đã soạn xong ${OUT[kind][0].toLowerCase()} cho “${name(S.notes.get(id))}”.`); tooLong(d); }
  catch (e) { if (here()) S.outErr = e.code === 'aborted' ? '' : e.message; else toast(e.message); }
  drawSide(); if (here()) drawAI();
}
function drawOuts() {
  const o = theOut(), n = note(), j = S.jobs[S.cur]; if (!o) S.out = null; $('make').hidden = !!o; $('out').hidden = !o; layout();
  if (!o) {
    $('make').innerHTML = `<div class="box"><h2>Tổng hợp</h2><p>Claude soạn từ ghi chú này${docsOf().length ? ' và tài liệu bạn chọn' : ''}. Bản đã soạn được giữ lại ở dưới.</p>${srcRow()}${OUT[j?.kind] ? `<p class="wait" role="status">Claude đang soạn ${OUT[j.kind][0].toLowerCase()}, có thể mất vài phút… <span class="count"></span></p><button class="line" data-act="stop">Dừng</button>` : `<div class="ways">${Object.entries(OUT).map(([k, t]) => `<button data-act="make" data-v="${k}" ${n && !j ? '' : 'disabled'}><b>${t[0]}</b><small>${t[1]}</small></button>`).join('')}</div>`}${S.outErr ? `<p class="err">${esc(S.outErr)}</p>` : ''}</div>`
      + (S.outs.length ? `<div class="box"><h2>Đã soạn</h2>${S.outs.map(o => `<div class="item"><button class="to" data-act="out-open" data-id="${o.id}"><b>${esc(outName(o))}</b><small>${new Date(o.created).toLocaleDateString('vi')}, từ ${esc((o.from || []).join(', '))}</small></button></div>`).join('')}</div>` : ''); return;
  }
  $('outhead').innerHTML = `<button class="ic" data-act="out-back" title="Tất cả bản tổng hợp" aria-label="Tất cả bản tổng hợp"><svg><use href="#i-back"/></svg></button><b title="${esc(outName(o))}">${esc(outName(o))}</b>${o.kind === 'map' ? '<button class="ic" data-act="zoom" data-v=".8" title="Thu nhỏ" aria-label="Thu nhỏ">−</button><button data-act="fit" title="Vừa khung">Vừa khung</button><button class="ic" data-act="zoom" data-v="1.25" title="Phóng to" aria-label="Phóng to">+</button>' : ''}<button data-act="out-add">Đưa vào ghi chú</button><button class="ic only-wide" data-act="out-wide" aria-pressed="${S.wide}" title="${S.wide ? 'Hiện lại ghi chú' : 'Xem rộng, tạm ẩn ghi chú'}" aria-label="Xem rộng"><svg><use href="#i-wide"/></svg></button><button class="ic" data-act="out-more" title="Thêm" aria-label="Thêm"><svg><use href="#i-more"/></svg></button>`;
  const v = $('outv'); if (v.dataset.key === String(o.id)) return; v.dataset.key = o.id; v.scrollTop = v.scrollLeft = 0; v.className = o.kind === 'map' ? 'map' : '';
  if (o.kind !== 'map') return v.innerHTML = `<div class="md">${cited(md(o.data), o.cites)}</div>`;
  if (!S.shut[o.id]) { const s = S.shut[o.id] = new Set(); let all = 0; const walk = (x, k, deep) => { all++; if (deep === 1 && x.c.length) s.add(k); x.c.forEach((c, i) => walk(c, k + '.' + i, deep + 1)); }; walk(o.data, '0', 0); if (all <= 40) s.clear(); }   // sơ đồ lớn thì gập bớt lúc mới mở
  drawMap(); fit();
}
function drawMap() {
  const o = theOut(), shut = S.shut[o.id], v = $('outv'), no = new Map(Object.keys(o.cites || {}).map((k, i) => [k, i + 1]));   // cả sơ đồ dùng chung một dãy số nguồn
  const node = (x, k, deep, c) => `<li ${deep === 1 ? `data-c="${c}"` : ''}><div class="nd n${Math.min(deep, 2)}"><button data-act="node">${esc(x.t)}</button>${cited(x.s.map(k => `[[${k}]]`).join(''), o.cites, no)}${x.c.length && deep ? `<button class="fd" data-act="node-fold" data-k="${k}" aria-expanded="${!shut.has(k)}" aria-label="${shut.has(k) ? 'Mở' : 'Gập'} nhánh">${shut.has(k) ? '+' + x.c.length : '−'}</button>` : ''}</div>${x.c.length && !shut.has(k) ? `<ul>${x.c.map((y, i) => node(y, k + '.' + i, deep + 1, ['xanh', 'la', 'cam', 'do'][i % 4])).join('')}</ul>` : ''}</li>`;
  v.innerHTML = `<ul class="tree">${node(o.data, '0', 0)}</ul>`; zoomed();
}
const zoomed = () => { const t = $('outv').querySelector('.tree'); if (t) t.style.zoom = S.zoom; };
/** Thu nhỏ cho sơ đồ lọt khung. force: bấm nút thì thu hết cỡ, lúc mới mở thì vẫn giữ chữ đọc được. */
function fit(force) { const v = $('outv'), t = v.querySelector('.tree'); if (!t) return; t.style.zoom = 1; const r = Math.min((v.clientWidth - 30) / t.scrollWidth, (v.clientHeight - 30) / t.scrollHeight, 1); S.zoom = Math.max(force ? .3 : .75, r); zoomed(); v.scrollLeft = 0; v.scrollTop = Math.max(0, (v.scrollHeight - v.clientHeight) / 2); }
{ // Kéo nền để di chuyển sơ đồ, Ctrl + lăn chuột để phóng
  const v = $('outv'); let d = null;
  v.addEventListener('pointerdown', e => { if (e.pointerType === 'mouse' && e.button === 0 && v.classList.contains('map') && !e.target.closest('button')) { d = [e.clientX + v.scrollLeft, e.clientY + v.scrollTop]; v.setPointerCapture(e.pointerId); } });
  v.addEventListener('pointermove', e => { if (d) { v.scrollLeft = d[0] - e.clientX; v.scrollTop = d[1] - e.clientY; } }); for (const k of ['pointerup', 'pointercancel']) v.addEventListener(k, () => d = null);
  v.addEventListener('wheel', e => { if (e.ctrlKey && v.classList.contains('map')) { e.preventDefault(); act.zoom({ v: e.deltaY < 0 ? 1.1 : .9 }); } }, { passive: false });
}
{ // Xem trước đoạn nguồn khi rê chuột hoặc dùng phím Tab tới số trích dẫn
  const t = $('tip'), show = e => { const b = e.target.closest?.('.cite'); if (!b) return t.hidden = true; t.innerHTML = `<b>${esc(S.docs.get(b.dataset.d)?.name || 'Tài liệu đã xóa')}</b><p>${esc(b.dataset.s)}${b.dataset.s.length >= 260 ? '…' : ''}</p><small>Bấm để mở đúng đoạn này</small>`; t.hidden = false; const r = b.getBoundingClientRect(), k = t.getBoundingClientRect(); t.style.left = Math.max(8, Math.min(innerWidth - k.width - 8, r.left - k.width / 2)) + 'px'; t.style.top = (r.top - k.height - 6 > 8 ? r.top - k.height - 6 : r.bottom + 6) + 'px'; };
  document.addEventListener('mouseover', show); document.addEventListener('focusin', show); document.addEventListener('scroll', () => t.hidden = true, true);
}

/* ---------- Kiểm tra ---------- */
function drawTest() {
  const n = note(), m = S.mcq[S.cur], j = S.jobs[S.cur], busy = j?.kind === 'mcq', miss = missOf(S.cur);
  const done = m && m.pick.filter(x => x !== undefined).length, good = m && m.pick.filter((x, i) => x !== undefined && m.items[i].a[x].ok).length;
  $('test').innerHTML = `<div class="box"><h2>Trắc nghiệm</h2>${busy ? '<p class="wait">Claude đang soạn câu hỏi…</p><button class="line" data-act="stop">Dừng</button>' : `<div class="row"><select id="mcq-n" aria-label="Số câu"><option value="5">5 câu</option><option value="10">10 câu</option><option value="15">15 câu</option></select><button class="main" data-act="mcq" ${n && !j ? '' : 'disabled'}>${m ? 'Soạn đề mới' : 'Soạn đề'}</button></div>${srcRow()}`}${S.testErr ? `<p class="err">${esc(S.testErr)}</p>` : ''}</div>`
    + (m && !busy ? `<div class="tally" role="status"><span>Đã làm ${done}/${m.items.length} câu${done ? `, đúng ${good}` : ''}</span><i style="--p:${done / m.items.length}"></i></div>` + m.items.map((q, i) => { const p = m.pick[i]; return `<div class="box"><p><b>${i + 1}. ${esc(q.q)}</b></p>${q.a.map((a, k) => `<button class="opt ${p === undefined ? '' : a.ok ? 'ok' : k === p ? 'no' : ''}" data-act="pick" data-i="${i}" data-k="${k}" ${p === undefined ? '' : 'disabled'}>${esc(a.t)}</button>`).join('')}${p !== undefined && q.why ? `<div class="md">${md(q.why)}</div>` : ''}</div>`; }).join('') + (done === m.items.length ? `<div class="box"><div class="mark ${good === done ? 'ok' : ''}">${good}/${done}</div><p>${good === done ? 'Đúng hết. Thử tự giảng lại xem có trôi chảy không.' : 'Câu chưa đúng đã được cất vào phần ôn lại bên dưới.'}</p></div>` : '') : '')
    + `<div class="box"><h2>Ôn lại câu chưa đúng</h2>${miss.length ? miss.map(x => `<div class="item"><span>${esc(x.q)}<small>Sai ${x.miss} lần</small></span><button class="line" data-act="redo" data-id="${x.id}">Hỏi lại</button><button data-act="miss-x" data-id="${x.id}" aria-label="Bỏ câu này">Bỏ</button></div>`).join('') : '<p class="wait">Chưa có câu nào ở ghi chú này.</p>'}${missOf().length > miss.length ? '<div class="row"><button class="line" data-act="redo-any">Ôn một câu ở ghi chú khác</button></div>' : ''}</div>`;
}
function redo(m) { return (async () => { if (m.note_id !== S.cur) await open(m.note_id); await say(m.q, 'quiz', m.q); })(); }

/* ---------- Thẻ nhớ ---------- */
function drawCards() {
  const due = S.cur ? dueCards(S.cur) : [], mine = S.cards.filter(c => c.note_id === S.cur), j = S.jobs[S.cur], n = note(), seen = $('cards').querySelector('details')?.open;
  $('cards').innerHTML = `<div class="box"><h2>${due.length ? `${due.length} thẻ đến hạn ôn` : mine.length ? 'Trang này ôn xong rồi' : 'Chưa có thẻ nào'}</h2><p>${due.length ? 'Nhớ lại trước, lật thẻ sau. Thẻ nào nhớ rõ sẽ quay lại thưa dần.' : mine.length ? `Lượt tới: ${when(Math.min(...mine.map(c => c.due)))}. Sắp thi thì luyện thêm, lịch ôn không đổi.` : 'Thẻ nhớ giúp ôn nhanh khái niệm và công thức. Nhờ Claude tạo từ ghi chú, hoặc tự viết bên dưới.'}</p>${mine.length ? `<div class="row">${due.length ? `<button class="main" data-act="study" data-id="${S.cur}">Ôn ${due.length} thẻ</button>` : ''}<button class="line" data-act="practice" data-id="${S.cur}">Luyện cả ${mine.length} thẻ</button></div>` : ''}</div>`
    + (n ? `<div class="box"><h2>Thêm thẻ cho “${esc(name(n))}”</h2><div class="row">${j?.kind === 'cards' ? '<span class="wait">Claude đang soạn thẻ…</span><button class="line" data-act="stop">Dừng</button>' : `<button class="main" data-act="mkcards" ${j ? 'disabled' : ''}>Nhờ Claude tạo thẻ</button>`}</div>${srcRow()}${S.testErr ? `<p class="err">${esc(S.testErr)}</p>` : ''}<form id="cardform" class="row" style="margin-top:10px"><input name="front" placeholder="Mặt trước" aria-label="Mặt trước" style="flex:1 1 130px"><input name="back" placeholder="Mặt sau" aria-label="Mặt sau" style="flex:1 1 130px"><button class="line">Thêm</button></form></div>` : '')
    + (mine.length ? `<details class="box" ${seen ? 'open' : ''}><summary>Xem ${mine.length} thẻ kèm đáp án</summary>${mine.map(c => `<div class="item"><span>${esc(c.front)}<small>${esc(c.back)}</small></span>${level(c.box)}<button data-act="card-x" data-id="${c.id}" aria-label="Xóa thẻ">Xóa</button></div>`).join('')}</details>` : '');
}
const level = b => `<span class="lv" role="img" aria-label="Mức nhớ ${b} trên 6" title="Mức nhớ ${b}/6">${'<i></i>'.repeat(b)}${'<i class="o"></i>'.repeat(6 - b)}</span>`;
const midnight = (add = 0) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + add); return +d; };
const when = t => { if (t <= Date.now()) return 'bây giờ'; let i = 0; while (t >= midnight(i + 1)) i++; return i === 0 ? 'trong hôm nay' : i === 1 ? 'ngày mai' : `${i} ngày nữa`; };

/* ---------- Lượt ôn: từng thẻ một, toàn màn hình ---------- */
const DAYS = [0, 1, 3, 7, 14, 30, 60];   // khớp với PUT cards trong server.js
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
function study(id, practice) {
  const L = practice ? shuffle(S.cards.filter(c => c.note_id === id)) : dueCards(id); if (!L.length) return toast('Chưa có thẻ nào đến hạn.');
  flush(); hidePop(); document.body.classList.remove('open'); S.study = { queue: L.map(c => c.id), total: L.length, id, practice, flip: false, first: new Map(), back: document.activeElement?.dataset?.act }; $('app').inert = true; $('study').hidden = false; drawStudy();
}
function endStudy() { S.study = null; $('study').hidden = true; $('app').inert = false; drawSide(); drawAI(); $('sheet').querySelector('button,input')?.focus({ preventScroll: true }); }
const nowCard = () => S.cards.find(c => c.id === S.study.queue[0]);
function drawStudy() {
  const s = S.study, el = $('study'); while (s.queue.length && !nowCard()) s.queue.shift();
  const c = nowCard(), left = new Set(s.queue).size, n = c && S.notes.get(c.note_id), forgot = [...s.first].filter(([, g]) => !g).map(([id]) => S.cards.find(c => c.id === id)).filter(Boolean), good = s.first.size - forgot.length, miss = s.practice ? [] : missOf(s.id);
  el.innerHTML = `<header><span role="status">${c ? `Còn ${left} thẻ` : 'Hết thẻ'}</span><i class="track" style="--p:${(s.total - left) / s.total}"></i><button class="line" data-act="study-end">${c ? 'Dừng ôn' : 'Đóng'}</button></header>`
    + (c ? `<div class="slip" data-c="${esc(tint(n))}"><p class="from">${esc(name(n))}</p><div class="md q">${md(c.front)}</div>${s.flip ? `<div class="md ans" aria-live="polite">${md(c.back)}</div>` : ''}</div>
      <div class="hands">${!s.flip ? '<button class="main" data-act="study-flip">Lật thẻ <kbd>Space</kbd></button>' : s.practice ? '<button data-act="study-rate" data-v="0">Chưa thuộc<small>hỏi lại trong lượt này <kbd>1</kbd></small></button><button data-act="study-rate" data-v="2">Thuộc rồi<small>bỏ qua <kbd>2</kbd></small></button>'
      : [['Quên', 'hỏi lại trong lượt này'], ['Mang máng', `${DAYS[Math.max(1, c.box)]} ngày nữa`], ['Nhớ rõ', `${DAYS[Math.min(6, c.box + 1)]} ngày nữa`]].map(([t, w], i) => `<button data-act="study-rate" data-v="${i}">${t}<small>${w} <kbd>${i + 1}</kbd></small></button>`).join('')}</div>`
    : `<div class="slip end"><div class="mark ${forgot.length ? '' : 'ok'}">${good}/${s.first.size}</div><h2>${forgot.length ? `${forgot.length} thẻ cần xem lại` : 'Không quên thẻ nào'}</h2>${forgot.length ? `<p>Đọc lại ghi chú gốc của những thẻ này sẽ chắc hơn là lật thêm lần nữa.</p>${forgot.map(c => `<div class="item"><span>${esc(c.front)}<small>${esc(c.back)}</small></span><button class="line" data-act="study-open" data-id="${c.note_id}">Mở ghi chú</button></div>`).join('')}` : '<p>Lịch ôn đã giãn ra. Muốn chắc hơn, thử giảng lại cho Claude nghe.</p>'}${miss.length ? `<div class="row"><button class="main" data-act="study-miss">Trả lời lại ${miss.length} câu từng sai</button></div>` : ''}</div>`);
  el.focus({ preventScroll: true }); el.scrollTop = 0;
}
async function rate(g) {
  const s = S.study, c = s && s.flip && !s.busy && nowCard(); if (!c) return; s.busy = true;
  try { if (!s.practice) Object.assign(S, await api('PUT', 'cards/' + c.id, { grade: g })); } finally { s.busy = false; } if (S.study !== s) return;
  if (!s.first.has(c.id)) s.first.set(c.id, g); s.queue.shift(); if (!g) s.queue.splice(Math.min(3, s.queue.length), 0, c.id); s.flip = false; drawStudy();
}
const flip = () => { if (S.study && !S.study.flip && nowCard()) { S.study.flip = true; drawStudy(); } };


async function gen(kind, q) {
  const id = S.cur; if (!id || S.jobs[id]) return toast('Đợi Claude làm xong việc đang làm nhé.'); if (!note().body.trim() && !q.sel && !useDocs()) return toast('Ghi chú đang trống. Viết vài dòng trước đã.');
  S.testErr = ''; await flush(); const p = ask({ docs: useDocs(), ...q, kind, note: id }); drawAI();
  try { const d = await p; if (kind === 'mcq') S.mcq[id] = { items: d.items, pick: [] }; else toast(d.added ? `Đã thêm ${d.added} thẻ nhớ.` : 'Không có thẻ mới, các ý này đã có thẻ rồi.'); tooLong(d); } catch (e) { S.testErr = e.code === 'aborted' ? '' : e.message; }
  drawSide(); if (S.cur === id) drawAI();
}

/* ---------- Trạng thái Claude Code ---------- */
function drawHealth() {
  const s = S.claude?.state, h = $('health'); h.hidden = !s || s === 'ok'; if (h.hidden) return;
  h.innerHTML = s === 'missing' ? '<p><b>Máy chưa có Claude Code</b>, nên chưa trò chuyện được. Ghi chú vẫn dùng bình thường.</p><p>Mở PowerShell, dán lệnh này rồi Enter:<br><code>irm https://claude.ai/install.ps1 | iex</code></p><p>Cài xong, gõ <code>claude</code> để đăng nhập, rồi tắt và mở lại SelfNote.</p>'
    : '<p><b>Claude Code chưa đăng nhập.</b></p><p>Mở PowerShell, gõ <code>claude auth login</code> rồi đăng nhập bằng tài khoản Claude của bạn.</p>';
  h.innerHTML += '<button class="line" data-act="health">Kiểm tra lại</button>';
}

/* ---------- Đoạn được bôi đen ---------- */
const inDoc = () => { const s = getSelection(); return !!s.anchorNode && !s.isCollapsed && $('docv').contains(s.anchorNode); };
const picked = () => { if (inDoc()) return getSelection().toString().trim(); if (S.viewing) { const s = getSelection(); return s.anchorNode && $('view').contains(s.anchorNode) ? s.toString().trim() : ''; } return ed.picked(); };
let popSel = '';
function showPop(x, y) {
  const s = picked(), D = inDoc(); if (s.length < 2 || !note()) return hidePop(); popSel = s;
  $('pop').innerHTML = (D ? '<button data-act="sel" data-v="take"><b>Chép vào ghi chú</b></button>' : S.viewing ? '' : '<div class="fmts">' + [['b', '<b>B</b>', 'In đậm'], ['i', '<em>I</em>', 'In nghiêng'], ['u', '<u>U</u>', 'Gạch chân'], ['s', '<s>S</s>', 'Gạch ngang'], ['m', '<mark>A</mark>', 'Tô sáng']].map(([k, t, l]) => `<button data-f="${k}" title="${l}" aria-label="${l}">${t}</button>`).join('') + '</div>') + [['explain', 'Giải thích'], ['example', 'Ví dụ'], ['quote', 'Hỏi…'], ['card', 'Tạo thẻ'], ...(D ? [] : [['short', 'Viết gọn'], ['fix', 'Sửa lỗi'], ['bi', 'Song ngữ']])].map(([k, t]) => `<button data-act="sel" data-v="${k}">${t}</button>`).join('');
  const p = $('pop'); p.hidden = false; const r = p.getBoundingClientRect(); p.style.left = Math.max(innerWidth < 800 ? 8 : $(D ? 'docv' : 'sheet').getBoundingClientRect().left + 8, Math.min(innerWidth - r.width - 8, x - r.width / 2)) + 'px'; p.style.top = (y - r.height - 14 > 8 ? y - r.height - 14 : y + 22) + 'px';
}
const hidePop = () => { $('pop').hidden = true; };
let mouse = [0, 0];
$('sheet').addEventListener('mouseup', e => { mouse = [e.clientX, e.clientY]; setTimeout(() => showPop(...mouse)); });
$('sheet').addEventListener('keyup', e => { if (e.shiftKey || e.key === 'Shift' || (e.ctrlKey && e.key === 'a')) { const r = $('sheet').getBoundingClientRect(); showPop(r.left + r.width / 2, r.top + 70); } else hidePop(); });
$('sheet').addEventListener('scroll', () => { hidePop(); $('slash').hidden = true; });
$('docv').addEventListener('mouseup', e => { const at = [e.clientX, e.clientY]; setTimeout(() => showPop(...at)); }); $('docv').addEventListener('scroll', hidePop);
$('docv').addEventListener('keyup', e => { if (e.shiftKey || e.key === 'Shift') { const r = $('docv').getBoundingClientRect(); showPop(r.left + r.width / 2, r.top + 70); } });
async function selAct(k) {
  const s = popSel; hidePop();
  if (k === 'take') { getSelection().removeAllRanges(); append(S.cur, s.split(/\n+/).map(l => '> ' + l.trim().replace(/[\\*=~`<]/g, '\\$&')).join('\n') + `\n\nTheo “${doc()?.name}”`); $('sheet').scrollTop = $('sheet').scrollHeight; return toast('Đã chép vào cuối ghi chú.'); }
  if (k === 'quote') { S.quote = s; setTab('chat'); pane('ai'); drawAI(); return $('say').focus(); }
  if (k === 'card') { setTab('cards'); pane('ai'); return gen('cards', { sel: s }); }
  if (k === 'explain' || k === 'example') return doAsk(k, s);
  return talk({ kind: 'edit', how: k, sel: s });
}

/* ---------- Soạn thảo ---------- */
const SLASH = [
  [() => ed.block('h2'), 'Tiêu đề lớn', '# và dấu cách', 'heading 1'], [() => ed.block('h3'), 'Tiêu đề vừa', '## và dấu cách', 'heading 2'], [() => ed.block('h4'), 'Tiêu đề nhỏ', '### và dấu cách', 'heading 3'],
  [() => ed.block('ul'), 'Gạch đầu dòng', '- và dấu cách', 'list bullet'], [() => ed.block('ol'), 'Danh sách số', '1. và dấu cách', 'list number'], [() => ed.block('todo'), 'Việc cần làm', '[] và dấu cách', 'todo checklist'],
  [() => ed.block('q'), 'Trích dẫn', '> và dấu cách', 'quote'], [() => ed.block('pre'), 'Khối code', '``` rồi Enter', 'code'], [() => ed.table('new', 3, 3), 'Bảng', 'Tab để sang ô kế', 'table'], [() => ed.hr(), 'Đường kẻ', '--- rồi Enter', 'divider hr'], [() => act.attach(), 'Ảnh hoặc file', 'Ảnh, PDF, Word, PowerPoint', 'image file']
];
const soon = () => stat('Đang lưu…');
ed = editor($('body'), { slash: SLASH, state: drawTools, change: Object.assign((id, body) => { const n = S.notes.get(id); if (n) change(n, { body }); }, { soon }) });
const EM = [0, .75, .87, 1, 1.2, 1.5, 2, 2.6];
function drawTools(at, hist) {
  const px = S.settings.size || 17, v = $('fz'); if (v.dataset.px !== String(px)) { v.dataset.px = px; v.innerHTML = EM.slice(1).map((m, i) => `<option value="${i + 1}">${Math.round(px * m)}</option>`).join(''); }
  v.value = at.f.z || '3'; $('kind').value = ['h2', 'h3', 'h4', 'h5', 'q', 'pre'].includes(at.t) ? at.t : 'p';
  for (const b of $('fmt').querySelectorAll('[data-f]')) { const k = b.dataset.f; if (k === 'undo' || k === 'redo') b.disabled = !hist[k]; else if (k.length === 1) b.setAttribute('aria-pressed', !!at.f[k]); else if (['ul', 'ol', 'todo'].includes(k)) b.setAttribute('aria-pressed', at.t === k); }
  $('ink').style.setProperty('--k', at.f.k ? `var(--k${INKS.indexOf(at.f.k)},${at.f.k})` : 'currentColor');
}
function format(f) {
  if (S.viewing || !note()) return; const now = ed.now();
  if (f === 'undo' || f === 'redo') return ed[f](); if (f === 'm') return ed.style('m', now.f.m || 'y'); if (f.length === 1) return ed.style(f); if (f === 'in' || f === 'out') return ed.indent(f === 'in' ? 1 : -1); if (f === 'clear') return ed.clear(); return ed.block(f);
}
$('kind').addEventListener('change', e => { const v = e.target.value; if (v !== ed.now().t) ed.block(v === 'p' && ed.now().t !== 'p' ? 'p' : v); });
$('fz').addEventListener('change', e => ed.style('z', e.target.value === '3' ? null : e.target.value));
$('subject').addEventListener('change', e => { const v = e.target.value; if (v === '\u0001') { e.target.value = note().subject; const id = S.cur; dlgSec(null, s => move('note', id, s)); } else tried(() => move('note', S.cur, v)); });
$('dlg').addEventListener('change', e => { const id = e.target.dataset.pick; if (id) { pick(id, e.target.checked); dlgSrc(); $('dlg').querySelector(`[data-pick="${id}"]`)?.focus(); drawAI(); } });
for (const [i, k] of [['ntags', 'tags'], ['title', 'title']]) $(i).addEventListener('input', () => { const n = note(); if (n) { change(n, { [k]: $(i).value }); drawSide(); } });
$('title').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); ed.focus(); } });
$('view').addEventListener('change', e => { const i = e.target.dataset.line; if (i === undefined) return; const L = note().body.split('\n'); L[i] = L[i].replace(/\[[ xX]\]/, e.target.checked ? '[x]' : '[ ]'); change(note(), { body: L.join('\n') }); drawBody(); });

/* ---------- Ghi bằng giọng nói ---------- */
let rec = null;
function mic() {
  if (rec) return rec.stop(); const R = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!R) return toast('Trình duyệt này chưa hỗ trợ ghi giọng nói. Mở SelfNote bằng Edge hoặc Chrome.');
  if (S.viewing) { S.viewing = S.cover = false; drawPage(); }
  const id = S.cur; rec = new R(); rec.lang = 'vi-VN'; rec.continuous = true; rec.interimResults = true; $('mic').classList.add('on'); stat('Đang nghe…');
  rec.onresult = e => { let hint = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript.trim(); if (!e.results[i].isFinal) { hint += t; continue; } if (S.cur !== id) { append(id, t); continue; } ed.text(t); } if (hint) stat('… ' + hint.slice(-40)); };
  rec.onerror = e => { if (e.error !== 'aborted' && e.error !== 'no-speech') toast(e.error === 'not-allowed' ? 'SelfNote chưa được dùng micro. Bấm biểu tượng ổ khóa ở thanh địa chỉ để cho phép.' : e.error === 'network' ? 'Ghi giọng nói cần có mạng.' : 'Chưa nghe được. Thử lại nhé.'); };
  rec.onend = () => { rec = null; $('mic').classList.remove('on'); stat(''); }; rec.start();
}

/* ---------- Đưa file vào ---------- */
const stem = f => f.name.replace(/\.[^.]+$/, '');
/** File .md xuất từ SelfNote: tách lại thành từng ghi chú */
function split(t) { const parts = t.replace(/\r/g, '').split(/\n---\n\n(?=# )/), out = parts.map(p => { const m = p.match(/^# (.*)\n+(?:Môn: (.*)\n+)?(?:Nhãn: (.*)\n+)?([\s\S]*)$/); return m && { title: m[1], subject: m[2] || '', tags: m[3] || '', body: m[4] }; }); return out.every(Boolean) && (out.length > 1 || out[0].subject) ? out : null; }
async function addFiles(files, here) {
  for (const f of files) await tried(async () => {
    if (f.size > 40e6) throw new Error(`“${f.name}” lớn hơn 40 MB.`);
    if (/\.(md|txt|markdown)$/i.test(f.name)) {
      const t = await f.text(), many = !here && split(t); if (many) { for (const n of many) await create(n); return toast(`Đã nhập ${many.length} ghi chú.`); }
      return here && S.cur ? append(S.cur, t) : void await create({ title: stem(f), body: t });
    }
    const r = await api('POST', 'file', f, { headers: { 'x-name': encodeURIComponent(f.name || 'anh.png') } });
    if (r.text) return here && S.cur ? append(S.cur, r.text) : void await create({ title: stem(f), body: r.text });
    const n = here && note() || await create({ title: stem(f) }), label = stem(f).replace(/[\[\]()]/g, ' ') || 'ảnh';
    const mark = r.image ? `![${label}](${r.url})` : `[Mở file gốc: ${label}](${r.url})`;
    if (here && S.cur === n.id && !S.viewing) ed.md(mark); else append(n.id, mark);
    if (r.image && here) toast('Đã chèn ảnh.', 'Chép chữ trong ảnh', () => read(n.id, r.file)); else read(n.id, r.file);
  });
}
async function read(id, file) {
  if (S.jobs[id]) return toast('Claude đang bận ở ghi chú này. Đợi xong rồi thử lại.');
  const p = ask({ kind: 'read', note: id, file }, { onText: () => S.cur === id && drawJob() }); S.jobs[id].label = 'Claude đang đọc file, có thể mất vài phút…'; drawJob(); drawAI();
  try { append(id, (await p).text); toast('Claude đã chép xong nội dung vào ghi chú.'); } catch (e) { toast(e.message, 'Thử lại', () => read(id, file)); }
  if (S.cur === id) { drawJob(); drawAI(); }
}
async function tidy(id) {
  const raw = S.notes.get(id).body; await flush();
  const p = ask({ kind: 'edit', how: 'tidy', quiet: true, note: id, sel: raw }, { onText: () => S.cur === id && drawJob() }); S.jobs[id].label = 'Claude đang sắp xếp lại ghi chú…'; drawJob(); drawAI();
  try { const { text } = await p, n = S.notes.get(id); if (!n) return; if (n.body !== raw) { append(id, text); toast('Ghi chú đã đổi trong lúc chờ, nên bản sắp xếp được thêm ở cuối.'); } else { change(n, { body: text + '\n' }); if (S.cur === id) drawBody(); toast('Đã sắp xếp lại.', 'Lấy lại bản gốc', () => { change(n, { body: raw }); if (S.cur === id) drawBody(); }); } } catch (e) { toast(e.message + ' Bản gốc vẫn còn nguyên.'); }
  if (S.cur === id) { drawJob(); drawAI(); }
}
$('file').onchange = e => { const f = [...e.target.files], k = e.target.dataset.here; e.target.value = ''; k === 'doc' ? addDocs(f, here()).finally(() => S.into = null) : addFiles(f, k === '1'); };
$('body').addEventListener('paste', e => { const f = [...e.clipboardData.files]; if (f.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); addFiles(f, true); } });
let depth = 0; const hasFile = e => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', e => { if (hasFile(e)) { depth++; $('drop').hidden = false; } }); addEventListener('dragleave', e => { if (hasFile(e) && --depth <= 0) { depth = 0; $('drop').hidden = true; } });
addEventListener('dragover', e => hasFile(e) && e.preventDefault()); addEventListener('drop', e => { if (!hasFile(e)) return; e.preventDefault(); depth = 0; $('drop').hidden = true; const f = [...e.dataTransfer.files]; $('dlg').close(); if (!f.length) return;
  if (note() && e.target.closest?.('#sheet') && f.every(x => /^image\//.test(x.type))) return addFiles(f, true);   // thả ảnh vào trang thì chèn vào trang
  const s = e.target.closest?.('section[data-s]'); tried(async () => { if (f.length === 1 && /\.md$/i.test(f[0].name) && split(await f[0].text())) return addFiles(f, false); await addDocs(f, s ? s.dataset.s : here()); }); });

/* ---------- Hộp thoại ---------- */
const TPL = {
  cornell: ['Bài giảng', 'Kiểu Cornell: câu hỏi, ý chính, tóm tắt', '## Câu hỏi cần trả lời được\n- \n\n## Ý chính\n- \n\n## Ví dụ của thầy cô\n- \n\n## Tóm tắt bằng lời của mình\n'],
  ct: ['Công thức', 'Ký hiệu, khi nào dùng, bài mẫu', '## Công thức\n\n## Ký hiệu\n| Ký hiệu | Nghĩa | Đơn vị |\n|---|---|---|\n| | | |\n\n## Khi nào dùng\n- \n\n## Bài mẫu từng bước\n1. \n\n## Chỗ hay sai\n- '],
  code: ['Lỗi code', 'Triệu chứng, nguyên nhân, cách sửa', '## Lỗi gặp phải\n```\n\n```\n\n## Đã thử\n- \n\n## Nguyên nhân\n\n## Cách sửa\n```\n\n```\n\n## Rút ra\n- '],
  tu: ['Từ vựng', 'Từ, nghĩa, câu ví dụ', '| Từ | Loại | Nghĩa | Câu ví dụ |\n|---|---|---|---|\n| | | | |\n| | | | |\n| | | | |\n'],
  doc: ['Đọc tài liệu', 'Luận điểm, dẫn chứng, ý của mình', '## Nguồn\n\n## Luận điểm chính\n- \n\n## Dẫn chứng đáng nhớ\n> \n\n## Mình nghĩ gì\n- \n\n## Chưa hiểu\n- [ ] '],
  viec: ['Ôn thi', 'Danh sách việc cần ôn', '## Phải thuộc\n- [ ] \n\n## Phải làm được\n- [ ] \n\n## Còn yếu\n- [ ] ']
};
function dlg(html) { const d = $('dlg'); d.innerHTML = html; if (!d.open) d.showModal(); }
const X = '<button type="button" data-act="close">Đóng</button>';
/** Tạo mục mới hoặc sửa mục. then: việc làm tiếp sau khi tạo xong */
let secThen = null;
function dlgSec(name, then) {
  secThen = then; const s = S.sections.find(x => x.name === name), c = s?.color || COLORS.slice(1)[S.sections.length % 4][0];
  dlg(`<h2>${s ? 'Sửa mục' : 'Mục mới'}</h2><form id="secform" data-from="${esc(s?.name || '')}"><label class="f">Tên mục <input name="name" maxlength="120" required value="${esc(s?.name || '')}" placeholder="Ví dụ: Giải tích 1" autofocus></label><fieldset class="tints"><legend>Màu</legend>${COLORS.slice(1).map(([k, t, v]) => `<label title="${t}"><input type="radio" name="color" value="${k}" aria-label="${t}" ${k === c ? 'checked' : ''} style="--v:${v}"></label>`).join('')}</fieldset><p class="err" hidden></p><div class="end">${X}<button class="main">${s ? 'Lưu' : 'Tạo mục'}</button></div></form>`);
}
const intoBox = () => `<label class="f">Cho vào mục <select id="into">${secOptions(here())}</select></label>`;
function dlgNew() {
  dlg(`<h2>Ghi chú mới</h2>${intoBox()}<h3>Tự viết</h3><div class="ways"><button data-act="tpl" data-v=""><b>Trang trắng</b><small>Viết tự do</small></button>${Object.entries(TPL).map(([k, t]) => `<button data-act="tpl" data-v="${k}"><b>${t[0]}</b><small>${t[1]}</small></button>`).join('')}</div>
  <h3>Lấy từ nơi khác</h3><div class="ways"><button data-act="new-paste"><b>Dán chữ</b><small>Chép từ web, chat, slide</small></button><button data-act="new-link"><b>Từ link</b><small>Lấy chữ của một trang web</small></button><button data-act="new-file"><b>Từ file</b><small>Chép chữ trong file thành ghi chú</small></button><button data-act="new-file"><b>Từ ảnh</b><small>Claude chép chữ trong ảnh chụp bảng, vở</small></button><button data-act="new-mic"><b>Nói</b><small>Đọc, máy tự ghi</small></button></div><div class="end">${X}</div>`);
}
const tidyBox = '<label><input type="checkbox" name="tidy" checked> Nhờ Claude sắp xếp lại cho gọn</label>';
function dlgSettings() {
  const s = { size: 17, wide: 'het', ...S.settings }, sel = (k, o) => `<select data-set="${k}">${o.map(([v, t]) => `<option value="${v}" ${String(s[k] ?? '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  dlg(`<h2>Cài đặt</h2><label class="f">Màu nền ${sel('theme', [['', 'Theo máy'], ['light', 'Sáng'], ['dark', 'Tối']])}</label><label class="f">Cỡ chữ ghi chú ${sel('size', SIZES)}</label><label class="f">Bề rộng trang viết ${sel('wide', WIDES)}</label><label class="f">Giấy mặc định ${sel('paper', PAPERS)}</label>
  <label class="f">Model Claude ${sel('model', [['', 'Theo Claude Code trên máy'], ['haiku', 'Haiku: nhanh, ít tốn hạn mức'], ['sonnet', 'Sonnet: cân bằng'], ['opus', 'Opus: kỹ hơn, tốn hạn mức hơn']])}<small>Mỗi lần hỏi tính vào hạn mức gói Claude của bạn.</small></label>
  <h3>Dữ liệu</h3><p>Ghi chú nằm trên máy bạn, ở:<br><code>${esc(S.data)}</code><br><small>App tự chép dự phòng mỗi ngày, giữ 7 bản trong thư mục backup. Khi hỏi Claude, nội dung ghi chú liên quan được gửi tới Anthropic để trả lời.</small></p>
  <h3>Phím tắt</h3><p><small>Viết: Ctrl+B đậm · Ctrl+I nghiêng · Ctrl+U gạch chân · Ctrl+Shift+X gạch ngang · Ctrl+Shift+H tô sáng · Ctrl+Shift+. và Ctrl+Shift+, đổi cỡ chữ · Ctrl+Alt+1, 2, 3 tiêu đề · Ctrl+Shift+7, 8, 9 danh sách · gõ / đầu dòng để chèn<br>Học: Ctrl+E che ý chính · Space lật thẻ · 1, 2, 3 tự chấm<br>Chung: Alt+N ghi chú mới · Ctrl+K tìm · Ctrl+J nhắn Claude · Ctrl+\\ ẩn khung Claude · Ctrl+Z hoàn tác</small></p><div class="end"><button class="main" data-act="close">Xong</button></div>`);
}
const SIZES = [['15', 'Nhỏ'], ['17', 'Vừa'], ['19', 'Lớn'], ['22', 'Rất lớn']], PAPERS = [['tron', 'Trơn'], ['ke', 'Kẻ ngang'], ['oly', 'Ô ly'], ['cham', 'Chấm']], WIDES = [['het', 'Hết khung'], ['vua', 'Vừa'], ['gon', 'Gọn']], COLORS = [['', 'Theo mục', '#7d8b93'], ['xanh', 'Xanh', '#1458a6'], ['la', 'Lá', '#0b7a53'], ['do', 'Đỏ', '#c8102e'], ['cam', 'Cam', '#d96500'], ['den', 'Đen', '#1a1a1a']];
function dlgCmd(c = {}) {
  dlg(`<h2>${c.id ? 'Sửa nút' : 'Nút riêng của bạn'}</h2><p>Lưu lời dặn hay dùng thành một nút. Có chọn đoạn nào thì Claude áp dụng cho đoạn đó, không thì cho cả ghi chú.</p><form id="cmdform" data-id="${c.id || ''}"><label class="f">Tên nút <input name="name" maxlength="40" required value="${esc(c.name || '')}" placeholder="Ví dụ: Đề thi thử"></label><label class="f">Lời dặn <textarea name="prompt" required placeholder="Ví dụ: Soạn 3 câu tự luận giống đề cuối kì, kèm thang điểm. Chưa đưa đáp án.">${esc(c.prompt || '')}</textarea></label><div class="end">${X}<button class="main">Lưu</button></div></form>${S.commands.length ? `<h3>Các nút đang có</h3>${S.commands.map(x => `<div class="item"><span>${esc(x.name)}</span><button data-act="cmd-edit" data-id="${x.id}">Sửa</button><button data-act="cmd-x" data-id="${x.id}">Xóa</button></div>`).join('')}` : ''}`);
}
function dlgTrash() { const t = [...S.notes.values()].filter(n => n.deleted).sort((a, b) => b.deleted - a.deleted), D = [...S.docs.values()].filter(d => d.deleted).sort((a, b) => b.deleted - a.deleted); dlg(`<h2>Thùng rác</h2><p>Ghi chú và tài liệu ở đây tự xóa hẳn sau 30 ngày.</p>${D.map(d => `<div class="item"><span>${esc(d.name)}<small>Tài liệu ${EXT[d.ext]}</small></span><button class="line" data-act="doc-restore" data-id="${d.id}">Lấy lại</button><button data-act="purge" data-doc="1" data-id="${d.id}">Xóa hẳn</button></div>`).join('')}${t.map(n => `<div class="item"><span>${esc(name(n))}<small>${esc(n.subject)}</small></span><button class="line" data-act="restore" data-id="${n.id}">Lấy lại</button><button data-act="purge" data-id="${n.id}">Xóa hẳn</button></div>`).join('') || (D.length ? '' : '<p class="wait">Trống.</p>')}<div class="end">${X}</div>`); }
function menu(btn, html, left) { const m = $('menu'); m.innerHTML = html; m.hidden = false; const r = btn.getBoundingClientRect(); m.style.left = Math.max(8, Math.min(innerWidth - 278, left ? r.left : r.right - 270)) + 'px'; m.style.top = Math.max(8, Math.min(r.bottom + 6, innerHeight - m.offsetHeight - 8)) + 'px'; }
const lookMenu = b => { const n = note(); menu(b, `<p>Giấy</p><div class="row">${PAPERS.map(([k, t]) => `<button data-act="paper" data-v="${k}" aria-pressed="${(n.paper || S.settings.paper || 'tron') === k}">${t}</button>`).join('')}</div><p>Màu tiêu đề và gáy vở</p><div class="row">${COLORS.map(([k, t, c]) => `<button class="sw" data-act="color" data-v="${k}" title="${t}" aria-label="${t}" aria-pressed="${n.color === k}" style="background:${c}!important"></button>`).join('')}</div><p>Bề rộng trang viết</p><div class="row">${WIDES.map(([v, t]) => `<button data-act="width" data-v="${v}" aria-pressed="${(S.settings.wide || 'het') === v}">${t}</button>`).join('')}</div><p>Cỡ chữ cả sổ</p><div class="row">${SIZES.map(([v, t]) => `<button data-act="size" data-v="${v}" aria-pressed="${String(S.settings.size || 17) === v}">${t}</button>`).join('')}</div>`); };

/* ---------- Xuất file ---------- */
const asMd = n => `# ${name(n)}\n\n${n.subject.trim() ? `Môn: ${n.subject.trim()}\n\n` : ''}${n.tags.trim() ? `Nhãn: ${n.tags.trim()}\n\n` : ''}${n.body}\n`;
function download(file, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' })); a.download = file.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) + '.md'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

/* ---------- Bấm nút ---------- */
function setTab(t) { const was = S.tab; S.tab = t; S.testErr = ''; drawAI(t === 'chat'); if (was !== t && [was, t].includes('docs')) { if (t !== 'docs') S.from = null; drawSide(); } }
function solo(on) { document.body.classList.toggle('solo', on); try { localStorage.solo = on ? 1 : ''; } catch {} }
function pane(v) { if (v === 'ai') solo(false); $('main').dataset.pane = v; for (const b of $('panes').querySelectorAll('[data-v]')) b.setAttribute('aria-pressed', b.dataset.v === v); }
async function setting(k, v) { S.settings = await api('PUT', 'settings', { [k]: v }); drawPage(); }
const msgOf = d => S.msgs.find(m => m.id === +d.id);
const act = {
  fold: (d, b) => { const s = b.closest('section').dataset.s; folded.has(s) ? folded.delete(s) : folded.add(s); keepFold(); drawSide(); },
  'sec-new': () => dlgSec(), 'sec-add': (d, b) => { S.into = b.closest('section').dataset.s; menu(b, '<button data-act="new">Ghi chú mới</button><button data-act="doc-add">Thêm tài liệu</button>', true); },
  'sec-more': (d, b) => { const s = b.closest('section').dataset.s, i = S.sections.findIndex(x => x.name === s); menu(b, `<button data-act="sec-edit" data-s="${esc(s)}">Đổi tên, đổi màu</button>${i ? `<button data-act="sec-move" data-s="${esc(s)}" data-v="-1">Đưa lên</button>` : ''}${i < S.sections.length - 1 ? `<button data-act="sec-move" data-s="${esc(s)}" data-v="1">Đưa xuống</button>` : ''}<button data-act="sec-x" data-s="${esc(s)}">Bỏ mục này</button>`, true); },
  'sec-edit': d => dlgSec(d.s), 'sec-move': async d => { Object.assign(S, await api('PUT', 'sections', { from: d.s, move: +d.v })); drawSide(); },
  'sec-x': d => { const k = alive().filter(n => n.subject === d.s).length + docsOf(d.s).length; k ? dlg(`<h2>Bỏ mục “${esc(d.s)}”?</h2><p>${k} ghi chú và tài liệu bên trong không bị xóa, chỉ chuyển về “${NONE}”.</p><div class="end">${X}<button class="main" data-act="sec-drop" data-s="${esc(d.s)}">Bỏ mục</button></div>`) : act['sec-drop'](d); },
  'sec-drop': async d => { await flush(); Object.assign(S, await api('DELETE', 'sections', { name: d.s })); for (const x of [...S.notes.values(), ...S.docs.values()]) if (x.subject === d.s) x.subject = ''; $('dlg').close(); drawSide(); drawPage(); drawAI(); },
  start: d => { const n = note(); change(n, { body: TPL[d.v][2] }); drawBody(); (n.title ? ed : $('title')).focus(); },
  'doc-add': () => { $('dlg').close(); $('file').dataset.here = 'doc'; $('file').click(); }, doc: d => openDoc(d.id), 'doc-back': () => { S.doc = null; S.wide = false; try { localStorage.doc = ''; } catch {} drawDocs(); drawSide(); },
  'doc-brief': () => { const d = doc(); return d.text.trim() ? make('brief', d.id) : visual(d) ? noText(d) : toast('File này không có chữ để tóm tắt.'); },
  'doc-raw': () => { S.asText = !S.asText; drawDocs(); }, 'doc-wide': () => { S.wide = !S.wide; drawDocs(); }, 'doc-stop': () => S.jobs[S.doc]?.ctl.abort(), 'doc-read': d => { $('dlg').close(); if (d.id && d.id !== S.doc) openDoc(d.id); setTab('docs'); return readDoc(S.doc); },
  src: dlgSrc, 'src-all': d => { for (const x of docsOf(d.s)) if (x.text.trim()) pick(x.id, !!d.v); dlgSrc(); drawAI(); },
  cite: d => { $('tip').hidden = true; goCite(d.d, +d.p, d.s); }, 'cite-back': () => { const f = S.from; S.from = null; S.at = null; S.wide = f.wide; setTab(f.tab); (f.tab === 'chat' ? $('log') : $('outv')).scrollTop = f.top; },
  make: d => make(d.v), 'out-open': d => { S.out = +d.id; S.wide = theOut().kind === 'map' && innerWidth >= 800; drawOuts(); }, 'out-back': () => { S.out = null; S.wide = false; drawOuts(); }, 'out-wide': () => { S.wide = !S.wide; drawOuts(); fit(); },
  'out-add': (d, b) => { append(S.cur, `## ${outName(theOut())}\n\n${outMd(theOut())}`); b.textContent = 'Đã đưa vào'; b.disabled = true; toast('Đã thêm vào cuối ghi chú.'); },
  'out-more': (d, b) => { const o = theOut(); menu(b, `<button data-act="out-new">Tạo thành ghi chú mới</button><button data-act="out-get">Tải về (.md)</button><button data-act="make" data-v="${o.kind}">Soạn bản khác</button><button data-act="out-x" data-id="${o.id}">Xóa bản này</button>`); },
  'out-new': () => { const o = theOut(); S.wide = false; return create({ title: outName(o), body: outMd(o) }); }, 'out-get': () => { const o = theOut(); download(outName(o), `# ${outName(o)}\n\n${outMd(o)}\n`); },
  'out-x': async d => { await api('DELETE', 'outs/' + d.id); S.outs = S.outs.filter(o => o.id !== +d.id); if (S.out === +d.id) { S.out = null; S.wide = false; } drawOuts(); toast('Đã xóa.'); },
  'node-fold': d => { const s = S.shut[S.out]; s.has(d.k) ? s.delete(d.k) : s.add(d.k); drawMap(); }, 'node': (d, b) => { S.nodeText = b.textContent; menu(b, '<button data-act="node-ask">Hỏi Claude về ý này</button><button data-act="node-add">Chép vào ghi chú</button>', true); },
  'node-ask': () => { const o = theOut(); S.wide = false; return talk({ kind: 'chat', text: `Giải thích ý “${S.nodeText}” trong chủ đề “${o.data.t}”.` }); }, 'node-add': () => { append(S.cur, '- ' + S.nodeText); toast('Đã chép vào cuối ghi chú.'); },
  zoom: d => { S.zoom = Math.min(2, Math.max(.3, S.zoom * +d.v)); zoomed(); }, fit: () => fit(true),
  'doc-note': async () => { const d = doc(); if (!d.text.trim()) return visual(d) ? noText(d) : toast('File này không có chữ để tạo ghi chú.'); S.wide = false; await create({ title: d.name, subject: d.subject, body: d.text.slice(0, 2e6) }); pane(innerWidth < 800 ? 'note' : 'ai'); toast('Đã tạo ghi chú từ tài liệu.'); },
  'doc-more': (d, b) => { const x = doc(); menu(b, `<button data-act="doc-edit">Đổi tên, chuyển mục</button>${visual(x) ? `<button data-act="doc-read">${x.text ? 'Nhờ Claude chép chữ lại' : 'Nhờ Claude chép chữ'}</button>` : ''}<button data-act="doc-get">Tải file gốc (${kb(x.size)})</button><button data-act="doc-del">Bỏ vào thùng rác</button>`); },
  'doc-edit': () => { const x = doc(); dlg(`<h2>Tài liệu</h2><form id="docform"><label class="f">Tên <input name="name" maxlength="200" required value="${esc(x.name)}"></label><label class="f">Mục <select name="subject">${secOptions(x.subject).replace(/<option value="\u0001">.*$/, '')}</select></label><div class="end">${X}<button class="main">Lưu</button></div></form>`); },
  'doc-get': () => { const a = document.createElement('a'); a.href = `/files/${S.doc}/tep${doc().ext}?tai`; a.download = ''; a.click(); },
  'doc-del': async () => { const x = doc(); S.jobs[x.id]?.ctl.abort(); putDoc(await api('PUT', 'docs/' + x.id, { deleted: true })); act['doc-back'](); drawStart(); toast(`Đã bỏ “${x.name}” vào thùng rác.`, 'Hoàn tác', () => tried(() => act['doc-restore']({ id: x.id }))); },
  'doc-restore': async d => { putDoc(await api('PUT', 'docs/' + d.id, { deleted: false })); $('dlg').close(); drawStart(); openDoc(d.id); }, width: d => setting('wide', d.v),
  new: dlgNew, close: () => $('dlg').close(), side: () => document.body.classList.toggle('open'), open: d => open(d.id), tag: d => { S.tag = S.tag === d.v ? '' : d.v; drawSide(); }, trash: dlgTrash, settings: dlgSettings, pane: d => pane(d.v), tab: d => setTab(d.v),
  'export-all': () => { const a = alive(); a.length ? download('SelfNote', a.sort((x, y) => x.subject.localeCompare(y.subject, 'vi') || x.created - y.created).map(asMd).join('\n---\n\n')) : toast('Sổ đang trống.'); },
  study: d => study(d.id), practice: d => study(d.id, true), 'study-flip': flip, 'study-rate': d => rate(+d.v), 'study-end': endStudy, 'study-open': async d => { endStudy(); await open(d.id); }, 'study-miss': () => { const m = missOf(S.study.id)[0]; endStudy(); return redo(m); },
  solo: () => solo(!document.body.classList.contains('solo')),
  cover: () => { S.cover = S.viewing = !S.viewing; hidePop(); drawPage(); if (S.cover && !$('view').querySelector('.veil')) { S.cover = S.viewing = false; drawPage(); toast('Tô sáng hoặc in đậm vài ý chính trước, rồi bấm lại để che và tự nhớ lại.'); } },
  toc: (d, b) => { const H = heads(); menu(b, H.length ? H.map((h, i) => `<button data-act="goto" data-i="${i}" class="l${h.tagName[1]}">${esc(h.textContent)}</button>`).join('') : '<p>Trang này chưa có tiêu đề. Chọn kiểu “Tiêu đề” trên thanh công cụ để thêm.</p>'); }, goto: d => heads()[d.i]?.scrollIntoView({ block: 'start' }),
  pin: () => { const n = note(); change(n, { pinned: n.pinned ? 0 : 1 }); drawPage(); drawSide(); }, look: () => lookMenu($('more')), mic,
  ink: (d, b) => menu(b, `<p>Màu chữ</p><div class="row">${INKS.map((c, i) => `<button class="sw" data-act="ink-set" data-v="${c}" title="${['Đỏ', 'Cam', 'Lá', 'Xanh', 'Tím', 'Xám'][i]}" aria-label="Chữ ${['đỏ', 'cam', 'lá', 'xanh', 'tím', 'xám'][i]}" aria-pressed="${ed.now().f.k === c}" style="background:var(--k${i})!important"></button>`).join('')}</div><button data-act="ink-set" data-v="">Màu mặc định</button><p>Tô sáng</p><div class="row">${[['y', 'Vàng'], ['g', 'Lá'], ['p', 'Hồng'], ['b', 'Xanh']].map(([k, t]) => `<button class="sw" data-act="mark-set" data-v="${k}" title="${t}" aria-label="Tô ${t.toLowerCase()}" aria-pressed="${ed.now().f.m === k}" style="background:var(--m${k})!important"></button>`).join('')}</div><button data-act="mark-set" data-v="">Bỏ tô sáng</button><button data-f="clear">Xóa mọi định dạng chữ</button>`), 'ink-set': d => ed.style('k', d.v || null), 'mark-set': d => ed.style('m', d.v || null),
  align: (d, b) => menu(b, [['', 'Trái'], ['center', 'Giữa'], ['right', 'Phải'], ['justify', 'Đều hai bên']].map(([k, t]) => `<button data-act="align-set" data-v="${k}" aria-pressed="${ed.now().al === k}">${t}</button>`).join('') + '<button data-f="in">Thụt vào (Tab)</button><button data-f="out">Lùi ra (Shift+Tab)</button>'), 'align-set': d => ed.align(d.v),
  insert: (d, b) => { const at = ed.now(); menu(b, at.cell ? '<p>Bảng này</p>' + [['row', 'Thêm hàng dưới'], ['col', 'Thêm cột phải'], ['row-x', 'Xóa hàng này'], ['col-x', 'Xóa cột này'], ['del', 'Xóa cả bảng']].map(([k, t]) => `<button data-act="table" data-v="${k}">${t}</button>`).join('') + '<button data-act="link">Liên kết</button>' : '<button data-act="attach">Ảnh hoặc file</button><button data-act="table" data-v="new" data-r="3" data-c="3">Bảng 3 × 3</button><button data-act="table" data-v="new" data-r="5" data-c="2">Bảng 2 cột từ vựng</button><button data-act="link">Liên kết</button><button data-act="hr">Đường kẻ ngang</button><p>Mẹo: gõ / ở đầu dòng để chèn nhanh</p>'); },
  table: d => ed.table(d.v, +d.r, +d.c), hr: () => ed.hr(), link: () => { ed.hold(); const a = ed.now().f.a; dlg(`<h2>Liên kết</h2><form id="hrefform"><label class="f">Địa chỉ <input name="url" type="url" required placeholder="https://" value="${esc(a || '')}"><small>Chọn chữ trước thì chữ đó thành liên kết. Ctrl + bấm vào liên kết để mở.</small></label><div class="end">${a ? '<button type="button" data-act="unlink">Bỏ liên kết</button>' : ''}${X}<button class="main">Gắn</button></div></form>`); }, unlink: () => { $('dlg').close(); ed.unlink(); }, attach: () => { $('file').dataset.here = '1'; $('file').click(); },
  more: (d, b) => menu(b, '<button data-act="look">Kiểu giấy, màu, cỡ chữ</button><button data-act="tidy">Nhờ Claude sắp xếp lại</button><button data-act="export">Tải ghi chú này (.md)</button><button data-act="dup">Nhân đôi</button><button data-act="forget">Xóa cuộc trò chuyện</button><button data-act="del">Bỏ vào thùng rác</button>'),
  tidy: () => note().body.trim() ? S.jobs[S.cur] ? toast('Đợi Claude làm xong việc đang làm nhé.') : tidy(S.cur) : toast('Ghi chú đang trống.'), export: () => download(name(note()), asMd(note())), dup: () => { const { subject, tags, body, paper, color } = note(); return create({ subject, tags, body, paper, color, title: name(note()) + ' (bản sao)' }); },
  forget: async () => { if (S.jobs[S.cur]) return toast('Đợi Claude trả lời xong nhé.'); const id = S.cur; await api('DELETE', 'chat/' + id); if (S.cur === id) { S.msgs = []; S.pend = null; S.err = null; drawAI(); } },
  del: async () => { const n = note(); await flush(); S.jobs[n.id]?.ctl.abort(); S.notes.set(n.id, await api('PUT', 'notes/' + n.id, { deleted: true })); await refresh(); await open(latest()); toast(`Đã bỏ “${name(n)}” vào thùng rác.`, 'Hoàn tác', () => act.restore({ id: n.id })); },
  restore: async d => { S.notes.set(d.id, await api('PUT', 'notes/' + d.id, { deleted: false })); await refresh(); $('dlg').close(); await open(d.id); },
  purge: async (d, b) => { if (b.dataset.sure) { await api('DELETE', (d.doc ? 'docs/' : 'notes/') + d.id); (d.doc ? S.docs : S.notes).delete(d.id); dlgTrash(); } else { b.dataset.sure = 1; b.textContent = 'Bấm lần nữa để xóa hẳn'; b.style.color = 'var(--red)'; } },
  paper: d => { change(note(), { paper: d.v }); drawPage(); $('menu').hidden = false; }, color: d => { change(note(), { color: d.v }); drawPage(); drawSide(); }, size: d => setting('size', +d.v),
  ask: d => doAsk(d.v), cmd: d => talk({ kind: 'cmd', cmd: +d.id, sel: picked() }), 'cmd-edit': d => dlgCmd(S.commands.find(c => c.id === +d.id)), 'cmd-x': async d => { S.commands = await api('DELETE', 'commands/' + d.id); dlgCmd(); drawAI(); },
  skip: async () => { const r = await api('POST', 'pend/' + S.cur, {}); S.pend = r.pend; drawAI(); }, unquote: () => { S.quote = ''; drawAI(); }, sel: d => selAct(d.v),
  retry: () => talk(S.err.q), stop: () => S.jobs[S.cur]?.ctl.abort(), 'job-stop': () => S.jobs[S.cur]?.ctl.abort(),
  add: (d, b) => { const m = msgOf(d); append(S.cur, plainOf(m.content, m.cites)); b.textContent = 'Đã thêm'; b.disabled = true; }, copy: async (d, b) => { const m = msgOf(d); await navigator.clipboard.writeText(plainOf(m.content, m.cites)); b.textContent = 'Đã chép'; },
  replace: (d, b) => { const m = msgOf(d), n = note(), i = n.body.indexOf(m.replace); if (i < 0) { append(n.id, m.content); toast('Đoạn gốc đã đổi nên bản mới được thêm ở cuối.'); } else { change(n, { body: n.body.slice(0, i) + m.content + n.body.slice(i + m.replace.length) }); drawBody(); } b.textContent = 'Đã thay'; b.disabled = true; },
  mcq: () => gen('mcq', { n: +$('mcq-n').value }), mkcards: () => gen('cards', {}),
  pick: async d => { const m = S.mcq[S.cur], q = m.items[d.i]; m.pick[d.i] = +d.k; const top = $('test').scrollTop; if (!q.a[d.k].ok) Object.assign(S, await api('POST', 'mistakes', { note: S.cur, q: q.q })); drawSide(); drawTest(); $('test').scrollTop = top; },
  redo: d => redo(S.mistakes.find(m => m.id === +d.id)), 'redo-any': () => redo(missOf().find(m => m.note_id !== S.cur)), 'miss-x': async d => { Object.assign(S, await api('DELETE', 'mistakes/' + d.id)); drawSide(); drawTest(); },
  'card-x': async d => { Object.assign(S, await api('DELETE', 'cards/' + d.id)); drawSide(); drawCards(); },
  health: async () => { S.claude = await api('GET', 'claude'); drawHealth(); if (S.claude.state === 'ok') toast('Claude đã sẵn sàng.'); },
  tpl: async d => { const t = TPL[d.v]; $('dlg').close(); await create({ body: t ? t[2] : '' }); pane('note'); $('title').focus(); },
  'new-paste': () => dlg(`<h2>Dán chữ</h2><form id="pasteform"><label class="f">Tên ghi chú <input name="title" placeholder="Để trống cũng được"></label><label class="f">Nội dung <textarea name="text" required style="min-height:220px" placeholder="Ctrl+V vào đây"></textarea></label>${tidyBox}<div class="end">${X}<button class="main">Tạo ghi chú</button></div></form>`),
  'new-link': () => dlg(`<h2>Lấy chữ từ link</h2><form id="linkform"><label class="f">Địa chỉ trang <input name="url" type="url" required placeholder="https://"><small>Dùng được với bài viết, tài liệu công khai. Trang cần đăng nhập thì dùng Dán chữ.</small></label>${tidyBox}<p class="err" hidden></p><div class="end">${X}<button class="main">Lấy nội dung</button></div></form>`),
  'new-file': () => { $('dlg').close(); $('file').dataset.here = '0'; $('file').click(); }, 'new-mic': async () => { $('dlg').close(); await create({}); pane('note'); mic(); },
  'toast-do': () => { $('toast').hidden = true; toastDo?.(); }, 'toast-x': () => { $('toast').hidden = true; }
};
const LOOK = ['paper', 'color', 'size', 'width'];
const heads = () => [...$(S.viewing ? 'view' : 'body').querySelectorAll('h2,h3,h4,h5')].filter(h => h.textContent.trim());
const refresh = async () => Object.assign(S, await api('GET', 'extras')), latest = () => alive().sort((a, b) => b.updated - a.updated)[0]?.id || null;
document.addEventListener('mousedown', e => { if (e.target.closest('#pop,#fmt button,#menu')) e.preventDefault(); else if (!e.target.closest('#sheet')) hidePop(); });
document.addEventListener('click', e => {
  if (e.target.closest('#fmt')) hidePop();
  const f = e.target.closest('[data-f]'); if (f) { $('menu').hidden = true; if (!f.disabled) format(f.dataset.f); if (f.closest('#pop') && !picked()) hidePop(); return; }
  const b = e.target.closest('[data-act]'), inMenu = e.target.closest('#menu'); if (!inMenu || !LOOK.includes(b?.dataset.act)) $('menu').hidden = true;
  if (!inMenu && ['new', 'doc-add'].includes(b?.dataset.act)) S.into = null;   // chỉ dấu cộng của từng mục mới chọn sẵn mục
  if (b && !b.disabled) tried(async () => { await act[b.dataset.act](b.dataset, b); if (inMenu && LOOK.includes(b.dataset.act)) lookMenu($('more')); });
});
document.addEventListener('submit', e => { e.preventDefault(); const f = e.target, v = Object.fromEntries(new FormData(f)); tried(async () => {
  if (f.id === 'form') { if (S.jobs[S.cur]) return S.jobs[S.cur].ctl.abort(); const t = $('say').value.trim(); if (!t) return; $('say').value = ''; grow(); const sel = S.quote; S.quote = ''; return talk({ kind: 'chat', text: t, sel }); }
  if (f.id === 'secform') { const from = f.dataset.from, n = v.name.trim(), er = f.querySelector('.err'); await flush(); try { Object.assign(S, await api(from ? 'PUT' : 'POST', 'sections', { from, name: n, color: v.color })); } catch (x) { er.textContent = x.message; er.hidden = false; return; }
    if (from && from !== n) { for (const x of [...S.notes.values(), ...S.docs.values()]) if (x.subject === from) x.subject = n; if (folded.delete(from)) folded.add(n); keepFold(); } $('dlg').close(); const go = secThen; secThen = null; drawSide(); drawPage(); drawAI(); return go?.(n); }
  if (f.id === 'docform') { putDoc(await api('PUT', 'docs/' + S.doc, v)); $('dlg').close(); drawSide(); drawDocs(); drawStart(); }
  if (f.id === 'hrefform') { $('dlg').close(); if (!ed.link(v.url.trim())) toast('Liên kết cần bắt đầu bằng http:// hoặc https://'); }
  if (f.id === 'cmdform') { S.commands = await api(f.dataset.id ? 'PUT' : 'POST', 'commands' + (f.dataset.id ? '/' + f.dataset.id : ''), v); $('dlg').close(); setTab('chat'); }
  if (f.id === 'cardform') { Object.assign(S, await api('POST', 'cards', { ...v, note: S.cur })); drawSide(); drawCards(); $('cardform').front.focus(); }
  if (f.id === 'pasteform') { $('dlg').close(); const n = await create({ title: v.title.trim() || v.text.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 70), body: v.text }); pane('note'); if (v.tidy) await tidy(n.id); }
  if (f.id === 'linkform') { const b = f.querySelector('.main'), er = f.querySelector('.err'); b.disabled = true; b.textContent = 'Đang lấy…'; er.hidden = true; try { const r = await api('POST', 'link', { url: v.url }); $('dlg').close(); const n = await create({ title: r.title.slice(0, 120), body: r.text }); pane('note'); if (v.tidy) await tidy(n.id); } catch (x) { er.textContent = x.message; er.hidden = false; b.disabled = false; b.textContent = 'Lấy nội dung'; } }
}); });
$('dlg').addEventListener('close', () => setTimeout(() => { if (!$('dlg').open) secThen = null; }));
$('dlg').addEventListener('change', e => { if (e.target.id === 'into') { const v = e.target.value; if (v === '\u0001') return dlgSec(null, s => { S.into = s; dlgNew(); }); S.into = v; return; } const k = e.target.dataset.set; if (k) tried(() => setting(k, k === 'size' ? +e.target.value : e.target.value)); });
const grow = () => { const s = $('say'); s.style.height = 'auto'; s.style.height = Math.min(180, s.scrollHeight + 2) + 'px'; };
$('say').addEventListener('input', grow); $('say').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!S.jobs[S.cur]) $('form').requestSubmit(); } });
$('find').addEventListener('input', drawSide); $('find').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && $('find').value.trim()) $('list').querySelector('[data-id]')?.click(); });
$('view').addEventListener('click', e => { const v = e.target.closest('.veil'); if (v) unveil(v); }); $('view').addEventListener('keydown', e => { if (e.target.classList.contains('veil') && [' ', 'Enter'].includes(e.key)) { e.preventDefault(); unveil(e.target); } });
for (const i of ['scope', 'level', 'web']) $(i).addEventListener('change', e => tried(() => setting(i, i === 'web' ? e.target.checked : e.target.value)));
document.addEventListener('keydown', e => {
  if (S.study) {   // đang ôn thì chỉ nhận phím của lượt ôn
    if (e.key === 'Escape') return endStudy(); if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    if ([' ', 'Enter'].includes(e.key) && !e.target.closest('button')) { e.preventDefault(); return flip(); }
    const g = (S.study.practice ? { 1: 0, 2: 2 } : { 1: 0, 2: 1, 3: 2 })[e.key]; if (g !== undefined) tried(() => rate(g)); return;
  }
  if (e.key === 'Escape') { hidePop(); $('menu').hidden = true; document.body.classList.remove('open'); }
  const k = e.key.toLowerCase(); if (e.altKey && !e.ctrlKey && k === 'n') { e.preventDefault(); S.into = null; dlgNew(); }
  if (!e.ctrlKey && !e.metaKey || e.altKey || $('dlg').open) return;
  if (k === 'k') { e.preventDefault(); document.body.classList.add('open'); $('find').focus(); $('find').select(); } if (k === 'e' && note()) { e.preventDefault(); act.cover(); } if (k === '\\') { e.preventDefault(); act.solo(); } if (k === 'j') { e.preventDefault(); setTab('chat'); pane('ai'); $('say').focus(); } if (k === 's') { e.preventDefault(); flush(); }
});

/* ---------- Khởi động ---------- */
const es = new EventSource('/api/alive'); let off; es.onopen = () => { clearTimeout(off); if (dirty.size) flush(); }; es.onerror = () => { clearTimeout(off); off = setTimeout(() => stat('SelfNote đã tắt. Mở lại app để tiếp tục.', true), 5000); };
await tried(async () => {
  const d = await api('GET', 'state'); S.notes = new Map(d.notes.map(n => [n.id, n])); S.docs = new Map(d.docs.map(x => [x.id, x])); try { S.doc = S.docs.get(localStorage.doc)?.id || null; } catch {} Object.assign(S, { sections: d.sections, commands: d.commands, settings: d.settings, mistakes: d.mistakes, cards: d.cards, data: d.data });
  $('scope').value = d.settings.scope || 'note'; $('level').value = d.settings.level || 'vua'; $('web').checked = !!d.settings.web;
  let last; try { last = localStorage.cur; document.body.classList.toggle('solo', !!localStorage.solo); } catch {} pane('note'); await open(S.notes.get(last) && !S.notes.get(last).deleted ? last : latest()); if (!alive().length) dlgNew();
});
tried(async () => { S.claude = await api('GET', 'claude'); drawHealth(); });
