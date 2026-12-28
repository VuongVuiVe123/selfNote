import { md, esc } from './md.js';

const $ = i => document.getElementById(i);
const S = { notes: new Map(), commands: [], settings: {}, mistakes: [], cards: [], cur: null, tab: 'chat', tag: '', viewing: false, quote: '', msgs: [], pend: null, mcq: {}, jobs: {}, home: false, cover: false, study: null, claude: null };
const note = () => S.notes.get(S.cur);
const alive = () => [...S.notes.values()].filter(n => !n.deleted);
const name = n => n?.title.trim() || 'Chưa đặt tên';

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
  const ctl = new AbortController(), job = { ctl, kind: q.kind, text: '' }; S.jobs[q.note] = job; let done;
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
  } finally { delete S.jobs[q.note]; }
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
const flush = k => Promise.all([...dirty.keys()].map(id => save(id, k)));
document.addEventListener('visibilitychange', () => document.hidden && flush(true)); addEventListener('pagehide', () => flush(true));
addEventListener('beforeunload', e => { if (dirty.size) { flush(true); e.preventDefault(); } });

async function create(f = {}) { const n = await api('POST', 'notes', { subject: note()?.subject || '', color: '', ...f }); S.notes.set(n.id, n); S.tag = ''; $('find').value = ''; await open(n.id); return n; }
/** Thêm chữ vào cuối ghi chú, kể cả khi đang mở ghi chú khác */
function append(id, text) { const n = S.notes.get(id); if (!n) return; change(n, { body: (n.body.trimEnd() + '\n\n' + text.trim()).trimStart() + '\n' }); if (id === S.cur) drawBody(); }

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
  const g = new Map(); for (const n of hit) { const k = n.pinned ? 'Đã ghim' : n.subject.trim() || 'Chưa xếp môn'; g.has(k) ? g.get(k).push(n) : g.set(k, [n]); }
  $('list').innerHTML = [...g].map(([k, v]) => `<h2>${esc(k)}</h2>` + v.map(n => `<button data-act="open" data-id="${n.id}" data-c="${esc(n.color)}" aria-current="${!S.home && n.id === S.cur}"><span>${esc(name(n))}${excerpt(n, at, q)}</span>${dueCards(n.id).length ? `<b title="Thẻ đến hạn ôn">${dueCards(n.id).length}</b>` : ''}${n.pinned ? '<svg><use href="#i-pin"/></svg>' : ''}</button>`).join('')).join('') || `<p>${q || S.tag ? 'Không tìm thấy ghi chú nào.' : 'Sổ đang trống.'}</p>`;
  const tags = [...new Set(all.flatMap(tagsOf))].sort((a, b) => a.localeCompare(b, 'vi'));
  $('tags').innerHTML = tags.slice(0, 14).map(t => `<button data-act="tag" data-v="${esc(t)}" aria-pressed="${t === S.tag}">${esc(t)}</button>`).join('');
  $('subjects').innerHTML = [...new Set(all.map(n => n.subject.trim()).filter(Boolean))].map(s => `<option value="${esc(s)}">`).join('');
  const due = dueCards().length + missOf().length; $('today').innerHTML = `Hôm nay ${due ? `<b title="Thẻ và câu cần ôn">${due}</b>` : ''}`; $('today').setAttribute('aria-current', S.home);
  $('n-due').textContent = dueCards(S.cur).length || ''; $('n-miss').textContent = missOf(S.cur).length || ''; if (S.home) drawHome();
}

/* ---------- Vẽ trang ---------- */
const setIf = (el, v) => { if (el.value !== v) el.value = v; };
function drawBody() { const n = note(); setIf($('body'), n?.body || ''); if (S.viewing) $('view').innerHTML = md(n?.body) || '<p class="wait">Trang này chưa có gì.</p>'; if (S.viewing && S.cover) veil(); }
/** Che các ý chính trong trang xem để tự nhớ lại. Không tô sáng chỗ nào thì che chữ đậm. */
function veil() {
  const v = $('view'), m = v.querySelectorAll('mark'), L = m.length ? m : v.querySelectorAll('b');
  for (const e of L) { e.classList.add('veil'); e.tabIndex = 0; e.setAttribute('role', 'button'); e.setAttribute('aria-label', 'Ý đang che, bấm để mở'); } return L.length;
}
function unveil(e) { const on = e.classList.toggle('open'); on ? e.removeAttribute('aria-label') : e.setAttribute('aria-label', 'Ý đang che, bấm để mở'); }
function drawPage() {
  const n = note(); for (const [i, k] of [['subject', 'subject'], ['ntags', 'tags'], ['title', 'title']]) setIf($(i), n?.[k] || '');
  $('page').classList.toggle('viewing', S.viewing); $('body').hidden = S.viewing; $('view').hidden = !S.viewing; for (const b of $('mode').children) b.setAttribute('aria-pressed', (b.dataset.v === 'read') === S.viewing); $('cover').setAttribute('aria-pressed', S.cover); $('page').dataset.c = n?.color || '';
  $('sheet').dataset.paper = n?.paper || S.settings.paper || 'oly'; $('pin').setAttribute('aria-pressed', !!n?.pinned);
  for (const e of $('page').querySelectorAll('input,textarea,button:not(.only-mid)')) e.disabled = !n;
  document.documentElement.style.setProperty('--size', (S.settings.size || 17) + 'px'); const t = S.settings.theme || ''; t ? document.documentElement.dataset.theme = t : delete document.documentElement.dataset.theme;
  drawBody(); drawJob();
}
function drawJob() { const j = S.jobs[S.cur], on = j && ['read', 'edit'].includes(j.kind) && j.label; $('job').hidden = !on; if (on) $('job').firstElementChild.textContent = j.label + (j.text ? ` (${j.text.length.toLocaleString('vi')} chữ cái)` : ''); }
async function open(id) {
  hidePop(); if (id !== S.cur) { flush(); S.quote = ''; S.viewing = false; S.cover = false; S.err = null; stat(''); }
  S.cur = id; setHome(false); document.body.classList.remove('open'); try { localStorage.cur = id || ''; } catch {}
  S.msgs = []; S.pend = null; $('body').scrollTop = 0; drawSide(); drawPage(); drawAI();
  if (id) await tried(async () => { const c = await api('GET', 'chat/' + id); if (S.cur === id) { S.msgs = c.msgs; S.pend = c.pend; drawAI(true); } });
}

