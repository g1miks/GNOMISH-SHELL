// Makes the pictures of the README: the shell's own pages, filled with sample data (made-up apps, windows,
// music), so nothing of the computer they are made on gets into them.
// Usage: npm run screenshots   (writes docs/images/*.png)
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const prefs = require('../src/prefs');

app.setPath('userData', path.join(os.tmpdir(), 'gnomish-screenshots'));
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('force-device-scale-factor', '1');
const root = path.join(__dirname, '..');
const out = path.join(root, 'docs', 'images');
const BAR = 32, W = 1920, H = 1080;

// ---------------------------------------------------------------- sample data
const svgUrl = (s) => 'data:image/svg+xml;base64,' + Buffer.from(s).toString('base64');
const icon = (a, b, glyph) => svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect x="4" y="4" width="56" height="56" rx="14" fill="url(#g)"/><g fill="none" stroke="#fff" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round">${glyph}</g></svg>`);
const APPS = [
  ['files', 'Files', '#62a0ea', '#1c71d8', '<path d="M16 23a3 3 0 0 1 3-3h8l4 4h14a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H19a3 3 0 0 1-3-3z"/>'],
  ['browser', 'Browser', '#57c7d4', '#1b7f93', '<circle cx="32" cy="32" r="15"/><path d="M17 32h30M32 17c5 4 7 9 7 15s-2 11-7 15c-5-4-7-9-7-15s2-11 7-15z"/>'],
  ['code', 'Code Editor', '#5e5c64', '#3d3846', '<path d="m25 24-8 8 8 8M39 24l8 8-8 8"/>'],
  ['music', 'Music', '#f66151', '#c01c28', '<circle cx="24" cy="42" r="5"/><path d="M29 42V21l15-3v20"/><circle cx="39" cy="38" r="5"/>'],
  ['mail', 'Mail', '#99c1f1', '#3584e4', '<rect x="16" y="20" width="32" height="24" rx="3"/><path d="m17 23 15 11 15-11"/>'],
  ['notes', 'Notes', '#f9d64a', '#e5a50a', '<path d="M22 22h20M22 32h20M22 42h12"/>'],
  ['terminal', 'Terminal', '#3d3846', '#241f31', '<path d="m20 24 8 8-8 8M34 42h11"/>'],
  ['photos', 'Photos', '#dc8add', '#9141ac', '<rect x="16" y="18" width="32" height="28" rx="3"/><path d="m17 41 10-10 7 7 4-4 9 8"/><circle cx="39" cy="26" r="2.5"/>'],
  ['calendar', 'Calendar', '#8ff0a4', '#26a269', '<rect x="17" y="19" width="30" height="28" rx="3"/><path d="M17 28h30M25 15v7M39 15v7"/>'],
  ['calculator', 'Calculator', '#c0bfbc', '#77767b', '<path d="M22 24h8M26 20v8M36 24h8M23 37l6 6M29 37l-6 6M36 38h8M36 43h8"/>'],
  ['maps', 'Maps', '#57e389', '#2ec27e', '<path d="M32 48s12-11 12-19a12 12 0 0 0-24 0c0 8 12 19 12 19z"/><circle cx="32" cy="29" r="4"/>'],
  ['weather', 'Weather', '#99c1f1', '#62a0ea', '<path d="M23 43h19a8 8 0 0 0 0-16 11 11 0 0 0-21 3 7 7 0 0 0 2 13z"/>'],
  ['video', 'Videos', '#c061cb', '#813d9c', '<path d="M26 21v22l18-11z"/>'],
  ['chat', 'Messages', '#33d17a', '#1f8f55', '<path d="M18 21h28v19H30l-8 7v-7h-4z"/>'],
  ['draw', 'Drawing', '#ffbe6f', '#e66100', '<path d="m20 44 3-10 17-17 7 7-17 17z"/>'],
  ['books', 'Books', '#cdab8f', '#865e3c', '<path d="M32 23c-4-3-9-4-15-3v23c6-1 11 0 15 3 4-3 9-4 15-3V20c-6-1-11 0-15 3zM32 23v23"/>'],
  ['tasks', 'Tasks', '#3584e4', '#1a5fb4', '<path d="m18 25 3 3 6-6M18 40l3 3 6-6M33 26h13M33 41h13"/>'],
  ['camera', 'Camera', '#9a9996', '#5e5c64', '<path d="M16 25h8l3-5h10l3 5h8v20H16z"/><circle cx="32" cy="34" r="6"/>'],
  ['clocks', 'Clocks', '#77767b', '#3d3846', '<circle cx="32" cy="32" r="15"/><path d="M32 23v9l6 4"/>'],
  ['recorder', 'Recorder', '#f66151', '#a51d2d', '<rect x="27" y="16" width="10" height="19" rx="5"/><path d="M20 31a12 12 0 0 0 24 0M32 43v5"/>'],
  ['contacts', 'Contacts', '#ffa348', '#c64600', '<circle cx="32" cy="26" r="7"/><path d="M19 46c1-8 6-11 13-11s12 3 13 11"/>'],
  ['translate', 'Translator', '#62a0ea', '#613583', '<path d="M17 22h16M25 18v4M30 22c-2 7-6 12-12 15M21 28c3 5 7 8 11 9M34 46l7-17 7 17M36.500 41h9"/>'],
  ['games', 'Games', '#9141ac', '#613583', '<rect x="14" y="23" width="36" height="20" rx="10"/><path d="M24 29v8M20 33h8M39 31h.1M43 35h.1"/>'],
  ['settings', 'Settings', '#deddda', '#77767b', '<path d="M18 23h16M42 23h4M18 41h4M30 41h16"/><circle cx="38" cy="23" r="4"/><circle cx="26" cy="41" r="4"/>'],
].map(([id, name, a, b, glyph]) => ({ id, name, exe: `C:\\Sample\\${id}.exe`, aumid: null, icon: icon(a, b, glyph) }));
const iconOf = (key) => { const a = APPS.find((x) => x.id === key || x.exe.toLowerCase() === String(key).toLowerCase()); return a ? a.icon : null; };

