// Window-capture helper, run as an Electron utility process (see main.js, captureWindowAsync).
// PrintWindow waits for the target app's own thread, so a busy or hung program can block it for
// seconds. In here that only stalls this helper, never the shell's main thread — which also runs
// the Win-key hook, where a stall would delay every keystroke on the machine.
//   in:  { id, hwnd, maxWidth, fromScreen }   fromScreen: cut it out of the screen (see captureScreenOf)
//          front, keep: the picture goes straight to the overview's page under the number `front`, over the port
//          that came before (a message of its own); to the shell as well only when it is to `keep` it
//   out: { id, hwnd, width, height, data }   (no width/data when the window could not be drawn)
const win32 = require('./win32');
const koffi = require('koffi');

// Physical pixels everywhere, as in the shell: window bounds from DWM are physical, and a capture
// of the screen (captureScreenOf) taken by a DPI-unaware process would be of a scaled-down screen
// at display scaling above 100 %. -4: DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2.
try { koffi.load('user32.dll').func('intptr __stdcall SetThreadDpiAwarenessContext(intptr ctx)')(-4); } catch { /* older Windows */ }

process.parentPort.postMessage({ ready: true });
let page = null; // the port to the overview's page
// Windows gives blue first, a canvas wants red first; done twice, it is as before.
function swapRedBlue(px) {
  const u = new Uint32Array(px.buffer, px.byteOffset, px.length >> 2);
  for (let i = 0; i < u.length; i++) { const v = u[i]; u[i] = (v & 0xff00ff00) | ((v & 0xff) << 16) | ((v >>> 16) & 0xff); }
}
process.parentPort.on('message', (e) => {
  if (e.ports && e.ports[0]) {
    if (page) page.close();
    page = e.ports[0];
    page.start();
    return;
  }
  const { id, hwnd, maxWidth, fromScreen, front, keep } = e.data;
  const times = [Date.now()]; // asked, drawn, sent: for the debug log
  let cap = null, redFirst = false;
  try {
    if (fromScreen) { cap = win32.captureScreenOf(hwnd, maxWidth, !!(front && page)); redFirst = !!(cap && front && page); }
    if (!cap) cap = win32.captureWindow(hwnd, maxWidth);
  } catch { /* window went away: no picture */ }
  if (cap && front && page) {
    times.push(Date.now());
    if (!redFirst) swapRedBlue(cap.data);
    page.postMessage({ id: front, hwnd, width: cap.width, height: cap.height, data: cap.data });
    times.push(Date.now());
    if (keep) swapRedBlue(cap.data);
    process.parentPort.postMessage({ id, hwnd, width: cap.width, height: cap.height, sent: true, times, data: keep ? cap.data : null });
    return;
  }
  process.parentPort.postMessage(cap ? { id, hwnd, width: cap.width, height: cap.height, data: cap.data } : { id, hwnd });
});