/* ---------- Trò chuyện ---------- */
const MARK = { DUNG: ['Đúng', 'ok'], GAN: ['Gần đúng', ''], SAI: ['Chưa đúng', ''] };
const CHIPS = [['explain', 'Giải thích'], ['example', 'Ví dụ'], ['summary', 'Tóm tắt'], ['gaps', 'Soát lỗi'], ['quiz', 'Hỏi mình'], ['teach', 'Mình giảng lại']];
function bubble(m) {
  if (m.role === 'user') return `<div class="u">${esc(m.content)}${m.sel ? `<q>${esc(m.sel.slice(0, 400))}</q>` : ''}</div>`;
  const k = MARK[m.mark];
  return `<div class="a">${k ? `<div class="mark ${k[1]}">${k[0]}</div>` : ''}<div class="md">${md(m.content)}</div><div class="foot">${m.replace ? `<button class="main" data-act="replace" data-id="${m.id}">Thay đoạn gốc</button>` : ''}<button data-act="add" data-id="${m.id}">Thêm vào ghi chú</button><button data-act="copy" data-id="${m.id}">Chép</button>${m.mark ? '<button data-act="ask" data-v="quiz">Câu tiếp theo</button>' : ''}</div></div>`;
}
const clean = t => t.replace(/^\s*KETQUA:.*(\n|$)/, '').replace(/^\s*K(E(T(Q(U(A)?)?)?)?)?$/, '');
function drawAI(jump) {
  for (const b of $('tabs').children) b.setAttribute('aria-selected', b.dataset.v === S.tab);
  for (const t of ['chat', 'test', 'cards']) $(t).hidden = t !== S.tab;
  const n = note(), j = S.jobs[S.cur], chatting = j && !['read', 'mcq', 'cards'].includes(j.kind) && !j.label;
  if (S.tab === 'test') return drawTest(); if (S.tab === 'cards') return drawCards();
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
  q = { scope: $('scope').value, level: $('level').value, web: $('web').checked, ...q, note: id };
  const p = ask(q, { onMsg: m => { if (here()) { S.msgs.push(m); drawAI(true); } }, onText: () => here() && drawSoon() }); drawAI(true);
  try { const d = await p; if (here()) { S.msgs.push(d.msg); S.pend = d.pend; if (d.cut) toast('Nội dung quá dài nên Claude chỉ đọc phần đầu.'); } }
  catch (e) { if (here()) S.err = { message: e.message, q: { ...q, retry: true } }; }
  drawSide(); if (here()) drawAI();
}
async function say(text, mode, q) { const id = S.cur; if (!id || S.jobs[id]) return; setTab('chat'); pane('ai'); await tried(async () => { const r = await api('POST', 'pend/' + id, { say: text, mode, q }); if (S.cur !== id) return; if (r.msg) S.msgs.push(r.msg); S.pend = r.pend; S.err = null; drawAI(true); $('say').focus(); }); }
function doAsk(kind, sel) {
  if (kind === 'teach') return say(`Giảng lại **${name(note()).replace(/[*`]/g, '')}** như thể mình chưa biết gì nhé. Không nhìn ghi chú, nhớ tới đâu nói tới đó.`, 'teach');
  const s = sel ?? (['quiz', 'gaps'].includes(kind) ? '' : picked()); return talk({ kind, sel: s });
}

/* ---------- Kiểm tra ---------- */
function drawTest() {
  const n = note(), m = S.mcq[S.cur], j = S.jobs[S.cur], busy = j?.kind === 'mcq', miss = missOf(S.cur);
  const done = m && m.pick.filter(x => x !== undefined).length, good = m && m.pick.filter((x, i) => x !== undefined && m.items[i].a[x].ok).length;
  $('test').innerHTML = `<div class="box"><h2>Trắc nghiệm</h2>${busy ? '<p class="wait">Claude đang soạn câu hỏi…</p><button class="line" data-act="stop">Dừng</button>' : `<div class="row"><select id="mcq-n" aria-label="Số câu"><option value="5">5 câu</option><option value="10">10 câu</option><option value="15">15 câu</option></select><button class="main" data-act="mcq" ${n && !j ? '' : 'disabled'}>${m ? 'Soạn đề mới' : 'Soạn đề từ ghi chú này'}</button></div>`}${S.testErr ? `<p class="err">${esc(S.testErr)}</p>` : ''}</div>`
    + (m && !busy ? `<div class="tally" role="status"><span>Đã làm ${done}/${m.items.length} câu${done ? `, đúng ${good}` : ''}</span><i style="--p:${done / m.items.length}"></i></div>` + m.items.map((q, i) => { const p = m.pick[i]; return `<div class="box"><p><b>${i + 1}. ${esc(q.q)}</b></p>${q.a.map((a, k) => `<button class="opt ${p === undefined ? '' : a.ok ? 'ok' : k === p ? 'no' : ''}" data-act="pick" data-i="${i}" data-k="${k}" ${p === undefined ? '' : 'disabled'}>${esc(a.t)}</button>`).join('')}${p !== undefined && q.why ? `<div class="md">${md(q.why)}</div>` : ''}</div>`; }).join('') + (done === m.items.length ? `<div class="box"><div class="mark ${good === done ? 'ok' : ''}">${good}/${done}</div><p>${good === done ? 'Đúng hết. Thử tự giảng lại xem có trôi chảy không.' : 'Câu chưa đúng đã được cất vào phần ôn lại bên dưới.'}</p></div>` : '') : '')
    + `<div class="box"><h2>Ôn lại câu chưa đúng</h2>${miss.length ? miss.map(x => `<div class="item"><span>${esc(x.q)}<small>Sai ${x.miss} lần</small></span><button class="line" data-act="redo" data-id="${x.id}">Hỏi lại</button><button data-act="miss-x" data-id="${x.id}" aria-label="Bỏ câu này">Bỏ</button></div>`).join('') : '<p class="wait">Chưa có câu nào ở ghi chú này.</p>'}${missOf().length > miss.length ? '<div class="row"><button class="line" data-act="redo-any">Ôn một câu ở ghi chú khác</button></div>' : ''}</div>`;
}
function redo(m) { return (async () => { if (m.note_id !== S.cur) await open(m.note_id); await say(m.q, 'quiz', m.q); })(); }

/* ---------- Thẻ nhớ ---------- */
function drawCards() {
  const due = S.cur ? dueCards(S.cur) : [], mine = S.cards.filter(c => c.note_id === S.cur), j = S.jobs[S.cur], n = note(), seen = $('cards').querySelector('details')?.open;
  $('cards').innerHTML = `<div class="box"><h2>${due.length ? `${due.length} thẻ đến hạn ôn` : mine.length ? 'Trang này ôn xong rồi' : 'Chưa có thẻ nào'}</h2><p>${due.length ? 'Nhớ lại trước, lật thẻ sau. Thẻ nào nhớ rõ sẽ quay lại thưa dần.' : mine.length ? `Lượt tới: ${when(Math.min(...mine.map(c => c.due)))}. Sắp thi thì luyện thêm, lịch ôn không đổi.` : 'Thẻ nhớ giúp ôn nhanh khái niệm và công thức. Nhờ Claude tạo từ ghi chú, hoặc tự viết bên dưới.'}</p>${mine.length ? `<div class="row">${due.length ? `<button class="main" data-act="study" data-id="${S.cur}">Ôn ${due.length} thẻ</button>` : ''}<button class="line" data-act="practice" data-id="${S.cur}">Luyện cả ${mine.length} thẻ</button></div>` : ''}</div>`
    + (n ? `<div class="box"><h2>Thêm thẻ cho “${esc(name(n))}”</h2><div class="row">${j?.kind === 'cards' ? '<span class="wait">Claude đang soạn thẻ…</span><button class="line" data-act="stop">Dừng</button>' : `<button class="main" data-act="mkcards" ${j ? 'disabled' : ''}>Nhờ Claude tạo thẻ</button>`}</div>${S.testErr ? `<p class="err">${esc(S.testErr)}</p>` : ''}<form id="cardform" class="row" style="margin-top:10px"><input name="front" placeholder="Mặt trước" aria-label="Mặt trước" style="flex:1 1 130px"><input name="back" placeholder="Mặt sau" aria-label="Mặt sau" style="flex:1 1 130px"><button class="line">Thêm</button></form></div>` : '')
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
function endStudy() { S.study = null; $('study').hidden = true; $('app').inert = false; drawSide(); if (!S.home) drawAI(); (S.home ? $('home') : $('sheet')).querySelector('button,textarea:not([hidden]),[tabindex]')?.focus({ preventScroll: true }); }
const nowCard = () => S.cards.find(c => c.id === S.study.queue[0]);
function drawStudy() {
  const s = S.study, el = $('study'); while (s.queue.length && !nowCard()) s.queue.shift();
  const c = nowCard(), left = new Set(s.queue).size, n = c && S.notes.get(c.note_id), forgot = [...s.first].filter(([, g]) => !g).map(([id]) => S.cards.find(c => c.id === id)).filter(Boolean), good = s.first.size - forgot.length, miss = s.practice ? [] : missOf(s.id);
  el.innerHTML = `<header><span role="status">${c ? `Còn ${left} thẻ` : 'Hết thẻ'}</span><i class="track" style="--p:${(s.total - left) / s.total}"></i><button class="line" data-act="study-end">${c ? 'Dừng ôn' : 'Đóng'}</button></header>`
    + (c ? `<div class="slip" data-c="${esc(n?.color || '')}"><p class="from">${esc(name(n))}</p><div class="md q">${md(c.front)}</div>${s.flip ? `<div class="md ans" aria-live="polite">${md(c.back)}</div>` : ''}</div>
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

