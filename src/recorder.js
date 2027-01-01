// Screen recording ("screencast"), as in GNOME: the primary screen together with the sound the
// computer plays, saved as a video to Videos\Screen Recordings. Capturing and encoding happen in a
// hidden page (Chromium's MediaRecorder, renderer/recorder.js); every second it hands over what it
// has encoded and that is appended to the file here, so a long recording never piles up in memory.
// Once it is over the MP4 gets a proper header (mp4-finish.js): without it Telegram showed 2 seconds of 36.
// A recording cut off by a restart or a power cut gets its header at the next start: a note names the file meanwhile.
//
// State, as the top bar's island and the quick-settings button show it:
//   idle -> starting -> recording -> stopping -> saved (a few seconds) -> idle
//   any step can end in error (shown for a few seconds) -> idle
const { BrowserWindow, desktopCapturer, screen, app, ipcMain, shell, webContents } = require('electron');
const fs = require('fs');
const path = require('path');
const { tr } = require('./i18n');
const mp4 = require('./mp4-finish');

const SHOW_RESULT_MS = 5000;
const START_TIMEOUT_MS = 10000;
const STOP_TIMEOUT_MS = 6000;

let preloadPath = null;
let page = null;          // the hidden recorder window
let source = null;        // the screen handed to the page's getDisplayMedia
let out = null;           // write stream of the file being recorded
let file = null;
let begun = false;        // something of it is in the file
let state = { status: 'idle' };
let run = 0;              // which start() is the current one
let resultTimer = null;
let startTimer = null;
let stopTimer = null;
let stopWaiters = [];
const listeners = [];

// The session has one getDisplayMedia handler (main.js); it asks here first. For the recorder page
// this is the primary screen, without any picker, with the system sound ("loopback") when the
// page asks for sound. null: the request is not the recorder's.
function displayMediaFor(request) {
  let fromRecorder = false;
  try {
    const wc = request.frame && webContents.fromFrame(request.frame);
    fromRecorder = !!(page && !page.isDestroyed() && wc && wc.id === page.webContents.id);
  } catch { /* frame already gone */ }
  if (!fromRecorder || !source) return null;
  log('screen handed to the recorder: ' + source.id + (request.audioRequested ? ' with sound' : ''));
  return request.audioRequested ? { video: source, audio: 'loopback' } : { video: source };
}

const busy = () => ['starting', 'recording', 'stopping'].includes(state.status);
function setState(next) {
  state = next;
  for (const fn of listeners) { try { fn(state); } catch (e) { console.error(e); } }
}

function folder() { return path.join(app.getPath('videos'), tr('recFolder')); }
function fileName(ext) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return tr('recFile', `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}`) + '.' + ext;
}

const noteFile = () => path.join(app.getPath('userData'), 'recording.txt');
const readNote = () => fs.promises.readFile(noteFile(), 'utf8').catch(() => '');

// The end of a file, however its recording ended. -> false: nothing is in it, and it is gone
async function complete(saved) {
  let size = 0;
  try { size = (await fs.promises.stat(saved)).size; } catch { /* missing */ }
  if (!size) await fs.promises.rm(saved, { force: true }).catch(() => {});
  else if (saved.endsWith('.mp4')) {
    const t = Date.now();
    // Failing that, it stays as it was: it plays, only its length is told wrong by some programs.
    try { const s = await mp4.finish(saved); log(`recording finished: ${s} s long, header in ${Date.now() - t}ms`); } catch (e) { log('recording header failed: ' + e.message); }
  }
  if (await readNote() === saved) await fs.promises.rm(noteFile(), { force: true }).catch(() => {}); // (not that of a newer one)
  return !!size;
}

let log = () => {};
function init(preload, logFn) {
  preloadPath = preload;
  if (logFn) log = logFn;
  readNote().then((cut) => { if (cut && cut !== file) { log('a recording was cut off: ' + path.basename(cut)); return complete(cut); } });

  const fromPage = (e) => page && !page.isDestroyed() && e.sender === page.webContents;

  ipcMain.on('rec:begin', (e, { ext }) => {
    if (!fromPage(e) || state.status !== 'starting') return;
    clearTimeout(startTimer);
    try {
      fs.mkdirSync(folder(), { recursive: true });
      file = path.join(folder(), fileName(ext === 'mp4' ? 'mp4' : 'webm'));
      out = fs.createWriteStream(file);
      begun = false;
      fs.writeFile(noteFile(), file, () => {});
      out.on('error', (err) => fail(tr('recCannotSave'), err));
    } catch (err) {
      return fail(tr('recCannotSave'), err);
    }
    setState({ status: 'recording', startedAt: Date.now(), file });
  });

  ipcMain.on('rec:chunk', (e, data) => {
    if (!fromPage(e) || !out) return;
    const b = Buffer.from(data);
    for (const part of begun || !file.endsWith('.mp4') ? [b] : mp4.withRoom(b)) out.write(part);
    begun = true;
  });

  ipcMain.on('rec:end', (e) => {
    if (!fromPage(e) || !out) return; // (ended already: its page took too long to say so)
    finish();
  });

  ipcMain.on('rec:failed', (e, message) => {
    if (fromPage(e)) fail(tr('recCannotStart'), new Error(message));
  });
}

