// Parts of the shell that need neither its windows nor Electron.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { makeTap, stamp, whyStartOpened, isLate, makeKeeper } = require('../src/supertap');

// The sign on the bar: behind a VPN or a virtual switch it is the real adapter that counts.
test('network: a tunnel over a cable is a cable', () => {
  const { kindOf } = require('../src/network');
  const ETHERNET = 6, WIFI = 71, TUNNEL = 53, MOBILE = 243;
  const kind = (type, hardware, ...links) => kindOf(type, hardware, () => links);
  assert.equal(kind(ETHERNET, true), 'ethernet');
  assert.equal(kind(WIFI, true), 'wifi');
  assert.equal(kind(MOBILE, true, 'wifi'), 'other');
  assert.equal(kind(TUNNEL, false, 'ethernet'), 'ethernet');
  assert.equal(kind(ETHERNET, false, 'wifi'), 'wifi', 'OpenVPN calls its adapter Ethernet');
  assert.equal(kind(TUNNEL, false, 'wifi', 'ethernet'), 'ethernet');
  assert.equal(kind(TUNNEL, false), 'other');
});

const WIN = 0x5b, L = 0x4c, E = 0x45, MASK = 0xe8;
// Feeds [vk, 'down' | 'up', ms since the last one] to the detector -> how many taps it saw.
function taps(events) {
  const isTap = makeTap(MASK);
  let now = 1000, n = 0;
  for (const [vk, what, after = 20] of events) { now += after; if (isTap(vk, what === 'down', what === 'up', now)) n++; }
  return n;
}

test('Win alone is a tap, also when it is held for a while', () => {
  assert.equal(taps([[WIN, 'down'], [WIN, 'up']]), 1);
  assert.equal(taps([[WIN, 'down'], [WIN, 'down', 1000], [WIN, 'down', 30], [WIN, 'down', 30], [WIN, 'up']]), 1);
});
test('Win+E is not a tap, and the next Win is one again', () => {
  assert.equal(taps([[WIN, 'down'], [E, 'down'], [E, 'up'], [WIN, 'up']]), 0);
  assert.equal(taps([[WIN, 'down'], [E, 'down'], [E, 'up'], [WIN, 'up'], [WIN, 'down'], [WIN, 'up']]), 1);
  assert.equal(taps([[WIN, 'down'], [WIN, 'down', 500], [E, 'down'], [WIN, 'up']]), 0);
});
test('after Win+L, whose release goes to the lock screen, the first Win is a tap', () => {
  assert.equal(taps([[WIN, 'down'], [L, 'down'], [WIN, 'down', 9000], [WIN, 'up']]), 1);
});
test('the key the hook injects itself does not count', () => {
  assert.equal(taps([[WIN, 'down'], [MASK, 'down'], [MASK, 'up'], [WIN, 'up']]), 1);
});

test('Start opened: by Ctrl+Esc it stays, by a Win the hook missed it does not', () => {
  const now = 1798450000000, at = (ms) => stamp(now - ms);
  assert.equal(whyStartOpened(now, at(60000), at(50)), 'asked');
  assert.equal(whyStartOpened(now, at(400), at(60000)), 'late');
  assert.equal(whyStartOpened(now, at(100), at(1000)), 'late'); // Esc, then Win
  assert.equal(whyStartOpened(now, at(60000), at(60000)), 'unseen');
  assert.equal(whyStartOpened(now, 0, 0), 'unseen'); // no key yet
  const wrap = 0x80000000 * 800 + 100; // the 31 bits start over between the press and Start
  assert.equal(whyStartOpened(wrap, stamp(wrap - 300), stamp(wrap - 90000)), 'late');
});

