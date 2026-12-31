// Gọi Claude Code ở chế độ không tương tác (claude -p) bằng tài khoản đã đăng nhập trên máy.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { DATA, WORK } from './db.js';
import { SYSTEM } from './prompts.js';

const WIN = process.platform === 'win32';
const SYS = path.join(DATA, 'system-prompt.txt');
fs.writeFileSync(SYS, SYSTEM);

function find() {
  if (process.env.SELFNOTE_CLAUDE) return process.env.SELFNOTE_CLAUDE;
  const dirs = (process.env.PATH || '').split(path.delimiter).filter(Boolean).map(d => d.replace(/^"|"$/g, ''));
  dirs.push(path.join(os.homedir(), '.local', 'bin'));
  if (WIN && process.env.APPDATA) dirs.push(path.join(process.env.APPDATA, 'npm'));
  for (const n of WIN ? ['claude.exe', 'claude.cmd'] : ['claude']) for (const d of dirs) {
    const f = path.join(d, n);
    if (!fs.existsSync(f)) continue;
    if (n === 'claude.cmd') {           // bản cài bằng npm: gọi thẳng chương trình thật, tránh đi qua cmd.exe
      const pkg = path.join(d, 'node_modules', '@anthropic-ai', 'claude-code');
      for (const x of ['bin/claude.exe', 'cli.js']) if (fs.existsSync(path.join(pkg, x))) return path.join(pkg, x);
    }
    return f;
  }
  return null;
}

let bin = null, flags = '';
const viaShell = () => WIN && /\.(cmd|bat)$/i.test(bin);
const viaNode = () => /\.m?js$/i.test(bin);
function env() {
  const e = { ...process.env };
  // Có API key trong máy thì Claude Code sẽ tính tiền theo key thay vì dùng gói. Mặc định bỏ qua key.
  if (!process.env.SELFNOTE_USE_API_KEY) { delete e.ANTHROPIC_API_KEY; }
  delete e.CLAUDECODE;
  return e;
}
const quote = a => a === '' || /[\s&()^|<>"]/.test(a) ? `"${a.replace(/"/g, '')}"` : a;
const cmd = args => viaNode() ? [process.execPath, [bin, ...args]] : viaShell() ? [quote(bin), args.map(quote)] : [bin, args];
const once = args => { const [c, a] = cmd(args); return execFileSync(c, a, { env: env(), cwd: WORK, encoding: 'utf8', timeout: 20000, shell: viaShell(), windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] }); };

// Trạng thái: missing (chưa cài) | login (chưa đăng nhập) | ok
export function status() {
  bin = find();
  if (!bin) return { state: 'missing' };
  let version = '';
  try { version = once(['--version']).trim(); if (!flags) flags = once(['--help']); } catch { return { state: 'missing' }; }
  try { const s = JSON.parse(once(['auth', 'status'])); return { state: s.loggedIn ? 'ok' : 'login', version }; }
  catch (e) { try { return { state: JSON.parse(e.stdout).loggedIn ? 'ok' : 'login', version }; } catch { return { state: 'ok', version }; } }
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const fail = (code, message) => Object.assign(new Error(message), { code });

/** Chạy một lượt. Trả về {text, session}. onText nhận phần chữ mới. */
export function ask({ prompt, session, keep, model, web, readDir, slow, signal, onText }) {
  return new Promise((resolve, reject) => {
    if (!bin && status().state === 'missing') return reject(fail('missing', 'Chưa tìm thấy Claude Code trên máy.'));
    const a = ['-p', '--output-format', 'stream-json', '--verbose', '--include-partial-messages', '--strict-mcp-config', '--system-prompt-file', SYS];
    if (flags.includes('--restricted')) a.push('--restricted');       // không chạy lệnh, chỉ đọc trong thư mục được chỉ định
    a.push('--tools', readDir ? 'Read' : web ? 'WebSearch' : '');
    if (web && !readDir) a.push('--allowedTools', 'WebSearch');
    if (/^[a-z0-9.-]{2,60}$/i.test(model || '')) a.push('--model', model);
    if (session && UUID.test(session)) a.push('--resume', session);
    if (!keep) a.push('--no-session-persistence');
    const [c, args] = cmd(a);
    const p = spawn(c, args, { cwd: readDir || WORK, env: env(), shell: viaShell(), windowsHide: true });
    let buf = '', err = '', text = '', result = null, over = false;
    const stop = () => { if (WIN) { try { execFileSync('taskkill', ['/pid', String(p.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch {} } else p.kill(); };
    const end = f => { if (over) return; over = true; clearTimeout(timer); signal?.removeEventListener('abort', onAbort); f(); };
    const onAbort = () => { stop(); end(() => reject(fail('aborted', 'Đã dừng.'))); };
    const timer = setTimeout(() => { stop(); end(() => reject(fail('timeout', 'Claude trả lời quá lâu nên app đã dừng.'))); }, readDir || slow ? 15 * 60e3 : 5 * 60e3);
    if (signal?.aborted) return onAbort();
    signal?.addEventListener('abort', onAbort);
    p.on('error', () => end(() => reject(fail('missing', 'Không mở được Claude Code.'))));
    p.stdin.on('error', () => {});
    p.stdout.setEncoding('utf8'); p.stderr.setEncoding('utf8');
    p.stderr.on('data', d => { err = (err + d).slice(-4000); });
    p.stdout.on('data', d => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        let e; try { e = JSON.parse(line); } catch { continue; }
        if (e.type === 'stream_event' && !e.parent_tool_use_id) {
          const v = e.event;
          if (v?.type === 'message_start') { text = ''; onText?.('', true); }     // lượt mới (sau khi đọc file, tra web)
          if (v?.delta?.type === 'text_delta') { text += v.delta.text; onText?.(v.delta.text); }
        } else if (e.type === 'result') result = e;
      }
    });
    p.on('close', () => end(() => {
      const msg = String(result?.result || '') + ' ' + err;
      if (result && !result.is_error) return resolve({ text: String(result.result || text).trim(), session: result.session_id });
      if (/no conversation found/i.test(msg)) return reject(fail('nosession', 'Không còn phiên cũ.'));
      if (/sign(ed)? in|log ?in|authenticat|oauth|401/i.test(msg)) return reject(fail('login', 'Claude Code chưa đăng nhập.'));
      if (/limit|429|overloaded/i.test(msg)) return reject(fail('limit', 'Đã chạm giới hạn của gói hoặc Claude đang bận. ' + String(result?.result || '').slice(0, 200)));
      reject(fail('failed', 'Claude Code báo lỗi: ' + (String(result?.result || '') || err || 'không rõ nguyên nhân').trim().slice(0, 300)));
    }));
    p.stdin.end(prompt);
  });
}