async function start() {
  if (busy()) return;
  clearTimeout(resultTimer);
  setState({ status: 'starting' });
  const mine = ++run;
  const dropped = () => mine !== run || state.status !== 'starting'; // stopped again before it began
  try {
    const primary = screen.getPrimaryDisplay();
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
    source = sources.find((s) => s.display_id === String(primary.id)) || sources[0];
    if (!source) throw new Error('no screen to capture');
    if (dropped()) return;
    page = new BrowserWindow({
      show: false, width: 320, height: 200, skipTaskbar: true, focusable: false,
      webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
    });
    await page.loadFile(path.join(__dirname, 'renderer', 'recorder.html'));
    if (dropped()) return; // its page is closed already
    const { width, height } = primary.size;
    const k = primary.scaleFactor;
    const p = require('./prefs').read(); // frame rate and sound, as set in Gnomish Center
    page.webContents.send('rec:start', { width: Math.round(width * k), height: Math.round(height * k), fps: p.recordFps, audio: p.recordAudio });
    startTimer = setTimeout(() => fail(tr('recCannotStart'), new Error('recorder did not start')), START_TIMEOUT_MS);
  } catch (err) {
    if (!dropped()) fail(tr('recCannotStart'), err);
  }
}

// Resolves once the file is complete (or the recording failed).
function stop() {
  if (!busy()) return Promise.resolve(state);
  const done = new Promise((resolve) => stopWaiters.push(resolve));
  if (state.status === 'starting') {
    // Nothing written yet: just drop it. (Its page, closed while loading, is not a failure: see dropped.)
    run++;
    cleanup();
    settle({ status: 'idle' });
    return done;
  }
  if (state.status === 'recording') {
    setState({ ...state, status: 'stopping' });
    if (page && !page.isDestroyed()) page.webContents.send('rec:stop');
    // The page never answering must not leave a recording that cannot end.
    stopTimer = setTimeout(finish, STOP_TIMEOUT_MS);
  }
  return done;
}

function toggle() { return busy() ? stop() : start(); }

function finish() {
  clearTimeout(stopTimer);
  const saved = file;
  const stream = out;
  out = null;
  const done = async () => {
    closePage();
    if (!saved || !(await complete(saved))) return fail(tr('recEmpty'), new Error('no data'));
    settle({ status: 'saved', file: saved });
  };
  if (stream) stream.end(done); else done();
}

function fail(message, err) {
  console.error('screen recording:', message, err && err.message);
  clearTimeout(startTimer);
  clearTimeout(stopTimer);
  const broken = file;
  if (out) { const s = out; out = null; s.end(() => complete(broken)); } // what there is of it is kept
  closePage();
  settle({ status: 'error', message, detail: err ? String(err.message || err) : '' });
}

// Final state of one recording: shown for a few seconds, then back to idle.
function settle(next) {
  setState(next);
  for (const resolve of stopWaiters.splice(0)) resolve(next);
  clearTimeout(resultTimer);
  if (next.status !== 'idle') resultTimer = setTimeout(() => { if (!busy()) setState({ status: 'idle' }); }, SHOW_RESULT_MS);
}

function cleanup() {
  clearTimeout(startTimer);
  clearTimeout(stopTimer);
  if (out) { out.end(); out = null; }
  closePage();
}

function closePage() {
  if (page && !page.isDestroyed()) page.destroy();
  page = null;
  source = null;
  file = null;
}

// Shows the last saved recording in Explorer.
function reveal(target) {
  const f = target || state.file;
  if (f && fs.existsSync(f)) shell.showItemInFolder(f);
  else shell.openPath(folder());
}

module.exports = {
  init,
  displayMediaFor,
  start,
  stop,
  toggle,
  reveal,
  busy,
  getState: () => state,
  onChange: (fn) => listeners.push(fn),
};
