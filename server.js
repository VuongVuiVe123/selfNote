// Máy chủ nhỏ chạy trên chính máy này (127.0.0.1), không cần cài thêm thư viện.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID, createHash } from 'node:crypto';

process.removeAllListeners('warning');
const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 13)) { console.error(`SelfNote cần Node.js 22.13 trở lên (máy đang có ${process.versions.node}). Tải tại https://nodejs.org`); process.exit(1); }

const PORT = +process.env.SELFNOTE_PORT || 4317, URL0 = `http://localhost:${PORT}`;
const PUB = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');

function openWindow() {
  if (process.env.SELFNOTE_NO_OPEN) return;
  const go = (c, a) => { const p = spawn(c, a, { stdio: 'ignore', detached: true, windowsHide: true }); p.on('error', () => console.log('Mở trình duyệt tại', URL0)); p.unref(); };
  if (process.platform === 'win32') {
    const edge = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean).map(d => path.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')).find(f => fs.existsSync(f));
    edge ? go(edge, [`--app=${URL0}`]) : go('cmd', ['/c', 'start', '', URL0]);
  } else go(process.platform === 'darwin' ? 'open' : 'xdg-open', [URL0]);
}

// Đang chạy sẵn thì chỉ mở thêm cửa sổ
const running = await fetch(`http://127.0.0.1:${PORT}/api/ping`, { headers: { host: `localhost:${PORT}` }, signal: AbortSignal.timeout(1500) }).then(r => r.text()).catch(() => null);
if (running === 'selfnote') { openWindow(); setTimeout(() => process.exit(0), 500); await new Promise(() => {}); }

const { all, get, run, db, DATA, FILES } = await import('./db.js');
const { ask, status } = await import('./claude.js');
const { JOB, EDIT, MCQ, CARDS, READ, LEVEL } = await import('./prompts.js');
const { docx, pptx, web } = await import('./extract.js');

/* ---------- Tiện ích ---------- */
const TYPE = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.pdf': 'application/pdf', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
const bad = (message, status = 400) => Object.assign(new Error(message), { status });
const send = (res, data, code = 200) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(data)); };
const file = (res, f, extra = {}) => { const s = fs.statSync(f, { throwIfNoEntry: false }); if (!s?.isFile()) throw bad('Không có trang này.', 404);
  const t = TYPE[path.extname(f).toLowerCase()] || 'application/octet-stream';
  res.writeHead(200, { 'content-type': /^text|manifest/.test(t) ? t + '; charset=utf-8' : t, 'content-length': s.size, 'cache-control': 'no-cache', ...extra }); fs.createReadStream(f).pipe(res); };
function body(req, max = 5e6) { return new Promise((ok, no) => { const b = []; let n = 0; req.on('data', d => { n += d.length; if (n > max) { no(bad('File quá lớn.', 413)); req.destroy(); } else b.push(d); }); req.on('end', () => ok(Buffer.concat(b))); req.on('error', no); }); }
const json = async req => { try { return JSON.parse((await body(req)).toString('utf8')) || {}; } catch (e) { throw e.status ? e : bad('Dữ liệu không hợp lệ.'); } };
const str = (v, max) => String(v ?? '').slice(0, max);
const note = id => get('SELECT * FROM notes WHERE id=?', id) || (() => { throw bad('Không còn ghi chú này.', 404); })();
const msg = m => ({ id: m.id, role: m.role, content: m.content, created: m.created, ...JSON.parse(m.meta) });
const addMsg = (id, role, content, meta = {}) => { const created = Date.now(); const r = run('INSERT INTO msgs(note_id,role,content,meta,created) VALUES(?,?,?,?,?)', id, role, content, JSON.stringify(meta), created); return { id: Number(r.lastInsertRowid), role, content, created, ...meta }; };
const settings = () => Object.fromEntries(all('SELECT key,value FROM settings').map(r => [r.key, JSON.parse(r.value)]));
const pub = n => ({ id: n.id, title: n.title, subject: n.subject, tags: n.tags, body: n.body, paper: n.paper, color: n.color, pinned: n.pinned, created: n.created, updated: n.updated, deleted: n.deleted });
const ALIVE = 'note_id IN (SELECT id FROM notes WHERE deleted IS NULL)';

