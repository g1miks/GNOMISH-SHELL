// Compiled main-process code is kept on disk between runs (Node's compile cache), so a start does not
// parse every module again. Must come before the other requires.
try { require('module').enableCompileCache?.(require('path').join(require('os').tmpdir(), 'gnomish-shell-v8')); } catch { /* not available */ }
const { app, BrowserWindow, MessageChannelMain, screen, ipcMain, desktopCapturer, globalShortcut, shell, powerMonitor, nativeImage, utilityProcess, session } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const win32 = require('./win32');
const apps = require('./apps');
const owner = require('./renderer/owner');
const wallpaper = require('./wallpaper');
const volume = require('./volume');
const audio = require('./audio');
const network = require('./network');
const layout = require('./layout');
const wifi = require('./wifi');
const battery = require('./battery');
const notice = require('./notice');
const processes = require('./processes');
const uninstall = require('./uninstall');
const media = require('./media');
const notifications = require('./notifications');
const { makeSystemSearch } = require('./syssearch');
const recorder = require('./recorder');
const prefs = require('./prefs');
const { tr } = require('./i18n');
const corner = require('./corner');
const livePreviews = require('./live-previews');
const gameCover = require('./game-cover');
const makeSwitcher = require('./switcher');
const makeDesktops = require('./desktops');
const loadedAt = Date.now();

const BAR_H = 32;
const APPBAR_MSG = 0x8001; // WM_APP + 1
const ABN_POSCHANGED = 1;
const ABN_FULLSCREENAPP = 2;

let topbar = null;
let overview = null;
let popover = null;
let overviewOpen = false;
let taskbarHidden = false;
let favorites = [];

// Chromium marks a window that is fully covered or off-screen as hidden, and the non-focusable
// top bar coming back from that state loses its mouse-down events: every button stops working
// after a fullscreen app. The shell's windows are always meant to be live, so this is switched off.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');

// `--quit` with no shell running has nothing to close: exit instead of starting one.
if (!app.requestSingleInstanceLock() || process.argv.includes('--quit')) {
  app.quit();
  process.exit(0);
}
// Programs opened from the shell start in its working folder; sitting in the program folder they would
// keep Windows from replacing it (an update).
try { process.chdir(require('os').homedir()); } catch { /* stays where it is */ }

// GNOMISH_DEBUG=<dir>: log shell events there and save what the overview shows after it opens.
const DEBUG_DIR = process.env.GNOMISH_DEBUG || null;
const health = require('./healthlog');
health.watchIpc(ipcMain);
// Always kept (shell.log in the settings folder): how the start went, and what is worth knowing later.
function slog(...a) { health.log(...a); dlog(...a); }
function dlog(...a) {
  if (!DEBUG_DIR) return;
  require('fs').mkdirSync(DEBUG_DIR, { recursive: true });
  require('fs').appendFileSync(path.join(DEBUG_DIR, 'shell.log'), new Date().toISOString().slice(11, 23) + ' ' + a.join(' ') + '\n');
}
async function debugSnapshot(tag) {
  if (!DEBUG_DIR) return;
  const fs = require('fs');
  try {
    const img = await overview.webContents.capturePage();
    fs.writeFileSync(path.join(DEBUG_DIR, tag + '-page.png'), img.resize({ width: 960 }).toPNG());
    const s = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 960, height: 540 } });
    fs.writeFileSync(path.join(DEBUG_DIR, tag + '-screen.png'), s[0].thumbnail.toPNG());
    dlog('snapshot', tag);
  } catch (e) { dlog('snapshot failed', e.message); }
}

const R = (f) => path.join(__dirname, 'renderer', f);
const alive = (w) => !!w && !w.isDestroyed();
let quitting = false;

// ---------------------------------------------------------------- updates (updater.js; only the installed copy)
let updates = null;
let updateNews = {};
try {
  updates = require('./updater').forInstalled(slog);
  if (updates) {
    health.init(path.dirname(prefs.file()));
    updateNews = updates.atStart({ auto: prefs.read().autoUpdate, mayLeave: () => !centerOpen() });
  }
} catch (e) { slog('updates:', (e && e.stack) || String(e)); }
// The new version is there: this process makes way for it before anything is on screen.
if (updateNews.leave) setTimeout(() => process.exit(0), 150); // (the log is written meanwhile)
// Gnomish Center runs from the same folder: with it open the update waits for another start.
function centerOpen() { return processes.byName(['gnomish shell.exe']).some((p) => / --center\b/.test(processes.details(p.pid).commandLine || '')); }
function updateCameUp() { if (updates && topbarShown) updates.cameUp(); }
let topbarShown = false;
function startUpdates() {
  if (!updates) return;
  setTimeout(updateCameUp, 5000);
  const { updated, failed } = updateNews;
  if (updated) {
    slog('updated to', updated);
    setTimeout(() => require('./center/installer').registerVersion(updated), 20000);
  }
  if (updated || failed) {
    setTimeout(() => {
      if (!quitting) notice.show(mainBar.bounds(), { icon: failed ? 'alert' : 'updated', title: tr(failed ? 'updateFailed' : 'updated', failed || updated), text: tr(failed ? 'updateFailedWhy' : 'updatedText') }, baseWindowOptions);
    }, 4000);
  }
  setTimeout(() => { if (!quitting) updates.tidy(); }, 5 * 60000);
  // Not in the sign-in rush, and never beside a game, a film or a recording.
  const inTheWay = () => quitting || !prefsNow.autoUpdate || fullscreenAnywhere() || recorder.busy();
  const look = () => { if (!inTheWay()) updates.auto(inTheWay); };
  setTimeout(look, 3 * 60000);
  setInterval(look, 15 * 60000);
}

// A page that crashed (out of memory, the graphics driver) used to stay an empty window until the shell was
// started anew. It is loaded again; when that does not help for long, less and less often.
const crashes = [];
function reviveOnCrash(name, win, before, after) {
  win.webContents.on('render-process-gone', (_e, d) => {
    if (quitting || d.reason === 'clean-exit') return;
    const now = Date.now();
    while (crashes.length && now - crashes[0] > 60000) crashes.shift();
    crashes.push(now);
    slog('page gone:', name, d.reason, d.exitCode, '- loading it again');
    if (before) before();
    setTimeout(() => {
      if (quitting || !alive(win)) return;
      if (after) win.webContents.once('did-finish-load', after);
      win.webContents.reload();
    }, crashes.length > 3 ? 30000 : 200);
  });
}
app.on('child-process-gone', (_e, d) => { if (!quitting && d.reason !== 'clean-exit' && d.reason !== 'killed') slog('process gone:', d.type, d.name || '', d.reason, d.exitCode); });
// Helpers are stopped first, so that they never hold up quitting.
app.on('before-quit', (e) => {
  // A screen recording still running is finished and saved first, then the shell quits.
  if (recorder.busy()) {
    e.preventDefault();
    recorder.stop().finally(() => app.quit());
    return;
  }
  updateCameUp(); // closed by the user right after an update: it did work
  quitting = true; media.stop(); notifications.stop(); stopCaptureWorker();
});
const preload = path.join(__dirname, 'preload.js');
// The shell's windows live for the whole session (bars: as long as their monitor, see Bar), so their
// handles are looked up once.
let ownHwndCache = null;
function ownHwnds() {
  if (ownHwndCache) return ownHwndCache;
  const list = [...[...bars.values(), ...restingBars.values()].map((b) => b.win), overview, popover, switcher.window()].filter(alive).map((w) => win32.hwndFromBuffer(w.getNativeWindowHandle()));
  if (topbar && overview && popover) ownHwndCache = list;
  return list;
}

// The overview opens on the monitor whose bar asked for it (the Win key: the primary one).
let overviewBarId = 'main';
const overviewBar = () => bars.get(overviewBarId) || mainBar;
// The overview sits under the top bar (as in GNOME). Windows has no topmost "levels", so
// overlapping the bar would hide it; not covering the whole monitor also keeps the shell
// from reporting the overview as a fullscreen app.
function overviewBounds() {
  const b = overviewBar().bounds();
  return { x: b.x, y: b.y + BAR_H, width: b.width, height: b.height - BAR_H };
}

function baseWindowOptions(extra) {
  return {
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    backgroundColor: '#00000000',
    // bypassHeatCheck: the pages' scripts get a code cache from their first load, not only after a few.
    webPreferences: { preload, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false, v8CacheOptions: 'bypassHeatCheck' },
    ...extra,
  };
}

// ---------------------------------------------------------------- top bar (one per monitor)
// The main bar lives on the primary monitor for the whole session and follows it; every other
// monitor gets a bar of its own, created and removed as monitors come and go (updateBars).
// Each reserves its own strip and goes away for a fullscreen app on its own monitor only.
const bars = new Map(); // 'main' | display id -> Bar
let mainBar = null;
// Bars whose monitor has gone a moment ago (see Bar.rest); they are told everything as well, to be right at once
// when it is back.
const restingBars = new Map(); // display id -> Bar
const toBars = (channel, payload) => { for (const b of [...bars.values(), ...restingBars.values()]) b.send(channel, payload); };
// The bar a page's request came from (the main one for anything that is not a bar).
const barOf = (sender) => [...bars.values()].find((b) => alive(b.win) && b.win.webContents === sender) || mainBar;
const samePoint = (a, b) => Math.abs(a.left - b.left) <= 2 && Math.abs(a.top - b.top) <= 2;

// The bar fades instead of popping: in when it comes back (with the overview, or after a video or game
// leaves fullscreen), and out while the overview flies into a fullscreen app — it moves off screen only
// once that flight has landed. Going away for an app that goes fullscreen by itself stays instant:
// the bar must not sit over the video.
const BAR_FADE_IN_MS = 180;
// Leaving fullscreen, the bar comes back only once the app has stayed out of it for a moment:
// a video player or game on its way out (or switching modes) can look like "not fullscreen" for a
// frame or two and then be fullscreen again, which made the bar flash in and out. Hiding is at once.
const BAR_RETURN_SETTLE_MS = 90;
const UNSURE_MS = 1500; // how long a window in front that says nothing may leave the bar as it is
let overviewClosingUntil = 0;
// Where the monitors are is asked often (watchCover), and each answer is put together anew by Electron. It
// is remembered until a monitor changes, and for a second at most (syncBars).
let placesVersion = 0;
const forgetPlaces = () => { placesVersion++; };

const BAR_RESTS_MS = 60000;
const TIP_H = 130; // room for the tallest hint and its shadow
class Bar {
  // opened: what Electron gives for a window that a page has opened (see openBar)
  constructor(id, opened) {
    this.id = id;
    this.away = false;
    this.fade = null;
    this.leaveTimer = null;
    this.returnTimer = null;
    this.stale = false;       // the strip was not touched while the bar was away
    this.reserved = '';       // the strip Explorer last gave this bar
    this.askedAt = 0;
    this.lastBounds = null;
    this.lastPhys = null;
    this.placesSeen = -1;
    bars.set(id, this);
    ownHwndCache = null;

    const options = baseWindowOptions({
      ...this.winBounds(),
      focusable: false,
      // No resize frame: its invisible 8 px around the bar took the clicks meant for what is under it,
      // including the edge of the monitor next to it.
      thickFrame: false,
      backgroundColor: '#000000',
      ...(opened && { webContents: opened.webContents }),
    });
    // The shell never hides a bar, yet one was found hidden and shown again (by what is not known). With throttling
    // off Electron does not bring back the inner window that takes the mouse then: the bar was there, every click lost.
    options.webPreferences.backgroundThrottling = true;
    const win = this.win = new BrowserWindow(options);
    const gone = (how) => { if (!quitting) slog(`bar ${id} ${how} from outside; lately:`, health.recentTrace(10000)); };
    win.on('minimize', () => gone('minimized'));
    win.hookWindowMessage(0x18 /* WM_SHOWWINDOW: Electron tells only of its own */, (shown) => { if (!shown.readUInt32LE(0)) gone('hidden'); });
    health.watchWindow('bar', win);
    this.hwnd = win32.hwndFromBuffer(win.getNativeWindowHandle());
    win.setAlwaysOnTop(true, 'screen-saver');
    win32.disableDwmTransitions(this.hwnd);
    win32.flattenWindow(this.hwnd);
    win32.makePopupWindow(this.hwnd);
    win.setBounds(this.winBounds()); // created 39 px high, see makePopupWindow
    if (!opened) win.loadFile(R('topbar.html'));
    if (DEBUG_DIR) {
      win.webContents.on('console-message', (e) => dlog(`[topbar ${id}]`, e.message));
      win.webContents.on('input-event', (_e, ev) => { if (ev.type === 'mouseDown' || ev.type === 'mouseUp') dlog(`[topbar ${id} input]`, ev.type, ev.x, ev.y); });
    }
    // The hints (tip.js) lie under the bar, in a window the page opens for itself. It stays, hidden, for the next one.
    this.tip = null;
    win.webContents.setWindowOpenHandler(({ url, frameName }) => (this === mainBar && openingBars.has(frameName) ? { action: 'allow', createWindow: (o) => openedBar(frameName, o) }
      : url !== 'about:blank' ? { action: 'deny' } : { action: 'allow',
      overrideBrowserWindowOptions: baseWindowOptions({ ...this.tipBounds(), type: 'toolbar', transparent: true, focusable: false, hasShadow: false, thickFrame: false }) }));
    win.webContents.on('did-create-window', (tip, { frameName }) => {
      if (!/^tips/.test(frameName)) return;
      this.dropTip();
      this.tip = tip;
      tip.setIgnoreMouseEvents(true);
      tip.setAlwaysOnTop(true, 'screen-saver');
      win32.disableDwmTransitions(win32.hwndFromBuffer(tip.getNativeWindowHandle()));
    });
    reviveOnCrash('topbar ' + id, win, () => this.dropTip(), () => {
      this.send('bar:away', this.away);
      this.send('overview:state', overviewOpen && this === overviewBar());
      this.send('popover:state', popoverKind !== null && popoverBar === this ? popoverKind : null);
    });
    win.once('ready-to-show', () => {
      if (!alive(win)) return;
      win.setBounds(this.winBounds()); // a window created on another monitor can come out at the wrong scale
      if (this.away) win.setOpacity(0);
      win.showInactive();
      // Started under a fullscreen video: shown for the first time, the window is back where it was made, over it.
      if (this.away) { win.setBounds(this.winBounds()); win.setOpacity(1); }
      slog(`topbar ${id} shown at +` + Math.round(process.uptime() * 1000) + 'ms', JSON.stringify(win.getBounds()));
      this.reserve();
    });
    win.hookWindowMessage(APPBAR_MSG, (wParam) => {
      const code = Number(wParam.readBigUInt64LE(0));
      health.trace('appbar msg', id, code);
      if (code === ABN_POSCHANGED) health.timed('reserve strip', () => this.reserve());
      if (code === ABN_FULLSCREENAPP) health.timed('sync bar (Explorer)', syncBars);
    });
  }

  send(channel, payload) { if (alive(this.win)) this.win.webContents.send(channel, payload); }

  tipBounds() { const b = this.bounds(); return { x: b.x, y: b.y + BAR_H, width: b.width, height: TIP_H }; }
  showTip(on) {
    if (!alive(this.tip)) return;
    if (!on || this.away) { this.tip.hide(); return; }
    this.tip.setBounds(this.tipBounds());
    this.tip.showInactive();
    this.tip.moveTop();
  }
  dropTip() { if (alive(this.tip)) this.tip.destroy(); this.tip = null; }

  // The monitor, in DIPs. One that was just unplugged keeps its last place until updateBars runs.
  display() {
    if (this.id === 'main') return screen.getPrimaryDisplay();
    return screen.getAllDisplays().find((d) => d.id === this.id) || null;
  }
  bounds() {
    if (this.placesSeen === placesVersion) return this.lastBounds;
    this.placesSeen = placesVersion;
    const d = this.display();
    if (d) this.lastBounds = d.bounds;
    this.lastPhys = null;
    return this.lastBounds;
  }
  scale() { const d = this.display(); return d ? d.scaleFactor : 1; }
  // ...and in physical pixels. null, not the bar: while it is off-screen its own display would give
  // the wrong scale.
  phys() {
    const b = this.bounds();
    if (this.lastPhys) return this.lastPhys;
    const p = screen.dipToScreenRect(null, b);
    return this.lastPhys = { left: p.x, top: p.y, right: p.x + p.width, bottom: p.y + p.height };
  }
  // The bar is not hidden for a fullscreen app but moved off every screen: a non-focusable Electron
  // window that is hidden and shown again stops getting mouse input, which left all its buttons dead.
  winBounds() {
    const b = this.bounds();
    if (!this.away) return { x: b.x, y: b.y, width: b.width, height: BAR_H };
    const top = Math.min(...screen.getAllDisplays().map((d) => d.bounds.y));
    return { x: b.x, y: top - BAR_H - 200, width: b.width, height: BAR_H };
  }

