// A short message of the shell's own at the top of a monitor, over games and videos as well. (Windows holds
// back ordinary notifications while a game runs.) It takes neither focus nor clicks, and its window exists
// only while it is shown.
const { BrowserWindow } = require('electron');
const path = require('path');

const WIDTH = 440, HEIGHT = 96;
const SHOWN_MS = 7000;
const LEAVE_MS = 260; // notice.html: the fade out
let last = Promise.resolve();

// monitor: its bounds in DIPs; message: { icon, title, text }; options: the shell's common window options.
// One after the other, when several come at once.
function show(monitor, message, options) {
  last = last.then(() => present(monitor, message, options)).catch((e) => console.error('notice', e));
  return last;
}
async function present(monitor, message, options) {
  const win = new BrowserWindow(options({
    x: Math.round(monitor.x + (monitor.width - WIDTH) / 2), y: monitor.y + 36, width: WIDTH, height: HEIGHT,
    transparent: true, hasShadow: false, focusable: false, thickFrame: false,
  }));
  try {
    win.setIgnoreMouseEvents(true);
    win.setAlwaysOnTop(true, 'screen-saver');
    await win.loadFile(path.join(__dirname, 'renderer', 'notice.html'));
    if (win.isDestroyed()) return;
    win.showInactive();
    win.webContents.send('notice:show', message);
    await new Promise((r) => setTimeout(r, SHOWN_MS));
    if (win.isDestroyed()) return;
    win.webContents.send('notice:hide');
    await new Promise((r) => setTimeout(r, LEAVE_MS));
  } finally { if (!win.isDestroyed()) win.destroy(); }
}

module.exports = { show };
