// What the shell looks at and does away from its main thread.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeCornerWatch } = require('../src/corner');

const MAIN = { id: 'main', left: 0, top: 0, right: 1920, bottom: 1080, away: false, open: false };
function corner() {
  const t = { at: { x: 500, y: 500 }, time: 10000, held: false, put: [] };
  const w = makeCornerWatch({ at: () => t.at, put: (x, y) => { t.put.push([x, y]); t.at = { x, y }; }, held: () => t.held, now: () => t.time });
  t.go = (x, y, mons = [MAIN]) => { t.at = { x, y }; t.time += 30; return w.look(mons); };
  t.reset = w.reset;
  return t;
}

test('hot corner: once for each time the pointer comes into it', () => {
  const t = corner();
  t.go(300, 300);
  assert.equal(t.go(1, 1), 'main');
  assert.equal(t.go(0, 0), null);
  assert.equal(t.go(0, 0), null);
  t.go(400, 400);
  assert.equal(t.go(2, 2), null, 'back within a moment: a slip of the hand');
  t.time += 1000;
  t.go(400, 400);
  assert.equal(t.go(2, 2), 'main');
});

test('hot corner: not with something dragged, not over a game, not when it was in the corner from the start', () => {
  const t = corner();
  t.go(300, 300);
  t.held = true;
  assert.equal(t.go(1, 1), null);
  t.held = false;
  assert.equal(t.go(1, 0), 'main', 'let go there');
  const g = corner();
  g.go(300, 300);
  assert.equal(g.go(1, 1, [{ ...MAIN, away: true }]), null);
  const s = corner();
  assert.equal(s.go(0, 0), null);
  assert.equal(s.go(1, 1), null);
});

test('hot corner: a push that Windows took to the monitor on the left ends in it', () => {
  const t = corner();
  const left = { id: 7, left: -1440, top: 235, right: 0, bottom: 1135, away: false, open: false };
  t.go(200, 60, [MAIN, left]);
  t.go(90, 30, [MAIN, left]);
  assert.equal(t.go(-20, 250, [MAIN, left]), 'main');
  assert.deepEqual(t.put, [[0, 0]]);
  t.at = { x: -30, y: 250 }; // the move Windows was still at
  t.time += 30;
  assert.equal(t.go(-30, 250, [MAIN, left]), null);
  assert.deepEqual(t.put.at(-1), [0, 0], 'held for a moment');
  const o = corner();
  o.go(200, 60, [{ ...MAIN, open: true }, left]);
  o.go(90, 30, [{ ...MAIN, open: true }, left]);
  assert.equal(o.go(-20, 250, [{ ...MAIN, open: true }, left]), null, 'the way to the other monitor is open there');
});

test('shared threads: each helper has its own messages, and one that ends leaves the others', { timeout: 20000 }, async () => {
  const { join } = require('../src/threads');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gnomish-threads-'));
  const guest = JSON.stringify(path.join(__dirname, '..', 'src', 'guest.js'));
  const file = path.join(dir, 'echo.js');
  fs.writeFileSync(file, `const { parentPort, workerData } = require(${guest});
    parentPort.on('message', (m) => { if (m === 'stop') return parentPort.close(); if (m === 'fail') throw new Error('on purpose'); parentPort.postMessage(workerData + m); });`);
  const next = (g, ev) => new Promise((r) => g.once(ev, r));
  try {
    const a = join('test', file, 'a'), b = join('test', file, 'b');
    a.postMessage(1); b.postMessage(2);
    assert.deepEqual(await Promise.all([next(a, 'message'), next(b, 'message')]), ['a1', 'b2']);
    a.postMessage('stop');
    await next(a, 'exit');
    b.postMessage(3);
    assert.equal(await next(b, 'message'), 'b3');
    const c = join('test', file, 'c');
    c.postMessage(4);
    assert.equal(await next(c, 'message'), 'c4');
    const errors = [next(b, 'error'), next(c, 'error')], ends = [next(b, 'exit'), next(c, 'exit')];
    c.postMessage('fail');
    for (const e of await Promise.all(errors)) assert.match(e.message, /on purpose/);
    await Promise.all(ends);
    const d = join('test', file, 'd'); // a new thread
    d.postMessage(5);
    assert.equal(await next(d, 'message'), 'd5');
    d.postMessage('stop');
    await next(d, 'exit');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('lookout: tells what it sees once, and the internet when asked for', { skip: process.platform !== 'win32', timeout: 20000 }, async () => {
  const { join } = require('../src/threads');
  const w = join('lookout-test', 'stall-worker.js', { shared: new SharedArrayBuffer(8), tid: 0 });
  const said = [];
  w.on('message', (m) => said.push(m));
  w.on('error', (e) => said.push({ error: e.message }));
  const everything = { id: 'all', left: 1e6, top: 1e6, right: -1e6, bottom: -1e6, away: false, open: false }; // any window covers it
  const nothing = { id: 'none', left: -1e6, top: -1e6, right: 1e6, bottom: 1e6, away: false, open: false };
  const tell = async (what) => { w.postMessage(what); await new Promise((r) => setTimeout(r, 500)); };
  await tell({ mons: [nothing], corner: false, layout: true, net: true });
  assert.deepEqual(said.filter((m) => 'covered' in m), [{ covered: -1 }]);
  assert.equal(said.filter((m) => 'net' in m).length, 1);
  assert.ok(said.filter((m) => 'layout' in m).length <= 1);
  await tell({ mons: [nothing, everything], corner: false, layout: true, net: true });
  const front = said.filter((m) => 'covered' in m).at(-1).covered;
  assert.ok(front === 1 || front === -1); // -1: no window in front (a locked screen)
  const n = said.length;
  await tell({ netNow: true });
  assert.equal(said.length, n, 'nothing has changed: nothing is told');
  assert.deepEqual(said.filter((m) => m.error), []);
});

test('lookout: the pointer comes into the hot corner', { skip: process.platform !== 'win32', timeout: 10000 }, async (t) => {
  const at = require('../src/win32').cursorPos();
  if (!at) return t.skip('no pointer (a locked screen)');
  const { join } = require('../src/threads');
  const w = join('corner-test', 'stall-worker.js', { shared: new SharedArrayBuffer(8), tid: 0 });
  const said = [];
  w.on('message', (m) => { if ('corner' in m) said.push(m.corner); });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const mon = (left, top) => ({ id: 'here', left, top, right: left + 1920, bottom: top + 1080, away: false, open: false });
  w.postMessage({ mons: [mon(at.x - 500, at.y - 500)], corner: true, layout: false, net: false });
  w.postMessage({ mons: [mon(at.x, at.y)], corner: true, layout: false, net: false }); // the pointer stays, the monitor comes to it before the next look
  await wait(500);
  const now = require('../src/win32').cursorPos();
  if (now.x !== at.x || now.y !== at.y) return t.skip('somebody is using the mouse');
  assert.deepEqual(said, ['here']);
});