  // While a game or video covers the monitor (bar away) the strip is not touched: nobody sees the bar,
  // and a game starting up changes the display and makes Explorer send position changes, each of which
  // had Explorer move every maximized window while the game was loading. It is reserved again (once)
  // when the bar comes back.
  reserve() {
    if (quitting || !alive(this.win)) return;
    if (this.away) { this.stale = true; return; }
    this.stale = false;
    const b = this.bounds();
    const p = screen.dipToScreenRect(null, { x: b.x, y: b.y, width: b.width, height: BAR_H });
    const rc = { left: p.x, top: p.y, right: p.x + p.width, bottom: p.y + p.height };
    this.win.setBounds(this.winBounds());
    // Already in place: nothing to ask. Explorer tells every bar when another one moves, so two bars
    // answering each other's moves with one of their own would go on forever.
    const key = JSON.stringify(rc);
    if (key === this.reserved && win32.workAreaTop(this.phys()) === rc.bottom) { sweepBelowBar(); return; }
    this.askedAt = Date.now();
    // Explorer answers in its own time (see registerAppBar): windows are swept once it has.
    win32.registerAppBar(this.hwnd, APPBAR_MSG, rc, (ms, got) => {
      this.reserved = got ? key : '';
      health.trace('strip set', this.id, ms + 'ms');
      if (ms > 1000) slog('Explorer took ' + ms + 'ms to reserve the bar strip');
      sweepBelowBar();
    });
  }
  // Registers anew: Explorer restarted, or lost the strip some other way.
  retake() {
    win32.forgetAppBar(this.hwnd);
    this.reserved = '';
    this.reserve();
  }
  // Safety net, checked once a second: the strip should always be reserved while the shell runs.
  // If it is not (Explorer lost it some other way), register again — at most every few seconds.
  checkStrip() {
    if (this.away || !this.win.isVisible()) return; // reserved again when the bar comes back
    const top = win32.workAreaTop(this.phys());
    if (top === null || top >= this.phys().top + 1 || Date.now() - this.askedAt < 5000) return;
    slog(`bar strip ${this.id} not reserved (work area top ${top}): reserving again`);
    if (taskbarHidden) win32.hideTaskbar();
    this.retake();
  }

  // Windows can bring a window that is off every screen back onto one (a game changing the display mode):
  // the bar was then over the game, for the shell long gone, until the next switch of windows.
  stayAway() {
    if (!this.away || this.leaveTimer || !this.win.isVisible()) return;
    const want = this.winBounds(), is = this.win.getBounds();
    if (is.y < want.y + 100) return;
    slog(`bar ${this.id} was back on the screen while away (y ${is.y}): sent off again`);
    this.win.setBounds(want);
  }

  startFade(from, to, ms) {
    clearInterval(this.fade);
    const t0 = Date.now();
    const ease = (x) => 1 - Math.pow(1 - x, 3);
    this.win.setOpacity(from);
    this.fade = setInterval(() => {
      const x = alive(this.win) ? Math.min(1, (Date.now() - t0) / ms) : 1;
      if (alive(this.win)) this.win.setOpacity(from + (to - from) * ease(x));
      if (x >= 1) { clearInterval(this.fade); this.fade = null; }
    }, 8);
  }
  stopFade() {
    if (!this.fade) return;
    clearInterval(this.fade);
    this.fade = null;
    this.win.setOpacity(1);
  }
  setAway(away) {
    clearTimeout(this.returnTimer);
    this.returnTimer = null;
    if (away === this.away) return;
    this.away = away;
    if (away) this.showTip(false);
    health.trace(away ? 'bar away' : 'bar back', this.id);
    briefLookout();
    audio.watch([...bars.values()].some((b) => !b.away)); // who uses the microphone: only while a bar can show it
    const closingLeft = this === overviewBar() ? overviewClosingUntil - Date.now() : 0;
    this.stopFade();
    clearTimeout(this.leaveTimer);
    this.leaveTimer = null;
    if (away && closingLeft > 40) {
      // Into a fullscreen app from the overview: the bar stays over the flight (which lands under it)
      // and leaves in the same moment as the overview. A fade here cost the flight frames: every
      // opacity step is a redraw of the whole screen by Windows' compositor.
      this.leaveTimer = setTimeout(() => { this.leaveTimer = null; if (this.away && alive(this.win)) this.win.setBounds(this.winBounds()); }, closingLeft);
    } else if (!away) {
      this.win.setOpacity(0);
      health.timed('bar move', () => this.win.setBounds(this.winBounds()));
      win32.raise(this.hwnd); // a game can be always on top as well, and stay there under the overview (CS2 while it starts)
      this.startFade(0, 1, BAR_FADE_IN_MS);
    } else {
      health.timed('bar move', () => this.win.setBounds(this.winBounds()));
    }
    this.send('bar:away', away);
    if (!away && this.stale) this.reserve(); // the display changed while it was away
    health.count(away ? 'barAway' : 'barBack');
    dlog('bar', this.id, 'away=' + away, JSON.stringify(this.win.getBounds()), DEBUG_DIR ? 'fg ' + win32.foregroundInfo() : '');
  }

  // Is a fullscreen app in front on this monitor? null: no verdict (a passing window — Windows' own,
  // an overlay): leave the bar as it is.
  fullscreen() {
    if (overviewOpen && this === overviewBar()) return false;
    const mon = this.phys();
    const own = ownHwnds();
    const v = win32.foregroundIsFullscreen(mon, own);
    if (v !== null) this.unsureSince = 0;
    if (v) return true;
    if (v === null) {
      // Passing windows are gone in a moment. One that stays (a game's starter that left nothing in front)
      // must not keep the bar over the game: then what is on top decides.
      if (!this.unsureSince) this.unsureSince = Date.now();
      return Date.now() - this.unsureSince < UNSURE_MS ? null : win32.topWindowIsFullscreen(mon, own);
    }
    const fg = win32.foregroundWindow();
    // A game that has just started can lie over the window the user was in without being the one in front yet.
    if (win32.foregroundIsOn(mon) && !own.includes(fg)) return win32.topWindowIsFullscreen(mon, own, fg);
    // The user is working on another monitor: what is on top of this one decides.
    return bars.size < 2 ? false : win32.topWindowIsFullscreen(mon, own);
  }
  sync() {
    if (!alive(this.win)) return;
    // The overview is on its way up: the bar comes back together with it (showOverview).
    if (overviewOpen && this === overviewBar() && this.away && alive(overview) && !overview.isVisible()) return;
    this.checkStrip();
    this.stayAway();
    const verdict = health.timed('fullscreen check', () => this.fullscreen());
    if (verdict === null) return;
    if (verdict || !this.away || (overviewOpen && this === overviewBar())) this.setAway(verdict);
    else if (!this.returnTimer) {
      this.returnTimer = setTimeout(() => {
        this.returnTimer = null;
        if (!quitting && alive(this.win) && this.fullscreen() === false) this.setAway(false);
      }, BAR_RETURN_SETTLE_MS);
    }
  }

  // Its monitor is gone. A monitor that wakes up, or a loose cable, comes and goes several times within a minute: the
  // bar waits for it off screen, and is let go only when it stays away.
  rest() {
    this.stopFade();
    clearTimeout(this.leaveTimer);
    clearTimeout(this.returnTimer);
    this.leaveTimer = this.returnTimer = null;
    bars.delete(this.id);
    restingBars.set(this.id, this);
    win32.removeAppBar(this.hwnd);
    this.reserved = '';
    this.dropTip();
    this.away = true;
    this.send('bar:away', true);
    if (alive(this.win)) this.win.setBounds(this.winBounds());
    this.restTimer = setTimeout(() => {
      restingBars.delete(this.id);
      ownHwndCache = null;
      if (alive(this.win)) this.win.destroy();
    }, BAR_RESTS_MS);
  }
  wake() {
    clearTimeout(this.restTimer);
    restingBars.delete(this.id);
    bars.set(this.id, this);
    this.placesSeen = -1;
    this.away = this.stale = false;
    this.unsureSince = 0;
    for (let i = 0; i < 2; i++) this.win.setBounds(this.winBounds()); // twice: the scale may be another there
    this.send('bar:away', false);
    this.reserve();
  }
}

// The bar of another monitor is a page of its own, opened by the main bar's page: so it is drawn by the same process,
// which takes half the memory and half the time of two. Should that page not get to it, the bar is made without it.
const openingBars = new Map(); // the new window's name -> { id, timer }
function openBar(id) {
  const name = 'bar ' + id;
  if (openingBars.has(name)) return;
  const instead = () => { openingBars.delete(name); if (!quitting && !bars.has(id) && screen.getAllDisplays().some((d) => d.id === id)) { slog('bar', id, 'on its own'); new Bar(id); } };
  openingBars.set(name, { id, timer: setTimeout(instead, 3000) });
  const page = mainBar.win.webContents;
  if (page.isLoadingMainFrame()) page.once('did-finish-load', () => { if (openingBars.has(name)) mainBar.send('bar:open', id); });
  else mainBar.send('bar:open', id);
}
function openedBar(name, options) {
  const { id, timer } = openingBars.get(name);
  clearTimeout(timer);
  openingBars.delete(name);
  const bar = new Bar(id, options);
  setTimeout(updateBars, 0); // its monitor may have gone meanwhile
  return bar.win.webContents;
}

function createTopbar() {
  mainBar = new Bar('main');
  topbar = mainBar.win;
  // WM_CLOSE (e.g. `taskkill` without /F) lands here: shut the whole shell down cleanly.
  topbar.on('closed', () => { topbar = null; app.quit(); });
  // Explorer restarted (an installer or uninstaller, or by hand): its new taskbar shows up again and
  // the reserved strips are gone. Take both back.
  topbar.hookWindowMessage(win32.TASKBAR_CREATED_MSG, () => {
    slog('Explorer restarted: reserving the bar strip again');
    setTimeout(retakeDesktop, 300); // let the new taskbar finish creating its windows
    setTimeout(retakeDesktop, 2000); // and once more: it can still be settling
  });
}

// One bar on every monitor besides the primary one, and each strip where its monitor now is.
function updateBars() {
  if (quitting || !alive(topbar)) return;
  forgetPlaces();
  const primary = screen.getPrimaryDisplay().id;
  const others = screen.getAllDisplays().filter((d) => d.id !== primary);
  for (const bar of [...bars.values()]) {
    if (bar === mainBar || others.some((d) => d.id === bar.id)) continue;
    slog('monitor gone: bar', bar.id, 'put aside');
    if (popoverBar === bar) closePopover({ restore: false });
    bar.rest();
  }
  for (const d of others) {
    if (bars.has(d.id) || openingBars.has('bar ' + d.id)) continue;
    if (restingBars.has(d.id) && alive(restingBars.get(d.id).win)) { slog('monitor back:', d.id, JSON.stringify(d.bounds)); restingBars.get(d.id).wake(); continue; }
    slog('bar for monitor', d.id, JSON.stringify(d.bounds), 'scale ' + d.scaleFactor);
    openBar(d.id);
  }
  for (const bar of bars.values()) if (bar.win.isVisible()) bar.reserve(); // a new one does it once shown
}

function reserveStrips() { for (const bar of bars.values()) bar.reserve(); }
function retakeDesktop() {
  if (quitting || !alive(topbar)) return;
  if (taskbarHidden) win32.hideTaskbar();
  for (const bar of bars.values()) bar.retake();
  syncBars();
}

// Debug only: every change of the foreground window's state, as often as every 15 ms.
if (process.env.GNOMISH_FGTRACE) {
  let last = '';
  setInterval(() => {
    if (!alive(topbar)) return;
    const s = win32.foregroundInfo() + ' fs=' + win32.foregroundIsFullscreen(mainBar.phys(), ownHwnds());
    if (s !== last) { last = s; dlog('fgtrace', s); }
  }, 15);
}

// The bars hide under fullscreen apps (games, video, the lock screen). Explorer's
// ABN_FULLSCREENAPP is only a hint — the "fullscreen app closed" one does not always come
// (e.g. after unlocking) — so the windows are checked here, also once a second.
function syncBars() {
  if (quitting || !alive(topbar)) return;
  forgetPlaces();
  win32.guardWinKey();
  for (const bar of bars.values()) bar.sync();
  syncForeground();
  briefLookout();
  if (!fgFullscreen) keepBelowBar(win32.foregroundWindow());
}

// A video or game entering or leaving fullscreen in its own window changes no foreground window, and
// Explorer's message about it comes up to a third of a second late or not at all: the bar was missing for
// a moment after every fullscreen video. So whether the window in front covers a monitor is looked at often,
// and the bars are brought in line only when that changes. The same goes for the hot corners and the keyboard
// layout. All of it is looked at on a thread of its own (lookout.js), which has to know a few things for that.
let tellLookout = null;
let lookoutKnows = '';
let covered = -1, coveredNow = -1;
let connection = null; // to the internet: see network.js
function briefLookout() {
  if (!tellLookout || quitting || !alive(topbar)) return;
  const all = screen.getAllDisplays().map((d) => d.bounds);
  const mons = [...bars.values()].map((b) => ({ id: b.id, ...b.phys(), away: b.away, open: corner.openOnLeft(b.bounds(), all) }));
  const seen = mons.some((m) => !m.away); // while games or videos cover every monitor, nobody sees the bar
  const what = { mons, corner: !!prefsNow.hotCorner, layout: seen && !!prefsNow.showLayout, net: seen };
  const text = JSON.stringify(what);
  if (text === lookoutKnows) return;
  lookoutKnows = text;
  tellLookout(what);
}
function onSeen(m) {
  if (quitting || !alive(topbar)) return;
  if ('covered' in m) { coveredNow = m.covered; coverChanged(); }
  if ('corner' in m) health.timed('hot corner', () => { const bar = bars.get(m.corner); if (bar && !bar.away && prefsNow.hotCorner) toggleOverview(bar); });
  if ('layout' in m) { layout.heard(m.layout); toBars('layout:state', m.layout); dlog('keyboard layout', JSON.stringify(m.layout)); }
  if ('net' in m) { connection = m.net; toBars('net:state', m.net); }
}
function coverChanged() {
  if (quitting || overviewOpen || coveredNow === covered) return;
  covered = coveredNow;
  health.timed('sync bar (cover)', syncBars);
}

// Is the window the user is in fullscreen, on whichever monitor? Then the shell keeps out of its way:
// the mouse wandering onto another monitor must not take focus from it, and the taskbar and the
// window snapshots are left alone.
let fgFullscreen = false;
let fgTimer = null;
function foregroundVerdict() {
  if (overviewOpen) return false;
  const all = [...bars.values()].map((b) => win32.foregroundIsFullscreen(b.phys(), ownHwnds()));
  return all.includes(true) ? true : all.includes(null) ? null : false;
}
function syncForeground() {
  const v = foregroundVerdict();
  if (v === null) return;
  if (v || overviewOpen || !fgFullscreen) { setForegroundFullscreen(v); return; }
  if (!fgTimer) fgTimer = setTimeout(() => {
    fgTimer = null;
    if (!quitting && foregroundVerdict() === false) setForegroundFullscreen(false);
  }, BAR_RETURN_SETTLE_MS);
}
const fullscreenAnywhere = () => fgFullscreen || [...bars.values()].some((b) => b.away);
function setForegroundFullscreen(on) {
  clearTimeout(fgTimer);
  fgTimer = null;
  const was = fgFullscreen;
  fgFullscreen = on;
  pauseHoverFocus('fullscreen', on);
  // The taskbar was left alone meanwhile (see applyTaskbar): put it out of sight again now.
  if (was && !on && taskbarHidden && !trayPeek && !fullscreenAnywhere() && win32.hideTaskbar()) dlog('taskbar re-hidden (bar back)');
}

// The reserved strip only moves maximized windows; a normal window at the top of the screen
// (bounds an app saved before the bar existed, a window dragged up) is moved below the bar,
// as GNOME does. Not while the user is dragging it, and an app that keeps putting itself back
// is left alone after a few tries.
let draggingHwnd = 0;
const belowBarMoves = new Map(); // hwnd -> recent move times
function keepBelowBar(hwnd) {
  if (!hwnd || quitting || overviewOpen || !alive(topbar)) return;
  if (hwnd === draggingHwnd || ownHwnds().includes(hwnd)) return;
  const at = win32.monitorOfWindow(hwnd);
  const bar = at && [...bars.values()].find((b) => samePoint(b.phys(), at.mon));
  if (!bar || bar.away) return;
  const t = Date.now();
  const recent = (belowBarMoves.get(hwnd) || []).filter((x) => t - x < 10000);
  if (recent.length >= 3) return;
  if (win32.keepBelowBar(hwnd, at)) {
    recent.push(t);
    dlog('moved below bar', hwnd);
  }
  if (recent.length) belowBarMoves.set(hwnd, recent);
  else belowBarMoves.delete(hwnd);
}
let sweepTimer = null;
function sweepBelowBar() {
  clearTimeout(sweepTimer);
  // The work area settles a moment after the AppBar position is set.
  sweepTimer = setTimeout(() => {
    if (quitting) return;
    for (const w of win32.listWindows(ownHwnds())) keepBelowBar(w.hwnd);
  }, 500);
}

// After the lock screen, put everything back in a known state.
function onUnlock() {
  if (quitting) return;
  slog('unlock-screen');
  closePopover({ restore: false });
  toBars('popover:state', null);
  endTrayPeek();
  if (taskbarHidden) win32.hideTaskbar();
  reserveStrips();
  syncBars();
}

// ---------------------------------------------------------------- overview
function createOverview() {
  const b = overviewBounds();
  // Transparent: at the full-size ends of the opening and closing the card's wallpaper fades into the
  // real desktop behind (Wallpaper Engine plays its own copy of the video, at another moment than
  // ours), instead of being swapped for it in one frame; and a window shown before its first frame
  // is painted shows the desktop, not a black flash.
  // A tool window (WS_EX_TOOLWINDOW): browsers stop drawing when another window covers them whole, but do
  // not count such ones. So a video under the overview goes on, and its live preview with it.
  overview = new BrowserWindow(baseWindowOptions({
    x: b.x, y: b.y, width: b.width, height: b.height,
    type: 'toolbar',
    transparent: true,
    backgroundColor: '#00000000',
  }));
  health.watchWindow('overview', overview);
  overview.setAlwaysOnTop(true, 'pop-up-menu');
  win32.disableDwmTransitions(win32.hwndFromBuffer(overview.getNativeWindowHandle()));
  overviewLoaded = false;
  overview.webContents.on('did-finish-load', () => { overviewLoaded = true; joinCaptureToOverview(); warmOverview(); });
  overview.loadFile(R('overview.html'));

  reviveOnCrash('overview', overview, () => hideOverview());
  overview.webContents.on('console-message', (e) => dlog('[overview]', e.message));
  overview.on('blur', () => {
    dlog('overview blur; fg-other');
    if (overviewOpen && popoverKind === null && backFromGame(overview, () => overviewOpen && popoverKind === null, () => hideOverview({ restore: false }))) return;
    // Clicking another window (e.g. a notification) closes the overview, like in GNOME.
    const left = () => overviewOpen && alive(overview) && !overview.isFocused() && !(popover && popover.isFocused());
    if (left()) setTimeout(async () => {
      // Another workspace (Ctrl+Win+arrow): Windows gave the focus to a window there. The overview stays.
      if (left() && Date.now() > deskSwitchUntil && desktops.state) await desktops.refresh();
      if (!left()) return;
      if (Date.now() < deskSwitchUntil) { keepOverviewInFront(); return; }
      // The game under it took the focus and stayed minimized: then it is to be seen as well.
      const fg = win32.foregroundWindow();
      hideOverview({ restore: false, activate: fg && fg === previousFocus && win32.isMinimized(fg) ? fg : 0 });
    }, 120);
  });
}

