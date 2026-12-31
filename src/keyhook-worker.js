// The hook for the Super key and Alt+Tab, on a thread of its own (a worker thread of the main process).
//
// A low-level keyboard hook is called for every key pressed anywhere on the machine, on the thread
// that installed it, and Windows holds that key back until the call returns. On the shell's main
// thread it waited for whatever the shell was doing at that moment (a window picture, an app slow to
// answer, garbage collection): in games every key press could lag, worse the longer the shell ran.
// Here the thread does nothing but wait for messages, so a key is passed on at once, always.
//
// Win going down is told to the main thread ('down'), and a tap of it alone ('tap'); Win+<key> combos go
// through untouched, or are told ({ combo }) where Win must be kept from Windows (makeKeeper in supertap.js). Alt+Tab is kept from Windows and told step by step ({ alttab }, see alttab.js).
// Shared memory says which of the two are wanted, and whether the switcher is open (the main thread
// closes it as well, after a click): this thread waits in GetMessageW and hears no messages.
// The main thread stops it by posting WM_QUIT to the thread id sent first.
//
// With a window of a program run as administrator in front, Windows shows this hook no key and takes none from it:
// Win opened Start. It does still tell of a registered hotkey, and Win alone can be one: told as soon as it goes
// down. The main thread says when such a window is in front (WM_APP_GUARD); then, for as long as Win is held, a
// window of this thread's own, never seen, has the focus. With it the hook sees the keys again and the masking key
// arrives. Any other key gives the focus back first, so Win+<key> is meant for the window it was pressed over.
//
// Windows shows a key to the hooks one after the other, the newest first, and waits 0.3 s for all of them. A
// program that hooked later and is slow to answer (a game loading) uses that time up: Start was open before this
// hook heard of the key. So the masking key is sent as soon as Win goes down, not only at its release; it is
// passed on past the other hooks; and after a late key the hook is set anew, which puts it first again.
const { parentPort, workerData } = require('worker_threads');
const koffi = require('koffi');
const { makeTap, makeKeeper, stamp, isLate, REPEAT_MS, VK_ESC } = require('./supertap');
const { makeAltTab, VK } = require('./alttab');

const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');

// Names of their own: koffi's type names are shared with the main thread's (win32.js).
const MSG = koffi.struct('KH_MSG', {
  hwnd: 'intptr', message: 'uint32', wParam: 'uintptr', lParam: 'intptr', time: 'uint32', x: 'int32', y: 'int32', priv: 'uint32',
});
const HookProc = koffi.proto('intptr __stdcall KH_HookProc(int nCode, uintptr wParam, void *lParam)');
const SetWindowsHookExW = user32.func('intptr __stdcall SetWindowsHookExW(int id, KH_HookProc *fn, intptr hmod, uint32 threadId)');
const UnhookWindowsHookEx = user32.func('bool __stdcall UnhookWindowsHookEx(intptr hook)');
const CallNextHookEx = user32.func('intptr __stdcall CallNextHookEx(intptr hook, int nCode, uintptr wParam, void *lParam)');
const GetMessageW = user32.func('int __stdcall GetMessageW(_Out_ KH_MSG *msg, intptr hwnd, uint32 min, uint32 max)');
const INPUT = koffi.struct('KH_INPUT', { // INPUT with KEYBDINPUT, 40 bytes
  type: 'uint32', pad: 'uint32', vk: 'uint16', scan: 'uint16', flags: 'uint32', time: 'uint32', pad2: 'uint32', extra: 'uintptr', tail: 'uint64',
});
const SendInput = user32.func('uint32 __stdcall SendInput(uint32 n, KH_INPUT *inputs, int size)');
const GetAsyncKeyState = user32.func('int16 __stdcall GetAsyncKeyState(int vk)');
const PostThreadMessageW = user32.func('bool __stdcall PostThreadMessageW(uint32 thread, uint32 msg, uintptr wParam, intptr lParam)');
const SetTimer = user32.func('uintptr __stdcall SetTimer(intptr hwnd, uintptr id, uint32 ms, intptr fn)');
const KillTimer = user32.func('bool __stdcall KillTimer(intptr hwnd, uintptr id)');
const GetTickCount = kernel32.func('uint32 __stdcall GetTickCount()');
const GetCurrentThread = kernel32.func('intptr __stdcall GetCurrentThread()');
const SetThreadPriority = kernel32.func('bool __stdcall SetThreadPriority(intptr thread, int priority)');
const RegisterHotKey = user32.func('bool __stdcall RegisterHotKey(intptr hwnd, int id, uint32 mods, uint32 vk)');
const UnregisterHotKey = user32.func('bool __stdcall UnregisterHotKey(intptr hwnd, int id)');
const GetForegroundWindow = user32.func('intptr __stdcall GetForegroundWindow()');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(intptr hwnd)');
const DispatchMessageW = user32.func('intptr __stdcall DispatchMessageW(KH_MSG *msg)');
const CreateWindowExW = user32.func('intptr __stdcall CreateWindowExW(uint32 ex, str16 cls, str16 name, uint32 style, int x, int y, int w, int h, intptr parent, intptr menu, intptr inst, intptr param)');
const GetCurrentThreadId = kernel32.func('uint32 __stdcall GetCurrentThreadId()');
const GetModuleHandleW = kernel32.func('intptr __stdcall GetModuleHandleW(str16 name)');

