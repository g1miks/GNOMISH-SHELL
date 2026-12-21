// Updates of an installed Gnomish Shell, from the project's releases on GitHub.
//
// A release holds the setup zip and update.json, a small note about it (version, size, SHA-256, what is
// new) signed with the author's key, which is on nobody's server (scripts/sign-update.js). Only what
// that note says is ever unpacked, so neither a broken download nor someone else's file in the releases
// gets as far as this computer's program folder.
//
// The new version is unpacked whole beside the installed one. Nothing changes until the shell starts
// the next time: it then hands over to update-helper.ps1 and ends, and the helper swaps the two folders
// and starts the new version. When that one does not come up, the helper puts the old one back.
//
//   <Programs>\Gnomish Shell            the installed version
//   <Programs>\Gnomish Shell Update     state.json, the download, and
//     app        the new version, ready
//     previous   the old version, until the new one has come up
//     came-up    written by the new version once its bar is on screen
//     gave-up    written by the helper: the version it had to take back
//     helper.log what the helper did
//
// Used by the shell (looks once a day, by itself) and by Gnomish Center (on a click).
const fs = require('fs');
const fsp = fs.promises;
const os = require('os');
const net = require('net');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');

const RELEASES = 'https://github.com/g1miks/GNOMISH-SHELL/releases';
const PUBLIC_KEY = 'MCowBQYDK2VwAyEAGwU8dU6XPp7tjEsoZUUVgUVrj2qBhR73djJ5yPqMud8='; // Ed25519
const EXE = 'Gnomish Shell.exe';
const DAY = 24 * 3600000;
const MAX_TRIES = 3; // at swapping the folders, for one version

// ---------------------------------------------------------------- the signed note
const isVersion = (v) => /^\d{1,5}\.\d{1,5}\.\d{1,5}$/.test(String(v));
function newer(a, b) { // is version a newer than b?
  const [x, y] = [a, b].map((v) => (isVersion(v) ? String(v).split('.').map(Number) : [0, 0, 0]));
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}
// The text of update.json -> what it says, or an error: { version, file, size, sha256, notes: { ru: [...] } }.
function readNote(text, publicKey = PUBLIC_KEY) {
  const { payload, signature } = JSON.parse(text);
  const key = crypto.createPublicKey({ key: Buffer.from(publicKey, 'base64'), format: 'der', type: 'spki' });
  if (typeof payload !== 'string' || typeof signature !== 'string'
    || !crypto.verify(null, Buffer.from(payload, 'utf8'), key, Buffer.from(signature, 'base64'))) throw new Error('update.json: wrong signature');
  const n = JSON.parse(payload);
  if (n.app !== 'gnomish-shell' || !isVersion(n.version) || !/^[\w.-]+\.zip$/.test(n.file) || !/^[0-9a-f]{64}$/.test(n.sha256)
    || !Number.isSafeInteger(n.size) || n.size <= 0 || n.size > 2 ** 30) throw new Error('update.json: not understood');
  const notes = {};
  for (const [l, list] of Object.entries(n.notes || {})) if (Array.isArray(list)) notes[l] = list.map(String);
  return { version: n.version, file: n.file, size: n.size, sha256: n.sha256, notes };
}

