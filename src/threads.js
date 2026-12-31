// Threads that several helpers live on. One of its own, with a JavaScript engine of its own, costs 13-17 MB whatever it
// does, and most of the helpers do something for a few milliseconds every now and then. Who shares with whom:
//   'watch':   stall-worker.js (with lookout.js); nobody else: a call that hangs would take their eyes just when it matters
//   'sound':   audio-worker.js, media-worker.js and notifications-worker.js, all quick to be done
//   'battery': battery-worker.js: a mouse can take half a second to answer, and the sound would wait for it
// The keyboard hook has a thread to itself as well: every key pressed waits for it.
const path = require('path');
const { EventEmitter } = require('events');
const { Worker, MessageChannel } = require('worker_threads');

const threads = new Map(); // name -> { worker, guests }
let seq = 0;
function threadOf(name) {
  if (threads.has(name)) return threads.get(name);
  const worker = new Worker(path.join(__dirname, 'guest.js'));
  const t = { worker, guests: new Map() };
  threads.set(name, t);
  const over = () => { if (threads.get(name) === t) threads.delete(name); };
  worker.on('error', (e) => { over(); for (const g of [...t.guests.values()]) g.emit('error', e); });
  worker.on('exit', () => { // one that fails takes the others along; each is started again by whoever started it
    over();
    for (const g of [...t.guests.values()]) g.leave();
  });
  // (Told by the thread, not by the port: that is closed as well when the thread is dying, before the thread is known
  // to be, and a helper started again at once was sent there.)
  worker.on('message', (m) => { const g = t.guests.get(m.left); if (g) g.leave(); });
  worker.unref();
  return t;
}
// Like new Worker(file, { workerData }), with the same messages and events, on the thread `name`.
// (A helper ends by closing its parentPort; process.exit() would end them all.)
function join(name, file, workerData) {
  const t = threadOf(name);
  const { port1, port2 } = new MessageChannel();
  const g = new EventEmitter();
  const id = ++seq;
  g.postMessage = (m) => port1.postMessage(m);
  g.leave = () => {
    if (!t.guests.delete(id)) return;
    port1.close();
    g.emit('exit');
  };
  t.guests.set(id, g);
  port1.on('message', (m) => g.emit('message', m));
  port1.unref();
  t.worker.postMessage({ id, file: path.resolve(__dirname, file), port: port2, workerData }, [port2]);
  return g;
}

module.exports = { join };