test('a late key has the hook set anew, not again at once', () => {
  const now = 1798450000000;
  assert.equal(isLate(31, now, 0), false); // the clock of the keys moves in steps of 16 ms
  assert.equal(isLate(422, now, 0), true);
  assert.equal(isLate(422, now, now - 3000), false);
  assert.equal(isLate(422, now, now - 6000), true);
  assert.equal(isLate(-20, now, 0), false);
  assert.equal(isLate(900000, now, 0), false); // a key without a time of its own
});
// What becomes of each key: 'x' swallowed, '-' as ever, 'w' let through to Windows; T a tap, a number a combo.
function kept(events, blocked = true) {
  let now = 1000, asked = 0, out = '';
  const keep = makeKeeper(() => { asked++; return blocked; });
  for (const [vk, what, after = 20] of events) {
    now += after;
    const r = keep(vk, what === 'down', what === 'up', now);
    out += !r ? '-' : r.through ? 'w' : 'x' + (r.tap ? 'T' : '') + (r.combo ? r.combo : '');
  }
  return out + ' ' + asked;
}
test('no keys taken from programs: Win is kept from Windows, and a tap is still told', () => {
  assert.equal(kept([[WIN, 'down'], [WIN, 'up']], false), '-- 1');
  assert.equal(kept([[WIN, 'down'], [WIN, 'down', 500], [WIN, 'down', 30], [WIN, 'up']], false), '---- 1');
  assert.equal(kept([[WIN, 'down'], [WIN, 'up', 90], [WIN, 'down', 90], [WIN, 'up', 90]]), 'xxTxxT 2');
});
test('no keys taken from programs: Win+E is told once and does not reach the program in front', () => {
  assert.equal(kept([[WIN, 'down'], [E, 'down'], [E, 'down', 500], [E, 'up'], [WIN, 'up'], [E, 'down'], [E, 'up']]), 'xx69xxx-- 1');
  assert.equal(kept([[WIN, 'down'], [0xa0, 'down'], [E, 'down'], [E, 'up'], [0xa0, 'up'], [WIN, 'up']]), 'x-x69x-x 1');
});
test('no keys taken from programs: Win held for long is let through, with all its combos', () => {
  assert.equal(kept([[WIN, 'down'], [WIN, 'down', 500], [WIN, 'down', 110], [E, 'down'], [E, 'up'], [WIN, 'up']]), 'xxw--w 1');
});
test('no keys taken from programs: after Win+L the password is typed as ever', () => {
  assert.equal(kept([[WIN, 'down'], [L, 'down'], [E, 'down', 5000], [E, 'up'], [WIN, 'down'], [WIN, 'up']]), 'xx76--xxT 2');
});

