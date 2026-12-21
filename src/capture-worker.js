// Window-capture helper, run as an Electron utility process (see main.js, captureWindowAsync).
// PrintWindow waits for the target app's own thread, so a busy or hung program can block it for
// seconds. In here that only stalls this helper, never the shell's main thread — which also runs
// the Win-key hook, where a stall would delay every keystroke on the machine.
//   in:  { id, hwnd, maxWidth, fromScreen }   fromScreen: cut it out of the screen (see captureScreenOf)
//   out: { id, hwnd, width, height, data }   (no width/data when the window could not be drawn)
const win32 = require('./win32');
const koffi = require('koffi');

// Physical pixels everywhere, as in the shell: window bounds from DWM are physical, and a capture
// of the screen (captureScreenOf) taken by a DPI-unaware process would be of a scaled-down screen
// at display scaling above 100 %. -4: DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2.
try { koffi.load('user32.dll').func('intptr __stdcall SetThreadDpiAwarenessContext(intptr ctx)')(-4); } catch { /* older Windows */ }

process.parentPort.postMessage({ ready: true });
process.parentPort.on('message', (e) => {
  const { id, hwnd, maxWidth, fromScreen } = e.data;
  let cap = null;
  try {
    if (fromScreen) cap = win32.captureScreenOf(hwnd, maxWidth);
    if (!cap) cap = win32.captureWindow(hwnd, maxWidth);
  } catch { /* window went away: no picture */ }
  process.parentPort.postMessage(cap ? { id, hwnd, width: cap.width, height: cap.height, data: cap.data } : { id, hwnd });
});