const WH_KEYBOARD_LL = 13;
const WM_KEYDOWN = 0x100, WM_KEYUP = 0x101, WM_SYSKEYDOWN = 0x104, WM_SYSKEYUP = 0x105;
const VK_MASK = 0xe8; // unassigned; injected so Windows does not treat Win as a lone tap (Start)
const KEYEVENTF_KEYUP = 2;

const LLKHF_ALTDOWN = 0x20;
const VK_SHIFT = 0x10, VK_CONTROL = 0x11, VK_MENU = 0x12, VK_LWIN = 0x5b, VK_RWIN = 0x5c;
const wants = new Int32Array(workerData.flags);
const TAP = 0, ALTTAB = 1, OPEN = 2, WIN_AT = 3, ESC_AT = 4, WIN_LATE = 5, REHOOKS = 6, KEPT = 7, HOLDER = 8, LENDER = 9; // as in win32.js
const isDown = (vk) => GetAsyncKeyState(vk) < 0;
const maskKey = [0, KEYEVENTF_KEYUP].map((flags) => ({ type: 1, pad: 0, vk: VK_MASK, scan: 0, flags, time: 0, pad2: 0, extra: 0, tail: 0 }));
// false: Windows takes no keys from programs now (see makeKeeper)
// Tests only: a window of this class is taken for an administrator's.
const playedAdmin = workerData.admin ? user32.func('intptr __stdcall FindWindowW(str16 cls, str16 name)')(workerData.admin, null) : 0;
const blind = () => !!playedAdmin && GetForegroundWindow() === playedAdmin;
const mask = () => !workerData.noInput && !blind() && SendInput(2, maskKey, koffi.sizeof(INPUT)) > 0;

const thread = GetCurrentThreadId();
const WM_APP_DOWN = 0x8001, WM_APP_REHOOK = 0x8002, WM_APP_GUARD = 0x8003, WM_TIMER = 0x113, WM_HOTKEY = 0x312;
const LLKHF_INJECTED = 0x10;

