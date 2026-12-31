// What the main thread waits for while it hangs, looked up from a thread of its own (started by healthlog.js).
//
// The log used to know of a hang only once it was over, and not what it was: with a game starting the shell
// has stood still for 20 seconds and more. The main thread counts a beat up every 250 ms; when it stops,
// Windows is asked, while it lasts, what that thread is waiting for (its wait chain: a window that does not
// answer, a COM server that does not start, another program's lock) and who keeps the processor busy.
// Whether the whole of Windows stands still or only the shell shows in how long a harmless question takes that
// needs the same lock as everything to do with windows.
// Nothing here touches the main thread, and as long as the beat goes on it costs one look a second.
// The same thread keeps an eye on what would wake the main one too often (lookout.js).
const { parentPort, workerData } = require('./guest');
const os = require('os');

const shared = new Int32Array(workerData.shared); // [beat, what the main thread is doing: see mark in healthlog.js]
const LOOK_MS = 1000, SAMPLES = 6;

const TYPES = ['?', 'critical section', 'window message', 'mutex', 'ALPC', 'COM call', 'thread', 'process', 'thread', 'COM server start', 'unknown', 'socket', 'SMB'];
const STATUS = ['?', 'no access', 'running', 'blocked', 'pid only', 'pid only (RPCSS)', 'owned', 'not owned', 'abandoned', 'unknown', 'error'];
const WAITS = { 0: 'Executive', 1: 'FreePage', 2: 'PageIn', 4: 'DelayExecution', 5: 'Suspended', 6: 'UserRequest', 7: 'WrExecutive', 8: 'WrFreePage', 9: 'WrPageIn', 13: 'WrUserRequest', 15: 'WrQueue', 16: 'WrLpcReceive', 17: 'WrLpcReply', 18: 'WrVirtualMemory', 19: 'WrPageOut', 27: 'WrResource', 28: 'WrPushLock', 29: 'WrMutex', 37: 'WrAlertByThreadId' };
const STATES = { 1: 'ready', 2: 'running', 3: 'standby', 5: 'waiting', 7: 'ready' };

let api = null; // loaded at the first hang
function load() {
  const koffi = require('koffi');
  const advapi = koffi.load('advapi32.dll');
  const ntdll = koffi.load('ntdll.dll');
  const user32 = koffi.load('user32.dll');
  api = {
    address: koffi.address,
    open: advapi.func('void * __stdcall OpenThreadWaitChainSession(uint32 flags, void *callback)'),
    chain: advapi.func('bool __stdcall GetThreadWaitChain(void *session, uintptr context, uint32 flags, uint32 tid, _Inout_ uint32 *count, void *nodes, _Out_ int32 *cycle)'),
    front: user32.func('intptr __stdcall GetForegroundWindow()'),
    owner: user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr hwnd, _Out_ uint32 *pid)'),
    find: user32.func('intptr __stdcall FindWindowExW(intptr parent, intptr after, str16 cls, str16 title)'),
    query: ntdll.func('int32 __stdcall NtQuerySystemInformation(int32 what, void *buf, uint32 size, _Out_ uint32 *need)'),
  };
  api.session = api.open(0, null);
}

const NODE = 280, NODES = 16; // WAITCHAIN_NODE_INFO, and how many Windows gives at most
function waitChain(tid, names) {
  if (!api.session) return 'no session';
  const buf = Buffer.alloc(NODE * NODES), count = [NODES];
  if (!api.chain(api.session, 0, 1 | 2 | 4, tid, count, buf, [0])) return 'not told';
  const out = [];
  for (let i = 0; i < Math.min(count[0], NODES); i++) {
    const at = i * NODE, type = buf.readUInt32LE(at), status = STATUS[buf.readUInt32LE(at + 4)] || '?';
    if (type === 8) {
      const pid = buf.readUInt32LE(at + 8);
      out.push(`${names.get(pid) || 'pid ' + pid}:${buf.readUInt32LE(at + 12)} ${status}`);
    } else out.push(`${TYPES[type] || type} (${status})`);
  }
  return out.join(' > ');
}