// Not by Electron's own show() and hide(), see showAtOnce in win32.js. (isVisible() knows all the same.)
const overviewHwnd = () => win32.hwndFromBuffer(overview.getNativeWindowHandle());
const hideOverviewWindow = () => win32.hideAtOnce(overviewHwnd());
// A page that has never been on the screen draws nothing ahead: the whole first opening after a start was drawn in its
// flight. So it is on the screen once, for a moment, with nothing to be seen of it.
let warming = null;
function warmOverview() {
  if (overviewOpen || overview.isVisible()) return;
  overview.setOpacity(0);
  overview.setIgnoreMouseEvents(true);
  overview.showInactive();
  warming = setTimeout(endWarming, 500);
}
function endWarming() {
  if (!warming) return;
  clearTimeout(warming);
  warming = null;
  if (!alive(overview)) return;
  hideOverviewWindow();
  overview.setIgnoreMouseEvents(false);
  overview.setOpacity(1);
  freeVideoSoon();
}
// Chromium keeps what it has drawn with in the graphics card's memory for as long as there is room: over 200 MB after
// a few openings, half of which nothing needs any more, and a game may. Told that memory is short, it lets go
// of it; the next opening is as smooth as without.
const FREE_VIDEO_AFTER_MS = 15000;
let freeVideoTimer = null;
function freeVideoSoon() {
  clearTimeout(freeVideoTimer);
  freeVideoTimer = setTimeout(() => {
    if (quitting || overviewOpen || !alive(overview) || overview.isVisible()) return;
    const d = overview.webContents.debugger;
    try {
      d.attach('1.3');
      d.sendCommand('Memory.simulatePressureNotification', { level: 'moderate' }).catch(() => {}).finally(() => { try { d.detach(); } catch { /* gone */ } });
    } catch { /* the developer tools are open */ }
  }, FREE_VIDEO_AFTER_MS);
}

const dipRect = (r) => screen.screenToDipRect(null, { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top });
// Windows for the overview, with their on-screen rect in overview-window DIPs (so the
// renderer can fly each preview out of, and back into, the real window).
async function windowsForOverview() {
  const tl = Date.now();
  const list = win32.listWindows(ownHwnds());
  if (desktops.state) { // those of the other workspaces as well
    for (const w of list) w.desk = desktops.state.current;
    const here = new Set(list.map((w) => w.hwnd));
    list.push(...desktops.state.others.filter((w) => !here.has(w.hwnd) && win32.isWindow(w.hwnd)).map((w) => ({ ...w })));
  }
  dlog('listWindows ' + (Date.now() - tl) + 'ms, ' + list.length + ' windows');
  const ob = overviewBounds();
  await Promise.all(list.map(async (w) => {
    w.canEnd = processes.canEnd(w.exe);
    w.icon = await apps.programIcon(w.exe, Math.round(50 * overviewBar().scale()));
    if (w.rect && !w.minimized) {
      const d = dipRect(w.rect);
      w.rect = { x: d.x - ob.x, y: d.y - ob.y, w: d.width, h: d.height };
      const m = screen.getDisplayMatching(d).bounds; // where it lies on its own monitor, in parts of it
      w.at = { x: (d.x - m.x) / m.width, y: (d.y - m.y) / m.height, w: d.width / m.width, h: d.height / m.height };
    } else {
      w.rect = null;
    }
  }));
  return list;
}

// ---------------------------------------------------------------- workspaces (desktops.js)
let lastDesk = '';
let deskSwitchUntil = 0; // the focus wanders off during a switch, and comes back to the overview
let deskBusy = 0;        // changes the overview asked for itself: it gets them as the answer
const desktops = makeDesktops({ log: slog, onChange: desksChanged });
const desksForPage = () => desktops.state && { ids: desktops.state.ids, current: desktops.state.current };
const desksForBar = () => desktops.state && { n: desktops.state.ids.length, at: desktops.state.ids.indexOf(desktops.state.current) };
function desksChanged() {
  const now = desktops.state ? desktops.state.current : '';
  const moved = !!lastDesk && !!now && now !== lastDesk;
  lastDesk = now;
  if (quitting) return;
  toBars('desks:state', desksForBar());
  if (!overviewOpen) return;
  if (moved) { deskSwitchUntil = Date.now() + 700; keepOverviewInFront(); }
  if (!deskBusy) overviewDesks().then((d) => { if (overviewOpen && alive(overview)) overview.webContents.send('overview:desks', d); }).catch(() => {});
}
async function overviewDesks() { return { windows: await windowsForOverview(), desks: desksForPage() }; }
// After a switch the overview goes back to the window in front there (or to the empty desktop).
function topWindow() {
  const top = win32.listWindows(ownHwnds()).find((w) => !w.minimized);
  return top ? top.hwnd : 0;
}
function keepOverviewInFront() {
  previousFocus = topWindow();
  if (!alive(overview) || overview.isFocused()) return;
  win32.forceForeground(win32.hwndFromBuffer(overview.getNativeWindowHandle()));
  overview.focus();
}
// A game in real fullscreen minimizes itself as soon as another window has the focus, and Windows then brings forward
// whatever lies under it. When that came after the overview (or a menu) had taken the focus, it closed, as if the user
// had gone to that window, and the game was gone. So the focus is taken back, and not from under a click. More than
// once: CS2, left again a second after it came back, takes the focus itself up to three times, minimized as it is.
const GAME_LEAVES_MS = 2000, GAME_LEAVES_TIMES = 6;
let leftGame = null; // { hwnd, until, times }
function leavingGame(hwnd) { if (hwnd && win32.coversMonitor(hwnd)) leftGame = { hwnd, until: Date.now() + GAME_LEAVES_MS, times: GAME_LEAVES_TIMES }; }
// win has lost the focus. -> whether it was that; then it gets it back in a moment (Windows is still busy with the other
// window), if it is open still. otherwise: it could not be had.
function backFromGame(win, open, otherwise) {
  if (!leftGame || !leftGame.times || Date.now() > leftGame.until || win32.mouseHeld()) return false;
  // (For a moment before it minimizes itself nobody has the focus.)
  if (!win32.isMinimized(leftGame.hwnd) && win32.foregroundWindow()) return false;
  leftGame.times--;
  health.count('backFromGame');
  setTimeout(() => {
    if (quitting || !alive(win) || !open() || win.isFocused()) return;
    if (!win32.forceForeground(win32.hwndFromBuffer(win.getNativeWindowHandle()))) { otherwise(); return; }
    win.focus();
  }, 10);
  return true;
}
async function duringOverview(change) {
  deskBusy++;
  deskSwitchUntil = Date.now() + 700;
  try { await change(); return await overviewDesks(); } finally { deskBusy--; }
}
ipcMain.handle('desks:go', (_e, id) => duringOverview(() => desktops.go(String(id), false)));
ipcMain.handle('desks:move', (_e, hwnd, id) => duringOverview(() => desktops.move(Number(hwnd), String(id))));
ipcMain.handle('desks:step', (_e, dir) => stepDesk(dir > 0 ? 1 : -1));
ipcMain.handle('desks:get', () => desksForBar());
// The workspace to the left or right; carry: with the window in front.
// One after the other: a second quick press starts from where the first one led.
let deskSteps = Promise.resolve(), stepsWaiting = 0;
function stepDesk(dir, carry = false) {
  if (stepsWaiting > 2) return deskSteps; // the keys are held down
  stepsWaiting++;
  deskSteps = deskSteps.then(() => stepOne(dir, carry)).catch(() => {}).finally(() => { stepsWaiting--; });
  return deskSteps;
}
async function stepOne(dir, carry) {
  const s = desktops.state;
  const to = s && s.ids[s.ids.indexOf(s.current) + dir];
  if (!to) return;
  if (overviewOpen) { overview.webContents.send('overview:step', dir); return; }
  const fg = carry ? win32.foregroundWindow() : 0;
  const hwnd = fg && !ownHwnds().includes(fg) && win32.isTaskWindow(fg) ? fg : 0;
  if (carry && !hwnd) return;
  if (hwnd) await desktops.move(hwnd, to);
  await desktops.go(to, !hwnd);
  if (hwnd) { bringForward(hwnd); return; }
  // Windows can leave the focus with a window of the workspace just left, unseen: typing would go there.
  const now = win32.foregroundWindow();
  if (!overviewOpen && (!now || win32.isAway(now))) win32.forceForeground(topWindow() || (win32.desktopHost() || {}).hwnd || 0);
}
const DESK_KEYS = [['Super+PageUp', -1, false], ['Super+PageDown', 1, false], ['Super+Shift+PageUp', -1, true], ['Super+Shift+PageDown', 1, true]];
function syncDesktops() {
  if (quitting || !restCreated) return;
  for (const [keys, dir, carry] of DESK_KEYS) {
    if (!prefsNow.workspaces) globalShortcut.unregister(keys);
    else if (!globalShortcut.isRegistered(keys)) globalShortcut.register(keys, () => { stepDesk(dir, carry); });
  }
  if (prefsNow.workspaces) desktops.start(); else desktops.stop();
}

// Thumbnails are JPEG (much cheaper to encode and ship than PNG) and cached per window, so the
// overview opens with the previous picture at once and swaps in the fresh one when it arrives.
// Windows are captured at full size and scaled once, with a good filter, to exactly the width
// their preview has on screen (the overview reports it): scaling in steps, or with the
// capturer's fast filter, made the text in them jagged.
const thumbCache = new Map(); // hwnd -> {url,w,h}
const thumbSlots = new Map(); // hwnd -> preview width in device pixels
const THUMB_W = 960;          // until the overview has said how big a preview is
const THUMB_QUALITY = 90;
ipcMain.handle('overview:slots', (_e, slots) => {
  for (const [hwnd, w] of Object.entries(slots || {})) if (w > 0) thumbSlots.set(Number(hwnd), Math.min(3840, Math.round(w)));
  sharpenOthers();
});
// A window alone on its workspace has a big preview there: a picture taken for a small one is taken again.
// (Those of the workspace on screen are drawn live anyway.)
const sharpened = new Map(); // hwnd -> the width it was done for
function sharpenOthers() {
  if (!overviewOpen || !desktops.state) return;
  for (const { hwnd, minimized } of desktops.state.others) {
    const need = thumbSlots.get(hwnd), t = thumbCache.get(hwnd);
    if (minimized || !need || !t || t.w >= need * 0.8 || sharpened.get(hwnd) === need) continue;
    sharpened.set(hwnd, need);
    captureWindowAsync(hwnd, captureWidthFor(hwnd)).then((cap) => {
      if (!cap || quitting) return;
      thumbCache.set(hwnd, thumbFromCapture(cap));
      if (overviewOpen && alive(overview)) overview.webContents.send('overview:thumbs', { [hwnd]: thumbCache.get(hwnd) });
    }).catch(() => {});
  }
}
// The moving previews (live-previews.js), asked for by the overview once it has landed.
ipcMain.handle('overview:live', (_e, widths) => (overviewOpen ? startLivePreviews('overview', widths) : null));
function startLivePreviews(who, widths) {
  if (!prefsNow.livePreviews) return null;
  const t0 = Date.now();
  const wanted = Object.entries(widths || {}).filter(([h, w]) => w > 0 && win32.isWindow(Number(h)));
  const live = wanted.length ? livePreviews.open(who, Object.fromEntries(wanted.map(([h, w]) => [h, Math.min(3840, Math.round(w))]))) : null;
  dlog('live previews:', who, live ? Object.keys(live.at).length + ' in ' + live.width + 'x' + live.height : 'none', (Date.now() - t0) + 'ms');
  return live;
}
// The closing overview keeps showing their last picture; the page lets go of the capture meanwhile.
function endLivePreviews() { setTimeout(() => { if (!overviewOpen) livePreviews.close('overview'); }, OVERVIEW_CLOSE_MS + 400); }
function thumbFrom(img, hwnd) {
  const target = thumbSlots.get(hwnd) || THUMB_W;
  if (img.getSize().width > target) img = img.resize({ width: target, quality: 'best' });
  const size = img.getSize();
  return { url: 'data:image/jpeg;base64,' + img.toJPEG(THUMB_QUALITY).toString('base64'), w: size.width, h: size.height };
}

// ---- Window pictures come from a helper process (capture-worker.js). PrintWindow waits for the
// target app, and the Win-key hook shares this thread: a stall here delays every keystroke on the
// machine. An app that does not answer in time costs the helper its life (it is replaced), not us.
let capWorker = null;
let capSeq = 0;
const capPending = new Map(); // id -> { resolve, timer }
function startCaptureWorker() {
  const w = utilityProcess.fork(path.join(__dirname, 'capture-worker.js'), [], { serviceName: 'Gnomish capture' });
  w.startedAt = Date.now();
  w.on('spawn', () => dlog('capture helper started, pid', w.pid));
  w.on('message', (m) => {
    if (m.ready) { w.ready = true; return; }
    const p = capPending.get(m.id);
    if (!p) return;
    capPending.delete(m.id);
    clearTimeout(p.timer);
    const data = m.data ? Buffer.from(m.data.buffer, m.data.byteOffset, m.data.byteLength) : null;
    p.resolve(data || m.sent ? { hwnd: m.hwnd, width: m.width, height: m.height, sent: !!m.sent, times: m.times, data } : null);
  });
  w.on('exit', () => {
    if (capWorker === w) capWorker = null;
    // Only what was asked of this one: its replacement may already have requests of its own.
    for (const [id, p] of capPending) if (p.worker === w) { capPending.delete(id); clearTimeout(p.timer); p.resolve(null); }
  });
  joinCaptureToOverview(w);
  return w;
}
// The picture of the window in front goes from the helper straight to the overview's page. A new port whenever
// one of the two is new.
let overviewLoaded = false;
function joinCaptureToOverview(worker = capWorker) {
  if (!worker || !overviewLoaded || !alive(overview)) return;
  const { port1, port2 } = new MessageChannelMain();
  worker.postMessage({ port: true }, [port1]);
  overview.webContents.postMessage('front:port', null, [port2]);
}
function stopCaptureWorker() {
  const w = capWorker;
  capWorker = null;
  if (w) w.kill();
}
function captureWindowAsync(hwnd, maxWidth, timeoutMs = 1500, fromScreen = false, more = {}) {
  return new Promise((resolve) => {
    if (quitting) return resolve(null);
    if (!capWorker) capWorker = startCaptureWorker();
    const id = ++capSeq;
    const worker = capWorker;
    const timer = setTimeout(() => {
      capPending.delete(id);
      // Not when it is only starting: put to death each time, it never got to work on a slow machine.
      if (capWorker === worker && (worker.ready || Date.now() - worker.startedAt > 10000)) { // else it has been replaced already
        slog('capture timed out', hwnd, win32.windowClass(hwnd), '- restarting the helper');
        stopCaptureWorker(); // stuck inside PrintWindow
      }
      resolve(null);
    }, timeoutMs);
    capPending.set(id, { resolve, timer, worker });
    capWorker.postMessage({ id, hwnd, maxWidth, fromScreen, ...more });
  });
}
// The helper shrinks a window to twice its preview width (cheap, in GDI); the exact size is then
// reached here with the good filter — a 2:1 step, so that stays quick and the text stays smooth.
const captureWidthFor = (hwnd) => Math.min(1920, 2 * (thumbSlots.get(hwnd) || THUMB_W / 2));
function thumbFromCapture(cap) {
  return thumbFrom(nativeImage.createFromBitmap(cap.data, { width: cap.width, height: cap.height }), cap.hwnd);
}

