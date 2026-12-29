// A tap of the Windows key alone, told apart from Win+<key>. Used by the keyboard hook (keyhook-worker.js,
// and win32.js when that thread cannot start).
//
// The release of the key is not always seen: Win+L goes to the lock screen, and nothing that happens there
// reaches the hook. The key then seemed to be held down for good, and the next tap opened Windows' Start menu
// instead of the overview. While a key is held Windows repeats it at least once a second, so a press after a
// longer silence is a new one.
const REPEAT_MS = 1500;
const VK_LWIN = 0x5b, VK_RWIN = 0x5c;

// -> fn(vk, down, up, now): true when this event ends a tap. ignored: a key injected by the hook itself.
function makeTap(ignored) {
  let held = false, combo = false, seenAt = 0;
  return (vk, down, up, now) => {
    if (vk !== VK_LWIN && vk !== VK_RWIN) {
      if (down && held && vk !== ignored) combo = true;
      return false;
    }
    if (down) {
      if (!held || now - seenAt > REPEAT_MS) { held = true; combo = false; }
      seenAt = now;
      return false;
    }
    if (!up || !held) return false;
    held = false;
    return !combo;
  };
}

// The hook does not see every press. One that comes while the whole computer stands still (a game loading) is
// passed on after 0.3 s without waiting for the hook, and with a window of a program run as administrator in
// front none is shown to it. Windows then opens its Start menu. The hook leaves the time of the last Win and of
// the last Esc in shared memory (main.js looks at them when Start opens); 31 bits of it are enough.
const stamp = (now) => now % 0x80000000;
const ago = (now, at) => (stamp(now) - at + 0x80000000) % 0x80000000;
const RECENT_MS = 1500;
// -> 'asked': Ctrl+Esc, meant for Start; 'late': the hook saw Win, but too late; 'unseen': it saw nothing.
function whyStartOpened(now, winAt, escAt) {
  if (ago(now, escAt) < RECENT_MS && ago(now, escAt) <= ago(now, winAt)) return 'asked';
  return ago(now, winAt) < RECENT_MS ? 'late' : 'unseen';
}

// A key came to the hook late: another program's hook, set later and so asked earlier, took its time over it. Not
// again and again: when it is the whole computer that stands still, being first does not help.
const LATE_MS = 150, REHOOK_MS = 5000;
const isLate = (late, now, hookedAt) => late > LATE_MS && late < 60000 && now - hookedAt > REHOOK_MS;

module.exports = { makeTap, stamp, whyStartOpened, isLate, REPEAT_MS, VK_LWIN, VK_RWIN, VK_ESC: 0x1b };