// Every process with its processor time, and the main thread's own state.
function processes(tid) {
  let buf = Buffer.alloc(2 << 20);
  const need = [0];
  if (api.query(5, buf, buf.length, need) !== 0) {
    buf = Buffer.alloc(need[0] + (256 << 10));
    if (api.query(5, buf, buf.length, need) !== 0) return null;
  }
  const base = BigInt(api.address(buf));
  const r = { names: new Map(), cpu: new Map(), thread: '?', faults: 0 };
  for (let o = 0; ;) {
    const pid = Number(buf.readBigUInt64LE(o + 80));
    const len = buf.readUInt16LE(o + 56), at = Number(buf.readBigUInt64LE(o + 64) - base);
    r.names.set(pid, len && at > 0 && at + len <= buf.length ? buf.toString('utf16le', at, at + len) : 'pid ' + pid);
    if (pid) r.cpu.set(pid, Number(buf.readBigUInt64LE(o + 40) + buf.readBigUInt64LE(o + 48)) / 10000); // ms
    if (pid === process.pid) {
      r.faults = buf.readUInt32LE(o + 16); // pages that had to come from the disk
      for (let i = 0, t = o + 256; i < buf.readUInt32LE(o + 4); i++, t += 80) {
        if (Number(buf.readBigUInt64LE(t + 48)) !== tid) continue;
        const state = buf.readUInt32LE(t + 68), why = buf.readUInt32LE(t + 72);
        r.thread = state === 5 ? 'waits: ' + (WAITS[why] || why) : STATES[state] || String(state);
      }
    }
    const next = buf.readUInt32LE(o);
    if (!next) return r;
    o += next;
  }
}

function inFront(names) {
  const hwnd = api.front(), pid = [0];
  if (!hwnd) return 'nothing';
  api.owner(hwnd, pid);
  return names.get(pid[0]) || 'pid ' + pid[0];
}
// Asked last: with Windows' own lock held this waits as well, until the hang is over.
function lockWait() {
  const t = Date.now();
  api.find(0, 0, 'Gnomish: no such window', null);
  const ms = Date.now() - t;
  return ms > 30 ? `all of Windows waits (${ms}ms)` : 'the rest of Windows goes on';
}

let beat = -1, hang = null, before = null;
function look() {
  const now = Atomics.load(shared, 0);
  if (now !== beat) {
    beat = now;
    if (hang) parentPort.postMessage(hang);
    hang = before = null;
    return;
  }
  if (!hang) hang = { mark: Atomics.load(shared, 1), samples: [] };
  if (hang.samples.length >= SAMPLES) return;
  try {
    if (!api) load();
    const t = Date.now(), p = processes(workerData.tid);
    if (!p) return;
    let line = `${p.thread}; ${waitChain(workerData.tid, p.names)}; ${Math.round(os.freemem() / 1048576)}MB free`;
    if (before) {
      const busy = [...p.cpu].map(([pid, ms]) => [p.names.get(pid), (ms - (before.cpu.get(pid) || ms)) / (t - before.t) / os.cpus().length])
        .sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, x]) => `${n} ${Math.round(x * 100)}%`);
      line += `; from disk ${p.faults - before.faults}; busy: ${busy.join(', ')}`;
    }
    before = { t, cpu: p.cpu, faults: p.faults };
    line += `; in front: ${inFront(p.names)}; ${lockWait()}`;
    hang.samples.push(line);
  } catch (e) { hang.samples.push('failed: ' + e.message); }
}
setTimeout(() => setInterval(look, LOOK_MS), 6000); // not while everything is still coming up

parentPort.on('message', require('./lookout').start((m) => parentPort.postMessage(m), (error) => parentPort.postMessage({ error })));