/* ---------- Trang Hôm nay ---------- */
function setHome(on) { S.home = on; $('main').classList.toggle('home', on); $('home').hidden = !on; for (const b of $('panes').querySelectorAll('[data-v]')) b.setAttribute('aria-pressed', !on && b.dataset.v === $('main').dataset.pane); }
function drawHome() {
  const due = dueCards(), miss = missOf(), ROWS = 6, week = [...Array(7)].map((_, i) => S.cards.filter(c => c.due < midnight(i + 1) && (!i || c.due >= midnight(i))).length), per = Math.max(1, Math.ceil(Math.max(...week) / ROWS));
  const day = i => i ? ['CN', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7'][new Date(midnight(i)).getDay()] : 'Nay';
  const rows = alive().map(n => ({ n, cards: S.cards.filter(c => c.note_id === n.id), due: dueCards(n.id).length, miss: missOf(n.id).length })), has = rows.filter(r => r.cards.length || r.miss).sort((a, b) => b.due - a.due || b.miss - a.miss || b.n.updated - a.n.updated);
  const bareNotes = rows.filter(r => !r.cards.length && r.n.body.trim().length > 40).sort((a, b) => b.n.updated - a.n.updated).slice(0, 4);
  const say = [due.length && `${due.length} thẻ đến hạn`, miss.length && `${miss.length} câu từng trả lời sai`].filter(Boolean).join(' và ');
  $('home').innerHTML = `<h2>Hôm nay</h2><p class="lead">${say ? say + '.' : S.cards.length ? 'Ôn xong rồi. Giờ là lúc học cái mới.' : 'Chưa có gì để ôn. Tạo thẻ nhớ từ một ghi chú, SelfNote sẽ nhắc bạn ôn đúng ngày.'}</p>
    <div class="row">${due.length ? `<button class="main" data-act="study">Ôn ${due.length} thẻ</button>` : ''}${miss.length ? `<button class="${due.length ? 'line' : 'main'}" data-act="redo" data-id="${miss[0].id}">Trả lời lại câu sai</button>` : ''}${!say ? '<button class="main" data-act="new">Ghi chú mới</button>' : ''}</div>`
    + (S.cards.length ? `<h3>Bảy ngày tới</h3><div class="week" role="img" aria-label="Số thẻ cần ôn: ${week.map((k, i) => `${day(i)} ${k}`).join(', ')}">${week.map((k, i) => `<div><i style="--n:${Math.ceil(k / per)}"></i><b>${k || ''}</b><span>${day(i)}</span></div>`).join('')}</div>${per > 1 ? `<p class="wait">Mỗi ô là ${per} thẻ.</p>` : ''}` : '')
    + (has.length ? `<h3>Nhớ tới đâu rồi</h3>${has.map(({ n, cards, due, miss }) => { const ok = cards.filter(c => c.box >= 3).length; return `<div class="item" data-c="${esc(n.color)}"><button class="to" data-act="open" data-id="${n.id}"><b>${esc(name(n))}</b><small>${esc(n.subject.trim() || 'Chưa xếp môn')}</small></button><span class="hold">${cards.length ? `Nhớ chắc ${ok}/${cards.length} thẻ<i style="--p:${ok / cards.length}"></i>` : ''}${miss ? `<small>${miss} câu từng sai</small>` : ''}</span>${due ? `<button class="line" data-act="study" data-id="${n.id}">Ôn ${due} thẻ</button>` : `<small class="next">${cards.length ? 'Ôn ' + when(Math.min(...cards.map(c => c.due))) : ''}</small>`}</div>`; }).join('')}` : '')
    + (bareNotes.length ? `<h3>Chưa có thẻ nhớ</h3>${bareNotes.map(({ n }) => `<div class="item" data-c="${esc(n.color)}"><button class="to" data-act="open" data-id="${n.id}"><b>${esc(name(n))}</b><small>${esc(n.subject.trim() || 'Chưa xếp môn')}</small></button><button class="line" data-act="home-cards" data-id="${n.id}">Nhờ Claude tạo thẻ</button></div>`).join('')}` : '');
}

async function gen(kind, q) {
  const id = S.cur; if (!id || S.jobs[id]) return toast('Đợi Claude làm xong việc đang làm nhé.'); if (!note().body.trim() && !q.sel) return toast('Ghi chú đang trống. Viết vài dòng trước đã.');
  S.testErr = ''; await flush(); const p = ask({ ...q, kind, note: id }); drawAI();
  try { const d = await p; if (kind === 'mcq') S.mcq[id] = { items: d.items, pick: [] }; else toast(d.added ? `Đã thêm ${d.added} thẻ nhớ.` : 'Không có thẻ mới, các ý này đã có thẻ rồi.'); } catch (e) { S.testErr = e.code === 'aborted' ? '' : e.message; }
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
const picked = () => { if (S.viewing) { const s = getSelection(); return s.anchorNode && $('view').contains(s.anchorNode) ? s.toString().trim() : ''; } const b = $('body'); return b.value.slice(b.selectionStart, b.selectionEnd).trim(); };
let popSel = '';
function showPop(x, y) {
  const s = picked(); if (s.length < 2 || !note()) return hidePop(); popSel = s;
  $('pop').innerHTML = [['explain', 'Giải thích'], ['example', 'Ví dụ'], ['quote', 'Hỏi…'], ['card', 'Tạo thẻ'], ['short', 'Viết gọn'], ['fix', 'Sửa lỗi'], ['bi', 'Song ngữ']].map(([k, t]) => `<button data-act="sel" data-v="${k}">${t}</button>`).join('');
  const p = $('pop'); p.hidden = false; const r = p.getBoundingClientRect(); p.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, x - r.width / 2)) + 'px'; p.style.top = (y - r.height - 14 > 8 ? y - r.height - 14 : y + 22) + 'px';
}
const hidePop = () => { $('pop').hidden = true; };
let mouse = [0, 0];
$('sheet').addEventListener('mouseup', e => { mouse = [e.clientX, e.clientY]; setTimeout(() => showPop(...mouse)); });
$('sheet').addEventListener('keyup', e => { if (e.shiftKey || e.key === 'Shift' || (e.ctrlKey && e.key === 'a')) { const r = $('sheet').getBoundingClientRect(); showPop(r.left + r.width / 2, r.top + 70); } else hidePop(); });
$('body').addEventListener('scroll', hidePop); $('view').addEventListener('scroll', hidePop);
async function selAct(k) {
  const s = popSel; hidePop();
  if (k === 'quote') { S.quote = s; setTab('chat'); pane('ai'); drawAI(); return $('say').focus(); }
  if (k === 'card') { setTab('cards'); pane('ai'); return gen('cards', { sel: s }); }
  if (k === 'explain' || k === 'example') return doAsk(k, s);
  return talk({ kind: 'edit', how: k, sel: s });
}