const WALL = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 1920 1080"><defs><linearGradient id="s" x1="0" y1="0" x2="0.35" y2="1"><stop offset="0" stop-color="#241f52"/><stop offset=".5" stop-color="#7a3f8f"/><stop offset="1" stop-color="#e8835b"/></linearGradient><radialGradient id="u" cx=".7" cy=".58" r=".4"><stop offset="0" stop-color="#ffd9a0" stop-opacity=".9"/><stop offset="1" stop-color="#ffd9a0" stop-opacity="0"/></radialGradient></defs><rect width="1920" height="1080" fill="url(#s)"/><rect width="1920" height="1080" fill="url(#u)"/><circle cx="1345" cy="610" r="74" fill="#ffe9c4"/><path d="M0 760 260 590l190 130 250-230 300 260 210-120 270 190 440-260v720H0z" fill="#5d3577" opacity=".75"/><path d="M0 880l330-170 270 150 330-190 360 220 300-130 330 120v200H0z" fill="#3a2559"/><path d="M0 980l420-90 460 80 520-110 520 90v130H0z" fill="#1f1738"/></svg>`;

// A made-up window, drawn: a title bar and some content.
function drawn(w, h, title, dark, body) {
  const bg = dark ? '#242428' : '#fafafa', head = dark ? '#303035' : '#ebebeb', fg = dark ? '#fff' : '#2e2e33';
  return svgUrl(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Segoe UI, sans-serif"><rect width="${w}" height="${h}" fill="${bg}"/>${body}<rect width="${w}" height="46" fill="${head}"/><text x="${w / 2}" y="29" font-size="16" font-weight="600" fill="${fg}" text-anchor="middle">${title}</text><circle cx="${w - 26}" cy="23" r="11" fill="${fg}" opacity=".12"/><path d="m${w - 30} 19 8 8m0-8-8 8" stroke="${fg}" stroke-width="1.6"/></svg>`);
}
const box = (x, y, w, h, fill, r = 8, o = 1) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" opacity="${o}"/>`;
const line = (x, y, s, size, fill, weight = 400) => `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}">${s}</text>`;
function filesBody() {
  let s = box(0, 46, 230, 600, '#ebebeb', 0);
  ['Home', 'Documents', 'Downloads', 'Music', 'Pictures', 'Videos'].forEach((n, k) => { if (k === 1) s += box(10, 64 + k * 42, 210, 36, '#d5d5d8'); s += line(56, 87 + k * 42, n, 15, '#2e2e33') + box(24, 73 + k * 42, 18, 16, '#77767b', 4); });
  ['Projects', 'Reports', 'Studies', 'Travel', 'Recipes', 'Photos', 'Drafts', 'Archive'].forEach((n, k) => { const x = 280 + (k % 4) * 170, y = 100 + Math.floor(k / 4) * 190; s += box(x, y, 50, 24, '#438de6', 8) + box(x, y + 10, 110, 82, '#62a0ea', 10) + `<text x="${x + 55}" y="${y + 122}" font-size="15" fill="#2e2e33" text-anchor="middle">${n}</text>`; });
  return s;
}
function codeBody() {
  const colours = ['#c061cb', '#62a0ea', '#8ff0a4', '#f9f06b', '#ffa348', '#9a9996'];
  let s = box(0, 46, 210, 700, '#1d1d20', 0);
  for (let k = 0; k < 11; k++) s += box(26 + (k % 3) * 14, 74 + k * 34, 90 + ((k * 37) % 50), 10, '#77767b', 5, 0.6);
  for (let k = 0; k < 19; k++) { let x = 260 + [0, 1, 2, 2, 1, 0, 0, 1, 2, 3, 3, 2, 1, 0, 0, 1, 1, 2, 0][k] * 28; if (k === 6 || k === 13) continue; for (let i = 0; i < 2 + (k * 7) % 4; i++) { const len = 40 + ((k * 53 + i * 71) % 110); s += box(x, 76 + k * 30, len, 11, colours[(k + i * 2) % 6], 5, 0.85); x += len + 14; } }
  return s;
}
const browserBody = () => box(200, 62, 700, 34, '#dedee2', 17) + line(440, 85, 'example.org', 15, '#5e5c64') + `<image href="${svgUrl(WALL.replace('viewBox="0 0 1920 1080"', 'viewBox="0 330 1920 576"').replace('height="1080"', 'height="576"'))}" x="0" y="112" width="1100" height="330" preserveAspectRatio="xMidYMid slice"/>` + line(70, 250, 'Mountains at dawn', 46, '#fff', 700) + line(70, 292, 'A route for the weekend', 22, '#fff') + [0, 1, 2].map((k) => box(70 + k * 330, 474, 300, 150, ['#dbe8fb', '#f5e3f7', '#fdebd9'][k], 12) + box(92 + k * 330, 500, 150, 14, '#5e5c64', 7, 0.7) + box(92 + k * 330, 530, 240, 10, '#9a9996', 5, 0.7) + box(92 + k * 330, 552, 200, 10, '#9a9996', 5, 0.7)).join('');
const notesBody = () => box(0, 46, 190, 560, '#2b2b30', 0) + [0, 1, 2, 3].map((k) => box(12, 62 + k * 66, 166, 56, k ? '#2b2b30' : '#45454b', 8) + box(26, 78 + k * 66, 100, 9, '#deddda', 4, 0.8) + box(26, 96 + k * 66, 130, 7, '#9a9996', 3, 0.6)).join('') + line(230, 104, 'Shopping list', 26, '#fff', 700) + ['Coffee', 'Bread', 'Apples', 'Cheese', 'Tea'].map((n, k) => `<rect x="230" y="${132 + k * 42}" width="20" height="20" rx="5" fill="none" stroke="#9a9996" stroke-width="2"/>` + line(266, 148 + k * 42, n, 18, '#deddda')).join('');
const musicBody = () => [0, 1, 2, 3, 4, 5, 6, 7].map((k) => box(40 + (k % 4) * 215, 80 + Math.floor(k / 4) * 230, 185, 150, ['#c01c28', '#613583', '#1c71d8', '#26a269', '#e66100', '#865e3c', '#1b7f93', '#e5a50a'][k], 12) + box(40 + (k % 4) * 215, 244 + Math.floor(k / 4) * 230, 120, 10, '#deddda', 5, 0.8) + box(40 + (k % 4) * 215, 262 + Math.floor(k / 4) * 230, 80, 8, '#9a9996', 4, 0.6)).join('');
const mailBody = () => box(0, 46, 260, 660, '#ebebeb', 0) + [0, 1, 2, 3, 4, 5].map((k) => box(12, 62 + k * 84, 236, 72, k ? '#f6f6f6' : '#cfe0f7', 8) + box(28, 80 + k * 84, 110, 10, '#2e2e33', 5, 0.7) + box(28, 100 + k * 84, 190, 8, '#77767b', 4, 0.6)).join('') + box(300, 84, 260, 18, '#2e2e33', 9, 0.8) + [0, 1, 2, 3, 4, 5, 6].map((k) => box(300, 134 + k * 30, 420 - ((k * 61) % 150), 10, '#77767b', 5, 0.5)).join('');
const DESKS = { ids: ['one', 'two', 'three'], current: 'one' }; // the last one empty
const WINDOWS = [
  { app: 'browser', title: 'Mountains at dawn — Browser', x: 80, y: 60, w: 1100, h: 660, dark: false, body: browserBody },
  { app: 'code', title: 'main.js — Code Editor', x: 700, y: 200, w: 1080, h: 680, dark: true, body: codeBody },
  { app: 'files', title: 'Documents', x: 140, y: 380, w: 980, h: 560, dark: false, body: filesBody },
  { app: 'notes', title: 'Notes', x: 1120, y: 90, w: 640, h: 440, dark: true, body: notesBody },
  { app: 'music', title: 'Music', x: 120, y: 120, w: 920, h: 600, dark: true, body: musicBody, desk: 'two' },
  { app: 'mail', title: 'Mail', x: 980, y: 300, w: 800, h: 600, dark: false, body: mailBody, desk: 'two' },
].map((v, k) => ({ hwnd: k + 1, desk: v.desk || DESKS.current, at: { x: v.x / W, y: (v.y + BAR) / H, w: v.w / W, h: v.h / H }, title: v.title, exe: APPS.find((a) => a.id === v.app).exe, icon: iconOf(v.app), minimized: false, rect: { x: v.x, y: v.y, w: v.w, h: v.h }, thumb: { url: drawn(v.w, v.h, v.title.split(' — ')[0], v.dark, v.body()), w: v.w, h: v.h } }));

const cover = svgUrl(WALL.replace(`width="${W}" height="${H}" viewBox="0 0 1920 1080"`, 'width="300" height="300" viewBox="900 180 800 800"'));
const media = { status: 'playing', app: 'Music', title: 'Mountain Sunrise', artist: 'Sample Artist', art: cover, artKey: 'sample', duration: 214, position: 87, updated: Date.now(), canPlayPause: true, canPrev: true, canNext: true };
const notes = { access: 'allowed', items: [
  { id: '1', app: 'Mail', appId: 'mail', title: 'Anna', body: 'The meeting is moved to 15:00', time: Date.now() - 4 * 60000 },
  { id: '2', app: 'Calendar', appId: 'calendar', title: 'In 30 minutes', body: 'Project call', time: Date.now() - 26 * 60000 },
] };
const mic = { available: true, muted: false, users: [] };
let look = { ...prefs.DEFAULTS, clockWeekday: true };
const devices = [{ id: 'a', name: 'Headphones', detail: 'Wireless', kind: 'headphones', current: true }, { id: 'b', name: 'Speakers', detail: '', kind: 'speakers', current: false }];
const wifiNet = (id, name, signal, o) => ({ id, name, signal, secured: true, kind: 'password', connected: false, saved: false, ...o });
const wifi = { on: true, state: 'connected', name: 'Home', denied: false, joining: null, networks: [wifiNet('1', 'Home', 92, { connected: true, saved: true }), wifiNet('2', 'Office', 55, { saved: true }), wifiNet('3', 'Neighbours', 78), wifiNet('4', 'Coffee shop', 48, { kind: 'open', secured: false }), wifiNet('5', 'Library', 20)] };
const ANSWERS = {
  'wifi:state': () => wifi,
  'prefs:get': () => prefs.forPage(look), 'prefs:set': (_e, p) => { look = { ...look, ...p }; return prefs.forPage(look); },
  'apps:list': () => APPS.map(({ icon: _i, ...a }) => a), 'apps:icon': (_e, id) => iconOf(id), 'favorites:get': () => ['browser', 'files', 'code', 'music', 'mail', 'notes', 'terminal'],
  'wallpaper:get': () => ({ kind: 'image', url: svgUrl(WALL), poster: null }), 'net:get': () => ({ kind: 'wifi', name: 'Network' }), 'volume:get': () => ({ on: true }), 'mic:get': () => mic, 'mic:devices': () => ({ devices: [], mic }),
  'layout:get': () => ({ list: ['en-US', 'ru-RU'], at: 0 }), 'layout:next': () => null,
  'desks:get': () => ({ n: DESKS.ids.length, at: DESKS.ids.indexOf(DESKS.current) }),
  'battery:get': () => ({ mouse: { name: 'Mouse', level: 80, charging: false, off: false }, headset: { name: 'Headphones', level: 65, charging: false, off: false } }), 'audio:devices': () => devices,
  'programs:list': () => [['music', 0.7], ['browser', 1], ['games', 0.35]].map(([id, level]) => ({ key: id, name: APPS.find((a) => a.id === id).name, level, muted: false })), 'programs:icon': (_e, key) => iconOf(key),
  'center:info': () => ({ setupMode: false, uninstallRequested: false, sandbox: false, version: require('../package.json').version, installed: { version: require('../package.json').version, dir: 'C:\\Users\\User\\AppData\\Local\\Programs\\Gnomish Shell' }, target: '', shellRunning: true, autostart: true, desktopShortcut: true, accents: prefs.ACCENTS, defaults: prefs.DEFAULTS, recordings: 'C:\\Users\\User\\Videos\\Screen Recordings', reducedMotion: false }),
};
for (const ch of ['overview:toggle', 'overview:show', 'overview:hide', 'overview:slots', 'windows:activate', 'windows:close', 'windows:end', 'apps:launch', 'apps:hide', 'favorites:set', 'wallpaper:geometry', 'popover:open', 'popover:close', 'popover:resize', 'system:action', 'tray:toggle', 'volume:set', 'volume:mute', 'audio:select', 'mic:mute', 'mic:select', 'programs:set', 'media:control', 'notifications:icon', 'notifications:clear', 'renderer:ready', 'rec:toggle', 'rec:state', 'center:window', 'center:open', 'desks:go', 'desks:move', 'desks:step', 'overview:live']) ANSWERS[ch] = () => null;
for (const [ch, fn] of Object.entries(ANSWERS)) ipcMain.handle(ch, fn);

// ---------------------------------------------------------------- pages and pictures
const js = (win, code) => win.webContents.executeJavaScript(code);
async function until(win, code, what) {
  for (const t = Date.now(); Date.now() - t < 10000;) { if (await js(win, code)) return; await new Promise((r) => setTimeout(r, 30)); }
  throw new Error('Waited too long: ' + (what || code));
}
async function page(file, width, height, preload) {
  const win = new BrowserWindow({ x: -12000, y: 0, width, height, show: false, frame: false, transparent: true, focusable: false, skipTaskbar: true, enableLargerThanScreen: true, webPreferences: { preload: preload && path.join(root, preload), backgroundThrottling: false } });
  win.webContents.on('console-message', (e) => { if (e.level === 'error') { console.error(path.basename(file) + ': ' + e.message); process.exitCode = 1; } });
  win.webContents.debugger.attach('1.3');
  await win.loadFile(file);
  await size(win, width, height);
  win.showInactive();
  return win;
}
const cdp = (win, method, params) => win.webContents.debugger.sendCommand(method, params);
const size = (win, width, height) => cdp(win, 'Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false, screenWidth: W, screenHeight: H });
async function picture(win) { // once everything stands still, see-through where the page is
  await js(win, 'Promise.all(document.getAnimations().filter((a) => a.effect.getTiming().iterations !== Infinity).map((a) => a.finished.catch(() => {}))).then(() => 1)');
  await cdp(win, 'Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } });
  return (await cdp(win, 'Page.captureScreenshot', { format: 'png' })).data;
}
const layer = (data, x, y, style = '') => `<img src="${data.startsWith('data:') ? data : 'data:image/png;base64,' + data}" style="position:absolute;left:${x}px;top:${y}px;${style}">`;
let easel = null;
async function save(name, width, height, ...layers) { // layers put together into one picture
  if (!easel) easel = await page(path.join(__dirname, 'blank.html'), width, height);
  await size(easel, width, height);
  await js(easel, `document.body.innerHTML = ${JSON.stringify(layers.join(''))}; Promise.all([...document.images].map((i) => i.decode())).then(() => 1)`);
  const png = Buffer.from(await picture(easel), 'base64');
  fs.writeFileSync(path.join(out, name + '.png'), png);
  console.log(`${name}.png  ${width}x${height}  ${Math.round(png.length / 1024)} KB`);
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const R = (f) => path.join(root, 'src', 'renderer', f);
  const bar = await page(R('topbar.html'), W, BAR, 'src/preload.js');
  await until(bar, `!document.querySelector('#charge-mouse').hidden && !document.querySelector('#charge-headset').hidden`);
  const wall = svgUrl(WALL);

  const ov = await page(R('overview.html'), W, H - BAR, 'src/preload.js');
  ov.webContents.send('apps:ready');
  ov.webContents.send('overview:open', { windows: WINDOWS.map(({ thumb: _t, ...w }) => w), thumbs: Object.fromEntries(WINDOWS.map((w) => [w.hwnd, w.thumb])), desks: DESKS, mode: 'windows', token: 1, place: await js(ov, `({ monitorX: screenX, monitorY: screenY - ${BAR}, width: innerWidth, height: innerHeight })`) });
  await until(ov, `document.querySelectorAll('#windows img.thumb').length === ${WINDOWS.filter((w) => w.desk === DESKS.current).length} && document.querySelectorAll('#dash-apps .dash-item').length >= 7 && !!pendingStart`, 'the overview laid out');
  ov.webContents.send('overview:shown');
  await until(ov, `document.body.classList.contains('settled')`, 'the previews landed');
  bar.webContents.send('overview:state', true);
  await js(bar, 'new Promise((r) => setTimeout(r, 300))'); // the workspace button widens
  const openBar = await picture(bar);
  await save('overview', W, H, layer(await picture(ov), 0, BAR), layer(openBar, 0, 0));
  ov.webContents.send('overview:mode', 'apps');
  await until(ov, `state.mode === 'apps' && document.querySelectorAll('.page .app img').length >= ${APPS.length}`, 'the app grid');
  await js(ov, 'new Promise((r) => setTimeout(r, 900))'); // the icons come in one after another
  await save('apps', W, H, layer(await picture(ov), 0, BAR), layer(openBar, 0, 0));
  bar.webContents.send('overview:state', false);
  await js(bar, 'new Promise((r) => setTimeout(r, 300))');
  const plainBar = await picture(bar);

  const menu = await page(R('popover.html'), 640, 700, 'src/preload.js');
  const open = async (kind) => {
    menu.webContents.send('popover:show', { kind, wifi: true, taskbarHidden: true, darkStyle: true, focusOnHover: false, volume: { level: 0.62, muted: false }, media: { ...media, updated: Date.now() }, notifications: notes, token: 1 });
    const card = kind === 'calendar' ? '#calendar-panel' : '#quick-panel';
    await until(menu, `!document.querySelector('${card}').hidden`);
    menu.webContents.send('popover:shown');
    await until(menu, `document.querySelector('${card}').classList.contains('shown')`);
  };
  const desk = (shift, width, height, shot) => [layer(wall, -shift, 0), layer(plainBar, -shift, 0), layer(shot, 0, BAR, `width:${width}px;height:${height - BAR}px`)];
  const menuPicture = async (name, width, height, centred) => {
    await size(menu, width, height - BAR);
    await js(menu, 'new Promise((r) => setTimeout(r, 120))');
    await save(name, width, height, ...desk(centred ? (W - width) / 2 : W - width, width, height, await picture(menu)));
  };
  await size(menu, 640, 700);
  await open('calendar');
  await until(menu, `document.querySelector('#media-wrap').classList.contains('open') && document.querySelectorAll('.notif img').length === 2`, 'the player and the notifications');
  await js(menu, 'new Promise((r) => setTimeout(r, 800))'); // the player unfolds
  await menuPicture('calendar', 660, 650, true);
  await size(menu, 400, 700);
  await open('quick');
  await menuPicture('quick-settings', 400, 360, false);
  await js(menu, `document.querySelector('#t-wifi').click()`);
  await until(menu, `!document.querySelector('#wifi-menu').hidden && document.querySelectorAll('.net').length === 5`, 'the networks');
  await js(menu, 'new Promise((r) => setTimeout(r, 700))');
  await menuPicture('wifi', 400, 470, false);
  await js(menu, `document.querySelector('#wifi-back').click(); new Promise((r) => setTimeout(r, 500))`);
  await js(menu, `document.querySelector('#qs-vol').click()`);
  await until(menu, `!document.querySelector('#audio-menu').hidden && document.querySelectorAll('.program img').length === 3`, 'the sound menu');
  await js(menu, 'new Promise((r) => setTimeout(r, 600))');
  await menuPicture('sound', 400, 360, false);

  const center = await page(path.join(root, 'src', 'center', 'index.html'), 1000, 680, 'src/center/preload.js');
  await until(center, `!document.querySelector('#app').classList.contains('booting') && !!document.querySelector('.tile')`);
  for (const id of ['appearance', 'panel']) {
    await js(center, `showPage('${id}'); 1`);
    await until(center, `document.querySelectorAll('#pages > .page').length === 1 && document.querySelector('#pages > .page').dataset.page === '${id}'`);
    await save('center-' + id, 1000, 680, layer(await picture(center), 0, 0));
  }
}
setTimeout(() => { console.error('Took too long'); app.exit(2); }, 90000);
app.on('window-all-closed', () => {});
app.whenReady().then(main).then(() => app.exit(process.exitCode || 0), (e) => { console.error(e); app.exit(1); });
