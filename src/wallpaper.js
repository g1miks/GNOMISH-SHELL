// Which wallpaper is on the desktop right now: Wallpaper Engine's choice when it is running,
// otherwise the Windows wallpaper. Result: { kind: 'video' | 'image' | 'live', url, poster } with
// file:// URLs ('live': a scene / web wallpaper, captured from the desktop by the overview).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { execFile } = require('child_process');
const win32 = require('./win32');

const VIDEO = /\.(mp4|m4v|webm|mkv|mov|avi|ogv)$/i;
const IMAGE = /\.(jpe?g|png|gif|bmp|webp|apng)$/i;
const url = (p) => pathToFileURL(p).href;
const exists = (p) => { try { return !!p && fs.statSync(p).isFile(); } catch { return false; } };

// ---- Wallpaper Engine process
let runningAt = 0, running = false;
function weRunning() {
  if (Date.now() - runningAt < 4000) return Promise.resolve(running);
  return new Promise((resolve) => {
    execFile('tasklist.exe', ['/FO', 'CSV', '/NH', '/FI', 'IMAGENAME eq wallpaper*'], { windowsHide: true, timeout: 4000 }, (err, out) => {
      running = !err && /wallpaper(32|64)\.exe/i.test(out || '');
      runningAt = Date.now();
      resolve(running);
    });
  });
}

// ---- Wallpaper Engine config (lives in the Steam library it is installed in)
function steamLibraries() {
  const libs = new Set();
  const roots = [process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'], 'Steam'), process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Steam')].filter(Boolean);
  for (const root of [...roots]) {
    libs.add(root);
    try {
      const vdf = fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
      for (const m of vdf.matchAll(/"path"\s+"([^"]+)"/g)) libs.add(m[1].replace(/\\\\/g, '\\'));
    } catch { /* no such Steam */ }
  }
  return [...libs];
}

let configPath;
function findConfig() {
  if (configPath && exists(configPath)) return configPath;
  configPath = null;
  for (const lib of steamLibraries()) {
    const p = path.join(lib, 'steamapps', 'common', 'wallpaper_engine', 'config.json');
    if (exists(p)) { configPath = p; break; }
  }
  return configPath;
}

// The wallpaper selected for the first monitor, as the path Wallpaper Engine stores for it.
function selectedFile(cfg) {
  const names = Object.keys(cfg).filter((k) => cfg[k] && typeof cfg[k] === 'object' && cfg[k].general);
  const user = names.find((k) => k.toLowerCase() === os.userInfo().username.toLowerCase()) || names[0];
  const sel = user && cfg[user].general && cfg[user].general.wallpaperconfig && cfg[user].general.wallpaperconfig.selectedwallpapers;
  if (!sel) return null;
  const key = sel.Monitor0 ? 'Monitor0' : Object.keys(sel)[0];
  return key && sel[key] && sel[key].file ? path.normalize(sel[key].file) : null;
}

// A project folder's own description: { video, preview } (absolute paths where they exist).
function readProject(dir, file) {
  const out = { video: null, preview: null };
  let pj = null;
  try { pj = JSON.parse(fs.readFileSync(file || path.join(dir, 'project.json'), 'utf8').replace(/^﻿/, '')); } catch { /* no project.json */ }
  if (pj) {
    if (/^video$/i.test(pj.type) && pj.file && exists(path.join(dir, pj.file))) out.video = path.join(dir, pj.file);
    if (pj.preview && exists(path.join(dir, pj.preview))) out.preview = path.join(dir, pj.preview);
  }
  if (!out.preview) {
    for (const n of ['preview.gif', 'preview.jpg', 'preview.jpeg', 'preview.png']) if (exists(path.join(dir, n))) { out.preview = path.join(dir, n); break; }
  }
  return out;
}

let cache = { mtime: 0, file: '', result: null };
function wallpaperEngineChoice() {
  const cfgFile = findConfig();
  if (!cfgFile) return null;
  let mtime = 0;
  try { mtime = fs.statSync(cfgFile).mtimeMs; } catch { return null; }
  if (cache.mtime === mtime && cache.result !== undefined && cache.file) return cache.result;

  let result = null;
  let file = '';
  try {
    file = selectedFile(JSON.parse(fs.readFileSync(cfgFile, 'utf8').replace(/^﻿/, ''))) || '';
    if (file && exists(file)) {
      const dir = path.dirname(file);
      if (VIDEO.test(file)) {
        const p = readProject(dir);
        result = { kind: 'video', url: url(file), poster: p.preview ? url(p.preview) : null };
      } else if (IMAGE.test(file)) {
        result = { kind: 'image', url: url(file), poster: null };
      } else {
        // project.json / scene.pkg / web / application: play the video if it is one. The others are
        // drawn live by Wallpaper Engine and have no picture of their own to show (their preview is a
        // small, often square, cut): the overview captures the desktop itself ('live').
        const p = readProject(dir, /\.json$/i.test(file) ? file : undefined);
        if (p.video) result = { kind: 'video', url: url(p.video), poster: p.preview ? url(p.preview) : null };
        else result = { kind: 'live', url: 'live:' + file, poster: null };
      }
    }
  } catch (e) { console.error('wallpaper engine config', e.message); }
  cache = { mtime, file: file || 'none', result };
  return result;
}

async function current() {
  if (await weRunning()) {
    const w = wallpaperEngineChoice();
    if (w) return w;
  }
  const p = win32.wallpaperPath();
  return p && exists(p) ? { kind: 'image', url: url(p), poster: null } : null;
}

module.exports = { current };
