// The keyboard layout of the window in front, for the flag on the top bar.
//
// Windows keeps a layout for each thread and tells nobody else when it changes (Win+Space, Alt+Shift, or
// another window coming forward), so it is looked at a few times a second: three calls that wait for nobody.
const koffi = require('koffi');
const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');
const imm32 = koffi.load('imm32.dll');

const GUITHREADINFO = koffi.struct('LAY_GUITHREADINFO', {
  cbSize: 'uint32', flags: 'uint32', active: 'intptr', focus: 'intptr', capture: 'intptr', menuOwner: 'intptr', moveSize: 'intptr', caret: 'intptr',
  left: 'int32', top: 'int32', right: 'int32', bottom: 'int32',
});
const GetGUIThreadInfo = user32.func('bool __stdcall GetGUIThreadInfo(uint32 tid, _Inout_ LAY_GUITHREADINFO *info)');
const GetForegroundWindow = user32.func('intptr __stdcall GetForegroundWindow()');
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr hwnd, void *pid)');
const GetClassNameW = user32.func('int __stdcall GetClassNameW(intptr hwnd, void *buf, int n)');
const GetKeyboardLayout = user32.func('intptr __stdcall GetKeyboardLayout(uint32 tid)');
const GetKeyboardLayoutList = user32.func('int __stdcall GetKeyboardLayoutList(int n, void *list)');
const PostMessageW = user32.func('bool __stdcall PostMessageW(intptr hwnd, uint32 msg, uintptr wParam, intptr lParam)');
const ImmGetDefaultIMEWnd = imm32.func('intptr __stdcall ImmGetDefaultIMEWnd(intptr hwnd)');
const LCIDToLocaleName = kernel32.func('int __stdcall LCIDToLocaleName(uint32 id, void *name, int n, uint32 flags)');
const WM_INPUTLANGCHANGEREQUEST = 0x50;

// The window that has the keyboard: in a Store app it is another thread's than the frame around it.
function focused() {
  const info = { cbSize: koffi.sizeof(GUITHREADINFO), flags: 0, active: 0, focus: 0, capture: 0, menuOwner: 0, moveSize: 0, caret: 0, left: 0, top: 0, right: 0, bottom: 0 };
  return (GetGUIThreadInfo(0, info) && Number(info.focus || info.active)) || Number(GetForegroundWindow());
}
function isConsole(hwnd) {
  const buf = Buffer.alloc(64);
  return buf.toString('utf16le', 0, GetClassNameW(hwnd, buf, 32) * 2) === 'ConsoleWindowClass';
}
// -> the layout's handle, 0 when nothing is in front for a moment.
function current() {
  let hwnd = focused();
  if (!hwnd) return 0;
  if (isConsole(hwnd)) hwnd = Number(ImmGetDefaultIMEWnd(hwnd)) || hwnd; // a console's own thread does not know
  const tid = GetWindowThreadProcessId(hwnd, null);
  return tid ? Number(GetKeyboardLayout(tid)) : 0;
}

function handles() {
  const buf = Buffer.alloc(8 * 64);
  const n = GetKeyboardLayoutList(64, buf);
  return Array.from({ length: n }, (_, i) => Number(buf.readBigInt64LE(i * 8)));
}
// A handle is the language (low word) and the keyboard (high word). Languages Windows has no number of its own
// for get a makeshift one, which says nothing: then the keyboard's.
const word = (hkl, shift) => Number((BigInt.asUintN(32, BigInt(hkl)) >> BigInt(shift)) & 0xffffn);
function langId(hkl) {
  const lang = word(hkl, 0), keyboard = word(hkl, 16);
  return [0x0c00, 0x1000, 0x2000, 0x2400, 0x2800, 0x2c00, 0x3000, 0x3400, 0x3800, 0x3c00, 0x4000, 0x4400, 0x4800, 0x4c00].includes(lang) && keyboard < 0xe000 ? keyboard : lang;
}
const names = new Map();
function locale(hkl) { // 'ru-RU'
  if (!names.has(hkl)) {
    const buf = Buffer.alloc(170);
    const n = LCIDToLocaleName(langId(hkl), buf, 85, 0);
    names.set(hkl, n > 1 ? buf.toString('utf16le', 0, (n - 1) * 2) : '');
  }
  return names.get(hkl);
}

const LIST_EVERY = 50; // looks: a layout added in Windows' settings turns up a few seconds later
let known = [], looks = 0, shown = null;
// -> { list: ['ru-RU', 'en-US'], at }, null with a single layout (nothing to tell apart).
function state() { return shown; }
// true when it has changed since the last look
function look() {
  if (looks++ % LIST_EVERY === 0) known = handles();
  let next = null;
  if (known.length > 1) {
    const hkl = current();
    if (!hkl) return false;
    if (!known.includes(hkl)) known = handles();
    const at = known.indexOf(hkl);
    if (at < 0) return false;
    next = { list: known.map(locale), at };
  }
  if (JSON.stringify(next) === JSON.stringify(shown)) return false;
  shown = next;
  return true;
}
// The next layout for the window in front, as Win+Space does it.
function next() {
  const hwnd = focused();
  if (!hwnd || known.length < 2) return false;
  const at = known.indexOf(current());
  return PostMessageW(hwnd, WM_INPUTLANGCHANGEREQUEST, 0, known[(at + 1) % known.length]);
}

module.exports = { state, look, next, langId };
