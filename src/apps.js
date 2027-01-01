// App catalog and icons, plus the dash favorites.
//
// What goes into the launcher grid:
//   1. every shortcut (.lnk / .url) on the desktop — the user's own and the public desktop;
//   2. installed applications: Start-menu shortcuts to real GUI programs and Store apps.
// Terminals, consoles, Windows system tools, uninstallers, installers, docs and web links are
// left out, and anything else can be hidden by hand (context menu, stored in hidden.json).
const { app, shell, nativeImage } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { execFile } = require('child_process');
const win32 = require('./win32');
const owner = require('./renderer/owner');
const { tr, lang, text, LANGS } = require('./i18n');

const START_MENU_DIRS = [
  path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft\\Windows\\Start Menu\\Programs'),
  path.join(process.env.APPDATA || '', 'Microsoft\\Windows\\Start Menu\\Programs'),
];
const desktopDirs = () => [app.getPath('desktop'), path.join(process.env.PUBLIC || 'C:\\Users\\Public', 'Desktop')];
const WINDIR = (process.env.WINDIR || 'C:\\Windows').toLowerCase();

// Start-menu folders that hold system tools rather than programs.
const SYSTEM_FOLDERS = /(^|\\)(accessibility|accessories|administrative tools|system tools|windows powershell|windows kits|windows system|windows tools|startup|visual studio tools|maintenance)(\\|$)/i;
// Names of things that are not an app to open: services, shells, installers, help and links.
const NOT_AN_APP = /(uninstall|деинсталл|удал(ить|ение)|install additional|installer|установщик|setup|readme|help|справк|documentation|документац|faq|license|лиценз|release notes|новости|website|веб-сайт|manual|руководство|debug|диагност|command prompt|командн|powershell|terminal|терминал|\bcmd\b|\bbash\b|закрыть|close gnomish|private browsing|приватный просмотр|safe mode)/i;
// Store apps that are system plumbing, not programs.
const SYSTEM_STORE_APPS = /(terminal|терминал|powershell|command prompt|windows security|безопасность windows|game bar|get help|техническая поддержка|get started|начало работы|click to do|действие щелчком|tips|советы|feedback hub|центр отзывов|windows backup|архивация|cross device|narrator|экранный диктор|magnif|экранная лупа|captions|субтитры|voice access|голосовой доступ|on-screen keyboard|экранная клавиатура|quick assist|быстрая помощь|dev home|diagnostic|windows copilot|^настройки$|^settings$)/i;

const BUILTIN = [
  { id: 'builtin:explorer', get name() { return tr('explorer'); }, launch: 'C:\\Windows\\explorer.exe', exe: 'C:\\Windows\\explorer.exe', iconSource: 'C:\\Windows\\explorer.exe' },
  { id: 'builtin:settings', get name() { return tr('settings'); }, launch: 'ms-settings:', exe: 'C:\\Windows\\ImmersiveControlPanel\\SystemSettings.exe', iconSource: 'shell:AppsFolder\\windows.immersivecontrolpanel_cw5n1h2txyewy!microsoft.windows.immersivecontrolpanel' },
];

// The scan runs while the shell is in use, on its main thread: files are read off it, and between two
// shortcuts the thread is free for everything else. (Read in one go, a cold disk held the shell for a second
// and more, a quarter of a minute after every start.)
const breathe = () => new Promise((r) => setImmediate(r));

async function walk(dir, out = [], depth = 0) {
  let entries;
  try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (depth < 4) await walk(p, out, depth + 1); }
    else if (/\.(lnk|url)$/i.test(e.name)) out.push(p);
  }
  return out;
}