// Last-frame snapshots so minimized windows still show their content in the overview. Windows
// stops drawing a window once it is minimized, and the minimize event arrives after that, so the
// active window is refreshed every few seconds and again when it loses focus.
// Nothing is captured while a fullscreen app (game) runs or the overview is open.
const SNAPSHOT_EVERY = 4000;
// A window the user stays in: 4 s after the last picture, then 8, then 12. Each has the window drawn once more and
// some megabytes sent here, ~25 ms of work.
const SNAPSHOT_SELDOM = 12000;
let snapshotGap = { hwnd: 0, ms: SNAPSHOT_EVERY };
// The regular picture of the window in front is replaced by the next one 4 s later, nearly always unseen: it is
// kept as it came and turned into a preview (scaled, encoded: ~13 ms of this thread) only when one is needed.
let rawShot = null; // the capture
function keepRawShot() {
  const cap = rawShot;
  rawShot = null;
  if (cap) thumbCache.set(cap.hwnd, health.timed('snapshot encode', () => thumbFromCapture(cap)));
}
const lastSnapshot = new Map(); // hwnd -> time
let lastForeground = 0;
// Windows' notification banners come down from the top of the screen, centred under the bar, as in
// GNOME, instead of in the bottom-right corner. The banner is followed while it stays up: it grows
// (and Windows puts it back in its corner) when more notifications stack in it.
let toastTimer = null;
function centreToast(hwnd) {
  if (!win32.isToastWindow(hwnd)) return;
  const scale = mainBar.scale();
  const m = mainBar.phys();
  const place = () => win32.placeToast(hwnd, (m.left + m.right) / 2, m.top + Math.round(((mainBar.away ? 0 : BAR_H) + 8) * scale));
  clearInterval(toastTimer);
  if (!place()) return;
  const t0 = Date.now();
  toastTimer = setInterval(() => {
    if (!place() || Date.now() - t0 > 60000) { clearInterval(toastTimer); toastTimer = null; }
  }, 100);
}
// See 'frames:watch' in topbar.js: how late the bar's frames are, for a few seconds after an app comes forward.
let frameWatchAt = 0;
function watchBarFrames(hwnd) {
  if (mainBar.away || !alive(topbar) || ownHwnds().includes(hwnd) || Date.now() - frameWatchAt < 4000) return;
  frameWatchAt = Date.now();
  topbar.webContents.send('frames:watch', 8000);
}
ipcMain.on('diag:live', (_e, why) => slog('no moving previews:', why.slice(0, 200)));
ipcMain.on('diag:frames', (_e, info) => {
  const worst = Math.round(Number(info && info.worst) || 0);
  slog(`bar frames stalled: worst ${worst}ms, ${Math.round(Number(info && info.over) || 0)} gaps over 250ms; lately:`, health.recentTrace(10000));
});
function onWindowEvent(kind, hwnd) {
  if (kind === 'uncloak' || kind === 'foreground') desktops.stir();
  if (kind === 'uncloak') return win32.isStartMenu(hwnd) ? onStartMenu() : centreToast(hwnd);
  if (kind === 'minimize') return snapshotWindow(hwnd, true);
  if (kind === 'movestart') { draggingHwnd = hwnd; return; }
  if (kind === 'moveend') { draggingHwnd = 0; keepBelowBar(hwnd); return; }
  health.trace('foreground', hwnd, win32.windowClass(hwnd));
  watchBarFrames(hwnd);
  // a fullscreen app coming forward: hide the bar now, not up to a second later
  health.timed('sync bar', syncBars);
  health.timed('keep below bar', () => keepBelowBar(hwnd));
  const prev = lastForeground;
  lastForeground = hwnd;
  switcher.used(win32.taskWindowOf(hwnd));
  // Focus moving to the overview: it captures everything itself.
  if (prev && prev !== hwnd && !ownHwnds().includes(hwnd)) setTimeout(() => snapshotWindow(prev, false), 0);
}
async function snapshotWindow(hwnd, now) {
  if (ownHwnds().includes(hwnd) || !win32.isTaskWindow(hwnd)) return;
  // A game that minimizes itself is not to be asked for anything while it gives the screen back.
  if (now && thumbCache.has(hwnd) && win32.looksLikeGame(hwnd)) return;
  // A game or video being left: drawing it into a picture would hold it up in the very moment of the switch
  // (and games often do not answer, which cost the helper its life). The picture it has will do; the first
  // one is taken a little later, when things have settled.
  if (!now && win32.coversMonitor(hwnd)) {
    if (thumbCache.has(hwnd) || Date.now() - (lastSnapshot.get(hwnd) || 0) < 60000) return;
    lastSnapshot.set(hwnd, Date.now());
    await new Promise((r) => setTimeout(r, 2000));
    if (quitting || overviewOpen || !win32.isWindow(hwnd) || win32.foregroundWindow() === hwnd) return;
    lastSnapshot.delete(hwnd);
  }
  const t = Date.now();
  const last = lastSnapshot.get(hwnd) || 0;
  if (snapshotGap.hwnd !== hwnd) snapshotGap = { hwnd, ms: SNAPSHOT_EVERY };
  // (Just left: its last look counts, however long the user was in it.)
  const gap = win32.foregroundWindow() === hwnd ? snapshotGap.ms : SNAPSHOT_EVERY;
  if (!now && t - last < gap - 500) return;
  // No keyboard or mouse input since the last picture of this window: it is very likely unchanged
  // (reading, a paused page), so the capture (~40 ms of helper and encoding work, every 4 s, about
  // half of what the shell costs at idle) is skipped. A video playing on its own keeps the frame from
  // the last time the user touched anything, which is fine for a preview.
  if (!now && last && powerMonitor.getSystemIdleTime() * 1000 >= t - last) return;
  lastSnapshot.set(hwnd, t);
  snapshotGap.ms = Math.min(snapshotGap.ms + SNAPSHOT_EVERY, SNAPSHOT_SELDOM);
  const cap = await captureWindowAsync(hwnd, captureWidthFor(hwnd));
  if (quitting) return;
  if (!cap) { // minimized before it could be drawn: the last regular picture is the one to show
    if (rawShot && rawShot.hwnd === hwnd) keepRawShot();
    return;
  }
  if (rawShot && rawShot.hwnd !== hwnd) keepRawShot();
  rawShot = cap;
  if (now || win32.foregroundWindow() !== hwnd) keepRawShot(); // not in front any more
  // Windows long gone, if the overview (which tidies up as well) is never opened.
  if (thumbCache.size > 30) for (const m of [thumbCache, thumbSlots, lastSnapshot, belowBarMoves]) for (const k of [...m.keys()]) if (!win32.isWindow(k)) m.delete(k);
  dlog('snapshot', now ? 'minimize' : 'blur', hwnd, (Date.now() - t) + 'ms');
}

// A shell window is shown only once its renderer has laid out the first frame of the new state
// (it answers 'renderer:ready'); showing it earlier flashes whatever it drew last time.
// Each handshake has its own token, so a late answer to an earlier one never counts.
const readyWaits = new Map(); // token -> resolve
let readyToken = 0;
ipcMain.handle('renderer:ready', (_e, token) => {
  const r = readyWaits.get(token);
  if (r) { readyWaits.delete(token); r(true); }
});
function rendererReady(ms = 250) {
  const token = ++readyToken;
  const promise = new Promise((resolve) => {
    readyWaits.set(token, resolve);
    setTimeout(() => { if (readyWaits.delete(token)) resolve(false); }, ms);
  });
  return { token, promise };
}

// Every open/close bumps the generation, so a slow open (window list, renderer handshake) that
// was overtaken by a close — or a close timer overtaken by a reopen — does nothing.
let overviewGen = 0;
let frontSeq = 0; // numbers the pictures of the window in front
// The window in front opens the flight at full size, over itself: its picture is cut out of the screen (the overview
// is not up yet), so the first frame is exactly what was on screen — no older picture, no gray placeholder over a
// game. Full size: it is shown full size first (a small picture stretched over the screen was a blur). The usual
// one, scaled to the preview, replaces it once the flight has landed.
// Over a game the page does without what costs the graphics card most (see `light` there), and the game itself is
// not asked to draw its preview (many never answer): it is made from this picture.
// -> null when there is no such window, or the overview (still closing) or a menu lies over it
function shootFront() {
  const hwnd = win32.foregroundWindow();
  if (!hwnd || overview.isVisible() || popoverKind !== null || ownHwnds().includes(hwnd)) return null;
  const game = win32.looksLikeGame(hwnd), seq = ++frontSeq;
  return { hwnd, game, seq, at: Date.now(), shot: captureWindowAsync(hwnd, 0, 400, true, { front: seq, keep: game || !thumbCache.has(hwnd) }) };
}
// The copy waits for the graphics card, longest of all that an opening waits for: it is begun when Win goes down, a
// tenth of a second before the tap is over. For Win+<key> it is made for nothing.
let earlyFront = null;
const EARLY_MS = 350; // Win held for longer: the picture is too old
function onSuperDown() {
  if (!quitting && restCreated && !overviewOpen && alive(overview)) earlyFront = shootFront();
}
let overviewHideTimer = null;

// Debug only: how long the main thread was blocked (timer drift) over the next `ms`.
function watchLag(tag, ms = 1500) {
  if (!DEBUG_DIR) return;
  let last = Date.now(), worst = 0, total = 0, n = 0;
  const iv = setInterval(() => {
    const now = Date.now();
    const lag = now - last - 8;
    last = now;
    if (lag > worst) worst = lag;
    if (lag > 12) { total += lag; n++; }
  }, 8);
  setTimeout(() => { clearInterval(iv); dlog(`main-thread lag ${tag}: worst=${worst}ms stalls(>12ms)=${n} total=${total}ms`); }, ms);
}

let overviewLight = false; // opened over a game
async function showOverview(mode = 'windows', bar = mainBar) {
  if (!overview) return;
  if (overviewOpen) { overview.webContents.send('overview:mode', mode); return; }
  endWarming();
  const gen = ++overviewGen;
  const T0 = Date.now();
  watchLag('open');
  cancelOverviewHide(); // reopened while the closing animation was still running
  overviewClosingUntil = 0;
  // On another monitor than last time; still closing there, it goes at once.
  const moved = overviewBar() !== bar;
  if (moved && overview.isVisible()) hideOverviewWindow();
  overviewBarId = bar.id;
  if (popoverKind === null && !overview.isVisible()) rememberFocus();
  const fg = win32.foregroundWindow();
  const early = earlyFront;
  earlyFront = null;
  const shot = early && early.hwnd === fg && T0 - early.at < EARLY_MS && !overview.isVisible() && popoverKind === null ? early : shootFront();
  const game = !!shot && shot.game;
  if (!overview.isVisible()) overviewLight = game; // (else turned around while closing: as it was)
  overviewOpen = true;
  pauseHoverFocus('overview', true);
  closePopover({ restore: false });
  for (const b of bars.values()) b.send('overview:state', b === bar);
  const place = overviewBounds();
  overview.setBounds(place);
  // (Tidied up as well: a window that closed by itself on another workspace gave no sign.)
  await Promise.race([desktops.refresh(true), new Promise((r) => setTimeout(r, 80))]);
  if (gen !== overviewGen) return;
  const tDesks = Date.now() - T0;
  const windows = await windowsForOverview();
  const desks = desksForPage();
  if (gen !== overviewGen) return;
  const tWindows = Date.now() - T0;
  const front = !!shot && windows.some((w) => w.hwnd === fg && !w.minimized);
  if (!front || !rawShot || rawShot.hwnd !== fg) keepRawShot(); // else it is needed only if that picture fails
  const there = new Set(windows.map((w) => w.hwnd));
  // Per-window bookkeeping of windows that are gone does not pile up.
  for (const m of [thumbCache, thumbSlots, lastSnapshot, belowBarMoves]) for (const k of [...m.keys()]) if (!there.has(k)) m.delete(k);
  const cached = {};
  for (const w of windows) if (thumbCache.has(w.hwnd)) cached[w.hwnd] = thumbCache.get(w.hwnd);
  const ready = rendererReady(moved ? 600 : 300); // laid out anew for the other monitor
  // resume: still on screen (closing) — the renderer turns the animation around instead of restarting.
  overview.webContents.send('overview:open', { windows, desks, mode, light: overviewLight, thumbs: cached, front: front ? shot.seq : 0, token: ready.token, resume: overview.isVisible(), place: { width: place.width, height: place.height, monitorX: place.x, monitorY: place.y - BAR_H } });
  // Windows never seen before get their picture as soon as it can be had. The others have one, and the page puts
  // fresh ones in only once the flight is over: having every window drawn anew in its first moments cost it frames.
  captureThumbnails(windows.filter((w) => !thumbCache.has(w.hwnd)), gen);
  // The picture of the window in front takes the longest (it is a screenful): the renderer lays out everything
  // else meanwhile, and puts it in at last.
  let gameShown = false, shotTimes = '';
  if (front) {
    const cap = await Promise.race([shot.shot, new Promise((r) => setTimeout(() => r(null), 150))]);
    let picture = null;
    if (cap && cap.sent) {
      if (rawShot && rawShot.hwnd === fg) rawShot = null; // a fresh preview follows
      gameShown = game && !!cap.data;
      shotTimes = ` (${cap.width}x${cap.height} asked ${cap.times[0] - T0}, drawn ${cap.times[1] - T0}, sent ${cap.times[2] - T0}, kept ${!!cap.data})`;
      if (cap.data) setTimeout(() => keepFront(cap, game), game ? THUMBS_AFTER_MS : 0);
      if (gameShown && gen === overviewGen && !overview.isVisible() && !staying.has(fg)) coverGame(fg, cap, place);
    } else if (cap && gen === overviewGen) {
      const img = nativeImage.createFromBitmap(cap.data, { width: cap.width, height: cap.height });
      picture = { url: 'data:image/jpeg;base64,' + img.toJPEG(85).toString('base64'), w: cap.width, h: cap.height };
      if (rawShot && rawShot.hwnd === fg) rawShot = null; // a fresh preview follows
      // Kept only if the usual capture fails (games PrintWindow draws black).
      if (!thumbCache.has(fg)) thumbCache.set(fg, picture);
    } else if (rawShot && rawShot.hwnd === fg) { keepRawShot(); picture = thumbCache.get(fg); }
    if (gen !== overviewGen) return;
    if (!cap || !cap.sent) overview.webContents.send('overview:front', { token: ready.token, hwnd: fg, picture });
  }
  const T1 = Date.now();
  const ok = await ready.promise;
  const T2 = Date.now();
  if (gen !== overviewGen) return;
  leavingGame(fg);
  gameCover.lay(-1); // on top of everything, and then under the overview
  win32.showAtOnce(overviewHwnd());
  gameCover.lay(overviewHwnd());
  // The flight starts now; the rest can be done meanwhile. While a game in real fullscreen gives the screen back,
  // moving the bar and taking the focus hold this thread up for 50-100 ms, and the page's first frame is not put on the
  // screen without it: so that frame comes first.
  const flying = game ? rendererReady(FIRST_FRAME_MS) : null;
  overview.webContents.send('overview:shown', flying ? flying.token : 0);
  setTimeout(() => {
    if (gen === overviewGen && overviewOpen) captureThumbnails(windows.filter((w) => cached[w.hwnd] && !(gameShown && w.hwnd === fg)), gen);
  }, THUMBS_AFTER_MS);
  if (game || gameCover.game()) afterGame(gameCover.game() || fg, gen);
  if (flying) {
    await flying.promise;
    if (gen !== overviewGen || !overviewOpen || !alive(overview)) return;
  }
  // Opened over a game or a video: the bar comes back with the overview (which leaves its strip
  // free), fading in while it opens — not before it, over the game, and not a second later.
  if (bar.away) bar.setAway(false);
  setForegroundFullscreen(false);
  const fgOk = win32.forceForeground(win32.hwndFromBuffer(overview.getNativeWindowHandle()));
  overview.focus();
  dlog('overview shown; windows=' + windows.length, 'ready=' + ok, 'foreground=' + fgOk, 'visible=' + overview.isVisible());
  dlog(`open timings: workspaces by ${tDesks}ms, windows by ${tWindows}ms, front picture by ${T1 - T0}ms${shotTimes}, renderer ready ${T2 - T1}ms later, show+focus ${Date.now() - T2}ms, total ${Date.now() - T0}ms`);
  health.count('overviewOpens');
  if (Date.now() - T0 > 400) health.log(`slow overview open: windows by ${tWindows}ms, front picture by ${T1 - T0}ms, renderer ready ${T2 - T1}ms (ok=${ok}), show+focus ${Date.now() - T2}ms`);
  setTimeout(() => overviewOpen && debugSnapshot('open-' + Date.now()), 1500);
}

// A game that leaves as the overview comes lies under it as a picture meanwhile (game-cover.js). One that was seen to
// stay where it is needs none.
const OPAQUE_AFTER_MS = 320; // overview.css: #bg is, long before; but the flight is not disturbed
const staying = new Set();
function coverGame(hwnd, cap, place) {
  const mon = overviewBar().phys(), at = win32.monitorOfWindow(hwnd);
  if (!at || !samePoint(mon, at.mon) || cap.width !== mon.right - mon.left || cap.height !== mon.bottom - mon.top) return;
  gameCover.make(hwnd, cap, mon, screen.dipToScreenRect(null, place).y - mon.top);
}
function afterGame(hwnd, gen) {
  setTimeout(() => { if (gen === overviewGen) gameCover.lift(); }, OPAQUE_AFTER_MS);
  setTimeout(() => {
    if (gen !== overviewGen || !alive(overview) || !overview.isFocused()) return;
    if (win32.isMinimized(hwnd)) { staying.delete(hwnd); return; }
    staying.add(hwnd);
    gameCover.drop();
  }, 400);
}
// One that was minimized before the overview came, and is chosen in it: its preview will do for the picture.
function coverReturning(hwnd) {
  const t = thumbCache.get(hwnd), mon = overviewBar().phys(), width = mon.right - mon.left, height = mon.bottom - mon.top;
  const data = nativeImage.createFromDataURL(t.url).resize({ width, height, quality: 'good' }).toBitmap();
  return gameCover.make(hwnd, { data, width, height }, mon, screen.dipToScreenRect(null, overviewBounds()).y - mon.top);
}
// The game is back in front of its picture, which goes once the game draws again.
const GAME_DRAWS_MS = 150;
function uncoverGame(hwnd) {
  const t0 = Date.now();
  let back = 0;
  const look = () => {
    if (overviewOpen || gameCover.game() !== hwnd) return;
    if (!back && !win32.isMinimized(hwnd)) back = Date.now();
    if (Date.now() - (back || t0) > (back ? GAME_DRAWS_MS : 1500)) gameCover.drop(); else setTimeout(look, 30);
  };
  look();
}

const FIRST_FRAME_MS = 60;
const THUMBS_AFTER_MS = 160; // most of the way is behind them by then
// The first picture ever of a window; kept only if the usual capture fails (games PrintWindow draws black).
function keepFront(cap, anew = false) {
  if (quitting || (!anew && thumbCache.has(cap.hwnd))) return;
  const t = thumbFromCapture(cap);
  thumbCache.set(cap.hwnd, t);
  if (overviewOpen && alive(overview)) overview.webContents.send('overview:thumbs', { [cap.hwnd]: t });
}