/* ---------- Hỏi Claude ---------- */
const busy = new Set();
function context(n, scope) {
  let left = 120000, cut = false; const clip = s => { if (s.length > left) { s = s.slice(0, left); cut = true; } left -= s.length; return s; };
  const at = s => str(s, 200).replace(/["<>]/g, ' ');
  let t = `<ghi_chu mon="${at(n.subject)}" chu_de="${at(n.title)}">\n${clip(n.body) || '(chưa viết gì)'}\n</ghi_chu>`;
  if (scope !== 'note') {
    const more = scope === 'subject' ? all('SELECT * FROM notes WHERE deleted IS NULL AND id<>? AND subject=? ORDER BY updated DESC', n.id, n.subject) : all('SELECT * FROM notes WHERE deleted IS NULL AND id<>? ORDER BY updated DESC', n.id);
    for (const m of more) { if (!m.body.trim()) continue; if (left <= 0) { cut = true; break; } t += `\n<ghi_chu_khac mon="${at(m.subject)}" chu_de="${at(m.title)}">\n${clip(m.body)}\n</ghi_chu_khac>`; }
    t += '\nKhi dùng ý từ ghi chú khác, nói rõ nó nằm ở ghi chú nào.';
  }
  return { t, cut };
}
const history = (id, last) => all('SELECT role,content FROM msgs WHERE note_id=? AND id<? ORDER BY id DESC LIMIT 12', id, last).reverse().map(m => (m.role === 'user' ? 'Người học: ' : 'Bạn: ') + m.content.slice(0, 3000)).join('\n\n');

/** Trò chuyện nối tiếp: mỗi ghi chú một phiên Claude Code, mất phiên thì dựng lại từ SQLite. */
async function talk(n, job, o, beforeId) {
  const { t, cut } = context(n, o.scope), hash = createHash('sha1').update(t).digest('hex');
  const build = fresh => `${fresh || n.seen !== hash ? t : '(Ghi chú không đổi so với lần trước.)'}${fresh ? `\n\n<lich_su>\n${history(n.id, beforeId) || '(chưa có)'}\n</lich_su>` : ''}\n\nMức trình bày: ${LEVEL[o.level] || LEVEL.vua}\n\nVIỆC CẦN LÀM:\n${job}`;
  const opt = { keep: true, model: o.model, web: o.web, signal: o.signal, onText: o.onText };
  let r;
  try { r = await ask({ ...opt, prompt: build(!n.session), session: n.session }); }
  catch (e) { if (e.code !== 'nosession') throw e; r = await ask({ ...opt, prompt: build(true) }); }
  run('UPDATE notes SET session=?, seen=? WHERE id=?', r.session || null, hash, n.id);
  return { text: r.text, cut };
}
const alone = (n, job, o) => { const { t, cut } = context(n, 'note'); return ask({ prompt: `${t}\n\nVIỆC CẦN LÀM:\n${job}`, model: o.model, signal: o.signal, onText: o.onText }).then(r => ({ text: r.text, cut })); };
function list(text) { try { const a = JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)); if (Array.isArray(a)) return a; } catch {} throw Object.assign(new Error('Claude trả về chưa đúng dạng. Thử lại lần nữa nhé.'), { code: 'format' }); }