const expandEnv = (s) => (s || '').replace(/%([^%]+)%/g, (m, n) => process.env[n] || process.env[n.toUpperCase()] || m).replace(/\//g, '\\');
const statOf = (p) => (p ? fsp.stat(p).catch(() => null) : Promise.resolve(null));
const exists = async (p) => !!(await statOf(p));

// Console programs (cmd, python.exe, node.exe, git-cmd…) are terminals: PE "Subsystem" == 3.
async function isConsoleExe(file) {
  let f = null;
  try {
    f = await fsp.open(file, 'r');
    const b = Buffer.alloc(4096);
    await f.read(b, 0, 4096, 0);
    if (b.readUInt16LE(0) !== 0x5a4d) return false;
    const pe = b.readUInt32LE(0x3c);
    if (pe + 96 > b.length || b.readUInt32LE(pe) !== 0x4550) return false;
    return b.readUInt16LE(pe + 24 + 68) === 3;
  } catch { return false; } finally { if (f) await f.close().catch(() => {}); }
}

// Reads a .lnk or .url into what the catalog needs. `icon` is where the shortcut itself says
// its picture lives (explicit icon location, .url IconFile), else the target program.
async function readShortcut(file) {
  await breathe();
  const r = { file, name: path.basename(file).replace(/\.(lnk|url)$/i, ''), target: '', args: '', scheme: null, iconFile: '' };
  if (/\.lnk$/i.test(file)) {
    let l = {};
    try { l = shell.readShortcutLink(file); } catch { return null; }
    r.target = expandEnv(l.target);
    r.args = l.args || '';
    r.iconFile = expandEnv(l.icon);
    if (r.iconFile && /\.(exe|dll)$/i.test(r.iconFile) && (l.iconIndex || 0) !== 0 && await exists(r.target)) r.iconFile = ''; // numbered resource: the target's own icon is the safer pick
  } else {
    let text = '';
    try { text = await fsp.readFile(file, 'utf8'); } catch { return null; }
    const val = (k) => ((new RegExp('^' + k + '=(.*)$', 'im')).exec(text) || [])[1];
    const url = (val('URL') || '').trim();
    r.scheme = (/^([a-z][a-z0-9+.-]*):/i.exec(url) || [])[1]?.toLowerCase() || null;
    r.url = url;
    r.iconFile = expandEnv((val('IconFile') || '').trim());
  }
  return r;
}

// Where a shortcut's picture may come from, best first: the icon it names itself, then its
// target program, then the shortcut file. The first that is not Windows' blank "application"
// icon is used (see pickIconSources).
async function iconCandidatesOf(s) {
  const c = [];
  if (await exists(s.iconFile)) c.push(s.iconFile);
  if (await exists(s.target)) c.push(s.target);
  // The shortcut file's own thumbnail carries a little arrow overlay: only a last resort.
  if (!c.length) c.push(s.file);
  return [...new Set(c)];
}

// A shortcut to a game names it by its number (Steam) or by its name (Riot), and not its file. -> the folder it is
// in, as Steam and Riot have it written down
async function gameFolder(s) {
  const read = (...p) => fsp.readFile(path.join(...p), 'utf8').catch(() => '');
  const unquoted = (text) => text.replace(/\\\\/g, '\\');
  const steam = /^steam:\/\/(?:rungameid|run|launch)\/(\d+)/i.exec(s.url || '') || /-applaunch\s+(\d+)/i.exec(s.args);
  if (steam) {
    // Its links have their icon in Steam's own folder.
    const home = (/^(.+)\\steam\\games\\[^\\]+$/i.exec(s.iconFile) || [])[1] || (/^(.+)\\steam\.exe$/i.exec(s.target) || [])[1];
    if (!home) return undefined;
    const libraries = [home, ...[...(await read(home, 'steamapps', 'libraryfolders.vdf')).matchAll(/"path"\s+"(.+?)"/g)].map((m) => unquoted(m[1]))];
    for (const dir of new Set(libraries)) {
      const name = (/"installdir"\s+"(.+?)"/.exec(await read(dir, 'steamapps', `appmanifest_${steam[1]}.acf`)) || [])[1];
      if (name) return path.join(dir, 'steamapps', 'common', unquoted(name));
    }
    return undefined;
  }
  const riot = /--launch-product=([\w-]+)/i.exec(s.args), line = /--launch-patchline=([\w-]+)/i.exec(s.args);
  if (!riot) return undefined;
  const id = riot[1] + '.' + (line ? line[1] : 'live');
  const at = /^product_install_full_path:\s*"?([^"\r\n]+)/m.exec(await read(process.env.ProgramData || 'C:\\ProgramData', 'Riot Games', 'Metadata', id, id + '.product_settings.yaml'));
  return at ? path.normalize(at[1].trim()) : undefined;
}

