// Renders the shell's pages off-screen to PNGs, without touching the real desktop.
// Usage: electron scripts/render-preview.js <outDir>
const { app, BrowserWindow, ipcMain, desktopCapturer } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
const win32 = require('../src/win32');
const apps = require('../src/apps');

const outDir = path.resolve(process.argv[process.argv.length - 1]);
const R = (f) => path.join(__dirname, '..', 'src', 'renderer', f);
const preload = path.join(__dirname, '..', 'src', 'preload.js');

ipcMain.handle('apps:hide', () => null);
ipcMain.handle('apps:list', () => apps.getCatalog().map(({ id, name, exe, aumid }) => ({ id, name, exe, aumid })));
ipcMain.handle('apps:icon', (_e, id, px) => { const a = apps.getCatalog().find((x) => x.id === id); return a ? apps.iconAt(a.iconSource, px) : null; });
ipcMain.handle('favorites:get', () => apps.loadFavorites());
ipcMain.handle('wallpaper:get', () => require('../src/wallpaper').current());
for (const ch of ['overview:toggle', 'overview:show', 'overview:hide', 'windows:activate', 'windows:close', 'apps:launch','favorites:set', 'popover:open', 'popover:close', 'popover:resize', 'system:action']) ipcMain.handle(ch, () => null);

function page(file, w, h, transparent) {
  const win = new BrowserWindow({
    width: w, height: h, show: false, frame: false, transparent: !!transparent,
    backgroundColor: transparent ? '#00000000' : '#000000',
    webPreferences: { preload, offscreen: true, backgroundThrottling: false },
  });
  win.loadFile(R(file));
  return new Promise((r) => win.webContents.once('did-finish-load', () => r(win)));
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function save(win, name) {
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(outDir, name), img.toPNG());
}

app.whenReady().then(async () => {
  fs.mkdirSync(outDir, { recursive: true });
  await apps.loadCatalog();

  const top = await page('topbar.html', 1920, 32);
  await wait(400);
  await save(top, 'topbar.png');

  const pop = await page('popover.html', 600, 372, true);
  pop.webContents.send('popover:show', { kind: 'calendar', taskbarHidden: false, darkStyle: true });
  await wait(500);
  await save(pop, 'calendar.png');
  pop.setSize(400, 330);
  pop.webContents.send('popover:show', { kind: 'quick', taskbarHidden: false, darkStyle: true });
  await wait(500);
  await save(pop, 'quick.png');

  const ov = await page('overview.html', 1920, 1080);
  ov.webContents.send('apps:ready');
  const windows = win32.listWindows();
  for (const w of windows) {
    w.icon = await apps.iconAt(w.exe, 50);
    const r = w.rect; // physical -> overview-window coordinates (preview assumes 100% scale)
    w.rect = r && !w.minimized ? { x: r.left, y: r.top - 32, w: r.right - r.left, h: r.bottom - r.top } : null;
  }
  ov.webContents.send('overview:open', { windows, mode: 'windows' });
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 960, height: 540 } });
  const thumbs = {};
  for (const s of sources) {
    const m = /^window:(\d+):/.exec(s.id);
    if (m && !s.thumbnail.isEmpty()) { const z = s.thumbnail.getSize(); thumbs[m[1]] = { url: s.thumbnail.toDataURL(), w: z.width, h: z.height }; }
  }
  ov.webContents.send('overview:thumbs', thumbs);
  await wait(2500);
  await save(ov, 'overview-windows.png');
  // Frames of the closing flight towards the 2nd window, then of the opening flight.
  const target = windows[1] ? windows[1].hwnd : 0;
  ov.webContents.send('overview:close', { target });
  for (const ms of [60, 100, 160]) { await wait(ms === 60 ? 60 : ms === 100 ? 40 : 60); await save(ov, `overview-closing-${ms}.png`); }
  ov.webContents.send('overview:open', { windows, mode: 'windows', thumbs });
  for (const ms of [50, 110, 190]) { await wait(ms === 50 ? 50 : 60 + (ms === 190 ? 20 : 0)); await save(ov, `overview-opening-${ms}.png`); }
  await wait(1200);
  ov.webContents.send('overview:mode', 'apps');
  await wait(1500);
  await save(ov, 'overview-apps.png');
  await ov.webContents.executeJavaScript("document.querySelector('#search-input').value='code'; document.querySelector('#search-input').dispatchEvent(new Event('input')); 1");
  await wait(800);
  await save(ov, 'overview-search.png');
  app.quit();
});
