// The last picture of a game, lying under the overview while that flies in and out. A game in real fullscreen minimizes
// itself the moment it loses the focus: what was under it shone through the overview. And brought back under the
// overview, it took the graphics card for itself, and the flight lost half its frames. With its picture there it can
// go at once, and come back when the flight is over.
const koffi = require('koffi');
const user32 = koffi.load('user32.dll'), gdi32 = koffi.load('gdi32.dll');
const CreateWindowExW = user32.func('intptr __stdcall CreateWindowExW(uint32 ex, str16 cls, str16 name, uint32 style, int x, int y, int w, int h, intptr parent, intptr menu, intptr inst, void *param)');
const DestroyWindow = user32.func('bool __stdcall DestroyWindow(intptr hwnd)');
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(intptr hwnd, intptr after, int x, int y, int w, int h, uint32 flags)');
const UpdateWindow = user32.func('bool __stdcall UpdateWindow(intptr hwnd)');
const GetDC = user32.func('intptr __stdcall GetDC(intptr hwnd)');
const ReleaseDC = user32.func('int __stdcall ReleaseDC(intptr hwnd, intptr dc)');
const SendMessageW = user32.func('intptr __stdcall SendMessageW(intptr hwnd, uint32 msg, uintptr w, intptr l)');
const CreateCompatibleBitmap = gdi32.func('intptr __stdcall CreateCompatibleBitmap(intptr dc, int w, int h)');
const SetDIBits = gdi32.func('int __stdcall SetDIBits(intptr dc, intptr bitmap, uint32 first, uint32 lines, const void *bits, const void *info, uint32 use)');
const DeleteObject = gdi32.func('bool __stdcall DeleteObject(intptr obj)');
const STYLE = 0x8000000E; // WS_POPUP | SS_BITMAP: Windows paints it, whenever it likes to
const EX_STYLE = 0x08000080; // WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW
const AWAY = -32000;
const STAY = 0x0210; // SWP_NOACTIVATE | SWP_NOOWNERZORDER

let now = null; // { hwnd, bitmap, game, place }

// shot: { data (BGRA), width, height } of the whole monitor; top: how much of it the bar covers; place: { left, top } of
// the monitor, in physical pixels.
function make(game, shot, place, top) {
  drop();
  const w = shot.width, h = shot.height - top;
  const info = Buffer.alloc(40); // BITMAPINFOHEADER: 32 bits, the top row first
  info.writeUInt32LE(40, 0); info.writeInt32LE(w, 4); info.writeInt32LE(-h, 8); info.writeUInt16LE(1, 12); info.writeUInt16LE(32, 14);
  const { data } = shot;
  const dc = GetDC(0);
  const bitmap = CreateCompatibleBitmap(dc, w, h);
  const drawn = bitmap && SetDIBits(dc, bitmap, 0, h, Buffer.from(data.buffer, data.byteOffset + top * w * 4, w * h * 4), info, 0);
  ReleaseDC(0, dc);
  const hwnd = drawn ? Number(CreateWindowExW(EX_STYLE, 'Static', null, STYLE, AWAY, AWAY, w, h, 0, 0, 0, null)) : 0;
  if (!hwnd) { if (bitmap) DeleteObject(bitmap); return false; }
  now = { hwnd, bitmap, game, place: { x: place.left, y: place.top + top, w, h } };
  SendMessageW(hwnd, 0x0172 /* STM_SETIMAGE */, 0 /* a bitmap */, bitmap);
  // Painted behind the game, where it will be wanted: coming from beyond the edge of the screen it had to be painted
  // again, and was there too late.
  lay(game, 0x0040 /* SWP_SHOWWINDOW */);
  UpdateWindow(hwnd);
  return true;
}
// Under that window.
function lay(under, more = 0) { if (now) { const p = now.place; SetWindowPos(now.hwnd, under, p.x, p.y, p.w, p.h, STAY | more); } }
function lift() { if (now) SetWindowPos(now.hwnd, 0, AWAY, AWAY, now.place.w, now.place.h, STAY | 0x0004 /* SWP_NOZORDER */); }
function drop() { if (now) { DestroyWindow(now.hwnd); DeleteObject(now.bitmap); now = null; } }

module.exports = { make, lay, lift, drop, game: () => (now ? now.game : 0), window: () => (now ? now.hwnd : 0) };
