// Windows' notifications (the list of its notification centre: UserNotificationListener), read and removed, not on the
// main thread (see winrt.js, threads.js).
//   in:  { id, cmd: 'list' | 'dismiss' | 'clear', which } | 'stop'
//   out: { id, state: { access, items: [{ id, app, aumid, time, title, body }] } }, newest first | { error }
const { parentPort } = require('./guest');
const { com } = require('./volume');
const { P, ask, tell, text, using, holding, withString, each, done, finish, factory } = require('./winrt');
const { guid, release } = com;

const LISTENER = 'Windows.UI.Notifications.Management.UserNotificationListener';
const IID_ListenerStatics = guid('ff6123cf-4386-4aa3-b73d-b804e5b63b23');
const ALLOWED = 1;
const ACCESS = ['Unspecified', 'Allowed', 'Denied'];
const TOAST = 1; // NotificationKinds
const EPOCH_MS = 11644473600000; // 1601 -> 1970

let listener = null;
let access = 0;
async function getListener() {
  if (listener && access === ALLOWED) return listener;
  if (!listener) listener = holding(factory(LISTENER, IID_ListenerStatics), (f) => ask(f, 6, P.object));
  access = ask(listener, 7, P.uint);
  // Asked only once per user; Windows remembers the answer (Settings > Privacy > Notifications).
  if (access !== ALLOWED) try { access = await finish(listener, 6, P.uint); } catch { /* no answer */ }
  return listener;
}

const orNone = (fn) => { try { return fn() || ''; } catch { return ''; } }; // e.g. of a program that is gone
function textsOf(notification) {
  const out = [];
  using(notification, 8, (visual) => {
    let b = withString('ToastGeneric', (name) => ask(visual, 9, P.named, name));
    if (!b) using(visual, 8, (all) => { if (ask(all, 7, P.uint)) b = ask(all, 6, P.at, 0); });
    holding(b, (binding) => using(binding, 11, (list) => each(list, (t) => holding(t, () => { const s = text(t, 6); if (s) out.push(s); }))));
  });
  return out;
}
// Every question about a notification goes to another program, some ten of them for each. What it says does not change,
// so it is read once; the list is asked for every other second while the calendar is open.
let known = new Map(); // id and time -> what was read
function read(n) {
  const id = String(ask(n, 8, P.uint)), time = Math.round(Number(ask(n, 9, P.long)) / 1e4 - EPOCH_MS);
  const key = id + '@' + time;
  if (known.has(key)) return { key, item: known.get(key) };
  let texts = [];
  try { texts = using(n, 6, textsOf) || []; } catch { /* shown without them */ }
  const item = {
    id,
    app: orNone(() => using(n, 7, (info) => using(info, 8, (d) => text(d, 6)))),
    aumid: orNone(() => using(n, 7, (info) => text(info, 7))),
    time,
    title: texts[0] || '',
    body: texts.slice(1).join('\n'),
  };
  return { key, item };
}
async function all() {
  const l = await getListener();
  if (access !== ALLOWED) return [];
  const items = [], now = new Map();
  holding(await done(ask(l, 10, P.at, TOAST), P.object), (list) => each(list, (n) => holding(n, () => {
    const { key, item } = read(n);
    items.push(item);
    if (item.title) now.set(key, item); // (without one the reading may have failed)
  })));
  known = now;
  return items.sort((a, b) => b.time - a.time);
}
async function run({ cmd, which }) {
  if (cmd === 'dismiss') {
    await getListener();
    if (access === ALLOWED) try { tell(listener, 13, which); } catch { /* already gone: the list tells */ }
  }
  // ClearNotifications() fails for a program without a package ("Element not found"), so each one is
  // removed by itself, as the cross does; one that refuses does not stop the rest.
  if (cmd === 'clear') for (const n of await all()) try { tell(listener, 13, Number(n.id)); } catch { /* stays in the list */ }
  return { items: await all(), access: ACCESS[access] || 'Unspecified' };
}

let line = Promise.resolve(); // one thing at a time
let lastError = '';
parentPort.on('message', (m) => {
  if (m === 'stop') { if (listener) release(listener); listener = null; parentPort.close(); return; }
  line = line.then(async () => {
    let state = null;
    try { state = await run(m); lastError = ''; } catch (e) {
      if (listener) release(listener); // Windows' service may have been restarted
      listener = null;
      const err = String((e && e.stack) || e);
      if (err !== lastError) { lastError = err; parentPort.postMessage({ error: err }); }
    }
    parentPort.postMessage({ id: m.id, state });
  });
});