async function toEntry(s, origin) {
  const isExe = /\.exe$/i.test(s.target);
  const iconCandidates = await iconCandidatesOf(s);
  return {
    id: 'lnk:' + s.file.toLowerCase(),
    name: s.name,
    launch: s.file,
    exe: isExe ? s.target : null,
    folder: await gameFolder(s),
    iconSource: iconCandidates[0],
    iconCandidates,
    origin,
    key: (s.target ? s.target.toLowerCase() + '|' + s.args : s.url || s.file).toLowerCase(),
  };
}

async function scanDesktop() {
  const out = [];
  for (const dir of desktopDirs()) {
    // Only the top level: shortcuts in sub-folders of the desktop belong to those folders.
    let names = [];
    try { names = await fsp.readdir(dir); } catch { continue; }
    for (const n of names) {
      if (!/\.(lnk|url)$/i.test(n)) continue;
      const s = await readShortcut(path.join(dir, n));
      if (!s) continue;
      if (s.target) {
        const st = await statOf(s.target);
        if (!st) continue;                                                          // broken shortcut
        if (st.isDirectory()) continue;                                             // folder shortcut
        if (/\.(txt|html?|pdf|chm|docx?|xlsx?|pptx?|rar|zip|7z|png|jpe?g|mp4)$/i.test(s.target)) continue; // document, not an app
      }
      out.push(await toEntry(s, 'desktop'));
    }
  }
  return out;
}

async function scanStartMenu() {
  const out = [];
  for (const root of START_MENU_DIRS) {
    for (const file of await walk(root)) {
      const folder = path.relative(root, path.dirname(file));
      if (SYSTEM_FOLDERS.test(folder)) continue;
      const s = await readShortcut(file);
      if (!s || NOT_AN_APP.test(s.name)) continue;
      if (/\.url$/i.test(file)) {
        // Games and apps register themselves as steam://, epic://… links; plain web links are not apps.
        if (!s.scheme || /^(https?|ftp|file)$/.test(s.scheme)) continue;
      } else {
        if (!/\.exe$/i.test(s.target) || !(await exists(s.target))) continue;
        if (s.target.toLowerCase().startsWith(WINDIR + '\\')) continue;            // Windows' own tools
        if (await isConsoleExe(s.target)) continue;                                      // terminals / interpreters
      }
      out.push(await toEntry(s, 'start'));
    }
  }
  return out;
}

// null: Windows did not answer (a busy machine: the time ran out).
function scanPackagedApps() {
  const script = '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress';
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script],
      { encoding: 'utf8', windowsHide: true, timeout: 20000, maxBuffer: 16 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout.trim()) return resolve(null);
        try {
          let list = JSON.parse(stdout);
          if (!Array.isArray(list)) list = [list];
          resolve(list
            .filter((a) => a && a.AppID && a.AppID.includes('!') && !NOT_AN_APP.test(a.Name) && !SYSTEM_STORE_APPS.test(a.Name))
            .map((a) => ({
              id: 'uwp:' + a.AppID.toLowerCase(),
              name: a.Name,
              launch: 'shell:AppsFolder\\' + a.AppID,
              exe: null,
              aumid: a.AppID,
              iconSource: 'shell:AppsFolder\\' + a.AppID,
              origin: 'store',
              key: 'uwp:' + a.AppID.toLowerCase(),
            })));
        } catch { resolve(null); }
      });
  });
}

let catalog = [];

// Icons are extracted once and kept on disk (userData/icon-cache.json), keyed by source path and,
// for files, their modification time — so an updated app gets its new icon.
const iconCache = new Map(); // cacheKey -> dataURL | null
let iconCacheLoad = null; // a promise
let iconSaveTimer = null;
const iconCacheFile = () => path.join(app.getPath('userData'), 'icon-cache-v2.json'); // v2: 160 px icons (v1 had 128 px thumbnails)

