// What is playing, through media-helper.ps1 (Windows' system media sessions are WinRT, reachable
// from PowerShell but not from koffi). The helper is started on first use and kept running;
// requests go one at a time and each gets exactly one JSON line back.
const { spawn } = require('child_process');
const path = require('path');

const TIMEOUT_MS = 6000; // first answer includes PowerShell start-up (~1 s)
let proc = null;
let buf = '';
const queue = []; // { resolve, timer }
let art = { key: '', url: null }; // the helper only sends a cover when it changes

function start() {
  if (proc) return;
  proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'media-helper.ps1')],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  proc.stdout.setEncoding('utf8');
  proc.stdout.on('data', (d) => {
    buf += d;
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      const req = queue.shift();
      if (req) { clearTimeout(req.timer); req.resolve(parse(line)); }
    }
  });
  proc.stdin.on('error', () => { /* helper gone; 'exit' cleans up */ });
  const p = proc;
  p.on('error', () => p.emit('exit')); // PowerShell could not be started
  p.once('exit', () => {
    proc = null;
    buf = '';
    art = { key: '', url: null };
    for (const req of queue.splice(0)) { clearTimeout(req.timer); req.resolve(null); }
  });
}

// -> { app, title, artist, status, canPrev, canNext, canPlayPause, artKey, art } or null
function parse(line) {
  try {
    const s = JSON.parse(line).session;
    if (!s) return null;
    if (s.art !== undefined) art = { key: s.artKey, url: s.art || null };
    s.art = s.artKey && s.artKey === art.key ? art.url : null;
    return s;
  } catch { return null; }
}

function send(cmd) {
  start();
  return new Promise((resolve) => {
    // A helper that stops answering is restarted rather than left to desync the queue.
    const timer = setTimeout(() => { stop(); resolve(null); }, TIMEOUT_MS);
    queue.push({ resolve, timer });
    proc.stdin.write(cmd + '\n');
  });
}

function stop() {
  if (!proc) return;
  try { proc.stdin.end(); } catch { /* already closed */ }
  try { proc.kill(); } catch { /* already gone */ }
}

module.exports = {
  get: () => send('get'),
  // 'toggle' | 'next' | 'prev' -> the new state
  control: (cmd) => (['toggle', 'next', 'prev'].includes(cmd) ? send(cmd) : Promise.resolve(null)),
  stop,
};
