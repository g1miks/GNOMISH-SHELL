// The previews of the overview and of Alt+Tab, moving: a video in a window goes on playing in its preview.
//
// Windows draws live pictures of windows by itself and almost for free (DWM thumbnails, as in Alt+Tab).
// Here they are laid out side by side in one window far outside every screen; the overview captures that
// window once, and each preview shows its part of it. Capturing the windows themselves would cost one
// capture each, and would have the mouse pointer drawn in wherever it lies over them, unseen, under
// the overview.
//
// The window exists only while the overview (or the Alt+Tab panel) is open, and a little longer (see close). Nobody sees it, it takes no focus, and it is a tool
// window: not in Alt+Tab, nor among the shell's own list of windows.
const koffi = require('koffi');

const user32 = koffi.load('user32.dll');
const dwmapi = koffi.load('dwmapi.dll');
const CreateWindowExW = user32.func('intptr __stdcall CreateWindowExW(uint32 ex, str16 cls, str16 name, uint32 style, int x, int y, int w, int h, intptr parent, intptr menu, intptr inst, void *param)');
const DestroyWindow = user32.func('bool __stdcall DestroyWindow(intptr hwnd)');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(intptr hwnd, intptr after, int x, int y, int cx, int cy, uint32 flags)');
const ShowWindow = user32.func('bool __stdcall ShowWindow(intptr hwnd, int cmd)');
const GetRect = user32.func('bool __stdcall GetWindowRect(intptr hwnd, void *rect)');
const DwmGetRect = dwmapi.func('int32 __stdcall DwmGetWindowAttribute(intptr hwnd, uint32 attr, void *value, uint32 size)');
const DwmRegisterThumbnail = dwmapi.func('int32 __stdcall DwmRegisterThumbnail(intptr dest, intptr source, _Out_ intptr *thumb)');
const DwmUnregisterThumbnail = dwmapi.func('int32 __stdcall DwmUnregisterThumbnail(intptr thumb)');
const DwmUpdateThumbnailProperties = dwmapi.func('int32 __stdcall DwmUpdateThumbnailProperties(intptr thumb, void *props)');
const DwmQueryThumbnailSourceSize = dwmapi.func('int32 __stdcall DwmQueryThumbnailSourceSize(intptr thumb, void *size)');

const STYLE = 0x80000000 /* WS_POPUP */, EX_STYLE = 0x80 /* WS_EX_TOOLWINDOW */ | 0x08000000 /* WS_EX_NOACTIVATE */;
const AWAY = -32000;
const GAP = 4; // between the pictures, so that none shows a line of its neighbour
const MAX = 8192;

// Rows of pictures, the tallest first. items: [{ id, w, h }] -> { width, height, at: Map(id -> { x, y, w, h }) }
function pack(items) {
  const at = new Map();
  const room = Math.max(1920, ...items.map((i) => i.w));
  let x = 0, y = 0, row = 0, width = 0;
  for (const { id, w, h } of [...items].sort((a, b) => b.h - a.h)) {
    if (x && x + w > room) { x = 0; y += row + GAP; row = 0; }
    at.set(id, { x, y, w, h });
    width = Math.max(width, x + w);
    row = Math.max(row, h);
    x += w + GAP;
  }
  return { width, height: y + row, at };
}
const even = (n) => Math.max(2, 2 * Math.round(n / 2)); // the video's colours come in blocks of two pixels

// DWM_THUMBNAIL_PROPERTIES (packed): shown at `to`; `from`: the part of the window, or all of it.
function properties(to, from) {
  const b = Buffer.alloc(45);
  b.writeUInt32LE(0x1 | 0x4 | 0x8 | 0x10 | (from ? 0x2 : 0), 0);
  [to.x, to.y, to.x + to.w, to.y + to.h].forEach((v, i) => b.writeInt32LE(v, 4 + 4 * i));
  if (from) [from.x, from.y, from.x + from.w, from.y + from.h].forEach((v, i) => b.writeInt32LE(v, 20 + 4 * i));
  b.writeUInt8(255, 36);
  b.writeInt32LE(1, 37);
  return b;
}
const rect = (b) => ({ x: b.readInt32LE(0), y: b.readInt32LE(4), w: b.readInt32LE(8) - b.readInt32LE(0), h: b.readInt32LE(12) - b.readInt32LE(4) });
// What of the window is seen: without the invisible edges by which Windows lets it be resized.
function visiblePart(hwnd, size) {
  const all = Buffer.alloc(16), seen = Buffer.alloc(16);
  if (!GetRect(hwnd, all) || DwmGetRect(hwnd, 9 /* DWMWA_EXTENDED_FRAME_BOUNDS */, seen, 16) !== 0) return null;
  const a = rect(all), s = rect(seen);
  if (Math.abs(size.w - a.w) > 1 || Math.abs(size.h - a.h) > 1 || (a.w - s.w < 2 && a.h - s.h < 2)) return null;
  const x = Math.max(0, s.x - a.x), y = Math.max(0, s.y - a.y);
  return { x, y, w: Math.min(s.w, size.w - x), h: Math.min(s.h, size.h - y) };
}

// Chromium may be only just starting to capture the window, or have yet to stop (a quick Alt+Tab). Taken away under
// its hands, the window could leave it waiting for Windows for good: no moving previews any more, and a shell that
// never got to its end when it was quit. By then it has given up by itself (after 10 s).
const GONE_AFTER_MS = 12000;
const opened = new Map(); // who asked (the overview, the switcher) -> { hwnd, thumbs }
function close(who) {
  const o = opened.get(who);
  if (!o) return;
  opened.delete(who);
  for (const t of o.thumbs) DwmUnregisterThumbnail(t);
  setTimeout(() => DestroyWindow(o.hwnd), GONE_AFTER_MS);
}
// widths: { hwnd: the preview's width in device pixels }.
// -> { source (for getUserMedia), width, height, at: { hwnd: { x, y, w, h } } }, or null
function open(who, widths) {
  close(who);
  const hwnd = Number(CreateWindowExW(EX_STYLE, 'Static', 'Gnomish previews', STYLE, AWAY, AWAY, 16, 16, 0, 0, 0, null));
  if (!hwnd) return null;
  const thumbs = [];
  opened.set(who, { hwnd, thumbs });
  const items = [];
  for (const [key, width] of Object.entries(widths)) {
    const out = [0];
    if (DwmRegisterThumbnail(hwnd, Number(key), out) !== 0) continue;
    thumbs.push(out[0]);
    const b = Buffer.alloc(8);
    if (DwmQueryThumbnailSourceSize(out[0], b) !== 0) continue;
    const size = { w: b.readInt32LE(0), h: b.readInt32LE(4) };
    if (size.w < 40 || size.h < 40) continue;
    const from = visiblePart(Number(key), size);
    const src = from || size;
    const w = even(Math.min(width, src.w, MAX));
    items.push({ id: key, thumb: out[0], from, w, h: even(w * src.h / src.w) });
  }
  const { width, height, at } = pack(items);
  if (!items.length || width > MAX || height > MAX) { close(who); return null; }
  SetWindowPos(hwnd, 0, AWAY, AWAY, width, height, 0x4 | 0x10 /* no z-order, no focus */);
  for (const i of items) DwmUpdateThumbnailProperties(i.thumb, properties(at.get(i.id), i.from));
  ShowWindow(hwnd, 8 /* SW_SHOWNA */);
  return { source: `window:${hwnd}:0`, width, height, at: Object.fromEntries(at) };
}

module.exports = { open, close, pack };
