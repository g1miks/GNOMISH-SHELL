// Gnomish Center: installs Gnomish Shell on this computer and customises it.
//
// Started from the downloadable folder ("Gnomish Setup.exe") it is the installer (and, once the
// shell is installed, its settings too); started from the installed copy (Start menu "Gnomish
// Center", or "Uninstall" in Windows' installed-apps list) it is the settings app of that copy.
// Settings are prefs.json, shared with the running shell, which applies every change at once.
const { app, BrowserWindow, ipcMain, shell, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const prefs = require('../prefs');
const installer = require('./installer');
const updater = require('../updater');
const { tr } = require('../i18n');

const setupMode = !installer.runningInstalled();
app.setName('Gnomish Center');
// Its own profile and single-instance lock (the setup copy and the installed one separately, so
// the setup can update an installation whose Center is open: that one is closed for the update).
app.setPath('userData', path.join(app.getPath('appData'), setupMode ? 'gnomish-setup' : 'gnomish-center'));
app.setAppUserModelId(installer.AUMID);

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

const icon = nativeImage.createFromPath(path.join(__dirname, '..', '..', 'build', 'icon.ico'));
let win = null;
let busy = false; // installing / removing: the window cannot be closed meanwhile
const alive = () => win && !win.isDestroyed();
const send = (ch, payload) => { if (alive()) win.webContents.send(ch, payload); };

function createWindow() {
  win = new BrowserWindow({
    width: 1000,
    height: 680,
    minWidth: 820,
    minHeight: 560,
    frame: false,
    show: false,
    backgroundColor: '#222226',
    title: 'Gnomish Center',
    icon,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('maximize', () => send('center:maximized', true));
  win.on('unmaximize', () => send('center:maximized', false));
  win.on('close', (e) => { if (busy) e.preventDefault(); });
  win.on('closed', () => { win = null; });
}

// "Uninstall" chosen in Windows' list of programs, also while this window is open already.
let uninstallRequested = process.argv.includes('--uninstall');
app.on('second-instance', (_e, argv) => {
  if (!alive()) return;
  if (argv.includes('--uninstall')) { uninstallRequested = true; win.webContents.send('center:uninstall'); }
  if (win.isMinimized()) win.restore();
  win.focus();
});
app.on('window-all-closed', () => app.quit());

// ---------------------------------------------------------------- settings
const pagePrefs = prefs.forPage;
ipcMain.handle('prefs:get', () => pagePrefs(prefs.read()));
ipcMain.handle('prefs:set', (_e, patch) => pagePrefs(prefs.write(patch || {})));

// ---------------------------------------------------------------- installation
ipcMain.handle('center:info', async () => {
  const [running, autostart] = await Promise.all([installer.shellRunning(), installer.autostartEnabled()]);
  return {
    setupMode,
    uninstallRequested,
    sandbox: !!installer.SANDBOX,
    version: installer.sourceVersion(),
    installed: installer.installed(),
    target: installer.paths().dir,
    shellRunning: running,
    autostart,
    desktopShortcut: installer.desktopShortcut(),
    accents: prefs.ACCENTS,
    defaults: prefs.DEFAULTS,
    recordings: path.join(app.getPath('videos'), tr('recFolder')),
    reducedMotion: false,
    updates: updates ? updates.view() : null,
    justUpdated: process.argv.includes('--updated'),
  };
});

// ---------------------------------------------------------------- updates (the installed copy only)
const updates = updater.forInstalled((...a) => console.log(...a));
let fetching = false; // the window may be closed meanwhile: the download goes on another time
const answer = async (fn) => {
  try { return { ok: true, view: await fn() || updates.view() }; } catch (e) {
    return { ok: false, busy: e instanceof updater.Busy, error: String((e && e.message) || e), view: updates.view() };
  }
};
ipcMain.handle('center:update-check', () => answer(async () => { await updates.check(); }));
ipcMain.handle('center:update-view', () => (updates ? updates.view() : null));
ipcMain.handle('center:update-get', () => answer(async () => {
  if (fetching) throw new updater.Busy('already downloading');
  fetching = true;
  let last = 0;
  try {
    await updates.download({ progress: (f) => { if (Date.now() - last > 100) { last = Date.now(); send('center:update-progress', f); } } });
  } finally { fetching = false; }
}));
// Closes the shell and this window; both open again as the new version.
ipcMain.handle('center:update-apply', () => guarded(async () => {
  if (!updates.ready()) throw new Error('nothing to install');
  await installer.stopShells(installer.SANDBOX ? installer.paths().dir : null);
  if (!updates.apply('center')) { installer.launchShell(); throw new Error('the update could not be started'); }
  setTimeout(() => app.exit(0), 100);
}));
ipcMain.handle('center:update-notes', (_e, v) => (/^\d+\.\d+\.\d+$/.test(v) ? shell.openExternal(updater.RELEASES + '/tag/v' + v) : null));

async function guarded(fn) {
  busy = true;
  try { return { ok: true, result: await fn() }; } catch (e) {
    console.error(e);
    return { ok: false, error: String((e && e.message) || e) };
  } finally { busy = false; }
}

ipcMain.handle('center:install', (_e, opts) => guarded(() => installer.install(opts || {}, (p) => send('center:progress', p))));
ipcMain.handle('center:uninstall', (_e, opts) => guarded(() => installer.uninstall(opts || {}, (p) => send('center:progress', p))));
ipcMain.handle('center:autostart', (_e, on) => guarded(() => installer.setAutostart(!!on)));
ipcMain.handle('center:launch', () => installer.launchShell());
ipcMain.handle('center:restart', () => guarded(async () => {
  await installer.stopShells(installer.SANDBOX ? installer.paths().dir : null);
  return installer.launchShell();
}));
ipcMain.handle('center:open', (_e, what) => {
  if (what === 'recordings') {
    const dir = path.join(app.getPath('videos'), tr('recFolder'));
    fs.mkdirSync(dir, { recursive: true });
    return shell.openPath(dir);
  }
  if (what === 'install') return shell.openPath(installer.paths().dir);
  if (what === 'donate') return shell.openExternal('https://www.donationalerts.com/r/g1miks');
  if (what === 'windows-animations') return shell.openExternal('ms-settings:easeofaccess-visualeffects');
  return null;
});
ipcMain.handle('center:window', (_e, action) => {
  if (!alive()) return null;
  if (action === 'minimize') win.minimize();
  if (action === 'maximize') { if (win.isMaximized()) win.unmaximize(); else win.maximize(); }
  if (action === 'close' && !busy) win.destroy();
  return win.isMaximized();
});

// The shell starting or stopping is shown in the app (the "not running" banner).
let lastRunning = null;
async function pollShell() {
  if (!alive()) return;
  const running = await installer.shellRunning().catch(() => false);
  if (running !== lastRunning) { lastRunning = running; send('center:shell', running); }
}

app.whenReady().then(() => {
  createWindow();
  prefs.watch((p) => send('prefs:changed', pagePrefs(p)));
  setInterval(pollShell, 3000);
});
