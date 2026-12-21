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

module.exports = { makeTap };
