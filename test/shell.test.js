// Parts of the shell that need neither its windows nor Electron.
const test = require('node:test');
const assert = require('node:assert');
const path = require('path');
const { makeTap } = require('../src/supertap');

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

test('microphone level: silence is empty, speech moves it, and it sinks slowly', () => {
  const { levelOf, fall } = require('../src/mic-level');
  assert.equal(levelOf(0), 0);
  assert.equal(levelOf(0.001), 0); // the noise of a room
  assert.equal(levelOf(1), 1);
  assert.ok(levelOf(0.03) > 0.25 && levelOf(0.03) < levelOf(0.2) && levelOf(0.2) < 1);
  assert.equal(fall(0.2, 0.9), 0.9); // up at once
  assert.ok(fall(0.9, 0) > 0.7);
  assert.equal(fall(0.05, 0), 0);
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
