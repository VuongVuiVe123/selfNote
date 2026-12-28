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
CREATE TABLE IF NOT EXISTS commands(id INTEGER PRIMARY KEY, name TEXT NOT NULL, prompt TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`);

const cache = new Map();
const q = sql => cache.get(sql) || (cache.set(sql, db.prepare(sql)), cache.get(sql));
export const all = (sql, ...p) => q(sql).all(...p);
export const get = (sql, ...p) => q(sql).get(...p);
export const run = (sql, ...p) => q(sql).run(...p);

// Ghi chú trong thùng rác quá 30 ngày thì xóa hẳn
run('DELETE FROM notes WHERE deleted IS NOT NULL AND deleted < ?', Date.now() - 30 * 864e5);

// Mỗi ngày một bản sao, giữ 7 bản gần nhất
try {
  const d = new Date(), pad = n => String(n).padStart(2, '0');
  const f = path.join(BACKUP, `selfnote-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.db`);
  if (!fs.existsSync(f)) db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`);
  const old = fs.readdirSync(BACKUP).filter(x => /^selfnote-[\d-]+\.db$/.test(x)).sort().slice(0, -7);
  for (const x of old) fs.unlinkSync(path.join(BACKUP, x));
} catch (e) { console.error('Chưa sao lưu được:', e.message); }