// Minimized windows are not drawn by Windows: they keep their last snapshot (see snapshotWindow).
async function captureThumbnails(windows, gen) {
  const t0 = Date.now();
  // On another workspace nothing moves: the picture taken when the window was last seen will do.
  const elsewhere = (w) => !!desktops.state && w.desk !== desktops.state.current;
  // Nor is a game behind other windows asked again, and one without a picture comes last: it may never answer,
  // which costs the helper its life and all the others in the queue their pictures.
  const game = new Set(windows.filter((w) => !w.minimized && win32.looksLikeGame(w.hwnd)).map((w) => w.hwnd));
  const visible = windows.filter((w) => !w.minimized && !((elsewhere(w) || game.has(w.hwnd)) && thumbCache.has(w.hwnd)))
    .sort((a, b) => game.has(a.hwnd) - game.has(b.hwnd));
  const failed = [];
  await Promise.all(visible.map(async (w) => {
    try {
      const cap = await captureWindowAsync(w.hwnd, captureWidthFor(w.hwnd));
      if (gen !== overviewGen || !overviewOpen || !alive(overview)) return;
      if (!cap) { if (!elsewhere(w)) failed.push(w.hwnd); return; }
      const t = thumbFromCapture(cap);
      thumbCache.set(w.hwnd, t);
      overview.webContents.send('overview:thumbs', { [w.hwnd]: t });
      dlog('  thumb', w.hwnd, cap.width + 'x' + cap.height, '->', t.w + 'x' + t.h, Math.round(t.url.length / 1024) + 'KB', 'at +' + (Date.now() - t0) + 'ms');
    } catch (e) { console.error('thumbnail failed', e); }
  }));
  dlog('thumbnails', (visible.length - failed.length) + '/' + visible.length, (Date.now() - t0) + 'ms');
  // Some apps (CEF ones like Steam while covered) are all black to PrintWindow. Those with no picture
  // yet get one from the system capturer — slower and on this thread, so only for them, only once.
  const missing = failed.filter((h) => !thumbCache.has(h));
  if (missing.length) fallbackCapture(missing, gen);
}

let fallbackBusy = false;
async function fallbackCapture(hwnds, gen) {
  if (fallbackBusy) return;
  fallbackBusy = true;
  try {
    // Not while the overview is flying in or while someone is typing a search: a moment later.
    await new Promise((r) => setTimeout(r, 900));
    if (gen !== overviewGen || !overviewOpen || !alive(overview)) return;
    const t0 = Date.now();
    const phys = screen.dipToScreenRect(null, overviewBar().bounds());
    const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: phys.width, height: phys.height }, fetchWindowIcons: false });
    const want = new Set(hwnds);
    for (const s of sources) {
      const m = /^window:(\d+):/.exec(s.id);
      if (!m || !want.has(Number(m[1])) || s.thumbnail.isEmpty()) continue;
      const hwnd = Number(m[1]);
      const t = thumbFrom(s.thumbnail, hwnd);
      thumbCache.set(hwnd, t);
      if (overviewOpen && alive(overview)) overview.webContents.send('overview:thumbs', { [hwnd]: t });
      dlog('  fallback thumb', hwnd, '-> ' + t.w + 'x' + t.h, 'in ' + (Date.now() - t0) + 'ms');
      await new Promise((r) => setImmediate(r));
    }
  } catch (e) { console.error('fallback capture failed', e); }
  finally { fallbackBusy = false; }
}

// restore: give focus back to the window that had it before the overview opened
// (Esc, Win, clicking empty space). Not when a window/app was picked or focus moved elsewhere.
// activate: the window to focus. It is focused *now*, while the overview still owns the
// foreground (Windows refuses SetForegroundWindow to a process that has already lost it —
// which is what made the wrong window come up before). The overview is always-on-top, so the
// switch happens unseen under it; the closing animation then flies that window into place.
const OVERVIEW_CLOSE_MS = 305; // overview.css: until the preview has given way to the window (300), plus a frame
function hideOverview({ restore = true, activate = 0 } = {}) {
  if (!overviewOpen) return Promise.resolve();
  overviewOpen = false;
  systemSearch.rest();
  setTimeout(coverChanged, 50);
  if (Date.now() - iconsLookedAt > ICONS_LOOK_MS) { iconsLookedAt = Date.now(); setTimeout(() => lookForNewIcons().catch(() => {}), 1500); }
  const gen = ++overviewGen;
  endLivePreviews();
  // "Focus on hover" stays paused until the overview is really gone: with the pointer still over it
  // (it takes a moment to close) Windows would activate the overview again — taking the focus off the
  // window just chosen — and when it hid, the focus fell to whatever window came next.
  if (DEBUG_DIR) dlog('overview hide restore=' + restore, 'activate=' + activate, (new Error().stack.split('\n')[2] || '').trim());
  let target = activate;
  watchLag('close');
  if (overview.isVisible()) overviewClosingUntil = Date.now() + OVERVIEW_CLOSE_MS;
  if (!target && restore && canGoBack()) target = previousFocus;
  // That one was closed, or moved to another workspace: the next one here, or the desktop. (Not whatever Windows
  // finds, and not the moved one: the focus would take the user along to its workspace.)
  if (!target && restore && desktops.state) target = topWindow() || (win32.desktopHost() || {}).hwnd || 0;
  // A game takes the graphics card for itself the moment it is in front: with it still under the overview, the flight
  // back came down to a dozen frames a second. So it gets the focus as the flight lands. (One that minimized itself has
  // its picture there until then.)
  let covered = !!target && target === gameCover.game() && overview.isVisible() && win32.isMinimized(target);
  // A minimized window flies to where it will be.
  const back = target && overview.isVisible() && win32.isMinimized(target) ? win32.restoredRect(target) : null;
  const mon = overviewBar().phys();
  const returning = !covered && !!back && thumbCache.has(target) && back.left <= mon.left && back.top <= mon.top && back.right >= mon.right && back.bottom >= mon.bottom;
  if (covered) gameCover.lay(win32.hwndFromBuffer(overview.getNativeWindowHandle())); else gameCover.drop();
  const late = target && overview.isVisible() && (covered || returning || win32.coversMonitor(target));
  const focusTarget = () => {
    const tf = Date.now();
    const ok = bringForward(target);
    dlog('forceForeground took ' + (Date.now() - tf) + 'ms');
    dlog('activate', target, 'ok=' + ok, 'fg=' + win32.foregroundWindow());
    // Back to a game or a video: the bar goes away now, not when the focus event comes round.
    syncBars();
    setTimeout(() => dlog('after close: fg=' + win32.foregroundWindow(), 'target=' + target), OVERVIEW_CLOSE_MS + 200);
  };
  toBars('overview:state', false);
  // Closed before it ever appeared (still collecting windows): nothing to animate.
  if (!overview.isVisible()) {
    if (target) focusTarget();
    overview.webContents.send('overview:close', { target, instant: true });
    pauseHoverFocus('overview', false);
    return Promise.resolve();
  }
  let place = null;
  if (back) { const d = dipRect(back), ob = overviewBounds(); place = { x: d.x - ob.x, y: d.y - ob.y, w: d.width, h: d.height }; }
  // The flight begins meanwhile: bringing a window forward can take some frames.
  overview.webContents.send('overview:close', { target, place });
  if (returning && (covered = coverReturning(target))) gameCover.lay(win32.hwndFromBuffer(overview.getNativeWindowHandle()));
  if (target && !late) focusTarget();
  cancelOverviewHide();
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      overviewHideTimer = null;
      freeVideoSoon();
      if (gen === overviewGen && !overviewOpen && alive(overview)) {
        // (Unless the user has gone to another window meanwhile.)
        if (late && [0, win32.hwndFromBuffer(overview.getNativeWindowHandle())].includes(win32.foregroundWindow())) focusTarget();
        else if (covered) gameCover.drop();
        hideOverviewWindow();
        if (covered) uncoverGame(target);
        wakeWindowsSoon();
        resumeHoverWhenGone('overview', overview, () => !overviewOpen);
      }
      resolve();
    }, OVERVIEW_CLOSE_MS);
    overviewHideTimer = { timer, resolve };
  });
}
// Every window was under the overview, so apps that stop drawing when covered (all Chromium ones)
// need a nudge to start again — see wakeWindows in win32.js. Right after the overview is hidden,
// and once more a moment later for apps that were still busy restoring.
function wakeWindowsSoon() {
  const wake = () => {
    if (quitting || overviewOpen) return;
    const t = Date.now();
    const n = health.timed('wake windows', () => win32.wakeWindows(ownHwnds()));
    dlog('woke ' + n + ' windows in ' + (Date.now() - t) + 'ms');
  };
  wake();
  setTimeout(wake, 250);
}
// A pending close that is overtaken (reopen) still settles, so callers awaiting it go on.
function cancelOverviewHide() {
  if (!overviewHideTimer) return;
  clearTimeout(overviewHideTimer.timer);
  overviewHideTimer.resolve();
  overviewHideTimer = null;
}

function toggleOverview(bar = mainBar) { dlog('toggle, open=' + overviewOpen, 'bar ' + bar.id); overviewOpen ? hideOverview() : showOverview('windows', bar); }

// ---------------------------------------------------------------- Alt+Tab (switcher.js)
const switcher = makeSwitcher({
  createWindow(gone) {
    const b = mainBar.bounds();
    // A tool window, as the overview: browsers under it go on drawing. It never takes the focus.
    const win = new BrowserWindow(baseWindowOptions({ x: b.x, y: b.y, width: b.width, height: b.height, type: 'toolbar', transparent: true, focusable: false, hasShadow: false }));
    health.watchWindow('Alt+Tab', win);
    win.setAlwaysOnTop(true, 'screen-saver');
    win32.disableDwmTransitions(win32.hwndFromBuffer(win.getNativeWindowHandle()));
    win.loadFile(R('switcher.html'));
    reviveOnCrash('switcher', win, gone);
    win.webContents.on('console-message', (e) => dlog('[switcher]', e.message));
    ownHwndCache = null;
    return win;
  },
  windows: () => { closePopover({ restore: false }); return win32.listWindows(ownHwnds()); },
  current: () => {
    const fg = win32.foregroundWindow();
    return win32.taskWindowOf(ownHwnds().includes(fg) ? previousFocus : fg);
  },
  // On the monitor of the window in front.
  place: () => {
    const at = win32.monitorOfWindow(win32.foregroundWindow());
    const bar = (at && [...bars.values()].find((b) => samePoint(b.phys(), at.mon))) || mainBar;
    return { bounds: bar.bounds(), scale: bar.scale() };
  },
  icon: (exe, scale) => apps.programIcon(exe, Math.round(48 * scale)),
  ready: () => rendererReady(400),
  letClicksIn: (win) => win32.letClicksIn(win32.hwndFromBuffer(win.getNativeWindowHandle())),
  picture: (hwnd) => { if (rawShot) keepRawShot(); return thumbCache.get(hwnd); },
  live: (widths) => startLivePreviews('switcher', widths),
  endLive: () => livePreviews.close('switcher'),
  // Without moving previews (or for a window never seen before) a fresh picture of each.
  refresh: async (list, got) => {
    for (const w of list) {
      if (w.minimized || (prefsNow.livePreviews && thumbCache.has(w.hwnd))) continue;
      captureWindowAsync(w.hwnd, captureWidthFor(w.hwnd)).then((cap) => {
        if (!cap || quitting) return;
        thumbCache.set(w.hwnd, thumbFromCapture(cap));
        got(w.hwnd, thumbCache.get(w.hwnd));
      }).catch(() => {});
    }
  },
  activate: (hwnd) => {
    if (overviewOpen) { hideOverview({ restore: false, activate: hwnd }); return; }
    const ok = bringForward(hwnd);
    dlog('switcher activate', hwnd, 'ok=' + ok);
    syncBars();
  },
  shut: (hwnd) => win32.closeWindow(hwnd),
  // (Not isTaskWindow: a window that asks "Save?" is disabled meanwhile, and still there.)
  isThere: (hwnd) => {
    if (win32.isWindow(hwnd) && win32.isShown(hwnd)) return true;
    forgetWindow(hwnd);
    return false;
  },
  altDown: () => win32.altHeld(),
  ended: () => win32.altTabClosed(),
  pause: (on) => pauseHoverFocus('switcher', on),
  log: (s) => dlog(s),
});

// ---------------------------------------------------------------- focus hand-back
let previousFocus = 0;
function rememberFocus() {
  const fg = win32.foregroundWindow();
  if (fg && !ownHwnds().includes(fg)) previousFocus = win32.isStartOrSearch(fg) ? topWindow() : fg;
}
const canGoBack = () => !!previousFocus && win32.isWindow(previousFocus) && !win32.isAway(previousFocus);
function restoreFocus() {
  if (canGoBack()) bringForward(previousFocus);
}

// ---------------------------------------------------------------- popover (calendar / quick settings)
function createPopover() {
  popover = health.watchWindow('menu', new BrowserWindow(baseWindowOptions({ width: 360, height: 420, transparent: true, hasShadow: false })));
  popover.setAlwaysOnTop(true, 'screen-saver');
  win32.disableDwmTransitions(win32.hwndFromBuffer(popover.getNativeWindowHandle()));
  popover.loadFile(R('popover.html'));
  reviveOnCrash('popover', popover, () => closePopover());
  // Ignored while a card is being opened: hiding the old one (calendar <-> quick settings)
  // blurs the window, and that must not cancel the new one.
  popover.on('blur', () => {
    dlog('popover blur', 'opening=' + popoverOpening, 'focused=' + popover.isFocused(), DEBUG_DIR ? 'fg ' + win32.foregroundInfo() : '');
    // Right after it is shown for the first time a focus-blur-focus can come within 2 ms, the menu being
    // the active window all along: it closed by itself then. A real blur comes with another window active.
    if (win32.foregroundWindow() === win32.hwndFromBuffer(popover.getNativeWindowHandle())) return;
    if (popoverOpening) return;
    const close = () => closePopover({ restore: false });
    if (popoverKind === null || !backFromGame(popover, () => popoverKind !== null, close)) close();
  });
  popover.on('focus', () => dlog('popover focus', 'opening=' + popoverOpening));
}

// popoverKind is what the popover shows (or is about to show); null while closed or closing.
let popoverKind = null;
let popoverBar = null; // the bar it hangs from
let popoverGen = 0;
let popoverHideTimer = null;
let popoverOpening = false;
const POPOVER_CLOSE_MS = 150; // popover.html: .card.leaving

async function openPopover(kind, anchorX, width, height, bar = mainBar) {
  if (!popover) return;
  if (popoverKind === kind && popoverBar === bar) { closePopover(); return; }
  const gen = ++popoverGen;
  clearTimeout(popoverHideTimer);
  popoverHideTimer = null;
  const wasVisible = popover.isVisible();
  if (!wasVisible && !overviewOpen) rememberFocus();
  const mediaKnown = watchMedia(kind === 'calendar');
  watchNotifications(kind === 'calendar');
  pauseHoverFocus('popover', true);
  // Switching calendar <-> quick settings: the window moves, so drop the old card first
  // instead of letting it jump across the screen.
  popoverOpening = true;
  if (wasVisible) popover.hide();
  popoverKind = kind;
  popoverBar = bar;
  for (const x of bars.values()) x.send('popover:state', x === bar ? kind : null);
  const b = bar.bounds();
  const x = Math.round(Math.max(b.x + 6, Math.min(b.x + b.width - width - 6, b.x + anchorX - width / 2)));
  popover.setBounds({ x, y: b.y + BAR_H, width, height });
  if (mediaKnown) {
    await mediaKnown;
    if (gen !== popoverGen || popoverKind !== kind || quitting || !alive(popover)) return;
  }
  const ready = rendererReady();
  popover.webContents.send('popover:show', { kind, taskbarHidden, darkStyle, focusOnHover: settings.focusOnHover, volume: health.timed('volume', volume.getVolume), wifi: kind === 'quick' && network.hasWifi(), media: kind === 'calendar' ? mediaForPage() : null, notifications: kind === 'calendar' ? notifState : null, token: ready.token });
  audio.follow(kind === 'quick');
  await ready.promise;
  if (gen !== popoverGen || popoverKind !== kind || quitting || !alive(popover)) return;
  leavingGame(win32.foregroundWindow());
  popover.show();
  win32.forceForeground(win32.hwndFromBuffer(popover.getNativeWindowHandle()));
  popover.focus();
  popoverOpening = false;
  dlog('popover shown', kind, 'focused=' + popover.isFocused());
  popover.webContents.send('popover:shown');
}

function closePopover({ restore = true, animate = true } = {}) {
  if (!popover || popoverKind === null) return;
  if (DEBUG_DIR) dlog('popover close', new Error().stack.split('\n').slice(2, 5).map((l) => l.trim()).join(' < '));
  popoverKind = null;
  popoverOpening = false;
  watchMedia(false);
  watchNotifications(false);
  audio.follow(false);
  const gen = ++popoverGen;
  toBars('popover:state', null);
  if (restore) {
    if (overviewOpen) overview.focus();
    else restoreFocus();
  }
  // Hover focus waits until the popover is gone (see hideOverview).
  if (!popover.isVisible()) { pauseHoverFocus('popover', false); return; }
  if (!animate) { popover.hide(); resumeHoverWhenGone('popover', popover, () => popoverKind === null); return; }
  popover.webContents.send('popover:hide');
  clearTimeout(popoverHideTimer);
  popoverHideTimer = setTimeout(() => {
    popoverHideTimer = null;
    if (gen === popoverGen && popoverKind === null && alive(popover)) {
      popover.hide();
      resumeHoverWhenGone('popover', popover, () => popoverKind === null);
    }
  }, POPOVER_CLOSE_MS);
}

// "Focus on hover" comes back a moment after one of the shell's own windows has hidden: with
// the pointer still over it, Windows would activate that window instead of the one underneath.
const HOVER_RESUME_DELAY_MS = 150;
function resumeHoverWhenGone(reason, win, stillClosed) {
  setTimeout(() => { if (!quitting && stillClosed() && alive(win) && !win.isVisible()) pauseHoverFocus(reason, false); }, HOVER_RESUME_DELAY_MS);
}