/* ---------- Soạn thảo ---------- */
/** Chèn qua trình duyệt để Ctrl+Z vẫn hoạt động */
function put(text, a, b) { const t = $('body'); t.focus(); if (a !== undefined) t.setSelectionRange(a, b); if (!document.execCommand('insertText', false, text)) { t.setRangeText(text, t.selectionStart, t.selectionEnd, 'end'); t.dispatchEvent(new Event('input')); } }
const TABLE = '| Cột 1 | Cột 2 |\n|---|---|\n| | |\n| | |';
function format(f) {
  if (S.viewing) return; const t = $('body'), a = t.selectionStart, b = t.selectionEnd, v = t.value, s = v.slice(a, b);
  const wrap = m => { if (s.startsWith(m) && s.endsWith(m) && s.length > 2 * m.length) return put(s.slice(m.length, -m.length)); put(m + s + m); if (!s) t.setSelectionRange(a + m.length, a + m.length); else t.setSelectionRange(a, a + s.length + 2 * m.length); };
  if (f === 'b') return wrap('**'); if (f === 'i') return wrap('*'); if (f === 'm') return wrap('==');
  const nl = a > 0 && v[a - 1] !== '\n' ? '\n' : '';
  if (f === 'code') return put(`${nl}\`\`\`\n${s || ''}\n\`\`\`\n`); if (f === 'table') return put(`${nl}${TABLE}\n`);
  const p = { h: '## ', ul: '- ', todo: '- [ ] ', q: '> ' }[f], x = v.lastIndexOf('\n', a - 1) + 1; let y = v.indexOf('\n', b); if (y < 0) y = v.length;
  const L = v.slice(x, y).split('\n'), on = L.every(l => l.startsWith(p)); put(L.map(l => on ? l.slice(p.length) : p + l.replace(/^(## |- \[ \] |- |> )/, '')).join('\n'), x, y);
}
$('body').addEventListener('input', () => { const n = note(); if (n) change(n, { body: $('body').value }); });
$('body').addEventListener('keydown', e => {
  if (e.ctrlKey && !e.altKey && ['b', 'i'].includes(e.key.toLowerCase())) { e.preventDefault(); return format(e.key.toLowerCase()); }
  if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return; const t = $('body'), a = t.selectionStart; if (a !== t.selectionEnd) return;
  const x = t.value.lastIndexOf('\n', a - 1) + 1, m = t.value.slice(x, a).match(/^(\s*)(- \[[ x]\] |[-*+] |> |(\d+)([.)]) )(.*)$/); if (!m) return; e.preventDefault();
  if (!m[5].trim()) return put('\n', x, a); put('\n' + m[1] + (m[3] ? `${+m[3] + 1}${m[4]} ` : m[2].replace('[x]', '[ ]')));
});
for (const [i, k] of [['subject', 'subject'], ['ntags', 'tags'], ['title', 'title']]) $(i).addEventListener('input', () => { const n = note(); if (n) { change(n, { [k]: $(i).value }); drawSide(); } });
$('title').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); $('body').focus(); } });
$('view').addEventListener('change', e => { const i = e.target.dataset.line; if (i === undefined) return; const L = note().body.split('\n'); L[i] = L[i].replace(/\[[ xX]\]/, e.target.checked ? '[x]' : '[ ]'); change(note(), { body: L.join('\n') }); drawBody(); });

