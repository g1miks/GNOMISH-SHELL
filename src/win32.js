// Thin Win32 layer over koffi: window enumeration, focusing, the top-bar AppBar,
// the Super-key hook and a few shell helpers. HWNDs are passed around as numbers.
const koffi = require('koffi');
const makeLatest = require('./latest');

const user32 = koffi.load('user32.dll');
const kernel32 = koffi.load('kernel32.dll');
const dwmapi = koffi.load('dwmapi.dll');
const shell32 = koffi.load('shell32.dll');

const RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
const APPBARDATA = koffi.struct('APPBARDATA', {
  cbSize: 'uint32',
  hWnd: 'intptr',
  uCallbackMessage: 'uint32',
  uEdge: 'uint32',
  rc: RECT,
  lParam: 'intptr',
});
const KBDLLHOOKSTRUCT = koffi.struct('KBDLLHOOKSTRUCT', {
  vkCode: 'uint32',
  scanCode: 'uint32',
  flags: 'uint32',
  time: 'uint32',
  dwExtraInfo: 'uintptr',
});

const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(intptr hwnd, intptr lParam)');
const LowLevelKeyboardProc = koffi.proto('intptr __stdcall LowLevelKeyboardProc(int nCode, uintptr wParam, void *lParam)');

const EnumWindows = user32.func('bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr lParam)');
const IsWindow = user32.func('bool __stdcall IsWindow(intptr hwnd)');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(intptr hwnd)');
const IsIconic = user32.func('bool __stdcall IsIconic(intptr hwnd)');
const GetWindowTextLengthW = user32.func('int __stdcall GetWindowTextLengthW(intptr hwnd)');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(intptr hwnd, void *buf, int max)');
const GetWindow = user32.func('intptr __stdcall GetWindow(intptr hwnd, uint32 cmd)');
const GetWindowLongPtrW = user32.func('intptr __stdcall GetWindowLongPtrW(intptr hwnd, int index)');
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr hwnd, _Out_ uint32 *pid)');
const GetForegroundWindow = user32.func('intptr __stdcall GetForegroundWindow()');
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(intptr hwnd)');
const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(intptr hwnd)');
const ShowWindow = user32.func('bool __stdcall ShowWindow(intptr hwnd, int cmd)');
const PostMessageW = user32.func('bool __stdcall PostMessageW(intptr hwnd, uint32 msg, uintptr wParam, intptr lParam)');
const AttachThreadInput = user32.func('bool __stdcall AttachThreadInput(uint32 a, uint32 b, bool attach)');
const FindWindowW = user32.func('intptr __stdcall FindWindowW(str16 cls, str16 title)');
const GetClassNameW = user32.func('int __stdcall GetClassNameW(intptr hwnd, void *buf, int max)');
const LockWorkStation = user32.func('bool __stdcall LockWorkStation()');
const SystemParametersInfoW = user32.func('bool __stdcall SystemParametersInfoW(uint32 action, uint32 param, void *pv, uint32 winIni)');
const SetWindowsHookExW = user32.func('intptr __stdcall SetWindowsHookExW(int id, LowLevelKeyboardProc *fn, intptr hmod, uint32 threadId)');
const UnhookWindowsHookEx = user32.func('bool __stdcall UnhookWindowsHookEx(intptr hook)');
const CallNextHookEx = user32.func('intptr __stdcall CallNextHookEx(intptr hook, int nCode, uintptr wParam, void *lParam)');
const keybd_event = user32.func('void __stdcall keybd_event(uint8 vk, uint8 scan, uint32 flags, uintptr extra)');

const GetCurrentThreadId = kernel32.func('uint32 __stdcall GetCurrentThreadId()');
const GetModuleHandleW = kernel32.func('intptr __stdcall GetModuleHandleW(str16 name)');
const OpenProcess = kernel32.func('intptr __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr h)');
const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr h, uint32 flags, void *buf, _Inout_ uint32 *size)');

const DwmGetWindowAttribute = dwmapi.func('int32 __stdcall DwmGetWindowAttribute(intptr hwnd, uint32 attr, _Out_ int32 *value, uint32 size)');
const DwmGetWindowRect = dwmapi.func('int32 __stdcall DwmGetWindowAttribute(intptr hwnd, uint32 attr, _Out_ RECT *value, uint32 size)');
const DWMWA_EXTENDED_FRAME_BOUNDS = 9;
const DwmSetWindowAttribute = dwmapi.func('int32 __stdcall DwmSetWindowAttribute(intptr hwnd, uint32 attr, void *value, uint32 size)');
const DWMWA_TRANSITIONS_FORCEDISABLED = 3;
// The shell animates its own windows; DWM's show/hide fade on top of that would fade in an
// empty (black) window first and make closing lag behind the CSS animation.
function disableDwmTransitions(hwnd) {
  const v = Buffer.alloc(4);
  v.writeInt32LE(1, 0);
  return DwmSetWindowAttribute(hwnd, DWMWA_TRANSITIONS_FORCEDISABLED, v, 4) === 0;
}
// Windows 11 rounds the corners of every top-level window and draws a thin border around it.
// The top bar is a flat strip across the whole screen edge, so both are switched off.
const DWMWA_WINDOW_CORNER_PREFERENCE = 33, DWMWA_BORDER_COLOR = 34;
const DWMWCP_DONOTROUND = 1, DWMWA_COLOR_NONE = 0xfffffffe;
function flattenWindow(hwnd) {
  const v = Buffer.alloc(4);
  v.writeUInt32LE(DWMWCP_DONOTROUND, 0);
  DwmSetWindowAttribute(hwnd, DWMWA_WINDOW_CORNER_PREFERENCE, v, 4);
  v.writeUInt32LE(DWMWA_COLOR_NONE, 0);
  DwmSetWindowAttribute(hwnd, DWMWA_BORDER_COLOR, v, 4);
}
// A window that is neither a popup nor has a caption counts as an ordinary one, and Windows does not let
// those be lower than 39 px: the bar (32 px, without a resize frame) has to be a popup.
const SetWindowLongPtrW = user32.func('intptr __stdcall SetWindowLongPtrW(intptr hwnd, int index, intptr value)');
const WS_POPUP = 0x80000000;
function makePopupWindow(hwnd) {
  SetWindowLongPtrW(hwnd, GWL_STYLE, ((Number(GetWindowLongPtrW(hwnd, GWL_STYLE)) >>> 0) | WS_POPUP) >>> 0);
}
const SHAppBarMessage = shell32.func('uintptr __stdcall SHAppBarMessage(uint32 msg, _Inout_ APPBARDATA *data)');
const ShellExecuteW = shell32.func('intptr __stdcall ShellExecuteW(intptr hwnd, str16 op, str16 file, str16 params, str16 dir, int show)');
const SHELLEXECUTEINFOW = koffi.struct('SHELLEXECUTEINFOW', {
  cbSize: 'uint32', fMask: 'uint32', hwnd: 'intptr', verb: 'str16', file: 'str16', params: 'str16', dir: 'str16', nShow: 'int32', hInstApp: 'intptr',
  idList: 'intptr', cls: 'str16', hkeyClass: 'intptr', hotKey: 'uint32', icon: 'intptr', process: 'intptr',
});
const ShellExecuteExW = shell32.func('bool __stdcall ShellExecuteExW(_Inout_ SHELLEXECUTEINFOW *info)');
const WaitForSingleObject = kernel32.func('uint32 __stdcall WaitForSingleObject(intptr h, uint32 ms)');
// Starts a program to be followed -> { running(), close() }, or null when it did not start (or the user said no to
// Windows' question). Not waited for on this thread: Windows answers only once the user has.
function startProgram(file, params = '') {
  const NOCLOSEPROCESS = 0x40, NOASYNC = 0x100, NO_UI = 0x400, TIMEOUT = 0x102;
  const info = { cbSize: koffi.sizeof(SHELLEXECUTEINFOW), fMask: NOCLOSEPROCESS | NOASYNC | NO_UI, hwnd: 0, verb: 'open', file, params, dir: null, nShow: 1, hInstApp: 0, idList: 0, cls: null, hkeyClass: 0, hotKey: 0, icon: 0, process: 0 };
  return new Promise((r) => ShellExecuteExW.async(info, (e, ok) => {
    if (e || !ok) return r(null);
    let h = info.process;
    r({ running: () => !!h && WaitForSingleObject(h, 0) === TIMEOUT, close: () => { if (h) CloseHandle(h); h = 0; } });
  }));
}

const GW_OWNER = 4;
const GWL_STYLE = -16;
const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x80;
const WS_EX_APPWINDOW = 0x40000;
const WS_EX_NOACTIVATE = 0x08000000;
const WS_DISABLED = 0x08000000;
const DWMWA_CLOAKED = 14;
const SW_HIDE = 0;
const SW_SHOW = 5;
const SW_RESTORE = 9;
const SW_SHOWNA = 8;
const WM_CLOSE = 0x0010;
const WM_SYSCOMMAND = 0x0112, SC_RESTORE = 0xF120, SC_CLOSE = 0xF060;
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000;

function windowTitle(hwnd) {
  const len = GetWindowTextLengthW(hwnd);
  if (len <= 0) return '';
  const buf = Buffer.alloc((len + 1) * 2);
  const n = GetWindowTextW(hwnd, buf, len + 1);
  return buf.toString('utf16le', 0, n * 2);
}

function processPath(hwnd) {
  const pid = [0];
  GetWindowThreadProcessId(hwnd, pid);
  if (!pid[0]) return null;
  const h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid[0]);
  if (!h) return null;
  try {
    const buf = Buffer.alloc(1024 * 2);
    const size = [1024];
    if (!QueryFullProcessImageNameW(h, 0, buf, size)) return null;
    return buf.toString('utf16le', 0, size[0] * 2);
  } finally {
    CloseHandle(h);
  }
}

// Does this window belong to a program with more rights (run as administrator)? Windows keeps such a window from
// the shell: no keys are seen while it is in front, and most messages are refused.
const TOKEN_QUERY = 8, TOKEN_INTEGRITY_LEVEL = 25;
const tokens = koffi.load('advapi32.dll');
const OpenProcessToken = tokens.func('bool __stdcall OpenProcessToken(intptr process, uint32 access, _Out_ intptr *token)');
const GetTokenInformation = tokens.func('bool __stdcall GetTokenInformation(intptr token, int what, _Out_ void *buf, uint32 len, _Out_ uint32 *need)');
let ownLevel = 0;
function integrity(pid) { // 0: cannot be told
  const p = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid);
  if (!p) return Infinity; // (a game's protection keeps it from everybody)
  const t = [0], need = [0], buf = Buffer.alloc(64);
  try {
    if (!OpenProcessToken(p, TOKEN_QUERY, t)) return Infinity; // not even that is shown to us
    // The pointer to the SID and its attributes (16 bytes), then the SID itself: 8 bytes and the level.
    return GetTokenInformation(t[0], TOKEN_INTEGRITY_LEVEL, buf, buf.length, need) ? buf.readUInt32LE(24) : 0;
  } finally {
    if (t[0]) CloseHandle(t[0]);
    CloseHandle(p);
  }
}
function outranksUs(hwnd) {
  const pid = [0];
  GetWindowThreadProcessId(hwnd, pid);
  ownLevel = ownLevel || integrity(process.pid);
  return !!pid[0] && integrity(pid[0]) > ownLevel;
}