// ---------------------------------------------------------------- IPC
// Programs with a file of their own. (What Steam or the Store starts is started by them, with the rights they have.)
const canBeAdmin = (a) => !!a.exe && !a.id.startsWith('builtin:') && a.exe.toLowerCase() !== process.execPath.toLowerCase();
function catalogForRenderer() {
  return apps.getCatalog().map((a) => ({ id: a.id, name: a.name, exe: a.exe, aumid: a.aumid, folder: a.folder, admin: canBeAdmin(a) }));
}

ipcMain.handle('tip:show', (e, on) => barOf(e.sender).showTip(!!on));
ipcMain.handle('overview:toggle', (e) => toggleOverview(barOf(e.sender)));
ipcMain.handle('overview:show', (e, mode) => showOverview(mode, barOf(e.sender)));
ipcMain.handle('overview:hide', () => hideOverview());

ipcMain.handle('windows:activate', (_e, hwnd) => leaveFor(hwnd));
async function leaveFor(hwnd) {
  const there = desktops.state && desktops.state.others.find((w) => w.hwnd === hwnd);
  if (there) await duringOverview(() => desktops.go(there.desk, false)); // on another workspace
  return hideOverview({ restore: false, activate: hwnd });
}
// Closing a window from its preview: the list comes back as soon as the window is gone (most
// close within a few frames), or after a moment if it stays. One that asks something first ("Save changes?")
// is shown with its question: under the overview nobody would see it.
ipcMain.handle('windows:close', async (_e, hwnd) => {
  if (!win32.dialogOf(hwnd)) win32.closeWindow(hwnd);
  const t0 = Date.now();
  while (win32.isWindow(hwnd) && win32.isTaskWindow(hwnd) && Date.now() - t0 < 450) {
    if (win32.dialogOf(hwnd)) { await leaveFor(hwnd); break; }
    await new Promise((r) => setTimeout(r, 25));
  }
  forgetWindow(hwnd);
  return duringOverview(() => desktops.refresh(true));
});
function forgetWindow(hwnd) {
  thumbCache.delete(hwnd);
  lastSnapshot.delete(hwnd);
  thumbSlots.delete(hwnd);
  sharpened.delete(hwnd);
}
// "End task" in an app's menu: its processes end at once, also when it does not answer or only hides in the tray.
ipcMain.handle('windows:end', async (_e, hwnds, name) => {
  const open = (Array.isArray(hwnds) ? hwnds : []).map(Number).filter((h) => win32.isWindow(h));
  let ok = true;
  const done = new Set();
  for (const h of open) {
    const exe = win32.appPath(h), pid = win32.windowPid(h);
    if (done.has(pid || exe)) continue;
    done.add(pid || exe);
    try { if (!processes.end(exe, pid) && win32.isWindow(h)) ok = false; } catch (e) { ok = false; slog('end task:', e.message); }
  }
  slog('end task:', open.length + ' windows', ok ? 'ok' : 'refused');
  const t0 = Date.now();
  while (ok && open.some((h) => win32.isWindow(h)) && Date.now() - t0 < 1500) await new Promise((r) => setTimeout(r, 25));
  for (const h of open) if (!win32.isWindow(h)) forgetWindow(h);
  if (!ok) notice.show(overviewBar().bounds(), { icon: 'alert', title: tr('endTaskFailed', String(name || '')), text: tr('endTaskWhy') }, baseWindowOptions);
  return duringOverview(() => desktops.refresh(true));
});

ipcMain.handle('apps:list', () => catalogForRenderer());
ipcMain.handle('apps:hide', (_e, id) => {
  apps.hideApp(id);
  favorites = favorites.filter((x) => x !== id);
  apps.saveFavorites(favorites);
  overview && overview.webContents.send('apps:ready'); // renderer reloads the list
});
// Removing a program (uninstall.js). A quiet uninstaller works while the overview stays open; one with a window of
// its own gets the screen, and the icon then goes before the user's eyes the next time the app list is opened.
const removals = new Map(); // app id -> { name, gone, told }: under way
const tellApps = (channel, data) => { if (!quitting && alive(overview)) overview.webContents.send(channel, data); };
// Once: the page sees the icons off.
function tellRemoved(job, ids) {
  if (!job.told) tellApps('apps:removed', ids);
  job.told = true;
}
ipcMain.handle('apps:uninstaller', async (_e, id) => {
  const app = await apps.details(id), plan = app && uninstall.find(app);
  return plan ? { name: plan.name, other: !!plan.other, quiet: plan.quiet } : null;
});
ipcMain.handle('apps:uninstall', async (_e, id) => {
  const entry = !removals.has(id) && await apps.details(id), plan = entry && uninstall.find(entry);
  if (!plan) return;
  const job = { name: entry.name, gone: false, told: false };
  removals.set(id, job);
  if (plan.quiet) tellApps('apps:removing', { id, on: true }); else await hideOverview({ restore: false });
  slog('uninstall:', plan.store ? 'store app' : plan.quiet ? 'quiet' : 'asks');
  let end = 'stays';
  try { end = await uninstall.run(plan, () => job.gone); } catch (e) { slog('uninstall:', (e && e.stack) || String(e)); } finally { removals.delete(id); }
  slog('uninstall:', end);
  if (quitting) return;
  if (end === 'gone') {
    // One package of the Store may hold several apps.
    const ids = plan.store ? apps.getCatalog().filter((a) => a.id === id || uninstall.familyOf(a.aumid).join('_') === plan.store.family).map((a) => a.id) : [id];
    tellRemoved(job, ids);
    favorites = favorites.filter((x) => !ids.includes(x));
    apps.saveFavorites(favorites, ids);
    await apps.forget(ids);
    rescanSoon(CATALOG_RESCAN_DELAY);
  } else {
    if (plan.quiet) tellApps('apps:removing', { id, on: false });
    if (plan.quiet && end === 'stays') notice.show(overviewBar().bounds(), { icon: 'alert', title: tr('uninstallFailed', entry.name), text: tr('uninstallWhy') }, baseWindowOptions);
  }
});
ipcMain.handle('apps:icon', (_e, id, px) => {
  const a = CONSOLES[id] ? { iconSource: CONSOLES[id].icon } : apps.getCatalog().find((x) => x.id === id);
  return a ? apps.iconAt(a.iconSource, Math.min(256, Math.max(16, Math.round(Number(px) || 72)))) : null;
});
ipcMain.handle('apps:launch', async (_e, id) => {
  const a = apps.getCatalog().find((x) => x.id === id);
  await hideOverview({ restore: false });
  await apps.launch(a);
});
ipcMain.handle('apps:launch-admin', async (_e, id) => {
  const a = apps.getCatalog().find((x) => x.id === id);
  if (a && canBeAdmin(a)) slog('as administrator:', await runAsAdmin(a.launch) ? 'started' : 'not started');
});
// Windows asks its question while the overview is still in front: asked by a program in the background, it is only a
// blinking button on the taskbar, which the shell hides. After a "no" the overview is still there. -> started or not
async function runAsAdmin(file, params = '', dir = null) {
  const ok = await win32.shellExecuteAsync(file, params, 'runas', win32.hwndFromBuffer(overview.getNativeWindowHandle()), dir);
  if (ok) await hideOverview({ restore: false });
  return ok;
}

ipcMain.handle('favorites:get', () => favorites);
ipcMain.handle('favorites:set', (_e, ids) => {
  favorites = ids.filter((id) => apps.getCatalog().some((a) => a.id === id));
  apps.saveFavorites(favorites);
  overview && overview.webContents.send('favorites:changed', favorites);
  return favorites;
});

// How the internet is reached (cable / Wi-Fi / none), for the top bar's network icon.
// What the lookout saw last; it looks again at once.
ipcMain.handle('net:get', () => {
  if (tellLookout) tellLookout({ netNow: true });
  return connection || network.connection();
});
// The flag of the keyboard layout (layout.js); a click on it goes to the next one.
ipcMain.handle('layout:get', () => layout.state());
ipcMain.handle('layout:next', () => layout.next());
// Wi-Fi in quick settings (wifi.js). Asked for the list of networks the first time, Windows may put a question
// about location: only when the user opens that list, not for the name on the button.
ipcMain.handle('wifi:state', async (_e, o) => {
  const list = !!(o && o.list) || !!settings.wifiSeen;
  const s = await wifi.state({ list, scan: !!(o && o.scan) });
  if (s && s.networks && !settings.wifiSeen) { settings.wifiSeen = true; saveSettings(); }
  if (s && s.denied && settings.wifiSeen) { settings.wifiSeen = false; saveSettings(); }
  return s;
});
ipcMain.handle('wifi:join', async (_e, id, password) => {
  const r = await wifi.join(id, password);
  slog('wifi join: ' + (r && r.ok ? 'ok' : 'failed'));
  return r;
});
ipcMain.handle('wifi:leave', () => wifi.leave());
ipcMain.handle('wifi:forget', (_e, id) => wifi.forget(id));
ipcMain.handle('wifi:radio', (_e, on) => wifi.radio(on));

// Charge of the wireless mouse and headset, left of the top bar's status icons. Running low is said once, on
// the monitor the user is at, over a game too: the bar with its red number is not seen there.
function warnLowCharge(what, d) {
  if (quitting) return;
  const at = win32.monitorOfWindow(win32.foregroundWindow());
  const bar = (at && [...bars.values()].find((b) => samePoint(b.phys(), at.mon))) || mainBar;
  slog('low charge:', what, d.level + '%');
  notice.show(bar.bounds(), {
    icon: what === 'mouse' ? 'mouse' : 'headphones',
    title: tr(what === 'mouse' ? 'mouseLow' : 'headsetLow', d.level),
    text: tr('timeToCharge', d.name),
  }, baseWindowOptions);
}
ipcMain.handle('battery:get', () => battery.get());
ipcMain.handle('battery:own', () => win32.hasBattery()); // the computer's own

// System volume for the quick-settings slider. get -> { level 0..1, muted } or null (no audio device).
ipcMain.handle('volume:set', (_e, level) => { volume.setVolume(level); audio.lookSoon(); });
ipcMain.handle('volume:mute', (_e, muted) => { volume.setMuted(!!muted); audio.lookSoon(); return volume.getVolume(); });
// For the bar's speaker icon: null (no device) or { on }. Followed by audio.js; asked here only before its first look.
ipcMain.handle('volume:get', () => {
  if (audio.vol() !== undefined) return audio.vol();
  const v = volume.getVolume();
  return v && { on: !v.muted && v.level > 0 };
});
// Speakers, headphones...: the list behind the speaker button, and choosing one (answers with how things
// are afterwards: each device has a volume of its own).
ipcMain.handle('audio:devices', () => volume.listDevices());
ipcMain.handle('audio:select', (_e, id) => {
  const ok = volume.selectDevice(String(id));
  slog('audio output chosen: ' + (ok ? 'ok' : 'failed'));
  audio.lookSoon();
  return { ok, devices: volume.listDevices(), volume: volume.getVolume() };
});

// The microphone (for the bar's icon and the menu) and the volume of each program.
ipcMain.handle('mic:get', () => audio.mic());
ipcMain.handle('mic:mute', (_e, muted) => audio.setMicMuted(!!muted));
const micInfo = async () => { const [devices, mic] = await Promise.all([audio.mics(), audio.micState()]); return devices && mic && { devices, mic }; };
ipcMain.handle('mic:devices', micInfo);
ipcMain.handle('mic:select', async (_e, id) => {
  slog('microphone chosen: ' + ((await audio.selectMic(String(id))) ? 'ok' : 'failed'));
  return micInfo();
});
const programExe = new Map(); // key -> exe, of the programs listed so far
ipcMain.handle('programs:list', async () => {
  const list = await audio.programs();
  if (!list) return null;
  return list.map(({ exe, ...p }) => {
    if (!exe) return p;
    programExe.set(p.key, exe);
    const known = owner.find(apps.getCatalog(), exe);
    return known ? { ...p, name: known.name } : p;
  });
});
ipcMain.handle('programs:set', (_e, key, what) => audio.setProgram(key, { level: what && what.level, muted: what && what.muted }));
ipcMain.handle('programs:icon', (_e, key, px) => {
  const exe = programExe.get(key);
  return exe ? apps.programIcon(exe, Math.min(128, Math.max(16, Math.round(Number(px) || 24)))) : null;
});

// Media player in the calendar: media.js tells what is playing while the calendar is open. The cover (some
// hundred KB) goes to the page only when it has changed.
let mediaState = null;
let mediaCoverSent = null;
let mediaCame = null; // called by the first answer after opening
const MEDIA_WAIT_MS = 120; // the calendar opens with the player in place; it waits no longer than this for it
function mediaEntry(s) {
  if (!s) return null;
  const e = s.name ? null : notifEntry({ aumid: s.app });
  const app = s.name || (e && e.name) || s.app.split(/[\\!]/).pop().replace(/\.exe$/i, '');
  return { ...s, app, title: s.title || (s.artist ? '' : app) };
}
function mediaForPage() {
  if (!mediaState || mediaState.artKey === mediaCoverSent) return mediaState && { ...mediaState, art: undefined };
  mediaCoverSent = mediaState.artKey;
  return mediaState;
}
function onMedia(s) {
  mediaState = mediaEntry(s);
  if (mediaCame) { mediaCame(); return; } // it goes along with the calendar
  if (popoverKind === 'calendar' && alive(popover)) popover.webContents.send('media:state', mediaForPage());
}
// -> once it is known what plays, or the wait is over
function watchMedia(on) {
  if (mediaCame) mediaCame();
  if (!on) { media.watch(false); return null; }
  mediaState = null; // what played the last time is no longer true
  mediaCoverSent = null;
  const known = new Promise((resolve) => {
    const timer = setTimeout(() => mediaCame(), MEDIA_WAIT_MS);
    mediaCame = () => { clearTimeout(timer); mediaCame = null; resolve(); };
  });
  media.watch(false);
  media.watch(true);
  return known;
}
ipcMain.handle('media:control', async (_e, cmd) => {
  const s = await media.control(cmd);
  if (!s) return null;
  mediaState = mediaEntry(s);
  return mediaForPage();
});

// Notifications in the calendar: Windows' notification centre, polled while the calendar is open
// (the last answer kept, so the list shows at once next time). Each one is matched to an app of the
// catalog for its icon and for opening it.
let notifState = null;
let notifTimer = null;
let notifBusy = false;
function notifEntry(n) {
  const cat = apps.getCatalog();
  const aumid = (n.aumid || '').toLowerCase();
  const name = (n.app || '').toLowerCase();
  return (aumid && cat.find((a) => a.aumid && a.aumid.toLowerCase() === aumid))
    || (name && cat.find((a) => a.name.toLowerCase() === name))
    // Desktop apps register an AUMID like "com.squirrel.Discord.Discord": the exe's name is in it.
    || (aumid && cat.find((a) => a.exe && aumid.includes(path.basename(a.exe, path.extname(a.exe)).toLowerCase())))
    || null;
}
function withApps(state) {
  if (!state) return state;
  return {
    access: state.access,
    items: state.items.map((n) => {
      const e = notifEntry(n);
      return { ...n, appId: e ? e.id : null, app: n.app || (e && e.name) || '' };
    }),
  };
}
async function pollNotifications() {
  if (notifBusy) return;
  notifBusy = true;
  try { const s = await notifications.list(); if (s) notifState = withApps(s); } finally { notifBusy = false; }
  if (popoverKind === 'calendar' && alive(popover)) popover.webContents.send('notifications:state', notifState);
}
function watchNotifications(on) {
  clearInterval(notifTimer);
  notifTimer = null;
  if (!on) return;
  pollNotifications();
  notifTimer = setInterval(pollNotifications, 2000);
}
ipcMain.handle('notifications:dismiss', async (_e, id) => {
  const s = await notifications.dismiss(id);
  if (s) notifState = withApps(s);
  return notifState;
});
ipcMain.handle('notifications:clear', async () => {
  const s = await notifications.clear();
  if (s) notifState = withApps(s);
  return notifState;
});
// A click opens the app the notification came from (Windows does the same when the notification
// itself carries no action the shell could run) and removes the notification, as GNOME does.
ipcMain.handle('notifications:open', async (_e, id) => {
  const n = notifState && notifState.items.find((x) => x.id === String(id));
  if (!n) return;
  closePopover({ restore: false });
  const e = notifEntry(n);
  if (e) await apps.launch(e);
  else if (n.aumid) execFile('explorer.exe', ['shell:AppsFolder\\' + n.aumid], { windowsHide: true });
  notifications.dismiss(n.id).then((s) => { if (s) notifState = withApps(s); });
});
ipcMain.handle('notifications:icon', (_e, aumid, px) => {
  if (!/^[\w.!-]+$/.test(String(aumid || ''))) return null;
  return apps.iconAt('shell:AppsFolder\\' + aumid, Math.min(128, Math.max(16, Math.round(Number(px) || 32))));
});

// The desktop wallpaper: Wallpaper Engine's current one (video or preview) when it runs, else Windows'.
ipcMain.handle('wallpaper:get', () => wallpaper.current());
// Where the overview's monitor lies in the desktop host's picture (physical pixels), and the pointer
// (screen DIPs) — the capture draws it in, and the overview covers it up (see overview.js).
ipcMain.handle('wallpaper:geometry', () => {
  const host = win32.desktopHost();
  const m = overviewBar().phys();
  return host && { host, monitor: { left: m.left, top: m.top, width: m.right - m.left, height: m.bottom - m.top }, cursor: screen.getCursorScreenPoint() };
});

ipcMain.handle('pointer:at', () => screen.getCursorScreenPoint());

ipcMain.handle('popover:open', (e, kind, anchorX) => {
  const bar = barOf(e.sender);
  if (kind === 'quick') darkStyle = win32.darkMode();
  const size = kind === 'calendar' ? [600, 372] : [400, 330];
  openPopover(kind, anchorX, size[0], size[1], bar);
});