const LABEL = { explain: ['Giải thích ghi chú này', 'Giải thích đoạn này'], example: ['Cho ví dụ', 'Cho ví dụ về đoạn này'], summary: ['Tóm tắt ghi chú này', 'Tóm tắt đoạn này'], gaps: ['Soát lỗi và chỗ thiếu', ''], quiz: ['Hỏi mình một câu', ''] };
async function answer(q, o, emit) {
  const n = note(q.note), sel = str(q.sel, 100000).trim(), text = str(q.text, 20000).trim();
  const pend = n.pend ? JSON.parse(n.pend) : null;
  const setPend = p => run('UPDATE notes SET pend=? WHERE id=?', p ? JSON.stringify(p) : null, n.id);
  if (q.kind === 'mcq') {
    const r = await alone(n, MCQ(Math.min(15, Math.max(3, +q.n || 5))), { ...o, onText: null });
    const items = list(r.text).filter(x => x && typeof x.q === 'string' && Array.isArray(x.a) && x.a.length > 1 && Number.isInteger(x.d) && x.a[x.d] !== undefined).map(x => { const a = x.a.map((t, i) => ({ t: String(t), ok: i === x.d })); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return { q: x.q, a, why: String(x.why || '') }; });
    if (!items.length) list('');
    return { items };
  }
  if (q.kind === 'cards') {
    const r = await alone(n, CARDS(12, sel), { ...o, onText: null }), have = new Set(all('SELECT front FROM cards WHERE note_id=?', n.id).map(c => c.front));
    const items = list(r.text).filter(c => c?.f && c?.b && !have.has(String(c.f)));
    for (const c of items) run('INSERT INTO cards(note_id,front,back,due) VALUES(?,?,?,?)', n.id, String(c.f), String(c.b), Date.now());
    return { added: items.length };
  }
  if (q.kind === 'read') {
    const id = path.basename(str(q.file, 60)), dir = path.join(FILES, id), name = UID.test(id) && fs.existsSync(dir) && fs.readdirSync(dir)[0];
    if (!name) throw bad('Không thấy file đã tải lên.', 404);
    return { text: (await ask({ prompt: READ(name), readDir: dir, model: o.model, signal: o.signal, onText: o.onText })).text };
  }
  if (q.kind === 'edit') {
    const e = EDIT[q.how]; if (!e || !sel) throw bad('Chưa chọn đoạn nào.'); if (String(q.sel).trim().length > 100000) throw bad('Đoạn này quá dài để viết lại một lần. Chọn từng phần nhỏ hơn.');
    const u = q.quiet ? null : addMsg(n.id, 'user', e[0], { sel }); if (u) emit({ t: 'msg', msg: u });
    const r = await ask({ prompt: `${e[1]}\n<doan_chon>\n${sel}\n</doan_chon>`, model: o.model, signal: o.signal, onText: o.onText });
    return q.quiet ? { text: r.text } : { msg: addMsg(n.id, 'assistant', r.text, { replace: sel }) };
  }
  // Các kiểu trò chuyện
  let job, show = text, kind = q.kind;
  if (kind === 'chat') {
    if (!text) throw bad('Chưa nhập gì.');
    if (pend?.mode === 'quiz') { kind = 'grade'; job = JOB.grade({ q: pend.q, text }); }
    else if (pend?.mode === 'teach') { kind = 'teach'; job = JOB.teach({ text }); }
    else job = JOB.chat({ text, sel });
  } else if (kind === 'cmd') { const c = get('SELECT * FROM commands WHERE id=?', +q.cmd); if (!c) throw bad('Không còn lệnh này.', 404); job = JOB.cmd({ prompt: c.prompt, sel }); show = c.name; }
  else if (LABEL[kind]) { job = JOB[kind]({ sel }); show = LABEL[kind][sel && LABEL[kind][1] ? 1 : 0]; if (kind === 'quiz') setPend(null); }
  else throw bad('Không rõ yêu cầu.');
  let u;
  if (q.retry) u = get("SELECT * FROM msgs WHERE note_id=? AND role='user' ORDER BY id DESC LIMIT 1", n.id);
  if (!u) { u = addMsg(n.id, 'user', show, sel ? { sel } : {}); emit({ t: 'msg', msg: u }); }
  const r = await talk(n, job, o, u.id);
  let out = r.text, meta = {};
  if (kind === 'grade') {
    const m = out.match(/^\W*KETQUA:\s*(DUNG|GAN|SAI)\W*/); if (m) { meta.mark = m[1]; out = out.slice(m[0].length).trim(); }
    setPend(null);
    if (meta.mark === 'DUNG') run('DELETE FROM mistakes WHERE note_id=? AND q=?', n.id, pend.q); else if (meta.mark) miss(n.id, pend.q);
  }
  if (!out) throw Object.assign(new Error('Claude chưa trả lời gì.'), { code: 'failed' });
  if (kind === 'quiz') setPend({ mode: 'quiz', q: out });
  return { msg: addMsg(n.id, 'assistant', out, meta), cut: r.cut };
}
function miss(id, q) { const m = get('SELECT id FROM mistakes WHERE note_id=? AND q=?', id, q); m ? run('UPDATE mistakes SET miss=miss+1, at=? WHERE id=?', Date.now(), m.id) : run('INSERT INTO mistakes(note_id,q,at) VALUES(?,?,?)', id, q, Date.now()); }
const UID = /^[0-9a-f-]{36}$/;