// Hidden by the shell of Windows: on another virtual desktop (or a Store app put to sleep).
function isAway(hwnd) {
  const v = [0];
  return DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, v, 4) === 0 && v[0] === 2;
}
function isCloaked(hwnd) {
  const v = [0];
  return DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, v, 4) === 0 && v[0] !== 0;
}

// Windows of Store apps (Settings, Calculator...) belong to one common host program; the app itself owns a
// window inside. That one is not there while the window is minimized, so what was found is remembered.
const FindWindowExW = user32.func('intptr __stdcall FindWindowExW(intptr parent, intptr after, str16 cls, str16 title)');
const hostedApps = new Map(); // hwnd -> exe of the app
function appPath(hwnd) {
  const exe = processPath(hwnd);
  if (!exe || !/\\ApplicationFrameHost\.exe$/i.test(exe)) return exe;
  const core = FindWindowExW(hwnd, 0, 'Windows.UI.Core.CoreWindow', null);
  const own = core ? processPath(core) : null;
  if (own) {
    if (hostedApps.size > 50) for (const h of hostedApps.keys()) if (!IsWindow(h)) hostedApps.delete(h);
    hostedApps.set(Number(hwnd), own);
  }
  return own || hostedApps.get(Number(hwnd)) || exe;
}

// The dialog a window waits for ("Save changes?", a file dialog; also one of another process); 0: none. While it is
// open the window itself is disabled: it takes no click and no key.
const GW_ENABLEDPOPUP = 6;
const isDisabled = (hwnd) => !!(Number(GetWindowLongPtrW(hwnd, GWL_STYLE)) & WS_DISABLED);
const dialogOf = (hwnd) => (isDisabled(hwnd) && Number(GetWindow(hwnd, GW_ENABLEDPOPUP))) || 0;
// The window a program is listed by, for one of its dialogs.
function taskWindowOf(hwnd) {
  for (let h = hwnd; h; h = GetWindow(h, GW_OWNER)) if (isTaskWindow(h)) return Number(h);
  return hwnd;
}

// The same filter Alt+Tab uses, roughly: visible, unowned, titled, not a tool window, not cloaked.
// (Disabled for good: some overlay. A minimized one's dialog is hidden along with it.)
function isTaskWindow(hwnd, alsoAway = false) {
  if (!IsWindowVisible(hwnd)) return false;
  const ex = Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE));
  if (isDisabled(hwnd) && !IsIconic(hwnd) && !dialogOf(hwnd)) return false;
  if ((ex & WS_EX_TOOLWINDOW) && !(ex & WS_EX_APPWINDOW)) return false;
  if ((ex & WS_EX_NOACTIVATE) && !(ex & WS_EX_APPWINDOW)) return false;
  if (GetWindow(hwnd, GW_OWNER) && !(ex & WS_EX_APPWINDOW)) return false;
  if (isCloaked(hwnd) && !(alsoAway && isAway(hwnd))) return false;
  return GetWindowTextLengthW(hwnd) > 0;
}

// everywhere: those on other virtual desktops as well, marked `away`.
function listWindows(excludeHwnds = [], everywhere = false) {
  const exclude = new Set(excludeHwnds.map(Number));
  const out = [];
  EnumWindows((hwnd) => {
    if (exclude.has(Number(hwnd))) return true;
    if (!isTaskWindow(hwnd, everywhere)) return true;
    const title = windowTitle(hwnd);
    if (!title) return true;
    const exe = appPath(hwnd);
    if (exe && /\\(TextInputHost|ShellExperienceHost|SearchHost|StartMenuExperienceHost)\.exe$/i.test(exe)) return true;
    if (title === 'Program Manager') return true;
    // Visible frame (without the invisible resize borders), physical pixels.
    const rect = {};
    const hasRect = DwmGetWindowRect(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, rect, koffi.sizeof(RECT)) === 0;
    out.push({ hwnd: Number(hwnd), title, exe, minimized: IsIconic(hwnd), rect: hasRect ? rect : null, ...(everywhere && { away: isAway(hwnd) }) });
    return true;
  }, 0);
  return out; // already in Z-order, topmost first
}

// SetForegroundWindow is refused for background processes, but not for the one that pressed the last key: a key
// that means nothing is enough. Nothing here waits for the other program: a game that is loading, or coming back
// from being minimized, does not answer for seconds, and the whole shell stood still with it.
// The last resort is borrowing the foreground thread's input state, which does wait for both programs.
// A window with an open dialog takes no keys: the dialog comes forward, and the window with it.
function forceForeground(hwnd) {
  if (!IsWindow(hwnd)) return false;
  const dialog = dialogOf(hwnd);
  if (dialog) hwnd = dialog; else if (isDisabled(hwnd)) dialogComes(hwnd);
  // Windows refuses this for a window of a program run as administrator, which then had the focus and stayed
  // minimized; the command from its own title bar it does pass on.
  if (IsIconic(hwnd) && !ShowWindowAsync(hwnd, SW_RESTORE)) PostMessageW(hwnd, WM_SYSCOMMAND, SC_RESTORE, 0);
  if (SetForegroundWindow(hwnd)) return cameForward(hwnd);
  keybd_event(VK_MASK, 0, 0, 0);
  keybd_event(VK_MASK, 0, KEYEVENTF_KEYUP, 0);
  if (SetForegroundWindow(hwnd)) return cameForward(hwnd);
  const fg = GetForegroundWindow();
  const fgThread = fg ? GetWindowThreadProcessId(fg, [0]) : 0;
  const me = GetCurrentThreadId();
  const attach = fgThread && fgThread !== me;
  if (attach) AttachThreadInput(fgThread, me, true);
  BringWindowToTop(hwnd);
  const ok = SetForegroundWindow(hwnd);
  if (attach) AttachThreadInput(fgThread, me, false);
  return ok;
}
// The dialog of a minimized window is there again once the window is.
function dialogComes(hwnd, tries = 30) {
  setTimeout(() => {
    if (GetForegroundWindow() !== hwnd && !IsIconic(hwnd)) return; // the user went elsewhere
    if (dialogOf(hwnd)) forceForeground(hwnd); else if (tries && isDisabled(hwnd)) dialogComes(hwnd, tries - 1);
  }, 40);
}
// The switch takes a moment (a frame or so); callers look at what is in front right after. A window that does not
// answer comes when it can.
const Sleep = koffi.load('kernel32.dll').func('void __stdcall Sleep(uint32 ms)');
function cameForward(hwnd) {
  for (const t0 = Date.now(); GetForegroundWindow() !== hwnd && Date.now() - t0 < 30;) Sleep(1);
  return true;
}

// Electron hides the inner window that takes the mouse together with its window, but showInactive() does not show
// it again; without it a window that never takes the focus gets every mouse move and not one click.
function letClicksIn(hwnd) {
  const inner = FindWindowExW(hwnd, 0, 'Chrome_RenderWidgetHostHWND', null);
  if (inner) ShowWindow(inner, SW_SHOWNA);
}

// A window of ours shown and hidden without Chromium's doing. It fades a window in for 200 ms, and as long as that
// lasts one sees through it; and told not to, it draws nothing for a whole second after each show.
const SWP_SHOWWINDOW = 0x40, SWP_HIDEWINDOW = 0x80;
function showAtOnce(hwnd) {
  SetWindowPos(hwnd, -1 /* on top of everything */, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW);
  letClicksIn(hwnd);
}
// On top of the other windows that are always on top, where it stays without being asked.
function raise(hwnd) { SetWindowPos(hwnd, -1, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE); }
function hideAtOnce(hwnd) { SetWindowPos(hwnd, 0, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_HIDEWINDOW); }

// The process a window belongs to; 0 for a Store app, whose window is its host's (see appPath).
function windowPid(hwnd) {
  if (/\\ApplicationFrameHost\.exe$/i.test(processPath(hwnd) || '')) return 0;
  const pid = [0];
  GetWindowThreadProcessId(hwnd, pid);
  return pid[0];
}

// On screen or minimized, on any desktop: not closed, and not hidden in the tray.
const isShown = (hwnd) => !!IsWindowVisible(hwnd) && (!isCloaked(hwnd) || isAway(hwnd));
function closeWindow(hwnd) {
  return PostMessageW(hwnd, WM_CLOSE, 0, 0) || PostMessageW(hwnd, WM_SYSCOMMAND, SC_CLOSE, 0); // as in forceForeground
}

// Sleep, never hibernation (rundll32, the usual way, passes its own arguments along: with hibernation on, they ask for
// that). Answers once the computer is awake again; false: Windows refused.
const sleep = () => new Promise((r) => {
  const suspend = koffi.load('powrprof.dll').func('uint8 __stdcall SetSuspendState(uint8 hibernate, uint8 force, uint8 noWakeEvents)');
  suspend.async(0, 0, 0, (e, ok) => r(!e && !!ok));
});

// A computer without a battery tells pages of a full one on the mains, as a charged laptop does.
const GetSystemPowerStatus = kernel32.func('bool __stdcall GetSystemPowerStatus(_Out_ void *status)');
function hasBattery() {
  const s = Buffer.alloc(12), flag = GetSystemPowerStatus(s) ? s[1] : 255;
  return !(flag & 128); // (255, not known, has that bit as well)
}

// The plain colour of the desktop, seen where there is no picture: #rrggbb
const GetSysColor = user32.func('uint32 __stdcall GetSysColor(int index)');
function desktopColor() {
  const c = GetSysColor(1); // COLOR_DESKTOP, as 0x00BBGGRR
  return '#' + [c & 255, (c >> 8) & 255, (c >> 16) & 255].map((v) => v.toString(16).padStart(2, '0')).join('');
}

function wallpaperPath() {
  const buf = Buffer.alloc(520 * 2);
  if (!SystemParametersInfoW(0x0073 /* SPI_GETDESKWALLPAPER */, 520, buf, 0)) return null;
  const s = buf.toString('utf16le');
  return s.slice(0, s.indexOf('\0')) || null;
}

// ---- AppBar: reserve a strip at the top of the screen so maximized windows sit below the bar.
const ABM_NEW = 0, ABM_REMOVE = 1, ABM_QUERYPOS = 2, ABM_SETPOS = 3;
const ABE_TOP = 1;
const appBars = new Set(); // handles registered with Explorer: one bar per monitor

