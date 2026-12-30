// Customisation shared by the shell and Gnomish Center (the installer + settings app):
// %APPDATA%\gnomish-shell\prefs.json. Either side may write it (whole file, atomically: written next
// to it and renamed over it); both watch it, so a change made in one shows up in the other at once.
const fs = require('fs');
const path = require('path');

// GNOME's accent colours (libadwaita 1.6).
const ACCENTS = {
  blue: '#3584e4',
  teal: '#2190a4',
  green: '#3a944a',
  yellow: '#c88800',
  orange: '#ed5b00',
  red: '#e62d42',
  pink: '#d56199',
  purple: '#9141ac',
  slate: '#6f8396',
};

const DEFAULTS = {
  accent: 'blue',        // one of ACCENTS, or 'custom': accentCustom
  accentCustom: '#3584e4',
  barStyle: 'black',     // the top bar: black, gray, accent (a dark shade of the accent colour)
  menuStyle: 'gray',     // menus, calendar, messages: gray, black
  overviewStyle: 'gray', // behind the overview: gray, black, accent
  language: 'en',        // of the shell and Gnomish Center: 'en' / 'ru'
  animations: true,      // the shell's own motion; Windows' "show animations" off still wins
  clockWeekday: false,   // "Thu Dec 3 19:01"
  clockDate: true,
  clockSeconds: false,
  clockPosition: 'center', // left, center, right
  showMouse: true,       // what the top bar shows: charge of the mouse and the headset, the microphone in use...
  showHeadset: true,
  showMic: true,
  showLayout: true,      // the keyboard layout, with two of them or more
  layoutLook: 'flag',    // as the flag of its country or as letters: flag, letters
  showNetwork: true,
  showVolume: true,
  dockSize: 'medium',    // small, medium, large
  livePreviews: true,    // the previews in the overview and in Alt+Tab move (live-previews.js)
  workspaces: true,      // GNOME's workspaces on Windows' virtual desktops (desktops.js)
  altTab: true,          // Alt+Tab is the shell's own (switcher.js); off: Windows' switcher
  dockZoom: true,        // dock icons swell under the pointer
  gridSize: 'medium',    // icons of the app grid: small, medium, large
  winKey: true,          // a tap of Win opens the overview; off: Windows' own Start menu
  lowCharge: 15,         // percent at which the mouse or headset is said to run low; 0: never
  hotCorner: false,      // pushing the mouse into the top-left corner opens the overview
  island: true,          // the clock turns into the recording island while recording
  recordFps: 30,
  recordAudio: true,
  hideTaskbar: true,
  focusOnHover: false,
  autoUpdate: true,      // new versions are fetched from GitHub by themselves (updater.js)
};

// Settings with a fixed set of values.
const CHOICES = {
  barStyle: ['black', 'gray', 'accent'],
  menuStyle: ['gray', 'black'],
  overviewStyle: ['gray', 'black', 'accent'],
  clockPosition: ['left', 'center', 'right'],
  dockSize: ['small', 'medium', 'large'],
  gridSize: ['small', 'medium', 'large'],
  layoutLook: ['flag', 'letters'],
  lowCharge: [0, 10, 15, 20, 30],
  recordFps: [24, 30, 60],
  language: ['en', 'ru'],
};

function appData() {
  return process.env.APPDATA || path.join(require('os').homedir(), 'AppData', 'Roaming');
}
const dir = () => path.join(appData(), 'gnomish-shell');
const file = () => path.join(dir(), 'prefs.json');

function sanitize(p) {
  const out = { ...DEFAULTS };
  for (const k of Object.keys(DEFAULTS)) {
    if (p && typeof p[k] === typeof DEFAULTS[k]) out[k] = p[k];
  }
  if (!ACCENTS[out.accent] && out.accent !== 'custom') out.accent = DEFAULTS.accent;
  if (!/^#[0-9a-f]{6}$/i.test(out.accentCustom)) out.accentCustom = DEFAULTS.accentCustom;
  for (const [k, values] of Object.entries(CHOICES)) if (!values.includes(out[k])) out[k] = DEFAULTS[k];
  return out;
}

const exists = () => fs.existsSync(file());
// The file as written, or null when it is missing or cannot be read (half-written by an editor...).
// A BOM (Notepad, PowerShell) is fine.
function readFile() {
  try { return sanitize(JSON.parse(fs.readFileSync(file(), 'utf8').replace(/^﻿/, ''))); } catch { return null; }
}
function read() {
  const p = readFile();
  if (p) return p;
  // Before prefs.json existed, the shell kept these two in its settings.json.
  try {
    const s = JSON.parse(fs.readFileSync(path.join(dir(), 'settings.json'), 'utf8'));
    return sanitize({ hideTaskbar: s.hideTaskbar, focusOnHover: s.focusOnHover });
  } catch { return { ...DEFAULTS }; }
}

function write(patch) {
  const next = sanitize({ ...read(), ...patch });
  fs.mkdirSync(dir(), { recursive: true });
  const tmp = file() + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(next, null, 2));
  fs.renameSync(tmp, file());
  return next;
}

// Calls fn(prefs) whenever the file's contents change (from either side). Returns a stop function.
function watch(fn) {
  let last = JSON.stringify(read());
  let timer = null;
  let watcher = null;
  const check = () => {
    // Unreadable for a moment (being written by hand): keep what is applied instead of resetting.
    const now = exists() ? readFile() : read();
    if (!now) return;
    const s = JSON.stringify(now);
    if (s === last) return;
    last = s;
    try { fn(now); } catch (e) { console.error('prefs listener', e); }
  };
  try {
    fs.mkdirSync(dir(), { recursive: true });
    // The directory, not the file: a rename over the file ends a watch on the file itself.
    watcher = fs.watch(dir(), (_ev, name) => {
      if (name && name !== 'prefs.json') return;
      clearTimeout(timer);
      timer = setTimeout(check, 60);
    });
    watcher.on('error', () => {});
  } catch (e) { console.error('cannot watch prefs', e); }
  return () => { clearTimeout(timer); if (watcher) watcher.close(); };
}

// A slightly lighter shade, for hover.
function lighten(hex, k = 0.12) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (s) => Math.round(((n >> s) & 255) + (255 - ((n >> s) & 255)) * k);
  return '#' + [16, 8, 0].map((s) => ch(s).toString(16).padStart(2, '0')).join('');
}


// The user's own accent colour, darkened just enough for the white text on it to stay readable
// (as readable as on the palest of GNOME's colours above).
const MIN_CONTRAST = 3;
function readable(hex) {
  const n = parseInt(hex.slice(1), 16);
  let rgb = [16, 8, 0].map((s) => (n >> s) & 255);
  const luminance = () => rgb.reduce((sum, v, i) => {
    const c = v / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
  while (1.05 / (luminance() + 0.05) < MIN_CONTRAST) rgb = rgb.map((v) => Math.floor(v * 0.97));
  return '#' + rgb.map((v) => v.toString(16).padStart(2, '0')).join('');
}
const accentColor = (p) => (p.accent === 'custom' ? readable(p.accentCustom) : ACCENTS[p.accent]);
// What the pages (the shell's and Gnomish Center's) get.
const forPage = (p) => ({ ...p, accentColor: accentColor(p), accentHover: lighten(accentColor(p)) });

module.exports = { ACCENTS, DEFAULTS, CHOICES, file, exists, read, write, watch, forPage };
