// The programs running now, asked from Windows directly: a millisecond, where tasklist or PowerShell take
// from a tenth to half a second of processor time.
const koffi = require('koffi');

const kernel32 = koffi.load('kernel32.dll');
const ntdll = koffi.load('ntdll.dll');
const CreateToolhelp32Snapshot = kernel32.func('intptr __stdcall CreateToolhelp32Snapshot(uint32 flags, uint32 pid)');
const Process32FirstW = kernel32.func('bool __stdcall Process32FirstW(intptr snapshot, _Inout_ uint8 *entry)');
const Process32NextW = kernel32.func('bool __stdcall Process32NextW(intptr snapshot, _Inout_ uint8 *entry)');
const OpenProcess = kernel32.func('intptr __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)');
const TerminateProcess = kernel32.func('bool __stdcall TerminateProcess(intptr h, uint32 code)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr h)');
const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr h, uint32 flags, void *buf, _Inout_ uint32 *size)');
const NtQueryInformationProcess = ntdll.func('int32 __stdcall NtQueryInformationProcess(intptr h, int32 what, _Out_ uint8 *buf, uint32 size, _Out_ uint32 *needed)');

const ENTRY_SIZE = 568, OFF_PID = 8, OFF_PARENT = 32, OFF_NAME = 44; // PROCESSENTRY32W, x64

// -> [{ pid, parent, name }] of the processes whose file name is one of `names` (lower case). Throws if Windows refuses.
function byName(names) {
  const snapshot = CreateToolhelp32Snapshot(2 /* TH32CS_SNAPPROCESS */, 0);
  if (Number(snapshot) === -1) throw new Error('no list of processes');
  try {
    const out = [];
    const entry = Buffer.alloc(ENTRY_SIZE);
    entry.writeUInt32LE(ENTRY_SIZE, 0);
    for (let more = Process32FirstW(snapshot, entry); more; more = Process32NextW(snapshot, entry)) {
      const text = entry.toString('utf16le', OFF_NAME);
      const name = text.slice(0, text.indexOf('\0'));
      if (names.includes(name.toLowerCase())) out.push({ pid: entry.readUInt32LE(OFF_PID), parent: entry.readUInt32LE(OFF_PARENT), name });
    }
    return out;
  } finally { CloseHandle(snapshot); }
}

// -> { exe, commandLine }, or null: gone meanwhile, or another user's.
function details(pid) {
  const h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
  if (!Number(h)) return null;
  try {
    const path = Buffer.alloc(65536), n = [32767];
    if (!QueryFullProcessImageNameW(h, 0, path, n)) return null;
    // ProcessCommandLineInformation: a UNICODE_STRING (length in bytes at 0), its text right behind it at 16.
    const buf = Buffer.alloc(16 + 65536);
    if (NtQueryInformationProcess(h, 60, buf, buf.length, [0]) < 0) return null;
    return { exe: path.toString('utf16le', 0, n[0] * 2), commandLine: buf.toString('utf16le', 16, 16 + buf.readUInt16LE(0)) };
  } finally { CloseHandle(h); }
}

// ---- ending a program
// Its windows may belong to a helper; what has to end is the program that would start the helper again.
const MAIN = { 'steamwebhelper.exe': 'steam.exe' };
// Not programs of their own: the desktop itself, and the frame around the windows of Store apps.
const NEVER = new Set(['explorer.exe', 'applicationframehost.exe', 'dwm.exe', 'csrss.exe', 'winlogon.exe', 'svchost.exe']);
const fileName = (exe) => String(exe).slice(String(exe).lastIndexOf('\\') + 1).toLowerCase();
const canEnd = (exe) => !!exe && !NEVER.has(fileName(exe)) && String(exe).toLowerCase() !== process.execPath.toLowerCase();

// From the processes with these names, the ones to end for the window's process `pid`: itself (or the program it
// helps) first, then what it started of the same program. Other programs it started (a game from its launcher, an
// editor from a terminal) are left alone: only the program's own names are in `list`.
function family(pid, list) {
  const byPid = new Map(list.map((p) => [p.pid, p]));
  let root = byPid.get(pid);
  if (!root) return [];
  const main = MAIN[root.name.toLowerCase()];
  for (let p = root, seen = new Set(); main && p && !seen.has(p.pid); p = byPid.get(p.parent)) {
    seen.add(p.pid);
    if (p.name.toLowerCase() === main) root = p;
  }
  const out = [root.pid];
  for (let i = 0; i < out.length; i++) for (const p of list) if (p.parent === out[i] && !out.includes(p.pid)) out.push(p.pid);
  return out;
}
function kill(pid) {
  const h = OpenProcess(0x0001 /* PROCESS_TERMINATE */, false, pid);
  if (!Number(h)) return false;
  try { return TerminateProcess(h, 1); } finally { CloseHandle(h); }
}
// Ends the program a window belongs to, at once and unasked, as Task Manager does. pid: of the window's process,
// 0 for a Store app (its window is not its own: found by the file). -> false when Windows did not allow it.
function end(exe, pid) {
  if (!canEnd(exe)) return false;
  const name = fileName(exe);
  const list = byName([name, MAIN[name]].filter(Boolean));
  const roots = pid ? [pid] : list.filter((p) => (details(p.pid) || {}).exe?.toLowerCase() === exe.toLowerCase()).map((p) => p.pid);
  let ok = roots.length > 0;
  for (const r of roots) {
    const [first, ...rest] = family(r, list);
    if (first === undefined) continue; // ended a moment ago
    if (!kill(first)) ok = false;
    else rest.forEach(kill); // most are gone with it already
  }
  return ok;
}

module.exports = { byName, details, canEnd, family, end };