// Read off this thread: a few megabytes from a disk that is busy with everything else starting held the shell up for 0.4 s.
function loadIconCache() {
  iconCacheLoad ||= fsp.readFile(iconCacheFile(), 'utf8').then((text) => {
    for (const [k, v] of Object.entries(JSON.parse(text))) iconCache.set(k, v);
  }).catch(() => { /* first run */ });
  return iconCacheLoad;
}

function saveIconCacheSoon() {
  clearTimeout(iconSaveTimer);
  iconSaveTimer = setTimeout(() => {
    const tmp = iconCacheFile() + '.tmp'; // a megabyte or more: written off this thread, and whole or not at all
    fsp.writeFile(tmp, JSON.stringify(Object.fromEntries(iconCache))).then(() => fsp.rename(tmp, iconCacheFile())).catch((e) => console.error('icon cache', e));
  }, 3000);
}

async function iconKey(source) {
  if (source.startsWith('shell:')) return source;
  try { return source + '|' + Math.round((await fsp.stat(source)).mtimeMs); } catch { return source; }
}

// Whole or not at all: a file cut short by a power cut would lose what the user has set.
function writeWhole(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', text);
  fs.renameSync(file + '.tmp', file);
}

// Apps the user hid from the grid (right-click → hide). Kept by id.
const hiddenFile = () => path.join(app.getPath('userData'), 'hidden.json');
let hidden = new Set();
function loadHidden() {
  try { hidden = new Set(JSON.parse(fs.readFileSync(hiddenFile(), 'utf8'))); } catch { hidden = new Set(); }
}
function hideApp(id) {
  hidden.add(id);
  try { writeWhole(hiddenFile(), JSON.stringify([...hidden], null, 2)); } catch (e) { console.error('hidden', e); }
  catalog = catalog.filter((a) => a.id !== id);
}

let rawCatalog = []; // before the hidden filter

// Windows shows one blank icon for programs without an icon resource. It is recognised by
// comparing with what the shell returns for a file that does not exist.
let blankIcon = null;
async function isBlankIcon(file) {
  try {
    // Windows gives the blank one for some programs that do have an icon (Roblox), so the file itself is asked first.
    if (/\.(exe|dll)$/i.test(file) && win32.hasIcon(file)) return false;
    if (!blankIcon) blankIcon = (await app.getFileIcon('C:\\__gnomish_no_such_file__.exe', { size: 'large' })).toBitmap();
    const img = await app.getFileIcon(file, { size: 'large' });
    return img.isEmpty() || Buffer.compare(img.toBitmap(), blankIcon) === 0;
  } catch { return false; }
}

// Picks the first candidate with a real picture; null (letter tile) when every one is blank.
async function pickIconSources(list) {
  const queue = list.filter((a) => a.iconCandidates);
  const work = async () => {
    for (let a = queue.shift(); a; a = queue.shift()) {
      let found = null;
      for (const c of a.iconCandidates) if (/\.(ico|png)$/i.test(c) || !(await isBlankIcon(c))) { found = c; break; }
      a.iconSource = found;
    }
  };
  await Promise.all([work(), work(), work()]); // a few at a time: all at once came back in one long burst
}

// What uninstall.js needs to know about an entry: a shortcut's target and arguments are read when they are asked for.
async function details(id) {
  const a = catalog.find((x) => x.id === id);
  if (!a || id.startsWith('builtin:')) return null;
  return { target: a.exe || '', ...(id.startsWith('lnk:') ? await readShortcut(a.launch) : {}), id, name: a.name, aumid: a.aumid };
}
// A removed program: out of the list at once. A link to it that its uninstaller left (Steam leaves those on the
// desktop) goes to the recycle bin, or the program would be back in the list with the next scan.
async function forget(ids) {
  const gone = rawCatalog.filter((a) => ids.includes(a.id));
  rawCatalog = rawCatalog.filter((a) => !ids.includes(a.id));
  applyHidden();
  saveCatalogCache();
  for (const id of gone.flatMap((a) => [a.id, ...a.aliases]).filter((x) => x.startsWith('lnk:'))) {
    const s = await exists(id.slice(4)) && await readShortcut(id.slice(4));
    if (s && (s.scheme || !(await exists(s.target)))) await shell.trashItem(s.file).catch(() => {}); // everyone's desktop may refuse
  }
}