// Every AppBar message waits for Explorer to answer, and Explorer answers a position change only once
// it has moved the maximized windows of every app into the new work area — a game starting up (busy,
// not answering), a display mode change: seconds. So none of it runs on the shell's main thread: the
// messages go out on koffi's worker threads, one request at a time; requests made meanwhile for the
// same bar are merged into one, the latest, sent once the current one is done.
// done(ms, rect | null): called on the main thread once the latest request has been sent.
let appBarBusy = false;
const appBarNext = new Map(); // hwnd -> its latest request
const appBarData = (hwnd, rc, cbMsg = 0) => ({
  cbSize: koffi.sizeof(APPBARDATA), hWnd: hwnd, uCallbackMessage: cbMsg, uEdge: ABE_TOP,
  rc: rc ? { ...rc } : { left: 0, top: 0, right: 0, bottom: 0 }, lParam: 0,
});
function abmAsync(msg, data) {
  return new Promise((resolve) => {
    SHAppBarMessage.async(msg, data, (err, res) => resolve(err ? 0 : Number(res)));
  });
}
function registerAppBar(hwnd, callbackMessage, physRect, done) {
  appBarNext.set(hwnd, { callbackMessage, physRect, done });
  if (!appBarBusy) runAppBar();
}
async function runAppBar() {
  appBarBusy = true;
  try {
    while (appBarNext.size) {
      const [hwnd, { callbackMessage, physRect, done, remove }] = appBarNext.entries().next().value;
      appBarNext.delete(hwnd);
      if (remove) { if (appBars.delete(hwnd)) await abmAsync(ABM_REMOVE, appBarData(hwnd, null)); continue; }
      if (!IsWindow(hwnd)) { appBars.delete(hwnd); continue; } // its monitor was unplugged meanwhile
      const t = Date.now();
      if (!appBars.has(hwnd)) {
        // FALSE also when Explorer still has this window registered (forgetAppBar without a restart):
        // registered either way, so the position is set below in both cases.
        appBars.add(hwnd);
        await abmAsync(ABM_NEW, appBarData(hwnd, null, callbackMessage));
      }
      const height = physRect.bottom - physRect.top;
      const data = appBarData(hwnd, physRect);
      await abmAsync(ABM_QUERYPOS, data);
      data.rc.bottom = data.rc.top + height;
      const ok = await abmAsync(ABM_SETPOS, data);
      if (done && !appBarNext.has(hwnd)) { try { done(Date.now() - t, ok ? data.rc : null); } catch (e) { console.error(e); } }
    }
  } finally { appBarBusy = false; }
}

// Explorer keeps the AppBar list; when it restarts (installers and uninstallers do that) the list is
// gone and the strip is no longer reserved. Forget the registration so the next one starts anew.
function forgetAppBar(hwnd) { appBars.delete(hwnd); }
// Broadcast by Explorer to every top-level window once its taskbar is up again after a restart.
const RegisterWindowMessageW = user32.func('uint32 __stdcall RegisterWindowMessageW(str16 name)');
const TASKBAR_CREATED_MSG = RegisterWindowMessageW('TaskbarCreated');

// ---- Monitors: each has its own work area (what maximized windows fill).
const MONITORINFO = koffi.struct('MONITORINFO', { cbSize: 'uint32', rcMonitor: RECT, rcWork: RECT, dwFlags: 'uint32' });
const MonitorFromRect = user32.func('intptr __stdcall MonitorFromRect(RECT *rc, uint32 flags)');
const MonitorFromWindow = user32.func('intptr __stdcall MonitorFromWindow(intptr hwnd, uint32 flags)');
const GetMonitorInfoW = user32.func('bool __stdcall GetMonitorInfoW(intptr mon, _Inout_ MONITORINFO *info)');
const MONITOR_DEFAULTTONULL = 0, MONITOR_DEFAULTTONEAREST = 2;
// -> { mon, work } in physical pixels, or null.
function monitorInfo(handle) {
  if (!handle) return null;
  const zero = { left: 0, top: 0, right: 0, bottom: 0 };
  const info = { cbSize: koffi.sizeof(MONITORINFO), rcMonitor: { ...zero }, rcWork: { ...zero }, dwFlags: 0 };
  return GetMonitorInfoW(handle, info) ? { mon: info.rcMonitor, work: info.rcWork } : null;
}
// The monitor a window is (mostly) on.
const monitorOfWindow = (hwnd) => monitorInfo(MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST));
// Top of a monitor's work area, physical pixels: below the bar when its strip is reserved.
function workAreaTop(mon) {
  const i = monitorInfo(MonitorFromRect(mon, MONITOR_DEFAULTTONULL));
  return i ? i.work.top : null;
}

// One bar: its monitor is gone. In turn with the other messages, not waited for.
function removeAppBar(hwnd) {
  appBarNext.set(hwnd, { remove: true });
  if (!appBarBusy) runAppBar();
}
// All of them, at once: the shell quits.
function removeAppBars() {
  appBarNext.clear();
  for (const h of appBars) SHAppBarMessage(ABM_REMOVE, appBarData(h, null));
  appBars.clear();
}

// ---- Super key: a tap of the Windows key toggles the overview instead of opening Start.
// Win+<anything> combos still go through untouched.
const WH_KEYBOARD_LL = 13;
const WM_KEYDOWN = 0x100, WM_KEYUP = 0x101, WM_SYSKEYDOWN = 0x104, WM_SYSKEYUP = 0x105;
const { makeTap, stamp, whyStartOpened, VK_LWIN, VK_RWIN, VK_ESC } = require('./supertap');
const VK_MASK = 0xe8; // unassigned; injected so the shell doesn't treat Win as a lone tap
const KEYEVENTF_KEYUP = 2;
let hook = 0;
let hookCb = null;
// Shared with the hook's thread: a tap of Win is wanted, Alt+Tab is wanted, the switcher is open, when Win and
// Esc were last seen (see whyStartOpened), how late Win came (ms), how often the hook was set anew for that,
// Win was kept from Windows; the hook's own window, and the one whose focus it has while Win is held.
const hookWants = new Int32Array(new SharedArrayBuffer(40));
const hookState = () => ({ late: Atomics.load(hookWants, 5), rehooks: Atomics.load(hookWants, 6), kept: Atomics.load(hookWants, 7) === 1 });
const startOpenedBy = () => whyStartOpened(Date.now(), Atomics.load(hookWants, 3), Atomics.load(hookWants, 4));
function setHookWants({ tap, altTab }) { Atomics.store(hookWants, 0, tap ? 1 : 0); Atomics.store(hookWants, 1, altTab ? 1 : 0); }
function altTabClosed() { Atomics.store(hookWants, 2, 0); }
function installSuperHook(onSuperTap) {
  if (hook) return true;
  const isTap = makeTap(VK_MASK);
  hookCb = koffi.register((nCode, wParam, lParam) => {
    if (nCode >= 0) {
      const k = koffi.decode(lParam, KBDLLHOOKSTRUCT);
      const vk = k.vkCode;
      const down = wParam === WM_KEYDOWN || wParam === WM_SYSKEYDOWN;
      const up = wParam === WM_KEYUP || wParam === WM_SYSKEYUP;
      if (vk === VK_LWIN || vk === VK_RWIN) hookWants[3] = stamp(Date.now());
      else if (vk === VK_ESC && down) hookWants[4] = stamp(Date.now());
      if (isTap(vk, down, up, Date.now()) && hookWants[0]) {
        keybd_event(VK_MASK, 0, 0, 0);
        keybd_event(VK_MASK, 0, KEYEVENTF_KEYUP, 0);
        setImmediate(onSuperTap);
      }
    }
    return CallNextHookEx(0, nCode, wParam, lParam);
  }, koffi.pointer(LowLevelKeyboardProc));
  hook = SetWindowsHookExW(WH_KEYBOARD_LL, hookCb, GetModuleHandleW(null), 0);
  if (!hook) { koffi.unregister(hookCb); hookCb = null; }
  return !!hook;
}

function removeSuperHook() {
  if (hook) UnhookWindowsHookEx(hook);
  if (hookCb) koffi.unregister(hookCb);
  hook = 0; hookCb = null;
}

// Start gives its focus to no other window, but closes on Esc. (Only sent while it, or the search, is in front.)
function closeStart() {
  if (!isStartOrSearch(Number(GetForegroundWindow()))) return;
  keybd_event(VK_ESC, 0, 0, 0);
  keybd_event(VK_ESC, 0, KEYEVENTF_KEYUP, 0);
}
// What the taskbar does for Win+D and Win+R, asked of it directly.
const WM_COMMAND_TRAY = 0x111, TRAY_DESKTOP = 407, TRAY_RUN = 401;
const askTaskbar = (what) => PostMessageW(FindWindowExW(0, 0, 'Shell_TrayWnd', null), WM_COMMAND_TRAY, what, 0);
const showDesktop = () => askTaskbar(TRAY_DESKTOP);
const showRun = () => askTaskbar(TRAY_RUN);
const forgetEsc = () => Atomics.store(hookWants, 4, 0); // that one was not the user's

// The hook normally runs on a thread of its own (keyhook-worker.js); the one above, on the main
// thread, is only the fallback if that thread cannot start (Alt+Tab is Windows' own then).
const { Worker } = require('worker_threads');
const PostThreadMessageW = user32.func('bool __stdcall PostThreadMessageW(uint32 thread, uint32 msg, uintptr wParam, intptr lParam)');
const WM_QUIT = 0x12;
let hookWorker = null;
let hookThreadId = 0;
// The window the user is in: while Win is held over an administrator's window, the hook has the focus in its place.
function foregroundWindow() {
  const h = Number(GetForegroundWindow()), holder = Atomics.load(hookWants, 8);
  return h && (h | 0) === holder ? Atomics.load(hookWants, 9) >>> 0 : h;
}
// To be called whenever a window comes to the front, and every now and then: Windows tells of a switch it refused as
// well, and nothing of one it made while the shell was starting.
// A game run as administrator is no exception (RustMe asks for it): a tap of Win takes the focus from it anyway, be it
// for Start or for the overview.
const WM_APP_GUARD = 0x8003;
let guardedAt = '';
const PLAYED_ADMIN = process.env.GNOMISH_DEBUG ? process.env.GNOMISH_ADMIN || '' : ''; // tests: a window class
function guardWinKey() {
  const hwnd = foregroundWindow();
  const at = hookThreadId + ' ' + hwnd;
  if (!hookThreadId || !hwnd || at === guardedAt) return;
  guardedAt = at;
  const over = PLAYED_ADMIN ? className(hwnd) === PLAYED_ADMIN : outranksUs(hwnd);
  PostThreadMessageW(hookThreadId, WM_APP_GUARD, over ? 1 : 0, 0);
}
// -> Promise<'thread' | 'main' | null>: where the hook ended up.
function startSuperHook(onSuperTap, onAltTab, onCombo, onSuperDown) {
  return new Promise((resolve) => {
    let settled = false;
    const fallback = (why) => {
      if (settled) return;
      settled = true;
      stopHookWorker();
      console.warn('Super key hook thread unavailable (' + why + '): hooking on the main thread');
      resolve(installSuperHook(onSuperTap) ? 'main' : null);
    };
    try {
      hookWorker = new Worker(require('path').join(__dirname, 'keyhook-worker.js'), { workerData: { flags: hookWants.buffer, admin: PLAYED_ADMIN, noInput: !!process.env.GNOMISH_DEBUG && !!process.env.GNOMISH_NO_INPUT } });
    } catch (e) { fallback(e.message); return; }
    const worker = hookWorker;
    worker.on('message', (m) => {
      if (m === 'tap') { if (worker === hookWorker) onSuperTap(); return; }
      if (m === 'down') { if (worker === hookWorker) onSuperDown(); return; }
      if (m && m.combo) { if (worker === hookWorker) onCombo(m.combo); return; }
      if (m && m.alttab) { if (worker === hookWorker) onAltTab(m.alttab); return; }
      if (m && typeof m === 'object' && 'ready' in m) {
        // Answered after the main thread already took over (a start so busy that the answer came
        // late): this thread's hook must go, or every tap would be seen twice.
        if (worker !== hookWorker) { if (m.threadId) PostThreadMessageW(m.threadId, WM_QUIT, 0, 0); return; }
        if (!m.ready) { fallback('SetWindowsHookEx failed'); return; }
        hookThreadId = m.threadId;
        settled = true;
        resolve('thread');
      }
    });
    worker.on('error', (e) => fallback(e.message));
    hookWorker.on('exit', () => {
      hookWorker = null;
      hookThreadId = 0;
      // Gone after it worked (it never ends on its own): the main thread takes over the hook.
      if (settled) { console.warn('Super key hook thread ended: hooking on the main thread'); installSuperHook(onSuperTap); }
      else fallback('thread exited');
    });
    // Generous: at sign-in the main thread itself can be held up for seconds, and then this timer
    // and the thread's answer arrive together. The thread normally answers in a few tens of ms.
    setTimeout(() => fallback('no answer'), 8000);
  });
}
function stopHookWorker() {
  if (hookThreadId) PostThreadMessageW(hookThreadId, WM_QUIT, 0, 0);
  hookThreadId = 0;
  const w = hookWorker;
  hookWorker = null;
  if (w) { w.removeAllListeners('exit'); setTimeout(() => w.terminate().catch(() => {}), 500); }
}
function stopSuperHook() {
  stopHookWorker();
  removeSuperHook();
}

