// What has to be looked at many times a second, on the thread of stall-worker.js: whether the window in front covers
// a monitor, the pointer in a hot corner, the keyboard layout, and now and then the way to the internet.
//
// A look is a call or two into Windows (2-13 us). What costs is waking up for it: 75 us here, 95 on the main thread, and
// with a timer for each of these 60 times a second it was nearly all the shell did while nothing happened. So one
// timer does for all of them; the main thread hears of it only when something has changed; and while nobody touches
// the mouse or the keyboard, all that can change is a video leaving fullscreen by itself: that is looked at, seldom.
//   in:  { mons: [{ id, left, top, right, bottom, away, open }], corner, layout, net }, whole, whenever it changes
//        { netNow: true }
//   out: { covered: index | -1 } | { corner: id } | { layout: state } | { net: connection }
const koffi = require('koffi');
const layout = require('./layout');
const network = require('./network');
const { makeCornerWatch } = require('./corner');

const user32 = koffi.load('user32.dll');
const GetForegroundWindow = user32.func('intptr __stdcall GetForegroundWindow()');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr hwnd, void *rect)');
const GetCursorPos = user32.func('bool __stdcall GetCursorPos(void *point)');
const SetCursorPos = user32.func('bool __stdcall SetCursorPos(int x, int y)');
const GetAsyncKeyState = user32.func('int16 __stdcall GetAsyncKeyState(int vk)');
const GetLastInputInfo = user32.func('bool __stdcall GetLastInputInfo(void *info)');

const CORNER_MS = 30;  // the pointer crosses a corner of a few pixels quickly
const COVER_MS = 50;   // a video entering or leaving fullscreen
const LAYOUT_MS = 100;
const NET_MS = 3000;
const REST_AFTER_MS = 2000; // without mouse and keyboard
const REST_MS = 100;
const LAYOUT_FOR_MS = 600;  // how long after a key or a click the layout can still change

const buf = Buffer.alloc(16);
function cursorPos() { return GetCursorPos(buf) ? { x: buf.readInt32LE(0), y: buf.readInt32LE(4) } : null; }
const lastInput = Buffer.alloc(8);
lastInput.writeUInt32LE(8, 0);
function inputTime() { return GetLastInputInfo(lastInput) ? lastInput.readUInt32LE(4) : -1; } // -1: every look counts as one with input
function mouseHeld() { return [1, 2, 4].some((vk) => GetAsyncKeyState(vk) < 0); }
// Which of the monitors the window in front covers; -1: none.
function coveredBy(mons) {
  const fg = GetForegroundWindow();
  if (!fg || !GetWindowRect(fg, buf)) return -1;
  const left = buf.readInt32LE(0), top = buf.readInt32LE(4), right = buf.readInt32LE(8), bottom = buf.readInt32LE(12);
  return mons.findIndex((m) => left <= m.left && top <= m.top && right >= m.right && bottom >= m.bottom);
}

function start(say, failed) {
  const corner = makeCornerWatch({ at: cursorPos, put: SetCursorPos, held: mouseHeld, now: Date.now });
  let want = { mons: [] };
  let timer = null;
  let covered = null, net = '';
  let coverAt = 0, layoutAt = 0, netAt = 0;
  let input = 0, inputAt = 0;
  let seen = false; // a monitor that is not taken by a game or a video
  let lastError = '';

  function lookNet() {
    const n = network.connection();
    const text = JSON.stringify(n);
    if (text === net) return;
    net = text;
    say({ net: n });
  }
  function look() {
    const now = Date.now();
    const t = inputTime();
    if (t !== input || t === -1) { input = t; inputAt = now; }
    const quiet = now - inputAt;
    if (want.corner && seen && quiet < REST_AFTER_MS) {
      const id = corner.look(want.mons);
      if (id !== null) say({ corner: id });
    }
    if (now - coverAt >= COVER_MS - 5) {
      coverAt = now;
      const c = coveredBy(want.mons);
      if (c !== covered) { covered = c; layoutAt = 0; say({ covered: c }); }
    }
    // (Another window can come forward by itself: now and then it is looked at all the same.)
    if (want.layout && now - layoutAt >= (quiet < LAYOUT_FOR_MS ? LAYOUT_MS - 5 : 1000)) {
      layoutAt = now;
      if (layout.look()) say({ layout: layout.state() });
    }
    if (want.net && now - netAt >= NET_MS) { netAt = now; lookNet(); }
    const following = want.corner && seen; // the hand may be back at the mouse, on its way to the corner
    if (quiet >= REST_AFTER_MS) return following ? COVER_MS : REST_MS;
    return following ? CORNER_MS : COVER_MS;
  }
  function again() {
    let ms = REST_MS;
    try { ms = look(); } catch (e) {
      const text = String((e && e.stack) || e);
      if (text !== lastError) { lastError = text; failed(text); }
    }
    timer = setTimeout(again, ms);
  }
  return (m) => {
    if (m.netNow) { netAt = 0; return; }
    if (m.corner && !want.corner) corner.reset();
    want = m;
    seen = m.mons.some((x) => !x.away);
    if (!timer) again();
  };
}

module.exports = { start };