// The last scan is kept on disk, so at startup the grid and dash fill at once from it and the
// (slow on a cold boot: PowerShell, icon checks) rescan runs later in the background.
const catalogCacheFile = () => path.join(app.getPath('userData'), 'catalog-cache.json');
const CACHED_FIELDS = ['id', 'name', 'launch', 'exe', 'folder', 'aumid', 'iconSource', 'aliases'];

function applyHidden() {
  catalog = rawCatalog.filter((a) => !hidden.has(a.id) && !a.aliases.some((x) => hidden.has(x)));
  return catalog;
}

const inOrder = (list) => list.sort((a, b) => a.name.localeCompare(b.name, lang()));
// The names the shell itself gives, in the language set now. (All the others come from Windows.)
function relabel() {
  for (const b of BUILTIN) for (const a of rawCatalog) if (a.id === b.id) a.name = b.name;
  rawCatalog = inOrder(rawCatalog);
  return applyHidden();
}

// true when a saved catalog was found (catalog is then usable right away).
function loadCachedCatalog() {
  try {
    const list = JSON.parse(fs.readFileSync(catalogCacheFile(), 'utf8'));
    if (!Array.isArray(list) || !list.length) return false;
    loadHidden();
    rawCatalog = list.map((a) => ({ ...a, aliases: a.aliases || [] }));
    relabel();
    return true;
  } catch { return false; }
}

function saveCatalogCache() {
  const slim = rawCatalog.map((a) => Object.fromEntries(CACHED_FIELDS.filter((k) => a[k] !== undefined).map((k) => [k, a[k]])));
  const text = JSON.stringify(slim);
  let old = null;
  try { old = fs.readFileSync(catalogCacheFile(), 'utf8'); } catch { /* none yet */ }
  if (old === text) return false;
  try { writeWhole(catalogCacheFile(), text); } catch (e) { console.error('catalog cache', e); }
  return true;
}

// Desktop shortcuts come first, then installed programs, then Store apps; the first one wins
// when the same app shows up several times (by name, or by target + arguments). The ids of the
// losers are kept as aliases, so a favorite pinned from a Start-menu entry still resolves.
// If Windows does not list its Store apps this time, those of the last scan stay: they used to vanish from the
// grid until the next start, and from the dash for good.
async function loadCatalog() {
  if (!rawCatalog.length) loadHidden(); // later the list in memory is the newer one
  const byName = new Map();
  const byKey = new Map();
  const add = (a) => {
    const nameKey = a.name.trim().toLowerCase();
    const dup = byName.get(nameKey) || (a.key && byKey.get(a.key));
    if (dup) { (dup.aliases ||= []).push(a.id); return; }
    a.aliases = [];
    byName.set(nameKey, a);
    if (a.key) byKey.set(a.key, a);
  };
  for (const b of BUILTIN) {
    add({ ...b });
    // Windows may call it by its name in the other language.
    for (const l of LANGS) byName.set(text(l, b.id.split(':')[1]).toLowerCase(), byName.get(b.name.toLowerCase()));
  }
  const packaged = scanPackagedApps(); // takes the longest: meanwhile
  (await scanDesktop()).forEach(add);
  (await scanStartMenu()).forEach(add);
  const store = await packaged;
  storeAnswered = !!store;
  (store || rawCatalog.filter((a) => a.id.startsWith('uwp:')).map((a) => ({ ...a, key: a.id }))).forEach(add);
  const found = [...new Set(byName.values())];
  await pickIconSources(found);
  rawCatalog = inOrder(found);
  applyHidden();
  lastScanChanged = saveCatalogCache();
  return catalog;
}
let lastScanChanged = true;
let storeAnswered = true;
// Rescans; resolves to true when the result differs from the saved one.
async function refreshCatalog() {
  await loadCatalog();
  return lastScanChanged;
}