/* ---------- Đường dẫn API ---------- */
const FIELDS = { title: 300, subject: 120, tags: 300, body: 2e6, paper: 20, color: 20 };
const extras = () => ({ mistakes: all(`SELECT * FROM mistakes WHERE ${ALIVE} ORDER BY at`), cards: all(`SELECT * FROM cards WHERE ${ALIVE} ORDER BY due`) });
const api = {
  'GET state': () => ({ notes: all('SELECT * FROM notes').map(pub), commands: all('SELECT * FROM commands ORDER BY id'), settings: settings(), data: DATA, ...extras() }),
  'GET extras': extras,
  'GET claude': () => status(),
  'POST notes': async (req) => { const b = await json(req), t = Date.now(), id = randomUUID(); run('INSERT INTO notes(id,title,subject,tags,body,paper,color,created,updated) VALUES(?,?,?,?,?,?,?,?,?)', id, ...Object.entries(FIELDS).map(([k, m]) => str(b[k], m)), t, t); return pub(note(id)); },
  'PUT notes': async (req, id) => { const b = await json(req), n = note(id); let edited = false;
    for (const [k, m] of Object.entries(FIELDS)) if (b[k] !== undefined) { const v = str(b[k], m); if (v !== n[k]) { run(`UPDATE notes SET ${k}=? WHERE id=?`, v, id); if (k === 'body' || k === 'title') edited = true; } }
    if (b.pinned !== undefined) run('UPDATE notes SET pinned=? WHERE id=?', b.pinned ? 1 : 0, id);
    if (b.deleted !== undefined) run('UPDATE notes SET deleted=? WHERE id=?', b.deleted ? Date.now() : null, id);
    if (edited) run('UPDATE notes SET updated=? WHERE id=?', Date.now(), id); return pub(note(id)); },
  'DELETE notes': (req, id) => { if (!note(id).deleted) throw bad('Chỉ xóa hẳn được ghi chú trong thùng rác.'); run('DELETE FROM notes WHERE id=?', id); return {}; },
  'GET chat': (req, id) => ({ msgs: all('SELECT * FROM (SELECT * FROM msgs WHERE note_id=? ORDER BY id DESC LIMIT 200) ORDER BY id', id).map(msg), pend: JSON.parse(note(id).pend || 'null') }),
  'DELETE chat': (req, id) => { run('DELETE FROM msgs WHERE note_id=?', id); run('UPDATE notes SET session=NULL, seen=NULL, pend=NULL WHERE id=?', id); return {}; },
  // Tin nhắn không cần gọi Claude: mời giảng lại, hỏi lại câu sai
  'POST pend': async (req, id) => { const b = await json(req); note(id);
    const p = b.mode === 'teach' ? { mode: 'teach' } : b.mode === 'quiz' ? { mode: 'quiz', q: str(b.q, 4000) } : null;
    run('UPDATE notes SET pend=? WHERE id=?', p ? JSON.stringify(p) : null, id);
    return { pend: p, msg: b.say ? addMsg(id, 'assistant', str(b.say, 4000)) : null }; },
  'POST mistakes': async (req) => { const b = await json(req); note(b.note); miss(b.note, str(b.q, 4000)); return extras(); },
  'DELETE mistakes': (req, id) => { run('DELETE FROM mistakes WHERE id=?', +id); return extras(); },
  'POST cards': async (req) => { const b = await json(req); note(b.note); const f = str(b.front, 2000).trim(), k = str(b.back, 4000).trim(); if (!f || !k) throw bad('Thẻ cần đủ hai mặt.'); run('INSERT INTO cards(note_id,front,back,due) VALUES(?,?,?,?)', b.note, f, k, Date.now()); return extras(); },
  // Hộp Leitner: nhớ thì lên hộp, giãn ngày ôn; quên thì về hộp đầu
  'PUT cards': async (req, id) => { const { grade } = await json(req), c = get('SELECT * FROM cards WHERE id=?', +id); if (!c) throw bad('Không còn thẻ này.', 404); const box = grade === 2 ? Math.min(6, c.box + 1) : grade === 1 ? Math.max(1, c.box) : 0; const days = [0, 1, 3, 7, 14, 30, 60][box]; run('UPDATE cards SET box=?, due=? WHERE id=?', box, Date.now() + (days ? days * 864e5 - 4 * 36e5 : 60e3), c.id); return extras(); },
  'DELETE cards': (req, id) => { run('DELETE FROM cards WHERE id=?', +id); return extras(); },
  'POST commands': async (req) => { const b = await json(req), n = str(b.name, 40).trim(), p = str(b.prompt, 4000).trim(); if (!n || !p) throw bad('Lệnh cần tên và nội dung.'); run('INSERT INTO commands(name,prompt) VALUES(?,?)', n, p); return all('SELECT * FROM commands ORDER BY id'); },
  'PUT commands': async (req, id) => { const b = await json(req), n = str(b.name, 40).trim(), p = str(b.prompt, 4000).trim(); if (!n || !p) throw bad('Lệnh cần tên và nội dung.'); run('UPDATE commands SET name=?,prompt=? WHERE id=?', n, p, +id); return all('SELECT * FROM commands ORDER BY id'); },
  'DELETE commands': (req, id) => { run('DELETE FROM commands WHERE id=?', +id); return all('SELECT * FROM commands ORDER BY id'); },
  'PUT settings': async (req) => { const b = await json(req); for (const [k, v] of Object.entries(b)) if (/^\w{1,30}$/.test(k)) run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, JSON.stringify(v)); return settings(); },
  'POST link': async (req) => { let u; try { u = new URL(str((await json(req)).url, 2000).trim()); } catch { throw bad('Link chưa đúng. Link cần bắt đầu bằng https://'); }
    if (!/^https?:$/.test(u.protocol)) throw bad('Chỉ đọc được link http hoặc https.');
    let r; try { r = await fetch(u, { headers: { 'user-agent': 'Mozilla/5.0 SelfNote', accept: 'text/html,text/plain' }, signal: AbortSignal.timeout(20000) }); } catch { throw bad('Không mở được trang này. Kiểm tra mạng hoặc link.'); }
    if (!r.ok) throw bad(`Trang web từ chối (mã ${r.status}). Thử chép chữ rồi dùng "Dán chữ".`);
    if (!/html|text\/plain/.test(r.headers.get('content-type') || '')) throw bad('Link này không phải trang chữ. Nếu là file thì tải về rồi dùng "Từ file".');
    const raw = (await r.text()).slice(0, 5e6), w = /html/.test(r.headers.get('content-type')) ? web(raw) : { title: '', text: raw };
    if (w.text.length < 80) throw bad('Trang này không có chữ để lấy (có thể cần đăng nhập). Thử chép chữ rồi dùng "Dán chữ".');
    return { title: w.title || u.hostname, text: `Nguồn: ${u.href}\n\n${w.text.slice(0, 3e5)}` }; },
  'POST file': async (req) => { let name; try { name = decodeURIComponent(req.headers['x-name'] || ''); } catch { throw bad('Tên file không hợp lệ.'); }
    const ext = path.extname(name).toLowerCase(), b = await body(req, 40e6); if (!b.length) throw bad('File trống.');
    if (ext === '.docx' || ext === '.pptx') { let t; try { t = (ext === '.docx' ? docx : pptx)(b); } catch { throw bad('Không đọc được file này, có thể file bị hỏng hoặc có mật khẩu.'); } if (!t) throw bad('File này không có chữ (có thể toàn ảnh). Lưu thành PDF rồi thử lại.'); return { text: t }; }
    if (!['.png', '.jpg', '.jpeg', '.webp', '.gif', '.pdf'].includes(ext)) throw bad('Chưa hỗ trợ loại file này. Dùng .md, .txt, .docx, .pptx, .pdf hoặc ảnh.');
    const id = randomUUID(); fs.mkdirSync(path.join(FILES, id)); fs.writeFileSync(path.join(FILES, id, 'tep' + ext), b); return { file: id, url: `/files/${id}/tep${ext}`, image: ext !== '.pdf' }; }
};

