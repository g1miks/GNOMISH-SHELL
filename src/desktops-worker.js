// Workspaces are Windows' own virtual desktops, so a window is never lost, whatever happens to the shell.
// Windows has no public way to switch them or to move windows of other programs: Explorer's own (COM)
// interfaces are used. They change now and then, so each is asked for by its id, and where none answers there
// are simply no workspaces. All of it runs in a process of its own (see desktops.js): Explorer can take its
// time, and a surprise in these interfaces must not reach the shell.
//   in:  { id, cmd: 'state' | 'go' | 'move' | 'retire', desk, hwnd, animate, tidy }
//   out: { id, state: { ids, current, others } | null, ok }
//        others: windows on the other desktops, topmost first: { hwnd, title, exe, minimized, rect, desk }
const koffi = require('koffi');
const win32 = require('./win32');
const { tidy } = require('./workspaces');

try { koffi.load('user32.dll').func('intptr __stdcall SetThreadDpiAwarenessContext(intptr ctx)')(-4); } catch { /* older Windows */ }

const ole32 = koffi.load('ole32.dll');
const CoInitializeEx = ole32.func('int32 __stdcall CoInitializeEx(void *reserved, uint32 flags)');
const CoCreateInstance = ole32.func('int32 __stdcall CoCreateInstance(void *clsid, void *outer, uint32 context, void *iid, _Out_ void **out)');

const GUID = (s) => { const b = Buffer.from(s.replace(/-/g, ''), 'hex'); b.subarray(0, 4).reverse(); b.subarray(4, 6).reverse(); b.subarray(6, 8).reverse(); return b; };
const CLSID_SHELL = GUID('C2F03A33-21F5-47FA-B4BB-156362A2F239'), IID_SERVICES = GUID('6D5140C1-7436-11CE-8034-00AA006009FA');
const CLSID_MANAGER = GUID('AA509086-5CA9-4C25-8F95-589D3C07B48A'), IID_MANAGER = GUID('A5CD92FF-29BE-454C-8D04-D82879FB3F1B');
const SID_INTERNAL = GUID('C5E0CDCA-7B6E-41B2-9FC4-D93975CC467B');
const IID_VIEWS = GUID('1841C6D7-4F9D-42C0-AF41-8747538F10E5');
const IID_DESKTOP = GUID('3F07F4BE-B107-441A-AF0F-39D82529072C');
// Places of the methods in the interface, by its id. Windows 11 24H2 and later; 23H2.
const COMMON = { count: 3, moveView: 4, current: 6, list: 7, go: 9 };
const INTERNAL = [
  [GUID('53F5CA0B-158F-4124-900C-057158060B27'), { ...COMMON, create: 11, remove: 13, goAnimated: 22 }],
  [GUID('4970BA3D-FD4E-4647-BEA3-D89076EF4B9C'), { ...COMMON, create: 10, remove: 12 }],
];

const P = {
  release: koffi.proto('uint32 __stdcall DW_Release(void *self)'),
  service: koffi.proto('int32 __stdcall DW_Service(void *self, void *service, void *iid, _Out_ void **out)'),
  out: koffi.proto('int32 __stdcall DW_Out(void *self, _Out_ void **out)'),
  count: koffi.proto('int32 __stdcall DW_Count(void *self, _Out_ uint32 *n)'),
  at: koffi.proto('int32 __stdcall DW_At(void *self, uint32 i, void *iid, _Out_ void **out)'),
  one: koffi.proto('int32 __stdcall DW_One(void *self, void *a)'),
  two: koffi.proto('int32 __stdcall DW_Two(void *self, void *a, void *b)'),
  ofWindow: koffi.proto('int32 __stdcall DW_OfWindow(void *self, intptr hwnd, _Out_ void **out)'),
  windowDesk: koffi.proto('int32 __stdcall DW_WindowDesk(void *self, intptr hwnd, void *guid)'),
};
function call(p, slot, proto, ...args) {
  const r = koffi.call(koffi.decode(koffi.decode(p, 'void *'), slot * 8, 'void *'), proto, p, ...args);
  if (r < 0) throw new Error('desktops: ' + slot + ' ' + (r >>> 0).toString(16));
  return r;
}
const give = (p, slot, proto, ...args) => { const o = [null]; call(p, slot, proto, ...args, o); return o[0]; };
const free = (p) => { if (p) koffi.call(koffi.decode(koffi.decode(p, 'void *'), 16, 'void *'), P.release, p); };
function create(clsid, context, iid) {
  const o = [null];
  const r = CoCreateInstance(clsid, null, context, iid, o);
  if (r < 0) throw new Error('desktops: no service ' + (r >>> 0).toString(16));
  return o[0];
}

