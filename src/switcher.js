// Alt+Tab in GNOME's manner: the open windows on one panel, moving (live-previews.js), a frame gliding from
// one to the next. The keys come from the keyboard hook (alttab.js); what is chosen is kept here, so that a
// quick Alt+Tab switches at once and the panel does not even appear.
const { ipcMain } = require('electron');
const { order } = require('./alttab');

const SHOW_AFTER_MS = 45; // a really quick Alt+Tab is over by then; Windows' timers make it 45-60. All is ready long before (5-15 ms)
const CLOSE_MS = 105;      // switcher.css: --close-ms, plus a frame
const ASKED_MS = 900;    // a window that is still there by then asks something ("Save?"), or takes its time
const GONE_MS = 500;     // Alt let go right after: whether the window goes, or wants to be seen

// d: { createWindow, windows, current, place, icon, ready, letClicksIn, picture, live, endLive, refresh, activate, shut, isThere, altDown, ended, pause, log }
module.exports = function makeSwitcher(d) {
  let win = null;
  let now = null; // { list, index, shown }
  let recent = [];
  let hideTimer = null, watchdog = null;
  let up = false; // on screen, or still fading out
  const alive = () => win && !win.isDestroyed();
  const send = (channel, data) => { if (alive()) win.webContents.send(channel, data); };

  function prepare() { if (!alive()) win = d.createWindow(end); }

  function used(hwnd) { recent = [hwnd, ...recent.filter((h) => h !== hwnd)].slice(0, 80); }

  function start(dir) {
    const current = d.current();
    const list = order(d.windows(), recent, current);
    if (!list.length) { d.ended(); return; } // nothing to switch between: the keys are nobody's
    const first = list[0].hwnd === current ? 1 : 0; // the one before this
    const s = now = { list, index: (dir > 0 ? first : list.length - 1) % list.length, shown: false };
    // The release of Alt can go unseen (the lock screen, a program running as administrator).
    let gone = 0;
    clearInterval(watchdog);
    watchdog = setInterval(() => { gone = d.altDown() ? 0 : gone + 1; if (gone > 1) commit(); }, 120);
    show(s).catch((e) => d.log('switcher failed: ' + e.message));
  }

  async function show(s) {
    prepare();
    const t0 = Date.now();
    const late = new Promise((r) => setTimeout(r, SHOW_AFTER_MS));
    const place = d.place();
    const icons = await Promise.all(s.list.map((w) => d.icon(w.exe, place.scale)));
    if (now !== s) return;
    clearTimeout(hideTimer);
    hideTimer = null;
    if (win.isVisible()) win.hide(); // the last one is still fading out
    win.setBounds(place.bounds);
    const windows = s.list.map((w, i) => {
      const thumb = d.picture(w.hwnd);
      const size = w.minimized || !w.rect ? thumb : { w: w.rect.right - w.rect.left, h: w.rect.bottom - w.rect.top };
      return { hwnd: w.hwnd, title: w.title, minimized: w.minimized, icon: icons[i], thumb: thumb && thumb.url, aspect: size ? size.w / size.h : 1.6 };
    });
    const ready = d.ready();
    send('switcher:open', { windows, index: s.index, token: ready.token, width: place.bounds.width, height: place.bounds.height });
    await Promise.all([late, ready.promise]);
    if (now !== s || !alive()) return;
    d.pause(true);
    up = true;
    win.showInactive();
    d.letClicksIn(win);
    win.moveTop();
    s.shown = true;
    send('switcher:shown');
    d.log('switcher shown: ' + s.list.length + ' windows, ' + (Date.now() - t0) + 'ms');
    d.refresh(s.list, (hwnd, thumb) => { if (now === s) send('switcher:thumb', { hwnd, url: thumb.url }); });
  }

  // told: the keyboard hook said so, and knows already. (Telling it back could undo the next Alt+Tab, which may
  // have begun by now: its release would then not be heard.)
  function end(told) {
    if (!now) return;
    const { shown } = now;
    now = null;
    clearInterval(watchdog);
    if (told !== true) d.ended();
    send('switcher:close');
    clearTimeout(hideTimer);
    // A quick one that began while the last was fading out never came up: what the last one left is put away.
    if (shown) hideTimer = setTimeout(putAway, CLOSE_MS); else putAway();
  }
  function putAway() {
    hideTimer = null;
    if (!up || now) return;
    up = false;
    if (alive()) win.hide();
    d.endLive();
    d.pause(false);
  }

  function commit(told) {
    if (!now) return;
    const w = now.list[now.index];
    end(told);
    if (!w) return;
    if (!w.shutAt) { d.activate(w.hwnd); return; }
    // It was told to close: on its way out there is nothing to bring forward.
    const until = Date.now() + GONE_MS;
    const look = () => {
      if (now || !d.isThere(w.hwnd)) return;
      if (Date.now() < until) setTimeout(look, 30); else d.activate(w.hwnd);
    };
    look();
  }

  // Closes a window; the panel stays. One that asks something first stays on it, to be chosen.
  function shut(hwnd) {
    const s = now;
    const w = s && s.shown && s.list.find((x) => x.hwnd === hwnd);
    if (!w || (w.shutAt && Date.now() - w.shutAt < ASKED_MS)) return;
    const watched = !!w.shutAt;
    w.shutAt = Date.now();
    if (!d.shut(hwnd)) { w.shutAt = 0; return; } // it runs as administrator
    send('switcher:shutting', { hwnd, on: true });
    if (watched) return;
    let told = true;
    const look = () => {
      if (now !== s) return;
      if (!d.isThere(hwnd)) { remove(s, w); return; }
      const waiting = Date.now() - w.shutAt < ASKED_MS;
      if (waiting !== told) { told = waiting; send('switcher:shutting', { hwnd, on: waiting }); }
      setTimeout(look, waiting ? 30 : 150);
    };
    look();
  }
  function remove(s, w) {
    const i = s.list.indexOf(w);
    s.list.splice(i, 1);
    if (!s.list.length) { end(); return; }
    if (i < s.index || s.index === s.list.length) s.index--;
    send('switcher:remove', { hwnd: w.hwnd, index: s.index });
  }

  // What the keyboard hook says.
  function key(what) {
    if (what === 'commit') return commit(true);
    if (what === 'cancel') return end(true);
    if (what === 'up' || what === 'down') return send('switcher:row', what === 'up' ? -1 : 1);
    if (what === 'shut') return now && shut(now.list[now.index].hwnd);
    const dir = what === 'prev' ? -1 : 1;
    if (!now) return start(dir);
    now.index = (now.index + dir + now.list.length) % now.list.length;
    send('switcher:select', now.index);
  }

  const mine = (e) => alive() && e.sender === win.webContents && now;
  const at = (hwnd) => now.list.findIndex((w) => w.hwnd === hwnd);
  ipcMain.on('switcher:point', (e, hwnd) => { if (mine(e) && at(hwnd) >= 0) now.index = at(hwnd); });
  ipcMain.on('switcher:pick', (e, hwnd) => { if (mine(e) && at(hwnd) >= 0) { now.index = at(hwnd); commit(); } });
  ipcMain.on('switcher:shut', (e, hwnd) => { if (mine(e)) shut(hwnd); });
  ipcMain.on('switcher:cancel', (e) => { if (mine(e)) end(); });
  ipcMain.handle('switcher:live', (e, widths) => (mine(e) ? d.live(widths) : null));

  function stop() { end(); clearTimeout(hideTimer); putAway(); if (alive()) win.destroy(); win = null; }
  return { prepare, key, used, stop, window: () => (alive() ? win : null) };
};
