// Lưu trữ: một file SQLite trong thư mục người dùng, tách khỏi thư mục code
// để cập nhật app không đụng tới ghi chú.
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

export const DATA = process.env.SELFNOTE_DATA || path.join(os.homedir(), 'SelfNote-data');
export const FILES = path.join(DATA, 'files');
export const WORK = path.join(DATA, 'work');       // thư mục trống để Claude Code chạy trong đó
const BACKUP = path.join(DATA, 'backup');
for (const d of [DATA, FILES, WORK, BACKUP]) fs.mkdirSync(d, { recursive: true });

export const db = new DatabaseSync(path.join(DATA, 'selfnote.db'));
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS notes(
  id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', subject TEXT NOT NULL DEFAULT '',
  tags TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '',
  paper TEXT NOT NULL DEFAULT '', color TEXT NOT NULL DEFAULT '', pinned INTEGER NOT NULL DEFAULT 0,
  session TEXT, seen TEXT, pend TEXT,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, deleted INTEGER);
CREATE TABLE IF NOT EXISTS msgs(
  id INTEGER PRIMARY KEY, note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  role TEXT NOT NULL, content TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS msgs_note ON msgs(note_id, id);
CREATE TABLE IF NOT EXISTS mistakes(
  id INTEGER PRIMARY KEY, note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  q TEXT NOT NULL, miss INTEGER NOT NULL DEFAULT 1, at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS cards(
  id INTEGER PRIMARY KEY, note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  front TEXT NOT NULL, back TEXT NOT NULL, box INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sections(name TEXT PRIMARY KEY, color TEXT NOT NULL DEFAULT '', pos INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS docs(
  id TEXT PRIMARY KEY, name TEXT NOT NULL, ext TEXT NOT NULL, subject TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL DEFAULT '', size INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, deleted INTEGER);
CREATE TABLE IF NOT EXISTS outs(
  id INTEGER PRIMARY KEY, note_id TEXT NOT NULL REFERENCES notes(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, title TEXT NOT NULL, data TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS commands(id INTEGER PRIMARY KEY, name TEXT NOT NULL, prompt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

const cache = new Map();
const q = sql => cache.get(sql) || (cache.set(sql, db.prepare(sql)), cache.get(sql));
export const all = (sql, ...p) => q(sql).all(...p);
export const get = (sql, ...p) => q(sql).get(...p);
export const run = (sql, ...p) => q(sql).run(...p);

/** Mục (môn học) có bảng riêng để giữ được màu, thứ tự và cả mục đang trống. Ghi chú chỉ ghi tên mục. */
const TINT = ['xanh', 'la', 'cam', 'do'];
export function section(name, color) {
  if (!name || get('SELECT 1 FROM sections WHERE name=?', name)) return;
  const { n, p } = get('SELECT COUNT(*) n, COALESCE(MAX(pos),0) p FROM sections'); run('INSERT INTO sections(name,color,pos) VALUES(?,?,?)', name, color || TINT[n % TINT.length], p + 1);
}
run('UPDATE notes SET subject=trim(subject) WHERE subject<>trim(subject)');
for (const r of all('SELECT DISTINCT subject FROM notes WHERE deleted IS NULL ORDER BY subject')) section(r.subject);

/** Xóa hẳn tài liệu. Ghi chú nào còn dùng ảnh lấy từ file đó thì giữ file lại. */
export function dropDoc(id) {
  run('DELETE FROM docs WHERE id=?', id);
  if (/^[0-9a-f-]{36}$/.test(id) && !get('SELECT 1 FROM notes WHERE instr(body,?)', `/files/${id}/`)) fs.rmSync(path.join(FILES, id), { recursive: true, force: true });
}

// Ghi chú và tài liệu trong thùng rác quá 30 ngày thì xóa hẳn
const OLD = Date.now() - 30 * 864e5;
run('DELETE FROM notes WHERE deleted IS NOT NULL AND deleted < ?', OLD);
for (const d of all('SELECT id FROM docs WHERE deleted IS NOT NULL AND deleted < ?', OLD)) try { dropDoc(d.id); } catch (e) { console.error('Chưa xóa được tài liệu:', e.message); }

// Mỗi ngày một bản sao, giữ 7 bản gần nhất
try {
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  const f = path.join(BACKUP, `selfnote-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.db`);
  if (!fs.existsSync(f)) db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`);
  const old = fs.readdirSync(BACKUP).filter(x => /^selfnote-[\d-]+\.db$/.test(x)).sort().slice(0, -7);
  for (const x of old) fs.unlinkSync(path.join(BACKUP, x));
} catch (e) { console.error('Chưa sao lưu được:', e.message); }