// ---- Windows taskbar. Hiding the window alone would leave its strip reserved, so auto-hide
// is switched on while hidden; main.js keeps the original state (persisted, so a crash
// can still be undone on the next start) and puts it back on exit.
const ABM_GETSTATE = 4, ABM_SETSTATE = 10;
const ABS_AUTOHIDE = 1;

function taskbarData(hwnd, lParam = 0) {
  return {
    cbSize: koffi.sizeof(APPBARDATA), hWnd: hwnd, uCallbackMessage: 0, uEdge: 0,
    rc: { left: 0, top: 0, right: 0, bottom: 0 }, lParam,
  };
}

function className(h) {
  const buf = Buffer.alloc(128);
  const n = GetClassNameW(h, buf, 64);
  return buf.toString('utf16le', 0, n * 2);
}

// The shell hosts its own "Shell_TrayWnd" (see tray.js), so FindWindow may return ours:
// look for the one that belongs to another process (Explorer).
// These run from timers every second or so; enumerating every top-level window each time adds
// up, so the taskbar handles are cached and only looked up again when one goes away.
let trayCache = 0;
function explorerTray() {
  if (trayCache && IsWindow(trayCache) && className(trayCache) === 'Shell_TrayWnd') return trayCache;
  trayCache = 0;
  EnumWindows((h) => {
    if (className(h) !== 'Shell_TrayWnd') return true;
    const pid = [0];
    GetWindowThreadProcessId(h, pid);
    if (pid[0] === process.pid) return true;
    trayCache = Number(h);
    return false;
  }, 0);
  return trayCache;
}

let trayListCache = null;
let trayListTime = 0;
function trayWindows() {
  const fresh = Date.now() - trayListTime < 10000;
  if (fresh && trayListCache && trayListCache.every((h) => IsWindow(h)) && trayListCache[0] === explorerTray()) return trayListCache;
  const out = [];
  const main = explorerTray();
  if (main) out.push(main);
  // Every secondary monitor has its own Shell_SecondaryTrayWnd.
  EnumWindows((h) => {
    if (className(h) === 'Shell_SecondaryTrayWnd') out.push(Number(h));
    return true;
  }, 0);
  trayListCache = out;
  trayListTime = Date.now();
  return out;
}

function getTaskbarState() {
  const tray = explorerTray();
  return tray ? Number(SHAppBarMessage(ABM_GETSTATE, taskbarData(tray))) : null;
}

function setTaskbarState(state) {
  const tray = explorerTray();
  if (tray) SHAppBarMessage(ABM_SETSTATE, taskbarData(tray, state));
}

// Both of these wait for Explorer to answer, which right after signing in to Windows (Explorer
// still starting) took half a second and more, on the shell's main thread: the bar could not appear
// before. So the shell never waits on them: windows are hidden with ShowWindowAsync, and the
// auto-hide state is read and set on koffi's worker threads.
const ShowWindowAsync = user32.func('bool __stdcall ShowWindowAsync(intptr hwnd, int cmd)');
// -> Promise<state | null>
function getTaskbarStateAsync() {
  const tray = explorerTray();
  if (!tray) return Promise.resolve(null);
  return new Promise((resolve) => {
    SHAppBarMessage.async(ABM_GETSTATE, taskbarData(tray), (err, res) => resolve(err ? null : Number(res)));
  });
}
// Asked again only when a taskbar had to be hidden, or every half a minute: each question is work for Explorer.
let autoHideBusy = false;
let autoHideAt = 0;
function ensureAutoHide(now) {
  const tray = explorerTray();
  if (!tray || autoHideBusy || (!now && Date.now() - autoHideAt < 30000)) return;
  autoHideBusy = true;
  autoHideAt = Date.now();
  SHAppBarMessage.async(ABM_GETSTATE, taskbarData(tray), (err, res) => {
    const state = err ? null : Number(res);
    if (state === null || (state & ABS_AUTOHIDE)) { autoHideBusy = false; return; }
    SHAppBarMessage.async(ABM_SETSTATE, taskbarData(tray, state | ABS_AUTOHIDE), () => { autoHideBusy = false; });
  });
}

// A hidden taskbar does not stay hidden: around fullscreen apps Explorer shows its taskbars again, on every
// monitor, and hiding them each time while a game runs disturbs the game. So they are also made fully
// transparent: shown or not, there is nothing to see, and clicks go through to what is under them.
// The window property says that it was this that made the window layered, so whoever puts the taskbar back
// (the guardian too, another process) knows to undo it.
const SetLayeredWindowAttributes = user32.func('bool __stdcall SetLayeredWindowAttributes(intptr hwnd, uint32 key, uint8 alpha, uint32 flags)');
const GetLayeredWindowAttributes = user32.func('bool __stdcall GetLayeredWindowAttributes(intptr hwnd, _Out_ uint32 *key, _Out_ uint8 *alpha, _Out_ uint32 *flags)');
const SetPropW = user32.func('bool __stdcall SetPropW(intptr hwnd, str16 name, intptr value)');
const GetPropW = user32.func('intptr __stdcall GetPropW(intptr hwnd, str16 name)');
const RemovePropW = user32.func('intptr __stdcall RemovePropW(intptr hwnd, str16 name)');
const LWA_ALPHA = 2;
const VEIL_PROP = 'GnomishVeil';
const veilBusy = new Set();
let veilWanted = false;
function isVeiled(h) {
  const alpha = [255], flags = [0];
  return GetLayeredWindowAttributes(h, [0], alpha, flags) && !!(flags[0] & LWA_ALPHA) && alpha[0] === 0;
}
function veil(h) {
  if (veilBusy.has(h) || isVeiled(h)) return;
  const ex = Number(GetWindowLongPtrW(h, GWL_EXSTYLE));
  if (ex & 0x80000 /* WS_EX_LAYERED */) { SetLayeredWindowAttributes(h, 0, 0, LWA_ALPHA); return; }
  veilBusy.add(h);
  SetPropW(h, VEIL_PROP, 1);
  // Changing the style waits for Explorer: on a worker thread, as above.
  SetWindowLongPtrW.async(h, GWL_EXSTYLE, ex | 0x80000, () => {
    veilBusy.delete(h);
    if (veilWanted) SetLayeredWindowAttributes(h, 0, 0, LWA_ALPHA); else unveilAsync(h); // put back meanwhile
  });
}
function unveil(h) {
  if (isVeiled(h)) SetLayeredWindowAttributes(h, 0, 255, LWA_ALPHA);
  if (Number(GetPropW(h, VEIL_PROP)) && !veilBusy.has(h)) {
    SetWindowLongPtrW(h, GWL_EXSTYLE, Number(GetWindowLongPtrW(h, GWL_EXSTYLE)) & ~0x80000);
    RemovePropW(h, VEIL_PROP);
  }
}

// The same without waiting for Explorer.
function unveilAsync(h) {
  if (isVeiled(h)) SetLayeredWindowAttributes(h, 0, 255, LWA_ALPHA);
  if (!Number(GetPropW(h, VEIL_PROP)) || veilBusy.has(h)) return;
  veilBusy.add(h);
  SetWindowLongPtrW.async(h, GWL_EXSTYLE, Number(GetWindowLongPtrW(h, GWL_EXSTYLE)) & ~0x80000, () => {
    veilBusy.delete(h);
    RemovePropW(h, VEIL_PROP);
    if (veilWanted) veil(h); // hidden again meanwhile
  });
}

// While a fullscreen app runs: only see to it that no taskbar can be seen (a new one may have come up).
function veilTaskbar() {
  veilWanted = true;
  for (const h of trayWindows()) veil(h);
}

// Hide: auto-hide on + windows hidden. Returns true if a taskbar window had to be hidden
// (used by the watchdog to notice Explorer bringing the taskbar back). Never blocks (see above).
function hideTaskbar() {
  let changed = false;
  shows++;
  veilWanted = true;
  for (const h of trayWindows()) {
    veil(h);
    if (IsWindowVisible(h)) { ShowWindowAsync(h, SW_HIDE); changed = true; }
  }
  ensureAutoHide(changed);
  return changed;
}

// Put back while the shell goes on running: Explorer took 0.4 s to answer, and everything stood still for as long.
// -> Promise<boolean>: false when it was hidden again before it was back.
let shows = 0;
async function showTaskbarAsync(originalState) {
  const turn = ++shows, tray = explorerTray();
  veilWanted = false;
  for (const h of trayWindows()) { unveilAsync(h); ShowWindowAsync(h, SW_SHOW); }
  if (tray && originalState !== null && originalState !== undefined) {
    autoHideBusy = true; // not asked for in between
    await new Promise((r) => SHAppBarMessage.async(ABM_SETSTATE, taskbarData(tray, originalState), r));
    autoHideBusy = false;
  }
  if (turn === shows) return true;
  if (veilWanted) ensureAutoHide(true);
  return false;
}
// Waits until all of it is done: for a shell that is about to end.
function showTaskbar(originalState) {
  if (originalState !== null && originalState !== undefined) setTaskbarState(originalState);
  veilWanted = false;
  for (const h of trayWindows()) { unveil(h); ShowWindow(h, SW_SHOW); }
}

