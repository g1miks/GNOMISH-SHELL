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