const isTap = makeTap(VK_MASK);
const keep = makeKeeper(() => {
  const no = Atomics.load(wants, TAP) === 1 && !mask();
  Atomics.store(wants, KEPT, no ? 1 : 0);
  return no;
});
const altTab = makeAltTab();
let hookedAt = 0; // set anew after a late key
let winDownAt = 0;
const isRepeat = (now) => { const was = winDownAt; winDownAt = now; return was > 0 && now - was < REPEAT_MS; };
// true: the key goes no further
function switching(vk, down, up, lParam) {
  const open = Atomics.load(wants, OPEN) === 1;
  if (!open && (vk !== VK.TAB || !Atomics.load(wants, ALTTAB))) return false;
  const tab = vk === VK.TAB && down;
  const r = altTab({
    vk, down, up, open, now: Date.now(),
    alt: down && !!(koffi.decode(lParam, 8, 'uint32') & LLKHF_ALTDOWN), // KBDLLHOOKSTRUCT.flags
    ctrl: tab && isDown(VK_CONTROL), shift: tab && isDown(VK_SHIFT), win: tab && (isDown(VK_LWIN) || isDown(VK_RWIN)),
  });
  if (!r) return false;
  Atomics.store(wants, OPEN, r.open ? 1 : 0);
  if (r.mask) mask();
  if (r.say) parentPort.postMessage({ alttab: r.say });
  return !!r.swallow;
}
// ---- Win over a window of an administrator's program (see the top)
const MOD_WIN = 8, MOD_NOREPEAT = 0x4000, WS_POPUP = 0x80000000, WS_EX_TOOLWINDOW = 0x80;
let guarding = false, holder = 0, lender = 0, lentAt = 0, lendTimer = 0;
let lentWin = 0; // the key it was borrowed for, until that is released
let hookSawWin = 0; // when the hook itself saw Win go down; 0: it is up
function guard(on) {
  if (on === guarding) return;
  guarding = on;
  if (!on) { UnregisterHotKey(0, VK_LWIN); UnregisterHotKey(0, VK_RWIN); return; }
  if (!holder) {
    holder = CreateWindowExW(WS_EX_TOOLWINDOW, 'Static', null, WS_POPUP, 0, 0, 0, 0, 0, 0, 0, 0);
    Atomics.store(wants, HOLDER, holder | 0);
  }
  for (const vk of [VK_LWIN, VK_RWIN]) RegisterHotKey(0, vk, MOD_WIN | MOD_NOREPEAT, vk);
}
function borrowFocus(vk) {
  const now = Date.now();
  if (!Atomics.load(wants, TAP) || !holder || lender || (hookSawWin && now - hookSawWin < REPEAT_MS)) return;
  const front = GetForegroundWindow();
  if (!front || front === holder) return;
  Atomics.store(wants, LENDER, front | 0);
  if (!SetForegroundWindow(holder)) return;
  lender = front;
  lentAt = winDownAt = now;
  lentWin = vk;
  Atomics.store(wants, WIN_AT, stamp(now));
  Atomics.store(wants, WIN_LATE, 0);
  isTap(vk, true, false, now); // what the hook would have seen
  parentPort.postMessage('down');
  tries = 0;
  if (!timer) timer = Number(SetTimer(0, 0, 10, 0));
  maskHeldWin();
  lendTimer = Number(SetTimer(0, 0, 10, 0));
}
function returnFocus() {
  const to = lender;
  lender = lentWin = hookSawWin = 0;
  if (lendTimer) KillTimer(0, lendTimer);
  lendTimer = 0;
  if (to && GetForegroundWindow() === holder) SetForegroundWindow(to);
}
function watchLent() {
  const front = GetForegroundWindow();
  // "Focus on hover" gives it straight back when the mouse is moved.
  if (front === lender && lentWin) { SetForegroundWindow(holder); return; }
  if (front !== holder) { lender = 0; returnFocus(); return; } // the overview has it, or whatever came
  if (isDown(VK_LWIN) || isDown(VK_RWIN) || Date.now() - lentAt < 30) return;
  // Released in the moment the focus was away again: told here instead.
  if (lentWin) { isTap(lentWin, false, true, Date.now()); lentWin = 0; lentAt = Date.now(); mask(); parentPort.postMessage('tap'); }
  if (Date.now() - lentAt > LENT_MS) returnFocus(); // the overview did not come
}
const LENT_MS = 1000;