// ---- "Tray" peek: is the user still working with the taskbar we brought up?
const POINT = koffi.struct('POINT', { x: 'int32', y: 'int32' });
const GetCursorPos = user32.func('bool __stdcall GetCursorPos(_Out_ POINT *p)');
const GetSystemMetrics = user32.func('int __stdcall GetSystemMetrics(int index)');
const GetAsyncKeyState = user32.func('int16 __stdcall GetAsyncKeyState(int vk)');
// The pointer in physical pixels; null where Windows does not say (the lock screen, a UAC prompt).
function cursorPos() { const p = {}; return GetCursorPos(p) ? p : null; }
function altHeld() { return GetAsyncKeyState(0x12) < 0; }
function mouseHeld() { return [1, 2, 4].some((button) => GetAsyncKeyState(button) < 0); }
const isMinimized = (hwnd) => IsIconic(hwnd);
const WINDOWPLACEMENT = koffi.struct('WINDOWPLACEMENT', { length: 'uint32', flags: 'uint32', showCmd: 'uint32', min: POINT, max: POINT, normal: RECT });
const GetWindowPlacement = user32.func('bool __stdcall GetWindowPlacement(intptr hwnd, _Inout_ WINDOWPLACEMENT *p)');
const WPF_RESTORETOMAXIMIZED = 2;
// Where a minimized window will be once it is back: its visible frame, physical pixels; null if Windows does not say.
function restoredRect(hwnd) {
  const p = { length: koffi.sizeof(WINDOWPLACEMENT) }, at = monitorOfWindow(hwnd);
  if (!at || !GetWindowPlacement(hwnd, p)) return null;
  const style = Number(GetWindowLongPtrW(hwnd, GWL_STYLE)), titled = (style & WS_CAPTION) === WS_CAPTION;
  if (p.flags & WPF_RESTORETOMAXIMIZED) return titled || (style & WS_THICKFRAME) ? at.work : at.mon;
  const tool = Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE)) & WS_EX_TOOLWINDOW; // the others are counted from the work area
  const dx = tool ? 0 : at.work.left - at.mon.left, dy = tool ? 0 : at.work.top - at.mon.top;
  const edge = titled && (style & WS_THICKFRAME) ? GetSystemMetrics(32 /* SM_CXSIZEFRAME */) + GetSystemMetrics(92 /* SM_CXPADDEDBORDER */) - 1 : 0; // what can be taken hold of, unseen
  const r = p.normal;
  return { left: r.left + dx + edge, top: r.top + dy, right: r.right + dx - edge, bottom: r.bottom + dy - edge };
}
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr hwnd, _Out_ RECT *rc)');
const GetAncestor = user32.func('intptr __stdcall GetAncestor(intptr hwnd, uint32 flags)');
const GA_ROOTOWNER = 3;
// Taskbar, its overflow ("hidden icons") flyout, XAML popups, and context menus (#32768)
// opened from tray icons.
const TASKBAR_UI = new Set(['Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'TopLevelWindowForOverflowXamlIsland',
  'NotifyIconOverflowWindow', 'Xaml_WindowedPopupClass', 'XamlExplorerHostIslandWindow', '#32768']);

function showTaskbarWindow(h) { veilWanted = false; unveil(h); ShowWindow(h, SW_SHOW); }

function isTaskbarInUse(tb) {
  const fg = Number(GetForegroundWindow());
  if (fg) {
    const root = Number(GetAncestor(fg, GA_ROOTOWNER)) || fg;
    if (TASKBAR_UI.has(className(fg)) || TASKBAR_UI.has(className(root))) return true;
  }
  const p = {}, r = {};
  if (!GetCursorPos(p) || !GetWindowRect(tb, r)) return false;
  return p.x >= r.left && p.x < r.right && p.y >= r.top && p.y < r.bottom;
}

// ---- Is a fullscreen app (game, video, lock screen) in front on the given monitor rect
// (physical pixels)? Maximized windows don't count: they stop at the work area.
const DESKTOP_CLASSES = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd']);
// Full-screen click-through overlays (NVIDIA, Discord, Medal, Game Bar, screen recorders) and the
// cloaked lock-screen window can be the foreground window too; they are not apps, so they say
// nothing either way (null): the bar stays as it is.
// The same goes for no foreground window at all and for invisible ones: switching to or from a
// game, Windows makes its own invisible "ForegroundStaging" window the foreground one for a moment.
// Counting that as "no fullscreen app" brought the bar back over the game for a split second and
// sent it away again (seen many times in the logs of a long Rust session).
const WS_EX_TRANSPARENT = 0x20, WS_EX_LAYERED = 0x80000;
const TRANSIENT_CLASSES = new Set(['ForegroundStaging', 'MultitaskingViewFrame', 'XamlExplorerHostIslandWindow']);
// -> true | false | null (no verdict)
function foregroundIsFullscreen(mon, excludeHwnds = []) {
  const fg = Number(GetForegroundWindow());
  if (!fg) return null;
  const cls = className(fg);
  if (excludeHwnds.includes(fg) || DESKTOP_CLASSES.has(cls)) return false;
  if (TRANSIENT_CLASSES.has(cls) || !IsWindowVisible(fg) || isCloaked(fg)) return null;
  const ex = Number(GetWindowLongPtrW(fg, GWL_EXSTYLE));
  if (ex & WS_EX_TRANSPARENT) return null;
  if ((ex & WS_EX_LAYERED) && (ex & (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW))) return null;
  // A maximized window with a title bar is never fullscreen, even when it covers the whole monitor —
  // which it does whenever the bar's strip is not reserved (e.g. right after Explorer restarted).
  // Counting it sent the bar away, and with the bar away the strip was never asked back: the bar
  // stayed gone until the shell was restarted.
  if (IsZoomed(fg) && (Number(GetWindowLongPtrW(fg, GWL_STYLE)) & WS_CAPTION) === WS_CAPTION) return false;
  const r = {};
  if (!GetWindowRect(fg, r)) return false;
  return r.left <= mon.left && r.top <= mon.top && r.right >= mon.right && r.bottom >= mon.bottom;
}

// Does this window cover its whole monitor (a game, a video), as opposed to an ordinary maximized one?
function coversMonitor(hwnd) {
  const r = {};
  const i = monitorOfWindow(hwnd);
  if (!i || IsIconic(hwnd) || !GetWindowRect(hwnd, r)) return false;
  if (IsZoomed(hwnd) && (Number(GetWindowLongPtrW(hwnd, GWL_STYLE)) & WS_CAPTION) === WS_CAPTION) return false;
  return r.left <= i.mon.left && r.top <= i.mon.top && r.right >= i.mon.right && r.bottom >= i.mon.bottom;
}

// A game, as far as can be told from outside: a window over the whole monitor that is no browser or video player.
const PLAYERS = /^(Chrome_WidgetWin_|MozillaWindowClass|ApplicationFrameWindow|Qt\d*QWindow|mpv|MediaPlayerClassicW|PotPlayer)/;
const looksLikeGame = (hwnd) => coversMonitor(hwnd) && isTaskWindow(hwnd) && !DESKTOP_CLASSES.has(className(hwnd)) && !PLAYERS.test(className(hwnd));

// The same question for a monitor the foreground window is not on (several monitors): a game or video
// stays fullscreen there while the user works on another one, so the window on top of that monitor
// decides. Small always-on-top windows (picture-in-picture, overlays) over it do not.
// above: only windows on top of this one count.
// -> true | false
function topWindowIsFullscreen(mon, excludeHwnds = [], above = 0) {
  let verdict = false;
  EnumWindows((h) => {
    h = Number(h);
    if (h === above) return false;
    // "Show desktop" (Win+D) minimizes nothing: it lays the desktop over the windows. A game under it is out of
    // sight; counting it sent the bar away, and each menu of the desktop brought it back and away again.
    if (isDesktop(h) && covers(h, mon)) return false;
    if (excludeHwnds.includes(h) || !isTaskWindow(h) || IsIconic(h)) return true;
    const ex = Number(GetWindowLongPtrW(h, GWL_EXSTYLE));
    if (ex & WS_EX_TRANSPARENT || DESKTOP_CLASSES.has(className(h))) return true;
    const r = {};
    if (DwmGetWindowRect(h, DWMWA_EXTENDED_FRAME_BOUNDS, r, koffi.sizeof(RECT)) !== 0 && !GetWindowRect(h, r)) return true;
    if (!overlaps(r, mon)) return true;
    const whole = r.left <= mon.left && r.top <= mon.top && r.right >= mon.right && r.bottom >= mon.bottom;
    if (!whole && (ex & WS_EX_TOPMOST)) return true;
    verdict = whole && !(IsZoomed(h) && (Number(GetWindowLongPtrW(h, GWL_STYLE)) & WS_CAPTION) === WS_CAPTION);
    return false;
  }, 0);
  return verdict;
}
const isDesktop = (h) => /^(Progman|WorkerW)$/.test(className(h)) && !!IsWindowVisible(h) && !isCloaked(h);
function covers(hwnd, mon) {
  const r = {};
  return !!GetWindowRect(hwnd, r) && r.left <= mon.left && r.top <= mon.top && r.right >= mon.right && r.bottom >= mon.bottom;
}
const WS_EX_TOPMOST = 0x8;
// More than the edge of a window reaching over from the monitor next to it.
const overlaps = (r, mon) => Math.min(r.right, mon.right) - Math.max(r.left, mon.left) > 16
  && Math.min(r.bottom, mon.bottom) - Math.max(r.top, mon.top) > 16;
// Is the foreground window on this monitor? (The desktop and taskbars count as on none.)
function foregroundIsOn(mon) {
  const fg = Number(GetForegroundWindow());
  if (!fg || DESKTOP_CLASSES.has(className(fg))) return false;
  const i = monitorOfWindow(fg);
  return !!i && i.mon.left === mon.left && i.mon.top === mon.top;
}

// Debug only: what the foreground window is, for the log.
function foregroundInfo() {
  const fg = Number(GetForegroundWindow());
  if (!fg) return 'none';
  const r = {};
  GetWindowRect(fg, r);
  const style = Number(GetWindowLongPtrW(fg, GWL_STYLE));
  return `${fg} ${className(fg)} [${r.left},${r.top},${r.right},${r.bottom}] zoomed=${IsZoomed(fg)} caption=${(style & WS_CAPTION) === WS_CAPTION} vis=${IsWindowVisible(fg)}`;
}

// ---- Keep windows out from under the top bar. The AppBar only moves *maximized* windows;
// a normal window placed at the top of the screen (an app restoring bounds saved before the bar
// existed, a window dragged up) would sit under the bar. GNOME never lets a window above the
// panel, so such a window is moved down into the work area, and shortened if it no longer fits.
const SetWindowPos = user32.func('bool __stdcall SetWindowPos(intptr hwnd, intptr after, int x, int y, int cx, int cy, uint32 flags)');
const IsZoomed = user32.func('bool __stdcall IsZoomed(intptr hwnd)');
const SWP_NOSIZE = 0x1, SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10, SWP_NOOWNERZORDER = 0x200;
// Moving another app's window waits for that app to handle the move. A game busy with a frame, or
// an app that hangs, held the shell's main thread for hundreds of milliseconds (seen in the logs
// after long game sessions): asynchronous, the request is posted to the app and the shell goes on.
const SWP_ASYNCWINDOWPOS = 0x4000;
const WS_CAPTION = 0x00c00000, WS_THICKFRAME = 0x00040000;