test('a slow job is not started twice, and only the newest wish is done after it', () => {
  const ran = [], ends = [];
  const wish = require('../src/latest')((v, done) => { ran.push(v); ends.push(done); });
  wish('a');
  wish('b');
  wish('c');
  assert.deepEqual(ran, ['a']);
  ends[0]();
  assert.deepEqual(ran, ['a', 'c']);
  ends[1]();
  assert.deepEqual(ran, ['a', 'c']);
  wish('d');
  assert.deepEqual(ran, ['a', 'c', 'd']);
});
test('keyboard layout: the flag of its country, two letters where there is none', () => {
  const { FLAGS, region, flag, mark } = require('../src/renderer/flags');
  assert.equal(region('ru-RU'), 'RU');
  assert.equal(region('sr-Latn-RS'), 'RS');
  assert.equal(region('uk'), 'UA');
  assert.match(flag('en-US'), /^<svg class="flag"/);
  assert.match(flag('ar-SA'), />AR</);
  assert.equal(mark('en-US', 'flag'), flag('en-US'));
  assert.match(mark('en-US', 'letters'), />EN</);
  assert.match(mark('ru-RU', 'letters'), />RU</);
  assert.match(flag('<b>'), />B<|>\?</); // nothing of it gets into the page as it is
  assert.match(flag(''), />\?</);
  for (const [k, body] of Object.entries(FLAGS)) assert.doesNotMatch(body, /NaN|undefined/, k);
});
test('keyboard layout: the hint styles its flag or letters only as its icon', () => {
  const { mark } = require('../src/renderer/flags');
  const read = (f) => require('fs').readFileSync(path.join(__dirname, '../src/renderer', f), 'utf8');
  const names = new Set(['flag', 'letters'].flatMap((look) => /class="([^"]*)"/.exec(mark('ru-RU', look))[1].split(' ')));
  const selectors = read('tip.css').replace(/\/\*[^]*?\*\//g, '').match(/[^{}]+(?=\{)/g).flatMap((s) => s.split(',')).map((s) => s.trim());
  // A name shared with the hint's own parts put their padding around the letters: "R" over "U".
  for (const s of selectors) for (const n of names) if (new RegExp('\\.' + n + '(?![\\w-])').test(s)) assert.match(s, /^\.tip \.ico /, s);
  for (const [, part] of read('tip.js').matchAll(/make\('([\w-]+)/g)) assert.ok(!names.has(part), part);
});
test('keyboard layout: the language counts, the keyboard only where Windows has no number for it', { skip: process.platform !== 'win32' }, () => {
  const { langId } = require('../src/layout');
  assert.equal(langId(0x04190419), 0x0419);
  assert.equal(langId(0x04090419), 0x0419); // Russian typed on a US keyboard: as Windows shows it
  assert.equal(langId(0x04192000), 0x0419); // ru-KZ
  assert.equal(langId(-0x0ffefbf7), 0x0409); // f0010409, sign-extended: US-International
});

test('a program with an icon of its own is told from one without', { skip: process.platform !== 'win32' }, () => {
  const win32 = require('../src/win32');
  assert.equal(win32.hasIcon('C:\\Windows\\explorer.exe'), true);
  assert.equal(win32.hasIcon('C:\\Windows\\System32\\ntdll.dll'), false);
  assert.equal(win32.hasIcon('C:\\no such file.exe'), false);
});

test('the desktop covers the screen, but is no game', { skip: process.platform !== 'win32' }, () => {
  const win32 = require('../src/win32');
  const desktop = (win32.desktopHost() || {}).hwnd;
  if (!desktop) return; // no desktop here (a build machine)
  assert.equal(win32.looksLikeGame(desktop), false);
  assert.equal(win32.looksLikeGame(0), false);
});

test('processes: this one is found, with its file and command line', { skip: process.platform !== 'win32' }, () => {
  const processes = require('../src/processes');
  const me = processes.byName([path.basename(process.execPath).toLowerCase()]).find((p) => p.pid === process.pid);
  assert.ok(me);
  const d = processes.details(process.pid);
  assert.equal(d.exe.toLowerCase(), process.execPath.toLowerCase());
  assert.match(d.commandLine, /shell\.test\.js|--test/);
  assert.equal(processes.details(4), null); // System: not ours to look into
  assert.deepEqual(processes.byName(['no such program.exe']), []);
});

test('end task: the program with its helpers, not what else it started', () => {
  const { family, canEnd } = require('../src/processes');
  const p = (pid, parent, name) => ({ pid, parent, name });
  assert.deepEqual(family(10, [p(10, 1, 'Discord.exe'), p(11, 10, 'Discord.exe'), p(12, 11, 'Discord.exe'), p(20, 1, 'Discord.exe')]), [10, 11, 12]);
  assert.deepEqual(family(31, [p(30, 1, 'steam.exe'), p(31, 30, 'steamwebhelper.exe'), p(32, 31, 'steamwebhelper.exe')]), [30, 31, 32]);
  assert.deepEqual(family(5, [p(5, 6, 'a.exe'), p(6, 5, 'a.exe')]), [5, 6]); // reused numbers: no endless loop
  assert.deepEqual(family(99, []), []);
  assert.equal(canEnd('C:\\Windows\\explorer.exe'), false);
  assert.equal(canEnd(process.execPath), false);
  assert.equal(canEnd(null), false);
  assert.equal(canEnd('C:\\Apps\\Discord.exe'), true);
});
test('end task: a running program ends', { skip: process.platform !== 'win32' }, async () => {
  const { spawn } = require('child_process');
  const processes = require('../src/processes');
  const child = spawn('ping.exe', ['-n', '30', '127.0.0.1'], { stdio: 'ignore', windowsHide: true });
  const exited = new Promise((r) => child.once('exit', r));
  await new Promise((r) => child.once('spawn', r));
  assert.equal(processes.end(processes.details(child.pid).exe, child.pid), true);
  assert.equal(await exited, 1);
});
test('live previews: the pictures lie side by side without touching', () => {
  const { pack } = require('../src/live-previews');
  const items = [[900, 500], [900, 480], [640, 700], [300, 200], [1800, 1000]].map(([w, h], id) => ({ id, w, h }));
  const { width, height, at } = pack(items);
  const all = [...at.values()];
  assert.equal(all.length, items.length);
  for (const [i, a] of all.entries()) {
    assert.ok(a.x >= 0 && a.y >= 0 && a.x + a.w <= width && a.y + a.h <= height);
    for (const b of all.slice(i + 1)) assert.ok(a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y);
  }
});
test('Alt+Tab: opens, moves, closes, and leaves other keys alone', () => {
  const { makeAltTab, VK } = require('../src/alttab');
  const f = makeAltTab();
  let open = false, now = 0;
  const key = (vk, how, more = {}) => {
    const r = f({ vk, down: how === 'down', up: how === 'up', alt: true, ctrl: false, win: false, shift: false, open, now: now += 200, ...more });
    if (r) open = r.open;
    return r;
  };
  assert.equal(key(VK.TAB, 'down', { alt: false }), null); // an ordinary Tab
  assert.equal(key(VK.TAB, 'down', { ctrl: true }), null); // Windows' own
  assert.equal(key(VK.ESC, 'down'), null);
  assert.deepEqual(key(VK.TAB, 'down'), { swallow: true, say: 'next', open: true, mask: true });
  assert.equal(key(VK.TAB, 'down', { now: now + 20 }).say, undefined); // repeated too fast
  assert.equal(key(VK.TAB, 'up').swallow, true);
  assert.equal(key(VK.TAB, 'down', { shift: true }).say, 'prev');
  assert.equal(key(VK.DOWN, 'down').say, 'down');
  assert.deepEqual(key(0x44, 'down'), { swallow: true, say: undefined, open: true }); // Alt+D is not for the program below
  for (const vk of [0x10, 0xa2, 0x2c, 0xaf, 0xe8]) assert.equal(key(vk, 'down'), null); // Shift, Ctrl, Print Screen, volume, the mask
  for (const vk of [VK.DELETE, VK.W, VK.F4]) {
    assert.deepEqual(key(vk, 'down'), { swallow: true, say: 'shut', open: true });
    assert.deepEqual(key(vk, 'down'), { swallow: true, say: undefined, open: true }); // held down: one window, not all of them
    assert.equal(key(vk, 'up'), null);
    assert.equal(key(vk, 'down').say, 'shut'); // pressed again
    key(vk, 'up');
  }
  assert.deepEqual(key(0xa4, 'up'), { say: 'commit', open: false }); // Alt itself goes on to the app
  assert.equal(key(0xa4, 'up'), null);
  key(VK.TAB, 'down');
  assert.deepEqual(key(VK.ESC, 'down'), { swallow: true, say: 'cancel', open: false });
  assert.equal(key(0xa4, 'up'), null); // cancelled: nothing is chosen
  key(VK.TAB, 'down');
  assert.deepEqual(key(0x41, 'down', { alt: false }), { say: 'commit', open: false }); // Alt was let go unseen: typing goes on
  key(VK.TAB, 'down');
  assert.deepEqual(key(VK.ENTER, 'down'), { swallow: true, say: 'commit', open: false });
});
test('player: shows what plays, not what was paused long ago', () => {
  const { pick } = require('../src/media-pick');
  const s = (app, status) => ({ app, status });
  assert.equal(pick([], -1, ''), -1);
  assert.equal(pick([s('a', 'closed'), s('b', 'stopped')], 0, ''), -1);
  assert.equal(pick([s('a', 'paused'), s('b', 'playing')], 0, ''), 1);
  assert.equal(pick([s('a', 'playing'), s('b', 'playing')], 1, ''), 1); // Windows' choice
  assert.equal(pick([s('a', 'paused'), s('b', 'paused')], 1, ''), 1);
  assert.equal(pick([s('a', 'stopped'), s('b', 'paused')], 0, ''), 1);
  assert.equal(pick([s('a', 'paused'), s('b', 'playing')], 1, 'a'), 0); // just paused here
  assert.equal(pick([s('a', 'closed'), s('b', 'playing')], 1, 'a'), 1); // and gone
});
test('Alt+Tab: windows in the order they were used, minimized ones last', () => {
  const { order } = require('../src/alttab');
  const w = (hwnd, minimized = false) => ({ hwnd, minimized });
  const list = [w(9), w(1), w(2), w(3), w(4, true), w(5)];
  assert.deepEqual(order(list, [4, 3, 1, 2], 1).map((x) => x.hwnd), [1, 3, 2, 9, 5, 4]);
  assert.deepEqual(order(list, [], 0).map((x) => x.hwnd), [9, 1, 2, 3, 5, 4]);
});
test('workspaces: always one empty at the end, emptied ones go once they are left', () => {
  const { tidy } = require('../src/workspaces');
  const plan = (ids, current, used) => tidy([...ids], current, new Set(used));
  assert.deepEqual(plan('a', 'a', 'a'), { remove: [], add: true });     // the first window: a spare one is made
  assert.deepEqual(plan('ab', 'a', 'a'), { remove: [], add: false });
  assert.deepEqual(plan('ab', 'b', 'ab'), { remove: [], add: true });   // a window opened on the spare one
  assert.deepEqual(plan('abc', 'c', 'a'), { remove: ['b'], add: false }); // left behind empty
  assert.deepEqual(plan('abc', 'b', 'a'), { remove: ['c'], add: false }); // emptied, still on screen: it is the spare one
  assert.deepEqual(plan('abc', 'a', 'bc'), { remove: [], add: true });  // empty, but on screen
  assert.deepEqual(plan('a', 'a', ''), { remove: [], add: false });
  assert.deepEqual(plan('ab', 'a', ''), { remove: ['b'], add: false });
});

test('a picture of the screen: black but for a sign in the middle is one, all black is none', { skip: process.platform !== 'win32' }, () => {
  const win32 = require('../src/win32');
  const W = 1920, H = 1080, black = () => Buffer.alloc(W * H * 4);
  const light = (px, x0, y0, w, h) => { for (let y = y0; y < y0 + h; y++) px.fill(0xff, (y * W + x0) * 4, (y * W + x0 + w) * 4); return px; };
  const { finishBitmap, LIT_ON_SCREEN } = win32;
  assert.equal(finishBitmap(black(), false, LIT_ON_SCREEN), false);
  assert.equal(finishBitmap(light(black(), 890, 520, 140, 40), false, LIT_ON_SCREEN), true); // CS2 while it starts
  // What an app that draws nothing gives of itself: black with a frame one pixel wide.
  const frame = light(light(black(), 0, 0, W, 1), 0, H - 1, W, 1);
  for (let y = 0; y < H; y++) { light(frame, 0, y, 1, 1); light(frame, W - 1, y, 1, 1); }
  assert.equal(finishBitmap(frame), false);
});
