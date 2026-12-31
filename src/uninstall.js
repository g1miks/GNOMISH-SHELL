// Removing a program: which uninstaller belongs to an icon of the app list, and running it.
// Windows' own list of installed programs says how each one is removed; a shortcut only says what it starts, and
// that may be a program several others live in (a game in Steam's folder, a site kept by the browser). A shortcut
// of that kind is matched by what it starts and never by the folder: better no answer than the wrong program.
const path = require('path');
const fs = require('fs');

const low = (s) => String(s || '').replace(/\//g, '\\').replace(/"/g, '').trim().toLowerCase();
const plain = (s) => low(s).replace(/\(.*?\)/g, ' ').replace(/\b(x64|x86|64-bit|32-bit|version|версия)\b/g, ' ').replace(/\bv?\d+(\.\d+)+\b/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const inside = (file, dir) => !!dir && file.startsWith(dir.replace(/\\+$/, '') + '\\');
// Folders that hold many programs: none of them says whose a file is.
const SHARED = new Set(['programfiles', 'programfiles(x86)', 'programw6432', 'programdata', 'localappdata', 'appdata', 'windir', 'userprofile', 'public'].map((k) => low(Object.entries(process.env).find(([n]) => n.toLowerCase() === k)?.[1])).filter(Boolean));
const own = (dir) => { const d = low(dir).replace(/\\+$/, ''); return d.split('\\').length > 1 && !SHARED.has(d) && !/\\(programs|common files|package cache|steamapps|common)$/.test(d) ? d : ''; };

// "C:\Program Files\X\un.exe" /S, or the same without the quotes -> [file, the rest]
function splitCommand(line, exists = fs.existsSync) {
  const s = String(line || '').trim();
  const quoted = /^"([^"]+)"\s*(.*)$/s.exec(s);
  if (quoted) return [quoted[1], quoted[2]];
  for (const m of s.matchAll(/\.exe(?=\s|$)/gi)) {
    const file = s.slice(0, m.index + 4);
    if (!/[\\/]/.test(file) || exists(file)) return [file, s.slice(m.index + 4).trim()];
  }
  return ['', ''];
}

// Steam, Riot and the browsers remove what they brought with their own program: its folder says nothing of whose a file is.
const BY_ANOTHER = /steam:\/\/|--uninstall-app-id|--uninstall-product/i;

// app: { name, target, args, url } ; list: win32.installedPrograms() -> the entry it belongs to, or null
function match(app, list) {
  const target = low(app.target), args = String(app.args || ''), url = String(app.url || '');
  const only = (test) => list.find(test) || null;
  const steam = /(?:rungameid|run|launch)\/(\d+)|-applaunch\s+(\d+)/i.exec(url || args);
  if (steam) return only((p) => p.key.toLowerCase() === 'steam app ' + (steam[1] || steam[2]));
  const site = /--app-id=(\w+)/i.exec(args);
  if (site) return only((p) => p.command.includes(site[1]));
  const riot = /--launch-product=([\w.-]+)/i.exec(args);
  if (riot) return only((p) => new RegExp('--uninstall-product=' + riot[1].replace(/[.]/g, '\\.') + '(\\s|$)', 'i').test(p.command));

  const name = plain(app.name);
  const named = name ? list.filter((p) => plain(p.name) === name) : [];
  if (!target) return named.length === 1 ? named[0] : null; // a link of another launcher
  const pool = /\\steamapps\\common\\/.test(target) ? list.filter((p) => /^steam app /i.test(p.key)) : list;
  const removers = list.map((p) => low(splitCommand(p.command)[0]));
  let best = null, most = 0;
  for (const p of pool) {
    const home = own(p.location), remover = low(splitCommand(p.command)[0]);
    const un = remover && !BY_ANOTHER.test(p.command) && removers.filter((r) => r === remover).length === 1 ? own(path.win32.dirname(remover)) : '';
    let score = 0;
    if (low(p.icon).replace(/,-?\d+$/, '') === target) score = 3000;
    else if (inside(target, home)) score = 1000 + home.length; // the innermost folder
    else if (inside(target, un)) score = 500 + un.length;
    else if (named.includes(p) && !home) score = 100;
    if (score && named.includes(p)) score += 2000;
    if (score > most) { best = p; most = score; }
  }
  return best;
}

// How that entry is removed -> { file, params, quiet } or null. quiet: without a window or a question of its own.
function command(p, exists = fs.existsSync) {
  if (/\bmsiexec(\.exe)?\b/i.test(p.command) && /^\{[0-9a-f-]{36}\}$/i.test(p.key)) return { file: 'msiexec.exe', params: `/X${p.key} /passive /norestart`, quiet: false };
  const quiet = splitCommand(p.quietCommand, exists), open = splitCommand(p.command, exists);
  const [file, params] = quiet[0] ? quiet : open;
  if (!file || (/[\\/]/.test(file) && !exists(file))) return null;
  // Inno Setup's /SILENT still shows its progress window, and /VERYSILENT restarts Windows by itself if it wants to.
  const inno = quiet[0] && /_is1$/i.test(p.key);
  return { file, params: inno ? params.replace(/\/SILENT\b/i, '/VERYSILENT') + ' /NORESTART' : params, quiet: !!quiet[0] };
}

// Without these Windows gets no new apps and no updates of them; it does not offer to remove them either.
const NEEDED = /^Microsoft\.(WindowsStore|StorePurchaseApp|DesktopAppInstaller|SecHealthUI)$/i;
const familyOf = (aumid) => (/^([\w.-]+)_([a-z0-9]{13})!/i.exec(aumid || '') || []).slice(1);

// app: an entry of the catalog with what its shortcut says -> { name, quiet, … } for run(), or null
function find(app) {
  if (app.aumid) {
    const [name, publisher] = familyOf(app.aumid);
    return name && !NEEDED.test(name) ? { name: app.name, quiet: true, store: { name, family: name + '_' + publisher } } : null;
  }
  const p = match(app, require('./win32').installedPrograms());
  const how = p && command(p);
  return how && { name: p.name, other: !plain(p.name).includes(plain(app.name)), entry: p.path, ...how };
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const QUIET_GRACE = 6000;       // many uninstallers go on in a copy of themselves after the first process has ended
const LONGEST = 15 * 60 * 1000; // one that asks may wait for its answer

// -> 'gone' | 'refused' (it was not let start) | 'stays'. gone(): true when the shell itself sees that the program is no more.
async function run(plan, gone = () => false) {
  if (plan.store) return removePackage(plan.store);
  const win32 = require('./win32');
  const p = await win32.startProgram(plan.file, plan.params);
  if (!p) return 'refused';
  const until = Date.now() + LONGEST;
  let ended = 0;
  try {
    while (Date.now() < until) {
      if (gone() || !win32.registryKeyExists(plan.entry)) return 'gone';
      if (plan.quiet && !ended && !p.running()) ended = Date.now();
      if (ended && Date.now() - ended > QUIET_GRACE) return 'stays';
      await pause(plan.quiet ? 300 : 1000);
    }
    return 'stays';
  } finally { p.close(); }
}

function removePackage({ name, family }) {
  const list = `Get-AppxPackage -Name '${name}' | Where-Object PackageFamilyName -eq '${family}'`;
  const script = `$ProgressPreference='SilentlyContinue'; ${list} | Remove-AppxPackage -ErrorAction Stop; if (${list}) { exit 1 }`;
  return new Promise((r) => require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true, timeout: 180000 }, (e) => r(e ? 'stays' : 'gone')));
}

module.exports = { find, run, match, command, splitCommand, familyOf };
