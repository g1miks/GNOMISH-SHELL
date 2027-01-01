// "Search Windows" in the overview: the settings and the files, found while one types and shown there. search-worker.js
// does the looking; its thread is only there while it is needed (from the click on the magnifier until a little after the
// overview has closed), so this costs nothing otherwise.
const path = require('path');
const { Worker } = require('worker_threads');

const REST_MS = 5000;
const ANSWER_MS = 15000;
// To open one of these is to run it: Enter on a file found by its name must not. They are shown in their folder.
const SCRIPT = /\.(jse?|vb[es]?|ws[cfh]?|hta|bat|cmd|ps1|psm1|reg|scr|com|pif|cpl|msc|jar|py|pyw)$/i;
const system32 = (file) => path.join(process.env.WINDIR || 'C:\\Windows', 'System32', file);

// tools: { keep: where the names of the settings are kept, icon(file), openPath, showFile, openAddress, run(file, params), log }
function makeSystemSearch(tools, makeWorker = (data) => new Worker(path.join(__dirname, 'search-worker.js'), { workerData: data })) {
  let worker = null, resting = null, seq = 0, ready = () => {};
  const asked = new Map(); // id -> { resolve, timer }
  let found = new Map();   // key -> what the last answer had under it; the page only ever names keys
  const settle = (id, answer) => {
    const p = asked.get(id);
    if (!p) return;
    asked.delete(id);
    clearTimeout(p.timer);
    p.resolve(answer);
  };
  function start() {
    clearTimeout(resting);
    resting = null;
    if (worker) return;
    const w = worker = makeWorker({ keep: tools.keep });
    w.on('message', (m) => {
      if (m === 'ready') { if (worker === w) ready(); }
      else if (m.error || m.note) tools.log('search:', m.error || m.note);
      else settle(m.id, m.answer);
    });
    w.on('error', (e) => tools.log('search failed:', (e && e.stack) || String(e)));
    w.on('exit', () => {
      if (worker !== w) return;
      worker = null; // started again with the next question
      for (const id of [...asked.keys()]) settle(id, null);
    });
    w.unref();
  }
  function ask(what) {
    start();
    return new Promise((resolve) => {
      const id = ++seq;
      asked.set(id, { resolve, timer: setTimeout(() => settle(id, null), ANSWER_MS) });
      worker.postMessage({ id, ...what });
    });
  }
  function stop() {
    clearTimeout(resting);
    resting = null;
    const w = worker;
    worker = null;
    if (w) w.postMessage('stop');
    for (const id of [...asked.keys()]) settle(id, null);
  }
  // Files of one kind look the same; programs each have a picture of their own.
  const icons = new Map();
  function iconOf(file) {
    const ext = path.extname(file).toLowerCase(), key = /^\.(exe|ico|cur|ani|scr|msi)$/.test(ext) ? file : ext;
    if (!icons.has(key)) {
      if (icons.size > 200) icons.clear();
      icons.set(key, Promise.resolve(tools.icon(file)).catch(() => null));
    }
    return icons.get(key);
  }
  // -> { settings: [{ key, name, kind, page, glyph }], files: [{ key, name, where, folder, icon }], reading }
  async function find(text) {
    const a = await ask({ text: String(text).slice(0, 200) });
    if (!a) return { settings: [], files: [], reading: false };
    const map = new Map();
    const settings = a.settings.map((x) => {
      const key = 's:' + [x.kind, x.to, x.at].join('|');
      map.set(key, x);
      return { key, name: x.name, kind: x.kind, page: x.page, glyph: x.glyph };
    });
    const files = await Promise.all(a.files.map(async (x) => {
      const key = 'f:' + x.file;
      map.set(key, x);
      return { key, name: x.name, where: x.where, folder: x.folder, icon: x.folder ? null : await iconOf(x.file) };
    }));
    found = map;
    return { settings, files, reading: a.reading };
  }
  // -> opened or not
  async function open(x) {
    if (x.file && SCRIPT.test(x.file)) return tools.showFile(x.file);
    if (x.file) return !(await tools.openPath(x.file));
    switch (x.kind) {
      case 'page': return (await ask({ page: 'page=' + x.to + (x.at ? '&target=' + x.at : '') })) || tools.openAddress('ms-settings:');
      case 'panel': return tools.run(system32('control.exe'), '/name ' + x.to + (x.at ? ' /page ' + x.at : ''));
      case 'run': { const real = (s) => s.replace(/%windir%/gi, process.env.WINDIR || 'C:\\Windows'); return tools.run(real(x.to), real(x.at)); }
      case 'security': return tools.openAddress('windowsdefender://' + x.to.toLowerCase());
      case 'address': return /^shell:/i.test(x.to) ? tools.run('explorer.exe', x.to) : tools.openAddress(x.to);
      default: return false;
    }
  }
  return {
    start, find, stop, open,
    what: (key) => found.get(key),
    onReady: (fn) => { ready = fn; },
    rest() { if (worker && !resting) resting = setTimeout(stop, REST_MS); }, // the overview has closed
    running: () => !!worker,
  };
}

module.exports = { makeSystemSearch };