// mon, work: the window's monitor and its work area (monitorOfWindow). Returns true if it was moved.
function keepBelowBar(hwnd, { mon, work }) {
  if (!IsWindow(hwnd) || !isTaskWindow(hwnd) || IsIconic(hwnd) || IsZoomed(hwnd)) return false;
  if (Number(GetWindowLongPtrW(hwnd, GWL_EXSTYLE)) & WS_EX_TRANSPARENT) return false; // click-through overlay
  // Only ordinary framed windows (a caption or a resize border). Games and video players in
  // "borderless fullscreen" are bare popups; moving one while it switches modes shifts what it
  // draws away from where the clicks land, and its buttons stop responding.
  const style = Number(GetWindowLongPtrW(hwnd, GWL_STYLE));
  if ((style & WS_CAPTION) !== WS_CAPTION && !(style & WS_THICKFRAME)) return false;
  if (work.top <= mon.top) return false; // nothing reserved
  const wr = {};
  if (!GetWindowRect(hwnd, wr)) return false;
  // Fullscreen (games, video, borderless desktop widgets) covers the whole monitor: leave it.
  if (wr.left <= mon.left && wr.top <= mon.top && wr.right >= mon.right && wr.bottom >= mon.bottom) return false;
  // As big as the monitor but not yet in place: an app on its way into fullscreen.
  if (wr.right - wr.left >= mon.right - mon.left && wr.bottom - wr.top >= mon.bottom - mon.top) return false;
  const fr = {};
  if (DwmGetWindowRect(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, fr, koffi.sizeof(RECT)) !== 0) Object.assign(fr, wr);
  // Only windows whose visible frame reaches into the bar strip.
  if (fr.top >= work.top || fr.bottom <= mon.top || fr.right <= work.left || fr.left >= work.right) return false;
  const frameH = fr.bottom - fr.top;
  const newFrameH = Math.min(frameH, work.bottom - work.top);
  const winH = (wr.bottom - wr.top) - (frameH - newFrameH);
  const flags = SWP_ASYNCWINDOWPOS | SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_NOACTIVATE | (newFrameH === frameH ? SWP_NOSIZE : 0);
  return SetWindowPos(hwnd, 0, wr.left, wr.top + (work.top - fr.top), wr.right - wr.left, winH, flags);
}

// ---- Waking windows that were under the overview. Chromium-based apps (Claude, Discord, VS Code,
// Steam, Firefox…) stop drawing while another window fully covers them, which the overview does
// to every window. When the overview hides they are meant to notice and start again, but with a
// window that was chosen from it they often did not: it was active, yet showed visibility
// "hidden" and drew nothing until the first click made it look again. A frame-changed notice (no
// move, no resize, no activation, no change of order) makes an app look at its state again;
// plain SetWindowPos / ShowWindow / repaint requests did not.
const SWP_NOMOVE = 0x2, SWP_FRAMECHANGED = 0x20;
function wakeWindows(excludeHwnds) {
  const exclude = new Set(excludeHwnds.map(Number));
  let n = 0;
  EnumWindows((h) => {
    if (exclude.has(Number(h)) || !isTaskWindow(h) || IsIconic(h)) return true;
    const ex = Number(GetWindowLongPtrW(h, GWL_EXSTYLE));
    if (ex & WS_EX_TRANSPARENT) return true; // click-through overlay
    const style = Number(GetWindowLongPtrW(h, GWL_STYLE));
    if ((style & WS_CAPTION) !== WS_CAPTION && !(style & WS_THICKFRAME)) {
      // A bare popup that covers its whole monitor is a game or a fullscreen player: leave it be.
      const r = {};
      const mon = (monitorOfWindow(h) || {}).mon;
      if (mon && GetWindowRect(h, r) && r.left <= mon.left && r.top <= mon.top && r.right >= mon.right && r.bottom >= mon.bottom) return true;
    }
    if (SetWindowPos(h, 0, 0, 0, 0, 0, SWP_ASYNCWINDOWPOS | SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_FRAMECHANGED)) n++;
    return true;
  }, 0);
  return n;
}

// ---- Focus on hover: Windows' "active window tracking" activates the window under the mouse
// (without raising it), so the first click on it is never spent on activation. Changed in
// memory only (no SPIF_UPDATEINIFILE): the user's saved Windows setting is left as it was.
const SpiGetUint = user32.func('bool __stdcall SystemParametersInfoW(uint32 action, uint32 param, _Out_ uint32 *pv, uint32 winIni)');
const SpiSetValue = user32.func('bool __stdcall SystemParametersInfoW(uint32 action, uint32 param, uintptr pv, uint32 winIni)');
const SPI_GETACTIVEWINDOWTRACKING = 0x1000, SPI_SETACTIVEWINDOWTRACKING = 0x1001;
const SPI_GETACTIVEWNDTRKTIMEOUT = 0x2002, SPI_SETACTIVEWNDTRKTIMEOUT = 0x2003;
// Without SPIF_SENDCHANGE: that tells every window about the change and waits for each to answer. Nobody needs
// to know, and a game busy loading once held the shell for 3.4 s that way, on its way into fullscreen.

function getHoverFocus() {
  const on = [0], delay = [0];
  SpiGetUint(SPI_GETACTIVEWINDOWTRACKING, 0, on, 0);
  SpiGetUint(SPI_GETACTIVEWNDTRKTIMEOUT, 0, delay, 0);
  return { on: !!on[0], delay: delay[0] };
}

// Set on another thread, one change after the other: with a game coming to the front Windows keeps the caller
// waiting for up to three seconds, and the whole shell stood still with it.
const hoverFocusJob = makeLatest(({ on, delay, slow }, done) => {
  const t0 = Date.now();
  const track = () => SpiSetValue.async(SPI_SETACTIVEWINDOWTRACKING, 0, on ? 1 : 0, 0, () => {
    const ms = Date.now() - t0;
    if (slow && ms > 250) slow(ms);
    done();
  });
  if (delay === undefined) track(); else SpiSetValue.async(SPI_SETACTIVEWNDTRKTIMEOUT, 0, delay, 0, track);
});
// slow(ms): told when Windows took its time.
function setHoverFocus(on, delay, slow) { hoverFocusJob({ on, delay, slow }); }
// At once, for the way out.
function setHoverFocusNow(on, delay) {
  SpiSetValue(SPI_SETACTIVEWNDTRKTIMEOUT, 0, delay, 0);
  SpiSetValue(SPI_SETACTIVEWINDOWTRACKING, 0, on ? 1 : 0, 0);
}

// ---- Windows' dark mode: read and written in the registry, where Windows itself keeps it.
const advapi32 = koffi.load('advapi32.dll');
const RegGetValueW = advapi32.func('int32 __stdcall RegGetValueW(uintptr key, str16 sub, str16 name, uint32 flags, void *type, _Out_ uint32 *data, _Inout_ uint32 *size)');
const RegSetKeyValueW = advapi32.func('int32 __stdcall RegSetKeyValueW(uintptr key, str16 sub, str16 name, uint32 type, uint32 *data, uint32 size)');
const SendMessageTimeoutW = user32.func('intptr __stdcall SendMessageTimeoutW(intptr hwnd, uint32 msg, uintptr wParam, str16 text, uint32 flags, uint32 ms, void *result)');
const HKCU = 0x80000001, REG_DWORD = 4, RRF_RT_REG_DWORD = 0x10;
const PERSONALIZE = 'Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize';
function darkMode() {
  const light = [1];
  return RegGetValueW(HKCU, PERSONALIZE, 'AppsUseLightTheme', RRF_RT_REG_DWORD, null, light, [4]) === 0 && light[0] === 0;
}
// -> true if it was saved. The programs and the taskbar change their colours only when they are told: that waits
// for each of them to answer, so it runs on a worker thread and passes over those that hang.
function setDarkMode(dark) {
  const ok = ['AppsUseLightTheme', 'SystemUsesLightTheme'].map((name) => RegSetKeyValueW(HKCU, PERSONALIZE, name, REG_DWORD, [dark ? 0 : 1], 4) === 0);
  const HWND_BROADCAST = 0xffff, WM_SETTINGCHANGE = 0x1a, SMTO_ABORTIFHUNG = 2;
  SendMessageTimeoutW.async(HWND_BROADCAST, WM_SETTINGCHANGE, 0, 'ImmersiveColorSet', SMTO_ABORTIFHUNG, 200, null, () => {});
  return ok.every(Boolean);
}

// ---- the installed programs, as Windows itself lists them
const RegOpenKeyExW = advapi32.func('int32 __stdcall RegOpenKeyExW(uintptr key, str16 sub, uint32 options, uint32 access, _Out_ uintptr *out)');
const RegCloseKey = advapi32.func('int32 __stdcall RegCloseKey(uintptr key)');
const RegEnumKeyExW = advapi32.func('int32 __stdcall RegEnumKeyExW(uintptr key, uint32 index, void *name, _Inout_ uint32 *size, void *reserved, void *cls, void *clsSize, void *time)');
const RegGetText = advapi32.func('int32 __stdcall RegGetValueW(uintptr key, str16 sub, str16 name, uint32 flags, void *type, void *data, _Inout_ uint32 *size)');
const HKLM = 0x80000002, KEY_READ = 0x20019, RRF_RT_REG_SZ = 2;
const UNINSTALL = 'Microsoft\\Windows\\CurrentVersion\\Uninstall';
const PROGRAM_LISTS = [[HKCU, 'Software\\' + UNINSTALL], [HKLM, 'Software\\' + UNINSTALL], [HKLM, 'Software\\WOW6432Node\\' + UNINSTALL]];
// -> [{ key, path, name, command, quietCommand, location, icon }], without the parts of Windows and of other programs
function installedPrograms() {
  const out = [], buf = Buffer.alloc(8192);
  for (const [root, sub] of PROGRAM_LISTS) {
    const h = [0];
    if (RegOpenKeyExW(root, sub, 0, KEY_READ, h)) continue;
    const text = (key, name) => { const n = [buf.length]; return RegGetText(h[0], key, name, RRF_RT_REG_SZ, null, buf, n) ? '' : buf.toString('utf16le', 0, Math.max(0, n[0] - 2)); };
    const flag = (key, name) => { const v = [0]; return RegGetValueW(h[0], key, name, RRF_RT_REG_DWORD, null, v, [4]) === 0 && v[0] === 1; };
    try {
      for (let i = 0; ; i++) {
        const n = [buf.length / 2];
        if (RegEnumKeyExW(h[0], i, buf, n, null, null, null, null)) break;
        const key = buf.toString('utf16le', 0, n[0] * 2), name = text(key, 'DisplayName').trim(), command = name && text(key, 'UninstallString');
        if (!command || flag(key, 'SystemComponent') || flag(key, 'NoRemove') || text(key, 'ParentKeyName')) continue;
        out.push({ key, path: [root, sub + '\\' + key], name, command, quietCommand: text(key, 'QuietUninstallString'), location: text(key, 'InstallLocation'), icon: text(key, 'DisplayIcon') });
      }
    } finally { RegCloseKey(h[0]); }
  }
  return out;
}
function registryKeyExists([root, sub]) {
  const h = [0];
  if (RegOpenKeyExW(root, sub, 0, KEY_READ, h)) return false;
  RegCloseKey(h[0]);
  return true;
}

