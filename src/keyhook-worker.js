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
const GetCurrentThreadId = kernel32.func('uint32 __stdcall GetCurrentThreadId()');
const GetModuleHandleW = kernel32.func('intptr __stdcall GetModuleHandleW(str16 name)');

const WH_KEYBOARD_LL = 13;
const WM_KEYDOWN = 0x100, WM_KEYUP = 0x101, WM_SYSKEYDOWN = 0x104, WM_SYSKEYUP = 0x105;
const VK_MASK = 0xe8; // unassigned; injected so Windows does not treat Win as a lone tap (Start)
const KEYEVENTF_KEYUP = 2;

const LLKHF_ALTDOWN = 0x20;
const VK_SHIFT = 0x10, VK_CONTROL = 0x11, VK_MENU = 0x12, VK_LWIN = 0x5b, VK_RWIN = 0x5c;
const wants = new Int32Array(workerData.flags);
const TAP = 0, ALTTAB = 1, OPEN = 2, WIN_AT = 3, ESC_AT = 4, WIN_LATE = 5, REHOOKS = 6, KEPT = 7; // as in win32.js
const isDown = (vk) => GetAsyncKeyState(vk) < 0;
const maskKey = [0, KEYEVENTF_KEYUP].map((flags) => ({ type: 1, pad: 0, vk: VK_MASK, scan: 0, flags, time: 0, pad2: 0, extra: 0, tail: 0 }));
// false: Windows takes no keys from programs now (see makeKeeper)
const mask = () => !workerData.noInput && SendInput(2, maskKey, koffi.sizeof(INPUT)) > 0;

const thread = GetCurrentThreadId();
const WM_APP_DOWN = 0x8001, WM_APP_REHOOK = 0x8002, WM_TIMER = 0x113;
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
const cb = koffi.register((nCode, wParam, lParam) => {
  if (nCode >= 0) {
    const vk = koffi.decode(lParam, 'uint32'); // KBDLLHOOKSTRUCT.vkCode comes first
    const down = wParam === WM_KEYDOWN || wParam === WM_SYSKEYDOWN;
    const up = wParam === WM_KEYUP || wParam === WM_SYSKEYUP;
    // Nobody waits for the masking key: past the other hooks it reaches Windows at once.
    if (vk === VK_MASK && koffi.decode(lParam, 8, 'uint32') & LLKHF_INJECTED) return 0;
    const late = (GetTickCount() - koffi.decode(lParam, 12, 'uint32')) | 0; // KBDLLHOOKSTRUCT.time
    if (isLate(late, Date.now(), hookedAt)) { hookedAt = Date.now(); PostThreadMessageW(thread, WM_APP_REHOOK, 0, 0); }
    const kept = keep(vk, down, up, Date.now());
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
  if (isDown(VK_LWIN) || isDown(VK_RWIN)) mask();
  else if (++tries < 40) return;
  KillTimer(0, timer);
  timer = 0;
}
if (hook) {
  // The hook is called from inside GetMessageW; WM_QUIT (from the main thread) ends the loop.
  const msg = {};
  while (GetMessageW(msg, 0, 0, 0) > 0) {
    if (msg.message === WM_APP_REHOOK) rehook();
    else if (msg.message === WM_APP_DOWN) { parentPort.postMessage('down'); tries = 0; if (!timer) timer = Number(SetTimer(0, 0, 10, 0)); maskHeldWin(); }
    else if (msg.message === WM_TIMER && oldTimer && Number(msg.wParam) === oldTimer) dropOld();
    else if (msg.message === WM_TIMER && timer) maskHeldWin();
  }
  dropOld();
  UnhookWindowsHookEx(hook);
}
koffi.unregister(cb);
