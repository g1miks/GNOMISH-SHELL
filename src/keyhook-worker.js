// The Super-key hook, on a thread of its own (a worker thread of the main process).
//
// A low-level keyboard hook is called for every key pressed anywhere on the machine, on the thread
// that installed it, and Windows holds that key back until the call returns. On the shell's main
// thread it waited for whatever the shell was doing at that moment (a window picture, an app slow to
// answer, garbage collection): in games every key press could lag, worse the longer the shell ran.
// Here the thread does nothing but wait for messages, so a key is passed on at once, always.
//
// A tap of the Windows key alone is reported to the main thread ('tap'); Win+<key> combos go
// through untouched. The main thread stops it by posting WM_QUIT to the thread id sent first.
const { parentPort } = require('worker_threads');
const koffi = require('koffi');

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
const keybd_event = user32.func('void __stdcall keybd_event(uint8 vk, uint8 scan, uint32 flags, uintptr extra)');
const GetCurrentThreadId = kernel32.func('uint32 __stdcall GetCurrentThreadId()');
const GetModuleHandleW = kernel32.func('intptr __stdcall GetModuleHandleW(str16 name)');

const WH_KEYBOARD_LL = 13;
const WM_KEYDOWN = 0x100, WM_KEYUP = 0x101, WM_SYSKEYDOWN = 0x104, WM_SYSKEYUP = 0x105;
const VK_LWIN = 0x5b, VK_RWIN = 0x5c;
const VK_MASK = 0xe8; // unassigned; injected so Windows does not treat Win as a lone tap (Start)
const KEYEVENTF_KEYUP = 2;

let winDown = false;
let combo = false;
const cb = koffi.register((nCode, wParam, lParam) => {
  if (nCode >= 0) {
    const vk = koffi.decode(lParam, 'uint32'); // KBDLLHOOKSTRUCT.vkCode comes first
    const down = wParam === WM_KEYDOWN || wParam === WM_SYSKEYDOWN;
    const up = wParam === WM_KEYUP || wParam === WM_SYSKEYUP;
    if (vk === VK_LWIN || vk === VK_RWIN) {
      if (down && !winDown) { winDown = true; combo = false; }
      if (up && winDown) {
        winDown = false;
        if (!combo) {
          keybd_event(VK_MASK, 0, 0, 0);
          keybd_event(VK_MASK, 0, KEYEVENTF_KEYUP, 0);
          parentPort.postMessage('tap');
        }
      }
    } else if (down && winDown && vk !== VK_MASK) {
      combo = true;
    }
  }
  return CallNextHookEx(0, nCode, wParam, lParam);
}, koffi.pointer(HookProc));

const hook = SetWindowsHookExW(WH_KEYBOARD_LL, cb, GetModuleHandleW(null), 0);
parentPort.postMessage({ ready: !!hook, threadId: GetCurrentThreadId() });
if (hook) {
  // The hook is called from inside GetMessageW; WM_QUIT (from the main thread) ends the loop.
  const msg = {};
  while (GetMessageW(msg, 0, 0, 0) > 0) { /* nothing else comes to this thread */ }
  UnhookWindowsHookEx(hook);
}
koffi.unregister(cb);