// ---- Icons straight from the resources of an .exe / .dll / .ico, at the biggest size they have
// (PrivateExtractIcons picks the largest image up to the requested size; 256 is the maximum).
const ICONINFO_T = koffi.struct('ICONINFO_T', { fIcon: 'int32', xHotspot: 'uint32', yHotspot: 'uint32', hbmMask: 'intptr', hbmColor: 'intptr' });
const BITMAP_T = koffi.struct('BITMAP_T', { bmType: 'int32', bmWidth: 'int32', bmHeight: 'int32', bmWidthBytes: 'int32', bmPlanes: 'uint16', bmBitsPixel: 'uint16', bmBits: 'void *' });
const PrivateExtractIconsW = user32.func('uint32 __stdcall PrivateExtractIconsW(str16 file, int index, int cx, int cy, _Out_ intptr *icons, _Out_ uint32 *ids, uint32 n, uint32 flags)');
const GetIconInfo = user32.func('bool __stdcall GetIconInfo(intptr icon, _Out_ ICONINFO_T *info)');
const DestroyIcon = user32.func('bool __stdcall DestroyIcon(intptr icon)');
const GetObjectW = koffi.load('gdi32.dll').func('int __stdcall GetObjectW(intptr obj, int size, _Out_ BITMAP_T *out)');

// Has this program an icon of its own?
function hasIcon(file) {
  const n = PrivateExtractIconsW(file, 0, 0, 0, null, null, 0, 0); // only counted
  return n > 0 && n !== 0xffffffff;
}
// Returns { data: premultiplied BGRA Buffer, width, height } or null.
function extractIconBitmap(file, index = 0, size = 256) {
  const h = [0], id = [0];
  const n = PrivateExtractIconsW(file, index, size, size, h, id, 1, 0);
  if (!n || n === 0xffffffff || !h[0]) return null;
  const hicon = h[0];
  try {
    const info = {};
    if (!GetIconInfo(hicon, info) || !info.hbmColor) return null;
    try {
      const bm = {};
      if (!GetObjectW(info.hbmColor, koffi.sizeof(BITMAP_T), bm)) return null;
      const w = bm.bmWidth, hh = Math.abs(bm.bmHeight);
      if (!w || !hh || w > 512 || hh > 512) return null;
      const header = () => {
        const b = Buffer.alloc(40 + 1024);
        b.writeUInt32LE(40, 0); b.writeInt32LE(w, 4); b.writeInt32LE(-hh, 8); // top-down
        b.writeUInt16LE(1, 12); b.writeUInt16LE(32, 14);
        return b;
      };
      const px = Buffer.alloc(w * hh * 4);
      const dc = GetDC(0);
      try {
        if (!GetDIBits(dc, info.hbmColor, 0, hh, px, header(), 0)) return null;
        let hasAlpha = false;
        for (let i = 3; i < px.length; i += 4) if (px[i]) { hasAlpha = true; break; }
        if (!hasAlpha) { // old-style icon: transparency comes from the AND mask
          const mask = Buffer.alloc(w * hh * 4);
          const ok = info.hbmMask && GetDIBits(dc, info.hbmMask, 0, hh, mask, header(), 0);
          for (let i = 0; i < px.length; i += 4) px[i + 3] = ok && mask[i] ? 0 : 255;
        }
      } finally {
        ReleaseDC(0, dc);
      }
      for (let i = 0; i < px.length; i += 4) { // Chromium wants premultiplied alpha
        const a = px[i + 3];
        if (a < 255) { px[i] = (px[i] * a + 127) / 255; px[i + 1] = (px[i + 1] * a + 127) / 255; px[i + 2] = (px[i + 2] * a + 127) / 255; }
      }
      return { data: px, width: w, height: hh };
    } finally {
      if (info.hbmColor) DeleteObject(info.hbmColor);
      if (info.hbmMask) DeleteObject(info.hbmMask);
    }
  } finally {
    DestroyIcon(hicon);
  }
}

// ---- Window snapshots for the overview. Minimized windows are not drawn by Windows, so the
// shell keeps the last frame it saw: taken with PrintWindow (one window, synchronous, cheap)
// when a window loses focus or starts minimizing. PW_RENDERFULLCONTENT also gets GPU content.
const gdi32 = koffi.load('gdi32.dll');
const GetDC = user32.func('intptr __stdcall GetDC(intptr hwnd)');
const ReleaseDC = user32.func('int __stdcall ReleaseDC(intptr hwnd, intptr dc)');
const PrintWindow = user32.func('bool __stdcall PrintWindow(intptr hwnd, intptr dc, uint32 flags)');
const IsHungAppWindow = user32.func('bool __stdcall IsHungAppWindow(intptr hwnd)');
const CreateCompatibleDC = gdi32.func('intptr __stdcall CreateCompatibleDC(intptr dc)');
const CreateCompatibleBitmap = gdi32.func('intptr __stdcall CreateCompatibleBitmap(intptr dc, int w, int h)');
const SelectObject = gdi32.func('intptr __stdcall SelectObject(intptr dc, intptr obj)');
const DeleteDC = gdi32.func('bool __stdcall DeleteDC(intptr dc)');
const DeleteObject = gdi32.func('bool __stdcall DeleteObject(intptr obj)');
const GetDIBits = gdi32.func('int __stdcall GetDIBits(intptr dc, intptr bm, uint32 start, uint32 lines, void *bits, void *bmi, uint32 usage)');
const SetStretchBltMode = gdi32.func('int __stdcall SetStretchBltMode(intptr dc, int mode)');
const SetBrushOrgEx = gdi32.func('bool __stdcall SetBrushOrgEx(intptr dc, int x, int y, void *old)');
const StretchBlt = gdi32.func('bool __stdcall StretchBlt(intptr dst, int xd, int yd, int wd, int hd, intptr src, int xs, int ys, int ws, int hs, uint32 rop)');
const CreateDIBSection = gdi32.func('intptr __stdcall CreateDIBSection(intptr dc, void *bmi, uint32 usage, _Out_ void **bits, intptr section, uint32 offset)');
const GdiFlush = gdi32.func('bool __stdcall GdiFlush()');
const RtlMoveMemory = kernel32.func('void __stdcall RtlMoveMemory(void *dst, void *src, size_t n)');
const BitBlt = gdi32.func('bool __stdcall BitBlt(intptr dst, int xd, int yd, int w, int h, intptr src, int xs, int ys, uint32 rop)');
const PW_RENDERFULLCONTENT = 2;
const HALFTONE = 4, SRCCOPY = 0x00cc0020;

function dibHeader(w, h) { // 32-bit top-down
  const hdr = Buffer.alloc(40 + 16);
  hdr.writeUInt32LE(40, 0); hdr.writeInt32LE(w, 4); hdr.writeInt32LE(-h, 8);
  hdr.writeUInt16LE(1, 12); hdr.writeUInt16LE(32, 14);
  return hdr;
}

// GDI leaves the alpha byte at 0: make the picture opaque (one pass over 32-bit words), and say
// whether it holds anything but black (a handful of sample points: apps that do not draw for
// PrintWindow give an all-black picture). redFirst: as a canvas wants it (Windows puts blue first), in the same pass.
// LIT_SHARE: an app that draws nothing may still have a light frame around it. The screen shows what there is, however dark.
const LIT_SHARE = 1 / 150, LIT_ON_SCREEN = 1 / 1300;
function finishBitmap(px, redFirst = false, needed = LIT_SHARE) {
  const u = new Uint32Array(px.buffer, px.byteOffset, px.length >> 2);
  const n = u.length;
  // Prime, so that the pixels looked at lie in all the columns. (Every 3456th of a screen 1920 wide lies in five of
  // them: a game's starting screen, black but for a sign in the middle, passed for no picture.)
  const step = n > 400000 ? 401 : 31;
  let lit = 0, seen = 0;
  for (let i = 0; i < n; i += step, seen++) if (u[i] & 0x00f0f0f0) lit++;
  if (redFirst) for (let i = 0; i < n; i++) { const v = u[i]; u[i] = 0xff000000 | (v & 0xff00) | ((v & 0xff) << 16) | ((v >>> 16) & 0xff); }
  else for (let i = 0; i < n; i++) u[i] |= 0xff000000;
  finishBitmap.lastLit = lit; // for diagnostics
  return lit > 0 && lit >= seen * needed;
}

// Returns { data: opaque BGRA Buffer, width, height } cropped to the visible frame, or null.
// maxWidth > 0: a picture wider than that is shrunk to it by GDI (HALFTONE averages the source
// pixels) before it is copied out — much less to move and convert than the full-size window.
// PrintWindow talks to the window's own thread: it can wait for as long as that app is busy,
// so this is run in the capture helper process (capture-worker.js), never in the shell's main thread.
function captureWindow(hwnd, maxWidth = 0) {
  if (!IsWindow(hwnd) || IsIconic(hwnd) || IsHungAppWindow(hwnd)) return null;
  const wr = {};
  if (!GetWindowRect(hwnd, wr)) return null;
  const W = wr.right - wr.left, H = wr.bottom - wr.top;
  if (W < 40 || H < 40 || W > 8192 || H > 8192) return null;
  const fr = {};
  const hasFrame = DwmGetWindowRect(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, fr, koffi.sizeof(RECT)) === 0;
  const ox = hasFrame ? Math.max(0, fr.left - wr.left) : 0;
  const oy = hasFrame ? Math.max(0, fr.top - wr.top) : 0;
  const cw = hasFrame ? Math.min(W - ox, fr.right - fr.left) : W;
  const ch = hasFrame ? Math.min(H - oy, fr.bottom - fr.top) : H;

  const screenDC = GetDC(0);
  const mem = CreateCompatibleDC(screenDC);
  const bmp = CreateCompatibleBitmap(screenDC, W, H);
  const old = SelectObject(mem, bmp);
  let selected = true;
  let small = 0, smallDC = 0;
  try {
    if (!PrintWindow(hwnd, mem, PW_RENDERFULLCONTENT)) return null;

    if (maxWidth > 0 && cw > maxWidth) {
      const tw = maxWidth, th = Math.max(1, Math.round(ch * maxWidth / cw));
      smallDC = CreateCompatibleDC(screenDC);
      small = CreateCompatibleBitmap(screenDC, tw, th);
      const smallOld = SelectObject(smallDC, small);
      SetStretchBltMode(smallDC, HALFTONE);
      SetBrushOrgEx(smallDC, 0, 0, null);
      const ok = StretchBlt(smallDC, 0, 0, tw, th, mem, ox, oy, cw, ch, SRCCOPY);
      SelectObject(smallDC, smallOld);
      if (!ok) return null;
      const px = Buffer.alloc(tw * th * 4);
      if (!GetDIBits(screenDC, small, 0, th, px, dibHeader(tw, th), 0)) return null;
      if (!finishBitmap(px)) return null;
      return { data: px, width: tw, height: th };
    }

    SelectObject(mem, old); // GetDIBits needs the bitmap out of the DC
    selected = false;
    const px = Buffer.alloc(W * H * 4);
    if (!GetDIBits(screenDC, bmp, 0, H, px, dibHeader(W, H), 0)) return null;
    let out = px;
    if (ox || oy || cw !== W || ch !== H) { // crop to the visible frame (row by row)
      out = Buffer.alloc(cw * ch * 4);
      for (let y = 0; y < ch; y++) {
        const s = ((y + oy) * W + ox) * 4;
        px.copy(out, y * cw * 4, s, s + cw * 4);
      }
    }
    if (!finishBitmap(out)) return null;
    return { data: out, width: cw, height: ch };
  } finally {
    if (selected) SelectObject(mem, old);
    if (small) DeleteObject(small);
    if (smallDC) DeleteDC(smallDC);
    DeleteObject(bmp);
    DeleteDC(mem);
    ReleaseDC(0, screenDC);
  }
}

