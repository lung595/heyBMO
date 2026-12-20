// Copy text to the Wayland clipboard (/export, the dictation key). wl-copy stays in the background to serve it: only
// its own exit is awaited. The text goes on stdin. Resolves to an error message, or '' when copied.
import { spawn } from 'node:child_process';
import { exec } from '../../shared/exec.ts';

export function copyText(text: string): Promise<string> {
  return new Promise((done) => {
    const p = spawn('wl-copy', [], { stdio: ['pipe', 'ignore', 'ignore'] });
    p.on('error', () => done('wl-copy is missing: install wl-clipboard'));
    p.on('exit', (code) => done(code ? 'wl-copy failed' : ''));
    p.stdin.on('error', () => {});
    p.stdin.end(text);
  });
}

// shortcut: known terminals by their app id, where a paste is Ctrl+Shift+V (Ctrl+V types ^V); another terminal gets
// Ctrl+V until it is added here
const TERMINALS =
  /kitty|foot|alacritty|ghostty|wezterm|konsole|terminal|ptyxis|tilix|terminator|xterm|rio|warp|blackbox/i;
export const isTerminal = (appId: string) => TERMINALS.test(appId);

// The dictation key's words, where the cursor is: Wayland lets no app type into another without a virtual keyboard,
// and DMS ships one for its clipboard. So the text is copied, then DMS sends the paste keys to the focused window
// (niri says which app it is). The text stays in the clipboard, to paste again if the window refused it.
export async function pasteText(text: string): Promise<string> {
  const copied = await copyText(text);
  if (copied) return copied;
  const focused = await exec('niri', ['msg', '--json', 'focused-window'], { timeout: 2000 });
  let appId = '';
  try {
    appId = String(JSON.parse(focused.out)?.app_id ?? '');
  } catch {}
  const r = await exec('dms', ['clipboard', 'send-paste', ...(isTerminal(appId) ? ['--shift'] : [])], {
    timeout: 5000,
  });
  return r.code ? `dms clipboard send-paste failed: ${(r.err || r.out).trim() || r.code}` : '';
}