const cb = koffi.register((nCode, wParam, lParam) => {
  if (nCode >= 0 && !blind()) {
    const vk = koffi.decode(lParam, 'uint32'); // KBDLLHOOKSTRUCT.vkCode comes first
    const down = wParam === WM_KEYDOWN || wParam === WM_SYSKEYDOWN;
    const up = wParam === WM_KEYUP || wParam === WM_SYSKEYUP;
    if (vk === VK_LWIN || vk === VK_RWIN) hookSawWin = down ? Date.now() : 0;
    else if (lender && down && vk !== VK_MASK) returnFocus();
    // Nobody waits for the masking key: past the other hooks it reaches Windows at once.
    if (vk === VK_MASK && koffi.decode(lParam, 8, 'uint32') & LLKHF_INJECTED) return 0;
    const late = (GetTickCount() - koffi.decode(lParam, 12, 'uint32')) | 0; // KBDLLHOOKSTRUCT.time
    if (isLate(late, Date.now(), hookedAt)) { hookedAt = Date.now(); PostThreadMessageW(thread, WM_APP_REHOOK, 0, 0); }
    // Windows has heard of a Win told by the hotkey: its release must get there too.
    const kept = lentWin ? null : keep(vk, down, up, Date.now());
    if (lentWin && up && (vk === VK_LWIN || vk === VK_RWIN)) { lentWin = 0; lentAt = Date.now(); }
    if (kept && kept.swallow) {
      if (kept.tap) parentPort.postMessage('tap');
      if (kept.combo) parentPort.postMessage({ combo: { vk: kept.combo, ctrl: isDown(VK_CONTROL), shift: isDown(VK_SHIFT), alt: isDown(VK_MENU) } });
      return 1;
    }
    if (kept) { // held for long: Windows' own, and so is Start if nothing else is pressed
      if (up) Atomics.store(wants, ESC_AT, stamp(Date.now()));
      return CallNextHookEx(0, nCode, wParam, lParam);
    }
    if (vk === VK_LWIN || vk === VK_RWIN) {
      Atomics.store(wants, WIN_AT, stamp(Date.now()));
      Atomics.store(wants, WIN_LATE, late);
      if (up) winDownAt = 0;
      if (down && !isRepeat(Date.now()) && Atomics.load(wants, TAP)) PostThreadMessageW(thread, WM_APP_DOWN, 0, 0);
    }
    else if (vk === VK_ESC && down) Atomics.store(wants, ESC_AT, stamp(Date.now()));
    if (isTap(vk, down, up, Date.now()) && Atomics.load(wants, TAP)) {
      mask();
      parentPort.postMessage('tap');
    }
    if (switching(vk, down, up, lParam)) return 1;
  }
  return CallNextHookEx(0, nCode, wParam, lParam);
}, koffi.pointer(HookProc));

SetThreadPriority(GetCurrentThread(), 15); // time critical: a key waits for this thread, whatever a game is doing
let hook = SetWindowsHookExW(WH_KEYBOARD_LL, cb, GetModuleHandleW(null), 0);
parentPort.postMessage({ ready: !!hook, threadId: thread });
// The old hook stays a second longer: a key still held up by the other program is told to that one only. (A key
// told to both does nothing the second time.)
let old = 0, oldTimer = 0;
function rehook() {
  const next = SetWindowsHookExW(WH_KEYBOARD_LL, cb, GetModuleHandleW(null), 0);
  if (!next) return;
  dropOld();
  old = hook;
  hook = next;
  oldTimer = Number(SetTimer(0, 0, 1000, 0));
  Atomics.add(wants, REHOOKS, 1);
}
function dropOld() {
  if (old) UnhookWindowsHookEx(old);
  if (oldTimer) KillTimer(0, oldTimer);
  old = oldTimer = 0;
}
// The masking key counts only once Windows itself has Win as held down, a moment after the hook was told.
let timer = 0, tries = 0;
function maskHeldWin() {
  if (!((isDown(VK_LWIN) || isDown(VK_RWIN)) && mask()) && ++tries < 40) return;
  KillTimer(0, timer);
  timer = 0;
}
if (hook) {
  // The hook is called from inside GetMessageW; WM_QUIT (from the main thread) ends the loop.
  const msg = {};
  while (GetMessageW(msg, 0, 0, 0) > 0) {
    if (msg.message === WM_APP_REHOOK) rehook();
    else if (msg.message === WM_APP_GUARD) guard(msg.wParam === 1);
    else if (msg.message === WM_HOTKEY) borrowFocus(msg.wParam);
    else if (msg.hwnd) DispatchMessageW(msg); // the window that borrows the focus
    else if (msg.message === WM_TIMER && lendTimer && Number(msg.wParam) === lendTimer) watchLent();
    else if (msg.message === WM_APP_DOWN) { parentPort.postMessage('down'); tries = 0; if (!timer) timer = Number(SetTimer(0, 0, 10, 0)); maskHeldWin(); }
    else if (msg.message === WM_TIMER && oldTimer && Number(msg.wParam) === oldTimer) dropOld();
    else if (msg.message === WM_TIMER && timer) maskHeldWin();
  }
  dropOld();
  UnhookWindowsHookEx(hook);
}
koffi.unregister(cb);