/* ---------- Ghi bằng giọng nói ---------- */
let rec = null;
function mic() {
  if (rec) return rec.stop(); const R = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!R) return toast('Trình duyệt này chưa hỗ trợ ghi giọng nói. Mở SelfNote bằng Edge hoặc Chrome.');
  if (S.viewing) { S.viewing = false; drawPage(); }
  const id = S.cur; rec = new R(); rec.lang = 'vi-VN'; rec.continuous = true; rec.interimResults = true; $('mic').classList.add('on'); stat('Đang nghe…');
  rec.onresult = e => { let hint = ''; for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript.trim(); if (!e.results[i].isFinal) { hint += t; continue; } if (S.cur !== id) { append(id, t); continue; } const b = $('body'), prev = b.value[b.selectionEnd - 1]; put((prev && !/\s/.test(prev) ? ' ' : '') + t, b.selectionEnd, b.selectionEnd); } if (hint) stat('… ' + hint.slice(-40)); };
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
    if (here && S.cur === n.id && !S.viewing) { const b = $('body'), p = b.value[b.selectionEnd - 1]; put((p && p !== '\n' ? '\n' : '') + mark + '\n', b.selectionEnd, b.selectionEnd); } else append(n.id, mark);
    if (r.image && here) toast('Đã chèn ảnh. Bấm Xem để thấy ảnh.', 'Chép chữ trong ảnh', () => read(n.id, r.file)); else read(n.id, r.file);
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
$('file').onchange = e => { const f = [...e.target.files], here = e.target.dataset.here === '1'; e.target.value = ''; addFiles(f, here); };
$('body').addEventListener('paste', e => { const f = [...e.clipboardData.files]; if (f.length && !e.clipboardData.getData('text/plain')) { e.preventDefault(); addFiles(f, true); } });
let depth = 0; const hasFile = e => [...(e.dataTransfer?.types || [])].includes('Files');
addEventListener('dragenter', e => { if (hasFile(e)) { depth++; $('drop').hidden = false; } }); addEventListener('dragleave', e => { if (hasFile(e) && --depth <= 0) { depth = 0; $('drop').hidden = true; } });
addEventListener('dragover', e => hasFile(e) && e.preventDefault()); addEventListener('drop', e => { if (!hasFile(e)) return; e.preventDefault(); depth = 0; $('drop').hidden = true; const f = [...e.dataTransfer.files]; $('dlg').close(); addFiles(f, !!note() && f.length === 1 && /^image\//.test(f[0].type)); });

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
function dlgNew() {
  dlg(`<h2>Ghi chú mới</h2><h3>Tự viết</h3><div class="ways"><button data-act="tpl" data-v=""><b>Trang trắng</b><small>Viết tự do</small></button>${Object.entries(TPL).map(([k, t]) => `<button data-act="tpl" data-v="${k}"><b>${t[0]}</b><small>${t[1]}</small></button>`).join('')}</div>
  <h3>Lấy từ nơi khác</h3><div class="ways"><button data-act="new-paste"><b>Dán chữ</b><small>Chép từ web, chat, slide</small></button><button data-act="new-link"><b>Từ link</b><small>Lấy chữ của một trang web</small></button><button data-act="new-file"><b>Từ file</b><small>Word, PowerPoint, PDF, .md, .txt</small></button><button data-act="new-file"><b>Từ ảnh</b><small>Claude chép chữ trong ảnh chụp bảng, vở</small></button><button data-act="new-mic"><b>Nói</b><small>Đọc, máy tự ghi</small></button></div><div class="end">${X}</div>`);
}
const tidyBox = '<label><input type="checkbox" name="tidy" checked> Nhờ Claude sắp xếp lại cho gọn</label>';
function dlgSettings() {
  const s = { size: 17, ...S.settings }, sel = (k, o) => `<select data-set="${k}">${o.map(([v, t]) => `<option value="${v}" ${String(s[k] ?? '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
  dlg(`<h2>Cài đặt</h2><label class="f">Màu nền ${sel('theme', [['', 'Theo máy'], ['light', 'Sáng'], ['dark', 'Tối']])}</label><label class="f">Cỡ chữ ghi chú ${sel('size', SIZES)}</label><label class="f">Giấy mặc định ${sel('paper', PAPERS)}</label>
  <label class="f">Model Claude ${sel('model', [['', 'Theo Claude Code trên máy'], ['haiku', 'Haiku: nhanh, ít tốn hạn mức'], ['sonnet', 'Sonnet: cân bằng'], ['opus', 'Opus: kỹ hơn, tốn hạn mức hơn']])}<small>Mỗi lần hỏi tính vào hạn mức gói Claude của bạn.</small></label>
  <h3>Dữ liệu</h3><p>Ghi chú nằm trên máy bạn, ở:<br><code>${esc(S.data)}</code><br><small>App tự chép dự phòng mỗi ngày, giữ 7 bản trong thư mục backup. Khi hỏi Claude, nội dung ghi chú liên quan được gửi tới Anthropic để trả lời.</small></p>
  <h3>Phím tắt</h3><p><small>Alt+N ghi chú mới · Alt+H hôm nay · Ctrl+K tìm · Ctrl+E xem hoặc viết · Ctrl+J nhắn Claude · Ctrl+\\ ẩn hoặc hiện khung Claude · Ctrl+B đậm · Ctrl+I nghiêng<br>Khi ôn thẻ: Space lật thẻ · 1, 2, 3 tự chấm · Esc dừng</small></p><div class="end"><button class="main" data-act="close">Xong</button></div>`);
}
const SIZES = [['15', 'Nhỏ'], ['17', 'Vừa'], ['19', 'Lớn'], ['22', 'Rất lớn']], PAPERS = [['oly', 'Ô ly'], ['ke', 'Kẻ ngang'], ['cham', 'Chấm'], ['tron', 'Trơn']], COLORS = [['', 'Tím', '#4b2fc0'], ['xanh', 'Xanh', '#0b55a5'], ['la', 'Lá', '#0b8a63'], ['do', 'Đỏ', '#c8102e'], ['cam', 'Cam', '#d96500'], ['den', 'Đen', '#1a1a1a']];
function dlgCmd(c = {}) {
  dlg(`<h2>${c.id ? 'Sửa nút' : 'Nút riêng của bạn'}</h2><p>Lưu lời dặn hay dùng thành một nút. Có chọn đoạn nào thì Claude áp dụng cho đoạn đó, không thì cho cả ghi chú.</p><form id="cmdform" data-id="${c.id || ''}"><label class="f">Tên nút <input name="name" maxlength="40" required value="${esc(c.name || '')}" placeholder="Ví dụ: Đề thi thử"></label><label class="f">Lời dặn <textarea name="prompt" required placeholder="Ví dụ: Soạn 3 câu tự luận giống đề cuối kì, kèm thang điểm. Chưa đưa đáp án.">${esc(c.prompt || '')}</textarea></label><div class="end">${X}<button class="main">Lưu</button></div></form>${S.commands.length ? `<h3>Các nút đang có</h3>${S.commands.map(x => `<div class="item"><span>${esc(x.name)}</span><button data-act="cmd-edit" data-id="${x.id}">Sửa</button><button data-act="cmd-x" data-id="${x.id}">Xóa</button></div>`).join('')}` : ''}`);
}
function dlgTrash() { const t = [...S.notes.values()].filter(n => n.deleted).sort((a, b) => b.deleted - a.deleted); dlg(`<h2>Thùng rác</h2><p>Ghi chú ở đây tự xóa hẳn sau 30 ngày.</p>${t.map(n => `<div class="item"><span>${esc(name(n))}<small>${esc(n.subject)}</small></span><button class="line" data-act="restore" data-id="${n.id}">Lấy lại</button><button data-act="purge" data-id="${n.id}">Xóa hẳn</button></div>`).join('') || '<p class="wait">Trống.</p>'}<div class="end">${X}</div>`); }
function menu(btn, html) { const m = $('menu'); m.innerHTML = html; m.hidden = false; const r = btn.getBoundingClientRect(); m.style.left = Math.max(8, Math.min(innerWidth - 278, r.right - 270)) + 'px'; m.style.top = r.bottom + 6 + 'px'; }
const lookMenu = b => { const n = note(); menu(b, `<p>Giấy</p><div class="row">${PAPERS.map(([k, t]) => `<button data-act="paper" data-v="${k}" aria-pressed="${(n.paper || S.settings.paper || 'oly') === k}">${t}</button>`).join('')}</div><p>Màu mực và gáy vở</p><div class="row">${COLORS.map(([k, t, c]) => `<button class="sw" data-act="color" data-v="${k}" title="${t}" aria-label="${t}" aria-pressed="${n.color === k}" style="background:${c}!important;border-color:${n.color === k ? '#fff' : c}"></button>`).join('')}</div><p>Cỡ chữ</p><div class="row">${SIZES.map(([v, t]) => `<button data-act="size" data-v="${v}" aria-pressed="${String(S.settings.size || 17) === v}">${t}</button>`).join('')}</div>`); };

/* ---------- Xuất file ---------- */
const asMd = n => `# ${name(n)}\n\n${n.subject.trim() ? `Môn: ${n.subject.trim()}\n\n` : ''}${n.tags.trim() ? `Nhãn: ${n.tags.trim()}\n\n` : ''}${n.body}\n`;
function download(file, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown' })); a.download = file.replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80) + '.md'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }

/* ---------- Bấm nút ---------- */
function setTab(t) { S.tab = t; S.testErr = ''; drawAI(t === 'chat'); }
function solo(on) { document.body.classList.toggle('solo', on); try { localStorage.solo = on ? 1 : ''; } catch {} }
function pane(v) { if (S.home) { setHome(false); drawSide(); } if (v === 'ai') solo(false); $('main').dataset.pane = v; for (const b of $('panes').querySelectorAll('[data-v]')) b.setAttribute('aria-pressed', b.dataset.v === v); }
async function setting(k, v) { S.settings = await api('PUT', 'settings', { [k]: v }); drawPage(); }
const msgOf = d => S.msgs.find(m => m.id === +d.id);
const act = {
  new: dlgNew, close: () => $('dlg').close(), side: () => document.body.classList.toggle('open'), open: d => open(d.id), tag: d => { S.tag = S.tag === d.v ? '' : d.v; drawSide(); }, trash: dlgTrash, settings: dlgSettings, pane: d => pane(d.v), tab: d => setTab(d.v),
  'export-all': () => { const a = alive(); a.length ? download('SelfNote', a.sort((x, y) => x.subject.localeCompare(y.subject, 'vi') || x.created - y.created).map(asMd).join('\n---\n\n')) : toast('Sổ đang trống.'); },
  today: () => { flush(); hidePop(); rec?.stop(); document.body.classList.remove('open'); setHome(true); $('home').scrollTop = 0; drawSide(); },
  study: d => study(d.id), practice: d => study(d.id, true), 'study-flip': flip, 'study-rate': d => rate(+d.v), 'study-end': endStudy, 'study-open': async d => { endStudy(); await open(d.id); S.viewing = true; drawPage(); }, 'study-miss': () => { const m = missOf(S.study.id)[0]; endStudy(); return redo(m); },
  'home-cards': async d => { await open(d.id); setTab('cards'); pane('ai'); await gen('cards', {}); }, solo: () => solo(!document.body.classList.contains('solo')),
  cover: () => { S.cover = !S.cover; drawPage(); if (S.cover && !$('view').querySelector('.veil')) { S.cover = false; drawPage(); toast('Tô sáng vài ý chính bằng nút A khi viết, rồi quay lại đây để che và tự nhớ lại.'); } },
  toc: (d, b) => { const H = [...$('view').querySelectorAll('h3,h4,h5')]; menu(b, H.length ? H.map((h, i) => `<button data-act="goto" data-i="${i}" class="${h.tagName === 'H3' ? '' : 'sub'}">${esc(h.textContent)}</button>`).join('') : '<p>Trang này chưa có tiêu đề nhỏ. Thêm bằng nút H khi viết.</p>'); }, goto: d => $('view').querySelectorAll('h3,h4,h5')[d.i]?.scrollIntoView({ block: 'start' }),
  view: d => { S.viewing = d?.v ? d.v === 'read' : !S.viewing; hidePop(); drawPage(); }, pin: () => { const n = note(); change(n, { pinned: n.pinned ? 0 : 1 }); drawPage(); drawSide(); }, look: (d, b) => lookMenu(b), mic, attach: () => { $('file').dataset.here = '1'; $('file').click(); },
  more: (d, b) => menu(b, '<button data-act="tidy">Nhờ Claude sắp xếp lại</button><button data-act="export">Tải ghi chú này (.md)</button><button data-act="dup">Nhân đôi</button><button data-act="forget">Xóa cuộc trò chuyện</button><button data-act="del">Bỏ vào thùng rác</button>'),
  tidy: () => note().body.trim() ? S.jobs[S.cur] ? toast('Đợi Claude làm xong việc đang làm nhé.') : tidy(S.cur) : toast('Ghi chú đang trống.'), export: () => download(name(note()), asMd(note())), dup: () => { const { subject, tags, body, paper, color } = note(); return create({ subject, tags, body, paper, color, title: name(note()) + ' (bản sao)' }); },
  forget: async () => { if (S.jobs[S.cur]) return toast('Đợi Claude trả lời xong nhé.'); const id = S.cur; await api('DELETE', 'chat/' + id); if (S.cur === id) { S.msgs = []; S.pend = null; S.err = null; drawAI(); } },
  del: async () => { const n = note(); await flush(); S.jobs[n.id]?.ctl.abort(); S.notes.set(n.id, await api('PUT', 'notes/' + n.id, { deleted: true })); await refresh(); await open(latest()); toast(`Đã bỏ “${name(n)}” vào thùng rác.`, 'Hoàn tác', () => act.restore({ id: n.id })); },
  restore: async d => { S.notes.set(d.id, await api('PUT', 'notes/' + d.id, { deleted: false })); await refresh(); $('dlg').close(); await open(d.id); },
  purge: async (d, b) => { if (b.dataset.sure) { await api('DELETE', 'notes/' + d.id); S.notes.delete(d.id); dlgTrash(); } else { b.dataset.sure = 1; b.textContent = 'Bấm lần nữa để xóa hẳn'; b.style.color = 'var(--red)'; } },
  paper: d => { change(note(), { paper: d.v }); drawPage(); $('menu').hidden = false; }, color: d => { change(note(), { color: d.v }); drawPage(); drawSide(); }, size: d => setting('size', +d.v),
  ask: d => doAsk(d.v), cmd: d => talk({ kind: 'cmd', cmd: +d.id, sel: picked() }), 'cmd-edit': d => dlgCmd(S.commands.find(c => c.id === +d.id)), 'cmd-x': async d => { S.commands = await api('DELETE', 'commands/' + d.id); dlgCmd(); drawAI(); },
  skip: async () => { const r = await api('POST', 'pend/' + S.cur, {}); S.pend = r.pend; drawAI(); }, unquote: () => { S.quote = ''; drawAI(); }, sel: d => selAct(d.v),
  retry: () => talk(S.err.q), stop: () => S.jobs[S.cur]?.ctl.abort(), 'job-stop': () => S.jobs[S.cur]?.ctl.abort(),
  add: (d, b) => { append(S.cur, msgOf(d).content); b.textContent = 'Đã thêm'; b.disabled = true; }, copy: async (d, b) => { await navigator.clipboard.writeText(msgOf(d).content); b.textContent = 'Đã chép'; },
  replace: (d, b) => { const m = msgOf(d), n = note(), i = n.body.indexOf(m.replace); if (i < 0) { append(n.id, m.content); toast('Đoạn gốc đã đổi nên bản mới được thêm ở cuối.'); } else if (!S.viewing) { put(m.content, i, i + m.replace.length); } else { change(n, { body: n.body.slice(0, i) + m.content + n.body.slice(i + m.replace.length) }); drawBody(); } b.textContent = 'Đã thay'; b.disabled = true; },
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
const refresh = async () => Object.assign(S, await api('GET', 'extras')), latest = () => alive().sort((a, b) => b.updated - a.updated)[0]?.id || null;
document.addEventListener('mousedown', e => { if (e.target.closest('#pop')) e.preventDefault(); else if (!e.target.closest('#sheet')) hidePop(); });
document.addEventListener('click', e => {
  const f = e.target.closest('[data-f]'); if (f) return format(f.dataset.f);
  const b = e.target.closest('[data-act]'), inMenu = e.target.closest('#menu'); if (!inMenu || !['paper', 'color', 'size'].includes(b?.dataset.act)) $('menu').hidden = true;
  if (b && !b.disabled) tried(async () => { await act[b.dataset.act](b.dataset, b); if (inMenu && ['paper', 'color', 'size'].includes(b.dataset.act)) lookMenu(document.querySelector('[data-act=look]')); });
});
document.addEventListener('submit', e => { e.preventDefault(); const f = e.target, v = Object.fromEntries(new FormData(f)); tried(async () => {
  if (f.id === 'form') { if (S.jobs[S.cur]) return S.jobs[S.cur].ctl.abort(); const t = $('say').value.trim(); if (!t) return; $('say').value = ''; grow(); const sel = S.quote; S.quote = ''; return talk({ kind: 'chat', text: t, sel }); }
  if (f.id === 'cmdform') { S.commands = await api(f.dataset.id ? 'PUT' : 'POST', 'commands' + (f.dataset.id ? '/' + f.dataset.id : ''), v); $('dlg').close(); setTab('chat'); }
  if (f.id === 'cardform') { Object.assign(S, await api('POST', 'cards', { ...v, note: S.cur })); drawSide(); drawCards(); $('cardform').front.focus(); }
  if (f.id === 'pasteform') { $('dlg').close(); const n = await create({ title: v.title.trim() || v.text.trim().split('\n')[0].replace(/^#+\s*/, '').slice(0, 70), body: v.text }); pane('note'); if (v.tidy) await tidy(n.id); }
  if (f.id === 'linkform') { const b = f.querySelector('.main'), er = f.querySelector('.err'); b.disabled = true; b.textContent = 'Đang lấy…'; er.hidden = true; try { const r = await api('POST', 'link', { url: v.url }); $('dlg').close(); const n = await create({ title: r.title.slice(0, 120), body: r.text }); pane('note'); if (v.tidy) await tidy(n.id); } catch (x) { er.textContent = x.message; er.hidden = false; b.disabled = false; b.textContent = 'Lấy nội dung'; } }
}); });
$('dlg').addEventListener('change', e => { const k = e.target.dataset.set; if (k) tried(() => setting(k, k === 'size' ? +e.target.value : e.target.value)); });
const grow = () => { const s = $('say'); s.style.height = 'auto'; s.style.height = Math.min(180, s.scrollHeight + 2) + 'px'; };
$('say').addEventListener('input', grow); $('say').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!S.jobs[S.cur]) $('form').requestSubmit(); } });
$('find').addEventListener('input', drawSide); $('find').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing && $('find').value.trim()) $('list').querySelector('button')?.click(); });
$('view').addEventListener('click', e => { const v = e.target.closest('.veil'); if (v) unveil(v); }); $('view').addEventListener('keydown', e => { if (e.target.classList.contains('veil') && [' ', 'Enter'].includes(e.key)) { e.preventDefault(); unveil(e.target); } });
for (const i of ['scope', 'level', 'web']) $(i).addEventListener('change', e => tried(() => setting(i, i === 'web' ? e.target.checked : e.target.value)));
document.addEventListener('keydown', e => {
  if (S.study) {   // đang ôn thì chỉ nhận phím của lượt ôn
    if (e.key === 'Escape') return endStudy(); if (e.repeat || e.ctrlKey || e.altKey || e.metaKey) return;
    if ([' ', 'Enter'].includes(e.key) && !e.target.closest('button')) { e.preventDefault(); return flip(); }
    const g = (S.study.practice ? { 1: 0, 2: 2 } : { 1: 0, 2: 1, 3: 2 })[e.key]; if (g !== undefined) tried(() => rate(g)); return;
  }
  if (e.key === 'Escape') { hidePop(); $('menu').hidden = true; document.body.classList.remove('open'); }
  const k = e.key.toLowerCase(); if (e.altKey && !e.ctrlKey && k === 'n') { e.preventDefault(); dlgNew(); } if (e.altKey && !e.ctrlKey && k === 'h' && !$('dlg').open) { e.preventDefault(); act.today(); }
  if (!e.ctrlKey && !e.metaKey || e.altKey || $('dlg').open) return;
  if (k === 'k') { e.preventDefault(); document.body.classList.add('open'); $('find').focus(); $('find').select(); } if (k === 'e' && note() && !S.home) { e.preventDefault(); act.view(); } if (k === '\\') { e.preventDefault(); act.solo(); } if (k === 'j') { e.preventDefault(); setTab('chat'); pane('ai'); $('say').focus(); } if (k === 's') { e.preventDefault(); flush(); }
});

/* ---------- Khởi động ---------- */
const es = new EventSource('/api/alive'); let off; es.onopen = () => { clearTimeout(off); if (dirty.size) flush(); }; es.onerror = () => { clearTimeout(off); off = setTimeout(() => stat('SelfNote đã tắt. Mở lại app để tiếp tục.', true), 5000); };
await tried(async () => {
  const d = await api('GET', 'state'); S.notes = new Map(d.notes.map(n => [n.id, n])); Object.assign(S, { commands: d.commands, settings: d.settings, mistakes: d.mistakes, cards: d.cards, data: d.data });
  $('scope').value = d.settings.scope || 'note'; $('level').value = d.settings.level || 'vua'; $('web').checked = !!d.settings.web;
  let last; try { last = localStorage.cur; document.body.classList.toggle('solo', !!localStorage.solo); } catch {} pane('note'); await open(S.notes.get(last) && !S.notes.get(last).deleted ? last : latest()); if (!alive().length) dlgNew();
});
tried(async () => { S.claude = await api('GET', 'claude'); drawHealth(); });