// Windows "dark mode" for apps and the system, as the quick-settings Dark Style toggle.
let darkStyle = true;
ipcMain.handle('popover:close', () => closePopover());
// The popover window is transparent but still catches clicks, so keep it exactly as tall as its card.
ipcMain.handle('popover:resize', (_e, height) => {
  if (!popover) return;
  const b = popover.getBounds();
  popover.setBounds({ ...b, height: Math.max(60, Math.min(900, Math.round(height))) });
});

// ---------------------------------------------------------------- screen recording
// Started from quick settings (or Ctrl+Shift+Alt+R): the menu closes first so it is not in the
// first frames of the video. The top bar's clock turns into the recording island meanwhile.
let recordToggleBusy = false;
async function toggleRecording() {
  if (recorder.busy()) return recorder.stop();
  if (recordToggleBusy) return;
  recordToggleBusy = true;
  try {
    if (popoverKind !== null) {
      closePopover();
      await new Promise((r) => setTimeout(r, POPOVER_CLOSE_MS + 120));
    }
    await recorder.start();
  } finally {
    recordToggleBusy = false;
  }
}
function sendRecordState(st) {
  toBars('rec:state', st);
  if (alive(popover)) popover.webContents.send('rec:state', st);
}
ipcMain.handle('rec:toggle', () => { toggleRecording(); });
ipcMain.handle('rec:state', () => recorder.getState());
ipcMain.handle('rec:reveal', () => recorder.reveal());

// What the menu of "Show apps" opens (systemMenu in overview.js).
const system32 = (file) => path.join(process.env.WINDIR || 'C:\\Windows', 'System32', file);
const SYSTEM_TOOLS = {
  apps: 'ms-settings:appsfeatures', power: 'ms-settings:powersleep', about: 'ms-settings:about', network: 'ms-settings:network', settings: 'ms-settings:',
  events: system32('eventvwr.msc'), devices: system32('devmgmt.msc'), disks: system32('diskmgmt.msc'), computer: system32('compmgmt.msc'),
};
// What the search of the overview offers for "cmd" and the like: id of its icon -> { file (the terminal has a way of its own), icon }.
const CONSOLES = {
  'console:cmd': { file: system32('cmd.exe'), icon: system32('cmd.exe') },
  'console:powershell': { file: system32('WindowsPowerShell\\v1.0\\powershell.exe'), icon: system32('WindowsPowerShell\\v1.0\\powershell.exe') },
  'console:terminal': { icon: 'shell:AppsFolder\\Microsoft.WindowsTerminal_8wekyb3d8bbwe!App' },
};
async function openSystemTool(name) {
  closePopover({ restore: false });
  const { file } = CONSOLES['console:' + name.replace(/-admin$/, '')] || {};
  if (file && name.endsWith('-admin')) return runAsAdmin(file, '', require('os').homedir());
  if (name === 'terminal-admin') {
    const wt = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'wt.exe');
    let there = true;
    try { fs.lstatSync(wt); } catch { there = false; }
    return runAsAdmin(there ? wt : 'powershell.exe', there ? `-d "${require('os').homedir()}"` : '');
  }
  await hideOverview({ restore: false });
  const to = SYSTEM_TOOLS[name];
  let ok = true;
  if (to) ok = to.startsWith('ms-') ? await shell.openExternal(to).then(() => true, () => false) : !(await shell.openPath(to));
  else if (name === 'explorer') ok = await win32.shellExecuteAsync('explorer.exe');
  else if (file) ok = await win32.shellExecuteAsync(file, '', 'open', 0, require('os').homedir());
  else if (name === 'run') win32.showRun();
  else if (name === 'desktop') win32.showDesktop();
  // Windows Terminal comes with Windows 11; without it, PowerShell.
  else if (name === 'terminal') ok = await win32.shellExecuteAsync('wt.exe') || await win32.shellExecuteAsync('powershell.exe');
  if (!ok) slog('did not open:', name);
  return ok;
}
// "Search Windows" in the overview: settings and files, found and shown there (see syssearch.js).
const systemSearch = makeSystemSearch({
  get keep() { return path.join(app.getPath('userData'), 'settings-names.json'); },
  icon: async (file) => { const img = await app.getFileIcon(file, { size: 'normal' }); return img.isEmpty() ? null : img.toDataURL(); },
  openPath: (file) => shell.openPath(file),
  showFile: (file) => { shell.showItemInFolder(file); return true; },
  openAddress: (url) => shell.openExternal(url).then(() => true, () => false),
  run: (file, params) => win32.shellExecuteAsync(file, params),
  log: (...a) => slog(...a),
});
systemSearch.onReady(() => { if (alive(overview)) overview.webContents.send('search:ready'); });
ipcMain.handle('search:start', () => systemSearch.start());
ipcMain.handle('search:find', (_e, text) => systemSearch.find(text));
ipcMain.handle('search:open', async (_e, key) => {
  const what = systemSearch.what(key);
  if (!what) return false;
  await hideOverview({ restore: false });
  const ok = await systemSearch.open(what);
  if (!ok) slog('did not open:', key);
  return ok;
});
ipcMain.handle('system:action', async (_e, action) => {
  if (action.startsWith('open:')) return openSystemTool(action.slice(5));
  const run = (cmd, args) => execFile(cmd, args, { windowsHide: true });
  switch (action) {
    case 'taskmgr': {
      // Task Manager asks for elevation, which a plain CreateProcess cannot do (error 740); the
      // shell's own "open" can, and for an administrator it starts without a prompt.
      closePopover({ restore: false });
      await hideOverview({ restore: false });
      const err = await shell.openPath(path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'Taskmgr.exe'));
      if (err) console.error('Task Manager did not start:', err);
      return !err;
    }
    // Gnomish Center: the same program with --center; when it is open already, that window comes forward.
    // ShellExecute, as for the guardian: the shell could not finish quitting while a libuv child is open.
    case 'center': {
      closePopover({ restore: false });
      await hideOverview({ restore: false });
      return win32.shellExecute(process.execPath, (process.defaultApp ? `"${app.getAppPath()}" ` : '') + '--center', true);
    }
    case 'wifi-settings': closePopover({ restore: false }); return shell.openExternal('ms-settings:network-wifi');
    case 'location-settings': closePopover({ restore: false }); return shell.openExternal('ms-settings:privacy-location');
    case 'lock': closePopover({ restore: false }); return win32.lockWorkStation();
    case 'sleep': {
      closePopover({ restore: false });
      const t0 = Date.now();
      if (await win32.sleep() || Date.now() - t0 > 3000) return true; // (so long: it did sleep, whatever Windows says)
      slog('sleep refused: the usual way then');
      run('rundll32.exe', ['powrprof.dll,SetSuspendState', '0,1,0']);
      return true;
    }
    case 'restart': return run('shutdown.exe', ['/r', '/t', '0']);
    case 'shutdown': return run('shutdown.exe', ['/s', '/t', '0']);
    case 'logout': return run('shutdown.exe', ['/l']);
    case 'quit': return app.quit();
    case 'toggle-taskbar':
      settings.hideTaskbar = !settings.hideTaskbar;
      saveSettings();
      applyTaskbar(settings.hideTaskbar);
      savePref({ hideTaskbar: settings.hideTaskbar });
      return taskbarHidden;
    case 'toggle-hover-focus':
      settings.focusOnHover = !settings.focusOnHover;
      saveSettings();
      applyHoverFocus(); // takes effect once the popover closes (it pauses hover focus)
      savePref({ focusOnHover: settings.focusOnHover });
      return settings.focusOnHover;
    case 'toggle-dark':
      win32.setDarkMode(!win32.darkMode());
      return darkStyle = win32.darkMode();
  }
});

// ---------------------------------------------------------------- settings + Windows taskbar
// The GNOME bar replaces the Windows taskbar by default. The taskbar's original auto-hide
// state is written to disk before it is touched, so it is restored on exit — and, after a
// crash, on the next start/exit — instead of being left in auto-hide forever.
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const settings = { hideTaskbar: true, taskbarOriginalState: null, running: false, focusOnHover: false };

function loadSettings() {
  try { Object.assign(settings, JSON.parse(fs.readFileSync(settingsFile(), 'utf8'))); } catch { /* first run */ }
}
function saveSettings() {
  try {
    fs.mkdirSync(path.dirname(settingsFile()), { recursive: true });
    const tmp = settingsFile() + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(settings, null, 2));
    fs.renameSync(tmp, settingsFile());
  } catch (e) { console.error('cannot save settings', e); }
}

let taskbarWatch = null;
function applyTaskbar(hide) {
  if (hide) {
    if (settings.taskbarOriginalState === null) {
      // Read without waiting on Explorer (see hideTaskbar in win32.js); auto-hide is switched on
      // only once the original state is safely on disk.
      taskbarHidden = true;
      win32.getTaskbarStateAsync().then((state) => {
        if (quitting || !taskbarHidden) return;
        // No taskbar yet (Explorer still starting right after sign-in): ask again shortly.
        if (state === null) { setTimeout(() => { if (!quitting && taskbarHidden) applyTaskbar(true); }, 400); return; }
        if (settings.taskbarOriginalState === null) { settings.taskbarOriginalState = state; saveSettings(); }
        applyTaskbar(true);
      });
      return;
    }
    win32.hideTaskbar();
    // Explorer shows the taskbar again on its own (restart, Ctrl+Esc, some notifications).
    // Not while a game or video is in front: Explorer shows its taskbar (under the game) again and
    // again around fullscreen apps, and hiding it each time made Explorer re-arrange the desktop
    // (and tell every window, the game too) every 1.5 s. It cannot be seen meanwhile (see veil in
    // win32.js) and is hidden again once no monitor has a fullscreen app: one left running while the user
    // works on another monitor is still a game that must not be disturbed.
    if (!taskbarWatch) taskbarWatch = setInterval(() => health.timed('taskbar check', () => {
      if (trayPeek) return;
      if (fullscreenAnywhere()) win32.veilTaskbar();
      else if (win32.hideTaskbar()) { health.count('taskbarRehidden'); dlog('taskbar re-hidden'); }
    }), 1500);
    taskbarHidden = true;
  } else {
    restoreTaskbar();
  }
}
// ending: the shell quits, so everything must be back before this returns.
function restoreTaskbar(ending) {
  endTrayPeek();
  clearInterval(taskbarWatch);
  taskbarWatch = null;
  const back = () => { settings.taskbarOriginalState = null; saveSettings(); };
  if (taskbarHidden || settings.taskbarOriginalState !== null) {
    // The original state is forgotten only once it is back: the guardian needs it if the shell dies before.
    if (ending) { win32.showTaskbar(settings.taskbarOriginalState); back(); } else win32.showTaskbarAsync(settings.taskbarOriginalState).then((done) => { if (done && !quitting) back(); });
  }
  taskbarHidden = false;
}

// ---------------------------------------------------------------- customisation (Gnomish Center)
// prefs.json is shared with Gnomish Center: a change made there is applied here at once, and the
// quick-settings toggles write theirs back so the app shows them too.
let prefsNow = prefs.read();
const pagePrefs = () => prefs.forPage(prefsNow);

// A tap of Win opens the overview, or (switched off) Windows' Start menu; Alt+Tab is the shell's own or
// Windows'. With both switched off there is no hook at all.
let superHooked = false;
let restCreated = false; // the overview, the popover: made once the bar is up
let superHookTurn = Promise.resolve(); // one change after the other: a hook still starting cannot be stopped
function syncSuperHook() {
  superHookTurn = superHookTurn.then(async () => {
    if (quitting) return;
    win32.setHookWants({ tap: prefsNow.winKey, altTab: prefsNow.altTab });
    if (prefsNow.altTab) { if (restCreated) switcher.prepare(); } else { switcher.stop(); ownHwndCache = null; }
    const wanted = prefsNow.winKey || prefsNow.altTab;
    if (superHooked === wanted) return;
    superHooked = wanted;
    if (!superHooked) { win32.stopSuperHook(); slog('super key hook: off'); return; }
    await hookKeys();
  }).catch((e) => slog('super key hook failed:', e.message));
}
async function hookKeys() {
  const where = await win32.startSuperHook(onSuperTap, (what) => { if (!quitting && restCreated) switcher.key(what); }, onWinCombo, onSuperDown);
  slog('super key hook: ' + where);
  win32.guardWinKey();
  if (!where) console.warn('Super key hook unavailable; use Alt+F1');
}
let superTapAt = 0, startTakenAt = 0;
function onSuperTap() {
  if (Date.now() - startTakenAt < 1000) return; // the same press, told late: see onStartMenu
  superTapAt = Date.now();
  toggleOverview();
}
// Win+<key> while Win is kept from Windows (an anti-cheat: see makeKeeper in supertap.js). The usual ones; for the
// others Win is held a little longer first.
const VK_NAMES = { 0x44: 'D', 0x45: 'E', 0x49: 'I', 0x4c: 'L', 0x52: 'R', 0x53: 'S', 0x20: 'Space', 0x09: 'Tab', 0x21: 'PageUp', 0x22: 'PageDown', 0x25: 'Left', 0x27: 'Right' };
function onWinCombo({ vk, ctrl, shift, alt }) {
  if (quitting || !restCreated) return;
  const keys = (ctrl ? 'Ctrl+' : '') + (alt ? 'Alt+' : '') + (shift ? 'Shift+' : '') + (VK_NAMES[vk] || '');
  const open = (what) => win32.shellExecute(what, '', true);
  switch (keys) {
    case 'D': win32.showDesktop(); break;
    case 'E': open('explorer.exe'); break;
    case 'I': open('ms-settings:'); break;
    case 'L': win32.lockWorkStation(); break;
    case 'R': win32.showRun(); break;
    case 'Shift+S': open('ms-screenclip:'); break;
    case 'Space': layout.next(); break;
    case 'Tab': toggleOverview(); break;
    case 'PageUp': case 'PageDown': case 'Shift+PageUp': case 'Shift+PageDown':
      if (prefsNow.workspaces) stepDesk(vk === 0x21 ? -1 : 1, shift);
      break;
    case 'Ctrl+Left': case 'Ctrl+Right': if (prefsNow.workspaces) stepDesk(vk === 0x25 ? -1 : 1, false); break;
    default: dlog('Win combo not done here', vk);
  }
}
// Start opened although Win is the overview's: the hook did not get that press in time, or at all (see
// whyStartOpened in supertap.js). Start is closed, and what Win stands for is done all the same.
const REHOOK_MS = 10 * 60 * 1000, START_CLOSES_MS = 600;
let rehookedAt = 0, startClosing = false;
async function swapStartFor(wanted) {
  startClosing = true;
  try {
    win32.closeStart();
    // Opened before Start is gone, the overview would not get the focus.
    for (const t0 = Date.now(); Date.now() - t0 < START_CLOSES_MS && win32.isStartOrSearch(win32.foregroundWindow());) await new Promise((r) => setTimeout(r, 15));
    win32.forgetEsc();
  } finally { startClosing = false; }
  if (quitting) return;
  if (wanted === overviewOpen) {
    if (wanted) { if (overview.isVisible()) win32.forceForeground(win32.hwndFromBuffer(overview.getNativeWindowHandle())); return; }
    // It closed by itself, and Start gave the focus back to it.
    if (ownHwnds().includes(win32.foregroundWindow())) win32.forceForeground(canGoBack() ? previousFocus : topWindow() || (win32.desktopHost() || {}).hwnd || 0);
    return;
  }
  if (wanted) await showOverview('windows', mainBar); else await hideOverview();
}
function onStartMenu() {
  if (quitting || startClosing || !prefsNow.winKey || !superHooked || !restCreated) return;
  if ((!taskbarHidden || trayPeek) && win32.cursorOnTaskbar()) return; // its button was clicked
  const why = win32.startOpenedBy();
  if (why === 'asked') return;
  const now = Date.now(), tapped = now - superTapAt < 1500;
  startTakenAt = now;
  health.count('startMenuTaken');
  const { late, rehooks, kept } = win32.hookState(), behind = topWindow();
  slog(`Start opened instead of the overview: Win ${why}${tapped ? ', told late' : ''}, came after ${late} ms, hook set anew ${rehooks}x${kept ? ', kept from Windows' : ''}; behind it: ${win32.windowClass(behind)}${win32.outranksUs(behind) ? ' (administrator)' : ''}`);
  // Told late: that press has toggled the overview already. (Start in front closes an open overview by itself.)
  swapStartFor(tapped ? overviewOpen : !(overviewOpen || now < overviewClosingUntil)).catch((e) => slog('overview for Start failed:', e.message));
  // Nothing seen at all: another program's hook may be keeping the keys to itself. Hooked anew, the shell's comes
  // first again. Not again and again, and never with a game running.
  if (why !== 'unseen' || now - rehookedAt < REHOOK_MS || fullscreenAnywhere() || win32.coversMonitor(topWindow())) return;
  rehookedAt = now;
  superHookTurn = superHookTurn.then(async () => {
    if (quitting || !superHooked) return;
    win32.stopSuperHook();
    await hookKeys();
  }).catch((e) => slog('super key hook failed:', e.message));
}
function savePref(patch) {
  try { prefsNow = prefs.write(patch); } catch (e) { console.error('cannot save prefs', e); }
}
function onPrefsChanged(next) {
  if (quitting) return;
  const spoke = prefsNow.language;
  prefsNow = next;
  dlog('prefs changed', JSON.stringify(next));
  if (next.hideTaskbar !== settings.hideTaskbar) {
    settings.hideTaskbar = next.hideTaskbar;
    saveSettings();
    applyTaskbar(settings.hideTaskbar);
  }
  if (next.focusOnHover !== settings.focusOnHover) {
    settings.focusOnHover = next.focusOnHover;
    saveSettings();
    applyHoverFocus();
  }
  battery.setLow(next.lowCharge);
  syncSuperHook();
  briefLookout();
  syncDesktops();
  toBars('prefs:changed', pagePrefs());
  for (const w of [overview, popover, switcher.window()]) if (alive(w)) w.webContents.send('prefs:changed', pagePrefs());
  if (next.language !== spoke) {
    apps.relabel();
    if (alive(overview)) overview.webContents.send('apps:ready'); // the list again: the names, and their order
  }
}
ipcMain.handle('prefs:get', () => pagePrefs());