const remove = (p) => fsp.rm(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
class Busy extends Error {}   // another process is at it
class Paused extends Error {} // stopped on request; the next download goes on from there

// dir: the installed copy; current: its version; fetch: Electron's net.fetch (it knows the system's proxy).
function create({ dir, current, fetch, releases = RELEASES, publicKey = PUBLIC_KEY, log = () => {} }) {
  const root = updateDir(dir);
  const at = (name) => path.join(root, name);

  // ---- what is remembered
  function state() {
    try { return JSON.parse(fs.readFileSync(at('state.json'), 'utf8')) || {}; } catch { return {}; }
  }
  function remember(patch) {
    const next = { ...state(), ...patch };
    fs.mkdirSync(root, { recursive: true });
    const tmp = at('state.json.' + process.pid);
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
    fs.renameSync(tmp, at('state.json'));
    return next;
  }
  const wanted = (v, s = state()) => !!v && newer(v, current) && !(s.bad || []).includes(v);
  // The version that is unpacked and waits for the next start, or null.
  function ready(s = state()) {
    return wanted(s.staged, s) && (s.tries || 0) < MAX_TRIES && fs.existsSync(path.join(at('app'), EXE)) ? s.staged : null;
  }
  // The newest version known, if this one is older: { version, size, notes }, or null.
  const available = (s = state()) => (s.latest && wanted(s.latest.version, s) ? s.latest : null);

  // ---- one process at a time (a pipe: Windows takes it back when its process ends, however it ends)
  async function alone(fn) {
    const server = net.createServer();
    const name = '\\\\.\\pipe\\gnomish-update-' + crypto.createHash('sha1').update(root.toLowerCase()).digest('hex').slice(0, 16);
    await new Promise((resolve, reject) => {
      server.once('error', (e) => reject(e.code === 'EADDRINUSE' || e.code === 'EACCES' ? new Busy('already downloading') : e));
      server.listen(name, resolve);
    });
    try { return await fn(); } finally { server.close(); }
  }

  // ---- looking
  async function check() {
    // (GitHub keeps the old answer for some minutes after a release; an address of its own gets the new one.)
    const r = await fetch(releases + '/latest/download/update.json?t=' + Date.now(), { credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(20000) });
    // A release without the note (0.4.2 and before) has nothing to say.
    if (r.status !== 404) {
      if (!r.ok) throw new Error('GitHub answered ' + r.status);
      const text = await r.text();
      if (text.length > 100000) throw new Error('update.json: too long');
      remember({ latest: readNote(text, publicKey) });
    }
    remember({ checked: Date.now() });
    return available();
  }

  // ---- fetching: into a file that a later attempt goes on with
  async function fetchZip(note, { paused, progress }) {
    const file = at(note.sha256.slice(0, 16) + '.part');
    for (const f of await fsp.readdir(root)) if (f.endsWith('.part') && at(f) !== file) await remove(at(f));
    const hash = crypto.createHash('sha256');
    let have = 0;
    const known = await fsp.stat(file).then((s) => s.size, () => 0);
    if (known > note.size) await remove(file);
    else if (known) for await (const c of fs.createReadStream(file)) { hash.update(c); have += c.length; }

    if (have < note.size) {
      const stop = new AbortController();
      let quiet = setTimeout(() => stop.abort(), 60000); // no data for a minute: the connection is gone
      const out = await fsp.open(file, 'a');
      try {
        const r = await fetch(`${releases}/download/v${note.version}/${note.file}`, {
          credentials: 'omit', cache: 'no-store', signal: stop.signal, headers: have ? { Range: `bytes=${have}-` } : {},
        });
        if (!r.ok) throw new Error('GitHub answered ' + r.status);
        if (have && r.status !== 206) { await out.close(); await remove(file); throw new Error('the download cannot be continued'); }
        for await (const chunk of r.body) {
          if (paused()) throw new Paused('paused');
          clearTimeout(quiet);
          quiet = setTimeout(() => stop.abort(), 60000);
          have += chunk.length;
          if (have > note.size) break;
          hash.update(chunk);
          await out.write(chunk);
          progress(have / note.size);
        }
      } finally {
        clearTimeout(quiet);
        stop.abort();
        await out.close().catch(() => {});
      }
    }
    if (have < note.size) throw new Error('the connection was lost');
    if (have > note.size || hash.digest('hex') !== note.sha256) { await remove(file); throw new Error('the download is damaged'); }
    return file;
  }

  // The zip holds the installer's folder; as "app" it looks just as the installer would leave it.
  async function unpack(note, zip) {
    const dest = at('unpacked');
    await remove(dest);
    await fsp.mkdir(dest);
    // Relative names: tar.exe does not take letters outside the system's code page (a user's name in the path).
    await new Promise((resolve, reject) => {
      const p = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe'), ['-xf', path.basename(zip), '-C', 'unpacked'], { cwd: root, windowsHide: true, stdio: 'ignore' });
      try { os.setPriority(p.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* already over */ }
      p.once('error', reject);
      p.once('exit', (code) => (code === 0 ? resolve() : reject(new Error('unpacking failed: ' + code))));
    });
    const [top] = await fsp.readdir(dest);
    const from = path.join(dest, top || '');
    const { version } = JSON.parse(await fsp.readFile(path.join(from, 'resources', 'app', 'package.json'), 'utf8'));
    if (version !== note.version) throw new Error(`the package is version ${version}, not ${note.version}`);
    await fsp.rename(path.join(from, 'Gnomish Setup.exe'), path.join(from, EXE));
    await remove(path.join(from, 'Read me.txt'));
    remember({ staged: null });
    await remove(at('app'));
    // (An antivirus may still be looking through the new files.)
    for (let i = 0; ; i++) {
      try { await fsp.rename(from, at('app')); break; } catch (e) { if (i === 20) throw e; await new Promise((r) => setTimeout(r, 500)); }
    }
    await remove(dest);
  }

  // Gets the newest known version ready. paused(): true stops it for now; progress(0..1).
  function download({ paused = () => false, progress = () => {} } = {}) {
    return alone(async () => {
      const note = available();
      if (!note) return null;
      if (ready() === note.version) return note.version;
      const zip = await fetchZip(note, { paused, progress });
      await unpack(note, zip);
      await remove(zip);
      remember({ staged: note.version, tries: 0 });
      log('update', note.version, 'is ready');
      return note.version;
    });
  }

  // The shell's own look, called every few minutes: once a day it asks GitHub, and gets what is new.
  async function auto(paused) {
    const s = state();
    const now = Date.now();
    if (s.retry && now < s.retry && s.retry - now < 2 * DAY) return;
    const due = !s.checked || now - s.checked > DAY || now < s.checked;
    const unfinished = available(s) && ready(s) !== s.latest.version && s.staged !== s.latest.version;
    if (!due && !unfinished) return;
    try {
      if (due) await check();
      await download({ paused });
      if (s.retry) remember({ retry: null });
    } catch (e) {
      if (e instanceof Paused || e instanceof Busy) return;
      log('update failed:', e.message);
      // No connection: in an hour. A package that is wrong stays wrong: not all of it again every hour.
      const lasting = /damaged|unpacking|package|update\.json/.test(e.message);
      try { remember({ retry: Date.now() + (lasting ? DAY : 3600000) }); } catch { /* the disk is full */ }
    }
  }

  // ---- swapping
  // Starts the helper, which waits for this process to end. then: 'center' opens Gnomish Center afterwards too.
  function apply(then = '') {
    const s = state();
    const version = ready(s);
    if (!version) return false;
    remember({ tries: (s.tries || 0) + 1 });
    for (const f of ['came-up', 'gave-up']) fs.rmSync(at(f), { force: true });
    // Not from the program folder, which is about to be moved.
    fs.copyFileSync(path.join(__dirname, 'update-helper.ps1'), at('helper.ps1'));
    // A process keeps the folder it sits in from being moved, and the helper starts in this one's.
    process.chdir(root);
    Object.assign(process.env, { GN_DIR: dir, GN_ROOT: root, GN_VERSION: version, GN_THEN: then });
    const params = `-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File "${at('helper.ps1')}"`;
    log('update to', version + ': handing over');
    return require('./win32').shellExecute('powershell.exe', params);
  }

  // The shell starts. -> { leave: true } the update goes on without this process, which has to end;
  // { updated } it is the new version's first start; { failed } that version did not work and is gone again.
  function atStart({ auto: on, mayLeave = () => true }) {
    const skip = !!process.env.GN_SKIP; // the helper started the old version: not again right away
    for (const k of ['GN_DIR', 'GN_ROOT', 'GN_VERSION', 'GN_THEN', 'GN_SKIP']) delete process.env[k]; // not for the programs started from here
    if (!fs.existsSync(root)) return {};
    const s = state();
    let failed = null;
    try { failed = fs.readFileSync(at('gave-up'), 'utf8').replace(/^\uFEFF/, '').trim(); fs.rmSync(at('gave-up')); } catch { /* it did not */ }
    if (failed && isVersion(failed)) {
      remember({ bad: [...(s.bad || []), failed].slice(-10), staged: null });
      log('update to', failed, 'did not come up, the old version is back');
      return { failed };
    }
    if (s.staged && s.staged === current) {
      remember({ staged: null, tries: 0 });
      return { updated: current };
    }
    if (on && !skip && ready(s) && mayLeave() && apply()) return { leave: true };
    return {};
  }
  // The shell is up: told to the helper, which waits for it, before it lets the previous version go.
  function cameUp() {
    try { if (fs.existsSync(at('previous'))) fs.writeFileSync(at('came-up'), current); } catch { /* then it is put back */ }
  }
  // Long after the start: what a helper that was cut short (sign-out) left behind.
  async function tidy() {
    for (const f of ['previous', 'failed', 'unpacked']) await remove(at(f)).catch(() => {});
    if (!ready() && !state().staged) await remove(at('app')).catch(() => {});
  }

  // For Gnomish Center.
  function view() {
    const s = state();
    const a = available(s);
    return { current, ready: ready(s), available: a && { version: a.version, size: a.size, notes: a.notes }, checked: s.checked || null,
      news: (s.latest && s.latest.version === current && s.latest.notes) || {} }; // of the installed version
  }

  return { root, state, check, download, auto, apply, ready, available, atStart, cameUp, tidy, view };
}

const updateDir = (dir) => path.join(path.dirname(dir), path.basename(dir) + ' Update');

// For this program, or null when it is not the installed copy (npm start, the unpacked setup).
function forInstalled(log) {
  const installer = require('./center/installer');
  if (!installer.runningInstalled()) return null;
  const { net: web } = require('electron');
  const test = installer.SANDBOX ? { releases: process.env.GNOMISH_UPDATE_URL || RELEASES, publicKey: process.env.GNOMISH_UPDATE_KEY || PUBLIC_KEY } : {};
  return create({ dir: installer.paths().dir, current: installer.sourceVersion(), fetch: (u, o) => web.fetch(u, o), log, ...test });
}

module.exports = { create, forInstalled, updateDir, newer, readNote, Busy, Paused, RELEASES };