// What Windows says of a window shown on all desktops (pinned in Task View): it, or its whole app.
const EVERYWHERE = new Set(['C2DDEA68-66F2-4CF9-8264-1BFD00FBBBAC', 'BB64D5B7-4DE3-4AB2-A87C-DB7601AEA7DC'].map((s) => GUID(s).toString('hex')));

let com = null; // { manager, views, desks, slots }: made anew when Explorer has restarted
function connect() {
  if (com) return com;
  const shell = create(CLSID_SHELL, 4, IID_SERVICES);
  try {
    for (const [iid, slots] of INTERNAL) {
      let desks;
      try { desks = give(shell, 3, P.service, SID_INTERNAL, iid); } catch { continue; }
      com = { slots, desks, views: give(shell, 3, P.service, IID_VIEWS, IID_VIEWS), manager: create(CLSID_MANAGER, 23, IID_MANAGER) };
      return com;
    }
  } finally { free(shell); }
  return null; // a Windows these are not known of
}

const idOf = (desk) => { const b = Buffer.alloc(16); call(desk, 4, P.one, b); return b.toString('hex'); };
// fn(desktops: Map(id -> pointer), id of the current one)
function withDesks(fn) {
  const { desks, slots } = com;
  const held = [];
  try {
    const array = give(desks, slots.list, P.out);
    held.push(array);
    const n = [0];
    call(array, 3, P.count, n);
    const map = new Map();
    for (let i = 0; i < n[0]; i++) { const d = give(array, 4, P.at, i, IID_DESKTOP); held.push(d); map.set(idOf(d), d); }
    const now = give(desks, slots.current, P.out);
    held.push(now);
    return fn(map, idOf(now));
  } finally { held.forEach(free); }
}
function deskOfWindow(hwnd) {
  const b = Buffer.alloc(16);
  try { call(com.manager, 4, P.windowDesk, hwnd, b); } catch { return null; }
  return b.toString('hex');
}

function look() {
  return withDesks((map, current) => {
    const others = [];
    let here = false;
    for (const w of win32.listWindows([], true)) {
      // (One that is on every desktop does not make any of them a used one.)
      if (!w.away) { here = here || !EVERYWHERE.has(deskOfWindow(w.hwnd)); continue; }
      const desk = deskOfWindow(w.hwnd);
      if (desk && desk !== current && map.has(desk)) others.push({ hwnd: w.hwnd, title: w.title, exe: w.exe, minimized: w.minimized, rect: w.rect, desk });
    }
    return { ids: [...map.keys()], current, others, here };
  });
}
function state(clean) {
  const s = look();
  if (!clean) return s;
  const used = new Set(s.others.map((w) => w.desk));
  if (s.here) used.add(s.current);
  const plan = tidy(s.ids, s.current, used);
  if (!plan.remove.length && !plan.add) return s;
  withDesks((map, current) => {
    for (const id of plan.remove) if (map.has(id) && id !== current) call(com.desks, com.slots.remove, P.two, map.get(id), map.get(current));
    if (plan.add) free(give(com.desks, com.slots.create, P.out));
  });
  return look();
}

function run({ cmd, desk, hwnd, animate, tidy: clean }) {
  if (!connect()) return { state: null };
  let ok = true;
  if (cmd === 'go' || cmd === 'move') {
    ok = withDesks((map, current) => {
      const to = map.get(desk);
      if (!to) return false;
      if (cmd === 'go') {
        if (desk !== current) call(com.desks, (animate && com.slots.goAnimated) || com.slots.go, P.one, to);
        return true;
      }
      const view = give(com.views, 6, P.ofWindow, hwnd);
      try { call(com.desks, com.slots.moveView, P.two, view, to); } finally { free(view); }
      return true;
    });
  }
  if (cmd === 'retire') { // workspaces switched off: the spare ones go
    const s = look();
    const used = new Set(s.others.map((w) => w.desk));
    withDesks((map, current) => { for (const [id, d] of map) if (id !== current && !used.has(id)) call(com.desks, com.slots.remove, P.two, d, map.get(current)); });
    return { state: null, ok };
  }
  return { state: state(clean), ok };
}

CoInitializeEx(null, 2);
process.parentPort.on('message', (e) => {
  const { id } = e.data;
  for (let attempt = 0; ; attempt++) {
    try { process.parentPort.postMessage({ id, ...run(e.data) }); return; } catch (err) {
      com = null; // Explorer has restarted (its objects are gone), or the window has
      if (attempt) { process.parentPort.postMessage({ id, failed: err.message }); return; }
    }
  }
});