// ---------------------------------------------------------------- focus on hover
// GNOME's "focus on hover": the window under the mouse becomes active, so a click on it always
// does what it should instead of only activating it. While the overview, a popover or the
// tray peek is up, it is paused: the mouse straying onto a window would otherwise take focus
// from them and close them. The system's own state is put back on exit.
const HOVER_DELAY_MS = 120; // passing over a window on the way somewhere else does not focus it
let hoverOriginal = null;   // { on, delay } as Windows had it when the shell started
let hoverApplied = null;
const hoverPauses = new Set();
function applyHoverFocus() {
  if (!hoverOriginal) return;
  if (quitting) {
    if (hoverApplied !== null) win32.setHoverFocusNow(hoverOriginal.on, hoverOriginal.delay);
    hoverApplied = null;
    return;
  }
  const want = settings.focusOnHover && hoverPauses.size === 0;
  if (want === hoverApplied) return;
  const slow = (ms) => slog('Windows took ' + ms + 'ms to switch focus on hover');
  // (The delay every time: a change still waiting can be passed over for a newer one.)
  if (want) win32.setHoverFocus(true, HOVER_DELAY_MS, slow);
  else if (settings.focusOnHover) win32.setHoverFocus(false, HOVER_DELAY_MS, slow); // paused
  else win32.setHoverFocus(hoverOriginal.on, hoverOriginal.delay, slow); // switched off
  hoverApplied = want;
}
function pauseHoverFocus(reason, paused) {
  if (paused) hoverPauses.add(reason); else hoverPauses.delete(reason);
  applyHoverFocus();
}

// Brings somebody's window forward. Focus on hover waits until it is there (a game that is loading takes its time)
// and until the mouse is really moved: the window under a mouse lying still would take the focus right back.
const HOVER_LOOK_MS = 60, HOVER_LOOK_SELDOM_MS = 250, HOVER_MOVED_PX = 4, COMES_FORWARD_MS = 5000;
let hoverWait = null;
function bringForward(hwnd) {
  const from = win32.foregroundWindow(), at = win32.cursorPos(), t0 = Date.now();
  if (settings.focusOnHover) {
    pauseHoverFocus('switch', true);
    clearTimeout(hoverWait);
    const look = () => {
      const fg = win32.foregroundWindow(), p = win32.cursorPos();
      const coming = fg !== hwnd && (!fg || fg === from) && win32.isWindow(hwnd) && Date.now() - t0 < COMES_FORWARD_MS;
      const still = at && p && Math.abs(p.x - at.x) <= HOVER_MOVED_PX && Math.abs(p.y - at.y) <= HOVER_MOVED_PX;
      if (quitting) return;
      if (!coming && !still) { pauseHoverFocus('switch', false); return; }
      // With the hands on the keyboard this can go on for hours.
      hoverWait = setTimeout(look, Date.now() - t0 < COMES_FORWARD_MS ? HOVER_LOOK_MS : HOVER_LOOK_SELDOM_MS);
    };
    hoverWait = setTimeout(look, HOVER_LOOK_MS);
  }
  return health.timed('bring window forward', () => win32.forceForeground(hwnd));
}

// ---------------------------------------------------------------- lifecycle
let cleanedUp = false;
function cleanup() {
  if (cleanedUp) return;
  cleanedUp = true;
  quitting = true;
  try { globalShortcut.unregisterAll(); } catch { /* app already torn down */ }
  win32.stopSuperHook();
  desktops.stop(true);
  win32.unwatchWindows();
  win32.removeAppBars();
  volume.release();
  battery.stop();
  audio.stop();
  wifi.stop();
  watchMedia(false);
  media.stop();
  notifications.stop();
  systemSearch.stop();
  restoreTaskbar(true);
  applyHoverFocus(); // quitting: back to the system's own setting
  settings.running = false;
  saveSettings();
}

// ---------------------------------------------------------------- "Tray" button: peek at the taskbar
// Tray icons stay in Explorer's own taskbar (hosting them ourselves breaks Explorer). The button
// brings that taskbar up and focuses it; once focus and the mouse have left it, it is hidden again.
let trayPeek = null;
function startTrayPeek() {
  const tb = win32.explorerTray();
  if (!tb) return;
  closePopover({ restore: false });
  if (overviewOpen) hideOverview({ restore: false });
  pauseHoverFocus('tray', true);
  win32.showTaskbarWindow(tb);
  win32.forceForeground(tb);
  const started = Date.now();
  trayPeek = setInterval(() => {
    if (Date.now() - started < 1000 || win32.isTaskbarInUse(tb)) return;
    endTrayPeek();
  }, 300);
  toBars('tray:peek', true);
}
function endTrayPeek() {
  if (!trayPeek) return;
  clearInterval(trayPeek);
  trayPeek = null;
  pauseHoverFocus('tray', false);
  if (taskbarHidden) win32.hideTaskbar();
  toBars('tray:peek', false);
}
ipcMain.handle('tray:toggle', () => (trayPeek ? endTrayPeek() : startTrayPeek()));

// A detached watcher that restores the taskbar if this process dies without cleaning up.
function startGuardian() {
  // Started with ShellExecute rather than child_process: a libuv child inherits Chromium's
  // inheritable handles, and Electron then cannot finish quitting while the watcher runs.
  const q = (s) => `"${s}"`;
  const params = [q(path.join(__dirname, 'guardian.js')), String(process.pid), q(settingsFile())].join(' ');
  process.env.ELECTRON_RUN_AS_NODE = '1'; // inherited by the new process only for this call
  try {
    win32.shellExecute(process.execPath, params);
  } finally {
    delete process.env.ELECTRON_RUN_AS_NODE;
  }
}

// The app catalog from the last run is used at once; the full rescan (PowerShell, icon checks —
// seconds on a cold boot) waits until the rest of the sign-in has settled.
const CATALOG_RESCAN_DELAY = 15000;
let rescanBusy = false;
let rescanTimer = null;
let storeTries = 0;
function rescanSoon(ms) {
  clearTimeout(rescanTimer);
  rescanTimer = setTimeout(rescanCatalog, ms);
}
// A program that has updated itself may have a new icon: looked at after a scan, and now and then as the overview closes.
const ICONS_LOOK_MS = 10 * 60000;
let iconsLookedAt = Date.now();
async function lookForNewIcons() {
  iconsLookedAt = Date.now();
  const ids = await apps.staleIcons();
  if (ids.length) tellApps('apps:icons', ids);
}
async function rescanCatalog() {
  if (quitting) return;
  if (rescanBusy || fgFullscreen) { rescanSoon(CATALOG_RESCAN_DELAY); return; } // not next to a game
  rescanBusy = true;
  try {
    const t0 = Date.now();
    const changed = await apps.refreshCatalog();
    await lookForNewIcons();
    dlog('catalog rescan', (Date.now() - t0) + 'ms', 'changed=' + changed);
    if (!apps.storeAnswered() && ++storeTries < 4) rescanSoon(60000);
    // An uninstaller at work took the shortcut away already. The page hears of it before it gets the new list, or the
    // icon would be gone without its farewell.
    for (const [id, job] of removals) if (!apps.getCatalog().some((a) => a.id === id || a.name === job.name)) { job.gone = true; tellRemoved(job, [id]); }
    if (!changed || quitting) return;
    favorites = apps.loadFavorites();
    alive(overview) && overview.webContents.send('apps:ready');
  } catch (e) { slog('catalog rescan failed:', (e && e.stack) || String(e)); } finally { rescanBusy = false; }
}
async function startCatalog() {
  if (apps.loadCachedCatalog()) {
    favorites = apps.loadFavorites();
    alive(overview) && overview.webContents.send('apps:ready'); // a page loaded later asks by itself
    rescanSoon(CATALOG_RESCAN_DELAY);
  } else {
    rescanBusy = true;
    try { await apps.loadCatalog(); } finally { rescanBusy = false; } // first run: nothing saved yet
    favorites = apps.loadFavorites();
    alive(overview) && overview.webContents.send('apps:ready');
  }
  // A program installed or removed: an installer writes several shortcuts, one after the other.
  apps.watchShortcuts(() => { if (!quitting) rescanSoon(Math.max(5000, CATALOG_RESCAN_DELAY - process.uptime() * 1000)); });
}

app.whenReady().then(async () => {
  if (updateNews.leave) return;
  const t0 = Date.now();
  // For the log: the parts of the start that took their time.
  const slowParts = [];
  let partAt = t0;
  const part = (name) => { const now = Date.now(); if (now - partAt >= 50) slowParts.push(name + ' ' + (now - partAt) + 'ms'); partAt = now; };
  health.init(path.dirname(prefs.file()));
  health.log('---- start', 'v' + app.getVersion(), 'pid ' + process.pid, 'at +' + Math.round(process.uptime() * 1000) + 'ms',
    `(program ${globalThis.bootAt - Math.round(process.getCreationTime())}ms, own code ${loadedAt - globalThis.bootAt}ms, Electron ${Date.now() - loadedAt}ms)`,
    'Windows up ' + Math.round(require('os').uptime()) + 's', process.execPath);
  process.on('uncaughtException', (e) => health.log('uncaught', (e && e.stack) || String(e)));
  process.on('unhandledRejection', (e) => health.log('unhandled rejection', (e && e.stack) || String(e)));
  for (const ev of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(ev, forgetPlaces); // before anyone else hears of it
  health.startHealth(() => app.getAppMetrics(), () => ({ thumbs: thumbCache.size, bars: bars.size, barAway: mainBar ? mainBar.away : false, overviewOpen }));
  loadSettings();
  // The two toggles that are also in quick settings live in prefs.json since Gnomish Center;
  // the first start after that takes them over from settings.json.
  if (!prefs.exists()) savePref({ hideTaskbar: settings.hideTaskbar, focusOnHover: settings.focusOnHover });
  prefsNow = prefs.read();
  settings.hideTaskbar = prefsNow.hideTaskbar;
  settings.focusOnHover = prefsNow.focusOnHover;
  prefs.watch(onPrefsChanged);
  settings.running = true; // cleared on a clean exit; the guardian acts only if it is still set
  settings.pid = process.pid; // ...by the shell it watches
  saveSettings();
  part('settings');
  createTopbar();
  part('bar');
  // The bar comes first: at sign-in the machine is busy with everything else starting, and three
  // pages loading at once made each of them (the bar too) slower. The overview and the menus are
  // created once the bar is on screen (or after 1.5 s at the latest); nobody opens them sooner.
  const createRest = () => {
    if (restCreated || quitting) return;
    restCreated = true;
    updateBars(); // the other monitors
    createOverview();
    createPopover();
    setTimeout(syncDesktops, 1500);
    setTimeout(() => { if (!quitting && prefsNow.altTab) switcher.prepare(); }, 2500); // the first Alt+Tab is as quick as the rest
    media.init(onMedia, slog);
    notifications.init(slog);
    setTimeout(() => { if (!quitting) media.prepare(); }, 4000); // the first calendar is as quick as the rest
    wifi.init(slog);
    battery.setLow(prefsNow.lowCharge);
    battery.start((st) => { toBars('battery:state', st); dlog('battery', JSON.stringify(st)); }, slog, path.join(app.getPath('userData'), 'battery.json'), warnLowCharge);
    audio.init((st) => { toBars('mic:state', st); dlog('mic', JSON.stringify(st)); }, slog, (v) => { toBars('vol:state', v); dlog('volume icon', JSON.stringify(v)); }, (v) => { if (popoverKind === 'quick' && alive(popover)) popover.webContents.send('popover:volume', v); });
    slog('overview and popover created at +' + Math.round(process.uptime() * 1000) + 'ms');
  };
  topbar.once('ready-to-show', () => { topbarShown = true; setTimeout(createRest, 0); startUpdates(); });
  setTimeout(createRest, 1500);
  applyTaskbar(settings.hideTaskbar);
  part('taskbar');
  hoverOriginal = win32.getHoverFocus();
  // A shell that died while hover focus was on leaves it on in memory until sign-out:
  // the shell's own setting being on is then the more likely reason, not the user's choice.
  // (Switched off but with the shell's own delay: it died while hover focus was paused.)
  if (settings.hoverOriginal && hoverOriginal.delay === HOVER_DELAY_MS) hoverOriginal = settings.hoverOriginal;
  settings.hoverOriginal = hoverOriginal;
  saveSettings();
  applyHoverFocus();
  part('focus on hover');
  setTimeout(() => { if (!quitting) startGuardian(); }, 3000); // another process starting: not while the bar is still coming up

  syncSuperHook();
  globalShortcut.register('Alt+F1', () => toggleOverview());
  part('keys');
  recorder.init(preload, dlog);
  // getDisplayMedia, for the whole session (one handler): the screen recorder's page gets the
  // primary screen; the overview gets the desktop's host window, from which scene / web wallpapers
  // of Wallpaper Engine are captured while it is open (see wallpaper.js 'live'). Nobody else.
  session.defaultSession.setDisplayMediaRequestHandler((req, cb) => {
    const rec = recorder.displayMediaFor(req);
    if (rec) return cb(rec);
    const host = win32.desktopHost();
    const asker = req.frame;
    const allowed = asker && alive(overview) && asker === overview.webContents.mainFrame;
    if (!host || !allowed) return cb({});
    cb({ video: { id: `window:${host.hwnd}:0`, name: 'desktop' } });
  });
  recorder.onChange(sendRecordState);
  recorder.onChange((st) => dlog('recording', JSON.stringify(st)));
  globalShortcut.register('Ctrl+Shift+Alt+R', toggleRecording); // GNOME's screencast shortcut
  if (DEBUG_DIR) globalShortcut.register('Ctrl+Alt+Shift+F12', () => debugSnapshot('manual-' + Date.now()));

  // The overview gets the new wallpaper ready while it is closed. Once more a little later: Wallpaper Engine
  // takes a while to draw a scene after its start, and the overview keeps a picture of it.
  const tellWallpaper = () => { if (!quitting && alive(overview)) overview.webContents.send('wallpaper:changed'); };
  wallpaper.watch((running) => {
    slog('Wallpaper Engine', running ? 'started' : 'ended');
    tellWallpaper();
    if (running) for (const ms of [6000, 20000]) setTimeout(tellWallpaper, ms);
  });

  // Not waited for: on the first run this takes seconds, and everything below has to work meanwhile.
  startCatalog().catch((e) => slog('app list failed:', (e && e.stack) || String(e)));
  part('the rest');
  slog('startup done', (Date.now() - t0) + 'ms' + (slowParts.length ? ` (${slowParts.join(', ')})` : ''), 'at +' + Math.round(process.uptime() * 1000) + 'ms', 'work area top ' + win32.workAreaTop(mainBar.phys()), 'taskbar ' + (win32.explorerTray() ? 'found' : 'missing'));
  // Restoring the Windows taskbar on exit changes the work area too: by then the windows are
  // being destroyed, and touching them threw an error dialog that kept the process alive.
  // A mode change (a game starting, a monitor waking) comes as a burst of these: handled once it settles.
  let metricsTimer = null;
  const displaysChanged = (what) => {
    if (quitting) return;
    health.trace('display changed', what);
    clearTimeout(metricsTimer);
    metricsTimer = setTimeout(() => {
      if (quitting) return;
      updateBars();
      syncBars();
      if (overviewOpen && alive(overview)) overview.setBounds(overviewBounds());
    }, 150);
  };
  screen.on('display-metrics-changed', (_e, _d, changed) => displaysChanged((changed || []).join(',')));
  screen.on('display-added', () => displaysChanged('added'));
  screen.on('display-removed', () => displaysChanged('removed'));
  setInterval(() => health.timed('sync bar (timer)', syncBars), 1000);
  tellLookout = health.watchFromOutside(win32.threadId(), onSeen);
  briefLookout();
  win32.watchWindows((kind, hwnd) => health.timed('window event ' + kind, () => onWindowEvent(kind, hwnd)));
  setInterval(() => {
    if (quitting || overviewOpen || !alive(topbar) || fgFullscreen) return; // overview / fullscreen app
    const fg = win32.foregroundWindow();
    if (fg) snapshotWindow(fg, false);
  }, SNAPSHOT_EVERY);
  powerMonitor.on('unlock-screen', onUnlock);
  if (DEBUG_DIR && process.env.GNOMISH_STRESS) runStress(Number(process.env.GNOMISH_STRESS) || 100);
});

// Debug only (GNOMISH_DEBUG + GNOMISH_STRESS=<cycles>): hours of use squeezed into minutes, to see
// in the health lines (GNOMISH_HEALTH_MS) whether anything grows. Each cycle opens and closes the
// overview (windows, every third time the apps grid) and the calendar or quick settings.
async function runStress(cycles) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  await sleep(4000);
  slog('stress start', cycles);
  const b = mainBar.bounds();
  for (let i = 0; i < cycles && !quitting; i++) {
    await showOverview(i % 3 === 2 ? 'apps' : 'windows');
    await sleep(700);
    await hideOverview();
    await sleep(350);
    const cal = i % 2 === 0;
    if (!cal) darkStyle = win32.darkMode();
    openPopover(cal ? 'calendar' : 'quick', cal ? b.width / 2 : b.width - 30, cal ? 600 : 400, cal ? 372 : 330);
    await sleep(cal ? 1300 : 700);
    closePopover();
    await sleep(300);
    if (i % 25 === 24) slog('stress cycle', i + 1);
  }
  slog('stress done');
}

// `electron . --quit` closes a running shell cleanly; `--overview` / plain launch opens the overview.
app.on('second-instance', (_e, argv) => {
  if (argv.includes('--quit')) app.quit();
  else showOverview(argv.includes('--apps') ? 'apps' : 'windows');
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', cleanup);
process.on('SIGINT', () => app.quit());
process.on('SIGTERM', () => app.quit());
process.on('exit', cleanup);