// fn() when a shortcut appears in the Start menu or on the desktop, or goes: a program was installed or removed.
function watchShortcuts(fn) {
  const look = (dir, recursive) => { // 'rename' is what a new and a removed file give; Windows itself writes into the others
    try { fs.watch(dir, { recursive }, (ev, name) => { if (ev === 'rename' && (!name || /\.(lnk|url)$/i.test(name))) fn(); }).on('error', () => {}); } catch { /* no such folder */ }
  };
  for (const dir of START_MENU_DIRS) look(dir, true);
  for (const dir of desktopDirs()) look(dir, false);
}

function getCatalog() { return catalog; }

const givenIcons = new Map(); // source -> cacheKey last given out
const iconPending = new Map(); // cacheKey -> Promise (one extraction per icon at a time)

async function iconFor(source) {
  if (!source) return null;
  await loadIconCache();
  const key = await iconKey(source);
  givenIcons.set(source, key);
  if (iconCache.has(key)) return iconCache.get(key);
  // An update moved the program to another folder (Roblox, Discord): the picture it had, until the next scan finds it.
  if (key === source) for (const [k, url] of iconCache) if (k.startsWith(source + '|')) return url;
  if (iconPending.has(key)) return iconPending.get(key);
  const p = extractIcon(source).then((url) => {
    iconPending.delete(key);
    // A failed extraction is not remembered, so it is tried again next time.
    if (url) {
      // Pictures of earlier versions of the same file do not pile up in the cache.
      for (const k of iconCache.keys()) if (k !== key && k.startsWith(source + '|')) iconCache.delete(k);
      iconCache.set(key, url);
      saveIconCacheSoon();
    }
    return url;
  });
  iconPending.set(key, p);
  return p;
}

// Icons are drawn at up to 72 CSS px; 160 px covers a 2x screen. Bigger originals are scaled
// down here with a high-quality filter (sharper than leaving that to the browser).
const ICON_PX = 160;
function fitIcon(img) {
  const { width, height } = img.getSize();
  if (Math.max(width, height) <= ICON_PX) return img;
  return width >= height
    ? img.resize({ width: ICON_PX, quality: 'best' })
    : img.resize({ height: ICON_PX, quality: 'best' });
}

// The icon scaled to exactly `px` pixels (never up), cached in memory per size along with what it was made of: an
// updated program brings a new one.
const sizedIcons = new Map(); // source|px -> { base, out }
async function iconAt(source, px) {
  const base = await iconFor(source);
  if (!base || !px) return base;
  const key = source + '|' + px;
  const made = sizedIcons.get(key);
  if (made && made.base === base) return made.out;
  let out = base;
  try {
    const img = nativeImage.createFromDataURL(base);
    const { width, height } = img.getSize();
    if (Math.max(width, height) > px) {
      out = (width >= height ? img.resize({ width: px, quality: 'best' }) : img.resize({ height: px, quality: 'best' })).toDataURL();
    }
  } catch { /* keep the original */ }
  sizedIcons.set(key, { base, out });
  return out;
}

// Apps whose file has changed since their icon was given out.
async function staleIcons() {
  const ids = [];
  await Promise.all(catalog.map(async (a) => {
    const had = a.iconSource && givenIcons.get(a.iconSource);
    if (!had) return;
    const key = await iconKey(a.iconSource);
    if (key !== had && key !== a.iconSource) ids.push(a.id); // (away just now: the picture it had stays)
  }));
  return ids;
}

// The icon of a running program: that of its shortcut, where it has one. (Some programs carry only a stock picture in
// their file, and their real icon beside it.)
async function programIcon(exe, px) {
  const known = exe && owner.find(rawCatalog.filter((a) => a.iconSource), exe);
  return (known && await iconAt(known.iconSource, px)) || iconAt(exe, px);
}