// The window as it is on screen right now (its visible frame, cut out of the desktop picture),
// shrunk to maxWidth. For the window in front, just before the overview opens over it: the picture
// then matches the screen exactly, so the first frame of the opening shows no jump — and it works
// for games and video, which PrintWindow often draws black or out of date. Only right for a window
// nothing covers. Returns like captureWindow (redFirst: see finishBitmap), or null.
function captureScreenOf(hwnd, maxWidth = 0, redFirst = false) {
  if (!IsWindow(hwnd) || IsIconic(hwnd)) return null;
  const fr = {};
  if (DwmGetWindowRect(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, fr, koffi.sizeof(RECT)) !== 0 && !GetWindowRect(hwnd, fr)) return null;
  const cw = fr.right - fr.left, ch = fr.bottom - fr.top;
  if (cw < 40 || ch < 40 || cw > 8192 || ch > 8192) return null;
  const tw = maxWidth > 0 && cw > maxWidth ? maxWidth : cw;
  const th = tw === cw ? ch : Math.max(1, Math.round(ch * tw / cw));
  const screenDC = GetDC(0);
  const mem = CreateCompatibleDC(screenDC);
  // Drawn straight into memory of our own: into an ordinary bitmap it would have to be fetched from there once more.
  const bits = [null];
  const bmp = CreateDIBSection(screenDC, dibHeader(tw, th), 0, bits, 0, 0);
  if (!bmp) { DeleteDC(mem); ReleaseDC(0, screenDC); return null; }
  const old = SelectObject(mem, bmp);
  try {
    if (tw !== cw) { SetStretchBltMode(mem, HALFTONE); SetBrushOrgEx(mem, 0, 0, null); }
    const ok = tw === cw ? BitBlt(mem, 0, 0, tw, th, screenDC, fr.left, fr.top, SRCCOPY)
      : StretchBlt(mem, 0, 0, tw, th, screenDC, fr.left, fr.top, cw, ch, SRCCOPY);
    SelectObject(mem, old);
    if (!ok) return null;
    GdiFlush();
    const px = Buffer.allocUnsafeSlow(tw * th * 4);
    RtlMoveMemory(px, bits[0], px.length);
    if (!finishBitmap(px, redFirst, LIT_ON_SCREEN)) return null;
    return { data: px, width: tw, height: th };
  } finally {
    DeleteObject(bmp);
    DeleteDC(mem);
    ReleaseDC(0, screenDC);
  }
}

// Foreground changes, window drags (start/end) and minimize-starts, delivered on this (main) thread.
const WinEventProc = koffi.proto('void __stdcall WinEventProc(intptr hook, uint32 event, intptr hwnd, int32 idObject, int32 idChild, uint32 thread, uint32 time)');
const SetWinEventHook = user32.func('intptr __stdcall SetWinEventHook(uint32 min, uint32 max, intptr hmod, WinEventProc *cb, uint32 pid, uint32 tid, uint32 flags)');
const UnhookWinEvent = user32.func('bool __stdcall UnhookWinEvent(intptr hook)');
const EVENT_SYSTEM_FOREGROUND = 0x0003, EVENT_SYSTEM_MOVESIZESTART = 0x000A, EVENT_SYSTEM_MOVESIZEEND = 0x000B;
const EVENT_SYSTEM_MINIMIZESTART = 0x0016;
const EVENT_OBJECT_UNCLOAKED = 0x8018;
const EVENT_NAMES = {
  [EVENT_OBJECT_UNCLOAKED]: 'uncloak',
  [EVENT_SYSTEM_FOREGROUND]: 'foreground',
  [EVENT_SYSTEM_MOVESIZESTART]: 'movestart',
  [EVENT_SYSTEM_MOVESIZEEND]: 'moveend',
  [EVENT_SYSTEM_MINIMIZESTART]: 'minimize',
};
const WINEVENT_OUTOFCONTEXT = 0, WINEVENT_SKIPOWNPROCESS = 2;
let winEventHooks = [];
let winEventCb = null;

function watchWindows(onEvent) {
  if (winEventCb) return;
  winEventCb = koffi.register((hook, event, hwnd, idObject) => {
    if (idObject === 0 && hwnd && EVENT_NAMES[event]) {
      try { onEvent(EVENT_NAMES[event], Number(hwnd)); } catch (e) { console.error(e); }
    }
  }, koffi.pointer(WinEventProc));
  for (const [min, max] of [[EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_FOREGROUND],
    [EVENT_SYSTEM_MOVESIZESTART, EVENT_SYSTEM_MOVESIZEEND], [EVENT_SYSTEM_MINIMIZESTART, EVENT_SYSTEM_MINIMIZESTART],
    [EVENT_OBJECT_UNCLOAKED, EVENT_OBJECT_UNCLOAKED]]) {
    const h = SetWinEventHook(min, max, 0, winEventCb, 0, 0, WINEVENT_OUTOFCONTEXT | WINEVENT_SKIPOWNPROCESS);
    if (h) winEventHooks.push(h);
  }
}

// Windows' Start menu: a window of its own, always there and cloaked, that is uncloaked when it opens. The window
// in front is then the search one (as with Win+S, which leaves Start's cloaked).
const CORE_WINDOW = 'Windows.UI.Core.CoreWindow';
const isStartMenu = (hwnd) => className(hwnd) === CORE_WINDOW && /\\StartMenuExperienceHost\.exe$/i.test(processPath(hwnd) || '');
const isStartOrSearch = (hwnd) => className(hwnd) === CORE_WINDOW && /\\(StartMenuExperienceHost|SearchHost)\.exe$/i.test(processPath(hwnd) || '');
function cursorOnTaskbar() {
  const p = {}, r = {};
  return !!GetCursorPos(p) && trayWindows().some((h) => GetWindowRect(h, r) && p.x >= r.left && p.x < r.right && p.y >= r.top && p.y < r.bottom);
}

// Windows' notification banner ("toast"): a cloaked window of ShellExperienceHost that is uncloaked
// for each notification, in the bottom-right corner. It is an ordinary top-level window, so the
// shell can move it (its contents, buttons included, keep working).
const TOAST_TITLES = new Set(['Новое уведомление', 'New notification']);
function isToastWindow(hwnd) {
  if (!TOAST_TITLES.has(windowTitle(hwnd))) return false;
  const exe = processPath(hwnd);
  return !!exe && /\\ShellExperienceHost\.exe$/i.test(exe);
}
// Puts the toast's top edge at `top`, centred on `centerX` (physical pixels). Its size is Windows'
// (it grows when several are stacked), so it is re-placed whenever that changes.
// -> false once the banner is gone (closed / cloaked again).
function placeToast(hwnd, centerX, top) {
  if (!IsWindow(hwnd) || isCloaked(hwnd) || !IsWindowVisible(hwnd)) return false;
  const r = {};
  if (!GetWindowRect(hwnd, r)) return false;
  const x = Math.round(centerX - (r.right - r.left) / 2);
  if (r.left !== x || r.top !== top) SetWindowPos(hwnd, 0, x, top, 0, 0, SWP_ASYNCWINDOWPOS | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE);
  return true;
}

// The desktop's host window (Progman): it spans every monitor, and the wallpaper — Wallpaper
// Engine's renderer included, which lives inside it — is what it shows under the icons.
// -> { hwnd, left, top, width, height } in physical pixels, or null.
function desktopHost() {
  const hwnd = Number(FindWindowW('Progman', null));
  if (!hwnd) return null;
  const r = {};
  if (!GetWindowRect(hwnd, r)) return null;
  return { hwnd, left: r.left, top: r.top, width: r.right - r.left, height: r.bottom - r.top };
}

function unwatchWindows() {
  for (const h of winEventHooks) UnhookWinEvent(h);
  winEventHooks = [];
  if (winEventCb) koffi.unregister(winEventCb);
  winEventCb = null;
}

function hwndFromBuffer(buf) {
  return Number(buf.length >= 8 ? buf.readBigUInt64LE(0) : buf.readUInt32LE(0));
}

module.exports = {
  threadId: () => GetCurrentThreadId(),
  listWindows,
  forceForeground,
  letClicksIn,
  closeWindow,
  isShown,
  windowPid,
  appPath,
  wallpaperPath,
  desktopColor,
  sleep,
  hasBattery,
  registerAppBar,
  removeAppBar,
  removeAppBars,
  windowClass: (h) => className(h),
  isAway,
  forgetAppBar,
  TASKBAR_CREATED_MSG,
  workAreaTop,
  monitorOfWindow,
  topWindowIsFullscreen,
  foregroundIsOn,
  installSuperHook,
  removeSuperHook,
  startSuperHook,
  setHookWants,
  startOpenedBy,
  hookState,
  showDesktop,
  showRun,
  closeStart,
  forgetEsc,
  isStartMenu,
  isStartOrSearch,
  cursorOnTaskbar,
  altTabClosed,
  altHeld,
  mouseHeld,
  isMinimized,
  showAtOnce,
  raise,
  hideAtOnce,
  restoredRect,
  stopSuperHook,
  explorerTray,
  showTaskbarWindow,
  isTaskbarInUse,
  cursorPos,
  foregroundIsFullscreen,
  coversMonitor,
  looksLikeGame,
  foregroundInfo,
  keepBelowBar,
  getHoverFocus,
  setHoverFocus,
  setHoverFocusNow,
  darkMode,
  setDarkMode,
  isTaskWindow,
  dialogOf,
  taskWindowOf,
  captureWindow,
  captureScreenOf,
  extractIconBitmap,
  hasIcon,
  watchWindows,
  isToastWindow,
  placeToast,
  desktopHost,
  unwatchWindows,
  lastCaptureLit: () => finishBitmap.lastLit,
  finishBitmap,
  LIT_ON_SCREEN,
  wakeWindows,
  // Not waited for: Windows answers only once the user has (the question whether to run it as administrator).
  // -> Promise<boolean>
  shellExecuteAsync: (file, params = '', verb = 'open', owner = 0, dir = null) => new Promise((r) => ShellExecuteW.async(owner, verb, file, params, dir, 1, (e, x) => r(!e && Number(x) > 32))),
  // show: whether the program may show its window (the guardian has none)
  shellExecute: (file, params, show = false) => Number(ShellExecuteW(0, 'open', file, params, null, show ? 1 /* SW_SHOWNORMAL */ : SW_HIDE)) > 32,
  getTaskbarState,
  getTaskbarStateAsync,
  hideTaskbar,
  veilTaskbar,
  showTaskbar,
  showTaskbarAsync,
  lockWorkStation: () => LockWorkStation(),
  hwndFromBuffer,
  disableDwmTransitions,
  flattenWindow,
  makePopupWindow,
  isWindow: (h) => IsWindow(h),
  installedPrograms,
  registryKeyExists,
  startProgram,
  foregroundWindow,
  guardWinKey,
  outranksUs,
};
