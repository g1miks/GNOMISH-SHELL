// Windows' notifications (the list of its notification centre), through notify-helper.ps1: the
// listener is WinRT, reachable from PowerShell but not from koffi. Same arrangement as media.js:
// a long-lived helper, one request at a time, exactly one JSON line back for each.
const { spawn } = require('child_process');
const path = require('path');

const TIMEOUT_MS = 8000; // the first answer includes PowerShell start-up
let proc = null;
let buf = '';
const queue = []; // { resolve, timer }

function start() {
  if (proc) return;
  proc = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'notify-helper.ps1')],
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
    for (const req of queue.splice(0)) { clearTimeout(req.timer); req.resolve(null); }
  });
}

// -> { access, items: [{ id, app, aumid, time, title, body }] } or null
function parse(line) {
  try {
    const r = JSON.parse(line);
    return { access: r.access || 'Unknown', items: Array.isArray(r.items) ? r.items : [] };
  } catch { return null; }
}

function send(cmd) {
  start();
  return new Promise((resolve) => {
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
  list: () => send('list'),
  dismiss: (id) => (/^\d+$/.test(String(id)) ? send('dismiss ' + id) : send('list')),
  clear: () => send('clear'),
  stop,
};