const alive = new Set(); let quit;
function watch() { clearTimeout(quit); if (!alive.size && !busy.size && !process.env.SELFNOTE_STAY) quit = setTimeout(() => { try { db.close(); } catch {} process.exit(0); }, 5 * 60e3); }

const server = http.createServer(async (req, res) => {
  try {
    // Chỉ nhận yêu cầu từ chính SelfNote, chặn trang web khác gọi vào máy bạn
    if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) throw bad('Bị chặn.', 403);
    const site = req.headers['sec-fetch-site'], o = req.headers.origin;
    const u = new URL(req.url, URL0), p = decodeURIComponent(u.pathname);
    if (p === '/api/ping') return res.end('selfnote');
    res.setHeader('x-content-type-options', 'nosniff'); res.setHeader('referrer-policy', 'no-referrer');
    if (p.startsWith('/api/') || p.startsWith('/files/')) {
      if (site && !['same-origin', 'none'].includes(site)) throw bad('Bị chặn.', 403);
      if (o && o !== `http://${req.headers.host}`) throw bad('Bị chặn.', 403);
      if (req.method !== 'GET' && req.headers['x-selfnote'] !== '1') throw bad('Bị chặn.', 403);
    }
    if (p === '/api/alive') { res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' }); res.write('retry: 2000\n\n'); alive.add(res); watch(); const t = setInterval(() => res.write(':\n\n'), 25000); res.on('close', () => { clearInterval(t); alive.delete(res); watch(); }); return; }
    if (p === '/api/ask' && req.method === 'POST') {
      const q = await json(req), key = q.note || 'read'; if (busy.has(key)) throw bad('Claude đang trả lời ở ghi chú này rồi.', 409);
      const ctl = new AbortController(), emit = d => res.writableEnded || res.write(JSON.stringify(d) + '\n');
      busy.add(key); res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'cache-control': 'no-store' });
      res.on('close', () => { if (!res.writableEnded) ctl.abort(); });
      try { const r = await answer(q, { scope: ['subject', 'all'].includes(q.scope) ? q.scope : 'note', level: q.level, web: !!q.web, model: settings().model, signal: ctl.signal, onText: (d, reset) => emit(reset ? { t: 'reset' } : { t: 'text', d }) }, emit);
        emit({ t: 'done', ...r, pend: q.note ? JSON.parse(note(q.note).pend || 'null') : null, ...(['read', 'edit'].includes(q.kind) ? {} : extras()) });
      } catch (e) { if (!e.code && !e.status) console.error(e); emit({ t: 'error', code: e.code || 'bad', message: e.code || e.status ? e.message : 'Có lỗi trong app. Xem cửa sổ máy chủ để biết chi tiết.' }); }
      finally { busy.delete(key); watch(); res.end(); }
      return;
    }
    if (p.startsWith('/api/')) { const [, , name, id] = p.split('/'), f = Object.hasOwn(api, `${req.method} ${name}`) && api[`${req.method} ${name}`]; if (!f) throw bad('Không có đường dẫn này.', 404); return send(res, await f(req, id)); }
    if (req.method !== 'GET') throw bad('Không hỗ trợ.', 405);
    if (p.startsWith('/files/')) { const m = p.match(/^\/files\/([0-9a-f-]{36})\/(tep\.(png|jpe?g|webp|gif|pdf))$/); if (!m) throw bad('Không có file này.', 404); return file(res, path.join(FILES, m[1], m[2])); }
    const f = path.normalize(path.join(PUB, p === '/' ? 'index.html' : p)); if (!f.startsWith(PUB + path.sep)) throw bad('Bị chặn.', 403);
    file(res, f, { 'content-security-policy': CSP });
  } catch (e) { if (!e.status) console.error(e); if (res.headersSent) return res.end(); send(res, { error: e.status ? e.message : 'Có lỗi trong app.' }, e.status || 500); }
});
server.on('error', e => { console.error(e.code === 'EADDRINUSE' ? `Cổng ${PORT} đang bị chương trình khác dùng. Đổi cổng: set SELFNOTE_PORT=4400` : e.message); process.exit(1); });
server.listen(PORT, '127.0.0.1', () => { console.log(`SelfNote đang chạy tại ${URL0}\nDữ liệu nằm ở ${DATA}\nĐóng cửa sổ này là tắt app. App cũng tự tắt sau 5 phút không dùng.`); openWindow(); watch(); });