async function extractIcon(source) {
  let img = null;
  // 1) the biggest image in the file's own icon resources (up to 256 px);
  if (!source.startsWith('shell:')) {
    try {
      const bmp = win32.extractIconBitmap(source, 0, 256);
      if (bmp) img = nativeImage.createFromBitmap(bmp.data, { width: bmp.width, height: bmp.height });
    } catch (e) { console.error('icon extract', source, e.message); }
  }
  // 2) the shell's thumbnail (the only way for Store apps, whose logo is a tile asset);
  if (!img || img.isEmpty()) {
    try { img = await nativeImage.createThumbnailFromPath(source, { width: 256, height: 256 }); } catch { img = null; }
  }
  // 3) the plain file-type icon.
  if ((!img || img.isEmpty()) && !source.startsWith('shell:')) {
    try { img = await app.getFileIcon(source, { size: 'large' }); } catch { img = null; }
  }
  return img && !img.isEmpty() ? fitIcon(img).toDataURL() : null;
}

async function launch(entry) {
  if (!entry) return;
  if (entry.launch.startsWith('shell:')) {
    execFile('explorer.exe', [entry.launch], { windowsHide: true });
  } else if (/^[a-z-]+:$/i.test(entry.launch)) {
    await shell.openExternal(entry.launch);
  } else {
    const err = await shell.openPath(entry.launch);
    if (err) console.error('launch failed', entry.launch, err);
  }
}

// ---- favorites (dash), persisted in userData
// The file keeps every pinned app, also one that is not in the catalog just now: its update has taken the file away for
// a moment, or its drive is not connected. It is on the dash again as soon as it is back. Only the user unpins.
const DEFAULT_FAVORITES = [/^(firefox|google chrome|microsoft edge)$/i, /^(проводник|file explorer)$/i, /^visual studio code$/i, /^telegram/i, /^discord$/i, /^(параметры|settings)$/i];

function favoritesFile() { return path.join(app.getPath('userData'), 'favorites.json'); }

let pinned = null; // as in the file

// The catalog's entry for a pinned id: its own, the one that stands for it now, or the same program by another shortcut.
function pinnedIn(list, id) {
  const a = list.find((x) => x.id === id || x.aliases.includes(id));
  if (a || !id.startsWith('lnk:')) return a;
  const name = path.win32.basename(id, path.win32.extname(id));
  return list.find((x) => x.id.startsWith('lnk:') && x.name.toLowerCase() === name);
}

// -> the ids of those that are in the catalog
function loadFavorites() {
  let first = false;
  try {
    const saved = JSON.parse(fs.readFileSync(favoritesFile(), 'utf8'));
    if (Array.isArray(saved)) pinned = saved.filter((id) => typeof id === 'string');
  } catch (e) { first = e.code === 'ENOENT'; if (!first) console.error('favorites', e.message); }
  if (!pinned) {
    pinned = [];
    for (const re of DEFAULT_FAVORITES) {
      const hit = catalog.find((a) => re.test(a.name) && !pinned.includes(a.id));
      if (hit) pinned.push(hit.id);
    }
    if (first) writeFavorites();
  }
  return [...new Set(pinned.map((id) => pinnedIn(catalog, id)).filter(Boolean).map((a) => a.id))];
}

// ids: the dash as it is now. Those not on it because they are away keep their places, except for `gone`.
function saveFavorites(ids, gone = []) {
  const next = [...ids];
  const known = (id) => pinnedIn(rawCatalog, id);
  (pinned || []).forEach((id, i) => {
    if (known(id) || gone.includes(id) || next.includes(id)) return;
    const before = pinned.slice(0, i).reverse().map((x) => (known(x) || { id: x }).id).find((x) => next.includes(x));
    next.splice(before ? next.indexOf(before) + 1 : 0, 0, id);
  });
  pinned = next;
  writeFavorites();
}

function writeFavorites() {
  try { writeWhole(favoritesFile(), JSON.stringify(pinned, null, 2)); } catch (e) { console.error('cannot save favorites', e); }
}

module.exports = { relabel, watchShortcuts, storeAnswered: () => storeAnswered, loadCatalog, loadCachedCatalog, refreshCatalog, getCatalog, details, forget, hideApp, iconFor, iconAt, staleIcons, programIcon, launch, loadFavorites, saveFavorites };
