// Crash guard, run as a separate Node process (ELECTRON_RUN_AS_NODE) next to the shell:
//   guardian.js <shellPid> <settings.json>
// When the shell process disappears without having restored the Windows taskbar (a crash or a
// forced kill), this puts the taskbar back and asks apps to re-register their tray icons.
const fs = require('fs');
const path = require('path');

const [pidArg, settingsPath] = process.argv.slice(2);
const shellPid = Number(pidArg);

function alive(pid) {
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}

function recover() {
  let settings;
  try { settings = JSON.parse(fs.readFileSync(settingsPath, 'utf8')); } catch { return; }
  if (!settings.running) return; // clean exit: the shell already undid everything
  if (settings.pid && settings.pid !== shellPid) return; // a new shell runs already, and has its own guardian
  const win32 = require(path.join(__dirname, 'win32.js'));
  // (The top bar's AppBar strip is released by Explorer itself once our window is gone.)
  if (settings.taskbarOriginalState !== null && settings.taskbarOriginalState !== undefined) {
    win32.showTaskbar(settings.taskbarOriginalState);
    settings.taskbarOriginalState = null;
  }
  settings.running = false;
  fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
  try {
    const koffi = require('koffi');
    const user32 = koffi.load('user32.dll');
    const RegisterWindowMessageW = user32.func('uint32 __stdcall RegisterWindowMessageW(str16 s)');
    const SendNotifyMessageW = user32.func('bool __stdcall SendNotifyMessageW(intptr h, uint32 m, uintptr w, intptr l)');
    SendNotifyMessageW(0xffff, RegisterWindowMessageW('TaskbarCreated'), 0, 0);
  } catch { /* icons will come back on their own at the next Explorer restart */ }
}

if (!shellPid || !settingsPath) process.exit(1);
const timer = setInterval(() => {
  if (alive(shellPid)) return;
  clearInterval(timer);
  // Give a clean shutdown a moment to finish writing settings first.
  setTimeout(() => { recover(); process.exit(0); }, 1500);
}, 1000);
